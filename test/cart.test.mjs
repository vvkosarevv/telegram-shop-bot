import test from 'node:test';
import assert from 'node:assert/strict';
import { priceCart, CartError, MAX_QTY } from '../src/cart.mjs';

const catalog = new Map([
  ['a', { sku: 'a', price_minor: 19900 }],
  ['b', { sku: 'b', price_minor: 5050 }],
]);

test('считает итог в целых копейках', () => {
  const r = priceCart([{ sku: 'a', qty: 2 }, { sku: 'b', qty: 3 }], catalog);
  assert.equal(r.total_minor, 19900 * 2 + 5050 * 3);
  assert.equal(r.lines.length, 2);
});

test('объединяет дубликаты sku', () => {
  const r = priceCart([{ sku: 'a', qty: 1 }, { sku: 'a', qty: 2 }], catalog);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].qty, 3);
});

test('отклоняет пустую корзину, неизвестный sku и плохое количество', () => {
  assert.throws(() => priceCart([], catalog), CartError);
  assert.throws(() => priceCart([{ sku: 'zzz', qty: 1 }], catalog), CartError);
  assert.throws(() => priceCart([{ sku: 'a', qty: 0 }], catalog), CartError);
  assert.throws(() => priceCart([{ sku: 'a', qty: 1.5 }], catalog), CartError);
  assert.throws(() => priceCart([{ sku: 'a', qty: '2' }], catalog), CartError);
});

test('лимит количества действует и после объединения дубликатов', () => {
  assert.throws(() => priceCart([{ sku: 'a', qty: MAX_QTY }, { sku: 'a', qty: 1 }], catalog), CartError);
});

test('клиентская цена игнорируется', () => {
  const r = priceCart([{ sku: 'a', qty: 1, price_minor: 1 }], catalog);
  assert.equal(r.total_minor, 19900);
});
