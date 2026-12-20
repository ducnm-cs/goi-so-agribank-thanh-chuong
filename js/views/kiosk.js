// ============================================================================
// TAB 1: PHÂN HỆ KIOSK LẤY SỐ TỰ ĐỘNG
// Nhóm dịch vụ động, tự tắt Ưu tiên sau khi cấp phiếu, chống chạm đúp 800ms & In K80
// ============================================================================

import {
  getConfig,
  getLive,
  subscribe,
  formatCountersHint,
  getTodayKey,
  showToast
} from '../store.js';

import { issueTicket } from '../firebase-sync.js';
import { generateQrSvg } from '../qr-code.js';

const DOUBLE_TAP_LOCK_MS = 800;

let isPriorityMode = false;
let isIssuingLock = false;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setPriorityMode(enabled) {
  isPriorityMode = Boolean(enabled);
  const bar = document.getElementById('priority-bar');
  const sw = document.getElementById('priority-switch');
  const grid = document.getElementById('kiosk-grid');

  if (bar) {
    bar.classList.toggle('active', isPriorityMode);
    bar.setAttribute('aria-pressed', String(isPriorityMode));
  }
  if (sw) {
    sw.textContent = isPriorityMode ? 'Đang BẬT ƯU TIÊN' : 'Đang TẮT';
  }
  if (grid) {
    grid.classList.toggle('priority-mode', isPriorityMode);
  }

  renderKioskCards();
}

/**
 * Render danh sách thẻ dịch vụ động theo config/serviceGroups và số khách chờ từ live/
 */
export function renderKioskCards() {
  const grid = document.getElementById('kiosk-grid');
  if (!grid) return;

  const cfg = getConfig();
  const live = getLive();

  grid.innerHTML = cfg.serviceGroups
    .map((grp) => {
      const pCount = (live.priorityQueues?.[grp.prefix] || []).length;
      const nCount = (live.queues?.[grp.prefix] || []).length;
      const totalWait = pCount + nCount;
      const countersText = formatCountersHint(grp.prefix, cfg).toUpperCase();
      const prefixLabel = isPriorityMode
        ? `ƯU TIÊN U${grp.prefix}`
        : `ĐẦU SỐ ${grp.prefix}`;

      return `
        <div class="kiosk-card ${grp.isVip ? 'vip' : ''}" role="button" tabindex="0" data-group-prefix="${escapeHtml(grp.prefix)}">
          <div class="kiosk-card-meta">
            <span class="kiosk-prefix">${escapeHtml(prefixLabel)}</span>
            <span class="kiosk-counters-tag">${escapeHtml(countersText)}</span>
          </div>
          <div class="kiosk-title">${escapeHtml(grp.name)}</div>
          <div class="kiosk-desc">${escapeHtml(grp.desc || 'Chạm để nhận phiếu số thứ tự phục vụ')}</div>
          <div class="kiosk-wait tabular-nums">
            <span>Đang chờ: <strong>${totalWait}</strong> khách</span>
            <span>Ưu tiên: <strong>${pCount}</strong></span>
          </div>
        </div>
      `;
    })
    .join('');
}

/**
 * Hiển thị thông báo cấp phiếu và chuẩn bị nội dung vùng in nhiệt K80
 */
