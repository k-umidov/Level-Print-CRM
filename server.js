// LevelPrint CRM — сервер без внешних зависимостей (Node.js 22.5+)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = process.env.LP_DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// ---------- База данных ----------
const db = new DatabaseSync(path.join(DATA_DIR, 'levelprint.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    login TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee',
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS materials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'material',
    unit TEXT NOT NULL DEFAULT 'шт',
    price REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    number TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS project_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    material_id INTEGER REFERENCES materials(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'шт',
    qty REAL NOT NULL DEFAULT 1,
    price REAL NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  INSERT OR IGNORE INTO settings (key, value) VALUES ('margin', '3'), ('vat', '12');
`);
// Обновление старой базы: должность сотрудника
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'position')) {
  db.exec("ALTER TABLE users ADD COLUMN position TEXT NOT NULL DEFAULT 'worker'");
  db.exec("UPDATE users SET position = 'director' WHERE role = 'admin'");
}
// Категория материала и прайс-лист (готовые цены для клиента)
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
if (!hasColumn('materials', 'category')) db.exec("ALTER TABLE materials ADD COLUMN category TEXT NOT NULL DEFAULT ''");
db.exec(`
  CREATE TABLE IF NOT EXISTS price_list (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    size TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT 'шт',
    price REAL NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT ''
  );
`);
// Источник позиции в калькуляции: base — из базы материалов, manual — вручную, price — из прайс-листа.
// Позиции из прайс-листа уже содержат наценку, поэтому маржа ×3 к ним не применяется.
if (!hasColumn('project_items', 'source')) {
  db.exec("ALTER TABLE project_items ADD COLUMN source TEXT NOT NULL DEFAULT 'base'");
  db.exec("UPDATE project_items SET source = 'manual' WHERE material_id IS NULL");
}
if (!hasColumn('project_items', 'price_id')) db.exec('ALTER TABLE project_items ADD COLUMN price_id INTEGER REFERENCES price_list(id) ON DELETE SET NULL');
// Своя маржа позиции; NULL — берётся маржа проекта
if (!hasColumn('project_items', 'margin')) db.exec('ALTER TABLE project_items ADD COLUMN margin REAL');

// Проект: своя маржа, НДС вкл/выкл, данные клиента и локация
for (const [col, def] of [
  ['margin', 'REAL'], ['vat_on', 'INTEGER NOT NULL DEFAULT 1'],
  ['client_name', "TEXT NOT NULL DEFAULT ''"], ['client_phone', "TEXT NOT NULL DEFAULT ''"], ['client_telegram', "TEXT NOT NULL DEFAULT ''"],
  ['location', "TEXT NOT NULL DEFAULT ''"], ['lat', 'REAL'], ['lng', 'REAL'], ['notes', "TEXT NOT NULL DEFAULT ''"],
  ['offer', "TEXT NOT NULL DEFAULT ''"],
]) if (!hasColumn('projects', col)) db.exec(`ALTER TABLE projects ADD COLUMN ${col} ${def}`);
db.exec(`
  CREATE TABLE IF NOT EXISTS project_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    original_name TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
if (!hasColumn('project_photos', 'purpose')) db.exec("ALTER TABLE project_photos ADD COLUMN purpose TEXT NOT NULL DEFAULT 'project'");

// Реквизиты компании для документов (меняет администратор)
const COMPANY_DEFAULT = {
  name: 'ООО «SPORTS UNLIMITED»',
  brand: 'LevelPrint',
  byline: 'by SPORTS UNLIMITED',
  legalName: '"SPORTS UNLIMITED" MCHJ XK',
  address: 'г. Ташкент, Шайхантахурский район, ул. Фаол, 24-уй',
  account: '2020 8000 0051 8139 0001',
  bank: 'АТ «Капиталбанк», Головной офис, г. Ташкент',
  mfo: '01158',
  inn: '307148030',
  oked: '93190',
  phone: '',
  site: '',
  director: 'MUMINOV JASUR BAXTIYAROVICH',
  directorTitle: 'Директор',
  city: 'г. Ташкент',
  name_uz: '«SPORTS UNLIMITED» MChJ',
  address_uz: 'Toshkent sh., Shayxontohur tumani, Faol koʻchasi, 24-uy',
  bank_uz: 'Toshkent sh., «Kapitalbank» AT bankining «Bosh ofisi»',
  city_uz: 'Toshkent sh.',
  directorTitle_uz: 'Direktor',
  executor: 'I.Abdumutalov',
  executorPhone: '+998 (95) 120-00-49',
};
const COMPANY_KEYS = Object.keys(COMPANY_DEFAULT);
function getCompany() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'company'").get();
  let saved = {};
  try { saved = row ? JSON.parse(row.value) : {}; } catch {}
  return { ...COMPANY_DEFAULT, ...saved };
}

const UPLOADS = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

// Заявки (лиды): звонок клиента → call-центр → менеджер по продажам → проект или отказ.
// lead_events — история заявки: кто, что и когда сделал.
db.exec(`
  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_name TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL,
    service TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'call',
    operator_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    details TEXT NOT NULL DEFAULT '',
    sizes TEXT NOT NULL DEFAULT '',
    budget REAL,
    next_call_at TEXT NOT NULL DEFAULT '',
    lost_reason TEXT NOT NULL DEFAULT '',
    lost_comment TEXT NOT NULL DEFAULT '',
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    closed_at TEXT
  );
  CREATE TABLE IF NOT EXISTS lead_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS lead_events_lead ON lead_events(lead_id);
`);
// Чеки об оплате по заявке (фото или PDF)
db.exec(`
  CREATE TABLE IF NOT EXISTS lead_receipts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    original_name TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS lead_receipts_lead ON lead_receipts(lead_id);
  CREATE TABLE IF NOT EXISTS lead_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    original_name TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
// КП и способ оплаты хранятся в заявке
if (!hasColumn('leads', 'offer')) db.exec("ALTER TABLE leads ADD COLUMN offer TEXT NOT NULL DEFAULT ''");
if (!hasColumn('leads', 'offer_sent_at')) db.exec("ALTER TABLE leads ADD COLUMN offer_sent_at TEXT NOT NULL DEFAULT ''");
// Чек первой оплаты (заявка) или второй оплаты — остатка (проект)
if (!hasColumn('lead_receipts', 'kind')) db.exec("ALTER TABLE lead_receipts ADD COLUMN kind TEXT NOT NULL DEFAULT 'first'");
// Размер фото в шаблоне проекта (в процентах, 100 — по умолчанию)
if (!hasColumn('leads', 'tpl_img_scale')) db.exec('ALTER TABLE leads ADD COLUMN tpl_img_scale INTEGER NOT NULL DEFAULT 100');
if (!hasColumn('leads', 'pay_percent')) db.exec('ALTER TABLE leads ADD COLUMN pay_percent REAL');
if (!hasColumn('leads', 'pay_method')) db.exec("ALTER TABLE leads ADD COLUMN pay_method TEXT NOT NULL DEFAULT ''");
const PAY_METHODS = ['transfer', 'click', 'payme', 'uzum', 'cash'];
// Калькуляция внутри заявки: своя маржа, НДС и позиции. При создании проекта переносится в проект.
// Тип клиента: company — компания (название обязательно), private — частное лицо. Пусто — старые заявки.
// Детали заказа: срок изготовления (дней), нужна ли установка (1 — да, 0 — нет, NULL — не указано) и адрес установки
if (!hasColumn('leads', 'prod_days')) db.exec('ALTER TABLE leads ADD COLUMN prod_days INTEGER');
if (!hasColumn('leads', 'install')) db.exec('ALTER TABLE leads ADD COLUMN install INTEGER');
if (!hasColumn('leads', 'install_location')) db.exec("ALTER TABLE leads ADD COLUMN install_location TEXT NOT NULL DEFAULT ''");
// Вкладка КП в заказе появляется после «Готово» на калькуляции (1); у прежних заказов с КП — сразу
if (!hasColumn('leads', 'offer_open')) {
  db.exec('ALTER TABLE leads ADD COLUMN offer_open INTEGER NOT NULL DEFAULT 0');
  db.exec("UPDATE leads SET offer_open = 1 WHERE COALESCE(offer, '') <> '' OR COALESCE(offer_sent_at, '') <> '' OR status IN ('agreed', 'won')");
}
// Дизайн: нужна ли услуга дизайнера (1/0/NULL), есть ли пример или готовый дизайн (1/0/NULL),
// этап у дизайнера: '' — не отправлен, new — новый, kp — дизайн для КП, final — финальный дизайн, done — готов
for (const [col, def] of [['design_need', 'INTEGER'], ['design_sample', 'INTEGER'], ['design_status', "TEXT NOT NULL DEFAULT ''"],
  ['design_sent_at', "TEXT NOT NULL DEFAULT ''"], ['design_done_at', "TEXT NOT NULL DEFAULT ''"], ['designer_id', 'INTEGER']]) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
if (!hasColumn('lead_photos', 'purpose')) db.exec("ALTER TABLE lead_photos ADD COLUMN purpose TEXT NOT NULL DEFAULT 'offer'");
// Файлы дизайна заказа: sample — пример / готовый дизайн от менеджера, final — финальный дизайн (CorelDRAW) от дизайнера
db.exec(`
  CREATE TABLE IF NOT EXISTS lead_design_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'sample',
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    original_name TEXT NOT NULL DEFAULT '',
    uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);
// Размеры заказа: ширина и высота в метрах (площадь считается сама); кому отправить финальный дизайн и комментарий дизайнера
for (const [col, def] of [['size_w', 'REAL'], ['size_h', 'REAL'], ['design_target', "TEXT NOT NULL DEFAULT ''"], ['design_comment', "TEXT NOT NULL DEFAULT ''"]]) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
// Готовый дизайн без услуги дизайнера: копия картинки в изображениях КП (lead_photos)
// Детали заказа на печать и на резку: нужна ли услуга (1/0/NULL), материал, ширина рулона (м) / материал резки и толщина фомекса (мм)
for (const [col, def] of [['print_need', 'INTEGER'], ['print_material', "TEXT NOT NULL DEFAULT ''"], ['print_width', 'REAL'], ['print_back', "TEXT NOT NULL DEFAULT ''"],
  ['cut_need', 'INTEGER'], ['cut_material', "TEXT NOT NULL DEFAULT ''"], ['cut_item', "TEXT NOT NULL DEFAULT ''"], ['cut_thickness', 'INTEGER'],
  // Плотерная резка: нужна ли (1/0/NULL), материал (туманка / монтажка / оракал), оракал из «Материалов», метры резки
  ['plot_need', 'INTEGER'], ['plot_material', "TEXT NOT NULL DEFAULT ''"], ['plot_item', "TEXT NOT NULL DEFAULT ''"], ['plot_meters', 'REAL'], ['plot_width', 'REAL'],
  // Необязательные комментарии к деталям печати, резки и плотерной резки
  ['print_comment', "TEXT NOT NULL DEFAULT ''"], ['cut_comment', "TEXT NOT NULL DEFAULT ''"], ['plot_comment', "TEXT NOT NULL DEFAULT ''"],
  // Печать на оракале: цвет оракала; у белого — задняя часть (print_back), у цветного — свойство: светопропускающий / нет
  ['print_color', "TEXT NOT NULL DEFAULT ''"], ['print_feature', "TEXT NOT NULL DEFAULT ''"]]) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
// Дополнительный размер к основному (в сантиметрах): нужен ли (1/0/NULL), ширина и высота
for (const [col, def] of [['size_extra', 'INTEGER'], ['size2_w', 'REAL'], ['size2_h', 'REAL']]) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
if (!hasColumn('lead_design_files', 'kp_photo_id')) db.exec('ALTER TABLE lead_design_files ADD COLUMN kp_photo_id INTEGER');
// Дополнительная информация и файлы после отправки: to_design — менеджер → дизайнеру, to_prod — дизайнер → печатнику / фрезеровщику (target)
db.exec(`
  CREATE TABLE IF NOT EXISTS lead_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS lead_notes_lead ON lead_notes(lead_id);
`);
// Дополнительные детали печати / резки от менеджера производству (JSON: section и поля формы)
// Количество материала и дополнительные материалы (prod_more — JSON: {print: [...], cut: [...], plot: [...]})
for (const [col, def] of [['print_qty', 'REAL'], ['cut_qty', 'REAL'], ['plot_qty', 'REAL'], ['prod_more', "TEXT NOT NULL DEFAULT ''"]]) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
// Материал у размеров и дополнительные материалы с размерами (size_more — JSON: [{size_name, size_w, size_h, size_extra, size2_w, size2_h}])
for (const col of ['size_name', 'size_more']) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
}
if (!hasColumn('lead_notes', 'data')) db.exec("ALTER TABLE lead_notes ADD COLUMN data TEXT NOT NULL DEFAULT ''");
// Файлы дополнительной информации — lead_design_files kind 'extra' со ссылкой на запись
if (!hasColumn('lead_design_files', 'note_id')) db.exec('ALTER TABLE lead_design_files ADD COLUMN note_id INTEGER');
// Своё состояние производства у дополнительного получателя (печатник / фрезеровщик, которому дизайнер прислал доп. файл,
// а финальный файл ушёл другому): «Готово» одного не завершает заказ у другого. Основной получатель — leads.prod_status.
db.exec(`
  CREATE TABLE IF NOT EXISTS lead_prod (
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '',
    sent_at TEXT NOT NULL DEFAULT '',
    done_at TEXT NOT NULL DEFAULT '',
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    PRIMARY KEY (lead_id, kind)
  );
`);
// Красные значки «новое»: что сотрудник уже видел по каждому заказу в каждом разделе (leads / design / print / cut)
db.exec(`
  CREATE TABLE IF NOT EXISTS lead_seen (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    section TEXT NOT NULL,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    seen_at TEXT NOT NULL,
    PRIMARY KEY (user_id, section, lead_id)
  );
`);
// С какого момента считать новое (старые события при обновлении сайта новыми не считаются)
if (!hasColumn('users', 'seen_since')) {
  db.exec("ALTER TABLE users ADD COLUMN seen_since TEXT NOT NULL DEFAULT ''");
  db.exec("UPDATE users SET seen_since = datetime('now')");
}
// Дизайн для КП: картинка отправлена менеджеру (kp_sent; старые уже в КП) и подтверждённые менеджером изображения
if (!hasColumn('lead_photos', 'kp_sent')) db.exec('ALTER TABLE lead_photos ADD COLUMN kp_sent INTEGER NOT NULL DEFAULT 1');
// Дизайн для КП — три места загрузки «Вариант 1 / 2 / 3» (у старых картинок NULL)
if (!hasColumn('lead_photos', 'variant')) db.exec('ALTER TABLE lead_photos ADD COLUMN variant INTEGER');
for (const col of ['design_confirmed', 'design_confirmed_at']) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
}
// Уведомления сотрудникам (функция убрана по просьбе владельца; таблица остаётся, колонки и таблицы не удаляем)
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    lead_id INTEGER REFERENCES leads(id) ON DELETE CASCADE,
    note_id INTEGER,
    section TEXT NOT NULL DEFAULT '',
    files TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    read_at TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, read_at);
`);
// Производство (печатник / фрезеровщик-лазерщик): '' — ещё не передан, new — новый, work — в работе, result — загрузка результата, done — завершён
for (const [col, def] of [['prod_status', "TEXT NOT NULL DEFAULT ''"], ['prod_sent_at', "TEXT NOT NULL DEFAULT ''"], ['prod_done_at', "TEXT NOT NULL DEFAULT ''"], ['prod_user_id', 'INTEGER']]) {
  if (!hasColumn('leads', col)) db.exec(`ALTER TABLE leads ADD COLUMN ${col} ${def}`);
}
// Финальный файл — сразу двум получателям: design_targets ('printer,cutter'), design_target — основной (первый);
// комментарий печатнику — design_comment, фрезеровщику / лазерщику — design_comment_cut; файл — для своего получателя (target)
if (!hasColumn('leads', 'design_targets')) {
  db.exec("ALTER TABLE leads ADD COLUMN design_targets TEXT NOT NULL DEFAULT ''");
  db.exec("UPDATE leads SET design_targets = design_target WHERE design_target <> ''");
}
if (!hasColumn('leads', 'design_comment_cut')) {
  db.exec("ALTER TABLE leads ADD COLUMN design_comment_cut TEXT NOT NULL DEFAULT ''");
  db.exec("UPDATE leads SET design_comment_cut = design_comment, design_comment = '' WHERE design_target = 'cutter' AND design_comment <> ''");
}
if (!hasColumn('lead_design_files', 'target')) db.exec("ALTER TABLE lead_design_files ADD COLUMN target TEXT NOT NULL DEFAULT ''");
// Доп. файлы, отправленные до появления lead_prod: получатель видит заказ как новый
db.exec(`INSERT OR IGNORE INTO lead_prod (lead_id, kind, status, sent_at)
  SELECT n.lead_id, n.target, 'new', MAX(n.created_at) FROM lead_notes n JOIN leads l ON l.id = n.lead_id
  WHERE n.kind = 'to_prod' AND n.target <> COALESCE(l.design_target, '') AND l.prod_status <> '' GROUP BY n.lead_id, n.target`);
if (!hasColumn('users', 'seen_cut_id')) db.exec('ALTER TABLE users ADD COLUMN seen_cut_id INTEGER NOT NULL DEFAULT 0');
if (!hasColumn('users', 'seen_work_id')) db.exec('ALTER TABLE users ADD COLUMN seen_work_id INTEGER NOT NULL DEFAULT 0');
if (!hasColumn('users', 'seen_design_id')) db.exec('ALTER TABLE users ADD COLUMN seen_design_id INTEGER NOT NULL DEFAULT 0');
if (!hasColumn('leads', 'client_type')) db.exec("ALTER TABLE leads ADD COLUMN client_type TEXT NOT NULL DEFAULT ''");
if (!hasColumn('leads', 'margin')) db.exec('ALTER TABLE leads ADD COLUMN margin REAL');
if (!hasColumn('leads', 'vat_on')) db.exec('ALTER TABLE leads ADD COLUMN vat_on INTEGER NOT NULL DEFAULT 1');
// Скидка на заказ: вкл/выкл и сумма — вычитается из общей суммы (вместе с НДС)
for (const tb of ['leads', 'projects']) {
  if (!hasColumn(tb, 'discount_on')) db.exec(`ALTER TABLE ${tb} ADD COLUMN discount_on INTEGER NOT NULL DEFAULT 0`);
  if (!hasColumn(tb, 'discount')) db.exec(`ALTER TABLE ${tb} ADD COLUMN discount REAL NOT NULL DEFAULT 0`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS lead_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    material_id INTEGER REFERENCES materials(id) ON DELETE SET NULL,
    price_id INTEGER REFERENCES price_list(id) ON DELETE SET NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    name TEXT NOT NULL,
    unit TEXT NOT NULL DEFAULT 'шт',
    qty REAL NOT NULL DEFAULT 1,
    price REAL NOT NULL DEFAULT 0
  );
`);
if (!hasColumn('lead_items', 'margin')) db.exec('ALTER TABLE lead_items ADD COLUMN margin REAL');
// Позиция в м²: ширина × высота одной штуки (м) и количество штук — из них считается qty
for (const tbl of ['lead_items', 'project_items']) for (const col of ['size_w', 'size_h', 'pcs']) {
  if (!hasColumn(tbl, col)) db.exec(`ALTER TABLE ${tbl} ADD COLUMN ${col} REAL`);
}
if (hasColumn('projects', 'lead_id')) {
  db.exec("UPDATE projects SET offer = COALESCE((SELECT offer FROM leads WHERE leads.id = projects.lead_id), '') WHERE offer = '' AND lead_id IS NOT NULL");
}
if (!hasColumn('projects', 'lead_id')) db.exec('ALTER TABLE projects ADD COLUMN lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL');
// Этап работы над проектом и дата завершения
if (!hasColumn('projects', 'stage')) db.exec("ALTER TABLE projects ADD COLUMN stage TEXT NOT NULL DEFAULT 'accepted'");
if (!hasColumn('projects', 'done_at')) db.exec("ALTER TABLE projects ADD COLUMN done_at TEXT NOT NULL DEFAULT ''");
db.exec(`
  CREATE TABLE IF NOT EXISTS project_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS project_events_project ON project_events(project_id);
`);
const hasInstallPhotos = (projectId) => !!projectId && !!db.prepare("SELECT 1 FROM project_photos WHERE project_id = ? AND purpose = 'result'").get(projectId);
// Этап проекта считается сам по заказу: дизайн → печать / резка → оплата → монтаж («Готово» — только кнопкой)
function projectStageInfo(pr) {
  const l = pr.lead_id ? db.prepare('SELECT id, install, design_status, design_target, design_targets, prod_status FROM leads WHERE id = ?').get(pr.lead_id) : null;
  // Печать и резка могут идти одновременно — этап производства, пока не закончили все получатели
  const states = l ? prodStates(l) : [], busy = states.find((x) => x.status !== 'done');
  const kinds = states.length ? states.map((x) => x.kind) : l ? targetsOf(l) : [];
  const path = [];
  if (l && l.design_status) path.push('design');
  if (l && (l.prod_status || (l.design_status && l.design_target))) path.push(...kinds.map(stageOfKind));
  if (pr.lead_id) path.push('payment');
  let stage = 'install';
  if (pr.stage === 'done') stage = 'done';
  else if (l && ['new', 'kp', 'final'].includes(l.design_status)) stage = 'design';
  else if (busy) stage = stageOfKind(busy.kind);
  else if (pr.lead_id && !paidInFull(pr.lead_id)) stage = 'payment';
  // Установка не нужна — этапа «Монтаж» нет (кроме заказов, которые на монтаже уже были)
  if (!l || l.install === 1 || stage === 'install' || hasInstallPhotos(pr.id)) path.push('install');
  return { stage, path };
}
// Установка не нужна («Нет» или не выбрано): заказ не идёт на монтаж — когда дизайн, печать и резка готовы и оплачено 100%, он завершается сам
function autoFinish(leadId, userId) {
  const l = db.prepare(`SELECT l.id, l.install, l.design_status, l.design_target, l.prod_status, p.id AS project_id, p.stage FROM leads l JOIN projects p ON p.lead_id = l.id
    WHERE l.id = ? AND l.status = 'won'`).get(leadId);
  if (!l || l.stage === 'done' || l.install === 1) return false;
  if (['new', 'kp', 'final'].includes(l.design_status) || !prodAllDone(l) || !paidInFull(l.id)) return false;
  db.prepare("UPDATE projects SET stage = 'done', done_at = datetime('now') WHERE id = ?").run(l.project_id);
  projectEvent(l.project_id, userId, 'done');
  return true;
}
const projectEvent = (projectId, userId, kind, text = '') =>
  db.prepare('INSERT INTO project_events (project_id, user_id, kind, text) VALUES (?, ?, ?, ?)').run(projectId, userId, kind, String(text).slice(0, 500));

// Профиль сотрудника: имя, фамилия, телефон. profile_done = 0 — при входе сначала откроется профиль.
if (!hasColumn('users', 'first_name')) {
  for (const col of ['first_name', 'last_name', 'phone']) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT NOT NULL DEFAULT ''`);
  db.exec('ALTER TABLE users ADD COLUMN profile_done INTEGER NOT NULL DEFAULT 0');
  for (const u of db.prepare('SELECT id, name FROM users').all()) {
    const [first, ...rest] = String(u.name).trim().split(/\s+/);
    db.prepare('UPDATE users SET first_name = ?, last_name = ? WHERE id = ?').run(first || '', rest.join(' '), u.id);
  }
}
// Что сотрудник уже видел: номер последней заявки и проекта на момент посещения раздела (для красных значков)
if (!hasColumn('users', 'seen_lead_id')) {
  db.exec('ALTER TABLE users ADD COLUMN seen_lead_id INTEGER NOT NULL DEFAULT 0');
  db.exec('ALTER TABLE users ADD COLUMN seen_project_id INTEGER NOT NULL DEFAULT 0');
  // Уже существующие заявки и проекты не считаем новыми
  db.exec('UPDATE users SET seen_lead_id = (SELECT COALESCE(MAX(id), 0) FROM leads), seen_project_id = (SELECT COALESCE(MAX(id), 0) FROM projects)');
}
// Готовые проекты, которые сотрудник уже видел (время последнего посещения раздела)
if (!hasColumn('users', 'seen_done_at')) {
  db.exec("ALTER TABLE users ADD COLUMN seen_done_at TEXT NOT NULL DEFAULT ''");
  db.exec("UPDATE users SET seen_done_at = datetime('now')");
}
if (!hasColumn('users', 'avatar')) db.exec("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT ''");
const fullName = (first, last) => [first, last].filter(Boolean).join(' ');

const POSITIONS = ['director', 'cfo', 'administrator', 'supply', 'printer', 'sales', 'callcenter', 'designer', 'cutter', 'worker'];
const positionOf = (v, fallback = 'worker') => (POSITIONS.includes(v) ? v : fallback);

// ---------- Пароли и сессии ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function checkPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const real = Buffer.from(hash, 'hex');
  return real.length === test.length && crypto.timingSafeEqual(real, test);
}
const SESSION_DAYS = 30;
function createSession(userId, days = SESSION_DAYS) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + days * 864e5;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return token;
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i <= 0) return;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {}
  });
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).lp_session;
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.name, u.login, u.role, u.position, u.active, u.first_name, u.last_name, u.phone, u.profile_done, u.avatar, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
  if (!row || row.expires_at < Date.now() || !row.active) return null;
  const { expires_at, active, ...user } = row;
  return { ...user, token };
}
// На хостинге сайт работает за веб-сервером (Apache/Passenger): адрес клиента и протокол приходят в заголовках.
// Доверяем им, только если соединение пришло с этой же машины (то есть от прокси, а не напрямую из интернета).
const isLocalPeer = (req) => {
  const a = req.socket.remoteAddress;
  return !a || a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
};
function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return isLocalPeer(req) && fwd.length ? fwd[fwd.length - 1] : (req.socket.remoteAddress || 'local');
}
// Cookie с пометкой Secure (только по HTTPS): включается переменной LP_HTTPS=1 или когда прокси сообщает https
const isHttps = (req) => process.env.LP_HTTPS === '1' || req.socket.encrypted
  || (isLocalPeer(req) && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
function sessionCookie(token, maxAgeSec, req) {
  // maxAgeSec = null — cookie живёт до закрытия браузера («Запомнить меня» выключено)
  return `lp_session=${token}; HttpOnly; SameSite=Strict; Path=/${maxAgeSec == null ? '' : `; Max-Age=${maxAgeSec}`}${req && isHttps(req) ? '; Secure' : ''}`;
}

// ---------- Помощники ----------
class HttpError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
function send(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(data));
}
async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1e6) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'bad_json'); }
  // Все запросы передают объект: null, число или список — ошибка запроса, а не сбой сервера
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'bad_json');
  return data;
}
// Отдать файл: если он пропал или занят во время чтения, обрывается только этот ответ, а не весь сайт
const pipeFile = (file, res) => {
  const rs = fs.createReadStream(file).on('error', (err) => { console.error('file:', err.message); res.destroy(); });
  res.on('close', () => rs.destroy());   // скачивание прервали — файл закрывается
  rs.pipe(res);
};
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
function num(v, { min = 0 } = {}) {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min) throw new HttpError(400, 'bad_number');
  return n;
}
function requireUser(req) {
  const u = currentUser(req);
  if (!u) throw new HttpError(401, 'unauthorized');
  return u;
}
// ---------- Доступ по должностям ----------
// Полный доступ: администратор, директор, финансовый директор.
// Менеджер по продажам — заявки и проекты; оператор call-центра — call-центр и заявки;
// снабженец, печатник, работник — проекты, материалы и прайс-лист (как раньше).
// Полный доступ (все разделы, удаление заявок и проектов) — только у этих должностей; админ-панель — isSiteAdmin
const FULL_POSITIONS = ['director', 'cfo', 'administrator'];
// Права определяются должностью: приводим поле role в соответствие (старые записи)
db.prepare(`UPDATE users SET role = CASE WHEN position IN (${FULL_POSITIONS.map(() => '?').join(', ')}) THEN 'admin' ELSE 'employee' END`).run(...FULL_POSITIONS);
// Проекты и готовые проекты — только руководство (директор, финансовый директор, администратор)
const SECTIONS = {
  sales: ['leads', 'template'],
  callcenter: ['callcenter', 'calls', 'leads'],
  supply: ['materials', 'pricelist'],
  // Печатник и фрезеровщик/лазерщик — только свои заказы на производство (без данных клиента)
  printer: ['print'],
  cutter: ['cut'],
  worker: ['materials', 'pricelist'],
  // Дизайнер видит только заказы на дизайн (без данных клиента)
  designer: ['design'],
};
// calc — отдельный калькулятор для быстрого расчёта (только интерфейс, данные хранятся в браузере сотрудника)
const ALL_SECTIONS = ['callcenter', 'calls', 'leads', 'design', 'print', 'cut', 'projects', 'template', 'calc', 'clients', 'analytics', 'materials', 'pricelist', 'admin'];
const isFull = (u) => FULL_POSITIONS.includes(u.position);
// Админ-панель — только администратор сайта (просьба владельца). Пока ни одного администратора нет
// (старая база, где есть только директор), её открывает руководство — иначе панель не открыл бы никто.
const isSiteAdmin = (u) => u.position === 'administrator'
  || (isFull(u) && !db.prepare("SELECT 1 FROM users WHERE position = 'administrator' AND active = 1").get());
const sectionsOf = (u) => (isFull(u) ? ALL_SECTIONS.filter((x) => x !== 'admin' || isSiteAdmin(u)) : SECTIONS[u.position] || []);
const canSection = (u, sec) => sectionsOf(u).includes(sec);
function requireSection(req, sec) {
  const u = requireUser(req);
  if (!canSection(u, sec)) throw new HttpError(403, 'forbidden');
  return u;
}
// Материалы и прайс-лист (для калькуляции): дизайнер и производство их не видят
function requireCatalog(req) {
  const u = requireUser(req);
  if (!['materials', 'pricelist', 'leads', 'projects', 'calc'].some((sec) => canSection(u, sec))) throw new HttpError(403, 'forbidden');
  return u;
}
function requireAdmin(req) {
  const u = requireUser(req);
  if (!isFull(u)) throw new HttpError(403, 'forbidden');
  return u;
}
function requireSiteAdmin(req) {
  const u = requireUser(req);
  if (!isSiteAdmin(u)) throw new HttpError(403, 'forbidden');
  return u;
}
function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  return { margin: s.margin ?? 3, vat: s.vat ?? 12 };
}
// Итоги калькуляции проекта или заявки (table: projects | leads)
function calcTotals(table, id, settings = getSettings()) {
  const items = table === 'leads' ? 'lead_items' : 'project_items', key = table === 'leads' ? 'lead_id' : 'project_id';
  const pr = db.prepare(`SELECT margin, vat_on, discount_on, discount FROM ${table} WHERE id = ?`).get(id) || {};
  const margin = pr.margin ?? settings.margin;
  const vatRate = pr.vat_on === 0 ? 0 : settings.vat;
  const { cost, marked, retail } = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN source != 'price' THEN qty * price END), 0) AS cost,
      COALESCE(SUM(CASE WHEN source != 'price' THEN qty * price * COALESCE(margin, ?) END), 0) AS marked,
      COALESCE(SUM(CASE WHEN source = 'price' THEN qty * price END), 0) AS retail
    FROM ${items} WHERE ${key} = ?`).get(margin, id);
  const withMargin = marked + retail;
  const vat = withMargin * vatRate / 100;
  const gross = withMargin + vat;
  // Скидка не больше общей суммы: позиции могли удалить уже после того, как её ввели
  const discount = pr.discount_on ? Math.min(Number(pr.discount) || 0, gross) : 0;
  return { cost, retail, withMargin, vat, gross, discount, total: gross - discount };
}
const projectTotals = (id, settings) => calcTotals('projects', id, settings);
function nextProjectNumber() {
  const rows = db.prepare('SELECT number FROM projects').all();
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.number, 10) || 0), 0);
  return String(max + 1).padStart(4, '0');
}
function adminCount() {
  return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c;
}

