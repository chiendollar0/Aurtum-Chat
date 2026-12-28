# 1. Cài đặt Supabase — Autumn Chat

## 1.1 Tạo project
1. Truy cập [app.supabase.com](https://app.supabase.com/) → **New project**.
2. Chọn **Region**: `Southeast Asia (Singapore)`.
3. Lưu lại **Database Password**.
4. Vào **Project Settings → API** và lưu:
   - `Project URL` (`https://<PROJECT_REF>.supabase.co`)
   - `anon public key`
   - `Project Reference ID` (`<PROJECT_REF>`)

> Không đưa `service_role` key vào `www/index.html` hoặc client app.

## 1.2 Khởi tạo hoặc cập nhật database

Với project mới, mở **SQL Editor → New query**, chạy toàn bộ file [`../supabase/schema.sql`](../supabase/schema.sql). File này khởi tạo các bảng, hồ sơ agent/admin, phân quyền theo hội thoại, RLS và RPC ghi webhook có chống trùng.

Với project đã triển khai trước đây, sao lưu database rồi chạy lần lượt migration chưa áp dụng trong `supabase/migrations/`. Tối thiểu cần `002_multi_user_rls.sql` và `003_security_hardening.sql`. Không chạy lại `schema.sql` trên project đang hoạt động; schema này dành cho cài mới và sẽ đồng bộ policy.

File này tự tạo:
- Bảng `conversations`, `messages`, `profiles` và receipt chống xử lý webhook trùng
- Index truy vấn nhanh
- Bật Realtime cho cả 2 bảng
- Bật RLS theo assignment và trạng thái tài khoản
- RPC ghi inbound message cùng receipt trong một transaction

## 1.3 Tạo tài khoản quản trị (bắt buộc)
Vì `schema.sql` bật RLS chỉ cho phép user đã đăng nhập:
1. Vào **Authentication → Users → Add user → Create new user**.
2. Nhập email quản trị (ví dụ `pyincc@bothelper.vn`) và mật khẩu mạnh, tích **Auto Confirm User**.
3. Vào **Authentication → Providers → Email** (hoặc **Settings**): tắt **Allow new users to sign up** nếu chỉ mình bạn dùng app.
4. Trong SQL Editor, cấp quyền admin cho tài khoản đầu tiên:
   ```sql
   update public.profiles
   set role = 'admin', active = true
   where email = 'admin@example.com';
   ```
   Thay email ví dụ bằng email quản trị thực tế.

## 1.4 Set Secrets & Deploy Edge Functions
```bash
supabase login
supabase link --project-ref <PROJECT_REF>

supabase secrets set \
  GEMINI_API_KEY="AIzaSy..." \
  GEMINI_MODEL="gemini-3.5-flash-lite" \
  META_VERIFY_TOKEN="autumn_verify_2026" \
  META_APP_SECRET="your_meta_app_secret" \
  META_PAGE_ACCESS_TOKEN="your_page_access_token" \
  ZALO_APP_ID="your_zalo_app_id" \
  ZALO_APP_SECRET="your_zalo_app_secret" \
  ZALO_OA_SECRET="your_zalo_oa_secret" \
  REFRESH_TRIGGER_SECRET="long-random-secret"

supabase functions deploy webhook-handler --no-verify-jwt
supabase functions deploy send-message
supabase functions deploy refresh-zalo-token --no-verify-jwt
```

Với project mới, `schema.sql` đã tạo bảng `public.zalo_tokens`. Với project hiện hữu, chạy migration `004_zalo_token_storage.sql` sau migration `003_security_hardening.sql`, trước khi deploy functions. Sau đó thêm Zalo access/refresh token ban đầu theo hướng dẫn tại [`03-zalo-setup.md`](./03-zalo-setup.md). Không lưu service-role key trong GitHub Secrets hoặc client app.

> `schema.sql` là bản cài đặt ban đầu (v1.1). Sau khi chạy file này, chạy tiếp lần lượt các migration từ `005` trở đi trong `supabase/migrations/`.

Để khôi phục mật khẩu bằng mã trong ứng dụng, vào **Authentication → Email Templates → Reset Password** và thêm `{{ .Token }}` vào nội dung email.

Nếu cho nhân viên tự đăng ký trong ứng dụng, cần xử lý email xác nhận: máy chủ email mặc định của Supabase chỉ gửi tới thành viên của tổ chức Supabase, tối đa 2 email mỗi giờ ([tài liệu](https://supabase.com/docs/guides/auth/auth-smtp)). Chọn một trong hai cách:
- Cấu hình **Authentication → SMTP** bằng dịch vụ email riêng. Cách này cũng cần thiết để gửi email đặt lại mật khẩu.
- Tắt **Confirm email** trong **Authentication → Providers → Email**. Khi đó hãy xác minh người đăng ký trước khi kích hoạt.

Tài khoản mới luôn ở trạng thái chưa kích hoạt. Quản trị viên kích hoạt trong SQL Editor:
```sql
update public.profiles set active = true where email = 'nhanvien@example.com';
```

## 1.5 Kiểm tra nhanh
```bash
curl "https://<PROJECT_REF>.supabase.co/functions/v1/webhook-handler?hub.mode=subscribe&hub.verify_token=autumn_verify_2026&hub.challenge=hello123"
# Kết quả mong đợi: hello123
```
