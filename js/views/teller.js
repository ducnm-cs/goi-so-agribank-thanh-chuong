// ============================================================================
// TAB 3: CHỌN QUẦY, MỞ KHÓA PIN QUẦY, ĐIỀU KHIỂN GIAO DỊCH VIÊN & POP-UP NỔI
// - Vào Tab 3 hiện màn hình chọn quầy; quầy có PIN yêu cầu nhập 4 chữ số
// - Giữ phiên mở khóa trong sessionStorage + nút Đổi quầy / Khóa quầy
// - Sửa / xóa mật khẩu PIN ngay tại màn hình quầy
// - Bảo vệ nút Reset đầu ngày tại Tab 3 bằng mã PIN Quản trị
// ============================================================================

import {
  getConfig,
  getLive,
  getUI,
  setUI,
  subscribe,
  getCounterDisplayLabel,
  getGroupByPrefix,
  formatDurationVN,
  showToast,
  showConfirm,
  promptPinModal
} from '../store.js';

import {
  callNextTicket,
  recallCurrentTicket,
  finishCurrentTicket,
  updateTellerName,
  resetDailyQueue,
  saveConfig
} from '../firebase-sync.js';

import {
  openStatsModal,
  initAnalyticsModal
} from '../analytics.js';

const UNLOCKED_COUNTERS_SESSION_KEY = 'agribank_tc_unlocked_counters_v4';

let isActionRunning = false;
let isCounterAuthPromptOpen = false;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ============================================================================
// QUẢN LÝ PHIÊN MỞ KHÓA QUẦY TRONG SESSIONSTORAGE (THEO TỪNG TAB)
// ============================================================================

function readUnlockedCounterIds() {
  try {
    const raw = sessionStorage.getItem(UNLOCKED_COUNTERS_SESSION_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(Number) : []);
  } catch {
    return new Set();
  }
}

function writeUnlockedCounterIds(idSet) {
  try {
    sessionStorage.setItem(UNLOCKED_COUNTERS_SESSION_KEY, JSON.stringify(Array.from(idSet)));
  } catch {
    // Bỏ qua nếu trình duyệt chặn sessionStorage
  }
}

function isCounterUnlockedInSession(counterId) {
  return readUnlockedCounterIds().has(Number(counterId));
}

function markCounterUnlockedInSession(counterId) {
  const set = readUnlockedCounterIds();
  set.add(Number(counterId));
  writeUnlockedCounterIds(set);
}

function lockCounterInSession(counterId) {
  const set = readUnlockedCounterIds();
  set.delete(Number(counterId));
  writeUnlockedCounterIds(set);
}

// ============================================================================
// CHUYỂN ĐỔI GIỮA MÀN HÌNH CHỌN QUẦY & BẢNG ĐIỀU KHIỂN QUẦY
// ============================================================================

function getActiveEnteredCounterConfig() {
  const cfg = getConfig();
  const enteredId = getUI().tellerEnteredCounterId;
  if (enteredId === null || enteredId === undefined) return null;
  return cfg.counters.find((c) => c.id === Number(enteredId)) || null;
}

function syncTellerScreenVisibility() {
  const pickerEl = document.getElementById('teller-picker-screen');
  const workspaceEl = document.getElementById('teller-workspace-screen');
  const fp = document.getElementById('floating-popup');
  const ui = getUI();
  const enteredCounter = getActiveEnteredCounterConfig();
  const isWorkspaceOpen = Boolean(enteredCounter);

  if (pickerEl) pickerEl.style.display = isWorkspaceOpen ? 'none' : 'block';
  if (workspaceEl) workspaceEl.style.display = isWorkspaceOpen ? 'grid' : 'none';

  if (fp) {
    const shouldShowPopup =
      ui.activeView === 'teller' &&
      isWorkspaceOpen &&
      fp.dataset.userOpened === 'true';
    fp.classList.toggle('visible', shouldShowPopup);
  }
}

/**
 * Thử vào một quầy cụ thể (tự động vào thẳng nếu không đặt PIN hoặc đã mở khóa trong phiên)
 */
