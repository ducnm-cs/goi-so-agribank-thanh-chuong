# Hệ thống Gọi số Tự động — Agribank Chi nhánh Thanh Chương

Ứng dụng web quản lý hàng chờ và gọi số thứ tự tự động dành cho sảnh giao dịch ngân hàng, được thiết kế với **chi phí vận hành 0đ** (triển khai tĩnh trên **GitHub Pages** kết hợp đồng bộ thời gian thực qua **Firebase Realtime Database** gói Spark miễn phí cho quy mô < 1.000 lượt/ngày và 10–15 thiết bị).

---

## 1. Tính năng nổi bật

### 🔐 Bảo mật giao diện & Chế độ đồng bộ kép
- **Đồng bộ kép (Dual-mode):** Tự động kết nối **Firebase RTDB** khi có cấu hình hợp lệ; tự động chuyển sang **Chế độ Nội bộ (`localStorage` + `BroadcastChannel`)** để chạy thử đa tab ngay trên 1 máy khi chưa điền khóa Firebase.
- **Ẩn thanh điều hướng mặc định:** Ngăn khách hàng chạm nhầm sang màn hình khác tại Kiosk.
- **Mở khóa bằng mã PIN 4 số:** Nhấn **5 lần liên tiếp trong vòng 3 giây** vào dòng chân trang (`.app-footer`) để mở hộp thoại nhập PIN (mặc định `1234`, hỗ trợ cả bàn phím ảo cảm ứng lẫn bàn phím máy tính). Sau khi cấu hình xong có thể bấm **🔒 Khóa thanh điều hướng** để ẩn lại.

### 🖥️ 4 Phân hệ nghiệp vụ
1. **Tab 1 — Kiosk Lấy số:**
   - Hiển thị thẻ nhóm dịch vụ tự động theo cấu hình quản trị.
   - Chế độ **Khách hàng Ưu tiên** (cấp mã đầu số `U`, ví dụ `UB001`) tự động tắt ngay sau khi cấp xong 1 phiếu.
   - Khóa chống chạm đúp `800ms` và hỗ trợ tự động in phiếu nhiệt khổ **K80 (78mm)**.
2. **Tab 2 — Màn hình TV Sảnh chờ:**
   - Lưới quầy tự động co giãn theo số lượng quầy thực tế, chữ số kích thước lớn dễ quan sát từ xa.
   - Hiệu ứng nhấp nháy nổi bật quầy vừa gọi, bảng **Lịch sử 5 lượt gọi gần nhất** và chế độ **Toàn màn hình (Fullscreen)**.
   - Âm thanh chuông **"Ting"** kèm **giọng đọc nữ miền Bắc** (ưu tiên Google TTS Online, tự động dự phòng giọng nữ Tiếng Việt của trình duyệt khi mất mạng, phát tuần tự không cắt câu).
3. **Tab 3 — Bảng điều khiển Giao dịch viên:**
   - Chọn quầy làm việc, lưu họ tên GDV phụ trách quầy.
   - **Gọi số tiếp theo** (tự động ưu tiên khách đầu số `U` trước khách thường), **Gọi lại**, **Hoàn tất / Trống quầy**.
   - **Pop-up gọi số nổi** thu gọn và kéo thả tự do ở góc màn hình + bộ phím tắt thao tác nhanh (`F2`, `F3`, `F4`, `F8`).
   - **Dashboard Thống kê KPI:** Biểu đồ năng suất từng quầy, xếp loại tự động, lọc theo ngày và xuất báo cáo **Excel (`.xls`) / CSV (`.csv`)** chuẩn Tiếng Việt có dấu.
4. **Tab 4 — Cài đặt (Quản trị viên):**
   - Tùy chỉnh tên ngân hàng, chi nhánh, khẩu hiệu, chân trang; tải lên Logo tự động nén **`< 80KB`** (hoặc dán URL ảnh).
   - Đổi bảng màu thương hiệu áp dụng tức thì (real-time) lên mọi thiết bị đang mở hoặc khôi phục mặc định.
   - Thêm / Sửa / Xóa **Nhóm dịch vụ** và **Quầy giao dịch** linh hoạt không cần sửa mã nguồn.
   - Đổi mã PIN 4 chữ số, **Reset số thứ tự đầu ngày**, **Sao lưu / Khôi phục cấu hình (`.json`)** và theo dõi trạng thái kết nối Firebase.

