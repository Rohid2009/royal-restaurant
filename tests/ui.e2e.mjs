/* Royal Restaurant — end-to-end browser tests (real clicks and typing).
 * Run: npm i --no-save puppeteer-core && node tests/ui.e2e.mjs
 * Starts its own server on PORT 3124 with DATA_DIR (./data-e2e-ui).
 */
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const PORT = 3124;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = './data-e2e-ui';
const ADMIN_PASSWORD = 'ui-pass-123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const dstr = (offset = 0) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const tomorrow = dstr(1);

let passed = 0;
const failures = [];
function check(name, cond, info = '') {
  if (cond) passed += 1;
  else { failures.push(`${name}${info ? ' — ' + info : ''}`); console.log(`  FAIL: ${name}${info ? ' — ' + info : ''}`); }
}

let proc = null;
let serverErr = '';
async function startServer() {
  proc = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, ADMIN_PASSWORD, TOKEN_SECRET: 'fixed-ui-secret', DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverErr = '';
  proc.stderr.on('data', (d) => { serverErr += d.toString(); });
  for (let i = 0; i < 80; i++) {
    await sleep(120);
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch (e) { /* wait */ }
  }
  throw new Error('Server did not start: ' + serverErr);
}
async function stopServer() {
  if (!proc) return;
  const p = proc; proc = null;
  await new Promise((res) => { p.once('exit', res); p.kill(); setTimeout(res, 3000); });
  await sleep(250);
}