// Мягкая защита от подбора пароля: после 10 неверных попыток подряд для одного логина с одного адреса —
// пауза 1 минута. Ошибки одного сотрудника не мешают входить другим.
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));
const LOGIN_LIMIT = 10, LOGIN_PAUSE = 60e3;
// Перебор разных логинов с одного адреса: после 30 неверных попыток — тоже пауза
const IP_LIMIT = 30;
const PASS_MAX = 200;   // слишком длинный пароль не проверяем — защита от нагрузки на сервер
const failedLogins = new Map();
setInterval(() => { const now = Date.now(); for (const [k, r] of failedLogins) if (now - r.last > LOGIN_PAUSE) failedLogins.delete(k); }, LOGIN_PAUSE).unref();
const loginPaused = (key, limit = LOGIN_LIMIT) => { const r = failedLogins.get(key); return r && r.count >= limit && Date.now() - r.last < LOGIN_PAUSE; };
function noteLoginFailure(key) {
  const r = failedLogins.get(key);
  if (!r || Date.now() - r.last > LOGIN_PAUSE) failedLogins.set(key, { count: 1, last: Date.now() });
  else { r.count++; r.last = Date.now(); }
}

// ---------- Маршруты API ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '(\\d+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

// Первый запуск: создание администратора, если пользователей ещё нет
route('GET', '/api/setup', () => ({ needed: db.prepare('SELECT COUNT(*) AS c FROM users').get().c === 0 }));
route('POST', '/api/setup', async (req, _p, res) => {
  if (db.prepare('SELECT COUNT(*) AS c FROM users').get().c > 0) throw new HttpError(403, 'setup_done');
  const b = await readBody(req);
  const first = str(b.first_name, 80), last = str(b.last_name, 80), login = str(b.login, 50), password = String(b.password || '');
  if (!first || !login) throw new HttpError(400, 'required');
  if (password.length < 6) throw new HttpError(400, 'short_password');
  const { lastInsertRowid } = db.prepare("INSERT INTO users (name, first_name, last_name, login, pass_hash, role, position) VALUES (?, ?, ?, ?, ?, 'admin', 'administrator')")
    .run(fullName(first, last), first, last, login, hashPassword(password));
  const token = createSession(Number(lastInsertRowid));
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400, req) });
});

route('POST', '/api/login', async (req, _p, res) => {
  const b = await readBody(req);
  const login = str(b.login, 50);
  const ip = clientIp(req), key = `${ip}|${login.toLowerCase()}`;
  // Общий лимит по адресу — только если адрес посетителя известен (иначе все сотрудники были бы «одним адресом»)
  const ipKey = ['local', '127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) ? `nolimit|${crypto.randomBytes(4).toString('hex')}` : `${ip}|*`;
  if (loginPaused(key) || loginPaused(ipKey, IP_LIMIT)) throw new HttpError(429, 'too_many');
  const password = String(b.password || '');
  if (password.length > PASS_MAX) { noteLoginFailure(key); noteLoginFailure(ipKey); throw new HttpError(401, 'bad_credentials'); }
  // Логин без учёта регистра: «admin» = «Admin»
  const user = db.prepare('SELECT * FROM users WHERE login = ? COLLATE NOCASE').get(login);
  // Для несуществующего логина тоже считаем хеш — по времени ответа нельзя узнать, есть ли такой сотрудник
  const passOk = checkPassword(password, user ? user.pass_hash : DUMMY_HASH);
  if (!user || !passOk) { noteLoginFailure(key); noteLoginFailure(ipKey); throw new HttpError(401, 'bad_credentials'); }
  if (!user.active) throw new HttpError(403, 'blocked');
  failedLogins.delete(key);
  const remember = b.remember !== false && b.remember !== 'off' && b.remember !== '0';
  const token = createSession(user.id, remember ? SESSION_DAYS : 1);
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token, remember ? SESSION_DAYS * 86400 : null, req) });
});
route('POST', '/api/logout', (req, _p, res) => {
  const token = parseCookies(req).lp_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0, req) });
});
const publicUser = (u) => ({ id: u.id, name: u.name, first_name: u.first_name, last_name: u.last_name, phone: u.phone, login: u.login,
  role: u.role, position: u.position, profile_done: u.profile_done, full: isFull(u), sections: sectionsOf(u), avatar: u.avatar || '' });
route('GET', '/api/me', (req) => {
  const u = requireUser(req);
  return { user: publicUser(u), settings: getSettings(), company: getCompany() };
});
// Свой профиль: имя, фамилия, телефон и смена пароля. Должность и доступ меняет только администратор.
route('PUT', '/api/profile', async (req) => {
  const u = requireUser(req);
  const b = await readBody(req);
  const first = str(b.first_name, 80), last = str(b.last_name, 80), phone = str(b.phone, 40);
  if (!first || !last || !phone) throw new HttpError(400, 'profile_required');
  if (String(phone).replace(/\D/g, '').length < 7) throw new HttpError(400, 'bad_phone');
  if (b.new_password) {
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(u.id);
    if (!checkPassword(String(b.current_password || ''), row.pass_hash)) throw new HttpError(400, 'bad_current_password');
    if (String(b.new_password).length < 6) throw new HttpError(400, 'short_password');
    if (String(b.new_password).length > PASS_MAX) throw new HttpError(400, 'long_password');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(b.new_password)), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(u.id, u.token);
  }
  db.prepare('UPDATE users SET first_name = ?, last_name = ?, name = ?, phone = ?, profile_done = 1 WHERE id = ?').run(first, last, fullName(first, last), phone, u.id);
  return { user: publicUser(currentUser(req)) };
});

// Материалы: смотреть могут все, менять — только администратор
const KINDS = ['material', 'service'];
function materialFrom(b) {
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'required');
  return { name, kind: KINDS.includes(b.kind) ? b.kind : 'material', unit: str(b.unit, 20) || 'шт', price: num(b.price), category: str(b.category, 80) };
}
route('GET', '/api/materials', (req) => {
  requireCatalog(req);
  return db.prepare('SELECT * FROM materials ORDER BY category COLLATE NOCASE, name COLLATE NOCASE').all();
});
route('POST', '/api/materials', async (req) => {
  requireAdmin(req);
  const m = materialFrom(await readBody(req));
  const { lastInsertRowid } = db.prepare('INSERT INTO materials (name, kind, unit, price, category) VALUES (?, ?, ?, ?, ?)').run(m.name, m.kind, m.unit, m.price, m.category);
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/materials/:id', async (req, p) => {
  requireAdmin(req);
  const m = materialFrom(await readBody(req));
  db.prepare('UPDATE materials SET name = ?, kind = ?, unit = ?, price = ?, category = ? WHERE id = ?').run(m.name, m.kind, m.unit, m.price, m.category, p.id);
  return { ok: true };
});
route('DELETE', '/api/materials/:id', (req, p) => {
  requireAdmin(req);
  db.prepare('DELETE FROM materials WHERE id = ?').run(p.id);
  return { ok: true };
});

// Проекты: все сотрудники видят и редактируют все проекты
route('GET', '/api/projects/next-number', (req) => { requireSection(req, 'projects'); return { number: nextProjectNumber() }; });
route('GET', '/api/projects', (req) => {
  requireSection(req, 'projects');
  const settings = getSettings();
  const rows = db.prepare(`
    SELECT p.id, p.number, p.name, p.client_name, p.stage, p.done_at, p.lead_id, u.name AS author,
      (SELECT COUNT(*) FROM project_items i WHERE i.project_id = p.id) AS items,
      (SELECT ph.id FROM project_photos ph WHERE ph.project_id = p.id AND ph.purpose = 'result' ORDER BY ph.id LIMIT 1) AS cover
    FROM projects p LEFT JOIN users u ON u.id = p.created_by
    ORDER BY p.id DESC`).all();
  return rows.map((r) => ({ ...r, stage: projectStageInfo(r).stage, total: projectTotals(r.id, settings).total }));
});
// Проект создаётся только из одобренной заявки (статус «Ждёт оплаты»): POST /api/leads/:id/convert
route('POST', '/api/projects', () => { throw new HttpError(403, 'project_from_lead_only'); });
// Менеджер по продажам открывает проект только своего заказа и только для просмотра (все изменения — requireSection('projects'))
route('GET', '/api/projects/:id', (req, p) => {
  const u = requireUser(req);
  const viewer = !canSection(u, 'projects');
  if (viewer && !(canSection(u, 'leads') && canProcessLeads(u))) throw new HttpError(403, 'forbidden');
  const project = db.prepare(`SELECT p.*, u.name AS author FROM projects p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ?`).get(p.id);
  if (!project) throw new HttpError(404, 'not_found');
  if (viewer && !project.lead_id) throw new HttpError(403, 'forbidden');
  if (project.lead_id) markSeenLeads(u, 'leads', [project.lead_id]);
  project.items = db.prepare('SELECT * FROM project_items WHERE project_id = ? ORDER BY id').all(p.id);
  project.photos = db.prepare('SELECT id, original_name, created_at, purpose, mime FROM project_photos WHERE project_id = ? ORDER BY id').all(p.id);
  project.receipts = project.lead_id ? receiptsOf(project.lead_id) : [];
  project.events = db.prepare(`SELECT e.*, u.name AS user_name FROM project_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.project_id = ? ORDER BY e.id DESC`).all(p.id);
  project.lead_offer = project.offer || '';
  const payRow = project.lead_id ? db.prepare('SELECT pay_method, pay_percent FROM leads WHERE id = ?').get(project.lead_id) : null;
  project.pay_method = payRow?.pay_method || '';
  project.pay_percent = payRow?.pay_percent ?? null;
  project.paid_full = project.lead_id ? paidInFull(project.lead_id) : true;
  if (project.margin == null) project.margin = getSettings().margin;
  project.total = projectTotals(project.id).total;
  const si = projectStageInfo(project);
  project.stage = si.stage;
  project.stage_path = si.path;
  project.need_photo = needInstallPhoto(project.lead_id);
  // Дизайн и производство из заказа: дизайн для КП, готовый дизайн, готовая печать / резка
  if (project.lead_id) {
    const l = db.prepare(`SELECT l.design_status, l.design_target, l.design_targets, l.design_comment_cut, l.prod_status, l.design_comment, l.design_done_at, l.prod_done_at,
      d.name AS designer_name, w.name AS worker_name FROM leads l LEFT JOIN users d ON d.id = l.designer_id
      LEFT JOIN users w ON w.id = l.prod_user_id WHERE l.id = ?`).get(project.lead_id);
    if (l) project.lead_design = { ...l, design_targets: targetsOf(l), ...designFilesOf(project.lead_id),
      confirmed: confirmedPhotos(project.lead_id) };
  }
  return project;
});
route('PUT', '/api/projects/:id', async (req, p) => {
  requireSection(req, 'projects');
  const b = await readBody(req);
  const cur = db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id);
  if (!cur) throw new HttpError(404, 'not_found');
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const next = { ...cur };
  if (has('name')) next.name = str(b.name);
  if (has('number')) next.number = str(b.number, 30);
  if (!next.name || !next.number) throw new HttpError(400, 'required');
  // Маржа и НДС проекта берутся из заявки и не меняются
  for (const k of ['client_name', 'client_phone', 'client_telegram', 'location']) if (has(k)) next[k] = str(b[k], 300);
  if (has('notes')) next.notes = str(b.notes, 5000);
  // КП проекта — копия КП заявки на момент создания проекта, в проекте не меняется
  for (const k of ['lat', 'lng']) if (has(k)) {
    if (b[k] === null || b[k] === '') next[k] = null;
    else { const v = Number(b[k]); if (!Number.isFinite(v) || Math.abs(v) > 180) throw new HttpError(400, 'bad_number'); next[k] = v; }
  }
  if (db.prepare('SELECT 1 FROM projects WHERE number = ? AND id != ?').get(next.number, p.id)) throw new HttpError(409, 'number_taken');
  db.prepare(`UPDATE projects SET name = ?, number = ?, margin = ?, vat_on = ?, client_name = ?, client_phone = ?, client_telegram = ?,
    location = ?, lat = ?, lng = ?, notes = ?, offer = ? WHERE id = ?`).run(next.name, next.number, next.margin, next.vat_on, next.client_name,
    next.client_phone, next.client_telegram, next.location, next.lat, next.lng, next.notes, next.offer, p.id);
  return { ok: true };
});
// ---------- Этапы работы ----------
// Этап, дизайн и фото результата меняют руководство, менеджер по продажам и производство
const canProduce = (u) => isFull(u) || ['sales', 'supply', 'worker'].includes(u.position);
function productionProject(req, id) {
  const u = requireSection(req, 'projects');
  if (!canProduce(u)) throw new HttpError(403, 'forbidden');
  const pr = db.prepare('SELECT id, stage FROM projects WHERE id = ?').get(id);
  if (!pr) throw new HttpError(404, 'not_found');
  return { u, pr };
}
route('PUT', '/api/projects/:id/stage', (req, p) => {
  productionProject(req, p.id);
  // Этап считается сам (projectStageInfo) — вручную не меняется
  throw new HttpError(409, 'stage_auto');
});
// Завершить можно только с фото монтажа (если установка нужна)
const needInstallPhoto = (leadId) => !leadId || db.prepare('SELECT install FROM leads WHERE id = ?').get(leadId)?.install === 1;
route('POST', '/api/projects/:id/complete', (req, p) => {
  const { u, pr } = productionProject(req, p.id);
  if (pr.stage === 'done') throw new HttpError(409, 'project_done');
  const leadId = db.prepare('SELECT lead_id FROM projects WHERE id = ?').get(p.id).lead_id;
  if (leadId && !paidInFull(leadId)) throw new HttpError(409, 'final_payment_required');
  if (projectStageInfo({ stage: pr.stage, lead_id: leadId }).stage !== 'install') throw new HttpError(409, 'install_not_ready');
  if (needInstallPhoto(leadId) && !hasInstallPhotos(p.id)) throw new HttpError(409, 'result_photo_required');
  db.prepare("UPDATE projects SET stage = 'done', done_at = datetime('now') WHERE id = ?").run(p.id);
  projectEvent(p.id, u.id, 'done');
  return { ok: true };
});
// Вернуть готовый проект в работу — только руководство
route('POST', '/api/projects/:id/reopen', (req, p) => {
  const u = requireAdmin(req);
  const pr = db.prepare('SELECT stage FROM projects WHERE id = ?').get(p.id);
  if (!pr) throw new HttpError(404, 'not_found');
  if (pr.stage !== 'done') return { ok: true };
  db.prepare("UPDATE projects SET stage = 'install', done_at = '' WHERE id = ?").run(p.id);
  projectEvent(p.id, u.id, 'reopen');
  return { ok: true };
});

route('DELETE', '/api/projects/:id', (req, p) => {
  requireAdmin(req);
  const files = db.prepare('SELECT file FROM project_photos WHERE project_id = ?').all(p.id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
  for (const f of files) fs.rm(path.join(UPLOADS, f.file), { force: true }, () => {});
  return { ok: true };
});

// Фото проекта: загрузка отдельным запросом с типом image/*, до 15 МБ
const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif' };
// Дизайн проекта (макет): картинка или PDF. Остальные назначения — только картинки.
// CorelDRAW (.cdr): клиент присылает тип application/x-coreldraw, файл проверяется по содержимому
const CDR_MIME = 'application/x-coreldraw';
// Adobe Illustrator (.ai): тип application/postscript; новые файлы внутри — PDF, старые — PostScript
const AI_MIME = 'application/postscript';
const isAi = (buf) => ['%PDF-', '%!PS-'].includes(buf.subarray(0, 5).toString('latin1'));
const DESIGN_TYPES = { ...PHOTO_TYPES, 'application/pdf': '.pdf', [CDR_MIME]: '.cdr', [AI_MIME]: '.ai' };
// Файл, который браузер не показывает (CorelDRAW, Illustrator), — только скачивание под исходным именем
const DOWNLOAD_EXT = { [CDR_MIME]: '.cdr', [AI_MIME]: '.ai' };
// Настоящий CDR: старые версии — контейнер RIFF с меткой CDR, новые (X4 и выше) — ZIP-архив
const isCdr = (buf) => (buf.subarray(0, 4).toString('latin1') === 'RIFF' && /^cdr/i.test(buf.subarray(8, 11).toString('latin1')))
  || buf.subarray(0, 4).toString('latin1') === 'PK\x03\x04';
// Файлы дизайна — без ограничения размера: пишутся сразу на диск (в памяти сервера не собираются).
// Большой файл браузер присылает частями (POST /api/upload-part), затем обычный запрос с заголовком X-Upload-Id
// забирает собранный файл. Так загрузку не обрывают ограничения хостинга на размер и время одного запроса.
const PART_RE = /^tmp-\d+-[a-f0-9]{32}\.part$/;
const diskError = (err) => (['ENOSPC', 'EDQUOT'].includes(err && err.code) ? new HttpError(507, 'disk_full') : err);
const dropFile = (file) => { try { fs.rmSync(file, { force: true }); } catch {} };
const partPath = (u, id) => {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new HttpError(400, 'bad_file');
  return path.join(UPLOADS, `tmp-${u.id}-${id}.part`);
};
const writeStream = async (req, file, opts) => {
  try { await pipeline(req, fs.createWriteStream(file, opts)); } catch (err) { throw diskError(err); }
};
route('POST', '/api/upload-part', async (req) => {
  const u = requireUser(req);
  if (!canProcessLeads(u) && !canDesign(u)) throw new HttpError(403, 'forbidden');
  const q = new URL(req.url, 'http://x').searchParams;
  const offset = Number(q.get('offset'));
  if (!Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'bad_file');
  const id = q.get('id') || crypto.randomBytes(16).toString('hex');
  const file = partPath(u, id);
  if (q.get('id')) {
    // Повтор той же части после обрыва связи пишется на то же место
    if (!fs.existsSync(file) || offset > fs.statSync(file).size) throw new HttpError(409, 'upload_lost');
  } else if (offset) throw new HttpError(400, 'bad_file');
  try { await writeStream(req, file, offset ? { flags: 'r+', start: offset } : {}); } catch (err) {
    if (err instanceof HttpError) dropFile(file);   // места нет — сразу освобождаем
    throw err;
  }
  return { id };
});
// Принять файл дизайна: { path, size, head } — временный файл, дальше его забирает keepUpload
async function receiveFile(req, u) {
  const id = String(req.headers['x-upload-id'] || '');
  const file = partPath(u, id || crypto.randomBytes(16).toString('hex'));
  try {
    if (id) {
      if (!fs.existsSync(file)) throw new HttpError(409, 'upload_lost');
      if (fs.statSync(file).size !== Number(req.headers['x-upload-size'])) throw new HttpError(409, 'upload_lost');
    } else await writeStream(req, file);
    const { size } = fs.statSync(file);
    if (!size) throw new HttpError(400, 'bad_file');
    const head = Buffer.alloc(16), fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    return { path: file, size, head };
  } catch (err) { dropFile(file); throw err; }
}
const keepUpload = (up, name) => fs.renameSync(up.path, path.join(UPLOADS, name));
// Недогруженные файлы старше суток удаляются
const cleanParts = () => {
  try {
    for (const f of fs.readdirSync(UPLOADS)) {
      const full = path.join(UPLOADS, f);
      if (PART_RE.test(f) && Date.now() - fs.statSync(full).mtimeMs > 864e5) dropFile(full);
    }
  } catch (err) { console.error('parts:', err.message); }
};
route('POST', '/api/projects/:id/photos', async (req, p) => {
  const u = requireSection(req, 'projects');
  const pr = db.prepare('SELECT stage FROM projects WHERE id = ?').get(p.id);
  if (!pr) throw new HttpError(404, 'not_found');
  const purpose = ['offer', 'result', 'design'].includes(req.headers['x-photo-purpose']) ? req.headers['x-photo-purpose'] : 'project';
  // В завершённый проект дизайн и результат может добавлять только руководство
  if ((purpose === 'design' || purpose === 'result') && pr.stage === 'done' && !isFull(u)) throw new HttpError(409, 'project_done');
  if (purpose === 'result' && pr.stage !== 'done'
    && projectStageInfo({ stage: pr.stage, lead_id: db.prepare('SELECT lead_id FROM projects WHERE id = ?').get(p.id).lead_id }).stage !== 'install') throw new HttpError(409, 'install_not_ready');
  let mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (purpose === 'design' && /\.ai$/i.test(uploadName(req))) mime = AI_MIME;
  const ext = (purpose === 'design' ? DESIGN_TYPES : PHOTO_TYPES)[mime];
  if (!ext) throw new HttpError(415, purpose === 'design' ? 'bad_design' : 'bad_image');
  const fileName = `p${p.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  if (purpose === 'design') {
    const up = await receiveFile(req, u);
    try {
      checkDesignHead(mime, up.head);
      if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(p.id)) throw new HttpError(404, 'not_found');
      keepUpload(up, fileName);
    } catch (err) { dropFile(up.path); throw err; }
  } else fs.writeFileSync(path.join(UPLOADS, fileName), await readUpload(req, 15 * 1024 * 1024));
  let original = '';
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch {}
  if (purpose === 'design') projectEvent(p.id, u.id, 'design', original.slice(0, 200));
  const { lastInsertRowid } = db.prepare('INSERT INTO project_photos (project_id, file, mime, original_name, uploaded_by, purpose) VALUES (?, ?, ?, ?, ?, ?)')
    .run(p.id, fileName, mime, original.slice(0, 200), u.id, purpose);
  return { id: Number(lastInsertRowid) };
});
// Фото профиля: загрузить / показать / удалить
const removeAvatarFile = (file) => { if (file) fs.rmSync(path.join(UPLOADS, path.basename(file)), { force: true }); };
route('POST', '/api/profile/avatar', async (req) => {
  const u = requireUser(req);
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[mime];
  if (!ext) throw new HttpError(415, 'bad_image');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 3 * 1024 * 1024) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(400, 'bad_image');
  const file = `u${u.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), Buffer.concat(chunks));
  removeAvatarFile(db.prepare('SELECT avatar FROM users WHERE id = ?').get(u.id).avatar);
  db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(file, u.id);
  return { user: publicUser(currentUser(req)) };
});
route('DELETE', '/api/profile/avatar', (req) => {
  const u = requireUser(req);
  removeAvatarFile(db.prepare('SELECT avatar FROM users WHERE id = ?').get(u.id).avatar);
  db.prepare("UPDATE users SET avatar = '' WHERE id = ?").run(u.id);
  return { user: publicUser(currentUser(req)) };
});
route('GET', '/api/users/:id/avatar', (req, p, res) => {
  requireUser(req);
  const row = db.prepare('SELECT avatar FROM users WHERE id = ?').get(p.id);
  const full = row && row.avatar && path.join(UPLOADS, path.basename(row.avatar));
  if (!full || !fs.existsSync(full)) throw new HttpError(404, 'not_found');
  const type = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' }[path.extname(full)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  pipeFile(full, res);
});
route('GET', '/api/photos/:id', (req, p, res) => {
  const u = requireUser(req);
  const ph = db.prepare('SELECT * FROM project_photos WHERE id = ?').get(p.id);
  if (!canSection(u, 'projects')) {
    const pr = ph && db.prepare('SELECT stage FROM projects WHERE id = ?').get(ph.project_id);
    if (!(canSection(u, 'leads') && canProcessLeads(u) && ph && pr)) throw new HttpError(403, 'forbidden');
    const pl = db.prepare('SELECT manager_id FROM leads WHERE project_id = ?').get(ph.project_id);
    if (!pl || !ownLead(u, pl)) throw new HttpError(403, 'forbidden');
  }
  if (!ph) throw new HttpError(404, 'not_found');
  const full = path.join(UPLOADS, ph.file);
  if (!fs.existsSync(full)) throw new HttpError(404, 'not_found');
  // PDF открывается в «песочнице»: даже если в файле есть скрипты, они не выполнятся
  res.writeHead(200, { 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    ...(ph.mime === 'application/pdf' ? { 'Content-Disposition': 'inline', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" } : {}),
    // CorelDRAW браузер не показывает — файл скачивается под исходным именем
    ...(DOWNLOAD_EXT[ph.mime] ? (() => { const e = DOWNLOAD_EXT[ph.mime]; return { 'Content-Type': 'application/octet-stream', 'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': `attachment; filename="design-${ph.id}${e}"; filename*=UTF-8''${encodeURIComponent((ph.original_name || `design-${ph.id}`).replace(/\.(cdr|ai)$/i, '') + e)}` }; })() : {}) });
  pipeFile(full, res);
});
route('DELETE', '/api/photos/:id', (req, p) => {
  const u = requireSection(req, 'projects');
  const ph = db.prepare('SELECT * FROM project_photos WHERE id = ?').get(p.id);
  if (!ph) throw new HttpError(404, 'not_found');
  if (ph.purpose === 'result' || ph.purpose === 'design') {
    if (ph.purpose === 'result' && !canProduce(u)) throw new HttpError(403, 'forbidden');
    const pr = db.prepare('SELECT stage FROM projects WHERE id = ?').get(ph.project_id);
    if (pr && pr.stage === 'done' && !isFull(u)) throw new HttpError(409, 'project_done');
  }
  if (ph.purpose === 'design') projectEvent(ph.project_id, u.id, 'design_del', ph.original_name);
  db.prepare('DELETE FROM project_photos WHERE id = ?').run(p.id);
  fs.rm(path.join(UPLOADS, ph.file), { force: true }, () => {});
  return { ok: true };
});

// Позиции калькуляции
// Позиция из базы материалов, из прайс-листа или вручную — общая для проекта и заявки
function itemFrom(b) {
  let item;
  if (b.material_id) {
    const m = db.prepare('SELECT * FROM materials WHERE id = ?').get(Number(b.material_id));
    if (!m) throw new HttpError(404, 'not_found');
    item = { source: 'base', material_id: m.id, price_id: null, name: m.name, unit: m.unit, price: m.price };
  } else if (b.price_id) {
    const pr = db.prepare('SELECT * FROM price_list WHERE id = ?').get(Number(b.price_id));
    if (!pr) throw new HttpError(404, 'not_found');
    const name = [pr.name, pr.size && `(${pr.size})`].filter(Boolean).join(' ');
    item = { source: 'price', material_id: null, price_id: pr.id, name, unit: pr.unit, price: pr.price };
  } else {
    const name = str(b.name);
    if (!name) throw new HttpError(400, 'required');
    item = { source: 'manual', material_id: null, price_id: null, name, unit: str(b.unit, 20) || 'шт', price: num(b.price) };
  }
  item.qty = num(b.qty ?? 1);
  return Object.assign(item, sqmSize(b, item.unit, item.qty));
}
// Цена позиции из базы и прайс-листа в калькуляции не меняется. Исключение — позиция прайс-листа без цены («по запросу»)
function priceOpen(it) {
  if (it.source === 'manual') return true;
  const x = it.source === 'price' ? db.prepare('SELECT price FROM price_list WHERE id = ?').get(it.price_id) : db.prepare('SELECT price FROM materials WHERE id = ?').get(it.material_id);
  return !!x && !(x.price > 0);
}
// м²: ширина × высота × штуки = количество. Заполнено не всё — количество остаётся введённым вручную
const isSqm = (u) => /^(м²|m²|м2|m2)$/i.test(String(u || '').trim());
function sqmSize(b, unit, qty) {
  const out = { size_w: null, size_h: null, pcs: null, qty };
  if (!isSqm(unit)) return out;
  for (const k of ['size_w', 'size_h', 'pcs']) {
    if (b[k] === '' || b[k] == null) continue;
    const v = Math.round(num(b[k]) * 10000) / 10000;
    if (!(v > 0 && v <= (k === 'pcs' ? 100000 : 1000)) || (k === 'pcs' && !Number.isInteger(v))) throw new HttpError(400, 'bad_number');
    out[k] = v;
  }
  if (out.size_w && out.size_h && out.pcs) out.qty = Math.round(out.size_w * out.size_h * out.pcs * 10000) / 10000;
  return out;
}
const calcLocked = () => { throw new HttpError(409, 'calc_locked'); };
route('POST', '/api/projects/:id/items', async (req, p) => {
  requireSection(req, 'projects'); calcLocked();
  requireSection(req, 'projects');
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(p.id)) throw new HttpError(404, 'not_found');
  const item = itemFrom(await readBody(req));
  const { lastInsertRowid } = db.prepare('INSERT INTO project_items (project_id, material_id, price_id, source, name, unit, qty, price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.id, item.material_id, item.price_id, item.source, item.name, item.unit, item.qty, item.price);
  return { id: Number(lastInsertRowid) };
});
function itemMargin(b, current) {
  if (!Object.prototype.hasOwnProperty.call(b, 'margin')) return current;
  if (b.margin === null || b.margin === '') return null;
  const m = num(b.margin);
  if (m <= 0 || m > 100) throw new HttpError(400, 'bad_number');
  return m;
}
route('PUT', '/api/items/:id', async (req, p) => {
  requireSection(req, 'projects'); calcLocked();
  requireSection(req, 'projects');
  const b = await readBody(req);
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'required');
  const cur = db.prepare('SELECT margin FROM project_items WHERE id = ?').get(p.id);
  if (!cur) throw new HttpError(404, 'not_found');
  const margin = itemMargin(b, cur.margin);
  db.prepare('UPDATE project_items SET name = ?, unit = ?, qty = ?, price = ?, margin = ? WHERE id = ?')
    .run(name, str(b.unit, 20) || 'шт', num(b.qty), num(b.price), margin, p.id);
  return { ok: true };
});
route('POST', '/api/projects/:id/reset-margins', (req, p) => {
  requireSection(req, 'projects'); calcLocked();
  requireSection(req, 'projects');
  db.prepare('UPDATE project_items SET margin = NULL WHERE project_id = ?').run(p.id);
  return { ok: true };
});
route('DELETE', '/api/items/:id', (req, p) => {
  requireSection(req, 'projects'); calcLocked();
  requireSection(req, 'projects');
  db.prepare('DELETE FROM project_items WHERE id = ?').run(p.id);
  return { ok: true };
});

// ---------- Заявки ----------
// Статусы: new — новая (от call-центра), in_work — менеджер работает, agreed — клиент согласен, ждём оплату,
// won — оплата получена, создан проект, lost — отказ (с причиной и обязательным комментарием).
const LEAD_STATUSES = ['new', 'in_work', 'agreed', 'won', 'lost'];
// Откуда клиент: для новых заказов — LEAD_CHOICES; старые значения (звонок, сайт и т. д.) остаются у прежних заказов
const LEAD_CHOICES = ['call', 'telegram', 'whatsapp', 'email', 'office', 'referral'];
const LEAD_SOURCES = [...LEAD_CHOICES, 'instagram', 'site', 'other'];
const LOST_REASONS = ['expensive', 'competitor', 'timing', 'not_actual', 'no_answer', 'other'];
const LOST_CHOICES = ['expensive', 'competitor', 'timing', 'other'];
// Обрабатывать заявки могут менеджеры по продажам и администраторы
const canProcessLeads = (u) => isFull(u) || u.position === 'sales';
const phoneKey = (v) => String(v || '').replace(/\D/g, '').slice(-9);
const leadEvent = (leadId, userId, kind, text = '') => {
  db.prepare('INSERT INTO lead_events (lead_id, user_id, kind, text) VALUES (?, ?, ?, ?)').run(leadId, userId, kind, String(text).slice(0, 2000));
  db.prepare("UPDATE leads SET updated_at = datetime('now') WHERE id = ?").run(leadId);
};
// Менеджер по продажам (не руководство) видит и меняет только свои заказы (и ещё не назначенные — их можно взять себе)
const salesOnlyOwn = (u) => !!u && !isFull(u) && u.position === 'sales';
const ownLead = (u, l) => !salesOnlyOwn(u) || l.manager_id == null || Number(l.manager_id) === Number(u.id);
// К какому заказу относится запрос по адресу (заказ, позиция калькуляции, фото, чек, запись, файл дизайна, шаблон)
function leadIdOfPath(pathname) {
  const m = pathname.match(/^\/api\/(leads|templates|lead-items|lead-photos|receipts|lead-notes|design-files|projects)\/(\d+)(?:\/|$)/);
  if (!m) return null;
  const id = Number(m[2]);
  const table = { 'lead-items': 'lead_items', 'lead-photos': 'lead_photos', receipts: 'lead_receipts', 'lead-notes': 'lead_notes', 'design-files': 'lead_design_files', projects: 'projects' }[m[1]];
  if (!table) return id;
  const r = db.prepare(`SELECT lead_id FROM ${table} WHERE id = ?`).get(id);
  return r ? r.lead_id : null;
}
const getLead = (id) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!lead) throw new HttpError(404, 'not_found');
  return lead;
};
// Назначить заявку можно только менеджеру по продажам (уже назначенный ранее — остаётся как был)
function managerIdFrom(v, current = null) {
  if (v === undefined || v === null || v === '' || Number(v) === 0) return null;
  if (current != null && Number(v) === current) return current;
  const m = db.prepare("SELECT id FROM users WHERE id = ? AND active = 1 AND position = 'sales'").get(Number(v));
  if (!m) throw new HttpError(400, 'bad_manager');
  return m.id;
}
const LEAD_LIST_SQL = `
  SELECT l.*, m.name AS manager_name, m.first_name AS manager_first, m.last_name AS manager_last, m.phone AS manager_phone, c.name AS creator_name, c.position AS creator_position, p.number AS project_number, p.stage AS project_stage, p.done_at AS project_done_at
  FROM leads l
  LEFT JOIN users m ON m.id = l.manager_id
  LEFT JOIN users c ON c.id = l.created_by
  LEFT JOIN projects p ON p.id = l.project_id`;

