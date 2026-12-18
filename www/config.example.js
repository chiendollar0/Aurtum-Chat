// Copy file này thành www/config.js khi chạy local (KHÔNG commit www/config.js)
// Khi build qua GitHub Actions, workflow tự tạo www/config.js từ GitHub Secrets.
window.AUTUMN_CONFIG = {
  SUPABASE_URL: "https://YOUR_PROJECT_REF.supabase.co",
  SUPABASE_ANON_KEY: "YOUR_SUPABASE_ANON_KEY"
};
