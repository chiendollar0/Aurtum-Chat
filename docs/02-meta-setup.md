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
4. Cấu hình **Webhooks** (giao diện mới: **Use cases → Messenger from Meta → Customize → Cấu hình webhook**):
   - Callback URL: `https://<PROJECT_REF>.supabase.co/functions/v1/webhook-handler`
   - Verify Token: `autumn_verify_2026` (khớp `META_VERIFY_TOKEN`)
   - Subscribe: `messages`, `messaging_postbacks`
   - Đăng ký riêng cho từng Page ở phần **Tạo mã truy cập** (Access Tokens). Xác minh Callback URL xong mà chưa đăng ký Page thì chưa có tin nào được gửi về.
   - Khi app Meta còn ở chế độ Development, chỉ tin từ người có vai trò trong app mới tới webhook.
5. Với **Instagram DM**: thêm product **Instagram → API Setup**, dùng cùng Callback URL, Verify Token và `META_PAGE_ACCESS_TOKEN` của Page đã liên kết.
6. Lưu ý: Meta chỉ cho phép gửi `messaging_type: "RESPONSE"` trong **24 giờ** kể từ tin nhắn cuối của khách.
