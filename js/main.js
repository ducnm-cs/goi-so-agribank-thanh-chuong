// ============================================================================
// ĐIỂM VÀO ỨNG DỤNG (MAIN ENTRY POINT)
// Khởi tạo đồng bộ kép, điều hướng 4 Tab, bảo mật nhấn 5 lần + mã PIN & URL Params
// ============================================================================

import {
  getConfig,
  getUI,
  setUI,
  applyThemeToDOM,
  applyGlobalBrandingToDOM,
  showToast
} from './store.js';

import { initSync } from './firebase-sync.js';
import { initKioskView } from './views/kiosk.js';
import { initTvView } from './views/tv.js';
import { initTellerView } from './views/teller.js';
import { initSettingsView } from './views/settings.js';

const VALID_VIEWS = ['kiosk', 'tv', 'teller', 'settings'];

// Trạng thái nhập PIN mở khóa điều hướng
let footerTapTimestamps = [];
let pinInputBuffer = '';
let isPinModalOpen = false;

/**
 * Chuyển đổi giữa 4 phân hệ hiển thị (Kiosk | TV | Giao dịch viên | Cài đặt)
 */
export function switchView(viewName) {
  const target = VALID_VIEWS.includes(viewName) ? viewName : 'kiosk';

  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${target}`);
  });

  document.querySelectorAll('.nav-btn[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === target);
  });

  // Chỉ hiển thị Pop-up gọi số nổi khi đang ở Tab Giao dịch viên (nếu người dùng đã bật)
  const popup = document.getElementById('floating-popup');
  if (popup) {
    if (target !== 'teller') {
      popup.classList.remove('visible');
    } else if (popup.dataset.userOpened === 'true') {
      popup.classList.add('visible');
    }
  }

  setUI({ activeView: target });
}

/**
 * Mở khóa hoặc khóa lại thanh điều hướng .nav-tabs
 */
function setNavigationUnlocked(unlocked) {
  const navTabs = document.getElementById('nav-tabs');
  if (!navTabs) return;

  if (unlocked) {
    navTabs.classList.add('unlocked');
    // Cho phép chọn lại quầy khi quản trị viên đã mở khóa điều hướng
    const counterSelect = document.getElementById('counter-select');
    if (counterSelect && getUI().counterLocked) {
      counterSelect.disabled = false;
    }
    setUI({ navUnlocked: true });
  } else {
    navTabs.classList.remove('unlocked');
    // Khôi phục khóa quầy nếu ban đầu được khóa qua URL ?counter=
    const counterSelect = document.getElementById('counter-select');
    if (counterSelect && getUI().counterLocked) {
      counterSelect.disabled = true;
    }
    // Nếu đang ở Tab Cài đặt mà bấm Khóa, tự động chuyển về Tab Kiosk để an toàn
    if (getUI().activeView === 'settings') {
      switchView('kiosk');
    }
    setUI({ navUnlocked: false });
  }
}

// ============================================================================
// CƠ CHẾ NHẤN 5 LẦN VÀO CHÂN TRANG TRONG 3 GIÂY & MODAL PIN 4 CHỮ SỐ
// ============================================================================

function renderPinDots() {
  const dots = document.querySelectorAll('#pin-dots .pin-dot');
  dots.forEach((dot, idx) => {
    const hasChar = idx < pinInputBuffer.length;
    dot.classList.toggle('filled', hasChar);
    dot.textContent = hasChar ? '●' : '';
  });
}

function openPinModal() {
  const modal = document.getElementById('pin-modal');
  const errEl = document.getElementById('pin-error');
  if (!modal) return;

  pinInputBuffer = '';
  isPinModalOpen = true;
  if (errEl) errEl.textContent = '';
  renderPinDots();
  modal.classList.add('open');
}

function closePinModal() {
  const modal = document.getElementById('pin-modal');
  if (!modal) return;

  isPinModalOpen = false;
  pinInputBuffer = '';
  renderPinDots();
  modal.classList.remove('open');
}

function verifyPinAttempt() {
  const currentPin = String(getConfig().pin || '1234');
  const errEl = document.getElementById('pin-error');
  const dotsContainer = document.getElementById('pin-dots');

  if (pinInputBuffer === currentPin) {
    closePinModal();
    setNavigationUnlocked(true);
    showToast('Đã mở khóa thanh điều hướng quản trị.', 'success');
    return;
  }

  // Báo lỗi khi nhập sai mã PIN
  if (errEl) {
    errEl.textContent = 'Mã PIN không chính xác! Vui lòng kiểm tra và nhập lại.';
  }
  if (dotsContainer) {
    dotsContainer.classList.remove('shake');
    // Kích hoạt lại hiệu ứng rung cảnh báo
    void dotsContainer.offsetWidth;
    dotsContainer.classList.add('shake');
  }
  pinInputBuffer = '';
  setTimeout(renderPinDots, 180);
}

function handlePinDigit(digit) {
  if (!isPinModalOpen || !/^[0-9]$/.test(digit)) return;
  if (pinInputBuffer.length >= 4) return;

  const errEl = document.getElementById('pin-error');
  if (errEl) errEl.textContent = '';

  pinInputBuffer += digit;
  renderPinDots();

  if (pinInputBuffer.length === 4) {
    setTimeout(verifyPinAttempt, 110);
  }
}

function handlePinBackspace() {
  if (!isPinModalOpen || pinInputBuffer.length === 0) return;
  pinInputBuffer = pinInputBuffer.slice(0, -1);
  renderPinDots();
}

function initSecretUnlockAndPinModal() {
  const footer = document.getElementById('app-footer');
  const modal = document.getElementById('pin-modal');
  const closeBtn = document.getElementById('pin-modal-close');
  const keypad = document.getElementById('pin-keypad');
  const lockBtn = document.getElementById('nav-lock-btn');

  // Nhấn 5 lần liên tiếp trong vòng 3 giây vào .app-footer
  if (footer) {
    footer.addEventListener('click', () => {
      const now = Date.now();
      footerTapTimestamps = footerTapTimestamps.filter((ts) => now - ts <= 3000);
      footerTapTimestamps.push(now);

      if (footerTapTimestamps.length >= 5) {
        footerTapTimestamps = [];
        openPinModal();
      }
    });
  }

  // Sự kiện bàn phím số ảo cảm ứng
  if (keypad) {
    keypad.addEventListener('click', (e) => {
      const btn = e.target.closest('.pin-key');
      if (!btn) return;
      if (btn.dataset.digit !== undefined) {
        handlePinDigit(btn.dataset.digit);
      } else if (btn.dataset.action === 'clear') {
        handlePinBackspace();
      } else if (btn.dataset.action === 'close') {
        closePinModal();
      }
    });
  }

  closeBtn?.addEventListener('click', closePinModal);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closePinModal();
  });

  // Hỗ trợ gõ phím số trên bàn phím vật lý máy tính
  window.addEventListener('keydown', (e) => {
    if (!isPinModalOpen) return;
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      handlePinDigit(e.key);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      handlePinBackspace();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePinModal();
    } else if (e.key === 'Enter' && pinInputBuffer.length === 4) {
      e.preventDefault();
      verifyPinAttempt();
    }
  });

  // Sự kiện chuyển tab và nút Khóa thanh điều hướng
  document.getElementById('nav-tabs')?.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.nav-btn[data-view]');
    if (tabBtn) {
      switchView(tabBtn.dataset.view);
    }
  });

  lockBtn?.addEventListener('click', () => {
    setNavigationUnlocked(false);
    showToast('Đã khóa và ẩn thanh điều hướng.', 'info');
  });
}

// ============================================================================
// XỬ LÝ THAM SỐ ĐƯỜNG DẪN CHUYÊN DỤNG (URL PARAMETERS)
// Hỗ trợ: ?view=kiosk|tv|teller|settings&counter=1&autoprint=1
// ============================================================================

function applyUrlParameters() {
  const params = new URLSearchParams(window.location.search);
  const viewParam = (params.get('view') || '').trim().toLowerCase();
  const counterParam = (params.get('counter') || '').trim();
  const autoPrintParam = (params.get('autoprint') || '').trim();

  if (autoPrintParam === '1' || autoPrintParam === 'true') {
    const toggle = document.getElementById('auto-print-toggle');
    if (toggle) toggle.checked = true;
    setUI({ autoPrint: true });
  }

  if (counterParam) {
    const parsedId = parseInt(counterParam, 10);
    if (Number.isFinite(parsedId) && parsedId > 0) {
      setUI({
        selectedCounterId: parsedId,
        counterLocked: true
      });
    }
  }

  if (VALID_VIEWS.includes(viewParam)) {
    switchView(viewParam);
  } else {
    switchView('kiosk');
  }
}

// ============================================================================
// KHỞI ĐỘNG HỆ THỐNG
// ============================================================================

async function bootstrap() {
  // Áp dụng cấu hình mặc định ngay khi DOM sẵn sàng để không nhấp nháy màu/logo
  const cfg = getConfig();
  applyThemeToDOM(cfg.theme);
  applyGlobalBrandingToDOM(cfg.branding);

  initSecretUnlockAndPinModal();
  applyUrlParameters();

  // Khởi tạo các phân hệ giao diện
  initKioskView();
  initTvView();
  initTellerView();
  initSettingsView();

  // Bắt đầu đồng bộ dữ liệu (Firebase RTDB hoặc Nội bộ)
  await initSync();

  // Áp dụng lại tham số counter sau khi tải xong config từ Firebase/LocalStorage
  const ui = getUI();
  if (ui.counterLocked) {
    const sel = document.getElementById('counter-select');
    const lockBadge = document.getElementById('counter-lock-badge');
    if (sel) {
      const exists = Array.from(sel.options).some((opt) => opt.value === String(ui.selectedCounterId));
      if (exists) {
        sel.value = String(ui.selectedCounterId);
      }
      if (!ui.navUnlocked) {
        sel.disabled = true;
      }
    }
    if (lockBadge) {
      lockBadge.style.display = 'inline-flex';
      lockBadge.textContent = `Cố định Quầy ${ui.selectedCounterId}`;
    }
  }
}

bootstrap();
