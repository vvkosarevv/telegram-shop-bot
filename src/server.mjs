import { loadConfig } from './config.mjs';
import { openDb } from './db.mjs';
import { seedDemo } from './seed.mjs';
import { createApp } from './app.mjs';
import { createBot } from './bot.mjs';

const config = loadConfig();
if (!config.webhookSecret) {
  console.error('WEBHOOK_SECRET не задан — задайте его в .env (см. .env.example)');
  process.exit(1);
}

const db = openDb(config.dbPath);
if (seedDemo(db)) console.log('Демо-каталог создан');

let notifyDelivered;
let botHandle = null;
if (config.botToken) {
  botHandle = createBot({ token: config.botToken, publicUrl: config.publicUrl, db });
  notifyDelivered = botHandle.notifyDelivered;
} else {
  console.log('BOT_TOKEN не задан — бот отключён, работает только веб-часть');
}

const app = createApp({ db, config, notifyDelivered });
const server = app.listen(config.port, () => console.log(`HTTP: порт ${config.port}`));

if (botHandle) {
  botHandle.bot.launch().catch((err) => {
    console.error(`Бот не запустился: ${err?.message ?? err}`);
  });
}

const shutdown = (signal) => {
  botHandle?.bot.stop(signal);
  server.close(() => process.exit(0));
};
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
