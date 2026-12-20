// ============================================================================
// TAB 2: MÀN HÌNH TV HIỂN THỊ KHU VỰC SẢNH CHỜ
// Lưới quầy co giãn động, Toàn màn hình, nhấp nháy gọi số, lịch sử 5 lượt gần nhất & TTS
// ============================================================================

import {
  getConfig,
  getLive,
  getUI,
  subscribe,
  formatCountersHint,
  getCounterDisplayLabel,
  showToast
} from '../store.js';

import {
  loadAudioPrefs,
  saveAudioPrefs,
  toggleAudioEnabled,
  triggerTestAnnouncement,
  enqueueTicketCallAnnouncement,
  isAudioEnabled
} from '../audio-tts.js';

let lastHandledCallId = null;
let initialSnapshotSeen = false;
let highlightCounterId = null;
let highlightTimer = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Tính số cột tối ưu cho lưới TV dựa trên tổng số quầy
 */
function computeOptimalColumns(counterCount) {
  if (counterCount <= 1) return 1;
  if (counterCount <= 4) return 2;
  if (counterCount <= 9) return 3;
  return 4;
}

/**
 * Tạo dòng chú thích phân bổ quầy động trên thanh tiêu đề TV
 */
function buildGroupLegendText(cfg) {
  const parts = cfg.serviceGroups.map((grp) => {
    const hint = formatCountersHint(grp.prefix, cfg);
    return `${hint}: ${grp.name}`;
  });
  parts.push('Đầu số U: Ưu tiên');
  return parts.join(' | ');
}

function updateAudioButtonUI(enabled) {
  const btn = document.getElementById('audio-toggle-btn');
  if (!btn) return;
  if (enabled) {
    btn.textContent = 'Đang bật giọng đọc';
    btn.classList.remove('off');
  } else {
    btn.textContent = 'Bật giọng đọc';
    btn.classList.add('off');
  }
}

/**
 * Render lưới quầy, banner thông báo và danh sách 5 lượt gọi gần nhất
 */
