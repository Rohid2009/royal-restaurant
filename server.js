'use strict';

const express = require('express');
const compression = require('compression');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { createDb, loadEnvFile } = require('./db');

loadEnvFile(path.join(__dirname, '.env'));

/* All dates and times (today, open hours, past slots) follow the restaurant's clock,
 * not the hosting server's (Render runs in UTC). */
process.env.TZ = process.env.TZ || 'Asia/Dushanbe';
const SITE_URL = (process.env.SITE_URL || '').replace(/\/+$/, '');
const MIN_LEAD_MINUTES = 30; // a table for today can be booked at least 30 minutes ahead

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
/* No built-in default password: if ADMIN_PASSWORD is not set, a random one is
 * generated on every start and printed once in the server log. */
const ADMIN_PASSWORD_SET = !!process.env.ADMIN_PASSWORD;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATABASE_URL = process.env.DATABASE_URL || '';
const TOKEN_TTL = 12 * 60 * 60 * 1000;

const SLOTS = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];
const CATEGORIES = ['Пеш аз таом', 'Салатҳо', 'Таомҳои асосӣ', 'Пицца ва Паста', 'Десертҳо', 'Нӯшокиҳо'];
const SLOT_CAPACITY = 8;
const RES_STATUSES = ['new', 'confirmed', 'cancelled'];
const ORD_STATUSES = ['new', 'preparing', 'delivered', 'cancelled'];

/* ------------------------------------------------------------------ */
/* Database: Supabase PostgreSQL when DATABASE_URL is set, SQLite otherwise */
/* ------------------------------------------------------------------ */

const db = createDb({ dataDir: DATA_DIR, databaseUrl: DATABASE_URL });

const SEED_MENU = [
  ['Стейки Signature', 'Гӯшти нарми гов бо сабзавоти мавсимӣ ва соуси махсус.', 145, 'Таомҳои асосӣ', '/images/steak.jpg', 'Хит'],
  ['Кебаби махсус', 'Гӯшти гӯсфанд дар оташи кӯза, бо пиёзи бирён ва лаваш.', 95, 'Таомҳои асосӣ', '/images/kebab.jpg', 'Хит'],
  ['Оши палав', 'Палав бо биринҷи деҳқонӣ, гӯшти гов ва сабзӣ.', 68, 'Таомҳои асосӣ', '/images/rice.jpg', 'Миллӣ'],
  ['Лососи гулмолӣ', 'Моҳии лосос бо лимон, сабзавоти бухор ва соуси заъфарон.', 130, 'Таомҳои асосӣ', '/images/salmon.jpg', null],
  ['Бургери Royal', 'Гӯшти гови маҳин, панири чеддар, сабзавот ва соуси махсус.', 65, 'Таомҳои асосӣ', '/images/burger.jpg', 'Нав'],
  ['Пастаи Италиявӣ', 'Пастаи тару тоза бо соуси ғафси хоса ва гиёҳҳои хушбӯй.', 78, 'Пицца ва Паста', '/images/pasta.jpg', null],
  ['Пиццаи Классикӣ', 'Қабати борики хамир, панири моцарелла ва маҳсулоти тару тоза.', 85, 'Пицца ва Паста', '/images/pizza.jpg', 'Машҳур'],
  ['Салати Сабз', 'Сабзавоти тару тоза, авакадо ва соуси хонагӣ.', 52, 'Салатҳо', '/images/salad.jpg', 'Вегетарианӣ'],
  ['Салати Қайсар', 'Салати классикии қайсар бо мурғи бирён ва панири пармезан.', 58, 'Салатҳо', '/images/caesar.jpg', null],
  ['Шӯрбои гӯштӣ', 'Шӯрбои ғафси гӯшт бо сабзавоти реза ва гиёҳҳои хушбӯй.', 42, 'Пеш аз таом', '/images/soup.jpg', null],
  ['Брускеттаи гӯҷа', 'Нӯни бирён бо гӯҷа, райҳон ва зайтуни тару тоза.', 38, 'Пеш аз таом', '/images/bruschetta.jpg', 'Нав'],
  ['Десерти Шоколадӣ', 'Десерти нозук бо шоколади талх ва меваҳои мавсимӣ.', 45, 'Десертҳо', '/images/dessert.jpg', null],
  ['Чизкейки Нью-Йорк', 'Чизкейки классикӣ бо соуси тут ва шафтолу.', 48, 'Десертҳо', '/images/cheesecake.jpg', null],
  ['Тирамису', 'Десерти итолиёвӣ бо қаҳваи эспрессо ва маскарпоне.', 44, 'Десертҳо', '/images/tiramisu.jpg', null],
  ['Нӯшокии Signature', 'Нӯшокии хонагии тароватбахш бо меваҳои табиӣ.', 30, 'Нӯшокиҳо', '/images/drink.jpg', null],
  ['Коктейли Royal', 'Коктейли мевагӣ бо портокал, грепфрут ва наъно.', 36, 'Нӯшокиҳо', '/images/cocktail.jpg', null],
  ['Латтеи қаҳва', 'Қаҳваи арабии тару тоза бо шири бухоршуда.', 28, 'Нӯшокиҳо', '/images/coffee.jpg', null],
  ['Чойи гиёҳӣ', 'Чойи гиёҳҳои кӯҳӣ бо занҷабил ва асал.', 22, 'Нӯшокиҳо', '/images/tea.jpg', null],
];

