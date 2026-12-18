# 3. Kết nối Zalo Official Account

1. Tạo ứng dụng loại **Official Account** tại [developers.zalo.me](https://developers.zalo.me/) và liên kết với OA của bạn.
2. Lưu `ZALO_APP_ID`, `ZALO_APP_SECRET`, `ZALO_OA_SECRET`, `ZALO_OA_ACCESS_TOKEN`, `ZALO_REFRESH_TOKEN`.
3. Set secrets vào Supabase:
   ```bash
   supabase secrets set \
     ZALO_APP_ID="<app_id>" \
     ZALO_OA_ACCESS_TOKEN="<token>" \
     ZALO_OA_SECRET="<secret_key>" \
     ZALO_REFRESH_TOKEN="<refresh_token>"
   ```
   Webhook từ chối request nếu thiếu `ZALO_APP_ID` hoặc `ZALO_OA_SECRET`, hoặc MAC không hợp lệ.
4. Cấu hình **Webhook URL**: `https://<PROJECT_REF>.supabase.co/functions/v1/webhook-handler`
   - Subscribe: `user_send_text`, `user_send_image`, `user_send_sticker`, `user_send_link`.
5. **Lưu ý xoay vòng Refresh Token OAuth v4**:
   - Access token Zalo hết hạn sau ~25 giờ và refresh token mới sẽ được trả về sau mỗi lần đổi.
   - Workflow `.github/workflows/refresh-zalo-token.yml` đã gọi API đổi token và cập nhật thẳng lên Supabase Secrets qua `SUPABASE_ACCESS_TOKEN`.
   - Nếu chạy định kỳ lâu dài trên cloud, hãy lưu `refresh_token` mới nhất trong bảng bảo mật trên Supabase (chỉ service role đọc/ghi) để lần chạy sau luôn dùng token mới thay vì secret tĩnh trên GitHub.
6. Zalo OA áp dụng cửa sổ CSKH **48 giờ** đối với endpoint `/v3.0/oa/message/cs`.
