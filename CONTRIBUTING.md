# Đóng góp cho Aurtum-Chat

Cảm ơn bạn đã quan tâm đến dự án! Mọi đóng góp đều được trân trọng, bao gồm báo lỗi, cải thiện tài
liệu và thay đổi mã nguồn.

## Trước khi bắt đầu

- Tìm trong Issues và Pull Requests hiện có để tránh làm trùng công việc.
- Với thay đổi lớn, hãy mở Issue để thảo luận hướng thực hiện trước.
- Giữ mỗi đóng góp tập trung vào một mục tiêu và nêu rõ vấn đề cần giải quyết.

## Thiết lập repo

Bạn cần Git để làm việc với repo:

```bash
git clone https://github.com/chiendollar0/Aurtum-Chat.git
cd Aurtum-Chat
```

Hiện repo mới có README giới thiệu, chưa có dependency, lệnh build hay bộ test riêng của dự án.
Khi các thành phần này được bổ sung, hãy cập nhật hướng dẫn thiết lập và kiểm tra tương ứng cùng
với thay đổi.

## Thực hiện thay đổi

1. Tạo branch từ `main` mới nhất:

   ```bash
   git switch main
   git pull --ff-only origin main
   git switch -c docs/mo-ta-thay-doi
   ```

2. Thực hiện thay đổi tập trung. Tuân theo định dạng và quy ước hiện có trong các file bạn sửa.
3. Xem lại thay đổi bằng `git diff` và chạy các bước kiểm tra phù hợp với file đã sửa.
4. Tạo commit với nội dung ngắn gọn, dễ hiểu. Khuyến khích dùng Conventional Commits, ví dụ:

   ```text
   docs: bổ sung hướng dẫn thiết lập
   fix: xử lý tin nhắn rỗng
   feat: thêm tìm kiếm hội thoại
   ```

## Mở Pull Request

Đẩy branch lên fork của bạn rồi mở Pull Request vào `chiendollar0/Aurtum-Chat:main`. PR nên có:

- Tóm tắt thay đổi và lý do thực hiện.
- Issue liên quan (nếu có).
- Các bước kiểm tra đã chạy, hoặc lý do không áp dụng.
- Ảnh chụp màn hình nếu thay đổi giao diện và có ích cho việc review.

Trước khi gửi PR, hãy đảm bảo thay đổi:

- Tập trung vào một mục tiêu chính.
- Không chứa file sinh tự động, build output hoặc thay đổi định dạng không liên quan.
- Không chứa mật khẩu, token, private key hay thông tin nhạy cảm khác.

Hãy trao đổi tôn trọng và mang tính xây dựng. Người review có thể yêu cầu chỉnh sửa trước khi
phê duyệt PR.

## Báo lỗi hoặc đề xuất cải thiện

Khi tạo Issue, hãy mô tả vấn đề hoặc ý tưởng rõ ràng. Với báo lỗi, cung cấp các bước tái hiện, kết
quả mong đợi, kết quả thực tế và thông tin môi trường liên quan. Không đăng thông tin đăng nhập,
nội dung hội thoại riêng tư hoặc dữ liệu nhạy cảm khác.

## Câu hỏi

Hiện tại, hãy dùng GitHub Issues cho câu hỏi và thảo luận về dự án.