export async function enterCounterWorkspace(counterId) {
  const cfg = getConfig();
  const counter = cfg.counters.find((c) => c.id === Number(counterId));
  if (!counter) {
    showToast('Không tìm thấy quầy giao dịch được chọn.', 'error');
    return false;
  }

  const hasPin = Boolean(counter.pin && /^[0-9]{4}$/.test(counter.pin));

  if (hasPin && !isCounterUnlockedInSession(counter.id)) {
    if (isCounterAuthPromptOpen) return false;
    isCounterAuthPromptOpen = true;
    try {
      const ok = await promptPinModal({
        title: `Mở khóa ${counter.name}`,
        subtitle: `Nhập mã PIN 4 chữ số của ${counter.name} để vào bảng điều khiển`,
        expectedPin: counter.pin,
        errorMessage: `Mã PIN của ${counter.name} không chính xác! Vui lòng nhập lại.`
      });
      if (!ok) {
        // Giữ nguyên dropdown ở quầy cũ nếu hủy
        renderCounterSelectOptions();
        return false;
      }
      markCounterUnlockedInSession(counter.id);
      showToast(`Đã mở khóa ${counter.name}.`, 'success');
    } finally {
      isCounterAuthPromptOpen = false;
    }
  }

  setUI({
    selectedCounterId: counter.id,
    tellerEnteredCounterId: counter.id
  });

  renderCounterSelectOptions();
  renderTellerView();
  syncTellerScreenVisibility();
  return true;
}

/**
 * Khóa phiên quầy hiện tại và quay về màn hình chọn quầy
 */
function leaveAndLockCurrentCounter() {
  const currentId = getUI().tellerEnteredCounterId;
  if (currentId !== null && currentId !== undefined) {
    lockCounterInSession(currentId);
  }
  setUI({ tellerEnteredCounterId: null });
  syncTellerScreenVisibility();
  renderCounterPickerGrid();
  showToast('Đã khóa phiên quầy. Vui lòng chọn quầy để tiếp tục.', 'info');
}

/**
 * Xử lý khi mở trực tiếp qua URL ?view=teller&counter=X
 */
export async function handleTellerUrlCounterEntry(counterId) {
  const cfg = getConfig();
  const counter = cfg.counters.find((c) => c.id === Number(counterId));
  if (!counter) return;

  const lockBadge = document.getElementById('counter-lock-badge');
  if (lockBadge) {
    lockBadge.style.display = 'inline-flex';
    lockBadge.textContent = `Cố định Quầy ${counter.id}`;
  }

  await enterCounterWorkspace(counter.id);
}

/**
 * Kiểm tra lại nếu cấu hình Firebase vừa tải về cho thấy quầy đang mở thực chất có PIN
 */
function enforceCounterPinIfConfigChanged() {
  const enteredCounter = getActiveEnteredCounterConfig();
  if (!enteredCounter) {
    // Nếu quầy đang mở đã bị Admin xóa, tự quay về màn hình chọn quầy
    if (getUI().tellerEnteredCounterId !== null) {
      setUI({ tellerEnteredCounterId: null });
      syncTellerScreenVisibility();
    }
    return;
  }

  if (enteredCounter.pin && !isCounterUnlockedInSession(enteredCounter.id)) {
    setUI({ tellerEnteredCounterId: null });
    syncTellerScreenVisibility();
    if (getUI().activeView === 'teller' && getUI().counterLocked) {
      enterCounterWorkspace(enteredCounter.id);
    }
  }
}

// ============================================================================
// RENDER MÀN HÌNH CHỌN QUẦY & BẢNG ĐIỀU KHIỂN QUẦY
// ============================================================================

