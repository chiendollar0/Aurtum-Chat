# 2. Kết nối Facebook & Instagram (Meta)

1. Tạo Meta App loại **Business** tại [developers.facebook.com](https://developers.facebook.com/).
2. Vào **App Settings → Basic**, copy **App Secret** và chạy:
   ```bash
   supabase secrets set META_APP_SECRET="<app_secret>"
   ```
3. Thêm product **Messenger → Settings → Access Tokens**:
   - Liên kết Facebook Page → **Generate Token**
   - Set secret:
     ```bash
     supabase secrets set META_PAGE_ACCESS_TOKEN="<page_token>"
     ```
4. Cấu hình **Webhooks**:
   - Callback URL: `https://<PROJECT_REF>.supabase.co/functions/v1/webhook-handler`
   - Verify Token: `aurtum_verify_2026` (khớp `META_VERIFY_TOKEN`)
   - Subscribe: `messages`, `messaging_postbacks`
5. Với **Instagram DM**: thêm product **Instagram → API Setup**, dùng cùng Callback URL, Verify Token và `META_PAGE_ACCESS_TOKEN` của Page đã liên kết.
6. Lưu ý: Meta chỉ cho phép gửi `messaging_type: "RESPONSE"` trong **24 giờ** kể từ tin nhắn cuối của khách.
