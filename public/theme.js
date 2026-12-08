// Тема до отрисовки страницы (отдельный файл, чтобы политика безопасности запрещала встроенные скрипты)
document.documentElement.dataset.theme = localStorage.getItem('lp_theme') === 'dark' ? 'dark' : 'light';
