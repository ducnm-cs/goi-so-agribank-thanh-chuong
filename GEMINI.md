# Dự án: Hệ thống Gọi số Tự động - Agribank Chi nhánh Thanh Chương

## 1. Mục tiêu & Ràng buộc cốt lõi
- Nâng cấp từ file tham chiếu `reference/agribank-thanh-chuong-goi-so.html` thành dự án web đa file có cấu trúc sạch, dễ bảo trì.
- **Chi phí vận hành: 0đ** — Deploy tĩnh trên **GitHub Pages** + đồng bộ real-time qua **Firebase Realtime Database (Spark Plan miễn phí)**, phù hợp quy mô < 1.000 lượt khách/ngày và 10–15 thiết bị kết nối đồng thời.
- **Ngôn ngữ:** Toàn bộ giao diện, thông báo, báo cáo xuất file và chú thích code dùng **Tiếng Việt có dấu**.
- **Chế độ kép (Dual-mode):**
  1. Tự động chạy **Firebase Realtime Database** khi `firebaseConfig` hợp lệ.
  2. Tự động fallback sang **Nội bộ (`localStorage` + `BroadcastChannel`)** khi chưa cấu hình Firebase để test ngay trên 1 máy.

## 2. Cấu trúc thư mục mục tiêu
```text
/
├── index.html
├── firebase-rules.json
├── css/
│   ├── variables.css
│   ├── base.css
│   ├── kiosk.css
│   ├── tv.css
│   ├── teller.css
│   ├── settings.css
│   └── print-k80.css
├── js/
│   ├── config.js
│   ├── store.js
│   ├── firebase-sync.js
│   ├── audio-tts.js
│   ├── analytics.js
│   └── views/
│       ├── kiosk.js
│       ├── tv.js
│       ├── teller.js
│       └── settings.js
└── reference/
    └── agribank-thanh-chuong-goi-so.html
```

## 3. Cấu trúc dữ liệu Firebase (3 nhánh độc lập)
- `config/`: `branding` (tên ngân hàng, chi nhánh, footer, logo Base64 < 80KB), `theme` (màu sắc), `pin` (mã PIN 4 số mặc định `1234`), `serviceGroups` (danh sách nhóm dịch vụ động), `counters` (danh sách quầy động).
- `live/`: `lastSeq`, `lastPrioritySeq`, `queues`, `priorityQueues`, `counterStates`, `tellerNames`, `ticketMeta`, `activeSessions`, `lastCall`.
- `history/YYYY-MM-DD/`: mảng/object lưu lịch sử các lượt giao dịch đã hoàn tất theo từng ngày. **Tuyệt đối không gộp `history` vào chung nhánh `live/`** để tránh nặng băng thông khi chạy `transaction()`.

## 4. Lỗi từ file tham chiếu BẮT BUỘC phải sửa
1. **Lỗi SyntaxError xuất CSV:** File gốc bị xuống dòng thật trong `lines.join('\n')` — phải sửa dùng ký tự thoát `'\n'` và BOM `'\uFEFF'`.
2. **Lỗi cảnh báo rỗng nhầm trong `callNext()`:** Phải reset `isEmpty = false` ở đầu callback `transaction()` và chỉ báo rỗng khi `!committed && isEmpty`.

## 5. Bảo mật giao diện mặc định
- Ẩn hoàn toàn `.nav-tabs` trên thanh topbar khi vừa mở trang.
- Nhấn **5 lần liên tiếp trong vòng 3 giây** vào `.app-footer` để mở Modal nhập mã PIN 4 chữ số. Nhập đúng PIN mới hiện thanh điều hướng (gồm 4 tab + nút "Khóa thanh điều hướng").