function renderCounterPickerGrid() {
  const grid = document.getElementById('teller-counter-grid');
  if (!grid) return;

  const cfg = getConfig();
  const live = getLive();

  grid.innerHTML = cfg.counters
    .map((counter) => {
      const label = getCounterDisplayLabel(counter, cfg);
      const tellerName = live.tellerNames?.[counter.id] || `GDV Quầy ${counter.id}`;
      const curNum = live.counterStates?.[counter.id]?.current || '---';
      const hasPin = Boolean(counter.pin);
      const unlocked = hasPin && isCounterUnlockedInSession(counter.id);

      let badgeHtml = '<span class="tcc-pin-badge">Không mật khẩu</span>';
      if (unlocked) {
        badgeHtml = '<span class="tcc-pin-badge unlocked">Đã mở khóa</span>';
      } else if (hasPin) {
        badgeHtml = '<span class="tcc-pin-badge has-pin">Có mật khẩu</span>';
      }

      return `
        <button type="button" class="teller-counter-card ${counter.isVip ? 'vip' : ''}" data-pick-counter="${counter.id}">
          <div class="tcc-top">
            <span class="tcc-name">${escapeHtml(counter.name)}</span>
            ${badgeHtml}
          </div>
          <div class="tcc-group">${escapeHtml(label)} (Nhóm ${escapeHtml(counter.group)})</div>
          <div class="tcc-meta-row">
            <span>${escapeHtml(tellerName)}</span>
            <span class="tcc-current-num tabular-nums">${escapeHtml(curNum)}</span>
          </div>
        </button>
      `;
    })
    .join('');
}

function renderCounterSelectOptions() {
  const selectEl = document.getElementById('counter-select');
  if (!selectEl) return;

  const cfg = getConfig();
  const ui = getUI();
  const desiredId = String(ui.tellerEnteredCounterId || ui.selectedCounterId || cfg.counters[0]?.id || 1);

  selectEl.innerHTML = cfg.counters
    .map((c) => {
      const label = getCounterDisplayLabel(c, cfg);
      const pinNote = c.pin ? ' · Có PIN' : '';
      return `<option value="${c.id}">${escapeHtml(c.name)} — ${escapeHtml(label)} (Nhóm ${escapeHtml(c.group)}${pinNote})</option>`;
    })
    .join('');

  const hasDesired = cfg.counters.some((c) => String(c.id) === desiredId);
  selectEl.value = hasDesired ? desiredId : String(cfg.counters[0]?.id || 1);
  selectEl.disabled = Boolean(ui.counterLocked && !ui.navUnlocked);
}

