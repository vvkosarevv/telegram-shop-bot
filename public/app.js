const tg = window.Telegram?.WebApp;
tg?.ready();

const INIT_KEY = 'initData';
const initData = tg?.initData || sessionStorage.getItem(INIT_KEY) || '';
if (initData) sessionStorage.setItem(INIT_KEY, initData);
const devUser = new URLSearchParams(location.search).get('dev_user') || sessionStorage.getItem('devUser') || '';
if (devUser) sessionStorage.setItem('devUser', devUser);

const view = document.getElementById('view');
const cartCount = document.getElementById('cart-count');
const money = (minor) => `${(minor / 100).toFixed(2)} ₽`;

const cart = new Map(); // sku -> qty
let products = [];

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json' };
  if (initData) headers['x-telegram-init-data'] = initData;
  if (devUser) headers['x-dev-user-id'] = devUser;
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

function updateCartBadge() {
  cartCount.textContent = [...cart.values()].reduce((a, b) => a + b, 0);
}

function renderCatalog() {
  view.replaceChildren(
    ...products.map((p) => {
      const add = el('button', { textContent: p.in_stock ? 'В корзину' : 'Нет в наличии', disabled: !p.in_stock });
      add.onclick = () => {
        cart.set(p.sku, Math.min((cart.get(p.sku) ?? 0) + 1, 10));
        updateCartBadge();
      };
      return el('div', { className: 'card' },
        el('h3', { textContent: p.title }),
        el('p', { textContent: p.description }),
        el('div', { className: 'row' }, el('b', { textContent: money(p.price_minor) }), add));
    })
  );
}

function renderCart() {
  const bySku = new Map(products.map((p) => [p.sku, p]));
  const lines = [...cart.entries()].map(([sku, qty]) => ({ p: bySku.get(sku), qty })).filter((l) => l.p);
  if (lines.length === 0) {
    view.replaceChildren(el('p', { textContent: 'Корзина пуста' }), el('button', { textContent: 'В каталог', onclick: renderCatalog }));
    return;
  }
  const total = lines.reduce((sum, l) => sum + l.p.price_minor * l.qty, 0);
  const error = el('p', { className: 'error' });
  const checkout = el('button', { textContent: `Оформить за ${money(total)}` });
  checkout.onclick = async () => {
    checkout.disabled = true;
    try {
      const items = lines.map((l) => ({ sku: l.p.sku, qty: l.qty }));
      const order = await api('/api/orders', { method: 'POST', body: JSON.stringify({ items }) });
      cart.clear();
      updateCartBadge();
      location.href = order.pay_url;
    } catch (err) {
      error.textContent = err.message;
      checkout.disabled = false;
    }
  };
  view.replaceChildren(
    ...lines.map(({ p, qty }) => {
      const minus = el('button', { textContent: '−', className: 'secondary' });
      const plus = el('button', { textContent: '+', className: 'secondary' });
      minus.onclick = () => { qty > 1 ? cart.set(p.sku, qty - 1) : cart.delete(p.sku); updateCartBadge(); renderCart(); };
      plus.onclick = () => { cart.set(p.sku, Math.min(qty + 1, 10)); updateCartBadge(); renderCart(); };
      return el('div', { className: 'card' },
        el('h3', { textContent: p.title }),
        el('div', { className: 'row' }, el('span', { textContent: `${qty} × ${money(p.price_minor)}` }), el('span', {}, minus, ' ', plus)));
    }),
    error,
    checkout
  );
}

async function renderOrder(orderId) {
  try {
    const order = await api(`/api/orders/${encodeURIComponent(orderId)}`);
    const card = el('div', { className: 'card' },
      el('h3', { textContent: `Заказ №${order.id}` }),
      el('p', { textContent: `Статус: ${order.status}, сумма ${money(order.total_minor)}` }));
    for (const c of order.codes) card.append(el('span', { className: 'code', textContent: `${c.sku}: ${c.code}` }));
    view.replaceChildren(card, el('button', { textContent: 'В каталог', onclick: renderCatalog }));
  } catch (err) {
    view.replaceChildren(el('p', { className: 'error', textContent: err.message }));
  }
}

document.getElementById('cart-btn').onclick = renderCart;

const orderParam = new URLSearchParams(location.search).get('order');
try {
  products = (await api('/api/products')).products;
  if (orderParam) await renderOrder(orderParam);
  else renderCatalog();
} catch (err) {
  view.replaceChildren(el('p', { className: 'error', textContent: err.message }));
}
