// ============================================================================
// TAB 3: BẢNG ĐIỀU KHIỂN GIAO DỊCH VIÊN & POP-UP GỌI SỐ NỔI
// Chọn quầy động, lưu tên GDV, Gọi tiếp (ưu tiên U), Gọi lại, Hoàn tất, Phím tắt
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
  showConfirm
} from '../store.js';

import {
  callNextTicket,
  recallCurrentTicket,
  finishCurrentTicket,
  updateTellerName,
  resetDailyQueue
} from '../firebase-sync.js';

import {
  openStatsModal,
  initAnalyticsModal
} from '../analytics.js';

let isActionRunning = false;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getSelectedCounterConfig() {
  const cfg = getConfig();
  const sel = document.getElementById('counter-select');
  const currentId = sel?.value ? Number(sel.value) : getUI().selectedCounterId;
  return cfg.counters.find((c) => c.id === currentId) || cfg.counters[0] || null;
}

/**
 * Render danh sách dropdown chọn quầy động theo config/counters
 */
function renderCounterSelectOptions() {
  const selectEl = document.getElementById('counter-select');
  if (!selectEl) return;

  const cfg = getConfig();
  const ui = getUI();
  const desiredId = String(ui.selectedCounterId || cfg.counters[0]?.id || 1);

  selectEl.innerHTML = cfg.counters
    .map((c) => {
      const label = getCounterDisplayLabel(c, cfg);
      return `<option value="${c.id}">${escapeHtml(c.name)} — ${escapeHtml(label)} (Nhóm ${escapeHtml(c.group)})</option>`;
    })
    .join('');

  const hasDesired = cfg.counters.some((c) => String(c.id) === desiredId);
  selectEl.value = hasDesired ? desiredId : String(cfg.counters[0]?.id || 1);

  if (selectEl.value !== String(ui.selectedCounterId)) {
    setUI({ selectedCounterId: Number(selectEl.value) });
  }

  selectEl.disabled = Boolean(ui.counterLocked && !ui.navUnlocked);
}

/**
 * Render toàn bộ dữ liệu trên Tab Giao dịch viên & Pop-up nổi
 */
export function renderTellerView() {
  const cfg = getConfig();
  const live = getLive();
  const counterCfg = getSelectedCounterConfig();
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

  // Ô nhập tên Giao dịch viên (không ghi đè khi GDV đang gõ phím)
  const nameInput = document.getElementById('teller-name-input');
  const savedName = live.tellerNames?.[counterId] || `GDV Quầy ${counterId}`;
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = savedName;
  }

  // Bảng tóm tắt hàng chờ toàn sảnh cho TẤT CẢ các nhóm dịch vụ động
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

  // Danh sách các chip số thứ tự đang chờ của nhóm hiện tại (Ưu tiên đứng đầu)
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

  // Thanh thống kê nhanh trong ngày (đọc từ live.dailySummary siêu nhẹ)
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
// XỬ LÝ NGHIỆP VỤ: GỌI SỐ TIẾP, GỌI LẠI, HOÀN TẤT, LƯU TÊN, RESET NGÀY
// ============================================================================

async function handleCallNext() {
  if (isActionRunning) return;
  const counterCfg = getSelectedCounterConfig();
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
  const counterCfg = getSelectedCounterConfig();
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
  const counterCfg = getSelectedCounterConfig();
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
  const counterCfg = getSelectedCounterConfig();
  const inputEl = document.getElementById('teller-name-input');
  if (!counterCfg || !inputEl) return;

  const saved = await updateTellerName(counterCfg.id, inputEl.value);
  inputEl.value = saved;
  showToast(`Đã cập nhật tên phụ trách ${counterCfg.name}: ${saved}`, 'success');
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

// ============================================================================
// POP-UP GỌI SỐ NỔI KÉO THẢ & PHÍM TẮT NHANH BÀN PHÍM
// ============================================================================

function setFloatingPopupVisible(show) {
  const fp = document.getElementById('floating-popup');
  if (!fp) return;
  fp.dataset.userOpened = show ? 'true' : 'false';
  if (show && getUI().activeView === 'teller') {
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

  // Mặc định mở sẵn Pop-up nổi khi chuyển sang Tab Giao dịch viên
  fp.dataset.userOpened = 'true';

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let origRight = 18;
  let origBottom = 62;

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

  const counterSelect = document.getElementById('counter-select');
  const nameInput = document.getElementById('teller-name-input');
  const saveNameBtn = document.getElementById('save-teller-name-btn');

  counterSelect?.addEventListener('change', () => {
    setUI({ selectedCounterId: Number(counterSelect.value) });
    renderTellerView();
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
  document.getElementById('btn-teller-reset-day')?.addEventListener('click', confirmAndResetDay);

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
    renderCounterSelectOptions();
    renderTellerView();
  });
  subscribe('live', renderTellerView);
  subscribe('ui', () => {
    const sel = document.getElementById('counter-select');
    if (sel) sel.disabled = Boolean(getUI().counterLocked && !getUI().navUnlocked);
    const fp = document.getElementById('floating-popup');
    if (fp && getUI().activeView === 'teller' && fp.dataset.userOpened === 'true') {
      fp.classList.add('visible');
    }
  });

  renderCounterSelectOptions();
  renderTellerView();

  const fp = document.getElementById('floating-popup');
  if (fp && getUI().activeView === 'teller' && fp.dataset.userOpened === 'true') {
    fp.classList.add('visible');
  }
}
