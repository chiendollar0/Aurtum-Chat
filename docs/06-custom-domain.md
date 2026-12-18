# 6. Gắn Custom Domain vào Supabase

Custom Domain yêu cầu gói Supabase Pro. Nếu dùng Free tier, URL mặc định `https://<PROJECT_REF>.supabase.co` vẫn hoạt động đầy đủ.

1. Trong Supabase Dashboard → **Project Settings → General → Custom Domains**, thêm subdomain (ví dụ `api.bothelper.vn`).
2. Tạo bản ghi `CNAME` trên DNS:
   - **Name**: `api`
   - **Target**: `<PROJECT_REF>.supabase.co`
   - **Proxy (Cloudflare)**: tắt proxy (`DNS only` / mây xám) để Supabase xác minh SSL.
3. Chờ DNS lan truyền (`dig api.bothelper.vn CNAME +short`), bấm **Verify** trong Dashboard.
4. Cập nhật URL mới trong màn hình đăng nhập Pyincc - Aurtum Chat, Meta Webhooks và Zalo Webhook. Anon Key giữ nguyên không đổi.