const SEED_REVIEWS = [
  ['Фарҳод Назаров', 5, 'Таомҳо воқеан маззандор буданд! Хидмат дар сатҳи олӣ, фазо хеле зебо. Ҳатман бори дигар меоем.'],
  ['Мадина Каримова', 5, 'Барои зодрӯзи модарам миз ҷойгир кардем. Ҳама чиз ба дараҷаи олӣ буд — аз таомҳо то ороиш.'],
  ['Алишер Раҳимов', 5, 'Беҳтарин стейк дар Душанбе! Ошпазон воқеан устод аст.'],
  ['Зарина Саидова', 5, 'Фазои гарм ва ором. Қаҳва ва десертҳо махсусанд.'],
  ['Рустам Шарипов', 4, 'Пицца хеле болаззат буд. Нархҳо мувофиқи сифат.'],
];

async function seedIfEmpty() {
  const menuCount = (await db.get('SELECT COUNT(*) AS c FROM menu_items')).c;
  if (menuCount === 0) {
    for (let i = 0; i < SEED_MENU.length; i++) {
      const m = SEED_MENU[i];
      await db.run('INSERT INTO menu_items (name, description, price, category, image, badge, sort) VALUES (?, ?, ?, ?, ?, ?, ?)', [m[0], m[1], m[2], m[3], m[4], m[5], i + 1]);
    }
  }
  const revCount = (await db.get('SELECT COUNT(*) AS c FROM reviews')).c;
  if (revCount === 0) {
    for (const r of SEED_REVIEWS) {
      await db.run('INSERT INTO reviews (name, rating, text, approved) VALUES (?, ?, ?, 1)', [r[0], r[1], r[2]]);
    }
  }
  const catCount = (await db.get('SELECT COUNT(*) AS c FROM categories')).c;
  if (catCount === 0) {
    for (let i = 0; i < CATEGORIES.length; i++) {
      await db.run('INSERT INTO categories (name, sort) VALUES (?, ?) ON CONFLICT DO NOTHING', [CATEGORIES[i], i + 1]);
    }
  }
  // Make sure every category used by a menu item exists (e.g. old databases).
  const known = new Set((await db.all('SELECT name FROM categories')).map((r) => r.name));
  let maxSort = (await db.get('SELECT COALESCE(MAX(sort), 0) AS m FROM categories')).m;
  for (const row of await db.all('SELECT DISTINCT category FROM menu_items')) {
    if (row.category && !known.has(row.category)) {
      maxSort += 1;
      await db.run('INSERT INTO categories (name, sort) VALUES (?, ?) ON CONFLICT DO NOTHING', [row.category, maxSort]);
      known.add(row.category);
    }
  }
}

/* ------------------------------------------------------------------ */
/* App & helpers                                                       */
/* ------------------------------------------------------------------ */

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '100kb' }));

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: https:",
  'frame-src https://www.openstreetmap.org',
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

/* Express 4 does not catch rejected promises: wrap every async handler. */
const wrap = (fn) => (req, res) => {
  Promise.resolve(fn(req, res)).catch((err) => {
    console.error(`[error] ${req.method} ${req.path}:`, err && err.message ? err.message : err);
    if (!res.headersSent) fail(res, 500, 'Хатои сервер. Лутфан баъдтар кӯшиш кунед.');
  });
};

