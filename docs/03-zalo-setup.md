# 3. Kết nối Zalo Official Account

1. Tạo ứng dụng loại **Official Account** tại [developers.zalo.me](https://developers.zalo.me/) và liên kết với OA của bạn.
2. Lưu `ZALO_APP_ID`, `ZALO_APP_SECRET`, `ZALO_OA_SECRET` và lấy cặp access/refresh token đầu tiên.
3. Với project mới, `schema.sql` đã tạo bảng token. Với project hiện hữu, chạy migration `supabase/migrations/004_zalo_token_storage.sql` sau migration `003_security_hardening.sql`.
4. Lưu hai token ban đầu trong SQL Editor; bảng này chỉ cấp quyền cho `service_role`:
   ```sql
   insert into public.zalo_tokens (id, access_token, refresh_token)
   values (1, '<ACCESS_TOKEN>', '<REFRESH_TOKEN>')
   on conflict (id) do update
     set access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         updated_at = now();
   ```
   Chạy câu SQL trong **Supabase SQL Editor** (không phải shell). Không commit hoặc chia sẻ token.
5. Set secrets cho Edge Functions:
   ```bash
   supabase secrets set \
     ZALO_APP_ID="<app_id>" \
     ZALO_APP_SECRET="<app_secret>" \
     ZALO_OA_SECRET="<secret_key>" \
     REFRESH_TRIGGER_SECRET="<long-random-secret>"
   ```
   Webhook từ chối request nếu thiếu `ZALO_APP_ID`/`ZALO_OA_SECRET` hoặc MAC không hợp lệ.
6. Deploy functions:
   ```bash
   supabase functions deploy webhook-handler --no-verify-jwt
   supabase functions deploy send-message
   supabase functions deploy refresh-zalo-token --no-verify-jwt
   ```
7. Cấu hình **Webhook URL**: `https://<PROJECT_REF>.supabase.co/functions/v1/webhook-handler`
   - Subscribe: `user_send_text`, `user_send_image`, `user_send_sticker`, `user_send_link`.
8. **Lưu ý xoay vòng Refresh Token OAuth v4**:
   - Access token Zalo hết hạn sau ~25 giờ và refresh token mới sẽ được trả về sau mỗi lần đổi.
   - Edge Function `refresh-zalo-token` đọc refresh token và lưu cả token mới vào `public.zalo_tokens`; `webhook-handler` và `send-message` đọc access token từ bảng này.
   - Endpoint refresh fail-closed nếu `REFRESH_TRIGGER_SECRET` thiếu hoặc ngắn hơn 32 ký tự; deploy function bằng `--no-verify-jwt` chỉ vì nó xác thực header riêng này.
   - Thêm GitHub Actions Secrets `SUPABASE_URL` và `REFRESH_TRIGGER_SECRET`. Workflow `.github/workflows/refresh-zalo-token.yml` gọi function mỗi 12 giờ và tuần tự hóa các lần chạy.
   - Có thể chạy thủ công từ **Actions → Refresh Zalo OA Token → Run workflow**.
9. Zalo OA áp dụng cửa sổ CSKH **48 giờ** đối với endpoint `/v3.0/oa/message/cs`.
