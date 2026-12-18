# 5. Build APK Android (Ưu tiên Private GitHub Actions)

## Cách khuyến nghị (Không cần máy tính / Android Studio)
1. Tạo **Private repository** trên GitHub để bảo vệ mã nguồn.
2. Push toàn bộ thư mục `aurtum-chat/` lên nhánh `main` (có thể upload trực tiếp qua giao diện web GitHub Desktop site trên điện thoại).
3. Vào tab **Actions → Build Android APK** để tải `aurtum-chat-debug-apk` từ mục **Artifacts**.
4. Nếu build bản **Release** đã ký số, thêm 4 secrets trong **Settings → Secrets and variables → Actions**:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS`
   - `ANDROID_KEY_PASSWORD`

## Build cục bộ (nếu dùng máy tính có JDK 17 + Android SDK 34)
```bash
npm install
npm run build:apk
```
File APK xuất ra tại `android/app/build/outputs/apk/debug/app-debug.apk`.
