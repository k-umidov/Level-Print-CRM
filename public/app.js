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
  const money = (n) => `${fmt(n)} ${t('currency')}`;
  const parseNum = (v) => Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  const isAdmin = () => state.user && state.user.role === 'admin';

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
  const POSITIONS = ['director', 'cfo', 'supply', 'printer', 'sales', 'worker'];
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
      const tmp = document.createElement('div');
      tmp.innerHTML = themeButton();
      const fresh = tmp.firstElementChild;
      b.replaceWith(fresh);
      bindTheme(fresh.parentElement);
    }));
  }

  async function api(method, url, body) {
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
  function ask({ title, fields, okText = t('save'), danger = false }) {
    const dlg = document.getElementById('dialog');
    dlg.innerHTML = `
      <form method="dialog">
        <h2>${esc(title)}</h2>
        ${fields.map((f) => `
          <div class="field">
            <label for="dlg-${f.name}">${esc(f.label)}</label>
            ${f.options
              ? `<select id="dlg-${f.name}" name="${f.name}">${f.options.map((o) => `<option value="${esc(o.value)}" ${o.value === f.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
              : `<input id="dlg-${f.name}" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" ${f.list ? `list="${f.list}"` : ''} ${f.inputmode ? `inputmode="${f.inputmode}"` : ''} autocomplete="off">`}
          </div>`).join('')}
        <div class="buttons">
          <button value="cancel" formnovalidate>${t('cancel')}</button>
          <button value="ok" class="primary" ${danger ? 'style="background:var(--red)"' : ''}>${esc(okText)}</button>
        </div>
      </form>`;
    dlg.showModal();
    const first = dlg.querySelector('input, select');
    if (first) first.focus();
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => {
        if (dlg.returnValue !== 'ok') return resolve(null);
        resolve(Object.fromEntries(new FormData(dlg.querySelector('form'))));
      }, { once: true });
    });
  }
  async function confirmBox(text, okText = t('delete')) {
    const r = await ask({ title: text, fields: [], okText, danger: true });
    return r !== null;
  }

  const ICONS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    folder: '<path d="M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2"/>',
    box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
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
          <div class="field"><label for="f-name">${t('fullName')}</label><input id="f-name" name="name" autocomplete="name"></div>` : ''}
          <div class="field"><label for="f-login">${t('login')}</label><input id="f-login" name="login" autocomplete="username" autocapitalize="off"></div>
          <div class="field"><label for="f-pass">${t('password')}</label><input id="f-pass" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}"></div>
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
      try {
        await api('POST', setup ? '/api/setup' : '/api/login', body);
        await boot();
      } catch (e) {
        document.getElementById('auth-error').textContent = errText(e);
      }
    });
  }
  const renderLogin = () => renderAuth({ setup: false });

  // ---------- Каркас с меню ----------
  function shell(active, content) {
    const link = (href, key, ic, name) => `<a href="#/${href}" class="${active === key ? 'active' : ''}">${icon(ic)}<span>${t(name)}</span></a>`;
    app.innerHTML = `
      <div class="layout">
        <aside class="sidebar">
          <a class="logo" href="#/projects"><img src="/logo.png" alt="LevelPrint"></a>
          <nav class="nav">
            ${link('new', 'new', 'plus', 'navNew')}
            ${link('projects', 'projects', 'folder', 'navProjects')}
            ${link('materials', 'materials', 'box', 'navMaterials')}
            ${link('pricelist', 'pricelist', 'tag', 'navPrice')}
            ${isAdmin() ? link('admin', 'admin', 'settings', 'navAdmin') : ''}
          </nav>
          <div class="bottom">
            <div class="user">${esc(state.user.name)}<div class="muted">${t('pos_' + (state.user.position || 'worker'))}</div></div>
            <div class="prefs">${langSwitch()}${themeButton()}</div>
            <div><button class="link" id="logout">${t('logout')}</button></div>
          </div>
        </aside>
        <main class="main" id="main">${content}</main>
      </div>`;
    bindLang(app, route);
    bindTheme(app);
    document.getElementById('logout').addEventListener('click', async () => {
      await api('POST', '/api/logout').catch(() => {});
      state.user = null;
      renderLogin();
    });
    return document.getElementById('main');
  }

  // ---------- Создать проект ----------
  async function viewNew() {
    const { number } = await api('GET', '/api/projects/next-number');
    const main = shell('new', `
      <div class="page-head"><h1>${t('newProjectTitle')}</h1></div>
      <form class="card" id="new-form" novalidate>
        <div class="row row-new">
          <div><label for="p-num">${t('projectNumber')}</label><input id="p-num" name="number" value="${esc(number)}"></div>
          <div><label for="p-name">${t('projectName')}</label><input id="p-name" name="name" placeholder="${esc(t('projectNamePh'))}"></div>
          <button class="primary" type="submit">${t('create')}</button>
        </div>
        <div class="error" id="new-error"></div>
      </form>`);
    const form = main.querySelector('#new-form');
    form.querySelector('#p-name').focus();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const { id } = await api('POST', '/api/projects', Object.fromEntries(new FormData(form)));
        location.hash = `#/project/${id}`;
      } catch (e) { form.querySelector('#new-error').textContent = errText(e); }
    });
  }

  // ---------- Список проектов ----------
  async function viewProjects() {
    const projects = await api('GET', '/api/projects');
    const main = shell('projects', `
      <div class="page-head">
        <h1>${t('projectsTitle')}</h1>
        <div class="actions"><button class="primary" onclick="location.hash='#/new'">+ ${t('navNew')}</button></div>
      </div>
      <div class="card">
        ${projects.length ? `<input id="search" placeholder="${t('search')}" style="max-width:320px;margin-bottom:12px">` : ''}
        <div class="table-wrap"><table class="table">
          <thead><tr><th style="width:90px">${t('colNumber')}</th><th>${t('colName')}</th><th>${t('client')}</th><th>${t('colAuthor')}</th><th class="num">${t('colItems')}</th><th class="num">${t('colTotal')}</th>${isAdmin() ? '<th style="width:44px"></th>' : ''}</tr></thead>
          <tbody id="rows"></tbody>
        </table></div>
      </div>`);
    const rows = main.querySelector('#rows');
    const draw = (q = '') => {
      const list = searchList(projects, q, (p) => `${p.number} ${p.name} ${p.client_name || ''} ${p.author || ''}`);
      rows.innerHTML = list.length
        ? list.map((p) => `<tr class="click" data-id="${p.id}"><td><b>${esc(p.number)}</b></td><td>${esc(p.name)}</td><td>${esc(p.client_name || '—')}</td><td class="muted">${esc(p.author || '—')}</td><td class="num">${p.items}</td><td class="num"><b>${money(p.total)}</b></td>${isAdmin() ? `<td class="num"><button class="icon" data-del title="${t('deleteProject')}" aria-label="${t('deleteProject')}">✕</button></td>` : ''}</tr>`).join('')
        : `<tr><td colspan="7" class="empty">${projects.length ? t('noResults') : t('noProjects')}</td></tr>`;
    };
    draw();
    main.querySelector('#search')?.addEventListener('input', (e) => draw(e.target.value));
    rows.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const p = projects.find((x) => x.id === Number(tr.dataset.id));
      if (e.target.closest('[data-del]')) { deleteProject(p); return; }
      location.hash = `#/project/${tr.dataset.id}`;
    });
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
    listEl.addEventListener('click', (e) => { const b = e.target.closest('.pk-item'); if (b) select(Number(b.dataset.id)); });
    listEl.addEventListener('dblclick', (e) => { const b = e.target.closest('.pk-item'); if (b) { select(Number(b.dataset.id)); onChoose(selected, true); } });
    draw();
    return { focus: () => q.focus() };
  }

  // ---------- Проект: вкладки ----------
  const PROJECT_TABS = [['calc', 'tabCalc'], ['client', 'tabClient'], ['info', 'tabInfo'], ['offer', 'tabOffer']];
  async function viewProject(id, tab = 'calc') {
    if (!PROJECT_TABS.some(([k]) => k === tab)) tab = 'calc';
    const project = await api('GET', `/api/projects/${id}`);
    project.photos = project.photos.filter((p) => p.purpose !== 'offer');
    const main = shell('projects', `
      <div class="print-head"><img src="/logo.png" alt="LevelPrint"></div>
      <div class="page-head">
        <div>
          <div class="muted">${t('project')} №${esc(project.number)}${project.client_name ? ` · ${esc(project.client_name)}` : ''}</div>
          <h1>${esc(project.name)}</h1>
        </div>
        <div class="actions">
          <button id="edit-project">${t('edit')}</button>
          ${tab === 'calc' ? `<button id="print">${t('print')}</button>` : ''}
          ${isAdmin() ? `<button id="del-project" class="danger">${t('deleteProject')}</button>` : ''}
        </div>
      </div>
      <nav class="tabs no-print" role="tablist">
        ${PROJECT_TABS.map(([k, label]) => `<a role="tab" href="#/project/${id}/${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${t(label)}${k === 'info' && project.photos.length ? ` <span class="count">${project.photos.length}</span>` : ''}</a>`).join('')}
      </nav>
      <div id="tab-body"></div>`);

    main.querySelector('#edit-project').addEventListener('click', async () => {
      const r = await ask({ title: t('edit'), fields: [
        { name: 'number', label: t('projectNumber'), value: project.number },
        { name: 'name', label: t('projectName'), value: project.name },
      ] });
      if (!r) return;
      try { await api('PUT', `/api/projects/${id}`, r); route(); } catch (err) { fail(err); }
    });
    main.querySelector('#del-project')?.addEventListener('click', () => deleteProject(project));
    main.querySelector('#print')?.addEventListener('click', () => window.print());

    const body = main.querySelector('#tab-body');
    if (tab === 'calc') await tabCalc(project, body);
    else if (tab === 'client') tabClient(project, body);
    else if (tab === 'info') tabInfo(project, body);
    else tabOffer(project, body);
  }

  async function deleteProject(project) {
    if (!(await confirmBox(t('confirmDeleteProjectNamed', { number: project.number, name: project.name })))) return false;
    try {
      await api('DELETE', `/api/projects/${project.id}`);
      toast(t('projectDeleted'));
      if (location.hash === '#/projects') route(); else location.hash = '#/projects';
      return true;
    } catch (err) { fail(err); return false; }
  }

  // ---------- Вкладка «Калькуляция» ----------
  async function tabCalc(project, body) {
    const id = project.id;
    const [materials, prices] = await Promise.all([api('GET', '/api/materials'), api('GET', '/api/pricelist')]);
    const vatRate = state.settings.vat;
    let m = Number(project.margin) || state.settings.margin;
    let vatOn = project.vat_on !== 0;
    let mode = materials.length ? 'base' : prices.length ? 'price' : 'manual';
    let chosen = null;
    // Позиции из прайс-листа — уже цена для клиента, маржа к ним не применяется
    const itemM = (it) => (it.margin != null ? Number(it.margin) : m);
    const marginOf = (it) => (it.source === 'price' ? it.qty * it.price : it.qty * it.price * itemM(it));

    body.innerHTML = `
      ${project.client_name || project.client_phone ? `<div class="print-only print-client">${t('client')}: ${esc([project.client_name, project.client_phone].filter(Boolean).join(', '))}</div>` : ''}
      <div class="card calc-settings no-print">
        <div class="calc-setting">
          <label for="c-margin">${t('marginLabel')}</label>
          <div class="margin-box"><span>×</span><input id="c-margin" inputmode="decimal" value="${fmt(m)}" aria-describedby="margin-hint"></div>
          <div class="muted small" id="margin-hint">${t('marginHintItems')}</div>
          <button type="button" class="link small" id="reset-margins">${t('applyMarginAll')}</button>
        </div>
        <div class="calc-setting">
          <span class="label">${t('vatLabelShort', { v: fmt(vatRate) })}</span>
          <button type="button" class="switch ${vatOn ? 'on' : ''}" id="c-vat" role="switch" aria-checked="${vatOn}">
            <span class="knob"></span><span class="switch-text">${t(vatOn ? 'vatOn' : 'vatOff')}</span>
          </button>
        </div>
      </div>
      <div class="card">
        <div class="table-wrap"><table class="table" id="items">
          <thead><tr>
            <th>#</th><th>${t('colPosition')}</th><th>${t('colUnit')}</th>
            <th class="num">${t('colQty')}</th><th class="num">${t('colPrice')}</th>
            <th class="num">${t('colSum')}</th><th class="num">${t('colItemMargin')}</th><th class="num">${t('colWithMargin')}</th><th class="no-print"></th>
          </tr></thead>
          <tbody></tbody>
        </table></div>
      </div>
      <div class="card no-print">
        <h2>${t('addPosition')}</h2>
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
    const drawTotals = () => {
      const cost = project.items.filter((i) => i.source !== 'price').reduce((s, i) => s + i.qty * i.price, 0);
      const retail = project.items.filter((i) => i.source === 'price').reduce((s, i) => s + i.qty * i.price, 0);
      const marked = project.items.filter((i) => i.source !== 'price').reduce((s, i) => s + marginOf(i), 0);
      const noVat = marked + retail, vat = vatOn ? noVat * vatRate / 100 : 0;
      body.querySelector('#totals').innerHTML = `
        <div><span>${t('totalCost')}</span><span>${money(cost)}</span></div>
        <div><span>${t('totalMarginItems')}</span><span>${money(marked)}</span></div>
        ${retail ? `<div><span>${t('totalPriceItems')}</span><span>${money(retail)}</span></div>
        <div><span>${t('totalNoVat')}</span><span>${money(noVat)}</span></div>` : ''}
        ${vatOn ? `<div><span>${t('totalVat', { v: fmt(vatRate) })}</span><span>${money(vat)}</span></div>` : `<div class="muted"><span>${t('vatNotApplied')}</span><span>—</span></div>`}
        <div class="grand"><span>${t(vatOn ? 'totalAll' : 'totalAllNoVat')}</span><span>${money(noVat + vat)}</span></div>`;
    };
    const sourceTag = (it) => (it.source === 'price' ? `<span class="tag red">${t('priceMark')}</span>` : it.source === 'manual' ? `<span class="tag">${t('manualMark')}</span>` : '');
    const drawItems = () => {
      tbody.innerHTML = project.items.length ? project.items.map((it, n) => `
        <tr data-id="${it.id}">
          <td class="muted">${n + 1}</td>
          <td><input data-f="name" value="${esc(it.name)}" aria-label="${esc(t('colPosition'))}">${sourceTag(it)}</td>
          <td>${unitSelect(`data-f="unit" aria-label="${esc(t('colUnit'))}"`, it.unit, true)}</td>
          <td><input data-f="qty" class="num" inputmode="decimal" value="${fmt(it.qty)}" aria-label="${esc(t('colQty'))}"></td>
          <td><input data-f="price" class="num" inputmode="decimal" value="${fmt(it.price)}" aria-label="${esc(t('colPrice'))}"></td>
          <td class="num" data-sum>${fmt(it.qty * it.price)}</td>
          <td class="num">${it.source === 'price' ? '<span class="muted">—</span>' : `<div class="item-margin ${it.margin != null ? 'own' : ''}"><span>×</span><input data-f="margin" class="num" inputmode="decimal" value="${fmt(itemM(it))}" aria-label="${esc(t('colItemMargin'))}" title="${esc(t(it.margin != null ? 'itemMarginOwn' : 'itemMarginDefault'))}"></div>`}</td>
          <td class="num" data-margin><b>${fmt(marginOf(it))}</b>${it.source === 'price' ? `<div class="muted small">${t('noMarginHint')}</div>` : ''}</td>
          <td class="no-print"><button class="icon" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button></td>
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
        await api('PUT', `/api/projects/${id}`, { margin: val });
        m = val; marginEl.value = fmt(m); drawItems(); toast(t('saved'));
      } catch (err) { fail(err); marginEl.value = fmt(m); }
    };
    marginEl.addEventListener('change', saveMargin);
    body.querySelector('#reset-margins').addEventListener('click', async () => {
      if (!project.items.some((i) => i.margin != null)) { toast(t('allMarginsSame')); return; }
      try {
        await api('POST', `/api/projects/${id}/reset-margins`);
        project.items.forEach((i) => { i.margin = null; });
        drawItems(); toast(t('saved'));
      } catch (err) { fail(err); }
    });
    marginEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') marginEl.blur(); });
    const vatBtn = body.querySelector('#c-vat');
    vatBtn.addEventListener('click', async () => {
      const next = !vatOn;
      try {
        await api('PUT', `/api/projects/${id}`, { vat_on: next });
        vatOn = next;
        vatBtn.classList.toggle('on', vatOn);
        vatBtn.setAttribute('aria-checked', vatOn);
        vatBtn.querySelector('.switch-text').textContent = t(vatOn ? 'vatOn' : 'vatOff');
        drawTotals();
      } catch (err) { fail(err); }
    });

    // Изменение строки — сохраняем сразу
    tbody.addEventListener('change', async (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const item = project.items.find((i) => i.id === Number(tr.dataset.id));
      const get = (f) => tr.querySelector(`[data-f="${f}"]`).value;
      const next = { name: get('name').trim(), unit: get('unit').trim(), qty: parseNum(get('qty')), price: parseNum(get('price')) };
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
        await api('PUT', `/api/items/${item.id}`, next);
        Object.assign(item, next);
        if ('margin' in next) return drawItems(), toast(t('saved'));
        tr.querySelector('[data-sum]').textContent = fmt(item.qty * item.price);
        tr.querySelector('[data-margin] b').textContent = fmt(marginOf(item));
        tr.querySelector('[data-f="qty"]').value = fmt(item.qty);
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
        await api('DELETE', `/api/items/${itemId}`);
        project.items = project.items.filter((i) => i.id !== itemId);
        drawItems();
      } catch (err) { fail(err); }
    });

    // Добавление позиции: из базы, из прайс-листа или вручную
    const area = body.querySelector('#add-area');
    const errEl = body.querySelector('#add-error');
    let picker = null;
    const addItem = async (payload) => {
      errEl.textContent = '';
      try {
        await api('POST', `/api/projects/${id}/items`, payload);
        project.items = (await api('GET', `/api/projects/${id}`)).items;
        drawItems();
        toast(t('added'));
        return true;
      } catch (err) { errEl.textContent = errText(err); return false; }
    };
    const drawAdd = () => {
      body.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
      errEl.textContent = '';
      chosen = null;
      if (mode === 'manual') {
        area.innerHTML = `
          <form id="manual-form" class="row" novalidate>
            <div><label for="a-name">${t('materialName')}</label><input id="a-name" name="name" placeholder="${esc(t('materialNamePh'))}"></div>
            <div><label for="a-unit">${t('unit')}</label>${unitSelect('id="a-unit" name="unit"', 'шт')}</div>
            <div><label for="a-price">${t('price')}</label><input id="a-price" name="price" inputmode="decimal"></div>
            <div><label for="a-qty">${t('colQty')}</label><input id="a-qty" name="qty" value="1" inputmode="decimal"></div>
            <button class="primary" type="submit">${t('add')}</button>
          </form>`;
        const f = area.querySelector('#manual-form');
        f.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (await addItem(Object.fromEntries(new FormData(f)))) { f.reset(); f.querySelector('#a-name').focus(); }
        });
        return;
      }
      const isBase = mode === 'base';
      area.innerHTML = `
        <div id="pk"></div>
        <form id="pick-form" class="row pick-row" novalidate>
          <div class="pick-chosen"><span class="muted small">${t('selected')}</span><div id="chosen-name" class="muted">${t('nothingSelected')}</div></div>
          <div class="pick-qty"><label for="a-qty">${t('colQty')}</label><input id="a-qty" name="qty" value="1" inputmode="decimal"></div>
          <button class="primary" type="submit">${t('add')}</button>
        </form>`;
      const chosenEl = area.querySelector('#chosen-name'), qtyEl = area.querySelector('#a-qty');
      const submit = async () => {
        if (!chosen) { errEl.textContent = t('nothingSelected'); return; }
        const payload = isBase ? { material_id: chosen.id, qty: qtyEl.value } : { price_id: chosen.id, qty: qtyEl.value };
        if (await addItem(payload)) { qtyEl.value = '1'; picker.focus(); }
      };
      picker = mountPicker(area.querySelector('#pk'), {
        items: isBase ? materials : prices,
        textOf: (x) => `${x.name} ${x.size || ''} ${x.category || ''}`,
        metaOf: (x) => `${priceText(x)} / ${x.unit}`,
        placeholder: t(isBase ? 'searchMaterial' : 'searchPrice'),
        onChoose: (x, go) => {
          chosen = x;
          chosenEl.className = x ? '' : 'muted';
          chosenEl.textContent = x ? `${titleWithSize(x)} — ${priceText(x)} / ${x.unit}` : t('nothingSelected');
          if (go) submit();
        },
      });
      area.querySelector('#pick-form').addEventListener('submit', (ev) => { ev.preventDefault(); submit(); });
    };
    body.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.mode; drawAdd(); picker?.focus(); }));

    drawItems();
    drawAdd();
  }

  // ---------- Вкладка «О клиенте» ----------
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
    body.querySelector('#geo').addEventListener('click', () => {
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
          <button class="icon ph-del" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button>
        </figure>`).join('') : `<div class="empty">${t('noPhotos')}</div>`;
    };
    drawGallery();
    body.querySelector('#ph-input').addEventListener('change', async (e) => {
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
      project.photos = (await api('GET', `/api/projects/${project.id}`)).photos.filter((p) => p.purpose !== 'offer');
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
      itogo: 'Итого', vat: 'НДС {v}%', total: 'Итого к оплате', cur: 'сум', withVat: 'в т.ч. НДС {v}%', noVat: 'без НДС',
      terms: 'Условия', pay: 'Способы оплаты', stamp: 'М.П.', address: 'Адрес', account: 'Р/с', bank: 'Банк', mfo: 'МФО',
      inn: 'ИНН', oked: 'ОКЭД', imgSpace: 'Место для изображения',
      bankTitle: 'Банковские реквизиты', payee: 'Получатель', qrTitle: 'Оплата по QR-коду',
      executor: 'Исполнитель', phone: 'Телефон',
      unitPrice: 'Цена за ед., сум', sumNoVat: 'Сумма без НДС', vatCol: 'НДС {v}%', sumVat: 'Сумма с НДС', totalPay: 'Итого к оплате',
    },
    uz: {
      to: 'Kimga', price: 'Narxi', no: '№', name: 'Nomi', unit: 'Oʻlch. birl.', qty: 'Miqdori', sum: 'Summa, soʻm',
      itogo: 'Jami', vat: 'QQS {v}%', total: 'Toʻlov uchun jami', cur: 'soʻm', withVat: 'shu jumladan QQS {v}%', noVat: 'QQSsiz',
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

  // Тексты по умолчанию на каждом языке: при смене языка неизменённые тексты переводятся
  function offerTexts(project, lang) {
    const c = companyFor(lang), brand = c.brand || 'LevelPrint';
    return lang === 'uz' ? {
      city: c.city || 'Toshkent sh.',
      title: 'TIJORIY TAKLIF',
      intro: `Hurmatli janoblar! ${brand} kompaniyasi sizga quyidagini tayyorlashni taklif etadi: ${project.name}.`,
      bullets: 'Maketni ishlab chiqish va tayyorlashdan oldin kelishib olish',
      conditions: 'Toʻlov: 70% oldindan toʻlov, qolgan 30% ish topshirilgandan soʻng\nTayyorlash muddati: maket tasdiqlangandan keyin 5–10 kun\nTaklif berilgan kundan boshlab 15 kun amal qiladi',
      payText: 'Toʻlovni hisob raqamiga oʻtkazish yoki Click va Payme orqali QR-kod bilan amalga oshirish mumkin.',
      closing: 'Hurmat bilan,',
      signerTitle: c.directorTitle || 'Direktor',
      captions: ['Oʻlchamlari koʻrsatilgan maket', 'Vizualizatsiya'],
    } : {
      city: c.city || 'г. Ташкент',
      title: 'КОММЕРЧЕСКОЕ ПРЕДЛОЖЕНИЕ',
      intro: `Уважаемые господа! Компания ${brand} предлагает изготовить ${project.name}.`,
      bullets: 'Разработка и согласование макета перед изготовлением',
      conditions: 'Оплата: предоплата 70%, остаток 30% после сдачи работ\nСрок изготовления: 5–10 дней после утверждения макета\nПредложение действительно 15 дней с даты выдачи',
      payText: 'Оплатить можно перечислением на расчётный счёт или по QR-коду через Click и Payme.',
      closing: 'С уважением,',
      signerTitle: c.directorTitle || 'Директор',
      captions: ['Макет с размерами', 'Визуализация'],
    };
  }
  const TEXT_KEYS = ['city', 'title', 'intro', 'bullets', 'conditions', 'payText', 'closing', 'signerTitle'];

  // Строки стоимости из калькуляции: цена для клиента (с маржой строки; прайс — как есть)
  function offerRowsFromCalc(project) {
    const pm = Number(project.margin) || state.settings.margin;
    return project.items.map((it) => {
      const k = it.source === 'price' ? 1 : (it.margin != null ? Number(it.margin) : pm);
      return { name: it.name, unit: it.unit, qty: it.qty, sum: Math.round(it.qty * it.price * k * 100) / 100 };
    });
  }
  function defaultOffer(project, lang = 'ru') {
    const tx = offerTexts(project, lang);
    const { captions, ...texts } = tx;
    return {
      lang,
      to: project.client_name || '',
      date: todayRu(),
      ...texts,
      images: captions.map((caption) => ({ photo_id: null, caption })),
      rows: offerRowsFromCalc(project),
      vat: project.vat_on !== 0,
      showPay: true,
      signerName: state.company.director || '',
      regNo: '',
      executor: state.company.executor || '',
      executorPhone: state.company.executorPhone || '',
    };
  }
  const rowPrice = (r) => (Number(r.qty) ? Math.round((Number(r.sum) || 0) / Number(r.qty) * 100) / 100 : 0);
  const offerTotals = (o) => {
    const sum = (o.rows || []).reduce((s, r) => s + (Number(r.sum) || 0), 0);
    const vat = o.vat ? sum * state.settings.vat / 100 : 0;
    return { sum, vat, total: sum + vat };
  };

  // Документ КП (то, что видит клиент и что печатается)
  function offerSheetHtml(o) {
    const L = o.lang === 'uz' ? 'uz' : 'ru', d = (k, v) => docT(L, k, v);
    const c = companyFor(L);
    const tot = offerTotals(o);
    const v = fmt(state.settings.vat);
    const req = [
      [c.name, c.address && `${d('address')}: ${c.address}`].filter(Boolean).join(' · '),
      [c.account && `${d('account')}: ${c.account}`, c.bank && `${d('bank')}: ${c.bank}`, c.mfo && `${d('mfo')}: ${c.mfo}`].filter(Boolean).join(' · '),
      [c.inn && `${d('inn')}: ${c.inn}`, c.oked && `${d('oked')}: ${c.oked}`, c.phone, c.site].filter(Boolean).join(' · '),
    ].filter(Boolean);
    // В документ попадают только загруженные изображения; пустые места не показываются
    const shown = (o.images || []).filter((im) => im.photo_id);
    const imgs = shown.map((im) => `
      <figure class="of-img">
        <img src="/api/photos/${im.photo_id}" alt="${esc(im.caption)}">
        ${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ''}
      </figure>`).join('');
    return `
      <article class="offer-sheet" lang="${L}">
        <header class="of-head"><img src="/offer-logo.png" alt="LevelPrint by Sports Unlimited"></header>
        <div class="of-req">${req.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
        <div class="of-meta">
          <div class="of-meta-left">${o.regNo ? `<div class="of-regno">№ ${esc(o.regNo)}</div>` : ''}<div>${esc([o.city, o.date].filter(Boolean).join(', '))}</div></div>
          <div class="of-meta-right">${d('to')}: <span class="of-to">${esc(o.to) || '&nbsp;'}</span></div>
        </div>
        <h1 class="of-title">${esc(o.title)}</h1>
        ${o.intro ? `<p class="of-intro">${esc(o.intro)}</p>` : ''}
        ${lines(o.bullets).length ? `<ul class="of-list">${lines(o.bullets).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        ${shown.length ? `<div class="of-imgs of-imgs-${Math.min(shown.length, 3)}">${imgs}</div>` : ''}
        <h2 class="of-h2">${d('price')}</h2>
        <table class="of-table ${o.vat ? 'with-vat' : ''}">
          <thead><tr>
            <th class="c-no">${d('no')}</th><th>${d('name')}</th><th class="c-unit">${d('unit')}</th><th class="c-qty">${d('qty')}</th>
            <th class="c-money">${d('unitPrice')}</th>
            ${o.vat ? `<th class="c-money">${d('sumNoVat')}</th><th class="c-money">${d('vatCol', { v })}</th><th class="c-money">${d('sumVat')}</th>` : `<th class="c-money">${d('sum')}</th>`}
          </tr></thead>
          <tbody>
            ${(o.rows || []).map((r, i) => {
              const rv = o.vat ? (Number(r.sum) || 0) * state.settings.vat / 100 : 0;
              return `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td>${esc(docUnit(L, r.unit))}</td><td class="num">${fmt(r.qty)}</td>
                <td class="num">${fmt(rowPrice(r))}</td><td class="num">${fmt(r.sum)}</td>
                ${o.vat ? `<td class="num">${fmt(rv)}</td><td class="num">${fmt((Number(r.sum) || 0) + rv)}</td>` : ''}</tr>`;
            }).join('')}
            <tr class="of-sum"><td></td><td colspan="4"><b>${d('itogo')}</b></td><td class="num"><b>${fmt(tot.sum)}</b></td>
              ${o.vat ? `<td class="num"><b>${fmt(tot.vat)}</b></td><td class="num"><b>${fmt(tot.total)}</b></td>` : ''}</tr>
            <tr class="of-grand"><td></td><td colspan="${o.vat ? 6 : 4}"><b>${d('totalPay')}</b>${o.vat ? ` <span class="of-note">(${d('withVat', { v })})</span>` : ` <span class="of-note">(${d('noVat')})</span>`}</td>
              <td class="num"><b>${fmt(tot.total)} ${d('cur')}</b></td></tr>
          </tbody>
        </table>
        ${lines(o.conditions).length ? `<h2 class="of-h2">${d('terms')}</h2><ul class="of-list">${lines(o.conditions).map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        ${o.showPay ? `
        <section class="of-paysec">
          <h2 class="of-h2">${d('pay')}</h2>
          ${o.payText ? `<p class="of-intro">${esc(o.payText)}</p>` : ''}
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
              </div>
            </div>
          </div>
        </section>` : ''}
        <div class="of-sign">
          <div>${esc(o.closing)}</div>
          <div class="of-sign-row"><span>${esc([o.signerTitle, c.name].filter(Boolean).join(' '))}</span><span>_______________ / ${esc(o.signerName)} /&nbsp;&nbsp;${d('stamp')}</span></div>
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
  // Во сколько раз уменьшить лист, чтобы он поместился на одну страницу A4 (297 мм ≈ 1122 px)
  const A4_RATIO = (296.5 / 210) * 0.99;   // чуть меньше A4 — небольшой запас снизу
  // Возвращает k ≥ 1: во сколько раз шире нужно разложить лист, чтобы он стал пропорций A4
  function fitWidthFactor(sheet) {
    const saved = { width: sheet.style.width, minHeight: sheet.style.minHeight };
    sheet.style.minHeight = '0';
    const ratioAt = (k) => { sheet.style.width = `${210 * k}mm`; return sheet.scrollHeight / sheet.offsetWidth; };
    let k = 1;
    if (ratioAt(1) > A4_RATIO) {
      let lo = 1, hi = 1.25;
      while (ratioAt(hi) > A4_RATIO && hi < 3) { lo = hi; hi = Math.min(3, hi * 1.25); }
      for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (ratioAt(mid) > A4_RATIO) lo = mid; else hi = mid; }
      k = hi;
    }
    sheet.style.width = saved.width; sheet.style.minHeight = saved.minHeight;
    return k;
  }
  // Раскладывает лист под A4: ширина 210·k мм, высота ровно 297·k мм
  function layoutForA4(sheet, k) {
    sheet.style.width = `${210 * k}mm`;
    // 296,5 мм вместо 297 — запас на округление, чтобы не появилась пустая вторая страница
    sheet.style.minHeight = `${296.5 * k}mm`;
    sheet.style.height = `${296.5 * k}mm`;
    sheet.style.overflow = 'hidden';
  }
  const resetLayout = (sheet) => { for (const p of ['width', 'minHeight', 'height', 'overflow', 'zoom']) sheet.style[p] = ''; };

  // Рисует КП в картинку. При «на один лист» — ровно в пропорциях A4 на всю страницу.
  async function renderOfferCanvas(o, scale = 2) {
    await loadScript('/vendor/html2canvas.min.js');
    const holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:-10000px;top:0;width:auto;background:#fff;';
    holder.innerHTML = offerSheetHtml(o);
    document.body.appendChild(holder);
    try {
      const sheet = holder.querySelector('.offer-sheet');
      sheet.style.boxShadow = 'none';
      sheet.style.margin = '0';
      await waitImages(sheet);
      if (o.fitOne !== false) layoutForA4(sheet, fitWidthFactor(sheet));
      return await window.html2canvas(sheet, {
        scale, backgroundColor: '#ffffff', useCORS: true, logging: false,
        width: sheet.offsetWidth, height: sheet.offsetHeight, windowWidth: sheet.offsetWidth + 40, scrollX: 0, scrollY: 0,
      });
    } finally { holder.remove(); }
  }
  // Печать готовой страницы: картинка ровно 210 мм по ширине, без полей
  async function printCanvasA4(canvas) {
    const wrap = document.createElement('div');
    wrap.id = 'print-page';
    const img = new Image();
    img.src = canvas.toDataURL('image/jpeg', 0.95);
    await img.decode().catch(() => {});
    wrap.appendChild(img);
    document.body.appendChild(wrap);
    document.body.classList.add('printing-page');
    window.print();
    document.body.classList.remove('printing-page');
    wrap.remove();
  }

  async function offerPdfBlob(o) {
    await loadScript('/vendor/jspdf.umd.min.js');
    // Рисуем лист вне экрана в натуральном размере
    {
      const canvas = await renderOfferCanvas(o, 2.5);
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4', compress: true });
      const pageW = 210, pageH = 297;
      const imgH = canvas.height * pageW / canvas.width;
      if (o.fitOne !== false || imgH <= pageH + 0.5) {
        // Один лист: лист уже разложен в пропорциях A4 — занимает всю страницу
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, pageH);
      } else {
        // Несколько листов: режем картинку по высоте страницы
        const pxPerPage = Math.floor(canvas.width * pageH / pageW);
        for (let y = 0, page = 0; y < canvas.height; y += pxPerPage, page++) {
          const part = document.createElement('canvas');
          part.width = canvas.width; part.height = Math.min(pxPerPage, canvas.height - y);
          part.getContext('2d').drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
          if (page) pdf.addPage();
          pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pageW, part.height * pageW / canvas.width);
        }
      }
      return pdf.output('blob');
    }
  }
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  function tabOffer(project, body) {
    let o;
    try {
      const saved = project.offer ? JSON.parse(project.offer) : null;
      o = saved ? { ...defaultOffer(project, saved.lang || 'ru'), ...saved } : defaultOffer(project, state.lang === 'uz' ? 'uz' : 'ru');
    } catch { o = defaultOffer(project); }
    let view = 'edit', saveTimer = null;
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
        <div class="of-actions">
          <label class="check" title="${esc(t('ofFitHint'))}"><input type="checkbox" id="of-fit"> ${t('ofFitOne')}</label>
          <button id="of-pdf">${t('ofSavePdf')}</button>
          <button class="primary" id="of-print">${t('ofPrintBtn')}</button>
        </div>
      </div>
      <div id="of-body"></div>`;
    const status = body.querySelector('#of-status'), area = body.querySelector('#of-body');

    const save = async () => {
      clearTimeout(saveTimer); saveTimer = null;
      status.textContent = t('saving');
      try { await api('PUT', `/api/projects/${project.id}`, { offer: o }); project.offer = JSON.stringify(o); status.textContent = t('savedAt', { time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) }); }
      catch (err) { status.textContent = ''; fail(err); }
    };
    const saveSoon = () => { status.textContent = t('unsaved'); clearTimeout(saveTimer); saveTimer = setTimeout(save, 700); };

    // Смена языка документа.
    // Стандартные тексты заменяются готовым переводом, свои тексты (вступление, пункты, позиции…) переводятся через Google.
    // Для каждого языка хранится своя версия: если текст не меняли, при возврате на прежний язык вернётся исходный вариант.
    const readTexts = () => {
      const m = {};
      for (const k of TEXT_KEYS) m[k] = o[k] || '';
      (o.images || []).forEach((im, i) => { m['cap' + i] = im.caption || ''; });
      (o.rows || []).forEach((r, i) => { m['row' + i] = r.name || ''; });
      return m;
    };
    const writeTexts = (m) => {
      for (const k of TEXT_KEYS) o[k] = m[k];
      (o.images || []).forEach((im, i) => { im.caption = m['cap' + i]; });
      (o.rows || []).forEach((r, i) => { r.name = m['row' + i]; });
    };
    const defaultsMap = (lang) => {
      const d = offerTexts(project, lang), m = {};
      for (const k of TEXT_KEYS) m[k] = d[k];
      d.captions.forEach((c, i) => { m['cap' + i] = c; });
      return m;
    };
    let switching = false;
    const setDocLang = async (lang) => {
      const fromLang = o.lang || 'ru';
      if (fromLang === lang || switching) return;
      switching = true;
      if (saveTimer) await save();
      const cur = readTexts(), defFrom = defaultsMap(fromLang), defTo = defaultsMap(lang);
      const alt = (o.alt && o.alt[lang]) || { values: {}, src: {} };
      const next = {}, toTranslate = [];
      for (const [k, v] of Object.entries(cur)) {
        if (!v.trim()) next[k] = v;
        else if (alt.src[k] === v && alt.values[k] != null) next[k] = alt.values[k]; // перевод уже есть и текст не меняли
        else if (defFrom[k] === v) next[k] = defTo[k];                             // стандартный текст
        else toTranslate.push(k);
      }
      if (toTranslate.length) {
        status.textContent = t('ofTranslating');
        try {
          const { texts } = await api('POST', '/api/translate', { from: fromLang, to: lang, texts: toTranslate.map((k) => cur[k]) });
          toTranslate.forEach((k, i) => { next[k] = texts[i]; });
        } catch (err) {
          switching = false; status.textContent = '';
          toast(t('ofTranslateFailed'), true);
          return;
        }
      }
      // Запоминаем исходный вариант, чтобы вернуться к нему без повторного перевода
      o.alt = { ...(o.alt || {}), [fromLang]: { values: cur, src: next } };
      writeTexts(next);
      o.lang = lang;
      switching = false;
      draw(); save();
      if (toTranslate.length) toast(t('ofTranslated', { n: toTranslate.length }));
    };
    body.querySelectorAll('[data-lang-doc]').forEach((b) => b.addEventListener('click', () => setDocLang(b.dataset.langDoc)));

    const section = (title, inner, hint = '') => `<section class="card of-sec"><h2>${title}</h2>${hint ? `<p class="muted small" style="margin:-8px 0 12px">${hint}</p>` : ''}${inner}</section>`;
    const field = (key, label) => `<div><label for="of-${key}">${label}</label><input id="of-${key}" data-k="${key}" value="${esc(o[key])}"></div>`;
    const area_ = (key, label, rows = 3, hint = '') => `<div class="wide"><label for="of-${key}">${label}</label><textarea id="of-${key}" data-k="${key}" rows="${rows}">${esc(o[key])}</textarea>${hint ? `<div class="muted small">${hint}</div>` : ''}</div>`;

    const drawEditor = () => {
      const L = o.lang === 'uz' ? 'uz' : 'ru', c = companyFor(L), d = (k) => docT(L, k);
      area.innerHTML = `
        ${section(t('ofSecHeader'), `
          <div class="of-req-preview">
            <img src="/offer-logo.png" alt="LevelPrint by Sports Unlimited"><div>
            <b>${esc(c.name)}</b><br>${esc(c.address)}<br>${d('account')}: ${esc(c.account)} · ${esc(c.bank)} · ${d('mfo')}: ${esc(c.mfo)}<br>${d('inn')}: ${esc(c.inn)} · ${d('oked')}: ${esc(c.oked)}</div>
          </div>`, isAdmin() ? t('ofHeaderHintAdmin') : t('ofHeaderHint'))}
        ${section(t('ofSecTo'), `<div class="form-grid">${field('regNo', t('ofRegNo'))}${field('city', t('ofCity'))}${field('date', t('ofDate'))}${field('to', t('ofTo'))}</div>`)}
        ${section(t('ofSecText'), `<div class="form-grid">${field('title', t('ofTitle'))}${area_('intro', t('ofIntro'), 3)}${area_('bullets', t('ofBullets'), 4, t('ofOnePerLine'))}</div>`)}
        ${section(t('ofSecImages'), `<div class="of-slots" id="of-slots"></div><button type="button" id="of-add-img" style="margin-top:10px">${t('ofAddImage')}</button>`, t('ofImagesHint'))}
        ${section(t('ofSecPrice'), `
          <div class="table-wrap"><table class="table of-rows">
            <thead><tr><th style="width:36px">№</th><th>${t('materialName')}</th><th style="width:100px">${t('unit')}</th><th style="width:90px" class="num">${t('colQty')}</th><th style="width:140px" class="num">${t('ofUnitPrice')}</th><th style="width:150px" class="num">${t('ofSum')}</th><th style="width:40px"></th></tr></thead>
            <tbody id="of-rows"></tbody>
          </table></div>
          <div class="form-actions">
            <button type="button" id="of-add-row">${t('ofAddRow')}</button>
            <button type="button" id="of-from-calc">${t('ofFromCalc')}</button>
            <label class="check"><input type="checkbox" id="of-vat" ${o.vat ? 'checked' : ''}> ${t('vatLabelShort', { v: fmt(state.settings.vat) })}</label>
          </div>
          <div class="totals" id="of-totals" style="margin-top:12px"></div>`)}
        ${section(t('ofSecTerms'), `<div class="form-grid">${area_('conditions', t('ofConditions'), 4, t('ofOnePerLine'))}</div>`)}
        ${section(t('ofSecPay'), `
          <label class="check" style="margin:0 0 12px"><input type="checkbox" id="of-showpay" ${o.showPay ? 'checked' : ''}> ${t('ofShowPay')}</label>
          <div class="form-grid">${area_('payText', t('ofPayText'), 2)}</div>
          <div class="of-pay of-pay-edit">
            <figure><img src="/payments/qr-click.png" alt="Click QR"><figcaption><img class="pay-logo" src="/payments/logo-click.png" alt="Click"></figcaption></figure>
            <figure><img src="/payments/qr-payme.png" alt="Payme QR"><figcaption><img class="pay-logo" src="/payments/logo-payme.png" alt="Payme"></figcaption></figure>
          </div>`, t('ofPayHint'))}
        ${section(t('ofSecSign'), `<div class="form-grid">${field('closing', t('ofClosing'))}${field('signerTitle', t('ofSignerTitle'))}${field('signerName', t('ofSignerName'))}${field('executor', t('ofExecutor'))}${field('executorPhone', t('ofExecutorPhone'))}</div>`)}`;

      // Текстовые поля
      area.querySelectorAll('[data-k]').forEach((el) => el.addEventListener('input', () => { o[el.dataset.k] = el.value; saveSoon(); }));
      area.querySelector('#of-showpay').addEventListener('change', (e) => { o.showPay = e.target.checked; saveSoon(); });

      // Изображения
      const drawSlots = () => {
        area.querySelector('#of-slots').innerHTML = o.images.map((im, i) => `
          <div class="of-slot" data-i="${i}">
            <div class="of-slot-img">${im.photo_id ? `<img src="/api/photos/${im.photo_id}" alt="">` : `<span class="muted">${t('offerImageSpace')}</span>`}</div>
            <input data-cap value="${esc(im.caption)}" placeholder="${esc(t('ofCaption'))}" aria-label="${esc(t('ofCaption'))}">
            <div class="of-slot-actions">
              <label class="upload-btn small"><input type="file" accept="image/*" hidden data-up>${t(im.photo_id ? 'ofReplace' : 'ofUpload')}</label>
              ${im.photo_id ? `<button type="button" data-clear>${t('ofRemovePhoto')}</button>` : ''}
              <button type="button" class="icon" data-drop title="${t('ofRemoveSlot')}" aria-label="${t('ofRemoveSlot')}">✕</button>
            </div>
          </div>`).join('') || `<div class="muted">${t('ofNoImages')}</div>`;
      };
      drawSlots();
      const slots = area.querySelector('#of-slots');
      const dropPhoto = (id) => { if (id) api('DELETE', `/api/photos/${id}`).catch(() => {}); };
      slots.addEventListener('input', (e) => { if (e.target.matches('[data-cap]')) { o.images[Number(e.target.closest('.of-slot').dataset.i)].caption = e.target.value; saveSoon(); } });
      slots.addEventListener('click', (e) => {
        const slot = e.target.closest('.of-slot'); if (!slot) return;
        const i = Number(slot.dataset.i);
        if (e.target.closest('[data-clear]')) { dropPhoto(o.images[i].photo_id); o.images[i].photo_id = null; drawSlots(); save(); }
        else if (e.target.closest('[data-drop]')) { dropPhoto(o.images[i].photo_id); o.images.splice(i, 1); drawSlots(); save(); }
      });
      slots.addEventListener('change', async (e) => {
        if (!e.target.matches('[data-up]') || !e.target.files[0]) return;
        const i = Number(e.target.closest('.of-slot').dataset.i);
        const f = e.target.files[0];
        status.textContent = t('uploading', { n: 1, total: 1 });
        try {
          const file = await shrinkImage(f);
          const res = await fetch(`/api/projects/${project.id}/photos`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name), 'X-Photo-Purpose': 'offer' }, body: file });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw Object.assign(new Error(data.error || 'unknown'), { code: data.error });
          dropPhoto(o.images[i].photo_id);
          o.images[i].photo_id = data.id;
          drawSlots(); save();
        } catch (err) { status.textContent = ''; toast(errText(err), true); }
      });
      area.querySelector('#of-add-img').addEventListener('click', () => { o.images.push({ photo_id: null, caption: '' }); drawSlots(); saveSoon(); });

      // Стоимость
      const rowsEl = area.querySelector('#of-rows');
      const drawTotals = () => {
        const tt = offerTotals(o);
        area.querySelector('#of-totals').innerHTML = `
          <div><span>${t('ofItogo')}</span><span>${money(tt.sum)}</span></div>
          ${o.vat ? `<div><span>${t('totalVat', { v: fmt(state.settings.vat) })}</span><span>${money(tt.vat)}</span></div>` : ''}
          <div class="grand"><span>${t(o.vat ? 'totalAll' : 'totalAllNoVat')}</span><span>${money(tt.total)}</span></div>`;
      };
      const drawRows = () => {
        rowsEl.innerHTML = o.rows.length ? o.rows.map((r, i) => `
          <tr data-i="${i}">
            <td class="muted">${i + 1}</td>
            <td><input data-f="name" value="${esc(r.name)}" aria-label="${esc(t('materialName'))}"></td>
            <td><input data-f="unit" value="${esc(r.unit)}" list="punit-list" aria-label="${esc(t('unit'))}"></td>
            <td><input data-f="qty" class="num" inputmode="decimal" value="${fmt(r.qty)}" aria-label="${esc(t('colQty'))}"></td>
            <td><input data-f="price" class="num" inputmode="decimal" value="${fmt(rowPrice(r))}" aria-label="${esc(t('ofUnitPrice'))}"></td>
            <td><input data-f="sum" class="num" inputmode="decimal" value="${fmt(r.sum)}" aria-label="${esc(t('ofSum'))}"></td>
            <td><button type="button" class="icon" data-del title="${t('delete')}" aria-label="${t('delete')}">✕</button></td>
          </tr>`).join('') : `<tr><td colspan="7" class="empty">${t('ofNoRows')}</td></tr>`;
        drawTotals();
      };
      drawRows();
      rowsEl.addEventListener('change', (e) => {
        const tr = e.target.closest('tr[data-i]'); if (!tr) return;
        const r = o.rows[Number(tr.dataset.i)], f = e.target.dataset.f;
        if (f === 'qty' || f === 'sum' || f === 'price') {
          const val = parseNum(e.target.value);
          if (!Number.isFinite(val) || val < 0) { toast(t('err_bad_number'), true); drawRows(); return; }
          if (f === 'price') r.sum = Math.round(val * (Number(r.qty) || 0) * 100) / 100;
          else if (f === 'qty') { const pr = rowPrice(r); r.qty = val; r.sum = Math.round(pr * val * 100) / 100; }
          else r.sum = val;
          // обновляем цену и сумму в строке
          tr.querySelector('[data-f="qty"]').value = fmt(r.qty);
          tr.querySelector('[data-f="price"]').value = fmt(rowPrice(r));
          tr.querySelector('[data-f="sum"]').value = fmt(r.sum);
        } else r[f] = e.target.value;
        drawTotals(); saveSoon();
      });
      rowsEl.addEventListener('click', (e) => {
        if (!e.target.closest('[data-del]')) return;
        o.rows.splice(Number(e.target.closest('tr').dataset.i), 1); drawRows(); saveSoon();
      });
      area.querySelector('#of-add-row').addEventListener('click', () => { o.rows.push({ name: '', unit: 'шт', qty: 1, sum: 0 }); drawRows(); rowsEl.querySelector('tr:last-child [data-f="name"]')?.focus(); });
      area.querySelector('#of-from-calc').addEventListener('click', async () => {
        if (o.rows.length && !(await confirmBox(t('ofReplaceRows'), t('ofReplaceRowsOk')))) return;
        const fresh = await api('GET', `/api/projects/${project.id}`);
        project.items = fresh.items; project.margin = fresh.margin;
        o.rows = offerRowsFromCalc(project); o.vat = fresh.vat_on !== 0;
        area.querySelector('#of-vat').checked = o.vat;
        drawRows(); save();
      });
      area.querySelector('#of-vat').addEventListener('change', (e) => { o.vat = e.target.checked; drawTotals(); saveSoon(); });
    };

    const drawDoc = () => { area.innerHTML = `<div class="offer-wrap">${offerSheetHtml(o)}</div>`; };
    const draw = () => {
      body.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
      body.querySelectorAll('[data-lang-doc]').forEach((b) => b.classList.toggle('on', b.dataset.langDoc === (o.lang || 'ru')));
      (view === 'edit' ? drawEditor : drawDoc)();
    };
    body.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view; draw(); }));
    const fitEl = body.querySelector('#of-fit');
    fitEl.checked = o.fitOne !== false;
    fitEl.addEventListener('change', () => { o.fitOne = fitEl.checked; saveSoon(); });
    body.querySelector('#of-print').addEventListener('click', async () => {
      if (saveTimer) await save();
      if (view !== 'doc') { view = 'doc'; draw(); }
      const sheet = area.querySelector('.offer-sheet');
      await waitImages(sheet);
      if (o.fitOne !== false) {
        const btn = body.querySelector('#of-print'), label = btn.textContent;
        btn.disabled = true; btn.textContent = t('ofPdfMaking');
        try { await printCanvasA4(await renderOfferCanvas(o, 3)); }
        catch (err) { console.error(err); toast(t('ofPdfFailed'), true); }
        finally { btn.disabled = false; btn.textContent = label; }
        return;
      }
      document.body.classList.add('printing-offer');
      window.print();
      document.body.classList.remove('printing-offer');
      resetLayout(sheet);
    });
    const pdfName = () => {
      const slug = String(project.name || '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      return `${o.lang === 'uz' ? 'TT' : 'КП'}-${project.number}${slug ? '-' + slug : ''}.pdf`;
    };
    const makePdf = async (btn) => {
      if (saveTimer) await save();
      const label = btn.textContent;
      btn.disabled = true; btn.textContent = t('ofPdfMaking');
      try { return await offerPdfBlob(o); }
      catch (err) { console.error(err); toast(t('ofPdfFailed'), true); return null; }
      finally { btn.disabled = false; btn.textContent = label; }
    };
    body.querySelector('#of-pdf').addEventListener('click', async (e) => {
      const blob = await makePdf(e.currentTarget);
      if (blob) { downloadBlob(blob, pdfName()); toast(t('ofPdfSaved')); }
    });
    // Список единиц для подсказок
    if (!document.getElementById('punit-list')) {
      const dl = document.createElement('datalist'); dl.id = 'punit-list';
      dl.innerHTML = UNITS.map(([u]) => `<option value="${esc(u)}"></option>`).join('');
      body.appendChild(dl);
    }
    draw();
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

  // ---------- Админ-панель ----------
  async function viewAdmin() {
    if (!isAdmin()) { location.hash = '#/projects'; return; }
    const [stats, users] = await Promise.all([api('GET', '/api/stats'), api('GET', '/api/users')]);
    const roleOptions = [{ value: 'employee', label: t('roleEmployee') }, { value: 'admin', label: t('roleAdmin') }];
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
            <div><label for="u-name">${t('fullName')}</label><input id="u-name" name="name" autocomplete="off"></div>
            <div><label for="u-login">${t('login')}</label><input id="u-login" name="login" autocomplete="off" autocapitalize="off"></div>
            <div><label for="u-pass">${t('password')}</label><input id="u-pass" name="password" type="password" autocomplete="new-password"></div>
            <div><label for="u-pos">${t('position')}</label><select id="u-pos" name="position">${positionOptions().map((o) => `<option value="${o.value}" ${o.value === 'worker' ? 'selected' : ''}>${o.label}</option>`).join('')}</select></div>
            <div><label for="u-role">${t('access')}</label><select id="u-role" name="role">${roleOptions.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}</select></div>
            <button class="primary" type="submit">${t('addUser')}</button>
          </div>
          <div class="error" id="user-error"></div>
        </form>
        <div class="table-wrap"><table class="table" style="margin-top:8px">
          <thead><tr><th>${t('fullName')}</th><th>${t('login')}</th><th>${t('position')}</th><th>${t('access')}</th><th>${t('status')}</th><th style="width:250px"></th></tr></thead>
          <tbody id="users">${users.map((u) => {
            const me = u.id === state.user.id;
            return `<tr data-id="${u.id}">
              <td>${esc(u.name)} ${me ? `<span class="muted small">(${t('you')})</span>` : ''}</td>
              <td>${esc(u.login)}</td>
              <td>${t('pos_' + (u.position || 'worker'))}</td>
              <td>${t(u.role === 'admin' ? 'roleAdmin' : 'roleEmployee')}</td>
              <td><span class="tag ${u.active ? 'ok' : 'red'}">${t(u.active ? 'active' : 'blocked')}</span></td>
              <td class="num">
                <button data-act="edit">${t('edit')}</button>
                ${me ? '' : `<button data-act="toggle">${t(u.active ? 'block' : 'unblock')}</button>
                <button class="icon" data-act="delete" title="${t('delete')}" aria-label="${t('delete')}">✕</button>`}
              </td></tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>`);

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
    // Директору и финансовому директору по умолчанию предлагаем доступ администратора
    uForm.querySelector('#u-pos').addEventListener('change', (e) => {
      uForm.querySelector('#u-role').value = ['director', 'cfo'].includes(e.target.value) ? 'admin' : 'employee';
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
          const fields = [{ name: 'name', label: t('fullName'), value: u.name }];
          fields.push({ name: 'position', label: t('position'), value: u.position || 'worker', options: positionOptions() });
          if (u.id !== state.user.id) fields.push({ name: 'role', label: t('access'), value: u.role, options: roleOptions });
          fields.push({ name: 'password', label: `${t('newPassword')}`, type: 'password' });
          const r = await ask({ title: t('editUser'), fields });
          if (!r) return;
          if (!r.password) delete r.password;
          await api('PUT', `/api/users/${u.id}`, r);
          if (u.id === state.user.id) { state.user.name = r.name || state.user.name; state.user.position = r.position || state.user.position; }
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

  // ---------- Маршрутизация ----------
  async function route() {
    if (!state.user) return;
    const h = location.hash.replace(/^#\/?/, '');
    const pm = h.match(/^project\/(\d+)(?:\/(\w+))?$/);
    try {
      if (pm) await viewProject(Number(pm[1]), pm[2]);
      else if (h === 'new') await viewNew();
      else if (h === 'materials') await viewMaterials();
      else if (h === 'pricelist') await viewPriceList();
      else if (h === 'admin') await viewAdmin();
      else await viewProjects();
    } catch (err) {
      if (err.code === 'not_found') { toast(t('err_not_found'), true); location.hash = '#/projects'; }
      else fail(err);
    }
  }

  async function boot() {
    document.documentElement.lang = state.lang;
    try {
      const { needed } = await api('GET', '/api/setup');
      if (needed) return renderAuth({ setup: true });
      const me = await api('GET', '/api/me');
      state.user = me.user;
      state.settings = me.settings;
      state.company = me.company || {};
      if (!location.hash || location.hash === '#/') location.hash = '#/projects';
      else route();
    } catch (err) {
      if (err.message !== 'unauthorized') renderLogin();
    }
  }

  window.addEventListener('hashchange', route);
  boot();
})();
