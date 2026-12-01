import express from 'express';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tx } from './db.mjs';
import { priceCart, CartError } from './cart.mjs';
import { validateInitData } from './telegramAuth.mjs';
import { verifySignature } from './signature.mjs';
import { settleOrder, sendMockWebhook } from './payments.mjs';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const formatMoney = (minor) => `${(minor / 100).toFixed(2)} ₽`;

export function createApp({ db, config, notifyDelivered = async () => {}, fetchImpl = fetch }) {
  const app = express();
  app.disable('x-powered-by');

  const loadCatalog = () =>
    new Map(db.prepare('SELECT sku, title, description, price_minor FROM products ORDER BY sku').all().map((p) => [p.sku, p]));

  function authenticate(req, res, next) {
    const initData = req.get('x-telegram-init-data');
    let user = initData ? validateInitData(initData, config.botToken, { maxAgeSec: config.initDataMaxAgeSec }) : null;
    if (!user && config.devAuth) {
      const devId = Number(req.get('x-dev-user-id'));
      if (Number.isInteger(devId) && devId > 0) user = { id: devId };
    }
    if (!user) return res.status(401).json({ error: 'unauthorized' });
    req.user = user;
    next();
  }

  // Вебхук — до express.json: подпись считается по сырым байтам тела.
  app.post('/api/pay/mock/webhook', express.raw({ type: '*/*', limit: '32kb' }), async (req, res) => {
    const raw = req.body;
    if (!Buffer.isBuffer(raw) || !verifySignature(raw, req.get('x-signature'), config.webhookSecret)) {
      return res.status(401).json({ error: 'bad_signature' });
    }
    let evt;
    try {
      evt = JSON.parse(raw.toString('utf8'));
    } catch {
      return res.status(400).json({ error: 'bad_json' });
    }
    const valid =
      evt && typeof evt.event_id === 'string' && typeof evt.invoice_id === 'string' &&
      Number.isInteger(evt.order_id) && typeof evt.status === 'string' && Number.isInteger(evt.amount_minor);
    if (!valid) return res.status(400).json({ error: 'bad_payload' });

    const order = db.prepare('SELECT id, user_id, total_minor FROM orders WHERE invoice_id = ?').get(evt.invoice_id);
    if (!order || order.id !== evt.order_id) return res.status(404).json({ error: 'order_not_found' });
    if (evt.status !== 'success') return res.json({ ok: true, result: 'ignored' });
    if (evt.amount_minor !== order.total_minor) return res.status(400).json({ error: 'amount_mismatch' });

    db.prepare('INSERT OR IGNORE INTO webhook_events (event_id, invoice_id) VALUES (?, ?)').run(evt.event_id, evt.invoice_id);
    const outcome = settleOrder(db, { orderId: order.id });
    if (outcome.result === 'delivered') {
      notifyDelivered({ userId: order.user_id, orderId: order.id, codes: outcome.codes }).catch((err) => {
        console.error(`[notify] order=${order.id} ${err?.message ?? err}`);
      });
    }
    return res.json({ ok: true, result: outcome.result });
  });

  app.use('/api', express.json({ limit: '16kb' }));

  app.get('/api/products', (_req, res) => {
    const stock = new Map(
      db.prepare("SELECT sku, COUNT(*) AS n FROM codes WHERE status = 'available' GROUP BY sku").all().map((r) => [r.sku, r.n])
    );
    res.json({
      products: [...loadCatalog().values()].map((p) => ({ ...p, in_stock: (stock.get(p.sku) ?? 0) > 0 })),
    });
  });

  app.post('/api/orders', authenticate, (req, res) => {
    try {
      const cart = priceCart(req.body?.items, loadCatalog());
      const stock = db.prepare("SELECT COUNT(*) AS n FROM codes WHERE sku = ? AND status = 'available'");
      for (const line of cart.lines) {
        if (stock.get(line.sku).n < line.qty) throw new CartError(`Нет в наличии: ${line.sku}`);
      }
      const invoiceId = `inv_${randomUUID()}`;
      const orderId = tx(db, () => {
        const id = Number(
          db.prepare('INSERT INTO orders (user_id, total_minor, invoice_id) VALUES (?, ?, ?)')
            .run(req.user.id, cart.total_minor, invoiceId).lastInsertRowid
        );
        const ins = db.prepare('INSERT INTO order_items (order_id, sku, qty, price_minor) VALUES (?, ?, ?, ?)');
        for (const l of cart.lines) ins.run(id, l.sku, l.qty, l.price_minor);
        return id;
      });
      res.status(201).json({
        order_id: orderId,
        total_minor: cart.total_minor,
        pay_url: `/pay/mock/${invoiceId}`,
      });
    } catch (err) {
      if (err instanceof CartError) return res.status(400).json({ error: err.message });
      console.error(`[orders] ${err?.message ?? err}`);
      res.status(500).json({ error: 'internal' });
    }
  });

  app.get('/api/orders/:id', authenticate, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'bad_id' });
    const order = db.prepare('SELECT id, status, total_minor, created_at, paid_at FROM orders WHERE id = ? AND user_id = ?').get(id, req.user.id);
    if (!order) return res.status(404).json({ error: 'not_found' });
    const codes =
      order.status === 'delivered'
        ? db.prepare('SELECT sku, code FROM codes WHERE order_id = ? ORDER BY id').all(id)
        : [];
    res.json({ ...order, codes });
  });

  app.get('/api/orders', authenticate, (req, res) => {
    res.json({
      orders: db
        .prepare('SELECT id, status, total_minor, created_at FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 20')
        .all(req.user.id),
    });
  });

  // Страница «банка» mock-провайдера.
  app.get('/pay/mock/:invoiceId', (req, res) => {
    const order = db.prepare('SELECT id, status, total_minor FROM orders WHERE invoice_id = ?').get(req.params.invoiceId);
    if (!order) return res.status(404).send('Счёт не найден');
    const invoice = escapeHtml(req.params.invoiceId);
    res.type('html').send(`<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Тестовая оплата</title>
<style>body{font-family:system-ui,sans-serif;max-width:420px;margin:40px auto;padding:0 16px;text-align:center}
button,a.btn{display:inline-block;padding:14px 24px;border:0;border-radius:10px;background:#2481cc;color:#fff;font-size:16px;text-decoration:none;cursor:pointer}</style></head>
<body><h2>Тестовая оплата</h2><p>Заказ №${order.id}</p><p><b>${formatMoney(order.total_minor)}</b></p>
<p style="color:#888;font-size:13px">Демо-провайдер: деньги не списываются.</p>
<button id="pay">Оплатить</button><p id="msg"></p>
<script>
document.getElementById('pay').onclick = async () => {
  const r = await fetch('/pay/mock/${invoice}/confirm', { method: 'POST' });
  if (r.ok) { location.href = '/?order=${order.id}'; } else { document.getElementById('msg').textContent = 'Ошибка оплаты'; }
};
</script></body></html>`);
  });

  app.post('/pay/mock/:invoiceId/confirm', async (req, res) => {
    const order = db.prepare('SELECT id, invoice_id, total_minor FROM orders WHERE invoice_id = ?').get(req.params.invoiceId);
    if (!order) return res.status(404).json({ error: 'not_found' });
    try {
      const r = await sendMockWebhook({ selfUrl: config.selfUrl, secret: config.webhookSecret, order, fetchImpl });
      res.status(r.ok ? 200 : 502).json({ ok: r.ok });
    } catch (err) {
      console.error(`[mock-pay] ${err?.message ?? err}`);
      res.status(502).json({ ok: false });
    }
  });

  app.use(express.static(PUBLIC_DIR));
  return app;
}