function presentIssuedTicket({ ticket, ticketToken, branchUid, aheadCount, isPriority, group }) {
  const cfg = getConfig();
  const countersHint = formatCountersHint(group.prefix, cfg);
  const toast = document.getElementById('ticket-toast');

  if (toast) {
    toast.className = `ticket-toast${isPriority ? ' is-priority' : ''}`;
    toast.innerHTML = isPriority
      ? `Đã cấp phiếu <strong>ƯU TIÊN</strong> số <strong class="issued-num-big tabular-nums">${escapeHtml(ticket)}</strong> — ${escapeHtml(group.name)} (${escapeHtml(countersHint)})`
      : `Đã cấp phiếu số <strong class="issued-num-big tabular-nums">${escapeHtml(ticket)}</strong> — ${escapeHtml(group.name)} (${escapeHtml(countersHint)})`;
    toast.style.display = 'block';
  }

  // Đổ dữ liệu vào mẫu in nhiệt khổ K80 (#print-area)
  const pPriority = document.getElementById('p-priority-tag');
  const pService = document.getElementById('p-service');
  const pNumber = document.getElementById('p-number');
  const pCounterHint = document.getElementById('p-counter-hint');
  const pTime = document.getElementById('p-time');
  const pAhead = document.getElementById('p-ahead');

  if (pPriority) pPriority.style.display = isPriority ? 'inline-block' : 'none';
  if (pService) pService.textContent = group.name;
  if (pNumber) pNumber.textContent = ticket;
  if (pCounterHint) pCounterHint.textContent = `Quầy phục vụ: ${countersHint}`;
  if (pTime) pTime.textContent = new Date().toLocaleString('vi-VN');
  if (pAhead) pAhead.textContent = String(aheadCount);

  // Tạo mã QR dẫn thẳng tới trang đánh giá độc lập rate.html kèm mã chi nhánh, mã phiếu & token xác thực 1 lần
  const qrBox = document.getElementById('p-qr-box');
  if (qrBox) {
    try {
      const rateUrl = new URL('./rate.html', window.location.href);
      if (branchUid) rateUrl.searchParams.set('b', branchUid);
      rateUrl.searchParams.set('ticket', ticket);
      rateUrl.searchParams.set('date', getTodayKey());
      rateUrl.searchParams.set('group', group.prefix);
      if (ticketToken) rateUrl.searchParams.set('k', ticketToken);
      const finalUrl = rateUrl.toString();
      qrBox.dataset.rateUrl = finalUrl;
      qrBox.innerHTML = generateQrSvg(finalUrl, 76);
    } catch (err) {
      console.warn('[Kiosk] Không thể tạo mã QR in phiếu:', err);
      qrBox.innerHTML = '';
    }
  }

  // Tự động tắt chế độ Ưu tiên ngay sau khi cấp xong 1 phiếu ưu tiên
  if (isPriority) {
    setPriorityMode(false);
  }

  const autoPrintToggle = document.getElementById('auto-print-toggle');
  if (autoPrintToggle && autoPrintToggle.checked) {
    window.print();
  }
}

async function handleCardTap(groupPrefix, cardEl) {
  // Chống chạm đúp trong vòng 800ms trên màn hình cảm ứng Kiosk
  if (isIssuingLock) return;
  isIssuingLock = true;

  const grid = document.getElementById('kiosk-grid');
  grid?.classList.add('is-busy');
  cardEl?.classList.add('pressing');

  try {
    const priorityRequested = isPriorityMode;
    const result = await issueTicket(groupPrefix, priorityRequested);
    if (result.status === 'ok') {
      presentIssuedTicket(result);
    } else {
      showToast(result.message || 'Không thể cấp số lúc này, vui lòng chạm lại.', 'error');
    }
  } finally {
    setTimeout(() => {
      isIssuingLock = false;
      grid?.classList.remove('is-busy');
      cardEl?.classList.remove('pressing');
    }, DOUBLE_TAP_LOCK_MS);
  }
}

export function initKioskView() {
  const priorityBar = document.getElementById('priority-bar');
  const grid = document.getElementById('kiosk-grid');

  if (priorityBar) {
    priorityBar.addEventListener('click', () => setPriorityMode(!isPriorityMode));
    priorityBar.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setPriorityMode(!isPriorityMode);
      }
    });
  }

  if (grid) {
    grid.addEventListener('click', (e) => {
      const card = e.target.closest('.kiosk-card[data-group-prefix]');
      if (!card) return;
      handleCardTap(card.dataset.groupPrefix, card);
    });

    grid.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const card = e.target.closest('.kiosk-card[data-group-prefix]');
      if (!card) return;
      e.preventDefault();
      handleCardTap(card.dataset.groupPrefix, card);
    });
  }

  subscribe('config', renderKioskCards);
  subscribe('live', renderKioskCards);
  renderKioskCards();
}
