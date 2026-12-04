// Сброс пароля сотрудника, если войти не получается (например, забыли пароль администратора).
// Запуск в папке проекта:  node scripts/reset-password.js <логин> <новый пароль>
// На хостинге база лежит в папке data рядом с server.js; другую папку можно указать через LP_DATA_DIR.
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const [login, password] = process.argv.slice(2);
if (!login || !password) {
  console.log('Как запустить: node scripts/reset-password.js <логин> <новый пароль>');
  process.exit(1);
}
if (password.length < 6) { console.log('Пароль должен быть не короче 6 символов.'); process.exit(1); }

const dataDir = process.env.LP_DATA_DIR || path.join(__dirname, '..', 'data');
const db = new DatabaseSync(path.join(dataDir, 'levelprint.db'));
const user = db.prepare('SELECT id, login, active FROM users WHERE login = ? COLLATE NOCASE').get(login);
if (!user) {
  console.log(`Сотрудник с логином «${login}» не найден. Есть логины: ${db.prepare('SELECT login FROM users ORDER BY id').all().map((u) => u.login).join(', ')}`);
  process.exit(1);
}
// Тот же способ хранения пароля, что и в server.js (scrypt с солью)
const salt = crypto.randomBytes(16).toString('hex');
const hash = crypto.scryptSync(password, salt, 64).toString('hex');
db.prepare('UPDATE users SET pass_hash = ?, active = 1 WHERE id = ?').run(`${salt}:${hash}`, user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
console.log(`Готово: пароль для «${user.login}» изменён${user.active ? '' : ', сотрудник разблокирован'}. Войдите с новым паролем.`);