export function renderTellerView() {
  renderCounterPickerGrid();
  syncTellerScreenVisibility();

  const cfg = getConfig();
  const live = getLive();
  const counterCfg = getActiveEnteredCounterConfig();
  if (!counterCfg) return;

  const counterId = counterCfg.id;
  const groupCode = counterCfg.group;
  const groupObj = getGroupByPrefix(groupCode, cfg);
  const cState = live.counterStates?.[counterId] || {};

  // Số đang phục vụ tại quầy
  const currentNumEl = document.getElementById('teller-current-num');
  const prioPillEl = document.getElementById('teller-priority-pill');
  if (currentNumEl) currentNumEl.textContent = cState.current || '---';
  if (prioPillEl) {
    prioPillEl.style.display = cState.current && cState.isPriority ? 'block' : 'none';
  }

  const pQueue = live.priorityQueues?.[groupCode] || [];
  const nQueue = live.queues?.[groupCode] || [];
  const pCount = pQueue.length;
  const nCount = nQueue.length;

  const queueInfoEl = document.getElementById('teller-queue-info');
  if (queueInfoEl) {
    const grpTitle = groupObj ? groupObj.name : `Nhóm ${groupCode}`;
    queueInfoEl.textContent = `Đang chờ ${grpTitle}: ${pCount + nCount} khách (${pCount} ưu tiên, ${nCount} thường)`;
  }

  // Ô nhập tên Giao dịch viên
  const nameInput = document.getElementById('teller-name-input');
  const savedName = live.tellerNames?.[counterId] || `GDV Quầy ${counterId}`;
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = savedName;
  }

  // Trạng thái mật khẩu của quầy hiện tại
  const pinStatusEl = document.getElementById('teller-pin-status');
  const removePinBtn = document.getElementById('btn-remove-counter-pin');
  const savePinBtn = document.getElementById('btn-save-counter-pin');
  const hasPin = Boolean(counterCfg.pin);

  if (pinStatusEl) {
    pinStatusEl.textContent = hasPin ? 'Đã cài PIN 4 số' : 'Chưa cài mật khẩu';
    pinStatusEl.classList.toggle('protected', hasPin);
  }
  if (removePinBtn) {
    removePinBtn.style.display = hasPin ? 'inline-flex' : 'none';
  }
  if (savePinBtn) {
    savePinBtn.textContent = hasPin ? 'Đổi PIN' : 'Đặt PIN';
  }

  // Bảng tóm tắt hàng chờ toàn sảnh
  const summaryContainer = document.getElementById('teller-queue-summary');
  if (summaryContainer) {
    summaryContainer.innerHTML = cfg.serviceGroups
      .map((g) => {
        const gp = (live.priorityQueues?.[g.prefix] || []).length;
        const gn = (live.queues?.[g.prefix] || []).length;
        const isCurrentGroup = g.prefix === groupCode;
        return `
          <div class="q-stat ${isCurrentGroup ? 'active-group' : ''}">
            <strong class="tabular-nums">${gp + gn}</strong>
            <span>${escapeHtml(g.name)} (${escapeHtml(g.prefix)})</span>
            <div class="sub tabular-nums">Ưu tiên: ${gp}</div>
          </div>
        `;
      })
      .join('');
  }

  // Danh sách các chip số thứ tự đang chờ của nhóm hiện tại
  const waitingListEl = document.getElementById('teller-waiting-list');
  if (waitingListEl) {
    if (pCount === 0 && nCount === 0) {
      waitingListEl.innerHTML = '<span class="waiting-empty">Chưa có khách hàng đang chờ.</span>';
    } else {
      const pChips = pQueue.map((num) => `<span class="waiting-chip priority">ƯU TIÊN · ${escapeHtml(num)}</span>`);
      const nChips = nQueue.map((num) => `<span class="waiting-chip">${escapeHtml(num)}</span>`);
      waitingListEl.innerHTML = [...pChips, ...nChips].join('');
    }
  }

  // Thanh thống kê nhanh trong ngày
  const summary = live.dailySummary || { totalServed: 0, priorityServed: 0, totalServiceSec: 0 };
  const miniTotal = document.getElementById('mini-total-served');
  const miniPrio = document.getElementById('mini-priority-served');
  const miniAvg = document.getElementById('mini-avg-service');

  if (miniTotal) miniTotal.textContent = String(summary.totalServed || 0);
  if (miniPrio) miniPrio.textContent = String(summary.priorityServed || 0);
  if (miniAvg) {
    miniAvg.textContent = summary.totalServed > 0
      ? formatDurationVN((summary.totalServiceSec || 0) / summary.totalServed)
      : '--';
  }

  // Đồng bộ Pop-up gọi số nổi
  const fpCounter = document.getElementById('fp-counter-label');
  const fpName = document.getElementById('fp-teller-name');
  const fpNum = document.getElementById('fp-current-num');
  const fpPrio = document.getElementById('fp-priority-pill');
  const fpWait = document.getElementById('fp-wait-info');

  if (fpCounter) fpCounter.textContent = counterCfg.name;
  if (fpName) fpName.textContent = savedName;
  if (fpNum) fpNum.textContent = cState.current || '---';
  if (fpPrio) fpPrio.style.display = cState.current && cState.isPriority ? 'block' : 'none';
  if (fpWait) fpWait.textContent = `Chờ nhóm ${groupCode}: ${pCount + nCount} khách (${pCount} ưu tiên)`;
}

// ============================================================================
// XỬ LÝ NGHIỆP VỤ: GỌI SỐ, GỌI LẠI, HOÀN TẤT, MẬT KHẨU QUẦY & RESET NGÀY
// ============================================================================

