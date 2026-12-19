---
name: deploy
description: Kiểm tra nhanh trạng thái Git, tự viết commit message rõ ràng và đẩy code lên GitHub Pages.
---
Khi người dùng gọi `/deploy`:
1. Chạy `git status` và `git diff --stat` để xem các file đã thay đổi.
2. Nếu không có lỗi cú pháp rõ ràng, chạy `git add .`, tạo commit message tiếng Việt không dấu mô tả đúng thay đổi và chạy `git push origin main`.
3. Xác nhận đã push thành công để GitHub Pages tự động cập nhật.