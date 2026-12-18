/* Royal Restaurant — end-to-end API tests.
 * Run: node tests/api.e2e.mjs
 * Starts its own server on PORT 3123 with an isolated DATA_DIR (./data-e2e),
 * tests every flow with real HTTP requests, then restarts the server to verify persistence.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import pg from 'pg';
import { createRequire } from 'node:module';
const { pgClientConfig } = createRequire(import.meta.url)('../db.js');

/* By default the suite runs against a throw-away SQLite database (data-e2e).
 * Set TEST_PG=1 to run the exact same suite against PostgreSQL from DATABASE_URL (.env or env). */
const USE_PG = process.env.TEST_PG === '1';
let PG_URL = '';
if (USE_PG) {
  PG_URL = process.env.DATABASE_URL || '';
  if (!PG_URL && fs.existsSync('.env')) {
    const m = /^DATABASE_URL=(.*)$/m.exec(fs.readFileSync('.env', 'utf8'));
    if (m) PG_URL = m[1].trim().replace(/^["']|["']$/g, '');
  }
  if (!PG_URL) { console.error('TEST_PG=1 needs DATABASE_URL'); process.exit(1); }
}
async function resetPg() {
  const c = new pg.Client(pgClientConfig(PG_URL));
  await c.connect();
  await c.query('DROP TABLE IF EXISTS menu_items, reservations, orders, reviews, messages, categories, blocked_slots CASCADE');
  await c.end();
}

const PORT = 3123;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = './data-e2e';
const ADMIN_PASSWORD = 'e2e-pass-123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const dstr = (offset = 0) => new Date(Date.now() + offset * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Dushanbe' });

let proc = null;
let serverErr = '';
let serverOut = '';
async function startServer() {
  proc = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, ADMIN_PASSWORD, TOKEN_SECRET: 'fixed-e2e-secret', DATABASE_URL: USE_PG ? PG_URL : '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverErr = '';
  serverOut = '';
  proc.stderr.on('data', (d) => { serverErr += d.toString(); });
  proc.stdout.on('data', (d) => { serverOut += d.toString(); });
  // PostgreSQL over a remote pooler can need several seconds for schema init + seed.
  for (let i = 0; i < 250; i++) {
    await sleep(120);
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch (e) { /* not ready */ }
  }
  throw new Error('Server did not start: ' + serverErr + serverOut);
}
async function stopServer() {
  if (!proc) return;
  const p = proc;
  proc = null;
  await new Promise((resolve) => {
    p.once('exit', resolve);
    p.kill();
    setTimeout(resolve, 3000);
  });
  await sleep(250);
}

async function req(method, path, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch (e) { /* ignore */ }
  return { status: res.status, data };
}

let passed = 0;
const failures = [];
function check(name, cond, info = '') {
  if (cond) { passed += 1; }
  else { failures.push(`${name}${info ? ' — ' + info : ''}`); console.log(`  FAIL: ${name}${info ? ' — ' + info : ''}`); }
}
function statusIs(name, res, expected) {
  check(name, res.status === expected, `expected ${expected}, got ${res.status}: ${JSON.stringify(res.data).slice(0, 180)}`);
}

const today = dstr(0), tomorrow = dstr(1), bookDay = dstr(2), day3 = dstr(3);

