(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => `${Math.round(Number(n) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} смн`;
  const TOKEN_KEY = 'royal_admin_token';
  /* Broken dish photo → fallback picture (no inline handlers, so the page works under CSP). */
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.dataset.fallback !== '1' && !t.src.endsWith('/images/food.jpg')) { t.dataset.fallback = '1'; t.src = '/images/food.jpg'; }
  }, true);
  const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

  const RES_LABELS = { new: 'Нав', confirmed: 'Тасдиқшуда', cancelled: 'Бекоршуда' };
  const ORD_LABELS = { new: 'Нав', preparing: 'Омода мешавад', delivered: 'Расонида шуд', cancelled: 'Бекоршуда' };
  const TITLES = { overview: 'Хулоса', reservations: 'Ҷойгиркуниҳо', orders: 'Фармоишҳо', slots: 'Вақтҳо', menu: 'Меню', categories: 'Категорияҳо', reviews: 'Тақризҳо', messages: 'Паёмҳо' };
  let token = '';
  try { token = sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { token = ''; }
  let state = { tab: 'overview', menu: [], categories: [], editingId: null, openMenuForm: false };

  /* ---------- Toast ---------- */
  let toastTimer = null;
  function toast(msg, isError = false) {
    const t = $('#toast');
    $('#toastText').textContent = msg;
    t.classList.toggle('error', isError);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 3000);
  }

  /* ---------- API ---------- */
  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, { ...opts, headers });
    let data = {};
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (res.status === 401 && path !== '/api/admin/login') {
      logout(true);
      throw new Error(data.error || 'Воридшавӣ лозим аст.');
    }
    if (!res.ok) throw new Error(data.error || 'Хатогӣ рух дод.');
    return data;
  }

  function fmtDate(s) {
    if (!s) return '';
    const d = new Date(String(s).replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return String(s).slice(0, 16);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function starsHtml(r) {
    return Array.from({ length: 5 }, (_, i) => `<svg class="ic${i < r ? '' : ' off'}"><use href="#i-star"/></svg>`).join('');
  }

  /* ---------- Views ---------- */
  function showLogin() {
    $('#appView').hidden = true;
    $('#loginView').hidden = false;
    setTimeout(() => { const p = $('#loginPass'); if (p) p.focus(); }, 60);
  }
  function showApp() {
    $('#loginView').hidden = true;
    $('#appView').hidden = false;
    const now = new Date();
    $('#adminDate').textContent = `${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`;
    switchTab('overview');
    refreshBadges();
  }
  function logout(silent = false) {
    token = '';
    try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
    showLogin();
    if (!silent) toast('Шумо баромадед');
  }

  /* ---------- Login ---------- */
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.hidden = true;
    const password = $('#loginPass').value;
    if (!password) { errEl.textContent = 'Рамзро ворид кунед.'; errEl.hidden = false; return; }
    const btn = $('#loginBtn');
    btn.disabled = true;
    btn.innerHTML = 'Санҷида истодаем…';
    try {
      const data = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
      token = data.token;
      try { sessionStorage.setItem(TOKEN_KEY, token); } catch (e) { /* ignore */ }
      $('#loginPass').value = '';
      showApp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      const passEl = $('#loginPass');
      passEl.focus();
      passEl.select();
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<svg class="ic"><use href="#i-lock"/></svg> Даромадан';
    }
  });
  $('#logoutBtn').addEventListener('click', () => logout());

  /* ---------- Tabs ---------- */
  const loaders = {
    overview: loadOverview,
    reservations: loadReservations,
    orders: loadOrders,
    slots: loadSlotsAdmin,
    menu: loadMenuAdmin,
    categories: loadCategoriesAdmin,
    reviews: loadReviewsAdmin,
    messages: loadMessages,
  };
  function switchTab(tab) {
    if (!TITLES[tab]) return;
    state.tab = tab;
    $$('#sideNav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $$('.tab-panel').forEach((p) => { p.hidden = p.id !== `tab-${tab}`; });
    $('#tabTitle').textContent = TITLES[tab];
    loaders[tab]().catch((err) => toast(err.message, true));
  }
  $('#sideNav').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-tab]');
    if (btn) switchTab(btn.dataset.tab);
  });
  $('#refreshBtn').addEventListener('click', () => { switchTab(state.tab); refreshBadges(); toast('Навсозӣ шуд'); });

  async function refreshBadges() {
    try {
      const { stats } = await api('/api/admin/stats');
      const setBadge = (el, n) => { el.hidden = !n; el.textContent = n; };
      setBadge($('#badgeRes'), stats.reservationsPending);
      setBadge($('#badgeOrd'), stats.ordersPending);
    } catch (e) { /* ignore */ }
  }

  /* ---------- Overview ---------- */
  async function loadOverview() {
    const { stats } = await api('/api/admin/stats');
    const cards = [
      ['Ҷойгиркуниҳо', stats.reservationsTotal, `${stats.reservationsPending} нав · ${stats.reservationsToday} имрӯз`],
      ['Фармоишҳо', stats.ordersTotal, `${stats.ordersPending} дар кор`],
      ['Даромад', fmt(stats.revenue), 'аз фармоишҳои фаъол'],
      ['Тақризҳо', stats.reviewsTotal, stats.reviewsPending ? `${stats.reviewsPending} интизори тасдиқ · баҳо: ${stats.reviewsAvg}` : `баҳои миёна: ${stats.reviewsAvg} аз 5`],
      ['Паёмҳо', stats.messagesTotal, 'паёмҳои воридшуда'],
      ['Меню', stats.menuTotal, `${stats.menuUnavailable} ғайрифаъол`],
    ];
    $('#statsGrid').innerHTML = cards.map(([label, value, sub]) => `
      <div class="stat-card"><small>${esc(label)}</small><strong>${esc(value)}</strong><span>${esc(sub)}</span></div>`).join('');
  }

  /* ---------- Reservations ---------- */
  async function loadReservations() {
    const { reservations } = await api('/api/admin/reservations');
    const body = $('#resBody');
    $('#resEmpty').hidden = reservations.length > 0;
    body.innerHTML = reservations.map((r) => `
      <tr>
        <td class="cell-code" data-label="Код">${esc(r.code)}</td>
        <td data-label="Меҳмон"><div class="cell-stack"><span class="cell-main">${esc(r.name)}</span><span class="cell-sub">${esc(r.phone)} · ${fmtDate(r.created_at)}</span></div></td>
        <td data-label="Сана ва вақт"><div class="cell-stack"><span class="cell-main">${esc(r.date)}</span><span class="cell-sub">${esc(r.time)}</span></div></td>
        <td data-label="Шумора">${esc(r.guests)} чел.</td>
        <td class="cell-notes" data-label="Эзоҳ">${esc(r.notes || '—')}</td>
        <td data-label="Ҳолат">
          <select class="status-select" data-res="${r.id}" aria-label="Ҳолати ҷойгиркунӣ">
            ${Object.entries(RES_LABELS).map(([k, v]) => `<option value="${k}"${r.status === k ? ' selected' : ''}>${v}</option>`).join('')}
          </select>
        </td>
      </tr>`).join('');
  }
  $('#resBody').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-res]');
    if (!sel) return;
    try {
      await api(`/api/admin/reservations/${sel.dataset.res}`, { method: 'PATCH', body: JSON.stringify({ status: sel.value }) });
      toast('Ҳолат тағйир ёфт');
      refreshBadges();
    } catch (err) { toast(err.message, true); loadReservations(); }
  });

  /* ---------- Orders ---------- */
  async function loadOrders() {
    const { orders } = await api('/api/admin/orders');
    const list = $('#ordersList');
    $('#ordEmpty').hidden = orders.length > 0;
    list.innerHTML = orders.map((o) => `
      <article class="order-card">
        <div class="order-head">
          <div><strong class="order-code">${esc(o.code)}</strong><span class="order-date">${fmtDate(o.created_at)}</span></div>
          <select class="status-select" data-ord="${o.id}" aria-label="Ҳолати фармоиш">
            ${Object.entries(ORD_LABELS).map(([k, v]) => `<option value="${k}"${o.status === k ? ' selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div class="order-info">
          <span><svg class="ic"><use href="#i-user"/></svg> ${esc(o.name)}</span>
          <span><svg class="ic"><use href="#i-phone"/></svg> ${esc(o.phone)}</span>
          <span><svg class="ic"><use href="#i-pin"/></svg> ${o.type === 'delivery' ? `Ба хона: ${esc(o.address)}` : 'Худам мегирад'}</span>
        </div>
        <ul class="order-items">
          ${(o.items || []).map((it) => `<li><span>${esc(it.name)} × ${esc(it.qty)}</span><span>${fmt(it.price * it.qty)}</span></li>`).join('')}
        </ul>
        <div class="order-total"><span>Ҳамагӣ</span><strong>${fmt(o.total)}</strong></div>
        ${o.notes ? `<p class="order-notes">Эзоҳ: ${esc(o.notes)}</p>` : ''}
      </article>`).join('');
  }
  $('#ordersList').addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-ord]');
    if (!sel) return;
    try {
      await api(`/api/admin/orders/${sel.dataset.ord}`, { method: 'PATCH', body: JSON.stringify({ status: sel.value }) });
      toast('Ҳолати фармоиш тағйир ёфт');
      refreshBadges();
    } catch (err) { toast(err.message, true); loadOrders(); }
  });

  /* ---------- Time slots ---------- */
  const slotDate = $('#slotDate');
  const slotsGrid = $('#slotsGrid');
  const todayStr = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  if (!slotDate.value) slotDate.value = todayStr();

  async function loadSlotsAdmin() {
    if (!slotDate.value) slotDate.value = todayStr();
    const data = await api(`/api/admin/slots?date=${encodeURIComponent(slotDate.value)}`);
    renderSlots(data);
  }
  function renderSlots(data) {
    const slots = data.slots || [];
    const blockedCount = slots.filter((s) => s.blocked).length;
    slotsGrid.innerHTML = slots.map((s) => {
      const state = s.blocked ? 'blocked' : (s.full ? 'full' : 'free');
      const label = s.blocked ? 'Баста' : (s.full ? 'Пур' : 'Озод');
      return `
        <div class="slot-card ${state}">
          <div class="slot-time">${esc(s.time)}</div>
          <div class="slot-meta">${esc(s.booked)} аз ${esc(s.capacity)} миз</div>
          <span class="slot-badge">${label}</span>
          <button type="button" class="btn btn-sm ${s.blocked ? 'btn-green' : 'btn-outline'}" data-slot-toggle="${esc(s.time)}" data-blocked="${s.blocked ? 1 : 0}">${s.blocked ? 'Кушодан' : 'Бастан'}</button>
        </div>`;
    }).join('');
    const bulk = $('.slots-bulk');
    bulk.hidden = slots.length === 0;
    $('#blockDayBtn').disabled = blockedCount === slots.length;
    $('#unblockDayBtn').disabled = blockedCount === 0;
  }
  slotDate.addEventListener('change', () => { loadSlotsAdmin().catch((err) => toast(err.message, true)); });
  slotsGrid.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-slot-toggle]');
    if (!btn) return;
    try {
      await api('/api/admin/slots/block', { method: 'POST', body: JSON.stringify({ date: slotDate.value, time: btn.dataset.slotToggle, blocked: btn.dataset.blocked !== '1' }) });
      toast(btn.dataset.blocked === '1' ? 'Вақт кушода шуд' : 'Вақт баста шуд');
      await loadSlotsAdmin();
    } catch (err) { toast(err.message, true); }
  });
  async function setDayBlocked(blocked) {
    try {
      await api('/api/admin/slots/block', { method: 'POST', body: JSON.stringify({ date: slotDate.value, time: 'all', blocked }) });
      toast(blocked ? 'Тамоми рӯз баста шуд' : 'Тамоми рӯз кушода шуд');
      await loadSlotsAdmin();
    } catch (err) { toast(err.message, true); }
  }
  $('#blockDayBtn').addEventListener('click', () => setDayBlocked(true));
  $('#unblockDayBtn').addEventListener('click', () => setDayBlocked(false));

  /* ---------- Categories ---------- */
  async function loadCategoriesAdmin() {
    const { categories } = await api('/api/admin/categories');
    $('#catList').innerHTML = categories.map((c) => `
      <div class="cat-row" data-cat-id="${c.id}">
        <div class="cat-info">
          <input class="cat-input" value="${esc(c.name)}" maxlength="40" aria-label="Номи категория">
          <span class="cat-count">${esc(c.count)} таом</span>
        </div>
        <div class="cat-actions">
          <button type="button" class="btn btn-sm btn-gold" data-cat-save="${c.id}">Нигоҳ доштан</button>
          <button type="button" class="btn btn-sm btn-danger" data-cat-del="${c.id}">Нест кардан</button>
        </div>
      </div>`).join('');
  }
  $('#catForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#catError');
    errEl.hidden = true;
    const input = $('#catName');
    const name = input.value.trim();
    if (name.length < 2) { errEl.textContent = 'Номи категорияро нависед.'; errEl.hidden = false; return; }
    const btn = $('#catAddBtn');
    btn.disabled = true;
    try {
      await api('/api/admin/categories', { method: 'POST', body: JSON.stringify({ name }) });
      input.value = '';
      toast('Категорияи нав илова шуд');
      await loadCategoriesAdmin();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally { btn.disabled = false; }
  });
  $('#catList').addEventListener('click', async (e) => {
    const save = e.target.closest('[data-cat-save]');
    const del = e.target.closest('[data-cat-del]');
    if (!save && !del) return;
    const row = e.target.closest('.cat-row');
    try {
      if (save) {
        const name = row.querySelector('.cat-input').value.trim();
        await api(`/api/admin/categories/${save.dataset.catSave}`, { method: 'PATCH', body: JSON.stringify({ name }) });
        toast('Номи категория тағйир ёфт');
      } else {
        if (!confirm('Категория нест карда шавад?')) return;
        await api(`/api/admin/categories/${del.dataset.catDel}`, { method: 'DELETE' });
        toast('Категория нест карда шуд');
      }
      await loadCategoriesAdmin();
    } catch (err) { toast(err.message, true); }
  });

  /* ---------- Menu ---------- */
  const menuForm = $('#menuForm');
  function menuFormFill(item) {
    state.editingId = item ? item.id : null;
    $('#menuFormTitle').textContent = item ? 'Таҳрири таом' : 'Таоми нав';
    $('#mName').value = item ? item.name : '';
    $('#mCategory').value = item ? item.category : (state.categories[0] || '');
    $('#mPrice').value = item ? item.price : '';
    $('#mBadge').value = item && item.badge ? item.badge : '';
    $('#mImage').value = item ? item.image : '';
    $('#mDesc').value = item ? item.description : '';
    $('#menuError').hidden = true;
    state.openMenuForm = true;
    menuForm.hidden = false;
    menuForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    $('#mName').focus();
  }
  function hideMenuForm() {
    state.openMenuForm = false;
    state.editingId = null;
    menuForm.hidden = true;
  }

  async function loadMenuAdmin() {
    const data = await api('/api/admin/menu');
    state.menu = data.items || [];
    state.categories = data.categories || [];
    $('#mCategory').innerHTML = state.categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    renderMenuAdmin();
  }
  function renderMenuAdmin() {
    const grid = $('#menuAdminGrid');
    if (!state.menu.length) { grid.innerHTML = '<div class="empty-state">Меню холӣ аст. Таоми нав илова кунед.</div>'; return; }
    grid.innerHTML = state.menu.map((it) => `
      <article class="adm-dish${it.available ? '' : ' off'}">
        <div class="adm-dish-media">
          <img src="${esc(it.image)}" alt="${esc(it.name)}" loading="lazy">
          ${it.badge ? `<span class="adm-dish-badge">${esc(it.badge)}</span>` : ''}
        </div>
        <div class="adm-dish-body">
          <div class="adm-dish-top"><strong>${esc(it.name)}</strong><span>${fmt(it.price)}</span></div>
          <div class="adm-dish-cat">${esc(it.category)}${it.available ? '' : ' · Ғайрифаъол'}</div>
          <p class="adm-dish-desc">${esc(it.description)}</p>
          <div class="adm-dish-actions">
            <button type="button" class="btn btn-sm ${it.available ? 'btn-green' : 'btn-dark'}" data-menu-toggle="${it.id}">${it.available ? 'Дастрас' : 'Ғайрифаъол'}</button>
            <button type="button" class="btn btn-sm btn-outline" data-menu-edit="${it.id}">Таҳрир</button>
            <button type="button" class="btn btn-sm btn-danger" data-menu-del="${it.id}">Нест кардан</button>
          </div>
        </div>
      </article>`).join('');
  }

  $('#newDishBtn').addEventListener('click', () => menuFormFill(null));
  $('#mCancel').addEventListener('click', hideMenuForm);
  menuForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('#menuError');
    errEl.hidden = true;
    const payload = {
      name: $('#mName').value.trim(),
      category: $('#mCategory').value,
      price: Number($('#mPrice').value),
      badge: $('#mBadge').value.trim(),
      image: $('#mImage').value.trim(),
      description: $('#mDesc').value.trim(),
    };
    if (payload.name.length < 2) { errEl.textContent = 'Номи таомро нависед.'; errEl.hidden = false; return; }
    if (!Number.isInteger(payload.price) || payload.price < 1) { errEl.textContent = 'Нархро дуруст нависед.'; errEl.hidden = false; return; }
    const btn = $('#mSave');
    btn.disabled = true;
    try {
      if (state.editingId) {
        await api(`/api/admin/menu/${state.editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('Таом навсозӣ шуд');
      } else {
        await api('/api/admin/menu', { method: 'POST', body: JSON.stringify(payload) });
        toast('Таоми нав илова шуд');
      }
      hideMenuForm();
      await loadMenuAdmin();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
    } finally {
      btn.disabled = false;
    }
  });

  $('#menuAdminGrid').addEventListener('click', async (e) => {
    const toggle = e.target.closest('[data-menu-toggle]');
    const edit = e.target.closest('[data-menu-edit]');
    const del = e.target.closest('[data-menu-del]');
    try {
      if (toggle) {
        const item = state.menu.find((m) => m.id === Number(toggle.dataset.menuToggle));
        if (!item) return;
        await api(`/api/admin/menu/${item.id}`, { method: 'PATCH', body: JSON.stringify({ available: !item.available }) });
        toast(item.available ? 'Таом ғайрифаъол шуд' : 'Таом фаъол шуд');
        await loadMenuAdmin();
      } else if (edit) {
        const item = state.menu.find((m) => m.id === Number(edit.dataset.menuEdit));
        if (item) menuFormFill(item);
      } else if (del) {
        const item = state.menu.find((m) => m.id === Number(del.dataset.menuDel));
        if (!item) return;
        if (!confirm(`«${item.name}» аз меню нест карда шавад?`)) return;
        await api(`/api/admin/menu/${item.id}`, { method: 'DELETE' });
        toast('Таом нест карда шуд');
        if (state.editingId === item.id) hideMenuForm();
        await loadMenuAdmin();
      }
    } catch (err) { toast(err.message, true); }
  });

  /* ---------- Reviews ---------- */
  async function loadReviewsAdmin() {
    const { reviews } = await api('/api/admin/reviews');
    $('#revEmpty').hidden = reviews.length > 0;
    $('#reviewsList').innerHTML = reviews.map((r) => `
      <article class="order-card${r.approved ? '' : ' unapproved'}">
        <div class="rev-head">
          <div>
            <strong class="cell-main">${esc(r.name)}</strong>
            <span class="order-date">${fmtDate(r.created_at)}</span>
            <div class="rev-stars" aria-label="Баҳо: ${r.rating} аз 5">${starsHtml(r.rating)}</div>
          </div>
          <div class="order-actions">
            <button type="button" class="btn btn-sm ${r.approved ? 'btn-outline' : 'btn-green'}" data-review-approve="${r.id}" data-next="${r.approved ? 0 : 1}">${r.approved ? 'Пинҳон кардан' : 'Нашр кардан'}</button>
            <button type="button" class="btn btn-sm btn-danger" data-review-del="${r.id}">Нест кардан</button>
          </div>
        </div>
        <p class="rev-text">${esc(r.text)}</p>
      </article>`).join('');
  }
  $('#reviewsList').addEventListener('click', async (e) => {
    const ap = e.target.closest('[data-review-approve]');
    const del = e.target.closest('[data-review-del]');
    try {
      if (ap) {
        await api(`/api/admin/reviews/${ap.dataset.reviewApprove}`, { method: 'PATCH', body: JSON.stringify({ approved: ap.dataset.next === '1' }) });
        toast(ap.dataset.next === '1' ? 'Тақриз нашр шуд' : 'Тақриз пинҳон шуд');
        await loadReviewsAdmin();
      } else if (del) {
        if (!confirm('Тақриз нест карда шавад?')) return;
        await api(`/api/admin/reviews/${del.dataset.reviewDel}`, { method: 'DELETE' });
        toast('Тақриз нест карда шуд');
        await loadReviewsAdmin();
      }
    } catch (err) { toast(err.message, true); }
  });

  /* ---------- Messages ---------- */
  async function loadMessages() {
    const { messages } = await api('/api/admin/messages');
    $('#msgEmpty').hidden = messages.length > 0;
    $('#messagesList').innerHTML = messages.map((m) => `
      <article class="order-card">
        <div class="order-head">
          <div><strong class="cell-main">${esc(m.name)}</strong><span class="order-date">${fmtDate(m.created_at)}</span></div>
          <div class="order-actions">
            <button type="button" class="btn btn-sm btn-danger" data-msg-del="${m.id}">Нест кардан</button>
          </div>
        </div>
        <div class="order-info">
          ${m.phone ? `<span><svg class="ic"><use href="#i-phone"/></svg> ${esc(m.phone)}</span>` : ''}
        </div>
        <p class="msg-text">${esc(m.message)}</p>
      </article>`).join('');
  }
  $('#messagesList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-msg-del]');
    if (!del) return;
    if (!confirm('Паём нест карда шавад?')) return;
    try {
      await api(`/api/admin/messages/${del.dataset.msgDel}`, { method: 'DELETE' });
      toast('Паём нест карда шуд');
      await loadMessages();
    } catch (err) { toast(err.message, true); }
  });

  /* ---------- Init ---------- */
  if (token) {
    api('/api/admin/stats').then(() => showApp()).catch(() => showLogin());
  } else {
    showLogin();
  }
})();
