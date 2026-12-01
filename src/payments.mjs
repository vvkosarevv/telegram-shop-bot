import { tx } from './db.mjs';
import { signBody } from './signature.mjs';

export class OutOfStock extends Error {
  constructor(sku) {
    super(`Недостаточно кодов: ${sku}`);
    this.sku = sku;
  }
}

/**
 * Идемпотентная обработка успешной оплаты. Одна транзакция BEGIN IMMEDIATE:
 *  1. условный UPDATE orders ... WHERE id=? AND status='pending': только первый вызов
 *     получает changes=1, повтор вебхука / гонка выходят как duplicate;
 *  2. выдача кодов: UPDATE codes ... WHERE status='available' помечает коды проданными;
 *  3. статус заказа -> delivered.
 * Оплата и выдача атомарны: нет состояния «оплачено, выдано наполовину».
 * При нехватке кодов транзакция откатывается (бросает OutOfStock) — см. settleOrder.
 */
export function processPayment(db, { orderId }) {
  return tx(db, () => {
    const claim = db
      .prepare("UPDATE orders SET status = 'delivered', paid_at = datetime('now') WHERE id = ? AND status = 'pending'")
      .run(orderId);
    if (Number(claim.changes) !== 1) return { result: 'duplicate' };

    const items = db.prepare('SELECT sku, qty FROM order_items WHERE order_id = ?').all(orderId);
    const pickCode = db.prepare(
      "UPDATE codes SET status = 'sold', order_id = ? WHERE id = (SELECT id FROM codes WHERE sku = ? AND status = 'available' ORDER BY id LIMIT 1) RETURNING code"
    );
    const codes = [];
    for (const { sku, qty } of items) {
      for (let i = 0; i < qty; i++) {
        const row = pickCode.get(orderId, sku);
        if (!row) throw new OutOfStock(sku);
        codes.push({ sku, code: row.code });
      }
    }
    return { result: 'delivered', codes };
  });
}

/**
 * Если кодов не хватило — выдача откатывается целиком, а заказ фиксируется
 * оплаченным со статусом needs_attention (ручной разбор / возврат).
 */
export function settleOrder(db, { orderId }) {
  try {
    return processPayment(db, { orderId });
  } catch (err) {
    if (!(err instanceof OutOfStock)) throw err;
    const upd = db
      .prepare("UPDATE orders SET status = 'needs_attention', paid_at = datetime('now') WHERE id = ? AND status = 'pending'")
      .run(orderId);
    return { result: Number(upd.changes) === 1 ? 'needs_attention' : 'duplicate', sku: err.sku };
  }
}

/** Mock-провайдер: отправляет подписанный вебхук так же, как это делал бы настоящий. */
export async function sendMockWebhook({ selfUrl, secret, order, fetchImpl = fetch }) {
  const payload = JSON.stringify({
    event_id: `evt_${order.invoice_id}`,
    invoice_id: order.invoice_id,
    order_id: order.id,
    status: 'success',
    amount_minor: order.total_minor,
  });
  return fetchImpl(`${selfUrl}/api/pay/mock/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': signBody(payload, secret) },
    body: payload,
  });
}