async function main() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  if (USE_PG) await resetPg();
  await startServer();
  if (USE_PG) {
    const h = (await req('GET', '/api/health')).data;
    check('server is running on PostgreSQL', h && h.db === 'postgres', JSON.stringify(h));
  } else {
    const h = (await req('GET', '/api/health')).data;
    check('server is running on SQLite', h && h.db === 'sqlite', JSON.stringify(h));
  }
  console.log('1) Public menu & availability');
  let r = await req('GET', '/api/menu');
  statusIs('GET /api/menu', r, 200);
  check('menu has 18 seeded items', r.data.items.length === 18, String(r.data.items.length));
  check('menu has 6 categories', r.data.categories.length === 6, JSON.stringify(r.data.categories));
  const steak = r.data.items.find((i) => i.name === 'Стейки Signature');
  const pasta = r.data.items.find((i) => i.name === 'Пастаи Италиявӣ');
  check('steak price 145', steak && steak.price === 145);
  check('pasta price 78', pasta && pasta.price === 78);

  r = await req('GET', `/api/availability?date=${bookDay}`);
  statusIs('GET /api/availability', r, 200);
  check('availability returns 13 slots', Array.isArray(r.data.slots) && r.data.slots.length === 13, String(r.data.slots && r.data.slots.length));
  check('all slots available at start', r.data.slots.every((s) => s.available && !s.full && !s.blocked));
  r = await req('GET', '/api/availability?date=bad');
  statusIs('availability bad date -> 400', r, 400);

  console.log('2) Reservations — capacity, duplicates, validation');
  const resv = (name, phone, date, time, guests = 2, notes = '') => req('POST', '/api/reservations', { name, phone, date, time, guests, notes });
  r = await resv('Фарҳод Назаров', '+992 90 100 00 01', bookDay, '19:00', 4, 'назди тиреза');
  statusIs('create reservation', r, 201);
  check('reservation code format', /^RSV-[0-9A-F]{6}$/.test(r.data.code || ''), r.data.code);
  const firstRes = r.data.reservation;
  check('reservation saved status new', firstRes && firstRes.status === 'new' && firstRes.guests === 4 && firstRes.notes === 'назди тиреза');

  r = await resv('Фарҳод Назаров', '+992 90 100 00 01', bookDay, '19:00', 2);
  statusIs('duplicate reservation -> 409', r, 409);
  check('duplicate message', /аллакай/.test(r.data.error || ''), r.data.error);

  let okCount = 0;
  for (let i = 2; i <= 8; i++) {
    const rr = await resv(`Меҳмон ${i}`, `+992 90 100 00 0${i}`, bookDay, '19:00', 2);
    if (rr.status === 201) okCount += 1;
  }
  check('8 reservations accepted in one slot', okCount === 7, `accepted ${okCount} of 7`);
  r = await resv('Меҳмони 9', '+992 90 100 00 09', bookDay, '19:00', 2);
  statusIs('9th reservation on full slot -> 409', r, 409);
  check('full slot message', /пур шуд/.test(r.data.error || ''), r.data.error);

  r = await req('GET', `/api/availability?date=${bookDay}`);
  let s1900 = r.data.slots.find((s) => s.time === '19:00');
  check('availability marks 19:00 full', s1900 && s1900.full && !s1900.available && s1900.booked === 8, JSON.stringify(s1900));
  const s2000 = r.data.slots.find((s) => s.time === '20:00');
  check('other slot still available', s2000 && s2000.available && s2000.booked === 0);

  statusIs('validation: past date -> 400', await resv('Тест', '+992 90 111 22 33', dstr(-1), '19:00'), 400);
  statusIs('validation: too far date -> 400', await resv('Тест', '+992 90 111 22 33', dstr(120), '19:00'), 400);
  statusIs('validation: bad time -> 400', await resv('Тест', '+992 90 111 22 33', bookDay, '19:30'), 400);
  statusIs('validation: bad phone -> 400', await resv('Тест', '123', bookDay, '20:00'), 400);
  statusIs('validation: short name -> 400', await resv('A', '+992 90 111 22 33', bookDay, '20:00'), 400);
  statusIs('validation: guests 0 -> 400', await resv('Тест', '+992 90 111 22 33', bookDay, '20:00', 0), 400);
  statusIs('validation: guests 21 -> 400', await resv('Тест', '+992 90 111 22 33', bookDay, '20:00', 21), 400);

  console.log('3) Admin auth & protection');
  statusIs('admin login wrong password -> 401', await req('POST', '/api/admin/login', { password: 'wrong' }), 401);
  r = await req('POST', '/api/admin/login', { password: ADMIN_PASSWORD });
  statusIs('admin login', r, 200);
  const token = r.data.token;
  check('token present', typeof token === 'string' && token.length > 20);

  const protectedRoutes = [
    ['GET', '/api/admin/stats'], ['GET', '/api/admin/reservations'], ['GET', '/api/admin/orders'],
    ['GET', '/api/admin/menu'], ['POST', '/api/admin/menu'], ['PATCH', '/api/admin/menu/1'], ['DELETE', '/api/admin/menu/1'],
    ['GET', '/api/admin/categories'], ['POST', '/api/admin/categories'], ['PATCH', '/api/admin/categories/1'], ['DELETE', '/api/admin/categories/1'],
    ['GET', `/api/admin/slots?date=${today}`], ['POST', '/api/admin/slots/block'],
    ['PATCH', '/api/admin/reservations/1'], ['PATCH', '/api/admin/orders/1'],
    ['GET', '/api/admin/reviews'], ['PATCH', '/api/admin/reviews/1'], ['DELETE', '/api/admin/reviews/1'],
    ['GET', '/api/admin/messages'], ['DELETE', '/api/admin/messages/1'],
  ];
  for (const [m, p] of protectedRoutes) {
    const rr = await req(m, p, m === 'GET' || m === 'DELETE' ? undefined : {}, null);
    if (rr.status !== 401) check(`protected ${m} ${p} without token -> 401`, false, `got ${rr.status}`);
  }
  check('all protected routes reject missing token', true);
  statusIs('protected route rejects garbage token', await req('GET', '/api/admin/stats', undefined, '123.abc'), 401);
  const tampered = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
  statusIs('protected route rejects tampered token', await req('GET', '/api/admin/stats', undefined, tampered), 401);

  console.log('4) Admin time-slot blocking');
  r = await req('POST', '/api/admin/slots/block', { date: tomorrow, time: '12:00', blocked: true }, token);
  statusIs('block slot 12:00', r, 200);
  r = await req('GET', `/api/availability?date=${tomorrow}`);
  let s1200 = r.data.slots.find((s) => s.time === '12:00');
  check('availability shows 12:00 blocked', s1200 && s1200.blocked && !s1200.available, JSON.stringify(s1200));
  r = await resv('Тест Баста', '+992 90 200 00 01', tomorrow, '12:00', 2);
  statusIs('reservation on blocked slot -> 409', r, 409);
  check('blocked slot message', /баста/.test(r.data.error || ''), r.data.error);
  statusIs('unblock slot 12:00', await req('POST', '/api/admin/slots/block', { date: tomorrow, time: '12:00', blocked: false }, token), 200);
  statusIs('reservation works after unblock', await resv('Тест Кушод', '+992 90 200 00 01', tomorrow, '12:00', 2), 201);

  r = await req('POST', '/api/admin/slots/block', { date: tomorrow, time: 'all', blocked: true }, token);
  statusIs('block whole day', r, 200);
  r = await req('GET', `/api/availability?date=${tomorrow}`);
  check('all slots blocked', r.data.slots.every((s) => s.blocked && !s.available));
  statusIs('reservation on fully blocked day -> 409', await resv('Тест', '+992 90 200 00 02', tomorrow, '13:00', 2), 409);

  r = await req('POST', '/api/admin/slots/block', { date: tomorrow, time: '15:00', blocked: false }, token);
  statusIs('unblock single slot from fully blocked day', r, 200);
  r = await req('GET', `/api/availability?date=${tomorrow}`);
  check('only 15:00 is open after single unblock', r.data.slots.filter((s) => s.available).length === 1 && r.data.slots.find((s) => s.time === '15:00').available);
  statusIs('reservation at opened slot works', await resv('Тест 15', '+992 90 200 00 03', tomorrow, '15:00', 2), 201);
  await req('POST', '/api/admin/slots/block', { date: tomorrow, time: 'all', blocked: false }, token);
  r = await req('GET', `/api/availability?date=${tomorrow}`);
  check('whole day open again', r.data.slots.every((s) => s.available));
  statusIs('slot block rejects bad time', await req('POST', '/api/admin/slots/block', { date: tomorrow, time: '99:99', blocked: true }, token), 400);
  statusIs('slot block rejects bad date', await req('POST', '/api/admin/slots/block', { date: 'x', time: '12:00', blocked: true }, token), 400);

  console.log('5) Admin reservations list & status');
  r = await req('GET', '/api/admin/reservations', undefined, token);
  statusIs('GET admin reservations', r, 200);
  const listBefore = r.data.reservations;
  check('admin sees all reservations', listBefore.length === 10, String(listBefore.length));
  statusIs('PATCH reservation confirmed', await req('PATCH', `/api/admin/reservations/${firstRes.id}`, { status: 'confirmed' }, token), 200);
  statusIs('PATCH reservation bad status -> 400', await req('PATCH', `/api/admin/reservations/${firstRes.id}`, { status: 'bogus' }, token), 400);
  statusIs('PATCH missing reservation -> 404', await req('PATCH', '/api/admin/reservations/999999', { status: 'confirmed' }, token), 404);
  statusIs('PATCH reservation cancelled', await req('PATCH', `/api/admin/reservations/${firstRes.id}`, { status: 'cancelled' }, token), 200);
  r = await req('GET', `/api/availability?date=${bookDay}`);
  s1900 = r.data.slots.find((s) => s.time === '19:00');
  check('cancel frees the slot (7/8, available)', s1900.booked === 7 && s1900.available && !s1900.full, JSON.stringify(s1900));
  statusIs('rebook same phone after cancel works', await resv('Фарҳод Назаров', '+992 90 100 00 01', bookDay, '19:00', 4), 201);
  statusIs('slot full again after rebook -> 409', await resv('Лишний', '+992 90 100 00 99', bookDay, '19:00', 2), 409);

  console.log('6) Orders — server-side prices, validation, admin status');
  const orderBody = { name: 'Алишер Раҳимов', phone: '+992 92 777 88 99', type: 'delivery', address: 'кӯчаи Рӯдакӣ 95, ҳуҷраи 12', notes: 'Бе пиёз', items: [{ id: steak.id, qty: 2 }, { id: pasta.id, qty: 1 }] };
  r = await req('POST', '/api/orders', orderBody);
  statusIs('create order', r, 201);
  check('order total computed from DB (2*145+78=368)', r.data.total === 368, String(r.data.total));
  check('order code format', /^ORD-[0-9A-F]{6}$/.test(r.data.code || ''), r.data.code);
  const order1 = r.data;
  r = await req('POST', '/api/orders', { ...orderBody, type: 'pickup', address: '', phone: '+992 92 777 88 11', items: [{ id: pasta.id, qty: 1 }] });
  statusIs('create pickup order', r, 201);
  check('pickup total 78', r.data.total === 78, String(r.data.total));
  const order2 = r.data;

  statusIs('order empty items -> 400', await req('POST', '/api/orders', { ...orderBody, items: [] }), 400);
  statusIs('order qty 0 -> 400', await req('POST', '/api/orders', { ...orderBody, items: [{ id: steak.id, qty: 0 }] }), 400);
  statusIs('order qty 21 -> 400', await req('POST', '/api/orders', { ...orderBody, items: [{ id: steak.id, qty: 21 }] }), 400);
  statusIs('order unknown item -> 400', await req('POST', '/api/orders', { ...orderBody, items: [{ id: 999999, qty: 1 }] }), 400);
  statusIs('order delivery without address -> 400', await req('POST', '/api/orders', { ...orderBody, address: '' }), 400);
  statusIs('order bad phone -> 400', await req('POST', '/api/orders', { ...orderBody, phone: '12' }), 400);
  statusIs('order short name -> 400', await req('POST', '/api/orders', { ...orderBody, name: 'A' }), 400);
  const menuNow = await req('GET', '/api/menu');
  const dessertItem = menuNow.data.items.find((i) => i.category === 'Десертҳо');
  r = await req('POST', '/api/orders', { ...orderBody, total: 1, items: [{ id: dessertItem.id, qty: 1 }] });
  statusIs('order with client-supplied total is accepted but total recomputed', r, 201);
  check('client total is ignored (server uses DB price)', r.data.total === dessertItem.price, `${r.data.total} vs ${dessertItem.price}`);
  r = await req('GET', '/api/admin/orders', undefined, token);
  statusIs('GET admin orders', r, 200);
  check('admin orders list has 3 orders', r.data.orders.length === 3, String(r.data.orders.length));
  const aOrder = r.data.orders.find((o) => o.code === order1.code);
  check('admin order contains items snapshot and address', aOrder && Array.isArray(aOrder.items) && aOrder.items.length === 2 && aOrder.address.includes('Рӯдакӣ') && aOrder.total === 368);
  statusIs('PATCH order preparing', await req('PATCH', `/api/admin/orders/${aOrder.id}`, { status: 'preparing' }, token), 200);
  statusIs('PATCH order delivered', await req('PATCH', `/api/admin/orders/${aOrder.id}`, { status: 'delivered' }, token), 200);
  statusIs('PATCH order bad status -> 400', await req('PATCH', `/api/admin/orders/${aOrder.id}`, { status: 'nope' }, token), 400);
  statusIs('PATCH missing order -> 404', await req('PATCH', '/api/admin/orders/999999', { status: 'new' }, token), 404);
  r = await req('GET', '/api/admin/orders', undefined, token);
  const ordersList = r.data.orders;
  check('order status persisted as delivered', ordersList.find((o) => o.code === order1.code).status === 'delivered');
  const expectedRevenue = ordersList.filter((o) => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0);
  r = await req('GET', '/api/admin/stats', undefined, token);
  check('stats revenue matches non-cancelled orders', r.data.stats.revenue === expectedRevenue && expectedRevenue > 368, `${r.data.stats.revenue} vs ${expectedRevenue}`);

  console.log('7) Menu items CRUD & availability toggle');
  r = await req('POST', '/api/admin/menu', { name: 'Таоми тестӣ', description: 'Тавсифи тестӣ', price: 99, category: 'Таомҳои асосӣ', image: '/images/food.jpg', badge: 'Нав' }, token);
  statusIs('admin add dish', r, 201);
  const newDish = r.data.item;
  r = await req('GET', '/api/menu');
  check('public menu shows new dish', r.data.items.some((i) => i.id === newDish.id && i.price === 99 && i.badge === 'Нав'));
  statusIs('admin edit dish', await req('PATCH', `/api/admin/menu/${newDish.id}`, { name: 'Таоми тестии 2', price: 120, badge: '' }, token), 200);
  r = await req('GET', '/api/menu');
  const edited = r.data.items.find((i) => i.id === newDish.id);
  check('edited dish reflected in public menu', edited && edited.name === 'Таоми тестии 2' && edited.price === 120 && edited.badge === null);
  statusIs('menu add price 0 -> 400', await req('POST', '/api/admin/menu', { name: 'X', price: 0, category: 'Таомҳои асосӣ' }, token), 400);
  statusIs('menu add unknown category -> 400', await req('POST', '/api/admin/menu', { name: 'Тест', price: 10, category: 'Нест' }, token), 400);
  statusIs('menu add bad image -> 400', await req('POST', '/api/admin/menu', { name: 'Тест', price: 10, category: 'Таомҳои асосӣ', image: 'javascript:alert(1)' }, token), 400);
  statusIs('menu edit bad price -> 400', await req('PATCH', `/api/admin/menu/${newDish.id}`, { price: -5 }, token), 400);
  statusIs('menu edit missing dish -> 404', await req('PATCH', '/api/admin/menu/999999', { price: 5 }, token), 404);
  statusIs('toggle dish unavailable', await req('PATCH', `/api/admin/menu/${newDish.id}`, { available: false }, token), 200);
  r = await req('GET', '/api/menu');
  check('unavailable dish hidden from public menu', !r.data.items.some((i) => i.id === newDish.id));
  statusIs('order containing unavailable dish -> 400', await req('POST', '/api/orders', { ...orderBody, items: [{ id: newDish.id, qty: 1 }] }), 400);
  statusIs('re-enable dish', await req('PATCH', `/api/admin/menu/${newDish.id}`, { available: true }, token), 200);
  statusIs('delete dish', await req('DELETE', `/api/admin/menu/${newDish.id}`, undefined, token), 200);
  statusIs('delete missing dish -> 404', await req('DELETE', `/api/admin/menu/${newDish.id}`, undefined, token), 404);
  r = await req('GET', '/api/menu');
  check('deleted dish gone from public menu', !r.data.items.some((i) => i.id === newDish.id));

  console.log('8) Categories CRUD');
  r = await req('GET', '/api/admin/categories', undefined, token);
  statusIs('GET admin categories', r, 200);
  check('6 categories listed', r.data.categories.length === 6, String(r.data.categories.length));
  const dessertCat = r.data.categories.find((c) => c.name === 'Десертҳо');
  check('category count is correct (3 desserts)', dessertCat && dessertCat.count === 3, JSON.stringify(dessertCat));
  r = await req('POST', '/api/admin/categories', { name: 'Нӯшокиҳои хунук' }, token);
  statusIs('add category', r, 201);
  const newCat = r.data.category;
  statusIs('duplicate category -> 409', await req('POST', '/api/admin/categories', { name: 'Нӯшокиҳои хунук' }, token), 409);
  statusIs('duplicate category (case) -> 409', await req('POST', '/api/admin/categories', { name: 'нӯшокиҳои хунук' }, token), 409);
  statusIs('category short name -> 400', await req('POST', '/api/admin/categories', { name: 'a' }, token), 400);
  statusIs('rename new category', await req('PATCH', `/api/admin/categories/${newCat.id}`, { name: 'Нӯшокиҳои сард' }, token), 200);
  r = await req('GET', '/api/menu');
  check('public categories include renamed category', r.data.categories.includes('Нӯшокиҳои сард') && !r.data.categories.includes('Нӯшокиҳои хунук'));
  r = await req('POST', '/api/admin/menu', { name: 'Лимонад', description: 'Хунук', price: 25, category: 'Нӯшокиҳои сард', image: '/images/drink.jpg' }, token);
  statusIs('add dish in new category', r, 201);
  const lemonade = r.data.item;
  statusIs('delete category in use -> 409', await req('DELETE', `/api/admin/categories/${newCat.id}`, undefined, token), 409);
  statusIs('rename used category', await req('PATCH', `/api/admin/categories/${newCat.id}`, { name: 'Нӯшокиҳои яхӣ' }, token), 200);
  r = await req('GET', '/api/menu');
  check('renaming category moves its dishes', r.data.items.find((i) => i.id === lemonade.id).category === 'Нӯшокиҳои яхӣ');
  statusIs('delete dish from category', await req('DELETE', `/api/admin/menu/${lemonade.id}`, undefined, token), 200);
  statusIs('delete empty category', await req('DELETE', `/api/admin/categories/${newCat.id}`, undefined, token), 200);
  r = await req('GET', '/api/menu');
  check('deleted category gone', !r.data.categories.includes('Нӯшокиҳои яхӣ'));
  // rename the seeded category and back
  statusIs('rename seeded category', await req('PATCH', `/api/admin/categories/${dessertCat.id}`, { name: 'Ширинӣ' }, token), 200);
  r = await req('GET', '/api/menu');
  check('seeded category rename moves 3 dishes', r.data.items.filter((i) => i.category === 'Ширинӣ').length === 3 && !r.data.categories.includes('Десертҳо'));
  statusIs('add dish with old category name -> 400', await req('POST', '/api/admin/menu', { name: 'Тест', price: 10, category: 'Десертҳо' }, token), 400);
  statusIs('rename seeded category back', await req('PATCH', `/api/admin/categories/${dessertCat.id}`, { name: 'Десертҳо' }, token), 200);
  statusIs('rename category to existing name -> 409', await req('PATCH', `/api/admin/categories/${dessertCat.id}`, { name: 'Салатҳо' }, token), 409);
  statusIs('category patch missing -> 404', await req('PATCH', '/api/admin/categories/999999', { name: 'Тест' }, token), 404);

  console.log('9) Reviews & messages');
  r = await req('POST', '/api/reviews', { name: 'Меҳмони тестӣ', rating: 5, text: 'Хеле хуб буд, ташаккур!' });
  statusIs('create review', r, 201);
  const reviewId = r.data.review.id;
  check('new review marked pending', r.data.pending === true);
  r = await req('GET', '/api/reviews');
  check('new review hidden until approved', !r.data.reviews.some((x) => x.id === reviewId));
  r = await req('GET', '/api/admin/stats', undefined, token);
  check('stats count pending reviews', r.data.stats.reviewsPending >= 1, String(r.data.stats.reviewsPending));
  statusIs('approve review', await req('PATCH', `/api/admin/reviews/${reviewId}`, { approved: true }, token), 200);
  r = await req('GET', '/api/reviews');
  check('approved review visible publicly', r.data.reviews.some((x) => x.id === reviewId));
  statusIs('hide review', await req('PATCH', `/api/admin/reviews/${reviewId}`, { approved: false }, token), 200);
  r = await req('GET', '/api/reviews');
  check('hidden review not public', !r.data.reviews.some((x) => x.id === reviewId));
  statusIs('show review', await req('PATCH', `/api/admin/reviews/${reviewId}`, { approved: true }, token), 200);
  statusIs('delete review', await req('DELETE', `/api/admin/reviews/${reviewId}`, undefined, token), 200);
  statusIs('review validation', await req('POST', '/api/reviews', { name: 'A', rating: 9, text: 'x' }), 400);
  statusIs('create message', await req('POST', '/api/contact', { name: 'Меҳмони тестӣ', phone: '+992 90 555 44 33', message: 'Салом, савол дорам' }), 201);
  r = await req('GET', '/api/admin/messages', undefined, token);
  check('admin sees message', r.data.messages.some((m) => m.name === 'Меҳмони тестӣ'));
  const msgId = r.data.messages.find((m) => m.name === 'Меҳмони тестӣ').id;
  statusIs('delete message', await req('DELETE', `/api/admin/messages/${msgId}`, undefined, token), 200);
  statusIs('contact validation', await req('POST', '/api/contact', { name: 'A', message: 'x' }), 400);

  console.log('10) Persistence across server restart');
  statusIs('block slot for persistence test', await req('POST', '/api/admin/slots/block', { date: day3, time: '18:00', blocked: true }, token), 200);
  r = await req('POST', '/api/admin/categories', { name: 'Мавсимӣ' }, token);
  statusIs('add persistent category', r, 201);
  const persistCat = r.data.category;
  r = await req('POST', '/api/admin/menu', { name: 'Таоми мавсимӣ', description: 'Мавсимӣ', price: 111, category: 'Мавсимӣ', image: '/images/food.jpg' }, token);
  statusIs('add persistent dish', r, 201);
  const persistDish = r.data.item;
  r = await req('GET', '/api/admin/stats', undefined, token);
  const before = r.data.stats;
  r = await req('GET', `/api/availability?date=${day3}`);
  const beforeSlot = r.data.slots.find((s) => s.time === '18:00');

  await stopServer();
  if (USE_PG) {
    const c = new pg.Client(pgClientConfig(PG_URL));
    await c.connect();
    const rows = (await c.query("SELECT code FROM reservations WHERE code = $1", [firstRes.code])).rows;
    const rows2 = (await c.query('SELECT code, total FROM orders WHERE code = $1', [order1.code])).rows;
    const rows3 = (await c.query('SELECT name FROM menu_items WHERE id = $1', [persistDish.id])).rows;
    await c.end();
    check('rows exist in PostgreSQL while server is stopped', rows.length === 1 && rows2.length === 1 && rows2[0].total === 368 && rows3.length === 1 && rows3[0].name === 'Таоми мавсимӣ', JSON.stringify({ rows, rows2, rows3 }));
  } else {
    check('database file exists on disk', fs.existsSync(`${DATA_DIR}/royal.db`));
  }
  await startServer();

  r = await req('GET', '/api/health');
  statusIs('server healthy after restart', r, 200);
  r = await req('GET', '/api/menu');
  check('menu items persisted after restart', r.data.items.length === before.menuTotal, `${r.data.items.length} vs ${before.menuTotal}`);
  check('persistent dish and category survived restart', r.data.items.some((i) => i.id === persistDish.id && i.price === 111 && i.category === 'Мавсимӣ') && r.data.categories.includes('Мавсимӣ'));
  r = await req('GET', `/api/availability?date=${day3}`);
  const afterSlot = r.data.slots.find((s) => s.time === '18:00');
  check('blocked slot persisted after restart', afterSlot.blocked && !afterSlot.available && beforeSlot.blocked);
  statusIs('blocked slot still rejects reservation after restart', await resv('Тест', '+992 90 300 00 01', day3, '18:00', 2), 409);
  statusIs('opened slot still accepts after restart', await resv('Тест', '+992 90 300 00 02', day3, '19:00', 2), 201);

  r = await req('POST', '/api/admin/login', { password: ADMIN_PASSWORD });
  statusIs('admin login after restart', r, 200);
  const token2 = r.data.token;
  r = await req('GET', '/api/admin/stats', undefined, token2);
  check('stats persisted (orders, reservations, revenue)', r.data.stats.ordersTotal === before.ordersTotal && r.data.stats.reservationsTotal === before.reservationsTotal + 1 && r.data.stats.revenue === before.revenue, `before=${JSON.stringify(before)} after=${JSON.stringify(r.data.stats)}`);
  r = await req('GET', '/api/admin/orders', undefined, token2);
  check('orders persisted with items and statuses', r.data.orders.some((o) => o.code === order1.code && o.status === 'delivered' && o.total === 368 && o.items.length === 2) && r.data.orders.some((o) => o.code === order2.code && o.status === 'new'));
  r = await req('GET', '/api/admin/reservations', undefined, token2);
  check('reservations persisted with statuses', r.data.reservations.some((x) => x.code === firstRes.code && x.status === 'cancelled') && r.data.reservations.filter((x) => x.status === 'new').length >= 8);
  const someRes = r.data.reservations.find((x) => x.status === 'new');
  statusIs('admin can change reservation status after restart', await req('PATCH', `/api/admin/reservations/${someRes.id}`, { status: 'confirmed' }, token2), 200);
  r = await req('GET', '/api/admin/orders', undefined, token2);
  const someOrd = r.data.orders.find((o) => o.status === 'new');
  statusIs('admin can change order status after restart', await req('PATCH', `/api/admin/orders/${someOrd.id}`, { status: 'preparing' }, token2), 200);
  r = await req('GET', '/api/admin/categories', undefined, token2);
  check('categories persisted', r.data.categories.some((c) => c.name === 'Мавсимӣ' && c.count === 1) && r.data.categories.length === 7);
  // Cleanup the persistent test category + dish to keep DB usable
  statusIs('cleanup persistent dish', await req('DELETE', `/api/admin/menu/${persistDish.id}`, undefined, token2), 200);
  statusIs('cleanup persistent category', await req('DELETE', `/api/admin/categories/${persistCat.id}`, undefined, token2), 200);

  console.log('11) Parallel reservations cannot overfill a slot');
  const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => resv(`Параллел ${i}`, `+992 90 400 00 ${String(i).padStart(2, '0')}`, day3, '21:00', 2)));
  const accepted = burst.filter((x) => x.status === 201).length;
  const full = burst.filter((x) => x.status === 409).length;
  check('exactly 8 of 12 parallel bookings accepted', accepted === 8 && full === 4, `accepted=${accepted} full=${full}`);
  r = await req('GET', `/api/availability?date=${day3}`);
  check('slot shows 8 booked after burst', r.data.slots.find((s) => s.time === '21:00').booked === 8);

  console.log('12) Past slots, admin reactivation, errors, SEO files, headers');
  statusIs('past date rejected', await resv('Тест', '+992 90 500 00 01', dstr(-1), '19:00'), 400);
  r = await req('GET', `/api/availability?date=${today}`);
  check('availability reports past flag', r.data.slots.every((s) => typeof s.past === 'boolean' && (!s.past || !s.available)));
  r = await req('GET', `/api/availability?date=${bookDay}`);
  check('future day has no past slots', r.data.slots.every((s) => s.past === false));
  const pastSlot = (await req('GET', `/api/availability?date=${today}`)).data.slots.find((s) => s.past);
  if (pastSlot) statusIs('slot that already passed today -> 400', await resv('Тест', '+992 90 500 00 02', today, pastSlot.time), 400);

  // day3 21:00 is full (8/8) after section 11: cancel one, refill the seat, then reactivation must be refused.
  r = await req('GET', '/api/admin/reservations', undefined, token2);
  const burstRes = r.data.reservations.filter((x) => x.date === day3 && x.time === '21:00' && x.status !== 'cancelled');
  statusIs('cancel one booking in a full slot', await req('PATCH', `/api/admin/reservations/${burstRes[0].id}`, { status: 'cancelled' }, token2), 200);
  statusIs('freed seat can be booked', await resv('Нав Меҳмон', '+992 90 500 00 03', day3, '21:00', 2), 201);
  r = await req('PATCH', `/api/admin/reservations/${burstRes[0].id}`, { status: 'confirmed' }, token2);
  statusIs('reactivating into a full slot -> 409', r, 409);
  r = await req('GET', `/api/availability?date=${day3}`);
  check('slot still holds exactly 8', r.data.slots.find((s) => s.time === '21:00').booked === 8);
  statusIs('unknown reservation id -> 404', await req('PATCH', '/api/admin/reservations/999999', { status: 'confirmed' }, token2), 404);

  let raw = await fetch(BASE + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  let rawText = await raw.text();
  check('malformed JSON -> 400 JSON without stack trace', raw.status === 400 && /^\{/.test(rawText) && !/at |node_modules|\\/.test(rawText), `${raw.status} ${rawText.slice(0, 120)}`);
  raw = await fetch(BASE + '/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(120000) }) });
  check('too large body -> 413 JSON', raw.status === 413 && (await raw.json()).ok === false);
  raw = await fetch(BASE + '/no-such-page');
  rawText = await raw.text();
  check('unknown page -> custom 404 page', raw.status === 404 && /Саҳифа ёфт нашуд/.test(rawText));
  r = await req('GET', '/api/no-such-thing');
  check('unknown API -> 404 JSON', r.status === 404 && r.data && r.data.ok === false);

  raw = await fetch(BASE + '/robots.txt');
  rawText = await raw.text();
  check('robots.txt hides admin and lists sitemap', raw.status === 200 && /Disallow: \/admin/.test(rawText) && /Sitemap: http/.test(rawText));
  raw = await fetch(BASE + '/sitemap.xml');
  check('sitemap.xml served', raw.status === 200 && /<urlset/.test(await raw.text()));
  raw = await fetch(BASE + '/manifest.webmanifest');
  check('web manifest served', raw.status === 200);
  raw = await fetch(BASE + '/icons/icon-192.png');
  check('app icon served with long cache', raw.status === 200 && /max-age=604800/.test(raw.headers.get('cache-control') || ''));
  raw = await fetch(BASE + '/');
  rawText = await raw.text();
  check('home page has canonical + Open Graph + JSON-LD', !rawText.includes('%SITE_URL%') && /rel="canonical" href="http/.test(rawText) && /og:image" content="http/.test(rawText) && /application\/ld\+json/.test(rawText));
  check('security headers (CSP, Permissions-Policy)', /default-src 'self'/.test(raw.headers.get('content-security-policy') || '') && !!raw.headers.get('permissions-policy'));
  raw = await fetch(BASE + '/js/app.js');
  check('static files are gzip-compressed', raw.headers.get('content-encoding') === 'gzip');

  r = await req('GET', '/api/reviews');
  check('reviews include rating stats', r.data.stats && r.data.stats.count === r.data.reviews.length && r.data.stats.avg >= 1 && r.data.stats.avg <= 5, JSON.stringify(r.data.stats));

  check('no server stderr output', serverErr.trim() === '', serverErr.slice(0, 300));
  await stopServer();
}

let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err;
  console.log('FATAL:', err && err.stack ? err.stack : err);
  await stopServer();
}

if (fatal || failures.length) {
  console.log(`\nRESULT: FAILED — ${passed} passed, ${failures.length} failed${fatal ? ' (fatal error)' : ''}`);
  failures.forEach((f) => console.log(' - ' + f));
  process.exitCode = 1;
} else {
  console.log(`\nRESULT: ALL PASSED — ${passed} checks${USE_PG ? ' (PostgreSQL)' : ' (SQLite)'}`);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  if (USE_PG) await resetPg();
}
