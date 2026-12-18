# Chính sách bảo mật — Autumn Chat

Bản quyền thuộc **Pyincc** (`bothelper.vn`). Dự án này nên được lưu ở **Private repository** để bảo vệ mã nguồn và cấu hình thương mại.

## Báo cáo lỗ hổng

Vui lòng **không** mở Issue công khai nếu phát hiện lỗ hổng bảo mật hoặc lộ token. Gửi email trực tiếp tới:

- **Email**: `pyincc@bothelper.vn`
- **Tiêu đề**: `[SECURITY] Autumn Chat — <tóm tắt ngắn>`

## Nguyên tắc bảo mật bắt buộc

1. **Không bao giờ** đưa `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `META_APP_SECRET`, `META_PAGE_ACCESS_TOKEN`, `ZALO_OA_SECRET` hoặc `release.keystore` vào `www/`, Git commit, hay ảnh chụp màn hình.
2. Giữ RLS cho các thao tác hội thoại/tin nhắn ở chế độ `TO authenticated`; policy phải kiểm tra profile `active` và quyền assignment. Với project đang tồn tại, áp dụng các migration theo thứ tự thay vì chạy lại `schema.sql`.
3. Edge Function `send-message` bắt buộc xác thực JWT (`supabase.auth.getUser()`) và chỉ gửi tới platform được hỗ trợ. Chỉ `webhook-handler` mới dùng `--no-verify-jwt`; yêu cầu `META_APP_SECRET`/chữ ký Meta hoặc `ZALO_APP_ID`, `ZALO_OA_SECRET`/MAC hợp lệ trước khi nhận webhook.
4. Chỉ chạy `scripts/create-demo-users.mjs` trên máy tin cậy; mật khẩu demo phải được cung cấp qua biến môi trường và service-role key tuyệt đối không commit. Token Zalo được lưu trong bảng `zalo_tokens` chỉ dành cho `service_role`; endpoint refresh yêu cầu `REFRESH_TRIGGER_SECRET`.
