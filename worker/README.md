# Worker Zalo cá nhân

Tạo mã QR đăng nhập, nhận tin và gửi tin cho kênh "Zalo cá nhân". Nút **Kết nối Zalo (QR)** trong app chỉ hoạt động khi worker này đang chạy.

> `zca-js` là thư viện không chính thức, mô phỏng Zalo Web. Zalo có thể hạn chế hoặc khoá tài khoản dùng cách này. Nên dùng tài khoản phụ và ưu tiên Zalo OA cho việc bán hàng.

## Yêu cầu

- Máy chủ chạy liên tục 24/7 (VPS hoặc dịch vụ container). Không chạy được trên Supabase Edge Functions vì cần giữ kết nối WebSocket.
- Chỉ chạy **một** bản worker cho mỗi project Supabase.

## Chạy bằng Docker

```bash
cd worker
cp .env.example .env      # rồi điền 3 giá trị
docker build -t autunm-zalo-worker .
docker run -d --name autunm-zalo-worker --restart unless-stopped --env-file .env autunm-zalo-worker
docker logs -f autunm-zalo-worker   # phải thấy "Aurtum Zalo worker started."
```

## Chạy trực tiếp (Node.js 22 trở lên)

```bash
cd worker && npm ci && node --env-file=.env zalo.mjs
```

Mỗi tài khoản Zalo chỉ giữ một kết nối web. Khi mở Zalo Web ở nơi khác, worker tạm dừng 10 phút rồi kết nối lại.