export function renderTvView() {
  const cfg = getConfig();
  const live = getLive();

  const legendEl = document.getElementById('tv-group-legend');
  if (legendEl) {
    legendEl.textContent = buildGroupLegendText(cfg);
  }

  const grid = document.getElementById('tv-grid');
  if (grid) {
    const cols = computeOptimalColumns(cfg.counters.length);
    grid.dataset.cols = String(cols);

    grid.innerHTML = cfg.counters
      .map((counter) => {
        const cState = live.counterStates?.[counter.id] || {};
        const currentTicket = cState.current || '---';
        const isCalling = highlightCounterId === String(counter.id);
        const label = getCounterDisplayLabel(counter, cfg);
        const showPrioBadge = Boolean(cState.current && cState.isPriority);

        return `
          <div class="tv-card ${counter.isVip ? 'vip-counter' : ''} ${isCalling ? 'calling' : ''}">
            <div class="tv-card-head">
              <div class="tv-card-title-group">
                <div class="tv-counter-name">${escapeHtml(counter.name.toUpperCase())}</div>
                <div class="tv-counter-group">${escapeHtml(label)}</div>
              </div>
              ${showPrioBadge ? '<div class="tv-priority-badge">ƯU TIÊN</div>' : ''}
            </div>
            <div class="tv-card-body">
              <div class="tv-ticket-num tabular-nums">${escapeHtml(currentTicket)}</div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Banner thông báo cỡ lớn
  const banner = document.getElementById('tv-banner');
  if (banner) {
    if (live.lastCall && live.lastCall.ticket) {
      const prioTag = live.lastCall.isPriority ? '[ƯU TIÊN] ' : '';
      const recallTag = live.lastCall.isRecall ? ' (Gọi lại)' : '';
      banner.textContent = `${prioTag}Xin mời Quý khách số ${live.lastCall.ticket} đến Quầy số ${live.lastCall.counter}${recallTag} — ${live.lastCall.time || ''}`;
    } else {
      banner.textContent =
        cfg.branding.tvIdleBanner ||
        `${cfg.branding.bankName} ${cfg.branding.branchName} hân hạnh phục vụ Quý khách!`;
    }
  }

  // Lịch sử 3-5 lượt gọi gần nhất
  const recentContainer = document.getElementById('tv-recent-list');
  if (recentContainer) {
    const recent = Array.isArray(live.recentCalls) && live.recentCalls.length > 0
      ? live.recentCalls.slice(0, 5)
      : (live.lastCall && live.lastCall.ticket ? [live.lastCall] : []);

    if (recent.length === 0) {
      recentContainer.innerHTML =
        '<span class="tv-recent-empty">Chưa có lượt gọi số nào trong phiên hiện tại.</span>';
    } else {
      recentContainer.innerHTML = recent
        .map((item, idx) => {
          const classes = [
            'tv-recent-chip',
            idx === 0 ? 'latest' : '',
            item.isPriority ? 'is-priority' : ''
          ]
            .filter(Boolean)
            .join(' ');

          return `
            <div class="${classes}">
              <span class="tv-recent-ticket">${escapeHtml(item.ticket)}</span>
              <span class="tv-recent-arrow">→</span>
              <span class="tv-recent-counter">Quầy ${escapeHtml(item.counter)}</span>
              ${item.time ? `<span class="tv-recent-time">${escapeHtml(item.time)}</span>` : ''}
            </div>
          `;
        })
        .join('');
    }
  }
}

/**
 * Xử lý khi có lệnh gọi số mới từ bất kỳ Quầy giao dịch nào
 */
function handleIncomingCall() {
  const live = getLive();
  const lastCall = live.lastCall;

  if (!lastCall || !lastCall.id) {
    initialSnapshotSeen = true;
    return;
  }

  if (!initialSnapshotSeen) {
    initialSnapshotSeen = true;
    lastHandledCallId = lastCall.id;
    return;
  }

  if (lastCall.id === lastHandledCallId) return;
  lastHandledCallId = lastCall.id;

  // Kích hoạt hiệu ứng nhấp nháy quầy vừa gọi trong 6.5 giây
  highlightCounterId = String(lastCall.counter);
  clearTimeout(highlightTimer);
  renderTvView();

  highlightTimer = setTimeout(() => {
    highlightCounterId = null;
    renderTvView();
  }, 6500);

  // Phát chuông Ting + giọng đọc khi đang mở màn hình TV và đã bật âm thanh
  const currentView = getUI().activeView;
  const soundOn = isAudioEnabled();
  console.info(
    `[TV] Nhận lệnh gọi số mới: ${lastCall.ticket} → Quầy ${lastCall.counter} (view=${currentView}, audioEnabled=${soundOn})`
  );
  if (currentView === 'tv' && soundOn) {
    enqueueTicketCallAnnouncement(lastCall);
  } else if (currentView === 'tv' && !soundOn) {
    console.info('[TV] Giọng đọc đang TẮT — hãy bấm nút "Bật giọng đọc" trên màn hình TV để phát loa.');
  }
}

/**
 * Điều khiển chế độ Toàn màn hình (Fullscreen API) cho màn hình TV
 */
async function toggleTvFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    showToast('Trình duyệt hiện tại không cho phép chuyển Toàn màn hình tự động.', 'warn');
  }
}

function syncFullscreenUI() {
  const isFs = Boolean(document.fullscreenElement);
  const isTv = getUI().activeView === 'tv';
  document.body.classList.toggle('tv-fullscreen-active', isFs && isTv);

  const fsBtn = document.getElementById('tv-fullscreen-btn');
  if (fsBtn) {
    fsBtn.textContent = isFs ? 'Thoát toàn màn hình' : 'Toàn màn hình';
  }
}

export function initTvView() {
  loadAudioPrefs();

  const voicePackSelect = document.getElementById('voice-pack-select');
  const rateSelect = document.getElementById('speech-rate-select');
  const audioBtn = document.getElementById('audio-toggle-btn');
  const testBtn = document.getElementById('audio-test-btn');
  const fsBtn = document.getElementById('tv-fullscreen-btn');
  const clockEl = document.getElementById('tv-clock');

  voicePackSelect?.addEventListener('change', saveAudioPrefs);
  rateSelect?.addEventListener('change', saveAudioPrefs);

  audioBtn?.addEventListener('click', () => {
    const enabled = toggleAudioEnabled();
    updateAudioButtonUI(enabled);
  });

  testBtn?.addEventListener('click', () => {
    const enabled = triggerTestAnnouncement();
    updateAudioButtonUI(enabled);
  });

  fsBtn?.addEventListener('click', toggleTvFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenUI);

  // Cập nhật đồng hồ thời gian thực trên TV
  const tickClock = () => {
    if (clockEl) clockEl.textContent = new Date().toLocaleTimeString('vi-VN');
  };
  tickClock();
  setInterval(tickClock, 1000);

  subscribe('config', renderTvView);
  subscribe('live', () => {
    handleIncomingCall();
    renderTvView();
  });
  subscribe('ui', syncFullscreenUI);

  renderTvView();
}
