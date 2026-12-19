// ============================================================================
// TRANG ĐÁNH GIÁ DỊCH VỤ ĐỘC LẬP CHO KHÁCH HÀNG (rate.html)
// - Tải cực nhẹ trên di động 4G, dùng Firebase RTDB REST API (0 kết nối WebSocket!)
// - Tự động nhận diện Quầy theo mã phiếu trong mã QR (hoặc cho khách tự chọn)
// - Chống gửi đánh giá trùng cho cùng 1 mã phiếu trong ngày
// - Hoàn toàn tách biệt, không chứa điều hướng sang Kiosk/TV/GDV/Cài đặt
// ============================================================================

import {
  firebaseConfig,
  FIREBASE_ROOT_PATH,
  LOCAL_STORAGE_KEYS,
  isFirebaseConfigValid,
  createDefaultConfig
} from './config.js';

const STAR_LABELS = {
  1: '1 sao — Rất chưa hài lòng',
  2: '2 sao — Chưa hài lòng',
  3: '3 sao — Bình thường',
  4: '4 sao — Hài lòng',
  5: '5 sao — Rất hài lòng'
};

let appConfig = createDefaultConfig();
let tellerNamesMap = {};
let selectedCounterId = null;
let selectedStars = 0;
const selectedTags = new Set();

const params = new URLSearchParams(window.location.search);
const ticketParam = (params.get('ticket') || '').trim().toUpperCase();
const groupParam = (params.get('group') || '').trim().toUpperCase();
const dateParam = (params.get('date') || '').trim();
const ratingDate = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(dateParam) ? dateParam : getTodayKey();
const counterParam = parseInt(params.get('counter') || '', 10);

function getTodayKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val.filter(Boolean);
  if (typeof val === 'object') return Object.values(val).filter(Boolean);
  return [];
}

function readLocalJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJSON(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Bỏ qua lỗi quota
  }
}

// ============================================================================
// GIAO TIẾP FIREBASE RTDB QUA REST API (0 WEBSOCKET) HOẶC LOCALSTORAGE
// ============================================================================

function getFirebaseBaseUrl() {
  return String(firebaseConfig.databaseURL || '').replace(/\/+$/, '');
}

