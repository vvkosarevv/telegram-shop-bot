export function loadConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  return {
    port,
    botToken: env.BOT_TOKEN || '',
    publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
    dbPath: env.DB_PATH || './data/shop.sqlite',
    webhookSecret: env.WEBHOOK_SECRET || '',
    initDataMaxAgeSec: Number(env.INIT_DATA_MAX_AGE_SEC || 86400),
    devAuth: env.DEV_AUTH === '1',
    selfUrl: `http://127.0.0.1:${port}`,
  };
}