---

## 2. Hướng dẫn sử dụng nhanh

### Cách 1: Chạy thử ngay trên 1 máy (Không cần cài đặt)
Tại thư mục dự án, khởi chạy một máy chủ web tĩnh bất kỳ (ví dụ với Python):
```bash
python -m http.server 8080
```
Mở trình duyệt truy cập `http://localhost:8080`. Bạn có thể mở nhiều tab cùng lúc (1 tab Kiosk, 1 tab TV, 1 tab Giao dịch viên) để kiểm tra đồng bộ tức thì.

### Cách 2: Triển khai thực tế cho nhiều máy (Firebase + GitHub Pages)
1. Tạo dự án miễn phí trên [Firebase Console](https://console.firebase.google.com/) và bật **Realtime Database** (chọn cụm máy chủ `asia-southeast1`).
2. Vào mục **Rules** của Realtime Database, dán toàn bộ nội dung tệp `firebase-rules.json` vào và nhấn **Publish**.
3. Mở tệp `js/config.js`, thay thông tin dự án thật của bạn vào đối tượng `firebaseConfig`.
4. Đẩy toàn bộ mã nguồn lên kho lưu trữ GitHub và bật **Settings → Pages** để lấy đường dẫn sử dụng cho các máy trong chi nhánh.

---

## 3. Đường dẫn chuyên dụng & Phím tắt

### Đường dẫn cài sẵn cho từng thiết bị (URL Parameters)
| Thiết bị sử dụng | Đường dẫn gợi ý | Tác dụng |
| :--- | :--- | :--- |
| **Máy tính bảng / Cây Kiosk** | `/?view=kiosk&autoprint=1` | Mở thẳng Kiosk, ẩn điều hướng và bật sẵn tự động in phiếu K80 |
| **Smart TV khu vực sảnh chờ** | `/?view=tv` | Mở thẳng bảng TV (nhớ bấm nút **BẬT giọng đọc** và **Toàn màn hình** lần đầu) |
| **Máy tính Giao dịch viên** | `/?view=teller&counter=2` | Mở thẳng bảng GDV, chọn sẵn và cố định **Quầy 2** |
| **Máy Quản trị viên** | `/?view=settings` | Mở trang Cài đặt hệ thống |

### Phím tắt dành cho Giao dịch viên (Tab 3)
| Phím tắt | Chức năng |
| :---: | :--- |
| `F2` | Gọi số tiếp theo (ưu tiên đầu số `U`) |
| `F3` | Gọi lại số đang phục vụ |
| `F4` | Hoàn tất giao dịch / Đưa quầy về trạng thái trống |
| `F8` | Bật / Tắt bảng Pop-up gọi số nổi góc màn hình |

---

## 4. Vận hành hằng ngày cho Chi nhánh
- **Đầu giờ sáng:** Giao dịch viên hoặc Quản trị viên bấm nút **🔄 Reset đầu ngày** để đưa bộ đếm số phiếu về `001` (lịch sử giao dịch các ngày trước và cấu hình hệ thống vẫn được giữ nguyên).
- **Trên màn hình TV:** Sau khi mở trang TV, bấm một lần vào nút **🔇 Bấm để BẬT giọng đọc** (chuyển sang màu xanh **🔊 Đang BẬT giọng đọc**) để kích hoạt quyền phát âm thanh của trình duyệt.
- **Cuối ngày / Cuối tuần:** Mở **📊 Dashboard & Xuất thống kê** tại Tab Giao dịch viên, chọn ngày cần xem và xuất tệp **Excel (`.xls`)** hoặc **CSV (`.csv`)** để lưu trữ báo cáo hiệu suất.
