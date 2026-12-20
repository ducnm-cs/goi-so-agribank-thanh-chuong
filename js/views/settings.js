// ============================================================================
// TAB 4: TRANG CÀI ĐẶT QUẢN TRỊ VIÊN (ADMIN SETTINGS)
// - Nhận diện thương hiệu & Nén ảnh Logo qua <canvas> đảm bảo < 80KB
// - Đổi màu giao diện CSS Variables real-time & khôi phục mặc định
// - CRUD Nhóm hàng chờ & CRUD Quầy giao dịch động
// - Đổi mã PIN 4 chữ số, Reset đầu ngày, Backup/Restore JSON & Trạng thái Firebase
// ============================================================================

import {
  DEFAULT_LOGOS,
  DEFAULT_THEME,
  DEFAULT_BRANDING,
  FIREBASE_ROOT_PATH,
  firebaseConfig,
  createDefaultConfig
} from '../config.js';

import {
  getConfig,
  getLive,
  getSyncStatus,
  subscribe,
  applyThemeToDOM,
  formatCountersHint,
  getGroupByPrefix,
  getTodayKey,
  normalizeConfig,
  showToast,
  showConfirm
} from '../store.js';

import { saveConfig, signOutBranchAccount } from '../firebase-sync.js';
import { confirmAndResetDay } from './teller.js';

const MAX_LOGO_HEIGHT = 160;
const MAX_LOGO_WIDTH = 440;
const MAX_LOGO_BYTES = 80 * 1024; // Giới hạn nghiêm ngặt < 80KB cho gói Firebase Spark

let editingGroupPrefix = null;
let editingCounterId = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function estimateStringKB(str) {
  if (!str) return '0.0 KB';
  const bytes = new Blob([str]).size;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

// ============================================================================
// NÉN ẢNH LOGO TRÊN TRÌNH DUYỆT QUA <CANVAS> ĐẢM BẢO < 80KB
// ============================================================================

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Không thể đọc định dạng ảnh đã chọn.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Lỗi đọc tệp từ thiết bị.'));
    reader.readAsDataURL(file);
  });
}

