'use strict';

/* Database layer for Royal Restaurant.
 * - If DATABASE_URL is set (Supabase / any PostgreSQL), data is stored in PostgreSQL.
 * - Otherwise a local SQLite file (DATA_DIR/royal.db) is used, so `node server.js` works with no setup.
 * Both backends expose the same small async API: get, all, run, insert, tx.
 */

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

/* Read KEY=VALUE pairs from a local .env file when the variable is not already set.
 * Real environment variables (Render, shell) always win. */
function loadEnvFile(file) {
  try {
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (!m || m[1] in process.env) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      process.env[m[1]] = v;
    }
  } catch (e) { /* ignore unreadable .env */ }
}

const PG_DDL = [
  `CREATE TABLE IF NOT EXISTS menu_items (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price INTEGER NOT NULL,
    category TEXT NOT NULL,
    image TEXT NOT NULL DEFAULT '',
    badge TEXT,
    available INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS reservations (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    guests INTEGER NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    type TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    items TEXT NOT NULL,
    total INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
  )`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    rating INTEGER NOT NULL,
    text TEXT NOT NULL,
    approved INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')
  )`,
  `CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    sort INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS blocked_slots (
    id SERIAL PRIMARY KEY,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'),
    UNIQUE(date, time)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_reservations_date_time ON reservations (date, time)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_code ON orders (code)`,
  `CREATE INDEX IF NOT EXISTS idx_blocked_slots_date ON blocked_slots (date)`,
];

const SQLITE_DDL = `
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
`;

/* Convert `?` placeholders to PostgreSQL `$1, $2, ...`. SQL text in this project never contains
 * a literal `?` inside quotes, so a plain scan is safe. */
function toPg(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

/* Build a pg client config from a Postgres URL.
 * sslmode is stripped from the URL and TLS is controlled by the `ssl` option instead: newer pg
 * versions treat sslmode=require as verify-full, which rejects Supabase's pooler certificate chain. */
function pgClientConfig(databaseUrl) {
  if (!databaseUrl) return {};
  const noSsl = /sslmode=disable/.test(databaseUrl);
  let cleaned = databaseUrl.replace(/([?&])sslmode=[^&]*/g, '$1');
  cleaned = cleaned.replace(/[?&]+$/, '').replace(/\?&/, '?').replace(/&&/g, '&');
  return { connectionString: cleaned, ssl: noSsl ? false : { rejectUnauthorized: false } };
}

function createDb({ dataDir, databaseUrl }) {
  const isPg = !!databaseUrl;
  let pool = null;
  let sqlite = null;
  let sqliteTxChain = Promise.resolve();

  function init() {
    if (isPg) {
      const { Pool, types } = require('pg');
      // COUNT(*) / SUM() come back as strings by default; return numbers like SQLite did.
      types.setTypeParser(20, (v) => parseInt(v, 10)); // int8
      types.setTypeParser(1700, (v) => parseFloat(v)); // numeric
      pool = new Pool({
        ...pgClientConfig(databaseUrl),
        max: 4,
        idleTimeoutMillis: 15000,
        connectionTimeoutMillis: 30000,
      });
      pool.on('error', (err) => { console.error('[db] idle client error:', err.message); });
      // One round trip for all DDL statements (simple query protocol allows several statements).
      // Retry a few times: Supabase's pooler can refuse or drop a connection on a cold start.
      return (async () => {
        let lastErr;
        for (let attempt = 1; attempt <= 4; attempt++) {
          try {
            await pool.query(PG_DDL.join(';\n'));
            return;
          } catch (e) {
            lastErr = e;
            console.error(`[db] schema init attempt ${attempt} failed: ${e.message}`);
            await new Promise((r) => setTimeout(r, attempt * 1500));
          }
        }
        throw lastErr;
      })();
    }
    fs.mkdirSync(dataDir, { recursive: true });
    sqlite = new DatabaseSync(path.join(dataDir, 'royal.db'));
    sqlite.exec('PRAGMA journal_mode = WAL;');
    sqlite.exec(SQLITE_DDL);
    return Promise.resolve();
  }

  /* ---------- PostgreSQL ---------- */
  async function pgAll(sql, params = []) {
    const r = await pool.query(toPg(sql), params);
    return r.rows;
  }
  async function pgGet(sql, params = []) {
    const r = await pool.query(toPg(sql), params);
    return r.rows[0];
  }
  async function pgRun(sql, params = []) {
    const r = await pool.query(toPg(sql), params);
    return { changes: r.rowCount };
  }
  async function pgInsert(sql, params = []) {
    const r = await pool.query(toPg(sql) + ' RETURNING id', params);
    return r.rows[0].id;
  }
  function pgTx(fn) {
    return (async () => {
      const client = await pool.connect();
      const q = {
        all: async (sql, params = []) => (await client.query(toPg(sql), params)).rows,
        get: async (sql, params = []) => (await client.query(toPg(sql), params)).rows[0],
        run: async (sql, params = []) => ({ changes: (await client.query(toPg(sql), params)).rowCount }),
        insert: async (sql, params = []) => (await client.query(toPg(sql) + ' RETURNING id', params)).rows[0].id,
      };
      try {
        await client.query('BEGIN');
        const out = await fn(q);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch (e2) { /* ignore */ }
        throw e;
      } finally {
        client.release();
      }
    })();
  }

  /* ---------- SQLite ---------- */
  const prep = (sql) => sqlite.prepare(sql);
  async function sqAll(sql, params = []) { return prep(sql).all(...params); }
  async function sqGet(sql, params = []) { return prep(sql).get(...params); }
  async function sqRun(sql, params = []) {
    const info = prep(sql).run(...params);
    return { changes: Number(info.changes) };
  }
  async function sqInsert(sql, params = []) {
    const info = prep(sql).run(...params);
    return Number(info.lastInsertRowid);
  }
  /* Serialize SQLite transactions so concurrent requests cannot join a half-open transaction. */
  function sqTx(fn) {
    const q = { all: sqAll, get: sqGet, run: sqRun, insert: sqInsert };
    const run = sqliteTxChain.then(async () => {
      sqlite.exec('BEGIN');
      try {
        const out = await fn(q);
        sqlite.exec('COMMIT');
        return out;
      } catch (e) {
        try { sqlite.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
        throw e;
      }
    });
    sqliteTxChain = run.catch(() => {});
    return run;
  }

  async function close() {
    if (isPg && pool) { await pool.end(); return; }
    if (sqlite) { try { sqlite.close(); } catch (e) { /* ignore */ } }
  }

  return {
    isPg,
    kind: isPg ? 'postgres' : 'sqlite',
    init,
    all: isPg ? pgAll : sqAll,
    get: isPg ? pgGet : sqGet,
    run: isPg ? pgRun : sqRun,
    insert: isPg ? pgInsert : sqInsert,
    tx: isPg ? pgTx : sqTx,
    close,
  };
}

module.exports = { createDb, loadEnvFile, pgClientConfig };
