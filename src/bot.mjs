import { Telegraf, Markup } from 'telegraf';

const formatMoney = (minor) => `${(minor / 100).toFixed(2)} ₽`;

const STATUS_LABEL = {
  pending: 'ожидает оплаты',
  delivered: 'выдан',
  needs_attention: 'оплачен, требует ручной выдачи',
};

export function createBot({ token, publicUrl, db }) {
  const bot = new Telegraf(token);
  const hasWebApp = publicUrl.startsWith('https://');

  bot.start((ctx) => {
    const text = 'Магазин цифровых кодов (демо). Откройте каталог в Mini App или используйте /catalog и /orders.';
    if (!hasWebApp) return ctx.reply(text);
    return ctx.reply(text, Markup.inlineKeyboard([Markup.button.webApp('Открыть магазин', publicUrl)]));
  });

  bot.command('catalog', (ctx) => {
    const rows = db.prepare('SELECT title, price_minor FROM products ORDER BY sku').all();
    return ctx.reply(rows.map((p) => `${p.title} — ${formatMoney(p.price_minor)}`).join('\n'));
  });

  bot.command('orders', (ctx) => {
    const rows = db
      .prepare('SELECT id, status, total_minor FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 10')
      .all(ctx.from.id);
    if (rows.length === 0) return ctx.reply('Заказов пока нет.');
    return ctx.reply(rows.map((o) => `№${o.id}: ${formatMoney(o.total_minor)}, ${STATUS_LABEL[o.status] ?? o.status}`).join('\n'));
  });

  const notifyDelivered = async ({ userId, orderId, codes }) => {
    const lines = codes.map((c) => `${c.sku}: ${c.code}`).join('\n');
    await bot.telegram.sendMessage(userId, `Заказ №${orderId} оплачен. Ваши коды:\n${lines}`);
  };

  return { bot, notifyDelivered };
}