route('GET', '/api/leads', (req) => {
  const u = requireSection(req, 'leads');
  const settings = getSettings();
  const list = db.prepare(`${LEAD_LIST_SQL} ORDER BY l.id DESC`).all().filter((l) => ownLead(u, l));
  const hot = unseenLeads(u, 'leads'), hotTab = unseenLeads(u, 'leads', true);
  if (!canProcessLeads(u)) {
    // Оператор видит только общие данные заявки: без суммы, деталей, КП и оплаты
    return list.map((l) => ({ id: l.id, created_at: l.created_at, client_name: l.client_name, company: l.company, client_type: l.client_type, phone: l.phone, service: l.service,
      source: l.source, status: l.status, manager_id: l.manager_id, manager_name: l.manager_name, created_by: l.created_by, limited: true, unseen: hot.get(l.id) || 0, unseen_tab: hotTab.has(l.id), ...workStageOf(l) }));
  }
  // Сам документ КП в списке не нужен (он большой) — только число картинок
  return list.map(({ offer, ...l }) => ({ ...l, total: calcTotals('leads', l.id, settings).total, paid_full: l.status === 'won' && paidInFull(l.id), kp_images: kpImages(offer), unseen: hot.get(l.id) || 0, unseen_tab: hotTab.has(l.id), ...withInstallPhotos(l) }));
});
// Состояние производства у всех получателей заказа: основной (leads.prod_status) и дополнительные (lead_prod)
function prodStates(l) {
  if (!l || !l.prod_status) return [];
  const main = { kind: l.design_target === 'cutter' ? 'cutter' : 'printer', status: l.prod_status };
  const extra = db.prepare("SELECT kind, status FROM lead_prod WHERE lead_id = ? AND status <> '' AND kind <> ?").all(l.id, main.kind);
  return [main, ...extra];
}
const prodAllDone = (l) => prodStates(l).every((x) => x.status === 'done');
const stageOfKind = (kind) => (kind === 'cutter' ? 'cut' : 'print');
// На каком этапе заказ после отправки в работу: дизайн → печать / резка → монтаж → завершён (проект готов)
function workStageOf(l) {
  const r = currentStage(l);
  return { ...r, stages: stagesOf(l, r) };
}
// Текущий этап заказа
function currentStage(l) {
  if (l.status === 'lost') return { work_stage: '', work_sub: '' };
  if (l.project_stage === 'done') return { work_stage: 'done', work_sub: l.project_done_at || '' };
  if (['new', 'kp', 'final'].includes(l.design_status)) return { work_stage: 'design', work_sub: l.design_status };
  // Печать и резка: пока хоть один получатель (печатник / фрезеровщик) не нажал «Готово» — заказ на его этапе
  const st = prodStates(l), busy = st.find((x) => x.status !== 'done');
  if (busy) return { work_stage: busy.kind === 'cutter' ? 'cut' : 'print', work_sub: busy.status };
  // Печать / резка готова, а проекта ещё нет (ждёт оплату) — заказ остаётся в своей вкладке со статусом «Готово»
  if (st.length && !l.project_id) return { work_stage: st[0].kind === 'cutter' ? 'cut' : 'print', work_sub: 'done' };
  if (l.project_id && l.project_stage != null) {
    const paid = paidInFull(l.id);
    // Установка не нужна: на монтаж заказ не идёт — остаётся во вкладке печати / резки, пока не оплачен полностью
    // (оплаченный завершается сам — autoFinish; на монтаже он только если руководство вернуло его в работу)
    if (l.install !== 1 && !paid) return st.length ? { work_stage: stageOfKind(st[0].kind), work_sub: 'payment' } : l.design_status === 'done' ? { work_stage: 'design', work_sub: 'payment' } : { work_stage: '', work_sub: '' };
    return { work_stage: 'install', work_sub: paid ? 'install' : 'payment' };
  }
  return { work_stage: '', work_sub: '' };
}
// Все этапы, через которые заказ уже прошёл или проходит: заказ остаётся в каждой такой вкладке,
// пройденный этап — done («Готово»); печать и резка могут идти одновременно
function stagesOf(l, cur) {
  const st = {};
  if (l.status === 'lost') return st;
  if (l.design_status) st.design = l.design_status;
  for (const x of prodStates(l)) st[stageOfKind(x.kind)] = x.status;
  if (cur.work_stage === 'install') st.install = cur.work_sub;
  if (cur.work_stage === 'done') { if (l.install === 1 || hasInstallPhotos(l.project_id)) st.install = 'done'; st.finished = cur.work_sub || 'done'; }
  return st;
}
// Этап заказа + фото монтажа, если заказ на монтаже
function withInstallPhotos(l) {
  const ws = workStageOf(l);
  return { ...ws, install_photos: ws.stages.install && l.project_id
    ? db.prepare("SELECT id FROM project_photos WHERE project_id = ? AND purpose = 'result' ORDER BY id").all(l.project_id).map((r) => r.id) : [] };
}
// Сколько картинок в КП заказа
function kpImages(offer) {
  try { const o = offer ? JSON.parse(offer) : null; return Array.isArray(o && o.images) ? o.images.filter((im) => im && !im.hidden && Number(im.photo_id) > 0).length : 0; } catch { return 0; }
}
// Число новых заявок для значка в меню: свои и ещё не назначенные
// Красные значки: заявки и проекты, появившиеся после последнего посещения раздела.
// Открыл раздел — значок гаснет (POST /api/seen); пришло новое — загорается снова.
route('GET', '/api/leads/counts', (req) => {
  const u = requireUser(req);
  const seen = db.prepare('SELECT seen_lead_id, seen_project_id, seen_done_at, seen_design_id, seen_work_id, seen_cut_id FROM users WHERE id = ?').get(u.id);
  // Заявки: руководству — все новые, менеджеру — переданные ему или ещё не назначенные
  const n = !canProcessLeads(u) ? 0 : isFull(u)
    ? db.prepare('SELECT COUNT(*) AS c FROM leads WHERE id > ?').get(seen.seen_lead_id).c
    : db.prepare('SELECT COUNT(*) AS c FROM leads WHERE id > ? AND (manager_id IS NULL OR manager_id = ?)').get(seen.seen_lead_id, u.id).c;
  const projects = canSection(u, 'projects') ? db.prepare('SELECT COUNT(*) AS c FROM projects WHERE id > ?').get(seen.seen_project_id).c : 0;
  // Готовые проекты, завершённые после последнего посещения раздела «Готовые проекты»
  const done = canSection(u, 'projects') ? db.prepare("SELECT COUNT(*) AS c FROM projects WHERE stage = 'done' AND done_at > ?").get(seen.seen_done_at).c : 0;
  // Дизайн-заказы: новые, отправленные после последнего посещения раздела
  const design = canSection(u, 'design') ? db.prepare("SELECT COUNT(*) AS c FROM leads WHERE design_status = 'new' AND id > ?").get(seen.seen_design_id).c : 0;
  const prodNew = (kind, seenId) => (workKinds(u).includes(kind)
    ? db.prepare(`SELECT COUNT(*) AS c FROM leads l WHERE l.prod_status = 'new' AND ${WORK_OF_KIND} AND l.id > ?`).get(kind, kind, seenId).c : 0);
  return { new: unseenLeads(u, 'leads', true).size, projects, done, design: unseenLeads(u, 'design', true).size, print: unseenLeads(u, 'print', true).size, cut: unseenLeads(u, 'cut', true).size,
    calls: canSection(u, 'calls') ? db.prepare("SELECT COUNT(*) AS c FROM calls WHERE id > (SELECT seen_call_id FROM users WHERE id = ?2) AND (?1 = '' OR line_key = ?1)").get(callLine(), u.id).c : 0 };
});
// ---------- Новое для сотрудника (красные значки) ----------
// Какие события важны в разделе: менеджеру — всё по его заказам, дизайнеру — отправка, дополнения, подтверждение КП и оплата,
// печатнику / фрезеровщику — пришедший файл и дополнительные файлы для него
const ACT_SQL = {
  leads: '1 = 1',
  design: "(e.kind IN ('design_sent', 'note_design', 'kp_confirmed', 'details_edited', 'receipt', 'receipt_final', 'cash', 'cash_final', 'lost') OR (e.kind = 'note_file' AND e.text = 'design'))",
  print: "((e.kind = 'design' AND e.text = 'done') OR (e.kind IN ('note_prod', 'note_prod_m', 'prod_edited', 'note_file') AND e.text = 'printer') OR e.kind = 'lost')",
  cut: "((e.kind = 'design' AND e.text = 'done') OR (e.kind IN ('note_prod', 'note_prod_m', 'prod_edited', 'note_file') AND e.text = 'cutter') OR e.kind = 'lost')",
};
// Из какого раздела пришло событие: своё действие в том же разделе — не новое, а в другом разделе — новое
// (один человек может работать и менеджером, и дизайнером — например, руководство)
const ORIGIN_SQL = `CASE WHEN e.kind IN ('design', 'design_kp_sent', 'design_meta', 'design_final', 'design_kp', 'note_prod') OR (e.kind = 'note_file' AND e.text IN ('printer', 'cutter')) THEN 'design'
  WHEN e.kind = 'prod' THEN 'work' WHEN e.kind = 'created' THEN 'new' ELSE 'leads' END`;
