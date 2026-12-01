import { createHmac, timingSafeEqual } from 'node:crypto';

export function signBody(rawBody, secret) {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

/** Проверка HMAC-SHA256 подписи вебхука в постоянное время. */
export function verifySignature(rawBody, signatureHex, secret) {
  if (!secret || typeof signatureHex !== 'string' || !/^[0-9a-f]{64}$/i.test(signatureHex)) return false;
  const expected = Buffer.from(signBody(rawBody, secret), 'hex');
  const given = Buffer.from(signatureHex, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}
