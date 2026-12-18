# Changelog — Pyincc - Autumn Chat

Tất cả thay đổi quan trọng của dự án được ghi lại theo chuẩn [Semantic Versioning](https://semver.org/).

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