// Какие заказы раздел показывает сотруднику: [условие, параметры] или null — раздела нет
function actScope(u, section) {
  if (section === 'leads') {
    if (!canSection(u, 'leads')) return null;
    if (isFull(u)) return ['1 = 1', []];
    // Call-центр — заказы, которые он создал; менеджер — свои и ещё не принятые
    return canProcessLeads(u) ? ['(l.manager_id IS NULL OR l.manager_id = ?)', [u.id]] : ['l.created_by = ?', [u.id]];
  }
  if (section === 'design') return canSection(u, 'design') ? ["l.design_status <> ''", []] : null;
  const kind = section === 'print' ? 'printer' : section === 'cut' ? 'cutter' : '';
  return kind && workKinds(u).includes(kind) ? [`l.prod_status <> '' AND ${WORK_OF_KIND}`, [kind, kind]] : null;
}
// Заказы, где после последнего просмотра сотрудником были события от других
// listToo = false — для цифры у заказа (гаснет, когда открыли сам заказ);
// listToo = true — для значков меню и вкладок (гаснут и когда открыли вкладку со списком)
function unseenLeads(u, section, listToo = false) {
  const sc = actScope(u, section);
  if (!sc) return new Map();
  const since = (db.prepare('SELECT seen_since FROM users WHERE id = ?').get(u.id) || {}).seen_since || '';
  const seen = `COALESCE((SELECT MAX(s.seen_at) FROM lead_seen s WHERE s.user_id = ? AND s.lead_id = e.lead_id AND s.section IN (?, ?)), '')`;
  const rows = db.prepare(`SELECT e.lead_id, SUM(e.created_at > ${seen}) AS n FROM lead_events e JOIN leads l ON l.id = e.lead_id
    WHERE (e.user_id IS NULL OR e.user_id <> ? OR ${ORIGIN_SQL} <> ?) AND ${ACT_SQL[section]} AND e.created_at > ? AND ${sc[0]}
    GROUP BY e.lead_id HAVING n > 0`).all(u.id, section, listToo ? section + ':list' : section, u.id, ['print', 'cut'].includes(section) ? 'work' : section, since, ...sc[1]);
  // заказ → сколько новых событий (красная цифра у заказа)
  return new Map(rows.map((r) => [r.lead_id, Number(r.n)]));
}
function markSeenLeads(u, section, ids) {
  const st = db.prepare("INSERT INTO lead_seen (user_id, section, lead_id, seen_at) VALUES (?, ?, ?, datetime('now')) ON CONFLICT(user_id, section, lead_id) DO UPDATE SET seen_at = excluded.seen_at");
  const exists = db.prepare('SELECT 1 FROM leads WHERE id = ?');
  for (const id of ids) if (exists.get(id)) st.run(u.id, section, id);
}
// Открыл вкладку списка — её заказы просмотрены
route('POST', '/api/seen-leads', async (req) => {
  const u = requireUser(req);
  const b = await readBody(req);
  if (!Object.hasOwn(ACT_SQL, b.section) || !actScope(u, b.section)) throw new HttpError(403, 'forbidden');
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 1000);
  markSeenLeads(u, b.section + ':list', ids);
  // Заказы, которые сотрудник из списка открыть не может, — просмотрены целиком
  const rows = (Array.isArray(b.rows) ? b.rows : []).map(Number).filter((x) => ids.includes(x));
  if (rows.length) markSeenLeads(u, b.section, rows);
  return { ok: true };
});
route('POST', '/api/seen', async (req) => {
  const u = requireUser(req);
  const { section, id } = await readBody(req);
  if (section === 'calls' && canSection(u, 'calls')) {
    // id — последний звонок на момент загрузки списка: пришедший после него останется новым
    db.prepare('UPDATE users SET seen_call_id = MAX(seen_call_id, MIN(?, (SELECT COALESCE(MAX(id), 0) FROM calls))) WHERE id = ?').run(Math.max(0, Math.floor(Number(id)) || 0), u.id);
  } else if (section === 'leads' && canSection(u, 'leads')) {
    db.prepare('UPDATE users SET seen_lead_id = (SELECT COALESCE(MAX(id), 0) FROM leads) WHERE id = ?').run(u.id);
  } else if (section === 'projects' && canSection(u, 'projects')) {
    db.prepare('UPDATE users SET seen_project_id = (SELECT COALESCE(MAX(id), 0) FROM projects) WHERE id = ?').run(u.id);
  } else if (section === 'done' && canSection(u, 'projects')) {
    db.prepare("UPDATE users SET seen_done_at = COALESCE((SELECT MAX(done_at) FROM projects WHERE stage = 'done'), '') WHERE id = ?").run(u.id);
  } else if (section === 'print' && canSection(u, 'print')) {
    db.prepare("UPDATE users SET seen_work_id = (SELECT COALESCE(MAX(id), 0) FROM leads WHERE prod_status <> '' AND design_target = 'printer') WHERE id = ?").run(u.id);
  } else if (section === 'cut' && canSection(u, 'cut')) {
    db.prepare("UPDATE users SET seen_cut_id = (SELECT COALESCE(MAX(id), 0) FROM leads WHERE prod_status <> '' AND design_target = 'cutter') WHERE id = ?").run(u.id);
  } else if (section === 'design' && canSection(u, 'design')) {
    db.prepare("UPDATE users SET seen_design_id = (SELECT COALESCE(MAX(id), 0) FROM leads WHERE design_status <> '') WHERE id = ?").run(u.id);
  } else throw new HttpError(400, 'bad_request');
  return { ok: true };
});
// Менеджеры, которым call-центр может передать заявку
route('GET', '/api/leads/managers', (req) => {
  requireSection(req, 'leads');
  return db.prepare("SELECT id, name, position FROM users WHERE active = 1 AND position = 'sales' ORDER BY name").all();
});
// Проверка дублей: этот номер уже звонил? Ищем по последним 9 цифрам в заявках и проектах
route('GET', '/api/leads/check-phone', (req) => {
  const u = requireSection(req, 'leads');
  const key = phoneKey(new URL(req.url, 'http://x').searchParams.get('phone'));
  if (key.length < 7) return { leads: [], projects: [] };
  const leads = db.prepare(`${LEAD_LIST_SQL} ORDER BY l.id DESC`).all().filter((l) => phoneKey(l.phone) === key && ownLead(u, l))
    .map((l) => ({ id: l.id, status: l.status, client_name: l.client_name, company: l.company, client_type: l.client_type, service: l.service, manager_name: l.manager_name, created_at: l.created_at }));
  const projects = !canSection(u, 'projects') ? [] : db.prepare('SELECT id, number, name, client_name, client_phone FROM projects ORDER BY id DESC').all()
    .filter((p) => phoneKey(p.client_phone) === key).map(({ client_phone, ...p }) => p);
  return { leads, projects };
});
// Тип клиента и проверка полей: у компании обязательно название, у частного лица — имя (поле «Компания» очищается)
const CLIENT_TYPES = ['company', 'private'];
function applyClientType(lead, type) {
  if (!CLIENT_TYPES.includes(type)) throw new HttpError(400, 'client_type_required');
  lead.client_type = type;
  if (type === 'private') {
    lead.company = '';
    if (!lead.client_name) throw new HttpError(400, 'client_name_required');
  } else if (!lead.company) throw new HttpError(400, 'company_required');
}
route('POST', '/api/leads', async (req) => {
  const u = requireSection(req, 'leads');
  const b = await readBody(req);
  const lead = {
    client_name: str(b.client_name), company: str(b.company), phone: str(b.phone, 40), service: str(b.service, 200),
    source: LEAD_CHOICES.includes(b.source) ? b.source : LEAD_CHOICES[0], operator_note: str(b.operator_note, 3000),
    manager_id: managerIdFrom(b.manager_id),
  };
  if (!lead.manager_id) throw new HttpError(400, 'manager_required');
  if (!lead.phone || phoneKey(lead.phone).length < 7) throw new HttpError(400, 'bad_phone');
  applyClientType(lead, b.client_type);
  if (!lead.service) throw new HttpError(400, 'required');
  const { lastInsertRowid } = db.prepare(`INSERT INTO leads (client_name, company, client_type, phone, service, source, operator_note, manager_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(lead.client_name, lead.company, lead.client_type, lead.phone, lead.service, lead.source, lead.operator_note, lead.manager_id, u.id);
  const id = Number(lastInsertRowid);
  leadEvent(id, u.id, 'created', lead.operator_note);
  return { id };
});
route('GET', '/api/leads/:id', (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = db.prepare(`${LEAD_LIST_SQL} WHERE l.id = ?`).get(p.id);
  if (!lead) throw new HttpError(404, 'not_found');
  markSeenLeads(u, 'leads', [lead.id]);
  const mats = calcMats(lead);
  lead.items = leadItems(p.id).map((it) => ({ ...it, price_open: priceOpen(it), mat_state: itemMatState(it, mats) }));
  if (lead.margin == null) lead.margin = getSettings().margin;
  lead.total = calcTotals('leads', lead.id).total;
  lead.receipts = receiptsOf(lead.id);
  lead.paid_full = paidInFull(lead.id);
  // второй чек можно добавить, пока проект (если есть) не готов
  lead.project_done = db.prepare('SELECT stage FROM projects WHERE lead_id = ?').get(lead.id)?.stage === 'done';
  Object.assign(lead, designFilesOf(lead.id));
  lead.notes = notesOf(lead.id, ['to_design', 'to_prod']);
  // Дополнительные получатели производства (доп. файл от дизайнера) — у каждого своё состояние
  lead.prod_extra = !lead.prod_status ? [] : db.prepare("SELECT kind, status FROM lead_prod WHERE lead_id = ? AND status <> '' AND kind <> ?").all(lead.id, lead.design_target || '');
  lead.worker_name = lead.prod_user_id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(lead.prod_user_id)?.name || '') : '';
  lead.designer_name = lead.designer_id ? (db.prepare('SELECT name FROM users WHERE id = ?').get(lead.designer_id)?.name || '') : '';
  lead.events = db.prepare(`SELECT e.*, u.name AS user_name FROM lead_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.lead_id = ? ORDER BY e.id DESC`).all(p.id);
  return lead;
});
route('PUT', '/api/leads/:id', async (req, p) => {
  const u = requireSection(req, 'leads');
  const cur = getLead(p.id);
  // Оператор может поправить свою заявку, пока менеджер её не взял
  const isOwnNew = cur.created_by === u.id && cur.status === 'new';
  if (!canProcessLeads(u) && !isOwnNew) throw new HttpError(403, 'forbidden');
  // Принятый заказ и отказ не меняются (сначала «Вернуть в работу»)
  if (cur.status === 'won' || cur.status === 'lost') throw new HttpError(409, 'lead_closed');
  const b = await readBody(req);
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  // Заказ от call-центра: данные клиента и заказа менеджер по продажам не меняет (руководство — может)
  const creatorPos = cur.created_by ? db.prepare('SELECT position FROM users WHERE id = ?').get(cur.created_by)?.position : '';
  if (!isFull(u) && u.position === 'sales' && creatorPos === 'callcenter'
    && ['client_name', 'company', 'client_type', 'phone', 'service', 'source', 'operator_note'].some((k) => has(k) && String(b[k] ?? '').trim() !== String(cur[k] ?? '').trim())) {
    throw new HttpError(403, 'lead_from_callcenter');
  }
  const next = { ...cur };
  for (const k of ['client_name', 'company']) if (has(k)) next[k] = str(b[k]);
  if (has('phone')) next.phone = str(b.phone, 40);
  if (has('service')) next.service = str(b.service, 200);
  if (has('source')) next.source = LEAD_CHOICES.includes(b.source) ? b.source : cur.source;
  if (has('operator_note')) next.operator_note = str(b.operator_note, 3000);
  if (canProcessLeads(u)) {
    if (has('details')) next.details = str(b.details, 5000);
    if (has('sizes')) next.sizes = str(b.sizes, 300);
    applySize(next, b);
    if (has('size_more')) next.size_more = cleanSizeMore(b.size_more);
    applyProdFields(next, b);
    next.prod_more = cleanMore(has('prod_more') ? b.prod_more : moreOf(cur), next);
    // Ширина × высота — текст размеров с площадью (его видят дизайнер, шаблон и проект)
    if ([...SIZE_KEYS, 'size_more'].some(has) && sizeBlocks(next).some((x) => x.size_w && x.size_h)) next.sizes = sizesText(next);
    if (has('budget')) next.budget = b.budget === '' || b.budget === null ? null : num(b.budget);
    if (has('next_call_at')) next.next_call_at = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(String(b.next_call_at)) ? String(b.next_call_at) : '';
    if (has('prod_days')) {
      const d = b.prod_days === '' || b.prod_days === null ? null : Number(b.prod_days);
      if (d !== null && !(Number.isInteger(d) && d >= 1 && d <= 90)) throw new HttpError(400, 'bad_number');
      next.prod_days = d;
    }
    if (has('install')) next.install = b.install === '' || b.install === null ? null : (b.install === true || b.install === 1 || b.install === '1' ? 1 : 0);
    if (has('install_location')) next.install_location = str(b.install_location, 300);
    for (const k of ['design_need', 'design_sample']) if (has(k)) next[k] = b[k] === '' || b[k] === null ? null : (b[k] === true || b[k] === 1 || b[k] === '1' ? 1 : 0);
    // Заказ уже у дизайнера — от услуги дизайна отказаться нельзя
    if (cur.design_status && next.design_need !== 1) next.design_need = 1;
    // …и убрать все услуги (печать, резку, плотерную резку) тоже нельзя
    if (cur.design_status && hasService(cur)) requireServices(next);
    // Детали для дизайна необязательны и меняются в любой момент (и после отправки дизайнеру — он сразу видит новые данные)
    if (next.install !== 1) next.install_location = '';
    if (has('manager_id')) next.manager_id = managerIdFrom(b.manager_id, cur.manager_id);
    if (has('margin')) { next.margin = num(b.margin); if (next.margin <= 0 || next.margin > 100) throw new HttpError(400, 'bad_number'); }
    if (has('vat_on')) next.vat_on = b.vat_on ? 1 : 0;
    if (has('discount_on')) next.discount_on = b.discount_on ? 1 : 0;
    if (has('discount')) {
      next.discount = Math.round(num(b.discount) * 100) / 100;
      if (next.discount > calcTotals('leads', cur.id).gross + 0.005) throw new HttpError(400, 'discount_too_big');
    }
    if (b.offer_open) requireCalc(cur);
    if (b.offer_open) db.prepare('UPDATE leads SET offer_open = 1 WHERE id = ?').run(p.id);
  } else if (has('manager_id')) next.manager_id = managerIdFrom(b.manager_id, cur.manager_id);
  if (phoneKey(next.phone).length < 7) throw new HttpError(400, 'bad_phone');
  // Тип клиента: передан — проверяем по правилам; у старой заявки без типа определяем по полю «Компания»
  if (has('client_type')) applyClientType(next, b.client_type);
  else if (next.client_type) applyClientType(next, next.client_type);
  else if (!next.client_name && !next.company) throw new HttpError(400, 'required');
  if (!next.service) throw new HttpError(400, 'required');
  db.prepare(`UPDATE leads SET client_name = ?, company = ?, client_type = ?, phone = ?, service = ?, source = ?, operator_note = ?, details = ?, sizes = ?,
    budget = ?, next_call_at = ?, manager_id = ?, margin = ?, vat_on = ?, discount_on = ?, discount = ?, prod_days = ?, install = ?, install_location = ?, design_need = ?, design_sample = ?, size_w = ?, size_h = ?, size_extra = ?, size2_w = ?, size2_h = ?,
    print_need = ?, print_material = ?, print_width = ?, print_back = ?, cut_need = ?, cut_material = ?, cut_item = ?, cut_thickness = ?, plot_need = ?, plot_material = ?, plot_item = ?, plot_meters = ?, plot_width = ?, print_comment = ?, cut_comment = ?, plot_comment = ?, print_color = ?, print_feature = ?, print_qty = ?, cut_qty = ?, plot_qty = ?, prod_more = ?, size_name = ?, size_more = ? WHERE id = ?`).run(next.client_name, next.company, next.client_type, next.phone, next.service, next.source,
    next.operator_note, next.details, next.sizes, next.budget, next.next_call_at, next.manager_id, next.margin, next.vat_on, next.discount_on, next.discount, next.prod_days ?? null, next.install ?? null, next.install_location || '', next.design_need ?? null, next.design_sample ?? null, next.size_w ?? null, next.size_h ?? null, next.size_extra ?? null, next.size2_w ?? null, next.size2_h ?? null,
    next.print_need ?? null, next.print_material || '', next.print_width ?? null, next.print_back || '', next.cut_need ?? null, next.cut_material || '', next.cut_item || '', next.cut_thickness ?? null,
    next.plot_need ?? null, next.plot_material || '', next.plot_item || '', next.plot_meters ?? null, next.plot_width ?? null, next.print_comment || '', next.cut_comment || '', next.plot_comment || '', next.print_color || '', next.print_feature || '',
    next.print_qty ?? null, next.cut_qty ?? null, next.plot_qty ?? null, next.prod_more || '', next.size_name || '', next.size_more || '', p.id);
  syncSampleToOffer(p.id);
  const recalc = syncCalc(p.id);
  if (next.manager_id !== cur.manager_id) {
    const m = next.manager_id && db.prepare('SELECT name FROM users WHERE id = ?').get(next.manager_id);
    leadEvent(p.id, u.id, 'assigned', m ? m.name : '');
  } else if (['client_name', 'company', 'client_type', 'phone', 'service', 'source', 'operator_note', 'details', 'sizes', 'budget', 'next_call_at', 'prod_days', 'install', 'install_location', 'design_need', 'design_sample', ...SIZE_KEYS, 'size_more',
    ...PROD_KEYS].some((k) => (next[k] ?? null) !== (cur[k] ?? null))) {
    // Заказ у дизайнера и поменялись детали для дизайна — у дизайнера загорается значок (из печати, резки и плотера он видит только бумагу A4)
    const designChanged = cur.design_status && (partChanged(cur, next, true) || ['details', 'sizes', ...SIZE_KEYS, 'size_more', 'prod_days', 'install', 'install_location', 'design_sample']
      .some((k) => (next[k] ?? null) !== (cur[k] ?? null)));
    const prodTargets = notifyProd(cur, next, u);
    if (designChanged || !prodTargets.length) leadEvent(p.id, u.id, designChanged ? 'details_edited' : 'edited');
  }
  return { ok: true, recalc };
});
// Оплаченный заказ: печать, резку и плотерную резку можно менять, пока заказ не завершён (остальное закрыто, калькуляция не меняется)
route('PUT', '/api/leads/:id/prod', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const b = await readBody(req);
  const cur = getLead(p.id);
  if (cur.status !== 'won') throw new HttpError(409, 'lead_closed');
  if (projectDone(cur.id)) throw new HttpError(409, 'project_done');
  const next = { ...cur };
  applyProdFields(next, b);
  next.prod_more = cleanMore(Object.hasOwn(b, 'prod_more') ? b.prod_more : moreOf(cur), next);
  requireServices(next);
  const changed = Object.keys(EXTRA_SECTIONS).filter((sec) => prodSectionChanged(cur, next, sec));
  if (!changed.length) return { ok: true };
  for (const sec of changed) if (next[sec + '_need'] === 1) for (const x of [next, ...moreOf(next)[sec]]) extraProdData(sec, x);
  const keys = [...new Set([...PROD_KEYS, 'prod_more'])];
  db.prepare(`UPDATE leads SET ${keys.map((k) => k + ' = ?').join(', ')} WHERE id = ?`).run(...keys.map((k) => next[k] ?? null), cur.id);
  const forDesigner = !!cur.design_status && partChanged(cur, next, true);
  if (!notifyProd(cur, next, u).length || forDesigner) leadEvent(cur.id, u.id, forDesigner ? 'details_edited' : 'edited');
  // Услугу убрали, а второй получатель ещё ничего не получил и не начал — заказ у него пропадает
  for (const tg of DESIGN_TARGETS) {
    if (serviceTargets(next).includes(tg) || targetsOf(cur).includes(tg) || db.prepare("SELECT 1 FROM lead_notes WHERE lead_id = ? AND kind = 'to_prod' AND target = ?").get(cur.id, tg)) continue;
    db.prepare("DELETE FROM lead_prod WHERE lead_id = ? AND kind = ? AND status = 'new'").run(cur.id, tg);
  }
  dropPrinter(cur.id);
  return { ok: true, finished: autoFinish(cur.id, u.id) };
});
// Оплаченный заказ: «Нужна установка?» и локацию можно менять на любом этапе. «Нет» — монтажа не будет (готовый и оплаченный завершается сразу),
// «Да» — заказ пойдёт на монтаж; заказ, завершённый без установки, возвращается на монтаж
route('PUT', '/api/leads/:id/install', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const b = await readBody(req);
  const cur = getLead(p.id);
  if (cur.status !== 'won') throw new HttpError(409, 'lead_closed');
  if (![0, 1, '0', '1'].includes(b.install)) throw new HttpError(400, 'install_required');
  const install = Number(b.install), loc = install === 1 ? str(b.install_location, 300) : '';
  const pr = db.prepare('SELECT id, stage, location FROM projects WHERE lead_id = ?').get(cur.id);
  const done = !!pr && pr.stage === 'done';
  if (done && (cur.install === 1 || hasInstallPhotos(pr.id))) throw new HttpError(409, 'project_done');
  if (cur.install !== install || (cur.install_location || '') !== loc) {
    db.prepare('UPDATE leads SET install = ?, install_location = ? WHERE id = ?').run(install, loc, cur.id);
    // Локация проекта — копия локации заказа, пока её не поменяли в самом проекте
    if (pr && (pr.location || '') === (cur.install_location || '')) db.prepare('UPDATE projects SET location = ? WHERE id = ?').run(loc, pr.id);
    leadEvent(cur.id, u.id, 'edited');
  }
  let reopened = false;
  if (done && install === 1) {
    db.prepare("UPDATE projects SET stage = 'install', done_at = '' WHERE id = ?").run(pr.id);
    projectEvent(pr.id, u.id, 'reopen');
    reopened = true;
  }
  return { ok: true, reopened, finished: autoFinish(cur.id, u.id) };
});
// Смена статуса. В «Принят» заявка переходит только через создание проекта (POST /convert).
route('POST', '/api/leads/:id/status', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const cur = getLead(p.id);
  const b = await readBody(req);
  const status = String(b.status || '');
  if (!['new', 'in_work', 'agreed', 'lost'].includes(status)) throw new HttpError(400, 'bad_status');
  if (cur.status === 'won') throw new HttpError(409, 'lead_closed');
  if (status === 'lost') {
    // «Передумал» и «Не дозвонились» больше не выбираются (в старых заказах остаются)
    const reason = LOST_CHOICES.includes(b.lost_reason) ? b.lost_reason : '';
    const comment = str(b.lost_comment, 2000);
    if (!reason || comment.length < 3) throw new HttpError(400, 'lost_comment_required');
    db.prepare("UPDATE leads SET status = 'lost', lost_reason = ?, lost_comment = ?, closed_at = datetime('now') WHERE id = ?").run(reason, comment, p.id);
    leadEvent(p.id, u.id, 'lost', `${reason}|${comment}`);
    return { ok: true };
  }
  if (status === 'agreed') requireCalc(cur);
  if (status === 'in_work' && cur.status === 'new') requireServices(cur);
  // КП необязательно: клиент может согласиться и без коммерческого предложения
  // Взял в работу и менеджер не назначен — заявка становится его
  const manager = cur.manager_id ?? (status !== 'new' ? u.id : null);
  db.prepare("UPDATE leads SET status = ?, manager_id = ?, lost_reason = '', lost_comment = '', closed_at = NULL WHERE id = ?").run(status, manager, p.id);
  leadEvent(p.id, u.id, 'status', status);
  return { ok: true };
});
route('POST', '/api/leads/:id/comment', async (req, p) => {
  const u = requireSection(req, 'leads');
  // Комментарий: менеджер и руководство — к любой заявке, оператор — только к своей
  const lead = getLead(p.id);
  if (!canProcessLeads(u) && lead.created_by !== u.id) throw new HttpError(403, 'forbidden');
  const text = str((await readBody(req)).text, 2000);
  if (!text) throw new HttpError(400, 'required');
  leadEvent(p.id, u.id, 'comment', text);
  return { ok: true };
});
// Оплата получена: создаём проект с данными клиента и закрываем заявку
route('POST', '/api/leads/:id/convert', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const b = await readBody(req);
  // Проверяем после чтения запроса: дальше код идёт без пауз, поэтому двойное нажатие не создаст два проекта
  const lead = getLead(p.id);
  if (lead.status === 'won' || lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  // Только одобренная заявка: клиент согласен и готов заказывать
  if (lead.status !== 'agreed') throw new HttpError(409, 'lead_not_agreed');
  if (!PAY_METHODS.includes(lead.pay_method)) throw new HttpError(409, 'pay_method_required');
  if (!(lead.pay_percent > 0)) throw new HttpError(409, 'pay_percent_required');
  if (!db.prepare("SELECT 1 FROM lead_receipts WHERE lead_id = ? AND kind = 'first'").get(lead.id)) throw new HttpError(409, 'receipt_required');
  requireCalc(lead);
  // Проект создаётся автоматически: код = номер заявки (0001), название = услуга и клиент.
  // Если такой код уже занят (например, старый проект), добавляется -2, -3…
  const client = lead.company && lead.client_name ? `${lead.company} (${lead.client_name})` : (lead.company || lead.client_name);
  const base = String(lead.id).padStart(4, '0');
  let number = base;
  for (let i = 2; db.prepare('SELECT 1 FROM projects WHERE number = ?').get(number); i++) number = `${base}-${i}`;
  const name = str(b.name) || [lead.service, lead.company || lead.client_name].filter(Boolean).join(' — ') || `Проект ${base}`;
  const notes = [lead.details, lead.sizes && `Размеры: ${lead.sizes}`, lead.prod_days && `Срок изготовления: ${lead.prod_days} дн.`,
    lead.install === 1 ? 'Установка: да' : lead.install === 0 ? 'Установка: нет' : '', printText(lead), cutText(lead), plotText(lead)].filter(Boolean).join('\n');
  const { lastInsertRowid } = db.prepare(`INSERT INTO projects (number, name, created_by, margin, vat_on, discount_on, discount, client_name, client_phone, notes, lead_id, location)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(number, name, u.id, lead.margin ?? getSettings().margin, lead.vat_on, lead.discount_on, lead.discount, client, lead.phone, notes.slice(0, 5000), lead.id, lead.install === 1 ? lead.install_location : '');
  const projectId = Number(lastInsertRowid);
  // Калькуляция заявки переносится в проект
  db.prepare(`INSERT INTO project_items (project_id, material_id, price_id, source, name, unit, qty, price, margin, size_w, size_h, pcs)
    SELECT ?, material_id, price_id, source, name, unit, qty, price, margin, size_w, size_h, pcs FROM lead_items WHERE lead_id = ? ORDER BY id`).run(projectId, lead.id);
  db.prepare("UPDATE leads SET status = 'won', project_id = ?, manager_id = COALESCE(manager_id, ?), closed_at = datetime('now') WHERE id = ?").run(projectId, u.id, lead.id);
  // КП копируется в проект: дальнейшие правки КП в заявке проект не затрагивают
  db.prepare('UPDATE projects SET offer = ? WHERE id = ?').run(lead.offer || '', projectId);
  leadEvent(lead.id, u.id, 'won', number);
  projectEvent(projectId, u.id, 'created', String(lead.id));
  autoFinish(lead.id, u.id);
  return { project_id: projectId, number };
});
// Калькуляция заявки: менять может менеджер, пока заявка не закрыта
function editableLead(req, leadId) {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(leadId);
  if (lead.status === 'won' || lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  return lead;
}
const leadOfItem = (id) => {
  const it = db.prepare('SELECT lead_id FROM lead_items WHERE id = ?').get(id);
  if (!it) throw new HttpError(404, 'not_found');
  return it.lead_id;
};
route('POST', '/api/leads/:id/items', async (req, p) => {
  editableLead(req, p.id);
  const b = await readBody(req);
  const item = itemFrom(b);
  // «Рассчитать» у материала заказа: штуки берутся из заказа, сайт умножает сам
  let key = '', sig = '';
  if (b.mat_key) {
    const m = calcMats(getLead(p.id)).get(String(b.mat_key));
    if (!m) throw new HttpError(409, 'mat_gone');
    if (!m.qty) throw new HttpError(409, 'mat_qty_required');
    key = String(b.mat_key); sig = m.sig;
    Object.assign(item, matCalc(b, item.unit, m.qty));
    // Материал в заказе поменяли — старый расчёт этого материала заменяется новым
    db.prepare('DELETE FROM lead_items WHERE lead_id = ? AND mat_key = ? AND mat_sig <> ?').run(p.id, key, sig);
  }
  const { lastInsertRowid } = db.prepare('INSERT INTO lead_items (lead_id, material_id, price_id, source, name, unit, qty, price, size_w, size_h, pcs, mat_key, mat_sig, per_unit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.id, item.material_id, item.price_id, item.source, item.name, item.unit, item.qty, item.price, item.size_w, item.size_h, item.pcs, key, sig, item.per_unit ?? null);
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/lead-items/:id', async (req, p) => {
  editableLead(req, leadOfItem(p.id));
  const b = await readBody(req);
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'required');
  const cur = db.prepare('SELECT * FROM lead_items WHERE id = ?').get(p.id);
  const unit = str(b.unit, 20) || 'шт';
  let z, mats = null;
  if (cur.mat_key) {
    // Посчитано по материалу заказа: меняются размер или расход на 1 шт, а штуки — только в заказе (после чека — прежние)
    mats = calcMats(getLead(cur.lead_id));
    const m = mats.get(cur.mat_key);
    z = matCalc({ ...cur, ...b }, unit, m && m.qty && !hasReceipts(cur.lead_id) ? m.qty : itemPcs(cur));
  } else z = { ...sqmSize({ ...cur, ...b }, unit, num(b.qty)), per_unit: null };
  db.prepare('UPDATE lead_items SET name = ?, unit = ?, qty = ?, price = ?, margin = ?, size_w = ?, size_h = ?, pcs = ?, per_unit = ? WHERE id = ?')
    .run(name, unit, z.qty, priceOpen(cur) ? num(b.price) : cur.price, itemMargin(b, cur.margin), z.size_w, z.size_h, z.pcs, z.per_unit, p.id);
  return { ok: true, qty: z.qty, pcs: z.pcs, per_unit: z.per_unit, mat_state: mats ? itemMatState({ ...cur, ...z, unit }, mats) : '' };
});
route('POST', '/api/leads/:id/reset-margins', (req, p) => {
  editableLead(req, p.id);
  db.prepare('UPDATE lead_items SET margin = NULL WHERE lead_id = ?').run(p.id);
  return { ok: true };
});
route('DELETE', '/api/lead-items/:id', (req, p) => {
  editableLead(req, leadOfItem(p.id));
  db.prepare('DELETE FROM lead_items WHERE id = ?').run(p.id);
  return { ok: true };
});
// ---------- Чеки об оплате ----------
const RECEIPT_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };
function paidInFull(leadId) {
  const l = db.prepare('SELECT pay_percent FROM leads WHERE id = ?').get(leadId);
  // Старые проекты (до процента оплаты) считаем оплаченными полностью
  if (!l || l.pay_percent == null) return true;
  return l.pay_percent >= 100 || !!db.prepare("SELECT 1 FROM lead_receipts WHERE lead_id = ? AND kind = 'final'").get(leadId);
}
function receiptsOf(leadId) {
  return db.prepare(`SELECT r.id, r.mime, r.original_name, r.created_at, r.kind, u.name AS user_name
    FROM lead_receipts r LEFT JOIN users u ON u.id = r.uploaded_by WHERE r.lead_id = ? ORDER BY r.id`).all(leadId);
}
// Наличные: чека нет, вместо него — запись без файла (mime 'cash'), поэтому все проверки оплаты работают как с чеком.
// Первая оплата: запись появляется, когда выбраны «Наличные» и процент, и исчезает, если способ оплаты сменили
const CASH = 'cash';
function syncCash(leadId, userId) {
  const l = getLead(leadId), want = l.pay_method === 'cash' && l.pay_percent > 0;
  const has = db.prepare("SELECT 1 FROM lead_receipts WHERE lead_id = ? AND kind = 'first' AND mime = ?").get(leadId, CASH);
  if (want && !has) {
    db.prepare("INSERT INTO lead_receipts (lead_id, file, mime, original_name, uploaded_by) VALUES (?, '', ?, '', ?)").run(leadId, CASH, userId);
    leadEvent(leadId, userId, 'cash', String(l.pay_percent));
  } else if (!want && has) db.prepare("DELETE FROM lead_receipts WHERE lead_id = ? AND kind = 'first' AND mime = ?").run(leadId, CASH);
}
// Чек добавляет менеджер, пока заявка в работе или ждёт оплаты
function receiptLead(req, leadId) {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(leadId);
  if (lead.status !== 'agreed') throw new HttpError(409, 'pay_after_offer');
  return u;
}
route('POST', '/api/leads/:id/receipts', async (req, p) => {
  const u = receiptLead(req, p.id);
  const pl = getLead(p.id);
  if (!PAY_METHODS.includes(pl.pay_method)) throw new HttpError(409, 'pay_method_required');
  if (!(pl.pay_percent > 0)) throw new HttpError(409, 'pay_percent_required');
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = RECEIPT_TYPES[mime];
  if (!ext) throw new HttpError(415, 'bad_receipt');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 15 * 1024 * 1024) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(400, 'bad_receipt');
  const data = Buffer.concat(chunks);
  if (mime === 'application/pdf' && data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(415, 'bad_receipt');
  const file = `r${p.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), data);
  let original = '';
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch {}
  const { lastInsertRowid } = db.prepare('INSERT INTO lead_receipts (lead_id, file, mime, original_name, uploaded_by) VALUES (?, ?, ?, ?, ?)')
    .run(p.id, file, mime, original.slice(0, 200), u.id);
  leadEvent(p.id, u.id, 'receipt', original.slice(0, 200));
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/leads/:id/pay-percent', async (req, p) => {
  const u = receiptLead(req, p.id);
  const b = await readBody(req);
  const v = Number(String(b.percent ?? '').replace(',', '.'));
  if (v !== 50 && v !== 100) throw new HttpError(400, 'bad_percent'); // оплата — только 50% или 100%
  const pct = Math.round(v * 100) / 100;
  if (getLead(p.id).pay_percent !== pct) {
    db.prepare('UPDATE leads SET pay_percent = ? WHERE id = ?').run(pct, p.id);
    leadEvent(p.id, u.id, 'pay_percent', String(pct));
    syncCash(p.id, u.id);
  }
  return { ok: true };
});
route('PUT', '/api/leads/:id/pay-method', async (req, p) => {
  const u = receiptLead(req, p.id);
  const b = await readBody(req);
  if (!PAY_METHODS.includes(b.pay_method)) throw new HttpError(400, 'pay_method_required');
  if (getLead(p.id).pay_method !== b.pay_method) {
    db.prepare('UPDATE leads SET pay_method = ? WHERE id = ?').run(b.pay_method, p.id);
    leadEvent(p.id, u.id, 'pay_method', b.pay_method);
    syncCash(p.id, u.id);
  }
  return { ok: true };
});
// КП: номера изображений — только целые числа, иначе в документ можно было бы подложить HTML/скрипт
function cleanOffer(offer) {
  const o = offer && typeof offer === 'object' && !Array.isArray(offer) ? offer : {};
  if (Array.isArray(o.images)) {
    o.images = o.images.slice(0, 20).map((im) => ({
      photo_id: Number.isInteger(Number(im && im.photo_id)) && Number(im.photo_id) > 0 ? Number(im.photo_id) : null,
      caption: String((im && im.caption) ?? '').slice(0, 300),
      ...(im && im.hidden ? { hidden: true } : {}),
    }));
  } else delete o.images;
  if (Array.isArray(o.priceRows)) {
    const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) * 100) / 100 : null);
    o.priceRows = o.priceRows.slice(0, 50).map((x) => ({
      text: String((x && x.text) ?? '').slice(0, 3000), unit: String((x && x.unit) ?? '').slice(0, 20),
      qty: num(x && x.qty), price: num(x && x.price), sum: num(x && x.sum), ...(x && x.mat ? { mat: String(x.mat).slice(0, 300) } : {}),
    }));
  } else delete o.priceRows;
  for (const k of ['showUnit', 'showQty', 'showPrice']) if (o[k] != null) o[k] = o[k] !== false;
  for (const [k, max] of [['executor', 120], ['executorPhone', 60], ['term', 200], ['what', 2000], ['tplName', 200], ['priceText', 3000]]) {
    if (o[k] != null) o[k] = String(o[k]).slice(0, max);
  }
  return o;
}
// Проект заказа завершён — заказ только для просмотра
const projectDone = (leadId) => !!db.prepare("SELECT 1 FROM projects WHERE lead_id = ? AND stage = 'done'").get(leadId);
// КП по заявке: готовит менеджер до оплаты
function offerLead(req, leadId) {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(leadId);
  if (lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  if (projectDone(lead.id)) throw new HttpError(409, 'project_done');
  return u;
}
route('POST', '/api/leads/:id/offer-sent', (req, p) => {
  const u = offerLead(req, p.id);
  const lead = getLead(p.id);
  if (!['in_work', 'agreed'].includes(lead.status)) throw new HttpError(409, 'lead_closed');
  if (!lead.offer || lead.offer === '{}') throw new HttpError(409, 'offer_required');
  db.prepare("UPDATE leads SET offer_sent_at = datetime('now') WHERE id = ?").run(p.id);
  leadEvent(p.id, u.id, 'offer_sent');
  return { ok: true };
});
route('PUT', '/api/leads/:id/offer', async (req, p) => {
  offerLead(req, p.id);
  const b = await readBody(req);
  const json = JSON.stringify(cleanOffer(b.offer));
  if (json.length > 400000) throw new HttpError(413, 'too_large');
  db.prepare('UPDATE leads SET offer = ? WHERE id = ?').run(json, p.id);
  return { ok: true };
});
route('POST', '/api/leads/:id/photos', async (req, p) => {
  const u = offerLead(req, p.id);
  // Нужна дизайнерская услуга — картинки в КП даёт дизайнер; не нужна («Нет») — менеджер загружает сам
  if (!isFull(u) && getLead(p.id).design_need !== 0) throw new HttpError(403, 'offer_photos_admin');
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = PHOTO_TYPES[mime];
  if (!ext) throw new HttpError(415, 'bad_image');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 15 * 1024 * 1024) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(400, 'bad_image');
  const file = `l${p.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), Buffer.concat(chunks));
  let original = '';
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch {}
  const { lastInsertRowid } = db.prepare('INSERT INTO lead_photos (lead_id, file, mime, original_name, uploaded_by) VALUES (?, ?, ?, ?, ?)')
    .run(p.id, file, mime, original.slice(0, 200), u.id);
  return { id: Number(lastInsertRowid) };
});
// Чеки и изображения КП видят менеджеры заявок и те, у кого есть проекты (оператор call-центра — нет)
const canSeeLeadFiles = (u) => canProcessLeads(u) || canSection(u, 'projects');
route('GET', '/api/lead-photos/:id', (req, p, res) => {
  const u = requireUser(req);
  const ph = db.prepare('SELECT * FROM lead_photos WHERE id = ?').get(p.id);
  // Дизайнер видит только свои изображения для КП
  if (!canSeeLeadFiles(u) && !(ph && canSection(u, 'design') && (ph.purpose === 'design_kp' || confirmedIds(ph.lead_id).includes(ph.id)))) throw new HttpError(403, 'forbidden');
  if (!ph) throw new HttpError(404, 'not_found');
  const full = path.join(UPLOADS, ph.file);
  if (!fs.existsSync(full)) throw new HttpError(404, 'not_found');
  res.writeHead(200, { 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  pipeFile(full, res);
});
route('DELETE', '/api/lead-photos/:id', (req, p) => {
  const ph = db.prepare('SELECT * FROM lead_photos WHERE id = ?').get(p.id);
  if (!ph) throw new HttpError(404, 'not_found');
  offerLead(req, ph.lead_id);
  // Дизайн для КП остаётся у дизайнера: менеджер только убирает его из КП
  if (ph.purpose === 'design_kp') return { ok: true, kept: true };
  // Картинка есть в КП проекта (оно не меняется) — файл остаётся
  const pr = db.prepare('SELECT offer FROM projects WHERE lead_id = ?').get(ph.lead_id);
  if (pr && pr.offer) {
    let images = [];
    try { images = (JSON.parse(pr.offer) || {}).images || []; } catch {}
    if (Array.isArray(images) && images.some((im) => Number(im && im.photo_id) === ph.id)) return { ok: true, kept: true };
  }
  db.prepare('DELETE FROM lead_photos WHERE id = ?').run(p.id);
  fs.rm(path.join(UPLOADS, ph.file), { force: true }, () => {});
  return { ok: true };
});
// Второй чек (остаток оплаты): после первого чека, пока оплата не 100% и проект не готов
async function addFinalReceipt(req, u, lead) {
  const pr = db.prepare('SELECT id, stage FROM projects WHERE lead_id = ?').get(lead.id);
  if (pr && pr.stage === 'done') throw new HttpError(409, 'project_done');
  if (lead.pay_percent >= 100) throw new HttpError(409, 'already_paid');
  if (!db.prepare("SELECT 1 FROM lead_receipts WHERE lead_id = ? AND kind = 'first'").get(lead.id)) throw new HttpError(409, 'receipt_required');
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = RECEIPT_TYPES[mime];
  if (!ext) throw new HttpError(415, 'bad_receipt');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 15 * 1024 * 1024) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(400, 'bad_receipt');
  const data = Buffer.concat(chunks);
  if (mime === 'application/pdf' && data.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(415, 'bad_receipt');
  const file = `r${lead.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), data);
  let original = '';
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch {}
  const { lastInsertRowid } = db.prepare("INSERT INTO lead_receipts (lead_id, file, mime, original_name, uploaded_by, kind) VALUES (?, ?, ?, ?, ?, 'final')")
    .run(lead.id, file, mime, original.slice(0, 200), u.id);
  if (pr) projectEvent(pr.id, u.id, 'receipt_final', original.slice(0, 200));
  leadEvent(lead.id, u.id, 'receipt_final', original.slice(0, 200));
  // Чеков несколько — заказ завершится после последнего (x-more: дальше есть ещё файлы)
  if (!req.headers['x-more']) autoFinish(lead.id, u.id);
  return { id: Number(lastInsertRowid) };
}
route('POST', '/api/projects/:id/receipts', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const pr = db.prepare('SELECT id, lead_id FROM projects WHERE id = ?').get(p.id);
  if (!pr) throw new HttpError(404, 'not_found');
  if (!pr.lead_id) throw new HttpError(409, 'no_lead');
  return addFinalReceipt(req, u, getLead(pr.lead_id));
});
// Второй чек из заказа или шаблона проекта (те же права, что и у первого чека)
route('POST', '/api/leads/:id/final-receipt', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(p.id);
  if (!['agreed', 'won'].includes(lead.status)) throw new HttpError(409, 'pay_after_offer');
  return addFinalReceipt(req, u, lead);
});
// Остаток получен наличными — чек не нужен
route('POST', '/api/leads/:id/final-cash', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  await readBody(req);
  const lead = getLead(p.id);
  if (!['agreed', 'won'].includes(lead.status)) throw new HttpError(409, 'pay_after_offer');
  const pr = db.prepare('SELECT id, stage FROM projects WHERE lead_id = ?').get(lead.id);
  if (pr && pr.stage === 'done') throw new HttpError(409, 'project_done');
  if (paidInFull(lead.id)) throw new HttpError(409, lead.pay_percent == null ? 'pay_percent_required' : 'already_paid');
  if (!db.prepare("SELECT 1 FROM lead_receipts WHERE lead_id = ? AND kind = 'first'").get(lead.id)) throw new HttpError(409, 'receipt_required');
  db.prepare("INSERT INTO lead_receipts (lead_id, file, mime, original_name, uploaded_by, kind) VALUES (?, '', ?, '', ?, 'final')").run(lead.id, CASH, u.id);
  if (pr) projectEvent(pr.id, u.id, 'cash_final');
  leadEvent(lead.id, u.id, 'cash_final');
  autoFinish(lead.id, u.id);
  return { ok: true };
});
route('GET', '/api/receipts/:id', (req, p, res) => {
  const u = requireUser(req);
  if (!canSeeLeadFiles(u)) throw new HttpError(403, 'forbidden');
  const r = db.prepare('SELECT * FROM lead_receipts WHERE id = ?').get(p.id);
  if (!r || !r.file) throw new HttpError(404, 'not_found');
  const full = path.join(UPLOADS, r.file);
  if (!fs.existsSync(full)) throw new HttpError(404, 'not_found');
  res.writeHead(200, { 'Content-Type': r.mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, max-age=86400',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox" });
  pipeFile(full, res);
});
route('DELETE', '/api/receipts/:id', (req, p) => {
  const r = db.prepare('SELECT * FROM lead_receipts WHERE id = ?').get(p.id);
  if (!r) throw new HttpError(404, 'not_found');
  const cash = r.mime === CASH;
  // Первая оплата наличными убирается только сменой способа оплаты
  if (cash && r.kind !== 'final') throw new HttpError(409, 'cash_by_method');
  let u;
  if (r.kind === 'final') {
    u = requireSection(req, 'leads');
    if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
    const pr = db.prepare('SELECT id, stage FROM projects WHERE lead_id = ?').get(r.lead_id);
    if (pr && pr.stage === 'done') throw new HttpError(409, 'project_done');
    if (pr) projectEvent(pr.id, u.id, cash ? 'cash_final_del' : 'receipt_final_del', r.original_name);
  } else u = receiptLead(req, r.lead_id);
  db.prepare('DELETE FROM lead_receipts WHERE id = ?').run(p.id);
  if (r.file) fs.rm(path.join(UPLOADS, r.file), { force: true }, () => {});
  leadEvent(r.lead_id, u.id, cash ? 'cash_final_del' : 'receipt_del', r.original_name);
  return { ok: true };
});

route('DELETE', '/api/leads/:id', (req, p) => {
  requireAdmin(req);
  for (const r of db.prepare('SELECT file FROM lead_receipts WHERE lead_id = ? AND length(file) > 0 UNION ALL SELECT file FROM lead_photos WHERE lead_id = ? UNION ALL SELECT file FROM lead_design_files WHERE lead_id = ?').all(p.id, p.id, p.id)) fs.rm(path.join(UPLOADS, r.file), { force: true }, () => {});
  db.prepare('DELETE FROM leads WHERE id = ?').run(p.id);
  return { ok: true };
});

const sqmFmt = (v) => String(Math.round(v * 100) / 100).replace('.', ',');
// Детали печати и резки
const PRINT_MATERIALS = ['oracal', 'banner', 'vinyl', 'tumanka', 'mesh', 'a4'];
const PRINT_MAT_RU = { oracal: 'Оракал', banner: 'Баннер', vinyl: 'Винил', tumanka: 'Туманка', mesh: 'Сеточный оракал', a4: 'Бумага A4' };
const CUT_MATERIALS = ['acrylic', 'abs', 'foamex', 'alucobond'];
const CUT_MAT_RU = { acrylic: 'Акрил', abs: 'ABS', foamex: 'Фомекс', alucobond: 'Алюкабонд' };
const PRINT_BACKS = ['white', 'black'];
const PRINT_BACK_RU = { black: 'задняя часть чёрная', white: 'задняя часть белая' };
// Цвет акрила (резка): ключ хранится в leads.cut_item
// Алюкабонд — непрозрачный, есть серебро и золото
const ALU_COLORS = ['white', 'silver', 'gold', 'black', 'gray', 'red', 'blue', 'lightblue', 'green', 'yellow', 'orange', 'pink', 'purple', 'brown'];
const ACRYL_COLORS = ['clear', 'white', 'black', 'red', 'blue', 'lightblue', 'green', 'yellow', 'orange', 'pink', 'purple', 'brown', 'gray', 'milky'];
const ACRYL_COLOR_RU = { silver: 'серебристый', gold: 'золотой', clear: 'прозрачный', white: 'белый', black: 'чёрный', red: 'красный', blue: 'синий', lightblue: 'голубой', green: 'зелёный',
  yellow: 'жёлтый', orange: 'оранжевый', pink: 'розовый', purple: 'фиолетовый', brown: 'коричневый', gray: 'серый', milky: 'молочный' };
const PLOT_WIDTHS = [1.07, 1.27];   // плотерная резка — ширина рулона у всех материалов
const ACRYL_THICK = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, ...Array.from({ length: 20 }, (_, i) => i + 1)];   // толщина акрила 0,1–0,9 и 1–20 мм
const PRINT_FEATURES = ['light', 'block'];   // цветной оракал: светопропускающий / светонепропускающий
const PAPER_TYPES = ['matte', 'gloss'];   // бумага A4: матовая / глянцевая (хранится в print_feature)
const PRINT_FEATURE_RU = { light: 'светопропускающий', block: 'светонепропускающий', matte: 'матовая', gloss: 'глянцевая' };   // туманка — без 1,52
const PLOT_MATERIALS = ['tumanka', 'mount', 'oracal'];
const PLOT_MAT_RU = { tumanka: 'Туманка', mount: 'Монтажка', oracal: 'Оракал' };
// Детали печати, резки и плотерной резки — при изменении значок загорается у производства
const PROD_KEYS = ['print_need', 'print_material', 'print_width', 'print_back', 'print_color', 'print_feature', 'cut_need', 'cut_material', 'cut_item', 'cut_thickness',
  'plot_need', 'plot_material', 'plot_item', 'plot_meters', 'plot_width', 'print_comment', 'cut_comment', 'plot_comment',
  'print_qty', 'cut_qty', 'plot_qty', 'prod_more'];
const PRINT_WIDTHS = Array.from({ length: 22 }, (_, i) => Math.round((1.1 + i * 0.1) * 10) / 10);   // 1,1 … 3,2 м
// Рулоны оракала и туманки — 1,07 / 1,27 / 1,52 м
const ROLL_WIDTHS = [1.07, 1.27, 1.52];
const ROLL_MATERIALS = ['oracal', 'tumanka', 'mesh'];   // в печати — рулоны 1,07 / 1,27 / 1,52 м
// Детали печати, резки и плотерной резки из запроса b → next (с проверкой); лишнее для выбранного материала очищается
function applyProdFields(next, b) {
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  // Печать: материал и ширина (1,1–3,2 м); резка: акрил / ABS (название материала) или фомекс (толщина 1–20 мм)
  const yn = (v) => (v === '' || v === null ? null : (v === true || v === 1 || v === '1' ? 1 : 0));
  if (has('print_need')) next.print_need = yn(b.print_need);
  if (has('print_material')) {
    if (b.print_material && !PRINT_MATERIALS.includes(b.print_material)) throw new HttpError(400, 'bad_request');
    next.print_material = b.print_material || '';
  }
  if (has('print_width')) {
    if (b.print_width === '' || b.print_width === null) next.print_width = null;
    else next.print_width = Math.round(num(b.print_width) * 100) / 100;
  }
  // Оракал — только 1,07 / 1,27 / 1,52 м, остальные материалы — 1,1 … 3,2 м
  if (next.print_width != null && next.print_material && !(ROLL_MATERIALS.includes(next.print_material) ? ROLL_WIDTHS : PRINT_WIDTHS).includes(next.print_width)) {
    if (has('print_width')) throw new HttpError(400, 'bad_number');
    next.print_width = null;
  }
  // Задняя часть материала: чёрная или белая подложка
  if (has('print_back')) {
    if (b.print_back && !PRINT_BACKS.includes(b.print_back)) throw new HttpError(400, 'bad_request');
    next.print_back = b.print_back || '';
  }
  if (has('print_comment')) next.print_comment = str(b.print_comment, 2000);
  if (has('print_color')) {
    if (b.print_color && !ACRYL_COLORS.includes(b.print_color)) throw new HttpError(400, 'bad_request');
    next.print_color = b.print_color || '';
  }
  if (has('print_feature')) {
    if (b.print_feature && ![...PRINT_FEATURES, ...PAPER_TYPES].includes(b.print_feature)) throw new HttpError(400, 'bad_request');
    next.print_feature = b.print_feature || '';
  }
  if (next.print_need !== 1) { next.print_material = ''; next.print_width = null; next.print_back = ''; next.print_comment = ''; }
  // Цвет — только у оракала; у цветного оракала вместо задней части — свойство (светопропускающий или нет)
  // У бумаги A4 — только тип (матовая или глянцевая): ширины, цвета и задней части нет
  if (next.print_feature && !(next.print_material === 'a4' ? PAPER_TYPES : PRINT_FEATURES).includes(next.print_feature)) next.print_feature = '';
  if (next.print_material === 'a4') { next.print_width = null; next.print_back = ''; next.print_color = ''; }
  else if (next.print_material !== 'oracal') { next.print_color = ''; next.print_feature = ''; }
  else if (next.print_color && next.print_color !== 'white') next.print_back = '';
  else next.print_feature = '';
  // У туманки задней части (подложки) нет
  if (next.print_material === 'tumanka') next.print_back = '';
  if (has('cut_need')) next.cut_need = yn(b.cut_need);
  if (has('cut_material')) {
    if (b.cut_material && !CUT_MATERIALS.includes(b.cut_material)) throw new HttpError(400, 'bad_request');
    next.cut_material = b.cut_material || '';
  }
  if (has('cut_item')) next.cut_item = str(b.cut_item, 200);
  if (has('cut_thickness')) {
    if (b.cut_thickness === '' || b.cut_thickness === null) next.cut_thickness = null;
    else { const v = Math.round(Number(b.cut_thickness) * 10) / 10; if (!(v >= 0.1 && v <= 20)) throw new HttpError(400, 'bad_number'); next.cut_thickness = v; }
  }
  if (has('cut_comment')) next.cut_comment = str(b.cut_comment, 2000);
  if (next.cut_need !== 1) { next.cut_material = ''; next.cut_item = ''; next.cut_thickness = null; next.cut_comment = ''; }
  if (!['acrylic', 'abs', 'alucobond'].includes(next.cut_material)) next.cut_item = '';
  // Акрил — только цвет из списка (старое название материала остаётся, пока его не поменяли)
  if (has('cut_item') && next.cut_material === 'alucobond' && next.cut_item && !ALU_COLORS.includes(next.cut_item)) throw new HttpError(400, 'bad_request');
  if (has('cut_item') && next.cut_material === 'acrylic' && next.cut_item && !ACRYL_COLORS.includes(next.cut_item)) throw new HttpError(400, 'bad_request');
  // Толщина: фомекс 1–20 мм, акрил 0,1–0,9 и 1–20 мм
  if (next.cut_material !== 'foamex' && next.cut_material !== 'acrylic') next.cut_thickness = null;
  if (next.cut_material === 'foamex' && next.cut_thickness != null && !Number.isInteger(next.cut_thickness)) {
    if (has('cut_thickness')) throw new HttpError(400, 'bad_number');
    next.cut_thickness = null;
  }
  if (next.cut_material === 'acrylic' && next.cut_thickness != null && !ACRYL_THICK.includes(next.cut_thickness)) {
    if (has('cut_thickness')) throw new HttpError(400, 'bad_number');
    next.cut_thickness = null;
  }
  // Плотерная резка
  if (has('plot_need')) next.plot_need = yn(b.plot_need);
  if (has('plot_material')) {
    if (b.plot_material && !PLOT_MATERIALS.includes(b.plot_material)) throw new HttpError(400, 'bad_request');
    next.plot_material = b.plot_material || '';
  }
  if (has('plot_item')) next.plot_item = str(b.plot_item, 200);
  if (has('plot_meters')) {
    if (b.plot_meters === '' || b.plot_meters === null) next.plot_meters = null;
    else { const v = Math.round(num(b.plot_meters) * 100) / 100; if (!(v > 0 && v <= 100000)) throw new HttpError(400, 'bad_number'); next.plot_meters = v; }
  }
  if (has('plot_width')) {
    if (b.plot_width === '' || b.plot_width === null) next.plot_width = null;
    else { const v = Math.round(num(b.plot_width) * 100) / 100; if (!PLOT_WIDTHS.includes(v)) throw new HttpError(400, 'bad_number'); next.plot_width = v; }
  }
  if (has('plot_comment')) next.plot_comment = str(b.plot_comment, 2000);
  if (next.plot_need !== 1) { next.plot_material = ''; next.plot_item = ''; next.plot_meters = null; next.plot_comment = ''; }
  if (next.plot_material !== 'oracal') next.plot_item = '';
  if (!next.plot_material) next.plot_width = null;
  // Оракал в плотерной резке — цвет из того же списка, что у акрила
  if (has('plot_item') && next.plot_item && !ACRYL_COLORS.includes(next.plot_item)) throw new HttpError(400, 'bad_request');
  for (const sec of ['print', 'cut', 'plot']) {
    if (has(sec + '_qty')) next[sec + '_qty'] = matQty(b[sec + '_qty']);
    if (next[sec + '_need'] !== 1) next[sec + '_qty'] = null;
  }
}
// Количество материала — больше нуля, до сотых
function matQty(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Math.round(num(v) * 100) / 100;
  if (!(n > 0 && n <= 100000)) throw new HttpError(400, 'bad_number');
  return n;
}
// Дополнительные материалы заказа: {print: [...], cut: [...], plot: [...]} (у каждого — те же поля, что у основного)
function moreOf(l) {
  let v = {};
  try { v = JSON.parse(l.prod_more || '{}') || {}; } catch {}
  return Object.fromEntries(['print', 'cut', 'plot'].map((sec) => [sec, l[sec + '_need'] === 1 && Array.isArray(v[sec]) ? v[sec] : []]));
}
const moreFor = (l, secs) => { const m = moreOf(l); return Object.fromEntries(secs.map((sec) => [sec, m[sec]])); };
function cleanMore(v, needs) {
  const src = v && typeof v === 'object' && !Array.isArray(v) ? v : {}, out = {}, used = new Set();
  for (const sec of ['print', 'cut', 'plot']) {
    if (needs[sec + '_need'] !== 1 || !Array.isArray(src[sec])) continue;
    const list = src[sec].slice(0, 20).filter((x) => x && typeof x === 'object' && x[sec + '_material']).map((x) => {
      const d = {};
      applyProdFields(d, { ...Object.fromEntries(EXTRA_SECTIONS[sec].keys.filter((k) => k in x).map((k) => [k, x[k]])), [sec + '_need']: 1 });
      // uid — постоянный номер материала: по нему калькуляция находит свой материал
      const uid = typeof x.uid === 'string' && /^[a-z0-9]{4,16}$/.test(x.uid) && !used.has(x.uid) ? x.uid : crypto.randomBytes(5).toString('hex');
      used.add(uid);
      return { uid, ...Object.fromEntries(EXTRA_SECTIONS[sec].keys.filter((k) => d[k] !== '' && d[k] != null).map((k) => [k, d[k]])) };
    });
    if (list.length) out[sec] = list;
  }
  return Object.keys(out).length ? JSON.stringify(out) : '';
}
// ---------- Калькуляция по материалам заказа ----------
const r4 = (v) => Math.round(v * 10000) / 10000;
// Материалы заказа: ключ → количество и описание (sig: всё, кроме количества и комментария)
function calcMats(l) {
  const out = new Map();
  for (const sec of ['print', 'cut', 'plot']) {
    if (l[sec + '_need'] !== 1) continue;
    [l, ...moreOf(l)[sec]].forEach((x, i) => {
      if (!x[sec + '_material']) return;
      const sig = EXTRA_SECTIONS[sec].keys.filter((k) => !/_(need|qty|comment)$/.test(k)).map((k) => x[k] ?? '').join('|');
      out.set(i ? `${sec}:${x.uid || 'n' + i}` : sec, { qty: x[sec + '_qty'] || null, sig });
    });
  }
  return out;
}
// Количество позиции по материалу: м² — ширина × высота × штуки (нет размера — 0), остальное — расход на 1 шт × штуки
function matCalc(b, unit, pcs) {
  if (isSqm(unit)) {
    const z = sqmSize({ size_w: b.size_w, size_h: b.size_h }, unit, 0);
    return { size_w: z.size_w, size_h: z.size_h, pcs, per_unit: null, qty: z.size_w && z.size_h ? r4(z.size_w * z.size_h * pcs) : 0 };
  }
  const per = r4(num(b.per_unit == null || b.per_unit === '' ? 1 : b.per_unit));
  if (!(per > 0 && per <= 100000)) throw new HttpError(400, 'calc_per');
  return { size_w: null, size_h: null, pcs: null, per_unit: per, qty: r4(per * pcs) };
}
// Сколько штук посчитано в позиции
const itemPcs = (it) => (it.per_unit ? r4(it.qty / it.per_unit) : it.pcs);
// Состояние позиции: ok; size — не указан размер; gone — материала в заказе уже нет; changed — материал поменяли; qty — количество другое
function itemMatState(it, mats) {
  if (!it.mat_key) return '';
  const m = mats.get(it.mat_key);
  if (!m) return 'gone';
  if (m.sig !== it.mat_sig) return 'changed';
  if (!it.per_unit && !(it.size_w && it.size_h)) return 'size';
  return m.qty && matCalc(it, it.unit, m.qty).qty === it.qty ? 'ok' : 'qty';
}
const leadItems = (id) => db.prepare('SELECT * FROM lead_items WHERE lead_id = ? ORDER BY id').all(id);
// (наличные не считаются: чека с суммой нет, поэтому калькуляция сверяется до самого создания проекта)
const hasReceipts = (id) => !!db.prepare("SELECT 1 FROM lead_receipts WHERE lead_id = ? AND file <> ''").get(id);
// Количество в заказе изменилось — калькуляция пересчитывается (после первого чека — уже нет)
function syncCalc(id) {
  if (hasReceipts(id)) return 0;
  const mats = calcMats(getLead(id));
  let n = 0;
  for (const it of leadItems(id)) {
    const m = it.mat_key && mats.get(it.mat_key);
    if (!m || !m.qty) continue;
    const c = matCalc(it, it.unit, m.qty);
    if (c.qty === it.qty && c.pcs === it.pcs) continue;
    db.prepare('UPDATE lead_items SET qty = ?, pcs = ? WHERE id = ?').run(c.qty, c.pcs, it.id);
    n++;
  }
  return n;
}
// Все материалы заказа посчитаны? У заказа с чеком количество уже не сверяется
function requireCalc(lead) {
  if (!lead.calc_check) return;
  requireServices(lead);
  const mats = calcMats(lead), paid = hasReceipts(lead.id);
  const st = leadItems(lead.id).map((it) => ({ key: it.mat_key, state: itemMatState(it, mats) })).filter((x) => x.key);
  const good = (x) => x.state === 'ok' || (paid && x.state === 'qty');
  if (st.some((x) => !good(x)) || [...mats.keys()].some((k) => !st.some((x) => x.key === k))) throw new HttpError(409, 'calc_incomplete');
}
// Нужна услуга дизайнера — должна быть выбрана хотя бы одна услуга: печать, резка или плотерная резка
const hasService = (l) => l.print_need === 1 || l.cut_need === 1 || l.plot_need === 1;
function requireServices(l) {
  if (l.design_need === 1 && !hasService(l)) throw new HttpError(409, 'services_required');
}
// Кому дизайнер может отправить файл: печатнику — если выбрана печать или плотерная резка, фрезеровщику / лазерщику — если резка
// (учитываются и материалы, добавленные менеджером после оплаты). Принятые раньше заказы без этих ответов — обоим.
// Печать делится на две части: бумага A4 — только дизайнеру, всё остальное — печатнику
function printPart(l, a4) {
  const list = l.print_need === 1 ? [l, ...moreOf(l).print].filter((x) => x.print_material && (x.print_material === 'a4') === a4) : [];
  const m = list[0] || {};
  return { print_need: list.length ? 1 : l.print_need === 1 ? 0 : l.print_need ?? null, print_material: m.print_material || '', print_width: m.print_width ?? null, print_back: m.print_back || '',
    print_color: m.print_color || '', print_feature: m.print_feature || '', print_qty: m.print_qty ?? null, print_comment: list.length ? l.print_comment || '' : '', more: list.slice(1) };
}
const hasA4 = (l) => printPart(l, true).print_need === 1;
// Есть ли работа печатнику: печать (кроме бумаги A4) или плотерная резка
const printerWork = (l) => l.plot_need === 1 || printPart(l, false).print_need === 1 || (l.print_need === 1 && !hasA4(l));
const partChanged = (cur, next, a4) => JSON.stringify(printPart(cur, a4)) !== JSON.stringify(printPart(next, a4));
// В заказе только бумага A4: файл никому не отправляется, дизайнер завершает сам
const a4Only = (l) => hasA4(l) && !serviceTargets(l).length;
function serviceTargets(l) {
  if (l.status === 'won' && !hasService(l)) return [...DESIGN_TARGETS];
  const added = db.prepare("SELECT DISTINCT target FROM lead_notes WHERE lead_id = ? AND kind = 'to_prod' AND data <> ''").all(l.id).map((x) => x.target);
  return DESIGN_TARGETS.filter((x) => added.includes(x) || (x === 'printer' ? printerWork(l) : l.cut_need === 1));
}
function requireService(l, target) {
  if (!serviceTargets(l).includes(target)) throw new HttpError(409, 'service_off_' + target);
}
const prodSectionChanged = (cur, next, sec) => EXTRA_SECTIONS[sec].keys.some((k) => (next[k] ?? '') !== (cur[k] ?? ''))
  || JSON.stringify(moreOf(cur)[sec]) !== JSON.stringify(moreOf(next)[sec]);
// Заказ уже на производстве — изменения видит получатель: значок, а если он закончил — заказ снова «Новый»
function notifyProd(cur, next, u) {
  const targets = !cur.prod_status ? [] : DESIGN_TARGETS.filter((tg) => Object.entries(EXTRA_SECTIONS)
    .some(([sec, x]) => x.target === tg && (sec === 'print' ? partChanged(cur, next, false) : prodSectionChanged(cur, next, sec))));
  for (const tg of targets) {
    if (tg === 'printer' ? printerWork(next) : next.cut_need === 1) renewProd(cur, tg);
    leadEvent(cur.id, u.id, 'prod_edited', tg);
  }
  return targets;
}
// Печать заменили на бумагу A4, а печатник ещё не начал — заказ у него пропадает (остаётся фрезеровщик, если он есть)
function dropPrinter(id) {
  const l = getLead(id);
  if (!hasA4(l) || printerWork(l) || l.design_target !== 'printer' || l.prod_status !== 'new') return;
  if (db.prepare("SELECT 1 FROM lead_notes WHERE lead_id = ? AND kind = 'to_prod' AND target = 'printer'").get(id)) return;
  const r = db.prepare("SELECT * FROM lead_prod WHERE lead_id = ? AND kind = 'cutter' AND status <> ''").get(id);
  db.prepare('UPDATE leads SET design_target = ?, design_targets = ?, prod_status = ?, prod_sent_at = ?, prod_done_at = ?, prod_user_id = ? WHERE id = ?')
    .run(r ? 'cutter' : '', r ? 'cutter' : '', r ? r.status : '', r ? r.sent_at : '', r ? r.done_at : '', r ? r.user_id : null, id);
  if (r) db.prepare("DELETE FROM lead_prod WHERE lead_id = ? AND kind = 'cutter'").run(id);
}
// Дополнительная информация менеджера: section → поля формы и получатель (печать и плотерная резка — печатнику, резка — фрезеровщику / лазерщику)
const EXTRA_SECTIONS = {
  print: { target: 'printer', keys: ['print_need', 'print_material', 'print_width', 'print_color', 'print_back', 'print_feature', 'print_qty', 'print_comment'] },
  plot: { target: 'printer', keys: ['plot_need', 'plot_material', 'plot_item', 'plot_width', 'plot_qty', 'plot_comment'] },
  cut: { target: 'cutter', keys: ['cut_need', 'cut_material', 'cut_item', 'cut_thickness', 'cut_qty', 'cut_comment'] },
};
function extraProdData(section, b) {
  const d = {};
  applyProdFields(d, { ...Object.fromEntries(EXTRA_SECTIONS[section].keys.filter((k) => k in b).map((k) => [k, b[k]])), [section + '_need']: 1 });
  const need = (ok, code) => { if (!ok) throw new HttpError(400, code); };
  if (section === 'print') {
    need(d.print_material, 'print_material_required');
    if (d.print_material === 'a4') need(d.print_feature, 'paper_type_required');
    else need(d.print_width, 'print_width_required');
    if (d.print_material === 'oracal') need(d.print_color, 'print_color_required');
    if (d.print_material === 'oracal' && d.print_color !== 'white') need(d.print_feature, 'print_feature_required');
    else if (!['tumanka', 'a4'].includes(d.print_material)) need(d.print_back, 'print_back_required');
  } else if (section === 'cut') {
    need(d.cut_material, 'cut_material_required');
    if (d.cut_material !== 'foamex') need(d.cut_item, 'cut_item_required');
    if (['foamex', 'acrylic'].includes(d.cut_material)) need(d.cut_thickness, 'cut_thickness_required');
  } else {
    need(d.plot_material, 'plot_material_required');
    if (d.plot_material === 'oracal') need(d.plot_item, 'oracal_color_required');
    need(d.plot_width, 'print_width_required');
  }
  need(d[section + '_qty'], 'mat_qty_required');
  return { section, ...Object.fromEntries(EXTRA_SECTIONS[section].keys.filter((k) => d[k] !== '' && d[k] != null).map((k) => [k, d[k]])) };
}
// Текст для заметок проекта: «Печать: Баннер, ширина 3,2 м», «Резка: Акрил — …»
const printText1 = (l) => (l.print_need === 1 && l.print_material ? `Печать: ${PRINT_MAT_RU[l.print_material] || l.print_material}${l.print_width ? `, ширина ${String(l.print_width).replace('.', ',')} м` : ''}${l.print_color ? `, цвет ${ACRYL_COLOR_RU[l.print_color] || l.print_color}` : ''}${l.print_back ? `, ${PRINT_BACK_RU[l.print_back]}` : ''}${l.print_feature ? `, ${PRINT_FEATURE_RU[l.print_feature]}` : ''}` : '');
const cutText1 = (l) => (l.cut_need === 1 && l.cut_material ? `Резка: ${CUT_MAT_RU[l.cut_material] || l.cut_material}${l.cut_item ? ` — ${['acrylic', 'alucobond'].includes(l.cut_material) && ACRYL_COLOR_RU[l.cut_item] ? `цвет ${ACRYL_COLOR_RU[l.cut_item]}` : l.cut_item}` : ''}${l.cut_thickness ? `, ${String(l.cut_thickness).replace('.', ',')} мм` : ''}` : '');
const plotText1 = (l) => (l.plot_need === 1 && l.plot_material ? `Плотерная резка: ${PLOT_MAT_RU[l.plot_material] || l.plot_material}${l.plot_item ? ` — ${ACRYL_COLOR_RU[l.plot_item] ? `цвет ${ACRYL_COLOR_RU[l.plot_item]}` : l.plot_item}` : ''}${l.plot_width ? `, ширина ${String(l.plot_width).replace('.', ',')} м` : ''}${l.plot_meters ? `, ${String(l.plot_meters).replace('.', ',')} м` : ''}` : '');
// Все материалы раздела с количеством — каждый с новой строки
const matTexts = (one, sec) => (l) => [l, ...moreOf(l)[sec].map((x) => ({ [sec + '_need']: 1, ...x }))]
  .map((x) => { const s = one(x), q = x[sec + '_qty']; return s && q ? `${s}, количество ${String(q).replace('.', ',')}` : s; }).filter(Boolean).join('\n');
const printText = matTexts(printText1, 'print'), cutText = matTexts(cutText1, 'cut'), plotText = matTexts(plotText1, 'plot');
// «2,2 × 2,8 м = 6,16 м²»
const SIZE_KEYS = ['size_name', 'size_w', 'size_h', 'size_extra', 'size2_w', 'size2_h'];
// Название материала, основной размер (м) и дополнительный (см) — у заказа и у каждого дополнительного материала
function applySize(next, b) {
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  if (has('size_name')) next.size_name = str(b.size_name, 200);
  for (const [k, max, step] of [['size_w', 1000, 1000], ['size_h', 1000, 1000], ['size2_w', 100000, 10], ['size2_h', 100000, 10]]) if (has(k)) {
    if (b[k] === '' || b[k] === null) { next[k] = null; continue; }
    const v = Math.round(num(b[k]) * step) / step;
    if (!(v > 0 && v <= max)) throw new HttpError(400, 'bad_number');
    next[k] = v;
  }
  if (has('size_extra')) next.size_extra = b.size_extra === '' || b.size_extra === null ? null : (b.size_extra === true || b.size_extra === 1 || b.size_extra === '1' ? 1 : 0);
  if (next.size_extra !== 1) { next.size2_w = null; next.size2_h = null; }
}
function cleanSizeMore(v) {
  const list = (Array.isArray(v) ? v : []).slice(0, 20).filter((x) => x && typeof x === 'object').map((x) => {
    const d = {};
    applySize(d, x);
    return Object.fromEntries(SIZE_KEYS.filter((k) => d[k] !== '' && d[k] != null).map((k) => [k, d[k]]));
  }).filter((x) => x.size_name || x.size_w || x.size_h || x.size2_w || x.size2_h);
  return list.length ? JSON.stringify(list) : '';
}
function sizeMoreOf(l) {
  try { const v = JSON.parse(l.size_more || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
const sizeBlocks = (l) => [l, ...sizeMoreOf(l)];
// Несколько материалов — каждый с новой строки: «Баннер: 2,2 × 2,8 м = 6,16 м²»
const sizesText = (l) => sizeBlocks(l).map((x) => [x.size_name, x.size_w && x.size_h ? sizeText1(x) : ''].filter(Boolean).join(': ')).filter(Boolean).join('\n');
// Дополнительный размер (см) прибавляется к основному: ширина к ширине, высота к высоте.
// «5 × 6 м + 50 × 30 см = 5,5 × 6,3 м = 34,65 м²»
function sizeText1(l) {
  if (!(l.size_extra === 1 && (l.size2_w || l.size2_h))) return `${sqmFmt(l.size_w)} × ${sqmFmt(l.size_h)} м = ${sqmFmt(l.size_w * l.size_h)} м²`;
  const f4 = (v) => String(r4(v)).replace('.', ',');
  const w = r4(l.size_w + (l.size2_w || 0) / 100), h = r4(l.size_h + (l.size2_h || 0) / 100);
  return `${f4(l.size_w)} × ${f4(l.size_h)} м + ${f4(l.size2_w || 0)} × ${f4(l.size2_h || 0)} см = ${f4(w)} × ${f4(h)} м = ${f4(w * h)} м²`;
}
// Готовый дизайн от менеджера без услуги дизайнера: картинки автоматически попадают в КП заказа
function syncSampleToOffer(leadId) {
  const lead = db.prepare('SELECT id, status, offer, design_need, design_sample FROM leads WHERE id = ?').get(leadId);
  if (!lead || lead.status === 'won' || lead.design_need !== 0 || lead.design_sample !== 1) return;
  const files = db.prepare("SELECT * FROM lead_design_files WHERE lead_id = ? AND kind = 'sample' AND kp_photo_id IS NULL ORDER BY id").all(leadId)
    .filter((f) => PHOTO_TYPES[f.mime]);
  if (!files.length) return;
  let o = {};
  try { o = lead.offer ? JSON.parse(lead.offer) || {} : {}; } catch {}
  o.images = Array.isArray(o.images) ? o.images : [];
  for (const f of files) {
    if (o.images.length >= 20) break;
    const copy = `l${leadId}-${crypto.randomBytes(8).toString('hex')}${path.extname(f.file)}`;
    try { fs.copyFileSync(path.join(UPLOADS, path.basename(f.file)), path.join(UPLOADS, copy)); } catch { continue; }
    const pid = Number(db.prepare("INSERT INTO lead_photos (lead_id, file, mime, original_name, uploaded_by, purpose) VALUES (?, ?, ?, ?, ?, 'sample_kp')")
      .run(leadId, copy, f.mime, f.original_name, f.uploaded_by).lastInsertRowid);
    db.prepare('UPDATE lead_design_files SET kp_photo_id = ? WHERE id = ?').run(pid, f.id);
    o.images.push({ photo_id: pid, caption: '' });
  }
  db.prepare('UPDATE leads SET offer = ? WHERE id = ?').run(JSON.stringify(cleanOffer(o)), leadId);
}
const DESIGN_TARGETS = ['printer', 'cutter'];
// Кому дизайнер отправляет финальный файл: один или оба получателя (печатник всегда первый — основной)
const targetsOf = (l) => {
  const s = String(l.design_targets || '').split(',').filter((x) => DESIGN_TARGETS.includes(x));
  return s.length ? DESIGN_TARGETS.filter((x) => s.includes(x)) : (DESIGN_TARGETS.includes(l.design_target) ? [l.design_target] : []);
};
const commentFor = (l, kind) => String((kind === 'cutter' ? l.design_comment_cut : l.design_comment) || '');
// ---------- Дизайн ----------
// Менеджер отмечает «Нужна услуга дизайна» и отправляет заказ дизайнеру. Дизайнер видит только данные заказа
// (без клиента): что договорились, размеры, срок, пример дизайна. Этапы у дизайнера:
// new — новый → kp — дизайн для КП (картинки сразу попадают в КП заказа) → final — финальный дизайн (CorelDRAW) → done — готов.
const DESIGN_FLOW = { new: ['kp'], kp: ['final'], final: ['done'], done: [] };
// Пример дизайна: картинки, PDF, CorelDRAW и другие файлы (неизвестные типы только скачиваются)
const INLINE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
async function readUpload(req, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw new HttpError(413, 'too_large');
    chunks.push(chunk);
  }
  if (!size) throw new HttpError(400, 'bad_file');
  return Buffer.concat(chunks);
}
const uploadName = (req) => { try { return decodeURIComponent(String(req.headers['x-file-name'] || '')).slice(0, 200); } catch { return ''; } };
// Сохранить файл дизайна (пример или финальный); тип проверяется по содержимому для PDF и CDR
const checkDesignHead = (mime, head) => {
  if ((mime === 'application/pdf' && head.subarray(0, 5).toString('latin1') !== '%PDF-')
    || (mime === CDR_MIME && !isCdr(head)) || (mime === AI_MIME && !isAi(head))) throw new HttpError(415, 'bad_design');
};
// check — повторная проверка после загрузки: пока большой файл шёл, заказ мог измениться
function saveDesignFile(req, up, leadId, kind, u, check) {
  try {
    if (check) check();
    return storeDesignFile(req, up, leadId, kind, u);
  } catch (err) { dropFile(up.path); throw err; }
}
function storeDesignFile(req, up, leadId, kind, u) {
  const original = uploadName(req);
  let mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (/\.cdr$/i.test(original)) mime = CDR_MIME;
  if (/\.ai$/i.test(original)) mime = AI_MIME;
  let ext = DESIGN_TYPES[mime];
  checkDesignHead(mime, up.head);
  if (!ext) {
    // Финальный дизайн — только CorelDRAW, Illustrator, PDF или картинка; пример — любой файл (скачивается)
    if (kind === 'final') throw new HttpError(415, 'bad_design_final');
    const e = path.extname(original).toLowerCase();
    ext = /^\.[a-z0-9]{1,6}$/.test(e) ? e : '.bin';
    mime = 'application/octet-stream';
  }
  const file = `d${leadId}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  keepUpload(up, file);
  const { lastInsertRowid } = db.prepare('INSERT INTO lead_design_files (lead_id, kind, file, mime, original_name, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(leadId, kind, file, mime, original, u.id);
  return Number(lastInsertRowid);
}
// Дополнительная информация заказа с файлами; targets — только записи для этих получателей
function notesOf(leadId, kinds, targets = null) {
  const files = db.prepare("SELECT id, note_id, mime, original_name, created_at FROM lead_design_files WHERE lead_id = ? AND kind = 'extra' ORDER BY id").all(leadId);
  return db.prepare('SELECT n.*, u.name AS user_name FROM lead_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.lead_id = ? ORDER BY n.id').all(leadId)
    .filter((n) => kinds.includes(n.kind) && (!targets || targets.includes(n.target)))
    .map((n) => ({ id: n.id, kind: n.kind, target: n.target, text: n.text, data: n.data ? JSON.parse(n.data) : null, user_name: n.user_name || '', created_at: n.created_at, files: files.filter((f) => f.note_id === n.id) }));
}
function addNote(leadId, kind, target, text, u, data = '') {
  return Number(db.prepare('INSERT INTO lead_notes (lead_id, kind, target, text, user_id, data) VALUES (?, ?, ?, ?, ?, ?)').run(leadId, kind, target, text, u.id, data).lastInsertRowid);
}
function designFilesOf(leadId) {
  const files = db.prepare('SELECT id, kind, mime, original_name, created_at, target FROM lead_design_files WHERE lead_id = ? ORDER BY id').all(leadId);
  return {
    design_samples: files.filter((x) => x.kind === 'sample'),
    design_finals: files.filter((x) => x.kind === 'final'),
    prod_results: files.filter((x) => x.kind === 'result'),
    design_kp: db.prepare("SELECT id, mime, original_name, created_at, kp_sent, variant FROM lead_photos WHERE lead_id = ? AND purpose = 'design_kp' ORDER BY id").all(leadId),
  };
}
const canDesign = (u) => canSection(u, 'design');
const DESIGN_SQL = `SELECT l.id, l.service, l.details, l.sizes, l.prod_days, l.install, l.design_sample, l.design_status, l.design_sent_at,
    l.design_done_at, l.status, l.size_name, l.size_more, l.size_w, l.size_h, l.size_extra, l.size2_w, l.size2_h, l.print_need, l.print_material, l.print_width, l.print_back, l.print_color, l.print_feature, l.cut_need, l.cut_material, l.cut_item, l.cut_thickness, l.plot_need, l.plot_material, l.plot_item, l.plot_meters, l.plot_width, l.print_comment, l.cut_comment, l.plot_comment, l.print_qty, l.prod_more, l.design_target, l.design_targets, l.design_comment, l.design_comment_cut, m.first_name AS manager_first, m.last_name AS manager_last, m.name AS manager_name, d.name AS designer_name,
    (SELECT MAX(created_at) FROM lead_notes n WHERE n.lead_id = l.id AND n.kind = 'to_design') AS note_in_at,
    (SELECT COUNT(*) FROM lead_photos ph WHERE ph.lead_id = l.id AND ph.purpose = 'design_kp' AND ph.kp_sent = 1) AS kp_sent_n, l.design_confirmed_at AS confirmed_at,
    (SELECT MAX(created_at) FROM lead_notes n WHERE n.lead_id = l.id AND n.kind = 'to_prod' AND n.data = '') AS note_out_at
  FROM leads l LEFT JOIN users m ON m.id = l.manager_id LEFT JOIN users d ON d.id = l.designer_id`;
// Детали печати, резки и плотерной резки (для профиля клиента); дизайнеру они не отдаются
const prodDetails = (l) => ({ print_need: l.print_need, print_material: l.print_material, print_width: l.print_width, print_back: l.print_back, print_color: l.print_color, print_feature: l.print_feature,
  cut_need: l.cut_need, cut_material: l.cut_material, cut_item: l.cut_item, cut_thickness: l.cut_thickness,
  plot_need: l.plot_need, plot_material: l.plot_material, plot_item: l.plot_item, plot_meters: l.plot_meters, plot_width: l.plot_width,
  print_comment: l.print_comment || '', cut_comment: l.cut_comment || '', plot_comment: l.plot_comment || '',
  print_qty: l.print_qty, cut_qty: l.cut_qty, plot_qty: l.plot_qty, prod_more: moreOf(l) });
// Бумага A4 из раздела печати — её видит только дизайнер
const a4View = (l) => { const { more, ...d } = printPart(l, true); return d.print_need === 1 ? { ...d, prod_more: { print: more } } : null; };
// Данные для дизайнера: без имени, телефона, компании и адреса клиента
const designView = (l) => ({
  id: l.id, service: l.service, details: l.details, sizes: l.sizes, prod_days: l.prod_days, install: l.install, design_sample: l.design_sample,
  design_status: l.design_status, design_sent_at: l.design_sent_at, design_done_at: l.design_done_at, lead_lost: l.status === 'lost', size_name: l.size_name, size_more: sizeMoreOf(l), size_w: l.size_w, size_h: l.size_h, size_extra: l.size_extra, size2_w: l.size2_w, size2_h: l.size2_h, design_target: l.design_target, design_targets: targetsOf(l), design_comment: l.design_comment, design_comment_cut: l.design_comment_cut || '',
  manager_name: fullName(l.manager_first, l.manager_last) || l.manager_name || '', designer_name: l.designer_name || '',
  kp_sent: Number(l.kp_sent_n) > 0, kp_confirmed: !!l.confirmed_at, a4: a4View(l),
  new_info: !!l.note_in_at && (l.design_status === 'done' || l.design_status === 'final') && l.note_in_at > (l.design_status === 'done' ? l.design_done_at : '') && l.note_in_at > (l.note_out_at || ''),
});
// Сколько процентов заказа оплачено (без чека — 0) и когда менеджер подтвердил дизайн клиента
function payInfo(leadId) {
  const l = db.prepare('SELECT pay_percent, design_confirmed_at FROM leads WHERE id = ?').get(leadId);
  const hasReceipt = !!db.prepare('SELECT 1 FROM lead_receipts WHERE lead_id = ?').get(leadId);
  return { paid_pct: !hasReceipt ? 0 : paidInFull(leadId) ? 100 : Number(l.pay_percent) || 0, design_confirmed_at: l.design_confirmed_at || '' };
}
const confirmedIds = (leadId) => {
  try { const v = JSON.parse((db.prepare('SELECT design_confirmed FROM leads WHERE id = ?').get(leadId) || {}).design_confirmed || '[]'); return Array.isArray(v) ? v.map(Number) : []; } catch { return []; }
};
function confirmedPhotos(leadId) {
  const ids = confirmedIds(leadId);
  if (!ids.length) return [];
  return db.prepare(`SELECT id, mime, original_name, created_at FROM lead_photos WHERE lead_id = ? AND id IN (${ids.map(() => '?').join(', ')}) ORDER BY id`).all(leadId, ...ids);
}
function designLead(req, id) {
  const u = requireSection(req, 'design');
  const lead = db.prepare(`${DESIGN_SQL} WHERE l.id = ? AND l.design_status <> ''`).get(id);
  if (!lead) throw new HttpError(404, 'not_found');
  return { u, lead };
}
route('GET', '/api/design', (req) => {
  const u = requireSection(req, 'design');
  const hot = unseenLeads(u, 'design'), hotTab = unseenLeads(u, 'design', true);
  return db.prepare(`${DESIGN_SQL} WHERE l.design_status <> '' ORDER BY l.id DESC`).all().map((l) => ({ ...designView(l), unseen: hot.get(l.id) || 0, unseen_tab: hotTab.has(l.id) }));
});
route('GET', '/api/design/:id', (req, p) => {
  const { u, lead } = designLead(req, p.id);
  markSeenLeads(u, 'design', [lead.id]);
  return { ...designView(lead), service_targets: serviceTargets(getLead(lead.id)), a4_only: a4Only(getLead(lead.id)), project_done: projectDone(lead.id), ...designFilesOf(lead.id), ...payInfo(lead.id), confirmed: confirmedPhotos(lead.id), notes: notesOf(lead.id, ['to_design', 'to_prod']).filter((n) => !n.data) };
});
// Переход по этапам: «Готов дизайн к КП» и «Готов финальный дизайн» требуют загруженных файлов
route('POST', '/api/design/:id/stage', async (req, p) => {
  const { u, lead } = designLead(req, p.id);
  const { stage } = await readBody(req);
  if (!(DESIGN_FLOW[lead.design_status] || []).includes(stage)) throw new HttpError(409, 'bad_stage');
  if (stage === 'final' && lead.design_status === 'kp' && !db.prepare("SELECT 1 FROM lead_photos WHERE lead_id = ? AND purpose = 'design_kp' AND kp_sent = 1").get(lead.id)) throw new HttpError(409, 'design_kp_required');
  // К отправке файла на печать/резку — только после подтверждения дизайна менеджером и оплаты заказа
  if (stage === 'final' && !payInfo(lead.id).design_confirmed_at) throw new HttpError(409, 'design_confirm_required');
  if (stage === 'final' && !(payInfo(lead.id).paid_pct > 0)) throw new HttpError(409, 'design_payment_required');
  // Только бумага A4 — отправлять некому: печатник заказ не получает
  const own = stage === 'done' && a4Only(getLead(lead.id)), targets = own ? [] : targetsOf(lead);
  if (own) db.prepare("UPDATE leads SET design_target = '', design_targets = '' WHERE id = ?").run(lead.id);
  if (stage === 'done' && !own && !targets.length) throw new HttpError(409, 'design_target_required');
  if (stage === 'done') for (const tg of targets) {
    requireService(getLead(lead.id), tg);
    if (!db.prepare("SELECT 1 FROM lead_design_files WHERE lead_id = ? AND kind = 'final' AND target IN (?, '')").get(lead.id, tg)) throw new HttpError(409, 'design_final_required_' + tg);
  }
  db.prepare(`UPDATE leads SET design_status = ?, designer_id = COALESCE(designer_id, ?), design_done_at = ${stage === 'done' ? "datetime('now')" : "''"} WHERE id = ?`).run(stage, u.id, lead.id);
  // Дизайн готов — заказ поступает печатнику или фрезеровщику/лазерщику; вернули на доработку, а его ещё не взяли — убираем
  if (stage === 'done' && !own) {
    db.prepare("UPDATE leads SET design_target = ?, prod_status = 'new', prod_sent_at = datetime('now') WHERE id = ? AND prod_status = ''").run(targets[0], lead.id);
    // Второй получатель (фрезеровщик / лазерщик) — своё состояние производства
    for (const tg of targets.slice(1)) {
      db.prepare(`INSERT INTO lead_prod (lead_id, kind, status, sent_at) VALUES (?, ?, 'new', datetime('now'))
        ON CONFLICT(lead_id, kind) DO UPDATE SET status = 'new', sent_at = excluded.sent_at, done_at = '' WHERE status IN ('', 'done')`).run(lead.id, tg);
    }
  } else db.prepare("UPDATE leads SET prod_status = '', prod_sent_at = '' WHERE id = ? AND prod_status = 'new'").run(lead.id);
  leadEvent(lead.id, u.id, 'design', stage);
  if (own) autoFinish(lead.id, u.id);
  return { ok: true };
});
// Дизайн для КП: картинка сразу добавляется в изображения КП заказа (пока заказ не принят)
route('POST', '/api/design/:id/kp', async (req, p) => {
  const { u, lead } = designLead(req, p.id);
  if (!['kp', 'final'].includes(lead.design_status)) throw new HttpError(409, 'bad_stage');
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = PHOTO_TYPES[mime];
  if (!ext) throw new HttpError(415, 'bad_image');
  const vq = new URL(req.url, 'http://x').searchParams.get('variant');
  const variant = vq == null || vq === '' ? null : Number(vq);
  if (variant !== null && ![1, 2, 3].includes(variant)) throw new HttpError(400, 'bad_request');
  const data = await readUpload(req, 15 * 1024 * 1024);
  const file = `l${lead.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), data);
  const original = uploadName(req);
  if (variant !== null) for (const old of db.prepare("SELECT * FROM lead_photos WHERE lead_id = ? AND purpose = 'design_kp' AND variant = ?").all(lead.id, variant)) dropDesignKp(old);
  const id = Number(db.prepare("INSERT INTO lead_photos (lead_id, file, mime, original_name, uploaded_by, purpose, kp_sent, variant) VALUES (?, ?, ?, ?, ?, 'design_kp', 0, ?)")
    .run(lead.id, file, mime, original, u.id, variant).lastInsertRowid);
  return { id };
});
// Отправить загруженные изображения менеджеру: они добавляются в КП заказа, подтверждение менеджера сбрасывается
route('POST', '/api/design/:id/kp-send', (req, p) => {
  const { u, lead } = designLead(req, p.id);
  if (!['kp', 'final'].includes(lead.design_status)) throw new HttpError(409, 'bad_stage');
  const fresh = db.prepare("SELECT id FROM lead_photos WHERE lead_id = ? AND purpose = 'design_kp' AND kp_sent = 0 ORDER BY id").all(lead.id);
  if (!fresh.length) throw new HttpError(409, 'design_kp_required');
  // Клиенту всегда предлагаются три варианта: 1, 2 и 3
  if (db.prepare("SELECT COUNT(DISTINCT variant) AS c FROM lead_photos WHERE lead_id = ? AND purpose = 'design_kp' AND variant IN (1, 2, 3)").get(lead.id).c < 3) throw new HttpError(409, 'design_kp_three');
  const cur = getLead(lead.id);
  if (cur.status !== 'won') {
    let o = {};
    try { o = cur.offer ? JSON.parse(cur.offer) || {} : {}; } catch {}
    o.images = Array.isArray(o.images) ? o.images : [];
    for (const ph of fresh) if (o.images.length < 20) o.images.push({ photo_id: ph.id, caption: '' });
    if (lead.design_status === 'kp') o.images.forEach((im) => { if (im) delete im.hidden; });
    // Варианты дизайна — по порядку: Вариант 1, 2, 3
    const vars = Object.fromEntries(db.prepare("SELECT id, variant FROM lead_photos WHERE lead_id = ? AND purpose = 'design_kp' AND variant IS NOT NULL").all(lead.id).map((r) => [r.id, r.variant]));
    o.images = o.images.map((im, i) => [im, i]).sort((x, y) => ((vars[Number(x[0].photo_id)] || 0) - (vars[Number(y[0].photo_id)] || 0)) || x[1] - y[1]).map(([im]) => im);
    db.prepare('UPDATE leads SET offer = ? WHERE id = ?').run(JSON.stringify(cleanOffer(o)), lead.id);
  }
  db.prepare("UPDATE lead_photos SET kp_sent = 1 WHERE lead_id = ? AND purpose = 'design_kp' AND kp_sent = 0").run(lead.id);
  if (lead.design_status === 'kp') db.prepare("UPDATE leads SET design_confirmed = '', design_confirmed_at = '' WHERE id = ?").run(lead.id);
  leadEvent(lead.id, u.id, 'design_kp_sent', String(fresh.length));
  return { ok: true, sent: fresh.length };
});
// Менеджер выбрал в КП изображения, которые утвердил клиент, и отправил их дизайнеру
route('POST', '/api/leads/:id/design-confirm', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(p.id);
  if (lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  if (projectDone(lead.id)) throw new HttpError(409, 'project_done');
  // Отправить дизайнеру утверждённые изображения можно на любом этапе дизайна (заказ уже у дизайнера)
  if (!lead.design_status) throw new HttpError(409, 'design_not_sent');
  const b = await readBody(req);
  // Клиент выбирает один вариант дизайна
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map(Number).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 1)
    .filter((x) => db.prepare('SELECT 1 FROM lead_photos WHERE id = ? AND lead_id = ?').get(x, lead.id));
  if (!ids.length) throw new HttpError(409, 'design_confirm_empty');
  if (ids.length > 1) throw new HttpError(409, 'design_confirm_one');
  db.prepare("UPDATE leads SET design_confirmed = ?, design_confirmed_at = datetime('now') WHERE id = ?").run(JSON.stringify(ids), lead.id);
  leadEvent(lead.id, u.id, 'kp_confirmed', String(ids.length));
  return { ok: true };
});
route('DELETE', '/api/design/kp/:id', (req, p) => {
  const ph = db.prepare("SELECT * FROM lead_photos WHERE id = ? AND purpose = 'design_kp'").get(p.id);
  if (!ph) throw new HttpError(404, 'not_found');
  const { lead } = designLead(req, ph.lead_id);
  if (!['kp', 'final'].includes(lead.design_status)) throw new HttpError(409, 'bad_stage');
  dropDesignKp(ph);
  return { ok: true };
});
function dropDesignKp(ph) {
  const cur = getLead(ph.lead_id);
  if (cur.status !== 'won' && cur.offer) {
    try {
      const o = JSON.parse(cur.offer) || {};
      if (Array.isArray(o.images)) {
        o.images = o.images.filter((im) => Number(im && im.photo_id) !== ph.id);
        db.prepare('UPDATE leads SET offer = ? WHERE id = ?').run(JSON.stringify(cleanOffer(o)), cur.id);
      }
    } catch {}
  }
  db.prepare('DELETE FROM lead_photos WHERE id = ?').run(ph.id);
  fs.rm(path.join(UPLOADS, ph.file), { force: true }, () => {});
}
// Финальный дизайн (CorelDRAW .cdr; можно также PDF или картинку)
route('POST', '/api/design/:id/final', async (req, p) => {
  const { u, lead } = designLead(req, p.id);
  if (lead.design_status !== 'final') throw new HttpError(409, 'bad_stage');
  const target = new URL(req.url, 'http://x').searchParams.get('target') || '';
  if (!targetsOf(lead).includes(target)) throw new HttpError(409, 'design_target_required');
  const id = saveDesignFile(req, await receiveFile(req, u), lead.id, 'final', u, () => {
    const now = designLead(req, p.id).lead;
    if (now.design_status !== 'final') throw new HttpError(409, 'bad_stage');
    if (!targetsOf(now).includes(target)) throw new HttpError(409, 'design_target_required');
  });
  db.prepare('UPDATE lead_design_files SET target = ? WHERE id = ?').run(target, id);
  leadEvent(lead.id, u.id, 'design_final', uploadName(req));
  return { id };
});
// Кому отправить финальный файл (печатник / фрезеровщик-лазерщик) и комментарий дизайнера
route('PUT', '/api/design/:id/meta', async (req, p) => {
  const { u, lead } = designLead(req, p.id);
  if (lead.design_status !== 'final') throw new HttpError(409, 'bad_stage');
  const b = await readBody(req);
  // targets — один или оба получателя; target — старый вариант (один)
  const targets = Array.isArray(b.targets) ? DESIGN_TARGETS.filter((x) => b.targets.includes(x))
    : b.target !== undefined ? (DESIGN_TARGETS.includes(b.target) ? [b.target] : []) : targetsOf(lead);
  const target = targets[0] || '';
  const prod = db.prepare('SELECT prod_status FROM leads WHERE id = ?').get(lead.id).prod_status;
  if (targets.join(',') !== targetsOf(lead).join(',') && prod && prod !== 'new') throw new HttpError(409, 'design_target_locked');
  for (const tg of targets) if (!targetsOf(lead).includes(tg)) requireService(getLead(lead.id), tg);
  const comment = b.comment !== undefined ? str(b.comment, 3000) : lead.design_comment;
  const commentCut = b.comment_cut !== undefined ? str(b.comment_cut, 3000) : (lead.design_comment_cut || '');
  db.prepare('UPDATE leads SET design_target = ?, design_targets = ?, design_comment = ?, design_comment_cut = ? WHERE id = ?').run(target, targets.join(','), comment, commentCut, lead.id);
  if (targets.join(',') !== targetsOf(lead).join(',') || comment !== lead.design_comment || commentCut !== (lead.design_comment_cut || '')) leadEvent(lead.id, u.id, 'design_meta', [targets.join(','), comment, commentCut].join('|'));
  return { ok: true };
});
// ---------- Производство: печатник и фрезеровщик/лазерщик ----------
// Видят только заказы со своим получателем (руководство — все), без данных клиента.
// Этапы: new — информация и файлы дизайнера → work — в работе (печатается) → result — фото результата → done — завершён
// Последний шаг — «Готово» на вкладке файла: заказ завершается без фото результата (result — только у старых заказов)
const PROD_FLOW = { new: ['work'], work: ['done'], result: ['done'], done: [] };
// Свой заказ производства: печатник — получатель printer, фрезеровщик — cutter, руководство — любой
// Печать (printer) — раздел print, резка (cutter) — раздел cut; руководство видит оба раздела, но каждый отдельно
const workKinds = (u) => [canSection(u, 'print') && 'printer', canSection(u, 'cut') && 'cutter'].filter(Boolean);
const leadWorkKinds = (lead) => [...new Set([lead.design_target, ...db.prepare("SELECT kind FROM lead_prod WHERE lead_id = ? AND status <> ''").all(lead.id).map((r) => r.kind),
  ...db.prepare("SELECT DISTINCT target FROM lead_notes WHERE lead_id = ? AND kind = 'to_prod'").all(lead.id).map((r) => r.target)])].filter(Boolean);
const canWorkOn = (u, lead) => !!lead.prod_status && leadWorkKinds(lead).some((k) => workKinds(u).includes(k));
const WORK_OF_KIND = "(l.design_target = ? OR EXISTS (SELECT 1 FROM lead_prod p WHERE p.lead_id = l.id AND p.kind = ? AND p.status <> ''))";
// kind — какой раздел открыт (printer / cutter); без доступа к нему — 403
function workKindOf(req, u) {
  const kind = new URL(req.url, 'http://x').searchParams.get('kind');
  if (!['printer', 'cutter'].includes(kind) || !workKinds(u).includes(kind)) throw new HttpError(403, 'forbidden');
  return kind;
}
const WORK_SQL = `SELECT l.id, l.service, l.details, l.sizes, l.prod_days, l.install, l.size_name, l.size_more, l.size_w, l.size_h, l.size_extra, l.size2_w, l.size2_h, l.print_need, l.print_material, l.print_width, l.print_back, l.print_color, l.print_feature, l.print_comment, l.cut_need, l.cut_material, l.cut_item, l.cut_thickness, l.cut_comment, l.plot_need, l.plot_material, l.plot_item, l.plot_meters, l.plot_width, l.plot_comment, l.print_qty, l.cut_qty, l.plot_qty, l.prod_more, l.design_target, l.design_targets, l.design_comment, l.design_comment_cut, l.prod_status, l.prod_sent_at,
    l.prod_done_at, l.status, m.first_name AS manager_first, m.last_name AS manager_last, m.name AS manager_name, d.name AS designer_name, w.name AS worker_name
  FROM leads l LEFT JOIN users m ON m.id = l.manager_id LEFT JOIN users d ON d.id = l.designer_id LEFT JOIN users w ON w.id = l.prod_user_id`;
// Состояние производства для получателя kind: основной — из заказа, дополнительный — из lead_prod
function prodFor(l, kind) {
  if (!kind || kind === l.design_target) return { prod_status: l.prod_status, prod_sent_at: l.prod_sent_at, prod_done_at: l.prod_done_at };
  const r = db.prepare('SELECT status, sent_at, done_at FROM lead_prod WHERE lead_id = ? AND kind = ?').get(l.id, kind);
  return { prod_status: r ? r.status : '', prod_sent_at: r ? r.sent_at : '', prod_done_at: r ? r.done_at : '' };
}
// Производству — без информации заказа на дизайн (что договорились, размеры, срок, установка):
// печатнику — «Детали заказа на печать» и «на плотерную резку», фрезеровщику / лазерщику — только «Детали заказа на резку»
const printerView = (l) => { const { more, ...d } = printPart(l, false); return { ...d, prod_more: { ...moreFor(l, ['plot']), print: more } }; };   // бумага A4 печатнику не отдаётся
const workDetails = (l, kind) => (kind === 'cutter'
  ? { cut_need: l.cut_need, cut_material: l.cut_material, cut_item: l.cut_item, cut_thickness: l.cut_thickness, cut_comment: l.cut_comment || '', cut_qty: l.cut_qty, prod_more: moreFor(l, ['cut']) }
  : { ...printerView(l),
    plot_need: l.plot_need, plot_material: l.plot_material, plot_item: l.plot_item, plot_meters: l.plot_meters, plot_width: l.plot_width, plot_comment: l.plot_comment || '',
    plot_qty: l.plot_qty });
const workView = (l) => ({
  id: l.id, service: l.service,
  design_target: l.design_target, design_comment: l.design_comment, prod_status: l.prod_status, prod_sent_at: l.prod_sent_at, prod_done_at: l.prod_done_at,
  lead_lost: l.status === 'lost', manager_name: fullName(l.manager_first, l.manager_last) || l.manager_name || '', designer_name: l.designer_name || '', worker_name: l.worker_name || '',
});
function workLead(req, id) {
  const u = requireUser(req);
  const lead = db.prepare(`${WORK_SQL} WHERE l.id = ? AND l.prod_status <> ''`).get(id);
  if (!lead || !canWorkOn(u, lead)) throw new HttpError(workKinds(u).length ? 404 : 403, workKinds(u).length ? 'not_found' : 'forbidden');
  // Какой раздел открыт (?kind=printer|cutter); без него — первый свой получатель заказа
  const mine = leadWorkKinds(lead).filter((k) => workKinds(u).includes(k));
  const asked = new URL(req.url, 'http://x').searchParams.get('kind');
  const kind = mine.includes(asked) ? asked : (mine.includes(lead.design_target) ? lead.design_target : mine[0]);
  return { u, lead, kind, prod: prodFor(lead, kind) };
}
route('GET', '/api/work', (req) => {
  const u = requireUser(req);
  const kind = workKindOf(req, u);
  const hot = unseenLeads(u, kind === 'printer' ? 'print' : 'cut'), hotTab = unseenLeads(u, kind === 'printer' ? 'print' : 'cut', true);
  return db.prepare(`${WORK_SQL} WHERE l.prod_status <> '' AND ${WORK_OF_KIND} ORDER BY l.id DESC`).all(kind, kind)
    .map((l) => ({ ...workView(l), design_comment: commentFor(l, kind), ...workDetails(l, kind), ...prodFor(l, kind), unseen: hot.get(l.id) || 0, unseen_tab: hotTab.has(l.id) })).filter((l) => l.prod_status);
});
route('GET', '/api/work/:id', (req, p) => {
  const { u, lead, kind, prod } = workLead(req, p.id);
  for (const k of workKinds(u)) if (leadWorkKinds(lead).includes(k)) markSeenLeads(u, k === 'printer' ? 'print' : 'cut', [lead.id]);
  const f = designFilesOf(lead.id);
  // Картинки для КП печатнику и фрезеровщику не показываются — только финальный файл
  // Исполнитель — свой: у дополнительного получателя — из lead_prod
  const worker = kind === lead.design_target ? lead.worker_name
    : (db.prepare('SELECT u.name FROM lead_prod p JOIN users u ON u.id = p.user_id WHERE p.lead_id = ? AND p.kind = ?').get(lead.id, kind)?.name || '');
  return { ...workView(lead), worker_name: worker || '', design_comment: commentFor(lead, kind), ...workDetails(lead, kind), ...prod, kind, kinds: leadWorkKinds(lead),
    design_finals: f.design_finals.filter((x) => !x.target || x.target === kind), prod_results: f.prod_results, notes: notesOf(lead.id, ['to_prod'], [kind]) };
});
route('POST', '/api/work/:id/stage', async (req, p) => {
  const { u, lead, kind, prod } = workLead(req, p.id);
  const { stage } = await readBody(req);
  if (!(PROD_FLOW[prod.prod_status] || []).includes(stage)) throw new HttpError(409, 'bad_stage');
  if (kind === lead.design_target) {
    db.prepare(`UPDATE leads SET prod_status = ?, prod_user_id = COALESCE(prod_user_id, ?), prod_done_at = ${stage === 'done' ? "datetime('now')" : "''"} WHERE id = ?`).run(stage, u.id, lead.id);
  } else {
    db.prepare(`UPDATE lead_prod SET status = ?, user_id = COALESCE(user_id, ?), done_at = ${stage === 'done' ? "datetime('now')" : "''"} WHERE lead_id = ? AND kind = ?`).run(stage, u.id, lead.id, kind);
  }
  leadEvent(lead.id, u.id, 'prod', stage);
  if (stage === 'done') autoFinish(lead.id, u.id);
  return { ok: true };
});
// Фото готового результата
route('POST', '/api/work/:id/result', async (req, p) => {
  const { u, lead } = workLead(req, p.id);
  if (lead.prod_status !== 'result') throw new HttpError(409, 'bad_stage');
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = PHOTO_TYPES[mime];
  if (!ext) throw new HttpError(415, 'bad_image');
  const data = await readUpload(req, 15 * 1024 * 1024);
  const file = `d${lead.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), data);
  const id = Number(db.prepare("INSERT INTO lead_design_files (lead_id, kind, file, mime, original_name, uploaded_by) VALUES (?, 'result', ?, ?, ?, ?)")
    .run(lead.id, file, mime, uploadName(req), u.id).lastInsertRowid);
  return { id };
});
// Пример или готовый дизайн — загружает менеджер в деталях заказа
route('POST', '/api/leads/:id/design-files', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(p.id);
  if (lead.status === 'won' || lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  const id = saveDesignFile(req, await receiveFile(req, u), lead.id, 'sample', u, () => {
    if (['won', 'lost'].includes(getLead(p.id).status)) throw new HttpError(409, 'lead_closed');
  });
  syncSampleToOffer(lead.id);
  return { id };
});
// Отправить заказ дизайнеру: нужна услуга дизайна и заполнены детали заказа
route('POST', '/api/leads/:id/design-send', (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(p.id);
  if (lead.status === 'won' || lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  // Уже у дизайнера — не ошибка: детали сохранены (PUT), дизайнер видит обновлённую информацию и значок details_edited
  if (lead.design_status) return { ok: true, already: true };
  if (lead.design_need !== 1) throw new HttpError(409, 'design_need_required');
  requireServices(lead);
  // Детали для дизайна необязательны: менеджер может дописать их позже, дизайнер сразу увидит изменения
  if (lead.design_sample === 1 && !db.prepare("SELECT 1 FROM lead_design_files WHERE lead_id = ? AND kind = 'sample'").get(lead.id)) throw new HttpError(409, 'design_sample_required');
  db.prepare("UPDATE leads SET design_status = 'new', design_sent_at = datetime('now') WHERE id = ?").run(lead.id);
  leadEvent(lead.id, u.id, 'design_sent');
  return { ok: true };
});
route('GET', '/api/design-files/:id', (req, p, res) => {
  const u = requireUser(req);
  const f = db.prepare('SELECT * FROM lead_design_files WHERE id = ?').get(p.id);
  if (!f) throw new HttpError(404, 'not_found');
  const lead = getLead(f.lead_id);
  const note = f.kind === 'extra' ? db.prepare('SELECT kind, target FROM lead_notes WHERE id = ?').get(f.note_id) : null;
  const workerOk = f.kind === 'extra' ? !!(note && note.kind === 'to_prod' && lead.prod_status && workKinds(u).includes(note.target))
    : f.kind !== 'sample' && canWorkOn(u, lead);
  if (!canSeeLeadFiles(u) && !(canDesign(u) && lead.design_status) && !workerOk) throw new HttpError(403, 'forbidden');
  const full = path.join(UPLOADS, path.basename(f.file));
  if (!fs.existsSync(full)) throw new HttpError(404, 'not_found');
  const inline = INLINE_TYPES.includes(f.mime);
  const ext = path.extname(f.file);
  const base = (f.original_name || `design-${f.id}${ext}`).replace(/["\\\r\n]/g, '');
  res.writeHead(200, {
    'Content-Type': inline ? f.mime : 'application/octet-stream', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Content-Disposition': inline ? 'inline' : `attachment; filename="design-${f.id}${ext}"; filename*=UTF-8''${encodeURIComponent(base)}`,
  });
  pipeFile(full, res);
});
// Готовый PDF / картинка для сохранения на телефоне: файл ненадолго лежит в памяти и отдаётся обычной ссылкой
// (Safari на iPhone и встроенные браузеры Telegram / Instagram не сохраняют файлы, созданные в странице)
const TMP_FILES = new Map();
const TMP_TYPES = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg' };
route('POST', '/api/tmp-file', async (req) => {
  const u = requireUser(req);
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!TMP_TYPES[mime]) throw new HttpError(415, 'bad_type');
  const data = await readUpload(req, 40 * 1024 * 1024);
  const now = Date.now();
  for (const [k, f] of TMP_FILES) if (f.exp < now) TMP_FILES.delete(k);
  while (TMP_FILES.size >= 30) TMP_FILES.delete(TMP_FILES.keys().next().value);
  const name = (uploadName(req) || `file${TMP_TYPES[mime]}`).replace(/["\\\r\n\/]/g, '');
  const id = crypto.randomInt(1e14, 2.8e14);
  TMP_FILES.set(id, { data, mime, name, user: u.id, exp: now + 10 * 60 * 1000 });
  return { url: `/api/tmp-file/${id}` };
});
route('GET', '/api/tmp-file/:id', (req, p, res) => {
  const u = requireUser(req);
  const f = TMP_FILES.get(p.id);
  if (!f || f.exp < Date.now() || f.user !== u.id) throw new HttpError(404, 'not_found');
  const ascii = f.name.replace(/[^\x20-\x7e]/g, '_');
  res.writeHead(200, {
    'Content-Type': f.mime, 'Content-Length': f.data.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
  });
  res.end(f.data);
});
route('DELETE', '/api/design-files/:id', (req, p) => {
  const u = requireUser(req);
  const f = db.prepare('SELECT * FROM lead_design_files WHERE id = ?').get(p.id);
  if (!f) throw new HttpError(404, 'not_found');
  const lead = getLead(f.lead_id);
  if (f.kind === 'sample') {
    if (!canSection(u, 'leads') || !canProcessLeads(u)) throw new HttpError(403, 'forbidden');
    if (lead.status === 'won' || lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  } else if (f.kind === 'extra') {
    // Отправленную дополнительную информацию не удаляют
    throw new HttpError(403, 'forbidden');
  } else if (f.kind === 'result') {
    if (!canWorkOn(u, lead)) throw new HttpError(403, 'forbidden');
    if (lead.prod_status !== 'result') throw new HttpError(409, 'bad_stage');
  } else {
    if (!canDesign(u)) throw new HttpError(403, 'forbidden');
    if (lead.design_status !== 'final') throw new HttpError(409, 'bad_stage');
  }
  // Копия готового дизайна в КП убирается вместе с файлом
  if (f.kp_photo_id) {
    const ph = db.prepare('SELECT * FROM lead_photos WHERE id = ?').get(f.kp_photo_id);
    if (ph) {
      if (lead.status !== 'won' && lead.offer) {
        try { const o = JSON.parse(lead.offer) || {}; if (Array.isArray(o.images)) { o.images = o.images.filter((im) => Number(im && im.photo_id) !== ph.id); db.prepare('UPDATE leads SET offer = ? WHERE id = ?').run(JSON.stringify(cleanOffer(o)), lead.id); } } catch {}
      }
      db.prepare('DELETE FROM lead_photos WHERE id = ?').run(ph.id);
      fs.rm(path.join(UPLOADS, path.basename(ph.file)), { force: true }, () => {});
    }
  }
  db.prepare('DELETE FROM lead_design_files WHERE id = ?').run(f.id);
  fs.rm(path.join(UPLOADS, path.basename(f.file)), { force: true }, () => {});
  return { ok: true };
});

// ---------- Дополнительная информация и файлы ----------
// Менеджер → дизайнеру (после отправки заказа дизайнеру)
route('POST', '/api/leads/:id/design-notes', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const lead = getLead(p.id);
  if (!lead.design_status) throw new HttpError(409, 'design_not_sent');
  if (lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  if (projectDone(lead.id)) throw new HttpError(409, 'project_done');
  const b = await readBody(req);
  const text = str(b.text, 3000);
  if (!text && !(Number(b.files) > 0)) throw new HttpError(400, 'note_empty');
  const id = addNote(lead.id, 'to_design', '', text, u);
  leadEvent(lead.id, u.id, 'note_design', text);
  return { id };
});
// Получатель дополнения снова получает заказ как новый, если уже закончил; у другого получателя состояние не меняется.
// Дизайн ещё не готов (prod_status пустой) — получатель запоминается и увидит заказ, когда дизайнер отправит файл
function renewProd(lead, target) {
  // Был только A4 (никому не отправлялось), а теперь появилась работа производству — это основной получатель
  if (lead.design_status === 'done' && !lead.prod_status) {
    db.prepare("UPDATE leads SET design_target = ?, design_targets = ?, prod_status = 'new', prod_sent_at = datetime('now') WHERE id = ?").run(target, target, lead.id);
    return;
  }
  if (lead.prod_status && target === lead.design_target) {
    db.prepare("UPDATE leads SET prod_status = 'new', prod_sent_at = datetime('now'), prod_done_at = '' WHERE id = ? AND prod_status = 'done'").run(lead.id);
  } else {
    db.prepare(`INSERT INTO lead_prod (lead_id, kind, status, sent_at) VALUES (?, ?, 'new', datetime('now'))
      ON CONFLICT(lead_id, kind) DO UPDATE SET status = 'new', sent_at = excluded.sent_at, done_at = '' WHERE status IN ('', 'done')`).run(lead.id, target);
  }
}
// Менеджер → производству: дополнительные детали печати / плотерной резки (печатнику) или резки (фрезеровщику / лазерщику)
route('POST', '/api/leads/:id/prod-notes', async (req, p) => {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const b = await readBody(req);
  const lead = getLead(p.id);
  if (!lead.design_status) throw new HttpError(409, 'design_not_sent');
  if (lead.status === 'lost') throw new HttpError(409, 'lead_closed');
  if (projectDone(lead.id)) throw new HttpError(409, 'project_done');
  if (!Object.hasOwn(EXTRA_SECTIONS, b.section)) throw new HttpError(400, 'bad_request');
  const { target } = EXTRA_SECTIONS[b.section];
  if (b.section === 'print' && b.print_material === 'a4') throw new HttpError(400, 'bad_request');   // бумага A4 — не печатнику
  const id = addNote(lead.id, 'to_prod', target, '', u, JSON.stringify(extraProdData(b.section, b)));
  renewProd(lead, target);
  leadEvent(lead.id, u.id, 'note_prod_m', target);
  return { id, target, waiting: !lead.prod_status };
});
// Дизайнер → печатнику или фрезеровщику / лазерщику (после отправки финального дизайна)
route('POST', '/api/design/:id/notes', async (req, p) => {
  const { u, lead } = designLead(req, p.id);
  if (lead.design_status !== 'done') throw new HttpError(409, 'bad_stage');
  if (projectDone(lead.id)) throw new HttpError(409, 'project_done');
  const b = await readBody(req);
  if (!DESIGN_TARGETS.includes(b.target)) throw new HttpError(409, 'design_target_required');
  requireService(getLead(lead.id), b.target);
  const text = str(b.text, 3000);
  if (!text && !(Number(b.files) > 0)) throw new HttpError(400, 'note_empty');
  const id = addNote(lead.id, 'to_prod', b.target, text, u);
  renewProd(getLead(lead.id), b.target);
  leadEvent(lead.id, u.id, 'note_prod', b.target);
  return { id };
});
// Файлы к записи загружает её автор сразу после отправки
route('POST', '/api/lead-notes/:id/files', async (req, p) => {
  const u = requireUser(req);
  const n = db.prepare('SELECT * FROM lead_notes WHERE id = ?').get(p.id);
  if (!n || n.user_id !== u.id) throw new HttpError(404, 'not_found');
  if (Date.now() - Date.parse(n.created_at.replace(' ', 'T') + 'Z') > 12 * 36e5) throw new HttpError(409, 'note_closed');   // большие файлы загружаются долго
  const fid = saveDesignFile(req, await receiveFile(req, u), n.lead_id, 'extra', u, () => getLead(n.lead_id));
  db.prepare('UPDATE lead_design_files SET note_id = ? WHERE id = ?').run(n.id, fid);
  // Событие — чтобы у получателя загорелся значок
  leadEvent(n.lead_id, u.id, 'note_file', n.kind === 'to_prod' ? n.target : 'design');
  return { id: fid };
});

// ---------- Монтаж: фото монтажа и завершение заказа (из списка заказов, вкладка «Монтаж») ----------
function installLead(req, id) {
  const u = requireSection(req, 'leads');
  if (!canProcessLeads(u)) throw new HttpError(403, 'forbidden');
  const l = db.prepare(`${LEAD_LIST_SQL} WHERE l.id = ?`).get(id);
  if (!l) throw new HttpError(404, 'not_found');
  if (workStageOf(l).work_stage !== 'install') throw new HttpError(409, 'install_not_ready');
  return { u, l };
}
route('POST', '/api/leads/:id/install-photos', async (req, p) => {
  const { u, l } = installLead(req, p.id);
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = PHOTO_TYPES[mime];
  if (!ext) throw new HttpError(415, 'bad_image');
  if (db.prepare("SELECT COUNT(*) AS c FROM project_photos WHERE project_id = ? AND purpose = 'result'").get(l.project_id).c >= 30) throw new HttpError(409, 'too_many_photos');
  const data = await readUpload(req, 15 * 1024 * 1024);
  const file = `p${l.project_id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, file), data);
  const id = Number(db.prepare("INSERT INTO project_photos (project_id, file, mime, original_name, uploaded_by, purpose) VALUES (?, ?, ?, ?, ?, 'result')")
    .run(l.project_id, file, mime, uploadName(req), u.id).lastInsertRowid);
  return { id };
});
route('DELETE', '/api/leads/:id/install-photos/:pid', (req, p) => {
  const { l } = installLead(req, p.id);
  const ph = db.prepare("SELECT * FROM project_photos WHERE id = ? AND project_id = ? AND purpose = 'result'").get(p.pid, l.project_id);
  if (!ph) throw new HttpError(404, 'not_found');
  db.prepare('DELETE FROM project_photos WHERE id = ?').run(ph.id);
  fs.rm(path.join(UPLOADS, path.basename(ph.file)), { force: true }, () => {});
  return { ok: true };
});
// Завершить заказ: нужны фото монтажа и полная оплата — проект становится готовым
route('POST', '/api/leads/:id/finish', (req, p) => {
  const { u, l } = installLead(req, p.id);
  if (!paidInFull(l.id)) throw new HttpError(409, 'final_payment_required');
  // Печать и резка должны быть готовы у всех получателей
  if (!prodAllDone(db.prepare('SELECT id, design_target, prod_status FROM leads WHERE id = ?').get(l.id))) throw new HttpError(409, 'prod_not_done');
  if (needInstallPhoto(l.id) && !hasInstallPhotos(l.project_id)) throw new HttpError(409, 'install_photo_required');
  db.prepare("UPDATE projects SET stage = 'done', done_at = datetime('now') WHERE id = ?").run(l.project_id);
  projectEvent(l.project_id, u.id, 'done');
  return { ok: true };
});

// ---------- База клиентов ----------
// Клиенты, у которых есть хотя бы один завершённый проект. Один клиент = один номер телефона
// (последние 9 цифр); если телефона нет — объединяем по имени. Данные берём из заявки, а если её нет — из проекта.
route('GET', '/api/clients', (req) => {
  requireSection(req, 'clients');
  return buildClients().map(({ list, ...c }) => ({ ...c, list: list.map((o) => ({ lead_id: o.lead_id, project_number: o.project_number, service: o.service })) }));
});
// Профиль клиента: все принятые заказы с подробностями, суммы и другие обращения (в работе, отказ)
route('GET', '/api/client', (req) => {
  requireSection(req, 'clients');
  const key = String(new URL(req.url, 'http://x').searchParams.get('key') || '');
  const c = buildClients().find((x) => x.key === key);
  if (!c) throw new HttpError(404, 'not_found');
  const settings = getSettings();
  const won = new Set(c.list.map((o) => o.lead_id).filter(Boolean));
  const pk = key.startsWith('p') ? key.slice(1) : '';
  const other = pk ? db.prepare(`SELECT l.id, l.status, l.created_at, l.service, l.lost_reason, l.install, l.design_status, l.prod_status, l.prod_sent_at, l.prod_done_at, l.design_target, l.design_targets, l.phone,
      p.id AS project_id, p.stage AS project_stage, p.done_at AS project_done_at, m.name AS manager_name
    FROM leads l LEFT JOIN projects p ON p.lead_id = l.id LEFT JOIN users m ON m.id = l.manager_id
    WHERE l.status != 'won' ORDER BY l.id DESC`).all()
    .filter((l) => !won.has(l.id) && phoneKey(l.phone) === pk)
    .map((l) => ({ id: l.id, status: l.status, at: l.created_at, service: l.service, lost_reason: l.lost_reason || '', manager: l.manager_name || '',
      total: calcTotals('leads', l.id, settings).total, ...workStageOf(l) })) : [];
  const calls = pk ? db.prepare(`${CALLS_SQL} WHERE c.phone_key = ?2 AND (?1 = '' OR c.line_key = ?1) ORDER BY c.ts DESC LIMIT 50`).all(callLine(), pk).map(({ phone_key, ...x }) => x) : [];
  return { ...c, other, calls };
});
// Клиенты из принятых заказов (заявки «Принят» и старые проекты), объединение по телефону
function buildClients() {
  const settings = getSettings();
  // Заказ = заявка, по которой клиент оплатил и создан проект (статус «Принят»)
  const leads = db.prepare(`
    SELECT l.*, p.id AS project_id, p.number AS project_number, p.name AS project_name, p.stage AS project_stage, p.done_at, p.done_at AS project_done_at, p.location AS project_location,
      p.client_telegram, m.name AS manager_name
    FROM leads l LEFT JOIN projects p ON p.lead_id = l.id LEFT JOIN users m ON m.id = l.manager_id
    WHERE l.status = 'won' ORDER BY COALESCE(l.closed_at, l.created_at), l.id`).all();
  // Старые проекты без заявки — тоже заказы
  const legacy = db.prepare(`SELECT id, number, name, client_name, client_phone, client_telegram, stage, done_at, created_at
    FROM projects WHERE lead_id IS NULL ORDER BY id`).all();
  const clients = new Map();
  const add = (o) => {
    const key = phoneKey(o.phone).length >= 7 ? 'p' + phoneKey(o.phone) : 'n' + String(o.name || o.company || '').trim().toLowerCase();
    const c = clients.get(key) || { key, name: '', company: '', phone: '', telegram: '', type: '', orders: 0, total: 0, paid: 0, first_at: o.at, last_at: '', list: [] };
    // Новые данные (более поздний заказ) заменяют старые, пустые — не затирают
    if (o.name) c.name = o.name;
    if (o.company) c.company = o.company;
    if (o.type) c.type = o.type;
    if (o.phone && (!c.phone || o.phone.includes('+') || !c.phone.includes('+'))) c.phone = o.phone;
    if (o.telegram) c.telegram = o.telegram;
    c.orders++; c.total += o.order.total; c.paid += o.order.paid; c.last_at = o.at;
    c.list.push(o.order);
    clients.set(key, c);
  };
  for (const l of leads) {
    const total = calcTotals('leads', l.id, settings).total;
    const full = paidInFull(l.id);
    const pct = l.pay_percent == null ? 100 : Number(l.pay_percent);
    add({
      phone: l.phone, name: l.client_name, company: l.company, telegram: l.client_telegram,
      type: l.client_type || (l.company ? 'company' : 'private'), at: l.closed_at || l.created_at,
      order: {
        lead_id: l.id, at: l.closed_at || l.created_at, service: l.service, manager: l.manager_name || '',
        total, paid: full ? total : total * pct / 100,
        pay_method: l.pay_method || '', pay_percent: l.pay_percent, paid_full: full, project_done: l.project_stage === 'done',
        offer: !!(l.offer && l.offer !== '{}'), offer_sent_at: l.offer_sent_at || '',
        receipts: receiptsOf(l.id),
        project_id: l.project_id || null, project_number: l.project_number || '', project_name: l.project_name || '',
        stage: l.project_stage || '', done_at: l.done_at || '',
        // Подробности заказа для профиля клиента
        details: l.details || '', sizes: l.sizes || '', size_name: l.size_name, size_more: sizeMoreOf(l), size_w: l.size_w, size_h: l.size_h, size_extra: l.size_extra, size2_w: l.size2_w, size2_h: l.size2_h,
        prod_days: l.prod_days, install: l.install, install_location: l.install_location || l.project_location || '', source: l.source || '',
        ...prodDetails(l), ...workStageOf(l), image: offerFirstImage(l.offer),
      },
    });
  }
  for (const p of legacy) {
    const total = projectTotals(p.id, settings).total;
    add({
      phone: p.client_phone, name: p.client_name, company: '', telegram: p.client_telegram, type: '', at: p.done_at || p.created_at,
      order: { lead_id: null, at: p.done_at || p.created_at, service: p.name, manager: '', total, paid: total, pay_method: '', pay_percent: null,
        paid_full: true, offer: false, offer_sent_at: '', receipts: [], project_id: p.id, project_number: p.number, project_name: p.name,
        stage: p.stage, done_at: p.done_at || '' },
    });
  }
  return [...clients.values()].map((c) => ({ ...c, type: c.type || (c.company ? 'company' : 'private'), list: c.list.reverse() }))
    .sort((x, y) => String(y.last_at).localeCompare(String(x.last_at)));
}
// Первая картинка коммерческого предложения заказа (для карточки заказа в профиле клиента)
function offerFirstImage(offer) {
  try { const o = JSON.parse(offer || '{}') || {}; const im = (o.images || []).find((x) => x && !x.hidden && x.photo_id); return im ? Number(String(im.photo_id).replace(/\D/g, '')) || null : null; } catch { return null; }
}

// ---------- Анализ клиентов ----------
// Услугу в заказе пишут вручную, на двух языках и по-разному («Баннер», «Banner») — для отчётов собираем в группы.
// Сам текст заказа не меняется. Берётся услуга, названная первой; печать и монтаж — если другой услуги нет.
const SERVICE_GROUPS = [
  ['sign', /вывеск|viv[ei]sk|vyvesk|peshlavha/],
  ['letters', /об[ъь]?[её]мн|букв|hajmli|harf/],
  ['lightbox', /лайт\s*-?\s*бокс|светов\S* короб|la[iy]t\s*-?\s*bo(ks|x)|lightbox/],
  ['stand', /ролл?\s*-?\s*ап|стенд|паук|roll?\s*-?\s*[au]p|stend|x\s*-\s*banner/],
  ['banner', /бан+ер|ban+er/],
  ['wide', /широкоформат|keng\s*format/],
  ['oracal', /[ао]р[ао]кал|пл[её]нк|винил|[ao]r[ao][kc]al|pl[yi]onka|vinil/],
  ['plate', /табличк|tablichk/],
  ['car', /авто(?!мат)|брендир|avto(?!mat)|brendla/],
  ['poly', /полиграф|визитк|листовк|буклет|флаер|каталог|poligraf|vizitk|varaqa|buklet|flayer|katalog/],
];
const SERVICE_FALLBACK = [['wide', /печат|bosma|chop\s*et/], ['install', /монтаж|установк|montaj|o['ʻ‘’`]?rnat/]];
function serviceGroup(text) {
  const v = String(text || '').toLowerCase();
  let best = '', at = Infinity;
  for (const [key, re] of SERVICE_GROUPS) { const m = re.exec(v); if (m && m.index < at) { best = key; at = m.index; } }
  return best || SERVICE_FALLBACK.find(([, re]) => re.test(v))?.[0] || 'other';
}
// Все обращения и заказы одной строкой каждый: фильтры, сортировки и итоги считает страница.
// Суммы и ключ клиента — те же, что в «Базе клиентов» (buildClients).
route('GET', '/api/analytics', (req) => {
  requireSection(req, 'analytics');
  const settings = getSettings();
  const clients = new Map(), rows = [];
  for (const c of buildClients()) {
    clients.set(c.key, { key: c.key, title: c.company || c.name || c.phone || '—', name: c.company ? c.name : '', phone: c.phone, type: c.type, buyer: true });
    for (const o of c.list) {
      const total = Math.round(o.total);
      rows.push({ id: o.lead_id, project_id: o.project_id, number: o.project_number, client: c.key, type: c.type, service: o.service || '', group: serviceGroup(o.service), source: o.source || '',
        manager: o.manager, status: 'won', created: '', closed: o.at, total, paid: Math.min(total, Math.round(o.paid)) });
    }
  }
  const created = new Map(db.prepare('SELECT id, created_at FROM leads').all().map((l) => [l.id, l.created_at]));
  for (const r of rows) r.created = created.get(r.id) || r.closed;
  // Обращения без оплаты: в работе и отказы (новые — первыми, поэтому имя клиента — из последнего обращения)
  for (const l of db.prepare(`SELECT l.id, l.client_name, l.company, l.client_type, l.phone, l.service, l.source, l.status, l.lost_reason, l.lost_comment, l.created_at, l.updated_at, l.closed_at, m.name AS manager_name
      FROM leads l LEFT JOIN users m ON m.id = l.manager_id WHERE l.status != 'won' ORDER BY l.id DESC`).all()) {
    const key = phoneKey(l.phone).length >= 7 ? 'p' + phoneKey(l.phone) : 'n' + String(l.client_name || l.company || '').trim().toLowerCase();
    const type = l.client_type || (l.company ? 'company' : 'private');
    if (!clients.has(key)) clients.set(key, { key, title: l.company || l.client_name || l.phone || '—', name: l.company ? l.client_name : '', phone: l.phone, type, buyer: false });
    rows.push({ id: l.id, project_id: null, number: '', client: key, type: clients.get(key).type, service: l.service, group: serviceGroup(l.service), source: l.source || '',
      manager: l.manager_name || '', status: l.status, created: l.created_at, closed: l.status === 'lost' ? l.closed_at || l.updated_at || l.created_at : '',
      total: Math.round(calcTotals('leads', l.id, settings).total), paid: 0,
      ...(l.status === 'lost' ? { reason: l.lost_reason || 'other', comment: l.lost_comment || '' } : {}) });
  }
  return { clients: [...clients.values()], rows };
});

// ---------- Шаблон проекта ----------
// Менеджер видит шаблоны своих заказов, руководство — все
const templateWhere = (u) => (isFull(u) ? '' : ' AND l.manager_id = ' + Number(u.id));
route('GET', '/api/templates', (req) => {
  const u = requireSection(req, 'template');
  const settings = getSettings();
  return db.prepare(`SELECT l.id, l.client_name, l.company, l.phone, l.service, l.pay_method, l.pay_percent, l.closed_at,
      p.number AS project_number, m.name AS manager_name
    FROM leads l LEFT JOIN projects p ON p.lead_id = l.id LEFT JOIN users m ON m.id = l.manager_id
    WHERE l.status = 'won'${templateWhere(u)} ORDER BY l.closed_at DESC, l.id DESC`).all()
    .map((l) => ({ ...l, total: calcTotals('leads', l.id, settings).total, paid_full: paidInFull(l.id) }));
});
route('GET', '/api/templates/:id', (req, p) => {
  const u = requireSection(req, 'template');
  const l = db.prepare(`SELECT l.*, p.id AS project_id, p.number AS project_number, p.stage AS project_stage, m.name AS manager_name
    FROM leads l LEFT JOIN projects p ON p.lead_id = l.id LEFT JOIN users m ON m.id = l.manager_id
    WHERE l.id = ? AND l.status = 'won'${templateWhere(u)}`).get(p.id);
  if (!l) throw new HttpError(404, 'not_found');
  let offer = {};
  try { offer = JSON.parse(l.offer || '{}') || {}; } catch {}
  const images = (Array.isArray(offer.images) ? offer.images : []).filter((im) => im && !im.hidden && Number(im.photo_id) > 0)
    .map((im) => ({ id: Number(im.photo_id), caption: String(im.caption || '') }))
    .filter((im) => db.prepare('SELECT 1 FROM lead_photos WHERE id = ? AND lead_id = ?').get(im.id, l.id));
  const tt = calcTotals('leads', l.id), total = tt.total;
  const full = paidInFull(l.id);
  return {
    lead_id: l.id, project_id: l.project_id, code: l.project_number || String(l.id).padStart(4, '0'),
    date: l.closed_at || l.created_at, manager: l.manager_name || '',
    client_name: l.client_name, company: l.company, phone: l.phone, service: l.service, what: String(offer.what || ''),
    details: l.details || '', sizes: l.sizes || '',
    items: (() => {
      const m = l.margin ?? getSettings().margin;
      return db.prepare('SELECT name, unit, qty, price, margin, source, size_w, size_h, pcs FROM lead_items WHERE lead_id = ? ORDER BY id').all(l.id).map((it) => {
        const unitPrice = Math.round(it.price * (it.source === 'price' ? 1 : (it.margin ?? m)) * 100) / 100;
        return { name: it.name, unit: it.unit, qty: it.qty, size_w: it.size_w, size_h: it.size_h, pcs: it.pcs, unit_price: unitPrice, sum: Math.round(unitPrice * it.qty * 100) / 100 };
      });
    })(),
    client_type: l.client_type || (l.company ? 'company' : 'private'),
    total, discount: tt.discount, subtotal: tt.withMargin, vat: tt.vat, vat_on: l.vat_on !== 0 && tt.vat > 0, vat_rate: getSettings().vat,
    pay_method: l.pay_method || '', pay_percent: l.pay_percent, paid_full: full,
    paid: full ? total : total * (Number(l.pay_percent) || 0) / 100,
    images, receipts: receiptsOf(l.id).map((r) => ({ id: r.id, mime: r.mime, kind: r.kind })),
    // Детали заказа: печать, резка, плотерная резка; added — материалы, отправленные производству уже после оплаты
    prod: prodDetails(l),
    prod_added: db.prepare("SELECT data FROM lead_notes WHERE lead_id = ? AND kind = 'to_prod' AND data <> '' ORDER BY id").all(l.id)
      .map((n) => { try { return JSON.parse(n.data); } catch { return null; } }).filter(Boolean),
  };
});

// Начать с чистого листа: удалить ВСЕ заявки и проекты (с файлами). Только руководство, с подтверждением словом.
// Перед удалением база копируется в data/backup/. Сотрудники, материалы, прайс-лист и настройки остаются.
route('POST', '/api/admin/clear-orders', async (req) => {
  const u = requireSiteAdmin(req);
  const b = await readBody(req);
  if (String(b.confirm || '').trim().toUpperCase() !== 'УДАЛИТЬ') throw new HttpError(400, 'confirm_required');
  const backupDir = path.join(DATA_DIR, 'backup');
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, `levelprint-before-clear-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.prepare('VACUUM INTO ?').run(backup);
  const files = db.prepare(`SELECT file FROM project_photos UNION ALL SELECT file FROM lead_receipts WHERE file <> '' UNION ALL SELECT file FROM lead_photos UNION ALL SELECT file FROM lead_design_files`).all();
  const counts = { leads: db.prepare('SELECT COUNT(*) AS c FROM leads').get().c, projects: db.prepare('SELECT COUNT(*) AS c FROM projects').get().c };
  db.exec('BEGIN');
  try {
    // Позиции, фото, события и чеки удаляются вместе с проектами и заявками (ON DELETE CASCADE)
    db.exec('DELETE FROM notifications; DELETE FROM projects; DELETE FROM leads;');
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('projects', 'leads', 'project_items', 'lead_items', 'project_photos', 'lead_photos', 'lead_receipts', 'lead_events', 'project_events', 'lead_design_files', 'lead_notes', 'notifications')");
    db.exec("UPDATE users SET seen_lead_id = 0, seen_project_id = 0, seen_done_at = '', seen_design_id = 0, seen_work_id = 0, seen_cut_id = 0");
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  for (const f of files) fs.rm(path.join(UPLOADS, path.basename(f.file)), { force: true }, () => {});
  console.log(`clear-orders by user ${u.id}: ${counts.leads} leads, ${counts.projects} projects; backup ${backup}`);
  return { ...counts, backup: path.basename(backup) };
});

// ---------- Звонки ----------
// Список звонков с телефона call-центра (Android) через сервис «Мои звонки» (moizvonki.ru): сайт сам раз в минуту
// забирает новые звонки (calls.list), поэтому работает и на локальном компьютере. Записи разговоров не загружаются (просьба владельца).
// Адрес аккаунта, логин и ключ API — settings.mz (вводятся в админ-панели, ключ наружу не отдаётся), ход загрузки — settings.mz_state.
db.exec(`
  CREATE TABLE IF NOT EXISTS calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account TEXT NOT NULL,
    ext_id INTEGER NOT NULL,
    direction TEXT NOT NULL,
    answered INTEGER NOT NULL DEFAULT 0,
    phone TEXT NOT NULL DEFAULT '',
    phone_key TEXT NOT NULL DEFAULT '',
    contact TEXT NOT NULL DEFAULT '',
    ts INTEGER NOT NULL,
    wait_s INTEGER,
    talk_s INTEGER NOT NULL DEFAULT 0,
    line TEXT NOT NULL DEFAULT '',
    employee TEXT NOT NULL DEFAULT '',
    UNIQUE (account, ext_id)
  );
  CREATE INDEX IF NOT EXISTS calls_ts ON calls(ts);
  CREATE INDEX IF NOT EXISTS calls_phone ON calls(phone_key, ts);
`);
// Номер (SIM), через который прошёл звонок: телефон + слот; слот не определён — по самому номеру
if (!hasColumn('calls', 'line_key')) db.exec("ALTER TABLE calls ADD COLUMN line_key TEXT NOT NULL DEFAULT ''");
if (!hasColumn('calls', 'sim')) db.exec('ALTER TABLE calls ADD COLUMN sim INTEGER');
// Последний просмотренный звонок (красная цифра в меню); уже загруженные звонки новыми не считаются
if (!hasColumn('users', 'seen_call_id')) {
  db.exec('ALTER TABLE users ADD COLUMN seen_call_id INTEGER NOT NULL DEFAULT 0');
  db.exec('UPDATE users SET seen_call_id = (SELECT COALESCE(MAX(id), 0) FROM calls)');
}
const settingJson = (key) => { try { return JSON.parse(db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value || 'null'); } catch { return null; } };
const saveSetting = (key, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(v));
const MZ_FIRST_DAYS = 90;          // при первом подключении — звонки за последние 90 дней
// LP_MZ_URL — только для проверки на поддельном сервисе
const mzUrl = (cfg) => process.env.LP_MZ_URL || `https://${cfg.domain}.moizvonki.ru/api/v1`;
async function mzCall(cfg, action, params) {
  let res, text;
  try {
    res = await fetch(mzUrl(cfg), { method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ user_name: cfg.user, api_key: cfg.key, action, ...params }) });
    text = await res.text();
  } catch (err) { console.error('calls:', err.message); throw new HttpError(502, 'mz_network'); }
  if (res.status !== 200) { console.error('calls: http', res.status); throw new HttpError(502, res.status >= 500 ? 'mz_network' : 'mz_auth'); }
  let data;
  try { data = JSON.parse(text); } catch { throw new HttpError(502, 'mz_auth'); }
  if (!data || !Array.isArray(data.results)) throw new HttpError(502, 'mz_auth');
  return data;
}
function saveCall(account, c) {
  const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
  const extId = int(c.db_call_id), ts = int(c.start_time);
  if (!extId || !ts) return 0;
  const incoming = Number(c.direction) === 0, answered = Number(c.answered) === 1;
  const ans = int(c.answer_time), end = int(c.end_time);
  // Сколько говорили — от ответа до конца; сколько ждал клиент — только у входящих (до ответа, у пропущенного — до сброса)
  const talk = !answered ? 0 : ans >= ts && end >= ans ? end - ans : int(c.duration);
  const wait = !incoming ? null : answered ? (ans >= ts ? ans - ts : null) : end >= ts ? end - ts : null;
  const phone = str(c.client_number, 40), line = str(c.src_number, 40), employee = str(c.user_account, 120);
  const sim = ['0', '1', '2', '3'].includes(String(c.src_slot ?? '')) ? Number(c.src_slot) + 1 : null;
  const lineKey = `${employee}|${sim ? 'sim' + sim : phoneKey(line) || '?'}`;
  db.prepare(`INSERT INTO calls (account, ext_id, direction, answered, phone, phone_key, contact, ts, wait_s, talk_s, line, employee, line_key, sim) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account, ext_id) DO UPDATE SET direction = excluded.direction, answered = excluded.answered, contact = excluded.contact, wait_s = excluded.wait_s, talk_s = excluded.talk_s`)
    .run(account, extId, incoming ? 'in' : 'out', answered ? 1 : 0, phone, phoneKey(phone), str(c.client_name, 120), ts, wait, talk, line, employee, lineKey, sim);
  return extId;
}
let mzBusy = null;
// Забрать новые звонки. Курсор (последний номер звонка) сдвигается, только когда загружены все страницы, — оборвалось на середине, повторим
function syncCalls() {
  if (mzBusy) return mzBusy;
  const cfg = settingJson('mz');
  if (!cfg || !cfg.key) return Promise.resolve();
  const same = () => { const now = settingJson('mz'); return !!now && now.domain === cfg.domain && now.user === cfg.user && now.key === cfg.key; };
  mzBusy = (async () => {
    const st = settingJson('mz_state') || {};
    try {
      let max = Number(st.cursor) || 0, offset = 0;
      const base = max ? { from_id: max + 1 } : { from_date: Math.floor(Date.now() / 1000) - MZ_FIRST_DAYS * 86400 };
      for (let page = 0; ; page++) {
        if (page >= 500) throw new HttpError(502, 'mz_network');
        const data = await mzCall(cfg, 'calls.list', { ...base, from_offset: offset, max_results: 100, supervised: 1 });
        if (!same()) return;       // пока ждали ответа, подключение поменяли или отключили
        db.exec('BEGIN');
        try { for (const c of data.results) if (c && typeof c === 'object') max = Math.max(max, saveCall(cfg.domain, c)); db.exec('COMMIT'); } catch (err) { db.exec('ROLLBACK'); throw err; }
        const next = Number(data.results_next_offset) || 0;
        if (!data.results.length || next <= offset) break;
        offset = next;
      }
      // Первая загрузка — это прошлые звонки, а не новые
      if (!Number(st.cursor)) db.exec('UPDATE users SET seen_call_id = (SELECT COALESCE(MAX(id), 0) FROM calls)');
      saveSetting('mz_state', { cursor: max, last_ok: Date.now(), error: '' });
    } catch (err) {
      if (!(err instanceof HttpError)) console.error('calls:', err);
      if (same()) saveSetting('mz_state', { ...st, error: err instanceof HttpError ? err.code : 'mz_network' });
    }
  })().finally(() => { mzBusy = null; });
  return mzBusy;
}
const callsState = () => { const cfg = settingJson('mz'), st = settingJson('mz_state') || {}; return { connected: !!(cfg && cfg.key), last_ok: st.last_ok || 0, error: st.error || '' }; };
// В телефоне два номера: показываются звонки только выбранного (settings.mz_line, выбор — в админ-панели); '' — все
const callLine = () => String(settingJson('mz_line') || '');
const callLines = () => db.prepare(`SELECT c.line_key AS key, c.employee, MAX(c.sim) AS sim, COUNT(*) AS n,
  COALESCE((SELECT b.line FROM calls b WHERE b.line_key = c.line_key AND b.line <> '' ORDER BY b.ts DESC LIMIT 1), '') AS line FROM calls c GROUP BY c.line_key ORDER BY n DESC`).all();
// ?1 — выбранный номер. Пропущенный: клиенту потом перезвонили (исходящий) или он дозвонился сам
const CALLS_SQL = `SELECT c.id, c.direction, c.answered, c.phone, c.phone_key, c.contact, c.wait_s, c.talk_s, c.line, c.sim, c.employee, datetime(c.ts, 'unixepoch') AS at,
  CASE WHEN c.direction = 'in' AND c.answered = 0 AND c.phone_key <> '' THEN (SELECT datetime(MIN(b.ts), 'unixepoch') FROM calls b WHERE b.phone_key = c.phone_key AND b.ts > c.ts AND (?1 = '' OR b.line_key = ?1) AND (b.direction = 'out' OR b.answered = 1)) END AS back_at
  FROM calls c`;
const CALLS_MAX = 3000;
route('GET', '/api/calls', (req) => {
  const u = requireSection(req, 'calls');
  const q = new URL(req.url, 'http://x').searchParams;
  // Дни — по времени Ташкента
  const day = (v, add) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v)) ? Math.floor((Date.parse(v) - TASHKENT) / 1000) + add : null);
  const from = day(q.get('from'), 0) ?? 0, to = day(q.get('to'), 86400) ?? 9e12;
  const maxId = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m;
  const list = db.prepare(`${CALLS_SQL} WHERE (?1 = '' OR c.line_key = ?1) AND c.ts >= ?2 AND c.ts < ?3 ORDER BY c.ts DESC, c.id DESC LIMIT ?4`).all(callLine(), from, to, CALLS_MAX + 1);
  const more = list.length > CALLS_MAX;
  if (more) list.pop();
  // Клиент и его заказы — по последним 9 цифрам номера
  const known = new Map();
  for (const l of db.prepare('SELECT id, phone, client_name, company, status, manager_id FROM leads ORDER BY id DESC').all()) {
    const k = phoneKey(l.phone);
    if (k.length < 7) continue;
    const x = known.get(k) || { client: [l.company, l.client_name].filter(Boolean).join(' · '), orders: [], won: false };
    x.orders.push({ id: l.id, status: l.status });
    if (l.status === 'won') x.won = true;
    known.set(k, x);
  }
  const clients = canSection(u, 'clients');
  return { ...callsState(), max_id: maxId, choose_line: !callLine() && callLines().length > 1, more, list: list.map(({ phone_key, ...c }) => {
    const x = known.get(phone_key);
    return { ...c, client: x ? x.client : '', orders: x ? x.orders.slice(0, 5) : [], active: !!x && x.orders.some((o) => ['new', 'in_work', 'agreed'].includes(o.status)), client_key: x && x.won && clients ? 'p' + phone_key : '' };
  }) };
});
let mzManual = 0;
route('POST', '/api/calls/sync', async (req) => {
  requireSection(req, 'calls');
  if (Date.now() - mzManual > 5000) { mzManual = Date.now(); await syncCalls(); }
  return callsState();
});
// Подключение — только руководство. Ключ в ответе не возвращается
const mzInfo = () => {
  const cfg = settingJson('mz') || {};
  return { ...callsState(), domain: cfg.domain || '', user: cfg.user || '', total: db.prepare('SELECT COUNT(*) AS c FROM calls').get().c, line: callLine(), lines: callLines() };
};
route('GET', '/api/admin/calls', (req) => { requireSiteAdmin(req); return mzInfo(); });
route('PUT', '/api/admin/calls', async (req) => {
  requireSiteAdmin(req);
  const b = await readBody(req), old = settingJson('mz') || {};
  // Адрес можно вставить целиком: https://levelprint.moizvonki.ru/… → levelprint
  const domain = str(b.domain, 200).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.moizvonki\.ru$/, '');
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) || domain === 'www') throw new HttpError(400, 'mz_domain');
  const user = str(b.user, 120);
  if (!user) throw new HttpError(400, 'mz_user');
  const sameAcc = old.domain === domain && old.user === user;
  const key = str(b.key, 200) || (sameAcc ? old.key || '' : '');
  if (!key) throw new HttpError(400, 'mz_key');
  const cfg = { domain, user, key };
  await mzCall(cfg, 'calls.list', { from_date: Math.floor(Date.now() / 1000) - 86400, max_results: 1, supervised: 1 });   // проверка до сохранения
  saveSetting('mz', cfg);
  if (old.domain !== domain || old.user !== user) saveSetting('mz_state', {});
  if (old.domain && old.domain !== domain) saveSetting('mz_line', '');
  if (mzBusy) await mzBusy;
  await syncCalls();
  return mzInfo();
});
route('PUT', '/api/admin/calls/line', async (req) => {
  requireSiteAdmin(req);
  const line = str((await readBody(req)).line, 200);
  if (line && !callLines().some((l) => l.key === line)) throw new HttpError(400, 'mz_line');
  saveSetting('mz_line', line);
  return mzInfo();
});
// Отключить: ключ удаляется, загруженные звонки остаются
route('DELETE', '/api/admin/calls', (req) => {
  requireSiteAdmin(req);
  db.prepare("DELETE FROM settings WHERE key = 'mz'").run();
  return mzInfo();
});

