# 1. Cài đặt Supabase — Pyincc - Aurtum Chat

## 1.1 Tạo project
1. Truy cập [app.supabase.com](https://app.supabase.com/) → **New project**.
2. Chọn **Region**: `Southeast Asia (Singapore)`.
3. Lưu lại **Database Password**.
4. Vào **Project Settings → API** và lưu:
   - `Project URL` (`https://<PROJECT_REF>.supabase.co`)
   - `anon public key`
   - `Project Reference ID` (`<PROJECT_REF>`)

> Không đưa `service_role` key vào `www/index.html` hoặc client app.

## 1.2 Chạy Schema SQL
Mở **SQL Editor → New query**, dán toàn bộ nội dung file [`../supabase/schema.sql`](../supabase/schema.sql) và bấm **Run**.

File này tự tạo:
- Bảng `conversations` và `messages`
- Index truy vấn nhanh
- Bật Realtime cho cả 2 bảng
- Bật RLS bảo vệ bằng Supabase Auth (`TO authenticated`)

## 1.3 Tạo tài khoản quản trị (bắt buộc)
Vì `schema.sql` bật RLS chỉ cho phép user đã đăng nhập:
1. Vào **Authentication → Users → Add user → Create new user**.
2. Nhập email quản trị (ví dụ `pyincc@bothelper.vn`) và mật khẩu mạnh, tích **Auto Confirm User**.
3. Vào **Authentication → Providers → Email** (hoặc **Settings**): tắt **Allow new users to sign up** nếu chỉ mình bạn dùng app.

## 1.4 Set Secrets & Deploy Edge Functions
```bash
supabase login
supabase link --project-ref <PROJECT_REF>

supabase secrets set \
  GEMINI_API_KEY="AIzaSy..." \
  GEMINI_MODEL="gemini-2.5-flash" \
  META_VERIFY_TOKEN="aurtum_verify_2026" \
  META_APP_SECRET="your_meta_app_secret" \
  META_PAGE_ACCESS_TOKEN="your_page_access_token" \
  ZALO_OA_ACCESS_TOKEN="your_zalo_oa_token" \
  ZALO_OA_SECRET="your_zalo_oa_secret"

supabase functions deploy webhook-handler --no-verify-jwt
supabase functions deploy send-message
```

## 1.5 Kiểm tra nhanh
```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/webhook-handler?hub.mode=subscribe&hub.verify_token=aurtum_verify_2026&hub.challenge=hello123"
# Kết quả mong đợi: hello123
```
