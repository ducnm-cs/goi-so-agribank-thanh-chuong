---
trigger: glob
globs: "**/*.js, **/*.json, index.html"
description: Quy tắc kiến trúc JavaScript, đồng bộ Firebase RTDB, hiệu năng và bảo mật cho hệ thống gọi số
---

# Quy tắc Kiến trúc & Kỹ thuật

1. **Không bước build phức tạp:**
   - Sử dụng Vanilla JS với ES Modules (`<script type="module" src="./js/main.js"></script>`).
   - Nạp Firebase SDK v10+ từ CDN chính thức (`gstatic.com/firebasejs/`).
   - Tránh dùng inline `onclick="..."` trong HTML; dùng `addEventListener` hoặc event delegation sạch sẽ trong các module JS.

2. **Đồng bộ dữ liệu & Transaction an toàn:**
   - Mọi thao tác **lấy số (`issueTicket`)** và **gọi số (`callNext`)** trên Firebase BẮT BUỘC dùng `transaction()` trên nhánh `live/` để tránh 2 máy cấp trùng số hoặc 2 quầy gọi trùng 1 khách.
   - Khi mở khóa hoặc sửa đổi trong Tab Cài đặt, chỉ ghi vào nhánh `config/`. Mọi thiết bị đang mở phải lắng nghe `config/` để cập nhật ngay lập tức giao diện, màu sắc, danh sách hàng chờ và quầy mà không cần tải lại trang.
   - Khi hoàn tất giao dịch, đẩy record vào `history/YYYY-MM-DD/` bằng `push()` thay vì ghi đè toàn bộ mảng.

3. **Xử lý ảnh Logo trong Tab Cài đặt:**
   - Khi quản trị viên upload ảnh logo (Agribank / Đoàn Thanh niên), dùng `<canvas>` resize chiều cao tối đa `160px` và nén xuống `< 80KB` (WebP hoặc PNG Base64) trước khi lưu vào `config/branding`.
   - Hỗ trợ cả nhập URL ảnh trực tiếp.

4. **Hỗ trợ URL Parameters cho từng màn hình chuyên dụng:**
   - `?view=kiosk|tv|teller|settings`
   - `?counter=1` (chọn và khóa cứng quầy cho máy giao dịch viên)
   - `?autoprint=1` (tự động bật in nhiệt K80 cho máy Kiosk)

5. **Âm thanh gọi số (TV):**
   - Giữ chuông "Ting" tạo bằng Web Audio API.
   - Giọng đọc nữ miền Bắc (Online Google TTS làm ưu tiên + fallback sang `speechSynthesis` giọng nữ Tiếng Việt của trình duyệt khi mất mạng, lọc bỏ hoàn toàn giọng nam).
   - Hàng đợi phát âm thanh tuần tự (`announcementQueue`), không cắt ngang giữa câu.
