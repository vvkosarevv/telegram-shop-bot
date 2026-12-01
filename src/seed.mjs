import { randomBytes } from 'node:crypto';
import { tx } from './db.mjs';

export const DEMO_PRODUCTS = [
  { sku: 'vpn-1m', title: 'Demo VPN, 1 месяц', description: 'Вымышленная подписка на VPN-сервис', price_minor: 29900 },
  { sku: 'vpn-12m', title: 'Demo VPN, 12 месяцев', description: 'Годовая вымышленная подписка со скидкой', price_minor: 249900 },
  { sku: 'music-1m', title: 'Demo Music, 1 месяц', description: 'Вымышленный музыкальный стриминг', price_minor: 19900 },
  { sku: 'cloud-100', title: 'Demo Cloud 100 ГБ', description: 'Вымышленное облачное хранилище, год', price_minor: 89900 },
  { sku: 'game-500', title: 'Demo Game, 500 монет', description: 'Внутриигровая валюта вымышленной игры', price_minor: 49900 },
  { sku: 'game-1500', title: 'Demo Game, 1500 монет', description: 'Крупный пакет монет вымышленной игры', price_minor: 129900 },
  { sku: 'learn-3m', title: 'Demo Learn, 3 месяца', description: 'Вымышленная платформа онлайн-курсов', price_minor: 69900 },
  { sku: 'antivirus-1y', title: 'Demo Shield, 1 год', description: 'Вымышленный антивирус на 3 устройства', price_minor: 99900 },
];

function fakeCode() {
  const part = () => randomBytes(2).toString('hex').toUpperCase();
  return `DEMO-${part()}-${part()}-${part()}`;
}

export function seedDemo(db, codesPerProduct = 20) {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
  if (existing > 0) return false;
  const insProduct = db.prepare('INSERT INTO products (sku, title, description, price_minor) VALUES (?, ?, ?, ?)');
  const insCode = db.prepare('INSERT INTO codes (sku, code) VALUES (?, ?)');
  tx(db, () => {
    for (const p of DEMO_PRODUCTS) {
      insProduct.run(p.sku, p.title, p.description, p.price_minor);
      for (let i = 0; i < codesPerProduct; i++) insCode.run(p.sku, fakeCode());
    }
  });
  return true;
}
