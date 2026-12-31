# 4. Cấu hình Google Gemini AI

1. Lấy API key tại [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Set vào Supabase:
   ```bash
   supabase secrets set GEMINI_API_KEY="AIzaSy..." GEMINI_MODEL="gemini-3.5-flash-lite"
   ```
3. Với prompt dài, lưu vào file tạm `prompt.txt` rồi set secret (nhớ xóa file sau khi set, file đã nằm trong `.gitignore`):
   ```bash
   supabase secrets set AI_SYSTEM_PROMPT="$(cat prompt.txt)"
   rm prompt.txt
   ```
4. `webhook-handler` tự lấy 6 tin gần nhất của hội thoại và gộp các tin liên tiếp cùng role (`user`/`model`) trước khi gọi Gemini để tránh lỗi `400 Bad Request`.
5. Xem lại bảng rate limit hiện hành trực tiếp trên Google AI Studio trước khi mở rộng lưu lượng lớn.
