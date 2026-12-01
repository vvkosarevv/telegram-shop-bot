import test from 'node:test';
import assert from 'node:assert/strict';
import { processPayment, settleOrder, sendMockWebhook } from '../src/payments.mjs';
import { signBody } from '../src/signature.mjs';
import { makeDb, makeOrder, startServer, SECRET } from './helpers.mjs';

const sold = (db, orderId) => db.prepare("SELECT COUNT(*) AS n FROM codes WHERE order_id = ? AND status = 'sold'").get(orderId).n;

test('повторный вызов processPayment не выдаёт коды второй раз', () => {
  const db = makeDb();
  const o = makeOrder(db, { qty: 2 });
  const first = processPayment(db, { orderId: o.id });
  const second = processPayment(db, { orderId: o.id });
  assert.equal(first.result, 'delivered');
  assert.equal(first.codes.length, 2);
  assert.equal(second.result, 'duplicate');
  assert.equal(sold(db, o.id), 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM codes WHERE status = 'sold'").get().n, 2);
});

test('нехватка кодов: выдача откатывается целиком, заказ needs_attention, повтор безопасен', () => {
  const db = makeDb(1);
  const o = makeOrder(db, { qty: 2 });
  const r = settleOrder(db, { orderId: o.id });
  assert.equal(r.result, 'needs_attention');
  assert.equal(sold(db, o.id), 0);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id).status, 'needs_attention');
  assert.equal(settleOrder(db, { orderId: o.id }).result, 'duplicate');
});

test('вебхук: 5 одновременных одинаковых доставок -> одна выдача и одно уведомление', async () => {
  const db = makeDb();
  const o = makeOrder(db, { qty: 2 });
  const srv = await startServer(db);
  try {
    const order = { id: o.id, invoice_id: o.invoiceId, total_minor: o.total };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => sendMockWebhook({ selfUrl: srv.base, secret: SECRET, order }))
    );
    assert.ok(results.every((r) => r.status === 200));
    assert.equal(sold(db, o.id), 2);
    assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id).status, 'delivered');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(srv.notifications.length, 1);
    assert.equal(srv.notifications[0].codes.length, 2);
  } finally {
    await srv.close();
  }
});

test('вебхук: неверная подпись -> 401 и ничего не меняется', async () => {
  const db = makeDb();
  const o = makeOrder(db);
  const srv = await startServer(db);
  try {
    const payload = JSON.stringify({ event_id: 'e1', invoice_id: o.invoiceId, order_id: o.id, status: 'success', amount_minor: o.total });
    const res = await fetch(`${srv.base}/api/pay/mock/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': signBody(payload, 'wrong-secret') },
      body: payload,
    });
    assert.equal(res.status, 401);
    assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id).status, 'pending');
  } finally {
    await srv.close();
  }
});

test('вебхук: сумма не совпала -> 400, заказ остаётся pending', async () => {
  const db = makeDb();
  const o = makeOrder(db);
  const srv = await startServer(db);
  try {
    const payload = JSON.stringify({ event_id: 'e2', invoice_id: o.invoiceId, order_id: o.id, status: 'success', amount_minor: 1 });
    const res = await fetch(`${srv.base}/api/pay/mock/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-signature': signBody(payload, SECRET) },
      body: payload,
    });
    assert.equal(res.status, 400);
    assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(o.id).status, 'pending');
  } finally {
    await srv.close();
  }
});

test('API: полный сценарий заказ -> оплата -> коды, чужой заказ недоступен', async () => {
  const db = makeDb();
  const srv = await startServer(db);
  const auth = (id) => ({ 'content-type': 'application/json', 'x-dev-user-id': String(id) });
  try {
    const created = await fetch(`${srv.base}/api/orders`, {
      method: 'POST', headers: auth(7), body: JSON.stringify({ items: [{ sku: 'music-1m', qty: 1 }] }),
    });
    assert.equal(created.status, 201);
    const order = await created.json();
    assert.equal(order.total_minor, 19900);

    const pay = await fetch(`${srv.base}${order.pay_url}/confirm`, { method: 'POST' });
    assert.equal(pay.status, 200);

    const mine = await (await fetch(`${srv.base}/api/orders/${order.order_id}`, { headers: auth(7) })).json();
    assert.equal(mine.status, 'delivered');
    assert.equal(mine.codes.length, 1);

    const foreign = await fetch(`${srv.base}/api/orders/${order.order_id}`, { headers: auth(8) });
    assert.equal(foreign.status, 404);
    const anon = await fetch(`${srv.base}/api/orders/${order.order_id}`);
    assert.equal(anon.status, 401);
  } finally {
    await srv.close();
  }
});
