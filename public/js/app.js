(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const WA_NUMBER = '992900000000';
  const SLOTS = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'];
  const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => `${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} смн`;
  const pad = (n) => String(n).padStart(2, '0');
  /* Restaurant clock: Dushanbe time, whatever timezone the visitor's device uses. */
  const TZ = 'Asia/Dushanbe';
  const tzFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const tzParts = (offsetDays = 0) => Object.fromEntries(tzFmt.formatToParts(new Date(Date.now() + offsetDays * 864e5)).map((p) => [p.type, p.value]));
  const localToday = (offset = 0) => { const p = tzParts(offset); return `${p.year}-${p.month}-${p.day}`; };
  const nowHours = () => { const p = tzParts(0); return Number(p.hour) + Number(p.minute) / 60; };
  const isOpenNow = () => { const h = nowHours(); return h >= 10 && h < 23; };
  const dateLabel = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

  async function api(url, opts = {}) {
    const res = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    let data = {};
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (!res.ok) {
      const err = new Error(data.error || 'Хатогӣ рух дод. Лутфан боз кӯшиш кунед.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function toast(msg, isError = false) {
    const t = $('#toast');
    $('#toastText').textContent = msg;
    t.classList.toggle('error', isError);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
  }

  /* ---------- Preloader ---------- */
  const preloader = $('#preloader');
  const hidePreloader = () => preloader.classList.add('done');
  window.addEventListener('load', () => setTimeout(hidePreloader, 350));
  setTimeout(hidePreloader, 2200);

  /* ---------- Reveal on scroll ---------- */
  const revealEls = $$('.reveal');
  if ('IntersectionObserver' in window) {
    const ro = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); ro.unobserve(e.target); } });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach((el) => ro.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('in'));
  }

  /* ---------- Counters ---------- */
  function animateCount(el) {
    el.dataset.animated = '1';
    const target = parseFloat(el.dataset.count);
    const dec = parseInt(el.dataset.decimal || '0', 10);
    const dur = 1700;
    const start = performance.now();
    function tick(now) {
      const p = Math.min(1, (now - start) / dur);
      const v = target * (1 - Math.pow(1 - p, 3));
      el.textContent = dec ? v.toFixed(dec).replace('.', ',') : Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }
  if ('IntersectionObserver' in window) {
    const co = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { animateCount(e.target); co.unobserve(e.target); } });
    }, { threshold: 0.4 });
    $$('[data-count]').forEach((el) => co.observe(el));
  } else {
    $$('[data-count]').forEach((el) => { el.textContent = el.dataset.count; });
  }

  /* ---------- Header, scroll, active nav ---------- */
  const header = $('#siteHeader');
  const toTop = $('#toTop');
  const navLinks = $$('.nav a');
  const sectionIds = navLinks.map((a) => a.getAttribute('href').slice(1));
  let ticking = false;
  function onScroll() {
    const y = window.scrollY;
    header.classList.toggle('scrolled', y > 40);
    toTop.classList.toggle('show', y > 650);
    let current = sectionIds[0];
    for (const id of sectionIds) {
      const sec = document.getElementById(id);
      if (sec && sec.offsetTop - 140 <= y) current = id;
    }
    navLinks.forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${current}`));
    ticking = false;
  }
  window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();
  toTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

  /* ---------- Open status ---------- */
  function updateOpenStatus() {
    const open = isOpenNow();
    const hero = $('#openStatus');
    hero.classList.toggle('closed', !open);
    hero.querySelector('span').textContent = open ? 'Ҳозир кушода' : 'Ҳоло пӯшида';
    const foot = $('#footerStatus');
    foot.classList.toggle('closed', !open);
    foot.lastChild.textContent = open ? ' Ҳозир кушода' : ' Ҳоло пӯшида';
    $('#cartClosed').hidden = open;
  }
  updateOpenStatus();
  setInterval(updateOpenStatus, 60000);
  $('#year').textContent = new Date().getFullYear();

  /* ---------- Mobile nav / overlay ---------- */
  const overlay = $('#overlay');
  const mobileNav = $('#mobileNav');
  const cartDrawer = $('#cartDrawer');
  function lockBody(lock) { document.body.classList.toggle('locked', lock); }
  /* Show/hide a panel: hidden panels are inert, so keyboard and screen readers skip them. */
  let lastFocus = null;
  function setPanel(el, open, focusSel) {
    el.classList.toggle('open', open);
    el.setAttribute('aria-hidden', open ? 'false' : 'true');
    el.inert = !open;
    if (open) {
      lastFocus = document.activeElement;
      const target = focusSel ? $(focusSel, el) : el.querySelector('button, a, input, textarea, select');
      if (target) setTimeout(() => target.focus({ preventScroll: true }), 60);
    } else if (lastFocus && document.contains(lastFocus) && el.contains(document.activeElement)) {
      lastFocus.focus({ preventScroll: true });
    }
  }
  function closeMobileNav() {
    if (mobileNav.classList.contains('open')) setPanel(mobileNav, false);
  }
  function openMobileNav() {
    setPanel(mobileNav, true);
    overlay.classList.add('show');
    lockBody(true);
  }
  function syncOverlay() {
    const anyOpen = mobileNav.classList.contains('open') || cartDrawer.classList.contains('open');
    overlay.classList.toggle('show', anyOpen);
    lockBody(anyOpen);
  }
  $('#navToggle').addEventListener('click', openMobileNav);
  $('#navClose').addEventListener('click', () => { closeMobileNav(); syncOverlay(); });
  $$('.mobile-links a').forEach((a) => a.addEventListener('click', () => { closeMobileNav(); syncOverlay(); }));
  overlay.addEventListener('click', () => {
    closeMobileNav();
    closeCart();
    syncOverlay();
  });

  /* Broken dish photo → fallback picture (once). */
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.dataset.fallback !== '1' && t.closest('.dish-media, .cart-item')) {
      t.dataset.fallback = '1';
      t.src = '/images/food.jpg';
    }
  }, true);

  /* ---------- Menu ---------- */
  const menuGrid = $('#menuGrid');
  const chipsEl = $('#menuChips');
  let menuItems = [];
  const menuById = new Map();
  let activeCategory = 'Ҳама';
  let deepLinkDone = false;
  let searchQuery = '';

  function renderChips(categories) {
    const all = ['Ҳама', ...categories];
    chipsEl.innerHTML = all.map((c) => `<button type="button" class="chip${c === activeCategory ? ' active' : ''}" data-cat="${esc(c)}" role="tab" aria-selected="${c === activeCategory}">${esc(c)}</button>`).join('');
  }
  chipsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    activeCategory = btn.dataset.cat;
    $$('.chip', chipsEl).forEach((c) => { c.classList.toggle('active', c === btn); c.setAttribute('aria-selected', c === btn); });
    renderMenu();
  });

  let searchTimer = null;
  $('#menuSearch').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const v = e.target.value;
    searchTimer = setTimeout(() => { searchQuery = v.trim().toLowerCase(); renderMenu(); }, 140);
  });

  function renderMenu() {
    const list = menuItems.filter((it) => {
      if (activeCategory !== 'Ҳама' && it.category !== activeCategory) return false;
      if (searchQuery && !(it.name + ' ' + it.description).toLowerCase().includes(searchQuery)) return false;
      return true;
    });
    if (!list.length) {
      menuGrid.innerHTML = `<div class="menu-empty"><svg class="ic"><use href="#i-search"/></svg><h4>Ҳеҷ чиз ёфт нашуд</h4><p>Калимаи дигарро бинависед ё категорияи дигарро интихоб кунед.</p></div>`;
      return;
    }
    menuGrid.innerHTML = list.map((it, i) => `
      <article class="dish-card" style="animation-delay:${Math.min(i, 9) * 45}ms">
        <div class="dish-media">
          <img src="${esc(it.image)}" alt="${esc(it.name)}" loading="lazy" decoding="async" width="400" height="300">
          ${it.badge ? `<span class="dish-badge">${esc(it.badge)}</span>` : ''}
        </div>
        <div class="dish-body">
          <h3 class="dish-name">${esc(it.name)}</h3>
          <p class="dish-desc">${esc(it.description)}</p>
          <div class="dish-foot">
            <div class="dish-price">${fmt(it.price)}</div>
            <button type="button" class="dish-add" data-add="${it.id}" aria-label="Ба сабад илова кардан: ${esc(it.name)}" title="Ба сабад илова кардан">
              <span class="dish-qty" aria-hidden="true"></span>
              <svg class="ic"><use href="#i-plus"/></svg>
            </button>
          </div>
        </div>
      </article>`).join('');
    syncDishButtons();
  }

  function syncDishButtons() {
    $$('[data-add]', menuGrid).forEach((btn) => {
      const line = cart.find((c) => c.id === Number(btn.dataset.add));
      btn.classList.toggle('in-cart', !!line);
      btn.querySelector('.dish-qty').textContent = line ? line.qty : '';
    });
  }

  async function loadMenu() {
    try {
      const data = await api('/api/menu');
      menuItems = data.items || [];
      menuById.clear();
      menuItems.forEach((it) => menuById.set(it.id, it));
      renderChips(data.categories || []);
      renderMenu();
      syncCart();
      if (!deepLinkDone && location.hash.length > 1) {
        deepLinkDone = true;
        const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
        if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
      }
    } catch (err) {
      menuGrid.innerHTML = `<div class="menu-empty"><h4>Менюро бор кардан нашуд</h4><p>Лутфан саҳифаро аз нав кушоед.</p></div>`;
    }
  }

  menuGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add]');
    if (!btn) return;
    addToCart(Number(btn.dataset.add));
  });

  /* ---------- Cart ---------- */
  const CART_KEY = 'royal_cart_v1';
  let cart = [];
  try {
    const saved = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    if (Array.isArray(saved)) cart = saved.filter((c) => c && Number.isInteger(c.id) && Number.isInteger(c.qty) && c.qty > 0);
  } catch (e) { cart = []; }

  function saveCart() { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* ignore */ } }
  function cartCount() { return cart.reduce((s, c) => s + c.qty, 0); }
  function cartTotal() { return cart.reduce((s, c) => { const it = menuById.get(c.id); return s + (it ? it.price * c.qty : 0); }, 0); }

  function addToCart(id) {
    const item = menuById.get(id);
    if (!item) return;
    const line = cart.find((c) => c.id === id);
    if (line) {
      if (line.qty >= 20) { toast('Миқдори ҳадди аксар — 20 дона', true); return; }
      line.qty += 1;
    } else {
      cart.push({ id, qty: 1 });
    }
    saveCart();
    syncCart();
    toast(`«${item.name}» ба сабад илова шуд`);
  }

  function setQty(id, delta) {
    const line = cart.find((c) => c.id === id);
    if (!line) return;
    line.qty += delta;
    if (line.qty <= 0) cart = cart.filter((c) => c.id !== id);
    if (line.qty > 20) line.qty = 20;
    saveCart();
    syncCart();
  }

  function removeFromCart(id) {
    cart = cart.filter((c) => c.id !== id);
    saveCart();
    syncCart();
  }

  function syncCart() {
    // remove items that no longer exist
    cart = cart.filter((c) => menuById.has(c.id));
    saveCart();
    badgeSync();

    const items = cart.map((c) => ({ ...menuById.get(c.id), qty: c.qty }));
    const hasItems = items.length > 0;

    $('#cartEmpty').hidden = hasItems;
    $('#cartContent').hidden = !hasItems;
    $('#cartFoot').hidden = !hasItems || !$('#orderSuccess').hidden;
    $('#cartTotal').textContent = fmt(cartTotal());

    $('#cartItems').innerHTML = items.map((it) => `
      <div class="cart-item" data-id="${it.id}">
        <img class="ci-img" src="${esc(it.image)}" alt="${esc(it.name)}">
        <div>
          <div class="ci-name">${esc(it.name)}</div>
          <div class="ci-price">${fmt(it.price)} × ${it.qty} = ${fmt(it.price * it.qty)}</div>
        </div>
        <div class="ci-controls">
          <div class="ci-qty">
            <button type="button" class="qty-btn" data-act="dec" aria-label="Кам кардан"><svg class="ic"><use href="#i-minus"/></svg></button>
            <span class="qty-val">${it.qty}</span>
            <button type="button" class="qty-btn" data-act="inc" aria-label="Зиёд кардан"><svg class="ic"><use href="#i-plus"/></svg></button>
          </div>
          <button type="button" class="ci-remove" data-act="remove"><svg class="ic"><use href="#i-trash"/></svg> Нест кардан</button>
        </div>
      </div>`).join('');
  }

  $('#cartItems').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const row = btn.closest('.cart-item');
    const id = Number(row.dataset.id);
    if (btn.dataset.act === 'inc') setQty(id, 1);
    else if (btn.dataset.act === 'dec') setQty(id, -1);
    else if (btn.dataset.act === 'remove') removeFromCart(id);
  });

  function openCart() {
    $('#toast').classList.remove('show');
    setPanel(cartDrawer, true, '#cartClose');
    syncOverlay();
  }
  function closeCart() {
    if (cartDrawer.classList.contains('open')) setPanel(cartDrawer, false);
    syncOverlay();
  }
  $('#cartOpen').addEventListener('click', openCart);
  $('#barCart').addEventListener('click', openCart);
  $('#cartClose').addEventListener('click', closeCart);
  $('#cartGoMenu').addEventListener('click', () => {
    closeCart();
    document.getElementById('menu').scrollIntoView({ behavior: 'smooth' });
  });

  /* ---------- Order form ---------- */
  const orderForm = $('#orderForm');
  const ordError = $('#ordError');
  const ordAddressField = $('#ordAddressField');
  const ordAddress = $('#ordAddress');
  function updateOrderType() {
    const type = orderForm.querySelector('input[name="type"]:checked').value;
    const isDelivery = type === 'delivery';
    ordAddressField.hidden = !isDelivery;
    ordAddress.required = isDelivery;
  }
  orderForm.querySelectorAll('input[name="type"]').forEach((r) => r.addEventListener('change', updateOrderType));
  updateOrderType();

  orderForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    ordError.hidden = true;
    const fd = new FormData(orderForm);
    const payload = {
      name: String(fd.get('name') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      type: String(fd.get('type') || 'delivery'),
      address: String(fd.get('address') || '').trim(),
      notes: String(fd.get('notes') || '').trim(),
      items: cart.map((c) => ({ id: c.id, qty: c.qty })),
    };
    if (payload.name.length < 2) { ordError.textContent = 'Лутфан ном ва насаби худро нависед.'; ordError.hidden = false; return; }
    if (!/^\+?[\d\s\-()]{7,20}$/.test(payload.phone)) { ordError.textContent = 'Рақами телефон дуруст нест.'; ordError.hidden = false; return; }
    if (payload.type === 'delivery' && payload.address.length < 5) { ordError.textContent = 'Барои расонидан суроғаро нависед.'; ordError.hidden = false; return; }
    if (!payload.items.length) { ordError.textContent = 'Сабади фармоиш холӣ аст.'; ordError.hidden = false; return; }

    const btn = $('#ordSubmit');
    btn.disabled = true;
    btn.textContent = 'Фиристода истодаем…';
    try {
      const data = await api('/api/orders', { method: 'POST', body: JSON.stringify(payload) });
      const lines = (data.items || []).map((it) => `${it.name} × ${it.qty} — ${fmt(it.price * it.qty)}`).join('\n');
      const typeLabel = payload.type === 'delivery' ? 'Ба хона' : 'Худам мегирам';
      const waText = `Салом! Фармоиши ман аз ресторани Royal.\nКод: ${data.code}\nНом: ${payload.name}\nТелефон: ${payload.phone}\nНавъ: ${typeLabel}${payload.type === 'delivery' ? `\nСуроға: ${payload.address}` : ''}\n\n${lines}\n\nҲамагӣ: ${fmt(data.total)}${payload.notes ? `\nЭзоҳ: ${payload.notes}` : ''}`;
      $('#ordSuccessCode').textContent = data.code;
      $('#ordSuccessNote').textContent = `${typeLabel} · Ҳамагӣ: ${fmt(data.total)}. Мо ба зудӣ барои тасдиқ занг мезанем.`;
      $('#ordWhatsApp').href = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(waText)}`;
      $('#orderSuccess').hidden = false;
      $('#cartContent').hidden = true;
      $('#cartFoot').hidden = true;
      cart = [];
      saveCart();
      badgeSync();
    } catch (err) {
      ordError.textContent = err.message;
      ordError.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Фармоишро тасдиқ кунед';
    }
  });

  function badgeSync() {
    const count = cartCount();
    const badge = $('#cartCount');
    badge.textContent = count;
    badge.classList.toggle('show', count > 0);
    const bar = $('#barCount');
    bar.textContent = count;
    bar.hidden = count === 0;
    syncDishButtons();
  }

  $('#ordAgain').addEventListener('click', () => {
    orderForm.reset();
    updateOrderType();
    $('#orderSuccess').hidden = true;
    $('#cartScroll').scrollTop = 0;
    syncCart();
  });

  /* ---------- Reservation ---------- */
  const bookingForm = $('#bookingForm');
  const resSuccess = $('#resSuccess');
  const resDate = $('#resDate');
  const resTime = $('#resTime');
  const resError = $('#resError');

  let slotInfo = [];
  const resSubmit = $('#resSubmit');
  const resSlotHint = $('#resSlotHint');

  function renderTimeOptions() {
    const prev = resTime.value || '19:00';
    if (!slotInfo.length) {
      resTime.innerHTML = SLOTS.map((s) => `<option value="${s}">${s}</option>`).join('');
      resTime.value = SLOTS.includes(prev) ? prev : '19:00';
      resSlotHint.hidden = true;
      resSubmit.disabled = false;
      return;
    }
    const avail = slotInfo.filter((s) => s.available);
    resTime.innerHTML = slotInfo.map((s) => {
      const suffix = s.past ? ' — гузашт' : (s.blocked ? ' — баста' : (s.full ? ' — пур' : ''));
      return `<option value="${s.time}"${s.available ? '' : ' disabled'}>${s.time}${suffix}</option>`;
    }).join('');
    const target = slotInfo.find((s) => s.time === prev && s.available)
      || slotInfo.find((s) => s.time === '19:00' && s.available)
      || avail[0];
    if (target) resTime.value = target.time; else resTime.removeAttribute('value');
    if (!avail.length) {
      resSlotHint.textContent = 'Барои ин сана ҳеҷ вақти озод нест. Лутфан санаи дигар интихоб кунед.';
      resSlotHint.classList.add('warn');
      resSlotHint.hidden = false;
    } else if (avail.length < slotInfo.length) {
      const blocked = slotInfo.filter((s) => s.blocked && !s.past).length;
      const full = slotInfo.filter((s) => s.full && !s.blocked && !s.past).length;
      const parts = [];
      const past = slotInfo.filter((s) => s.past).length;
      if (past) parts.push(`${past} вақт гузашт`);
      if (blocked) parts.push(`${blocked} вақт баста`);
      if (full) parts.push(`${full} вақт пур`);
      resSlotHint.textContent = `Вақтҳои ғайрифаъол: ${parts.join(', ')}.`;
      resSlotHint.classList.remove('warn');
      resSlotHint.hidden = false;
    } else {
      resSlotHint.hidden = true;
    }
    resSubmit.disabled = !avail.length;
  }

  async function refreshAvailability() {
    const date = resDate.value;
    if (!date) return;
    try {
      const data = await api(`/api/availability?date=${encodeURIComponent(date)}`);
      slotInfo = data.slots || [];
    } catch (e) { slotInfo = []; }
    // Today is already over (or every slot has passed): offer tomorrow instead.
    if (date === localToday(0) && slotInfo.length && slotInfo.every((s) => s.past)) {
      resDate.value = localToday(1);
      return refreshAvailability();
    }
    renderTimeOptions();
  }

  function resetResDate() {
    resDate.min = localToday(0);
    resDate.max = localToday(90);
    if (!resDate.value) resDate.value = localToday(0);
  }
  resetResDate();
  resDate.addEventListener('change', () => { if (resDate.value) refreshAvailability(); });
  refreshAvailability();

  bookingForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    resError.hidden = true;
    const fd = new FormData(bookingForm);
    const payload = {
      name: String(fd.get('name') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      date: String(fd.get('date') || ''),
      time: String(fd.get('time') || ''),
      guests: Number(fd.get('guests')),
      notes: String(fd.get('notes') || '').trim(),
    };
    if (payload.name.length < 2) { resError.textContent = 'Лутфан ном ва насаби худро нависед.'; resError.hidden = false; return; }
    if (!/^\+?[\d\s\-()]{7,20}$/.test(payload.phone)) { resError.textContent = 'Рақами телефон дуруст нест.'; resError.hidden = false; return; }
    if (!payload.date) { resError.textContent = 'Санаро интихоб кунед.'; resError.hidden = false; return; }
    if (!payload.time) { resError.textContent = 'Барои ин сана ҳеҷ вақти озод нест. Санаи дигар интихоб кунед.'; resError.hidden = false; return; }
    const chosenSlot = slotInfo.find((s) => s.time === payload.time);
    if (chosenSlot && !chosenSlot.available) { resError.textContent = 'Ин вақт ғайрифаъол аст. Лутфан вақти дигар интихоб кунед.'; resError.hidden = false; return; }

    const btn = resSubmit;
    btn.disabled = true;
    btn.textContent = 'Фиристода истодаем…';
    try {
      const data = await api('/api/reservations', { method: 'POST', body: JSON.stringify(payload) });
      $('#resSuccessName').textContent = payload.name.split(' ')[0];
      $('#resSuccessDetails').textContent = `${payload.guests} меҳмон · ${dateLabel(payload.date)} · ${payload.time}`;
      $('#resSuccessCode').textContent = data.code;
      const waText = `Салом! Миз ҷойгир кардам.\nКод: ${data.code}\nНом: ${payload.name}\nТелефон: ${payload.phone}\nСана: ${dateLabel(payload.date)}\nВақт: ${payload.time}\nМеҳмонон: ${payload.guests}${payload.notes ? `\nЭзоҳ: ${payload.notes}` : ''}`;
      $('#resWhatsApp').href = `https://wa.me/${WA_NUMBER}?text=${encodeURIComponent(waText)}`;
      bookingForm.hidden = true;
      resSuccess.hidden = false;
      toast('Миз бо муваффақият ҷойгир карда шуд');
      refreshAvailability();
    } catch (err) {
      resError.textContent = err.message;
      resError.hidden = false;
      if (err.status === 409) refreshAvailability();
    } finally {
      btn.disabled = false;
      btn.innerHTML = 'Мизро ҷойгир кунед <svg class="ic"><use href="#i-arrow-right"/></svg>';
      if (resSubmit.disabled) btn.disabled = true;
    }
  });

  $('#resAgain').addEventListener('click', () => {
    bookingForm.reset();
    resDate.value = localToday(0);
    resetResDate();
    resSuccess.hidden = true;
    bookingForm.hidden = false;
    refreshAvailability();
  });

  /* ---------- Contact form ---------- */
  const contactForm = $('#contactForm');
  const cError = $('#cError');
  contactForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    cError.hidden = true;
    const fd = new FormData(contactForm);
    const payload = {
      name: String(fd.get('name') || '').trim(),
      phone: String(fd.get('phone') || '').trim(),
      message: String(fd.get('message') || '').trim(),
    };
    if (payload.name.length < 2) { cError.textContent = 'Лутфан номи худро нависед.'; cError.hidden = false; return; }
    if (payload.phone && !/^\+?[\d\s\-()]{7,20}$/.test(payload.phone)) { cError.textContent = 'Рақами телефон дуруст нест.'; cError.hidden = false; return; }
    if (payload.message.length < 5) { cError.textContent = 'Паём хеле кӯтоҳ аст.'; cError.hidden = false; return; }
    const btn = $('#cSubmit');
    btn.disabled = true;
    btn.textContent = 'Фиристода истодаем…';
    try {
      await api('/api/contact', { method: 'POST', body: JSON.stringify(payload) });
      contactForm.reset();
      toast('Паёми шумо фиристода шуд. Ташаккур!');
    } catch (err) {
      cError.textContent = err.message;
      cError.hidden = false;
    } finally {
      btn.disabled = false;
      btn.innerHTML = 'Фиристодан <svg class="ic"><use href="#i-send"/></svg>';
    }
  });

  /* ---------- Reviews slider ---------- */
  const track = $('#reviewTrack');
  const dotsEl = $('#revDots');
  let reviews = [];
  let slide = 0;
  let autoTimer = null;

  function starRow(rating, cls = '') {
    return Array.from({ length: 5 }, (_, i) => `<svg class="ic ${cls}${i < rating ? '' : ' off'}"><use href="#i-star"/></svg>`).join('');
  }

  function renderReviews() {
    if (!reviews.length) {
      track.innerHTML = `<div class="review-slide"><div class="review-card"><p class="review-text">Ҳоло тақриз нест. Аввалин шуда фикри худро нависед!</p></div></div>`;
      dotsEl.innerHTML = '';
      return;
    }
    track.innerHTML = reviews.map((r) => `
      <div class="review-slide">
        <div class="review-card">
          <svg class="ic fill review-quote"><use href="#i-quote"/></svg>
          <div class="review-stars" aria-label="Баҳо: ${r.rating} аз 5">${starRow(r.rating)}</div>
          <p class="review-text">${esc(r.text)}</p>
          <div class="review-author">
            <div class="review-avatar">${esc(String(r.name).trim().charAt(0).toUpperCase())}</div>
            <div class="review-meta"><strong>${esc(r.name)}</strong><span>Меҳмони Royal Restaurant</span></div>
          </div>
        </div>
      </div>`).join('');
    dotsEl.innerHTML = reviews.map((_, i) => `<button type="button" class="dot${i === 0 ? ' active' : ''}" data-i="${i}" aria-label="Тақризи ${i + 1}"></button>`).join('');
    slide = 0;
    updateSlider();
  }

  function updateSlider() {
    track.style.transform = `translateX(-${slide * 100}%)`;
    $$('.dot', dotsEl).forEach((d, i) => d.classList.toggle('active', i === slide));
  }
  function goSlide(i) {
    if (!reviews.length) return;
    slide = (i + reviews.length) % reviews.length;
    updateSlider();
    restartAuto();
  }
  function restartAuto() {
    clearInterval(autoTimer);
    if (reviews.length > 1) autoTimer = setInterval(() => { slide = (slide + 1) % reviews.length; updateSlider(); }, 6500);
  }
  $('#revPrev').addEventListener('click', () => goSlide(slide - 1));
  $('#revNext').addEventListener('click', () => goSlide(slide + 1));
  dotsEl.addEventListener('click', (e) => { const d = e.target.closest('.dot'); if (d) goSlide(Number(d.dataset.i)); });
  const sliderEl = $('#reviewSlider');
  sliderEl.addEventListener('mouseenter', () => clearInterval(autoTimer));
  sliderEl.addEventListener('mouseleave', restartAuto);

  function showRating(stats) {
    if (!stats || !stats.count) return;
    const avg = Number(stats.avg) || 0;
    const avgText = avg.toFixed(1).replace('.', ',');
    $('#heroRating').innerHTML = `<strong>${avgText}</strong> аз 5 · ${stats.count} тақризи меҳмонон`;
    $('#heroStars').setAttribute('aria-label', `Баҳо: ${avgText} аз 5`);
    $$('#heroStars .ic').forEach((st, i) => st.classList.toggle('off', i >= Math.round(avg)));
    const stat = $('#statRating');
    stat.dataset.count = String(avg);
    if (stat.dataset.animated) stat.textContent = avgText;
  }

  async function loadReviews() {
    try {
      const data = await api('/api/reviews');
      reviews = data.reviews || [];
      showRating(data.stats);
    } catch (e) { reviews = []; }
    renderReviews();
    restartAuto();
  }

  /* ---------- Review modal ---------- */
  const reviewModal = $('#reviewModal');
  const reviewForm = $('#reviewForm');
  const reviewError = $('#reviewError');
  let rating = 5;
  function paintRating() {
    $$('#ratingInput button').forEach((b) => b.classList.toggle('active', Number(b.dataset.value) <= rating));
  }
  $$('#ratingInput button').forEach((b) => b.addEventListener('click', () => { rating = Number(b.dataset.value); paintRating(); }));
  function openReviewModal() {
    setPanel(reviewModal, true, '#reviewName');
    lockBody(true);
  }
  function closeReviewModal() {
    setPanel(reviewModal, false);
    lockBody(mobileNav.classList.contains('open') || cartDrawer.classList.contains('open'));
  }
  $('#reviewOpen').addEventListener('click', openReviewModal);
  $('#reviewClose').addEventListener('click', closeReviewModal);
  reviewModal.addEventListener('click', (e) => { if (e.target === reviewModal) closeReviewModal(); });

  reviewForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    reviewError.hidden = true;
    const payload = { name: $('#reviewName').value.trim(), rating, text: $('#reviewText').value.trim() };
    if (payload.name.length < 2) { reviewError.textContent = 'Лутфан номи худро нависед.'; reviewError.hidden = false; return; }
    if (payload.text.length < 5) { reviewError.textContent = 'Тақриз хеле кӯтоҳ аст.'; reviewError.hidden = false; return; }
    const btn = $('#reviewSubmit');
    btn.disabled = true;
    btn.textContent = 'Фиристода истодаем…';
    try {
      await api('/api/reviews', { method: 'POST', body: JSON.stringify(payload) });
      reviewForm.reset();
      rating = 5;
      paintRating();
      closeReviewModal();
      toast('Ташаккур! Тақризи шумо пас аз санҷиш нашр мешавад');
    } catch (err) {
      reviewError.textContent = err.message;
      reviewError.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Тақризро фиристед';
    }
  });
  paintRating();

  /* ---------- Lightbox ---------- */
  const lightbox = $('#lightbox');
  const lightboxImg = $('#lightboxImg');
  const lightboxCaption = $('#lightboxCaption');
  const gItems = $$('.g-item');
  let lbIndex = 0;
  function showLightbox(i) {
    lbIndex = (i + gItems.length) % gItems.length;
    const el = gItems[lbIndex];
    lightboxImg.src = el.dataset.lightbox;
    lightboxImg.alt = el.dataset.caption || '';
    lightboxCaption.textContent = el.dataset.caption || '';
    if (!lightbox.classList.contains('open')) setPanel(lightbox, true, '#lightboxClose');
    lockBody(true);
  }
  function closeLightbox() {
    setPanel(lightbox, false);
    lockBody(mobileNav.classList.contains('open') || cartDrawer.classList.contains('open') || reviewModal.classList.contains('open'));
  }
  gItems.forEach((el, i) => el.addEventListener('click', () => showLightbox(i)));
  $('#lightboxClose').addEventListener('click', closeLightbox);
  $('#lightboxPrev').addEventListener('click', () => showLightbox(lbIndex - 1));
  $('#lightboxNext').addEventListener('click', () => showLightbox(lbIndex + 1));
  lightbox.addEventListener('click', (e) => { if (e.target === lightbox) closeLightbox(); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (lightbox.classList.contains('open')) closeLightbox();
      else if (reviewModal.classList.contains('open')) closeReviewModal();
      else if (cartDrawer.classList.contains('open') || mobileNav.classList.contains('open')) {
        closeMobileNav(); closeCart(); syncOverlay();
        lockBody(false);
      }
    } else if (lightbox.classList.contains('open')) {
      if (e.key === 'ArrowLeft') showLightbox(lbIndex - 1);
      if (e.key === 'ArrowRight') showLightbox(lbIndex + 1);
    }
  });

  /* ---------- Init ---------- */
  loadMenu();
  loadReviews();
})();