// ---------- Ежедневная копия базы ----------
// data/backup/copies/<дата_время>-auto|manual: levelprint.db + uploads + meta.json. База — VACUUM INTO (целая, без остановки сайта),
// файлы — жёсткие ссылки: места не занимают, но остаются в копии, даже если заказ удалили. Хранятся 14 ежедневных и 5 ручных.
const COPIES = path.join(DATA_DIR, 'backup', 'copies');
const COPY_RE = /^\d{4}-\d{2}-\d{2}_\d{6}-(auto|manual)$/;
const COPY_KEEP = { auto: 14, manual: 5 };
const COPY_HOUR = 2;              // после 02:00 по Ташкенту; сайт в это время не работал — при первом запуске
const TASHKENT = 5 * 36e5;
let copyError = '', copyBusy = false;
const listCopies = () => {
  let names = [];
  try { names = fs.readdirSync(COPIES); } catch { return []; }
  return names.filter((n) => COPY_RE.test(n)).sort().reverse().map((id) => {
    try { return { ...JSON.parse(fs.readFileSync(path.join(COPIES, id, 'meta.json'), 'utf8')), id, kind: COPY_RE.exec(id)[1] }; } catch { return null; }
  }).filter(Boolean);
};
async function makeCopy(kind) {
  if (copyBusy) throw new HttpError(409, 'backup_busy');
  copyBusy = true;
  let at = Date.now(), id;
  // Имя — по времени до секунды; занято (две копии подряд) — следующая секунда
  for (;; at += 1000) {
    id = new Date(at + TASHKENT).toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '') + '-' + kind;
    if (!fs.existsSync(path.join(COPIES, id))) break;
  }
  const tmp = path.join(COPIES, 'tmp-' + id);
  try {
    fs.mkdirSync(path.join(tmp, 'uploads'), { recursive: true });
    const file = path.join(tmp, 'levelprint.db');
    db.prepare('VACUUM INTO ?').run(file);
    // Копию сразу проверяем; входы сотрудников (сессии) в ней не нужны
    const c = new DatabaseSync(file);
    let leads;
    try {
      if (c.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('quick_check');
      c.exec('PRAGMA secure_delete = ON; DELETE FROM sessions;');
      leads = c.prepare('SELECT COUNT(*) AS c FROM leads').get().c;
    } finally { c.close(); }
    let size = fs.statSync(file).size, files = 0;
    for (const f of await fs.promises.readdir(UPLOADS, { withFileTypes: true })) {
      if (!f.isFile() || PART_RE.test(f.name)) continue;
      const from = path.join(UPLOADS, f.name), to = path.join(tmp, 'uploads', f.name);
      try {
        await fs.promises.link(from, to).catch((err) => { if (err.code === 'ENOENT') throw err; return fs.promises.copyFile(from, to); });
        size += (await fs.promises.stat(to)).size;
        files++;
      } catch (err) { if (err.code !== 'ENOENT') throw err; }   // файл удалили во время копирования
    }
    fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ at, leads, files, size }));
    fs.renameSync(tmp, path.join(COPIES, id));
    copyError = '';
    // Старые копии удаляются только после удачной новой
    for (const old of listCopies().filter((x) => x.kind === kind).slice(COPY_KEEP[kind])) {
      await fs.promises.rm(path.join(COPIES, old.id), { recursive: true, force: true });
    }
    return { id };
  } catch (err) {
    copyError = err.code === 'ENOSPC' || /disk is full/i.test(err.message) ? 'disk_full' : 'backup_failed';
    console.error('backup:', err.message);
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    throw new HttpError(500, copyError);
  } finally { copyBusy = false; }
}
const dailyCopy = () => {
  const shift = TASHKENT - COPY_HOUR * 36e5, day = Math.floor((Date.now() + shift) / 864e5);
  const last = listCopies().find((x) => x.kind === 'auto');
  if (!copyBusy && (!last || Math.floor((last.at + shift) / 864e5) < day)) makeCopy('auto').catch(() => {});
};
route('GET', '/api/admin/backups', (req) => {
  requireSiteAdmin(req);
  return { list: listCopies(), error: copyError };
});
route('POST', '/api/admin/backups', (req) => {
  requireSiteAdmin(req);
  return makeCopy('manual');
});
// Скачать копию одним архивом .tar (открывается в Windows 11 и macOS): внутри папка data — база и файлы
const tarHeader = (name, size, at) => {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100); h.write('0000600\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(size.toString(8).padStart(11, '0') + '\0', 124); h.write(Math.floor(at / 1000).toString(8).padStart(11, '0') + '\0', 136);
  h.write('        0', 148); h.write('ustar\x0000', 257);
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
};
route('GET', '/api/admin/backups/download', async (req, p, res) => {
  const u = requireSiteAdmin(req);
  const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
  const copy = COPY_RE.test(id) && listCopies().find((x) => x.id === id);
  if (!copy) throw new HttpError(404, 'not_found');
  const dir = path.join(COPIES, id);
  const items = ['levelprint.db', ...fs.readdirSync(path.join(dir, 'uploads')).map((f) => 'uploads/' + f)]
    .map((name) => ({ name, size: fs.statSync(path.join(dir, name)).size }));
  const pad = (n) => (512 - (n % 512)) % 512;
  res.writeHead(200, {
    'Content-Type': 'application/x-tar', 'Cache-Control': 'no-store',
    'Content-Length': items.reduce((s, f) => s + 512 + f.size + pad(f.size), 1024),
    'Content-Disposition': 'attachment; filename="LevelPrint-' + id.slice(0, 10) + '.tar"',
  });
  console.log('backup ' + id + ' downloaded by user ' + u.id);
  await pipeline(async function* () {
    for (const f of items) {
      yield tarHeader('data/' + f.name, f.size, copy.at);
      yield* fs.createReadStream(path.join(dir, f.name));
      if (pad(f.size)) yield Buffer.alloc(pad(f.size));
    }
    yield Buffer.alloc(1024);
  }, res).catch((err) => { if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('backup download:', err.message); res.destroy(); });
});

