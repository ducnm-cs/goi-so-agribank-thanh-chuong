---
name: firebase-rtdb-check
description: Kiểm tra tối ưu hóa Firebase Realtime Database, transaction an toàn, dung lượng gói Spark miễn phí và Security Rules trước khi hoàn tất hoặc deploy dự án gọi số.
---

# Skill: Kiểm tra & Tối ưu Firebase Realtime Database

Thực hiện rà soát các hạng mục sau trên toàn bộ mã nguồn `js/` và `firebase-rules.json`:

1. **Kiểm tra tách nhánh dữ liệu:**
   - Xác nhận `config/`, `live/`, và `history/YYYY-MM-DD/` được lắng nghe và ghi tách biệt.
   - Xác nhận không có thao tác `transaction()` nào chạy trực tiếp trên root `/` hoặc đọc kèm toàn bộ `history/`.

2. **Kiểm tra an toàn `transaction()`:**
   - Trong `issueTicket()` và `callNext()`, xác nhận các biến cờ trạng thái (như `isEmpty`, `issuedNum`) được reset ở đầu mỗi lần chạy callback `mutate` (vì Firebase transaction có thể retry nhiều lần).
   - Xác nhận callback hoàn tất có kiểm tra cả `error` và `committed`.

3. **Kiểm tra giới hạn gói miễn phí (Spark Plan):**
   - Xác nhận ảnh logo upload trong Cài đặt đã được nén `< 80KB` trước khi ghi lên `config/`.
   - Xác nhận chế độ đọc `history/` chỉ tải đúng ngày đang chọn trong Modal Thống kê (không tự động tải toàn bộ lịch sử khi Kiosk/TV mở).

4. **Kiểm tra Fallback Offline/Local:**
   - Xác nhận khi `firebaseConfig` chưa điền key thật, ứng dụng tự chuyển sang `localStorage` + `BroadcastChannel` mượt mà, không văng lỗi ra Console.

5. **Kiểm tra `firebase-rules.json`:**
   - Xác nhận file rules chặn ghi đè/xóa gốc database và validate kiểu dữ liệu cơ bản cho `config`, `live`, `history`.
