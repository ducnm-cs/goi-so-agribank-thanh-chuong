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
  showToast,
  promptPinModal
} from './store.js';

import { initSync } from './firebase-sync.js';
import { initKioskView } from './views/kiosk.js';
import { initTvView } from './views/tv.js';
import { initTellerView, handleTellerUrlCounterEntry } from './views/teller.js';
import { initSettingsView } from './views/settings.js';

const VALID_VIEWS = ['kiosk', 'tv', 'teller', 'settings'];

let footerTapTimestamps = [];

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

  // Chỉ hiển thị Pop-up gọi số nổi khi đang ở Tab Giao dịch viên VÀ đã vào màn hình điều khiển quầy
  const popup = document.getElementById('floating-popup');
  if (popup) {
    const canShowPopup =
      target === 'teller' &&
      getUI().tellerEnteredCounterId !== null &&
      popup.dataset.userOpened === 'true';
    popup.classList.toggle('visible', canShowPopup);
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
    const counterSelect = document.getElementById('counter-select');
    if (counterSelect && getUI().counterLocked) {
      counterSelect.disabled = false;
    }
    setUI({ navUnlocked: true });
  } else {
    navTabs.classList.remove('unlocked');
    const counterSelect = document.getElementById('counter-select');
    if (counterSelect && getUI().counterLocked) {
      counterSelect.disabled = true;
    }
    if (getUI().activeView === 'settings') {
      switchView('kiosk');
    }
    setUI({ navUnlocked: false });
  }
}

// ============================================================================
// CƠ CHẾ NHẤN 5 LẦN VÀO CHÂN TRANG TRONG 3 GIÂY & MODAL PIN QUẢN TRỊ
// ============================================================================

function initSecretUnlockAndNavigation() {
  const footer = document.getElementById('app-footer');
  const lockBtn = document.getElementById('nav-lock-btn');

  // Nhấn 5 lần liên tiếp trong vòng 3 giây vào .app-footer
  if (footer) {
    footer.addEventListener('click', async () => {
      const now = Date.now();
      footerTapTimestamps = footerTapTimestamps.filter((ts) => now - ts <= 3000);
      footerTapTimestamps.push(now);

      if (footerTapTimestamps.length >= 5) {
        footerTapTimestamps = [];
        const verified = await promptPinModal({
          title: 'Mở khóa Quản trị & Điều hướng',
          subtitle: 'Nhập mã PIN Quản trị gồm 4 chữ số để hiển thị thanh chuyển đổi phân hệ',
          expectedPin: String(getConfig().pin || '1234')
        });
        if (verified) {
          setNavigationUnlocked(true);
          showToast('Đã mở khóa thanh điều hướng quản trị.', 'success');
        }
      }
    });
  }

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

  // Nếu mở đường dẫn ?view=rate, chuyển hướng ngay sang trang đánh giá độc lập cho khách hàng
  if (viewParam === 'rate') {
    window.location.replace(`./rate.html${window.location.search}`);
    return;
  }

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
  const cfg = getConfig();
  applyThemeToDOM(cfg.theme);
  applyGlobalBrandingToDOM(cfg.branding);

  initSecretUnlockAndNavigation();
  applyUrlParameters();

  initKioskView();
  initTvView();
  initTellerView();
  initSettingsView();

  // Bắt đầu đồng bộ dữ liệu (Firebase RTDB hoặc Nội bộ)
  await initSync();

  // Nếu mở trực tiếp qua ?view=teller&counter=X, tự động xử lý mở khóa quầy (yêu cầu PIN nếu quầy có mật khẩu)
  const ui = getUI();
  if (ui.activeView === 'teller' && ui.counterLocked && ui.selectedCounterId) {
    handleTellerUrlCounterEntry(ui.selectedCounterId);
  }
}

bootstrap();