// Админ-панель: сотрудники и настройки
route('GET', '/api/users', (req) => {
  requireSiteAdmin(req);
  return db.prepare('SELECT id, name, first_name, last_name, phone, login, role, position, active, profile_done, avatar FROM users ORDER BY id').all();
});
route('POST', '/api/users', async (req) => {
  requireSiteAdmin(req);
  const b = await readBody(req);
  const first = str(b.first_name, 80), last = str(b.last_name, 80), phone = str(b.phone, 40), login = str(b.login, 50), password = String(b.password || '');
  if (!first || !login) throw new HttpError(400, 'required');
  if (password.length < 6) throw new HttpError(400, 'short_password');
  if (password.length > PASS_MAX) throw new HttpError(400, 'long_password');
  if (db.prepare('SELECT 1 FROM users WHERE login = ? COLLATE NOCASE').get(login)) throw new HttpError(409, 'login_taken');
  const position = positionOf(b.position);
  // Полный доступ — только у директора, финансового директора и администратора
  const role = FULL_POSITIONS.includes(position) ? 'admin' : 'employee';
  const { lastInsertRowid } = db.prepare('INSERT INTO users (name, first_name, last_name, phone, login, pass_hash, role, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(fullName(first, last), first, last, phone, login, hashPassword(password), role, position);
  db.prepare("UPDATE users SET seen_since = datetime('now'), seen_call_id = (SELECT COALESCE(MAX(id), 0) FROM calls) WHERE id = ?").run(lastInsertRowid);
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/users/:id', async (req, p) => {
  const me = requireSiteAdmin(req);
  const b = await readBody(req);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(p.id);
  if (!user) throw new HttpError(404, 'not_found');
  const first = b.first_name !== undefined ? str(b.first_name, 80) || user.first_name : user.first_name;
  const last = b.last_name !== undefined ? str(b.last_name, 80) : user.last_name;
  const phone = b.phone !== undefined ? str(b.phone, 40) : user.phone;
  const name = fullName(first, last) || user.name;
  const position = positionOf(b.position, user.position);
  const role = FULL_POSITIONS.includes(position) ? 'admin' : 'employee';
  const active = b.active === undefined ? user.active : (b.active ? 1 : 0);
  // Нельзя отнять права или заблокировать самого себя — иначе можно остаться без администратора
  if (user.id === me.id && (!isFull({ role, position }) || (user.position === 'administrator' && position !== 'administrator') || !active)) throw new HttpError(400, 'self_lock');
  db.prepare('UPDATE users SET name = ?, first_name = ?, last_name = ?, phone = ?, role = ?, position = ?, active = ? WHERE id = ?')
    .run(name, first, last, phone, role, position, active, p.id);
  if (b.password) {
    if (String(b.password).length < 6) throw new HttpError(400, 'short_password');
    if (String(b.password).length > PASS_MAX) throw new HttpError(400, 'long_password');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(b.password)), p.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(p.id, me.token);
  }
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(p.id);
  return { ok: true };
});
route('DELETE', '/api/users/:id', (req, p) => {
  const me = requireSiteAdmin(req);
  if (Number(p.id) === me.id) throw new HttpError(400, 'self_lock');
  removeAvatarFile(db.prepare('SELECT avatar FROM users WHERE id = ?').get(p.id)?.avatar);
  db.prepare('DELETE FROM users WHERE id = ?').run(p.id);
  return { ok: true };
});
// Перевод текстов КП между русским и узбекским через Google Переводчик
const TR_LANGS = ['ru', 'uz'];
// Длинный текст переводится частями по строкам — адрес запроса не бесконечный
async function googleTranslate(text, from, to) {
  if (text.length > 1200) {
    const parts = [];
    for (const line of text.split('\n')) {
      const last = parts.length - 1;
      if (last >= 0 && parts[last].length + line.length < 1200) parts[last] += '\n' + line; else parts.push(line);
    }
    if (parts.length > 1) {
      const out = [];
      for (const x of parts) out.push(x.trim() ? await googleTranslate(x, from, to) : x);
      return out.join('\n');
    }
  }
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=${from}&tl=${to}&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('translate http ' + res.status);
  const data = await res.json();
  return (data[0] || []).map((seg) => seg[0]).join('');
}
route('POST', '/api/translate', async (req) => {
  requireUser(req);
  const b = await readBody(req);
  if (!TR_LANGS.includes(b.from) || !TR_LANGS.includes(b.to) || !Array.isArray(b.texts) || b.texts.length > 100) throw new HttpError(400, 'bad_request');
  const texts = b.texts.map((x) => String(x ?? '').slice(0, 4000));
  try {
    const out = [];
    for (let i = 0; i < texts.length; i += 5) {               // по 5 запросов одновременно
      out.push(...await Promise.all(texts.slice(i, i + 5).map((x) => (x.trim() ? googleTranslate(x, b.from, b.to) : x))));
    }
    return { texts: out };
  } catch (err) {
    console.error('translate:', err.message);
    throw new HttpError(502, 'translate_failed');
  }
});

