# 5. Build Android

## Bằng GitHub Actions
Workflow **Kiểm thử và build ứng dụng** chạy khi mở pull request, khi `main` thay đổi, khi đẩy tag `v*`, hoặc khi bấm **Run workflow**. Tải kết quả trong mục **Artifacts** của lần chạy, gói `autunm-chat-android`:

| File | Dùng để |
|---|---|
| `autunm-chat-<phiên bản>-debug.apk` | Cài thử trên điện thoại. Khoá debug đổi theo máy build nên có thể phải gỡ bản cũ trước khi cài. |
| `autunm-chat-<phiên bản>.apk` | Bản đã ký, phát hành trực tiếp |
| `autunm-chat-<phiên bản>.aab` | Bản đã ký, nộp Google Play |

Hai file đã ký chỉ có khi thêm đủ 4 secrets trong **Settings → Secrets and variables → Actions**:
- `ANDROID_KEYSTORE_BASE64` (tạo bằng `base64 -w0 release.keystore`)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Nếu ứng dụng đã từng phát hành, dùng lại đúng khoá cũ. Khoá mới sẽ khiến người dùng không cập nhật được.

## Phát hành phiên bản mới
1. `npm run bump:patch` (hoặc `bump:minor`) rồi commit và merge vào `main`.
2. Tạo tag `v<phiên bản>` khớp với `package.json` và đẩy lên. GitHub Release được tạo sau khi mọi kiểm thử đạt.

## Trên máy tính
Cần Node 22.18+, JDK 21 và Android SDK 36.
```bash
npm ci
npm run build:apk
```
File APK nằm tại `android/app/build/outputs/apk/debug/app-debug.apk`.
