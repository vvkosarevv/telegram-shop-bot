import { createHmac, timingSafeEqual } from 'node:crypto';

function dataCheckString(params) {
  return [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

/**
 * Проверка Telegram Mini App initData по документации Telegram:
 * secret = HMAC_SHA256(key="WebAppData", msg=bot_token);
 * hash = HMAC_SHA256(key=secret, msg=data_check_string).
 * Возвращает объект пользователя ({ id, first_name, ... }) или null.
 */
export function validateInitData(initData, botToken, { maxAgeSec = 86400, now = Date.now() } = {}) {
  if (typeof initData !== 'string' || !initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
  params.delete('hash');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString(params)).digest();
  const given = Buffer.from(hash, 'hex');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate <= 0) return null;
  const ageSec = Math.floor(now / 1000) - authDate;
  if (ageSec > maxAgeSec || ageSec < -60) return null;

  try {
    const user = JSON.parse(params.get('user') ?? '');
    return user && Number.isInteger(user.id) ? user : null;
  } catch {
    return null;
  }
}

/** Для тестов и локальной отладки: собирает корректно подписанный initData. */
export function buildInitData(fields, botToken) {
  const params = new URLSearchParams(fields);
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secret).update(dataCheckString(params)).digest('hex'));
  return params.toString();
}
