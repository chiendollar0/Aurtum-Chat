# 10. Build iOS

Workflow **Kiểm thử và build ứng dụng** build app bằng Xcode 26, mở thử trên máy ảo iPhone và biên dịch bản cho iPhone thật mà không cần tài khoản Apple.

## Gửi lên TestFlight
Cần tài khoản **Apple Developer Program**.
1. Trên [App Store Connect](https://appstoreconnect.apple.com/), tạo ứng dụng với Bundle ID `com.pyincc.autumnchat`.
2. Vào **Users and Access → Integrations → App Store Connect API**, tạo khoá quyền **Admin** và tải file `.p8` (chỉ tải được một lần).
3. Thêm secrets trong **Settings → Secrets and variables → Actions**:
   - `APPLE_TEAM_ID`
   - `ASC_KEY_ID`
   - `ASC_ISSUER_ID`
   - `ASC_KEY_P8_BASE64` (tạo bằng `base64 -i AuthKey_XXXX.p8`)
4. Chạy workflow bằng **Run workflow** hoặc đẩy tag `v*`.

Muốn gửi lại cùng một phiên bản, tăng ô **build_revision** khi chạy workflow vì App Store không nhận trùng số build.

## Trên máy Mac
Cần Xcode 26 và Node 22.18+.
```bash
npm ci
npm run prepare:ios
npx cap open ios
```
