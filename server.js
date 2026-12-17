'use strict';

const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'royal2026';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const TOKEN_TTL = 12 * 60 * 60 * 1000;

const SLOTS = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];
const CATEGORIES = ['Пеш аз таом', 'Салатҳо', 'Таомҳои асосӣ', 'Пицца ва Паста', 'Десертҳо', 'Нӯшокиҳо'];
const SLOT_CAPACITY = 8;
const RES_STATUSES = ['new', 'confirmed', 'cancelled'];
const ORD_STATUSES = ['new', 'preparing', 'delivered', 'cancelled'];

/* ------------------------------------------------------------------ */
/* Database                                                            */
/* ------------------------------------------------------------------ */

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'royal.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec(`
CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL,
  category TEXT NOT NULL,
  image TEXT NOT NULL DEFAULT '',
  badge TEXT,
  available INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  guests INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  type TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL,
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  rating INTEGER NOT NULL,
  text TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS blocked_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(date, time)
);
`);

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

function seedIfEmpty() {
  const menuCount = db.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c;
  if (menuCount === 0) {
    const ins = db.prepare('INSERT INTO menu_items (name, description, price, category, image, badge, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
    SEED_MENU.forEach((m, i) => ins.run(m[0], m[1], m[2], m[3], m[4], m[5], i + 1));
  }
  const revCount = db.prepare('SELECT COUNT(*) AS c FROM reviews').get().c;
  if (revCount === 0) {
    const ins = db.prepare('INSERT INTO reviews (name, rating, text, approved) VALUES (?, ?, ?, 1)');
    SEED_REVIEWS.forEach((r) => ins.run(r[0], r[1], r[2]));
  }
  const catCount = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
  if (catCount === 0) {
    const ins = db.prepare('INSERT OR IGNORE INTO categories (name, sort) VALUES (?, ?)');
    CATEGORIES.forEach((c, i) => ins.run(c, i + 1));
  }
  // Make sure every category used by a menu item exists (e.g. old databases).
  const known = new Set(db.prepare('SELECT name FROM categories').all().map((r) => r.name));
  let maxSort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM categories').get().m;
  const insCat = db.prepare('INSERT OR IGNORE INTO categories (name, sort) VALUES (?, ?)');
  for (const row of db.prepare('SELECT DISTINCT category FROM menu_items').all()) {
    if (row.category && !known.has(row.category)) {
      maxSort += 1;
      insCat.run(row.category, maxSort);
      known.add(row.category);
    }
  }
}
seedIfEmpty();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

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
function categoryExists(name) {
  return !!db.prepare('SELECT id FROM categories WHERE name = ?').get(name);
}
function categoryNameTaken(name, excludeId = 0) {
  const target = String(name).trim().toLowerCase();
  return db.prepare('SELECT id, name FROM categories WHERE id != ?').all(excludeId).some((r) => r.name.trim().toLowerCase() === target);
}
function isSlotBlocked(date, time) {
  return !!db.prepare('SELECT id FROM blocked_slots WHERE date = ? AND (time = ? OR time = ?)').get(date, time, 'all');
}
function slotState(date) {
  const blockedRows = db.prepare('SELECT time FROM blocked_slots WHERE date = ?').all(date).map((r) => r.time);
  const blockedAll = blockedRows.includes('all');
  const counts = new Map(db.prepare("SELECT time, COUNT(*) AS c FROM reservations WHERE date = ? AND status != 'cancelled' GROUP BY time").all(date).map((r) => [r.time, r.c]));
  return { blockedAll, slots: SLOTS.map((t) => {
    const booked = counts.get(t) || 0;
    const blocked = blockedAll || blockedRows.includes(t);
    const full = booked >= SLOT_CAPACITY;
    return { time: t, booked, capacity: SLOT_CAPACITY, blocked, full, available: !blocked && !full };
  }) };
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

function sign(payload) {
  return crypto.createHmac('sha256', TOKEN_SECRET).update(String(payload)).digest('hex');
}
const TOKEN_SECRET = process.env.TOKEN_SECRET || crypto.randomBytes(32).toString('hex');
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

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

function listCategories() {
  return db.prepare('SELECT name FROM categories ORDER BY sort, id').all().map((r) => r.name);
}

app.get('/api/menu', (req, res) => {
  const category = clean(req.query.category, 60);
  const search = clean(req.query.search, 80).toLowerCase();
  const rows = db.prepare('SELECT id, name, description, price, category, image, badge, available FROM menu_items WHERE available = 1 ORDER BY sort, id').all();
  let items = rows;
  if (category && categoryExists(category)) items = items.filter((i) => i.category === category);
  if (search) items = items.filter((i) => (i.name + ' ' + i.description).toLowerCase().includes(search));
  res.json({ ok: true, items, categories: listCategories() });
});

app.get('/api/availability', (req, res) => {
  const date = clean(req.query.date, 10);
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст нависед.');
  const state = slotState(date);
  res.json({ ok: true, date, slots: state.slots });
});

app.post('/api/reservations', (req, res) => {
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
  if (isSlotBlocked(date, time)) return fail(res, 409, 'Ин вақт баста аст. Лутфан вақти дигар интихоб кунед.');

  const duplicate = db.prepare("SELECT id FROM reservations WHERE phone = ? AND date = ? AND time = ? AND status != 'cancelled'").get(phone, date, time);
  if (duplicate) return fail(res, 409, 'Шумо барои ин сана ва вақт аллакай миз ҷойгир кардаед.');

  const taken = db.prepare("SELECT COUNT(*) AS c FROM reservations WHERE date = ? AND time = ? AND status != 'cancelled'").get(date, time).c;
  if (taken >= SLOT_CAPACITY) return fail(res, 409, 'Ин вақт барои ин сана пур шуд. Лутфан вақти дигар интихоб кунед.');

  const code = makeCode('RSV');
  db.prepare('INSERT INTO reservations (code, name, phone, date, time, guests, notes) VALUES (?, ?, ?, ?, ?, ?, ?)').run(code, name, phone, date, time, guests, notes);
  const row = db.prepare('SELECT id, code, name, phone, date, time, guests, notes, status, created_at FROM reservations WHERE code = ?').get(code);
  res.status(201).json({ ok: true, code, reservation: row });
});

app.post('/api/orders', (req, res) => {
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

  const getItem = db.prepare('SELECT id, name, price, available FROM menu_items WHERE id = ?');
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
    const item = getItem.get(id);
    if (!item || !item.available) return fail(res, 400, 'Яке аз таомҳо феълан дастрас нест. Сабадро навсозӣ кунед.');
    if (qty > 20) return fail(res, 400, 'Миқдори як таом аз 20 зиёд бошад, лутфан бо мо занг занед.');
    lines.push({ id: item.id, name: item.name, price: item.price, qty });
    total += item.price * qty;
  }
  if (total <= 0) return fail(res, 400, 'Маблағи фармоиш нодуруст аст.');

  const code = makeCode('ORD');
  db.prepare('INSERT INTO orders (code, name, phone, type, address, notes, items, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(code, name, phone, type, type === 'delivery' ? address : '', notes, JSON.stringify(lines), total);
  const row = db.prepare('SELECT id, code, total, status, created_at FROM orders WHERE code = ?').get(code);
  res.status(201).json({ ok: true, code, total, items: lines, order: row });
});

app.get('/api/reviews', (req, res) => {
  const rows = db.prepare('SELECT id, name, rating, text, created_at FROM reviews WHERE approved = 1 ORDER BY id DESC LIMIT 30').all();
  res.json({ ok: true, reviews: rows });
});

app.post('/api/reviews', (req, res) => {
  if (!allow(req.ip, 'review', 20, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд дархостҳо. Лутфан баъдтар кӯшиш кунед.');
  const name = clean(req.body.name, 60);
  const rating = intVal(req.body.rating);
  const text = clean(req.body.text, 600);
  if (name.length < 2) return fail(res, 400, 'Лутфан номи худро нависед.');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return fail(res, 400, 'Баҳо аз 1 то 5 бошад.');
  if (text.length < 5) return fail(res, 400, 'Тақриз хеле кӯтоҳ аст.');
  const info = db.prepare('INSERT INTO reviews (name, rating, text, approved) VALUES (?, ?, ?, 1)').run(name, rating, text);
  const row = db.prepare('SELECT id, name, rating, text, created_at FROM reviews WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ ok: true, review: row });
});

app.post('/api/contact', (req, res) => {
  if (!allow(req.ip, 'contact', 15, 10 * 60 * 1000)) return fail(res, 429, 'Хеле зиёд дархостҳо. Лутфан баъдтар кӯшиш кунед.');
  const name = clean(req.body.name, 80);
  const phone = clean(req.body.phone, 30);
  const message = clean(req.body.message, 1000);
  if (name.length < 2) return fail(res, 400, 'Лутфан номи худро нависед.');
  if (phone && !PHONE_RE.test(phone)) return fail(res, 400, 'Рақами телефон дуруст нест.');
  if (message.length < 5) return fail(res, 400, 'Паём хеле кӯтоҳ аст.');
  db.prepare('INSERT INTO messages (name, phone, message) VALUES (?, ?, ?)').run(name, phone, message);
  res.status(201).json({ ok: true });
});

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

app.get('/api/admin/stats', auth, (req, res) => {
  const one = (sql) => db.prepare(sql).get();
  const today = localDate(0);
  res.json({
    ok: true,
    stats: {
      reservationsTotal: one('SELECT COUNT(*) AS c FROM reservations').c,
      reservationsPending: one("SELECT COUNT(*) AS c FROM reservations WHERE status = 'new'").c,
      reservationsToday: db.prepare('SELECT COUNT(*) AS c FROM reservations WHERE date = ?').get(today).c,
      ordersTotal: one('SELECT COUNT(*) AS c FROM orders').c,
      ordersPending: one("SELECT COUNT(*) AS c FROM orders WHERE status IN ('new','preparing')").c,
      revenue: one("SELECT COALESCE(SUM(total), 0) AS s FROM orders WHERE status != 'cancelled'").s,
      reviewsTotal: one('SELECT COUNT(*) AS c FROM reviews').c,
      reviewsAvg: Math.round((one('SELECT COALESCE(AVG(rating), 0) AS a FROM reviews').a) * 10) / 10,
      messagesTotal: one('SELECT COUNT(*) AS c FROM messages').c,
      menuTotal: one('SELECT COUNT(*) AS c FROM menu_items').c,
      menuUnavailable: one('SELECT COUNT(*) AS c FROM menu_items WHERE available = 0').c,
    },
  });
});

app.get('/api/admin/reservations', auth, (req, res) => {
  res.json({ ok: true, reservations: db.prepare('SELECT * FROM reservations ORDER BY id DESC LIMIT 300').all() });
});
app.patch('/api/admin/reservations/:id', auth, (req, res) => {
  const id = intVal(req.params.id);
  const status = String(req.body.status || '');
  if (!RES_STATUSES.includes(status)) return fail(res, 400, 'Ҳолати нодуруст.');
  const info = db.prepare('UPDATE reservations SET status = ? WHERE id = ?').run(status, id);
  if (!info.changes) return fail(res, 404, 'Ҷойгиркунӣ ёфт нашуд.');
  res.json({ ok: true });
});

app.get('/api/admin/orders', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 300').all();
  res.json({ ok: true, orders: rows.map((o) => ({ ...o, items: JSON.parse(o.items) })) });
});
app.patch('/api/admin/orders/:id', auth, (req, res) => {
  const id = intVal(req.params.id);
  const status = String(req.body.status || '');
  if (!ORD_STATUSES.includes(status)) return fail(res, 400, 'Ҳолати нодуруст.');
  const info = db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
  if (!info.changes) return fail(res, 404, 'Фармоиш ёфт нашуд.');
  res.json({ ok: true });
});

app.get('/api/admin/menu', auth, (req, res) => {
  res.json({ ok: true, items: db.prepare('SELECT * FROM menu_items ORDER BY sort, id').all(), categories: listCategories() });
});

/* ---------- Admin: categories ---------- */
app.get('/api/admin/categories', auth, (req, res) => {
  const rows = db.prepare("SELECT c.id, c.name, c.sort, (SELECT COUNT(*) FROM menu_items m WHERE m.category = c.name) AS count FROM categories c ORDER BY c.sort, c.id").all();
  res.json({ ok: true, categories: rows });
});
app.post('/api/admin/categories', auth, (req, res) => {
  const name = clean(req.body.name, 40);
  if (name.length < 2) return fail(res, 400, 'Номи категорияро нависед.');
  if (categoryNameTaken(name)) return fail(res, 409, 'Ин категория аллакай ҳаст.');
  const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM categories').get().m || 0) + 1;
  const info = db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)').run(name, sort);
  res.status(201).json({ ok: true, category: db.prepare('SELECT id, name, sort FROM categories WHERE id = ?').get(info.lastInsertRowid) });
});
app.patch('/api/admin/categories/:id', auth, (req, res) => {
  const id = intVal(req.params.id);
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!row) return fail(res, 404, 'Категория ёфт нашуд.');
  const name = clean(req.body.name, 40);
  if (name.length < 2) return fail(res, 400, 'Номи категорияро нависед.');
  if (categoryNameTaken(name, id)) return fail(res, 409, 'Ин категория аллакай ҳаст.');
  if (name === row.name) return res.json({ ok: true, category: row });
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(name, id);
    db.prepare('UPDATE menu_items SET category = ? WHERE category = ?').run(name, row.name);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return fail(res, 500, 'Категорияро тағйир додан нашуд.');
  }
  res.json({ ok: true, category: db.prepare('SELECT id, name, sort FROM categories WHERE id = ?').get(id) });
});
app.delete('/api/admin/categories/:id', auth, (req, res) => {
  const id = intVal(req.params.id);
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!row) return fail(res, 404, 'Категория ёфт нашуд.');
  const total = db.prepare('SELECT COUNT(*) AS c FROM categories').get().c;
  if (total <= 1) return fail(res, 409, 'Бояд ақалан як категория монад.');
  const used = db.prepare('SELECT COUNT(*) AS c FROM menu_items WHERE category = ?').get(row.name).c;
  if (used > 0) return fail(res, 409, `Дар ин категория ${used} таом ҳаст. Аввал онҳоро ба категорияи дигар кӯчонед ё нест кунед.`);
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  res.json({ ok: true });
});

/* ---------- Admin: time slots availability ---------- */
app.get('/api/admin/slots', auth, (req, res) => {
  const date = clean(req.query.date, 10);
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст нависед.');
  const state = slotState(date);
  res.json({ ok: true, date, blockedAll: state.blockedAll, slots: state.slots });
});
app.post('/api/admin/slots/block', auth, (req, res) => {
  const date = clean(req.body.date, 10);
  const time = clean(req.body.time, 5) || 'all';
  const blocked = !!req.body.blocked;
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date + 'T00:00:00'))) return fail(res, 400, 'Санаи дуруст нависед.');
  if (time !== 'all' && !SLOTS.includes(time)) return fail(res, 400, 'Вақти нодуруст.');
  if (time === 'all') {
    if (blocked) {
      db.prepare('DELETE FROM blocked_slots WHERE date = ?').run(date);
      db.prepare('INSERT INTO blocked_slots (date, time) VALUES (?, ?)').run(date, 'all');
    } else {
      db.prepare('DELETE FROM blocked_slots WHERE date = ?').run(date);
    }
  } else if (blocked) {
    const all = db.prepare("SELECT id FROM blocked_slots WHERE date = ? AND time = 'all'").get(date);
    if (!all) db.prepare('INSERT OR IGNORE INTO blocked_slots (date, time) VALUES (?, ?)').run(date, time);
  } else {
    const all = db.prepare("SELECT id FROM blocked_slots WHERE date = ? AND time = 'all'").get(date);
    if (all) {
      db.prepare('DELETE FROM blocked_slots WHERE date = ?').run(date);
      const ins = db.prepare('INSERT OR IGNORE INTO blocked_slots (date, time) VALUES (?, ?)');
      SLOTS.filter((t) => t !== time).forEach((t) => ins.run(date, t));
    } else {
      db.prepare('DELETE FROM blocked_slots WHERE date = ? AND time = ?').run(date, time);
    }
  }
  res.json({ ok: true, date, ...slotState(date) });
});
app.post('/api/admin/menu', auth, (req, res) => {
  const name = clean(req.body.name, 100);
  const description = clean(req.body.description, 400);
  const price = intVal(req.body.price);
  const category = clean(req.body.category, 60);
  const image = clean(req.body.image, 500);
  const badge = clean(req.body.badge, 30) || null;
  if (name.length < 2) return fail(res, 400, 'Номи таомро нависед.');
  if (!Number.isInteger(price) || price < 1 || price > 100000) return fail(res, 400, 'Нархро дуруст нависед.');
  if (!categoryExists(category)) return fail(res, 400, 'Категорияи нодуруст.');
  if (image && !/^(\/images\/[\w.\-]+|https:\/\/[\w.\-/%~?=&]+)$/.test(image)) return fail(res, 400, 'Суроғаи расм нодуруст аст.');
  const sort = (db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM menu_items').get().m || 0) + 1;
  const info = db.prepare('INSERT INTO menu_items (name, description, price, category, image, badge, available, sort) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
    .run(name, description, price, category, image || '/images/food.jpg', badge, sort);
  res.status(201).json({ ok: true, item: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(info.lastInsertRowid) });
});
app.patch('/api/admin/menu/:id', auth, (req, res) => {
  const id = intVal(req.params.id);
  const row = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id);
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
  if (!categoryExists(category)) return fail(res, 400, 'Категорияи нодуруст.');
  if (image && !/^(\/images\/[\w.\-]+|https:\/\/[\w.\-/%~?=&]+)$/.test(image)) return fail(res, 400, 'Суроғаи расм нодуруст аст.');
  db.prepare('UPDATE menu_items SET name = ?, description = ?, price = ?, category = ?, image = ?, badge = ?, available = ? WHERE id = ?')
    .run(name, description, price, category, image, badge, available, id);
  res.json({ ok: true, item: db.prepare('SELECT * FROM menu_items WHERE id = ?').get(id) });
});
app.delete('/api/admin/menu/:id', auth, (req, res) => {
  const info = db.prepare('DELETE FROM menu_items WHERE id = ?').run(intVal(req.params.id));
  if (!info.changes) return fail(res, 404, 'Таом ёфт нашуд.');
  res.json({ ok: true });
});

app.get('/api/admin/reviews', auth, (req, res) => {
  res.json({ ok: true, reviews: db.prepare('SELECT * FROM reviews ORDER BY id DESC LIMIT 200').all() });
});
app.patch('/api/admin/reviews/:id', auth, (req, res) => {
  const id = intVal(req.params.id);
  const approved = req.body.approved ? 1 : 0;
  const info = db.prepare('UPDATE reviews SET approved = ? WHERE id = ?').run(approved, id);
  if (!info.changes) return fail(res, 404, 'Тақриз ёфт нашуд.');
  res.json({ ok: true });
});
app.delete('/api/admin/reviews/:id', auth, (req, res) => {
  const info = db.prepare('DELETE FROM reviews WHERE id = ?').run(intVal(req.params.id));
  if (!info.changes) return fail(res, 404, 'Тақриз ёфт нашуд.');
  res.json({ ok: true });
});

app.get('/api/admin/messages', auth, (req, res) => {
  res.json({ ok: true, messages: db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 200').all() });
});
app.delete('/api/admin/messages/:id', auth, (req, res) => {
  const info = db.prepare('DELETE FROM messages WHERE id = ?').run(intVal(req.params.id));
  if (!info.changes) return fail(res, 404, 'Паём ёфт нашуд.');
  res.json({ ok: true });
});

/* ------------------------------------------------------------------ */
/* Static files                                                        */
/* ------------------------------------------------------------------ */

const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR, { setHeaders: (res, filePath) => {
  res.setHeader('Cache-Control', 'no-cache');
} }));
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));

app.use('/api', (req, res) => fail(res, 404, 'Дархост ёфт нашуд.'));

app.listen(PORT, HOST, () => {
  console.log(`Royal Restaurant server: http://${HOST}:${PORT}`);
  console.log(`Admin panel: http://${HOST}:${PORT}/admin`);
});
