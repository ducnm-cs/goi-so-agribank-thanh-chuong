// ============================================================================
// QUẢN LÝ TRẠNG THÁI TRUNG TÂM (STORE) & CHUẨN HÓA DỮ LIỆU ĐỘNG
// Tách biệt rõ 3 miền dữ liệu: config, live, history (tải theo ngày)
// ============================================================================

import {
  createDefaultConfig,
  DEFAULT_BRANDING,
  DEFAULT_THEME,
  DEFAULT_PIN,
  DEFAULT_SERVICE_GROUPS,
  DEFAULT_COUNTERS
} from './config.js';

const listeners = {
  config: new Set(),
  live: new Set(),
  sync: new Set(),
  ui: new Set(),
  all: new Set()
};

/**
 * Trả về chuỗi ngày chuẩn YYYY-MM-DD theo múi giờ máy trạm
 */
export function getTodayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Định dạng thời lượng giây sang Tiếng Việt tự nhiên (VD: "2 phút 15 giây")
 */
export function formatDurationVN(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (s < 60) return `${s} giây`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem > 0 ? `${m} phút ${rem} giây` : `${m} phút`;
}

/**
 * Định dạng mốc timestamp sang giờ ngắn vi-VN (HH:mm:ss)
 */
export function formatTimeShort(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('vi-VN');
}

/**
 * Chuyển đổi mảng hoặc object từ Firebase RTDB về mảng chuẩn
 */
function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter((item) => item !== null && item !== undefined);
  if (typeof val === 'object') {
    return Object.values(val).filter((item) => item !== null && item !== undefined);
  }
  return [];
}

/**
 * Chuẩn hóa dữ liệu nhánh config/
 */