const PHONE_RE = /^\+?[\d\s\-()]{7,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function clean(v, max = 500) {
  return String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function intVal(v) {
  const n = Number(v);
  return Number.isInteger(n) ? n : NaN;
}
function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function makeCode(prefix) {
  return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}
function fail(res, status, error) {
  return res.status(status).json({ ok: false, error });
}
async function categoryExists(name) {
  return !!(await db.get('SELECT id FROM categories WHERE name = ?', [name]));
}
async function categoryNameTaken(name, excludeId = 0) {
  const target = String(name).trim().toLowerCase();
  const rows = await db.all('SELECT id, name FROM categories WHERE id != ?', [excludeId]);
  return rows.some((r) => r.name.trim().toLowerCase() === target);
}
async function isSlotBlocked(date, time) {
  return !!(await db.get("SELECT id FROM blocked_slots WHERE date = ? AND (time = ? OR time = ?)", [date, time, 'all']));
}
/* True when the slot has already started (or starts in less than MIN_LEAD_MINUTES). */
function isSlotPast(date, time) {
  const today = localDate(0);
  if (date < today) return true;
  if (date > today) return false;
  const now = new Date();
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m < now.getHours() * 60 + now.getMinutes() + MIN_LEAD_MINUTES;
}
async function slotState(date) {
  const blockedRows = (await db.all('SELECT time FROM blocked_slots WHERE date = ?', [date])).map((r) => r.time);
  const blockedAll = blockedRows.includes('all');
  const counts = new Map((await db.all("SELECT time, COUNT(*) AS c FROM reservations WHERE date = ? AND status != 'cancelled' GROUP BY time", [date])).map((r) => [r.time, Number(r.c)]));
  return { blockedAll, slots: SLOTS.map((t) => {
    const booked = counts.get(t) || 0;
    const blocked = blockedAll || blockedRows.includes(t);
    const full = booked >= SLOT_CAPACITY;
    const past = isSlotPast(date, t);
    return { time: t, booked, capacity: SLOT_CAPACITY, blocked, full, past, available: !blocked && !full && !past };
  }) };
}

/* Runs reservation checks and inserts strictly one after another (single server process). */
let reservationQueue = Promise.resolve();
function serializeReservations(fn) {
  const run = reservationQueue.then(fn, fn);
  reservationQueue = run.catch(() => {});
  return run;
}

const buckets = new Map();
function allow(ip, key, limit, windowMs) {
  const k = `${ip}:${key}`;
  const now = Date.now();
  let b = buckets.get(k);
  if (!b || now - b.start > windowMs) {
    b = { start: now, count: 0 };
    buckets.set(k, b);
  }
  b.count += 1;
  if (buckets.size > 5000) buckets.clear();
  return b.count <= limit;
}

const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
function sign(payload) {
  return crypto.createHmac('sha256', TOKEN_SECRET).update(String(payload)).digest('hex');
}
function makeToken() {
  const exp = Date.now() + TOKEN_TTL;
  return `${exp}.${sign(exp)}`;
}
function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [exp, sig] = t.split('.');
  if (!exp || !sig || !/^\d+$/.test(exp)) return fail(res, 401, 'Воридшавӣ лозим аст.');
  const expected = sign(exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok || Number(exp) < Date.now()) return fail(res, 401, 'Воридшавӣ лозим аст.');
  next();
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString(), db: db.kind }));

async function listCategories() {
  return (await db.all('SELECT name FROM categories ORDER BY sort, id')).map((r) => r.name);
}

app.get('/api/menu', wrap(async (req, res) => {
  const category = clean(req.query.category, 60);
  const search = clean(req.query.search, 80).toLowerCase();
  const rows = await db.all('SELECT id, name, description, price, category, image, badge, available FROM menu_items WHERE available = 1 ORDER BY sort, id');
  let items = rows;
  if (category && await categoryExists(category)) items = items.filter((i) => i.category === category);
  if (search) items = items.filter((i) => (i.name + ' ' + i.description).toLowerCase().includes(search));
  res.json({ ok: true, items, categories: await listCategories() });
}));

app.get('/api/availability', wrap(async (req, res) => {
  const date = clean(req.query.date, 10);
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст нависед.');
  const state = await slotState(date);
  res.json({ ok: true, date, slots: state.slots });
}));

