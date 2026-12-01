import test from 'node:test';
import assert from 'node:assert/strict';
import { signBody, verifySignature } from '../src/signature.mjs';
import { validateInitData, buildInitData } from '../src/telegramAuth.mjs';
import { BOT_TOKEN } from './helpers.mjs';

test('верная подпись вебхука принимается', () => {
  const body = Buffer.from('{"a":1}');
  assert.equal(verifySignature(body, signBody(body, 's'), 's'), true);
});

test('изменённое тело, чужой секрет, мусор и пустой секрет отклоняются', () => {
  const body = Buffer.from('{"a":1}');
  const sig = signBody(body, 's');
  assert.equal(verifySignature(Buffer.from('{"a":2}'), sig, 's'), false);
  assert.equal(verifySignature(body, sig, 'other'), false);
  assert.equal(verifySignature(body, 'zz', 's'), false);
  assert.equal(verifySignature(body, undefined, 's'), false);
  assert.equal(verifySignature(body, sig, ''), false);
});

const now = Date.now();
const fields = (over = {}) => ({
  auth_date: String(Math.floor(now / 1000)),
  query_id: 'AAA',
  user: JSON.stringify({ id: 42, first_name: 'Test' }),
  ...over,
});

test('initData: валидная подпись -> пользователь', () => {
  const user = validateInitData(buildInitData(fields(), BOT_TOKEN), BOT_TOKEN, { now });
  assert.equal(user.id, 42);
});

test('initData: подмена поля, чужой токен, просрочка отклоняются', () => {
  const good = buildInitData(fields(), BOT_TOKEN);
  const tampered = good.replace('%22id%22%3A42', '%22id%22%3A43');
  assert.notEqual(tampered, good);
  assert.equal(validateInitData(tampered, BOT_TOKEN, { now }), null);
  assert.equal(validateInitData(good, 'другой:токен', { now }), null);
  const old = buildInitData(fields({ auth_date: String(Math.floor(now / 1000) - 100000) }), BOT_TOKEN);
  assert.equal(validateInitData(old, BOT_TOKEN, { now, maxAgeSec: 86400 }), null);
  assert.equal(validateInitData('', BOT_TOKEN, { now }), null);
  assert.equal(validateInitData('hash=abc', BOT_TOKEN, { now }), null);
});
