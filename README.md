# Pyincc - Autumn Chat

Hộp thư đa kênh gọn nhẹ tích hợp AI tự động trả lời (**Facebook Page**, **Instagram DM**, **Zalo OA**) xây dựng trên **Supabase Serverless + Google Gemini + HTML/JS thuần + Capacitor 8**.

- **App ID**: `com.pyincc.autumnchat`
- **Phiên bản**: `v1.3.0`
- **Đơn vị phát triển**: Pyincc — [bothelper.vn](https://www.bothelper.vn)
- **Liên hệ**: `pyincc@bothelper.vn`

## Cấu trúc dự án

```text
autumn-chat/
├── www/                         # Web UI & PWA thuần (nhẹ, tối ưu cho máy yếu)
│   ├── index.html
│   ├── manifest.json
│   └── sw.js
├── supabase/
│   ├── schema.sql               # Bảng conversations, messages, index, Realtime, RLS Auth
│   └── functions/
│       ├── webhook-handler/     # Verify Meta/Zalo + AI Gemini auto-reply
│       └── send-message/        # Gửi tin thủ công (JWT verified)
├── worker/                      # Zalo cá nhân (đăng nhập QR), chạy trên máy chủ riêng
├── native/                      # Icon và màn hình chờ Android, iOS
├── scripts/                     # Chuẩn bị dự án native, build, chạy thử, tăng phiên bản
├── tests/                       # Kiểm thử ứng dụng, Edge Functions, worker, database
├── .github/
│   ├── workflows/               # Kiểm thử + build Android/iOS + Release, Refresh Zalo Token
│   └── ISSUE_TEMPLATE/          # Mẫu báo lỗi / đề xuất tính năng
├── docs/                        # Hướng dẫn triển khai từng bước (đã sửa lỗi định dạng)
├── capacitor.config.json
├── package.json
└── .env.example
```

## Bắt đầu nhanh (3 bước)

1. **Supabase**: Tạo project (region Singapore), chạy `supabase/schema.sql`, tạo user trong **Authentication → Users**, rồi cấp role `admin` cho profile đầu tiên theo hướng dẫn tại `docs/01-supabase-setup.md`. Nếu dùng nội bộ, tắt **Confirm email** và **Allow new users to sign up**.
2. **Edge Functions**: Set secrets theo `.env.example`, sau đó deploy:
   ```bash
   supabase functions deploy webhook-handler --no-verify-jwt
   supabase functions deploy send-message
   ```
3. **Chạy app**: cần Node 22.18 trở lên.
   ```bash
   npm ci
   npm start          # mở bản web trên máy
   npm test           # kiểm thử ứng dụng, functions, worker (chạy `npm ci --prefix worker` và `npx playwright install chromium` trước)
   npm run test:db    # kiểm thử migration, cần Postgres
   ```

Thư mục `android/` và `ios/` được sinh ra từ mã nguồn bằng `npm run prepare:android` và `npm run prepare:ios`, không commit vào repo.

## Tài liệu chi tiết

Xem [`docs/README.md`](./docs/README.md).