route('PUT', '/api/company', async (req) => {
  requireSiteAdmin(req);
  const b = await readBody(req);
  const next = {};
  for (const k of COMPANY_KEYS) next[k] = str(b[k] ?? COMPANY_DEFAULT[k], 300);
  db.prepare("INSERT INTO settings (key, value) VALUES ('company', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  return getCompany();
});
route('PUT', '/api/settings', async (req) => {
  requireSiteAdmin(req);
  const b = await readBody(req);
  const margin = num(b.margin), vat = num(b.vat);
  if (margin <= 0 || vat > 100) throw new HttpError(400, 'bad_number');
  db.prepare("UPDATE settings SET value = ? WHERE key = 'margin'").run(String(margin));
  db.prepare("UPDATE settings SET value = ? WHERE key = 'vat'").run(String(vat));
  return getSettings();
});
function priceFrom(b) {
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'required');
  return { category: str(b.category, 80), name, size: str(b.size, 60), unit: str(b.unit, 20) || 'шт', price: num(b.price), note: str(b.note, 200) };
}
route('GET', '/api/pricelist', (req) => {
  requireCatalog(req);
  return db.prepare('SELECT * FROM price_list ORDER BY id').all();
});
route('POST', '/api/pricelist', async (req) => {
  requireAdmin(req);
  const x = priceFrom(await readBody(req));
  const { lastInsertRowid } = db.prepare('INSERT INTO price_list (category, name, size, unit, price, note) VALUES (?, ?, ?, ?, ?, ?)').run(x.category, x.name, x.size, x.unit, x.price, x.note);
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/pricelist/:id', async (req, p) => {
  requireAdmin(req);
  const x = priceFrom(await readBody(req));
  db.prepare('UPDATE price_list SET category = ?, name = ?, size = ?, unit = ?, price = ?, note = ? WHERE id = ?').run(x.category, x.name, x.size, x.unit, x.price, x.note, p.id);
  return { ok: true };
});
route('DELETE', '/api/pricelist/:id', (req, p) => {
  requireAdmin(req);
  db.prepare('DELETE FROM price_list WHERE id = ?').run(p.id);
  return { ok: true };
});