const consoleErrors = [];
const pageErrors = [];
function watch(page, label) {
  page.on('pageerror', (e) => pageErrors.push(`[${label}] ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (/Failed to load resource/.test(text)) return; // expected 4xx responses
    consoleErrors.push(`[${label}] ${text}`);
  });
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'] });

async function main() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  await startServer();

  /* ---------------- HOME ---------------- */
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  watch(page, 'home');
  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForFunction(() => document.querySelectorAll('#menuGrid .dish-card').length === 18, { timeout: 15000 });
  await sleep(900);

  console.log('1) Cart — add, quantity, remove, order ticket');
  await page.evaluate(() => {
    const btns = document.querySelectorAll('#menuGrid .dish-add');
    btns[0].click(); btns[0].click(); btns[1].click();
  });
  await page.waitForFunction(() => document.querySelector('#cartCount').textContent === '3');
  check('cart badge shows 3 after adding', true);
  await page.click('#cartOpen');
  await page.waitForSelector('.cart-drawer.open');
  await sleep(400);
  let st = await page.evaluate(() => ({ items: document.querySelectorAll('#cartItems .cart-item').length, total: document.querySelector('#cartTotal').textContent }));
  check('cart drawer shows 2 lines', st.items === 2, JSON.stringify(st));
  check('cart total is 385 смн (2*145+95)', st.total.replace(/\s/g, ' ') === '385 смн', st.total);

  await page.evaluate(() => document.querySelector('#cartItems .cart-item [data-act="inc"]').click());
  await page.waitForFunction(() => document.querySelector('#cartTotal').textContent.includes('530'));
  check('inc qty updates total to 530', true);
  await page.evaluate(() => document.querySelector('#cartItems .cart-item [data-act="dec"]').click());
  await page.waitForFunction(() => document.querySelector('#cartTotal').textContent.includes('385'));
  check('dec qty updates total back to 385', true);
  await page.evaluate(() => document.querySelectorAll('#cartItems .cart-item')[1].querySelector('[data-act="remove"]').click());
  await page.waitForFunction(() => document.querySelectorAll('#cartItems .cart-item').length === 1 && document.querySelector('#cartTotal').textContent.includes('290'));
  st = await page.evaluate(() => ({ count: document.querySelector('#cartCount').textContent, total: document.querySelector('#cartTotal').textContent }));
  check('remove line leaves 1 line, total 290, badge 2', st.count === '2' && st.total.includes('290'), JSON.stringify(st));

  await page.type('#ordName', 'Алишер Раҳимов');
  await page.type('#ordPhone', '+992 92 777 88 99');
  await page.type('#ordAddress', 'кӯчаи Рӯдакӣ 10');
  await page.click('#ordSubmit');
  await page.waitForFunction(() => !document.querySelector('#orderSuccess').hidden, { timeout: 10000 });
  const orderCode = await page.$eval('#ordSuccessCode', (e) => e.textContent.trim());
  const orderNote = await page.$eval('#ordSuccessNote', (e) => e.textContent);
  check('order success ticket shown', !(await page.$eval('#orderSuccess', (e) => e.hidden)));
  check('order ticket code format', /^ORD-[0-9A-F]{6}$/.test(orderCode), orderCode);
  check('order ticket note shows total 290 смн and delivery', /290 смн/.test(orderNote) && /Ба хона/.test(orderNote), orderNote);
  check('cart badge cleared after order', await page.$eval('#cartCount', (e) => !e.classList.contains('show') && e.textContent === '0'));
  await page.click('#ordAgain');
  await page.waitForFunction(() => !document.querySelector('#cartEmpty').hidden);
  check('order again returns to empty cart', true);
  await page.click('#cartClose');
  await sleep(500);

  console.log('2) Reservation — success, duplicate rejected, availability UI');
  await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#booking').scrollIntoView(); });
  await sleep(300);
  await page.type('#resName', 'Мадина Каримова');
  await page.type('#resPhone', '+992 93 555 44 33');
  await page.evaluate((d) => { const el = document.querySelector('#resDate'); el.value = d; el.dispatchEvent(new Event('change', { bubbles: true })); }, tomorrow);
  await page.waitForFunction(() => document.querySelector('#resTime').options.length === 13 && !document.querySelector('#resSubmit').disabled);
  await page.select('#resTime', '20:00');
  await page.select('#resGuests', '3');
  await page.type('#resNotes', 'Миз назди тиреза');
  await page.click('#resSubmit');
  await page.waitForFunction(() => !document.querySelector('#resSuccess').hidden, { timeout: 10000 });
  const resCode = await page.$eval('#resSuccessCode', (e) => e.textContent.trim());
  const resDetails = await page.$eval('#resSuccessDetails', (e) => e.textContent);
  check('reservation success ticket', /^RSV-[0-9A-F]{6}$/.test(resCode), resCode);
  check('reservation details show 3 guests at 20:00', /3 меҳмон/.test(resDetails) && /20:00/.test(resDetails), resDetails);

  await page.click('#resAgain');
  await page.waitForFunction(() => !document.querySelector('#bookingForm').hidden);
  await page.type('#resName', 'Мадина Каримова');
  await page.type('#resPhone', '+992 93 555 44 33');
  await page.evaluate((d) => { const el = document.querySelector('#resDate'); el.value = d; el.dispatchEvent(new Event('change', { bubbles: true })); }, tomorrow);
  await page.waitForFunction(() => document.querySelector('#resTime').options.length === 13);
  await page.select('#resTime', '20:00');
  await page.click('#resSubmit');
  await page.waitForFunction(() => !document.querySelector('#resError').hidden, { timeout: 10000 });
  const dupErr = await page.$eval('#resError', (e) => e.textContent);
  check('duplicate reservation rejected in UI', /аллакай/.test(dupErr), dupErr);
  check('reservation form stays visible after error', !(await page.$eval('#bookingForm', (e) => e.hidden)));

  /* ---------------- ADMIN ---------------- */
  console.log('3) Admin — login, protected API, orders, reservations');
  const admin = await browser.newPage();
  await admin.setViewport({ width: 1280, height: 900 });
  watch(admin, 'admin');
  admin.on('dialog', async (d) => { await d.accept(); });
  await admin.goto(`${BASE}/admin`, { waitUntil: 'networkidle2', timeout: 60000 });
  await admin.waitForSelector('#loginPass', { visible: true });

  const anon = await admin.evaluate(async () => (await fetch('/api/admin/orders')).status);
  check('admin API rejects anonymous browser request (401)', anon === 401, String(anon));

  await admin.type('#loginPass', 'wrong-password');
  await admin.click('#loginBtn');
  await admin.waitForFunction(() => !document.querySelector('#loginError').hidden);
  check('wrong admin password shows error', /Рамз/.test(await admin.$eval('#loginError', (e) => e.textContent)));
  await admin.$eval('#loginPass', (el) => { el.value = ''; });
  await admin.type('#loginPass', ADMIN_PASSWORD);
  await admin.click('#loginBtn');
  await admin.waitForSelector('#appView:not([hidden])', { timeout: 10000 });
  await admin.waitForSelector('.stat-card', { timeout: 10000 });
  check('admin login works and overview shows 6 cards', (await admin.$$('.stat-card')).length === 6);
  const overview = await admin.$eval('#statsGrid', (e) => e.textContent);
  check('overview shows 1 order and 1 reservation', /Фармоишҳо\s*1/.test(overview) && /Ҷойгиркуниҳо\s*1/.test(overview), overview.replace(/\s+/g, ' ').slice(0, 120));

  await admin.click('#sideNav button[data-tab="orders"]');
  await admin.waitForSelector('.order-card');
  const ordCard = await admin.$eval('.order-card', (e) => e.textContent);
  check('admin sees order with code, items and total', ordCard.includes(orderCode) && ordCard.includes('Стейки Signature') && ordCard.includes('290 смн') && ordCard.includes('Алишер Раҳимов'), ordCard.replace(/\s+/g, ' ').slice(0, 140));
  await admin.select('select[data-ord]', 'preparing');
  await admin.waitForFunction(() => document.querySelector('#toastText').textContent.includes('тағйир'));
  await admin.click('#sideNav button[data-tab="overview"]');
  await sleep(500);
  await admin.click('#sideNav button[data-tab="orders"]');
  await admin.waitForSelector('select[data-ord]');
  await sleep(700);
  check('order status change persisted (preparing)', (await admin.$eval('select[data-ord]', (e) => e.value)) === 'preparing');

  await admin.click('#sideNav button[data-tab="reservations"]');
  await admin.waitForSelector('#resBody tr');
  const resRow = await admin.$eval('#resBody tr', (e) => e.textContent);
  check('admin reservations table shows guest and code', resRow.includes(resCode) && resRow.includes('Мадина Каримова') && resRow.includes(tomorrow), resRow.replace(/\s+/g, ' ').slice(0, 140));
  await admin.select('select[data-res]', 'confirmed');
  await admin.waitForFunction(() => document.querySelector('#toastText').textContent.includes('тағйир'));
  await admin.click('#sideNav button[data-tab="overview"]');
  await sleep(400);
  await admin.click('#sideNav button[data-tab="reservations"]');
  await admin.waitForSelector('select[data-res]');
  await sleep(700);
  check('reservation status change persisted (confirmed)', (await admin.$eval('select[data-res]', (e) => e.value)) === 'confirmed');

  console.log('4) Admin — menu add / edit / availability / delete');
  await admin.click('#sideNav button[data-tab="menu"]');
  await admin.waitForSelector('.adm-dish');
  check('admin menu shows 18 dishes', (await admin.$$('.adm-dish')).length === 18);
  await admin.click('#newDishBtn');
  await admin.waitForSelector('#menuForm:not([hidden])');
  await admin.type('#mName', 'Блюдо UI тест');
  await admin.select('#mCategory', 'Салатҳо');
  await admin.type('#mPrice', '77');
  await admin.type('#mBadge', 'Тест');
  await admin.type('#mImage', '/images/salad.jpg');
  await admin.type('#mDesc', 'Тавсифи UI');
  await admin.click('#mSave');
  await admin.waitForFunction(() => document.querySelectorAll('.adm-dish').length === 19, { timeout: 10000 });
  await sleep(500);
  const added = await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    return card ? card.textContent.replace(/\s+/g, ' ') : '';
  });
  check('new dish added via UI with price and badge', added.includes('77 смн') && added.includes('Тест') && added.includes('Салатҳо'), added.slice(0, 120));

  // edit price
  await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    card.querySelector('[data-menu-edit]').click();
  });
  await admin.waitForSelector('#menuForm:not([hidden])');
  await admin.click('#mPrice', { clickCount: 3 });
  await admin.type('#mPrice', '88');
  await admin.click('#mSave');
  await admin.waitForFunction(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    return card && card.textContent.includes('88 смн');
  }, { timeout: 10000 });
  check('dish edited via UI (price 88)', true);

  // toggle availability
  await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    card.querySelector('[data-menu-toggle]').click();
  });
  await admin.waitForFunction(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    return card && card.classList.contains('off');
  }, { timeout: 10000 });
  const inPublicWhileOff = await admin.evaluate(async () => {
    const j = await (await fetch('/api/menu')).json();
    return j.items.some((i) => i.name === 'Блюдо UI тест');
  });
  check('unavailable dish hidden from public menu', inPublicWhileOff === false);
  await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    card.querySelector('[data-menu-toggle]').click();
  });
  await admin.waitForFunction(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    return card && !card.classList.contains('off');
  }, { timeout: 10000 });
  const inPublicAgain = await admin.evaluate(async () => {
    const j = await (await fetch('/api/menu')).json();
    return j.items.some((i) => i.name === 'Блюдо UI тест');
  });
  check('available dish visible again in public menu', inPublicAgain === true);

  // delete dish
  await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.adm-dish')].find((c) => c.textContent.includes('Блюдо UI тест'));
    card.querySelector('[data-menu-del]').click();
  });
  await admin.waitForFunction(() => document.querySelectorAll('.adm-dish').length === 18, { timeout: 10000 });
  check('dish deleted via UI', !(await admin.evaluate(async () => (await (await fetch('/api/menu')).json()).items.some((i) => i.name === 'Блюдо UI тест'))));

  console.log('5) Admin — categories add / rename / delete');
  await admin.click('#sideNav button[data-tab="categories"]');
  await admin.waitForSelector('.cat-row');
  check('categories tab shows 6 rows', (await admin.$$('.cat-row')).length === 6);
  await admin.type('#catName', 'Категорияи UI');
  await admin.click('#catAddBtn');
  await admin.waitForFunction(() => document.querySelectorAll('.cat-row').length === 7, { timeout: 10000 });
  await sleep(400);
  const catRowCount = await admin.$$eval('.cat-row', (rows) => rows.map((r) => r.querySelector('.cat-input').value));
  check('category added via UI', catRowCount.includes('Категорияи UI'), JSON.stringify(catRowCount));
  // duplicate category through UI
  await admin.type('#catName', 'категорияи ui');
  await admin.click('#catAddBtn');
  await admin.waitForFunction(() => !document.querySelector('#catError').hidden, { timeout: 10000 });
  check('duplicate category (case-insensitive) rejected in UI', /аллакай/.test(await admin.$eval('#catError', (e) => e.textContent)));
  // rename
  await admin.evaluate(() => {
    const row = [...document.querySelectorAll('.cat-row')].find((r) => r.querySelector('.cat-input').value === 'Категорияи UI');
    const input = row.querySelector('.cat-input');
    input.value = 'Категорияи UI 2';
    row.querySelector('[data-cat-save]').click();
  });
  await admin.waitForFunction(() => [...document.querySelectorAll('.cat-row')].some((r) => { const i = r.querySelector('.cat-input'); return i.value === 'Категорияи UI 2' && !i.matches(':focus'); }), { timeout: 10000 });
  const pubCats = await admin.evaluate(async () => (await (await fetch('/api/menu')).json()).categories);
  check('renamed category visible on public site', pubCats.includes('Категорияи UI 2') && !pubCats.includes('Категорияи UI'), JSON.stringify(pubCats));
  // new category available in menu form
  await admin.click('#sideNav button[data-tab="menu"]');
  await admin.waitForSelector('.adm-dish');
  await admin.click('#newDishBtn');
  await admin.waitForSelector('#menuForm:not([hidden])');
  const catOptions = await admin.$$eval('#mCategory option', (o) => o.map((x) => x.value));
  check('menu form lists the new category', catOptions.includes('Категорияи UI 2'), JSON.stringify(catOptions));
  await admin.click('#mCancel');
  // delete category
  await admin.click('#sideNav button[data-tab="categories"]');
  await admin.waitForSelector('.cat-row');
  await admin.evaluate(() => {
    const row = [...document.querySelectorAll('.cat-row')].find((r) => r.querySelector('.cat-input').value === 'Категорияи UI 2');
    row.querySelector('[data-cat-del]').click();
  });
  await admin.waitForFunction(() => document.querySelectorAll('.cat-row').length === 6, { timeout: 10000 });
  const pubCats2 = await admin.evaluate(async () => (await (await fetch('/api/menu')).json()).categories);
  check('category deleted via UI', !pubCats2.includes('Категорияи UI 2') && pubCats2.length === 6);

  console.log('6) Admin — time slots block/unblock + public availability');
  await admin.click('#sideNav button[data-tab="slots"]');
  await admin.waitForSelector('.slot-card');
  check('slots tab shows 13 time cards', (await admin.$$('.slot-card')).length === 13);
  await admin.evaluate((d) => { const el = document.querySelector('#slotDate'); el.value = d; el.dispatchEvent(new Event('change', { bubbles: true })); }, tomorrow);
  await sleep(900);
  await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.slot-card')].find((c) => c.querySelector('.slot-time').textContent === '12:00');
    card.querySelector('[data-slot-toggle]').click();
  });
  await admin.waitForFunction(() => {
    const card = [...document.querySelectorAll('.slot-card')].find((c) => c.querySelector('.slot-time').textContent === '12:00');
    return card && card.classList.contains('blocked');
  }, { timeout: 10000 });
  check('slot 12:00 blocked via UI', true);
  const avail = await admin.evaluate(async (d) => (await (await fetch('/api/availability?date=' + d)).json()).slots.find((s) => s.time === '12:00'), tomorrow);
  check('public availability marks 12:00 blocked', avail && avail.blocked && !avail.available);

  // verify on public page: 12:00 option disabled and hint visible
  const home2 = await browser.newPage();
  await home2.setViewport({ width: 1280, height: 900 });
  watch(home2, 'home2');
  await home2.goto(BASE, { waitUntil: 'networkidle2', timeout: 60000 });
  await home2.waitForFunction(() => document.querySelectorAll('#menuGrid .dish-card').length === 18, { timeout: 15000 });
  await home2.evaluate((d) => { const el = document.querySelector('#resDate'); el.value = d; el.dispatchEvent(new Event('change', { bubbles: true })); }, tomorrow);
  await home2.waitForFunction(() => { const o = document.querySelector('#resTime option[value="12:00"]'); return o && o.disabled; }, { timeout: 10000 });
  const optInfo = await home2.evaluate(() => {
    const o = document.querySelector('#resTime option[value="12:00"]');
    const hint = document.querySelector('#resSlotHint');
    return { disabled: o.disabled, text: o.textContent, hint: hint.hidden ? '' : hint.textContent };
  });
  check('blocked slot is disabled on public form with label', optInfo.disabled && /баста/.test(optInfo.text), JSON.stringify(optInfo));
  check('public form shows availability hint', /баста/.test(optInfo.hint), optInfo.hint);

  // try to force-select blocked time via script: client-side validation must stop the submit
  await home2.type('#resName', 'Тест Баста');
  await home2.type('#resPhone', '+992 93 111 22 33');
  await home2.evaluate(() => { const s = document.querySelector('#resTime'); s.value = '12:00'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  // The page uses smooth scrolling; jump to the button first so the click is not in the middle of a scroll animation.
  await home2.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#resSubmit').scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await sleep(250);
  await home2.click('#resSubmit');
  await home2.waitForFunction(() => { const e = document.querySelector('#resError'); return !e.hidden && /ғайрифаъол|ҳеҷ вақти озод/.test(e.textContent); }, { timeout: 10000 });
  check('forced blocked slot is rejected client-side with message', true);
  check('no success ticket after rejected submit', await home2.$eval('#resSuccess', (e) => e.hidden));

  // back to admin: unblock 12:00, block whole day, unblock whole day
  await admin.bringToFront();
  await admin.evaluate(() => {
    const card = [...document.querySelectorAll('.slot-card')].find((c) => c.querySelector('.slot-time').textContent === '12:00');
    card.querySelector('[data-slot-toggle]').click();
  });
  await admin.waitForFunction(() => {
    const card = [...document.querySelectorAll('.slot-card')].find((c) => c.querySelector('.slot-time').textContent === '12:00');
    return card && !card.classList.contains('blocked');
  }, { timeout: 10000, polling: 100 });
  check('slot 12:00 unblocked via UI', true);
  await admin.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#blockDayBtn').scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await sleep(250);
  await admin.click('#blockDayBtn');
  await admin.waitForFunction(() => [...document.querySelectorAll('.slot-card')].every((c) => c.classList.contains('blocked')), { timeout: 10000, polling: 100 });
  check('block whole day via UI', true);
  await admin.click('#unblockDayBtn');
  await admin.waitForFunction(() => [...document.querySelectorAll('.slot-card')].every((c) => !c.classList.contains('blocked')), { timeout: 10000, polling: 100 });
  check('unblock whole day via UI', true);

  console.log('7) Logout & protection');
  await admin.click('#logoutBtn');
  await admin.waitForSelector('#loginView:not([hidden])');
  const afterLogout = await admin.evaluate(async () => ({ status: (await fetch('/api/admin/stats')).status, token: sessionStorage.getItem('royal_admin_token') }));
  check('after logout admin API returns 401 and token cleared', afterLogout.status === 401 && afterLogout.token === null, JSON.stringify(afterLogout));

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '));
  check('no unexpected console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  check('no server stderr output', serverErr.trim() === '', serverErr.slice(0, 200));
}

let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err;
  console.log('FATAL:', err && err.stack ? err.stack : err);
}

await browser.close();
await stopServer();

if (fatal || failures.length) {
  console.log(`\nRESULT: FAILED — ${passed} passed, ${failures.length} failed${fatal ? ' (fatal error)' : ''}`);
  failures.forEach((f) => console.log(' - ' + f));
  process.exitCode = 1;
} else {
  console.log(`\nRESULT: ALL PASSED — ${passed} checks`);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