export function normalizeConfig(raw) {
  const def = createDefaultConfig();
  if (!raw || typeof raw !== 'object') return def;

  const branding = {
    ...DEFAULT_BRANDING,
    ...(raw.branding && typeof raw.branding === 'object' ? raw.branding : {})
  };
  if (!branding.logoBank) branding.logoBank = DEFAULT_BRANDING.logoBank;
  if (!branding.logoYouth) branding.logoYouth = DEFAULT_BRANDING.logoYouth;

  const theme = {
    ...DEFAULT_THEME,
    ...(raw.theme && typeof raw.theme === 'object' ? raw.theme : {})
  };

  const pinStr = String(raw.pin ?? DEFAULT_PIN).trim();
  const pin = /^[0-9]{4}$/.test(pinStr) ? pinStr : DEFAULT_PIN;

  let serviceGroups = toArray(raw.serviceGroups)
    .map((g, idx) => {
      const prefix = String(g?.prefix || g?.id || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
      if (!prefix || prefix === 'U') return null;
      return {
        id: prefix,
        prefix,
        name: String(g?.name || `NHÓM DỊCH VỤ ${prefix}`).trim(),
        desc: String(g?.desc || '').trim(),
        isVip: Boolean(g?.isVip),
        order: Number.isFinite(Number(g?.order)) ? Number(g.order) : idx + 1
      };
    })
    .filter(Boolean);

  // Loại bỏ đầu số trùng lặp nếu có
  const seenPrefixes = new Set();
  serviceGroups = serviceGroups.filter((g) => {
    if (seenPrefixes.has(g.prefix)) return false;
    seenPrefixes.add(g.prefix);
    return true;
  });
  serviceGroups.sort((a, b) => a.order - b.order || a.prefix.localeCompare(b.prefix));

  if (serviceGroups.length === 0) {
    serviceGroups = DEFAULT_SERVICE_GROUPS.map((g) => ({ ...g }));
  }

  const validPrefixes = new Set(serviceGroups.map((g) => g.prefix));
  const fallbackGroup = serviceGroups[0].prefix;

  let counters = toArray(raw.counters)
    .map((c) => {
      const id = parseInt(c?.id, 10);
      if (!Number.isFinite(id) || id <= 0) return null;
      const groupRaw = String(c?.group || '').trim().toUpperCase();
      const group = validPrefixes.has(groupRaw) ? groupRaw : fallbackGroup;
      const rawPin = String(c?.pin ?? '').trim();
      const counterPin = /^[0-9]{4}$/.test(rawPin) ? rawPin : '';
      return {
        id,
        name: String(c?.name || `Quầy ${id}`).trim(),
        group,
        customLabel: String(c?.customLabel || '').trim(),
        isVip: Boolean(c?.isVip),
        pin: counterPin
      };
    })
    .filter(Boolean);

  const seenCounters = new Set();
  counters = counters.filter((c) => {
    if (seenCounters.has(c.id)) return false;
    seenCounters.add(c.id);
    return true;
  });
  counters.sort((a, b) => a.id - b.id);

  if (counters.length === 0) {
    counters = DEFAULT_COUNTERS.map((c) => ({
      ...c,
      group: validPrefixes.has(c.group) ? c.group : fallbackGroup
    }));
  }

  return { branding, theme, pin, serviceGroups, counters };
}

/**
 * Tạo trạng thái mặc định cho nhánh live/ dựa trên cấu hình động hiện tại
 */
export function createDefaultLiveState(cfg = state.config) {
  const lastSeq = {};
  const lastPrioritySeq = {};
  const queues = {};
  const priorityQueues = {};

  (cfg.serviceGroups || []).forEach((g) => {
    lastSeq[g.prefix] = 0;
    lastPrioritySeq[g.prefix] = 0;
    queues[g.prefix] = [];
    priorityQueues[g.prefix] = [];
  });

  const counterStates = {};
  const tellerNames = {};
  (cfg.counters || []).forEach((c) => {
    counterStates[c.id] = { current: null, isPriority: false, updatedAt: 0 };
    tellerNames[c.id] = `GDV Quầy ${c.id}`;
  });

  return {
    lastSeq,
    lastPrioritySeq,
    queues,
    priorityQueues,
    counterStates,
    tellerNames,
    ticketMeta: {},
    activeSessions: {},
    lastCall: null,
    recentCalls: [],
    dailySummary: {
      date: getTodayKey(),
      totalServed: 0,
      priorityServed: 0,
      totalServiceSec: 0
    }
  };
}

/**
 * Chuẩn hóa dữ liệu nhánh live/ (tương thích cả mảng và object từ Firebase)
 */
export function normalizeLiveState(raw, cfg = state.config) {
  const def = createDefaultLiveState(cfg);
  if (!raw || typeof raw !== 'object') return def;

  const lastSeq = { ...def.lastSeq };
  if (raw.lastSeq && typeof raw.lastSeq === 'object') {
    Object.entries(raw.lastSeq).forEach(([k, v]) => {
      lastSeq[k] = Math.max(0, parseInt(v, 10) || 0);
    });
  }

  const lastPrioritySeq = { ...def.lastPrioritySeq };
  if (raw.lastPrioritySeq && typeof raw.lastPrioritySeq === 'object') {
    Object.entries(raw.lastPrioritySeq).forEach(([k, v]) => {
      lastPrioritySeq[k] = Math.max(0, parseInt(v, 10) || 0);
    });
  }

  const queues = { ...def.queues };
  if (raw.queues && typeof raw.queues === 'object') {
    Object.entries(raw.queues).forEach(([k, v]) => {
      queues[k] = toArray(v).map(String);
    });
  }

  const priorityQueues = { ...def.priorityQueues };
  if (raw.priorityQueues && typeof raw.priorityQueues === 'object') {
    Object.entries(raw.priorityQueues).forEach(([k, v]) => {
      priorityQueues[k] = toArray(v).map(String);
    });
  }

  // Hỗ trợ cả khóa chuẩn counterStates lẫn khóa cũ counters từ bản tham chiếu
  const rawCounterStates = raw.counterStates || raw.counters || {};
  const counterStates = { ...def.counterStates };
  if (rawCounterStates && typeof rawCounterStates === 'object') {
    Object.entries(rawCounterStates).forEach(([k, v]) => {
      if (v && typeof v === 'object') {
        counterStates[k] = {
          current: v.current ? String(v.current) : null,
          isPriority: Boolean(v.isPriority),
          updatedAt: Number(v.updatedAt) || 0
        };
      }
    });
  }

  const tellerNames = { ...def.tellerNames };
  if (raw.tellerNames && typeof raw.tellerNames === 'object') {
    Object.entries(raw.tellerNames).forEach(([k, v]) => {
      if (v !== null && v !== undefined && String(v).trim() !== '') {
        tellerNames[k] = String(v).trim();
      }
    });
  }

  const ticketMeta = (raw.ticketMeta && typeof raw.ticketMeta === 'object')
    ? { ...raw.ticketMeta }
    : {};

  const activeSessions = (raw.activeSessions && typeof raw.activeSessions === 'object')
    ? { ...raw.activeSessions }
    : {};

  const lastCall = (raw.lastCall && typeof raw.lastCall === 'object' && raw.lastCall.ticket)
    ? { ...raw.lastCall }
    : null;

  const recentCalls = toArray(raw.recentCalls)
    .filter((item) => item && item.ticket)
    .slice(0, 5);

  const today = getTodayKey();
  const rawSummary = raw.dailySummary;
  const dailySummary = (rawSummary && rawSummary.date === today)
    ? {
        date: today,
        totalServed: Math.max(0, Number(rawSummary.totalServed) || 0),
        priorityServed: Math.max(0, Number(rawSummary.priorityServed) || 0),
        totalServiceSec: Math.max(0, Number(rawSummary.totalServiceSec) || 0)
      }
    : {
        date: today,
        totalServed: 0,
        priorityServed: 0,
        totalServiceSec: 0
      };

  return {
    lastSeq,
    lastPrioritySeq,
    queues,
    priorityQueues,
    counterStates,
    tellerNames,
    ticketMeta,
    activeSessions,
    lastCall,
    recentCalls,
    dailySummary
  };
}

// Trạng thái nội tại của Store
const initialConfig = createDefaultConfig();
const state = {
  config: initialConfig,
  live: createDefaultLiveState(initialConfig),
  syncStatus: {
    mode: 'local', // 'local' | 'firebase'
    connected: true,
    databaseURL: '',
    projectId: '',
    lastSyncAt: Date.now(),
    error: null
  },
  ui: {
    activeView: 'kiosk',
    navUnlocked: false,
    selectedCounterId: initialConfig.counters[0]?.id || 1,
    tellerEnteredCounterId: null,
    counterLocked: false,
    autoPrint: false
  }
};

function emit(topic) {
  listeners[topic]?.forEach((fn) => {
    try { fn(state); } catch (err) { console.error(`[Store:${topic}]`, err); }
  });
  listeners.all.forEach((fn) => {
    try { fn(state, topic); } catch (err) { console.error('[Store:all]', err); }
  });
}

export function subscribe(topic, callback) {
  const bucket = listeners[topic] || listeners.all;
  bucket.add(callback);
  return () => bucket.delete(callback);
}

export function getState() {
  return state;
}

export function getConfig() {
  return state.config;
}

export function getLive() {
  return state.live;
}

export function getSyncStatus() {
  return state.syncStatus;
}

export function getUI() {
  return state.ui;
}

export function setConfig(rawConfig) {
  state.config = normalizeConfig(rawConfig);
  // Đồng bộ lại các khóa động trong live khi danh sách nhóm dịch vụ / quầy thay đổi
  state.live = normalizeLiveState(state.live, state.config);

  // Đảm bảo selectedCounterId luôn hợp lệ với danh sách quầy hiện tại
  const counterExists = state.config.counters.some(
    (c) => String(c.id) === String(state.ui.selectedCounterId)
  );
  if (!counterExists && state.config.counters.length > 0) {
    state.ui.selectedCounterId = state.config.counters[0].id;
  }

  applyThemeToDOM(state.config.theme);
  applyGlobalBrandingToDOM(state.config.branding);
  emit('config');
  emit('live');
}

export function setLive(rawLive) {
  state.live = normalizeLiveState(rawLive, state.config);
  state.syncStatus.lastSyncAt = Date.now();
  emit('live');
}

export function setSyncStatus(partial) {
  state.syncStatus = {
    ...state.syncStatus,
    ...partial,
    lastSyncAt: Date.now()
  };
  updateTopbarSyncBadge();
  emit('sync');
}

export function setUI(partial) {
  state.ui = { ...state.ui, ...partial };
  emit('ui');
}

// ============================================================================
// CÁC HÀM TRUY VẤN & ĐỒNG BỘ GIAO DIỆN TOÀN CỤC (THEME + BRANDING)
// ============================================================================

export function getGroupByPrefix(prefix, cfg = state.config) {
  return cfg.serviceGroups.find((g) => g.prefix === prefix) || null;
}

export function getCountersForGroup(prefix, cfg = state.config) {
  return cfg.counters.filter((c) => c.group === prefix);
}

export function formatCountersHint(prefix, cfg = state.config) {
  const list = getCountersForGroup(prefix, cfg);
  if (list.length === 0) return 'Chưa gán quầy';
  return `Quầy ${list.map((c) => c.id).join(', ')}`;
}

export function getCounterDisplayLabel(counter, cfg = state.config) {
  if (!counter) return '';
  if (counter.customLabel && counter.customLabel.trim() !== '') {
    return counter.customLabel.trim();
  }
  const grp = getGroupByPrefix(counter.group, cfg);
  return grp ? grp.name : `Nhóm ${counter.group}`;
}

/**
 * Áp dụng ngay các biến màu CSS lên :root không cần tải lại trang
 */
export function applyThemeToDOM(theme = state.config.theme) {
  if (typeof document === 'undefined' || !theme) return;
  const rootStyle = document.documentElement.style;
  if (theme.agriRed) rootStyle.setProperty('--agri-red', theme.agriRed);
  if (theme.agriDark) rootStyle.setProperty('--agri-dark', theme.agriDark);
  if (theme.agriGold) rootStyle.setProperty('--agri-gold', theme.agriGold);
  if (theme.priorityBg) rootStyle.setProperty('--priority-bg', theme.priorityBg);
  if (theme.bgLight) rootStyle.setProperty('--bg-light', theme.bgLight);
}

/**
 * Cập nhật thông tin nhận diện thương hiệu (Logo, Tên NH, Chi nhánh, Chân trang, Phiếu in)
 */
export function applyGlobalBrandingToDOM(branding = state.config.branding) {
  if (typeof document === 'undefined' || !branding) return;

  document.title = `Hệ thống Gọi số Tự động - ${branding.bankName} ${branding.branchName}`;

  document.querySelectorAll('[data-brand-logo="bank"]').forEach((img) => {
    if (branding.logoBank) img.src = branding.logoBank;
  });
  document.querySelectorAll('[data-brand-logo="youth"]').forEach((img) => {
    if (branding.logoYouth) img.src = branding.logoYouth;
  });

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined) el.textContent = val;
  };

  setTxt('brand-heading-text', `${branding.bankName} — ${branding.branchName}`);
  setTxt('brand-subtitle-text', branding.headerSubtitle);
  setTxt('kiosk-youth-text', branding.youthBadgeText);
  setTxt('kiosk-welcome-title', branding.welcomeTitle);
  setTxt('kiosk-welcome-subtitle', branding.welcomeSubtitle);
  setTxt('footer-brand-text', branding.footerText);
  setTxt('p-bank-name', branding.bankName);
  setTxt('p-branch-name', branding.branchName);
  setTxt('p-youth-credit', branding.printFooterText);
}

