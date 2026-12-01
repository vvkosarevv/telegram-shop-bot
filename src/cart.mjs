export const MAX_LINES = 20;
export const MAX_QTY = 10;

export class CartError extends Error {}

/**
 * Считает корзину на сервере. Цены берутся только из каталога, клиентским ценам не доверяем.
 * Деньги — целые в минимальных единицах (копейки), без float.
 * @param {Array<{sku: string, qty: number}>} rawItems
 * @param {Map<string, {sku: string, price_minor: number}>} catalog
 */
export function priceCart(rawItems, catalog) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new CartError('Корзина пуста');
  if (rawItems.length > MAX_LINES) throw new CartError('Слишком много позиций');
  const merged = new Map();
  for (const item of rawItems) {
    if (!item || typeof item.sku !== 'string') throw new CartError('Некорректная позиция');
    if (!Number.isInteger(item.qty) || item.qty < 1 || item.qty > MAX_QTY) {
      throw new CartError(`Количество должно быть от 1 до ${MAX_QTY}`);
    }
    merged.set(item.sku, (merged.get(item.sku) ?? 0) + item.qty);
  }
  const lines = [];
  let total = 0;
  for (const [sku, qty] of merged) {
    const product = catalog.get(sku);
    if (!product) throw new CartError(`Неизвестный товар: ${sku}`);
    if (qty > MAX_QTY) throw new CartError(`Количество должно быть от 1 до ${MAX_QTY}`);
    const lineTotal = product.price_minor * qty;
    lines.push({ sku, qty, price_minor: product.price_minor, line_total_minor: lineTotal });
    total += lineTotal;
  }
  return { lines, total_minor: total };
}
