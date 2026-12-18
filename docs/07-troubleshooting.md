# 7. Xử lý sự cố (Troubleshooting)

| Triệu chứng / Mã lỗi | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| `403 Forbidden` khi verify Meta | `META_VERIFY_TOKEN` không khớp | Kiểm tra `supabase secrets list` và verify lại |
| `401 Invalid Meta signature` | `META_APP_SECRET` sai | Copy lại từ Meta App Settings → Basic |
| `401 Unauthorized` ở `send-message` | Chưa đăng nhập hoặc JWT hết hạn | Đăng xuất và đăng nhập lại bằng user trong Supabase Auth |
| Không thấy hội thoại sau khi login | RLS chặn anon hoặc chưa tạo user | Kiểm tra **Authentication → Users** và chạy lại `supabase/schema.sql` |
| Có tin `inbound`, không có `outbound` AI | `ai_enabled = false`, sai `GEMINI_API_KEY`, hoặc vượt quota `429` | Kiểm tra log: `supabase functions logs webhook-handler --tail` |
| Meta lỗi `#10` | Quá 24 giờ kể từ tin cuối của khách | Phản hồi trong 24h hoặc dùng message tag hợp lệ |
| Zalo lỗi `401` | `ZALO_OA_ACCESS_TOKEN` hết hạn | Chạy lại workflow `refresh-zalo-token.yml` |