function updateTopbarSyncBadge() {
  if (typeof document === 'undefined') return;
  const badge = document.getElementById('sync-mode-badge');
  if (!badge) return;
  const { mode, connected } = state.syncStatus;
  badge.classList.remove('online', 'offline');
  if (mode === 'firebase') {
    if (connected) {
      badge.textContent = 'Đồng bộ Firebase (Trực tuyến)';
      badge.classList.add('online');
    } else {
      badge.textContent = 'Đang kết nối lại Firebase...';
      badge.classList.add('offline');
    }
  } else {
    badge.textContent = 'Chế độ Nội bộ (Đa tab)';
  }
}

// ============================================================================
// HỆ THỐNG TOAST & MODAL XÁC NHẬN DÙNG CHUNG (THÂN THIỆN MÀN HÌNH CẢM ỨNG)
// ============================================================================

export function showToast(message, type = 'info', durationMs = 3400) {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `app-toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.25s ease';
    setTimeout(() => toast.remove(), 260);
  }, durationMs);
}

export function showConfirm({
  title = 'Xác nhận thao tác',
  message = 'Bạn có chắc chắn muốn thực hiện thao tác này?',
  confirmText = 'Đồng ý',
  cancelText = 'Hủy bỏ',
  danger = false
} = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const okBtn = document.getElementById('confirm-modal-ok');
    const cancelBtn = document.getElementById('confirm-modal-cancel');
    const closeBtn = document.getElementById('confirm-modal-close');

    if (!modal || !okBtn || !cancelBtn) {
      resolve(window.confirm(message));
      return;
    }

    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;
    okBtn.textContent = confirmText;
    okBtn.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
    cancelBtn.textContent = cancelText;

    const cleanup = (result) => {
      modal.classList.remove('open');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      closeBtn?.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };

    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    closeBtn?.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    modal.classList.add('open');
  });
}

/**
 * Hộp thoại xác thực mã PIN 4 chữ số dùng chung (Mở khóa quản trị, Mở khóa quầy, Reset ngày)
 */
export function promptPinModal({
  title = 'Mở khóa Quản trị & Điều hướng',
  subtitle = 'Nhập mã PIN gồm 4 chữ số để tiếp tục',
  expectedPin = '1234',
  errorMessage = 'Mã PIN không chính xác! Vui lòng kiểm tra và nhập lại.'
} = {}) {
  return new Promise((resolve) => {
    const modal = document.getElementById('pin-modal');
    const headingEl = document.getElementById('pin-modal-heading');
    const subtitleEl = document.getElementById('pin-modal-subtitle');
    const dotsContainer = document.getElementById('pin-dots');
    const errEl = document.getElementById('pin-error');
    const keypad = document.getElementById('pin-keypad');
    const closeBtn = document.getElementById('pin-modal-close');

    if (!modal || !keypad || !dotsContainer) {
      resolve(false);
      return;
    }

    let buffer = '';
    let settled = false;

    if (headingEl) headingEl.textContent = title;
    if (subtitleEl) subtitleEl.textContent = subtitle;
    if (errEl) errEl.textContent = '';

    const renderDots = () => {
      dotsContainer.querySelectorAll('.pin-dot').forEach((dot, idx) => {
        const filled = idx < buffer.length;
        dot.classList.toggle('filled', filled);
        dot.textContent = filled ? '●' : '';
      });
    };

    const cleanup = (result) => {
      if (settled) return;
      settled = true;
      modal.classList.remove('open');
      buffer = '';
      renderDots();
      keypad.removeEventListener('click', onKeypadClick);
      closeBtn?.removeEventListener('click', onClose);
      modal.removeEventListener('click', onBackdrop);
      window.removeEventListener('keydown', onKeydown);
      resolve(result);
    };

    const verifyAttempt = () => {
      if (buffer === String(expectedPin)) {
        cleanup(true);
        return;
      }
      if (errEl) errEl.textContent = errorMessage;
      dotsContainer.classList.remove('shake');
      void dotsContainer.offsetWidth;
      dotsContainer.classList.add('shake');
      buffer = '';
      setTimeout(renderDots, 180);
    };

    const pushDigit = (digit) => {
      if (settled || !/^[0-9]$/.test(digit) || buffer.length >= 4) return;
      if (errEl) errEl.textContent = '';
      buffer += digit;
      renderDots();
      if (buffer.length === 4) {
        setTimeout(verifyAttempt, 110);
      }
    };

    const popDigit = () => {
      if (settled || buffer.length === 0) return;
      buffer = buffer.slice(0, -1);
      renderDots();
    };

    const onKeypadClick = (e) => {
      const btn = e.target.closest('.pin-key');
      if (!btn) return;
      if (btn.dataset.digit !== undefined) {
        pushDigit(btn.dataset.digit);
      } else if (btn.dataset.action === 'clear') {
        popDigit();
      } else if (btn.dataset.action === 'close') {
        cleanup(false);
      }
    };

    const onClose = () => cleanup(false);
    const onBackdrop = (e) => {
      if (e.target === modal) cleanup(false);
    };
    const onKeydown = (e) => {
      if (settled) return;
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        pushDigit(e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        popDigit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cleanup(false);
      } else if (e.key === 'Enter' && buffer.length === 4) {
        e.preventDefault();
        verifyAttempt();
      }
    };

    renderDots();
    keypad.addEventListener('click', onKeypadClick);
    closeBtn?.addEventListener('click', onClose);
    modal.addEventListener('click', onBackdrop);
    window.addEventListener('keydown', onKeydown);
    modal.classList.add('open');
  });
}
