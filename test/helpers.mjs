import { openDb } from '../src/db.mjs';
import { seedDemo } from '../src/seed.mjs';
import { createApp } from '../src/app.mjs';

export const SECRET = 'test-secret';
export const BOT_TOKEN = '123456:TEST_TOKEN_FOR_UNIT_TESTS';

export function makeDb(codesPerProduct = 5) {
  const db = openDb(':memory:');
  seedDemo(db, codesPerProduct);
  return db;
}

export function makeOrder(db, { userId = 1, sku = 'vpn-1m', qty = 2 } = {}) {
  const price = db.prepare('SELECT price_minor FROM products WHERE sku = ?').get(sku).price_minor;
  const invoiceId = `inv_test_${Math.random().toString(16).slice(2)}`;
  const id = Number(
    db.prepare('INSERT INTO orders (user_id, total_minor, invoice_id) VALUES (?, ?, ?)').run(userId, price * qty, invoiceId).lastInsertRowid
  );
  db.prepare('INSERT INTO order_items (order_id, sku, qty, price_minor) VALUES (?, ?, ?, ?)').run(id, sku, qty, price);
  return { id, invoiceId, total: price * qty };
}

export async function startServer(db, overrides = {}) {
  const config = { botToken: BOT_TOKEN, webhookSecret: SECRET, initDataMaxAgeSec: 86400, devAuth: true, selfUrl: '', ...overrides };
  const notifications = [];
  const app = createApp({ db, config, notifyDelivered: async (n) => { notifications.push(n); } });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  config.selfUrl = base;
  return { base, server, notifications, close: () => new Promise((r) => server.close(r)) };
}
