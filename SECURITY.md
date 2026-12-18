# Chính sách bảo mật — Pyincc - Aurtum Chat

Bản quyền thuộc **Pyincc** (`bothelper.vn`). Dự án này nên được lưu ở **Private repository** để bảo vệ mã nguồn và cấu hình thương mại.

## Báo cáo lỗ hổng

Vui lòng **không** mở Issue công khai nếu phát hiện lỗ hổng bảo mật hoặc lộ token. Gửi email trực tiếp tới:

- **Email**: `pyincc@bothelper.vn`
- **Tiêu đề**: `[SECURITY] Pyincc - Aurtum Chat — <tóm tắt ngắn>`

## Nguyên tắc bảo mật bắt buộc

1. **Không bao giờ** đưa `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN`, `ZALO_OA_SECRET` hoặc `release.keystore` vào `www/`, Git commit, hay ảnh chụp màn hình.
2. Luôn giữ RLS ở chế độ `TO authenticated` (như trong `supabase/schema.sql`) và tắt **Allow new users to sign up** trên Supabase Auth khi dùng cho nội bộ shop.
3. Edge Function `send-message` bắt buộc xác thực JWT (`supabase.auth.getUser()`). Chỉ `webhook-handler` mới dùng `--no-verify-jwt` và phải verify chữ ký `X-Hub-Signature-256` (Meta) / MAC (Zalo).
