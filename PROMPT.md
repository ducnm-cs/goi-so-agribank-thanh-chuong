Hãy đóng vai Senior Frontend & Firebase Architect. Tôi muốn nâng cấp hệ thống gọi số tự động từ file tham chiếu `reference/agribank-thanh-chuong-goi-so.html` thành một dự án web đa file có cấu trúc sạch, chuyên nghiệp, nhưng **vẫn 100% miễn phí vận hành** (deploy trực tiếp lên GitHub Pages, đồng bộ real-time qua Firebase Realtime Database gói Spark miễn phí cho quy mô < 1.000 lượt/ngày).

Vui lòng đọc kỹ `GEMINI.md` và các rules trong `.agents/rules/` trước khi lập kế hoạch.

### YÊU CẦU TRIỂN KHAI CHÍNH
1. **Kiến trúc đa file (HTML5 + CSS3 + Vanilla JS ES Modules):**
   - Tách rõ `index.html`, thư mục `css/` và `js/` theo đúng cấu trúc trong `GEMINI.md`.
   - Giữ chế độ đồng bộ kép: Firebase RTDB (3 nhánh `config/`, `live/`, `history/YYYY-MM-DD/`) và fallback nội bộ (`localStorage` + `BroadcastChannel`).
   - Sửa triệt để lỗi `transaction()` trong `callNext()` và lỗi xuống dòng trong xuất CSV của file tham chiếu.

2. **Ẩn thanh điều hướng mặc định & Mở khóa bằng PIN:**
   - Mặc định ẩn `.nav-tabs` để khách hàng không bấm nhầm.
   - Nhấn **5 lần liên tiếp** vào thanh thông tin chân trang (`.app-footer`) để mở Modal nhập mã **PIN 4 chữ số** (mặc định `1234`, có bàn phím số ảo cho màn hình cảm ứng + hỗ trợ bàn phím máy tính).
   - Khi mở khóa thành công, hiện đủ 4 tab kèm nút **"🔒 Khóa thanh điều hướng"**.
   - Giữ hỗ trợ URL parameters (`?view=kiosk|tv|teller|settings&counter=1&autoprint=1`).

3. **Hoàn thiện 4 Tab:**
   - **Tab 1 — Kiosk Lấy số:** Hiển thị nhóm dịch vụ động từ Cài đặt, chế độ Ưu tiên tự tắt sau khi cấp phiếu, chống bấm đúp, in nhiệt K80.
   - **Tab 2 — Màn hình TV:** Lưới quầy co giãn động theo Cài đặt, nút Toàn màn hình (Fullscreen), hiệu ứng nhấp nháy quầy vừa gọi, lịch sử 3–5 lượt gọi gần nhất, chuông Ting + giọng nữ miền Bắc.
   - **Tab 3 — Giao dịch viên:** Chọn quầy động, lưu tên GDV, Gọi số tiếp (ưu tiên đầu số U), Gọi lại, Hoàn tất, phím tắt nhanh, Pop-up gọi số nổi kéo thả được, Dashboard KPI & xuất Excel/CSV không lỗi font.
   - **Tab 4 — Cài đặt (Quản trị viên - MỚI):**
     - Đổi tên ngân hàng/chi nhánh/chân trang, upload ảnh nén < 80KB (hoặc dán URL) cho Logo chính & Logo Đoàn TN.
     - Chọn màu chủ đạo/nhấn/ưu tiên cập nhật real-time + khôi phục mặc định.
     - CRUD nhóm hàng chờ (Thêm/Sửa/Xóa đầu số, tên, mô tả, VIP).
     - CRUD quầy giao dịch (Thêm/Sửa/Xóa số quầy, gán nhóm nghiệp vụ).
     - Đổi mã PIN 4 số, Reset đầu ngày, Backup/Restore cấu hình JSON, xem trạng thái kết nối Firebase.

### QUY TRÌNH THỰC HIỆN
- **Bước 1:** Đọc `reference/agribank-thanh-chuong-goi-so.html`, `GEMINI.md` và `.agents/rules/`, sau đó tạo bản **Implementation Plan** chia thành 4 Phase rõ ràng và dừng lại chờ tôi duyệt.
- **Bước 2:** Sau khi tôi duyệt, triển khai lần lượt từng Phase. Kết thúc dự án, chạy skill `firebase-rtdb-check` và `browser-qa-queue` để kiểm thử toàn diện rồi báo cáo kết quả.
