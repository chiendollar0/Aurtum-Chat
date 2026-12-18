# Aurtum Chat — Powered by Pyincc

Hộp thư đa kênh gọn nhẹ tích hợp AI tự động trả lời (**Facebook Page**, **Instagram DM**, **Zalo OA**) xây dựng trên **Supabase Serverless + Google Gemini + HTML/JS thuần + Capacitor 6**.

- **App ID**: `com.pyincc.aurtumchat`
- **Phiên bản**: `v1.0.0`
- **Đơn vị phát triển**: Pyincc — [bothelper.vn](https://www.bothelper.vn)
- **Liên hệ**: `pyincc@bothelper.vn`

## Cấu trúc dự án

```text
aurtum-chat/
├── www/                         # Web UI & PWA thuần (nhẹ, tối ưu cho máy yếu)
│   ├── index.html
│   ├── manifest.json
│   └── sw.js
├── supabase/
│   ├── schema.sql               # Bảng conversations, messages, index, Realtime, RLS Auth
│   └── functions/
│       ├── webhook-handler/     # Verify Meta/Zalo + AI Gemini auto-reply
│       └── send-message/        # Gửi tin thủ công (JWT verified)
├── scripts/
│   ├── build-apk.sh             # Build debug APK cục bộ
│   └── bump-version.mjs         # Tăng version package.json & build.gradle
├── .github/
│   ├── workflows/               # Build APK, Release, Refresh Zalo Token
│   └── ISSUE_TEMPLATE/          # Mẫu báo lỗi / đề xuất tính năng
├── docs/                        # Hướng dẫn triển khai từng bước (đã sửa lỗi định dạng)
├── capacitor.config.ts
├── package.json
└── .env.example
```

## Bắt đầu nhanh (3 bước)

1. **Supabase**: Tạo project (region Singapore), chạy `supabase/schema.sql`, tạo tài khoản admin trong **Authentication → Users**, tắt **Confirm email** nếu dùng nội bộ, và tắt **Allow new users to sign up**.
2. **Edge Functions**: Set secrets theo `.env.example`, sau đó deploy:
   ```bash
   supabase functions deploy webhook-handler --no-verify-jwt
   supabase functions deploy send-message
   ```
3. **Chạy app**: Mở `www/index.html` (hoặc host static HTTPS / build APK bằng GitHub Actions ở **Private repo**), nhập Supabase URL + Anon Key + tài khoản admin để đăng nhập.

## Tài liệu chi tiết

Xem [`docs/README.md`](./docs/README.md).

## Đóng góp

Xem [`CONTRIBUTING.md`](./CONTRIBUTING.md) để biết quy trình đóng góp.