route('GET', '/api/stats', (req) => {
  requireSiteAdmin(req);
  const c = (sql) => db.prepare(sql).get().c;
  return {
    projects: c('SELECT COUNT(*) AS c FROM projects'),
    materials: c('SELECT COUNT(*) AS c FROM materials'),
    users: c('SELECT COUNT(*) AS c FROM users'),
    admins: adminCount(),
  };
});

// ---------- Статические файлы ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
// Обновления без «старой версии» в браузере (особенно Safari на телефоне):
// index.html никогда не кешируется, а app.js, styles.css, i18n.js подключаются с отпечатком содержимого (?v=...).
// Изменился файл — изменился адрес, и браузер сразу берёт новый. Ничего вручную менять не нужно.
const INDEX = path.join(PUBLIC, 'index.html');
const fileHash = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  let urlPath;
  try { urlPath = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  let file = path.normalize(path.join(PUBLIC, urlPath === '/' ? 'index.html' : urlPath));
  // Только файлы внутри public (с разделителем — чтобы не пускать в соседние папки вроде public_html)
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = INDEX;
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  if (file === INDEX) {
    const html = fs.readFileSync(INDEX, 'utf8').replace(/(src|href)="\/([\w.-]+\.(?:js|css))"/g, (m, attr, name) => {
      const asset = path.join(PUBLIC, name);
      return fs.existsSync(asset) ? `${attr}="/${name}?v=${fileHash(asset)}"` : m;
    });
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store, max-age=0' });
    return res.end(html);
  }
  const st = fs.statSync(file);
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = {
    'Content-Type': type, ETag: etag, 'Last-Modified': st.mtime.toUTCString(),
    // С отпечатком (?v=) файл не меняется никогда — можно хранить долго; без него — каждый раз проверять
    'Cache-Control': url.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, headers);
  pipeFile(file, res);
}

// ---------- Сервер ----------
// Заголовки безопасности для всех ответов: сайт нельзя встроить в чужую страницу (защита от «кликджекинга»),
// браузер не угадывает тип файлов, адрес страницы не уходит на сторонние сайты
const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  // script-src 'self': выполняются только файлы сайта — даже если в данные попадёт чужой скрипт, браузер его не запустит
  'Content-Security-Policy': "script-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
};
const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  // По HTTPS браузер запоминает: на этот сайт — только защищённое соединение
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  // Любая ошибка в обработке одного запроса не должна останавливать весь сайт
  try { await handle(req, res); } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 400, { error: 'bad_request' }); else res.destroy();
  }
});
async function handle(req, res) {
  const pathname = new URL(req.url, 'http://x').pathname;
  if (!pathname.startsWith('/api/')) return serveStatic(req, res);
  // Запросы, меняющие данные, принимаем только как JSON — это защищает от подделки форм с чужих сайтов
  const isPhotoUpload = req.method === 'POST' && (/^\/api\/projects\/\d+\/(photos|receipts)$/.test(pathname) || /^\/api\/leads\/\d+\/(receipts|photos|final-receipt|design-files)$/.test(pathname) || /^\/api\/design\/\d+\/(kp|final)$/.test(pathname) || /^\/api\/work\/\d+\/result$/.test(pathname) || /^\/api\/lead-notes\/\d+\/files$/.test(pathname) || /^\/api\/leads\/\d+\/install-photos$/.test(pathname) || pathname === '/api/profile/avatar' || pathname === '/api/tmp-file' || pathname === '/api/upload-part');
  if (req.method !== 'GET' && !isPhotoUpload && !(req.headers['content-type'] || '').includes('application/json')) {
    return send(res, 415, { error: 'json_only' });
  }
  const r = routes.find((x) => x.method === req.method && x.re.test(pathname));
  if (!r) return send(res, 404, { error: 'not_found' });
  const m = pathname.match(r.re);
  const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
  try {
    // Менеджер по продажам не открывает чужие заказы, их файлы, чеки и фото
    const lu = currentUser(req);
    if (salesOnlyOwn(lu)) {
      const lid = leadIdOfPath(pathname);
      const lead = lid && db.prepare('SELECT manager_id FROM leads WHERE id = ?').get(lid);
      if (lead && !ownLead(lu, lead)) throw new HttpError(403, 'forbidden');
    }
    const result = await r.handler(req, params, res);
    if (!res.headersSent && result !== undefined) send(res, 200, result);
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.code });
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: 'server_error' }); else res.destroy();
  }
}

// Индексы: списки открываются быстро и при тысячах заказов (несколько сотрудников одновременно)
// Позиция калькуляции, посчитанная по материалу заказа: mat_key — материал, mat_sig — его описание в момент расчёта, per_unit — расход на 1 шт
for (const [col, def] of [['mat_key', "TEXT NOT NULL DEFAULT ''"], ['mat_sig', "TEXT NOT NULL DEFAULT ''"], ['per_unit', 'REAL']]) {
  if (!hasColumn('lead_items', col)) db.exec(`ALTER TABLE lead_items ADD COLUMN ${col} ${def}`);
}
// calc_check = 1 — пока не посчитаны все материалы заказа, дальше калькуляции не пройти; у заказов, начатых раньше, — без проверки
if (!hasColumn('leads', 'calc_check')) {
  db.exec('ALTER TABLE leads ADD COLUMN calc_check INTEGER NOT NULL DEFAULT 1');
  db.exec("UPDATE leads SET calc_check = 0 WHERE status NOT IN ('new', 'in_work') OR offer_open = 1 OR EXISTS (SELECT 1 FROM lead_items i WHERE i.lead_id = leads.id)");
  // Дополнительным материалам прежних заказов — постоянные номера (uid)
  for (const l of db.prepare("SELECT id, prod_more FROM leads WHERE prod_more <> ''").all()) {
    let v = null;
    try { v = JSON.parse(l.prod_more); } catch {}
    if (!v || typeof v !== 'object') continue;
    for (const list of Object.values(v)) if (Array.isArray(list)) list.forEach((x, i) => { if (x && typeof x === 'object' && !x.uid) list[i] = { uid: crypto.randomBytes(5).toString('hex'), ...x }; });
    db.prepare('UPDATE leads SET prod_more = ? WHERE id = ?').run(JSON.stringify(v), l.id);
  }
}
db.exec(`
  CREATE INDEX IF NOT EXISTS lead_items_lead ON lead_items(lead_id);
  CREATE INDEX IF NOT EXISTS lead_photos_lead ON lead_photos(lead_id);
  CREATE INDEX IF NOT EXISTS lead_design_files_lead ON lead_design_files(lead_id);
  CREATE INDEX IF NOT EXISTS project_items_project ON project_items(project_id);
  CREATE INDEX IF NOT EXISTS project_photos_project ON project_photos(project_id);
  CREATE INDEX IF NOT EXISTS projects_lead ON projects(lead_id);
  CREATE INDEX IF NOT EXISTS leads_project ON leads(project_id);
`);

// Разобранные запросы к базе запоминаются: списки из тысяч заказов строятся в несколько раз быстрее.
// Включается после миграций — дальше структура таблиц не меняется
{
  const prepare = db.prepare.bind(db), cache = new Map();
  db.prepare = (sql) => {
    let st = cache.get(sql);
    if (!st) {
      if (cache.size >= 500) cache.clear();
      cache.set(sql, st = prepare(sql));
    }
    return st;
  };
}

// Заказы без установки, готовые и оплаченные до появления этого правила, — сразу в завершённые (кроме возвращённых в работу руководством)
for (const r of db.prepare(`SELECT p.lead_id FROM projects p JOIN leads l ON l.id = p.lead_id WHERE p.stage <> 'done' AND l.status = 'won' AND COALESCE(l.install, 0) <> 1
  AND NOT EXISTS (SELECT 1 FROM project_events e WHERE e.project_id = p.id AND e.kind = 'reopen')`).all()) autoFinish(r.lead_id, null);

// Просроченные входы удаляются при запуске и раз в час
const cleanSessions = () => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
cleanSessions();
setInterval(cleanSessions, 36e5).unref();
cleanParts();
setInterval(cleanParts, 36e5).unref();
// Недоделанные копии (сайт остановили посреди копирования) убираются; ежедневная — вскоре после запуска, дальше проверка каждые 30 минут
try { for (const n of fs.readdirSync(COPIES)) if (n.startsWith('tmp-') && Date.now() - fs.statSync(path.join(COPIES, n)).mtimeMs > 36e5) fs.rmSync(path.join(COPIES, n), { recursive: true, force: true }); } catch {}
setTimeout(syncCalls, 3000).unref();
setInterval(syncCalls, 6e4).unref();
setTimeout(dailyCopy, 5000).unref();
setInterval(dailyCopy, 18e5).unref();
// Большой файл может идти дольше 5 минут; вместо общего срока — обрыв, если 2 минуты нет никакого обмена
server.requestTimeout = 0;
server.timeout = 120000;
server.listen(PORT, () => console.log(`LevelPrint CRM: http://localhost:${PORT}`));