async function handleCallNext() {
  if (isActionRunning) return;
  const counterCfg = getActiveEnteredCounterConfig();
  if (!counterCfg) return;

  isActionRunning = true;
  try {
    const res = await callNextTicket(counterCfg.id);
    if (res.status === 'ok') {
      const tag = res.isPriority ? 'ƯU TIÊN ' : '';
      showToast(`Đã gọi số ${tag}${res.ticket} đến ${counterCfg.name}.`, 'success');
    } else if (res.status === 'empty') {
      showToast(`Hiện không có khách hàng nào đang chờ ở nhóm ${res.groupName}.`, 'warn');
    } else {
      showToast(res.message || 'Không thể gọi số tiếp theo.', 'error');
    }
  } finally {
    isActionRunning = false;
  }
}

async function handleRecall() {
  if (isActionRunning) return;
  const counterCfg = getActiveEnteredCounterConfig();
  if (!counterCfg) return;

  isActionRunning = true;
  try {
    const res = await recallCurrentTicket(counterCfg.id);
    if (res.status === 'ok') {
      showToast(`Đã phát lệnh gọi lại số ${res.ticket} tại ${counterCfg.name}.`, 'info');
    } else if (res.status === 'empty') {
      showToast(res.message, 'warn');
    } else {
      showToast(res.message || 'Không thể gọi lại.', 'error');
    }
  } finally {
    isActionRunning = false;
  }
}

async function handleFinish() {
  if (isActionRunning) return;
  const counterCfg = getActiveEnteredCounterConfig();
  if (!counterCfg) return;

  isActionRunning = true;
  try {
    const res = await finishCurrentTicket(counterCfg.id);
    if (res.status === 'ok') {
      showToast(`Đã hoàn tất giao dịch và đưa ${counterCfg.name} về trạng thái trống.`, 'success');
    } else if (res.status === 'empty') {
      showToast(res.message, 'warn');
    } else {
      showToast(res.message || 'Không thể hoàn tất giao dịch.', 'error');
    }
  } finally {
    isActionRunning = false;
  }
}

async function handleSaveTellerName() {
  const counterCfg = getActiveEnteredCounterConfig();
  const inputEl = document.getElementById('teller-name-input');
  if (!counterCfg || !inputEl) return;

  const saved = await updateTellerName(counterCfg.id, inputEl.value);
  inputEl.value = saved;
  showToast(`Đã cập nhật tên phụ trách ${counterCfg.name}: ${saved}`, 'success');
}

async function handleSaveCounterPin(e) {
  e.preventDefault();
  const counterCfg = getActiveEnteredCounterConfig();
  if (!counterCfg) return;

  const newPinEl = document.getElementById('teller-pin-new');
  const confirmPinEl = document.getElementById('teller-pin-confirm');
  const newPin = (newPinEl?.value || '').trim();
  const confirmPin = (confirmPinEl?.value || '').trim();

  if (!/^[0-9]{4}$/.test(newPin)) {
    showToast('Mật khẩu quầy phải gồm đúng 4 chữ số (0–9).', 'error');
    newPinEl?.focus();
    return;
  }
  if (newPin !== confirmPin) {
    showToast('Mã PIN xác nhận không khớp, vui lòng nhập lại.', 'error');
    confirmPinEl?.focus();
    return;
  }

  const cfg = getConfig();
  const nextCounters = cfg.counters.map((c) =>
    c.id === counterCfg.id ? { ...c, pin: newPin } : { ...c }
  );
  // Giữ phiên hiện tại đã mở khóa để nhân viên không bị đẩy ra ngay sau khi tự đặt PIN
  markCounterUnlockedInSession(counterCfg.id);
  await saveConfig({ counters: nextCounters });

  if (newPinEl) newPinEl.value = '';
  if (confirmPinEl) confirmPinEl.value = '';
  showToast(`Đã cập nhật mật khẩu PIN cho ${counterCfg.name}.`, 'success');
}

