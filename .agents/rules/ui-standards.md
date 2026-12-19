---
trigger: glob
globs: "**/*.css, **/*.html, js/views/*.js"
description: Quy chuẩn giao diện Agribank, thiết kế Kiosk/TV/GDV/Cài đặt và mẫu in nhiệt K80
---

# Quy chuẩn Giao diện (UI/UX)

1. **Nhận diện thương hiệu & CSS Variables:**
   - Khai báo toàn bộ màu sắc qua CSS Variables trong `:root` (`--agri-red: #ae1c3f`, `--agri-dark: #7d112b`, `--agri-gold: #f59e0b`, `--priority-bg: #fffbeb`, `--bg-light: #f4f6f9`).
   - Khi Tab Cài đặt thay đổi màu, cập nhật trực tiếp `document.documentElement.style.setProperty(...)` để áp dụng real-time.

2. **Thanh điều hướng ẩn mặc định & Modal PIN:**
   - `.nav-tabs` phải có `display: none` mặc định khi tải trang.
   - `.app-footer` có `user-select: none` để khi bấm nhanh 5 lần không bị bôi đen văn bản.
   - Modal nhập mã PIN 4 số cần có bàn phím số ảo (0–9, Xóa, Đóng) kích thước lớn để dễ bấm trên màn hình cảm ứng Kiosk, đồng thời hỗ trợ gõ phím số trên bàn phím máy tính.

3. **Tab 1 — Kiosk Lấy số:**
   - Thiết kế chuẩn màn hình cảm ứng: thẻ dịch vụ lớn, dễ chạm, khoảng cách thoáng, có hiệu ứng phản hồi khi chạm và chống double-tap trong 800ms.
   - Tự động tắt chế độ Ưu tiên sau khi vừa in/cấp xong 1 phiếu ưu tiên.

4. **Tab 2 — Màn hình TV:**
   - Có nút bật/tắt **Toàn màn hình (Fullscreen API)** trên thanh điều khiển TV.
   - Số thứ tự tại từng quầy phải hiển thị cực lớn (`>= 46px`), tương phản cao, đọc rõ từ khoảng cách 4–6m.
   - Lưới quầy (`tv-grid`) tự động co giãn đẹp mắt theo số lượng quầy cấu hình trong Cài đặt.

5. **Tab 3 — Giao dịch viên:**
   - Giữ nguyên **Pop-up gọi số nổi** kéo thả được ở góc màn hình.
   - Modal Dashboard KPI & Báo cáo thống kê rõ ràng, hỗ trợ lọc theo ngày, biểu đồ thanh ngang, bảng xếp loại và xuất Excel/CSV không lỗi font.

6. **In phiếu nhiệt K80 (`print-k80.css`):**
   - Giữ nguyên định dạng `@media print` khổ giấy `78mm`, căn giữa, chữ đen trên nền trắng, ẩn toàn bộ giao diện web khi in.
