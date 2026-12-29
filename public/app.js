// LevelPrint CRM — интерфейс (без фреймворков)
(() => {
  const app = document.getElementById('app');
  const state = { user: null, company: {}, settings: { margin: 3, vat: 12 }, lang: localStorage.getItem('lp_lang') || 'ru' };

  // ---------- Помощники ----------
  const t = (key, vars = {}) => {
    const s = (I18N[state.lang] && I18N[state.lang][key]) ?? I18N.ru[key] ?? key;
    return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (Math.round(Number(n || 0) * 100) / 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const fmt4 = (n) => (Math.round(Number(n || 0) * 10000) / 10000).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
  const money = (n) => `${fmt(n)} ${t('currency')}`;
  const parseNum = (v) => Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  // Полный доступ — администратор, директор, финансовый директор (решает сервер, здесь только показ)
  const isAdmin = () => !!state.user && !!state.user.full;
  const has = (sec) => !!state.user && (state.user.sections || []).includes(sec);
  const homeHash = () => (state.user.position === 'designer' && has('design') ? '#/design' : state.user.position === 'printer' && has('print') ? '#/print' : state.user.position === 'cutter' && has('cut') ? '#/cut' : state.user.position === 'callcenter' && has('callcenter') ? '#/callcenter'
    : has('leads') ? '#/leads'
      : has('materials') ? '#/materials' : '#/profile');

  // Единицы измерения: значение хранится коротко, в списке показывается с расшифровкой
  const UNITS = [
    ['м²', 'unit_m2'], ['м', 'unit_m'], ['п.м.', 'unit_pm'], ['шт', 'unit_pcs'], ['лист', 'unit_sheet'], ['рулон', 'unit_roll'],
    ['пачка', 'unit_pack'], ['комплект', 'unit_set'], ['кг', 'unit_kg'], ['л', 'unit_l'], ['час', 'unit_hour'], ['мешок', 'unit_bag'], ['бухта', 'unit_coil'],
  ];
  const unitOptions = (current) => {
    const list = UNITS.map(([value, key]) => ({ value, label: t(key) }));
    if (current && !list.some((o) => o.value === current)) list.push({ value: current, label: current });
    return list;
  };
  const unitSelect = (attrs, current, short = false) => `<select ${attrs}>${unitOptions(current).map((o) => `<option value="${esc(o.value)}" ${o.value === current ? 'selected' : ''}>${esc(short ? o.value : o.label)}</option>`).join('')}</select>`;

  // Должности сотрудников
  const POSITIONS = ['director', 'cfo', 'administrator', 'supply', 'printer', 'sales', 'callcenter', 'designer', 'cutter', 'worker'];
  const FULL_POSITIONS = ['director', 'cfo', 'administrator'];
  const initials = (u) => [(u.first_name || u.name || '?')[0], (u.last_name || '')[0]].filter(Boolean).join('').toUpperCase();
  const avatarHtml = (u, cls = 'avatar') => (u.avatar
    ? `<span class="${cls}"><img src="/api/users/${u.id}/avatar?v=${encodeURIComponent(u.avatar)}" alt=""></span>`
    : `<span class="${cls}" aria-hidden="true">${esc(initials(u))}</span>`);
  // Имя и фамилия сотрудника (для меню)
  const fullNameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || u.name || '';
  const positionOptions = () => POSITIONS.map((p) => ({ value: p, label: t('pos_' + p) }));

  // Тема оформления
  const getTheme = () => localStorage.getItem('lp_theme') === 'dark' ? 'dark' : 'light';
  const applyTheme = () => { document.documentElement.dataset.theme = getTheme(); };
  const themeButton = () => `<button class="theme-btn" data-theme-toggle title="${t(getTheme() === 'dark' ? 'themeLight' : 'themeDark')}" aria-label="${t(getTheme() === 'dark' ? 'themeLight' : 'themeDark')}">
    ${getTheme() === 'dark'
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>'}
  </button>`;
  function bindTheme(root) {
    root.querySelectorAll('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => {
      localStorage.setItem('lp_theme', getTheme() === 'dark' ? 'light' : 'dark');
      applyTheme();
      // обновляем все переключатели темы (в меню и в профиле)
      document.querySelectorAll('[data-theme-toggle]').forEach((old) => {
        const tmp = document.createElement('div');
        tmp.innerHTML = themeButton();
        const fresh = tmp.firstElementChild;
        old.replaceWith(fresh);
        bindTheme(fresh.parentElement);
      });
    }));
  }

  // Двойное нажатие: точно такой же POST, пока первый не закончился (и ещё 0,6 с), не отправляется второй раз — берём тот же ответ
  const sentPosts = new Map();
  function api(method, url, body) {
    if (method !== 'POST') return request(method, url, body);
    const key = url + ' ' + JSON.stringify(body ?? {});
    if (sentPosts.has(key)) return sentPosts.get(key);
    const p = request(method, url, body);
    sentPosts.set(key, p);
    p.then(() => setTimeout(() => sentPosts.delete(key), 600), () => sentPosts.delete(key));
    return p;
  }
  async function request(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body !== undefined || method !== 'GET' ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : method !== 'GET' ? '{}' : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/login') { state.user = null; renderLogin(); throw new Error('unauthorized'); }
    if (!res.ok) { const e = new Error(data.error || 'unknown'); e.code = data.error; throw e; }
    return data;
  }
  const errText = (e) => (I18N.ru['err_' + e.code] ? t('err_' + e.code) : t('err_unknown'));

  let toastTimer;
  function toast(msg, bad = false) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = 'toast'), 2200);
  }
  const fail = (e) => { if (e.message !== 'unauthorized') toast(errText(e), true); };

  // Диалог с полями: возвращает введённые значения или null
  function ask({ title, intro = '', fields, okText = t('save'), danger = false }) {
    const dlg = document.getElementById('dialog');
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${esc(title)}</h2>
        ${intro ? `<p class="muted" style="margin:-6px 0 14px">${esc(intro)}</p>` : ''}
        ${fields.map((f) => `
          <div class="field">
            <label for="dlg-${f.name}">${esc(f.label)}</label>
            ${f.type === 'textarea'
              ? `<textarea id="dlg-${f.name}" name="${f.name}" rows="${f.rows || 4}" ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}>${esc(f.value ?? '')}</textarea>`
              : f.options
              ? `<select id="dlg-${f.name}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o.value)}" ${o.value === f.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
              : `<input id="dlg-${f.name}" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.list ? `list="${f.list}"` : ''} ${f.inputmode ? `inputmode="${f.inputmode}"` : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} autocomplete="off">`}
          </div>`).join('')}
        <div class="buttons">
          <button value="cancel" formnovalidate>${t('cancel')}</button>
          <button value="ok" class="primary" ${danger ? 'style="background:var(--red)"' : ''}>${esc(okText)}</button>
        </div>
      </form>`;
    dlg.showModal();
    const first = dlg.querySelector('input, select, textarea');
    if (first) first.focus();
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => {
        if (dlg.returnValue !== 'ok') return resolve(null);
        resolve(Object.fromEntries(new FormData(dlg.querySelector('form'))));
      }, { once: true });
    });
  }
  async function confirmBox(text, okText = t('delete'), danger = true) {
    const r = await ask({ title: text, fields: [], okText, danger });
    return r !== null;
  }

  const ICONS = {
    calc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M12 11h2M16 11v6M8 15h2M12 15h2M8 18.5h6"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    printer: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="8" rx="2"/><path d="M7 13h10v8H7z"/><path d="M10 16.5h4M10 18.5h3"/><circle cx="17.5" cy="10.8" r=".6" fill="currentColor"/>',
    cut: '<rect x="3" y="4" width="18" height="3" rx="1"/><path d="M5 7v11M19 7v11"/><rect x="10" y="7" width="4" height="5.5" rx="1"/><path d="M12 12.5v2.5M7.5 16h9"/><rect x="2" y="18" width="20" height="3" rx="1"/>',
    layers: '<path d="M12 3l9 4.5-9 4.5-9-4.5z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5l9 4.5 9-4.5"/>',
    price: '<path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/>',
    pen: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16 9.5"/>',
    tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    folder: '<path d="M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2"/>',
    box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
    phone: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="2.5" y="13" width="4" height="6" rx="1.5"/><rect x="17.5" y="13" width="4" height="6" rx="1.5"/><path d="M19.5 19v.5a2.5 2.5 0 0 1-2.5 2.5h-4"/>',
    call: '<path d="M5 4h4l1.7 4.2-2.2 1.6a12 12 0 0 0 5.7 5.7l1.6-2.2L20 15v4a1.8 1.8 0 0 1-2 1.8A15.5 15.5 0 0 1 3.2 6 1.8 1.8 0 0 1 5 4z"/><path d="M14.5 4.5a6 6 0 0 1 5 5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z"/>',
    bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    chart: '<path d="M4 4v16h16"/><path d="M8.5 16v-4M13 16V8M17.5 16v-6"/>',
    settings: '<path d="M10.3 4.3c.4-1.8 3-1.8 3.4 0a1.7 1.7 0 0 0 2.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 0 0 1 2.5c1.8.5 1.8 3 0 3.5a1.7 1.7 0 0 0-1 2.5c.9 1.6-.9 3.4-2.4 2.4a1.7 1.7 0 0 0-2.6 1.1c-.4 1.8-3 1.8-3.4 0a1.7 1.7 0 0 0-2.6-1.1c-1.5.9-3.3-.8-2.4-2.4a1.7 1.7 0 0 0-1-2.5c-1.8-.5-1.8-3 0-3.5a1.7 1.7 0 0 0 1-2.5c-.9-1.6.9-3.4 2.4-2.4a1.7 1.7 0 0 0 2.6-1.1"/><circle cx="12" cy="12" r="3"/>',
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const langSwitch = () => `<div class="langs" role="group" aria-label="Язык / Til">
    ${['ru', 'uz'].map((l) => `<button data-lang="${l}" class="${state.lang === l ? 'on' : ''}">${I18N[l].langName}</button>`).join('')}</div>`;
  function bindLang(root, rerender) {
    root.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
      state.lang = b.dataset.lang;
      localStorage.setItem('lp_lang', state.lang);
      document.documentElement.lang = state.lang;
      rerender();
    }));
  }

  // ---------- Вход и первый запуск ----------
  function renderAuth({ setup }) {
    app.innerHTML = `
      <div class="auth">
        <img src="/logo.png" alt="LevelPrint">
        <form class="card" id="auth-form" novalidate>
          <h2>${setup ? t('setupTitle') : t('loginTitle')}</h2>
          ${setup ? `<p class="muted small" style="margin:-6px 0 14px">${t('setupText')}</p>
          <div class="field"><label for="f-first">${t('firstName')}</label><input id="f-first" name="first_name" autocomplete="given-name"></div>
          <div class="field"><label for="f-last">${t('lastName')}</label><input id="f-last" name="last_name" autocomplete="family-name"></div>` : ''}
          <div class="field"><label for="f-login">${t('login')}</label><input id="f-login" name="login" autocomplete="username" autocapitalize="off"></div>
          <div class="field"><label for="f-pass">${t('password')}</label><input id="f-pass" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}"></div>
          ${setup ? '' : `<label class="check remember"><input type="checkbox" name="remember" id="f-remember" ${localStorage.getItem('lp_remember') === '0' ? '' : 'checked'}> ${t('rememberMe')}</label>`}
          <button class="primary" type="submit">${setup ? t('setupBtn') : t('signIn')}</button>
          <div class="error" id="auth-error"></div>
        </form>
        <div class="prefs">${langSwitch()}${themeButton()}</div>
      </div>`;
    bindLang(app, () => renderAuth({ setup }));
    bindTheme(app);
    const form = document.getElementById('auth-form');
    form.querySelector('input').focus();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(form));
      if (!setup) {
        body.remember = !!form.querySelector('#f-remember')?.checked;
        localStorage.setItem('lp_remember', body.remember ? '1' : '0');
      }
      try {
        await api('POST', setup ? '/api/setup' : '/api/login', body);
        await boot(true);
      } catch (e) {
        document.getElementById('auth-error').textContent = errText(e);
      }
    });
  }
  const renderLogin = () => renderAuth({ setup: false });

  // ---------- Каркас с меню ----------
  function shell(active, content) {
    const link = (href, key, ic, name) => `<a href="#/${href}" class="${active === key ? 'active' : ''}" title="${esc(t(name))}">${icon(ic)}<span>${t(name)}</span></a>`;
    app.innerHTML = `
      <div class="layout">
        <aside class="sidebar">
          <a class="logo" href="${homeHash()}"><img src="/logo.png" alt="LevelPrint"></a>
          <button type="button" class="burger" id="burger" aria-label="${esc(t('menu'))}" aria-expanded="false" aria-controls="drawer">
            <span class="burger-box" aria-hidden="true"><i></i><i></i><i></i></span><span class="burger-dot" id="burger-dot" hidden></span>
          </button>
          <div class="drawer" id="drawer">
          <nav class="nav">
            <a href="#/profile" class="nav-me ${active === 'profile' ? 'active' : ''}" title="${esc(t('navProfile'))}">${avatarHtml(state.user, 'avatar avatar-nav')}<span>${esc(fullNameOf(state.user))}</span></a>
            ${has('callcenter') ? link('callcenter', 'callcenter', 'phone', 'navCallCenter') : ''}
            ${has('calls') ? `<a href="#/calls" class="${active === 'calls' ? 'active' : ''}" title="${esc(t('navCalls'))}">${icon('call')}<span>${t('navCalls')}</span><span class="nav-badge" id="calls-badge" hidden></span></a>` : ''}
            ${has('leads') ? `<a href="#/leads" class="${active === 'leads' ? 'active' : ''}" title="${esc(t('navLeads'))}">${icon('inbox')}<span>${t('navLeads')}</span><span class="nav-badge" id="lead-badge" hidden></span></a>` : ''}
            ${has('design') ? `<a href="#/design" class="${active === 'design' ? 'active' : ''}" title="${esc(t('navDesign'))}">${icon('pen')}<span>${t('navDesign')}</span><span class="nav-badge" id="design-badge" hidden></span></a>` : ''}
            ${has('print') ? `<a href="#/print" class="${active === 'print' ? 'active' : ''}" title="${esc(workTitle('print'))}">${icon('printer')}<span>${workTitle('print')}</span><span class="nav-badge" id="print-badge" hidden></span></a>` : ''}
            ${has('cut') ? `<a href="#/cut" class="${active === 'cut' ? 'active' : ''}" title="${esc(workTitle('cut'))}">${icon('cut')}<span>${workTitle('cut')}</span><span class="nav-badge" id="cut-badge" hidden></span></a>` : ''}
            ${has('template') ? link('template', 'template', 'folder', 'navTemplate') : ''}
            ${has('calc') ? link('calc', 'calc', 'calc', 'navCalc') : ''}
            ${has('clients') ? link('clients', 'clients', 'users', 'navClients') : ''}
            ${has('analytics') ? link('analytics', 'analytics', 'chart', 'navAnalytics') : ''}
            ${has('materials') ? link('materials', 'materials', 'layers', 'navMaterials') : ''}
            ${has('pricelist') ? link('pricelist', 'pricelist', 'price', 'navPrice') : ''}
            ${has('admin') ? link('admin', 'admin', 'settings', 'navAdmin') : ''}
          </nav>
          <div class="bottom">
            <div><button type="button" class="logout-btn" id="logout">${t('logout')}</button></div>
          </div>
          </div>
        </aside>
        <div class="nav-backdrop" id="nav-backdrop"></div>
        <main class="main" id="main">${content}</main>
      </div>`;
    bindLang(app, route);
    bindTheme(app);
    if (lastCounts) { try { paintBadges(JSON.parse(lastCounts)); } catch {} }
    refreshBadge();
    // Открыть/закрыть меню на телефоне
    const burger = document.getElementById('burger');
    const setMenu = (open) => {
      document.body.classList.toggle('menu-open', open);
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', t(open ? 'menuClose' : 'menu'));
    };
    document.body.classList.remove('menu-open');
    burger.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
    document.getElementById('nav-backdrop').addEventListener('click', () => setMenu(false));
    document.querySelectorAll('#drawer .nav a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
    if (!window.__menuEsc) {
      window.__menuEsc = true;
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('menu-open')) document.getElementById('burger')?.click(); });
    }
    document.getElementById('logout').addEventListener('click', async () => {
      await api('POST', '/api/logout').catch(() => {});
      state.user = null;
      renderLogin();
    });
    // «Назад»: на прошлый экран сайта; если открыли сразу по ссылке — в список раздела
    document.querySelectorAll('[data-back]').forEach((b) => b.addEventListener('click', () => {
      if (state.navCount > 1) history.back(); else location.hash = b.dataset.back;
    }));
    return document.getElementById('main');
  }
  const backButton = (fallback) => `<button type="button" class="back-btn no-print" data-back="${fallback}">← ${t('back')}</button>`;

  // ---------- Создать проект: только из одобренной заявки ----------
  // Проект появляется, когда клиент согласен и готов заказывать (заявка «Ждёт оплаты»).
  async function viewNew() {
    const leads = (await api('GET', '/api/leads')).filter((l) => l.status === 'agreed');
    const can = canProcessLeads();
    const main = shell('new', `
      <div class="page-head"><div><h1>${t('newProjectTitle')}</h1><div class="muted">${t('newFromLeadHint')}</div></div></div>
      ${leads.length ? `<div class="lead-cards">${leads.map((l) => `
        <div class="card lead-card" data-lead="${l.id}">
          <div class="lc-head"><span class="muted small">${t('leadNo', { n: leadNo(l.id) })}</span>${statusTag(l.status)}</div>
          <h2>${esc(leadClient(l) || l.phone)}</h2>
          <div class="lc-service">${esc(l.service)}</div>
          <div class="muted small">${esc(l.phone)}${l.manager_name ? ` · ${esc(l.manager_name)}` : ''}</div>
          <div class="lc-total"><span class="muted small">${t('colTotal')}</span><b>${l.total ? money(l.total) : '—'}</b></div>
          <div class="form-actions">
            ${can ? `<button class="primary" data-convert>${t('act_convert')}</button>` : ''}
            <a class="btn-link" href="#/lead/${l.id}">${t('openLead')}</a>
          </div>
        </div>`).join('')}</div>`
      : `<div class="card empty-state"><h2>${t('noApprovedLeads')}</h2><p class="muted">${t('noApprovedLeadsText')}</p><a class="btn-link" href="#/leads">${t('navLeads')}</a></div>`}`);
    main.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-convert]');
      if (!b) return;
      const lead = leads.find((l) => l.id === Number(b.closest('[data-lead]').dataset.lead));
      try { await convertLead(lead); } catch (err) { fail(err); }
    });
  }

  // ---------- Список проектов ----------
  // ---------- Этапы работы над проектом ----------
  // Этап проекта сервер считает сам: дизайн → печать / резка → оплата → монтаж
  const STAGES = ['design', 'print', 'cut', 'payment', 'install'];
  const canProduce = () => isAdmin() || ['sales', 'supply', 'worker'].includes(state.user.position);
  // Финальные файлы по получателям: отдельно печатнику, отдельно фрезеровщику / лазерщику
  // (старый файл без получателя — всем выбранным получателям)
  function finalGroups(d) {
    const files = d.design_finals || [];
    const targets = Array.isArray(d.design_targets) ? d.design_targets : String(d.design_targets || d.design_target || '').split(',');
    const kinds = ['printer', 'cutter'].filter((k) => targets.includes(k) || files.some((f) => f.target === k));
    if (!kinds.length) return [{ kind: '', title: t('pjDesignFinal'), files, comment: '' }];
    return kinds.map((k) => ({ kind: k, title: t('designFilesFor_' + k), files: files.filter((f) => f.target === k || (!f.target && (targets.includes(k) || kinds.length === 1))),
      comment: (k === 'cutter' ? d.design_comment_cut : d.design_comment) || '' }));
  }
  const stageTag = (st) => `<span class="tag stage-tag st-${esc(st)}">${t('stage_' + st)}</span>`;

  async function viewProjects(filter = 'all') {
    if (!['all', ...STAGES].includes(filter)) filter = 'all';
    const all = await api('GET', '/api/projects');
    const projects = all.filter((p) => p.stage !== 'done');
    const doneCount = all.length - projects.length;
    const tabs = ['all', ...STAGES].map((f) => {
      const n = f === 'all' ? projects.length : projects.filter((p) => p.stage === f).length;
      return `<a role="tab" href="#/projects/${f}" class="${f === filter ? 'on' : ''}" aria-selected="${f === filter}">${f === 'all' ? t('allStages') : t('stage_' + f)}${n ? ` <span class="count">${n}</span>` : ''}</a>`;
    }).join('');
    const main = shell('projects', `
      <div class="page-head">
        <h1>${t('projectsTitle')}</h1>
        <div class="actions">${has('leads') && canProcessLeads() ? `<a class="btn-link" href="#/leads/agreed">${t('projectsFromLeads')}</a>` : ''}</div>
      </div>
      <nav class="tabs" role="tablist">${tabs}<a href="#/done" class="tab-done">✓ ${t('navDone')}${doneCount ? ` <span class="count">${doneCount}</span>` : ''}</a></nav>
      ${filter === 'install' ? `<p class="muted small stage-list-hint">${t('installTabHint')}</p>` : ''}
      <div class="card">
        ${projects.length ? `<input id="search" placeholder="${t('search')}" style="max-width:320px;margin-bottom:12px">` : ''}
        <div class="table-wrap"><table class="table m-cards">
          <thead><tr><th style="width:90px">${t('colNumber')}</th><th>${t('colName')}</th><th>${t('client')}</th><th>${t('colStage')}</th><th class="num">${t('colItems')}</th><th class="num">${t('colTotal')}</th>${isAdmin() ? '<th style="width:44px"></th>' : ''}</tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </div>`);
    const rows = main.querySelector('#rows');
    const base = filter === 'all' ? projects : filter === 'install'
      ? [...projects].sort((a, b) => (b.stage === 'install') - (a.stage === 'install') || b.id - a.id) : projects.filter((p) => p.stage === filter);
    const draw = (q = '') => {
      const list = searchList(base, q, (p) => `${p.number} ${p.name} ${p.client_name || ''} ${p.author || ''}`);
      rows.innerHTML = list.length
        ? list.map((p) => `<tr class="click" data-id="${p.id}"><td class="m-no"><b>${esc(p.number)}</b></td><td class="m-title">${esc(p.name)}</td><td data-label="${esc(t('client'))}">${esc(p.client_name || '—')}</td><td class="m-status">${filter === 'install' && p.stage !== 'install' ? `<div class="small muted">${t('installNotYet')}</div>` : ''}${stageTag(p.stage)}</td><td class="num" data-label="${esc(t('colItems'))}">${p.items}</td><td class="num" data-label="${esc(t('colTotal'))}"><b>${money(p.total)}</b></td>${isAdmin() ? `<td class="num m-del"><button class="icon" data-del title="${t('deleteProject')}" aria-label="${t('deleteProject')}">✕</button></td>` : ''}</tr>`).join('')
        : `<tr><td colspan="7" class="empty">${projects.length ? (q ? t('noResults') : t('noProjectsStage')) : t('noProjects')}</td></tr>`;
    };
    draw();
    main.querySelector('#search')?.addEventListener('input', (e) => draw(e.target.value));
    rows.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const p = all.find((x) => x.id === Number(tr.dataset.id));
      if (e.target.closest('[data-del]')) { deleteProject(p); return; }
      location.hash = `#/project/${tr.dataset.id}`;
    });
  }

  // ---------- Готовые проекты: галерея с фото результата ----------
  async function viewDone() {
    const all = await api('GET', '/api/projects');
    const done = all.filter((p) => p.stage === 'done').sort((x, y) => String(y.done_at).localeCompare(String(x.done_at)) || y.id - x.id);
    const main = shell('done', `
      <div class="page-head"><div><h1>${t('doneTitle')}</h1><div class="muted">${t('doneSubtitle', { n: done.length })}</div></div></div>
      <div class="card">
        ${done.length ? `<input id="search" placeholder="${t('search')}" style="max-width:320px;margin-bottom:14px">` : ''}
        <div class="done-grid" id="done-grid"></div>
      </div>`);
    const grid = main.querySelector('#done-grid');
    const draw = (q = '') => {
      const list = searchList(done, q, (p) => `${p.number} ${p.name} ${p.client_name || ''}`);
      grid.innerHTML = list.length ? list.map((p) => `
        <a class="done-card" href="#/project/${p.id}" data-id="${p.id}">
          ${isAdmin() ? `<button type="button" class="icon done-del" data-del-done title="${esc(t('deleteProject'))}" aria-label="${esc(t('deleteProject'))}">✕</button>` : ''}
          <div class="done-img">${p.cover ? `<img src="/api/photos/${Number(p.cover)}" alt="${esc(p.name)}" loading="lazy">` : `<span class="muted small">${t('resultNone')}</span>`}</div>
          <div class="done-body">
            <div class="muted small">№${esc(p.number)} · ${when(p.done_at)}</div>
            <b>${esc(p.name)}</b>
            ${p.client_name ? `<div class="muted small">${esc(p.client_name)}</div>` : ''}
          </div>
        </a>`).join('') : `<div class="empty">${done.length ? t('noResults') : t('noDone')}</div>`;
    };
    draw();
    main.querySelector('#search')?.addEventListener('input', (e) => draw(e.target.value));
    grid.addEventListener('click', (e) => {
      const b = e.target.closest('[data-del-done]');
      if (!b) return;
      e.preventDefault();
      const p = done.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
      if (p) deleteProject(p);
    });
  }

  // Блок «Этап работы» и «Готовый результат» в карточке проекта
  function pevHtml(e) {
    const text = e.kind === 'created' ? t('pev_created', { n: leadNo(e.text) })
      : e.kind === 'stage' ? t('pev_stage', { s: `<b>${t('stage_' + e.text)}</b>` })
        : e.kind === 'receipt_final' ? t('pev_receipt_final') + (e.text ? ` <span class="muted small">${esc(e.text)}</span>` : '')
        : e.kind === 'receipt_final_del' ? t('pev_receipt_final_del')
        : e.kind === 'cash_final' || e.kind === 'cash_final_del' ? t('ev_' + e.kind)
        : e.kind === 'design' ? t('pev_design') + (e.text ? ` <span class="muted small">${esc(e.text)}</span>` : '')
        : e.kind === 'design_del' ? t('pev_design_del') + (e.text ? ` <span class="muted small">${esc(e.text)}</span>` : '')
        : e.kind === 'done' ? `<b>${t('pev_done')}</b>` : e.kind === 'reopen' ? t('pev_reopen') : esc(e.text);
    return `<li class="ev"><div class="ev-head"><b>${esc(e.user_name || '—')}</b> <span class="muted small">${when(e.created_at)}</span></div><div>${text}</div></li>`;
  }
  function stageCardHtml(project) {
    const done = project.stage === 'done';
    const atInstall = project.stage === 'install';
    const can = has('projects') && canProduce() && !done && atInstall;   // менеджер по продажам проект только смотрит
    const results = project.results || [];
    const designs = project.designs || [];
    // Дизайн загружают все, у кого есть проекты; в готовом проекте — только руководство
    const canDesign = has('projects') && (!done || isAdmin());
    const ld = project.lead_design;
    const kpSent = ld ? ld.design_kp.filter((f) => f.kp_sent !== 0) : [];   // отправлены дизайнером в коммерческое предложение
    // Дизайн и производство из заказа
    const prodHtml = ld && (ld.design_status || ld.prod_status) ? `
      <div class="pj-prod">
        <h3>${t('pjProdTitle')}</h3>
        <div class="pj-prod-grid">
          <div class="pj-prod-col">
            <div class="pj-prod-head"><b>${t('pjKpSent')}</b></div>
            ${ld.designer_name ? `<div class="muted small">${t('designer')}: ${esc(ld.designer_name)}</div>` : ''}
            ${kpSent.length ? designFilesHtml(kpSent, leadPhotoUrl) : `<div class="receipt-empty">${t('pjNotYet')}</div>`}
          </div>
          <div class="pj-prod-col">
            <div class="pj-prod-head"><b>${t('pjKpChosen')}</b></div>
            ${(ld.confirmed || []).length ? designFilesHtml(ld.confirmed, leadPhotoUrl) : `<div class="receipt-empty">${t('pjNotChosen')}</div>`}
          </div>
          ${finalGroups(ld).map((g) => `<div class="pj-prod-col">
            <div class="pj-prod-head"><b>${g.title}</b></div>
            ${g.files.length ? designFilesHtml(g.files, designFileUrl) : `<div class="receipt-empty">${t('pjNotYet')}</div>`}
            ${g.comment ? `<div class="note"><div class="muted small">${t('designComment')}</div>${esc(g.comment)}</div>` : ''}
          </div>`).join('')}
          ${ld.prod_results.length ? `<div class="pj-prod-col">
            <div class="pj-prod-head"><b>${t(ld.design_target === 'cutter' ? 'pjCutResult' : 'pjPrintResult')}</b></div>
            ${designFilesHtml(ld.prod_results, designFileUrl)}
          </div>` : ''}
        </div>
      </div>` : '';
    const path = project.stage_path || STAGES;
    const showInstall = path.includes('install') || results.length > 0;   // установка не нужна — блока монтажа нет
    const cur = path.indexOf(project.stage);
    const designHtml = designs.length || !(ld && ld.design_status) ? `
      <div class="design-block ${project.stage === 'design' ? 'is-current' : ''} ${designs.length ? 'has-design' : 'no-design'}">
        <div class="photos-head"><h3>${t('designTitle')} ${designs.length ? `<span class="tag ok">✓ ${designs.length}</span>` : `<span class="tag">${t('designMissing')}</span>`}</h3>
          ${canDesign ? `<label class="upload-btn"><input type="file" id="ds-input" accept="image/*,application/pdf,.pdf,.cdr,.ai" multiple hidden>${t('designUpload')}</label>` : ''}</div>
        ${done ? '' : `<p class="muted small" style="margin:-4px 0 10px">${t(project.stage === 'design' ? 'designHintNow' : 'designHint')}</p>`}
        <div class="muted small" id="ds-status"></div>
        ${designs.length ? `<div class="receipts design-files">${designs.map((d) => {
          const isPdf = d.mime === 'application/pdf', isAi = d.mime === 'application/postscript', isCdr = d.mime === 'application/x-coreldraw' || isAi, dext = isAi ? '.ai' : '.cdr';
          return `<figure class="receipt" data-id="${d.id}">
            <a href="/api/photos/${d.id}" ${isCdr ? `download="${esc((d.original_name || `design-${d.id}`).replace(/\.(cdr|ai)$/i, '') + dext)}"` : 'target="_blank" rel="noopener"'} class="receipt-view" title="${esc(t(isCdr ? 'designDownload' : 'designOpen'))}">
              ${isCdr ? `<span class="receipt-pdf cdr">${isAi ? 'AI' : 'CDR'}<small>${t('designDownload')}</small></span>` : isPdf ? '<span class="receipt-pdf">PDF</span>' : `<img src="/api/photos/${d.id}" alt="${esc(d.original_name || t('designTitle'))}" loading="lazy">`}
            </a>
            <figcaption><span class="receipt-name">${esc(d.original_name || t('designTitle'))}</span><span class="muted small">${when(d.created_at)}</span></figcaption>
            ${canDesign ? `<button type="button" class="icon receipt-del" data-del-design title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>` : ''}
          </figure>`;
        }).join('')}</div>` : `<div class="receipt-empty">${t('designNone')}</div>`}
      </div>` : '';
    return `<div class="card stage-card no-print ${done ? 'is-done' : ''}">
      ${done ? `<div class="stage-done"><span class="done-badge">✓ ${t('stage_done')}</span><span>${t('projectDoneAt', { d: when(project.done_at) })}</span>
          ${isAdmin() ? `<button type="button" id="pj-reopen">${t('reopenProject')}</button>` : ''}</div>` : `
        <div class="stage-head"><h2>${t('stageTitle')}</h2><span class="muted small">${t('stageAutoHint')}</span></div>
        <ol class="steps pj-steps">${path.map((st, i) => `<li class="${i < cur ? 'done' : i === cur ? 'on' : ''}">${t('stage_' + st)}</li>`).join('')}</ol>`}
      ${prodHtml}
      ${designHtml}
      ${showInstall ? `<div class="result-block">
        <div class="photos-head"><h3>${t('installPhotos')}</h3>${can ? `<label class="upload-btn"><input type="file" id="rs-input" accept="image/*" multiple hidden>${t('installUpload')}</label>` : ''}</div>
        ${done ? '' : atInstall ? `<p class="muted small" style="margin:-4px 0 10px">${t('installHint')}</p>`
          : `<div class="install-wait">${t('installWait', { s: `<b>${t('stage_' + project.stage)}</b>` })}</div>`}
        <div class="muted small" id="rs-status"></div>
        ${results.length ? `<div class="gallery result-gallery">${results.map((p) => `
          <figure data-id="${p.id}">
            <a href="/api/photos/${p.id}" target="_blank" rel="noopener"><img src="/api/photos/${p.id}" alt="${esc(p.original_name || t('resultTitle'))}" loading="lazy"></a>
            ${can || (done && isAdmin()) ? `<button class="icon ph-del" data-del-result title="${t('delete')}" aria-label="${t('delete')}">✕</button>` : ''}
          </figure>`).join('')}</div>` : `<div class="receipt-empty">${t('installNone')}</div>`}
        ${can ? `<div class="form-actions"><button type="button" class="primary" id="pj-complete">✓ ${t('completeProject')}</button></div>` : ''}
      </div>` : ''}
      ${(project.events || []).length ? `<details class="pj-history"><summary>${t('history')} (${project.events.length})</summary><ul class="timeline">${project.events.map(pevHtml).join('')}</ul></details>` : ''}
    </div>`;
  }
  function bindStageCard(main, project) {
    const id = project.id;
    main.querySelector('#rs-input')?.addEventListener('change', async (e) => {
      const files = [...e.target.files];
      const st = main.querySelector('#rs-status');
      let ok = 0;
      for (const [i, f] of files.entries()) {
        st.textContent = t('uploading', { n: i + 1, total: files.length });
        try {
          const file = await shrinkImage(f);
          const res = await fetch(`/api/projects/${id}/photos`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), 'X-Photo-Purpose': 'result' }, body: file });
          if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error), { code: d.error }); }
          ok++;
        } catch (err) { toast(errText(err), true); }
      }
      if (ok) toast(t('photosUploaded', { n: ok }));
      route();
    });
    main.querySelector('#ds-input')?.addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      const st = main.querySelector('#ds-status');
      let ok = 0;
      for (const [i, f] of files.entries()) {
        st.textContent = t('uploading', { n: i + 1, total: files.length });
        try {
          const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
          const isCdr = /\.cdr$/i.test(f.name), isAi = /\.ai$/i.test(f.name);
          const file = isPdf || isCdr || isAi ? f : await shrinkImage(f);
          const type = isCdr ? 'application/x-coreldraw' : isAi ? 'application/postscript' : isPdf ? 'application/pdf' : (file.type || 'application/octet-stream');
          await sendDesignFile(`/api/projects/${id}/photos`, { 'Content-Type': type, 'X-File-Name': encodeURIComponent(f.name), 'X-Photo-Purpose': 'design' }, file, (p) => { st.textContent = `${t('uploading', { n: i + 1, total: files.length })} ${p}%`; });
          ok++;
        } catch (err) { toast(errText(err), true); }
      }
      if (ok) toast(t('designUploaded', { n: ok }));
      if (st.isConnected) route();
    });
    main.querySelector('.design-files')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-del-design]');
      if (!b) return;
      if (!(await confirmBox(t('confirmDeleteDesign')))) return;
      try { await api('DELETE', `/api/photos/${b.closest('figure').dataset.id}`); route(); } catch (err) { fail(err); }
    });
    main.querySelector('.result-gallery')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-del-result]');
      if (!b) return;
      if (!(await confirmBox(t('confirmDeletePhoto')))) return;
      try { await api('DELETE', `/api/photos/${b.closest('figure').dataset.id}`); route(); } catch (err) { fail(err); }
    });
    main.querySelector('#pj-complete')?.addEventListener('click', async () => {
      if (!project.paid_full) {
        toast(t('err_final_payment_required'), true);
        location.hash = `#/project/${id}/payment`;
        return;
      }
      if (project.need_photo && !(project.results || []).length) {
        toast(t('err_result_photo_required'), true);
        main.querySelector('.result-block')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      // Кнопка в окне — «Завершить проект» (не «Удалить»); после завершения — раздел «Готовые проекты»
      if (!(await confirmBox(t('confirmComplete', { n: project.number }), t('completeProject'), false))) return;
      try { await api('POST', `/api/projects/${id}/complete`); toast(t('projectCompleted')); location.hash = '#/done'; } catch (err) { fail(err); }
    });
    main.querySelector('#pj-reopen')?.addEventListener('click', async () => {
      if (!(await confirmBox(t('confirmReopen'), t('reopenProject'), false))) return;
      try { await api('POST', `/api/projects/${id}/reopen`); toast(t('saved')); route(); } catch (err) { fail(err); }
    });
  }

  // Оплата проекта: способ, процент и чеки из заявки (только просмотр)
  function projectPaymentView(project, body) {
    const pct = project.pay_percent;
    const canFinal = has('projects') && canProcessLeads() && project.stage !== 'done';
    const total = Number(project.total) || 0;
    body.innerHTML = `
      <div class="card">
        <div class="photos-head"><h2>${t('paymentTitle')}</h2>${project.lead_id && has('leads') && canProcessLeads() ? `<a class="btn-link" href="#/lead/${project.lead_id}">${t('receiptFromLead', { n: leadNo(project.lead_id) })}</a>` : ''}</div>
        <dl class="kv pay-kv">
          <dt>${t('payMethod')}</dt><dd>${project.pay_method ? payLabel(project.pay_method) : '—'}</dd>
          <dt>${t('payPercent')}</dt><dd>${pct > 0 ? `<b>${fmt(pct)}%</b>` : '—'}</dd>
          ${pct > 0 && total ? `<dt>${t('payPaidSum')}</dt><dd><b>${money(total * pct / 100)}</b> ${pct < 100 ? `<span class="muted small">· ${t('payRest', { s: money(total * (100 - pct) / 100) })}</span>` : ''}</dd>` : ''}
        </dl>
        <div class="pay-status ${project.paid_full ? 'ok' : 'wait'}">${project.paid_full ? '✓ ' + t('paidFull') : t('waitRest', { p: fmt(100 - (pct || 0)), s: money(total * (100 - (pct || 0)) / 100) })}</div>
        <h3 class="pay-receipts-title">${t('receiptFirst', { p: pct > 0 ? fmt(pct) : '—' })}</h3>
        ${receiptsHtml((project.receipts || []).filter((r) => r.kind !== 'final'), false)}
        ${pct > 0 && pct < 100 ? `
        <div class="final-pay ${project.paid_full ? '' : 'need'}" id="final-pay">
          <div class="photos-head">
            <h3 class="pay-receipts-title" style="margin:0">${t('receiptSecond', { p: fmt(100 - pct) })}</h3>
            ${canFinal ? (project.paid_full ? `<label class="upload-btn"><input type="file" id="fr-input" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden>${t('receiptSecondUpload')}</label>` : `<div class="pay-rest-btns"><label class="upload-btn"><input type="file" id="fr-input" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden>${t('receiptSecondUpload')}</label>${cashRestBtn(project)}</div>`) : ''}
          </div>
          ${project.paid_full ? '' : `<p class="muted small" style="margin:4px 0 10px">${t('receiptSecondHint')}</p>`}
          <div class="muted small" id="fr-status"></div>
          ${receiptsHtml((project.receipts || []).filter((r) => r.kind === 'final'), canFinal)}
        </div>` : ''}
      </div>`;
    bindCashRest(body, project.lead_id);
    body.querySelector('#fr-input')?.addEventListener('change', async (e) => {
      const files = [...e.target.files];
      const st = body.querySelector('#fr-status');
      let ok = 0;
      for (const [i, f] of files.entries()) {
        st.textContent = t('receiptUploading', { i: i + 1, n: files.length });
        try {
          const file = f.type === 'application/pdf' ? f : await shrinkImage(f);
          const res = await fetch(`/api/projects/${project.id}/receipts`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: file });
          if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error), { code: d.error }); }
          ok++;
        } catch (err) { toast(errText(err), true); }
      }
      if (ok) toast(t('receiptUploaded'));
      route();
    });
    body.querySelector('#final-pay')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-del-receipt]');
      if (!b) return;
      if (!(await confirmDelReceipt(b))) return;
      try { await api('DELETE', `/api/receipts/${b.dataset.delReceipt}`); toast(t('saved')); route(); } catch (err) { fail(err); }
    });
  }

  // «Нужна установка?» и локация (необязательно). save — оплаченный заказ: меняется на любом этапе, со своей кнопкой «Сохранить»
  const canInstallEdit = (l) => canProcessLeads() && l.status === 'won' && (!l.project_done || l.install !== 1);
  const installFieldsHtml = (lead, work, save) => {
    const dis = work || save ? '' : 'disabled';
    return `<div class="wide install-q"><span class="label">${t('installNeeded')}</span>
        <div class="segment yes-no" role="radiogroup" aria-label="${esc(t('installNeeded'))}">
          <label class="${lead.install === 1 ? 'on' : ''}"><input type="radio" name="install" value="1" ${lead.install === 1 ? 'checked' : ''} ${dis}> ${t('yes')}</label>
          <label class="${lead.install === 0 ? 'on' : ''}"><input type="radio" name="install" value="0" ${lead.install === 0 ? 'checked' : ''} ${dis}> ${t('no')}</label>
        </div>
        ${dis ? '' : `<div class="muted small install-rule">${t(lead.project_done ? 'installRuleDone' : 'installRule')}</div>`}</div>
      <div class="wide install-loc" ${lead.install === 1 ? '' : 'hidden'}><label for="w-loc">${t('installLocationOpt')}</label><input id="w-loc" name="install_location" value="${esc(lead.install_location || '')}" placeholder="${esc(t('installLocationPh'))}" maxlength="300" ${dis}></div>
      ${save ? `<div class="wide install-save" hidden><button type="button" class="primary" data-install-save>${t('save')}</button></div>` : ''}`;
  };
  function bindInstallFields(root, leadId) {
    const val = () => root.querySelector('input[name="install"]:checked')?.value;
    const loc = root.querySelector('input[name="install_location"]'), box = root.querySelector('.install-save');
    const now = () => `${val() ?? ''}|${val() === '1' ? loc.value.trim() : ''}`, was = now();
    const sync = () => { if (box) box.hidden = now() === was; };
    root.querySelectorAll('input[name="install"]').forEach((r) => r.addEventListener('change', () => {
      root.querySelectorAll('.install-q label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
      root.querySelector('.install-loc').hidden = val() !== '1';
      sync();
    }));
    loc.addEventListener('input', sync);
    box?.querySelector('button').addEventListener('click', async (ev) => {
      const b = ev.currentTarget;
      b.disabled = true;
      try {
        const r = await api('PUT', `/api/leads/${Number(leadId)}/install`, { install: val(), install_location: loc.value });
        toast(t(r.finished ? 'installFinished' : r.reopened ? 'installReopened' : 'saved'));
        refreshBadge();
        if (r.finished) location.hash = '#/leads/finished';
        else if (r.reopened) location.hash = '#/leads/install';
        else route();
      } catch (err) { b.disabled = false; fail(err); }
    });
  }

  // Вкладка «Заказ» в проекте: все данные заказа, только просмотр (у всех, и у руководства)
  async function projectOrderView(project, body) {
    const l = await api('GET', `/api/leads/${Number(project.lead_id)}`);
    const row = (k, v) => (v ? `<dt>${t(k)}</dt><dd>${v}</dd>` : '');
    const yn = (v) => (v === 1 ? t('yes') : v === 0 ? t('no') : '');
    const type = l.client_type || (l.company ? 'company' : 'private');
    const prod = prodDetailsKv(l);
    // Заказ завершён без установки — её ещё можно включить, тогда он вернётся на монтаж
    const instEdit = project.stage === 'done' && !(project.results || []).length && canInstallEdit(l);
    body.innerHTML = `
      <div class="calc-lock no-print">🔒 ${t('orderViewOnly')}</div>
      <div class="order-view">
        <div class="card">
          <h2>${t('clientCard')}</h2>
          <dl class="kv">
            ${row('leadNoLabel', `<b>${leadNo(l.id)}</b>`)}
            ${row('colCreated', when(l.created_at))}
            ${row('clientName', esc(l.client_name))}
            ${row('clientType', t('clientType_' + type))}
            ${row('company', esc(l.company))}
            ${row('clientPhone', `<a href="tel:${esc(telHref(l.phone))}">${esc(l.phone)}</a>`)}
            ${row('service', `<b>${esc(l.service)}</b>`)}
            ${row('source', t('src_' + l.source))}
            ${row('manager', esc(l.manager_name || t('notAssigned')))}
          </dl>
          ${l.operator_note ? `<div class="note"><div class="muted small">${t('operatorNote')}</div>${esc(l.operator_note)}</div>` : ''}
        </div>
        <div class="card">
          <h2>${t('details')}</h2>
          <dl class="kv">
            ${row('clientOrderDetails', l.details ? `<span class="pre">${esc(l.details)}</span>` : '—')}
            ${hasSizes(l) ? sizesKv(l) : ''}
            ${row('prodDays', l.prod_days ? t('prodDaysN', { n: l.prod_days }) : '')}
            ${instEdit ? '' : row('installNeeded', yn(l.install))}
            ${row('installLocation', l.install === 1 ? esc(l.install_location) : '')}
            ${row('designNeed', yn(l.design_need))}
            ${row('designSample', yn(l.design_sample))}
          </dl>
          ${instEdit ? `<div class="form-grid" id="pj-install">${installFieldsHtml(l, false, true)}</div>` : ''}
          ${designFilesHtml(l.design_samples || [], designFileUrl)}
          ${notesHtml(l.notes)}
        </div>
        ${prod ? `<div class="card"><dl class="kv">${prod}</dl></div>` : ''}
      </div>
      ${l.events.length ? `<div class="card"><details class="pj-history"><summary>${t('history')} (${l.events.length})</summary><ul class="timeline">${l.events.map(eventHtml).join('')}</ul></details></div>` : ''}`;
    if (instEdit) bindInstallFields(body.querySelector('#pj-install'), l.id);
  }

  // КП из заявки внутри проекта: только просмотр и PDF
  function projectOfferView(project, body) {
    let saved = {};
    try { saved = JSON.parse(project.lead_offer) || {}; } catch {}
    const o = buildOffer(saved, { items: project.items, margin: project.margin, vat_on: project.vat_on, discount_on: project.discount_on, discount: project.discount,
      regNo: saved.regNo || leadNo(project.lead_id), to: saved.to || project.client_name, name: project.name });
    offerPhotoUrl = (pid) => `/api/lead-photos/${photoNo(pid)}`;
    body.innerHTML = `
      <div class="offer-bar no-print">
        <span class="muted small">${t('projectOfferNote', { n: leadNo(project.lead_id) })}</span>
        <div class="of-actions"><button class="primary" id="of-pdf">${t('ofSavePdf')}</button></div>
      </div>
      <div id="of-doc"></div>`;
    showOffer(body.querySelector('#of-doc'), o);
    bindSaveButton(body.querySelector('#of-pdf'), async () => {
      const slug = String(project.name || '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      return { blob: await offerPdfBlob(o), name: `${o.lang === 'uz' ? 'Tijorat-taklifi' : 'KP'}-${project.number}${slug ? '-' + slug : ''}.pdf`, title: t('ofSavePdf') };
    }, 'ofPdfSaved');
  }

  // ---------- Поиск: понимает кириллицу и латиницу и прощает опечатки в гласных ----------
  // «аракал» найдёт «Orakal», «фомекс» — «Fomiks», «алюкабонд» — «Alyukabond».
  const TR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
  const lat = (s) => String(s).toLowerCase().replace(/[а-яёўқғҳ]/g, (c) => TR[c] ?? c);
  const skel = (s) => lat(s).replace(/[^a-z0-9]/g, '').replace(/[aeiouy]/g, '').replace(/(.)\1+/g, '$1');
  function makeMatcher(query) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const prepared = words.map((w) => ({ w, l: lat(w), s: skel(w) }));
    return (text) => {
      const low = String(text).toLowerCase(), l = lat(text), s = skel(text);
      let score = 0;
      for (const p of prepared) {
        if (low.includes(p.w) || l.includes(p.l)) score += 2;
        else if (p.s.length >= 3 && s.includes(p.s)) score += 1;
        else return 0;
      }
      return score;
    };
  }
  const searchList = (list, query, textOf) => {
    const match = makeMatcher(query);
    if (!match) return list;
    return list.map((x, i) => ({ x, i, sc: match(textOf(x)) })).filter((r) => r.sc > 0).sort((a, b) => b.sc - a.sc || a.i - b.i).map((r) => r.x);
  };
  // Выпадающий список для текстового поля: группы, поиск по мере ввода, стрелки и Enter
  function comboBox(input, groups) {
    const wrap = document.createElement('div');
    wrap.className = 'combo';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'combo-toggle'; toggle.tabIndex = -1;
    toggle.setAttribute('aria-label', t('showList'));
    toggle.innerHTML = '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M5 7.5l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const panel = document.createElement('div');
    panel.className = 'combo-panel'; panel.hidden = true;
    panel.id = input.id + '-list'; panel.setAttribute('role', 'listbox');
    input.setAttribute('aria-controls', panel.id);
    wrap.append(toggle, panel);
    let items = [], active = -1;

    const mark = (text, q) => {
      const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
      return i < 0 ? esc(text) : `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + q.length))}</mark>${esc(text.slice(i + q.length))}`;
    };
    const draw = (showAll) => {
      const q = showAll ? '' : input.value.trim();
      items = [];
      let html = '';
      for (const g of groups) {
        const list = q ? searchList(g.items, q, (x) => x) : g.items;
        if (!list.length) continue;
        html += `<div class="combo-group">${esc(g.title)}</div>`;
        for (const v of list) {
          html += `<div class="combo-item ${v === input.value ? 'sel' : ''}" role="option" data-i="${items.length}">${mark(v, q)}</div>`;
          items.push(v);
        }
      }
      if (!items.length) html = `<div class="combo-empty">${t('comboFree', { v: esc(q) })}</div>`;
      panel.innerHTML = html;
      active = -1;
    };
    const open = (showAll = false) => { draw(showAll); panel.hidden = false; wrap.classList.add('open'); input.setAttribute('aria-expanded', 'true'); };
    const close = () => { panel.hidden = true; wrap.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); };
    const highlight = (i) => {
      const els = panel.querySelectorAll('.combo-item');
      if (!els.length) return;
      active = (i + els.length) % els.length;
      els.forEach((el, k) => el.classList.toggle('active', k === active));
      els[active].scrollIntoView({ block: 'nearest' });
    };
    const choose = (i) => {
      input.value = items[i];
      input.dispatchEvent(new Event('input', { bubbles: true }));
      close();
    };
    input.addEventListener('focus', () => open(true));
    input.addEventListener('click', () => { if (panel.hidden) open(true); });
    input.addEventListener('input', (e) => { if (e.isTrusted !== false && document.activeElement === input) open(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (panel.hidden) open(true); highlight(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (panel.hidden) open(true); highlight(active - 1); }
      else if (e.key === 'Enter' && !panel.hidden && active >= 0) { e.preventDefault(); choose(active); }
      else if (e.key === 'Escape' || e.key === 'Tab') close();
    });
    toggle.addEventListener('mousedown', (e) => e.preventDefault());
    toggle.addEventListener('click', () => { if (panel.hidden) { input.focus(); open(true); } else close(); });
    panel.addEventListener('mousedown', (e) => e.preventDefault());   // фокус остаётся в поле
    panel.addEventListener('click', (e) => { const el = e.target.closest('.combo-item'); if (el) choose(Number(el.dataset.i)); });
    panel.addEventListener('mousemove', (e) => { const el = e.target.closest('.combo-item'); if (el && Number(el.dataset.i) !== active) highlight(Number(el.dataset.i)); });
    input.addEventListener('blur', () => setTimeout(close, 120));
  }

  const categoriesOf = (list) => {
    const counts = new Map();
    list.forEach((x) => counts.set(x.category || '', (counts.get(x.category || '') || 0) + 1));
    return [...counts].sort((a, b) => a[0].localeCompare(b[0], 'ru'));
  };
  const NO_CAT = '__none__';
  const catLabel = (c) => c || t('noCategory');
  const catSelect = (cls, list, value = '') => `<select class="${cls}" aria-label="${esc(t('category'))}"><option value="">${t('allCategories')} (${list.length})</option>${categoriesOf(list).map(([c, n]) => `<option value="${esc(c || NO_CAT)}" ${(c || NO_CAT) === value ? 'selected' : ''}>${esc(catLabel(c))} (${n})</option>`).join('')}</select>`;
  const priceText = (x) => (x.price > 0 ? `${fmt(x.price)} ${t('currency')}` : (x.note || t('onRequest')));
  const titleWithSize = (x) => (x.size ? `${x.name} (${x.size})` : x.name);

  // Выбор позиции с поиском: категория + строка поиска + список результатов
  function mountPicker(root, { items, textOf, metaOf, placeholder, onChoose }) {
    const LIMIT = 100;
    root.innerHTML = `
      <div class="picker">
        <div class="picker-bar">${catSelect('pk-cat', items)}<input class="pk-q" type="search" placeholder="${esc(placeholder)}" autocomplete="off" aria-label="${esc(placeholder)}"></div>
        <div class="pk-list" role="listbox" tabindex="-1"></div>
        <div class="pk-foot muted small"></div>
      </div>`;
    const cat = root.querySelector('.pk-cat'), q = root.querySelector('.pk-q'), listEl = root.querySelector('.pk-list'), foot = root.querySelector('.pk-foot');
    let shown = [], selected = null;
    const select = (id) => {
      selected = shown.find((x) => x.id === id) || null;
      listEl.querySelectorAll('.pk-item').forEach((b) => { const on = Number(b.dataset.id) === id; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
      const el = listEl.querySelector('.pk-item.on');
      if (el) el.scrollIntoView({ block: 'nearest' });
      onChoose(selected, false);
    };
    const draw = () => {
      const pool = cat.value ? items.filter((x) => (x.category || NO_CAT) === cat.value) : items;
      const hits = searchList(pool, q.value, textOf);
      shown = hits.slice(0, LIMIT);
      listEl.innerHTML = shown.length ? shown.map((x) => `
        <button type="button" class="pk-item" role="option" aria-selected="false" data-id="${x.id}">
          <span class="pk-name">${esc(titleWithSize(x))}<small>${esc(catLabel(x.category))}</small></span>
          <span class="pk-meta">${esc(metaOf(x))}</span>
        </button>`).join('') : `<div class="empty">${t('noResults')}</div>`;
      foot.textContent = hits.length > LIMIT ? t('shownFirst', { n: LIMIT, total: hits.length }) : t('found', { n: hits.length });
      select(shown.length && (q.value.trim() || cat.value) ? shown[0].id : null);
    };
    cat.addEventListener('change', draw);
    q.addEventListener('input', draw);
    q.addEventListener('keydown', (e) => {
      const i = shown.indexOf(selected);
      if (e.key === 'ArrowDown') { e.preventDefault(); if (shown[i + 1]) select(shown[i + 1].id); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (i > 0) select(shown[i - 1].id); }
      else if (e.key === 'Enter') { e.preventDefault(); if (selected) onChoose(selected, true); }
    });
    listEl.addEventListener('click', (e) => { const b = e.target.closest('.pk-item'); if (b) { select(Number(b.dataset.id)); if (selected) onChoose(selected, false, true); } });
    listEl.addEventListener('dblclick', (e) => { const b = e.target.closest('.pk-item'); if (b) { select(Number(b.dataset.id)); onChoose(selected, true); } });
    draw();
    return { focus: () => q.focus() };
  }

  // ---------- Проект: вкладки ----------
  const PROJECT_TABS = [['calc', 'tabCalc'], ['payment', 'paymentTitle'], ['client', 'tabClient'], ['info', 'tabInfo']];
  async function viewProject(id, tab = 'order') {
    if (!PROJECT_TABS.some(([k]) => k === tab) && !['offer', 'order'].includes(tab)) tab = 'order';
    const project = await api('GET', `/api/projects/${id}`);
    if (tab === 'order' && !project.lead_id) tab = 'calc';   // старый проект без заказа
    project.results = project.photos.filter((p) => p.purpose === 'result');
    project.designs = project.photos.filter((p) => p.purpose === 'design');
    project.photos = project.photos.filter((p) => p.purpose === 'project');
    // КП из заявки — отдельная вкладка (только просмотр)
    // Вкладка КП есть всегда: если КП не готовили — внутри сообщение «КП нет»
    const hasOffer = (() => { try { const o = JSON.parse(project.lead_offer || '{}'); return o && Object.keys(o).length > 0; } catch { return false; } })();
    const tabsList = [...(project.lead_id ? [['order', 'tabLead']] : []), ...PROJECT_TABS, ['offer', 'tabOffer']];
    const ro = !has('projects');   // менеджер по продажам: только просмотр
    const main = shell(ro ? 'leads' : 'projects', `
      <div class="print-head"><img src="/logo.png" alt="LevelPrint"></div>
      <div class="page-head">
        <div>
          <div class="muted">${t('project')} №${esc(project.number)}${project.client_name ? ` · ${esc(project.client_name)}` : ''}${project.lead_id ? ` · <a href="#/lead/${project.lead_id}" class="no-print">${t('fromLead', { n: leadNo(project.lead_id) })}</a>` : ''}</div>
          <h1>${esc(project.name)}</h1>
        </div>
        <div class="actions">
          ${project.lead_id && has('template') ? `<a class="btn-link" href="#/template/${Number(project.lead_id)}">${t('navTemplate')}</a>` : ''}
          ${ro ? '' : `<button id="edit-project">${t('edit')}</button>`}
          ${isAdmin() ? `<button id="del-project" class="danger">${t('deleteProject')}</button>` : ''}
        </div>
      </div>
      ${stageCardHtml(project)}
      <nav class="tabs no-print" role="tablist">
        ${tabsList.map(([k, label]) => `<a role="tab" href="#/project/${id}/${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${t(label)}${k === 'info' && project.photos.length ? ` <span class="count">${project.photos.length}</span>` : ''}${k === 'payment' && !project.paid_full ? ' <span class="count warn">!</span>' : ''}${k === 'offer' ? (hasOffer ? ' <span class="count">✓</span>' : ' <span class="count">—</span>') : ''}</a>`).join('')}
      </nav>
      <div id="tab-body"></div>`);

    main.querySelector('#edit-project')?.addEventListener('click', async () => {
      const r = await ask({ title: t('edit'), fields: [
        { name: 'number', label: t('projectNumber'), value: project.number },
        { name: 'name', label: t('projectName'), value: project.name },
      ] });
      if (!r) return;
      try { await api('PUT', `/api/projects/${id}`, r); route(); } catch (err) { fail(err); }
    });
    main.querySelector('#del-project')?.addEventListener('click', () => deleteProject(project));
    bindStageCard(main, project);

    const body = main.querySelector('#tab-body');
    if (tab === 'order') await projectOrderView(project, body);
    else if (tab === 'calc') await tabCalc(project, body, { ...projectCalc(project.id), readOnly: true });
    else if (tab === 'client') tabClient(project, body);
    else if (tab === 'offer') {
      if (hasOffer) projectOfferView(project, body);
      else body.innerHTML = `<div class="card empty-state no-offer"><h2>${t('noOfferTitle')}</h2><p class="muted">${t(project.lead_id ? 'noOfferText' : 'noOfferOld')}</p>
        </div>`;
    }
    else if (tab === 'payment') projectPaymentView(project, body);
    else tabInfo(project, body);
  }

  async function deleteProject(project) {
    if (!(await confirmBox(t('confirmDeleteProjectNamed', { number: project.number, name: project.name })))) return false;
    try {
      await api('DELETE', `/api/projects/${project.id}`);
      toast(t('projectDeleted'));
      refreshBadge();
      if (['#/projects', '#/done'].includes(location.hash)) route(); else location.hash = project.stage === 'done' ? '#/done' : '#/projects';
      return true;
    } catch (err) { fail(err); return false; }
  }

  // ---------- Вкладка «Калькуляция» ----------
  // Один и тот же блок для проекта и для заявки: cfg говорит, куда сохранять
  const projectCalc = (id) => ({
    save: (data) => api('PUT', `/api/projects/${id}`, data),
    itemsUrl: `/api/projects/${id}/items`,
    itemUrl: (itemId) => `/api/items/${itemId}`,
    reload: async () => (await api('GET', `/api/projects/${id}`)).items,
    resetMargins: () => api('POST', `/api/projects/${id}/reset-margins`),
    readOnly: false,
  });
  // Позиция в м²: ширина × высота × штуки (как sqmSize на сервере); null — заполнено не всё
  const isSqm = (u) => /^(м²|m²|м2|m2)$/i.test(String(u || '').trim());
  const sqmQty = (x) => (x.size_w > 0 && x.size_h > 0 && x.pcs > 0 ? Math.round(x.size_w * x.size_h * x.pcs * 10000) / 10000 : null);
  async function tabCalc(project, body, cfg = projectCalc(project.id)) {
    const ro = !!cfg.readOnly;
    // Материалы из блоков печати, резки и плотерной резки с количеством — чтобы посчитать их здесь
    const orderMats = cfg.orderMats ? calcMatsOf(cfg.orderMats) : [];
    let target = null;   // материал заказа, который сейчас рассчитывают
    const [materials, prices] = await Promise.all([api('GET', '/api/materials'), api('GET', '/api/pricelist')]);
    const vatRate = state.settings.vat;
    let m = Number(project.margin) || state.settings.margin;
    let vatOn = project.vat_on !== 0;
    let discOn = !!project.discount_on, disc = Number(project.discount) || 0;   // скидка на заказ, сум
    let discSave = Promise.resolve();
    let mode = materials.length ? 'base' : prices.length ? 'price' : 'manual';
    let chosen = null;
    // Позиции из прайс-листа — уже цена для клиента, маржа к ним не применяется
    const itemM = (it) => (it.margin != null ? Number(it.margin) : m);
    const marginOf = (it) => (it.source === 'price' ? it.qty * it.price : it.qty * it.price * itemM(it));

    body.innerHTML = `
      ${project.client_name || project.client_phone ? `<div class="print-only print-client">${t('client')}: ${esc([project.client_name, project.client_phone].filter(Boolean).join(', '))}</div>` : ''}
      ${ro && project.lead_id ? `<div class="calc-lock no-print">🔒 ${t('calcFromLead', { n: leadNo(project.lead_id) })}</div>` : ''}
      ${orderMats.length ? '<div class="card calc-mats" id="calc-mats"></div>' : ''}
      <div class="card calc-card">
        <!-- Сверху рамки: НДС и итог к оплате (обновляется при каждом изменении) -->
        <div class="calc-head">
          <div class="calc-top-total"><span>${t('totalAll')}</span><b id="top-total">—</b></div>
        </div>
        <div class="table-wrap"><table class="table" id="items">
          <thead><tr>
            <th>#</th><th>${t('colPosition')}</th><th>${t('colUnit')}</th>
            <th class="num">${t('colQty')}</th><th class="num">${t('colPrice')}</th>
            <th class="num">${t('colSum')}</th><th class="num">${t('colItemMargin')}</th><th class="num">${t('colWithMargin')}</th><th class="no-print"></th>
          </tr></thead>
          <tbody></tbody>
        </table></div>
      </div>
      <div class="card no-print" ${ro ? 'hidden' : ''}>
        <h2 id="add-title">${t('addPosition')}</h2>
        <div id="add-target"></div>
        <div class="segment">
          <button data-mode="base">${t('fromBase')}</button>
          <button data-mode="price">${t('fromPrice')}</button>
          <button data-mode="manual">${t('manual')}</button>
        </div>
        <div id="add-area"></div>
        <div class="error" id="add-error"></div>
      </div>
      <div class="card"><div class="totals" id="totals"></div></div>`;

    const tbody = body.querySelector('#items tbody');
    // Скидка вычитается из общей суммы; при вводе обновляются только числа — поле не пересоздаётся
    let gross = 0;
    const drawGrand = () => {
      const cut = discOn ? Math.min(disc || 0, gross) : 0, total = gross - cut;
      const row = body.querySelector('#disc-val');
      if (row) row.textContent = cut ? `−${money(cut)}` : '—';
      body.querySelector('#grand-val').textContent = money(total);
      const top = body.querySelector('#top-total');
      if (top) { top.textContent = money(total); top.previousElementSibling.textContent = t(vatOn ? 'totalAll' : 'totalAllNoVat'); }
      cfg.onTotal?.(total);
    };
    const discBad = () => (!discOn ? '' : !Number.isFinite(disc) || disc <= 0 ? t('err_discount_required') : round2(disc) > round2(gross) ? t('err_discount_too_big') : '');
    const drawTotals = () => {
      const cost = project.items.filter((i) => i.source !== 'price').reduce((s, i) => s + i.qty * i.price, 0);
      const retail = project.items.filter((i) => i.source === 'price').reduce((s, i) => s + i.qty * i.price, 0);
      const marked = project.items.filter((i) => i.source !== 'price').reduce((s, i) => s + marginOf(i), 0);
      const noVat = marked + retail, vat = vatOn ? noVat * vatRate / 100 : 0;
      gross = noVat + vat;
      body.querySelector('#totals').innerHTML = `
        <div><span>${t('totalCost')}</span><span>${money(cost)}</span></div>
        <div><span>${t('totalMarginItems')}</span><span>${money(marked)}</span></div>
        ${retail ? `<div><span>${t('totalPriceItems')}</span><span>${money(retail)}</span></div>
        <div><span>${t('totalNoVat')}</span><span>${money(noVat)}</span></div>` : ''}
        <div class="vat-row ${vatOn ? '' : 'muted'}">
          <span class="vat-ctl">${t('vatLabelShort', { v: fmt(vatRate) })}
            <button type="button" class="switch ${vatOn ? 'on' : ''}" id="c-vat" role="switch" aria-checked="${vatOn}" ${ro ? 'disabled' : ''}>
              <span class="knob"></span><span class="switch-text">${t(vatOn ? 'vatOn' : 'vatOff')}</span>
            </button></span>
          <span>${vatOn ? money(vat) : '—'}</span>
        </div>
        ${ro && !discOn ? '' : `<div class="vat-row ${discOn ? '' : 'muted'}">
          <span class="vat-ctl">${t('discount')}
            <button type="button" class="switch ${discOn ? 'on' : ''}" id="c-disc" role="switch" aria-checked="${discOn}" aria-label="${esc(t('discount'))}" ${ro ? 'disabled' : ''}>
              <span class="knob"></span><span class="switch-text">${t(discOn ? 'discountOn' : 'discountOff')}</span>
            </button>${discOn && !ro ? `<input id="disc-sum" class="num" inputmode="decimal" maxlength="16" value="${disc ? fmt(disc) : ''}" placeholder="${esc(t('discountPh'))}" aria-label="${esc(t('discountPh'))}">` : ''}</span>
          <span id="disc-val"></span>
        </div>`}
        <div class="grand"><span>${t(vatOn ? 'totalAll' : 'totalAllNoVat')}</span><span id="grand-val"></span></div>`;
      drawGrand();
    };
    // Цена из базы и прайс-листа не меняется (кроме позиций прайс-листа без цены)
    const priceOpen = (it) => it.source === 'manual' || !!it.price_open;
    const sourceTag = (it) => (it.source === 'price' ? `<span class="tag red">${t('priceMark')}</span>` : it.source === 'manual' ? `<span class="tag">${t('manualMark')}</span>` : '');
    const num4 = (v) => (v != null ? esc(qtyText(v)) : '');
    // Материалы заказа: посчитан / не посчитан; paid — есть чек, количество уже не сверяется
    const paid = !!(cfg.orderMats && (cfg.orderMats.receipts || []).some((r) => !isCash(r)));
    const ownItems = (m) => project.items.filter((i) => i.mat_key === m.key);
    const matState = (m) => {
      const own = ownItems(m), is = (st) => own.some((i) => i.mat_state === st);
      if (!m.qty) return 'noQty';
      if (!own.length) return 'none';
      return is('changed') ? 'changed' : is('size') ? 'size' : !paid && is('qty') ? 'qty' : 'ok';
    };
    const drawMats = () => {
      const box = body.querySelector('#calc-mats');
      if (!box) return;
      // Заказы, посчитанные до появления кнопки «Рассчитать», — без отметок, пока ею не воспользуются
      const marks = !!cfg.orderMats.calc_check || project.items.some((i) => i.mat_key);
      const left = orderMats.filter((m) => matState(m) !== 'ok').length;
      box.innerHTML = `<div class="mat-head"><h2>${t('calcMats')}</h2>${marks ? `<span class="tag ${left ? 'red' : 'ok'}">${left ? t('calcMatsLeft', { n: left, all: orderMats.length }) : t('calcMatsAll')}</span>` : ''}</div>
        ${ro ? '' : `<p class="muted small">${t('calcMatsHint')}</p>`}
        ${orderMats.map((m) => {
          const st = matState(m), own = ownItems(m);
          return `<div class="calc-mat ${!marks ? '' : st === 'ok' ? 'is-ok' : 'is-bad'} ${target && target.key === m.key ? 'on' : ''}">
            <div class="calc-mat-text"><b>${esc(m.text)}</b><div class="muted small">${m.qty ? `${t('calcInOrder', { n: qtyText(m.qty) })}${own.length && st !== 'changed' ? ` · ${t('calcCost')}: ${money(own.reduce((s, i) => s + i.qty * i.price, 0))}` : ''}` : t('calcNoQty')}</div></div>
            ${marks ? `<span class="tag ${st === 'ok' ? 'ok' : 'red'}">${t('calcSt_' + st)}</span>` : ''}
            ${ro || !m.qty || (own.length && st !== 'changed') ? '' : `<button type="button" class="primary" data-calc-mat="${esc(m.key)}">${t('calcDo')}</button>`}
          </div>`;
        }).join('')}`;
    };
    body.querySelector('#calc-mats')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-calc-mat]');
      if (!b) return;
      target = orderMats.find((m) => m.key === b.dataset.calcMat);
      drawMats(); drawAdd();
      body.querySelector('#add-area').closest('.card').scrollIntoView({ behavior: 'smooth', block: 'start' });
      (mode === 'manual' ? body.querySelector('#a-name') : picker)?.focus({ preventScroll: true });
    });
    const matTag = (it) => {
      if (!it.mat_key) return '';
      const m = orderMats.find((x) => x.key === it.mat_key), st = it.mat_state, bad = st === 'gone' || st === 'changed' || st === 'size' || (st === 'qty' && !paid);
      return `<div class="small ${bad ? 'calc-warn' : 'muted'}">${st === 'gone' || !m ? t('calcItemGone') : `${esc(m.text)}${bad ? ` — ${t('calcSt_' + st)}` : ''}`}</div>`;
    };
    // Расход на 1 шт × штуки из заказа — у позиций материала заказа не в м²
    const perRow = (it) => (it.mat_key && it.per_unit && !isSqm(it.unit) ? `<div class="sqm-row"><span class="sqm-g"><input data-f="per" inputmode="decimal" maxlength="10" value="${num4(it.per_unit)}" aria-label="${esc(t('calcPer'))}" title="${esc(t('calcPer'))}" ${ro ? 'disabled' : ''}><span>${esc(it.unit)}</span></span>
            <span class="sqm-g"><span>× <b>${fmt4(it.qty / it.per_unit)}</b> ${t('sqmPcs')}</span></span></div>` : '');
    const drawItems = () => {
      drawMats();
      tbody.innerHTML = project.items.length ? project.items.map((it, n) => `
        <tr data-id="${it.id}">
          <td class="muted c-n">${n + 1}</td>
          <td class="c-name"><input data-f="name" value="${esc(it.name)}" aria-label="${esc(t('colPosition'))}" ${ro ? 'disabled' : ''}>${sourceTag(it)}${isSqm(it.unit) && (!ro || it.pcs) ? `<div class="sqm-row"><span class="sqm-g">
            <input data-f="size_w" inputmode="decimal" maxlength="10" placeholder="${esc(t('sqmW'))}" aria-label="${esc(t('sizeW'))}" value="${num4(it.size_w)}" ${ro ? 'disabled' : ''}><span>×</span>
            <input data-f="size_h" inputmode="decimal" maxlength="10" placeholder="${esc(t('sqmH'))}" aria-label="${esc(t('sizeH'))}" value="${num4(it.size_h)}" ${ro ? 'disabled' : ''}><span>${t('sqmM')}</span></span>
            <span class="sqm-g"><span>×</span><input data-f="pcs" class="sqm-pcs" inputmode="numeric" maxlength="6" placeholder="${esc(t('sqmPcs'))}" aria-label="${esc(t('sqmPcsLabel'))}" value="${num4(it.pcs)}" ${it.mat_key ? `readonly title="${esc(t('calcPcsFrom'))}"` : ''} ${ro ? 'disabled' : ''}><span>${t('sqmPcs')}</span></span></div>` : ''}${perRow(it)}<div data-mat-tag>${matTag(it)}</div></td>
          <td class="c-unit" data-label="${esc(t('colUnit'))}">${unitSelect(`data-f="unit" aria-label="${esc(t('colUnit'))}" ${ro ? 'disabled' : ''}`, it.unit, true)}</td>
          <td class="c-qty" data-label="${esc(t('colQty'))}"><input data-f="qty" class="num" inputmode="decimal" value="${fmt4(it.qty)}" ${it.mat_key || (isSqm(it.unit) && sqmQty(it)) ? `readonly title="${esc(t(isSqm(it.unit) ? 'sqmAuto' : 'calcAuto'))}"` : ''} aria-label="${esc(t('colQty'))}" ${ro ? 'disabled' : ''}></td>
          <td class="c-price" data-label="${esc(t('colPrice'))}"><input data-f="price" class="num" inputmode="decimal" value="${fmt(it.price)}" ${priceOpen(it) ? '' : `readonly title="${esc(t(it.source === 'price' ? 'priceFixedList' : 'priceFixedBase'))}"`} aria-label="${esc(t('colPrice'))}" ${ro ? 'disabled' : ''}></td>
          <td class="num c-sum" data-label="${esc(t('colSum'))}" data-sum>${fmt(it.qty * it.price)}</td>
          <td class="num c-imargin" data-label="${esc(t('colItemMargin'))}">${it.source === 'price' ? '<span class="muted">—</span>' : `<div class="item-margin ${it.margin != null ? 'own' : ''}"><span>×</span><input data-f="margin" class="num" inputmode="decimal" value="${fmt(itemM(it))}" aria-label="${esc(t('colItemMargin'))}" title="${esc(t(it.margin != null ? 'itemMarginOwn' : 'itemMarginDefault'))}" ${ro ? 'disabled' : ''}></div>`}</td>
          <td class="num c-margin" data-label="${esc(t('colWithMargin'))}" data-margin><b>${fmt(marginOf(it))}</b>${it.source === 'price' ? `<div class="muted small">${t('noMarginHint')}</div>` : ''}</td>
          <td class="no-print c-del">${ro ? '' : `<button class="icon" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button>`}</td>
        </tr>`).join('') : `<tr><td colspan="9" class="empty">${t('noItems')}</td></tr>`;
      drawTotals();
    };

    // Маржа проекта и НДС: сохраняем сразу
    const marginEl = body.querySelector('#c-margin');
    const saveMargin = async () => {
      const val = parseNum(marginEl.value);
      if (!Number.isFinite(val) || val <= 0 || val > 100) { toast(t('err_bad_number'), true); marginEl.value = fmt(m); return; }
      if (val === m) { marginEl.value = fmt(m); return; }
      try {
        await cfg.save({ margin: val });
        m = val; marginEl.value = fmt(m); drawItems(); toast(t('saved'));
      } catch (err) { fail(err); marginEl.value = fmt(m); }
    };
    marginEl?.addEventListener('change', saveMargin);
    body.querySelector('#reset-margins')?.addEventListener('click', async () => {
      if (!project.items.some((i) => i.margin != null)) { toast(t('allMarginsSame')); return; }
      try {
        await cfg.resetMargins();
        project.items.forEach((i) => { i.margin = null; });
        cfg.onItems?.(project.items);
        drawItems(); toast(t('saved'));
      } catch (err) { fail(err); }
    });
    marginEl?.addEventListener('keydown', (e) => { if (e.key === 'Enter') marginEl.blur(); });
    // НДС включается/выключается в итогах — итог пересчитывается сразу
    body.querySelector('#totals').addEventListener('click', async (e) => {
      const btn = e.target.closest('#c-vat');
      if (!btn || btn.disabled) return;
      const next = !vatOn;
      btn.disabled = true;
      try {
        await cfg.save({ vat_on: next });
        vatOn = next;
        project.vat_on = next ? 1 : 0;
        drawTotals();
      } catch (err) { btn.disabled = false; fail(err); }
    });

    // Скидка: включили — поле суммы, ввели — сразу вычитается из общей суммы
    body.querySelector('#totals').addEventListener('click', async (e) => {
      const btn = e.target.closest('#c-disc');
      if (!btn || btn.disabled) return;
      const next = !discOn;
      btn.disabled = true;
      try {
        await cfg.save({ discount_on: next });
        discOn = next;
        project.discount_on = next ? 1 : 0;
        if (!Number.isFinite(disc)) disc = Number(project.discount) || 0;
        drawTotals();
        body.querySelector('#disc-sum')?.focus();
      } catch (err) { btn.disabled = false; fail(err); }
    });
    body.querySelector('#totals').addEventListener('input', (e) => {
      if (e.target.id !== 'disc-sum') return;
      disc = parseNum(e.target.value);
      e.target.classList.toggle('invalid', disc !== 0 && !!discBad());
      drawGrand();
    });
    body.querySelector('#totals').addEventListener('change', (e) => {
      if (e.target.id !== 'disc-sum') return;
      const el = e.target;
      disc = parseNum(el.value);
      const bad = disc === 0 ? '' : discBad();
      if (bad) { el.classList.add('invalid'); toast(bad, true); return; }
      disc = round2(disc);
      el.value = disc ? fmt(disc) : '';
      discSave = cfg.save({ discount: disc }).then(() => { project.discount = disc; }).catch((err) => { disc = NaN; el.classList.add('invalid'); drawGrand(); fail(err); });
    });

    // Изменение строки — сохраняем сразу
    tbody.addEventListener('change', async (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const item = project.items.find((i) => i.id === Number(tr.dataset.id));
      const get = (f) => tr.querySelector(`[data-f="${f}"]`).value;
      const next = { name: get('name').trim(), unit: get('unit').trim(), qty: parseNum(get('qty')), price: priceOpen(item) ? parseNum(get('price')) : item.price };
      const unitChanged = isSqm(next.unit) !== isSqm(item.unit);
      if (isSqm(next.unit)) {
        for (const k of ['size_w', 'size_h', 'pcs']) {
          const el = tr.querySelector(`[data-f="${k}"]`), v = el ? el.value.trim() : '';
          next[k] = v === '' ? null : parseNum(v);
          if (next[k] !== null && (!(next[k] > 0) || !Number.isFinite(next[k]) || (k === 'pcs' && !Number.isInteger(next[k])))) { toast(t(k === 'pcs' ? 'err_sqm_pcs' : 'err_bad_number'), true); return drawItems(); }
        }
        next.qty = sqmQty(next) ?? next.qty;
      } else Object.assign(next, { size_w: null, size_h: null, pcs: null });
      if (item.mat_key && !isSqm(next.unit)) {
        const el = tr.querySelector('[data-f="per"]');
        next.per_unit = el ? parseNum(el.value) : 1;
        if (!(next.per_unit > 0) || !Number.isFinite(next.per_unit)) { toast(t('err_calc_per'), true); return drawItems(); }
      }
      const mEl = tr.querySelector('[data-f="margin"]');
      if (mEl && e.target === mEl) {
        const mv = mEl.value.trim() === '' ? null : parseNum(mEl.value);
        if (mv !== null && (!Number.isFinite(mv) || mv <= 0 || mv > 100)) { toast(t('err_bad_number'), true); return drawItems(); }
        next.margin = mv === null || mv === m ? null : mv;
      }
      if (!next.name || !Number.isFinite(next.qty) || !Number.isFinite(next.price) || next.qty < 0 || next.price < 0) {
        toast(t(next.name ? 'err_bad_number' : 'err_required'), true);
        return drawItems();
      }
      try {
        const saved = await (cfg.updateItem ? cfg.updateItem(item.id, next) : api('PUT', cfg.itemUrl(item.id), next));
        Object.assign(item, next);
        // Позиция материала заказа: штуки и количество считает сервер
        if (item.mat_key) Object.assign(item, { qty: saved.qty, pcs: saved.pcs, per_unit: saved.per_unit, mat_state: saved.mat_state });
        cfg.onItems?.(project.items);
        if ('margin' in next || unitChanged) return drawItems(), toast(t('saved'));
        tr.querySelector('[data-sum]').textContent = fmt(item.qty * item.price);
        tr.querySelector('[data-margin] b').textContent = fmt(marginOf(item));
        const qEl = tr.querySelector('[data-f="qty"]');
        qEl.value = fmt4(item.qty);
        qEl.readOnly = !!item.mat_key || (isSqm(item.unit) && !!sqmQty(item));
        tr.querySelector('[data-mat-tag]').innerHTML = matTag(item);
        drawMats();
        tr.querySelector('[data-f="price"]').value = fmt(item.price);
        drawTotals();
        toast(t('saved'));
      } catch (err) { fail(err); drawItems(); }
    });
    tbody.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
    tbody.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del]');
      if (!btn) return;
      const itemId = Number(btn.closest('tr').dataset.id);
      if (!(await confirmBox(t('confirmDeleteItem')))) return;
      try {
        await (cfg.deleteItem ? cfg.deleteItem(itemId) : api('DELETE', cfg.itemUrl(itemId)));
        project.items = project.items.filter((i) => i.id !== itemId);
        cfg.onItems?.(project.items);
        drawItems();
      } catch (err) { fail(err); }
    });

    // Добавление позиции: из базы, из прайс-листа или вручную
    const area = body.querySelector('#add-area');
    const errEl = body.querySelector('#add-error');
    let picker = null;
    let lastAdd = '';   // двойное нажатие «Добавить» не создаёт вторую такую же позицию
    const addItem = async (payload) => {
      const key = JSON.stringify(payload);
      if (key === lastAdd) return false;
      lastAdd = key;
      errEl.textContent = '';
      try {
        if (cfg.addItem) project.items = await cfg.addItem(payload);
        else { await api('POST', cfg.itemsUrl, payload); project.items = await cfg.reload(); }
        drawItems();
        toast(t('added'));
        return true;
      } catch (err) { errEl.textContent = errText(err); return false; }
      finally { setTimeout(() => { if (lastAdd === key) lastAdd = ''; }, 600); }
    };
    // Поле количества в форме добавления. Для м² его нет: размер и штуки меняются в строке таблицы (сначала — из заказа)
    const only = orderMats.length === 1 ? orderMats[0].qty : null;   // в заказе один материал — его количество подставляется
    const drawQty = (unit) => {
      const box = area.querySelector('#qty-box');
      // У материала заказа поля тоже нет: расход на 1 шт меняется в строке таблицы
      box.hidden = !!target || isSqm(unit);
      box.innerHTML = box.hidden ? '' : `<div class="add-qty"><label for="q-n">${t('matQty')} *</label><input id="q-n" inputmode="decimal" maxlength="12" autocomplete="off" value="1"></div>`;
    };
    // Размер для новой позиции: у заказа с несколькими материалами — по названию; не совпало — поля пустые
    const sizeFor = (name) => {
      const l = cfg.orderMats, list = (l ? [l, ...sizeMoreOf(l)] : []).map((x) => ({ ...x, ...sizeSum(x) })), n = String(name || '').trim().toLowerCase();
      if (list.length < 2) return list[0] || {};
      const same = list.filter((x) => { const m = String(x.size_name || '').trim().toLowerCase(); return m && n && (n.includes(m) || m.includes(n)); });
      return same.length === 1 ? same[0] : {};
    };
    const targetSize = (name) => { const x = sizeFor(name); return x.size_w ? x : sizeFor(target.text); };
    const readQty = (unit, name) => {
      if (target && isSqm(unit)) { const l = targetSize(name); return { mat_key: target.key, size_w: l.size_w || null, size_h: l.size_h || null }; }
      if (isSqm(unit)) {
        const l = sizeFor(name), o = { size_w: l.size_w || null, size_h: l.size_h || null, pcs: Number.isInteger(only) && only > 0 ? only : 1 };
        return { ...o, qty: sqmQty(o) ?? 1 };
      }
      if (target) return { mat_key: target.key, per_unit: 1 };
      if (mode !== 'manual') return { qty: 1 };   // из списка — одна штука, количество меняется в строке таблицы
      const el = area.querySelector('#q-n'), qty = parseNum(el.value), good = qty > 0 && Number.isFinite(qty);
      el.classList.toggle('invalid', !good);
      if (!good) { errEl.textContent = t('err_mat_qty_required'); el.focus(); return null; }
      return { qty };
    };
    // Материал посчитан — форма снова обычная
    let doneAt = 0;   // второй клик двойного нажатия ничего не добавляет
    const targetDone = () => { target = null; doneAt = Date.now(); drawMats(); drawAdd(); };
    body.querySelector('#add-target').addEventListener('click', (e) => { if (e.target.closest('[data-target-off]')) targetDone(); });
    // Позиция добавлена — курсор в её «штуки» (или в ширину, если размера нет); у материала заказа — в размер или расход на 1 шт; у остальных — в количество
    const focusSqm = () => {
      const tr = tbody.querySelector('tr:last-child'), w = tr && (tr.querySelector('[data-f="size_w"], [data-f="per"]') || tr.querySelector('[data-f="qty"]'));
      if (!w) return;
      const pcs = tr.querySelector('[data-f="pcs"]'), el = pcs && w.value && !pcs.readOnly ? pcs : w;
      el.focus(); el.select();
    };
    const drawAdd = () => {
      body.querySelector('#add-title').textContent = t(target ? 'calcDoing' : 'addPosition');
      body.querySelector('#add-target').innerHTML = target ? `<div class="calc-target"><div><b>${esc(target.text)}</b> — ${t('calcInOrder', { n: qtyText(target.qty) })}${mode === 'manual' ? '' : `<div class="muted small">${t('calcPickHint')}</div>`}</div><button type="button" data-target-off>${t('cancel')}</button></div>` : '';
      body.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
      errEl.textContent = '';
      chosen = null;
      if (mode === 'manual') {
        area.innerHTML = `
          <form id="manual-form" class="row" novalidate>
            <div><label for="a-name">${t('materialName')}</label><input id="a-name" name="name" placeholder="${esc(t('materialNamePh'))}"></div>
            <div><label for="a-unit">${t('unit')}</label>${unitSelect('id="a-unit" name="unit"', 'шт')}</div>
            <div id="qty-box"></div>
            <div><label for="a-price">${t('price')}</label><input id="a-price" name="price" inputmode="decimal"></div>
            <button class="primary" type="submit">${t('add')}</button>
          </form>`;
        const f = area.querySelector('#manual-form');
        drawQty(f.unit.value);
        f.unit.addEventListener('change', () => drawQty(f.unit.value));
        f.addEventListener('input', (e) => { e.target.classList.remove('invalid'); errEl.textContent = ''; });
        f.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const sqm = isSqm(f.unit.value), q = readQty(f.unit.value, f.querySelector('#a-name').value);
          if (!q) return;
          if (await addItem({ ...Object.fromEntries(new FormData(f)), ...q })) { if (target) { targetDone(); focusSqm(); return; } f.reset(); drawQty(f.unit.value); if (sqm) focusSqm(); else f.querySelector('#a-name').focus(); }
        });
        return;
      }
      const isBase = mode === 'base';
      area.innerHTML = `
        ${target ? '' : `<p class="muted small pick-hint">${t('calcPickHint')}</p>`}
        <div id="pk"></div>`;
      const submit = async () => {
        if (Date.now() - doneAt < 600) return;
        if (!chosen) return;
        const { id, unit, name } = chosen, q = readQty(unit, name);
        if (!q) return;
        if (await addItem({ [isBase ? 'material_id' : 'price_id']: id, ...q })) { if (target) targetDone(); focusSqm(); }
      };
      picker = mountPicker(area.querySelector('#pk'), {
        items: isBase ? materials : prices,
        textOf: (x) => `${x.name} ${x.size || ''} ${x.category || ''}`,
        metaOf: (x) => `${priceText(x)} / ${x.unit}`,
        placeholder: t(isBase ? 'searchMaterial' : 'searchPrice'),
        onChoose: (x, go, picked) => {
          chosen = x;
          errEl.textContent = '';
          if (go || picked) submit();
        },
      });
    };
    body.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; drawAdd(); picker?.focus(); }));

    drawItems();
    drawAdd();
    // Для кнопки «Готово»: какие материалы заказа не посчитаны (и позиции материалов, которых в заказе уже нет)
    // Скидка: дождаться сохранения и вернуть, что не так ('' — всё в порядке)
    return { discount: async () => {
      await discSave;
      const bad = ro ? '' : discBad();
      if (bad) { const el = body.querySelector('#disc-sum'); el?.classList.add('invalid'); el?.focus(); }
      return bad;
    }, missing: () => {
      const bad = orderMats.filter((m) => matState(m) !== 'ok').map((m) => m.text);
      return bad.length ? t('calcMissing', { s: bad.join('; ') }) : project.items.some((i) => i.mat_state === 'gone') ? t('calcItemGone') : '';
    }, show: () => (body.querySelector('.calc-mat.is-bad') || body.querySelector('.calc-warn'))?.scrollIntoView({ behavior: 'smooth', block: 'center' }) };
  }

  // ---------- Вкладка «О клиенте» ----------
  // Форма только для просмотра: поля не меняются, кнопки «Сохранить» нет
  function lockForm(form) {
    form.querySelectorAll('input, textarea').forEach((el) => { el.readOnly = true; el.placeholder = ''; });
    form.querySelector('button[type="submit"]')?.remove();
    form.addEventListener('submit', (e) => { e.preventDefault(); e.stopImmediatePropagation(); });
  }
  function tabClient(project, body) {
    const tgUser = (v) => String(v || '').trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
    const phoneHref = (v) => String(v || '').replace(/[^\d+]/g, '');
    body.innerHTML = `
      <form class="card" id="client-form" novalidate>
        <h2>${t('tabClient')}</h2>
        <div class="form-grid">
          <div><label for="cl-name">${t('clientName')}</label><input id="cl-name" name="client_name" value="${esc(project.client_name)}" autocomplete="off"></div>
          <div><label for="cl-phone">${t('clientPhone')}</label><input id="cl-phone" name="client_phone" type="tel" inputmode="tel" placeholder="+998 90 123 45 67" value="${esc(project.client_phone)}" autocomplete="off"></div>
          <div><label for="cl-tg">${t('clientTelegram')}</label><input id="cl-tg" name="client_telegram" placeholder="@username" value="${esc(project.client_telegram)}" autocomplete="off"></div>
        </div>
        <div class="form-actions">
          <button class="primary" type="submit">${t('save')}</button>
          <span id="client-links" class="client-links"></span>
        </div>
        <div class="error" id="client-error"></div>
      </form>`;
    const form = body.querySelector('#client-form');
    if (!has('projects')) lockForm(form);
    const drawLinks = () => {
      const ph = phoneHref(form.client_phone.value), tg = tgUser(form.client_telegram.value);
      body.querySelector('#client-links').innerHTML = [
        ph ? `<a class="btn-link" href="tel:${esc(ph)}">${t('callClient')}</a>` : '',
        /^[A-Za-z0-9_]{3,64}$/.test(tg) ? `<a class="btn-link" href="https://t.me/${esc(tg)}" target="_blank" rel="noopener">${t('openTelegram')}</a>` : '',
      ].join('');
    };
    drawLinks();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      try {
        await api('PUT', `/api/projects/${project.id}`, data);
        Object.assign(project, data);
        body.querySelector('#client-error').textContent = '';
        drawLinks();
        toast(t('saved'));
      } catch (err) { body.querySelector('#client-error').textContent = errText(err); }
    });
  }

  // ---------- Вкладка «О проекте»: локация, описание, фото ----------
  function tabInfo(project, body) {
    const mapUrl = () => (project.lat != null && project.lng != null
      ? `https://yandex.uz/maps/?pt=${project.lng},${project.lat}&z=17&l=map`
      : project.location ? `https://yandex.uz/maps/?text=${encodeURIComponent(project.location)}` : '');
    body.innerHTML = `
      <form class="card" id="info-form" novalidate>
        <h2>${t('locationTitle')}</h2>
        <div class="form-grid">
          <div class="wide"><label for="in-loc">${t('locationAddress')}</label><input id="in-loc" name="location" value="${esc(project.location)}" placeholder="${esc(t('locationPh'))}"></div>
          <div class="wide"><label for="in-notes">${t('projectNotes')}</label><textarea id="in-notes" name="notes" rows="3">${esc(project.notes)}</textarea></div>
        </div>
        <div class="muted small" id="coords"></div>
        <div class="form-actions">
          <button class="primary" type="submit">${t('save')}</button>
          <button type="button" id="geo">${t('myLocation')}</button>
          <span id="map-link"></span>
        </div>
        <div class="error" id="info-error"></div>
      </form>
      <div class="card">
        <div class="photos-head">
          <h2>${t('photosTitle')}</h2>
          <label class="upload-btn"><input type="file" id="ph-input" accept="image/*" multiple hidden>${t('uploadPhotos')}</label>
        </div>
        <div class="muted small" id="ph-status"></div>
        <div class="gallery" id="gallery"></div>
      </div>`;
    const ro = !has('projects');
    if (ro) {
      lockForm(body.querySelector('#info-form'));
      body.querySelector('#geo').remove();
      body.querySelector('.upload-btn').remove();
    }
    const form = body.querySelector('#info-form'), errEl = body.querySelector('#info-error');
    const drawMap = () => {
      const url = mapUrl();
      body.querySelector('#map-link').innerHTML = url ? `<a class="btn-link" href="${esc(url)}" target="_blank" rel="noopener">${t('openMap')}</a>` : '';
      body.querySelector('#coords').textContent = project.lat != null ? `${t('coords')}: ${project.lat.toFixed(6)}, ${project.lng.toFixed(6)}` : '';
    };
    drawMap();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      try { await api('PUT', `/api/projects/${project.id}`, data); Object.assign(project, data); errEl.textContent = ''; drawMap(); toast(t('saved')); }
      catch (err) { errEl.textContent = errText(err); }
    });
    body.querySelector('#geo')?.addEventListener('click', () => {
      if (!navigator.geolocation) { errEl.textContent = t('geoUnavailable'); return; }
      errEl.textContent = '';
      navigator.geolocation.getCurrentPosition(async (pos) => {
        const lat = Math.round(pos.coords.latitude * 1e6) / 1e6, lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
        try { await api('PUT', `/api/projects/${project.id}`, { lat, lng }); project.lat = lat; project.lng = lng; drawMap(); toast(t('saved')); }
        catch (err) { errEl.textContent = errText(err); }
      }, () => { errEl.textContent = t('geoDenied'); }, { enableHighAccuracy: true, timeout: 15000 });
    });

    // Фото
    const gallery = body.querySelector('#gallery'), status = body.querySelector('#ph-status');
    const drawGallery = () => {
      gallery.innerHTML = project.photos.length ? project.photos.map((p) => `
        <figure data-id="${p.id}">
          <a href="/api/photos/${p.id}" target="_blank" rel="noopener"><img src="/api/photos/${p.id}" alt="${esc(p.original_name || t('photo'))}" loading="lazy"></a>
          ${ro ? '' : `<button class="icon ph-del" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button>`}
        </figure>`).join('') : `<div class="empty">${t('noPhotos')}</div>`;
    };
    drawGallery();
    body.querySelector('#ph-input')?.addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      let done = 0, failed = 0;
      for (const f of files) {
        status.textContent = t('uploading', { n: done + 1, total: files.length });
        try {
          const file = await shrinkImage(f);
          const res = await fetch(`/api/projects/${project.id}/photos`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: file });
          if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'unknown');
          done++;
        } catch { failed++; }
      }
      project.photos = (await api('GET', `/api/projects/${project.id}`)).photos.filter((p) => p.purpose === 'project');
      drawGallery();
      const countEl = document.querySelector('.tabs a[href$="/info"]');
      if (countEl) countEl.innerHTML = `${t('tabInfo')}${project.photos.length ? ` <span class="count">${project.photos.length}</span>` : ''}`;
      status.textContent = failed ? t('uploadFailed', { n: failed }) : '';
      if (done) toast(t('photosUploaded', { n: done }));
    });
    gallery.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-del]');
      if (!btn) return;
      const pid = Number(btn.closest('figure').dataset.id);
      if (!(await confirmBox(t('confirmDeletePhoto')))) return;
      try { await api('DELETE', `/api/photos/${pid}`); project.photos = project.photos.filter((p) => p.id !== pid); drawGallery(); } catch (err) { fail(err); }
    });
  }

  // Большие фото с телефона уменьшаем до 2000 px — так быстрее и меньше места на диске
  async function shrinkImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.5 * 1024 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }

  // ---------- Вкладка «Коммерческое предложение» ----------
  const todayRu = () => { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };
  const lines = (s) => String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);

  // Надписи документа на двух языках (сам документ, не интерфейс)
  const DOC = {
    ru: {
      to: 'Кому', price: 'Стоимость', no: '№', name: 'Наименование', unit: 'Ед. изм.', qty: 'Кол-во', sum: 'Сумма, сум',
      discount: 'Скидка', itogo: 'Итого', vat: 'НДС {v}%', total: 'Итого к оплате', cur: 'сум', withVat: 'в т.ч. НДС {v}%', noVat: 'без НДС',
      terms: 'Условия', pay: 'Способы оплаты', stamp: 'М.П.', address: 'Адрес', account: 'Р/с', bank: 'Банк', mfo: 'МФО',
      inn: 'ИНН', oked: 'ОКЭД', imgSpace: 'Место для изображения',
      bankTitle: 'Банковские реквизиты', payee: 'Получатель', qrTitle: 'Оплата по QR-коду',
      executor: 'Исполнитель', phone: 'Телефон',
      unitPrice: 'Цена за ед., сум', sumNoVat: 'Сумма без НДС', vatCol: 'НДС {v}%', sumVat: 'Сумма с НДС', totalPay: 'Итого к оплате',
    },
    uz: {
      to: 'Kimga', price: 'Narxi', no: '№', name: 'Nomi', unit: 'Oʻlch. birl.', qty: 'Miqdori', sum: 'Summa, soʻm',
      discount: 'Chegirma', itogo: 'Jami', vat: 'QQS {v}%', total: 'Toʻlov uchun jami', cur: 'soʻm', withVat: 'shu jumladan QQS {v}%', noVat: 'QQSsiz',
      terms: 'Shartlar', pay: 'Toʻlov usullari', stamp: 'M.Oʻ.', address: 'Manzil', account: 'H/r', bank: 'Bank', mfo: 'MFO',
      inn: 'STIR', oked: 'IFUT', imgSpace: 'Rasm uchun joy',
      bankTitle: 'Bank rekvizitlari', payee: 'Oluvchi', qrTitle: 'QR-kod orqali toʻlov',
      executor: 'Ijrochi', phone: 'Telefon',
      unitPrice: 'Birlik narxi, soʻm', sumNoVat: 'QQSsiz summa', vatCol: 'QQS {v}%', sumVat: 'QQS bilan summa', totalPay: 'Toʻlov uchun jami',
    },
  };
  const UNIT_UZ = { 'шт': 'dona', 'м²': 'm²', 'м': 'm', 'п.м.': 'p.m.', 'лист': 'list', 'рулон': 'rulon', 'пачка': 'pachka', 'комплект': 'komplekt', 'кг': 'kg', 'л': 'l', 'час': 'soat', 'мешок': 'qop', 'бухта': 'buxta', 'заказ': 'buyurtma', 'поездка': 'qatnov', 'мин': 'daqiqa' };
  const docT = (lang, key, vars = {}) => (DOC[lang] || DOC.ru)[key].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  const docUnit = (lang, u) => (lang === 'uz' ? UNIT_UZ[u] || u : u);
  // Реквизиты компании на языке документа (узбекские поля, если заполнены)
  const companyFor = (lang) => {
    const c = state.company;
    if (lang !== 'uz') return c;
    const pick = (k) => c[k + '_uz'] || c[k];
    return { ...c, name: pick('name'), address: pick('address'), bank: pick('bank'), city: pick('city'), directorTitle: pick('directorTitle') };
  };

  // ---------- Коммерческое предложение: что фиксировано, что выбирает менеджер ----------
  // Менеджер меняет только «что изготовить», изображения и размер предоплаты (30/50/100%).
  // Номер (= номер заявки), город, дата, клиент, заголовок, стоимость (из калькуляции), условия и подпись — не меняются.
  const OFFER_FIXED = {
    ru: {
      title: 'КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ',
      greet: (to) => `Уважаемый клиент${to ? `, ${to}` : ''}!`,
      lead: (brand) => `Компания ${brand} предлагает вам следующие услуги:`,
      pay: (p) => (p >= 100 ? 'Оплата: предоплата 100%' : `Оплата: предоплата ${p}%, остаток ${100 - p}% после сдачи работ`),
      termPrefix: 'Срок изготовления: ',
      termDefault: '5–10 дней после утверждения макета',
      payText: 'Оплатить можно перечислением на расчётный счёт или по QR-коду через Click, Payme и Uzum Bank.',
      closing: 'С уважением,',
      city: 'г. Ташкент',
      director: 'Директор',
      captions: ['Макет с размерами', 'Визуализация'],
      design: 'Дизайн проекта',
      tplLabel: 'Шаблон проекта',
      visual: 'Визуализация',
    },
    uz: {
      title: 'TIJORAT TAKLIFI',
      greet: (to) => `Hurmatli mijoz${to ? `, ${to}` : ''}!`,
      lead: (brand) => `${brand} kompaniyasi sizga quyidagi xizmatlarni taklif etadi:`,
      pay: (p) => (p >= 100 ? 'Toʻlov: 100% oldindan toʻlov' : `Toʻlov: ${p}% oldindan toʻlov, qolgan ${100 - p}% ish topshirilgandan soʻng`),
      termPrefix: 'Tayyorlash muddati: ',
      termDefault: 'maket tasdiqlangandan keyin 5–10 kun',
      payText: 'Toʻlovni bank orqali hisob raqamiga oʻtkazish yoki Click, Payme va Uzum Bank orqali QR-kod bilan amalga oshirish mumkin.',
      closing: 'Hurmat bilan,',
      city: 'Toshkent sh.',
      director: 'Direktor',
      captions: ['Oʻlchamlari koʻrsatilgan maket', 'Vizualizatsiya'],
      design: 'Loyiha dizayni',
      tplLabel: 'Loyiha shabloni',
      visual: 'Vizualizatsiya',
    },
  };
  // Предоплата в КП: на выбор 50 и 100%; 30% — только у ранее сохранённых КП
  const PREPAY = [50, 100];
  const PREPAY_KNOWN = [30, 50, 100];
  const offerLang = (o) => (o && o.lang === 'uz' ? 'uz' : 'ru');
  // Неизменяемая часть подписи и оплаты (директор берётся из реквизитов компании)
  const fixedOffer = (lang) => {
    const L = lang === 'uz' ? 'uz' : 'ru', F = OFFER_FIXED[L], c = companyFor(L);
    return { payText: F.payText, signerTitle: c.directorTitle || F.director, signerName: state.company.director || '' };
  };

  // Строки стоимости из калькуляции: цена для клиента (с маржой строки; прайс — как есть)
  function offerRowsFromCalc(project) {
    const pm = Number(project.margin) || state.settings.margin;
    return (project.items || []).map((it) => {
      const k = it.source === 'price' ? 1 : (it.margin != null ? Number(it.margin) : pm);
      return { name: it.name, unit: it.unit, qty: it.qty, sum: Math.round(it.qty * it.price * k * 100) / 100 };
    });
  }
  const PRICE_UNIT = 'шт'; // единица измерения новой строки стоимости по умолчанию
  const newPriceRow = () => ({ text: '', unit: PRICE_UNIT, qty: 1, price: null, sum: null });
  const numOrNull = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  // Колонки строк стоимости, которые можно включать и выключать (все включены по умолчанию)
  const PRICE_COLS = ['showUnit', 'showQty', 'showPrice'];
  const priceSpan = (o) => 1 + PRICE_COLS.filter((k) => o[k]).length;
  // Строки раздела «Стоимость»: текст + необязательная сумма (старые КП — из текста priceText)
  const priceRowsOf = (s) => {
    const src = Array.isArray(s.priceRows) ? s.priceRows : lines(s.priceText).map((text) => ({ text, sum: null }));
    const rows = src.map((x) => ({ text: String((x && x.text) ?? ''), unit: String((x && x.unit) || PRICE_UNIT), qty: x && x.qty !== undefined ? numOrNull(x.qty) : 1, price: numOrNull(x && x.price), sum: numOrNull(x && x.sum), ...(x && x.mat ? { mat: String(x.mat) } : {}) }));
    return rows.length ? rows : [newPriceRow()];
  };
  // Суммы строк должны совпадать с «Итого» калькуляции (без НДС); если сумм нет — проверять нечего
  const round2 = (n) => Math.round(n * 100) / 100;
  const priceCheck = (o) => {
    const withSum = (o.priceRows || []).filter((x) => x.sum != null);
    const entered = round2(withSum.reduce((s, x) => s + x.sum, 0));
    const target = round2(offerTotals(o).sum);
    return { any: withSum.length > 0, entered, target, ok: !withSum.length || entered === target };
  };
  // Собирает КП для показа: выбор менеджера (saved) + неизменяемые части.
  // ctx — данные заявки или проекта: items, margin, vat_on, regNo, to (клиент), name (услуга).
  function buildOffer(saved, ctx) {
    const s = saved && typeof saved === 'object' ? saved : {};
    const L = offerLang(s), F = OFFER_FIXED[L], c = companyFor(L), brand = c.brand || 'LevelPrint';
    const prepay = PREPAY_KNOWN.includes(Number(s.prepay)) ? Number(s.prepay) : 50;
    const term = String(s.term ?? '').trim();
    const to = String(ctx.to || s.to || '').trim();
    const what = String(s.what != null ? s.what : (ctx.name || '')).trim();
    const tr = (s.rowTr && s.rowTr[L]) || {};
    const rows = offerRowsFromCalc(ctx).map((r) => ({ ...r, name: L === 'ru' ? r.name : (tr[r.name] || r.name) }));
    // Услуги — список: каждая строка поля «what» становится пунктом под вступлением
    const intro = [F.greet(to), F.lead(brand)].join(' ');
    return {
      lang: L, what, prepay, to, term,
      tplName: String(s.tplName ?? ''), // «Шаблон проекта» возле номера КП
      // Раздел «Стоимость»: текст вводит менеджер; сумма — из калькуляции, не меняется
      priceRows: priceRowsOf(s),
      showUnit: s.showUnit !== false, // колонки «Ед. изм.», «Кол-во», «Цена» в КП (включены по умолчанию)
      showQty: s.showQty !== false,
      showPrice: s.showPrice !== false,
      regNo: String(ctx.regNo || s.regNo || ''),
      date: s.date || todayRu(),
      city: c.city || F.city,
      title: F.title,
      intro,
      bullets: what,
      conditions: [F.pay(prepay), F.termPrefix + (term || F.termDefault)].join('\n'),
      closing: F.closing,
      images: (Array.isArray(s.images) ? s.images : []).filter((im) => im && im.photo_id),
      rows, vat: ctx.vat_on !== 0, discount: ctx.discount_on ? Number(ctx.discount) || 0 : 0,
      signerName: state.company.director || '',
      // Исполнитель и телефон: вводит менеджер; по умолчанию — из реквизитов компании
      executor: ctx.executor != null ? String(ctx.executor) : s.executor != null ? String(s.executor) : (state.company.executor || ''),
      // Телефон исполнителя вводится вручную; пока пусто — телефон менеджера из профиля
      executorPhone: s.executorPhone != null && String(s.executorPhone).trim() ? String(s.executorPhone) : ctx.executorPhone != null ? String(ctx.executorPhone) : (state.company.executorPhone || ''),
      fitOne: s.fitOne !== false,
      rowTr: s.rowTr || {}, byLang: s.byLang || {},
    };
  }
  // Сохраняется только выбор менеджера; номер, клиент и дата фиксируются при первом сохранении
  const offerToSave = (o) => ({ lang: o.lang, what: o.what, tplName: o.tplName || '', priceRows: o.priceRows || [], showUnit: o.showUnit !== false, showQty: o.showQty !== false, showPrice: o.showPrice !== false, prepay: o.prepay, term: o.term || '', executor: o.executor, executorPhone: o.executorPhone, images: o.images, fitOne: o.fitOne,
    regNo: o.regNo, to: o.to, date: o.date, rowTr: o.rowTr || {}, byLang: o.byLang || {} });
  const rowPrice = (r) => (Number(r.qty) ? Math.round((Number(r.sum) || 0) / Number(r.qty) * 100) / 100 : 0);
  const offerTotals = (o) => {
    const sum = (o.rows || []).reduce((s, r) => s + (Number(r.sum) || 0), 0);
    const vat = o.vat ? sum * state.settings.vat / 100 : 0;
    const discount = Math.min(o.discount || 0, sum + vat);
    return { sum, vat, discount, total: sum + vat - discount };
  };

  // Документ КП (то, что видит клиент и что печатается)
  // Адрес изображений КП (у заявки — свои изображения)
  // Номер изображения — только число: в КП нельзя подложить HTML через photo_id
  const photoNo = (id) => Math.max(0, parseInt(id, 10) || 0);
  let offerPhotoUrl = (id) => `/api/photos/${photoNo(id)}`;
  // Текст позиции: каждая строка отдельно, пустые строки — небольшой отступ, а не целая строка
  const offerLines = (text) => { let gap = false; return text.split('\n').map((l) => { if (!l.trim()) { gap = true; return ''; } const h = `<div class="of-ln${gap ? ' of-gap' : ''}">${esc(l.trim())}</div>`; gap = false; return h; }).join(''); };
  function offerSheetHtml(o) {
    // Колонка цены, где не заполнено ни одной цены, в документ не выводится — место отдаётся названию
    const showPrice = o.showPrice && (o.priceRows || []).some((x) => x.price != null);
    const cols = priceSpan({ ...o, showPrice });
    const L = o.lang === 'uz' ? 'uz' : 'ru', d = (k, v) => docT(L, k, v);
    const c = companyFor(L), fx = fixedOffer(L);
    const tot = offerTotals(o);
    const v = fmt(state.settings.vat);
    const span = cols > 1 ? ` colspan="${cols}"` : ''; // итоговые строки — под названием и включёнными колонками
    const req = [
      [c.name, c.address && `${d('address')}: ${c.address}`].filter(Boolean).join(' · '),
      [c.account && `${d('account')}: ${c.account}`, c.bank && `${d('bank')}: ${c.bank}`, c.mfo && `${d('mfo')}: ${c.mfo}`].filter(Boolean).join(' · '),
      [c.inn && `${d('inn')}: ${c.inn}`, c.oked && `${d('oked')}: ${c.oked}`, c.phone, c.site].filter(Boolean).join(' · '),
    ].filter(Boolean);
    // В документ попадают только загруженные изображения; пустые места не показываются
    const shown = (o.images || []).filter((im) => im.photo_id && !im.hidden);
    const imgs = shown.map((im) => `
      <figure class="of-img"><img src="${esc(offerPhotoUrl(im.photo_id))}" alt=""></figure>`).join('');
    return `
      <article class="offer-sheet" lang="${L}">
        <header class="of-head"><img src="/offer-logo.png" alt="LevelPrint by Sports Unlimited"></header>
        <div class="of-req">${req.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
        <div class="of-meta">
          <div class="of-meta-left">${o.regNo ? `<div class="of-regno">${esc(OFFER_FIXED[L].tplLabel)} № ${esc(o.regNo)}</div>` : ''}<div>${esc([o.city, o.date].filter(Boolean).join(', '))}</div></div>
          <div class="of-meta-right"><b>${d('to')}:</b> <span class="of-to">${esc(o.to) || '&nbsp;'}</span></div>
        </div>
        <h1 class="of-title">${esc(o.title)}</h1>
        ${o.intro ? `<p class="of-intro">${esc(o.intro)}</p>` : ''}
        ${lines(o.bullets).length ? `<ul class="of-list">${lines(o.bullets).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        ${shown.length ? `<h2 class="of-h2">${esc(OFFER_FIXED[L].design)}</h2>
        <div class="of-imgs of-n-${Math.min(shown.length, 6)}">${imgs}</div>
        <p class="of-visual">${esc(OFFER_FIXED[L].visual)}</p>` : ''}
        <h2 class="of-h2">${d('price')}</h2>
        <table class="of-table of-total ${cols > 1 ? 'cols' : ''}">
          <tbody>
            ${cols > 1 ? `<tr class="of-phead"><th>${d('name')}</th>${o.showUnit ? `<th class="c-unit">${d('unit')}</th>` : ''}${o.showQty ? `<th class="c-qty">${d('qty')}</th>` : ''}${showPrice ? `<th class="c-money">${d('unitPrice').replace(' ', '&nbsp;')}</th>` : ''}<th class="c-money">${d('sum')}</th></tr>` : ''}
            ${(o.priceRows || []).filter((x) => x.text.trim() || x.sum != null).map((x, i) => `<tr class="of-prow"><td>${offerLines(`${i + 1}. ${x.text.trim()}`)}</td>${o.showUnit ? `<td class="c-unit">${esc(docUnit(L, x.unit))}</td>` : ''}${o.showQty ? `<td class="num c-qty">${x.qty != null ? fmt(x.qty) : ''}</td>` : ''}${showPrice ? `<td class="num c-money">${x.price != null ? fmt(x.price) : ''}</td>` : ''}<td class="num c-money">${x.sum != null ? `${fmt(x.sum)} ${d('cur')}` : ''}</td></tr>`).join('')}
            ${o.vat || tot.discount ? `<tr class="of-sum"><td${span}>${d('itogo')}</td><td class="num">${fmt(tot.sum)} ${d('cur')}</td></tr>` : ''}
            ${tot.discount ? `<tr class="of-sum of-disc"><td${span}>${d('discount')}</td><td class="num">−${fmt(tot.discount)} ${d('cur')}</td></tr>` : ''}
            ${o.vat ? `<tr class="of-sum"><td${span}>${d('vatCol', { v })}</td><td class="num">${fmt(tot.vat)} ${d('cur')}</td></tr>` : ''}
            <tr class="of-grand"><td${span}><b>${d('totalPay')}</b>${o.vat ? ` <span class="of-note">(${d('withVat', { v })})</span>` : ` <span class="of-note">(${d('noVat')})</span>`}</td>
              <td class="num"><b>${fmt(tot.total)} ${d('cur')}</b></td></tr>
          </tbody>
        </table>
        ${lines(o.conditions).length ? `<h2 class="of-h2">${d('terms')}</h2><ul class="of-list">${lines(o.conditions).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        <section class="of-paysec">
          <h2 class="of-h2">${d('pay')}</h2>
          <p class="of-intro">${esc(fx.payText)}</p>
          <div class="of-pay-grid">
            <div class="of-bank">
              <div class="of-pay-sub">${d('bankTitle')}</div>
              <table>
                ${[['payee', c.legalName || c.name], ['address', c.address], ['account', c.account], ['bank', c.bank], ['mfo', c.mfo], ['inn', c.inn], ['oked', c.oked]]
                  .filter(([, v]) => v).map(([k, v]) => `<tr><th>${d(k)}</th><td>${esc(v)}</td></tr>`).join('')}
              </table>
            </div>
            <div class="of-qr">
              <div class="of-pay-sub">${d('qrTitle')}</div>
              <div class="of-pay">
                <figure><img src="/payments/qr-click.png" alt="Click QR"><figcaption><img class="pay-logo" src="/payments/logo-click.png" alt="Click"></figcaption></figure>
                <figure><img src="/payments/qr-payme.png" alt="Payme QR"><figcaption><img class="pay-logo" src="/payments/logo-payme.png" alt="Payme"></figcaption></figure>
                <figure><img src="/payments/qr-uzum.png" alt="Uzum Bank QR"><figcaption><img class="pay-logo" src="/payments/logo-uzum-kp.png" alt="Uzum Bank"></figcaption></figure>
              </div>
            </div>
          </div>
        </section>
        <div class="of-sign">
          <div>${esc(o.closing)}</div>
          <div class="of-sign-row of-sign-line"><span>${esc([fx.signerTitle, c.name].filter(Boolean).join(' '))}</span><span class="of-sign-fill" aria-hidden="true"></span><span>${esc(fx.signerName)}</span></div>
          ${o.executor || o.executorPhone ? `<div class="of-exec">${o.executor ? `<div>${d('executor')}: ${esc(o.executor)}</div>` : ''}${o.executorPhone ? `<div>${d('phone')}: ${esc(o.executorPhone)}</div>` : ''}</div>` : ''}
        </div>
      </article>`;
  }

  // Библиотеки для PDF подгружаются только при первом нажатии (лежат в /vendor, интернет не нужен)
  const loadScript = (src) => new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('load ' + src));
    document.head.appendChild(s);
  });
  const waitImages = (el) => Promise.all([...el.querySelectorAll('img')].map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; }))));
  // html2canvas не знает object-fit: contain и растягивает фото на всю рамку. Перед съёмкой пустое место вокруг фото
  // превращается в отступы — рамка та же, пропорции настоящие
  function keepProportions(sheet) {
    const list = [...sheet.querySelectorAll('img')].filter((im) => im.naturalWidth && im.naturalHeight).map((im) => {
      const c = getComputedStyle(im), n = (k) => parseFloat(c[k]) || 0;
      return c.objectFit !== 'contain' ? null : { im, w: im.offsetWidth, h: im.offsetHeight, p: ['Top', 'Right', 'Bottom', 'Left'].map((x) => n('padding' + x)), b: ['Top', 'Right', 'Bottom', 'Left'].map((x) => n(`border${x}Width`)) };
    }).filter(Boolean);
    for (const { im, w, h, p, b } of list) {
      const cw = w - p[1] - p[3] - b[1] - b[3], ch = h - p[0] - p[2] - b[0] - b[2];
      if (!(cw > 0 && ch > 0)) continue;
      const k = Math.min(cw / im.naturalWidth, ch / im.naturalHeight), dx = (cw - im.naturalWidth * k) / 2, dy = (ch - im.naturalHeight * k) / 2;
      Object.assign(im.style, { boxSizing: 'border-box', width: `${w}px`, height: `${h}px`, maxWidth: 'none', maxHeight: 'none', objectFit: 'fill',
        padding: `${p[0] + dy}px ${p[1] + dx}px ${p[2] + dy}px ${p[3] + dx}px` });
    }
  }
  // Раскладка КП по листам A4. Масштаб k: лист шириной 210·k мм сжимается (k > 1) или увеличивается (k < 1) до A4,
  // то есть чем меньше k, тем крупнее шрифт. Мало текста — шрифт крупнее; много — не мельче OF_K.max, дальше — следующий лист
  const OF_K = { min: 0.88, soft: 1.2, max: 1.3, pages: [0.95, 1, 1.06, 1.12] };
  const OF_H = 296.5; // мм, чуть меньше 297 — запас на округление
  function layoutOffer(sheet, fitOne) {
    // Пропорции логотипа известны сразу — копии листа не ждут загрузки картинки
    const logo = sheet.querySelector('.of-head img');
    if (logo?.naturalHeight) logo.style.aspectRatio = `${logo.naturalWidth} / ${logo.naturalHeight}`;
    const imgs = sheet.querySelector('.of-imgs');
    const imgH = imgs ? parseFloat(getComputedStyle(imgs).getPropertyValue('--of-h')) || 0 : 0;
    const setImg = (x) => { if (imgH) imgs.style.setProperty('--of-h', `${Math.max(imgH * x, Math.min(imgH, 30)).toFixed(1)}mm`); };
    sheet.style.minHeight = '0';
    const fits = (k) => { sheet.style.width = `${210 * k}mm`; return sheet.scrollHeight / sheet.offsetWidth <= OF_H / 210; };
    // Наименьший k от lo до hi, при котором всё помещается (hi уже подходит)
    const smallest = (lo, hi) => { if (fits(lo)) return lo; for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; } return hi; };
    let k = 0;
    if (fits(1)) k = smallest(OF_K.min, 1);
    else if (fitOne) {
      // Сначала уменьшаем изображение и отступы и только потом — немного шрифт
      sheet.classList.add('of-tight');
      for (const x of imgH ? [1, 0.85, 0.7] : [1]) { setImg(x); if (fits(1)) { k = 1; break; } }
      if (!k && fits(OF_K.soft)) k = smallest(1, OF_K.soft);
      if (!k) { setImg(0.55); if (fits(OF_K.max)) k = smallest(1, OF_K.max); }
      if (!k) { setImg(1); sheet.classList.remove('of-tight'); }
    }
    const size = (el, kk) => { Object.assign(el.style, { width: `${210 * kk}mm`, minHeight: '0', height: `${OF_H * kk}mm`, overflow: 'hidden' }); el.dataset.k = kk; };
    if (k) { size(sheet, k); return [sheet]; }
    // Много текста: самый крупный шрифт из тех, при которых листов меньше всего
    const box = sheet.parentNode, src = sheet.cloneNode(true);
    let best = null;
    for (const kk of OF_K.pages) {
      const copy = src.cloneNode(true); box.insertBefore(copy, sheet);
      const pages = splitOffer(copy, kk, size);
      if (!best || pages.length < best.length) { best?.forEach((p) => p.remove()); best = pages; } else pages.forEach((p) => p.remove());
    }
    sheet.remove();
    return best;
  }
  // Несколько листов: заголовок не отрывается от своего блока, позиция таблицы не режется посередине,
  // шапка таблицы повторяется, итоги, оплата и подпись не разрываются
  function splitOffer(sheet, k, size) {
    const pages = [], blocks = [...sheet.children], box = sheet.parentNode;
    sheet.style.width = `${210 * k}mm`;
    // Ширина столбцов — одна и та же на всех листах
    const first = sheet.querySelector('.of-total tr'), cw = first ? [...first.children].map((c) => c.getBoundingClientRect().width) : [], cwAll = cw.reduce((s, x) => s + x, 0);
    let page = null;
    const newPage = () => {
      page = sheet.cloneNode(false); size(page, k); page.classList.add('of-page');
      if (pages.length) page.style.paddingTop = `${12 * k}mm`;
      box.insertBefore(page, sheet); pages.push(page);
    };
    const mm = () => page.offsetHeight / OF_H;
    const over = () => { const last = page.lastElementChild; return !!last && last.getBoundingClientRect().bottom - page.getBoundingClientRect().top > page.offsetHeight - 13 * mm(); };
    // Блок целиком: не помещается — на следующий лист
    const put = (els) => {
      page.append(...els);
      if (over() && page.children.length > els.length) { newPage(); page.append(...els); }
    };
    const putTable = (h2, table) => {
      const rows = [...table.querySelectorAll('tr')], head = rows.filter((r) => r.classList.contains('of-phead'));
      const items = rows.filter((r) => r.classList.contains('of-prow')), sums = rows.filter((r) => !head.includes(r) && !items.includes(r));
      let tb = null, count = 0;
      const open = (withHead = true) => {
        const tab = table.cloneNode(false); tb = document.createElement('tbody');
        const cg = document.createElement('colgroup');
        for (const w of cw) { const c = document.createElement('col'); c.style.width = `${w / cwAll * 100}%`; cg.append(c); }
        tab.style.tableLayout = 'fixed'; tab.append(cg, tb);
        if (withHead) tb.append(...head.map((r) => r.cloneNode(true)));
        page.append(tab); count = 0;
      };
      page.append(h2); open();
      // Название, шапка и начало первой позиции — вместе
      const next = (withHead) => { if (!count) { const tab = tb.parentNode; tab.remove(); if (h2.parentNode === page && page.lastElementChild === h2) { newPage(); page.append(h2); } else newPage(); } else newPage(); open(withHead); };
      for (let row of items) {
        for (;;) {
          tb.append(row);
          if (!over()) { count++; break; }
          row.remove();
          const fresh = pages.length > 1 && !count && page.children.length <= 2;
          if (!fresh) {
            // Помещается ли позиция целиком на чистый лист — тогда просто переносим
            next();
            continue;
          }
          // Позиция длиннее целого листа: делим её текст по словам
          const rest = row.cloneNode(true); [...rest.children].slice(1).forEach((td) => { td.textContent = ''; });
          const words = [...row.children[0].querySelectorAll('.of-ln')].flatMap((ln, i) => ln.textContent.split(/(?<=\s)/).map((w, j) => ({ w, ln: i, gap: ln.classList.contains('of-gap') && !j })));
          const fill = (tr, list) => {
            const td = tr.children[0]; td.textContent = ''; let cur = null, no = -1;
            for (const x of list) { if (x.ln !== no) { cur = document.createElement('div'); cur.className = `of-ln${x.gap ? ' of-gap' : ''}`; td.append(cur); no = x.ln; } cur.append(x.w); }
          };
          tb.append(row);
          let lo = 1, hi = words.length;
          while (lo < hi) { const m = Math.ceil((lo + hi) / 2); fill(row, words.slice(0, m)); if (over()) hi = m - 1; else lo = m; }
          fill(row, words.slice(0, lo)); count++;
          if (lo >= words.length) break;
          fill(rest, words.slice(lo)); row = rest; next();
        }
      }
      tb.append(...sums);
      if (over()) {
        // Итоги не остаются одни: с ними переходит последняя позиция
        sums.forEach((r) => r.remove());
        const last = count > 1 ? tb.lastElementChild : null;
        next(!!last); tb.append(...(last ? [last] : []), ...sums);
        if (last && over()) { last.remove(); pages[pages.length - 2].querySelector('.of-total tbody').append(last); tb.querySelector('.of-phead')?.remove(); }
      }
    };
    newPage();
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i], group = [b];
      if (b.matches('.of-h2') && blocks[i + 1]?.matches('.of-total')) { putTable(b, blocks[++i]); continue; }
      if (b.matches('.of-h2')) { group.push(blocks[++i]); if (blocks[i + 1]?.matches('.of-visual')) group.push(blocks[++i]); }
      if (b.matches('.of-paysec') && blocks[i + 1]) group.push(blocks[++i]);
      put(group.filter(Boolean));
    }
    sheet.remove();
    pages.forEach((p, i) => { const n = document.createElement('div'); n.className = 'of-pageno'; n.textContent = `${i + 1} / ${pages.length}`; p.append(n); });
    return pages;
  }
  // «Документ» на экране — те же листы, что и в PDF
  async function showOffer(area, o) {
    area.innerHTML = `<div class="offer-wrap">${offerSheetHtml(o)}</div>`;
    const sheet = area.querySelector('.offer-sheet');
    await waitImages(sheet);
    if (!sheet.isConnected) return;
    const pages = layoutOffer(sheet, o.fitOne !== false);
    pages.forEach((p) => { p.style.zoom = 1 / Number(p.dataset.k); });
    if (pages.length > 1 && o.fitOne !== false) area.insertAdjacentHTML('afterbegin', `<p class="muted small no-print">${t('ofPagesNote', { n: pages.length })}</p>`);
  }

  async function offerPdfBlob(o) {
    await Promise.all([loadScript('/vendor/jspdf.umd.min.js'), loadScript('/vendor/html2canvas.min.js')]);
    // Листы раскладываются вне экрана в натуральном размере, каждый рисуется отдельно
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:auto;background:#fff;';
    holder.innerHTML = offerSheetHtml(o);
    document.body.appendChild(holder);
    try {
      const sheet = holder.querySelector('.offer-sheet');
      Object.assign(sheet.style, { boxShadow: 'none', margin: '0' });
      await waitImages(sheet);
      const pages = layoutOffer(sheet, o.fitOne !== false);
      await waitImages(holder);
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
      for (const [i, page] of pages.entries()) {
        keepProportions(page);
        const w = page.offsetWidth, h = page.offsetHeight;
        // iPhone рисует холст не больше ~16,7 млн точек — иначе PDF пустой или не создаётся
        const canvas = await window.html2canvas(page, {
          scale: Math.min(2.5, Math.sqrt(14e6 / Math.max(1, w * h))), backgroundColor: '#ffffff', useCORS: true, logging: false,
          width: w, height: h, windowWidth: w + 40, scrollX: 0, scrollY: 0,
        });
        if (i) pdf.addPage();
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
        canvas.width = canvas.height = 0; // сразу освобождаем память телефона
      }
      return pdf.output('blob');
    } finally { holder.remove(); }
  }
  // Картинка: на телефоне открываем меню «Поделиться» (там «Сохранить изображение» в Фото),
  // иначе (или если меню недоступно) — обычное скачивание файла
  const isPhone = () => window.matchMedia('(max-width: 800px), (pointer: coarse)').matches;
  // Имя файла латиницей: телефоны теряют кириллическое имя — файл приходит как «download» без .pdf и не открывается
  const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
  const latinName = (name) => name.replace(/[\u0400-\u04ff]/g, (ch) => { const l = TRANSLIT[ch.toLowerCase()] ?? ''; return ch === ch.toLowerCase() ? l : l.charAt(0).toUpperCase() + l.slice(1); })
    .replace(/[^\w.\-]+/g, '-').replace(/-{2,}/g, '-');
  // Сохранить готовый файл. Вызывать прямо по нажатию: на телефоне — меню «Поделиться» («Сохранить в Файлы» / «Фото»),
  // если его нет — файл отдаёт сервер обычной ссылкой (работает в Safari и во встроенных браузерах Telegram),
  // на компьютере — обычное скачивание
  async function saveFile(blob, name, title) {
    name = latinName(name);
    if (isPhone()) {
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title }); return 'shared'; }
        catch (err) { if (err && err.name === 'AbortError') return 'cancel'; }
      }
      try {
        const r = await fetch('/api/tmp-file', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type, 'X-File-Name': encodeURIComponent(name) }, body: blob });
        const j = await r.json();
        if (r.ok && j.url) { location.assign(j.url); return 'link'; }
      } catch {}
    }
    downloadBlob(blob, name);
    return 'download';
  }
  // Кнопка «Сохранить»: файл готовится несколько секунд, а iPhone открывает «Поделиться» только сразу после нажатия.
  // Поэтому на телефоне — два нажатия: «Сохранить» (готовим) → «Готово — нажмите, чтобы сохранить» (сохраняем)
  function bindSaveButton(btn, make, doneKey) {
    const label = btn.textContent;
    let ready = null;
    const reset = () => { ready = null; btn.textContent = label; btn.classList.remove('save-ready'); };
    btn.addEventListener('click', async () => {
      if (ready && Date.now() - ready.at < 5 * 60 * 1000) {
        const r = await saveFile(ready.blob, ready.name, ready.title);
        if (r !== 'cancel') { reset(); toast(t(doneKey)); }
        return;
      }
      btn.disabled = true; btn.textContent = t('ofPdfMaking');
      try {
        const f = await make();
        if (!f) { reset(); return; }
        if (isPhone()) { ready = { ...f, at: Date.now() }; btn.textContent = t('fileReadyTap'); btn.classList.add('save-ready'); toast(t('fileReadyTap')); }
        else { reset(); await saveFile(f.blob, f.name, f.title); toast(t(doneKey)); }
      } catch (err) { console.error(err); reset(); toast(t('ofPdfFailed'), true); }
      finally { btn.disabled = false; }
    });
    return reset;
  }
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  // cfg: куда сохранять КП и изображения (КП готовится в заявке)
  function tabOffer(project, body, cfg) {
    offerPhotoUrl = (id) => cfg.photoUrl(photoNo(id));
    let saved = {};
    try { saved = project.offer ? JSON.parse(project.offer) || {} : {}; } catch {}
    if (!saved.lang) saved.lang = state.lang === 'uz' ? 'uz' : 'ru';
    // Данные заявки: номер, клиент, услуга и калькуляция (стоимость в КП — всегда из неё)
    const ctx = () => ({ items: project.items, margin: project.margin, vat_on: project.vat_on, discount_on: project.discount_on, discount: project.discount, regNo: project.number, to: project.client_name, name: project.name, executor: project.executor, executorPhone: project.executorPhone });
    let o = buildOffer(saved, ctx());
    const rebuild = () => { o = buildOffer(offerToSave(o), ctx()); };
    let view = 'edit', saveTimer = null, pdfReset = () => {};
    body.innerHTML = `
      <div class="offer-bar no-print">
        <div class="segment" style="margin:0">
          <button data-view="edit" class="on">${t('offerEditor')}</button>
          <button data-view="doc">${t('offerDocument')}</button>
        </div>
        <div class="segment doc-lang" style="margin:0" role="group" aria-label="${esc(t('ofDocLang'))}">
          <span class="muted small" style="padding:0 6px">${t('ofDocLang')}:</span>
          <button data-lang-doc="ru">Рус</button>
          <button data-lang-doc="uz">Oʻzb</button>
        </div>
        <span class="muted small" id="of-status"></span>
        ${cfg.sentHtml ? cfg.sentHtml : ''}
        <div class="of-actions">
          <label class="check" title="${esc(t('ofFitHint'))}"><input type="checkbox" id="of-fit"> ${t('ofFitOne')}</label>
          <button class="primary" id="of-pdf">${t('ofSavePdf')}</button>
        </div>
      </div>
      <div id="of-body"></div>`;
    const status = body.querySelector('#of-status'), area = body.querySelector('#of-body');
    body.querySelector('#of-sent')?.addEventListener('click', async (e) => {
      { const pc = priceCheck(o); if (!pc.ok) { toast(t('ofPriceDiff', { s: money(pc.entered), total: money(pc.target), d: money(round2(pc.target - pc.entered)) }), true); return; } }
      e.currentTarget.disabled = true;
      try { await save(); await cfg.markSent(); toast(t('offerSentSaved')); route(); }
      catch (err) { e.currentTarget.disabled = false; fail(err); }
    });
    const save = async () => {
      clearTimeout(saveTimer); saveTimer = null;
      status.textContent = t('saving');
      try {
        const data = offerToSave(o);
        await cfg.saveOffer(data);
        project.offer = JSON.stringify(data);
        status.textContent = t('savedAt', { time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) });
      } catch (err) { status.textContent = ''; fail(err); }
    };
    const saveSoon = () => { pdfReset(); status.textContent = t('unsaved'); clearTimeout(saveTimer); saveTimer = setTimeout(save, 700); };
    // Номер, клиент и дата фиксируются при первом открытии КП
    // (у закрытой отказом заявки КП только просматривается — сервер не даст его сохранить)
    if (!cfg.closed && (!project.offer || !saved.date || !saved.regNo)) saveSoon();

    // Материалы заказа с количеством — строками «Стоимости», по кнопке. Повторное нажатие обновляет количество и добавляет новые;
    // строку, которую менеджер изменил сам (название или количество), кнопка не трогает
    const addMats = () => {
      const before = JSON.stringify(o.priceRows), list = offerMats(cfg.orderMats, o.lang);
      for (const x of o.priceRows) {
        const m = x.mat && list.find((y) => y.key === x.mat);
        if (m) { x.text = m.text; x.qty = m.qty; }
      }
      const fresh = list.filter((m) => !o.priceRows.some((x) => x.mat === m.key || x.text.trim() === m.text));
      if (fresh.length) o.priceRows = [...o.priceRows.filter((x) => x.text.trim() || x.sum != null || x.price != null), ...fresh.map((m) => ({ text: m.text, unit: PRICE_UNIT, qty: m.qty, price: null, sum: null, mat: m.key }))].slice(0, 50);
      return JSON.stringify(o.priceRows) !== before;
    };

    // Смена языка документа: «что изготовить», подписи к изображениям и названия позиций переводятся через Google.
    // Для каждого языка запоминается своя версия — если текст не меняли, при возврате вернётся прежний вариант.
    let switching = false;
    const setDocLang = async (lang) => {
      const from = o.lang;
      if (from === lang || switching) return;
      switching = true;
      if (saveTimer) await save();
      const cur = { what: o.what, prices: o.priceRows.map((x) => x.text), term: o.term || '', caps: o.images.map((im) => im.caption || '') };
      const cached = (o.byLang || {})[lang];
      let next = null;
      if (cached && cached.from === from && JSON.stringify(cached.src) === JSON.stringify(cur)) next = { what: cached.what, prices: cached.prices || cur.prices, term: cached.term || '', caps: cached.caps };
      const defFrom = OFFER_FIXED[from].captions, defTo = OFFER_FIXED[lang].captions;
      const need = [];
      if (!next) {
        next = { what: cur.what, prices: [...cur.prices], term: cur.term, caps: cur.caps.map((c) => { const i = defFrom.indexOf(c); return i >= 0 ? defTo[i] : c; }) };
        if (cur.what) need.push(['what', cur.what]);
        if (cur.term) need.push(['term', cur.term]);
        const own = cfg.orderMats ? new Map(offerMats(cfg.orderMats, lang).map((m) => [m.key, m.text])) : new Map();
        cur.prices.forEach((p, i) => {
          const mat = own.get(o.priceRows[i].mat);
          if (mat) next.prices[i] = mat;
          else if (p.trim()) need.push(['price' + i, p]);
        });
        cur.caps.forEach((c, i) => { if (c && defFrom.indexOf(c) < 0) need.push(['cap' + i, c]); });
      }
      // Названия позиций из калькуляции — перевод хранится отдельно (сама калькуляция не меняется)
      const rowTr = { ...(o.rowTr || {}) };
      if (lang === 'uz') {
        const map = { ...(rowTr.uz || {}) };
        offerRowsFromCalc(ctx()).forEach((r) => { if (r.name && !map[r.name]) need.push(['row:' + r.name, r.name]); });
        rowTr.uz = map;
      }
      if (need.length) {
        status.textContent = t('ofTranslating');
        try {
          const ru2 = need.map(([, v]) => v);
          const { texts } = await api('POST', '/api/translate', { from: lang === 'uz' ? 'ru' : 'uz', to: lang, texts: ru2 });
          need.forEach(([k], i) => {
            if (k === 'what') next.what = texts[i];
            else if (k === 'term') next.term = texts[i];
            else if (k.startsWith('price')) next.prices[Number(k.slice(5))] = texts[i];
            else if (k.startsWith('cap')) next.caps[Number(k.slice(3))] = texts[i];
            else rowTr.uz[k.slice(4)] = texts[i];
          });
        } catch (err) { switching = false; status.textContent = ''; toast(t('ofTranslateFailed'), true); return; }
      }
      o.byLang = { ...(o.byLang || {}), [lang]: { ...next, from, src: cur }, [from]: { ...cur, from: lang, src: next } };
      o.rowTr = rowTr;
      o.what = next.what;
      o.term = next.term || '';
      o.priceRows.forEach((x, i) => { x.text = next.prices[i] ?? x.text; });
      o.images.forEach((im, i) => { im.caption = next.caps[i] ?? im.caption; });
      o.lang = lang;
      rebuild();
      switching = false;
      draw(); save();
      if (need.length) toast(t('ofTranslated', { n: need.length }));
    };
    body.querySelectorAll('[data-lang-doc]').forEach((b) => b.addEventListener('click', () => setDocLang(b.dataset.langDoc)));

    const section = (title, inner, hint = '') => `<section class="card of-sec"><h2>${title}</h2>${hint ? `<p class="muted small" style="margin:-8px 0 12px">${hint}</p>` : ''}${inner}</section>`;
    const stat = (label, value, wide = false) => `<div class="${wide ? 'wide' : ''}"><span class="label">${label}</span><div class="static fixed">${esc(value) || '—'}</div></div>`;

    const drawEditor = () => {
      const L = o.lang, F = OFFER_FIXED[L], c = companyFor(L), d = (k, v) => docT(L, k, v), brand = c.brand || 'LevelPrint';
      const tt = offerTotals(o);
      area.innerHTML = `
        ${section(t('ofSecHeader'), `
          <div class="of-req-preview">
            <img src="/offer-logo.png" alt="LevelPrint by Sports Unlimited"><div>
            <b>${esc(c.name)}</b><br>${esc(c.address)}<br>${d('account')}: ${esc(c.account)} · ${esc(c.bank)} · ${d('mfo')}: ${esc(c.mfo)}<br>${d('inn')}: ${esc(c.inn)} · ${d('oked')}: ${esc(c.oked)}</div>
          </div>`, has('admin') ? t('ofHeaderHintAdmin') : t('ofHeaderHint'))}
        ${section(t('ofSecTo'), `<div class="form-grid">${stat(t('ofRegNo'), '№ ' + o.regNo)}${stat(t('ofCity'), o.city)}${stat(t('ofDate'), o.date)}${stat(t('ofTo'), o.to)}</div>`, t('ofLockedHint'))}
        ${section(t('ofSecText'), `<div class="form-grid">
          ${stat(t('ofTitle'), F.title, true)}
          <div class="wide"><label for="of-what">${t('ofWhat')}</label>
            <div class="of-what-pre">${esc(F.greet(o.to))} ${esc(F.lead(brand))}</div>
            <textarea id="of-what" rows="5" maxlength="2000" placeholder="${esc(t('ofWhatPh'))}">${esc(o.what)}</textarea></div></div>`)}
        ${section(t('ofSecImages'), `<div class="of-photos" id="of-slots"></div>
          ${cfg.designConfirm ? `<div class="of-confirm"><p class="muted small">${cfg.designConfirm.at ? t('ofConfirmedAt', { d: when(cfg.designConfirm.at) }) : t('ofConfirmHint')}</p>
            <button type="button" class="primary" id="of-confirm" disabled>${t('ofConfirmSend')}</button></div>` : ''}
          ${cfg.canUpload !== false && (isAdmin() || cfg.canUpload) ? `<label class="upload-btn" style="margin-top:10px"><input type="file" id="of-up" accept="image/*" multiple hidden>${t('ofUploadPhotos')}</label>` : ''}`, t(cfg.canUpload === false ? 'ofImagesHintSales' : isAdmin() ? 'ofImagesHint' : cfg.canUpload ? 'ofImagesHintOwn' : 'ofImagesHintSales'))}
        ${section(t('ofSecPrice'), `
          <div class="of-col-toggles"><span class="muted">${t('ofShowCols')}</span>
            ${[['showUnit', 'unit'], ['showQty', 'colQty'], ['showPrice', 'ofUnitPrice']].map(([k, label]) => `<label class="check"><input type="checkbox" data-col="${k}" ${o[k] ? 'checked' : ''}> ${t(label)}</label>`).join('')}</div>
          <div class="of-prices" id="of-prices"></div>
          <button type="button" class="ghost" id="of-price-add" style="margin-top:8px">+ ${t('ofPriceAdd')}</button>
          ${cfg.orderMats && offerMats(cfg.orderMats, o.lang).length ? `<button type="button" class="ghost" id="of-mats-add" style="margin-top:8px">+ ${t('ofMatsAdd')}</button>` : ''}
          <div class="of-price-check" id="of-price-check"></div>
          <div class="totals" style="margin-top:12px">
            <div><span>${t('ofItogo')}</span><span>${money(tt.sum)}</span></div>
            ${tt.discount ? `<div class="disc-row"><span>${t('discount')}</span><span>−${money(tt.discount)}</span></div>` : ''}
            ${o.vat ? `<div><span>${t('totalVat', { v: fmt(state.settings.vat) })}</span><span>${money(tt.vat)}</span></div>` : `<div class="muted"><span>${t('vatNotApplied')}</span><span>—</span></div>`}
            <div class="grand"><span>${t(o.vat ? 'totalAll' : 'totalAllNoVat')}</span><span>${money(tt.total)}</span></div>
          </div>`, t('ofPriceLocked'))}
        ${section(t('ofSecTerms'), `
          <span class="label">${t('ofPrepay')}</span>
          <div class="segment prepay" role="radiogroup" aria-label="${esc(t('ofPrepay'))}">${PREPAY.map((p) => `<button type="button" data-prepay="${p}" class="${o.prepay === p ? 'on' : ''}" role="radio" aria-checked="${o.prepay === p}">${p}%</button>`).join('')}</div>
          <label for="of-term" class="of-term-label">${t('ofTerm')}</label>
          <div class="of-term-row"><span class="of-what-pre">${esc(F.termPrefix.trim())}</span>
            <input id="of-term" maxlength="200" value="${esc(o.term || '')}" placeholder="${esc(F.termDefault)}"></div>
          <ul class="of-terms-preview">${lines(o.conditions).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`, t('ofTermsHint'))}
        ${section(t('ofSecPay'), `
          <div class="form-grid">${stat(t('ofPayText'), fixedOffer(L).payText, true)}</div>
          <div class="of-pay of-pay-edit">
            <figure><img src="/payments/qr-click.png" alt="Click QR"><figcaption><img class="pay-logo" src="/payments/logo-click.png" alt="Click"></figcaption></figure>
            <figure><img src="/payments/qr-payme.png" alt="Payme QR"><figcaption><img class="pay-logo" src="/payments/logo-payme.png" alt="Payme"></figcaption></figure>
                <figure><img src="/payments/qr-uzum.png" alt="Uzum Bank QR"><figcaption><img class="pay-logo" src="/payments/logo-uzum-kp.png" alt="Uzum Bank"></figcaption></figure>
          </div>`)}
        ${section(t('ofSecSign'), `<div class="form-grid">${stat(t('ofClosing'), F.closing)}${stat(t('ofSignerTitle'), fixedOffer(L).signerTitle)}${stat(t('ofSignerName'), fixedOffer(L).signerName)}
          <div><label for="of-exec">${t('ofExecutor')}</label><input id="of-exec" maxlength="120" value="${esc(o.executor)}" placeholder="${esc(state.company.executor || '')}" ${project.executor != null ? 'readonly class="locked"' : ''}></div>
          <div><label for="of-exec-phone">${t('ofExecutorPhone')}</label><input id="of-exec-phone" type="tel" inputmode="tel" maxlength="60" value="${esc(o.executorPhone)}" placeholder="+998 90 123 45 67"></div>${project.executor != null ? `<div class="wide muted small">${t('ofExecutorAuto')}</div>` : ''}</div>`, t(has('admin') ? 'ofFixedHintAdmin' : 'ofFixedHint'))}`;

      // bullets — то, что показывает документ: обновляем вместе с текстом, иначе список менялся только после перезагрузки
      area.querySelector('#of-what').addEventListener('input', (e) => { o.what = e.target.value; o.bullets = o.what.trim(); saveSoon(); });
      // Строки стоимости: текст и необязательная сумма; суммы должны сойтись с итогом калькуляции
      const pricesEl = area.querySelector('#of-prices'), checkEl = area.querySelector('#of-price-check');
      const drawCheck = () => {
        const c = priceCheck(o);
        checkEl.className = 'of-price-check ' + (!c.any ? 'muted' : c.ok ? 'ok' : 'bad');
        checkEl.textContent = !c.any ? t('ofPriceNoSums')
          : c.ok ? t('ofPriceMatch', { s: money(c.entered) })
          : t('ofPriceDiff', { s: money(c.entered), total: money(c.target), d: money(round2(c.target - c.entered)) });
      };
      // Сумма строки считается сама, если включены и заполнены количество и цена
      const autoSum = (x) => o.showQty && o.showPrice && x.qty != null && x.price != null;
      const applyAuto = (x) => { if (autoSum(x)) x.sum = round2(x.qty * x.price); };
      const drawPrices = () => {
        o.priceRows.forEach(applyAuto);
        pricesEl.style.setProperty('--of-cols', ['24px', 'minmax(0,1fr)', o.showUnit && '90px', o.showQty && '90px', o.showPrice && '130px', '150px', '36px'].filter(Boolean).join(' '));
        pricesEl.innerHTML = o.priceRows.map((x, i) => `
          <div class="of-price-row" data-i="${i}">
            <span class="muted">${i + 1}.</span>
            <textarea data-k="text" rows="1" maxlength="3000" placeholder="${esc(t('ofPriceTextPh'))}">${esc(x.text)}</textarea>
            ${o.showUnit ? unitSelect(`data-k="unit" aria-label="${esc(t('unit'))}"`, x.unit, true) : ''}
            ${o.showQty ? `<input data-k="qty" inputmode="decimal" maxlength="12" placeholder="${esc(t('colQty'))}" aria-label="${esc(t('colQty'))}" value="${x.qty != null ? esc(fmt(x.qty)) : ''}">` : ''}
            ${o.showPrice ? `<input data-k="price" inputmode="decimal" maxlength="20" placeholder="${esc(t('ofUnitPrice'))}" aria-label="${esc(t('ofUnitPrice'))}" value="${x.price != null ? esc(fmt(x.price)) : ''}">` : ''}
            <input data-k="sum" inputmode="decimal" maxlength="20" placeholder="${esc(t('ofPriceSumPh'))}" aria-label="${esc(t('ofPriceSumPh'))}" value="${x.sum != null ? esc(fmt(x.sum)) : ''}" ${autoSum(x) ? 'readonly title="' + esc(t('ofSumAuto')) + '"' : ''}>
            <button type="button" class="icon" data-del title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>
          </div>`).join('');
        drawCheck();
      };
      drawPrices();
      pricesEl.addEventListener('input', (e) => {
        const row = e.target.closest('.of-price-row'); if (!row) return;
        const x = o.priceRows[Number(row.dataset.i)];
        if (['text', 'qty'].includes(e.target.dataset.k)) delete x.mat;   // дальше строку ведёт менеджер
        if (e.target.dataset.k === 'text') x.text = e.target.value;
        else if (e.target.dataset.k === 'unit') x.unit = e.target.value;
        else {
          const k = e.target.dataset.k, v = e.target.value.trim(), n = parseNum(v);
          x[k] = v === '' || !Number.isFinite(n) ? null : round2(n);
          if (k !== 'sum' && autoSum(x)) { applyAuto(x); row.querySelector('[data-k="sum"]').value = fmt(x.sum); }
          // поле суммы становится «только для чтения», когда сумма считается сама
          const sumEl = row.querySelector('[data-k="sum"]'); sumEl.readOnly = autoSum(x);
          drawCheck();
        }
        saveSoon();
      });
      pricesEl.addEventListener('change', (e) => { if (e.target.dataset.k === 'unit') { o.priceRows[Number(e.target.closest('.of-price-row').dataset.i)].unit = e.target.value; saveSoon(); } });
      area.querySelectorAll('[data-col]').forEach((cb) => cb.addEventListener('change', () => {
        o[cb.dataset.col] = cb.checked; drawPrices(); saveSoon();
      }));
      pricesEl.addEventListener('click', (e) => {
        if (!e.target.closest('[data-del]')) return;
        o.priceRows.splice(Number(e.target.closest('.of-price-row').dataset.i), 1);
        if (!o.priceRows.length) o.priceRows.push(newPriceRow());
        drawPrices(); saveSoon();
      });
      area.querySelector('#of-price-add').addEventListener('click', () => {
        if (o.priceRows.length >= 50) return;
        o.priceRows.push(newPriceRow()); drawPrices(); saveSoon();
        pricesEl.querySelector('.of-price-row:last-child textarea')?.focus();
      });
      area.querySelector('#of-mats-add')?.addEventListener('click', () => {
        if (addMats()) { drawPrices(); saveSoon(); toast(t('ofMatsAdded')); } else toast(t('ofMatsNone'));
      });
      area.querySelector('#of-exec')?.addEventListener('input', (e) => { o.executor = e.target.value; saveSoon(); });
      area.querySelector('#of-exec-phone')?.addEventListener('input', (e) => { o.executorPhone = e.target.value; saveSoon(); });
      area.querySelector('#of-term')?.addEventListener('input', (e) => {
        o.term = e.target.value; rebuild(); saveSoon();
        area.querySelector('.of-terms-preview').innerHTML = lines(o.conditions).map((l) => `<li>${esc(l)}</li>`).join('');
      });
      area.querySelectorAll('[data-prepay]').forEach((b) => b.addEventListener('click', () => {
        o.prepay = Number(b.dataset.prepay); rebuild(); saveSoon();
        area.querySelectorAll('[data-prepay]').forEach((x) => { const on = Number(x.dataset.prepay) === o.prepay; x.classList.toggle('on', on); x.setAttribute('aria-checked', on); });
        area.querySelector('.of-terms-preview').innerHTML = lines(o.conditions).map((l) => `<li>${esc(l)}</li>`).join('');
      }));

      // Изображения
      // Менеджер отмечает галочкой вариант, который выбрал клиент: в КП сразу остаётся только он,
      // остальные изображения не удаляются — они скрыты (hidden) и остаются здесь, выбор можно поменять
      const picking = !!cfg.designConfirm;
      const pidOf = (im) => Number(photoNo(im.photo_id));
      const shownNow = o.images.filter((im) => im.photo_id && !im.hidden);
      const picked = new Set(!picking ? [] : o.images.some((im) => im.hidden) && shownNow.length ? [pidOf(shownNow[0])]
        : (cfg.designConfirm.ids || []).map(Number).filter((x) => o.images.some((im) => pidOf(im) === x)).slice(0, 1));
      const applyPick = () => {
        if (!picking) return;
        o.images.forEach((im) => { if (picked.size && !picked.has(pidOf(im))) im.hidden = true; else delete im.hidden; });
      };
      if (picking && picked.size && o.images.some((im) => !im.hidden !== picked.has(pidOf(im)))) { applyPick(); saveSoon(); }
      const varOf = (im) => (cfg.designConfirm && cfg.designConfirm.variants ? cfg.designConfirm.variants[pidOf(im)] : null);
      const drawPick = () => {
        const b = area.querySelector('#of-confirm');
        if (!b) return;
        const n = o.images.filter((im) => picked.has(pidOf(im))).length;
        b.disabled = !n;
        b.textContent = t('ofConfirmSend');
      };
      const drawSlots = () => {
        o.images = o.images.filter((im) => im.photo_id);
        area.querySelector('#of-slots').innerHTML = o.images.length ? o.images.map((im, i) => `
          <figure class="of-photo ${picking ? 'pickable' : ''} ${picking && picked.has(pidOf(im)) ? 'picked' : ''} ${im.hidden ? 'off' : ''}" data-i="${i}">
            ${im.hidden ? `<span class="ph-off">${t('ofNotInKp')}</span>` : ''}
            <img src="${esc(cfg.photoUrl(photoNo(im.photo_id)))}" alt="">
            ${picking && varOf(im) ? `<span class="ph-var">${t('kpVariantN', { n: varOf(im) })}</span>` : ''}
            ${picking ? `<button type="button" class="ph-pick" data-pick role="radio" aria-checked="${picked.has(pidOf(im))}" title="${esc(t('ofPick'))}" aria-label="${esc(t('ofPick'))}">✓</button>` : ''}
            <a class="ph-dl" href="${esc(cfg.photoUrl(photoNo(im.photo_id)))}" download title="${esc(t('designDownload'))}" aria-label="${esc(t('designDownload'))}">⬇</a>
            <button type="button" class="icon ph-del" data-drop title="${t('ofRemovePhoto')}" aria-label="${t('ofRemovePhoto')}">✕</button>
          </figure>`).join('') : `<div class="receipt-empty">${t('ofNoImages')}</div>`;
        drawPick();
      };
      drawSlots();
      const slots = area.querySelector('#of-slots');
      const dropPhoto = (id) => { if (id) cfg.deletePhoto(id).catch(() => {}); };
      area.querySelector('#of-confirm')?.addEventListener('click', async (e) => {
        const b = e.currentTarget;
        const keep = o.images.filter((im) => picked.has(pidOf(im)));
        if (!keep.length) { toast(t('err_design_confirm_empty'), true); return; }
        b.disabled = true;
        try {
          // Невыбранные не удаляются — они уже скрыты из КП
          applyPick(); drawSlots();
          await save(); await cfg.designConfirm.send(keep.map(pidOf)); toast(t('ofConfirmed')); route();
        } catch (err) { b.disabled = false; fail(err); }
      });
      slots.addEventListener('click', (e) => {
        const fig = e.target.closest('.of-photo');
        // Галочка: клик по кнопке или по самой картинке
        if (fig && picking && !e.target.closest('[data-drop], .ph-dl')) {
          const id = pidOf(o.images[Number(fig.dataset.i)]);
          const was = picked.has(id);
          picked.clear();
          if (!was) picked.add(id);
          // Выбранный вариант сразу в КП, остальные скрыты (не удалены)
          applyPick(); drawSlots(); save();
          return;
        }
        if (!fig || !e.target.closest('[data-drop]')) return;
        const i = Number(fig.dataset.i);
        dropPhoto(o.images[i].photo_id); o.images.splice(i, 1); drawSlots(); save();
      });
      // Несколько фото сразу: размер в документе подбирается по количеству
      area.querySelector('#of-up')?.addEventListener('change', async (e) => {
        const files = [...e.target.files];
        e.target.value = '';
        let ok = 0;
        for (const [n, f] of files.entries()) {
          status.textContent = t('uploading', { n: n + 1, total: files.length });
          try {
            const file = await shrinkImage(f);
            const res = await fetch(cfg.uploadUrl, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), 'X-Photo-Purpose': 'offer' }, body: file });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw Object.assign(new Error(data.error || 'unknown'), { code: data.error });
            o.images.push({ photo_id: data.id, caption: '' });
            ok++;
          } catch (err) { toast(errText(err), true); }
        }
        status.textContent = '';
        drawSlots(); save();
        if (ok) toast(t('photosUploaded', { n: ok }));
      });
    };

    const drawDoc = () => showOffer(area, o);
    const draw = () => {
      body.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
      body.querySelectorAll('[data-lang-doc]').forEach((b) => b.classList.toggle('on', b.dataset.langDoc === o.lang));
      (view === 'edit' ? drawEditor : drawDoc)();
    };
    body.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; draw(); }));
    const fitEl = body.querySelector('#of-fit');
    fitEl.checked = o.fitOne !== false;
    fitEl.addEventListener('change', () => { o.fitOne = fitEl.checked; saveSoon(); if (view === 'doc') drawDoc(); });
    const pdfName = () => {
      const slug = String(project.name || '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      return `${o.lang === 'uz' ? 'Tijorat-taklifi' : 'KP'}-${project.number}${slug ? '-' + slug : ''}.pdf`;
    };
    pdfReset = bindSaveButton(body.querySelector('#of-pdf'), async () => {
      { const pc = priceCheck(o); if (!pc.ok) { toast(t('ofPriceDiff', { s: money(pc.entered), total: money(pc.target), d: money(round2(pc.target - pc.entered)) }), true); return null; } }
      if (saveTimer) await save();
      return { blob: await offerPdfBlob(o), name: pdfName(), title: t('ofSavePdf') };
    }, 'ofPdfSaved');
    draw();
    return { flush: async () => { if (saveTimer) await save(); }, priceOk: () => priceCheck(o).ok };
  }

  // ---------- Заявки и call-центр ----------
  // Путь заявки: звонок → call-центр заполняет форму → менеджер по продажам перезванивает,
  // уточняет детали → клиент согласен (ждём оплату) → оплата получена → проект. Или отказ с причиной.
  // Откуда клиент: в новых заказах — LEAD_CHOICES; старые значения показываются у прежних заказов
  const LEAD_CHOICES = ['call', 'telegram', 'whatsapp', 'email', 'office', 'referral'];
  const LOST_REASONS = ['expensive', 'competitor', 'timing', 'not_actual', 'no_answer', 'other'];
  // Причины отказа на выбор (старые «Передумал» и «Не дозвонились» остаются только для прежних заказов)
  const LOST_CHOICES = ['expensive', 'competitor', 'timing', 'other'];
  const leadNo = (id) => String(id).padStart(4, '0');
  const canProcessLeads = () => !!state.user && (isAdmin() || state.user.position === 'sales');
  const telHref = (v) => String(v || '').replace(/[^\d+]/g, '');
  const DT = { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' };
  // Время из базы — в UTC, показываем по местному времени
  const when = (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z').toLocaleString('ru-RU', DT) : '');
  const whenLocal = (s) => (s ? new Date(s.length === 10 ? s + 'T00:00' : s).toLocaleString('ru-RU', s.length === 10 ? { day: '2-digit', month: '2-digit', year: '2-digit' } : DT) : '');
  const isOverdue = (l) => l.next_call_at && ['new', 'in_work', 'agreed'].includes(l.status) && new Date(l.next_call_at) < new Date();
  const statusTag = (s) => `<span class="tag lead-${s}">${t('lead_' + s)}</span>`;
  const leadClient = (l) => [l.company, l.client_name].filter(Boolean).join(' · ');

  // Значки в меню: новые заявки и новые проекты. Обновляются сами раз в 30 секунд.
  // Сотрудник открыл раздел — отмечаем «просмотрено», красный значок гаснет до следующей новой заявки/проекта
  async function markSeen(section) {
    try { await api('POST', '/api/seen', { section }); } catch {}
    refreshBadge();
  }
  let lastCounts = null;
  async function refreshBadge() {
    if (!state.user) return;
    const leadEl = document.getElementById('lead-badge'), projEl = document.getElementById('project-badge');
    if (!leadEl && !projEl && !document.getElementById('done-badge') && !document.getElementById('design-badge') && !document.getElementById('print-badge') && !document.getElementById('cut-badge')) return;
    try {
      const c = await api('GET', '/api/leads/counts');
      const leads = c.new || 0;
      const key = JSON.stringify(c);
      // Пришло новое, а сотрудник смотрит список — перерисовываем, чтобы загорелась вкладка
      if (lastCounts && key !== lastCounts && /^#\/(leads|design|print|cut)(\/[a-z_]+)?$/.test(location.hash)
        && !document.querySelector('.modal, dialog[open]') && !(document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && document.activeElement.value)) { lastCounts = key; route(); return; }
      lastCounts = key;
      paintBadges(c);
    } catch {}
  }
  // Значки меню; при переходе между разделами рисуются сразу из последних счётчиков — пункты меню не сдвигаются
  function paintBadges(c) {
    const set = (id, n) => { const el = document.getElementById(id); if (!el) return; el.textContent = n > 99 ? '99+' : n; el.hidden = !n; };
    set('lead-badge', c.new || 0);
    set('project-badge', c.projects || 0);
    set('done-badge', c.done || 0);
    set('design-badge', c.design || 0);
    set('print-badge', c.print || 0);
    set('cut-badge', c.cut || 0);
    set('calls-badge', c.calls || 0);
    const all = (c.new || 0) + (c.projects || 0) + (c.done || 0) + (c.design || 0) + (c.print || 0) + (c.cut || 0) + (c.calls || 0);
    const dot = document.getElementById('burger-dot');
    if (dot) dot.hidden = !all;
    document.title = (all ? `(${all}) ` : '') + 'LevelPrint CRM';
  }
  if (!window.__badgeTimer) window.__badgeTimer = setInterval(() => { if (!document.hidden) refreshBadge(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshBadge(); });

  // На каком шаге заказ: новый — карточка; в процессе — калькуляция, а если она готова — КП;
  // ждёт оплаты или оплачен не полностью — оплата
  const leadStepTab = (l) => (l.status === 'in_work' ? (l.offer_open ? 'offer' : 'calc')
    : l.status === 'agreed' || (l.status === 'won' && !l.paid_full) ? 'payment' : '');
  // Цвет заказа в списке: новый — по времени ожидания (до 1 ч синий, 1–3 ч жёлтый, 3–24 ч оранжевый, больше суток красный);
  // принятые и остальные заказы — обычный цвет
  const createdMs = (s) => new Date(String(s).replace(' ', 'T') + 'Z').getTime();
  const ageClass = (l, now = Date.now()) => {
    if (l.status !== 'new' || !l.created_at) return '';
    const h = (now - createdMs(l.created_at)) / 36e5;
    return h >= 24 ? 'age-day' : h >= 3 ? 'age-3h' : h >= 1 ? 'age-1h' : 'age-fresh';
  };
  const ageText = (created, now = Date.now()) => {
    const m = Math.max(0, Math.floor((now - createdMs(created)) / 6e4));
    const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return t('waiting', { t: d ? t('ageDay', { d, h }) : h ? t('ageHour', { h, m: mm }) : t('ageMin', { m: mm }) });
  };
  // Раз в минуту обновляем цвет и «Ждёт N мин» без перерисовки списка
  function tickAges() {
    const now = Date.now();
    document.querySelectorAll('tr[data-age]').forEach((tr) => {
      const l = { status: 'new', created_at: tr.dataset.age };
      tr.classList.remove('age-fresh', 'age-1h', 'age-3h', 'age-day');
      tr.classList.add(ageClass(l, now));
      const el = tr.querySelector('.age-text');
      if (el) el.textContent = ageText(tr.dataset.age, now);
    });
  }
  const ageLegend = () => `<div class="age-legend small muted"><span>${t('ageLegendNew')}:</span><i class="lg age-fresh"></i>${t('ageLeg_fresh')}<i class="lg age-1h"></i>${t('ageLeg_1h')}<i class="lg age-3h"></i>${t('ageLeg_3h')}<i class="lg age-day"></i>${t('ageLeg_day')}</div>`;
  // Куда ведёт заказ из списка: завершённый — проект, остальные — заказ на текущем шаге
  const leadHref = (l) => (l.work_stage === 'done' && l.project_id ? `#/project/${Number(l.project_id)}` : `#/lead/${Number(l.id)}/${leadStepTab(l) || 'main'}`);
  // Вкладка «Монтаж»: номер (открывает заказ), клиент, фото монтажа и «Завершить заказ»
  function installListHtml(list) {
    const can = canProcessLeads();
    if (!list.length) return `<div class="empty">${t('installEmpty')}</div>`;
    return `<p class="muted small stage-list-hint">${t('installListHint')}</p><div class="install-list">${list.map((l) => {
      const fin = l.stages.install === 'done';
      const ph = l.install_photos || [];
      const no = can ? `<a href="${leadHref(l)}"><b>№${leadNo(l.id)}</b></a>` : `<b>№${leadNo(l.id)}</b>`;
      const open = can ? ` data-open="${leadHref(l)}"` : '';
      if (fin) return `<div class="install-row"${open}>
        <div class="install-no">${no} ${stageDoneTag()}
          <div class="install-date muted small">${when(l.created_at)}</div></div>
        <div class="install-client">${esc(leadClient(l) || '—')}</div>
        <div class="install-photos">${ph.map((pid) => `<figure><a href="/api/photos/${Number(pid)}" target="_blank" rel="noopener"><img src="/api/photos/${Number(pid)}" alt="${esc(t('installPhotos'))}" loading="lazy"></a></figure>`).join('')}</div>
      </div>`;
      return `<div class="install-row" data-install="${Number(l.id)}"${open}>
        <div class="install-no">${no}${hotBadge(l.unseen)}${l.work_sub === 'payment' ? ` ${stageTag('payment')}` : ''}
          <div class="install-date muted small">${when(l.created_at)}</div></div>
        <div class="install-client">${esc(leadClient(l) || '—')}</div>
        <div class="install-photos">${ph.length ? ph.map((pid) => `<figure><a href="/api/photos/${Number(pid)}" target="_blank" rel="noopener"><img src="/api/photos/${Number(pid)}" alt="${esc(t('installPhotos'))}" loading="lazy"></a>${can ? `<button type="button" class="icon ph-del" data-install-del="${Number(pid)}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>` : ''}</figure>`).join('') : `<span class="muted small">${t('installNone')}</span>`}</div>
        ${can ? `<div class="install-actions"><span class="muted small install-status"></span>
          <label class="upload-btn"><input type="file" accept="image/*" multiple hidden data-install-upload>${t('installUpload')}</label>
          ${ph.length || l.install !== 1 ? `<button type="button" class="primary" data-install-finish>✓ ${t('installFinish')}</button>` : ''}</div>` : ''}
      </div>`;
    }).join('')}</div>`;
  }
  function bindInstall(root) {
    root.addEventListener('change', async (e) => {
      const inp = e.target.closest('[data-install-upload]');
      if (!inp) return;
      const row = inp.closest('[data-install]'), st = row.querySelector('.install-status');
      const files = [...inp.files];
      let ok = 0;
      for (const [i, f] of files.entries()) {
        st.textContent = t('uploading', { n: i + 1, total: files.length });
        try {
          const file = await shrinkImage(f);
          const res = await fetch(`/api/leads/${row.dataset.install}/install-photos`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: file });
          if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error), { code: d.error }); }
          ok++;
        } catch (err) { toast(errText(err), true); }
      }
      if (ok) toast(t('photosUploaded', { n: ok }));
      route();
    });
    root.addEventListener('click', async (e) => {
      const fin = e.target.closest('[data-install-finish]'), del = e.target.closest('[data-install-del]');
      if (!fin && !del) {
        // Нажатие на строку (не на фото и не на кнопки) открывает заказ
        const row = !e.target.closest('a, button, label, input') && e.target.closest('[data-open]');
        if (row) location.hash = row.dataset.open;
        return;
      }
      e.preventDefault();
      const id = e.target.closest('[data-install]').dataset.install;
      try {
        if (del) {
          if (!(await confirmBox(t('confirmDeletePhoto')))) return;
          await api('DELETE', `/api/leads/${id}/install-photos/${del.dataset.installDel}`);
          route();
        } else {
          fin.disabled = true;
          await api('POST', `/api/leads/${id}/finish`, {});
          toast(t('installFinished'));
          location.hash = '#/leads/finished';
        }
      } catch (err) { if (fin) fin.disabled = false; fail(err); }
    });
  }
  // Красный счётчик «новое» на вкладке и отметка «просмотрено» при открытии вкладки
  const hotBadge = (n) => (n ? ` <span class="count hot row-badge" title="${esc(t('newActivity'))}">${n > 99 ? '99+' : n}</span>` : '');
  const hotCount = (n) => (n ? ` <span class="count hot" title="${esc(t('newActivity'))}">${n}</span>` : '');
  // canOpen(x) = false — заказ из списка не открыть (call-центр): его цифра гаснет вместе с вкладкой
  async function markLeadsSeen(section, list, canOpen = () => true) {
    const ids = list.filter((x) => x.unseen_tab || (x.unseen && !canOpen(x))).map((x) => x.id);
    if (!ids.length) return;
    const rows = list.filter((x) => x.unseen && !canOpen(x)).map((x) => x.id);
    try { await api('POST', '/api/seen-leads', { section, ids, rows }); } catch {}
    refreshBadge();
  }
  // Этап заказа в списках «Дизайн», «Печать», «Резка», «Монтаж», «Завершённые»
  // f — вкладка этапа: показываем состояние именно этого этапа (пройден — «Готово»); без f — текущий этап заказа
  const stageDoneTag = () => `<span class="tag ok">✓ ${t('stageReady')}</span>`;
  function workStageHtml(l, f) {
    // Установка не нужна, всё готово, но оплачено не полностью
    if (l.work_sub === 'payment' && l.work_stage !== 'install' && (!f || f === l.work_stage)) return `${stageDoneTag()} ${stageTag('payment')}`;
    if (f && f !== 'finished' && l.stages[f] === 'done') return stageDoneTag();
    if (!f && l.stages) {
      // Печать и резка одновременно — видны обе
      const both = ['print', 'cut'].filter((k) => l.stages[k]);
      if (both.length > 1 && both.includes(l.work_stage)) return both.map((k) => `${stageTag(k)}<div class="small muted">${t('pst_' + l.stages[k])}</div>`).join('');
    }
    const s = f && f !== 'finished' ? f : l.work_stage, sub = f && f !== 'finished' ? l.stages[f] : l.work_sub;
    if (s === 'design') return `${stageTag('design')}<div class="small muted">${t('dst_' + sub)}</div>`;
    if (s === 'print' || s === 'cut') return `${stageTag(s)}<div class="small muted">${t('pst_' + sub)}</div>`;
    if (s === 'install') return stageTag(sub === 'payment' ? 'payment' : 'install');
    if (s === 'done') return `${stageTag('done')}<div class="small muted">${when(sub)}</div>`;
    return '—';
  }
  function leadTable(list, emptyText, opt = {}) {
    // Завершённые заказы открываются проектом: руководству — с правкой, менеджеру — только просмотр
    // На остальных этапах (дизайн, печать, резка) — сам заказ: калькуляция, коммерческое предложение, оплата
    const clickable = canProcessLeads();
    const rowOpen = (l) => clickable;
    return `<div class="table-wrap"><table class="table leads-table m-cards">
      <thead><tr><th style="width:64px">№</th><th>${t('colCreated')}</th><th>${t('client')}</th><th>${t('clientPhone')}</th><th>${t('service')}</th><th>${t('manager')}</th><th class="num">${t('colTotal')}</th>${opt.kp ? `<th class="kp-col">${t('kpImgCol')}</th>` : ''}<th>${t(opt.stage ? 'colStage' : 'colStatus')}</th>${isAdmin() ? '<th style="width:44px"></th>' : ''}</tr></thead>
      <tbody>${list.length ? list.map((l) => `
        <tr class="${rowOpen(l) ? 'click' : ''} ${ageClass(l)}" ${rowOpen(l) ? `data-lead="${l.id}" data-step="${leadStepTab(l)}"${l.work_stage === 'done' && l.project_id ? ` data-href="#/project/${Number(l.project_id)}"` : ''}` : ''} ${l.status === 'new' && l.created_at ? `data-age="${esc(l.created_at)}"` : ''}>
          <td class="m-no"><b>${leadNo(l.id)}</b>${hotBadge(l.unseen)}</td>
          <td class="muted small m-date">${when(l.created_at)}${l.status === 'new' && l.created_at ? `<div class="age-text">${ageText(l.created_at)}</div>` : ''}</td>
          <td class="m-title">${esc(leadClient(l) || '—')}</td>
          <td class="nowrap" data-label="${esc(t('clientPhone'))}"><a href="tel:${esc(telHref(l.phone))}">${esc(l.phone)}</a></td>
          <td data-label="${esc(t('service'))}">${esc(l.service)}</td>
          <td class="${l.manager_name ? '' : 'muted'}" data-label="${esc(t('manager'))}">${esc(l.manager_name || t('notAssigned'))}</td>
          <td class="num" data-label="${esc(t('colTotal'))}">${l.total ? `<b>${money(l.total)}</b>` : '<span class="muted">—</span>'}</td>
          ${opt.kp ? `<td class="kp-col" data-label="${esc(t('kpImgCol'))}">${l.kp_images ? `<span class="tag ok">${t('kpHas')}</span>` : `<span class="tag lead-lost">${t('kpNone')}</span>`}</td>` : ''}
          <td class="m-status">${opt.stage ? workStageHtml(l, opt.stage) : statusTag(l.status)}${l.next_call_at && ['new', 'in_work', 'agreed'].includes(l.status)
            ? `<div class="small ${isOverdue(l) ? 'overdue' : 'muted'}">${t('nextCall')}: ${whenLocal(l.next_call_at)}</div>` : ''}${l.project_number && has('projects') ? `<div class="small muted">${t('project')} №${esc(l.project_number)}</div>` : ''}${l.status === 'won' ? `<div class="pay-cell small ${l.paid_full ? 'ok' : 'bad'}">${t('paidPct', { p: fmt(l.paid_full ? 100 : Number(l.pay_percent) || 0) })}</div>` : ''}</td>
          ${isAdmin() ? `<td class="num m-del"><button class="icon" data-del-lead="${l.id}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button></td>` : ''}
        </tr>`).join('') : `<tr><td colspan="10" class="empty">${emptyText}</td></tr>`}</tbody>
    </table></div>`;
  }
  function bindLeadRows(root) {
    if (!canProcessLeads()) return;
    root.addEventListener('click', async (e) => {
      if (e.target.closest('a')) return;
      const del = e.target.closest('[data-del-lead]');
      if (del) {
        const lid = Number(del.dataset.delLead);
        if (!(await confirmBox(t('confirmDeleteLead', { n: leadNo(lid) })))) return;
        try { await api('DELETE', `/api/leads/${lid}`); toast(t('leadDeleted')); refreshBadge(); route(); } catch (err) { fail(err); }
        return;
      }
      const tr = e.target.closest('tr[data-lead]');
      if (tr) location.hash = tr.dataset.href || `#/lead/${tr.dataset.lead}${tr.dataset.step ? '/' + tr.dataset.step : ''}`;
    });
  }

  // ---------- Call-центр: приём звонка ----------
  async function viewCallCenter() {
    const [managers, prices, leads] = await Promise.all([api('GET', '/api/leads/managers'), api('GET', '/api/pricelist'), api('GET', '/api/leads')]);
    const mainServices = t('servicesList').split('|');
    const known = new Set(mainServices.map((s) => s.toLowerCase()));
    const priceServices = [...new Set(prices.map((x) => x.category).filter(Boolean))].filter((s) => !known.has(s.toLowerCase()));
    const seeAll = canProcessLeads();
    const recent = (seeAll ? leads : leads.filter((l) => l.created_by === state.user.id)).slice(0, 15);
    const main = shell('callcenter', `
      <div class="page-head"><div><h1>${t('callCenterTitle')}</h1><div class="muted">${t('callCenterHint')}</div></div></div>
      <form class="card" id="lead-form" novalidate>
        <h2>${t('newLeadTitle')}</h2>
        <div class="form-grid">
          <div><label for="ld-phone">${t('clientPhone')} *</label><input id="ld-phone" name="phone" type="tel" inputmode="tel" placeholder="+998 90 123 45 67" autocomplete="off"></div>
          <div class="wide"><span class="label">${t('clientType')} *</span>
            <div class="segment client-type" role="radiogroup" aria-label="${esc(t('clientType'))}">
              <label><input type="radio" name="client_type" value="private"> ${t('clientType_private')}</label>
              <label><input type="radio" name="client_type" value="company"> ${t('clientType_company')}</label>
            </div></div>
          <div class="company-field" hidden><label for="ld-company">${t('companyName')} *</label><input id="ld-company" name="company" autocomplete="off" disabled></div>
          <div><label for="ld-name" id="ld-name-label">${t('clientName')} *</label><input id="ld-name" name="client_name" autocomplete="off"></div>
          <div><label for="ld-service">${t('service')} *</label><input id="ld-service" name="service" placeholder="${esc(t('servicePh'))}" autocomplete="off"></div>
          <div><label for="ld-source">${t('sourceAsk')}</label><select id="ld-source" name="source">${LEAD_CHOICES.map((s) => `<option value="${s}">${t('src_' + s)}</option>`).join('')}</select></div>
          <div><label for="ld-manager">${t('manager')} *</label><select id="ld-manager" name="manager_id"><option value="" disabled selected>${t(managers.length ? 'chooseManager' : 'noManagers')}</option>${managers.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></div>
          <div class="wide"><label for="ld-note">${t('operatorNote')}</label><textarea id="ld-note" name="operator_note" rows="3" placeholder="${esc(t('operatorNotePh'))}"></textarea></div>
        </div>
        <div id="dup" class="dup" hidden></div>
        <div class="form-actions"><button class="primary" type="submit">${t('sendToManager')}</button><span class="muted small">${t('requiredHint')}</span></div>
        <div class="error" id="lead-error"></div>
      </form>
      <div class="card" id="recent">
        <h2>${t(seeAll ? 'recentLeads' : 'myRecentLeads')}</h2>
        ${leadTable(recent, t('noLeads'))}
      </div>`);
    bindLeadRows(main.querySelector('#recent'));
    const form = main.querySelector('#lead-form'), dup = main.querySelector('#dup');
    comboBox(form.service, [
      { title: t('svcGroupMain'), items: mainServices },
      ...(priceServices.length ? [{ title: t('svcGroupPrice'), items: priceServices }] : []),
    ]);
    form.phone.focus();

    // Тип клиента: «Компания» — открывает поле названия (обязательно), имя — контактное лицо; «Частное лицо» — только имя
    const companyBox = form.querySelector('.company-field'), nameLabel = form.querySelector('#ld-name-label');
    const setType = (type) => {
      form.querySelectorAll('input[name="client_type"]').forEach((r) => { r.checked = r.value === type; r.closest('label').classList.toggle('on', r.value === type); });
      const isCompany = type === 'company';
      companyBox.hidden = !isCompany;
      form.company.disabled = !isCompany;
      if (!isCompany) form.company.value = '';
      nameLabel.textContent = isCompany ? t('contactPerson') : `${t('clientName')} *`;
    };
    form.querySelectorAll('input[name="client_type"]').forEach((r) => r.addEventListener('change', () => { setType(r.value); (r.value === 'company' ? form.company : form.client_name).focus(); }));

    // Проверка: этот номер уже обращался? Показываем прошлые заявки и проекты, подставляем имя
    let timer, lastKey = '', filled = null;
    const checkPhone = async () => {
      const key = telHref(form.phone.value).replace(/\D/g, '').slice(-9);
      if (key === lastKey) return;
      lastKey = key;
      // Номер поменяли — убираем имя, которое сами подставили по прошлому номеру
      if (filled && form.client_name.value === filled.client_name && form.company.value === filled.company) { form.client_name.value = ''; form.company.value = ''; setType(''); }
      filled = null;
      if (key.length < 7) { dup.hidden = true; return; }
      try {
        const r = await api('GET', `/api/leads/check-phone?phone=${encodeURIComponent(form.phone.value)}`);
        if (!r.leads.length && !r.projects.length) { dup.hidden = true; return; }
        dup.hidden = false;
        dup.innerHTML = `<b>${t('dupTitle')}</b><ul>
          ${r.leads.slice(0, 5).map((l) => `<li>${canProcessLeads() ? `<a href="#/lead/${l.id}">${t('leadNo', { n: leadNo(l.id) })}</a>` : `<b>${t('leadNo', { n: leadNo(l.id) })}</b>`} — ${esc(l.service)} · ${t('lead_' + l.status)}${l.manager_name ? ` · ${esc(l.manager_name)}` : ''} <span class="muted small">${when(l.created_at)}</span></li>`).join('')}
          ${r.projects.slice(0, 5).map((p) => `<li><a href="#/project/${p.id}">${t('project')} №${esc(p.number)}</a> — ${esc(p.name)}</li>`).join('')}
        </ul>${r.leads.some((l) => ['new', 'in_work', 'agreed'].includes(l.status)) ? `<div class="small">${t('dupActiveHint')}</div>` : ''}`;
        const prev = r.leads[0];
        if (prev && !form.client_name.value && !form.company.value) {
          setType(prev.client_type || (prev.company ? 'company' : 'private'));
          form.client_name.value = prev.client_name; form.company.value = prev.company;
          filled = { client_name: prev.client_name, company: prev.company };
        }
      } catch {}
    };
    form.phone.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(checkPhone, 400); });
    form.phone.addEventListener('blur', checkPhone);
    // «Создать заказ» из раздела «Звонки»: номер уже подставлен
    if (state.newOrderPhone) { form.phone.value = state.newOrderPhone; state.newOrderPhone = ''; checkPhone(); }

    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errEl = main.querySelector('#lead-error');
      const data = Object.fromEntries(new FormData(form));
      data.company = data.company || '';
      if (!data.client_type) { errEl.textContent = t('err_client_type_required'); return; }
      if (data.client_type === 'company' && !data.company.trim()) { errEl.textContent = t('err_company_required'); form.company.focus(); return; }
      if (data.client_type === 'private' && !data.client_name.trim()) { errEl.textContent = t('err_client_name_required'); form.client_name.focus(); return; }
      if (!data.phone.trim() || !data.service.trim()) { errEl.textContent = t('err_lead_required'); return; }
      if (!data.manager_id) { errEl.textContent = t('err_manager_required'); form.manager_id.focus(); return; }
      try {
        const { id } = await api('POST', '/api/leads', data);
        toast(t('leadSent', { n: leadNo(id) }));
        await viewCallCenter();
      } catch (err) { errEl.textContent = errText(err); }
    });
  }

  // ---------- Список заявок ----------
  const leadsView = { q: '', mine: false, period: 'all', from: '', to: '', order: 'new' };
  const PERIODS = ['all', 'today', 'yesterday', 'week', 'month', 'range'];
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const leadDay = (l) => isoDay(new Date(String(l.created_at).replace(' ', 'T') + 'Z'));   // день по местному времени
  // Границы периода [from, to] в виде 'ГГГГ-ММ-ДД'
  function periodRange(v) {
    const now = new Date(), day = (k) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k));
    if (v.period === 'today') return [day(0), day(0)];
    if (v.period === 'yesterday') return [day(-1), day(-1)];
    if (v.period === 'week') return [day(-6), day(0)];
    if (v.period === 'month') return [isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), day(0)];
    if (v.period === 'range') return [v.from || '0000-00-00', v.to || '9999-99-99'];
    return null;
  }
  const inPeriod = (v) => { const r = periodRange(v); return r ? (l) => { const d = leadDay(l); return d >= r[0] && d <= r[1]; } : () => true; };
  // Этапы после отправки в работу: смотреть можно, открыть заказ из этих списков нельзя (руководство — может)
  const LEAD_STAGE_FILTERS = ['design', 'print', 'cut', 'install', 'finished'];
  const LEAD_FILTERS = ['all', 'new', 'in_work', 'agreed', 'won', 'lost', ...LEAD_STAGE_FILTERS];
  async function viewLeads(filter = 'all') {
    if (!LEAD_FILTERS.includes(filter)) filter = 'all';
    const leads = await api('GET', '/api/leads');
    const can = canProcessLeads();
    const mineOf = (list) => (leadsView.mine ? list.filter((l) => l.manager_id === state.user.id || (l.status === 'new' && !l.manager_id)) : list);
    const fits = (f) => (l) => (f === 'all' ? true
      : LEAD_STAGE_FILTERS.includes(f) ? !!(l.stages && l.stages[f])
      : f === 'agreed' ? l.status === 'agreed' || (l.status === 'won' && !l.paid_full)
        : f === 'won' ? l.status === 'won' && !!l.paid_full : l.status === f);
    const base = mineOf(leads).filter(inPeriod(leadsView));
    // Заказ остаётся во вкладке этапа и после него («Готово»); счётчик и красный значок — только по заказам, которые сейчас на этом этапе
    const isNow = (f) => (l) => !LEAD_STAGE_FILTERS.includes(f) || f === 'finished' || l.stages[f] !== 'done' || l.work_stage === f;
    const nowIn = (f) => base.filter(fits(f)).filter(isNow(f));
    const countOf = (f) => base.filter(fits(f)).filter((l) => !LEAD_STAGE_FILTERS.includes(f) || f === 'finished' || l.stages[f] !== 'done').length;
    const won = base.filter((l) => l.status === 'won').length, lost = base.filter((l) => l.status === 'lost').length;
    const main = shell('leads', `
      <div class="page-head">
        <div><h1>${t('leadsTitle')}</h1>${won + lost ? `<div class="muted">${t('conversion', { p: Math.round(won * 100 / (won + lost)), won, total: won + lost })}</div>` : ''}</div>
        <div class="actions">${has('callcenter') ? `<a class="btn-link primary" href="#/callcenter">+ ${t('newLeadTitle')}</a>` : ''}</div>
      </div>
      <nav class="tabs tabs-groups" role="tablist">
        ${[['tabGroupStatus', LEAD_FILTERS.filter((f) => !LEAD_STAGE_FILTERS.includes(f))], ['tabGroupStage', LEAD_STAGE_FILTERS]].map(([g, list]) => `<div class="tab-group"><div class="tab-group-label">${t(g)}</div><div class="tab-group-items">${list.map((f) => { const n = countOf(f); return `<a role="tab" href="#/leads/${f}" class="${f === filter ? 'on' : ''}" aria-selected="${f === filter}">${t('flt_' + f)}${n ? ` <span class="count">${n}</span>` : ''}${f !== 'all' ? hotCount(nowIn(f).filter((l) => l.unseen_tab).length) : ''}</a>`; }).join('')}</div></div>`).join('')}
      </nav>
      <div class="card">
        <div class="toolbar">
          <input id="search" type="search" placeholder="${esc(t('searchLeads'))}" value="${esc(leadsView.q)}" aria-label="${esc(t('search'))}">
          ${can ? `<label class="check"><input type="checkbox" id="mine" ${leadsView.mine ? 'checked' : ''}> ${t('onlyMine')}</label>` : ''}
        </div>
        <div class="toolbar period-bar">
          <select id="period" aria-label="${esc(t('period'))}">${PERIODS.map((p) => `<option value="${p}" ${p === leadsView.period ? 'selected' : ''}>${t('per_' + p)}</option>`).join('')}</select>
          <span class="period-dates" ${leadsView.period === 'range' ? '' : 'hidden'}>
            <label>${t('dateFrom')} <input type="date" id="d-from" value="${esc(leadsView.from)}"></label>
            <label>${t('dateTo')} <input type="date" id="d-to" value="${esc(leadsView.to)}"></label>
          </span>
          <select id="order" aria-label="${esc(t('sortLabel'))}">
            <option value="new" ${leadsView.order === 'new' ? 'selected' : ''}>${t('sortNewest')}</option>
            <option value="old" ${leadsView.order === 'old' ? 'selected' : ''}>${t('sortOldest')}</option>
          </select>
        </div>
        ${ageLegend()}
        <div id="list"></div>
      </div>`);
    const listEl = main.querySelector('#list');
    const draw = () => {
      let list = base.filter(fits(filter));
      list = searchList(list, leadsView.q, (l) => `${leadNo(l.id)} ${l.client_name} ${l.company} ${l.phone} ${telHref(l.phone)} ${l.service} ${l.manager_name || ''}`);
      // В активных заявках сначала просроченные перезвоны, затем новые
      // По дате создания заявки (при равной дате — по номеру)
      const byDate = (x, y) => String(x.created_at).localeCompare(String(y.created_at)) || x.id - y.id;
      if (leadsView.order === 'old') list = [...list].sort(byDate);
      else if (filter === 'all' && !leadsView.q) list = [...list].sort((a, b) => (isOverdue(b) - isOverdue(a)) || ((b.status === 'new') - (a.status === 'new')) || byDate(b, a));
      else list = [...list].sort((a, b) => byDate(b, a));
      const stageList = LEAD_STAGE_FILTERS.includes(filter);
      // Сначала заказы в работе, ниже — готовые на этом этапе
      if (stageList && filter !== 'finished') {
        list = list.map((l) => (isNow(filter)(l) ? l : { ...l, unseen: 0 }));
        list = [...list.filter((l) => l.stages[filter] !== 'done'), ...list.filter((l) => l.stages[filter] === 'done')];
      }
      if (filter === 'install') { listEl.innerHTML = installListHtml(list); return; }
      listEl.innerHTML = (stageList && canProcessLeads() ? `<p class="muted small stage-list-hint">${t(filter === 'finished' ? 'finishedListHint' : 'stageListHint')}</p>` : '')
        + leadTable(list, leads.length ? (leadsView.period !== 'all' ? t('noLeadsPeriod') : t('noResults')) : t('noLeads'), { stage: stageList ? filter : '', finished: filter === 'finished', kp: filter === 'won' || filter === 'in_work' });
    };
    draw();
    bindLeadRows(listEl);
    bindInstall(listEl);
    if (filter !== 'all') markLeadsSeen('leads', nowIn(filter), () => canProcessLeads());
    main.querySelector('#search').addEventListener('input', (e) => { leadsView.q = e.target.value; draw(); });
    main.querySelector('#mine')?.addEventListener('change', (e) => { leadsView.mine = e.target.checked; viewLeads(filter); });
    // Период меняет и счётчики на вкладках — перерисовываем страницу
    main.querySelector('#period').addEventListener('change', (e) => {
      leadsView.period = e.target.value;
      if (leadsView.period === 'range' && !leadsView.from && !leadsView.to) leadsView.from = leadsView.to = isoDay(new Date());
      viewLeads(filter);
    });
    for (const [sel, key] of [['#d-from', 'from'], ['#d-to', 'to']]) {
      main.querySelector(sel).addEventListener('change', (e) => { leadsView[key] = e.target.value; viewLeads(filter); });
    }
    main.querySelector('#order').addEventListener('change', (e) => { leadsView.order = e.target.value; draw(); });
  }

  // ---------- Звонки ----------
  // Список звонков call-центра из «Моих звонков» (без записей разговоров): вкладки, период, поиск и сортировка по любой колонке
  const CALL_FILTERS = ['all', 'in', 'out', 'missed', 'back'];
  const callsView = { q: '', period: 'week', from: '', to: '', sort: 'at', dir: -1 };
  const isMissed = (c) => c.direction === 'in' && !c.answered;
  const callFits = (f) => (c) => (f === 'all' ? true : f === 'missed' ? isMissed(c) : f === 'back' ? isMissed(c) && !c.back_at && !!c.phone : f === 'in' ? c.direction === 'in' && !!c.answered : c.direction === 'out');
  const secText = (n) => {
    if (n == null) return '—';
    const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
    return h ? t('durH', { h, m }) : m ? t('durM', { m, s }) : t('durS', { s });
  };
  // Номер call-центра: сам номер, а если сервис его не знает — SIM 1 / SIM 2
  const lineName = (c) => [c.line || (c.sim ? `SIM ${c.sim}` : t('lineUnknown')), c.line && c.sim ? `SIM ${c.sim}` : ''].filter(Boolean).join(' · ');
  const callKind = (c) => (isMissed(c) ? 'missed' : c.direction === 'in' ? 'in' : c.answered ? 'out' : 'noanswer');
  const callTag = (c) => `<span class="tag call-${callKind(c)}">${t('call_' + callKind(c))}</span>`;
  const callBack = (c) => (!isMissed(c) ? '' : c.back_at ? `<div class="muted small">${t('callBackAt', { d: when(c.back_at) })}</div>` : c.phone ? `<div class="small call-need">${t('callNoBack')}</div>` : '');
  const callName = (c) => c.client || c.contact || '';
  const callPhone = (c) => (c.phone ? `<a href="tel:${esc(telHref(c.phone))}">${esc(c.phone)}</a>` : `<span class="muted">${t('callHidden')}</span>`);
  // Колонки: ключ, подпись, значение для сортировки; пустые значения всегда внизу
  const CALL_COLS = [
    ['at', 'callColAt', (c) => c.at], ['kind', 'callColKind', (c) => ['missed', 'noanswer', 'in', 'out'].indexOf(callKind(c))],
    ['client', 'client', (c) => callName(c).toLowerCase() || null], ['phone', 'clientPhone', (c) => telHref(c.phone) || null],
    ['wait', 'callColWait', (c) => c.wait_s], ['talk', 'callColTalk', (c) => (c.answered ? c.talk_s : null)],
  ];
  async function viewCalls(filter = 'all') {
    if (!CALL_FILTERS.includes(filter)) filter = 'all';
    const load = () => { const r = periodRange(callsView); return api('GET', '/api/calls' + (r ? `?from=${r[0]}&to=${r[1]}` : '')); };
    let data = await load();
    const sorts = CALL_COLS.flatMap(([k, label]) => [-1, 1].map((d) => [`${k}:${d}`, k === 'at' ? t(d < 0 ? 'sortNewest' : 'sortOldest') : `${t(label)} ${d < 0 ? '↓' : '↑'}`]));
    const main = shell('calls', `
      <div class="page-head"><div><h1>${t('callsTitle')}</h1><div class="muted" id="calls-state"></div></div>
        <div class="actions"><button type="button" id="calls-sync" hidden>${t('callsRefresh')}</button></div></div>
      <div id="calls-off"></div>
      <div class="stats stats-5" id="calls-stats"></div>
      <nav class="tabs" role="tablist" id="calls-tabs"></nav>
      <div class="card">
        <div class="toolbar">
          <input id="search" type="search" placeholder="${esc(t('searchCalls'))}" value="${esc(callsView.q)}" aria-label="${esc(t('search'))}">
        </div>
        <div class="toolbar period-bar">
          <select id="period" aria-label="${esc(t('period'))}">${PERIODS.map((p) => `<option value="${p}" ${p === callsView.period ? 'selected' : ''}>${t('per_' + p)}</option>`).join('')}</select>
          <span class="period-dates" ${callsView.period === 'range' ? '' : 'hidden'}>
            <label>${t('dateFrom')} <input type="date" id="d-from" value="${esc(callsView.from)}"></label>
            <label>${t('dateTo')} <input type="date" id="d-to" value="${esc(callsView.to)}"></label>
          </span>
          <select id="calls-sort" aria-label="${esc(t('sortLabel'))}">${sorts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
        </div>
        <div id="list"></div>
      </div>`);
    const $ = (s) => main.querySelector(s);
    const drawList = () => {
      const val = CALL_COLS.find(([k]) => k === callsView.sort)[2];
      const rows = searchList(data.list.filter(callFits(filter)), callsView.q, (c) => `${callName(c)} ${c.contact} ${c.phone} ${telHref(c.phone)} ${c.orders.map((o) => leadNo(o.id)).join(' ')}`)
        .map((c) => [c, val(c)]).sort(([a, x], [b, y]) => {
          if (x == null || y == null) return (x == null) - (y == null) || String(b.at).localeCompare(String(a.at));
          const d = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
          return d ? d * callsView.dir : String(b.at).localeCompare(String(a.at)) || b.id - a.id;
        }).map(([c]) => c);
      $('#calls-sort').value = `${callsView.sort}:${callsView.dir}`;
      $('#list').innerHTML = `${data.more ? `<p class="muted small">${t('callsMore', { n: data.list.length })}</p>` : ''}<div class="table-wrap"><table class="table m-cards calls-table">
        <thead><tr>${CALL_COLS.map(([k, label]) => `<th ${callsView.sort === k ? `aria-sort="${callsView.dir > 0 ? 'ascending' : 'descending'}"` : ''}><button type="button" class="th-sort" data-sort="${k}">${t(label)}<i aria-hidden="true">${callsView.sort === k ? (callsView.dir > 0 ? '↑' : '↓') : ''}</i></button></th>`).join('')}<th>${t('callColOrder')}</th></tr></thead>
        <tbody>${rows.length ? rows.map((c) => `<tr>
          <td class="m-date"><b>${when(c.at)}</b>${data.choose_line ? `<div class="muted small">${esc(lineName(c))}</div>` : ''}</td>
          <td class="m-status">${callTag(c)}${callBack(c)}</td>
          <td class="m-title">${callName(c) ? (c.client_key ? `<a href="#/client/${encodeURIComponent(c.client_key)}">${esc(callName(c))}</a>` : esc(callName(c))) : `<span class="muted">${t('callNew')}</span>`}</td>
          <td data-label="${esc(t('clientPhone'))}">${callPhone(c)}</td>
          <td data-label="${esc(t('callColWait'))}">${secText(c.wait_s)}</td>
          <td data-label="${esc(t('callColTalk'))}">${c.answered ? secText(c.talk_s) : '—'}</td>
          <td data-label="${esc(t('callColOrder'))}"><div class="call-orders">${c.orders.map((o) => (canProcessLeads() ? `<a href="#/lead/${Number(o.id)}">№${leadNo(o.id)}</a>` : `<span>№${leadNo(o.id)}</span>`)).join(' ')}${!c.active && c.phone && has('callcenter') ? `<button type="button" data-new-order="${esc(c.phone)}">${t('callNewOrder')}</button>` : c.orders.length ? '' : '—'}</div></td>
        </tr>`).join('') : `<tr><td colspan="7" class="empty">${t(data.list.length ? 'noResults' : 'callsNone')}</td></tr>`}</tbody></table></div>`;
    };
    const draw = () => {
      const l = data.list, inc = l.filter(callFits('in')), missed = l.filter(callFits('missed')), back = l.filter(callFits('back')), waits = inc.filter((c) => c.wait_s != null);
      $('#calls-state').innerHTML = data.error ? `<span class="call-need">${t('err_' + data.error)}</span>` : data.last_ok ? t('callsUpdated', { d: new Date(data.last_ok).toLocaleString('ru-RU', DT) }) : t('callsHint');
      $('#calls-sync').hidden = !data.connected;
      $('#calls-off').innerHTML = data.connected ? (data.choose_line && has('admin') ? `<div class="card"><p>${t('callsChooseLine')}</p><a class="btn-link primary" href="#/admin">${t('mzLineGo')}</a></div>` : '') : `<div class="card empty-state"><h2>${t('callsOffTitle')}</h2><p class="muted">${t(has('admin') ? 'callsOffAdmin' : 'callsOffText')}</p>${has('admin') ? `<a class="btn-link primary" href="#/admin">${t('navAdmin')}</a>` : ''}</div>`;
      const stat = (label, v, sub = '') => `<div class="stat"><span class="muted">${t(label)}</span><b>${v}</b>${sub ? `<span class="muted small">${sub}</span>` : ''}</div>`;
      $('#calls-stats').innerHTML = stat('callsTotal', l.length, t('callsOutN', { n: l.filter(callFits('out')).length })) + stat('callsAnswered', inc.length)
        + stat('callsMissed', missed.length, t('callsBackN', { n: back.length }))
        + stat('callsAvgWait', secText(waits.length ? Math.round(waits.reduce((s, c) => s + c.wait_s, 0) / waits.length) : null))
        + stat('callsTalk', secText(l.reduce((s, c) => s + (c.answered ? c.talk_s : 0), 0)));
      $('#calls-tabs').innerHTML = CALL_FILTERS.map((f) => { const n = l.filter(callFits(f)).length; return `<a role="tab" href="#/calls/${f}" class="${f === filter ? 'on' : ''}" aria-selected="${f === filter}">${t('callFlt_' + f)}${n ? ` <span class="count">${n}</span>` : ''}</a>`; }).join('');
      drawList();
    };
    // Раздел открыт — показанные звонки просмотрены, цифра в меню гаснет
    let seenId = -1;
    const markSeen = async () => {
      if (data.max_id === seenId || document.hidden) return;
      seenId = data.max_id;
      try { await api('POST', '/api/seen', { section: 'calls', id: seenId }); } catch {}
      refreshBadge();
    };
    draw();
    markSeen();
    // Новые звонки появляются сами, пока страница открыта
    const refresh = async () => { const d = await load(); if (!main.isConnected) return; const changed = JSON.stringify(d) !== JSON.stringify(data); data = d; if (changed) draw(); markSeen(); };
    clearInterval(window.__callsTimer);
    window.__callsTimer = setInterval(() => { if (!main.isConnected) return clearInterval(window.__callsTimer); if (!document.hidden) refresh().catch(() => {}); }, 30000);
    $('#calls-sync').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { const s = await api('POST', '/api/calls/sync', {}); await refresh(); if (s.error) toast(t('err_' + s.error), true); } catch (err) { fail(err); }
      b.disabled = false;
    });
    $('#search').addEventListener('input', (e) => { callsView.q = e.target.value; drawList(); });
    $('#calls-sort').addEventListener('change', (e) => { const [k, d] = e.target.value.split(':'); callsView.sort = k; callsView.dir = Number(d); drawList(); });
    $('#list').addEventListener('click', (e) => {
      const th = e.target.closest('[data-sort]'), nw = e.target.closest('[data-new-order]');
      if (th) {
        const k = th.dataset.sort;
        // Время, ожидание и разговор — сначала большие; остальное — по порядку
        if (callsView.sort === k) callsView.dir *= -1; else { callsView.sort = k; callsView.dir = ['at', 'wait', 'talk'].includes(k) ? -1 : 1; }
        drawList();
        $(`[data-sort="${k}"]`)?.focus();
      } else if (nw) { state.newOrderPhone = nw.dataset.newOrder; location.hash = '#/callcenter'; }
    });
    $('#period').addEventListener('change', (e) => {
      callsView.period = e.target.value;
      if (callsView.period === 'range' && !callsView.from && !callsView.to) callsView.from = callsView.to = isoDay(new Date());
      viewCalls(filter).catch(fail);
    });
    for (const [sel, key] of [['#d-from', 'from'], ['#d-to', 'to']]) $(sel).addEventListener('change', (e) => { callsView[key] = e.target.value; viewCalls(filter).catch(fail); });
  }

  // ---------- Карточка заявки ----------
  function eventHtml(e) {
    let text;
    if (e.kind === 'created') text = t('ev_created') + (e.text ? `<div class="ev-note">${esc(e.text)}</div>` : '');
    else if (e.kind === 'status') text = t('ev_status', { s: `<b>${t('lead_' + e.text)}</b>` });
    else if (e.kind === 'assigned') text = e.text ? t('ev_assigned', { name: `<b>${esc(e.text)}</b>` }) : t('ev_unassigned');
    else if (e.kind === 'edited') text = t('ev_edited');
    else if (e.kind === 'offer_sent') text = t('ev_offer_sent');
    else if (e.kind === 'receipt_final') text = t('ev_receipt_final') + (e.text ? `<div class="ev-note">${esc(e.text)}</div>` : '');
    else if (e.kind === 'pay_percent') text = t('ev_pay_percent', { p: `<b>${esc(e.text)}%</b>` });
    else if (e.kind === 'pay_method') text = t('ev_pay_method', { m: `<b>${esc(payName(e.text))}</b>` });
    else if (e.kind === 'receipt') text = t('ev_receipt') + (e.text ? `<div class="ev-note">${esc(e.text)}</div>` : '');
    else if (e.kind === 'cash') text = t('ev_cash', { p: fmt(Number(e.text) || 0) });
    else if (e.kind === 'cash_final' || e.kind === 'cash_final_del') text = t('ev_' + e.kind);
    else if (e.kind === 'receipt_del') text = t('ev_receipt_del') + (e.text ? `<div class="ev-note">${esc(e.text)}</div>` : '');
    else if (e.kind === 'design_sent') text = t('ev_design_sent');
    else if (e.kind === 'note_design') text = t('ev_note_design') + (e.text ? `<div class="ev-note">${esc(e.text)}</div>` : '');
    else if (e.kind === 'note_prod') text = t('ev_note_prod', { s: t('target_' + (e.text === 'cutter' ? 'cutter' : 'printer')) });
    else if (e.kind === 'prod') text = t('ev_prod', { s: `<b>${t('pst_' + e.text)}</b>` });
    else if (e.kind === 'design_meta') { const [tg, ...cm] = e.text.split('|'), note = cm.filter((x) => x.trim()).join('\n'); text = t('ev_design_meta') + (tg ? ': <b>' + tg.split(',').map((x) => t('target_' + x)).join(', ') + '</b>' : '') + (note ? '<div class="ev-note">' + esc(note) + '</div>' : ''); }
    else if (e.kind === 'design') text = t('ev_design', { s: `<b>${t('dst_' + e.text)}</b>` });
    else if (e.kind === 'prod_edited') text = t('ev_prod_edited', { s: t('target_' + (e.text === 'cutter' ? 'cutter' : 'printer')) });
    else if (e.kind === 'note_prod_m') text = t('ev_note_prod_m', { s: t('target_' + (e.text === 'cutter' ? 'cutter' : 'printer')) });
    else if (e.kind === 'note_file') text = t('ev_note_file');
    else if (e.kind === 'design_kp_sent') text = t('ev_design_kp_sent', { n: esc(e.text) });
    else if (e.kind === 'kp_confirmed') text = t('ev_kp_confirmed', { n: esc(e.text) });
    else if (e.kind === 'design_kp' || e.kind === 'design_final') text = t('ev_' + e.kind) + (e.text ? `<div class="ev-note">${esc(e.text)}</div>` : '');
    else if (e.kind === 'won') text = t('ev_won', { n: `<b>${esc(e.text)}</b>` });
    else if (e.kind === 'lost') {
      const i = e.text.indexOf('|');
      text = t('ev_lost', { r: `<b>${t('lost_' + e.text.slice(0, i))}</b>` }) + `<div class="ev-note">${esc(e.text.slice(i + 1))}</div>`;
    } else text = `<div class="ev-note">${esc(e.text)}</div>`;
    return `<li class="ev ev-${e.kind}"><div class="ev-head"><b>${esc(e.user_name || '—')}</b> <span class="muted small">${when(e.created_at)}</span></div><div>${text}</div></li>`;
  }

  async function askLost() {
    let values = { lost_reason: 'expensive', lost_comment: '' };
    for (;;) {
      const pending = ask({ title: t('lostTitle'), intro: t('lostIntro'), okText: t('lostConfirm'), danger: true, fields: [
        { name: 'lost_reason', label: t('lostReason'), value: values.lost_reason, options: LOST_CHOICES.map((x) => ({ value: x, label: t('lost_' + x) })) },
        { name: 'lost_comment', label: `${t('lostQ_' + values.lost_reason)} *`, type: 'textarea', value: values.lost_comment, placeholder: t('lostPh_' + values.lost_reason) },
      ] });
      // Вопрос к комментарию зависит от причины: «Дорого» → «Почему дорого?»
      const reasonEl = document.getElementById('dlg-lost_reason'), commentEl = document.getElementById('dlg-lost_comment');
      reasonEl.addEventListener('change', () => {
        document.querySelector('label[for="dlg-lost_comment"]').textContent = `${t('lostQ_' + reasonEl.value)} *`;
        commentEl.placeholder = t('lostPh_' + reasonEl.value);
      });
      const r = await pending;
      if (!r) return null;
      values = r;
      if (r.lost_comment.trim().length >= 3) return r;
      toast(t('err_lost_comment_required'), true);
    }
  }

  // ---------- Способ оплаты и чек ----------
  const PAY_METHODS = ['transfer', 'click', 'payme', 'uzum', 'cash'];
  const payLabel = (m) => (m === 'click' ? '<img class="pm-logo" src="/payments/logo-click.png" alt="Click">'
    : m === 'payme' ? '<img class="pm-logo" src="/payments/logo-payme.png" alt="Payme">'
    : m === 'uzum' ? '<img class="pm-logo" src="/payments/logo-uzum.png" alt="Uzum Bank">'
      : `<span class="pm-text">${t('pay_' + m)}</span>`);
  const payName = (m) => (m ? t('pay_' + m) : '');
  // Сколько процентов оплачено: 100%, если оплачено полностью (второй чек или 100% сразу)
  const paidPercent = (x) => (x.paid_full ? 100 : Number(x.pay_percent) || 0);
  // Плашка «Оплачено N%»: красная, пока не оплачено полностью, зелёная — когда 100%
  const paidBadge = (x, total) => {
    const p = paidPercent(x), full = p >= 100;
    return `<div class="paid-badge ${full ? 'ok' : 'bad'}">${t('paidPct', { p: fmt(p) })}${!full && total ? ` · ${t('paidLeft', { p: fmt(100 - p), s: money(total * (100 - p) / 100) })}` : ''}</div>`;
  };
  // Второй чек можно загрузить после первого, пока не оплачено 100% и проект не готов
  const canFinalReceipt = (x) => canProcessLeads() && !x.paid_full && Number(x.pay_percent) < 100 && !x.project_done
    && (x.receipts || []).some((r) => r.kind !== 'final');
  async function uploadFinalReceipts(leadId, files, st) {
    let ok = 0;
    for (const [i, f] of files.entries()) {
      if (st) st.textContent = t('receiptUploading', { i: i + 1, n: files.length });
      try {
        const file = f.type === 'application/pdf' ? f : await shrinkImage(f);
        const res = await fetch(`/api/leads/${leadId}/final-receipt`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), ...(i < files.length - 1 ? { 'X-More': '1' } : {}) }, body: file });
        if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error), { code: d.error }); }
        ok++;
      } catch (err) { toast(errText(err), true); }
    }
    if (ok) toast(t('receiptUploaded'));
    route();
  }
  // Наличные: запись об оплате без файла
  const isCash = (r) => r.mime === 'cash';
  // «Остаток получен наличными» — вместо второго чека
  const cashRestBtn = (x) => `<button type="button" data-cash-rest="${money((Number(x.total) || 0) * (100 - (Number(x.pay_percent) || 0)) / 100)}">${t('cashRest')}</button>`;
  function bindCashRest(root, leadId) {
    root.querySelector('[data-cash-rest]')?.addEventListener('click', async (e) => {
      if (!(await confirmBox(t('confirmCashRest', { s: e.target.closest('[data-cash-rest]').dataset.cashRest }), t('cashRestYes'), false))) return;
      try { await api('POST', `/api/leads/${leadId}/final-cash`, {}); toast(t('saved')); route(); } catch (err) { fail(err); }
    });
  }
  const confirmDelReceipt = (b) => confirmBox(t(b.hasAttribute('data-cash') ? 'confirmDeleteCash' : 'confirmDeleteReceipt'));
  function receiptsHtml(list, canDel) {
    if (!list.length) return `<div class="receipt-empty">${t('receiptNone')}</div>`;
    return `<div class="receipts">${list.map((r) => {
      const isPdf = r.mime === 'application/pdf';
      if (isCash(r)) return `<figure class="receipt" data-id="${r.id}">
        <div class="receipt-view cash"><span class="receipt-pdf cash">${t('pay_cash')}</span></div>
        <figcaption><span class="receipt-name">${t('cashNoReceipt')}</span><span class="muted small">${when(r.created_at)}${r.user_name ? ' · ' + esc(r.user_name) : ''}</span></figcaption>
        ${canDel && r.kind === 'final' ? `<button type="button" class="icon receipt-del" data-cash data-del-receipt="${r.id}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>` : ''}
      </figure>`;
      return `<figure class="receipt" data-id="${r.id}">
        <a href="/api/receipts/${r.id}" target="_blank" rel="noopener" class="receipt-view" title="${esc(t('receiptOpen'))}">
          ${isPdf ? '<span class="receipt-pdf">PDF</span>' : `<img src="/api/receipts/${r.id}" alt="${esc(r.original_name || t('receiptTitle'))}" loading="lazy">`}
        </a>
        <figcaption><span class="receipt-name">${esc(r.original_name || t('receiptTitle'))}</span><span class="muted small">${when(r.created_at)}${r.user_name ? ' · ' + esc(r.user_name) : ''}</span></figcaption>
        ${canDel ? `<button type="button" class="icon receipt-del" data-del-receipt="${r.id}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>` : ''}
      </figure>`;
    }).join('')}</div>`;
  }

  async function convertLead(lead) {
    if (!PAY_METHODS.includes(lead.pay_method) || !(lead.pay_percent > 0) || !lead.receipts || !lead.receipts.length) {
      toast(t(!PAY_METHODS.includes(lead.pay_method) ? 'err_pay_method_required' : !(lead.pay_percent > 0) ? 'err_pay_percent_required' : 'err_receipt_required'), true);
      location.hash = `#/lead/${lead.id}/payment`;
      return;
    }
    // Проект создаётся сразу: код — номер заявки, название — услуга и клиент (заполняет сервер)
    const { project_id, number } = await api('POST', `/api/leads/${lead.id}/convert`, {});
    toast(t('projectCreated', { n: number }));
    if (has('template')) location.hash = `#/template/${lead.id}`;
    else if (has('projects')) location.hash = `#/project/${project_id}`;
    else route();
  }

  // Детали заказа на печать и на резку (под карточкой клиента)
  const PRINT_MATERIALS = ['oracal', 'banner', 'vinyl', 'tumanka', 'mesh', 'a4'];
  const CUT_MATERIALS = ['acrylic', 'abs', 'foamex', 'alucobond'];
  const PRINT_WIDTHS = Array.from({ length: 22 }, (_, i) => Math.round((1.1 + i * 0.1) * 10) / 10);   // 1,1 … 3,2 м
  const ROLL_WIDTHS = [1.07, 1.27, 1.52];   // оракал и туманка
  const widthOptions = (list, cur) => `<option value="">${t('printWidthChoose')}</option>${list.map((w) => `<option value="${w}" ${Number(cur) === w ? 'selected' : ''}>${widthText(w)}</option>`).join('')}`;
  const PLOT_WIDTHS = [1.07, 1.27];   // плотерная резка — у всех материалов
  const printWidthsOf = (mat) => (['oracal', 'tumanka', 'mesh'].includes(mat) ? ROLL_WIDTHS : PRINT_WIDTHS);
  // Цвет акрила (резка) — ключ в cut_item; у старых заказов там название материала
  const ALU_COLORS = ['white', 'silver', 'gold', 'black', 'gray', 'red', 'blue', 'lightblue', 'green', 'yellow', 'orange', 'pink', 'purple', 'brown'];   // алюкабонд
  const ACRYL_COLORS = ['clear', 'white', 'black', 'red', 'blue', 'lightblue', 'green', 'yellow', 'orange', 'pink', 'purple', 'brown', 'gray', 'milky'];
  const colorText = (v) => (ACRYL_COLORS.includes(v) ? t('acol_' + v) : v);
  // Толщина акрила: 0,1 … 0,9 мм, затем 1 … 20 мм
  const ACRYL_THICK = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, ...Array.from({ length: 20 }, (_, i) => i + 1)];
  const mmText = (n) => t('mmN', { n: String(n).replace('.', ',') });
  const PRINT_FEATURES = ['light', 'block'];
  const PAPER_TYPES = ['matte', 'gloss'];   // бумага A4 — вместо ширины, цвета и задней части
  const featureOptions = (mat, cur) => `<option value="">${t('printBackChoose')}</option>${(mat === 'a4' ? PAPER_TYPES : PRINT_FEATURES).map((k) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${t((mat === 'a4' ? 'paper_' : 'pfeat_') + k)}</option>`).join('')}`;
  const featureShown = (mat, color) => mat === 'a4' || (mat === 'oracal' && !printBackShown(mat, color));
  const cutItemText = (d) => ((d.cut_material === 'acrylic' && ACRYL_COLORS.includes(d.cut_item)) || (d.cut_material === 'alucobond' && ALU_COLORS.includes(d.cut_item)) ? t('acol_' + d.cut_item) : d.cut_item);
  const ynHtml = (name, v, dis) => `<div class="segment yes-no" role="radiogroup" data-pyn="${name}">
      <label class="${v === 1 ? 'on' : ''}"><input type="radio" name="${name}" value="1" ${v === 1 ? 'checked' : ''} ${dis}> ${t('yes')}</label>
      <label class="${v === 0 ? 'on' : ''}"><input type="radio" name="${name}" value="0" ${v === 0 ? 'checked' : ''} ${dis}> ${t('no')}</label>
    </div>`;
  // Выпадающий список: материал печати, подложка, материал резки
  const selectHtml = (name, id, list, cur, dis, label, choose) => `<select id="${id}" name="${name}" data-sel="${name}" ${dis}><option value="">${t(choose)}</option>${list.map((k) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${t(label + k)}</option>`).join('')}</select>`;
  const PRINT_BACKS = ['white', 'black'];
  const PLOT_MATERIALS = ['tumanka', 'mount', 'oracal'];
  // Плотерная резка по оракалу — оракалы из раздела «Материалы»
  const ORACAL_RE = /оракал|oracal|orakal/i;
  function plotItemHtml(lead, mats, dis) {
    if (!lead.plot_material) return '';
    const width = `<label for="p-plotw">${t('printWidth', { m: t('plmat_' + lead.plot_material) })} *</label>
      <select id="p-plotw" name="plot_width" ${dis}>${widthOptions(PLOT_WIDTHS, lead.plot_width)}</select>`;
    if (lead.plot_material !== 'oracal') return width;
    return `<label for="p-plotitem">${t('oracalColor')} *</label><select id="p-plotitem" name="plot_item" ${dis}><option value="">${t('acrylColorChoose')}</option>
        ${ACRYL_COLORS.map((c) => `<option value="${c}" ${lead.plot_item === c ? 'selected' : ''}>${t('acol_' + c)}</option>`).join('')}</select>${width}`;
    const items = [...new Set((mats || []).filter((m) => ORACAL_RE.test(`${m.name} ${m.category || ''}`)).map((m) => m.name))];
    if (lead.plot_item && !items.includes(lead.plot_item)) items.unshift(lead.plot_item);
    if (!items.length) return `<label for="p-plotitem">${t('plotItem')} *</label><input id="p-plotitem" name="plot_item" maxlength="200" value="${esc(lead.plot_item || '')}" ${dis}><div class="muted small">${t('cutItemNone')}</div>`;
    return `<label for="p-plotitem">${t('plotItem')} *</label><select id="p-plotitem" name="plot_item" ${dis}><option value="">${t('plotItemChoose')}</option>
      ${items.map((n) => `<option value="${esc(n)}" ${lead.plot_item === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  }
  const metersText = (v) => t('widthM', { n: String(v).replace('.', ',') });
  // Акрил и ABS — названия из раздела «Материалы» (по названию или категории)
  const CUT_MATCH = { acrylic: /акрил|akril|acryl|оргстекл|plexi/i, abs: /\babs\b|абс/i };
  const cutItemsOf = (mats, kind) => [...new Set((mats || []).filter((m) => CUT_MATCH[kind] && CUT_MATCH[kind].test(`${m.name} ${m.category || ''}`)).map((m) => m.name))];
  function cutItemHtml(lead, mats, dis) {
    const kind = lead.cut_material;
    if (kind === 'foamex') return `<label for="p-thick">${t('cutThickness')} *</label><select id="p-thick" name="cut_thickness" ${dis}>
        <option value="">${t('cutThicknessChoose')}</option>${Array.from({ length: 20 }, (_, i) => i + 1).map((n) => `<option value="${n}" ${Number(lead.cut_thickness) === n ? 'selected' : ''}>${t('mmN', { n })}</option>`).join('')}</select>`;
    if (kind === 'alucobond') return `<label for="p-item">${t('aluColor')} *</label><select id="p-item" name="cut_item" ${dis}><option value="">${t('acrylColorChoose')}</option>
        ${ALU_COLORS.map((c) => `<option value="${c}" ${lead.cut_item === c ? 'selected' : ''}>${t('acol_' + c)}</option>`).join('')}</select>`;
    if (kind !== 'acrylic' && kind !== 'abs') return '';
    if (kind === 'acrylic') {
      return `<label for="p-item">${t('acrylColor')} *</label><select id="p-item" name="cut_item" ${dis}><option value="">${t('acrylColorChoose')}</option>
        ${ACRYL_COLORS.map((c) => `<option value="${c}" ${lead.cut_item === c ? 'selected' : ''}>${t('acol_' + c)}</option>`).join('')}</select>
        <label for="p-thick">${t('acrylThick')} *</label><select id="p-thick" name="cut_thickness" ${dis}><option value="">${t('cutThicknessChoose')}</option>
        ${ACRYL_THICK.map((n) => `<option value="${n}" ${Number(lead.cut_thickness) === n ? 'selected' : ''}>${mmText(n)}</option>`).join('')}</select>`;
    }
    const items = cutItemsOf(mats, kind);
    if (lead.cut_item && !items.includes(lead.cut_item)) items.unshift(lead.cut_item);
    if (!items.length) return `<label for="p-item">${t('cutItem_' + kind)} *</label><input id="p-item" name="cut_item" maxlength="200" value="${esc(lead.cut_item || '')}" ${dis}><div class="muted small">${t('cutItemNone')}</div>`;
    return `<label for="p-item">${t('cutItem_' + kind)} *</label><select id="p-item" name="cut_item" ${dis}><option value="">${t('cutItemChoose')}</option>
      ${items.map((n) => `<option value="${esc(n)}" ${lead.cut_item === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`;
  }
  const widthText = (v) => t('widthM', { n: String(v).replace('.', ',') });
  // Задняя часть: у всех, кроме туманки; у оракала — только у белого (у цветного вместо неё свойство)
  const printBackShown = (mat, color) => mat !== 'tumanka' && mat !== 'a4' && (mat !== 'oracal' || (color || 'white') === 'white');
  // Количество — у каждого материала
  const qtyText = (v) => String(v).replace('.', ',');
  // Список 1 … 100; прежнее значение не из списка остаётся в нём
  const qtyList = (cur) => { const l = Array.from({ length: 100 }, (_, i) => i + 1), c = Number(cur); return c > 0 && !l.includes(c) ? [c, ...l] : l; };
  const qtyHtml = (sec, d, dis) => `<label for="p-${sec}_qty">${t('qtyOf_' + sec)} *</label>
          <select id="p-${sec}_qty" name="${sec}_qty" ${dis}><option value="">${t('matQtyPh')}</option>${qtyList(d[sec + '_qty']).map((n) => `<option value="${n}" ${Number(d[sec + '_qty']) === n ? 'selected' : ''}>${qtyText(n)}</option>`).join('')}</select>`;
  const commentHtml = (sec, lead, dis) => `<label for="p-${sec}_comment">${t('prodComment')}</label>
          <textarea id="p-${sec}_comment" name="${sec}_comment" rows="2" maxlength="2000" placeholder="${esc(t('prodCommentPh'))}" ${dis}>${esc(lead[sec + '_comment'] || '')}</textarea>`;
  // Дополнительные материалы заказа: {print: [...], cut: [...], plot: [...]}
  const PROD_SECS = ['print', 'cut', 'plot'];
  function moreOf(d) {
    let v = d && d.prod_more;
    if (typeof v === 'string') { try { v = JSON.parse(v || '{}'); } catch { v = {}; } }
    return Object.fromEntries(PROD_SECS.map((sec) => [sec, v && Array.isArray(v[sec]) ? v[sec] : []]));
  }
  // Все материалы раздела: основной и дополнительные
  const matsOf = (sec, d) => (d[sec + '_need'] === 1 ? [d, ...moreOf(d)[sec].map((x) => ({ ...x, [sec + '_need']: 1 }))].filter((x) => x[sec + '_material']) : []);
  // Поля печати, резки и плотерной резки — в заказе и в форме «Отправить дополнительную информацию»
  const printFieldsHtml = (lead, dis) => `          <label for="p-mat">${t('printMaterial')} *</label>${selectHtml('print_material', 'p-mat', PRINT_MATERIALS, lead.print_material, dis, 'pmat_', 'printMaterialChoose')}
          <div class="print-width" ${lead.print_material ? '' : 'hidden'}>
            <label for="p-width" id="p-width-label" ${lead.print_material === 'a4' ? 'hidden' : ''}>${t('printWidth', { m: lead.print_material ? t('pmat_' + lead.print_material) : '' })} *</label>
            <select id="p-width" name="print_width" ${lead.print_material === 'a4' ? 'hidden' : ''} ${dis}>${widthOptions(printWidthsOf(lead.print_material), lead.print_width)}</select>
            <div class="print-color" ${lead.print_material === 'oracal' ? '' : 'hidden'}>
              <label for="p-color">${t('printColor')} *</label><select id="p-color" name="print_color" data-sel="print_color" ${dis}>
                ${ACRYL_COLORS.map((c) => `<option value="${c}" ${(lead.print_color || 'white') === c ? 'selected' : ''}>${t('acol_' + c)}</option>`).join('')}</select>
            </div>
            <div class="print-back" ${printBackShown(lead.print_material, lead.print_color) ? '' : 'hidden'}>
              <label for="p-back">${t('printBack')} *</label>${selectHtml('print_back', 'p-back', PRINT_BACKS, lead.print_back, dis, 'pback_', 'printBackChoose')}
            </div>
            <div class="print-feature" ${featureShown(lead.print_material, lead.print_color) ? '' : 'hidden'}>
              <label for="p-feat">${t(lead.print_material === 'a4' ? 'paperType' : 'printFeature')} *</label><select id="p-feat" name="print_feature" data-sel="print_feature" ${dis}>${featureOptions(lead.print_material, lead.print_feature)}</select>
              <p class="muted small a4-hint" ${lead.print_material === 'a4' ? '' : 'hidden'}>${t('a4Hint')}</p>
            </div>
          </div>
          ${qtyHtml('print', lead, dis)}`;
  const cutFieldsHtml = (lead, dis) => `          <label for="p-cutmat">${t('cutMaterial')} *</label>${selectHtml('cut_material', 'p-cutmat', CUT_MATERIALS, lead.cut_material, dis, 'cmat_', 'cutMaterialChoose')}
          <div class="cut-item">${cutItemHtml(lead, null, dis)}</div>
          ${qtyHtml('cut', lead, dis)}`;
  const plotFieldsHtml = (lead, dis) => `          <label for="p-plotmat">${t('plotMaterial')} *</label>${selectHtml('plot_material', 'p-plotmat', PLOT_MATERIALS, lead.plot_material, dis, 'plmat_', 'cutMaterialChoose')}
          <div class="plot-item">${plotItemHtml(lead, null, dis)}</div>
          ${qtyHtml('plot', lead, dis)}`;
  const prodFormHtml = (lead, dis) => {
    // «Добавить материал» — ещё один материал в самом заказе. У оплаченного заказа (до завершения) — кнопка «Сохранить» внизу
    const editable = !dis;
    const extra = (sec) => `<div class="mat-list" data-mats="${sec}"></div>
          ${editable ? `<div class="extra-send"><button type="button" class="mat-add" data-mat-add="${sec}">+ ${t('matAdd')}</button></div>` : ''}
          ${commentHtml(sec, lead, dis)}`;
    return `<form id="prod-form" class="prod-form" novalidate>
      <div class="card">
        <h2 class="prod-q">${t('printNeed')} *</h2>${ynHtml('print_need', lead.print_need, dis)}
        <div class="print-more" ${lead.print_need === 1 ? '' : 'hidden'}>
${printFieldsHtml(lead, dis)}
          ${extra('print')}
        </div>
      </div>
      <div class="card">
        <h2 class="prod-q">${t('cutNeed')} *</h2>${ynHtml('cut_need', lead.cut_need, dis)}
        <div class="cut-more" ${lead.cut_need === 1 ? '' : 'hidden'}>
${cutFieldsHtml(lead, dis)}
          ${extra('cut')}
        </div>
      </div>
      <div class="card">
        <h2 class="prod-q">${t('plotNeed')} *</h2>${ynHtml('plot_need', lead.plot_need, dis)}
        <div class="plot-more" ${lead.plot_need === 1 ? '' : 'hidden'}>
${plotFieldsHtml(lead, dis)}
          ${extra('plot')}
        </div>
      </div>
      <div class="error" id="prod-error"></div>
      ${editable && lead.status === 'won' ? `<div class="card prod-save"><div class="muted small">${t('prodWonHint')}</div><button type="button" class="primary" id="prod-save">${t('save')}</button></div>` : ''}
    </form>`;
  };
  // Ответы формы печати / резки: лишнее для выбранного материала убирается
  function prodClean(d) {
    const out = { print_need: d.print_need ?? null, print_material: d.print_material || '', print_width: d.print_width || '', print_back: d.print_back || '',
      print_color: d.print_color || '', print_feature: d.print_feature || '',
      cut_need: d.cut_need ?? null, cut_material: d.cut_material || '', cut_item: d.cut_item || '', cut_thickness: d.cut_thickness || '',
      plot_need: d.plot_need ?? null, plot_material: d.plot_material || '', plot_item: d.plot_item || '', plot_width: d.plot_width || '',
      print_comment: d.print_comment || '', cut_comment: d.cut_comment || '', plot_comment: d.plot_comment || '',
      print_qty: d.print_qty || '', cut_qty: d.cut_qty || '', plot_qty: d.plot_qty || '' };
    for (const sec of PROD_SECS) if (out[sec + '_need'] !== '1') out[sec + '_qty'] = '';
    if (out.print_material === 'a4') out.print_width = '';
    if (out.print_material !== 'oracal') out.print_color = '';
    if (!featureShown(out.print_material, out.print_color)) out.print_feature = '';
    if (!printBackShown(out.print_material, out.print_color)) out.print_back = '';
    if (out.print_need !== '1') { out.print_material = ''; out.print_width = ''; out.print_back = ''; out.print_color = ''; out.print_feature = ''; }
    if (out.cut_need !== '1') { out.cut_material = ''; out.cut_item = ''; out.cut_thickness = ''; }
    if (out.plot_need !== '1') { out.plot_material = ''; out.plot_item = ''; out.plot_width = ''; }
    if (out.plot_material !== 'oracal') out.plot_item = '';
    return out;
  }
  // Первый незаполненный обязательный ответ: [ключ ошибки, поле] или null
  const qtyMissing = (sec, d) => (parseNum(d[sec + '_qty']) > 0 && parseNum(d[sec + '_qty']) <= 100000 ? null : ['err_mat_qty_required', `[name="${sec}_qty"]`]);
  function prodMissing(d, sections = ['print', 'cut', 'plot']) {
    if (sections.includes('print')) {
      if (d.print_need == null) return ['err_print_need_required', '[data-pyn="print_need"]'];
      if (d.print_need === '1') {
        const back = printBackShown(d.print_material, d.print_color);
        if (!d.print_material) return ['err_print_material_required', '[name="print_material"]'];
        if (d.print_material === 'a4' && !d.print_feature) return ['err_paper_type_required', '[name="print_feature"]'];
        if (d.print_material !== 'a4' && !d.print_width) return ['err_print_width_required', '[name="print_width"]'];
        if (d.print_material === 'oracal' && !d.print_color) return ['err_print_color_required', '[name="print_color"]'];
        if (back && !d.print_back) return ['err_print_back_required', '[name="print_back"]'];
        if (d.print_material === 'oracal' && !back && !d.print_feature) return ['err_print_feature_required', '[name="print_feature"]'];
        const q = qtyMissing('print', d); if (q) return q;
      }
    }
    if (sections.includes('cut')) {
      if (d.cut_need == null) return ['err_cut_need_required', '[data-pyn="cut_need"]'];
      if (d.cut_need === '1') {
        if (!d.cut_material) return ['err_cut_material_required', '[name="cut_material"]'];
        if (['acrylic', 'abs', 'alucobond'].includes(d.cut_material) && !d.cut_item.trim()) return [d.cut_material === 'acrylic' ? 'err_acryl_color_required' : d.cut_material === 'alucobond' ? 'err_alu_color_required' : 'err_cut_item_required', '[name="cut_item"]'];
        if (['foamex', 'acrylic'].includes(d.cut_material) && !d.cut_thickness) return [d.cut_material === 'acrylic' ? 'err_acryl_thick_required' : 'err_cut_thickness_required', '[name="cut_thickness"]'];
        const q = qtyMissing('cut', d); if (q) return q;
      }
    }
    if (sections.includes('plot')) {
      if (d.plot_need == null) return ['err_plot_need_required', '[data-pyn="plot_need"]'];
      if (d.plot_need === '1') {
        if (!d.plot_material) return ['err_plot_material_required', '[name="plot_material"]'];
        if (d.plot_material === 'oracal' && !d.plot_item.trim()) return ['err_oracal_color_required', '[name="plot_item"]'];
        if (!d.plot_width) return ['err_print_width_required', '[name="plot_width"]'];
        const q = qtyMissing('plot', d); if (q) return q;
      }
    }
    return null;
  }
  // Выбрали материал или цвет — остальные поля формы меняются под него
  function syncProdSelect(form, el, mats, dis = '', fixIds = (h) => h) {
    const v = el.value, q = (x) => form.querySelector(x);
    // Цвет оракала: белый — задняя часть (белая / чёрная), цветной — свойство (светопропускающий или нет)
    const syncPrintBack = () => {
      const mat = q('[name="print_material"]').value, color = q('[name="print_color"]').value;
      q('.print-color').hidden = mat !== 'oracal';
      q('.print-back').hidden = !printBackShown(mat, color);
      q('.print-feature').hidden = !featureShown(mat, color);
    };
    if (el.dataset.sel === 'print_material') {
      q('.print-width').hidden = !v;
      q('.print-width > label').textContent = `${t('printWidth', { m: v ? t('pmat_' + v) : '' })} *`;
      const ws = q('[name="print_width"]'), keep = printWidthsOf(v).includes(Number(ws.value)) ? ws.value : '';
      ws.innerHTML = widthOptions(printWidthsOf(v), keep);
      ws.hidden = q('.print-width > label').hidden = v === 'a4';
      const fs = q('[name="print_feature"]');
      fs.innerHTML = featureOptions(v, fs.value);
      q('.a4-hint').hidden = v !== 'a4';
      q('.print-feature > label').textContent = `${t(v === 'a4' ? 'paperType' : 'printFeature')} *`;
      syncPrintBack();
    } else if (el.dataset.sel === 'print_color') {
      syncPrintBack();
    } else if (el.dataset.sel === 'cut_material') {
      q('.cut-item').innerHTML = fixIds(cutItemHtml({ cut_material: v, cut_item: '', cut_thickness: null }, mats, dis));
    } else if (el.dataset.sel === 'plot_material') {
      q('.plot-item').innerHTML = fixIds(plotItemHtml({ plot_material: v, plot_item: '', plot_width: null }, mats, dis));
    }
  }
  // Ещё один материал раздела: те же поля в отдельной форме (не смешиваются с основным материалом), ✕ — убрать
  let matBlockNo = 0;
  function addMatBlock(list, sec, data, mats, dis) {
    const pre = `m${++matBlockNo}-`, fixIds = (h) => h.replace(/(id|for)="p-/g, `$1="${pre}`);
    const form = document.createElement('form');
    form.className = 'extra-form mat-block';
    form.noValidate = true;
    form.dataset.sec = sec;
    form.dataset.uid = data.uid || Math.random().toString(36).slice(2, 10).padEnd(6, '0');   // постоянный номер материала — для калькуляции
    form.innerHTML = `<div class="mat-head"><h3></h3>${dis ? '' : `<button type="button" class="icon" data-mat-del title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>`}</div>
      ${fixIds({ print: printFieldsHtml, cut: cutFieldsHtml, plot: plotFieldsHtml }[sec](data, dis))}
      <div class="error extra-error"></div>`;
    if (sec === 'cut') form.querySelector('.cut-item').innerHTML = fixIds(cutItemHtml(data, mats, dis));
    const renumber = () => list.querySelectorAll('.mat-head h3').forEach((h, i) => { h.textContent = t('matN', { n: i + 2 }); });
    form.addEventListener('submit', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
    form.addEventListener('click', (ev) => { if (ev.target.closest('[data-mat-del]')) { form.remove(); renumber(); } });
    form.addEventListener('input', (ev) => { ev.target.classList.remove('invalid'); form.querySelector('.extra-error').textContent = ''; });
    form.addEventListener('change', (ev) => { ev.stopPropagation(); syncProdSelect(form, ev.target, mats, dis, fixIds); });
    list.append(form);
    renumber();
    return form;
  }
  const matBlockData = (form) => prodClean({ ...Object.fromEntries(new FormData(form)), [form.dataset.sec + '_need']: '1' });
  const secOnly = (sec, d) => Object.fromEntries(Object.entries(d).filter(([k]) => k.startsWith(sec + '_') && k !== sec + '_need'));
  // Детали этапа одной строкой: «Баннер · 3,2 м» / «Акрил — Акрил 3 мм» / «Фомекс · 10 мм»
  const qtyTail = (sec, d) => (d[sec + '_qty'] ? ` × ${qtyText(d[sec + '_qty'])}` : '');
  const matText = {
    print: (d) => `${t('pmat_' + d.print_material)}${d.print_width ? ` · ${widthText(d.print_width)}` : ''}${d.print_color ? ` · ${colorText(d.print_color)}` : ''}${d.print_back ? ` · ${t('pback_' + d.print_back)}` : ''}${d.print_feature ? ` · ${t('pfeat_' + d.print_feature)}` : ''}`,
    cut: (d) => `${t('cmat_' + d.cut_material)}${d.cut_item ? ` — ${cutItemText(d)}` : ''}${d.cut_thickness ? ` · ${mmText(d.cut_thickness)}` : ''}`,
    plot: (d) => `${t('plotShort')}: ${t('plmat_' + d.plot_material)}${d.plot_item ? ` — ${colorText(d.plot_item)}` : ''}${d.plot_width ? ` · ${widthText(d.plot_width)}` : ''}`,
  };
  const workDetailText = (sec, d) => (sec === 'cut' ? ['cut'] : ['print', 'plot'])
    .flatMap((x) => matsOf(x, d).map((m) => matText[x](m) + qtyTail(x, m))).join('; ');
  // Материалы заказа для коммерческого предложения: название на языке документа и количество.
  // key — сам материал без количества: по нему строка находит свой материал; одинаковые материалы складываются
  // Материалы заказа для калькуляции — каждый отдельно; key — как на сервере (calcMats): print или print:uid
  const calcMatsOf = (lead) => PROD_SECS.flatMap((sec) => (lead[sec + '_need'] !== 1 ? [] : [lead, ...moreOf(lead)[sec]].map((m, i) => (m[sec + '_material'] ? {
    key: i ? `${sec}:${m.uid || 'n' + i}` : sec, qty: Number(m[sec + '_qty']) || null,
    text: `${sec === 'print' ? t('printShort') + ': ' : sec === 'cut' ? t('cutShort') + ': ' : ''}${matText[sec](m)}`,
  } : null)).filter(Boolean)));
  function offerMats(lead, L) {
    const keep = state.lang, out = new Map();
    state.lang = L;
    try {
      for (const sec of PROD_SECS) for (const m of matsOf(sec, lead)) {
        const key = [sec, ...['material', 'item', 'width', 'color', 'thickness', 'back', 'feature'].map((k) => m[sec + '_' + k] ?? '')].join('|');
        const text = sec === 'print' ? `${t('printShort')}: ${matText.print({ ...m, print_back: '' })}` : sec === 'cut' ? `${t('cutShort')}: ${matText.cut(m)}` : matText.plot(m);
        const was = out.get(key), qty = Number(m[sec + '_qty']) || null;
        if (was) was.qty = was.qty != null || qty != null ? round2((was.qty || 0) + (qty || 0)) : null;
        else out.set(key, { key, text, qty });
      }
    } finally { state.lang = keep; }
    return [...out.values()];
  }
  // Строки для производства, проекта и профиля клиента: «Печать: Баннер, 3,2 м», «Резка: Акрил — …»
  // heads — заголовки «Детали заказа на печать / резку / плотерную резку» (у дизайнера все три в одном списке)
  function prodDetailsKv(d, heads = true) {
    const row = (k, v) => (v ? `<dt>${t(k)}</dt><dd>${v}</dd>` : '');
    const head = (k) => (heads ? `<dt class="kv-sec">${t(k)}</dt>` : '');
    const note = (v) => (v ? `<dt>${t('prodComment')}</dt><dd class="pre">${esc(v)}</dd>` : '');
    const rows = {
      print: (x) => row('pdMat', t('pmat_' + x.print_material)) + row('pdWidth', x.print_width ? widthText(x.print_width) : '')
        + row('pdColor', x.print_color ? esc(colorText(x.print_color)) : '') + row('pdBack', x.print_back ? t('pback_' + x.print_back) : '')
        + row(x.print_material === 'a4' ? 'paperTypeRow' : 'pdFeature', x.print_feature ? t('pfeat_' + x.print_feature) : ''),
      cut: (x) => row('cdMat', t('cmat_' + x.cut_material)) + row(x.cut_material === 'acrylic' ? 'cdColor' : x.cut_material === 'alucobond' ? 'cdAluColor' : 'cdItem', x.cut_item ? esc(cutItemText(x)) : '')
        + row('cdThick', x.cut_thickness ? mmText(x.cut_thickness) : ''),
      plot: (x) => row('plMatRow', t('plmat_' + x.plot_material)) + row('oracalColorRow', x.plot_item ? esc(colorText(x.plot_item)) : '')
        + row('pdWidth', x.plot_width ? widthText(x.plot_width) : '') + row('plMetersRow', x.plot_meters ? metersText(x.plot_meters) : ''),
    };
    let h = '';
    for (const sec of PROD_SECS) {
      const list = matsOf(sec, d);
      if (!list.length) continue;
      h += head(sec + 'Title') + list.map((x, i) => (i ? `<dt class="kv-sub">${t('matN', { n: i + 1 })}</dt>` : '')
        + rows[sec](x) + row('qtyOf_' + sec, x[sec + '_qty'] ? `<b>${qtyText(x[sec + '_qty'])}</b>` : '')).join('') + note(d[sec + '_comment']);
    }
    return h;
  }
  async function viewLead(id, tab = 'main') {
    if (!canProcessLeads()) { toast(t('leadNoAccess'), true); location.hash = '#/leads'; return; }
    if (!['main', 'calc', 'offer', 'payment'].includes(tab)) tab = 'main';
    const [lead, managers, mats] = await Promise.all([api('GET', `/api/leads/${id}`), api('GET', '/api/leads/managers'),
      tab === 'main' ? api('GET', '/api/materials').catch(() => []) : Promise.resolve([])]);
    const can = canProcessLeads();
    const closed = lead.status === 'won' || lead.status === 'lost';
    // Заказ от call-центра менеджер по продажам не меняет (кнопки «Изменить» нет); руководство — может
    const fromCallCenter = lead.creator_position === 'callcenter' && !isAdmin();
    const canEdit = !closed && !fromCallCenter && (can || (lead.created_by === state.user.id && lead.status === 'new'));
    const work = can && !closed;
    const offerSent = !!lead.offer_sent_at;
    const steps = ['new', 'in_work', 'offer', 'agreed', 'won'];
    // КП — необязательный этап: без него заявка идёт сразу к согласию клиента
    const at = { new: 0, in_work: offerSent ? 3 : 1, agreed: 3, won: 5, lost: -1 }[lead.status] ?? 0;
    const stepClass = (s, i) => (s === 'offer' && !offerSent ? (i < at ? 'skipped' : 'optional') : i < at ? 'done' : i === at ? 'on' : '');
    const btn = (attrs, key, cls = '') => `<button type="button" ${attrs} class="${cls}">${t(key)}</button>`;
    // Переход по этапам — кнопкой «Готово» внизу каждого шага; сверху только отказ и возврат в работу
    const actions = {
      new: [btn('data-lost', 'act_lost', 'danger')],
      in_work: [btn('data-lost', 'act_lost', 'danger')],
      agreed: [btn('data-st="in_work"', 'act_back'), btn('data-lost', 'act_lost', 'danger')],
      lost: [btn('data-st="in_work"', 'act_reopen')],
    }[lead.status];
    // Детали для дизайна необязательны и меняются, пока заказ не закрыт (дизайнер сразу видит изменения)
    const dis = work ? '' : 'disabled';
    // Печать, резку и плотерную резку можно менять и у оплаченного заказа — пока он не завершён
    const pdis = work || (can && lead.status === 'won' && !lead.project_done) ? '' : 'disabled';
    // КП готовится до оплаты: с этапа «В работе»
    // Вкладки появляются по шагам: новый заказ — только «Заказ»; «Готово» → калькуляция → КП → оплата
    const calcTab = lead.status !== 'new' || lead.items.length > 0;
    if (tab === 'calc' && !calcTab) tab = 'main';
    const offerTab = can && (!!lead.offer_open || ['agreed', 'won'].includes(lead.status) || !!lead.offer_sent_at);
    if (tab === 'offer' && !offerTab) tab = 'main';
    // Оплата — отдельная вкладка заявки: открывается, когда клиент согласен
    const payTab = can && (['agreed', 'won'].includes(lead.status) || lead.receipts.length > 0);
    if (tab === 'payment' && !payTab) tab = 'main';
    const payDone = !!(lead.pay_method && lead.pay_percent > 0 && lead.receipts.length);
    const payHtml = payTab ? `
      <div class="card receipt-card ${(lead.status === 'agreed' && !lead.receipts.length) || (lead.status === 'won' && !lead.paid_full) ? 'need' : ''}" id="receipt-card">
        <h2>${t('paymentTitle')} ${lead.status === 'won' && !lead.paid_full ? `<span class="tag red">${t('paidPct', { p: fmt(paidPercent(lead)) })}</span>` : lead.pay_method && lead.pay_percent > 0 && lead.receipts.length ? '<span class="tag ok">✓</span>' : ''}</h2>
        ${lead.status !== 'won' ? `<p class="muted small" style="margin:-4px 0 12px">${t('receiptHint')}</p>` : ''}
        <div class="pay-step">
          <div class="pay-step-title"><span class="step-no">1</span>${t('payMethod')}</div>
          <div class="pay-methods" role="radiogroup" aria-label="${esc(t('payMethod'))}">
            ${PAY_METHODS.map((m) => `<button type="button" class="pay-method ${lead.pay_method === m ? 'on' : ''}" data-pm="${m}" role="radio" aria-checked="${lead.pay_method === m}" aria-label="${esc(t('pay_' + m))}" ${work && lead.status === 'agreed' ? '' : 'disabled'}>${payLabel(m)}</button>`).join('')}
          </div>
        </div>
        <div class="pay-step ${lead.pay_method ? '' : 'locked'}">
          <div class="pay-step-title"><span class="step-no">2</span>${t('payPercent')}</div>
          ${(() => {
            const pct = lead.pay_percent, other = pct != null && pct !== 50 && pct !== 100;
            const on = work && lead.status === 'agreed' && lead.pay_method;
            return `<div class="pay-percents" role="radiogroup" aria-label="${esc(t('payPercent'))}">
              ${[50, 100].map((v) => `<button type="button" class="pay-method pct ${pct === v ? 'on' : ''}" data-pct="${v}" role="radio" aria-checked="${pct === v}" ${on ? '' : 'disabled'}>${v}%</button>`).join('')}
            </div>
            <div class="pct-other" id="pct-other" hidden>
              <label for="pct-input">${t('payPercentInput')}</label>
              <div class="pct-row"><input id="pct-input" inputmode="decimal" value="${other ? fmt(pct) : ''}" placeholder="30" ${on ? '' : 'disabled'}><span>%</span>${on ? `<button type="button" id="pct-save">${t('save')}</button>` : ''}</div>
            </div>
            ${pct > 0 && lead.total ? `<div class="pay-amount">${t('payAmount', { p: fmt(pct), s: money(lead.total * pct / 100) })}</div>` : ''}
            ${lead.pay_method ? '' : `<div class="muted small">${t('payMethodFirst')}</div>`}`;
          })()}
        </div>
        <div class="pay-step ${lead.pay_method && lead.pay_percent > 0 ? '' : 'locked'}">
          <div class="photos-head">
            <div class="pay-step-title"><span class="step-no">3</span>${t(lead.pay_method === 'cash' ? 'cashStep' : 'receiptTitle')}</div>
            ${work && lead.status === 'agreed' && lead.pay_method && lead.pay_method !== 'cash' && lead.pay_percent > 0 ? `<label class="upload-btn"><input type="file" id="rc-input" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden>${t('receiptUpload')}</label>` : ''}
          </div>
          ${lead.pay_method && lead.pay_percent > 0 ? '' : `<div class="muted small" style="margin-bottom:8px">${t(lead.pay_method === 'cash' ? 'cashPercentFirst' : 'payPercentFirst')}</div>`}
        <div class="muted small" id="rc-status"></div>
        ${lead.pay_method === 'cash' && !(lead.pay_percent > 0) ? '' : receiptsHtml(lead.receipts.filter((x) => x.kind !== 'final'), work && lead.status === 'agreed')}
        </div>
        ${lead.receipts.some((x) => x.kind !== 'final') ? `<div class="pay-step">
          <div class="photos-head">
            <div class="pay-step-title"><span class="step-no">4</span>${t('receiptSecond', { p: fmt(Math.max(0, 100 - (Number(lead.pay_percent) || 0))) })}</div>
            ${canFinalReceipt(lead) ? `<div class="pay-rest-btns"><label class="upload-btn"><input type="file" id="fr-lead-input" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden>${t('receiptSecondUpload')}</label>${cashRestBtn(lead)}</div>` : ''}
          </div>
          ${paidBadge(lead, lead.total)}
          <div class="muted small" id="fr-status"></div>
          ${Number(lead.pay_percent) >= 100 ? '' : receiptsHtml(lead.receipts.filter((x) => x.kind === 'final'), can && !lead.project_done)}
        </div>` : ''}
      </div>` : '';
    // Кнопка «Готово» внизу шага: заявка → калькуляция → КП → оплата → проект
    const nextKey = !work ? null
      : tab === 'main' ? (lead.status === 'new' ? 'nextTake' : 'nextToCalc')
      : tab === 'calc' ? 'nextToOffer'
      : tab === 'offer' ? (lead.status === 'agreed' ? 'nextToPayment' : 'nextAgreed')
      : tab === 'payment' && lead.status === 'agreed' ? 'nextCreateProject' : null;
    const nextHtml = nextKey ? `<div class="card step-next no-print">
        <div class="muted small">${t(nextKey + 'Hint')}</div>
        <button type="button" class="primary step-next-btn" id="step-next">✓ ${t('stepDone')}${tab === 'main' ? `<b class="step-send">· ${t('designSend')}</b>` : ''}<span>→ ${t(nextKey)}</span></button>
      </div>` : '';
    const main = shell('leads', `
      ${backButton('#/leads')}
      <div class="page-head">
        <div>
          <div class="muted"><a href="#/leads">${t('navLeads')}</a> · ${t('leadNo', { n: leadNo(lead.id) })} · ${when(lead.created_at)}${lead.creator_name ? ` · ${t('acceptedBy', { name: esc(lead.creator_name) })}` : ''}</div>
          <h1>${esc(leadClient(lead) || lead.phone)}</h1>
        </div>
        <div class="actions">
          ${canEdit ? `<button id="ld-edit">${t('edit')}</button>` : ''}
          ${isAdmin() ? `<button id="ld-del" class="danger">${t('delete')}</button>` : ''}
        </div>
      </div>
      <ol class="steps ${lead.status === 'lost' ? 'is-lost' : ''}">${steps.map((s, i) => `<li class="${stepClass(s, i)}">${t('step_' + s)}${s === 'offer' && !offerSent ? `<small>${t(i < at ? 'stepSkipped' : 'stepOptional')}</small>` : ''}</li>`).join('')}${lead.status === 'lost' ? `<li class="lost">${t('lead_lost')}</li>` : ''}</ol>
      ${lead.status === 'lost' ? `<div class="card banner banner-lost"><b>${t('lostReason')}: ${t('lost_' + lead.lost_reason)}</b><p>${esc(lead.lost_comment)}</p><div class="muted small">${when(lead.closed_at)}</div></div>` : ''}
      ${lead.status === 'won' ? `<div class="card banner banner-won"><b>${t('leadWon')}</b>${lead.project_id && has('projects') ? ` <a class="btn-link" href="#/project/${lead.project_id}">${t('openProject', { n: esc(lead.project_number) })}</a>` : ''}${!has('projects') && has('template') ? ` <a class="btn-link" href="#/template/${Number(lead.id)}">${t('navTemplate')}</a>` : ''}</div>` : ''}
      ${can && actions ? `<div class="card lead-actions"><div class="muted">${t(lead.status === 'lost' ? 'hint_lost' : 'hint_flow')}</div><div class="form-actions">${actions.join('')}</div></div>` : ''}
      <nav class="tabs tabs-big" role="tablist">
        <a role="tab" href="#/lead/${id}" class="${tab === 'main' ? 'on' : ''}" aria-selected="${tab === 'main'}">${t('tabLead')}</a>
        ${calcTab ? `<a role="tab" href="#/lead/${id}/calc" class="${tab === 'calc' ? 'on' : ''}" aria-selected="${tab === 'calc'}">${t('tabCalc')} <span class="count" id="lead-total">${lead.total ? money(lead.total) : lead.items.length}</span></a>` : ''}
        ${offerTab ? `<a role="tab" href="#/lead/${id}/offer" class="${tab === 'offer' ? 'on' : ''}" aria-selected="${tab === 'offer'}">${t('tabOffer')}${lead.offer ? ' <span class="count">✓</span>' : ''}</a>` : ''}
        ${payTab ? `<a role="tab" href="#/lead/${id}/payment" class="${tab === 'payment' ? 'on' : ''} ${lead.paid_full && lead.status === 'won' ? 'pay-ok' : 'pay-bad'}" aria-selected="${tab === 'payment'}">${t('paymentTitle')} <span class="count ${lead.paid_full && lead.status === 'won' ? '' : 'warn'}">${lead.status === 'won' ? fmt(paidPercent(lead)) + '%' : payDone ? '✓' : '!'}</span></a>` : ''}
      </nav>
      ${tab === 'calc' ? `<div id="lead-calc"></div>${nextHtml}` : tab === 'offer' ? `<div id="lead-offer"></div>${nextHtml}` : tab === 'payment' ? payHtml + nextHtml : `
      <div class="lead-grid">
        <div class="lead-side">
        <div class="card">
          <h2>${t('clientCard')}</h2>
          <dl class="kv">
            <dt>${t('clientName')}</dt><dd>${esc(lead.client_name || '—')}</dd>
            <dt>${t('clientType')}</dt><dd><span class="tag ${(lead.client_type || (lead.company ? 'company' : 'private')) === 'company' ? 'type-company' : ''}">${t('clientType_' + (lead.client_type || (lead.company ? 'company' : 'private')))}</span></dd>
            ${lead.company ? `<dt>${t('company')}</dt><dd>${esc(lead.company)}</dd>` : ''}
            <dt>${t('clientPhone')}</dt><dd><a href="tel:${esc(telHref(lead.phone))}">${esc(lead.phone)}</a></dd>
            <dt>${t('service')}</dt><dd><b>${esc(lead.service)}</b></dd>
            <dt>${t('source')}</dt><dd>${t('src_' + lead.source)}</dd>
            <dt>${t('manager')}</dt><dd class="${lead.manager_name ? '' : 'muted'}">${esc(lead.manager_name || t('notAssigned'))}</dd>
          </dl>
          ${lead.operator_note ? `<div class="note"><div class="muted small">${t('operatorNote')}</div>${esc(lead.operator_note)}</div>` : ''}
          <div class="form-actions"><a class="btn-link call" href="tel:${esc(telHref(lead.phone))}">${t('callClient')}</a></div>
        </div>
        ${prodFormHtml(lead, pdis)}
        </div>
        <form class="card" id="work-form" novalidate>
          <h2 class="details-title">${t('details')}</h2>
          ${!can ? `<p class="muted small">${t('managerOnly')}</p>` : ''}
          <div class="form-grid">
            <div class="wide"><label for="w-details">${t('detailsAgreed')}</label><textarea id="w-details" name="details" rows="4" placeholder="${esc(t('detailsPh'))}" ${dis}>${esc(lead.details)}</textarea></div>
            <div class="wide" id="size-mats">${sizeMatHtml(lead, '', dis)}</div>
            <div><label for="w-days">${t('prodDays')}</label><select id="w-days" name="prod_days" ${dis}>
              <option value="" ${lead.prod_days ? '' : 'selected'}>${t('prodDaysChoose')}</option>
              ${Array.from({ length: 30 }, (_, i) => i + 1).map((n) => `<option value="${n}" ${Number(lead.prod_days) === n ? 'selected' : ''}>${t('prodDaysN', { n })}</option>`).join('')}
            </select></div>
            ${installFieldsHtml(lead, work, can && canInstallEdit(lead))}
            <div class="wide"><span class="label">${t('designNeed')}</span>
              <div class="segment yes-no" role="radiogroup" data-yn="design_need">
                <label class="${lead.design_need === 1 ? 'on' : ''}"><input type="radio" name="design_need" value="1" ${lead.design_need === 1 ? 'checked' : ''} ${dis}${lead.design_status ? ' disabled' : ''}> ${t('yes')}</label>
                <label class="${lead.design_need === 0 ? 'on' : ''}"><input type="radio" name="design_need" value="0" ${lead.design_need === 0 ? 'checked' : ''} ${dis}${lead.design_status ? ' disabled' : ''}> ${t('no')}</label>
              </div></div>
            <div class="wide design-sample-q" ${lead.design_need == null ? 'hidden' : ''}><span class="label">${t('designSample')}</span>
              <div class="segment yes-no" role="radiogroup" data-yn="design_sample">
                <label class="${lead.design_sample === 1 ? 'on' : ''}"><input type="radio" name="design_sample" value="1" ${lead.design_sample === 1 ? 'checked' : ''} ${dis}> ${t('yes')}</label>
                <label class="${lead.design_sample === 0 ? 'on' : ''}"><input type="radio" name="design_sample" value="0" ${lead.design_sample === 0 ? 'checked' : ''} ${dis}> ${t('no')}</label>
              </div></div>
            <div class="wide design-samples" ${lead.design_need != null && lead.design_sample === 1 ? '' : 'hidden'}>
              <div class="photos-head"><span class="muted small">${t('designSampleHint')}</span>${work ? `<label class="upload-btn"><input type="file" id="ds-sample" multiple hidden>${t('designSampleUpload')}</label>` : ''}</div>
              <div class="muted small" id="ds-sample-status"></div>
              ${designFilesHtml(lead.design_samples || [], designFileUrl, work ? 'data-del-sample' : '')}
            </div>
            ${lead.design_status ? `<div class="wide design-send">
              ${lead.design_status ? `<div class="design-state"><span class="tag ${lead.design_status === 'done' ? 'ok' : lead.design_status === 'new' ? 'lead-new' : 'lead-in_work'}">${t('designStatusLabel')}: ${t('dst_' + lead.design_status)}</span> <span class="muted small">${t('designSent', { d: when(lead.design_sent_at) })}${lead.designer_name ? ' · ' + esc(lead.designer_name) : ''}</span></div>
                ${lead.design_target ? `<div class="small" style="margin-top:6px">${t('designTarget')}: <b>${(lead.design_targets || lead.design_target).split(',').filter(Boolean).map((x) => t('target_' + x)).join(', ')}</b></div>` : ''}
                ${lead.prod_status ? `<div class="design-state" style="margin-top:8px"><span class="tag ${lead.prod_status === 'done' ? 'ok' : lead.prod_status === 'new' ? 'lead-new' : 'lead-in_work'}">${t('target_' + lead.design_target)}: ${t('pst_' + lead.prod_status)}</span>${lead.worker_name ? ` <span class="muted small">${esc(lead.worker_name)}</span>` : ''}</div>` : ''}
                ${(lead.prod_extra || []).map((x) => `<div class="design-state" style="margin-top:6px"><span class="tag ${x.status === 'done' ? 'ok' : x.status === 'new' ? 'lead-new' : 'lead-in_work'}">${t('target_' + (x.kind === 'cutter' ? 'cutter' : 'printer'))}: ${t('pst_' + x.status)}</span></div>`).join('')}
                ${(lead.prod_results || []).length ? `<div class="muted small" style="margin-top:10px">${t('resultTitle')}</div>${designFilesHtml(lead.prod_results, designFileUrl)}` : ''}
                ${lead.design_comment ? `<div class="note"><div class="muted small">${t('designCommentFor_printer')}</div>${esc(lead.design_comment)}</div>` : ''}
                ${lead.design_comment_cut ? `<div class="note"><div class="muted small">${t('designCommentFor_cutter')}</div>${esc(lead.design_comment_cut)}</div>` : ''}
                ${(lead.design_kp || []).length || (lead.design_finals || []).length ? `<div class="muted small" style="margin-top:10px">${t('designFromDesigner')}</div>${designFilesHtml(lead.design_kp || [], leadPhotoUrl)}${finalGroups(lead).filter((g) => g.files.length).map((g) => `<div class="small" style="margin:10px 0 6px"><b>${g.title}</b></div>${designFilesHtml(g.files, designFileUrl)}`).join('')}` : ''}
                ${notesHtml(lead.notes)}
                ${can && lead.status !== 'lost' && !lead.project_done ? noteBoxHtml(false) : ''}`
                : ''}
            </div>` : ''}
          </div>
          <div class="error" id="work-error"></div>
        </form>
      </div>
      <div class="card">
        <h2>${t('history')}</h2>
        <form id="cm-form" class="cm-form" novalidate><input name="text" placeholder="${esc(t('commentPh'))}" autocomplete="off" aria-label="${esc(t('commentPh'))}"><button type="submit">${t('addComment')}</button></form>
        <ul class="timeline">${lead.events.map(eventHtml).join('')}</ul>
      </div>`}`);
    // На вкладке «Заявка» кнопка «Готово» — сразу под данными клиента и работой менеджера
    if (tab === 'main' && nextHtml) main.querySelector('.lead-grid')?.insertAdjacentHTML('afterend', nextHtml);

    let offerCtl = null, calcCtl = null;
    if (tab === 'offer' && lead.project_done) {
      // Заказ завершён: коммерческое предложение — только просмотр и PDF
      const box = main.querySelector('#lead-offer');
      if (lead.offer && lead.offer !== '{}') projectOfferView({ lead_offer: lead.offer, items: lead.items, margin: lead.margin, vat_on: lead.vat_on, discount_on: lead.discount_on, discount: lead.discount, lead_id: lead.id, client_name: lead.company || lead.client_name, name: lead.service, number: lead.project_number || leadNo(lead.id) }, box);
      else box.innerHTML = `<div class="card empty-state no-offer"><h2>${t('noOfferTitle')}</h2><p class="muted">${t('noOfferText')}</p></div>`;
    } else if (tab === 'offer') {
      // Исполнитель в КП — менеджер, принявший заказ (не меняется вручную)
      const mgr = lead.manager_id ? ([lead.manager_first, lead.manager_last].filter(Boolean).join(' ') || lead.manager_name || '') : '';
      const doc = { id: lead.id, name: lead.service, number: leadNo(lead.id), client_name: lead.company || lead.client_name, items: lead.items, margin: lead.margin, vat_on: lead.vat_on, discount_on: lead.discount_on, discount: lead.discount, offer: lead.offer,
        executor: mgr || null, executorPhone: mgr ? (lead.manager_phone || '') : null };
      offerCtl = tabOffer(doc, main.querySelector('#lead-offer'), {
        saveOffer: (o) => api('PUT', `/api/leads/${id}/offer`, { offer: o }),
        uploadUrl: `/api/leads/${id}/photos`,
        photoUrl: (pid) => `/api/lead-photos/${pid}`,
        deletePhoto: (pid) => api('DELETE', `/api/lead-photos/${pid}`),
        reload: () => api('GET', `/api/leads/${id}`),
        markSent: () => api('POST', `/api/leads/${id}/offer-sent`),
        closed: lead.status === 'lost',
        orderMats: lead,
        canUpload: lead.design_need === 1 ? false : lead.design_need === 0 ? true : null,
        designConfirm: lead.design_status && lead.status !== 'lost' ? { at: lead.design_confirmed_at, ids: (() => { try { const v = JSON.parse(lead.design_confirmed || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } })(),
          variants: Object.fromEntries((lead.design_kp || []).filter((f) => f.variant).map((f) => [f.id, f.variant])), send: (ids) => api('POST', `/api/leads/${id}/design-confirm`, { ids }) } : null,
        sentHtml: offerSent ? `<span class="tag ok offer-sent-tag">✓ ${t('offerSentAt', { d: when(lead.offer_sent_at) })}</span>` : '',
      });
      if (lead.status === 'in_work' && !offerSent) {
        main.querySelector('#lead-offer').insertAdjacentHTML('afterbegin', `<div class="card offer-steps-hint"><b>${t('offerFlowTitle')}</b><ol><li>${t('offerFlow1')}</li><li>${t('offerFlow2')}</li><li>${t('offerFlow3')}</li></ol></div>`);
      }
    }

    if (tab === 'calc') {
      const totalEl = main.querySelector('#lead-total');
      calcCtl = await tabCalc(lead, main.querySelector('#lead-calc'), {
        save: (data) => api('PUT', `/api/leads/${id}`, data),
        itemsUrl: `/api/leads/${id}/items`,
        itemUrl: (itemId) => `/api/lead-items/${itemId}`,
        reload: async () => (await api('GET', `/api/leads/${id}`)).items,
        resetMargins: () => api('POST', `/api/leads/${id}/reset-margins`),
        readOnly: !work,
        orderMats: lead,
        onTotal: (sum) => { totalEl.textContent = money(sum); },
      });
    }

    const wForm = main.querySelector('#work-form');
    const pForm = main.querySelector('#prod-form');
    const matBlocks = (sec) => [...pForm.querySelectorAll(`[data-mats="${sec}"] > .mat-block`)];
    const prodData = () => {
      if (!pForm) return {};
      const d = prodClean(Object.fromEntries(new FormData(pForm)));
      d.prod_more = Object.fromEntries(PROD_SECS.map((sec) => [sec, d[sec + '_need'] === '1' ? matBlocks(sec).map((f) => ({ uid: f.dataset.uid, ...secOnly(sec, matBlockData(f)) })) : []]));
      return d;
    };
    // Обязательные ответы: нужна ли печать / резка и, при «Да», материал, ширина, материал резки, толщина
    const prodCheck = () => {
      const data = prodData();
      let errEl = main.querySelector('#prod-error'), miss = null, box = pForm;
      errEl.textContent = '';
      // По разделам: сначала основной материал, затем дополнительные
      for (const sec of PROD_SECS) {
        miss = prodMissing(data, [sec]);
        if (!miss && data[sec + '_need'] === '1') for (const f of matBlocks(sec)) {
          miss = prodMissing(matBlockData(f), [sec]);
          if (miss) { box = f; errEl = f.querySelector('.extra-error'); break; }
        }
        if (miss) break;
      }
      // Нужна услуга дизайнера — выбрать хотя бы одну: печать, резка или плотерная резка
      if (!miss && (work ? workData().design_need === '1' : lead.design_need === 1) && !PROD_SECS.some((sec) => data[sec + '_need'] === '1')) {
        errEl.textContent = t('err_services_required');
        PROD_SECS.forEach((sec) => pForm.querySelector(`[data-pyn="${sec}_need"]`).classList.add('invalid'));
        errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return false;
      }
      if (!miss) return true;
      const el = box.querySelector(miss[1]);
      errEl.textContent = t(miss[0]);
      el?.classList.add('invalid');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return false;
    };
    if (pForm) {
      pForm.querySelector('.cut-item').innerHTML = cutItemHtml(lead, mats, pdis);
      pForm.querySelector('.plot-item').innerHTML = plotItemHtml(lead, mats, pdis);
      for (const [sec, list] of Object.entries(moreOf(lead))) for (const d of list) addMatBlock(pForm.querySelector(`[data-mats="${sec}"]`), sec, d, mats, pdis);
      pForm.addEventListener('submit', (ev) => ev.preventDefault());   // Enter в поле количества не перезагружает страницу
      pForm.addEventListener('input', (ev) => ev.target.classList.remove('invalid'));
      pForm.addEventListener('click', (ev) => {
        const add = ev.target.closest('[data-mat-add]');
        if (add) {
          const sec = add.dataset.matAdd, list = pForm.querySelector(`[data-mats="${sec}"]`);
          if (list.children.length >= 20) return;
          addMatBlock(list, sec, {}, mats, '').querySelector('select')?.focus();
          return;
        }
      });
      pForm.addEventListener('change', (ev) => {
        ev.target.closest('.invalid')?.classList.remove('invalid');
        main.querySelector('#prod-error').textContent = '';
        const g = ev.target.closest('[data-pyn]');
        if (g) {
          const v = ev.target.value;
          g.querySelectorAll('label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
          pForm.querySelectorAll('[data-pyn].invalid').forEach((x) => x.classList.remove('invalid'));
          if (g.dataset.pyn === 'print_need') pForm.querySelector('.print-more').hidden = v !== '1';
          else if (g.dataset.pyn === 'cut_need') pForm.querySelector('.cut-more').hidden = v !== '1';
          else if (g.dataset.pyn === 'plot_need') pForm.querySelector('.plot-more').hidden = v !== '1';
          return;
        }
        syncProdSelect(pForm, ev.target, mats, pdis);
      });
    }
    const workData = () => {
      if (!wForm) return {};
      const d = Object.fromEntries(new FormData(wForm));
      if (!('install' in d)) d.install = null;          // «Да/Нет» ещё не выбрано
      for (const k of ['design_need', 'design_sample']) if (!(k in d)) d[k] = null;
      for (const k of Object.keys(d)) if (/^sz\d+_/.test(k)) delete d[k];
      // Материалы с размерами: первый — в самом заказе, остальные — списком
      const [first, ...more] = [...wForm.querySelectorAll('.size-mat')].map((box) => {
        const x = Object.fromEntries(['size_name', 'size_w', 'size_h', 'size2_w', 'size2_h'].map((k) => [k, sizeField(box, k)?.value.trim() ?? '']));
        x.size_extra = box.querySelector('.size-extra-q input:checked')?.value ?? null;
        if (x.size_extra !== '1') { x.size2_w = ''; x.size2_h = ''; }
        return x;
      });
      Object.assign(d, first, { size_more: more });
      if (d.install !== '1') d.install_location = '';
      return d;
    };
    // Установка: «Да» — появляется поле локации клиента
    if (wForm) bindInstallFields(wForm, id);
    // strict — для «Готово» и «Сохранить»: срок изготовления и «Нужна установка?» обязательны (отказ их не требует)
    const saveWork = async (silent, strict) => {
      if (!work || !wForm) return true;
      // Детали для дизайна — необязательные; обязательны только ответы о печати и резке
      if (strict && pForm && !prodCheck()) return false;
      const data = { ...workData(), ...prodData() };
      try {
        const res = await api('PUT', `/api/leads/${id}`, data);
        if (res.recalc) toast(t('calcRecalc'));
        if (!silent) { toast(t('saved')); route(); }
        return true;
      } catch (err) { main.querySelector('#work-error').textContent = errText(err); return false; }
    };
    wForm?.addEventListener('submit', (ev) => { ev.preventDefault(); saveWork(false, true); });
    main.querySelector('#prod-save')?.addEventListener('click', async (ev) => {
      if (!prodCheck()) return;
      const b = ev.currentTarget;
      b.disabled = true;
      try { const r = await api('PUT', `/api/leads/${id}/prod`, prodData()); toast(t(r.finished ? 'installFinished' : 'saved')); refreshBadge(); route(); }
      catch (err) { b.disabled = false; main.querySelector('#prod-error').textContent = errText(err); }
    });
    // Материалы с размерами: «+ Добавить материал» — ещё одна такая же форма
    const sizeMats = wForm?.querySelector('#size-mats');
    if (sizeMats) {
      let sizeNo = 0;
      const renumber = () => sizeMats.querySelectorAll('.mat-head h3').forEach((h, i) => { h.textContent = t('matN', { n: i + 2 }); });
      const addSize = (v) => {
        sizeMats.insertAdjacentHTML('beforeend', sizeMatHtml(v, `sz${++sizeNo}_`, dis));
        drawSizeArea(sizeMats.lastElementChild);
        renumber();
        return sizeMats.lastElementChild;
      };
      sizeMoreOf(lead).forEach(addSize);
      drawSizeArea(sizeMats.firstElementChild);
      sizeMats.addEventListener('input', (ev) => drawSizeArea(ev.target.closest('.size-mat')));
      sizeMats.addEventListener('change', (ev) => {
        const g = ev.target.closest('.size-extra-q'), box = ev.target.closest('.size-mat');
        if (!g) return;
        g.querySelectorAll('label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
        const yes = ev.target.value === '1';
        box.querySelector('.size-extra').hidden = !yes;
        if (yes) sizeField(box, 'size2_w').focus();
      });
      sizeMats.addEventListener('click', (ev) => { if (ev.target.closest('[data-size-del]')) { ev.target.closest('.size-mat').remove(); renumber(); } });
    }
    // Дизайн: «Да/Нет» — показать загрузку примера и кнопку «Отправить дизайнеру»
    wForm?.addEventListener('change', (ev) => {
      const g = ev.target.closest('[data-yn]');
      if (!g || !['design_need', 'design_sample'].includes(g.dataset.yn)) return;
      g.querySelectorAll('label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
      const yes = ev.target.value === '1';
      if (g.dataset.yn === 'design_need') {
        // Сначала «Нужна дизайнерская услуга?», после ответа — «Есть пример или готовый дизайн?»
        wForm.querySelector('.design-sample-q').hidden = false;
        wForm.querySelector('.design-samples').hidden = wForm.querySelector('input[name="design_sample"]:checked')?.value !== '1';
      } else wForm.querySelector('.design-samples').hidden = !yes;
    });
    wForm?.querySelector('#ds-sample')?.addEventListener('change', async (e) => {
      const files = [...e.target.files]; e.target.value = '';
      if (!(await saveWork(true, false))) return;
      await uploadDesignFiles(`/api/leads/${id}/design-files`, files, wForm.querySelector('#ds-sample-status'));
      if (wForm.isConnected) route();   // пока шёл большой файл, могли открыть другую страницу
    });
    wForm?.addEventListener('click', async (e) => {
      const del = e.target.closest('[data-del-sample]');
      if (del) {
        if (!(await confirmBox(t('confirmDeletePhoto')))) return;
        if (!(await saveWork(true, false))) return;
        try { await api('DELETE', `/api/design-files/${del.dataset.delSample}`); route(); } catch (err) { fail(err); }
        return;
      }
    });
    bindNoteBox(main, `/api/leads/${id}/design-notes`);
    wForm?.addEventListener('change', (ev) => { ev.target.closest('.invalid, select')?.classList.remove('invalid'); if (ev.target.name === 'install') wForm.querySelector('.yes-no').classList.remove('invalid'); });

    main.querySelector('.lead-actions')?.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.go) { location.hash = b.dataset.go; return; }
      try {
        if (b.dataset.st) {
          if (!(await saveWork(true))) return;
          await api('POST', `/api/leads/${id}/status`, { status: b.dataset.st });
          toast(t('saved'));
          refreshBadge();
          if (b.dataset.st === 'agreed') location.hash = `#/lead/${id}/payment`; else route();
        } else if (b.hasAttribute('data-lost')) {
          const r = await askLost();
          if (!r) return;
          if (!(await saveWork(true))) return;
          await api('POST', `/api/leads/${id}/status`, { status: 'lost', ...r });
          toast(t('leadLostSaved'));
          refreshBadge();
          route();
        } else if (b.hasAttribute('data-convert')) {
          if (!(await saveWork(true))) return;
          await convertLead(lead);
        }
      } catch (err) { fail(err); }
    });

    main.querySelector('#ld-edit')?.addEventListener('click', async () => {
      const curType = lead.client_type || (lead.company ? 'company' : 'private');
      const pending = ask({ title: t('editLead'), fields: [
        { name: 'phone', label: `${t('clientPhone')} *`, value: lead.phone, type: 'tel' },
        { name: 'client_type', label: `${t('clientType')} *`, value: curType, options: [{ value: 'private', label: t('clientType_private') }, { value: 'company', label: t('clientType_company') }] },
        { name: 'company', label: `${t('companyName')} *`, value: lead.company },
        { name: 'client_name', label: t('clientName'), value: lead.client_name },
        { name: 'service', label: `${t('service')} *`, value: lead.service },
        { name: 'source', label: t('sourceAsk'), value: lead.source, options: [...LEAD_CHOICES, ...(LEAD_CHOICES.includes(lead.source) ? [] : [lead.source])].map((s) => ({ value: s, label: t('src_' + s) })) },
        { name: 'operator_note', label: t('operatorNote'), value: lead.operator_note, type: 'textarea', rows: 3 },
      ] });
      // Поле «Название компании» видно только при типе «Компания»
      const typeEl = document.getElementById('dlg-client_type'), compEl = document.getElementById('dlg-company');
      const syncType = () => { const on = typeEl.value === 'company'; compEl.closest('.field').hidden = !on; compEl.disabled = !on; };
      typeEl.addEventListener('change', syncType); syncType();
      const r = await pending;
      if (!r) return;
      r.company = r.company || '';
      try { await api('PUT', `/api/leads/${id}`, r); toast(t('saved')); route(); } catch (err) { fail(err); }
    });
    main.querySelector('#step-next')?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        if (tab === 'main') {
          const toForm = () => (main.querySelector('#prod-form .invalid') || main.querySelector('#work-form'))?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (!(await saveWork(true, true))) { toForm(); return; }
          // Нужна услуга дизайнера — информация сразу уходит дизайнеру
          if (!lead.design_status && workData().design_need === '1') {
            try { const r = await api('POST', `/api/leads/${id}/design-send`); toast(t(r && r.already ? 'designUpdatedOk' : 'designSentOk')); lead.design_status = lead.design_status || 'new'; }
            catch (err) { main.querySelector('#work-error').textContent = errText(err); toForm(); return; }
          }
          if (lead.status === 'new') await api('POST', `/api/leads/${id}/status`, { status: 'in_work' });
          refreshBadge();
          location.hash = `#/lead/${id}/calc`;
        } else if (tab === 'calc') {
          const miss = lead.calc_check && calcCtl ? calcCtl.missing() : '';
          if (miss) { toast(miss, true); calcCtl.show(); return; }
          const badDisc = calcCtl ? await calcCtl.discount() : '';
          if (badDisc) { toast(badDisc, true); return; }
          if (lead.status === 'new') await api('POST', `/api/leads/${id}/status`, { status: 'in_work' });
          if (!lead.offer_open) await api('PUT', `/api/leads/${id}`, { offer_open: 1 });
          location.hash = `#/lead/${id}/offer`;
        } else if (tab === 'offer') {
          // КП сохраняется; клиент согласен — заявка переходит к оплате
          await offerCtl?.flush();
          if (offerCtl && !offerCtl.priceOk()) { toast(t('ofPriceMismatch'), true); return; }
          if (lead.status !== 'agreed') {
            if (!offerSent) await api('POST', `/api/leads/${id}/offer-sent`).catch(() => {});
            await api('POST', `/api/leads/${id}/status`, { status: 'agreed' });
          }
          location.hash = `#/lead/${id}/payment`;
        } else if (tab === 'payment') {
          await convertLead(lead);
        }
      } catch (err) { fail(err); }
      finally { b.disabled = false; }
    });
    main.querySelector('#ld-del')?.addEventListener('click', async () => {
      if (!(await confirmBox(t('confirmDeleteLead', { n: leadNo(id) })))) return;
      try { await api('DELETE', `/api/leads/${id}`); toast(t('leadDeleted')); location.hash = '#/leads'; } catch (err) { fail(err); }
    });
    bindCashRest(main, id);
    main.querySelector('#fr-lead-input')?.addEventListener('change', (e) => uploadFinalReceipts(id, [...e.target.files], main.querySelector('#fr-status')));
    main.querySelector('#rc-input')?.addEventListener('change', async (e) => {
      const files = [...e.target.files];
      const st = main.querySelector('#rc-status');
      let failed = 0;
      for (const [i, f] of files.entries()) {
        st.textContent = t('receiptUploading', { i: i + 1, n: files.length });
        try {
          const file = f.type === 'application/pdf' ? f : await shrinkImage(f);
          const res = await fetch(`/api/leads/${id}/receipts`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: file });
          if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error), { code: d.error }); }
        } catch (err) { failed++; toast(errText(err), true); }
      }
      if (files.length > failed) toast(t('receiptUploaded'));
      route();
    });
    const savePct = async (v) => {
      try { await api('PUT', `/api/leads/${id}/pay-percent`, { percent: v }); toast(t('saved')); route(); } catch (err) { fail(err); }
    };
    main.querySelector('#pct-save')?.addEventListener('click', () => {
      const v = parseNum(main.querySelector('#pct-input').value);
      if (!Number.isFinite(v) || v <= 0 || v > 100) { toast(t('err_bad_percent'), true); return; }
      savePct(v);
    });
    main.querySelector('#pct-input')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') main.querySelector('#pct-save')?.click(); });
    main.querySelector('#receipt-card')?.addEventListener('click', async (e) => {
      const pc = e.target.closest('[data-pct]');
      if (pc && !pc.disabled) { savePct(Number(pc.dataset.pct)); return; }
      const po = e.target.closest('[data-pct-other]');
      if (po && !po.disabled) { const box = main.querySelector('#pct-other'); box.hidden = false; main.querySelector('#pct-input').focus(); return; }
      const pm = e.target.closest('[data-pm]');
      if (pm && !pm.disabled) {
        try { await api('PUT', `/api/leads/${id}/pay-method`, { pay_method: pm.dataset.pm }); toast(t('saved')); route(); } catch (err) { fail(err); }
        return;
      }
      const b = e.target.closest('[data-del-receipt]');
      if (!b) return;
      if (!(await confirmDelReceipt(b))) return;
      try { await api('DELETE', `/api/receipts/${b.dataset.delReceipt}`); toast(t('saved')); route(); } catch (err) { fail(err); }
    });
    const cForm = main.querySelector('#cm-form');
    cForm?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const text = cForm.text.value.trim();
      if (!text) return;
      try { await api('POST', `/api/leads/${id}/comment`, { text }); route(); } catch (err) { fail(err); }
    });
  }

  // ---------- Материалы ----------
  const matView = { q: '', cat: '', sort: 'category' };
  async function viewMaterials() {
    const materials = await api('GET', '/api/materials');
    const kindLabel = (k) => t(k === 'service' ? 'kindService' : 'kindMaterial');
    const kindOptions = [{ value: 'material', label: t('kindMaterial') }, { value: 'service', label: t('kindService') }];
    const cats = categoriesOf(materials).map(([c]) => c).filter(Boolean);
    const sortOptions = [['category', 'sortCategory'], ['name', 'sortName'], ['priceAsc', 'sortPriceAsc'], ['priceDesc', 'sortPriceDesc']];
    const main = shell('materials', `
      <datalist id="cat-list">${cats.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      <div class="page-head"><h1>${t('materialsTitle')}</h1></div>
      ${isAdmin() ? `
      <form class="card" id="mat-form" novalidate>
        <h2>${t('addMaterial')}</h2>
        <div class="row">
          <div><label for="m-cat">${t('category')}</label><input id="m-cat" name="category" list="cat-list" placeholder="${esc(t('categoryPh'))}" value="${esc(matView.cat === NO_CAT ? '' : matView.cat)}"></div>
          <div><label for="m-kind">${t('kind')}</label><select id="m-kind" name="kind">${kindOptions.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}</select></div>
          <div><label for="m-name">${t('materialName')}</label><input id="m-name" name="name" placeholder="${esc(t('materialNamePh'))}"></div>
          <div><label for="m-unit">${t('unit')}</label>${unitSelect('id="m-unit" name="unit"', 'м²')}</div>
          <div><label for="m-price">${t('price')}</label><input id="m-price" name="price" inputmode="decimal"></div>
          <button class="primary" type="submit">${t('add')}</button>
        </div>
        <div class="error" id="mat-error"></div>
      </form>` : `<p class="muted">${t('materialsReadonly')}</p>`}
      <div class="card">
        <div class="toolbar">
          <input id="search" type="search" placeholder="${esc(t('searchMaterial'))}" value="${esc(matView.q)}" aria-label="${esc(t('search'))}">
          ${catSelect('f-cat', materials, matView.cat)}
          <select id="f-sort" aria-label="${t('sortLabel')}">${sortOptions.map(([val, k]) => `<option value="${val}" ${matView.sort === val ? 'selected' : ''}>${t(k)}</option>`).join('')}</select>
        </div>
        <div class="muted small" id="count" style="margin-bottom:6px"></div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>${t('materialName')}</th><th>${t('category')}</th><th>${t('kind')}</th><th>${t('unit')}</th><th class="num">${t('price')}</th>${isAdmin() ? '<th style="width:80px"></th>' : ''}</tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </div>`);
    const rows = main.querySelector('#rows');
    const cols = isAdmin() ? 6 : 5;
    const rowHtml = (x) => `
        <tr data-id="${x.id}">
          <td>${esc(x.name)}</td>
          <td class="muted small">${esc(catLabel(x.category))}</td>
          <td><span class="tag ${x.kind === 'service' ? 'red' : ''}">${kindLabel(x.kind)}</span></td>
          <td>${esc(x.unit)}</td>
          <td class="num"><b>${fmt(x.price)}</b></td>
          ${isAdmin() ? `<td class="num"><button class="icon" data-edit title="${t('edit')}" aria-label="${t('edit')}">✎</button><button class="icon" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button></td>` : ''}
        </tr>`;
    const draw = () => {
      let list = matView.cat ? materials.filter((x) => (x.category || NO_CAT) === matView.cat) : materials;
      list = searchList(list, matView.q, (x) => `${x.name} ${x.category}`);
      const byName = (a, b) => a.name.localeCompare(b.name, 'ru');
      const byCat = (a, b) => catLabel(a.category).localeCompare(catLabel(b.category), 'ru');
      // При поиске внутри категории сохраняем порядок по точности совпадения
      list = [...list].sort(matView.sort === 'priceAsc' ? (a, b) => a.price - b.price
        : matView.sort === 'priceDesc' ? (a, b) => b.price - a.price
        : matView.sort === 'name' ? byName
        : matView.q ? byCat : (a, b) => byCat(a, b) || byName(a, b));
      main.querySelector('#count').textContent = t('found', { n: list.length });
      if (!list.length) { rows.innerHTML = `<tr><td colspan="${cols}" class="empty">${materials.length ? t('noResults') : t('noMaterials')}</td></tr>`; return; }
      if (matView.sort === 'category') {
        let html = '', last = null;
        for (const x of list) {
          if (x.category !== last) { last = x.category; html += `<tr class="group"><td colspan="${cols}">${esc(catLabel(x.category))}</td></tr>`; }
          html += rowHtml(x);
        }
        rows.innerHTML = html;
      } else rows.innerHTML = list.map(rowHtml).join('');
    };
    draw();
    main.querySelector('#search').addEventListener('input', (e) => { matView.q = e.target.value; draw(); });
    main.querySelector('.f-cat').addEventListener('change', (e) => { matView.cat = e.target.value; draw(); });
    main.querySelector('#f-sort').addEventListener('change', (e) => { matView.sort = e.target.value; draw(); });

    const form = main.querySelector('#mat-form');
    form?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const keep = { cat: form.category.value, kind: form.kind.value, unit: form.unit.value };
      try {
        await api('POST', '/api/materials', Object.fromEntries(new FormData(form)));
        toast(t('saved'));
        await viewMaterials();
        document.getElementById('m-cat').value = keep.cat;
        document.getElementById('m-kind').value = keep.kind;
        document.getElementById('m-unit').value = keep.unit;
        document.getElementById('m-name').focus();
      } catch (err) { main.querySelector('#mat-error').textContent = errText(err); }
    });
    rows.addEventListener('click', async (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const mat = materials.find((x) => x.id === Number(tr.dataset.id));
      if (e.target.closest('[data-edit]')) {
        const r = await ask({ title: t('editMaterial'), fields: [
          { name: 'category', label: t('category'), value: mat.category, list: 'cat-list' },
          { name: 'kind', label: t('kind'), value: mat.kind, options: kindOptions },
          { name: 'name', label: t('materialName'), value: mat.name },
          { name: 'unit', label: t('unit'), value: mat.unit, options: unitOptions(mat.unit) },
          { name: 'price', label: t('price'), value: mat.price, inputmode: 'decimal' },
        ] });
        if (!r) return;
        try { await api('PUT', `/api/materials/${mat.id}`, r); toast(t('saved')); viewMaterials(); } catch (err) { fail(err); }
      } else if (e.target.closest('[data-del]')) {
        if (!(await confirmBox(t('confirmDeleteMaterial', { name: mat.name })))) return;
        try { await api('DELETE', `/api/materials/${mat.id}`); viewMaterials(); } catch (err) { fail(err); }
      }
    });
  }

  // ---------- Прайс-лист ----------
  const priceView = { q: '', cat: '' };
  async function viewPriceList() {
    const prices = await api('GET', '/api/pricelist');
    const cats = [...new Set(prices.map((x) => x.category).filter(Boolean))];
    const unitList = [...new Set([...UNITS.map(([u]) => u), ...prices.map((x) => x.unit)])];
    const main = shell('pricelist', `
      <datalist id="pcat-list">${cats.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      <datalist id="punit-list">${unitList.map((u) => `<option value="${esc(u)}"></option>`).join('')}</datalist>
      <div class="page-head"><h1>${t('priceListTitle')}</h1></div>
      <p class="muted" style="margin-top:-10px">${t('priceListHint')}</p>
      ${isAdmin() ? `
      <form class="card" id="price-form" novalidate>
        <h2>${t('addPriceItem')}</h2>
        <div class="row">
          <div><label for="p-cat">${t('category')}</label><input id="p-cat" name="category" list="pcat-list" value="${esc(priceView.cat === NO_CAT ? '' : priceView.cat)}"></div>
          <div><label for="p-name">${t('materialName')}</label><input id="p-name" name="name"></div>
          <div><label for="p-size">${t('size')}</label><input id="p-size" name="size" placeholder="200*80 см"></div>
          <div><label for="p-unit">${t('unit')}</label><input id="p-unit" name="unit" list="punit-list" value="м²"></div>
          <div><label for="p-price">${t('price')}</label><input id="p-price" name="price" inputmode="decimal"></div>
          <button class="primary" type="submit">${t('add')}</button>
        </div>
        <div class="error" id="price-error"></div>
      </form>` : `<p class="muted">${t('priceReadonly')}</p>`}
      <div class="card">
        <div class="toolbar">
          <input id="search" type="search" placeholder="${esc(t('searchPrice'))}" value="${esc(priceView.q)}" aria-label="${esc(t('search'))}">
          ${catSelect('f-cat', prices, priceView.cat)}
        </div>
        <div class="table-wrap"><table class="table">
          <thead><tr><th>${t('materialName')}</th><th>${t('size')}</th><th>${t('unit')}</th><th class="num">${t('price')}</th>${isAdmin() ? '<th style="width:80px"></th>' : ''}</tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </div>`);
    const rows = main.querySelector('#rows');
    const cols = isAdmin() ? 5 : 4;
    const draw = () => {
      let list = priceView.cat ? prices.filter((x) => (x.category || NO_CAT) === priceView.cat) : prices;
      list = searchList(list, priceView.q, (x) => `${x.name} ${x.size} ${x.category}`);
      if (!list.length) { rows.innerHTML = `<tr><td colspan="${cols}" class="empty">${prices.length ? t('noResults') : t('noPrice')}</td></tr>`; return; }
      const order = [...new Set(list.map((x) => x.category))];
      rows.innerHTML = order.map((c) => `<tr class="group"><td colspan="${cols}">${esc(catLabel(c))}</td></tr>` + list.filter((x) => x.category === c).map((x) => `
        <tr data-id="${x.id}">
          <td>${esc(x.name)}</td>
          <td class="muted">${esc(x.size || '—')}</td>
          <td>${esc(x.unit)}</td>
          <td class="num">${x.price > 0 ? `<b>${fmt(x.price)}</b>` : `<span class="muted">${esc(x.note || t('onRequest'))}</span>`}</td>
          ${isAdmin() ? `<td class="num"><button class="icon" data-edit title="${t('edit')}" aria-label="${t('edit')}">✎</button><button class="icon" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button></td>` : ''}
        </tr>`).join('')).join('');
    };
    draw();
    main.querySelector('#search').addEventListener('input', (e) => { priceView.q = e.target.value; draw(); });
    main.querySelector('.f-cat').addEventListener('change', (e) => { priceView.cat = e.target.value; draw(); });

    const form = main.querySelector('#price-form');
    form?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const keep = { cat: form.category.value, unit: form.unit.value };
      try {
        await api('POST', '/api/pricelist', Object.fromEntries(new FormData(form)));
        toast(t('saved'));
        await viewPriceList();
        document.getElementById('p-cat').value = keep.cat;
        document.getElementById('p-unit').value = keep.unit;
        document.getElementById('p-name').focus();
      } catch (err) { main.querySelector('#price-error').textContent = errText(err); }
    });
    rows.addEventListener('click', async (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const x = prices.find((p) => p.id === Number(tr.dataset.id));
      if (e.target.closest('[data-edit]')) {
        const r = await ask({ title: t('editPriceItem'), fields: [
          { name: 'category', label: t('category'), value: x.category, list: 'pcat-list' },
          { name: 'name', label: t('materialName'), value: x.name },
          { name: 'size', label: t('size'), value: x.size },
          { name: 'unit', label: t('unit'), value: x.unit, list: 'punit-list' },
          { name: 'price', label: t('price'), value: x.price, inputmode: 'decimal' },
          { name: 'note', label: t('note'), value: x.note },
        ] });
        if (!r) return;
        try { await api('PUT', `/api/pricelist/${x.id}`, r); toast(t('saved')); viewPriceList(); } catch (err) { fail(err); }
      } else if (e.target.closest('[data-del]')) {
        if (!(await confirmBox(t('confirmDeletePrice', { name: x.name })))) return;
        try { await api('DELETE', `/api/pricelist/${x.id}`); viewPriceList(); } catch (err) { fail(err); }
      }
    });
  }

  const COMPANY_FIELDS = [
    ['name', 'coName'], ['legalName', 'coLegalName'], ['byline', 'coByline'], ['address', 'coAddress'], ['account', 'coAccount'], ['bank', 'coBank'],
    ['mfo', 'coMfo'], ['inn', 'coInn'], ['oked', 'coOked'], ['phone', 'coPhone'], ['site', 'coSite'],
    ['city', 'coCity'], ['directorTitle', 'coDirectorTitle'], ['director', 'coDirector'], ['brand', 'coBrand'],
    ['name_uz', 'coNameUz'], ['address_uz', 'coAddressUz'], ['bank_uz', 'coBankUz'], ['city_uz', 'coCityUz'], ['directorTitle_uz', 'coDirectorTitleUz'],
    ['executor', 'coExecutor'], ['executorPhone', 'coExecutorPhone'],
  ];

  // ---------- Калькулятор: быстрый расчёт без заявки и проекта ----------
  // Позиции хранятся в браузере сотрудника (у каждого свой расчёт), справочники и цены — общие.
  async function viewCalculator() {
    const KEY = `lp_calc_${state.user.id}`;
    const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
    const store = (d) => { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {} };
    const data = { title: '', margin: state.settings.margin, vat_on: 1, items: [], ...load() };
    if (!Array.isArray(data.items)) data.items = [];
    const persist = () => store(data);
    const [materials, prices] = await Promise.all([api('GET', '/api/materials'), api('GET', '/api/pricelist')]);
    const main = shell('calc', `
      <div class="print-head"><img src="/logo.png" alt="LevelPrint"></div>
      <div class="page-head">
        <div><h1>${t('calcTitle')}</h1><div class="muted no-print">${t('calcHint')}</div></div>
        <div class="actions no-print">
          <button id="calc-clear" class="danger">${t('calcClear')}</button>
        </div>
      </div>
      <div class="card calc-title-card">
        <label for="calc-name" class="no-print">${t('calcName')}</label>
        <input id="calc-name" value="${esc(data.title)}" placeholder="${esc(t('calcNamePh'))}" maxlength="200">
      </div>
      <div id="calc-body"></div>`);
    const nameEl = main.querySelector('#calc-name');
    nameEl.addEventListener('input', () => { data.title = nameEl.value; persist(); });
    let nextId = data.items.reduce((m, i) => Math.max(m, Number(i.id) || 0), 0) + 1;
    // Позиция из базы, прайс-листа или вручную — так же, как на сервере
    const itemFrom = (b) => {
      const size = b.pcs ? { size_w: b.size_w, size_h: b.size_h, pcs: b.pcs } : {};
      const qty = parseNum(b.qty ?? 1);
      if (!Number.isFinite(qty) || qty < 0) throw Object.assign(new Error('bad_number'), { code: 'bad_number' });
      if (b.material_id) {
        const x = materials.find((m) => m.id === Number(b.material_id));
        if (!x) throw Object.assign(new Error('not_found'), { code: 'not_found' });
        return { source: 'base', name: x.name, unit: x.unit, price: x.price, price_open: !(x.price > 0), qty, margin: null, ...size };
      }
      if (b.price_id) {
        const x = prices.find((m) => m.id === Number(b.price_id));
        if (!x) throw Object.assign(new Error('not_found'), { code: 'not_found' });
        return { source: 'price', name: [x.name, x.size && `(${x.size})`].filter(Boolean).join(' '), unit: x.unit, price: x.price, price_open: !(x.price > 0), qty, margin: null, ...size };
      }
      const name = String(b.name || '').trim(), price = parseNum(b.price);
      if (!name) throw Object.assign(new Error('required'), { code: 'required' });
      if (!Number.isFinite(price) || price < 0) throw Object.assign(new Error('bad_number'), { code: 'bad_number' });
      return { source: 'manual', name: name.slice(0, 200), unit: b.unit || 'шт', price, qty, margin: null, ...size };
    };
    await tabCalc(data, main.querySelector('#calc-body'), {
      save: async (d) => { if ('margin' in d) data.margin = d.margin; if ('vat_on' in d) data.vat_on = d.vat_on ? 1 : 0;
        if ('discount_on' in d) data.discount_on = d.discount_on ? 1 : 0; if ('discount' in d) data.discount = d.discount; persist(); },
      addItem: async (payload) => { data.items.push({ id: nextId++, ...itemFrom(payload) }); persist(); return data.items; },
      updateItem: async () => { persist(); },
      deleteItem: async (itemId) => { data.items = data.items.filter((i) => i.id !== itemId); persist(); },
      resetMargins: async () => { data.items.forEach((i) => { i.margin = null; }); persist(); },
      onItems: (items) => { data.items = items; persist(); },
      readOnly: false,
    });
    main.querySelector('#calc-clear').addEventListener('click', async () => {
      if (!(await confirmBox(t('calcClearConfirm')))) return;
      try { localStorage.removeItem(KEY); } catch {}
      viewCalculator();
    });
  }

  // ---------- База клиентов: кто уже заказывал (из готовых проектов) ----------
  const clientsView = { q: '', type: '' };
  // ---------- Шаблон проекта: бланк заказа по каждой закрытой заявке ----------
  async function viewTemplate() {
    const list = await api('GET', '/api/templates');
    const main = shell('template', `
      <div class="page-head"><div><h1>${t('templateTitle')}</h1><div class="muted">${t('templateHint')}</div></div></div>
      <div class="card">
        ${list.length ? `<input id="search" type="search" placeholder="${esc(t('search'))}" style="max-width:320px;margin-bottom:12px">` : ''}
        <div class="table-wrap"><table class="table m-cards">
          <thead><tr><th style="width:90px">${t('templateCode')}</th><th>${t('client')}</th><th>${t('service')}</th><th>${t('manager')}</th><th class="num">${t('colTotal')}</th><th>${t('paymentTitle')}</th><th>${t('colCreated')}</th></tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </div>`);
    const rows = main.querySelector('#rows');
    const draw = (q = '') => {
      const l2 = searchList(list, q, (x) => `${x.project_number} ${x.client_name} ${x.company} ${x.phone} ${x.service}`);
      rows.innerHTML = l2.length ? l2.map((x) => `<tr class="click" data-id="${x.id}">
        <td class="m-no"><b>${esc(x.project_number || leadNo(x.id))}</b></td>
        <td class="m-title">${esc([x.company, x.client_name].filter(Boolean).join(' · ') || x.phone)}</td>
        <td data-label="${esc(t('service'))}">${esc(x.service)}</td>
        <td data-label="${esc(t('manager'))}">${esc(x.manager_name || '—')}</td>
        <td class="num" data-label="${esc(t('colTotal'))}"><b>${money(x.total)}</b></td>
        <td data-label="${esc(t('paymentTitle'))}"><span class="pay-cell ${paidPercent(x) >= 100 ? 'ok' : 'bad'}">${x.pay_method ? esc(payName(x.pay_method)) : '—'} · ${fmt(paidPercent(x))}%</span></td>
        <td class="muted small" data-label="${esc(t('colCreated'))}">${when(x.closed_at)}</td>
      </tr>`).join('') : `<tr><td colspan="7" class="empty">${list.length ? t('noResults') : t('noTemplates')}</td></tr>`;
    };
    draw();
    main.querySelector('#search')?.addEventListener('input', (e) => draw(e.target.value));
    rows.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) location.hash = `#/template/${tr.dataset.id}`; });
  }

  // Бланк заказа (как бумажный): дата, код, менеджер, изображения и чек, контрагент, просчёт с деталями заказа, стоимость и оплата
  function templateSheetHtml(d) {
    const day = (s) => { if (!s) return ''; const x = new Date(String(s).replace(' ', 'T') + 'Z'); return `${String(x.getDate()).padStart(2, '0')}.${String(x.getMonth() + 1).padStart(2, '0')}.${x.getFullYear()}`; };
    const pct = d.pay_percent == null ? 100 : Number(d.pay_percent);
    // Чеки: первый и (если есть) второй — оба попадают в бланк
    // Чеки по порядку загрузки: сначала первый (предоплата), затем вторые — каждый отдельным блоком под предыдущим
    const shownReceipts = [...d.receipts.filter((r) => r.kind !== 'final').sort((x, y) => isCash(y) - isCash(x)).slice(0, 1), ...d.receipts.filter((r) => r.kind === 'final')]
      // Обе оплаты наличными — одно общее слово «Наличные», без деления на 1-ю и 2-ю
      .filter((r, i, all) => !isCash(r) || all.findIndex(isCash) === i);
    const rcLabel = (i) => `${i + 1}. ${t(isCash(shownReceipts[i]) ? 'paymentTitle' : i ? 'receiptShort2' : 'receiptShort')}`;
    const paidP = paidPercent(d);
    // Детали заказа: печать, резка и плотерная резка — друг под другом справа от просчёта, в каждом материалы и сколько
    const prod = d.prod || {}, asked = PROD_SECS.some((sec) => prod[sec + '_need'] != null);
    const prodList = (sec) => [...matsOf(sec, prod), ...(d.prod_added || []).filter((x) => x.section === sec && x[sec + '_material'])];
    // Для м² под названием — размер и количество: «1 × 6 м × 41 шт = 246 м²»
    const osSize = (it) => (isSqm(it.unit) && sqmQty(it) ? `<div class="os-calc-size">${fmt4(it.size_w)} × ${fmt4(it.size_h)} ${t('sqmM')} × ${fmt(it.pcs)} ${t('sqmPcs')} = ${fmt4(it.qty)} ${esc(it.unit)}</div>` : '');
    // Каждое значение подписано: материал, ширина рулона, цвет, задняя сторона, толщина, сколько напечатать / вырезать
    const osRows = (sec, x) => {
      const color = sec === 'print' ? x.print_color && colorText(x.print_color) : sec === 'plot' ? x.plot_item && colorText(x.plot_item) : x.cut_item && cutItemText(x);
      return [
        ['osMat', t({ print: 'pmat_', cut: 'cmat_', plot: 'plmat_' }[sec] + x[sec + '_material'])],
        ['osRoll', x[sec + '_width'] && widthText(x[sec + '_width'])],
        [sec === 'cut' && !['acrylic', 'alucobond'].includes(x.cut_material) ? 'osName' : 'osColor', color],
        ['osBack', x.print_back && sec === 'print' && t('pback_' + x.print_back)],
        [x.print_material === 'a4' ? 'paperTypeRow' : 'osFeature', x.print_feature && sec === 'print' && t('pfeat_' + x.print_feature)],
        ['osThick', x[sec + '_thickness'] && mmText(x[sec + '_thickness'])],
        [sec === 'print' ? 'osQtyPrint' : 'osQtyCut', x[sec + '_qty'] && `${qtyText(x[sec + '_qty'])} ${t('sqmPcs')}`],
      ].filter(([, v]) => v).map(([k, v]) => `<div class="os-prod-row"><span>${t(k)}</span><b>${esc(v)}</b></div>`).join('');
    };
    const prodCol = (sec) => {
      const list = prodList(sec);
      return `<div><div class="os-prod-head">${t('osProd_' + sec)}</div>${list.length ? list.map((x) => `<div class="os-prod-mat">${osRows(sec, x)}</div>`).join('') : `<div class="os-prod-no">${prod[sec + '_need'] === 0 ? t('osProdNo') : '—'}</div>`}</div>`;
    };
    const who = d.client_type === 'company' && d.company
      ? `<div class="os-big"><b>${esc(d.company)}</b></div>${d.client_name ? `<div>${esc(d.client_name)}</div>` : ''}`
      : `<div class="os-big">${esc(d.client_name || d.company || '—')}</div>`;
    // Фото из КП: одно — крупно, несколько — меньше, без пустых мест; размер можно менять
    const n = d.images.length, cols = n <= 3 ? Math.max(n, 1) : Math.ceil(n / 2);
    // Два и больше чеков стоят рядом (слева направо) — фото из КП немного меньше
    const nR = shownReceipts.length, small = nR > 1 ? 0.8 : 1;
    const imgH = Math.round((n <= 1 ? 320 : n === 2 ? 280 : n === 3 ? 220 : 170) * small);
    return `<div class="order-sheet">
      <div class="os-top">
        <div class="os-box os-date">${esc(day(d.date))}</div>
        <div class="os-box os-code">${esc(d.code)}</div>
        <div class="os-spacer"></div>
        <div class="os-box os-manager">${esc(d.manager || '—')}</div>
      </div>
      <div class="os-media ${nR > 1 ? 'rc-many' : ''}" style="--rc-cols:${Math.min(nR, 3)}">
        <div class="os-images" style="grid-template-columns:repeat(${cols}, minmax(0, 1fr));--os-img-h:${imgH}px">${n ? d.images.map((im) => `<figure><img src="/api/lead-photos/${Number(im.id)}" alt=""></figure>`).join('') : `<div class="os-noimg">${t('templateNoImages')}</div>`}</div>
        <div class="os-receipt ${shownReceipts.length > 1 ? 'list' : ''}" style="--rc-h:${nR > 3 ? 140 : 300}px">${shownReceipts.length ? shownReceipts.map((receipt, i) => `<div class="os-rc">${shownReceipts.length > 1 ? `<div class="os-rc-cap">${rcLabel(i)}</div>` : ''}${isCash(receipt) ? `<div class="os-cash">${t('pay_cash')}</div>` : receipt.mime === 'application/pdf'
          ? `<a class="os-pdf" href="/api/receipts/${Number(receipt.id)}" target="_blank" rel="noopener">PDF<br><span>${t(i ? 'receiptShort2' : 'receiptTitle')}</span></a>`
          : `<img src="/api/receipts/${Number(receipt.id)}" alt="${esc(t(i ? 'receiptShort2' : 'receiptTitle'))}">`}</div>`).join('') : `<div class="os-noimg">${t('receiptNone')}</div>`}</div>
      </div>
      <table class="os-table">
        <tr><th>${t('osCounterparty')}</th><td>${who}</td><td class="os-side"><span class="os-big">${esc(d.phone || '—')}</span></td></tr>
        <tr><th>${t('osCalc')}</th><td class="os-items ${asked ? '' : 'os-side'}"${asked ? '' : ' colspan="2"'}>${d.items.length ? d.items.map((it) => `<div class="os-calc-row"><span class="os-calc-name">${esc(it.name)}</span><span>${money(it.unit_price)} × ${fmt4(it.qty)} ${esc(it.unit)}</span><b>${money(it.sum)}</b>${osSize(it)}</div>`).join('') : esc(d.service || '—')}
          ${d.items.length ? `<div class="os-calc-total">
            ${d.vat_on || d.discount ? `<div><span>${t('osSubtotal')}</span><b>${money(d.subtotal)}</b></div>` : ''}${d.discount ? `<div class="os-disc"><span>${t('discount')}</span><b>−${money(d.discount)}</b></div>` : ''}${d.vat_on ? `<div><span>${t('totalVat', { v: fmt(d.vat_rate) })}</span><b>${money(d.vat)}</b></div>` : ''}
            <div class="os-calc-grand"><span>${t(d.vat_on ? 'totalAll' : 'totalAllNoVat')}</span><b>${money(d.total)}</b></div>
          </div>` : ''}</td>
          ${asked ? `<td class="os-side os-prod-cell"><div class="os-prod">${PROD_SECS.map(prodCol).join('')}</div></td>` : ''}</tr>
        <tr><th>${t('osCost')}</th><td class="os-big">${money(d.total)}${paidP < 100 ? ` <span class="os-small">/ ${t('osAdvance')} ${money(d.paid)}</span>` : ''}
            <div class="os-given"><span class="os-label">${t('osGiven')}</span> <span class="os-paid ${paidP >= 100 ? 'ok' : 'bad'}">${fmt(paidP)}%</span></div></td>
          <td class="os-side"><span class="os-label">${t('osPayment')}</span> <span class="os-big">${d.pay_method ? esc(payName(d.pay_method)) : '—'}</span></td></tr>
      </table>
    </div>`;
  }
  async function viewTemplateSheet(id) {
    const d = await api('GET', `/api/templates/${id}`);
    const main = shell('template', `
      ${backButton('#/template')}
      <div class="page-head no-print">
        <div><div class="muted"><a href="#/template">${t('templateTitle')}</a> · ${t('leadNo', { n: leadNo(d.lead_id) })}</div><h1>${t('templateCode')} ${esc(d.code)}</h1></div>
        <div class="actions">
          ${d.project_id && has('projects') ? `<a class="btn-link" href="#/project/${Number(d.project_id)}">${t('project')}</a>` : ''}
          <button class="primary" id="tpl-pdf">${t('templateSaveImg')}</button>
        </div>
      </div>
      <div class="tpl-receipt-note no-print">${canProcessLeads() ? `<a href="#/lead/${Number(d.lead_id)}/payment">${t('tplReceiptNote')}</a>` : t('tplReceiptNote')}</div>
      <div class="muted small no-print" style="margin-bottom:10px">${t('templateAuto')}</div>
      <div class="card tpl-pay no-print">
        ${paidBadge(d, d.total)}
        ${canFinalReceipt(d) ? `<div class="pay-rest-btns"><label class="upload-btn"><input type="file" id="fr-tpl-input" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden>${t('receiptSecondUpload')}</label>${cashRestBtn(d)}</div>` : ''}
        <span class="muted small" id="fr-status"></span>
      </div>
      <div class="order-wrap">${templateSheetHtml(d)}</div>`);
    // Картинка бланка (JPG)
    const renderSheet = async (scale = 2) => {
      await loadScript('/vendor/html2canvas.min.js');
      const holder = document.createElement('div');
      holder.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff;';
      holder.innerHTML = templateSheetHtml(d);
      document.body.appendChild(holder);
      try {
        const sheet = holder.querySelector('.order-sheet');
        sheet.classList.add('capture');
        await waitImages(sheet);
        keepProportions(sheet);
        // Всегда «компьютерная» раскладка (ширина 1100 px), даже если сохраняют с телефона
        return await window.html2canvas(sheet, { scale, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: 1280, width: 1100 });
      } finally { holder.remove(); }
    };
    const busy = async (btn, fn) => {
      const label = btn.textContent;
      btn.disabled = true; btn.textContent = t('ofPdfMaking');
      try { await fn(); } catch (err) { console.error(err); toast(t('ofPdfFailed'), true); }
      finally { btn.disabled = false; btn.textContent = label; }
    };
    bindCashRest(main, d.lead_id);
    main.querySelector('#fr-tpl-input')?.addEventListener('change', (e) => uploadFinalReceipts(d.lead_id, [...e.target.files], main.querySelector('#fr-status')));
    // На узком экране бланк не перестраивается, а уменьшается целиком — структура как на компьютере
    const wrap = main.querySelector('.order-wrap'), sheetEl = wrap.querySelector('.order-sheet');
    sheetEl.classList.add('fixed');
    const fit = () => { if (!wrap.isConnected) { window.removeEventListener('resize', fit); return; } sheetEl.style.zoom = Math.min(1, wrap.clientWidth / 1100); };
    fit(); window.addEventListener('resize', fit);
    bindSaveButton(main.querySelector('#tpl-pdf'), async () => {
      // Бланк сохраняется обычной картинкой PNG (без потери качества), в той же раскладке, что на компьютере
      const canvas = await renderSheet(2);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('image');
      return { blob, name: `${t('templateFile')}-${d.code}.png`, title: t('templateShareTitle') };
    }, 'templateImgSaved');

  }

  async function viewClients() {
    const clients = await api('GET', '/api/clients');
    const companies = clients.filter((c) => c.type === 'company').length;
    const revenue = clients.reduce((s, c) => s + c.total, 0);
    const orders = clients.reduce((s, c) => s + c.orders, 0);
    const avg = orders ? Math.round(revenue / orders) : 0;   // средний чек всех заказов
    const title = (c) => c.company || c.name || c.phone || '—';
    const tgUser = (v) => String(v || '').trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
    const main = shell('clients', `
      <div class="page-head"><div><h1>${t('clientsTitle')}</h1><div class="muted">${t('clientsHint')}</div></div></div>
      <div class="stats stats-5">
        <div class="stat"><span class="muted">${t('statClients')}</span><b>${clients.length}</b><span class="muted small">${t('statCompanies')}: ${companies} · ${t('statPrivate')}: ${clients.length - companies}</span></div>
        <div class="stat"><span class="muted">${t('statOrders')}</span><b>${orders}</b></div>
        <div class="stat"><span class="muted">${t('statRevenue')}</span><b class="stat-money">${money(revenue)}</b></div>
        <div class="stat"><span class="muted">${t('statPaid')}</span><b class="stat-money">${money(clients.reduce((s, c) => s + c.paid, 0))}</b></div>
        <div class="stat"><span class="muted">${t('clientAvg')}</span><b class="stat-money">${money(avg)}</b></div>
      </div>
      <div class="card">
        <div class="toolbar">
          <input id="search" type="search" placeholder="${esc(t('searchClients'))}" value="${esc(clientsView.q)}" aria-label="${esc(t('search'))}">
          <select id="f-type" aria-label="${esc(t('clientType'))}">
            ${[['', 'clientsAll'], ['company', 'clientType_company'], ['private', 'clientType_private']].map(([v, k]) => `<option value="${v}" ${clientsView.type === v ? 'selected' : ''}>${t(k)}</option>`).join('')}
          </select>
        </div>
        <div class="muted small" id="count" style="margin-bottom:6px"></div>
        <div class="table-wrap"><table class="table m-cards clients-table">
          <thead><tr><th>${t('client')}</th><th>${t('clientType')}</th><th>${t('clientPhone')}</th><th class="num">${t('colOrders')}</th><th class="num">${t('colTotal')}</th><th>${t('colLastOrder')}</th></tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </div>`);
    const rows = main.querySelector('#rows');
    const draw = () => {
      let list = clientsView.type ? clients.filter((c) => c.type === clientsView.type) : clients;
      list = searchList(list, clientsView.q, (c) => `${c.name} ${c.company} ${c.phone} ${telHref(c.phone)} ${c.list.map((o) => `${o.project_number} ${o.service} ${leadNo(o.lead_id || 0)}`).join(' ')}`);
      main.querySelector('#count').textContent = t('found', { n: list.length });
      rows.innerHTML = list.length ? list.map((c, i) => {
        const tg = tgUser(c.telegram);
        return `
        <tr class="click" data-key="${esc(c.key)}">
          <td class="m-title"><b>${esc(title(c))}</b>${c.company && c.name ? `<div class="muted small">${esc(c.name)}</div>` : ''}</td>
          <td class="m-status"><span class="tag ${c.type === 'company' ? 'type-company' : ''}">${t('clientType_' + c.type)}</span></td>
          <td data-label="${esc(t('clientPhone'))}" class="nowrap">${c.phone ? `<a href="tel:${esc(telHref(c.phone))}">${esc(c.phone)}</a>` : '<span class="muted">—</span>'}${/^[A-Za-z0-9_]{3,64}$/.test(tg) ? ` · <a href="https://t.me/${esc(tg)}" target="_blank" rel="noopener">Telegram</a>` : ''}</td>
          <td class="num" data-label="${esc(t('colOrders'))}">${c.orders}</td>
          <td class="num" data-label="${esc(t('colTotal'))}"><b>${money(c.total)}</b></td>
          <td data-label="${esc(t('colLastOrder'))}" class="muted small">${when(c.last_at)}</td>
        </tr>`;
      }).join('') : `<tr><td colspan="6" class="empty">${clients.length ? t('noResults') : t('noClients')}</td></tr>`;
    };
    draw();
    main.querySelector('#search').addEventListener('input', (e) => { clientsView.q = e.target.value; draw(); });
    main.querySelector('#f-type').addEventListener('change', (e) => { clientsView.type = e.target.value; draw(); });
    // Нажатие на клиента открывает его профиль
    rows.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      const tr = e.target.closest('tr[data-key]');
      if (tr) location.hash = '#/client/' + encodeURIComponent(tr.dataset.key);
    });
  }

  // ---------- Профиль клиента: все заказы, суммы и подробности ----------
  async function viewClient(key) {
    const c = await api('GET', '/api/client?key=' + encodeURIComponent(key));
    // Суммы — целыми (без копеек от НДС)
    const R = (v) => Math.round(Number(v) || 0);
    c.total = R(c.total); c.paid = R(c.paid);
    for (const o of c.list) { o.total = R(o.total); o.paid = R(o.paid); }
    for (const o of c.other) o.total = R(o.total);
    const title = c.company || c.name || c.phone || '—';
    const tg = String(c.telegram || '').trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
    const debt = Math.max(0, c.total - c.paid);
    const managers = [...new Set(c.list.map((o) => o.manager).filter(Boolean))];
    // Заказ с долгом — оплачен не полностью; остальные — оплаченные
    const isDebt = (o) => !o.paid_full;
    const nDebt = c.list.filter(isDebt).length, nPaid = c.list.length - nDebt;
    const row = (k, v) => (v ? `<dt>${t(k)}</dt><dd>${v}</dd>` : '');
    const orderCard = (o) => {
      const pct = o.pay_percent == null ? null : Number(o.pay_percent);
      const firstR = o.receipts.filter((r) => r.kind !== 'final'), finalR = o.receipts.filter((r) => r.kind === 'final');
      const rlinks = (list, label) => list.map((r, i) => isCash(r) ? t('pay_cash') : `<a href="/api/receipts/${Number(r.id)}" target="_blank" rel="noopener">${esc(label)}${list.length > 1 ? ' ' + (i + 1) : ''}</a>`).join(' · ');
      const install = o.install === 1 ? t('yes') + (o.install_location ? ' — ' + esc(o.install_location) : '') : o.install === 0 ? t('no') : '';
      return `<details class="co-item" data-debt="${isDebt(o) ? 1 : 0}">
        <summary class="co-row">
          <span class="co-thumb">${o.image ? `<img src="/api/lead-photos/${Number(o.image)}" alt="" loading="lazy">` : `<span class="co-noimg">${o.lead_id ? leadNo(o.lead_id) : esc(o.project_number)}</span>`}</span>
          <span class="co-main">
            <b class="co-no">${o.lead_id ? t('leadNo', { n: leadNo(o.lead_id) }) : t('project') + ' №' + esc(o.project_number)}</b>
            <span class="co-service">${esc(o.service || o.project_name || '—')}</span>
            <span class="muted small co-date">${when(o.at)}${o.manager ? ' · ' + esc(o.manager) : ''}</span>
          </span>
          <span class="co-stage">${o.work_stage ? workStageHtml(o) : o.stage ? stageTag(o.stage) : ''}</span>
          <span class="co-pay"><span class="tag ${o.paid_full ? 'ok' : 'warn-tag'}">${o.paid_full ? t('paidFull') : o.total - o.paid > 0 ? t('clientDebt') + ': ' + money(o.total - o.paid) : t('paidPart', { s: money(o.paid) })}</span></span>
          <b class="co-sum">${money(o.total)}</b>
          <span class="co-chev" aria-hidden="true">›</span>
        </summary>
        <div class="co-body">
          ${o.image ? `<a class="co-img" href="/api/lead-photos/${Number(o.image)}" target="_blank" rel="noopener"><img src="/api/lead-photos/${Number(o.image)}" alt="" loading="lazy"></a>` : ''}
          <dl class="kv co-kv">
            ${row('clientOrderDetails', o.details ? `<span class="pre">${esc(o.details)}</span>` : '')}
            ${hasSizes(o) ? sizesKv(o) : ''}
            ${row('prodDays', o.prod_days ? t('prodDaysN', { n: o.prod_days }) : '')}
            ${row('installNeeded', install)}
            ${prodDetailsKv(o)}
          </dl>
          <dl class="kv co-kv">
            <dt class="kv-sec">${t('paymentTitle')}</dt>
            <dt>${t('colTotal')}</dt><dd><b>${money(o.total)}</b></dd>
            ${row('clientPayMethod', o.pay_method ? esc(payName(o.pay_method)) + (pct != null ? ` · ${fmt(pct)}%` : '') : '—')}
            <dt>${t('clientPaid')}</dt><dd><b>${money(o.paid)}</b></dd>
            ${row('clientReceipts', [rlinks(firstR, t('receiptShort')), rlinks(finalR, t('receiptShort2'))].filter(Boolean).join(' · '))}
          </dl>
          <div class="co-links">
            ${o.offer && o.lead_id ? `<a class="btn-link small" href="#/lead/${Number(o.lead_id)}/offer">${t('openOffer')}</a>` : ''}
            ${o.lead_id ? `<a class="btn-link small" href="#/template/${Number(o.lead_id)}">${t('navTemplate')}</a>` : ''}
            ${o.project_id && has('projects') ? `<a class="btn-link small" href="#/project/${Number(o.project_id)}">${t('project')} №${esc(o.project_number)}</a>` : ''}
          </div>
        </div>
      </details>`;
    };
    const main = shell('clients', `
      ${backButton('#/clients')}
      <div class="page-head"><div>
        <div class="muted"><a href="#/clients">${t('clientsTitle')}</a></div>
        <h1>${esc(title)}</h1>
        <span class="tag ${c.type === 'company' ? 'type-company' : ''}">${t('clientType_' + c.type)}</span>
      </div></div>
      <div class="client-profile">
        <div class="card client-info">
          <dl class="kv">
            ${c.company && c.name ? row('clientContact', esc(c.name)) : ''}
            ${row('clientPhone', c.phone ? `<a href="tel:${esc(telHref(c.phone))}">${esc(c.phone)}</a>` : '')}
            ${row('clientTelegram', /^[A-Za-z0-9_]{3,64}$/.test(tg) ? `<a href="https://t.me/${esc(tg)}" target="_blank" rel="noopener">@${esc(tg)}</a>` : '')}
            ${row('clientFirstOrder', c.first_at ? when(c.first_at) : '')}
            ${row('colLastOrder', c.last_at ? when(c.last_at) : '')}
            ${row('clientManagers', managers.map(esc).join(', '))}
          </dl>
        </div>
        <div class="stats stats-5 client-stats">
          <button type="button" class="stat stat-btn on" data-cf="all"><span class="muted">${t('statOrders')}</span><b>${c.orders}</b><span class="muted small">${t('clientShowAll')}</span></button>
          <div class="stat"><span class="muted">${t('clientTotal')}</span><b class="stat-money">${money(c.total)}</b></div>
          <button type="button" class="stat stat-btn" data-cf="paid"><span class="muted">${t('clientPaid')}</span><b class="stat-money">${money(c.paid)}</b><span class="muted small">${t('clientPaidOrders', { n: nPaid })}</span></button>
          <button type="button" class="stat stat-btn ${debt > 0 ? 'stat-debt' : ''}" data-cf="debt"><span class="muted">${t('clientDebt')}</span><b class="stat-money">${money(debt)}</b><span class="muted small">${t('clientDebtOrders', { n: nDebt })}</span></button>
          <div class="stat"><span class="muted">${t('clientAvg')}</span><b class="stat-money">${money(c.orders ? Math.round(c.total / c.orders) : 0)}</b></div>
        </div>
      </div>
      <h2 class="client-h2" id="co-title">${t('clientOrdersTitle')} (${c.orders})</h2>
      <div class="card client-orders-list">${c.list.map(orderCard).join('')}<div class="empty co-empty" hidden>${t('noResults')}</div></div>
      ${c.other.length ? `<h2 class="client-h2">${t('clientOtherTitle')} (${c.other.length})</h2>
        <div class="card client-other"><div class="table-wrap"><table class="table m-cards">
          <thead><tr><th>№</th><th>${t('service')}</th><th>${t('colStatus')}</th><th class="num">${t('colTotal')}</th><th>${t('colCreated')}</th></tr></thead>
          <tbody>${c.other.map((l) => `<tr class="${canProcessLeads() ? 'click' : ''}" data-lead="${l.id}">
            <td class="m-title"><b>${leadNo(l.id)}</b> ${esc(l.service || '')}</td>
            <td data-label="${esc(t('service'))}">${esc(l.service || '—')}</td>
            <td class="m-status">${statusTag(l.status)}</td>
            <td class="num" data-label="${esc(t('colTotal'))}">${l.total ? money(l.total) : '—'}</td>
            <td class="muted small" data-label="${esc(t('colCreated'))}">${when(l.at)}</td></tr>`).join('')}</tbody>
        </table></div></div>` : ''}
      ${c.calls && c.calls.length ? `<h2 class="client-h2">${t('callsTitle')} (${c.calls.length === 50 ? t('callsLast50') : c.calls.length})</h2>
        <div class="card client-calls"><div class="table-wrap"><table class="table m-cards calls-table">
          <thead><tr><th>${t('callColAt')}</th><th>${t('callColKind')}</th><th>${t('callColWait')}</th><th>${t('callColTalk')}</th></tr></thead>
          <tbody>${c.calls.map((x) => `<tr><td class="m-date"><b>${when(x.at)}</b></td><td class="m-status">${callTag(x)}${callBack(x)}</td>
            <td data-label="${esc(t('callColWait'))}">${secText(x.wait_s)}</td><td data-label="${esc(t('callColTalk'))}">${x.answered ? secText(x.talk_s) : '—'}</td></tr>`).join('')}</tbody>
        </table></div></div>` : ''}`);
    // Нажатие на «Оплачено» / «Долг» — только такие заказы; повторное нажатие или «Заказов» — все
    const titles = { all: `${t('clientOrdersTitle')} (${c.orders})`, paid: `${t('clientPaidTitle')} (${nPaid})`, debt: `${t('clientDebtTitle')} (${nDebt})` };
    main.querySelectorAll('[data-cf]').forEach((b) => b.addEventListener('click', () => {
      const f = b.classList.contains('on') && b.dataset.cf !== 'all' ? 'all' : b.dataset.cf;
      main.querySelectorAll('[data-cf]').forEach((x) => x.classList.toggle('on', x.dataset.cf === f));
      let shown = 0;
      main.querySelectorAll('.co-item').forEach((d) => { const ok = f === 'all' || (f === 'debt') === (d.dataset.debt === '1'); d.hidden = !ok; if (ok) shown++; });
      main.querySelector('.co-empty').hidden = shown > 0;
      main.querySelector('#co-title').textContent = titles[f];
      if (f !== 'all') main.querySelector('#co-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    main.querySelector('.client-other tbody')?.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-lead]');
      if (tr && canProcessLeads() && !e.target.closest('a')) location.hash = '#/lead/' + tr.dataset.lead;
    });
  }

  // ---------- Анализ клиентов ----------
  // Сервер отдаёт все обращения и заказы (GET /api/analytics), фильтры, итоги и сортировки считаются здесь — сразу, без ожидания.
  // Даты: заказ и сумма — по дате оплаты, отказ — по дате отказа, обращение — по дате создания.
  const AN_TABS = ['overview', 'services', 'clients', 'lost', 'sources', 'managers'];
  const AN_PERIODS = ['30', '90', '365', 'all', 'custom'];
  const AN_SEGMENTS = ['loyal', 'new', 'single', 'risk', 'gone', 'none'];
  const anView = { period: '365', from: '', to: '', service: '', manager: '', type: '', source: '', q: '', segment: '', abc: '', debt: false, sort: {} };
  const DAY = 864e5;
  const anDate = (s) => (s ? new Date(String(s).replace(' ', 'T') + 'Z').getTime() : 0);
  const dayText = (ms) => new Date(ms).toLocaleDateString('ru-RU');
  const shortNum = (n) => {
    for (const [v, k] of [[1e9, 'anBln'], [1e6, 'anMln'], [1e3, 'anThs']]) if (Math.abs(n) >= v) return `${(n / v).toLocaleString('ru-RU', { maximumFractionDigits: n / v >= 100 ? 0 : 1 })} ${t(k)}`;
    return fmt(n);
  };
  const pctOf = (a, b) => (b ? Math.round(a / b * 100) : 0);
  const anPct = (a, b) => (b ? `${pctOf(a, b)}%` : '—');

  function anRange() {
    const now = new Date();
    const endToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    if (anView.period === 'all') return { from: 0, to: Infinity };
    if (anView.period === 'custom') {
      const day = (v) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
      const ready = (v) => v >= '2000';   // пока год не дописан (0002, 0020…), дата не учитывается
      let from = ready(anView.from) ? day(anView.from).getTime() : 0, to = ready(anView.to) ? day(anView.to).getTime() + DAY : endToday;
      if (from >= to) [from, to] = [to - DAY, from + DAY];   // даты перепутаны местами
      return { from, to };
    }
    return { from: endToday - Number(anView.period) * DAY, to: endToday };
  }
  const anSum = (list, k = 'total') => list.reduce((s, r) => s + r[k], 0);
  // Итоги набора строк за период
  function anStats(rows, { from, to }) {
    const inside = (ms) => ms >= from && ms < to;
    const won = rows.filter((r) => r.status === 'won' && inside(r.closedAt));
    const lost = rows.filter((r) => r.status === 'lost' && inside(r.closedAt));
    const asked = rows.filter((r) => inside(r.createdAt));
    const sum = anSum(won), paid = anSum(won, 'paid');
    return { won, lost, asked, sum, paid, debt: Math.max(0, sum - paid), avg: won.length ? Math.round(sum / won.length) : 0, conv: won.length + lost.length ? won.length / (won.length + lost.length) : null };
  }
  // Группа клиента: сколько заказов за всё время и как давно был последний
  function anSegment(orders, days) {
    if (!orders) return 'none';
    if (days > 365) return 'gone';
    if (days > 180) return 'risk';
    if (orders >= 2) return 'loyal';
    return days <= 90 ? 'new' : 'single';
  }
  // Таблица с сортировкой: по заголовку на компьютере, списком «Сортировать» на телефоне
  function anTable(id, cols, rows, { empty = t('noResults'), click = null, first = '' } = {}) {
    const st = anView.sort[id] ||= { k: first || cols.find((c) => c.num).k, dir: -1 };
    const col = cols.find((c) => c.k === st.k) || cols[0];
    const sorted = [...rows].sort((a, b) => { const x = col.val(a), y = col.val(b); return (typeof x === 'string' ? x.localeCompare(y, 'ru') : x - y) * st.dir; });
    return `<div class="an-sort"><label for="as-${id}">${t('anSort')}</label><select id="as-${id}" data-an-sort="${id}">
        ${cols.filter((c) => c.sort !== false).map((c) => (c.num ? [-1, 1] : [1, -1]).map((d) => `<option value="${c.k}:${d}" ${st.k === c.k && st.dir === d ? 'selected' : ''}>${esc(c.label)} ${t(c.num ? (d < 0 ? 'anDesc' : 'anAsc') : (d > 0 ? 'anAZ' : 'anZA'))}</option>`).join('')).join('')}</select></div>
      <div class="table-wrap"><table class="table m-cards an-table">
      <thead><tr>${cols.map((c) => `<th class="${c.num ? 'num' : ''}" ${st.k === c.k ? `aria-sort="${st.dir > 0 ? 'ascending' : 'descending'}"` : ''}>${c.sort === false ? esc(c.label) : `<button type="button" class="an-th" data-an-th="${id}:${c.k}">${esc(c.label)}<i aria-hidden="true">${st.k === c.k ? (st.dir > 0 ? '↑' : '↓') : ''}</i></button>`}</th>`).join('')}</tr></thead>
      <tbody>${sorted.length ? sorted.map((r) => `<tr ${click ? `class="click" tabindex="0" data-an-row="${esc(click(r))}"` : ''}>${cols.map((c, i) => `<td class="${i ? '' : 'm-title'} ${c.num ? 'num' : ''}" ${i ? `data-label="${esc(c.label)}"` : ''}>${c.html(r)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${cols.length}" class="empty">${empty}</td></tr>`}</tbody>
    </table></div>`;
  }
  // Горизонтальные полосы: длина — доля от самого большого значения, число подписано всегда
  const anBars = (list, empty = t('anNoData')) => {
    const max = Math.max(1, ...list.map((x) => x.v));
    return list.length ? `<div class="an-bars">${list.map((x) => `<button type="button" class="an-bar" data-an-open="${esc(x.open)}" title="${esc(x.name)}: ${esc(x.text)}">
      <span class="an-bar-name">${esc(x.name)}</span><span class="an-bar-val"><b>${esc(x.text)}</b>${x.sub ? ` <span class="muted small">${esc(x.sub)}</span>` : ''}</span>
      <span class="an-track"><i style="width:${x.v ? Math.max(1, x.v / max * 100) : 0}%"></i></span></button>`).join('')}</div>` : `<div class="empty">${empty}</div>`;
  };
  // Список заказов, из которых сложилось число
  function anOrders(title, rows) {
    const dlg = document.getElementById('dialog');
    const list = [...rows].sort((a, b) => (b.closedAt || b.createdAt) - (a.closedAt || a.createdAt));
    const shown = list.slice(0, 300);
    dlg.classList.add('an-dialog');
    dlg.innerHTML = `<form method="dialog"><div class="an-dlg-head"><h2>${esc(title)}</h2><button class="icon" value="cancel" aria-label="${esc(t('close'))}">×</button></div>
      <div class="muted small an-dlg-sum">${t('anOrdersN', { n: list.length })} · ${money(anSum(list))}</div>
      <div class="an-orders">${shown.map((r) => `<a class="an-order" href="#/${r.id ? 'lead/' + Number(r.id) : 'project/' + Number(r.project_id)}">
        <span><b>${r.id ? leadNo(r.id) : esc(r.number)}</b> ${esc(r.c.title)}</span><b class="nowrap">${r.total ? money(r.total) : '—'}</b>
        <span class="muted small">${esc(r.service || '—')} · ${dayText(r.closedAt || r.createdAt)}</span><span>${r.reason ? `<span class="tag lead-lost">${t('lost_' + r.reason)}</span>` : statusTag(r.status)}</span>
        ${r.comment ? `<span class="muted small an-order-note">${esc(r.comment)}</span>` : ''}</a>`).join('') || `<div class="empty">${t('anNoData')}</div>`}</div>
      ${list.length > shown.length ? `<div class="muted small">${t('anFirstN', { n: shown.length })}</div>` : ''}</form>`;
    dlg.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => dlg.close()));
    dlg.addEventListener('close', () => dlg.classList.remove('an-dialog'), { once: true });
    dlg.showModal();
  }
  // Столбцы по времени: до 45 дней — по дням, до 26 месяцев — по месяцам, дольше — по годам
  function anTimeline(won, range) {
    if (!won.length) return { html: `<div class="empty">${t('anNoData')}</div>`, sets: [], peak: '' };
    const from = Number.isFinite(range.from) && range.from > 0 ? range.from : Math.min(...won.map((r) => r.closedAt));
    const to = Number.isFinite(range.to) ? range.to - 1 : Date.now();
    const a = new Date(from), z = new Date(to), days = (to - from) / DAY;
    const months = (z.getFullYear() - a.getFullYear()) * 12 + z.getMonth() - a.getMonth() + 1;
    const mode = days <= 45 ? 'd' : months <= 26 ? 'm' : 'y';
    const id = (d) => (mode === 'd' ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : mode === 'm' ? `${d.getFullYear()}-${d.getMonth()}` : `${d.getFullYear()}`);
    const step = (d) => (mode === 'd' ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1) : mode === 'm' ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear() + 1, 0, 1));
    const names = t('anMonths').split(' ');
    const buckets = [], at = new Map();
    for (let d = mode === 'd' ? new Date(a.getFullYear(), a.getMonth(), a.getDate()) : mode === 'm' ? new Date(a.getFullYear(), a.getMonth(), 1) : new Date(a.getFullYear(), 0, 1); d <= z; d = step(d)) {
      const b = { rows: [], short: mode === 'd' ? String(d.getDate()) : mode === 'm' ? names[d.getMonth()] : String(d.getFullYear()), year: mode === 'm' && (d.getMonth() === 0 || !buckets.length) ? d.getFullYear() : '',
        full: mode === 'd' ? dayText(d) : mode === 'm' ? `${names[d.getMonth()]} ${d.getFullYear()}` : String(d.getFullYear()) };
      buckets.push(b); at.set(id(d), b);
    }
    for (const r of won) at.get(id(new Date(r.closedAt)))?.rows.push(r);
    const max = Math.max(1, ...buckets.map((b) => anSum(b.rows)));
    // Круглая верхняя граница шкалы
    const p = 10 ** Math.floor(Math.log10(max)), top = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((x) => x * p).find((x) => x >= max) || max;
    // Подписи: не чаще 16 на экран, на телефоне — через одну; январь с годом виден всегда
    const skip = Math.ceil(buckets.length / 16), jan = Math.max(0, buckets.findIndex((b, i) => i && b.year));
    if (jan && jan <= 2) buckets[0].year = '';
    const label = (b, i) => ((i - jan) % skip ? `<span class="an-col-name">&nbsp;${mode === 'm' ? '<small>&nbsp;</small>' : ''}</span>` : `<span class="an-col-name ${(i - jan) / skip % 2 ? 'an-odd' : ''}">${b.short}${mode === 'm' ? `<small>${b.year || '&nbsp;'}</small>` : ''}</span>`);
    // Лучший период выделен цветом и подписан, остальные столбцы светлее
    const best = buckets.filter((b) => b.rows.length).length > 1 ? buckets.findIndex((b) => anSum(b.rows) === max) : -1;
    const peak = best < 0 ? '' : `${t('anPeak_' + mode)}: <b>${esc(buckets[best].full)}</b> — ${shortNum(max)} ${t('currency')}`;
    return { sets: buckets, peak, html: `<div class="an-chart" role="group" aria-label="${esc(t('anTimeTitle'))}"><div class="an-axis" aria-hidden="true">${[1, .5, 0].map((k) => `<span>${k ? shortNum(top * k) : 0}</span>`).join('')}</div>
      <div class="an-cols">${buckets.map((b, i) => { const s = anSum(b.rows); return `<button type="button" class="an-col ${best < 0 || i === best ? 'top' : ''}" data-an-time="${i}" aria-label="${esc(b.full)}: ${esc(money(s))}, ${esc(t('anOrdersN', { n: b.rows.length }))}"><span class="an-col-box">${i === best ? `<em>${shortNum(s)}</em>` : ''}<i style="height:${s ? Math.max(3, s / top * 100) : 0}%"></i></span>${label(b, i)}</button>`; }).join('')}</div>
      <div class="an-tip" hidden></div></div>` };
  }

  async function viewAnalytics(tab) {
    if (!AN_TABS.includes(tab)) tab = 'overview';
    const data = await api('GET', '/api/analytics');
    const now = Date.now();
    const cl = new Map(data.clients.map((c) => [c.key, { ...c, all: [] }]));
    const rows = data.rows.map((r) => ({ ...r, createdAt: anDate(r.created), closedAt: anDate(r.closed), c: cl.get(r.client) }));
    // Группы клиентов считаются по всей истории, а не только за выбранный период
    for (const r of rows) if (r.status === 'won') r.c.all.push(r);
    for (const c of cl.values()) {
      c.last = c.all.length ? Math.max(...c.all.map((r) => r.closedAt)) : 0;
      c.days = c.last ? Math.max(0, Math.floor((now - c.last) / DAY)) : 0;
      c.segment = anSegment(c.all.length, c.days);
    }
    const uniq = (f) => [...new Set(rows.map(f).filter(Boolean))];
    const groupName = (g) => t('sg_' + g);
    const services = uniq((r) => r.group).sort((a, b) => (a === 'other') - (b === 'other') || groupName(a).localeCompare(groupName(b)));
    const managers = uniq((r) => r.manager).sort((a, b) => a.localeCompare(b)), sources = uniq((r) => r.source);
    const srcName = (s) => (s ? t('src_' + s) : t('anUnknown'));
    const opt = (v, cur, name) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(name)}</option>`;
    // Выбранного сотрудника или услуги больше нет в данных — снимаем фильтр
    if (!services.includes(anView.service)) anView.service = '';
    if (!managers.includes(anView.manager)) anView.manager = '';
    if (!sources.includes(anView.source)) anView.source = '';
    const main = shell('analytics', `
      <div class="page-head"><div><h1>${t('anTitle')}</h1><div class="muted">${t('anHint')}</div></div></div>
      <div class="card an-filters">
        <div class="an-periods" role="group" aria-label="${esc(t('period'))}">${AN_PERIODS.map((p) => `<button type="button" data-an-period="${p}" class="${anView.period === p ? 'on' : ''}" aria-pressed="${anView.period === p}">${t('anP_' + p)}</button>`).join('')}</div>
        <div class="an-dates" ${anView.period === 'custom' ? '' : 'hidden'}>
          <div><label for="an-from">${t('anFrom')}</label><input type="date" id="an-from" value="${esc(anView.from)}"></div>
          <div><label for="an-to">${t('anTo')}</label><input type="date" id="an-to" value="${esc(anView.to)}"></div>
        </div>
        <div class="an-selects">
          <div><label for="an-service">${t('service')}</label><select id="an-service" data-an-f="service">${opt('', anView.service, t('anAll'))}${services.map((g) => opt(g, anView.service, groupName(g))).join('')}</select></div>
          <div><label for="an-type">${t('clientType')}</label><select id="an-type" data-an-f="type">${opt('', anView.type, t('anAll'))}${['company', 'private'].map((x) => opt(x, anView.type, t('clientType_' + x))).join('')}</select></div>
          <div><label for="an-source">${t('source')}</label><select id="an-source" data-an-f="source">${opt('', anView.source, t('anAll'))}${sources.map((s) => opt(s, anView.source, srcName(s))).join('')}</select></div>
          <div><label for="an-manager">${t('manager')}</label><select id="an-manager" data-an-f="manager">${opt('', anView.manager, t('anAll'))}${managers.map((m) => opt(m, anView.manager, m)).join('')}</select></div>
          <button type="button" id="an-reset" hidden>${t('anReset')}</button>
        </div>
      </div>
      <div class="tabs an-tabs">${AN_TABS.map((x) => `<a href="#/analytics/${x}" class="${x === tab ? 'on' : ''}" ${x === tab ? 'aria-current="page"' : ''}>${t('anTab_' + x)}</a>`).join('')}</div>
      <div id="an-body"></div>`);
    const body = main.querySelector('#an-body');
    let opens = {}, timeline = [];

    const draw = () => {
      const range = anRange();
      const base = rows.filter((r) => (!anView.service || r.group === anView.service) && (!anView.manager || r.manager === anView.manager) && (!anView.type || r.type === anView.type) && (!anView.source || r.source === anView.source));
      const S = anStats(base, range);
      const len = range.to - range.from;
      const P = range.from > 0 && Number.isFinite(len) ? anStats(base, { from: range.from - len, to: range.from }) : null;
      opens = { won: [t('anOrders'), S.won], lost: [t('anTab_lost'), S.lost], asked: [t('anAsked'), S.asked], debt: [t('clientDebt'), S.won.filter((r) => r.total - r.paid > 0)] };
      // Разрезы: услуга, источник, менеджер — считаются одинаково
      const split = (keyOf, nameOf, pre) => {
        const m = new Map();
        const at = (r) => { const k = keyOf(r); if (!m.has(k)) m.set(k, { k, name: nameOf(k), won: [], lost: [], asked: [] }); return m.get(k); };
        for (const kind of ['won', 'lost', 'asked']) for (const r of S[kind]) at(r)[kind].push(r);
        const list = [...m.values()].map((x) => ({ ...x, sum: anSum(x.won), avg: x.won.length ? Math.round(anSum(x.won) / x.won.length) : 0, conv: x.won.length + x.lost.length ? x.won.length / (x.won.length + x.lost.length) : -1 }));
        for (const x of list) opens[pre + ':' + x.k] = [x.name, [...new Set([...x.won, ...x.lost, ...x.asked])]];
        return list;
      };
      const splitTable = (id, label, list) => anTable(id, [
        { k: 'name', label, html: (r) => `<b>${esc(r.name)}</b>`, val: (r) => r.name },
        { k: 'asked', label: t('anAsked'), num: true, html: (r) => fmt(r.asked.length), val: (r) => r.asked.length },
        { k: 'won', label: t('anOrders'), num: true, html: (r) => fmt(r.won.length), val: (r) => r.won.length },
        { k: 'sum', label: t('statRevenue'), num: true, html: (r) => `<b>${money(r.sum)}</b>`, val: (r) => r.sum },
        { k: 'share', label: t('anShare'), num: true, html: (r) => anPct(r.sum, S.sum), val: (r) => r.sum },
        { k: 'avg', label: t('clientAvg'), num: true, html: (r) => (r.avg ? money(r.avg) : '—'), val: (r) => r.avg },
        { k: 'lost', label: t('anTab_lost'), num: true, html: (r) => fmt(r.lost.length), val: (r) => r.lost.length },
        { k: 'conv', label: t('anConv'), num: true, html: (r) => (r.conv < 0 ? '—' : Math.round(r.conv * 100) + '%'), val: (r) => r.conv },
      ], list, { first: 'sum', click: (r) => `${id}:${r.k}` });
      const byService = split((r) => r.group, groupName, 'services');
      const bySum = (l) => [...l].sort((a, b) => b.sum - a.sum || b.won.length - a.won.length);
      const delta = (cur, prev) => {
        if (!P || !prev) return '';
        const d = Math.round((cur - prev) / prev * 100);
        return `<span class="an-delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '▲ +' : d < 0 ? '▼ −' : '= '}${fmt(Math.abs(d))}% <span class="muted">${t('anVsPrev')}</span></span>`;
      };
      const tile = (label, value, sub, open, extra = '') => `<${open ? `button type="button" data-an-open="${open}"` : 'div'} class="stat ${open ? 'stat-btn' : ''} ${extra}"><span class="muted">${label}</span><b class="stat-money">${value}</b><span class="muted small">${sub || '&nbsp;'}</span></${open ? 'button' : 'div'}>`;
      const buyers = new Map();
      for (const r of S.won) { if (!buyers.has(r.c)) buyers.set(r.c, []); buyers.get(r.c).push(r); }
      const lostSum = anSum(S.lost), lostKnown = S.lost.filter((r) => r.total > 0).length;
      const reasons = () => {
        const m = new Map();
        for (const r of S.lost) { if (!m.has(r.reason)) m.set(r.reason, []); m.get(r.reason).push(r); }
        return [...m].map(([k, l]) => { opens['reason:' + k] = [t('lost_' + k), l]; return { name: t('lost_' + k), v: l.length, text: String(l.length), sub: `${anPct(l.length, S.lost.length)}${anSum(l) ? ' · ' + shortNum(anSum(l)) + ' ' + t('currency') : ''}`, open: 'reason:' + k }; }).sort((a, b) => b.v - a.v);
      };
      let html = '';

      if (tab === 'overview') {
        const best = bySum(byService)[0], often = [...byService].sort((a, b) => b.won.length - a.won.length)[0], why = reasons()[0];
        const segs = (k) => [...cl.values()].filter((c) => c.segment === k && c.all.some((r) => base.includes(r)));
        const risk = segs('risk'), top = [...buyers].map(([c, l]) => [c, anSum(l)]).sort((a, b) => b[1] - a[1])[0];
        const facts = [
          best && best.sum > 0 && t('anFactBest', { s: `<b>${esc(best.name)}</b>`, p: pctOf(best.sum, S.sum), m: money(best.sum) }),
          often && often.won.length > 0 && often !== best && t('anFactOften', { s: `<b>${esc(often.name)}</b>`, n: often.won.length }),
          top && top[1] > 0 && t('anFactTop', { s: `<a href="#/client/${encodeURIComponent(top[0].key)}">${esc(top[0].title)}</a>`, p: pctOf(top[1], S.sum) }),
          why && t('anFactLost', { s: `<b>${esc(why.name)}</b>`, n: why.v, a: S.lost.length }),
          risk.length > 0 && t('anFactRisk', { n: `<b>${risk.length}</b>` }) + ` <button type="button" class="link" data-an-seg-go="risk">${t('anShow')}</button>`,
        ].filter(Boolean);
        // Путь обращений, созданных в этом периоде: что с ними стало к сегодняшнему дню
        const ag = (r) => r.status === 'agreed' || r.status === 'won';
        const steps = [['anStepAsk', S.asked], ['anStepCalc', S.asked.filter((r) => ag(r) || r.total > 0)], ['anStepAgree', S.asked.filter(ag)], ['anStepWon', S.asked.filter((r) => r.status === 'won')]];
        steps.forEach(([k, l], i) => { opens['step:' + i] = [t(k), l]; });
        const tl = anTimeline(S.won, range); timeline = tl.sets;
        html = `<div class="stats stats-4">
            ${tile(t('statRevenue'), money(S.sum), delta(S.sum, P?.sum), 'won')}
            ${tile(t('anOrders'), fmt(S.won.length), delta(S.won.length, P?.won.length), 'won')}
            ${tile(t('clientAvg'), money(S.avg), delta(S.avg, P?.avg))}
            ${tile(t('anConv'), S.conv == null ? '—' : Math.round(S.conv * 100) + '%', t('anConvHint', { w: S.won.length, a: S.won.length + S.lost.length }))}
            ${tile(t('clientPaid'), money(S.paid), anPct(S.paid, S.sum) === '—' ? '' : t('anOfSum', { p: pctOf(S.paid, S.sum) }))}
            ${tile(t('clientDebt'), money(S.debt), t('clientDebtOrders', { n: opens.debt[1].length }), 'debt', S.debt ? 'stat-debt' : '')}
            ${tile(t('statClients'), fmt(buyers.size), t('anRepeat', { n: [...buyers.keys()].filter((c) => c.all.length > 1).length }))}
            ${tile(t('anTab_lost'), fmt(S.lost.length), lostSum ? t('anLostSum', { s: money(lostSum) }) : '', 'lost')}
          </div>
          ${facts.length ? `<div class="card an-facts"><h2>${t('anFacts')}</h2><ul>${facts.map((x) => `<li>${x}</li>`).join('')}</ul></div>` : ''}
          <div class="card an-time"><div class="an-time-head"><h2>${t('anTimeTitle')}</h2><span class="muted small">${tl.peak}</span></div>${tl.html}</div>
          <div class="an-two">
            <div class="card"><h2>${t('anTopServices')}</h2>${anBars(bySum(byService).filter((x) => x.won.length).slice(0, 8).map((x) => ({ name: x.name, v: x.sum, text: money(x.sum), sub: anPct(x.sum, S.sum), open: 'services:' + x.k })))}</div>
            <div class="card"><h2>${t('anFunnel')}</h2><p class="muted small an-note">${t('anFunnelHint')}</p>${anBars(S.asked.length ? steps.map(([k, l], i) => ({ name: t(k), v: l.length, text: String(l.length), sub: anPct(l.length, S.asked.length), open: 'step:' + i })) : [])}</div>
          </div>`;
      } else if (tab === 'services') {
        html = `<div class="an-two">
            <div class="card"><h2>${t('anBySum')}</h2>${anBars(bySum(byService).filter((x) => x.won.length).map((x) => ({ name: x.name, v: x.sum, text: money(x.sum), sub: anPct(x.sum, S.sum), open: 'services:' + x.k })))}</div>
            <div class="card"><h2>${t('anByCount')}</h2>${anBars([...byService].filter((x) => x.asked.length).sort((a, b) => b.asked.length - a.asked.length).map((x) => { opens['asked:' + x.k] = [x.name, x.asked]; return { name: x.name, v: x.asked.length, text: String(x.asked.length), sub: anPct(x.asked.length, S.asked.length), open: 'asked:' + x.k }; }))}</div>
          </div>
          <div class="card"><h2>${t('anTab_services')}</h2><p class="muted small an-note">${t('anServicesHint')}</p>${splitTable('services', t('service'), byService)}</div>`;
      } else if (tab === 'sources') {
        html = `<div class="card"><h2>${t('anTab_sources')}</h2><p class="muted small an-note">${t('anClickHint')}</p>${splitTable('sources', t('source'), split((r) => r.source, srcName, 'sources'))}</div>`;
      } else if (tab === 'managers') {
        html = `<div class="card"><h2>${t('anTab_managers')}</h2><p class="muted small an-note">${t('anClickHint')}</p>${splitTable('managers', t('manager'), split((r) => r.manager, (m) => m || t('notAssigned'), 'managers'))}</div>`;
      } else if (tab === 'lost') {
        const cols = [
          { k: 'client', label: t('client'), html: (r) => `<b>${leadNo(r.id)}</b> ${esc(r.c.title)}`, val: (r) => r.c.title },
          { k: 'service', label: t('service'), html: (r) => esc(r.service || '—'), val: (r) => r.service },
          { k: 'reason', label: t('lostReason'), html: (r) => `<span class="tag lead-lost">${t('lost_' + r.reason)}</span>`, val: (r) => t('lost_' + r.reason) },
          { k: 'comment', label: t('anComment'), sort: false, html: (r) => `<span class="an-comment">${esc(r.comment || '—')}</span>`, val: () => '' },
          { k: 'manager', label: t('manager'), html: (r) => esc(r.manager || '—'), val: (r) => r.manager },
          { k: 'total', label: t('colTotal'), num: true, html: (r) => (r.total ? money(r.total) : '—'), val: (r) => r.total },
          { k: 'date', label: t('anDate'), num: true, html: (r) => dayText(r.closedAt), val: (r) => r.closedAt },
        ];
        const svc = byService.filter((x) => x.lost.length).sort((a, b) => b.lost.length - a.lost.length);
        for (const x of svc) opens['lostsvc:' + x.k] = [x.name, x.lost];
        html = `<div class="stats">
            ${tile(t('anTab_lost'), fmt(S.lost.length), delta(S.lost.length, P?.lost.length).replace(/ (up|down)"/, '"'), 'lost')}
            ${tile(t('anLostShare'), anPct(S.lost.length, S.won.length + S.lost.length), t('anLostOf', { a: S.won.length + S.lost.length }))}
            ${tile(t('anLostMoney'), money(lostSum), t('anLostKnown', { n: lostKnown, a: S.lost.length }))}
          </div>
          <div class="an-two">
            <div class="card"><h2>${t('anReasons')}</h2>${anBars(reasons(), t('anNoLost'))}</div>
            <div class="card"><h2>${t('anLostServices')}</h2>${anBars(svc.map((x) => ({ name: x.name, v: x.lost.length, text: String(x.lost.length), sub: t('anLostRate', { p: pctOf(x.lost.length, x.won.length + x.lost.length) }), open: 'lostsvc:' + x.k })), t('anNoLost'))}</div>
          </div>
          <div class="card"><h2>${t('anLostList')}</h2>${anTable('lost', cols, S.lost, { first: 'date', empty: t('anNoLost'), click: (r) => 'lead:' + r.id })}</div>`;
      } else {
        // Клиенты: у кого в периоде есть заказ, отказ или обращение
        const m = new Map();
        for (const r of new Set([...S.won, ...S.lost, ...S.asked])) { if (!m.has(r.c)) m.set(r.c, { c: r.c, won: [], other: [] }); m.get(r.c)[r.status === 'won' && S.won.includes(r) ? 'won' : 'other'].push(r); }
        let list = [...m.values()].map((x) => {
          const cnt = {}; for (const r of x.won.length ? x.won : x.other) cnt[r.group] = (cnt[r.group] || 0) + 1;
          const sum = anSum(x.won);
          return { ...x, sum, debt: Math.max(0, sum - anSum(x.won, 'paid')), avg: x.won.length ? Math.round(sum / x.won.length) : 0, fav: Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([g]) => groupName(g))[0] || '' };
        }).sort((a, b) => b.sum - a.sum);
        // ABC: A — клиенты, которые дают первые 80% суммы, B — следующие 15%, C — остальные
        let acc = 0;
        for (const x of list) { x.abc = !x.sum ? '' : acc < S.sum * .8 ? 'A' : acc < S.sum * .95 ? 'B' : 'C'; acc += x.sum; }
        const count = (f) => list.filter(f).length;
        const segN = Object.fromEntries(AN_SEGMENTS.map((s) => [s, count((x) => x.c.segment === s)]));
        const abcN = ['A', 'B', 'C'].map((k) => [k, list.filter((x) => x.abc === k)]);
        const total = list.length;
        const q = anView.q;
        list = list.filter((x) => (!anView.segment || x.c.segment === anView.segment) && (!anView.abc || x.abc === anView.abc) && (!anView.debt || x.debt > 0));
        list = searchList(list, q, (x) => `${x.c.title} ${x.c.name} ${x.c.phone} ${telHref(x.c.phone)}`);
        for (const x of list) opens['client:' + x.c.key] = [x.c.title, [...x.won, ...x.other]];
        const cols = [
          { k: 'client', label: t('client'), html: (x) => `<b>${esc(x.c.title)}</b>${x.c.name ? `<div class="muted small">${esc(x.c.name)}</div>` : ''}`, val: (x) => x.c.title },
          { k: 'segment', label: t('anSegment'), html: (x) => `<span class="tag an-seg-${x.c.segment}">${t('anSeg_' + x.c.segment)}</span>`, val: (x) => AN_SEGMENTS.indexOf(x.c.segment) },
          { k: 'abc', label: 'ABC', html: (x) => (x.abc ? `<b>${x.abc}</b>` : '—'), val: (x) => x.abc || 'Z' },
          { k: 'orders', label: t('anOrders'), num: true, html: (x) => fmt(x.won.length), val: (x) => x.won.length },
          { k: 'sum', label: t('statRevenue'), num: true, html: (x) => (x.sum ? `<b>${money(x.sum)}</b>` : '—'), val: (x) => x.sum },
          { k: 'avg', label: t('clientAvg'), num: true, html: (x) => (x.avg ? money(x.avg) : '—'), val: (x) => x.avg },
          { k: 'debt', label: t('clientDebt'), num: true, html: (x) => (x.debt ? `<span class="an-debt">${money(x.debt)}</span>` : '—'), val: (x) => x.debt },
          { k: 'fav', label: t('anFav'), html: (x) => esc(x.fav || '—'), val: (x) => x.fav },
          { k: 'days', label: t('anLastOrder'), num: true, html: (x) => (x.c.last ? `<span title="${dayText(x.c.last)}">${x.c.days ? t('anDaysAgo', { n: x.c.days }) : t('anToday')}</span>` : '—'), val: (x) => (x.c.last ? x.c.days : 1e6) },
        ];
        html = `<div class="card"><h2>${t('anSegments')}</h2><p class="muted small an-note">${t('anSegmentsHint')}</p>
            <div class="an-segs">${AN_SEGMENTS.map((s) => `<button type="button" class="an-seg ${anView.segment === s ? 'on' : ''}" data-an-seg="${s}" aria-pressed="${anView.segment === s}"><b>${segN[s]}</b><span>${t('anSeg_' + s)}</span><span class="muted small">${t('anSegHint_' + s)}</span></button>`).join('')}</div></div>
          <div class="card"><h2>${t('anAbc')}</h2><p class="muted small an-note">${t('anAbcHint')}</p>
            <div class="an-segs an-abc">${abcN.map(([k, l]) => `<button type="button" class="an-seg ${anView.abc === k ? 'on' : ''}" data-an-abc="${k}" aria-pressed="${anView.abc === k}"><b>${k}</b><span>${t('anClientsN', { n: l.length })}</span><span class="muted small">${money(anSum(l, 'sum'))} · ${anPct(anSum(l, 'sum'), S.sum)}</span></button>`).join('')}</div></div>
          <div class="card"><div class="toolbar">
              <input id="an-q" type="search" value="${esc(q)}" placeholder="${esc(t('anSearch'))}" aria-label="${esc(t('search'))}">
              <label class="check"><input type="checkbox" id="an-debt" ${anView.debt ? 'checked' : ''}> ${t('anOnlyDebt')}</label>
              ${anView.segment || anView.abc || anView.debt || q ? `<button type="button" id="an-all">${t('anShowAll')}</button>` : ''}
            </div>
            <div class="muted small an-note">${t('anFound', { n: list.length, a: total })}</div>
            ${anTable('clients', cols, list, { first: 'sum', click: (x) => 'client:' + x.c.key })}</div>`;
      }
      body.innerHTML = html;
      main.querySelector('#an-reset').hidden = !(anView.service || anView.manager || anView.type || anView.source || anView.period !== '365');
      main.querySelector('.an-dates').hidden = anView.period !== 'custom';
      main.querySelectorAll('[data-an-period]').forEach((b) => { b.classList.toggle('on', b.dataset.anPeriod === anView.period); b.setAttribute('aria-pressed', b.dataset.anPeriod === anView.period); });
    };
    draw();

    const openRow = (key) => {
      const [kind, ...rest] = key.split(':'), id = rest.join(':');
      if (kind === 'lead') { location.hash = '#/lead/' + Number(id); return; }
      // Покупатель — его профиль; кто ещё не покупал — список обращений
      if (kind === 'client' && cl.get(id)?.buyer) { location.hash = '#/client/' + encodeURIComponent(id); return; }
      if (opens[key]) anOrders(...opens[key]);
    };
    main.addEventListener('click', (e) => {
      const el = (sel) => e.target.closest(sel);
      let x;
      if ((x = el('[data-an-period]'))) {
        if (x.dataset.anPeriod === 'custom' && anView.period !== 'custom' && !anView.from) {
          // Свои даты начинаем с того, что было выбрано
          const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
          const r = anRange(); anView.from = iso(r.from || Math.min(now, ...rows.map((y) => y.createdAt))); anView.to = iso(now);
          main.querySelector('#an-from').value = anView.from; main.querySelector('#an-to').value = anView.to;
        }
        anView.period = x.dataset.anPeriod; draw();
      } else if (el('#an-reset')) {
        Object.assign(anView, { period: '365', from: '', to: '', service: '', manager: '', type: '', source: '' });
        main.querySelectorAll('[data-an-f]').forEach((s) => { s.value = ''; }); draw();
      } else if ((x = el('[data-an-th]'))) {
        const [id, k] = x.dataset.anTh.split(':'), st = anView.sort[id], num = x.closest('th').classList.contains('num');
        anView.sort[id] = st.k === k ? { k, dir: -st.dir } : { k, dir: num ? -1 : 1 };
        draw(); body.querySelector(`[data-an-th="${id}:${k}"]`)?.focus();
      } else if ((x = el('[data-an-seg]'))) { anView.segment = anView.segment === x.dataset.anSeg ? '' : x.dataset.anSeg; draw(); body.querySelector(`[data-an-seg="${x.dataset.anSeg}"]`)?.focus(); }
      else if ((x = el('[data-an-abc]'))) { anView.abc = anView.abc === x.dataset.anAbc ? '' : x.dataset.anAbc; draw(); body.querySelector(`[data-an-abc="${x.dataset.anAbc}"]`)?.focus(); }
      else if ((x = el('[data-an-seg-go]'))) { Object.assign(anView, { segment: x.dataset.anSegGo, abc: '', debt: false, q: '', period: 'all' }); location.hash = '#/analytics/clients'; }
      else if (el('#an-all')) { Object.assign(anView, { segment: '', abc: '', debt: false, q: '' }); draw(); }
      else if ((x = el('[data-an-time]'))) { const b = timeline[x.dataset.anTime]; if (b?.rows.length) anOrders(b.full, b.rows); }
      else if ((x = el('[data-an-open]'))) { if (opens[x.dataset.anOpen]) anOrders(...opens[x.dataset.anOpen]); }
      else if ((x = el('[data-an-row]')) && !el('a')) openRow(x.dataset.anRow);
    });
    main.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('[data-an-row]')) openRow(e.target.dataset.anRow); });
    main.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.anF) { anView[el.dataset.anF] = el.value; draw(); }
      else if (el.dataset.anSort) { const [k, d] = el.value.split(':'); anView.sort[el.dataset.anSort] = { k, dir: Number(d) }; draw(); body.querySelector(`[data-an-sort="${el.dataset.anSort}"]`)?.focus(); }
      else if (el.id === 'an-from' || el.id === 'an-to') { anView[el.id.slice(3)] = el.value; draw(); }
      else if (el.id === 'an-debt') { anView.debt = el.checked; draw(); body.querySelector('#an-debt')?.focus(); }
    });
    main.addEventListener('input', (e) => {
      if (e.target.id !== 'an-q') return;
      anView.q = e.target.value; const pos = e.target.selectionStart; draw();
      const f = body.querySelector('#an-q'); f.focus(); f.setSelectionRange(pos, pos);
    });
    // Подсказка над столбцом (мышь и клавиатура)
    const tip = (e) => {
      const box = body.querySelector('.an-tip'), c = e.target.closest?.('[data-an-time]');
      if (!box) return;
      if (!c || e.type === 'focusout') { box.hidden = true; return; }
      const b = timeline[c.dataset.anTime], wrap = box.parentElement.getBoundingClientRect(), r = c.getBoundingClientRect();
      box.innerHTML = `<b>${money(anSum(b.rows))}</b><span>${esc(b.full)} · ${t('anOrdersN', { n: b.rows.length })}</span>`;
      box.hidden = false;
      box.style.top = Math.max(-34, c.querySelector('i').getBoundingClientRect().top - wrap.top - box.offsetHeight - (c.querySelector('em') ? 24 : 6)) + 'px';
      box.style.left = Math.max(0, Math.min(wrap.width - box.offsetWidth, r.left - wrap.left + r.width / 2 - box.offsetWidth / 2)) + 'px';
    };
    body.addEventListener('mouseover', tip); body.addEventListener('focusin', tip); body.addEventListener('focusout', tip);
    body.addEventListener('mouseleave', () => { const b = body.querySelector('.an-tip'); if (b) b.hidden = true; });
  }

  // ---------- Профиль ----------
  async function viewProfile() {
    const u = state.user;
    const first = !u.profile_done;
    const main = shell('profile', `
      <div class="page-head"><div><h1>${first ? t('profileWelcome') : esc(t('welcomeName', { name: u.first_name || u.name || '' }))}</h1>${first ? `<div class="muted">${t('profileWelcomeText')}</div>` : ''}</div></div>
      <form class="card profile-card" id="profile-form" novalidate>
        <div class="profile-head">
          <div class="avatar-edit">${avatarHtml(u, 'avatar avatar-lg')}
            <div class="avatar-actions">
              <label class="btn-link small avatar-pick">${t(u.avatar ? 'avatarChange' : 'avatarUpload')}<input type="file" id="pr-avatar" accept="image/jpeg,image/png,image/webp" hidden></label>
              ${u.avatar ? `<button type="button" class="link small" id="pr-avatar-del">${t('avatarRemove')}</button>` : ''}
            </div>
          </div>
          <div><div class="profile-name">${esc(u.name)}</div><span class="tag">${t('pos_' + (u.position || 'worker'))}</span>
            <span class="tag ${u.full ? 'ok' : ''}">${t(u.full ? 'accessFull' : 'accessLimited')}</span></div>
        </div>
        <div class="form-grid">
          <div><label for="pr-first">${t('firstName')} *</label><input id="pr-first" name="first_name" value="${esc(u.first_name)}" autocomplete="given-name"></div>
          <div><label for="pr-last">${t('lastName')} *</label><input id="pr-last" name="last_name" value="${esc(u.last_name)}" autocomplete="family-name"></div>
          <div><label for="pr-phone">${t('clientPhone')} *</label><input id="pr-phone" name="phone" type="tel" inputmode="tel" value="${esc(u.phone)}" placeholder="+998 90 123 45 67" autocomplete="tel"></div>
          <div><span class="label">${t('position')}</span><div class="static">${t('pos_' + (u.position || 'worker'))}</div><div class="muted small">${t('positionByAdmin')}</div></div>
          <div><span class="label">${t('login')}</span><div class="static">${esc(u.login)}</div></div>
          <div><span class="label">${t('langAndTheme')}</span><div class="prefs profile-prefs">${langSwitch()}${themeButton()}</div></div>
        </div>
        ${first ? '' : `<details class="pass-box"><summary>${t('changePassword')}</summary>
          <div class="form-grid">
            <div><label for="pr-cur">${t('currentPassword')}</label><input id="pr-cur" name="current_password" type="password" autocomplete="current-password"></div>
            <div><label for="pr-new">${t('newPassword')}</label><input id="pr-new" name="new_password" type="password" autocomplete="new-password"></div>
          </div></details>`}
        <div class="form-actions"><button class="primary" type="submit">${t(first ? 'profileSaveFirst' : 'save')}</button></div>
        <div class="error" id="profile-error"></div>
      </form>`);
    const form = main.querySelector('#profile-form');
    // Фото профиля: обрезаем по центру в квадрат 400×400 и сохраняем как JPEG
    const squareJpeg = async (file) => {
      const bmp = await createImageBitmap(file);
      const side = Math.min(bmp.width, bmp.height), size = Math.min(400, side);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
      return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
    };
    main.querySelector('#pr-avatar').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const blob = await squareJpeg(file).catch(() => null);
        if (!blob) { toast(t('err_bad_image'), true); return; }
        const res = await fetch('/api/profile/avatar', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || 'server_error'), { code: data.error });
        state.user = data.user;
        toast(t('saved'));
        viewProfile();
      } catch (err) { fail(err); }
    });
    main.querySelector('#pr-avatar-del')?.addEventListener('click', async () => {
      try { state.user = (await api('DELETE', '/api/profile/avatar')).user; toast(t('saved')); viewProfile(); } catch (err) { fail(err); }
    });
    if (first) form.querySelector(u.first_name ? (u.last_name ? '#pr-phone' : '#pr-last') : '#pr-first').focus();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const errEl = main.querySelector('#profile-error');
      if (!data.first_name.trim() || !data.last_name.trim() || !data.phone.trim()) { errEl.textContent = t('err_profile_required'); return; }
      if (!data.new_password) { delete data.new_password; delete data.current_password; }
      try {
        const { user } = await api('PUT', '/api/profile', data);
        state.user = user;
        toast(t('saved'));
        if (first) location.hash = homeHash(); else viewProfile();
      } catch (err) { errEl.textContent = errText(err); }
    });
  }

  // ---------- Админ-панель ----------
  async function viewAdmin() {
    if (!has('admin')) { location.hash = homeHash(); return; }
    const [stats, users, copies, mz] = await Promise.all([api('GET', '/api/stats'), api('GET', '/api/users'), api('GET', '/api/admin/backups'), api('GET', '/api/admin/calls')]);
    const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0).replace('.', ',') + '\u00a0' + t('mb');
    const copyRow = (c) => `<li><div><b>${new Date(c.at).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</b>
      <span class="tag">${t('copy_' + c.kind)}</span><div class="muted small">${t('copyInfo', { l: c.leads, f: c.files, s: mb(c.size) })}</div></div>
      <a class="btn-link" href="/api/admin/backups/download?id=${esc(c.id)}" download>${t('designDownload')}</a></li>`;
    // Копия должна появляться каждый день: последней больше полутора суток — предупреждение
    const lastAuto = copies.list.find((c) => c.kind === 'auto');
    const copyWarn = copies.error ? t('err_' + copies.error) : copies.list.length && (!lastAuto || Date.now() - lastAuto.at > 36 * 36e5) ? t('copyOld') : '';
    const main = shell('admin', `
      <div class="page-head"><h1>${t('adminTitle')}</h1></div>
      <div class="stats">
        <div class="stat"><span class="muted">${t('statProjects')}</span><b>${stats.projects}</b></div>
        <div class="stat"><span class="muted">${t('statMaterials')}</span><b>${stats.materials}</b></div>
        <div class="stat"><span class="muted">${t('statUsers')}</span><b>${stats.users}</b></div>
      </div>
      <form class="card" id="settings-form" novalidate>
        <h2>${t('settingsTitle')}</h2>
        <div class="row row-settings">
          <div><label for="s-margin">${t('marginDefaultLabel')}</label><input id="s-margin" name="margin" value="${fmt(state.settings.margin)}" inputmode="decimal"></div>
          <div><label for="s-vat">${t('vatLabel')}</label><input id="s-vat" name="vat" value="${fmt(state.settings.vat)}" inputmode="decimal"></div>
          <button class="primary" type="submit">${t('save')}</button>
        </div>
        <div class="error" id="settings-error"></div>
      </form>
      <form class="card" id="company-form" novalidate>
        <h2>${t('companyTitle')}</h2>
        <p class="muted small" style="margin:-8px 0 12px">${t('companyHint')}</p>
        <div class="form-grid">
          ${COMPANY_FIELDS.map(([k, label]) => `<div class="${['address', 'bank', 'address_uz', 'bank_uz'].includes(k) ? 'wide' : ''}"><label for="co-${k}">${t(label)}</label><input id="co-${k}" name="${k}" value="${esc(state.company[k] || '')}"></div>`).join('')}
        </div>
        <div class="form-actions"><button class="primary" type="submit">${t('save')}</button></div>
        <div class="error" id="company-error"></div>
      </form>
      <div class="card">
        <h2>${t('usersTitle')}</h2>
        <form id="user-form" novalidate>
          <div class="row row-user">
            <div><label for="u-first">${t('firstName')}</label><input id="u-first" name="first_name" autocomplete="off"></div>
            <div><label for="u-last">${t('lastName')}</label><input id="u-last" name="last_name" autocomplete="off"></div>
            <div><label for="u-phone">${t('clientPhone')}</label><input id="u-phone" name="phone" type="tel" inputmode="tel" autocomplete="off"></div>
            <div><label for="u-login">${t('login')}</label><input id="u-login" name="login" autocomplete="off" autocapitalize="off"></div>
            <div><label for="u-pass">${t('password')}</label><input id="u-pass" name="password" type="password" autocomplete="new-password"></div>
            <div><label for="u-pos">${t('position')}</label><select id="u-pos" name="position">${positionOptions().map((o) => `<option value="${o.value}" ${o.value === 'worker' ? 'selected' : ''}>${o.label}</option>`).join('')}</select></div>
            <button class="primary" type="submit">${t('addUser')}</button>
          </div>
          <div class="muted small" id="u-secs">${t('secs_worker')}</div>
          <div class="muted small">${t('accessByPosition')}</div>
          <div class="error" id="user-error"></div>
        </form>
        <div class="table-wrap"><table class="table m-cards users-table" style="margin-top:8px">
          <thead><tr><th>${t('fullName')}</th><th>${t('clientPhone')}</th><th>${t('login')}</th><th>${t('position')}</th><th>${t('access')}</th><th>${t('status')}</th><th style="width:250px"></th></tr></thead>
          <tbody id="users">${users.map((u) => {
            const me = u.id === state.user.id;
            return `<tr data-id="${u.id}">
              <td class="m-title"><span class="user-cell">${avatarHtml(u, 'avatar avatar-sm')}<span>${esc(u.name)} ${me ? `<span class="muted small">(${t('you')})</span>` : ''}${u.profile_done ? '' : `<div class="muted small">${t('profileNotFilled')}</div>`}</span></span></td>
              <td data-label="${esc(t('clientPhone'))}">${u.phone ? `<a href="tel:${esc(telHref(u.phone))}">${esc(u.phone)}</a>` : '<span class="muted">—</span>'}</td>
              <td data-label="${esc(t('login'))}">${esc(u.login)}</td>
              <td data-label="${esc(t('position'))}">${t('pos_' + (u.position || 'worker'))}</td>
              <td data-label="${esc(t('access'))}">${t(FULL_POSITIONS.includes(u.position) ? 'accessFull' : 'accessLimited')}<div class="muted small">${t('secs_' + (u.position === 'administrator' ? 'full' : FULL_POSITIONS.includes(u.position) ? 'manage' : (u.position || 'worker')))}</div></td>
              <td data-label="${esc(t('status'))}"><span class="tag ${u.active ? 'ok' : 'red'}">${t(u.active ? 'active' : 'blocked')}</span></td>
              <td class="num m-actions">
                <button data-act="edit">${t('edit')}</button>
                ${me ? '' : `<button data-act="toggle">${t(u.active ? 'block' : 'unblock')}</button>
                <button class="icon" data-act="delete" title="${t('delete')}" aria-label="${t('delete')}">✕</button>`}
              </td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>
      <form class="card" id="mz-form" novalidate>
        <h2>${t('mzTitle')} <span class="tag ${mz.connected ? 'ok' : ''}">${t(mz.connected ? 'mzOn' : 'mzOff')}</span></h2>
        <p class="muted small">${t('mzText')}</p>
        <div class="form-grid">
          <div><label for="mz-domain">${t('mzDomain')}</label><input id="mz-domain" name="domain" value="${esc(mz.domain)}" placeholder="levelprint.moizvonki.ru" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
          <div><label for="mz-user">${t('mzUser')}</label><input id="mz-user" name="user" value="${esc(mz.user)}" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
          <div><label for="mz-key">${t('mzKey')}</label><input id="mz-key" name="key" type="password" autocomplete="new-password" placeholder="${esc(mz.connected ? t('mzKeySaved') : '')}"></div>
        </div>
        ${mz.connected || mz.total ? `<p class="muted small">${t('mzInfo', { n: mz.total })}${mz.last_ok ? ' · ' + t('callsUpdated', { d: new Date(mz.last_ok).toLocaleString('ru-RU', DT) }) : ''}</p>` : ''}
        <div class="form-actions"><button class="primary" type="submit">${t(mz.connected ? 'mzSave' : 'mzConnect')}</button>${mz.connected ? `<button type="button" id="mz-off">${t('mzDisconnect')}</button>` : ''}</div>
        ${mz.lines.length ? `<div class="mz-line"><label for="mz-line">${t('mzLine')}</label>
          <select id="mz-line"><option value="">${t('mzLineAll')}</option>${mz.lines.map((l) => `<option value="${esc(l.key)}" ${l.key === mz.line ? 'selected' : ''}>${esc(lineName(l))}${new Set(mz.lines.map((x) => x.employee)).size > 1 ? ' · ' + esc(l.employee) : ''} — ${t('mzLineN', { n: l.n })}</option>`).join('')}</select>
          <p class="muted small">${t('mzLineHint')}</p></div>` : mz.connected ? `<p class="muted small">${t('mzLineLater')}</p>` : ''}
        <div class="error" id="mz-error">${mz.connected && mz.error ? t('err_' + mz.error) : ''}</div>
      </form>
      <div class="card" id="copies">
        <h2>${t('copyTitle')}</h2>
        <p class="muted small">${t('copyText')}</p>
        ${copyWarn ? `<div class="error">${copyWarn}</div>` : ''}
        ${copies.list.length ? `<ul class="copy-list">${copies.list.slice(0, 3).map(copyRow).join('')}</ul>
        ${copies.list.length > 3 ? `<details><summary>${t('copyMore', { n: copies.list.length - 3 })}</summary><ul class="copy-list">${copies.list.slice(3).map(copyRow).join('')}</ul></details>` : ''}` : `<p class="muted">${t('copyNone')}</p>`}
        <button type="button" id="copy-now">${t('copyNow')}</button>
        <p class="muted small copy-note">${t('copyPrivate')}</p>
      </div>
      <div class="card danger-zone">
        <h2>${t('clearTitle')}</h2>
        <p class="muted small">${t('clearText')}</p>
        <button type="button" class="danger" id="clear-orders">${t('clearBtn')}</button>
      </div>
      `);

    // Подключение «Моих звонков»: сервер проверяет данные и сразу загружает звонки
    const mzForm = main.querySelector('#mz-form');
    mzForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = mzForm.querySelector('[type="submit"]'), errEl = main.querySelector('#mz-error');
      btn.disabled = true;
      errEl.textContent = '';
      try { const r = await api('PUT', '/api/admin/calls', Object.fromEntries(new FormData(mzForm))); toast(t('mzDone', { n: r.total })); if (location.hash === '#/admin') viewAdmin(); }
      catch (err) { errEl.textContent = errText(err); btn.disabled = false; }
    });
    main.querySelector('#mz-line')?.addEventListener('change', async (e) => {
      try { await api('PUT', '/api/admin/calls/line', { line: e.target.value }); toast(t('saved')); } catch (err) { fail(err); viewAdmin(); }
    });
    main.querySelector('#mz-off')?.addEventListener('click', async () => {
      if (!(await confirmBox(t('mzOffConfirm')))) return;
      try { await api('DELETE', '/api/admin/calls'); toast(t('saved')); viewAdmin(); } catch (err) { fail(err); }
    });
    main.querySelector('#copy-now').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { await api('POST', '/api/admin/backups', {}); toast(t('copyDone')); } catch (err) { fail(err); }
      if (location.hash === '#/admin') viewAdmin();
    });

    // Начать с чистого листа: удалить все заявки и проекты (нужно ввести слово УДАЛИТЬ)
    main.querySelector('#clear-orders').addEventListener('click', async () => {
      const r = await ask({ title: t('clearTitle'), intro: t('clearConfirmIntro'), okText: t('clearBtn'), danger: true,
        fields: [{ name: 'confirm', label: t('clearConfirmLabel'), placeholder: 'УДАЛИТЬ' }] });
      if (!r) return;
      if (r.confirm.trim().toUpperCase() !== 'УДАЛИТЬ') { toast(t('err_confirm_required'), true); return; }
      try {
        const res = await api('POST', '/api/admin/clear-orders', { confirm: r.confirm });
        toast(t('clearDone', { l: res.leads, p: res.projects }));
        refreshBadge();
        viewAdmin();
      } catch (err) { fail(err); }
    });

    const coForm = main.querySelector('#company-form');
    coForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        state.company = await api('PUT', '/api/company', Object.fromEntries(new FormData(coForm)));
        main.querySelector('#company-error').textContent = '';
        toast(t('saved'));
      } catch (err) { main.querySelector('#company-error').textContent = errText(err); }
    });
    const sForm = main.querySelector('#settings-form');
    sForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        state.settings = await api('PUT', '/api/settings', Object.fromEntries(new FormData(sForm)));
        main.querySelector('#settings-error').textContent = '';
        toast(t('saved'));
      } catch (err) { main.querySelector('#settings-error').textContent = errText(err); }
    });
    const uForm = main.querySelector('#user-form');
    // Подсказка: какие разделы получит сотрудник с этой должностью
    uForm.querySelector('#u-pos').addEventListener('change', (e) => {
      uForm.querySelector('#u-secs').textContent = t('secs_' + (e.target.value === 'administrator' ? 'full' : FULL_POSITIONS.includes(e.target.value) ? 'manage' : e.target.value));
    });
    uForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('POST', '/api/users', Object.fromEntries(new FormData(uForm)));
        toast(t('saved'));
        viewAdmin();
      } catch (err) { main.querySelector('#user-error').textContent = errText(err); }
    });
    main.querySelector('#users').addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const u = users.find((x) => x.id === Number(btn.closest('tr').dataset.id));
      try {
        if (btn.dataset.act === 'edit') {
          const fields = [
            { name: 'first_name', label: t('firstName'), value: u.first_name },
            { name: 'last_name', label: t('lastName'), value: u.last_name },
            { name: 'phone', label: t('clientPhone'), value: u.phone, type: 'tel' },
          ];
          fields.push({ name: 'position', label: t('position'), value: u.position || 'worker', options: positionOptions() });
          fields.push({ name: 'password', label: `${t('newPassword')}`, type: 'password' });
          const r = await ask({ title: t('editUser'), fields });
          if (!r) return;
          if (!r.password) delete r.password;
          await api('PUT', `/api/users/${u.id}`, r);
          if (u.id === state.user.id) state.user = (await api('GET', '/api/me')).user;
        } else if (btn.dataset.act === 'toggle') {
          await api('PUT', `/api/users/${u.id}`, { active: !u.active });
        } else if (btn.dataset.act === 'delete') {
          if (!(await confirmBox(t('confirmDeleteUser', { name: u.name })))) return;
          await api('DELETE', `/api/users/${u.id}`);
        }
        toast(t('saved'));
        viewAdmin();
      } catch (err) { fail(err); }
    });
  }

  // ---------- Заказы на дизайн ----------
  // Дизайнер видит только данные заказа (без клиента). Этапы: информация → дизайн для КП → финальный дизайн (CorelDRAW)
  const DESIGN_FILTERS = ['all', 'new', 'process', 'done'];
  const designFits = (f) => (d) => (f === 'all' ? true : f === 'new' ? d.design_status === 'new'
    : f === 'process' ? ['kp', 'final'].includes(d.design_status) : d.design_status === 'done');
  const designTag = (s) => `<span class="tag ${s === 'done' ? 'ok' : s === 'new' ? 'lead-new' : 'lead-in_work'}">${t('dst_' + s)}</span>`;
  // Загрузка файлов дизайна: картинки для КП уменьшаются, остальные (CorelDRAW, PDF и т. д.) — как есть
  // Файл дизайна любого размера: больше 8 МБ — частями (обрыв связи — часть повторяется), с показом процентов
  const PART = 8 * 1024 * 1024;
  let bigUploads = 0;
  // Пока файл загружается, браузер спросит перед закрытием страницы
  window.addEventListener('beforeunload', (e) => { if (bigUploads) e.preventDefault(); });
  function postFile(url, headers, body, onSent) {
    return new Promise((done, bad) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
      if (onSent) x.upload.onprogress = (e) => onSent(e.loaded);
      x.onload = () => {
        let d = null;
        try { d = JSON.parse(x.responseText); } catch {}
        if (x.status === 200 && d) return done(d);
        bad(Object.assign(new Error('upload'), { code: d && d.error, retry: !(d && d.error) }));
      };
      x.onerror = x.onabort = () => bad(Object.assign(new Error('upload'), { code: 'upload_failed', retry: true }));
      x.send(body);
    });
  }
  async function sendDesignFile(url, headers, file, show) {
    const pct = (n) => show(Math.min(100, Math.floor(n / file.size * 100)));
    bigUploads++;
    try {
      if (file.size <= PART) return await postFile(url, headers, file, pct);
      let id = '';
      for (let at = 0; at < file.size; at += PART) {
        for (let n = 0; ; n++) {
          try {
            id = (await postFile(`/api/upload-part?offset=${at}${id ? '&id=' + id : ''}`, { 'Content-Type': 'application/octet-stream' }, file.slice(at, at + PART), (s) => pct(at + s))).id;
            break;
          } catch (err) {
            if (!err.retry || n >= 5) throw Object.assign(err, { code: err.code || 'upload_failed' });
            await new Promise((r) => { setTimeout(r, 1500 * (n + 1)); });
          }
        }
      }
      return await postFile(url, { ...headers, 'X-Upload-Id': id, 'X-Upload-Size': String(file.size) }, null);
    } catch (err) { throw Object.assign(err, { code: err.code || 'upload_failed' }); } finally { bigUploads--; }
  }
  async function uploadDesignFiles(url, files, st, { shrink = false } = {}) {
    let ok = 0;
    for (const [i, f] of files.entries()) {
      if (st) st.textContent = t('designUploading', { i: i + 1, n: files.length });
      try {
        const isCdr = /\.cdr$/i.test(f.name), isAi = /\.ai$/i.test(f.name), isPdf = !isAi && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
        const file = shrink && !isCdr && !isAi && !isPdf ? await shrinkImage(f) : f;
        const type = isCdr ? 'application/x-coreldraw' : isAi ? 'application/postscript' : isPdf ? 'application/pdf' : (file.type || 'application/octet-stream');
        const headers = { 'Content-Type': type, 'X-File-Name': encodeURIComponent(f.name) };
        if (shrink) {
          const res = await fetch(url, { method: 'POST', headers, body: file });
          if (!res.ok) { const d = await res.json().catch(() => ({})); throw Object.assign(new Error(d.error), { code: d.error }); }
        } else await sendDesignFile(url, headers, file, (p) => { if (st) st.textContent = `${t('designUploading', { i: i + 1, n: files.length })} ${p}%`; });
        ok++;
      } catch (err) { toast(errText(err), true); }
    }
    if (st) st.textContent = '';
    if (ok) toast(t('dzUploaded', { n: ok }));
    return ok;
  }
  // Плитки файлов: картинка — превью, PDF/CDR/другие — значок с расширением; файл открывается или скачивается
  // Дополнительная информация и файлы: менеджер → дизайнеру, дизайнер → печатнику / фрезеровщику
  function notesHtml(notes) {
    if (!notes || !notes.length) return '';
    return `<div class="notes-list"><div class="muted small">${t('notesTitle')}</div>${notes.map((n) => `
      <div class="note-item">
        <div class="note-head"><b>${n.kind === 'to_design' ? t('noteToDesign') : t((n.data ? 'noteMgrTo_' : 'noteToTarget_') + (n.target === 'cutter' ? 'cutter' : 'printer'))}</b>
          <span class="muted small">${esc(n.user_name || '—')} · ${when(n.created_at)}</span></div>
        ${n.data ? `<dl class="kv">${prodDetailsKv(n.data)}</dl>` : ''}
        ${n.text ? `<div class="pre">${esc(n.text)}</div>` : ''}
        ${designFilesHtml(n.files || [], designFileUrl)}
      </div>`).join('')}</div>`;
  }
  // Кнопка «Отправить дополнительную информацию» → файл, комментарий (дизайнеру — ещё «Кому отправить файл») и «Отправить»
  const noteBoxHtml = (withTarget, cur = '', allowed = ['printer', 'cutter']) => `<div class="note-box">
      <button type="button" class="note-open">+ ${t(withTarget ? 'noteOpenProd' : 'noteOpenDesign')}</button>
      <div class="note-form" hidden>
        <div><label class="upload-btn"><input type="file" class="note-files" multiple hidden>${t('noteFile')}</label></div>
        <div class="muted small note-chosen"></div>
        <label>${t('noteComment')}</label>
        <textarea class="note-text" rows="3" maxlength="3000" placeholder="${esc(t('noteCommentPh'))}"></textarea>
        ${withTarget ? `<span class="label">${t('designTarget')} *</span>
          <div class="segment yes-no" role="radiogroup" aria-label="${esc(t('designTarget'))}">
            ${['printer', 'cutter'].map((x) => `<label class="${cur === x && allowed.includes(x) ? 'on' : ''}"><input type="radio" name="note-target" value="${x}" ${!allowed.includes(x) ? 'disabled' : cur === x ? 'checked' : ''}> ${t('target_' + x)}</label>`).join('')}
          </div>` : ''}
        <div class="muted small note-status"></div>
        <div class="error note-error"></div>
        <div class="form-actions"><button type="button" class="primary note-send">${t('noteSend')}</button></div>
      </div>
    </div>`;
  function bindNoteBox(root, url) {
    const box = root.querySelector('.note-box');
    if (!box) return;
    const err = box.querySelector('.note-error');
    box.querySelector('.note-open').addEventListener('click', (e) => { e.currentTarget.hidden = true; box.querySelector('.note-form').hidden = false; });
    box.querySelector('.note-files').addEventListener('change', (e) => { box.querySelector('.note-chosen').textContent = [...e.target.files].map((f) => f.name).join(', '); });
    box.querySelectorAll('input[name="note-target"]').forEach((r) => r.addEventListener('change', () => {
      r.closest('.segment').querySelectorAll('label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
    }));
    box.querySelector('.note-send').addEventListener('click', async (e) => {
      const b = e.currentTarget;
      const files = [...box.querySelector('.note-files').files], text = box.querySelector('.note-text').value.trim();
      const tg = box.querySelector('input[name="note-target"]');
      const target = box.querySelector('input[name="note-target"]:checked')?.value || '';
      err.textContent = '';
      if (!files.length && !text) { err.textContent = t('err_note_empty'); return; }
      if (tg && !target) { err.textContent = t('err_design_target_required'); return; }
      b.disabled = true;
      try {
        const r = await api('POST', url, { text, target, files: files.length });
        if (files.length) await uploadDesignFiles(`/api/lead-notes/${r.id}/files`, files, box.querySelector('.note-status'));
        toast(t('noteSent'));
        refreshBadge();
        if (box.isConnected) route();
      } catch (ex) { b.disabled = false; err.textContent = errText(ex); }
    });
  }
  function designFilesHtml(list, urlOf, delAttr = '') {
    if (!list.length) return '';
    return `<div class="receipts design-files">${list.map((f) => {
      const isImg = /^image\/(jpeg|png|webp|gif)$/.test(f.mime), isPdf = f.mime === 'application/pdf';
      const ext = ((f.original_name || '').match(/\.(\w{1,6})$/) || [])[1] || (isPdf ? 'pdf' : 'file');
      const dl = !isImg && !isPdf;
      return `<figure class="receipt" data-id="${f.id}">
        <a href="${urlOf(f.id)}" ${dl ? `download="${esc(f.original_name || 'design.' + ext)}"` : 'target="_blank" rel="noopener"'} class="receipt-view" title="${esc(t(dl ? 'designDownload' : 'designOpen'))}">
          ${isImg ? `<img src="${urlOf(f.id)}" alt="${esc(f.original_name || '')}" loading="lazy">` : `<span class="receipt-pdf ${/^(cdr|ai)$/i.test(ext) ? 'cdr' : ''}">${esc(ext.toUpperCase())}${dl ? `<small>${t('designDownload')}</small>` : ''}</span>`}
        </a>
        <figcaption><span class="receipt-name">${esc(f.original_name || '—')}</span><span class="muted small">${when(f.created_at)}</span></figcaption>
        ${delAttr ? `<button type="button" class="icon receipt-del" ${delAttr}="${f.id}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>` : ''}
      </figure>`;
    }).join('')}</div>`;
  }
  const designFileUrl = (id) => `/api/design-files/${Number(id)}`;
  const leadPhotoUrl = (id) => `/api/lead-photos/${Number(id)}`;
  const designStepTab = (d) => (d.design_status === 'kp' ? 'kp' : ['final', 'done'].includes(d.design_status) ? 'final' : 'info');

  async function viewDesigns(filter = 'all') {
    if (!DESIGN_FILTERS.includes(filter)) filter = 'all';
    const list = await api('GET', '/api/design');
    const main = shell('design', `
      <div class="page-head"><div><h1>${t('designListTitle')}</h1></div></div>
      <nav class="tabs" role="tablist">
        ${DESIGN_FILTERS.map((f) => { const n = list.filter(designFits(f)).length; return `<a role="tab" href="#/design/${f}" class="${f === filter ? 'on' : ''}" aria-selected="${f === filter}">${t('dflt_' + f)}${n ? ` <span class="count">${n}</span>` : ''}${f !== 'all' ? hotCount(list.filter(designFits(f)).filter((x) => x.unseen_tab).length) : ''}</a>`; }).join('')}
      </nav>
      <div class="card">
        <div class="toolbar"><input id="search" type="search" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}"></div>
        ${ageLegend()}
        <div id="list"></div>
      </div>`);
    const listEl = main.querySelector('#list');
    let q = '';
    const draw = () => {
      let rows = list.filter(designFits(filter));
      rows = searchList(rows, q, (d) => `${leadNo(d.id)} ${d.service} ${d.details} ${d.manager_name}`);
      // Новые — сверху, дальше по времени поступления
      rows = [...rows].sort((a, b) => ((b.design_status === 'new') - (a.design_status === 'new')) || String(b.design_sent_at).localeCompare(String(a.design_sent_at)));
      listEl.innerHTML = `<div class="table-wrap"><table class="table leads-table m-cards">
        <thead><tr><th style="width:64px">№</th><th>${t('colReceived')}</th><th>${t('service')}</th><th>${t('manager')}</th><th class="kp-col">${t('designColKpSent')}</th><th class="kp-col">${t('designColConfirmed')}</th><th>${t('colStatus')}</th></tr></thead>
        <tbody>${rows.length ? rows.map((d) => {
          const isNew = d.design_status === 'new';
          const yn = (v) => (v ? `<span class="tag ok">${t('yes')}</span>` : `<span class="tag lead-lost">${t('no')}</span>`);
          return `<tr class="click ${isNew ? ageClass({ status: 'new', created_at: d.design_sent_at }) : ''}" data-design="${d.id}" data-step="${designStepTab(d)}" ${isNew ? `data-age="${esc(d.design_sent_at)}"` : ''}>
            <td class="m-no"><b>${leadNo(d.id)}</b>${hotBadge(d.unseen)}</td>
            <td class="muted small m-date">${when(d.design_sent_at)}${isNew ? `<div class="age-text">${ageText(d.design_sent_at)}</div>` : ''}</td>
            <td class="m-title">${esc(d.service || '—')}${d.details ? `<div class="muted small clamp2">${esc(d.details)}</div>` : ''}</td>
            <td data-label="${esc(t('manager'))}">${esc(d.manager_name || '—')}</td>
            <td class="kp-col" data-label="${esc(t('designColKpSent'))}">${yn(d.kp_sent)}</td>
            <td class="kp-col" data-label="${esc(t('designColConfirmed'))}">${yn(d.kp_confirmed)}</td>
            <td class="m-status">${designTag(d.design_status)}${d.new_info ? ` <span class="tag lead-new">${t('designNewInfo')}</span>` : ''}${d.lead_lost ? `<div class="small muted">${t('designLeadLost')}</div>` : ''}</td>
          </tr>`;
        }).join('') : `<tr><td colspan="7" class="empty">${list.length ? t('noResults') : t('noDesigns')}</td></tr>`}</tbody>
      </table></div>`;
    };
    draw();
    if (filter !== 'all') markLeadsSeen('design', list.filter(designFits(filter)));
    main.querySelector('#search').addEventListener('input', (e) => { q = e.target.value; draw(); });
    listEl.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-design]');
      if (tr) location.hash = `#/design-order/${tr.dataset.design}/${tr.dataset.step}`;
    });
  }

  const sizeMoreOf = (d) => { try { const v = typeof d.size_more === 'string' ? JSON.parse(d.size_more || '[]') : d.size_more; return Array.isArray(v) ? v : []; } catch { return []; } };
  const hasSizes = (d) => d.size_w > 0 || !!d.sizes || !!d.size_name || sizeMoreOf(d).length > 0;
  // Материал с размерами в деталях заказа; pre — приставка имён полей ('' — основной, 'sz1_' … — добавленные кнопкой)
  function sizeMatHtml(v, pre, dis) {
    const num = (x) => (x != null ? esc(String(x).replace('.', ',')) : '');
    const inp = (k, label, ph) => `<label class="size-in"><span class="muted small">${t(label)}</span><input name="${pre + k}" inputmode="decimal" value="${num(v[k])}" placeholder="${ph}" ${dis}></label>`;
    const radio = (val, label) => `<label class="${v.size_extra === val ? 'on' : ''}"><input type="radio" name="${pre}size_extra" value="${val}" ${v.size_extra === val ? 'checked' : ''} ${dis}> ${t(label)}</label>`;
    const area = (cls) => `<span class="size-x">=</span><div class="size-area"><span class="muted small">${t('sizeArea')}</span><b class="${cls}">—</b></div>`;
    // Название — только у заказов, где его уже ввели (поле убрано по просьбе владельца)
    const named = pre || v.size_name || sizeMoreOf(v).length;
    return `<div class="size-mat ${pre ? 'extra-form' : ''}" data-pre="${pre}">
      ${pre ? `<div class="mat-head"><h3></h3>${dis ? '' : `<button type="button" class="icon" data-size-del title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>`}</div>` : ''}
      <div class="form-grid">
        ${named ? `<div class="wide"><label for="w-${pre}size-name">${t('sizeMat')}</label><input id="w-${pre}size-name" name="${pre}size_name" value="${esc(v.size_name || '')}" placeholder="${esc(t('sizeMatPh'))}" maxlength="200" autocomplete="off" ${dis}></div>` : ''}
        <div class="size-box"><span class="label">${t('sizesMain')}</span>
          <div class="size-row">${inp('size_w', 'sizeW', '2,2')}<span class="size-x">×</span>${inp('size_h', 'sizeH', '2,8')}${area('area-1')}</div>
          ${!pre && v.sizes && v.size_w == null && !sizeMoreOf(v).length ? `<div class="muted small">${t('sizesOld', { s: esc(v.sizes) })}</div>` : ''}
        </div>
        <div class="wide"><span class="label">${t('sizeExtraQ')}</span>
          <div class="segment yes-no size-extra-q" role="radiogroup">${radio(1, 'yes')}${radio(0, 'no')}</div></div>
        <div class="size-box size-extra" ${v.size_extra === 1 ? '' : 'hidden'}><span class="label">${t('sizesExtra')}</span>
          <div class="size-row">${inp('size2_w', 'sizeWcm', '50')}<span class="size-x">×</span>${inp('size2_h', 'sizeHcm', '30')}</div>
          <div class="size-total"><span>${t('sizesTotal')}</span><b class="area-total">—</b></div>
        </div>
      </div></div>`;
  }
  const sizeField = (box, k) => box.querySelector(`[name="${box.dataset.pre}${k}"]`);
  // Общий размер: дополнительный (см) прибавляется к основному — ширина к ширине, высота к высоте (5 × 6 м + 50 × 30 см = 5,5 × 6,3 м)
  function sizeSum(d) {
    const on = Number(d.size_extra) === 1, sum = (a, cm) => (a > 0 ? Math.round((Number(a) + (on && cm > 0 ? Number(cm) / 100 : 0)) * 10000) / 10000 : null);
    return { size_w: sum(d.size_w, d.size2_w), size_h: sum(d.size_h, d.size2_h), extra: on && (d.size2_w > 0 || d.size2_h > 0) };
  }
  // Площадь основного размера и общий размер — сразу при вводе
  function drawSizeArea(box) {
    const v = (k) => parseNum(sizeField(box, k).value), mul = (a, b) => (a > 0 && b > 0 ? a * b : 0);
    const a1 = mul(v('size_w'), v('size_h')), s = sizeSum({ size_w: v('size_w'), size_h: v('size_h'), size2_w: v('size2_w'), size2_h: v('size2_h'), size_extra: 1 });
    box.querySelector('.area-1').textContent = a1 ? `${fmt(a1)} ${t('sqm')}` : '—';
    box.querySelector('.area-total').textContent = a1 ? `${fmt4(s.size_w)} × ${fmt4(s.size_h)} ${t('sqmM')} = ${fmt4(s.size_w * s.size_h)} ${t('sqm')}` : '—';
  }
  // Размеры заказа: у каждого материала — название, основной размер (м) и дополнительный (см)
  function sizesKv(d) {
    const list = [d, ...sizeMoreOf(d)];
    if (list.length === 1 && !d.size_name) return sizesKv1(d);
    return list.map((x, i) => `<dt>${list.length > 1 ? t('matN', { n: i + 1 }) : t('sizeMat')}</dt><dd><b>${esc(x.size_name || '—')}</b></dd>` + sizesKv1({ ...x, sizes: '' })).join('');
  }
  function sizesKv1(d) {
    if (!(d.size_w > 0 && d.size_h > 0)) return `<dt>${t('sizes')}</dt><dd>${esc(d.sizes || '—')}</dd>`;
    let h = `<dt>${t('sizesMain')}</dt><dd class="size-kv">${t('sizeW')}: <b>${fmt(d.size_w)}</b><br>${t('sizeH')}: <b>${fmt(d.size_h)}</b></dd>`;
    const all = sizeSum(d);
    if (all.extra) {
      h += `<dt>${t('sizesExtra')}</dt><dd class="size-kv">${t('sizeWcm')}: <b>${fmt(d.size2_w || 0)}</b><br>${t('sizeHcm')}: <b>${fmt(d.size2_h || 0)}</b></dd>
        <dt>${t('sizesTotal')}</dt><dd class="size-kv">${t('sizeW')}: <b>${fmt4(all.size_w)}</b><br>${t('sizeH')}: <b>${fmt4(all.size_h)}</b></dd>`;
    }
    return h;
  }
  // Размеры одной строкой без площади (для списка производства): «3 × 6 м + 15 × 5 см»
  function sizesShort(d) {
    if (!(d.size_w > 0 && d.size_h > 0)) return d.sizes || '';
    const n = (v) => String(v).replace('.', ',');
    return `${n(d.size_w)} × ${n(d.size_h)} м` + (d.size_extra === 1 && d.size2_w > 0 && d.size2_h > 0 ? ` + ${n(d.size2_w)} × ${n(d.size2_h)} см` : '');
  }
  // Кому отправить финальный файл: printer / cutter / both / none
  const sendKey = (ts) => (!ts || !ts.length ? 'none' : ts.length > 1 ? 'both' : ts[0]);
  async function viewDesignOrder(id, tab) {
    const d = await api('GET', `/api/design/${id}`);
    const st = d.design_status, svc = d.service_targets;
    const kpOpen = st !== 'new', finalOpen = st === 'final' || st === 'done';
    if (!tab || (tab === 'kp' && !kpOpen) || (tab === 'final' && !finalOpen) || !['info', 'kp', 'final'].includes(tab)) tab = designStepTab(d);
    const canKp = st === 'kp' || st === 'final', canFinal = st === 'final';
    const stepIdx = { new: 0, kp: 1, final: 2, done: 3 }[st];
    // Кнопка внизу этапа: «Готов дизайн к КП» → «Готов финальный дизайн» → «Дизайн готов»
    const next = tab === 'info' && st === 'new' ? ['kp', 'designNextKp']
      : tab === 'kp' && st === 'kp' ? ['final', d.a4_only ? 'designNextA4' : 'designNextFinal']
        : tab === 'final' && st === 'final' ? ['done', d.a4_only ? 'designDoneA4' : 'designSendTo_' + sendKey(d.design_targets)] : null;
    const blockFinal = next && next[0] === 'final' ? (!d.design_confirmed_at ? 'designWaitConfirm' : !(d.paid_pct > 0) ? 'designWaitPay' : '') : '';
    const nextHtml = next ? `<div class="card step-next">
        <div class="muted small" id="step-hint">${t((blockFinal || next[1]) + 'Hint')}</div>
        <button type="button" class="primary step-next-btn" id="step-next" data-stage="${next[0]}" ${blockFinal ? 'disabled' : ''}>${next[0] === 'done' ? '➜ ' : next[0] === 'kp' ? '' : '✓ ' + t('stepDone')}<span id="step-label">${next[0] === 'done' || next[0] === 'kp' ? '' : '→ '}${t(next[1])}</span></button>
      </div>` : '';
    // Бумага A4 — только у дизайнера: тип и количество (печатнику не отправляется)
    const a4Card = d.a4 ? `<div class="card"><h2>${t('a4Title')}</h2><p class="muted small">${t('a4DesignerHint')}</p><dl class="kv">${prodDetailsKv(d.a4, false)}</dl></div>` : '';
    const info = `
      ${a4Card}
      <div class="card">
        <h2>${t('designInfoTitle')}</h2>
        <dl class="kv">
          <dt>${t('service')}</dt><dd><b>${esc(d.service || '—')}</b></dd>
          <dt>${t('detailsAgreed')}</dt><dd class="pre">${esc(d.details || '—')}</dd>
          ${sizesKv(d)}
          <dt>${t('prodDays')}</dt><dd>${d.prod_days ? t('prodDaysN', { n: d.prod_days }) : '—'}</dd>
          <dt>${t('installNeeded')}</dt><dd>${d.install === 1 ? t('yes') : d.install === 0 ? t('no') : '—'}</dd>
          <dt>${t('manager')}</dt><dd>${esc(d.manager_name || '—')}</dd>
          ${d.designer_name ? `<dt>${t('designer')}</dt><dd>${esc(d.designer_name)}</dd>` : ''}
        </dl>
      </div>
      <div class="card">
        <h2>${t('designSampleTitle')}</h2>
        ${d.design_samples.length ? designFilesHtml(d.design_samples, designFileUrl) : `<div class="receipt-empty">${t('designNoSample')}</div>`}
      </div>
      ${d.notes.some((n) => n.kind === 'to_design') ? `<div class="card">${notesHtml(d.notes.filter((n) => n.kind === 'to_design'))}</div>` : ''}`;
    // Дизайн для КП: большой «+» → загрузка, «Отправить изображения для КП» → в КП менеджера; ниже — подтверждённые клиентом
    const kpUnsent = d.design_kp.filter((f) => f.kp_sent === 0).length;
    // Варианты 1–3 (последняя картинка каждого); старые картинки без варианта — списком выше
    const kpVar = [1, 2, 3].map((v) => d.design_kp.filter((f) => f.variant === v).pop() || null);
    const kpOld = d.design_kp.filter((f) => !f.variant);
    // Отправить можно только все три варианта
    const kpLeft = kpVar.map((f, i) => (f ? '' : t('kpVariantN', { n: i + 1 }))).filter(Boolean);
    const kp = `
      <div class="card">
        <h2>${t('designKpUploadTitle')}</h2>
        <p class="muted small">${t('designKpHint')}</p>
        <div class="muted small" id="kp-status"></div>
        ${kpOld.length ? designFilesHtml(kpOld, leadPhotoUrl, canKp ? 'data-del-kp' : '') : ''}
        ${canKp || kpVar.some(Boolean) ? `<div class="kp-variants">${kpVar.map((f, i) => `<div class="kp-variant">
          ${f ? `<figure class="kp-var-img">
              <a href="${leadPhotoUrl(f.id)}" target="_blank" rel="noopener"><img src="${leadPhotoUrl(f.id)}" alt="" loading="lazy"></a>
              ${f.kp_sent === 0 ? `<span class="kp-var-tag">${t('designKpNotSent')}</span>` : ''}
              ${canKp ? `<button type="button" class="icon receipt-del" data-del-kp="${f.id}" title="${esc(t('delete'))}" aria-label="${esc(t('delete'))}">✕</button>` : ''}
            </figure>`
            : canKp ? `<label class="kp-plus kp-slot" title="${esc(t('designKpUpload'))}"><input type="file" class="kp-input" data-variant="${i + 1}" accept="image/jpeg,image/png,image/webp" hidden><span aria-hidden="true">+</span></label>`
            : `<div class="kp-slot kp-slot-empty">—</div>`}
          <div class="kp-var-name">${t('kpVariantN', { n: i + 1 })}</div></div>`).join('')}</div>`
          : kpOld.length ? '' : `<div class="receipt-empty">${t('designKpNone')}</div>`}
        ${canKp ? `<div class="form-actions kp-send-row">${kpUnsent ? `<span class="small ${kpLeft.length ? 'service-off' : 'muted'}">${kpLeft.length ? t('designKpLeft', { s: kpLeft.join(', ') }) : t('designKpUnsent', { n: kpUnsent })}</span>` : ''}<button type="button" class="primary" id="kp-send" ${kpUnsent && !kpLeft.length ? '' : 'disabled'}>${t('designKpSend')}</button></div>` : ''}
      </div>
      <div class="card">
        <h2>${t('designKpTitle')}</h2>
        <p class="kp-confirmed-label"><b>${t('designConfirmedTitle')}</b>${d.design_confirmed_at ? ` <span class="muted small">${when(d.design_confirmed_at)}</span>` : ''}</p>
        ${d.confirmed.length ? designFilesHtml(d.confirmed, leadPhotoUrl) : `<div class="receipt-empty">${t('designConfirmedNone')}</div>`}
      </div>`;
    // Подтверждённые клиентом изображения — и на вкладке финального дизайна (менеджер может прислать их позже)
    const confirmedCard = d.confirmed.length ? `<div class="card">
        <h2>${t('designConfirmedTitle')}</h2>${d.design_confirmed_at ? `<p class="muted small">${when(d.design_confirmed_at)}</p>` : ''}
        ${designFilesHtml(d.confirmed, leadPhotoUrl)}
      </div>` : '';
    const fin = `
      ${confirmedCard}
      ${st === 'done' ? `<div class="card banner banner-won"><b>✓ ${t(d.design_targets.length ? 'designSentTo_' + sendKey(d.design_targets) : 'designDoneBanner')}</b> <span class="muted small">${when(d.design_done_at)}</span></div>` : ''}
      ${a4Card}
      ${d.a4_only ? '' : `<div class="card">
        <h2>${t('designFinalTitle')}</h2>
        <div class="design-target">
          <span class="label">${t('designTarget')} *</span>
          <div class="segment yes-no" role="group" aria-label="${esc(t('designTarget'))}">
            ${['printer', 'cutter'].map((x) => `<label class="${d.design_targets.includes(x) ? 'on' : ''}"><input type="checkbox" name="d-target" value="${x}" ${d.design_targets.includes(x) ? 'checked' : ''} ${canFinal && (svc.includes(x) || d.design_targets.includes(x)) ? '' : 'disabled'}> ${t('target_' + x)}</label>`).join('')}
          </div>
          ${canFinal ? ['printer', 'cutter'].filter((x) => !svc.includes(x)).map((x) => `<p class="small service-off">${t(x === 'printer' && d.a4 ? 'a4NotPrinter' : 'err_service_off_' + x)}</p>`).join('') : ''}
          ${svc.length > 1 ? `<p class="muted small">${t('designTargetBothHint')}</p>` : ''}
        </div>
        ${(() => {
          // Старые файлы без получателя — всем получателям
          const common = d.design_finals.filter((f) => !f.target);
          const kinds = ['printer', 'cutter'].filter((x) => d.design_targets.includes(x) || d.design_finals.some((f) => f.target === x));
          return (common.length ? `<div class="fin-target"><h3>${t('designFinalCommon')}</h3>${designFilesHtml(common, designFileUrl, canFinal ? 'data-del-final' : '')}</div>` : '')
            + (kinds.length ? kinds.map((x) => {
              const files = d.design_finals.filter((f) => f.target === x), on = d.design_targets.includes(x);
              const cm = x === 'cutter' ? d.design_comment_cut : d.design_comment;
              return `<div class="fin-target ${on ? '' : 'off'}" data-fin="${x}">
                <div class="photos-head"><h3>${t('designFilesFor_' + x)}</h3>
                  ${canFinal && on ? `<label class="upload-btn"><input type="file" class="fin-input" data-target="${x}" accept=".cdr,.ai,application/pdf,image/*" multiple hidden>${t('designFinalUpload')}</label>` : ''}</div>
                ${on ? '' : `<p class="muted small">${t('designTargetOff')}</p>`}
                <p class="muted small">${t('designFinalHint')}</p>
                <div class="muted small fin-status"></div>
                ${files.length ? designFilesHtml(files, designFileUrl, canFinal ? 'data-del-final' : '') : `<div class="receipt-empty">${t('designFinalNone')}</div>`}
                ${on || cm ? `<div class="design-comment">
                  <label for="d-comment-${x}">${t('designCommentFor_' + x)}</label>
                  <textarea id="d-comment-${x}" class="d-comment" data-target="${x}" rows="3" maxlength="3000" placeholder="${esc(t('designCommentPh'))}" ${canFinal ? '' : 'disabled'}>${esc(cm || '')}</textarea>
                  ${canFinal ? `<div class="form-actions"><button type="button" class="d-comment-save" data-target="${x}">${t('save')}</button></div>` : ''}
                </div>` : ''}
              </div>`;
            }).join('') : (common.length ? '' : `<div class="receipt-empty">${t('designTargetPick')}</div>`));
        })()}
      </div>`}
      ${st === 'done' ? `<div class="card">
        ${d.notes.some((n) => n.kind === 'to_design') ? notesHtml(d.notes.filter((n) => n.kind === 'to_design')) : ''}
        ${notesHtml(d.notes.filter((n) => n.kind === 'to_prod'))}
        ${d.lead_lost || d.project_done || !svc.length ? '' : noteBoxHtml(true, d.design_target, svc)}
      </div>` : ''}`;
    const tabs = [['info', true], ['kp', kpOpen], ['final', finalOpen]];
    const main = shell('design', `
      ${backButton('#/design')}
      <div class="page-head"><div>
        <div class="muted"><a href="#/design">${t('navDesign')}</a> · ${when(d.design_sent_at)}</div>
        <h1>${t('designOrderNo', { n: leadNo(d.id) })} ${designTag(st)}</h1>
        <div class="pay-cell ${d.paid_pct > 0 ? 'ok' : 'bad'}">${d.paid_pct > 0 ? t('paidPct', { p: fmt(d.paid_pct) }) : t('notPaid')}</div>
      </div></div>
      <ol class="steps">${['dtab_info', 'dtab_kp', 'dtab_final'].map((k, i) => `<li class="${i < stepIdx ? 'done' : i === stepIdx ? 'on' : ''}">${t(k)}</li>`).join('')}</ol>
      ${d.lead_lost ? `<div class="card banner banner-lost"><b>${t('designLeadLost')}</b></div>` : ''}
      <nav class="tabs tabs-big" role="tablist">
        ${tabs.filter(([, on]) => on).map(([k]) => `<a role="tab" href="#/design-order/${d.id}/${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${t('dtab_' + k)}${k === 'kp' && d.design_kp.length ? ` <span class="count">${d.design_kp.length}</span>` : ''}${k === 'final' && d.design_finals.length ? ` <span class="count">${d.design_finals.length}</span>` : ''}</a>`).join('')}
      </nav>
      ${tab === 'info' ? (st === 'new' ? confirmedCard : '') + info : tab === 'kp' ? kp : fin}
      ${nextHtml}`);
    const reload = (to) => { const h = `#/design-order/${d.id}/${to || tab}`; if (location.hash === h) route(); else location.hash = h; };
    main.addEventListener('click', async (e) => {
      const sb = e.target.closest('[data-stage]');
      if (sb) {
        sb.disabled = true;
        try {
          const cms = {};
          main.querySelectorAll('.d-comment').forEach((cm) => {
            const k = cm.dataset.target === 'cutter' ? 'comment_cut' : 'comment', was = cm.dataset.target === 'cutter' ? d.design_comment_cut : d.design_comment;
            if (!cm.disabled && cm.value.trim() !== (was || '')) cms[k] = cm.value;
          });
          if (Object.keys(cms).length) await api('PUT', `/api/design/${d.id}/meta`, cms);
          await api('POST', `/api/design/${d.id}/stage`, { stage: sb.dataset.stage });
          refreshBadge();
          reload(sb.dataset.stage === 'done' ? 'final' : sb.dataset.stage);
        } catch (err) { sb.disabled = false; fail(err); }
        return;
      }
      const dk = e.target.closest('[data-del-kp]'), df = e.target.closest('[data-del-final]');
      if (dk || df) {
        if (!(await confirmBox(t('confirmDeletePhoto')))) return;
        try { await api('DELETE', dk ? `/api/design/kp/${dk.dataset.delKp}` : `/api/design-files/${df.dataset.delFinal}`); route(); } catch (err) { fail(err); }
      }
    });
    // Получатели: можно выбрать обоих — у каждого свои файлы и комментарий
    main.querySelectorAll('input[name="d-target"]').forEach((r) => r.addEventListener('change', async () => {
      const targets = [...main.querySelectorAll('input[name="d-target"]')].filter((x) => x.checked).map((x) => x.value);
      try { await api('PUT', `/api/design/${d.id}/meta`, { targets }); toast(t('saved')); route(); }
      catch (err) { r.checked = !r.checked; fail(err); }
    }));
    bindNoteBox(main, `/api/design/${d.id}/notes`);
    main.querySelectorAll('.d-comment-save').forEach((b) => b.addEventListener('click', async () => {
      const x = b.dataset.target, v = main.querySelector(`#d-comment-${x}`).value;
      try {
        await api('PUT', `/api/design/${d.id}/meta`, x === 'cutter' ? { comment_cut: v } : { comment: v });
        if (x === 'cutter') d.design_comment_cut = v.trim(); else d.design_comment = v.trim();
        toast(t('saved'));
      } catch (err) { fail(err); }
    }));
    main.querySelector('#kp-send')?.addEventListener('click', async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { const r = await api('POST', `/api/design/${d.id}/kp-send`, {}); toast(t('designKpSent', { n: r.sent })); route(); } catch (err) { b.disabled = false; fail(err); }
    });
    main.querySelectorAll('.kp-input').forEach((inp) => inp.addEventListener('change', async (e) => {
      const files = [...e.target.files].slice(0, 1); e.target.value = '';
      await uploadDesignFiles(`/api/design/${d.id}/kp?variant=${Number(inp.dataset.variant)}`, files, main.querySelector('#kp-status'), { shrink: true });
      route();
    }));
    main.querySelectorAll('.fin-input').forEach((inp) => inp.addEventListener('change', async (e) => {
      const files = [...e.target.files]; e.target.value = '';
      await uploadDesignFiles(`/api/design/${d.id}/final?target=${inp.dataset.target}`, files, inp.closest('.fin-target').querySelector('.fin-status'));
      if (inp.isConnected) route();
    }));
  }

  // ---------- Заказы на печать и заказы на резку (отдельные разделы) ----------
  // print — печатник (design_target = printer), cut — фрезеровщик/лазерщик (cutter). Видят только данные заказа и файлы дизайнера.
  // Этапы: 1) информация о заказе → 2) скачать файл → 3) загрузить готовый результат и нажать «Готово»
  const WORK_FILTERS = ['all', 'new', 'process', 'done'];
  const WORK_KIND = { print: 'printer', cut: 'cutter' };
  const workFits = (f) => (d) => (f === 'all' ? true : f === 'new' ? d.prod_status === 'new'
    : f === 'process' ? ['work', 'result'].includes(d.prod_status) : d.prod_status === 'done');
  const workTag = (s) => `<span class="tag ${s === 'done' ? 'ok' : s === 'new' ? 'lead-new' : 'lead-in_work'}">${t('pst_' + s)}</span>`;
  const workTitle = (sec) => t(sec === 'cut' ? 'navWork_cutter' : 'navWork_printer');
  const workStepTab = (d) => (d.prod_status && d.prod_status !== 'new' ? 'file' : 'info');

  async function viewWorks(sec, filter = 'all') {
    if (!WORK_FILTERS.includes(filter)) filter = 'all';
    const list = await api('GET', `/api/work?kind=${WORK_KIND[sec]}`);
    const main = shell(sec, `
      <div class="page-head"><div><h1>${workTitle(sec)}</h1></div></div>
      <nav class="tabs" role="tablist">
        ${WORK_FILTERS.map((f) => { const n = list.filter(workFits(f)).length; return `<a role="tab" href="#/${sec}/${f}" class="${f === filter ? 'on' : ''}" aria-selected="${f === filter}">${t('dflt_' + f)}${n ? ` <span class="count">${n}</span>` : ''}${f !== 'all' ? hotCount(list.filter(workFits(f)).filter((x) => x.unseen_tab).length) : ''}</a>`; }).join('')}
      </nav>
      <div class="card">
        <div class="toolbar"><input id="search" type="search" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}"></div>
        ${ageLegend()}
        <div id="list"></div>
      </div>`);
    const listEl = main.querySelector('#list');
    let q = '';
    const draw = () => {
      let rows = list.filter(workFits(filter));
      rows = searchList(rows, q, (d) => `${leadNo(d.id)} ${d.service} ${workDetailText(sec, d)} ${d.manager_name}`);
      rows = [...rows].sort((a, b) => ((b.prod_status === 'new') - (a.prod_status === 'new')) || String(b.prod_sent_at).localeCompare(String(a.prod_sent_at)));
      listEl.innerHTML = `<div class="table-wrap"><table class="table leads-table m-cards">
        <thead><tr><th style="width:64px">№</th><th>${t('colReceived')}</th><th>${t('service')}</th><th>${t(sec === 'cut' ? 'cutInfo' : 'printInfo')}</th><th>${t('colStatus')}</th></tr></thead>
        <tbody>${rows.length ? rows.map((d) => {
          const isNew = d.prod_status === 'new';
          return `<tr class="click ${isNew ? ageClass({ status: 'new', created_at: d.prod_sent_at }) : ''}" data-work="${d.id}" data-step="${workStepTab(d)}" ${isNew ? `data-age="${esc(d.prod_sent_at)}"` : ''}>
            <td class="m-no"><b>${leadNo(d.id)}</b>${hotBadge(d.unseen)}</td>
            <td class="muted small m-date">${when(d.prod_sent_at)}${isNew ? `<div class="age-text">${ageText(d.prod_sent_at)}</div>` : ''}</td>
            <td class="m-title">${esc(d.service || '—')}</td>
            <td data-label="${esc(t(sec === 'cut' ? 'cutInfo' : 'printInfo'))}">${esc(workDetailText(sec, d) || '—')}</td>
            <td class="m-status">${workTag(d.prod_status)}${d.lead_lost ? `<div class="small muted">${t('designLeadLost')}</div>` : ''}</td>
          </tr>`;
        }).join('') : `<tr><td colspan="5" class="empty">${list.length ? t('noResults') : t('noWorks')}</td></tr>`}</tbody>
      </table></div>`;
    };
    draw();
    if (filter !== 'all') markLeadsSeen(sec, list.filter(workFits(filter)));
    main.querySelector('#search').addEventListener('input', (e) => { q = e.target.value; draw(); });
    listEl.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-work]');
      if (tr) location.hash = `#/${sec}-order/${tr.dataset.work}/${tr.dataset.step}`;
    });
  }

  async function viewWorkOrder(sec, id, tab) {
    const d = await api('GET', `/api/work/${id}?kind=${WORK_KIND[sec]}`);
    // Заказ на резку не открывается в разделе печати и наоборот
    if (!(d.kinds || [d.design_target]).includes(WORK_KIND[sec])) { location.hash = `#/${d.design_target === 'cutter' ? 'cut' : 'print'}-order/${d.id}`; return; }
    const st = d.prod_status;
    const fileOpen = st !== 'new';
    if (!['info', 'file'].includes(tab) || (tab === 'file' && !fileOpen)) tab = workStepTab(d);
    const stepIdx = { new: 0, work: 1, result: 1, done: 2 }[st];
    // Кнопка внизу: «Готово → Скачать файл», затем «Готово» — заказ завершён (последний шаг)
    const next = tab === 'info' && st === 'new' ? ['work', 'workNextFile']
      : tab === 'file' && (st === 'work' || st === 'result') ? ['done', 'workNextDone'] : null;
    const nextHtml = next ? `<div class="card step-next">
        <div class="muted small">${t(next[1] + 'Hint')}</div>
        <button type="button" class="primary step-next-btn" id="step-next" data-stage="${next[0]}">✓ ${t('stepDone')}${next[0] === 'done' ? '' : `<span>→ ${t(next[1])}</span>`}</button>
      </div>` : '';
    // Только детали своего этапа: печатнику — «Детали заказа на печать» и «на плотерную резку», фрезеровщику — «Детали заказа на резку»
    const detailsCard = `<div class="card">
        <h2>${t(sec === 'cut' ? 'cutTitle' : 'printTitle')}</h2>
        ${workDetailText(sec, d) ? `<dl class="kv">${prodDetailsKv(d, sec !== 'cut' && d.plot_need === 1 && !!d.plot_material)}</dl>` : `<div class="receipt-empty">${t('workNoDetails')}</div>`}
      </div>`;
    const info = `
      ${detailsCard}
      <div class="card">
        <h2>${t('designInfoTitle')}</h2>
        <dl class="kv">
          <dt>${t('service')}</dt><dd><b>${esc(d.service || '—')}</b></dd>
          <dt>${t('manager')}</dt><dd>${esc(d.manager_name || '—')}</dd>
          ${d.designer_name ? `<dt>${t('designer')}</dt><dd>${esc(d.designer_name)}</dd>` : ''}
          ${d.worker_name ? `<dt>${t('workDoneBy')}</dt><dd>${esc(d.worker_name)}</dd>` : ''}
        </dl>
        ${d.design_comment ? `<div class="note"><div class="muted small">${t('designCommentFrom')}</div>${esc(d.design_comment)}</div>` : ''}
        ${notesHtml(d.notes)}
      </div>`;
    const file = `
      ${st === 'done' ? `<div class="card banner banner-won"><b>✓ ${t('workDoneBanner')}</b> <span class="muted small">${when(d.prod_done_at)}</span></div>` : ''}
      ${detailsCard}
      <div class="card">
        <h2>${t('workFiles')}</h2>
        <p class="muted small">${t('workFilesHint')}</p>
        ${d.design_finals.length ? designFilesHtml(d.design_finals, designFileUrl) : `<div class="receipt-empty">${t('designFinalNone')}</div>`}
        ${d.design_comment ? `<div class="note"><div class="muted small">${t('designCommentFrom')}</div>${esc(d.design_comment)}</div>` : ''}
        ${notesHtml(d.notes)}
      </div>`;
    const tabs = [['info', true], ['file', fileOpen]];
    const main = shell(sec, `
      ${backButton('#/' + sec)}
      <div class="page-head"><div>
        <div class="muted"><a href="#/${sec}">${workTitle(sec)}</a> · ${when(d.prod_sent_at)}</div>
        <h1>${t('workOrderNo', { n: leadNo(d.id) })} ${workTag(st)}</h1>
      </div></div>
      <ol class="steps">${['wtab_info', 'wtab_file'].map((k, i) => `<li class="${i < stepIdx ? 'done' : i === stepIdx ? 'on' : ''}">${t(k)}</li>`).join('')}</ol>
      ${d.lead_lost ? `<div class="card banner banner-lost"><b>${t('designLeadLost')}</b></div>` : ''}
      <nav class="tabs tabs-big" role="tablist">
        ${tabs.filter(([, on]) => on).map(([k]) => `<a role="tab" href="#/${sec}-order/${d.id}/${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${t('wtab_' + k)}${k === 'file' && d.design_finals.length ? ` <span class="count">${d.design_finals.length}</span>` : ''}${k === 'result' && d.prod_results.length ? ` <span class="count">${d.prod_results.length}</span>` : ''}</a>`).join('')}
      </nav>
      ${tab === 'info' ? info : file}
      ${nextHtml}`);
    const reload = (to) => { const h = `#/${sec}-order/${d.id}/${to || tab}`; if (location.hash === h) route(); else location.hash = h; };
    main.addEventListener('click', async (e) => {
      const sb = e.target.closest('[data-stage]');
      if (sb) {
        sb.disabled = true;
        try {
          await api('POST', `/api/work/${d.id}/stage?kind=${WORK_KIND[sec]}`, { stage: sb.dataset.stage });
          refreshBadge();
          if (sb.dataset.stage === 'done') toast(t('workDoneBanner'));
          reload('file');
        } catch (err) { sb.disabled = false; fail(err); }
        return;
      }
      const dr = e.target.closest('[data-del-result]');
      if (dr) {
        if (!(await confirmBox(t('confirmDeletePhoto')))) return;
        try { await api('DELETE', `/api/design-files/${dr.dataset.delResult}`); route(); } catch (err) { fail(err); }
      }
    });
    main.querySelector('#res-input')?.addEventListener('change', async (e) => {
      const files = [...e.target.files]; e.target.value = '';
      await uploadDesignFiles(`/api/work/${d.id}/result`, files, main.querySelector('#res-status'), { shrink: true });
      route();
    });
  }

  // ---------- Маршрутизация ----------
  // Какой раздел нужен для страницы
  const sectionOf = (h) => (/^(lead|leads)(\/|$)/.test(h) ? 'leads' : /^design(-order)?(\/|$)/.test(h) ? 'design' : /^print(-order)?(\/|$)/.test(h) ? 'print' : /^cut(-order)?(\/|$)/.test(h) ? 'cut' : /^(project\/|projects(\/\w+)?$|new$|done$)/.test(h) ? 'projects'
    : h === 'callcenter' ? 'callcenter' : /^calls(\/\w+)?$/.test(h) ? 'calls' : h === 'clients' || /^client\//.test(h) ? 'clients' : /^analytics(\/\w+)?$/.test(h) ? 'analytics' : /^template(\/\d+)?$/.test(h) ? 'template' : h === 'calc' ? 'calc' : h === 'materials' ? 'materials' : h === 'pricelist' ? 'pricelist' : h === 'admin' ? 'admin' : null);
  async function route() {
    if (!state.user) return;
    const h = location.hash.replace(/^#\/?/, '');
    state.navCount = (state.navCount || 0) + 1;   // сколько экранов открыто за сеанс — для кнопки «Назад»
    // Первый вход: сначала профиль
    if (!state.user.profile_done && h !== 'profile') { location.hash = '#/profile'; return; }
    const sec = sectionOf(h);
    const viewProjectOk = /^project\/\d+/.test(h) && has('leads') && canProcessLeads();   // менеджер смотрит проект своего заказа
    if ((sec && !has(sec) && !viewProjectOk) || (h === 'new' && !canProcessLeads()) || (!sec && h !== 'profile')) {
      if (sec) toast(t('err_forbidden'), true);
      if (location.hash !== homeHash()) { location.hash = homeHash(); return; }
    }
    if (h === 'done') { location.hash = '#/leads/finished'; return; }
    if (/^projects(\/\w+)?$/.test(h)) { location.hash = has('leads') ? '#/leads/install' : homeHash(); return; }
    const pm = h.match(/^project\/(\d+)(?:\/(\w+))?$/);
    try {
      const lm = h.match(/^lead\/(\d+)(?:\/(\w+))?$/), ls = h.match(/^leads(?:\/(\w+))?$/);
      const dm = h.match(/^design-order\/(\d+)(?:\/(\w+))?$/), dl = h.match(/^design(?:\/(\w+))?$/);
      const wm = h.match(/^(print|cut)-order\/(\d+)(?:\/(\w+))?$/), wl = h.match(/^(print|cut)(?:\/(\w+))?$/);
      if (wm) await viewWorkOrder(wm[1], Number(wm[2]), wm[3]);
      else if (wl) { await viewWorks(wl[1], wl[2]); markSeen(wl[1]); }
      else if (dm) await viewDesignOrder(Number(dm[1]), dm[2]);
      else if (dl) { await viewDesigns(dl[1]); markSeen('design'); }
      else if (pm) await viewProject(Number(pm[1]), pm[2]);
      else if (lm) await viewLead(Number(lm[1]), lm[2]);
      else if (ls) { await viewLeads(ls[1]); if (canProcessLeads()) markSeen('leads'); }
      else if (h === 'callcenter') await viewCallCenter();
      else if (/^calls(\/\w+)?$/.test(h)) await viewCalls(h.split('/')[1]);
      else if (h === 'done') { await viewDone(); markSeen('done'); }
      else if (h === 'clients') await viewClients();
      else if (/^client\/.+/.test(h)) await viewClient(decodeURIComponent(h.slice(7)));
      else if (/^analytics(\/\w+)?$/.test(h)) await viewAnalytics(h.split('/')[1]);
      else if (h === 'calc') await viewCalculator();
      else if (/^template\/\d+$/.test(h)) await viewTemplateSheet(Number(h.split('/')[1]));
      else if (h === 'template') await viewTemplate();
      else if (/^projects\/\w+$/.test(h)) { await viewProjects(h.split('/')[1]); markSeen('projects'); }
      else if (h === 'new') await viewNew();
      else if (h === 'materials') await viewMaterials();
      else if (h === 'pricelist') await viewPriceList();
      else if (h === 'admin') await viewAdmin();
      else if (h === 'profile') await viewProfile();
      else if (has('leads')) location.hash = '#/leads';
      else await viewProfile();
    } catch (err) {
      if (err.code === 'not_found') { toast(t('err_not_found'), true); location.hash = /^client\//.test(h) && has('clients') ? '#/clients' : homeHash(); }
      else if (err.code === 'forbidden') { toast(t('err_forbidden'), true); if (location.hash !== homeHash()) location.hash = homeHash(); }
      else fail(err);
    }
  }

  // fresh = только что вошёл: сначала «Мой профиль» с приветствием
  async function boot(fresh = false) {
    document.documentElement.lang = state.lang;
    try {
      const { needed } = await api('GET', '/api/setup');
      if (needed) return renderAuth({ setup: true });
      const me = await api('GET', '/api/me');
      state.user = me.user;
      state.settings = me.settings;
      state.company = me.company || {};
      if (!state.user.profile_done) { if (location.hash === '#/profile') route(); else location.hash = '#/profile'; }
      else if (fresh || !location.hash || location.hash === '#/') { if (location.hash === '#/profile') route(); else location.hash = '#/profile'; }
      else route();
    } catch (err) {
      if (err.message !== 'unauthorized') renderLogin();
    }
  }

  window.addEventListener('hashchange', route);
  // Значок новых заявок обновляется раз в минуту, чтобы менеджер видел звонки без перезагрузки
  setInterval(() => { if (state.user && !document.hidden) { refreshBadge(); tickAges(); } }, 60e3);
  boot();
})();