app.post('/api/reservations', wrap(async (req, res) => {
  if (!allow(req.ip, 'reservation', 40, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд дархостҳо. Лутфан баъдтар кӯшиш кунед.');
  const name = clean(req.body.name, 80);
  const phone = clean(req.body.phone, 30);
  const date = clean(req.body.date, 10);
  const time = clean(req.body.time, 5);
  const guests = intVal(req.body.guests);
  const notes = clean(req.body.notes, 400);

  if (name.length < 2) return fail(res, 400, 'Лутфан ном ва насаби худро нависед.');
  if (!PHONE_RE.test(phone)) return fail(res, 400, 'Рақами телефон дуруст нест.');
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст интихоб кунед.');
  if (date < localDate(0)) return fail(res, 400, 'Санаи гузаштаро интихоб кардан мумкин нест.');
  if (date > localDate(90)) return fail(res, 400, 'Мизро то 90 рӯз пешакӣ ҷойгир кардан мумкин аст.');
  if (!SLOTS.includes(time)) return fail(res, 400, 'Вақти дуруст интихоб кунед.');
  if (!Number.isInteger(guests) || guests < 1 || guests > 20) return fail(res, 400, 'Шумораи меҳмонон аз 1 то 20 бошад.');
  if (isSlotPast(date, time)) return fail(res, 400, 'Ин вақт аллакай гузаштааст ё хеле наздик аст. Лутфан вақти дертарро интихоб кунед.');
  // Check-then-insert runs one request at a time, so parallel bookings cannot overfill a slot.
  const code = makeCode('RSV');
  const rejected = await serializeReservations(async () => {
    if (await isSlotBlocked(date, time)) return 'Ин вақт баста аст. Лутфан вақти дигар интихоб кунед.';
    const duplicate = await db.get("SELECT id FROM reservations WHERE phone = ? AND date = ? AND time = ? AND status != 'cancelled'", [phone, date, time]);
    if (duplicate) return 'Шумо барои ин сана ва вақт аллакай миз ҷойгир кардаед.';
    const taken = (await db.get("SELECT COUNT(*) AS c FROM reservations WHERE date = ? AND time = ? AND status != 'cancelled'", [date, time])).c;
    if (taken >= SLOT_CAPACITY) return 'Ин вақт барои ин сана пур шуд. Лутфан вақти дигар интихоб кунед.';
    await db.run('INSERT INTO reservations (code, name, phone, date, time, guests, notes) VALUES (?, ?, ?, ?, ?, ?, ?)', [code, name, phone, date, time, guests, notes]);
    return null;
  });
  if (rejected) return fail(res, 409, rejected);
  const row = await db.get('SELECT id, code, name, phone, date, time, guests, notes, status, created_at FROM reservations WHERE code = ?', [code]);
  res.status(201).json({ ok: true, code, reservation: row });
}));

app.post('/api/orders', wrap(async (req, res) => {
  if (!allow(req.ip, 'order', 30, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд дархостҳо. Лутфан баъдтар кӯшиш кунед.');
  const name = clean(req.body.name, 80);
  const phone = clean(req.body.phone, 30);
  const type = req.body.type === 'delivery' ? 'delivery' : 'pickup';
  const address = clean(req.body.address, 300);
  const notes = clean(req.body.notes, 400);
  const rawItems = Array.isArray(req.body.items) ? req.body.items : [];

  if (name.length < 2) return fail(res, 400, 'Лутфан ном ва насаби худро нависед.');
  if (!PHONE_RE.test(phone)) return fail(res, 400, 'Рақами телефон дуруст нест.');
  if (type === 'delivery' && address.length < 5) return fail(res, 400, 'Барои расонидан суроғаро нависед.');
  if (rawItems.length === 0 || rawItems.length > 50) return fail(res, 400, 'Сабади фармоиш холӣ аст.');

  const merged = new Map();
  for (const it of rawItems) {
    const id = intVal(it && it.id);
    const qty = intVal(it && it.qty);
    if (!Number.isInteger(id) || !Number.isInteger(qty) || qty < 1 || qty > 20) return fail(res, 400, 'Миқдори нодуруст дар сабад.');
    merged.set(id, (merged.get(id) || 0) + qty);
  }
  const lines = [];
  let total = 0;
  for (const [id, qty] of merged) {
    const item = await db.get('SELECT id, name, price, available FROM menu_items WHERE id = ?', [id]);
    if (!item || !item.available) return fail(res, 400, 'Яке аз таомҳо феълан дастрас нест. Сабадро навсозӣ кунед.');
    if (qty > 20) return fail(res, 400, 'Миқдори як таом аз 20 зиёд бошад, лутфан бо мо занг занед.');
    lines.push({ id: item.id, name: item.name, price: item.price, qty });
    total += item.price * qty;
  }
  if (total <= 0) return fail(res, 400, 'Маблағи фармоиш нодуруст аст.');

  const code = makeCode('ORD');
  await db.run('INSERT INTO orders (code, name, phone, type, address, notes, items, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [code, name, phone, type, type === 'delivery' ? address : '', notes, JSON.stringify(lines), total]);
  const row = await db.get('SELECT id, code, total, status, created_at FROM orders WHERE code = ?', [code]);
  res.status(201).json({ ok: true, code, total, items: lines, order: row });
}));

app.get('/api/reviews', wrap(async (req, res) => {
  const rows = await db.all('SELECT id, name, rating, text, created_at FROM reviews WHERE approved = 1 ORDER BY id DESC LIMIT 30');
  const agg = await db.get('SELECT COUNT(*) AS c, COALESCE(AVG(rating), 0) AS a FROM reviews WHERE approved = 1');
  res.json({ ok: true, reviews: rows, stats: { count: Number(agg.c), avg: Math.round(Number(agg.a) * 10) / 10 } });
}));

app.post('/api/reviews', wrap(async (req, res) => {
  if (!allow(req.ip, 'review', 20, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд дархостҳо. Лутфан баъдтар кӯшиш кунед.');
  const name = clean(req.body.name, 60);
  const rating = intVal(req.body.rating);
  const text = clean(req.body.text, 600);
  if (name.length < 2) return fail(res, 400, 'Лутфан номи худро нависед.');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(res, 400, 'Баҳо аз 1 то 5 бошад.');
  if (text.length < 5) return fail(res, 400, 'Тақриз хеле кӯтоҳ аст.');
  // New reviews wait for admin approval in /admin before they appear on the site.
  const id = await db.insert('INSERT INTO reviews (name, rating, text, approved) VALUES (?, ?, ?, 0)', [name, rating, text]);
  const row = await db.get('SELECT id, name, rating, text, created_at FROM reviews WHERE id = ?', [id]);
  res.status(201).json({ ok: true, pending: true, review: row });
}));

app.post('/api/contact', wrap(async (req, res) => {
  if (!allow(req.ip, 'contact', 15, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд дархостҳо. Лутфан баъдтар кӯшиш кунед.');
  const name = clean(req.body.name, 80);
  const phone = clean(req.body.phone, 30);
  const message = clean(req.body.message, 1000);
  if (name.length < 2) return fail(res, 400, 'Лутфан номи худро нависед.');
  if (phone && !PHONE_RE.test(phone)) return fail(res, 400, 'Рақами телефон дуруст нест.');
  if (message.length < 5) return fail(res, 400, 'Паём хеле кӯтоҳ аст.');
  await db.run('INSERT INTO messages (name, phone, message) VALUES (?, ?, ?)', [name, phone, message]);
  res.status(201).json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/* Admin API                                                           */
/* ------------------------------------------------------------------ */

app.post('/api/admin/login', (req, res) => {
  if (!allow(req.ip, 'login', 8, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд кӯшишҳо. Лутфан баъдтар кӯшиш кунед.');
  const password = String(req.body.password ?? '');
  const a = crypto.createHash('sha256').update(password).digest();
  const b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  if (!crypto.timingSafeEqual(a, b)) return fail(res, 401, 'Рамз нодуруст аст.');
  res.json({ ok: true, token: makeToken() });
});

app.get('/api/admin/stats', auth, wrap(async (req, res) => {
  const one = async (sql, params = []) => await db.get(sql, params);
  const today = localDate(0);
  res.json({
    ok: true,
    stats: {
      reservationsTotal: (await one('SELECT COUNT(*) AS c FROM reservations')).c,
      reservationsPending: (await one("SELECT COUNT(*) AS c FROM reservations WHERE status = 'new'")).c,
      reservationsToday: (await one('SELECT COUNT(*) AS c FROM reservations WHERE date = ?', [today])).c,
      ordersTotal: (await one('SELECT COUNT(*) AS c FROM orders')).c,
      ordersPending: (await one("SELECT COUNT(*) AS c FROM orders WHERE status IN ('new','preparing')")).c,
      revenue: (await one("SELECT COALESCE(SUM(total), 0) AS s FROM orders WHERE status != 'cancelled'")).s,
      reviewsTotal: (await one('SELECT COUNT(*) AS c FROM reviews')).c,
      reviewsPending: (await one('SELECT COUNT(*) AS c FROM reviews WHERE approved = 0')).c,
      reviewsAvg: Math.round((await one('SELECT COALESCE(AVG(rating), 0) AS a FROM reviews')).a * 10) / 10,
      messagesTotal: (await one('SELECT COUNT(*) AS c FROM messages')).c,
      menuTotal: (await one('SELECT COUNT(*) AS c FROM menu_items')).c,
      menuUnavailable: (await one('SELECT COUNT(*) AS c FROM menu_items WHERE available = 0')).c,
    },
  });
}));

app.get('/api/admin/reservations', auth, wrap(async (req, res) => {
  res.json({ ok: true, reservations: await db.all('SELECT * FROM reservations ORDER BY id DESC LIMIT 300') });
}));
app.patch('/api/admin/reservations/:id', auth, wrap(async (req, res) => {
  const id = intVal(req.params.id);
  const status = String(req.body.status || '');
  if (!RES_STATUSES.includes(status)) return fail(res, 400, 'Ҳолати нодуруст.');
  // Restoring a cancelled booking must not push its slot over capacity.
  const rejected = await serializeReservations(async () => {
    const row = await db.get('SELECT id, date, time, status FROM reservations WHERE id = ?', [id]);
    if (!row) return [404, 'Ҷойгиркунӣ ёфт нашуд.'];
    if (row.status === 'cancelled' && status !== 'cancelled') {
      const taken = Number((await db.get("SELECT COUNT(*) AS c FROM reservations WHERE date = ? AND time = ? AND status != 'cancelled'", [row.date, row.time])).c);
      if (taken >= SLOT_CAPACITY) return [409, 'Ин вақт аллакай пур аст — ҷойгиркуниро барқарор кардан мумкин нест.'];
    }
    await db.run('UPDATE reservations SET status = ? WHERE id = ?', [status, id]);
    return null;
  });
  if (rejected) return fail(res, rejected[0], rejected[1]);
  res.json({ ok: true });
}));

app.get('/api/admin/orders', auth, wrap(async (req, res) => {
  const rows = await db.all('SELECT * FROM orders ORDER BY id DESC LIMIT 300');
  res.json({ ok: true, orders: rows.map((o) => ({ ...o, items: JSON.parse(o.items) })) });
}));
app.patch('/api/admin/orders/:id', auth, wrap(async (req, res) => {
  const id = intVal(req.params.id);
  const status = String(req.body.status || '');
  if (!ORD_STATUSES.includes(status)) return fail(res, 400, 'Ҳолати нодуруст.');
  const info = await db.run('UPDATE orders SET status = ? WHERE id = ?', [status, id]);
  if (!info.changes) return fail(res, 404, 'Фармоиш ёфт нашуд.');
  res.json({ ok: true });
}));

app.get('/api/admin/menu', auth, wrap(async (req, res) => {
  res.json({ ok: true, items: await db.all('SELECT * FROM menu_items ORDER BY sort, id'), categories: await listCategories() });
}));

/* ---------- Admin: categories ---------- */
app.get('/api/admin/categories', auth, wrap(async (req, res) => {
  const rows = await db.all("SELECT c.id, c.name, c.sort, (SELECT COUNT(*) FROM menu_items m WHERE m.category = c.name) AS count FROM categories c ORDER BY c.sort, c.id");
  res.json({ ok: true, categories: rows });
}));
app.post('/api/admin/categories', auth, wrap(async (req, res) => {
  const name = clean(req.body.name, 40);
  if (name.length < 2) return fail(res, 400, 'Номи категорияро нависед.');
  if (await categoryNameTaken(name)) return fail(res, 409, 'Ин категория аллакай ҳаст.');
  const sort = ((await db.get('SELECT COALESCE(MAX(sort), 0) AS m FROM categories')).m || 0) + 1;
  const id = await db.insert('INSERT INTO categories (name, sort) VALUES (?, ?)', [name, sort]);
  res.status(201).json({ ok: true, category: await db.get('SELECT id, name, sort FROM categories WHERE id = ?', [id]) });
}));
app.patch('/api/admin/categories/:id', auth, wrap(async (req, res) => {
  const id = intVal(req.params.id);
  const row = await db.get('SELECT * FROM categories WHERE id = ?', [id]);
  if (!row) return fail(res, 404, 'Категория ёфт нашуд.');
  const name = clean(req.body.name, 40);
  if (name.length < 2) return fail(res, 400, 'Номи категорияро нависед.');
  if (await categoryNameTaken(name, id)) return fail(res, 409, 'Ин категория аллакай ҳаст.');
  if (name === row.name) return res.json({ ok: true, category: row });
  await db.tx(async (q) => {
    await q.run('UPDATE categories SET name = ? WHERE id = ?', [name, id]);
    await q.run('UPDATE menu_items SET category = ? WHERE category = ?', [name, row.name]);
  });
  res.json({ ok: true, category: await db.get('SELECT id, name, sort FROM categories WHERE id = ?', [id]) });
}));
app.delete('/api/admin/categories/:id', auth, wrap(async (req, res) => {
  const id = intVal(req.params.id);
  const row = await db.get('SELECT * FROM categories WHERE id = ?', [id]);
  if (!row) return fail(res, 404, 'Категория ёфт нашуд.');
  const total = (await db.get('SELECT COUNT(*) AS c FROM categories')).c;
  if (total <= 1) return fail(res, 409, 'Бояд ақалан як категория монад.');
  const used = (await db.get('SELECT COUNT(*) AS c FROM menu_items WHERE category = ?', [row.name])).c;
  if (used > 0) return fail(res, 409, `Дар ин категория ${used} таом ҳаст. Аввал онҳоро ба категорияи дигар кӯчонед ё нест кунед.`);
  await db.run('DELETE FROM categories WHERE id = ?', [id]);
  res.json({ ok: true });
}));

/* ---------- Admin: time slots availability ---------- */
app.get('/api/admin/slots', auth, wrap(async (req, res) => {
  const date = clean(req.query.date, 10);
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст нависед.');
  const state = await slotState(date);
  res.json({ ok: true, date, blockedAll: state.blockedAll, slots: state.slots });
}));
app.post('/api/admin/slots/block', auth, wrap(async (req, res) => {
  const date = clean(req.body.date, 10);
  const time = clean(req.body.time, 5) || 'all';
  const blocked = !!req.body.blocked;
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст нависед.');
  if (time !== 'all' && !SLOTS.includes(time)) return fail(res, 400, 'Вақти нодуруст.');
  await db.tx(async (q) => {
    if (time === 'all') {
      await q.run('DELETE FROM blocked_slots WHERE date = ?', [date]);
      if (blocked) await q.run('INSERT INTO blocked_slots (date, time) VALUES (?, ?)', [date, 'all']);
    } else if (blocked) {
      const all = await q.get("SELECT id FROM blocked_slots WHERE date = ? AND time = 'all'", [date]);
      if (!all) await q.run('INSERT INTO blocked_slots (date, time) VALUES (?, ?) ON CONFLICT DO NOTHING', [date, time]);
    } else {
      const all = await q.get("SELECT id FROM blocked_slots WHERE date = ? AND time = 'all'", [date]);
      if (all) {
        await q.run('DELETE FROM blocked_slots WHERE date = ?', [date]);
        for (const t of SLOTS.filter((x) => x !== time)) {
          await q.run('INSERT INTO blocked_slots (date, time) VALUES (?, ?) ON CONFLICT DO NOTHING', [date, t]);
        }
      } else {
        await q.run('DELETE FROM blocked_slots WHERE date = ? AND time = ?', [date, time]);
      }
    }
  });
  res.json({ ok: true, date, ...(await slotState(date)) });
}));
app.post('/api/admin/menu', auth, wrap(async (req, res) => {
  const name = clean(req.body.name, 100);
  const description = clean(req.body.description, 400);
  const price = intVal(req.body.price);
  const category = clean(req.body.category, 60);
  const image = clean(req.body.image, 500);
  const badge = clean(req.body.badge, 30) || null;
  if (name.length < 2) return fail(res, 400, 'Номи таомро нависед.');
  if (!Number.isInteger(price) || price < 1 || price > 100000) return fail(res, 400, 'Нархро дуруст нависед.');
  if (!(await categoryExists(category))) return fail(res, 400, 'Категорияи нодуруст.');
  if (image && !/^(\/images\/[\w.\-]+|https:\/\/[\w.\-/%~?=&]+)$/.test(image)) return fail(res, 400, 'Суроғаи расм нодуруст аст.');
  const sort = ((await db.get('SELECT COALESCE(MAX(sort), 0) AS m FROM menu_items')).m || 0) + 1;
  const id = await db.insert('INSERT INTO menu_items (name, description, price, category, image, badge, available, sort) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
    [name, description, price, category, image || '/images/food.jpg', badge, sort]);
  res.status(201).json({ ok: true, item: await db.get('SELECT * FROM menu_items WHERE id = ?', [id]) });
}));
app.patch('/api/admin/menu/:id', auth, wrap(async (req, res) => {
  const id = intVal(req.params.id);
  const row = await db.get('SELECT * FROM menu_items WHERE id = ?', [id]);
  if (!row) return fail(res, 404, 'Таом ёфт нашуд.');
  const b = req.body || {};
  const name = b.name !== undefined ? clean(b.name, 100) : row.name;
  const description = b.description !== undefined ? clean(b.description, 400) : row.description;
  const price = b.price !== undefined ? intVal(b.price) : row.price;
  const category = b.category !== undefined ? clean(b.category, 60) : row.category;
  const image = b.image !== undefined ? clean(b.image, 500) : row.image;
  const badge = b.badge !== undefined ? (clean(b.badge, 30) || null) : row.badge;
  const available = b.available !== undefined ? (b.available ? 1 : 0) : row.available;
  if (name.length < 2) return fail(res, 400, 'Номи таомро нависед.');
  if (!Number.isInteger(price) || price < 1 || price > 100000) return fail(res, 400, 'Нархро дуруст нависед.');
  if (!(await categoryExists(category))) return fail(res, 400, 'Категорияи нодуруст.');
  if (image && !/^(\/images\/[\w.\-]+|https:\/\/[\w.\-/%~?=&]+)$/.test(image)) return fail(res, 400, 'Суроғаи расм нодуруст аст.');
  await db.run('UPDATE menu_items SET name = ?, description = ?, price = ?, category = ?, image = ?, badge = ?, available = ? WHERE id = ?',
    [name, description, price, category, image, badge, available, id]);
  res.json({ ok: true, item: await db.get('SELECT * FROM menu_items WHERE id = ?', [id]) });
}));
app.delete('/api/admin/menu/:id', auth, wrap(async (req, res) => {
  const info = await db.run('DELETE FROM menu_items WHERE id = ?', [intVal(req.params.id)]);
  if (!info.changes) return fail(res, 404, 'Таом ёфт нашуд.');
  res.json({ ok: true });
}));

app.get('/api/admin/reviews', auth, wrap(async (req, res) => {
  res.json({ ok: true, reviews: await db.all('SELECT * FROM reviews ORDER BY id DESC LIMIT 200') });
}));
app.patch('/api/admin/reviews/:id', auth, wrap(async (req, res) => {
  const id = intVal(req.params.id);
  const approved = req.body.approved ? 1 : 0;
  const info = await db.run('UPDATE reviews SET approved = ? WHERE id = ?', [approved, id]);
  if (!info.changes) return fail(res, 404, 'Тақриз ёфт нашуд.');
  res.json({ ok: true });
}));
app.delete('/api/admin/reviews/:id', auth, wrap(async (req, res) => {
  const info = await db.run('DELETE FROM reviews WHERE id = ?', [intVal(req.params.id)]);
  if (!info.changes) return fail(res, 404, 'Тақриз ёфт нашуд.');
  res.json({ ok: true });
}));

app.get('/api/admin/messages', auth, wrap(async (req, res) => {
  res.json({ ok: true, messages: await db.all('SELECT * FROM messages ORDER BY id DESC LIMIT 200') });
}));
app.delete('/api/admin/messages/:id', auth, wrap(async (req, res) => {
  const info = await db.run('DELETE FROM messages WHERE id = ?', [intVal(req.params.id)]);
  if (!info.changes) return fail(res, 404, 'Паём ёфт нашуд.');
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ */
/* Static files                                                        */
/* ------------------------------------------------------------------ */

const PUBLIC_DIR = path.join(__dirname, 'public');

/* Public address of the site, for canonical links, Open Graph and the sitemap.
 * SITE_URL wins; otherwise it is taken from the request (only a plain host is trusted). */
function siteUrl(req) {
  if (SITE_URL) return SITE_URL;
  const host = String(req.get('host') || '');
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `${req.protocol}://${host}` : '';
}
const escAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let indexTemplate = null;
app.get(['/', '/index.html'], (req, res, next) => {
  try {
    if (!indexTemplate || process.env.NODE_ENV !== 'production') indexTemplate = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  } catch (e) { return next(e); }
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(indexTemplate.replaceAll('%SITE_URL%', escAttr(siteUrl(req))));
});

app.get('/robots.txt', (req, res) => {
  const base = siteUrl(req);
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n${base ? `\nSitemap: ${base}/sitemap.xml\n` : ''}`);
});
app.get('/sitemap.xml', (req, res) => {
  const base = siteUrl(req);
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${escAttr(base)}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n</urlset>\n`);
});
app.get('/favicon.ico', (req, res) => res.redirect(301, '/icons/icon-192.png'));

app.use(express.static(PUBLIC_DIR, { index: false, setHeaders: (res, filePath) => {
  // Photos and icons rarely change: let browsers keep them for a week. HTML/CSS/JS revalidate every time.
  if (/[\\/](images|icons)[\\/]/.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=604800');
  else res.setHeader('Cache-Control', 'no-cache');
} }));
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

app.use('/api', (req, res) => fail(res, 404, 'Дархост ёфт нашуд.'));
app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html')));

/* Errors (bad JSON, too large body, anything unexpected): short JSON answer, never a stack trace. */
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return fail(res, 400, 'Маълумоти фиристодашуда нодуруст аст.');
  if (err && err.type === 'entity.too.large') return fail(res, 413, 'Маълумот хеле калон аст.');
  console.error(`[error] ${req.method} ${req.path}:`, err && err.message ? err.message : err);
  if (res.headersSent) return;
  fail(res, (err && err.status >= 400 && err.status < 600) ? err.status : 500, 'Хатои сервер. Лутфан баъдтар кӯшиш кунед.');
});

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

async function main() {
  await db.init();
  await seedIfEmpty();
  const server = app.listen(PORT, HOST, () => {
    console.log(`Royal Restaurant server: http://${HOST}:${PORT}`);
    console.log(`Admin panel: http://${HOST}:${PORT}/admin`);
    console.log(`Database: ${db.isPg ? 'PostgreSQL (DATABASE_URL)' : 'SQLite (' + DATA_DIR + ')'}`);
    if (!ADMIN_PASSWORD_SET) {
      console.log(`ADMIN_PASSWORD гузошта нашудааст. Рамзи муваққатии панели идора: ${ADMIN_PASSWORD}`);
      console.log('Ин рамз ҳар бор ҳангоми бозоғозӣ иваз мешавад — ADMIN_PASSWORD-и худро дар .env ё дар хостинг гузоред.');
    } else if (ADMIN_PASSWORD === 'royal2026' || ADMIN_PASSWORD.length < 8) {
      console.log('Огоҳӣ: ADMIN_PASSWORD хеле сода аст (ё рамзи намунавӣ аст). Рамзи дарозтар ва махфӣ гузоред.');
    }
  });
  const shutdown = () => {
    server.close(() => { db.close().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('Server failed to start:', err && err.message ? err.message : err);
  process.exit(1);
});