async function compressLogoFileUnder80KB(file) {
  const img = await loadImageFromFile(file);

  let width = img.naturalWidth || img.width || 160;
  let height = img.naturalHeight || img.height || 160;

  // Thu phóng chiều cao tối đa 160px và chiều rộng tối đa 440px giữ nguyên tỷ lệ
  if (height > MAX_LOGO_HEIGHT) {
    width = Math.round((width * MAX_LOGO_HEIGHT) / height);
    height = MAX_LOGO_HEIGHT;
  }
  if (width > MAX_LOGO_WIDTH) {
    height = Math.round((height * MAX_LOGO_WIDTH) / width);
    width = MAX_LOGO_WIDTH;
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  let scale = 1.0;
  const qualities = [0.86, 0.74, 0.62, 0.5, 0.38];

  while (scale >= 0.35) {
    const targetW = Math.max(24, Math.round(width * scale));
    const targetH = Math.max(24, Math.round(height * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Ưu tiên nén WebP giữ nền trong suốt với dung lượng cực nhỏ
    for (const q of qualities) {
      const webpUrl = canvas.toDataURL('image/webp', q);
      if (webpUrl.startsWith('data:image/webp') && new Blob([webpUrl]).size < MAX_LOGO_BYTES) {
        return webpUrl;
      }
    }

    // Fallback PNG / JPEG nếu trình duyệt không hỗ trợ xuất WebP
    const pngUrl = canvas.toDataURL('image/png');
    if (new Blob([pngUrl]).size < MAX_LOGO_BYTES) {
      return pngUrl;
    }

    for (const q of qualities) {
      // Vẽ nền trắng trước khi nén JPEG
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const jpgUrl = canvas.toDataURL('image/jpeg', q);
      if (new Blob([jpgUrl]).size < MAX_LOGO_BYTES) {
        return jpgUrl;
      }
    }

    scale *= 0.78;
  }

  throw new Error('Ảnh quá phức tạp để nén dưới 80KB. Vui lòng chọn ảnh gọn hơn.');
}

// ============================================================================
// KHỞI TẠO BỘ KHUNG HTML CỦA TAB CÀI ĐẶT (CHỈ TẠO 1 LẦN ĐỂ GIỮ FOCUS Ô NHẬP)
// ============================================================================

function buildSettingsLayout(root) {
  root.innerHTML = `
    <div class="settings-header-banner">
      <div>
        <h2>Trung tâm Quản trị &amp; Cấu hình Hệ thống</h2>
        <p>Mọi thay đổi tại đây được đồng bộ tức thì tới toàn bộ màn hình Kiosk, TV và Giao dịch viên mà không cần tải lại trang.</p>
      </div>
      <div>
        <button type="button" id="btn-restore-factory" class="btn btn-outline btn-sm">Khôi phục cấu hình mặc định</button>
      </div>
    </div>

    <div class="settings-grid">
      <!-- 1. NHẬN DIỆN THƯƠNG HIỆU & LOGO -->
      <div class="settings-card full-span">
        <div class="settings-card-head">
          <h3>1. Nhận diện Thương hiệu &amp; Logo Đơn vị</h3>
          <button type="button" id="btn-save-branding" class="btn btn-primary btn-sm">Lưu thông tin thương hiệu</button>
        </div>

        <div class="logo-editors-grid">
          <!-- Logo Ngân hàng chính -->
          <div class="logo-editor-box">
            <div class="logo-editor-top">
              <strong>Logo Ngân hàng (Chính &amp; In phiếu K80)</strong>
              <span id="logo-bank-size" class="size-pill">-- KB</span>
            </div>
            <div class="logo-preview-frame">
              <img id="preview-logo-bank" alt="Xem trước Logo Ngân hàng" />
            </div>
            <div class="logo-url-row">
              <input type="url" id="input-url-logo-bank" class="s-input" placeholder="Dán đường dẫn URL ảnh (https://...)" />
              <button type="button" id="btn-apply-url-bank" class="btn btn-outline btn-sm">Áp dụng</button>
            </div>
            <div class="logo-actions-row">
              <label class="file-upload-btn">
                <span>Tải ảnh lên (Tự nén &lt; 80KB)</span>
                <input type="file" id="file-logo-bank" accept="image/*" />
              </label>
              <button type="button" id="btn-reset-logo-bank" class="btn btn-muted btn-sm">Logo gốc</button>
            </div>
          </div>

          <!-- Logo Đoàn Thanh niên / Đơn vị phối hợp -->
          <div class="logo-editor-box">
            <div class="logo-editor-top">
              <strong>Logo Đoàn Thanh niên / Phụ trợ</strong>
              <span id="logo-youth-size" class="size-pill">-- KB</span>
            </div>
            <div class="logo-preview-frame">
              <img id="preview-logo-youth" alt="Xem trước Logo Đoàn TN" />
            </div>
            <div class="logo-url-row">
              <input type="url" id="input-url-logo-youth" class="s-input" placeholder="Dán đường dẫn URL ảnh (https://...)" />
              <button type="button" id="btn-apply-url-youth" class="btn btn-outline btn-sm">Áp dụng</button>
            </div>
            <div class="logo-actions-row">
              <label class="file-upload-btn">
                <span>Tải ảnh lên (Tự nén &lt; 80KB)</span>
                <input type="file" id="file-logo-youth" accept="image/*" />
              </label>
              <button type="button" id="btn-reset-logo-youth" class="btn btn-muted btn-sm">Logo gốc</button>
            </div>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="form-group">
            <label for="s-bank-name">Tên Ngân hàng:</label>
            <input type="text" id="s-bank-name" class="s-input" placeholder="VD: AGRIBANK" />
          </div>
          <div class="form-group">
            <label for="s-branch-name">Tên Chi nhánh / Phòng giao dịch:</label>
            <input type="text" id="s-branch-name" class="s-input" placeholder="VD: Chi nhánh Thanh Chương - Nam Nghệ An" />
          </div>
          <div class="form-group">
            <label for="s-header-subtitle">Tiêu đề phụ trên thanh Topbar:</label>
            <input type="text" id="s-header-subtitle" class="s-input" />
          </div>
          <div class="form-group">
            <label for="s-youth-badge">Nhãn công trình trên màn hình Kiosk:</label>
            <input type="text" id="s-youth-badge" class="s-input" />
          </div>
          <div class="form-group">
            <label for="s-welcome-title">Tiêu đề lời chào tại Kiosk:</label>
            <input type="text" id="s-welcome-title" class="s-input" />
          </div>
          <div class="form-group">
            <label for="s-welcome-subtitle">Hướng dẫn chọn dịch vụ tại Kiosk:</label>
            <input type="text" id="s-welcome-subtitle" class="s-input" />
          </div>
          <div class="form-group">
            <label for="s-tv-banner">Câu chào mặc định trên màn hình TV:</label>
            <input type="text" id="s-tv-banner" class="s-input" />
          </div>
          <div class="form-group">
            <label for="s-print-footer">Dòng chữ cuối phiếu in nhiệt K80:</label>
            <input type="text" id="s-print-footer" class="s-input" />
          </div>
          <div class="form-group col-span-2">
            <label for="s-footer-text">Nội dung chân trang toàn hệ thống (.app-footer):</label>
            <input type="text" id="s-footer-text" class="s-input" />
          </div>
        </div>
      </div>

      <!-- 2. MÀU SẮC GIAO DIỆN REAL-TIME -->
      <div class="settings-card full-span">
        <div class="settings-card-head">
          <h3>2. Tùy chỉnh Màu sắc Giao diện (Áp dụng Real-time)</h3>
          <button type="button" id="btn-reset-theme" class="btn btn-outline btn-sm">Khôi phục màu mặc định Agribank</button>
        </div>

        <div class="theme-pickers-grid">
          <label class="color-item">
            <input type="color" id="color-agri-red" data-theme-key="agriRed" />
            <div class="color-meta">
              <strong>Màu chủ đạo</strong>
              <code id="hex-agri-red">#AE1C3F</code>
            </div>
          </label>
          <label class="color-item">
            <input type="color" id="color-agri-dark" data-theme-key="agriDark" />
            <div class="color-meta">
              <strong>Màu đậm / Banner</strong>
              <code id="hex-agri-dark">#7D112B</code>
            </div>
          </label>
          <label class="color-item">
            <input type="color" id="color-agri-gold" data-theme-key="agriGold" />
            <div class="color-meta">
              <strong>Màu nhấn / Ưu tiên</strong>
              <code id="hex-agri-gold">#F59E0B</code>
            </div>
          </label>
          <label class="color-item">
            <input type="color" id="color-priority-bg" data-theme-key="priorityBg" />
            <div class="color-meta">
              <strong>Nền thẻ Ưu tiên</strong>
              <code id="hex-priority-bg">#FFFBEB</code>
            </div>
          </label>
          <label class="color-item">
            <input type="color" id="color-bg-light" data-theme-key="bgLight" />
            <div class="color-meta">
              <strong>Màu nền trang</strong>
              <code id="hex-bg-light">#F4F6F9</code>
            </div>
          </label>
        </div>
      </div>

      <!-- 3. QUẢN LÝ NHÓM HÀNG CHỜ / DỊCH VỤ (CRUD) -->
      <div class="settings-card">
        <div class="settings-card-head">
          <h3>3. Quản lý Nhóm Hàng chờ / Dịch vụ</h3>
        </div>

        <form id="form-service-group" class="crud-form-box">
          <div id="group-form-heading" class="crud-form-title">Thêm nhóm dịch vụ mới</div>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="grp-prefix-input">Đầu số (A–Z, trừ U):</label>
              <input type="text" id="grp-prefix-input" class="s-input" maxlength="2" placeholder="VD: D" required />
            </div>
            <div class="form-group">
              <label for="grp-name-input">Tên nhóm dịch vụ:</label>
              <input type="text" id="grp-name-input" class="s-input" placeholder="VD: Tư vấn &amp; Mở thẻ" required />
            </div>
            <div class="form-group col-span-2">
              <label for="grp-desc-input">Mô tả hiển thị trên Kiosk:</label>
              <input type="text" id="grp-desc-input" class="s-input" placeholder="VD: Phát hành thẻ, ngân hàng số Agribank Plus &amp; tư vấn dịch vụ" />
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:4px;">
            <label class="s-checkbox-label">
              <input type="checkbox" id="grp-vip-input" />
              <span>Đánh dấu dịch vụ VIP (viền vàng nổi bật)</span>
            </label>
            <div style="display:flex; gap:8px;">
              <button type="button" id="btn-cancel-edit-group" class="btn btn-outline btn-sm" style="display:none;">Hủy sửa</button>
              <button type="submit" id="btn-submit-group" class="btn btn-primary btn-sm">Thêm nhóm</button>
            </div>
          </div>
        </form>

        <div class="crud-table-wrap">
          <table class="crud-table">
            <thead>
              <tr>
                <th class="center">Đầu số</th>
                <th>Tên dịch vụ &amp; Mô tả</th>
                <th class="center">Quầy gán</th>
                <th class="center">Thao tác</th>
              </tr>
            </thead>
            <tbody id="settings-groups-tbody"></tbody>
          </table>
        </div>
      </div>

      <!-- 4. QUẢN LÝ QUẦY GIAO DỊCH (CRUD) -->
      <div class="settings-card">
        <div class="settings-card-head">
          <h3>4. Quản lý Quầy Giao dịch</h3>
        </div>

        <form id="form-counter" class="crud-form-box">
          <div id="counter-form-heading" class="crud-form-title">Thêm hoặc cập nhật Quầy giao dịch</div>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="cnt-id-input">Số thứ tự Quầy (1–99):</label>
              <input type="number" id="cnt-id-input" class="s-input" min="1" max="99" placeholder="VD: 10" required />
            </div>
            <div class="form-group">
              <label for="cnt-group-select">Gán nhóm nghiệp vụ:</label>
              <select id="cnt-group-select" class="s-select" required></select>
            </div>
            <div class="form-group col-span-2">
              <label for="cnt-label-input">Nhãn hiển thị phụ (để trống sẽ tự lấy tên nhóm):</label>
              <input type="text" id="cnt-label-input" class="s-input" placeholder="VD: Bàn tư vấn thẻ &amp; E-Mobile Banking" />
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:4px;">
            <label class="s-checkbox-label">
              <input type="checkbox" id="cnt-vip-input" />
              <span>Quầy ưu tiên / VIP trên màn hình TV</span>
            </label>
            <div style="display:flex; gap:8px;">
              <button type="button" id="btn-cancel-edit-counter" class="btn btn-outline btn-sm" style="display:none;">Hủy sửa</button>
              <button type="submit" id="btn-submit-counter" class="btn btn-primary btn-sm">Thêm quầy</button>
            </div>
          </div>
        </form>

        <div class="crud-table-wrap">
          <table class="crud-table">
            <thead>
              <tr>
                <th class="center">Quầy</th>
                <th>Nhóm nghiệp vụ</th>
                <th class="center">Đang gọi</th>
                <th class="center">Thao tác</th>
              </tr>
            </thead>
            <tbody id="settings-counters-tbody"></tbody>
          </table>
        </div>
      </div>

      <!-- 5. QUẢN LÝ MẬT KHẨU TỪNG QUẦY GIAO DỊCH -->
      <div class="settings-card full-span">
        <div class="settings-card-head">
          <h3>5. Quản lý Mật khẩu từng Quầy Giao dịch</h3>
          <button type="button" id="btn-clear-all-counter-pins" class="btn btn-outline btn-sm">Xóa mật khẩu tất cả quầy</button>
        </div>
        <p style="font-size:13px; color:#475569; margin-bottom:12px;">
          Mặc định các quầy không có mật khẩu. Quản trị viên có thể đặt mới, đổi hoặc xóa mã PIN 4 chữ số của bất kỳ quầy nào tại đây (hỗ trợ cấp lại khi nhân viên quên mật khẩu).
        </p>
        <div class="crud-table-wrap">
          <table class="crud-table">
            <thead>
              <tr>
                <th class="center">Quầy</th>
                <th>Nhóm nghiệp vụ</th>
                <th class="center">Trạng thái mật khẩu</th>
                <th>Đặt / Đổi mã PIN (4 chữ số)</th>
              </tr>
            </thead>
            <tbody id="settings-counter-pins-tbody"></tbody>
          </table>
        </div>
      </div>

      <!-- 6. BẢO MẬT PIN QUẢN TRỊ & VẬN HÀNH ĐẦU NGÀY -->
      <div class="settings-card">
        <div class="settings-card-head">
          <h3>6. Bảo mật Mã PIN Quản trị &amp; Vận hành Đầu ngày</h3>
        </div>

        <form id="form-change-pin" class="crud-form-box">
          <div class="crud-form-title">Đổi mã PIN mở khóa thanh điều hướng (4 chữ số)</div>
          <div class="form-grid-2">
            <div class="form-group">
              <label for="pin-new-input">Mã PIN mới (4 số):</label>
              <input type="password" id="pin-new-input" class="s-input" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="Nhập 4 chữ số" required />
            </div>
            <div class="form-group">
              <label for="pin-confirm-input">Nhập lại mã PIN mới:</label>
              <input type="password" id="pin-confirm-input" class="s-input" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="Xác nhận 4 chữ số" required />
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
            <span style="font-size:12px; color:#64748b;">Mặc định ban đầu: <strong>1234</strong></span>
            <button type="submit" class="btn btn-primary btn-sm">Lưu mã PIN mới</button>
          </div>
        </form>

        <div class="crud-form-title">Công cụ vận hành &amp; Sao lưu cấu hình</div>
        <div class="system-actions-stack">
          <button type="button" id="btn-settings-reset-day" class="btn btn-danger btn-sm">Reset số thứ tự đầu ngày</button>
          <button type="button" id="btn-backup-json" class="btn btn-teal btn-sm">Sao lưu cấu hình (.json)</button>
          <label class="btn btn-info btn-sm" style="cursor:pointer; position:relative; overflow:hidden;">
            <span>Khôi phục cấu hình (.json)</span>
            <input type="file" id="file-restore-json" accept=".json,application/json" style="position:absolute; inset:0; opacity:0; cursor:pointer;" />
          </label>
        </div>
      </div>

      <!-- 7. TRẠNG THÁI KẾT NỐI FIREBASE RTDB -->
      <div class="settings-card">
        <div class="settings-card-head">
          <h3>7. Trạng thái Kết nối Đồng bộ Dữ liệu</h3>
        </div>
        <div id="settings-sync-status-box" class="status-info-box"></div>
      </div>
    </div>
  `;
}

// ============================================================================
// ĐỒNG BỘ DỮ LIỆU TỪ STORE LÊN CÁC KHU VỰC TRONG TAB CÀI ĐẶT
// ============================================================================

function syncBrandingFields() {
  const { branding } = getConfig();
  const setInputIfIdle = (id, val) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) {
      el.value = val ?? '';
    }
  };

  setInputIfIdle('s-bank-name', branding.bankName);
  setInputIfIdle('s-branch-name', branding.branchName);
  setInputIfIdle('s-header-subtitle', branding.headerSubtitle);
  setInputIfIdle('s-youth-badge', branding.youthBadgeText);
  setInputIfIdle('s-welcome-title', branding.welcomeTitle);
  setInputIfIdle('s-welcome-subtitle', branding.welcomeSubtitle);
  setInputIfIdle('s-tv-banner', branding.tvIdleBanner);
  setInputIfIdle('s-print-footer', branding.printFooterText);
  setInputIfIdle('s-footer-text', branding.footerText);

  const prevBank = document.getElementById('preview-logo-bank');
  const prevYouth = document.getElementById('preview-logo-youth');
  const sizeBank = document.getElementById('logo-bank-size');
  const sizeYouth = document.getElementById('logo-youth-size');

  if (prevBank && branding.logoBank) prevBank.src = branding.logoBank;
  if (prevYouth && branding.logoYouth) prevYouth.src = branding.logoYouth;
  if (sizeBank) {
    sizeBank.textContent = branding.logoBank?.startsWith('data:')
      ? estimateStringKB(branding.logoBank)
      : 'URL ngoài';
  }
  if (sizeYouth) {
    sizeYouth.textContent = branding.logoYouth?.startsWith('data:')
      ? estimateStringKB(branding.logoYouth)
      : 'URL ngoài';
  }
}

function syncThemeFields() {
  const { theme } = getConfig();
  const map = [
    ['color-agri-red', 'hex-agri-red', theme.agriRed || DEFAULT_THEME.agriRed],
    ['color-agri-dark', 'hex-agri-dark', theme.agriDark || DEFAULT_THEME.agriDark],
    ['color-agri-gold', 'hex-agri-gold', theme.agriGold || DEFAULT_THEME.agriGold],
    ['color-priority-bg', 'hex-priority-bg', theme.priorityBg || DEFAULT_THEME.priorityBg],
    ['color-bg-light', 'hex-bg-light', theme.bgLight || DEFAULT_THEME.bgLight]
  ];

  map.forEach(([inputId, hexId, val]) => {
    const input = document.getElementById(inputId);
    const hexEl = document.getElementById(hexId);
    if (input && input.value.toLowerCase() !== String(val).toLowerCase()) {
      input.value = val;
    }
    if (hexEl) hexEl.textContent = String(val).toUpperCase();
  });
}

function renderGroupsAndCountersTables() {
  const cfg = getConfig();
  const live = getLive();

  // Cập nhật dropdown chọn nhóm trong form Quầy
  const cntGroupSelect = document.getElementById('cnt-group-select');
  if (cntGroupSelect) {
    const prevVal = cntGroupSelect.value;
    cntGroupSelect.innerHTML = cfg.serviceGroups
      .map(
        (g) => `<option value="${escapeHtml(g.prefix)}">Nhóm ${escapeHtml(g.prefix)} — ${escapeHtml(g.name)}</option>`
      )
      .join('');
    if (prevVal && cfg.serviceGroups.some((g) => g.prefix === prevVal)) {
      cntGroupSelect.value = prevVal;
    }
  }

  // Bảng danh sách Nhóm hàng chờ
  const groupsTbody = document.getElementById('settings-groups-tbody');
  if (groupsTbody) {
    groupsTbody.innerHTML = cfg.serviceGroups
      .map((g) => {
        const assignedHint = formatCountersHint(g.prefix, cfg);
        return `
          <tr>
            <td class="center"><span class="prefix-badge">${escapeHtml(g.prefix)}</span></td>
            <td>
              <strong>${escapeHtml(g.name)}</strong>
              ${g.isVip ? '<span class="vip-tag">VIP</span>' : ''}
              <div style="font-size:12px; color:#64748b; margin-top:2px;">${escapeHtml(g.desc || '')}</div>
            </td>
            <td class="center" style="font-weight:700; font-size:12.5px;">${escapeHtml(assignedHint)}</td>
            <td class="center">
              <div class="table-actions">
                <button type="button" class="btn btn-outline btn-sm" data-edit-group="${escapeHtml(g.prefix)}">Sửa</button>
                <button type="button" class="btn btn-danger btn-sm" data-delete-group="${escapeHtml(g.prefix)}">Xóa</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  // Bảng danh sách Quầy giao dịch
  const countersTbody = document.getElementById('settings-counters-tbody');
  if (countersTbody) {
    countersTbody.innerHTML = cfg.counters
      .map((c) => {
        const grp = getGroupByPrefix(c.group, cfg);
        const curTicket = live.counterStates?.[c.id]?.current || '---';
        return `
          <tr>
            <td class="center">
              <strong>${escapeHtml(c.name)}</strong>
              ${c.isVip ? '<div><span class="vip-tag">VIP</span></div>' : ''}
            </td>
            <td>
              <strong>Nhóm ${escapeHtml(c.group)}</strong> — ${escapeHtml(grp ? grp.name : '')}
              ${c.customLabel ? `<div style="font-size:12px; color:#64748b;">Nhãn phụ: ${escapeHtml(c.customLabel)}</div>` : ''}
            </td>
            <td class="center tabular-nums" style="font-weight:800; color:var(--agri-red);">${escapeHtml(curTicket)}</td>
            <td class="center">
              <div class="table-actions">
                <button type="button" class="btn btn-outline btn-sm" data-edit-counter="${c.id}">Sửa</button>
                <button type="button" class="btn btn-danger btn-sm" data-delete-counter="${c.id}">Xóa</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  // Bảng quản lý mật khẩu từng quầy giao dịch
  const counterPinsTbody = document.getElementById('settings-counter-pins-tbody');
  if (counterPinsTbody) {
    counterPinsTbody.innerHTML = cfg.counters
      .map((c) => {
        const grp = getGroupByPrefix(c.group, cfg);
        const hasPin = Boolean(c.pin);
        return `
          <tr>
            <td class="center"><strong>${escapeHtml(c.name)}</strong></td>
            <td>Nhóm ${escapeHtml(c.group)} — ${escapeHtml(grp ? grp.name : '')}</td>
            <td class="center">
              <span class="pin-state-tag ${hasPin ? 'active' : ''}">
                ${hasPin ? 'Đã đặt PIN 4 số' : 'Không mật khẩu'}
              </span>
            </td>
            <td>
              <div class="pin-manage-row">
                <input
                  type="password"
                  class="pin-inline-input"
                  data-counter-pin-input="${c.id}"
                  inputmode="numeric"
                  pattern="[0-9]{4}"
                  maxlength="4"
                  placeholder="PIN 4 số"
                  autocomplete="new-password"
                />
                <button type="button" class="btn btn-primary btn-sm" data-save-counter-pin="${c.id}">
                  ${hasPin ? 'Đổi PIN' : 'Đặt PIN'}
                </button>
                ${
                  hasPin
                    ? `<button type="button" class="btn btn-danger btn-sm" data-clear-counter-pin="${c.id}">Xóa PIN</button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  // Tự động gợi ý số quầy kế tiếp khi không ở chế độ sửa
  const cntIdInput = document.getElementById('cnt-id-input');
  if (cntIdInput && editingCounterId === null && document.activeElement !== cntIdInput && !cntIdInput.value) {
    const maxId = cfg.counters.reduce((m, c) => Math.max(m, c.id), 0);
    cntIdInput.value = String(maxId + 1);
  }
}

function renderSyncStatusBox() {
  const box = document.getElementById('settings-sync-status-box');
  if (!box) return;

  const status = getSyncStatus();
  const isFb = status.mode === 'firebase';
  const modeLabel = isFb
    ? 'Firebase Realtime Database (Đa thiết bị)'
    : 'Nội bộ (LocalStorage + BroadcastChannel)';
  const connLabel = isFb
    ? (status.connected ? 'Đang kết nối trực tuyến' : 'Đang chờ kết nối lại...')
    : 'Đồng bộ tức thì giữa các Tab trên máy này';

  const branchUidLabel = status.branchUid || 'local';
  const authRowHtml = isFb
    ? `
      <div class="status-row">
        <span>Tài khoản chi nhánh:</span>
        <strong>${escapeHtml(status.authEmail || 'Chưa đăng nhập')}</strong>
      </div>
      <div class="status-row">
        <span>Mã chi nhánh (UID):</span>
        <code>${escapeHtml(branchUidLabel)}</code>
      </div>
    `
    : '';

  const signOutBtnHtml = isFb && status.authEmail
    ? `
      <div style="margin-top:12px;">
        <button type="button" id="btn-branch-signout" class="btn btn-outline btn-sm">Đăng xuất tài khoản chi nhánh</button>
      </div>
    `
    : '';

  box.innerHTML = `
    <div class="status-row">
      <span>Chế độ đồng bộ:</span>
      <strong>${modeLabel}</strong>
    </div>
    <div class="status-row">
      <span>Trạng thái kênh:</span>
      <strong>${connLabel}</strong>
    </div>
    ${authRowHtml}
    <div class="status-row">
      <span>Project ID:</span>
      <code>${escapeHtml(isFb ? firebaseConfig.projectId : 'Chưa cấu hình (Chạy thử 0đ cục bộ)')}</code>
    </div>
    <div class="status-row">
      <span>Nhánh dữ liệu chuẩn:</span>
      <code>/${FIREBASE_ROOT_PATH}/${escapeHtml(branchUidLabel)}/{config, publicInfo, live, history, ratings}</code>
    </div>
    ${signOutBtnHtml}
    <div style="margin-top:10px; font-size:12px; color:#64748b;">
      <strong>Bảo mật đa chi nhánh:</strong> Toàn bộ dữ liệu nội bộ (<code>config/</code>, <code>live/</code>, <code>history/</code>, <code>validTickets/</code>, <code>ratings/</code>) chỉ cho phép truy cập khi đã đăng nhập đúng tài khoản chi nhánh và áp dụng <code>firebase-rules.json</code>.
    </div>
  `;

  document.getElementById('btn-branch-signout')?.addEventListener('click', async () => {
    const ok = await showConfirm(
      'Đăng xuất tài khoản chi nhánh?',
      'Thiết bị này sẽ bị khóa lại và yêu cầu nhập Email/Mật khẩu chi nhánh để tiếp tục sử dụng Kiosk, TV hoặc Quầy giao dịch.'
    );
    if (!ok) return;
    await signOutBranchAccount();
    showToast('Đã đăng xuất tài khoản chi nhánh.', 'info');
  });
}

// ============================================================================
// XỬ LÝ SỰ KIỆN FORM TRONG TAB CÀI ĐẶT
// ============================================================================

function resetGroupFormMode() {
  editingGroupPrefix = null;
  const prefixInput = document.getElementById('grp-prefix-input');
  const nameInput = document.getElementById('grp-name-input');
  const descInput = document.getElementById('grp-desc-input');
  const vipInput = document.getElementById('grp-vip-input');
  const heading = document.getElementById('group-form-heading');
  const submitBtn = document.getElementById('btn-submit-group');
  const cancelBtn = document.getElementById('btn-cancel-edit-group');

  if (prefixInput) {
    prefixInput.value = '';
    prefixInput.disabled = false;
  }
  if (nameInput) nameInput.value = '';
  if (descInput) descInput.value = '';
  if (vipInput) vipInput.checked = false;
  if (heading) heading.textContent = 'Thêm nhóm dịch vụ mới';
  if (submitBtn) submitBtn.textContent = 'Thêm nhóm';
  if (cancelBtn) cancelBtn.style.display = 'none';
}

function enterEditGroupMode(prefix) {
  const grp = getGroupByPrefix(prefix, getConfig());
  if (!grp) return;

  editingGroupPrefix = grp.prefix;
  const prefixInput = document.getElementById('grp-prefix-input');
  const nameInput = document.getElementById('grp-name-input');
  const descInput = document.getElementById('grp-desc-input');
  const vipInput = document.getElementById('grp-vip-input');
  const heading = document.getElementById('group-form-heading');
  const submitBtn = document.getElementById('btn-submit-group');
  const cancelBtn = document.getElementById('btn-cancel-edit-group');

  if (prefixInput) {
    prefixInput.value = grp.prefix;
    prefixInput.disabled = true;
  }
  if (nameInput) {
    nameInput.value = grp.name;
    nameInput.focus();
  }
  if (descInput) descInput.value = grp.desc || '';
  if (vipInput) vipInput.checked = Boolean(grp.isVip);
  if (heading) heading.textContent = `Đang chỉnh sửa Nhóm dịch vụ ${grp.prefix}`;
  if (submitBtn) submitBtn.textContent = 'Lưu cập nhật';
  if (cancelBtn) cancelBtn.style.display = 'inline-flex';
}

function resetCounterFormMode() {
  editingCounterId = null;
  const cfg = getConfig();
  const maxId = cfg.counters.reduce((m, c) => Math.max(m, c.id), 0);

  const idInput = document.getElementById('cnt-id-input');
  const labelInput = document.getElementById('cnt-label-input');
  const vipInput = document.getElementById('cnt-vip-input');
  const heading = document.getElementById('counter-form-heading');
  const submitBtn = document.getElementById('btn-submit-counter');
  const cancelBtn = document.getElementById('btn-cancel-edit-counter');

  if (idInput) {
    idInput.value = String(maxId + 1);
    idInput.disabled = false;
  }
  if (labelInput) labelInput.value = '';
  if (vipInput) vipInput.checked = false;
  if (heading) heading.textContent = 'Thêm hoặc cập nhật Quầy giao dịch';
  if (submitBtn) submitBtn.textContent = 'Thêm quầy';
  if (cancelBtn) cancelBtn.style.display = 'none';
}

function enterEditCounterMode(counterId) {
  const cfg = getConfig();
  const counter = cfg.counters.find((c) => c.id === Number(counterId));
  if (!counter) return;

  editingCounterId = counter.id;
  const idInput = document.getElementById('cnt-id-input');
  const groupSel = document.getElementById('cnt-group-select');
  const labelInput = document.getElementById('cnt-label-input');
  const vipInput = document.getElementById('cnt-vip-input');
  const heading = document.getElementById('counter-form-heading');
  const submitBtn = document.getElementById('btn-submit-counter');
  const cancelBtn = document.getElementById('btn-cancel-edit-counter');

  if (idInput) {
    idInput.value = String(counter.id);
    idInput.disabled = true;
  }
  if (groupSel) groupSel.value = counter.group;
  if (labelInput) {
    labelInput.value = counter.customLabel || '';
    labelInput.focus();
  }
  if (vipInput) vipInput.checked = Boolean(counter.isVip);
  if (heading) heading.textContent = `Đang chỉnh sửa ${counter.name}`;
  if (submitBtn) submitBtn.textContent = 'Lưu quầy';
  if (cancelBtn) cancelBtn.style.display = 'inline-flex';
}

function bindSettingsEvents(root) {
  // 1. Lưu văn bản Branding
  document.getElementById('btn-save-branding')?.addEventListener('click', async () => {
    const cfg = getConfig();
    const nextBranding = {
      ...cfg.branding,
      bankName: document.getElementById('s-bank-name')?.value.trim() || DEFAULT_BRANDING.bankName,
      branchName: document.getElementById('s-branch-name')?.value.trim() || DEFAULT_BRANDING.branchName,
      headerSubtitle: document.getElementById('s-header-subtitle')?.value.trim() || '',
      youthBadgeText: document.getElementById('s-youth-badge')?.value.trim() || '',
      welcomeTitle: document.getElementById('s-welcome-title')?.value.trim() || '',
      welcomeSubtitle: document.getElementById('s-welcome-subtitle')?.value.trim() || '',
      tvIdleBanner: document.getElementById('s-tv-banner')?.value.trim() || '',
      printFooterText: document.getElementById('s-print-footer')?.value.trim() || '',
      footerText: document.getElementById('s-footer-text')?.value.trim() || ''
    };
    await saveConfig({ branding: nextBranding });
    showToast('Đã lưu và đồng bộ thông tin nhận diện thương hiệu.', 'success');
  });

  // Upload & nén Logo < 80KB
  const bindLogoControls = (typeKey, fileId, urlId, applyUrlBtnId, resetBtnId, defaultLogo) => {
    const fileInput = document.getElementById(fileId);
    const urlInput = document.getElementById(urlId);
    const applyBtn = document.getElementById(applyUrlBtnId);
    const resetBtn = document.getElementById(resetBtnId);

    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const compressedDataUrl = await compressLogoFileUnder80KB(file);
        const cfg = getConfig();
        await saveConfig({
          branding: { ...cfg.branding, [typeKey]: compressedDataUrl }
        });
        showToast(`Đã nén ảnh xuống ${estimateStringKB(compressedDataUrl)} và cập nhật logo.`, 'success');
      } catch (err) {
        showToast(err.message || 'Không thể xử lý tệp ảnh đã chọn.', 'error');
      } finally {
        fileInput.value = '';
      }
    });

    applyBtn?.addEventListener('click', async () => {
      const rawUrl = (urlInput?.value || '').trim();
      if (!rawUrl) {
        showToast('Vui lòng dán đường dẫn URL ảnh hợp lệ.', 'warn');
        return;
      }
      if (rawUrl.startsWith('data:') && new Blob([rawUrl]).size >= MAX_LOGO_BYTES) {
        showToast('Chuỗi ảnh dữ liệu vượt quá 80KB, vui lòng dùng nút Tải ảnh lên để tự động nén.', 'error');
        return;
      }
      const cfg = getConfig();
      await saveConfig({
        branding: { ...cfg.branding, [typeKey]: rawUrl }
      });
      if (urlInput) urlInput.value = '';
      showToast('Đã áp dụng đường dẫn ảnh logo mới.', 'success');
    });

    resetBtn?.addEventListener('click', async () => {
      const cfg = getConfig();
      await saveConfig({
        branding: { ...cfg.branding, [typeKey]: defaultLogo }
      });
      showToast('Đã khôi phục logo mặc định.', 'info');
    });
  };

  bindLogoControls('logoBank', 'file-logo-bank', 'input-url-logo-bank', 'btn-apply-url-bank', 'btn-reset-logo-bank', DEFAULT_LOGOS.bank);
  bindLogoControls('logoYouth', 'file-logo-youth', 'input-url-logo-youth', 'btn-apply-url-youth', 'btn-reset-logo-youth', DEFAULT_LOGOS.youth);

  // 2. Chọn màu giao diện Real-time
  root.querySelectorAll('input[type="color"][data-theme-key]').forEach((picker) => {
    // Áp dụng CSS variable tức thì ngay khi kéo chọn màu
    picker.addEventListener('input', () => {
      const key = picker.dataset.themeKey;
      const tempTheme = { ...getConfig().theme, [key]: picker.value };
      applyThemeToDOM(tempTheme);
      const hexId = picker.id.replace('color-', 'hex-');
      const hexEl = document.getElementById(hexId);
      if (hexEl) hexEl.textContent = picker.value.toUpperCase();
    });

    // Lưu đồng bộ lên nhánh config/theme ngay khi chọn xong
    picker.addEventListener('change', async () => {
      const key = picker.dataset.themeKey;
      const nextTheme = { ...getConfig().theme, [key]: picker.value };
      await saveConfig({ theme: nextTheme });
      showToast('Đã cập nhật màu giao diện trên toàn hệ thống.', 'success');
    });
  });

  document.getElementById('btn-reset-theme')?.addEventListener('click', async () => {
    await saveConfig({ theme: { ...DEFAULT_THEME } });
    showToast('Đã khôi phục bảng màu thương hiệu Agribank mặc định.', 'success');
  });

  // 3. Form CRUD Nhóm dịch vụ
  document.getElementById('form-service-group')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cfg = getConfig();
    const prefixRaw = (document.getElementById('grp-prefix-input')?.value || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z]/g, '');
    const nameVal = (document.getElementById('grp-name-input')?.value || '').trim();
    const descVal = (document.getElementById('grp-desc-input')?.value || '').trim();
    const isVip = Boolean(document.getElementById('grp-vip-input')?.checked);

    if (!prefixRaw) {
      showToast('Mã đầu số phải là chữ cái A–Z (ví dụ: D, E, K).', 'error');
      return;
    }
    if (prefixRaw === 'U') {
      showToast('Đầu số U được dành riêng cho phiếu Khách hàng Ưu tiên. Vui lòng chọn chữ cái khác.', 'error');
      return;
    }
    if (!nameVal) {
      showToast('Vui lòng nhập tên nhóm dịch vụ.', 'error');
      return;
    }

    const nextGroups = cfg.serviceGroups.map((g) => ({ ...g }));

    if (editingGroupPrefix) {
      const idx = nextGroups.findIndex((g) => g.prefix === editingGroupPrefix);
      if (idx >= 0) {
        nextGroups[idx] = {
          ...nextGroups[idx],
          name: nameVal,
          desc: descVal,
          isVip
        };
      }
      await saveConfig({ serviceGroups: nextGroups });
      resetGroupFormMode();
      showToast(`Đã cập nhật nhóm dịch vụ ${prefixRaw}.`, 'success');
    } else {
      if (nextGroups.some((g) => g.prefix === prefixRaw)) {
        showToast(`Đầu số ${prefixRaw} đã tồn tại! Vui lòng chọn đầu số khác hoặc bấm Sửa.`, 'warn');
        return;
      }
      nextGroups.push({
        id: prefixRaw,
        prefix: prefixRaw,
        name: nameVal,
        desc: descVal,
        isVip,
        order: nextGroups.length + 1
      });
      await saveConfig({ serviceGroups: nextGroups });
      resetGroupFormMode();
      showToast(`Đã thêm nhóm dịch vụ mới: ${prefixRaw} — ${nameVal}.`, 'success');
    }
  });

  document.getElementById('btn-cancel-edit-group')?.addEventListener('click', resetGroupFormMode);

  document.getElementById('settings-groups-tbody')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-group]');
    if (editBtn) {
      enterEditGroupMode(editBtn.dataset.editGroup);
      return;
    }

    const delBtn = e.target.closest('[data-delete-group]');
    if (delBtn) {
      const prefix = delBtn.dataset.deleteGroup;
      const cfg = getConfig();
      if (cfg.serviceGroups.length <= 1) {
        showToast('Hệ thống cần tối thiểu 1 nhóm dịch vụ để hoạt động.', 'warn');
        return;
      }
      const affectedCounters = cfg.counters.filter((c) => c.group === prefix);
      const fallbackGroup = cfg.serviceGroups.find((g) => g.prefix !== prefix)?.prefix || 'A';
      const warningExtra = affectedCounters.length > 0
        ? ` (${affectedCounters.length} quầy đang gán nhóm ${prefix} sẽ được chuyển tạm sang nhóm ${fallbackGroup})`
        : '';

      const ok = await showConfirm({
        title: `Xóa nhóm dịch vụ ${prefix}`,
        message: `Bạn có chắc chắn muốn xóa nhóm dịch vụ đầu số ${prefix}?${warningExtra}`,
        confirmText: 'Xóa nhóm',
        danger: true
      });
      if (!ok) return;

      const nextGroups = cfg.serviceGroups.filter((g) => g.prefix !== prefix);
      const nextCounters = cfg.counters.map((c) =>
        c.group === prefix ? { ...c, group: fallbackGroup } : { ...c }
      );
      if (editingGroupPrefix === prefix) resetGroupFormMode();
      await saveConfig({ serviceGroups: nextGroups, counters: nextCounters });
      showToast(`Đã xóa nhóm dịch vụ ${prefix}.`, 'info');
    }
  });

  // 4. Form CRUD Quầy giao dịch
  document.getElementById('form-counter')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cfg = getConfig();
    const idVal = parseInt(document.getElementById('cnt-id-input')?.value || '', 10);
    const groupVal = document.getElementById('cnt-group-select')?.value || cfg.serviceGroups[0]?.prefix;
    const labelVal = (document.getElementById('cnt-label-input')?.value || '').trim();
    const isVip = Boolean(document.getElementById('cnt-vip-input')?.checked);

    if (!Number.isFinite(idVal) || idVal < 1 || idVal > 99) {
      showToast('Số thứ tự quầy phải từ 1 đến 99.', 'error');
      return;
    }

    const nextCounters = cfg.counters.map((c) => ({ ...c }));
    const existingIdx = nextCounters.findIndex((c) => c.id === idVal);

    if (editingCounterId !== null) {
      if (existingIdx >= 0) {
        nextCounters[existingIdx] = {
          ...nextCounters[existingIdx],
          group: groupVal,
          customLabel: labelVal,
          isVip
        };
      }
      await saveConfig({ counters: nextCounters });
      resetCounterFormMode();
      showToast(`Đã cập nhật cấu hình Quầy ${idVal}.`, 'success');
    } else {
      if (existingIdx >= 0) {
        // Cập nhật luôn nếu người dùng nhập trùng số quầy muốn gán lại nhóm
        nextCounters[existingIdx] = {
          ...nextCounters[existingIdx],
          group: groupVal,
          customLabel: labelVal,
          isVip
        };
        await saveConfig({ counters: nextCounters });
        resetCounterFormMode();
        showToast(`Đã cập nhật phân nhóm nghiệp vụ cho Quầy ${idVal}.`, 'success');
      } else {
        nextCounters.push({
          id: idVal,
          name: `Quầy ${idVal}`,
          group: groupVal,
          customLabel: labelVal,
          isVip,
          pin: ''
        });
        nextCounters.sort((a, b) => a.id - b.id);
        await saveConfig({ counters: nextCounters });
        resetCounterFormMode();
        showToast(`Đã thêm Quầy ${idVal} (Nhóm ${groupVal}).`, 'success');
      }
    }
  });

  document.getElementById('btn-cancel-edit-counter')?.addEventListener('click', resetCounterFormMode);

  document.getElementById('settings-counters-tbody')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-counter]');
    if (editBtn) {
      enterEditCounterMode(Number(editBtn.dataset.editCounter));
      return;
    }

    const delBtn = e.target.closest('[data-delete-counter]');
    if (delBtn) {
      const counterId = Number(delBtn.dataset.deleteCounter);
      const cfg = getConfig();
      if (cfg.counters.length <= 1) {
        showToast('Hệ thống cần tối thiểu 1 quầy giao dịch.', 'warn');
        return;
      }
      const ok = await showConfirm({
        title: `Xóa Quầy ${counterId}`,
        message: `Bạn có chắc chắn muốn xóa Quầy ${counterId} khỏi bảng hiển thị TV và danh sách Giao dịch viên?`,
        confirmText: 'Xóa quầy',
        danger: true
      });
      if (!ok) return;

      const nextCounters = cfg.counters.filter((c) => c.id !== counterId);
      if (editingCounterId === counterId) resetCounterFormMode();
      await saveConfig({ counters: nextCounters });
      showToast(`Đã xóa Quầy ${counterId}.`, 'info');
    }
  });

  // 5. Quản lý mật khẩu từng quầy giao dịch
  document.getElementById('settings-counter-pins-tbody')?.addEventListener('click', async (e) => {
    const saveBtn = e.target.closest('[data-save-counter-pin]');
    if (saveBtn) {
      const counterId = Number(saveBtn.dataset.saveCounterPin);
      const inputEl = document.querySelector(`[data-counter-pin-input="${counterId}"]`);
      const pinVal = (inputEl?.value || '').trim();
      if (!/^[0-9]{4}$/.test(pinVal)) {
        showToast(`Mã PIN cho Quầy ${counterId} phải gồm đúng 4 chữ số (0–9).`, 'error');
        inputEl?.focus();
        return;
      }
      const cfg = getConfig();
      const nextCounters = cfg.counters.map((c) =>
        c.id === counterId ? { ...c, pin: pinVal } : { ...c }
      );
      await saveConfig({ counters: nextCounters });
      showToast(`Đã cập nhật mật khẩu PIN 4 số cho Quầy ${counterId}.`, 'success');
      return;
    }

    const clearBtn = e.target.closest('[data-clear-counter-pin]');
    if (clearBtn) {
      const counterId = Number(clearBtn.dataset.clearCounterPin);
      const ok = await showConfirm({
        title: `Xóa mật khẩu Quầy ${counterId}`,
        message: `Gỡ bỏ mã PIN bảo vệ của Quầy ${counterId}? Nhân viên sẽ vào thẳng quầy mà không cần nhập mật khẩu.`,
        confirmText: 'Xóa mật khẩu',
        danger: true
      });
      if (!ok) return;

      const cfg = getConfig();
      const nextCounters = cfg.counters.map((c) =>
        c.id === counterId ? { ...c, pin: '' } : { ...c }
      );
      await saveConfig({ counters: nextCounters });
      showToast(`Đã xóa mật khẩu của Quầy ${counterId}.`, 'info');
    }
  });

  document.getElementById('btn-clear-all-counter-pins')?.addEventListener('click', async () => {
    const cfg = getConfig();
    const protectedCount = cfg.counters.filter((c) => Boolean(c.pin)).length;
    if (protectedCount === 0) {
      showToast('Hiện không có quầy nào đang cài đặt mật khẩu.', 'info');
      return;
    }
    const ok = await showConfirm({
      title: 'Xóa mật khẩu tất cả các quầy',
      message: `Gỡ bỏ mật khẩu của toàn bộ ${protectedCount} quầy đang bảo vệ?`,
      confirmText: 'Xóa tất cả',
      danger: true
    });
    if (!ok) return;

    const nextCounters = cfg.counters.map((c) => ({ ...c, pin: '' }));
    await saveConfig({ counters: nextCounters });
    showToast('Đã xóa mật khẩu của toàn bộ các quầy giao dịch.', 'success');
  });

  // 6. Đổi mã PIN Quản trị 4 chữ số
  document.getElementById('form-change-pin')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newPin = (document.getElementById('pin-new-input')?.value || '').trim();
    const confirmPin = (document.getElementById('pin-confirm-input')?.value || '').trim();

    if (!/^[0-9]{4}$/.test(newPin)) {
      showToast('Mã PIN bắt buộc phải gồm đúng 4 chữ số (0–9).', 'error');
      return;
    }
    if (newPin !== confirmPin) {
      showToast('Mã PIN xác nhận không khớp, vui lòng nhập lại.', 'error');
      return;
    }

    await saveConfig({ pin: newPin });
    const nEl = document.getElementById('pin-new-input');
    const cEl = document.getElementById('pin-confirm-input');
    if (nEl) nEl.value = '';
    if (cEl) cEl.value = '';
    showToast('Đã đổi mã PIN mở khóa quản trị thành công.', 'success');
  });

  // Reset đầu ngày
  document.getElementById('btn-settings-reset-day')?.addEventListener('click', confirmAndResetDay);

  // Sao lưu cấu hình JSON
  document.getElementById('btn-backup-json')?.addEventListener('click', () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      system: 'Agribank Queue System v4',
      config: getConfig()
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CauHinh_Agribank_GoiSo_${getTodayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Đã tải xuống tệp sao lưu cấu hình JSON.', 'success');
  });

  // Khôi phục cấu hình từ tệp JSON
  const restoreFileInput = document.getElementById('file-restore-json');
  restoreFileInput?.addEventListener('change', async () => {
    const file = restoreFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawCfg = parsed.config && typeof parsed.config === 'object' ? parsed.config : parsed;

      if (!rawCfg.branding || !rawCfg.serviceGroups || !rawCfg.counters) {
        throw new Error('Tệp JSON không đúng cấu trúc cấu hình hệ thống gọi số.');
      }

      const normalized = normalizeConfig(rawCfg);
      if (
        (normalized.branding.logoBank?.startsWith('data:') &&
          new Blob([normalized.branding.logoBank]).size >= MAX_LOGO_BYTES) ||
        (normalized.branding.logoYouth?.startsWith('data:') &&
          new Blob([normalized.branding.logoYouth]).size >= MAX_LOGO_BYTES)
      ) {
        throw new Error('Ảnh logo trong tệp JSON vượt quá giới hạn 80KB của gói Firebase Spark.');
      }
      const ok = await showConfirm({
        title: 'Xác nhận Khôi phục Cấu hình',
        message: `Áp dụng cấu hình từ tệp "${file.name}" (${normalized.serviceGroups.length} nhóm dịch vụ, ${normalized.counters.length} quầy)?`,
        confirmText: 'Khôi phục ngay'
      });
      if (!ok) return;

      await saveConfig(normalized);
      resetGroupFormMode();
      resetCounterFormMode();
      showToast('Đã khôi phục cấu hình hệ thống từ tệp JSON.', 'success');
    } catch (err) {
      showToast(err.message || 'Tệp JSON không hợp lệ.', 'error');
    } finally {
      restoreFileInput.value = '';
    }
  });

  // Khôi phục toàn bộ cấu hình mặc định gốc
  document.getElementById('btn-restore-factory')?.addEventListener('click', async () => {
    const ok = await showConfirm({
      title: 'Khôi phục Cấu hình Mặc định Gốc',
      message:
        'Đưa toàn bộ Thương hiệu, Màu sắc, 3 Nhóm dịch vụ (A, B, C), 9 Quầy giao dịch và Mã PIN (1234) về mặc định ban đầu?',
      confirmText: 'Khôi phục mặc định',
      danger: true
    });
    if (!ok) return;

    await saveConfig(createDefaultConfig());
    resetGroupFormMode();
    resetCounterFormMode();
    showToast('Đã khôi phục toàn bộ cấu hình mặc định.', 'success');
  });
}

export function renderSettingsView() {
  syncBrandingFields();
  syncThemeFields();
  renderGroupsAndCountersTables();
  renderSyncStatusBox();
}

export function initSettingsView() {
  const root = document.getElementById('settings-root');
  if (!root) return;

  buildSettingsLayout(root);
  bindSettingsEvents(root);

  subscribe('config', renderSettingsView);
  subscribe('live', renderGroupsAndCountersTables);
  subscribe('sync', renderSyncStatusBox);

  renderSettingsView();
  resetCounterFormMode();
}
