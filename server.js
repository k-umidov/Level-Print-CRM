// LevelPrint CRM — сервер без внешних зависимостей (Node.js 22.5+)
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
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

const POSITIONS = ['director', 'cfo', 'supply', 'printer', 'sales', 'worker'];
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
function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return token;
}
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function currentUser(req) {
  const token = parseCookies(req).lp_session;
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.id, u.name, u.login, u.role, u.position, u.active, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
  if (!row || row.expires_at < Date.now() || !row.active) return null;
  return { id: row.id, name: row.name, login: row.login, role: row.role, position: row.position, token };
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
  return `lp_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${req && isHttps(req) ? '; Secure' : ''}`;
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
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'bad_json'); }
}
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
function requireAdmin(req) {
  const u = requireUser(req);
  if (u.role !== 'admin') throw new HttpError(403, 'forbidden');
  return u;
}
function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const s = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  return { margin: s.margin ?? 3, vat: s.vat ?? 12 };
}
function projectTotals(projectId, settings = getSettings()) {
  const pr = db.prepare('SELECT margin, vat_on FROM projects WHERE id = ?').get(projectId) || {};
  const margin = pr.margin ?? settings.margin;
  const vatRate = pr.vat_on === 0 ? 0 : settings.vat;
  const { cost, marked, retail } = db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN source != 'price' THEN qty * price END), 0) AS cost,
      COALESCE(SUM(CASE WHEN source != 'price' THEN qty * price * COALESCE(margin, ?) END), 0) AS marked,
      COALESCE(SUM(CASE WHEN source = 'price' THEN qty * price END), 0) AS retail
    FROM project_items WHERE project_id = ?`).get(margin, projectId);
  const withMargin = marked + retail;
  const vat = withMargin * vatRate / 100;
  return { cost, retail, withMargin, vat, total: withMargin + vat };
}
function nextProjectNumber() {
  const rows = db.prepare('SELECT number FROM projects').all();
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.number, 10) || 0), 0);
  return String(max + 1).padStart(4, '0');
}
function adminCount() {
  return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND active = 1").get().c;
}

// Простая защита от подбора пароля: 10 неудачных попыток за 15 минут с одного адреса
const failedLogins = new Map();
function tooManyAttempts(ip) {
  const rec = failedLogins.get(ip);
  return rec && rec.count >= 10 && Date.now() - rec.first < 15 * 60e3;
}
function noteFailure(ip) {
  const rec = failedLogins.get(ip);
  if (!rec || Date.now() - rec.first > 15 * 60e3) failedLogins.set(ip, { count: 1, first: Date.now() });
  else rec.count++;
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
  const name = str(b.name), login = str(b.login, 50), password = String(b.password || '');
  if (!name || !login) throw new HttpError(400, 'required');
  if (password.length < 6) throw new HttpError(400, 'short_password');
  const { lastInsertRowid } = db.prepare("INSERT INTO users (name, login, pass_hash, role, position) VALUES (?, ?, ?, 'admin', 'director')")
    .run(name, login, hashPassword(password));
  const token = createSession(Number(lastInsertRowid));
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400, req) });
});

route('POST', '/api/login', async (req, _p, res) => {
  const ip = clientIp(req);
  if (tooManyAttempts(ip)) throw new HttpError(429, 'too_many');
  const b = await readBody(req);
  const user = db.prepare('SELECT * FROM users WHERE login = ?').get(str(b.login, 50));
  if (!user || !checkPassword(String(b.password || ''), user.pass_hash)) {
    noteFailure(ip);
    throw new HttpError(401, 'bad_credentials');
  }
  if (!user.active) throw new HttpError(403, 'blocked');
  failedLogins.delete(ip);
  const token = createSession(user.id);
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400, req) });
});
route('POST', '/api/logout', (req, _p, res) => {
  const token = parseCookies(req).lp_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0, req) });
});
route('GET', '/api/me', (req) => {
  const u = requireUser(req);
  return { user: { id: u.id, name: u.name, login: u.login, role: u.role, position: u.position }, settings: getSettings(), company: getCompany() };
});

// Материалы: смотреть могут все, менять — только администратор
const KINDS = ['material', 'service'];
function materialFrom(b) {
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'required');
  return { name, kind: KINDS.includes(b.kind) ? b.kind : 'material', unit: str(b.unit, 20) || 'шт', price: num(b.price), category: str(b.category, 80) };
}
route('GET', '/api/materials', (req) => {
  requireUser(req);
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
route('GET', '/api/projects/next-number', (req) => { requireUser(req); return { number: nextProjectNumber() }; });
route('GET', '/api/projects', (req) => {
  requireUser(req);
  const settings = getSettings();
  const rows = db.prepare(`
    SELECT p.id, p.number, p.name, p.client_name, u.name AS author,
      (SELECT COUNT(*) FROM project_items i WHERE i.project_id = p.id) AS items
    FROM projects p LEFT JOIN users u ON u.id = p.created_by
    ORDER BY p.id DESC`).all();
  return rows.map((r) => ({ ...r, total: projectTotals(r.id, settings).total }));
});
route('POST', '/api/projects', async (req) => {
  const u = requireUser(req);
  const b = await readBody(req);
  const name = str(b.name), number = str(b.number, 30) || nextProjectNumber();
  if (!name) throw new HttpError(400, 'required');
  if (db.prepare('SELECT 1 FROM projects WHERE number = ?').get(number)) throw new HttpError(409, 'number_taken');
  const { lastInsertRowid } = db.prepare('INSERT INTO projects (number, name, created_by, margin) VALUES (?, ?, ?, ?)').run(number, name, u.id, getSettings().margin);
  return { id: Number(lastInsertRowid) };
});
route('GET', '/api/projects/:id', (req, p) => {
  requireUser(req);
  const project = db.prepare(`SELECT p.*, u.name AS author FROM projects p LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ?`).get(p.id);
  if (!project) throw new HttpError(404, 'not_found');
  project.items = db.prepare('SELECT * FROM project_items WHERE project_id = ? ORDER BY id').all(p.id);
  project.photos = db.prepare('SELECT id, original_name, created_at, purpose FROM project_photos WHERE project_id = ? ORDER BY id').all(p.id);
  if (project.margin == null) project.margin = getSettings().margin;
  return project;
});
route('PUT', '/api/projects/:id', async (req, p) => {
  requireUser(req);
  const b = await readBody(req);
  const cur = db.prepare('SELECT * FROM projects WHERE id = ?').get(p.id);
  if (!cur) throw new HttpError(404, 'not_found');
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
  const next = { ...cur };
  if (has('name')) next.name = str(b.name);
  if (has('number')) next.number = str(b.number, 30);
  if (!next.name || !next.number) throw new HttpError(400, 'required');
  if (has('margin')) { next.margin = num(b.margin); if (next.margin <= 0 || next.margin > 100) throw new HttpError(400, 'bad_number'); }
  if (has('vat_on')) next.vat_on = b.vat_on ? 1 : 0;
  for (const k of ['client_name', 'client_phone', 'client_telegram', 'location']) if (has(k)) next[k] = str(b[k], 300);
  if (has('notes')) next.notes = str(b.notes, 5000);
  if (has('offer')) {
    const json = JSON.stringify(b.offer ?? {});
    if (json.length > 100000) throw new HttpError(413, 'too_large');
    next.offer = json;
  }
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
route('DELETE', '/api/projects/:id', (req, p) => {
  requireAdmin(req);
  const files = db.prepare('SELECT file FROM project_photos WHERE project_id = ?').all(p.id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(p.id);
  for (const f of files) fs.rm(path.join(UPLOADS, f.file), { force: true }, () => {});
  return { ok: true };
});

// Фото проекта: загрузка отдельным запросом с типом image/*, до 15 МБ
const PHOTO_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif' };
route('POST', '/api/projects/:id/photos', async (req, p) => {
  const u = requireUser(req);
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(p.id)) throw new HttpError(404, 'not_found');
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
  const fileName = `p${p.id}-${crypto.randomBytes(8).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS, fileName), Buffer.concat(chunks));
  let original = '';
  try { original = decodeURIComponent(String(req.headers['x-file-name'] || '')); } catch {}
  const purpose = req.headers['x-photo-purpose'] === 'offer' ? 'offer' : 'project';
  const { lastInsertRowid } = db.prepare('INSERT INTO project_photos (project_id, file, mime, original_name, uploaded_by, purpose) VALUES (?, ?, ?, ?, ?, ?)')
    .run(p.id, fileName, mime, original.slice(0, 200), u.id, purpose);
  return { id: Number(lastInsertRowid) };
});
route('GET', '/api/photos/:id', (req, p, res) => {
  requireUser(req);
  const ph = db.prepare('SELECT * FROM project_photos WHERE id = ?').get(p.id);
  if (!ph) throw new HttpError(404, 'not_found');
  const full = path.join(UPLOADS, ph.file);
  if (!fs.existsSync(full)) throw new HttpError(404, 'not_found');
  res.writeHead(200, { 'Content-Type': ph.mime, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(full).pipe(res);
});
route('DELETE', '/api/photos/:id', (req, p) => {
  requireUser(req);
  const ph = db.prepare('SELECT * FROM project_photos WHERE id = ?').get(p.id);
  if (!ph) throw new HttpError(404, 'not_found');
  db.prepare('DELETE FROM project_photos WHERE id = ?').run(p.id);
  fs.rm(path.join(UPLOADS, ph.file), { force: true }, () => {});
  return { ok: true };
});

// Позиции калькуляции
route('POST', '/api/projects/:id/items', async (req, p) => {
  requireUser(req);
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(p.id)) throw new HttpError(404, 'not_found');
  const b = await readBody(req);
  const qty = num(b.qty ?? 1);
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
  const { lastInsertRowid } = db.prepare('INSERT INTO project_items (project_id, material_id, price_id, source, name, unit, qty, price) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(p.id, item.material_id, item.price_id, item.source, item.name, item.unit, qty, item.price);
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/items/:id', async (req, p) => {
  requireUser(req);
  const b = await readBody(req);
  const name = str(b.name);
  if (!name) throw new HttpError(400, 'required');
  const cur = db.prepare('SELECT margin FROM project_items WHERE id = ?').get(p.id);
  if (!cur) throw new HttpError(404, 'not_found');
  let margin = cur.margin;
  if (Object.prototype.hasOwnProperty.call(b, 'margin')) {
    if (b.margin === null || b.margin === '') margin = null;
    else { margin = num(b.margin); if (margin <= 0 || margin > 100) throw new HttpError(400, 'bad_number'); }
  }
  db.prepare('UPDATE project_items SET name = ?, unit = ?, qty = ?, price = ?, margin = ? WHERE id = ?')
    .run(name, str(b.unit, 20) || 'шт', num(b.qty), num(b.price), margin, p.id);
  return { ok: true };
});
route('POST', '/api/projects/:id/reset-margins', (req, p) => {
  requireUser(req);
  db.prepare('UPDATE project_items SET margin = NULL WHERE project_id = ?').run(p.id);
  return { ok: true };
});
route('DELETE', '/api/items/:id', (req, p) => {
  requireUser(req);
  db.prepare('DELETE FROM project_items WHERE id = ?').run(p.id);
  return { ok: true };
});

// Админ-панель: сотрудники и настройки
route('GET', '/api/users', (req) => {
  requireAdmin(req);
  return db.prepare('SELECT id, name, login, role, position, active FROM users ORDER BY id').all();
});
route('POST', '/api/users', async (req) => {
  requireAdmin(req);
  const b = await readBody(req);
  const name = str(b.name), login = str(b.login, 50), password = String(b.password || '');
  if (!name || !login) throw new HttpError(400, 'required');
  if (password.length < 6) throw new HttpError(400, 'short_password');
  if (db.prepare('SELECT 1 FROM users WHERE login = ?').get(login)) throw new HttpError(409, 'login_taken');
  const role = b.role === 'admin' ? 'admin' : 'employee';
  const { lastInsertRowid } = db.prepare('INSERT INTO users (name, login, pass_hash, role, position) VALUES (?, ?, ?, ?, ?)').run(name, login, hashPassword(password), role, positionOf(b.position));
  return { id: Number(lastInsertRowid) };
});
route('PUT', '/api/users/:id', async (req, p) => {
  const me = requireAdmin(req);
  const b = await readBody(req);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(p.id);
  if (!user) throw new HttpError(404, 'not_found');
  const name = str(b.name) || user.name;
  const role = b.role === 'admin' ? 'admin' : b.role === 'employee' ? 'employee' : user.role;
  const position = positionOf(b.position, user.position);
  const active = b.active === undefined ? user.active : (b.active ? 1 : 0);
  // Нельзя отнять права или заблокировать самого себя — иначе можно остаться без администратора
  if (user.id === me.id && (role !== 'admin' || !active)) throw new HttpError(400, 'self_lock');
  db.prepare('UPDATE users SET name = ?, role = ?, position = ?, active = ? WHERE id = ?').run(name, role, position, active, p.id);
  if (b.password) {
    if (String(b.password).length < 6) throw new HttpError(400, 'short_password');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(String(b.password)), p.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(p.id, me.token);
  }
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(p.id);
  return { ok: true };
});
route('DELETE', '/api/users/:id', (req, p) => {
  const me = requireAdmin(req);
  if (Number(p.id) === me.id) throw new HttpError(400, 'self_lock');
  db.prepare('DELETE FROM users WHERE id = ?').run(p.id);
  return { ok: true };
});
// Перевод текстов КП между русским и узбекским через Google Переводчик
const TR_LANGS = ['ru', 'uz'];
async function googleTranslate(text, from, to) {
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
  requireAdmin(req);
  const b = await readBody(req);
  const next = {};
  for (const k of COMPANY_KEYS) next[k] = str(b[k] ?? COMPANY_DEFAULT[k], 300);
  db.prepare("INSERT INTO settings (key, value) VALUES ('company', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  return getCompany();
});
route('PUT', '/api/settings', async (req) => {
  requireAdmin(req);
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
  requireUser(req);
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
  requireAdmin(req);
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
function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.normalize(path.join(PUBLIC, urlPath === '/' ? 'index.html' : urlPath));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

// ---------- Сервер ----------
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname;
  if (!pathname.startsWith('/api/')) return serveStatic(req, res);
  // Запросы, меняющие данные, принимаем только как JSON — это защищает от подделки форм с чужих сайтов
  const isPhotoUpload = req.method === 'POST' && /^\/api\/projects\/\d+\/photos$/.test(pathname);
  if (req.method !== 'GET' && !isPhotoUpload && !(req.headers['content-type'] || '').includes('application/json')) {
    return send(res, 415, { error: 'json_only' });
  }
  const r = routes.find((x) => x.method === req.method && x.re.test(pathname));
  if (!r) return send(res, 404, { error: 'not_found' });
  const m = pathname.match(r.re);
  const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
  try {
    const result = await r.handler(req, params, res);
    if (!res.headersSent && result !== undefined) send(res, 200, result);
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.code });
    console.error(err);
    send(res, 500, { error: 'server_error' });
  }
});

db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
server.listen(PORT, () => console.log(`LevelPrint CRM: http://localhost:${PORT}`));
