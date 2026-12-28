# Changelog — Pyincc - Autumn Chat

Tất cả thay đổi quan trọng của dự án được ghi lại theo chuẩn [Semantic Versioning](https://semver.org/).

## [1.3.0] — 2026-12-21

### Thêm mới
- Ứng dụng iOS và quy trình build, chạy thử trên máy ảo cho cả Android và iOS.
- Đổi và khôi phục mật khẩu, xoá tài khoản, đánh dấu đã đọc ngay trong ứng dụng.
- Bộ kiểm thử cho giao diện, Edge Functions, Zalo worker và phân quyền database.

### Sửa lỗi
- Chủ workspace nhận, trả hội thoại và bật tắt AI được mà không cần quyền admin toàn hệ thống.
- Tin có ảnh, tệp hoặc nút bấm không còn bị bỏ qua; sự kiện đã xem, đã gửi không còn gây lỗi webhook.
- Lỗi Zalo trả về với HTTP 200 được nhận diện là gửi thất bại.
- Zalo cá nhân: giữ phiên khi mất mạng tạm thời, cập nhật trạng thái tin đã gửi.
- Đăng ký tài khoản báo rõ kết quả và giữ thông báo trên màn hình, kể cả khi email đã có tài khoản hoặc không gửi được email xác nhận.
- Hội thoại sắp theo tin mới nhất, không trùng tin, tự đồng bộ lại khi có mạng.

### Thay đổi
- Capacitor 8 (Android SDK 36, iOS 15 trở lên), Graph API v27.0, Gemini `gemini-3.5-flash-lite`.
- Thư viện Supabase đóng gói sẵn trong ứng dụng, không tải từ CDN khi mở.

## [1.2.0] — 2026-12-18

### Thêm mới
- Thêm script provision ba tài khoản demo với mật khẩu riêng lấy từ environment.
- Tự refresh và lưu cặp Zalo OA token trong bảng chỉ dành cho `service_role`; messaging functions dùng access token đã xoay vòng.

## [1.1.1] — 2026-12-18

### Sửa lỗi bảo mật và tính toàn vẹn
- Khóa RLS theo profile đang hoạt động, đồng bộ schema cài mới với migration.
- Từ chối webhook khi thiếu chữ ký/cấu hình bắt buộc và ghi nhận message cùng receipt chống trùng trong một transaction.
- Từ chối gửi tin trên nền tảng chưa hỗ trợ.

## [1.1.0] — 2026-12-18

### Thay đổi
- Đổi thương hiệu ứng dụng thành **Autumn Chat** với App ID `com.pyincc.autumnchat`.
- Bổ sung phân quyền nhiều nhân viên, giao hội thoại và chính sách RLS qua migration `002_multi_user_rls.sql`.
- Cập nhật giao diện web/PWA, bộ nhận diện và workflow build Android.

## [1.0.0] — 2026-12-18

### Thêm mới
- Giao diện web/PWA **Autumn Chat** thuần HTML/CSS/JS tối ưu cho điện thoại (có chế độ xem trước dữ liệu mẫu cục bộ).
- Database schema `supabase/schema.sql` với bảng `conversations`, `messages`, Realtime và RLS bảo vệ bằng Supabase Auth (`TO authenticated`).
- Edge Function `webhook-handler` hỗ trợ Facebook Page, Instagram DM, Zalo OA, verify chữ ký HMAC-SHA256 / MAC, gộp role hội thoại và tự động trả lời bằng Google Gemini (`gemini-2.5-flash`).
- Edge Function `send-message` xác thực JWT trước khi gửi tin nhắn thủ công ra nền tảng.
- Workflow GitHub Actions: `build-android.yml`, `release.yml`, `refresh-zalo-token.yml` (đồng bộ secret trực tiếp lên Supabase).
- Script `scripts/bump-version.mjs` và `scripts/build-apk.sh`.
- Bộ template Issue/PR, `SECURITY.md` và bộ tài liệu `docs/` đã chuẩn hóa Markdown.
