# 8. Kiến trúc hệ thống — Pyincc - Autumn Chat

```mermaid
flowchart TB
  C["Khách hàng (Facebook / Instagram / Zalo OA)"] -->|Webhook POST| WH["Edge Function: webhook-handler\n(Verify HMAC/MAC, normalize)"]
  WH -->|Upsert & Insert inbound| DB[("Supabase PostgreSQL\nconversations & messages + RLS")]
  WH -->|Nếu ai_enabled = true| AI["Google Gemini API\n(gemini-3.5-flash-lite)"]
  AI -->|Trả lời tự động| WH
  WH -->|Gửi phản hồi| C
  DB -->|WebSocket Realtime| APP["Autumn Chat\n(PWA / Capacitor 8 Android/iOS)"]
  APP -->|Đăng nhập JWT| AUTH["Supabase Auth"]
  APP -->|Gửi thủ công + JWT| SM["Edge Function: send-message"]
  SM -->|Graph API / Zalo OA API| C
  SM -->|Lưu outbound| DB
```

## Tóm tắt tầng kỹ thuật
- **Frontend**: HTML/CSS/JS thuần + PWA (`www/index.html`, `manifest.json`, `sw.js`), bọc native bằng Capacitor 8 (`com.pyincc.autumnchat`).
- **Backend**: 2 Supabase Edge Functions (`webhook-handler` tắt JWT nhưng verify chữ ký nền tảng; `send-message` xác thực JWT bằng `auth.getUser()`).
- **Database**: PostgreSQL với `conversations`, `messages`, index tối ưu và RLS bảo vệ bởi Supabase Auth (`TO authenticated`).
- **AI**: Google Gemini (`gemini-3.5-flash-lite`), lấy 6 tin gần nhất và gộp role liên tiếp trước khi gọi API.
