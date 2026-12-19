---
name: browser-qa-queue
description: Quy trình kiểm thử giao diện và luồng nghiệp vụ bằng trình duyệt cho hệ thống gọi số Agribank (ẩn nav mặc định, mở khóa 5 lần + PIN, CRUD Cài đặt, đồng bộ đa tab, xuất báo cáo).
---

# Skill: Kiểm thử Trình duyệt (Browser QA)

Sau khi code xong từng phase hoặc trước khi bàn giao, mở ứng dụng qua local server (ví dụ `python3 -m http.server` hoặc Vite dev server) và thực hiện đủ 6 bài test sau:

1. **Test 1 — Ẩn thanh điều hướng mặc định:**
   - Truy cập trang chủ không có URL params.
   - Xác nhận `.nav-tabs` bị ẩn hoàn toàn, giao diện Kiosk hiển thị sạch sẽ.

2. **Test 2 — Cơ chế mở khóa 5 lần + PIN 4 số:**
   - Click 5 lần liên tiếp vào `.app-footer`.
   - Xác nhận Modal nhập PIN xuất hiện.
   - Nhập sai PIN (ví dụ `0000`) -> xác nhận báo lỗi và không mở khóa.
   - Nhập đúng PIN mặc định (`1234`) -> xác nhận `.nav-tabs` hiện đủ 4 tab và nút Khóa.

3. **Test 3 — Tab Cài đặt (CRUD & Branding):**
   - Đổi màu chủ đạo sang màu khác -> kiểm tra CSS variable thay đổi ngay.
   - Thêm 1 nhóm dịch vụ mới (ví dụ nhóm `D` - "Tư vấn & Mở thẻ") và 1 quầy mới (Quầy 10 gán nhóm `D`).
   - Chuyển sang Tab Kiosk và Tab TV -> xác nhận nhóm `D` và Quầy 10 xuất hiện ngay lập tức.

4. **Test 4 — Luồng lấy số, ưu tiên & gọi số:**
   - Bật chế độ Ưu tiên ở Kiosk -> bấm lấy số nhóm `B` -> xác nhận ra mã `UB001` và chế độ Ưu tiên tự tắt.
   - Lấy thêm 1 số thường nhóm `B` -> xác nhận ra mã `B001`.
   - Sang Tab GDV chọn Quầy 2 -> bấm Gọi số tiếp theo -> xác nhận gọi `UB001` trước `B001`.
   - Bấm Hoàn tất -> mở Dashboard Thống kê xác nhận có 1 lượt hoàn thành.

5. **Test 5 — Xuất báo cáo & URL Params:**
   - Bấm Xuất CSV và Xuất Excel -> xác nhận tải file thành công, không lỗi cú pháp.
   - Mở thử URL `?view=teller&counter=2` -> xác nhận vào thẳng Tab GDV và chọn sẵn Quầy 2.

6. **Test 6 — Console sạch lỗi:**
   - Kiểm tra DevTools Console: yêu cầu **0 lỗi đỏ (`Uncaught`, `SyntaxError`, `TypeError`)**.