async function handleRemoveCounterPin() {
  const counterCfg = getActiveEnteredCounterConfig();
  if (!counterCfg || !counterCfg.pin) return;

  const ok = await showConfirm({
    title: `Xóa mật khẩu ${counterCfg.name}`,
    message: `Gỡ bỏ mã PIN bảo vệ của ${counterCfg.name}? Sau khi xóa, nhân viên có thể vào thẳng ${counterCfg.name} mà không cần nhập mật khẩu.`,
    confirmText: 'Xóa mật khẩu',
    danger: true
  });
  if (!ok) return;

  const cfg = getConfig();
  const nextCounters = cfg.counters.map((c) =>
    c.id === counterCfg.id ? { ...c, pin: '' } : { ...c }
  );
  await saveConfig({ counters: nextCounters });
  showToast(`Đã xóa mật khẩu của ${counterCfg.name}.`, 'info');
}

export async function confirmAndResetDay() {
  const ok = await showConfirm({
    title: 'Xác nhận Reset số thứ tự đầu ngày',
    message:
      'Đưa toàn bộ số thứ tự về 001 và xóa danh sách đang chờ hiện tại? (Cấu hình hệ thống và lịch sử thống kê các ngày vẫn được giữ nguyên)',
    confirmText: 'Reset đầu ngày',
    danger: true
  });
  if (!ok) return;

  const res = await resetDailyQueue();
  if (res.status === 'ok') {
    showToast('Đã reset số thứ tự và làm sạch hàng chờ đầu ngày.', 'success');
  } else {
    showToast(res.message || 'Lỗi khi reset đầu ngày.', 'error');
  }
}

/**
 * Nút Reset đầu ngày tại Tab 3: bắt buộc xác thực mã PIN Quản trị trước khi thực hiện
 */
async function handleProtectedTellerResetDay() {
  const verified = await promptPinModal({
    title: 'Xác thực Quản trị viên',
    subtitle: 'Nhập mã PIN Quản trị (4 chữ số) để thực hiện Reset số thứ tự đầu ngày',
    expectedPin: String(getConfig().pin || '1234'),
    errorMessage: 'Mã PIN Quản trị không chính xác! Không thể thực hiện Reset đầu ngày.'
  });
  if (!verified) return;
  await confirmAndResetDay();
}

// ============================================================================
// POP-UP GỌI SỐ NỔI KÉO THẢ & PHÍM TẮT NHANH BÀN PHÍM
// ============================================================================

function setFloatingPopupVisible(show) {
  const fp = document.getElementById('floating-popup');
  if (!fp) return;
  fp.dataset.userOpened = show ? 'true' : 'false';
  const canShow =
    show &&
    getUI().activeView === 'teller' &&
    getActiveEnteredCounterConfig() !== null;
  if (canShow) {
    fp.classList.add('visible');
    fp.classList.remove('minimized');
  } else {
    fp.classList.remove('visible');
  }
}

function initFloatingPopupDrag() {
  const fp = document.getElementById('floating-popup');
  const handle = document.getElementById('fp-drag-handle');
  if (!fp || !handle) return;

  fp.dataset.userOpened = 'true';

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let origRight = 18;
  let origBottom = 58;

  const startDrag = (clientX, clientY, target) => {
    if (target && target.closest('button')) return;
    dragging = true;
    startX = clientX;
    startY = clientY;
    const rect = fp.getBoundingClientRect();
    origRight = window.innerWidth - rect.right;
    origBottom = window.innerHeight - rect.bottom;
  };

  const moveDrag = (clientX, clientY) => {
    if (!dragging) return;
    const dx = startX - clientX;
    const dy = startY - clientY;
    const maxRight = Math.max(6, window.innerWidth - fp.offsetWidth - 6);
    const maxBottom = Math.max(6, window.innerHeight - fp.offsetHeight - 6);
    fp.style.right = `${Math.max(6, Math.min(maxRight, origRight + dx))}px`;
    fp.style.bottom = `${Math.max(6, Math.min(maxBottom, origBottom + dy))}px`;
  };

  handle.addEventListener('mousedown', (e) => {
    startDrag(e.clientX, e.clientY, e.target);
    if (dragging) e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
  window.addEventListener('mouseup', () => { dragging = false; });

  handle.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t) startDrag(t.clientX, t.clientY, e.target);
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (!dragging) return;
    const t = e.touches[0];
    if (t) moveDrag(t.clientX, t.clientY);
  }, { passive: true });
  window.addEventListener('touchend', () => { dragging = false; });
}

function initTellerKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    if (getUI().activeView !== 'teller') return;
    if (!getActiveEnteredCounterConfig()) return;
    if (document.querySelector('.modal-overlay.open')) return;

    const tag = (e.target?.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) {
      return;
    }

    if (e.key === 'F2') {
      e.preventDefault();
      handleCallNext();
    } else if (e.key === 'F3') {
      e.preventDefault();
      handleRecall();
    } else if (e.key === 'F4') {
      e.preventDefault();
      handleFinish();
    } else if (e.key === 'F8') {
      e.preventDefault();
      const fp = document.getElementById('floating-popup');
      const isVisible = fp?.classList.contains('visible');
      setFloatingPopupVisible(!isVisible);
    }
  });
}

export function initTellerView() {
  initAnalyticsModal();
  initFloatingPopupDrag();
  initTellerKeyboardShortcuts();

  // Chọn quầy từ màn hình chọn quầy
  document.getElementById('teller-counter-grid')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-pick-counter]');
    if (!card) return;
    enterCounterWorkspace(Number(card.dataset.pickCounter));
  });

  // Đổi quầy / Khóa quầy
  document.getElementById('btn-switch-counter')?.addEventListener('click', leaveAndLockCurrentCounter);

  const counterSelect = document.getElementById('counter-select');
  const nameInput = document.getElementById('teller-name-input');
  const saveNameBtn = document.getElementById('save-teller-name-btn');

  // Chuyển quầy qua dropdown cũng đi qua kiểm tra mật khẩu PIN
  counterSelect?.addEventListener('change', () => {
    enterCounterWorkspace(Number(counterSelect.value));
  });

  nameInput?.addEventListener('change', handleSaveTellerName);
  nameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      nameInput.blur();
    }
  });
  saveNameBtn?.addEventListener('click', handleSaveTellerName);

  document.getElementById('btn-call-next')?.addEventListener('click', handleCallNext);
  document.getElementById('btn-recall')?.addEventListener('click', handleRecall);
  document.getElementById('btn-finish')?.addEventListener('click', handleFinish);

  document.getElementById('btn-open-popup')?.addEventListener('click', () => setFloatingPopupVisible(true));
  document.getElementById('btn-open-stats')?.addEventListener('click', openStatsModal);
  document.getElementById('btn-teller-reset-day')?.addEventListener('click', handleProtectedTellerResetDay);

  // Form đặt / đổi / xóa mật khẩu PIN ngay tại màn hình quầy
  document.getElementById('form-counter-pin')?.addEventListener('submit', handleSaveCounterPin);
  document.getElementById('btn-remove-counter-pin')?.addEventListener('click', handleRemoveCounterPin);

  // Nút điều khiển trên Pop-up gọi số nổi
  document.getElementById('fp-btn-call')?.addEventListener('click', handleCallNext);
  document.getElementById('fp-btn-recall')?.addEventListener('click', handleRecall);
  document.getElementById('fp-btn-done')?.addEventListener('click', handleFinish);
  document.getElementById('fp-minimize-btn')?.addEventListener('click', () => {
    document.getElementById('floating-popup')?.classList.toggle('minimized');
  });
  document.getElementById('fp-close-btn')?.addEventListener('click', () => {
    setFloatingPopupVisible(false);
  });

  subscribe('config', () => {
    enforceCounterPinIfConfigChanged();
    renderCounterSelectOptions();
    renderTellerView();
  });
  subscribe('live', renderTellerView);
  subscribe('ui', () => {
    const sel = document.getElementById('counter-select');
    if (sel) sel.disabled = Boolean(getUI().counterLocked && !getUI().navUnlocked);
    syncTellerScreenVisibility();
  });

  renderCounterSelectOptions();
  renderTellerView();
}