async function fbRestGet(subPath) {
  const url = `${getFirebaseBaseUrl()}/${FIREBASE_ROOT_PATH}/${subPath}.json`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fbRestPut(subPath, data) {
  const url = `${getFirebaseBaseUrl()}/${FIREBASE_ROOT_PATH}/${subPath}.json`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fbRestPost(subPath, data) {
  const url = `${getFirebaseBaseUrl()}/${FIREBASE_ROOT_PATH}/${subPath}.json`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function getTicketRatingKey(ticket) {
  return `ticket_${String(ticket).replace(/[^A-Za-z0-9_-]/g, '')}`;
}

let firebaseRestAvailable = true;

async function loadInitialContext() {
  const useFirebase = isFirebaseConfigValid(firebaseConfig);
  let detectedCounter = Number.isFinite(counterParam) && counterParam > 0 ? counterParam : null;
  let detectedTellerName = '';
  let existingRating = null;
  let loadedFromFirebase = false;

  if (useFirebase) {
    try {
      // Thử truy vấn cấu hình trước để xác nhận kết nối Firebase REST khả dụng
      const remoteCfg = await fbRestGet('config');
      loadedFromFirebase = true;
      firebaseRestAvailable = true;

      const [activeSessions, remoteTellers, dayHistory, ticketRating] = await Promise.all([
        ticketParam ? fbRestGet('live/activeSessions').catch(() => null) : Promise.resolve(null),
        fbRestGet('live/tellerNames').catch(() => null),
        ticketParam ? fbRestGet(`history/${ratingDate}`).catch(() => null) : Promise.resolve(null),
        ticketParam ? fbRestGet(`ratings/${ratingDate}/${getTicketRatingKey(ticketParam)}`).catch(() => null) : Promise.resolve(null)
      ]);

      if (remoteCfg && typeof remoteCfg === 'object') {
        const def = createDefaultConfig();
        appConfig = {
          ...def,
          ...remoteCfg,
          branding: { ...def.branding, ...(remoteCfg.branding || {}) },
          theme: { ...def.theme, ...(remoteCfg.theme || {}) },
          serviceGroups: toArray(remoteCfg.serviceGroups).length ? toArray(remoteCfg.serviceGroups) : def.serviceGroups,
          counters: toArray(remoteCfg.counters).length ? toArray(remoteCfg.counters) : def.counters
        };
      }
      if (remoteTellers && typeof remoteTellers === 'object') {
        tellerNamesMap = remoteTellers;
      }
      if (ticketRating && ticketRating.stars) {
        existingRating = ticketRating;
      }

      // Tự động nhận diện Quầy đã gọi/phục vụ mã phiếu
      if (ticketParam && !detectedCounter) {
        const sessions = toArray(activeSessions);
        const matchActive = sessions.find((s) => String(s?.ticket || '').toUpperCase() === ticketParam);
        if (matchActive && matchActive.counter) {
          detectedCounter = Number(matchActive.counter);
          detectedTellerName = matchActive.tellerName || '';
        } else {
          const histRows = toArray(dayHistory);
          const matchHist = histRows.find((h) => String(h?.ticket || '').toUpperCase() === ticketParam);
          if (matchHist && matchHist.counter) {
            detectedCounter = Number(matchHist.counter);
            detectedTellerName = matchHist.tellerName || '';
          }
        }
      }
    } catch (err) {
      firebaseRestAvailable = false;
      console.warn('[Rate] Không thể kết nối Firebase REST, chuyển sang dữ liệu nội bộ:', err);
    }
  }

  if (!loadedFromFirebase) {
    const localCfg = readLocalJSON(LOCAL_STORAGE_KEYS.CONFIG, null);
    if (localCfg && typeof localCfg === 'object') {
      const def = createDefaultConfig();
      appConfig = {
        ...def,
        ...localCfg,
        branding: { ...def.branding, ...(localCfg.branding || {}) },
        theme: { ...def.theme, ...(localCfg.theme || {}) },
        serviceGroups: toArray(localCfg.serviceGroups).length ? toArray(localCfg.serviceGroups) : def.serviceGroups,
        counters: toArray(localCfg.counters).length ? toArray(localCfg.counters) : def.counters
      };
    }

    const localLive = readLocalJSON(LOCAL_STORAGE_KEYS.LIVE, {});
    tellerNamesMap = localLive.tellerNames || {};

    if (ticketParam) {
      const dayRatings = readLocalJSON(LOCAL_STORAGE_KEYS.RATINGS_PREFIX + ratingDate, {});
      if (dayRatings[getTicketRatingKey(ticketParam)]) {
        existingRating = dayRatings[getTicketRatingKey(ticketParam)];
      }

      if (!detectedCounter) {
        const sessions = toArray(localLive.activeSessions);
        const matchActive = sessions.find((s) => String(s?.ticket || '').toUpperCase() === ticketParam);
        if (matchActive && matchActive.counter) {
          detectedCounter = Number(matchActive.counter);
          detectedTellerName = matchActive.tellerName || '';
        } else {
          const localHist = toArray(readLocalJSON(LOCAL_STORAGE_KEYS.HISTORY_PREFIX + ratingDate, {}));
          const matchHist = localHist.find((h) => String(h?.ticket || '').toUpperCase() === ticketParam);
          if (matchHist && matchHist.counter) {
            detectedCounter = Number(matchHist.counter);
            detectedTellerName = matchHist.tellerName || '';
          }
        }
      }
    }
  }

  return { detectedCounter, detectedTellerName, existingRating };
}

async function saveRatingRecord(record) {
  const useFirebase = isFirebaseConfigValid(firebaseConfig) && firebaseRestAvailable;
  const ratingKey = record.ticket ? getTicketRatingKey(record.ticket) : null;

  if (useFirebase) {
    try {
      if (ratingKey) {
        // Kiểm tra lần cuối chống gửi trùng
        const existing = await fbRestGet(`ratings/${record.date}/${ratingKey}`).catch(() => null);
        if (existing && existing.stars) {
          return { status: 'duplicate', existing };
        }
        await fbRestPut(`ratings/${record.date}/${ratingKey}`, record);
      } else {
        await fbRestPost(`ratings/${record.date}`, record);
      }
      return { status: 'ok', record };
    } catch (err) {
      console.warn('[Rate] Lưu Firebase REST thất bại, chuyển sang lưu nội bộ:', err);
    }
  }

  const storageKey = LOCAL_STORAGE_KEYS.RATINGS_PREFIX + record.date;
  const bucket = readLocalJSON(storageKey, {});
  if (ratingKey && bucket[ratingKey]) {
    return { status: 'duplicate', existing: bucket[ratingKey] };
  }
  const key = ratingKey || `rate_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  bucket[key] = record;
  writeLocalJSON(storageKey, bucket);
  return { status: 'ok', record };
}

// ============================================================================
// HIỂN THỊ GIAO DIỆN & TƯƠNG TÁC DI ĐỘNG
// ============================================================================

function applyBrandingAndTheme() {
  const { branding, theme } = appConfig;
  const rootStyle = document.documentElement.style;
  if (theme.agriRed) rootStyle.setProperty('--agri-red', theme.agriRed);
  if (theme.agriDark) rootStyle.setProperty('--agri-dark', theme.agriDark);
  if (theme.agriGold) rootStyle.setProperty('--agri-gold', theme.agriGold);
  if (theme.priorityBg) rootStyle.setProperty('--priority-bg', theme.priorityBg);
  if (theme.bgLight) rootStyle.setProperty('--bg-light', theme.bgLight);

  const logoEl = document.getElementById('rate-logo-bank');
  const bankEl = document.getElementById('rate-bank-name');
  const branchEl = document.getElementById('rate-branch-name');
  const footerEl = document.getElementById('rate-footer-text');

  if (logoEl && branding.logoBank) logoEl.src = branding.logoBank;
  if (bankEl) bankEl.textContent = branding.bankName || 'AGRIBANK';
  if (branchEl) branchEl.textContent = branding.branchName || '';
  if (footerEl) footerEl.textContent = `${branding.bankName} ${branding.branchName} — Trân trọng cảm ơn Quý khách`;
}

function getGroupLabel(groupCode) {
  const grp = appConfig.serviceGroups.find((g) => g.prefix === groupCode);
  return grp ? grp.name : `Nhóm ${groupCode}`;
}

function renderCounterSection(detectedCounterId, detectedTellerName) {
  const detectedBox = document.getElementById('rate-detected-counter');
  const selectorBox = document.getElementById('rate-counter-selector');
  const changeBtn = document.getElementById('btn-change-counter');
  const grid = document.getElementById('rate-counter-grid');

  const sortedCounters = [...appConfig.counters].sort((a, b) => a.id - b.id);

  // Render danh sách nút chọn quầy (ưu tiên hiển thị nhóm của phiếu nếu có)
  if (grid) {
    const filtered = groupParam
      ? sortedCounters.filter((c) => c.group === groupParam)
      : sortedCounters;
    const displayList = filtered.length > 0 ? filtered : sortedCounters;

    grid.innerHTML = displayList
      .map((c) => {
        const isSel = Number(selectedCounterId) === Number(c.id);
        return `
          <button type="button" class="rate-counter-btn ${isSel ? 'selected' : ''}" data-counter-id="${c.id}">
            <strong>${escapeHtml(c.name)}</strong>
            <span>Nhóm ${escapeHtml(c.group)}</span>
          </button>
        `;
      })
      .join('');
  }

  const matchedCounter = detectedCounterId
    ? sortedCounters.find((c) => Number(c.id) === Number(detectedCounterId))
    : null;

  if (matchedCounter) {
    selectedCounterId = matchedCounter.id;
    const tName = detectedTellerName || tellerNamesMap[matchedCounter.id] || `GDV Quầy ${matchedCounter.id}`;
    const grpLabel = matchedCounter.customLabel || getGroupLabel(matchedCounter.group);

    document.getElementById('detected-counter-name').textContent = matchedCounter.name;
    document.getElementById('detected-counter-meta').textContent = `${grpLabel} · ${tName}`;
    if (detectedBox) detectedBox.style.display = 'block';
    if (selectorBox) selectorBox.style.display = 'none';
    if (changeBtn) changeBtn.style.display = 'inline-block';
  } else {
    if (detectedBox) detectedBox.style.display = 'none';
    if (selectorBox) selectorBox.style.display = 'block';
    if (changeBtn) changeBtn.style.display = 'none';
  }
}

function showDoneScreen({ title, message, record }) {
  document.getElementById('rate-loading').style.display = 'none';
  document.getElementById('rate-form').style.display = 'none';
  const doneCard = document.getElementById('rate-done-card');
  doneCard.style.display = 'block';

  document.getElementById('rate-done-title').textContent = title;
  document.getElementById('rate-done-message').textContent = message;

  const summaryEl = document.getElementById('rate-done-summary');
  if (summaryEl && record) {
    const lines = [
      `<div><strong>Quầy giao dịch:</strong> Quầy ${escapeHtml(record.counter)}${record.tellerName ? ` (${escapeHtml(record.tellerName)})` : ''}</div>`,
      `<div><strong>Mức đánh giá:</strong> ${escapeHtml(STAR_LABELS[record.stars] || `${record.stars} sao`)}</div>`
    ];
    if (record.ticket) {
      lines.unshift(`<div><strong>Mã phiếu:</strong> ${escapeHtml(record.ticket)}</div>`);
    }
    if (record.comment) {
      lines.push(`<div><strong>Nhận xét:</strong> ${escapeHtml(record.comment)}</div>`);
    }
    summaryEl.innerHTML = lines.join('');
  }
}

function showFormError(msg) {
  const errEl = document.getElementById('rate-form-error');
  if (!errEl) return;
  if (!msg) {
    errEl.style.display = 'none';
    errEl.textContent = '';
  } else {
    errEl.style.display = 'block';
    errEl.textContent = msg;
  }
}

function updateStarSelection(starValue) {
  selectedStars = starValue;
  const buttons = document.querySelectorAll('#rate-stars-group .star-btn');
  buttons.forEach((btn) => {
    const val = Number(btn.dataset.star);
    const active = val <= selectedStars;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(val === selectedStars));
  });

  const caption = document.getElementById('rate-star-caption');
  if (caption) {
    caption.textContent = STAR_LABELS[selectedStars] || 'Chạm vào số sao để đánh giá';
    caption.classList.toggle('selected', selectedStars > 0);
  }
  showFormError('');

  if (navigator.vibrate) {
    try { navigator.vibrate(10); } catch {}
  }
}

function bindEvents() {
  // Đổi quầy thủ công khi cần
  document.getElementById('btn-change-counter')?.addEventListener('click', () => {
    document.getElementById('rate-detected-counter').style.display = 'none';
    document.getElementById('rate-counter-selector').style.display = 'block';
    document.getElementById('btn-change-counter').style.display = 'none';
    // Hiển thị tất cả quầy để khách tự chọn nếu cần
    const grid = document.getElementById('rate-counter-grid');
    if (grid) {
      const all = [...appConfig.counters].sort((a, b) => a.id - b.id);
      grid.innerHTML = all
        .map((c) => `
          <button type="button" class="rate-counter-btn ${Number(selectedCounterId) === Number(c.id) ? 'selected' : ''}" data-counter-id="${c.id}">
            <strong>${escapeHtml(c.name)}</strong>
            <span>Nhóm ${escapeHtml(c.group)}</span>
          </button>
        `)
        .join('');
    }
  });

  // Chọn quầy trong lưới
  document.getElementById('rate-counter-grid')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.rate-counter-btn[data-counter-id]');
    if (!btn) return;
    selectedCounterId = Number(btn.dataset.counterId);
    document.querySelectorAll('#rate-counter-grid .rate-counter-btn').forEach((el) => {
      el.classList.toggle('selected', Number(el.dataset.counterId) === selectedCounterId);
    });
    showFormError('');
  });

  // Chọn 1–5 sao
  document.getElementById('rate-stars-group')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.star-btn[data-star]');
    if (!btn) return;
    updateStarSelection(Number(btn.dataset.star));
  });

  // Chọn nhanh thẻ nhận xét gợi ý 1 chạm
  document.getElementById('rate-quick-tags')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.quick-tag-btn[data-tag]');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (selectedTags.has(tag)) {
      selectedTags.delete(tag);
      btn.classList.remove('selected');
    } else {
      selectedTags.add(tag);
      btn.classList.add('selected');
    }
  });

  // Gửi đánh giá
  document.getElementById('rate-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showFormError('');

    if (!selectedCounterId) {
      showFormError('Vui lòng chọn quầy giao dịch Quý khách vừa sử dụng.');
      return;
    }
    if (selectedStars < 1 || selectedStars > 5) {
      showFormError('Vui lòng chạm chọn mức đánh giá từ 1 đến 5 sao.');
      return;
    }

    const submitBtn = document.getElementById('rate-submit-btn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Đang gửi đánh giá...';

    try {
      const freeText = (document.getElementById('rate-comment-input')?.value || '').trim();
      const tagList = Array.from(selectedTags);
      const combinedComment = [tagList.join(', '), freeText].filter(Boolean).join(' — ');

      const counterObj = appConfig.counters.find((c) => Number(c.id) === Number(selectedCounterId));
      const record = {
        date: ratingDate,
        ticket: ticketParam || '',
        counter: Number(selectedCounterId),
        group: counterObj ? counterObj.group : (groupParam || ''),
        tellerName: tellerNamesMap[selectedCounterId] || `GDV Quầy ${selectedCounterId}`,
        stars: selectedStars,
        tags: tagList,
        comment: combinedComment,
        createdAt: Date.now()
      };

      const res = await saveRatingRecord(record);
      if (res.status === 'duplicate') {
        showDoneScreen({
          title: 'Phiếu này đã được đánh giá',
          message: `Phiếu ${ticketParam} đã gửi đánh giá trước đó. Trân trọng cảm ơn Quý khách!`,
          record: res.existing
        });
        return;
      }

      if (navigator.vibrate) {
        try { navigator.vibrate([15, 40, 15]); } catch {}
      }

      showDoneScreen({
        title: 'Cảm ơn Quý khách đã đánh giá!',
        message: 'Ý kiến của Quý khách đã được ghi nhận thành công để nâng cao chất lượng phục vụ.',
        record: res.record
      });
    } catch (err) {
      console.error('[Rate] Lỗi gửi đánh giá:', err);
      showFormError('Không thể gửi đánh giá lúc này do lỗi kết nối. Quý khách vui lòng thử lại.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Gửi đánh giá';
    }
  });
}

async function bootstrapRatePage() {
  const { detectedCounter, detectedTellerName, existingRating } = await loadInitialContext();
  applyBrandingAndTheme();

  if (existingRating) {
    showDoneScreen({
      title: 'Phiếu này đã được đánh giá',
      message: `Phiếu ${ticketParam} đã gửi đánh giá trước đó. Trân trọng cảm ơn Quý khách!`,
      record: existingRating
    });
    return;
  }

  if (ticketParam) {
    const sub = document.getElementById('rate-ticket-subtitle');
    if (sub) {
      sub.textContent = `Phiếu số ${ticketParam} · Ngày ${ratingDate}`;
    }
  }

  renderCounterSection(detectedCounter, detectedTellerName);
  bindEvents();

  document.getElementById('rate-loading').style.display = 'none';
  document.getElementById('rate-form').style.display = 'block';
}

bootstrapRatePage();
