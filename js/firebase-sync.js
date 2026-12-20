// ============================================================================
// ĐỒNG BỘ DỮ LIỆU CHẾ ĐỘ KÉP (DUAL-MODE SYNC ADAPTER)
// 1. Firebase Realtime Database v10 (3 nhánh: config/, live/, history/YYYY-MM-DD/)
// 2. Fallback Nội bộ (localStorage + BroadcastChannel) không lỗi Console khi offline
// ============================================================================

import {
  firebaseConfig,
  FIREBASE_ROOT_PATH,
  LOCAL_STORAGE_KEYS,
  BROADCAST_CHANNEL_NAME,
  isFirebaseConfigValid,
  createDefaultConfig
} from './config.js';

import {
  getConfig,
  getLive,
  setConfig,
  setLive,
  setSyncStatus,
  normalizeConfig,
  normalizeLiveState,
  createDefaultLiveState,
  getGroupByPrefix,
  getTodayKey
} from './store.js';

let fbApi = null;       // Các hàm SDK Firebase Database v10 nạp động từ CDN gstatic
let fbAuthApi = null;   // Các hàm SDK Firebase Auth v10 nạp động từ CDN gstatic
let fbDb = null;        // Đối tượng Firebase Database
let fbAuth = null;      // Đối tượng Firebase Auth
let currentAuthUser = null;
let activeBranchUid = 'local';
let configRef = null;
let publicInfoRef = null;
let liveRef = null;
let historyRootRef = null;
let ratingsRootRef = null;
let unsubConfig = null;
let unsubLive = null;
let authFormBound = false;
let isUsingFirebase = false;
let liveCacheReady = false;
let broadcastChannel = null;

function getBranchBasePath() {
  return `${FIREBASE_ROOT_PATH}/${activeBranchUid}`;
}

export function getActiveBranchUid() {
  return activeBranchUid;
}

export function getCurrentAuthUser() {
  return currentAuthUser;
}

function getTicketKey(ticket) {
  return `ticket_${String(ticket || '').replace(/[^A-Za-z0-9_-]/g, '')}`;
}

/**
 * Sinh mã xác thực ngẫu nhiên 8 ký tự cho từng phiếu (chống spam đánh giá ảo)
 */
function generateTicketToken(length = 8) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = '';
  for (let i = 0; i < length; i += 1) {
    token += alphabet[bytes[i] % alphabet.length];
  }
  return token;
}

/**
 * Trích xuất dữ liệu công khai an toàn cho trang rate.html (tuyệt đối KHÔNG chứa mã PIN)
 */
function buildPublicInfoPayload(cfg) {
  return {
    branding: {
      bankName: cfg.branding?.bankName || 'AGRIBANK',
      branchName: cfg.branding?.branchName || '',
      logoBank: cfg.branding?.logoBank || ''
    },
    theme: { ...(cfg.theme || {}) },
    serviceGroups: (cfg.serviceGroups || []).map((g) => ({
      prefix: g.prefix,
      name: g.name,
      isVip: Boolean(g.isVip)
    })),
    counters: (cfg.counters || []).map((c) => ({
      id: c.id,
      name: c.name,
      group: c.group,
      customLabel: c.customLabel || '',
      isVip: Boolean(c.isVip)
    }))
  };
}

async function syncPublicInfo(cfg) {
  const payload = buildPublicInfoPayload(cfg);
  if (isUsingFirebase && fbApi && publicInfoRef) {
    try {
      await fbApi.set(publicInfoRef, payload);
    } catch (err) {
      console.warn('[Firebase] Không thể đồng bộ nhánh publicInfo:', err);
    }
    return;
  }
  writeLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_INFO, payload);
}

function showAuthGate(mode = 'loading', errorText = '') {
  const gate = document.getElementById('auth-gate');
  const loadingEl = document.getElementById('auth-gate-loading');
  const formEl = document.getElementById('auth-login-form');
  const errEl = document.getElementById('auth-error-msg');
  if (!gate) return;

  gate.classList.add('open');
  if (loadingEl) loadingEl.style.display = mode === 'loading' ? 'block' : 'none';
  if (formEl) formEl.style.display = mode === 'form' ? 'flex' : 'none';
  if (errEl) {
    errEl.textContent = errorText;
    errEl.style.display = errorText ? 'block' : 'none';
  }
}

function hideAuthGate() {
  document.getElementById('auth-gate')?.classList.remove('open');
}

function detachFirebaseBranchListeners() {
  if (typeof unsubConfig === 'function') {
    try { unsubConfig(); } catch {}
    unsubConfig = null;
  }
  if (typeof unsubLive === 'function') {
    try { unsubLive(); } catch {}
    unsubLive = null;
  }
  configRef = null;
  publicInfoRef = null;
  liveRef = null;
  historyRootRef = null;
  ratingsRootRef = null;
  liveCacheReady = false;
}

function translateAuthError(code) {
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email hoặc mật khẩu chi nhánh không chính xác.';
    case 'auth/invalid-email':
      return 'Định dạng địa chỉ Email không hợp lệ.';
    case 'auth/too-many-requests':
      return 'Thử đăng nhập quá nhiều lần. Vui lòng chờ ít phút rồi thử lại.';
    case 'auth/network-request-failed':
      return 'Lỗi kết nối mạng đến máy chủ Firebase.';
    default:
      return 'Không thể đăng nhập lúc này. Vui lòng kiểm tra tài khoản hoặc kết nối mạng.';
  }
}

function bindAuthLoginForm() {
  if (authFormBound) return;
  const form = document.getElementById('auth-login-form');
  if (!form) return;
  authFormBound = true;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const emailInput = document.getElementById('auth-email-input');
    const passInput = document.getElementById('auth-password-input');
    const submitBtn = document.getElementById('auth-submit-btn');

    const email = (emailInput?.value || '').trim();
    const password = passInput?.value || '';
    if (!email || !password || !fbAuth || !fbAuthApi) return;

    showAuthGate('form', '');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang xác thực...';
    }

    try {
      await fbAuthApi.signInWithEmailAndPassword(fbAuth, email, password);
      if (passInput) passInput.value = '';
    } catch (err) {
      showAuthGate('form', translateAuthError(err?.code));
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Đăng nhập hệ thống';
      }
    }
  });
}

export async function signOutBranchAccount() {
  if (fbAuth && fbAuthApi) {
    await fbAuthApi.signOut(fbAuth);
  }
}

// ============================================================================
// TẦNG LƯU TRỮ NỘI BỘ (LOCALSTORAGE + BROADCASTCHANNEL)
// ============================================================================

function readLocalJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocalJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('[LocalSync] Không thể ghi localStorage:', err);
  }
}

function loadLocalConfig() {
  const saved = readLocalJSON(LOCAL_STORAGE_KEYS.CONFIG, null);
  return saved ? normalizeConfig(saved) : createDefaultConfig();
}

function loadLocalLive(cfg = getConfig()) {
  const saved = readLocalJSON(LOCAL_STORAGE_KEYS.LIVE, null);
  return saved ? normalizeLiveState(saved, cfg) : createDefaultLiveState(cfg);
}

function notifyBroadcast(branch, extra = {}) {
  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage({ branch, ts: Date.now(), ...extra });
    } catch {
      // Bỏ qua nếu kênh đã đóng
    }
  }
}

function initLocalFallback(fallbackError = null) {
  isUsingFirebase = false;
  liveCacheReady = true;
  activeBranchUid = 'local';
  currentAuthUser = null;
  hideAuthGate();

  const cfg = loadLocalConfig();
  writeLocalJSON(LOCAL_STORAGE_KEYS.CONFIG, cfg);
  writeLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_INFO, buildPublicInfoPayload(cfg));
  setConfig(cfg);

  const live = loadLocalLive(cfg);
  writeLocalJSON(LOCAL_STORAGE_KEYS.LIVE, live);
  setLive(live);

  if (typeof BroadcastChannel !== 'undefined' && !broadcastChannel) {
    broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    broadcastChannel.onmessage = (event) => {
      const branch = event.data?.branch;
      if (branch === 'config') {
        setConfig(loadLocalConfig());
      } else if (branch === 'live') {
        setLive(loadLocalLive(getConfig()));
      }
    };
  }

  window.addEventListener('storage', (e) => {
    if (e.key === LOCAL_STORAGE_KEYS.CONFIG) {
      setConfig(loadLocalConfig());
    } else if (e.key === LOCAL_STORAGE_KEYS.LIVE) {
      setLive(loadLocalLive(getConfig()));
    }
  });

  setSyncStatus({
    mode: 'local',
    connected: true,
    databaseURL: '',
    projectId: '',
    authEmail: '',
    branchUid: 'local',
    error: fallbackError
  });
}

function attachBranchDatabaseListeners(branchUid, userEmail = '') {
  detachFirebaseBranchListeners();
  activeBranchUid = branchUid;

  const base = getBranchBasePath();
  configRef = fbApi.ref(fbDb, `${base}/config`);
  publicInfoRef = fbApi.ref(fbDb, `${base}/publicInfo`);
  liveRef = fbApi.ref(fbDb, `${base}/live`);
  historyRootRef = fbApi.ref(fbDb, `${base}/history`);
  ratingsRootRef = fbApi.ref(fbDb, `${base}/ratings`);

  setSyncStatus({
    mode: 'firebase',
    databaseURL: firebaseConfig.databaseURL,
    projectId: firebaseConfig.projectId || '',
    authEmail: userEmail,
    branchUid,
    error: null
  });

  // Lắng nghe riêng nhánh config/ của chi nhánh đang đăng nhập
  unsubConfig = fbApi.onValue(configRef, async (snap) => {
    const val = snap.val();
    if (val === null) {
      const defaultCfg = createDefaultConfig();
      setConfig(defaultCfg);
      try {
        await fbApi.set(configRef, defaultCfg);
        await syncPublicInfo(defaultCfg);
      } catch (err) {
        console.warn('[Firebase] Không thể khởi tạo nhánh config mặc định:', err);
      }
    } else {
      const normalized = setConfig(val);
      syncPublicInfo(normalized || getConfig());
    }
  });

  // Lắng nghe riêng nhánh live/ (tuyệt đối không tải kèm history/)
  unsubLive = fbApi.onValue(liveRef, async (snap) => {
    liveCacheReady = true;
    const val = snap.val();
    if (val === null) {
      const defaultLive = createDefaultLiveState(getConfig());
      setLive(defaultLive);
      try {
        await fbApi.set(liveRef, defaultLive);
      } catch (err) {
        console.warn('[Firebase] Không thể khởi tạo nhánh live mặc định:', err);
      }
    } else {
      setLive(val);
    }
  });
}

// ============================================================================
// KHỞI TẠO KẾT NỐI (TỰ ĐỘNG CHỌN FIREBASE AUTH + RTDB HOẶC NỘI BỘ)
// ============================================================================

export async function initSync() {
  if (!isFirebaseConfigValid(firebaseConfig)) {
    initLocalFallback(null);
    return;
  }

  showAuthGate('loading');

  try {
    // Nạp Firebase SDK v10+ (App, Auth, Realtime Database) từ CDN chính thức của Google
    const [appMod, dbMod, authMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js'),
      import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js')
    ]);

    const app = appMod.initializeApp(firebaseConfig);
    fbDb = dbMod.getDatabase(app);
    fbAuth = authMod.getAuth(app);
    fbApi = dbMod;
    fbAuthApi = authMod;
    isUsingFirebase = true;

    bindAuthLoginForm();

    // Theo dõi trạng thái kết nối thời gian thực (.info/connected)
    const connectedRef = dbMod.ref(fbDb, '.info/connected');
    dbMod.onValue(connectedRef, (snap) => {
      setSyncStatus({
        mode: 'firebase',
        connected: Boolean(snap.val()) && Boolean(currentAuthUser)
      });
    });

    // Bắt buộc xác thực tài khoản nội bộ chi nhánh trước khi mở dữ liệu Kiosk / TV / GDV
    await new Promise((resolve) => {
      let firstEventHandled = false;
      authMod.onAuthStateChanged(fbAuth, (user) => {
        currentAuthUser = user || null;
        if (user) {
          hideAuthGate();
          attachBranchDatabaseListeners(user.uid, user.email || '');
        } else {
          detachFirebaseBranchListeners();
          activeBranchUid = '';
          setSyncStatus({
            mode: 'firebase',
            connected: false,
            authEmail: '',
            branchUid: ''
          });
          showAuthGate('form', '');
        }
        if (!firstEventHandled) {
          firstEventHandled = true;
          resolve();
        }
      });
    });
  } catch (err) {
    console.warn('[Firebase] Không thể nạp SDK hoặc kết nối Firebase, chuyển sang chế độ Nội bộ:', err);
    initLocalFallback(err?.message || 'Không thể kết nối Firebase CDN');
  }
}

/**
 * Bộ bọc chạy transaction an toàn trên nhánh live/ (cả Firebase và Nội bộ)
 */
async function executeLiveTransaction(mutateFn) {
  if (isUsingFirebase && fbApi && liveRef) {
    try {
      const result = await fbApi.runTransaction(
        liveRef,
        (currentRaw) => mutateFn(currentRaw),
        { applyLocally: false }
      );
      return { error: null, committed: Boolean(result.committed), snapshot: result.snapshot };
    } catch (error) {
      console.error('[Firebase Transaction Error]', error);
      return { error, committed: false, snapshot: null };
    }
  }

  // Chế độ Nội bộ
  try {
    const currentLocal = loadLocalLive(getConfig());
    const nextState = mutateFn(currentLocal);
    if (nextState === undefined) {
      return { error: null, committed: false, snapshot: null };
    }
    const normalized = normalizeLiveState(nextState, getConfig());
    writeLocalJSON(LOCAL_STORAGE_KEYS.LIVE, normalized);
    setLive(normalized);
    notifyBroadcast('live');
    return { error: null, committed: true, snapshot: normalized };
  } catch (error) {
    return { error, committed: false, snapshot: null };
  }
}

// ============================================================================
// GHI LỊCH SỬ GIAO DỊCH TÁCH BIỆT VÀO NHÁNH history/YYYY-MM-DD/ BẰNG push()
// ============================================================================

function buildHistoryRecord(session, finishedAt) {
  const cfg = getConfig();
  const issuedAt = Number(session.issuedAt) || Number(session.calledAt) || finishedAt;
  const calledAt = Number(session.calledAt) || finishedAt;
  const waitSec = Math.max(0, Math.round((calledAt - issuedAt) / 1000));
  const serviceSec = Math.max(1, Math.round((finishedAt - calledAt) / 1000));
  const grp = getGroupByPrefix(session.group, cfg);

  return {
    date: getTodayKey(calledAt),
    ticket: String(session.ticket),
    group: String(session.group),
    groupName: session.groupName || (grp ? grp.name : String(session.group)),
    isPriority: Boolean(session.isPriority),
    counter: Number(session.counter),
    tellerName: String(session.tellerName || `GDV Quầy ${session.counter}`),
    issuedAt,
    calledAt,
    finishedAt,
    waitSec,
    serviceSec,
    recallCount: Number(session.recallCount) || 0
  };
}

async function pushSessionToHistory(session, finishedAt = Date.now()) {
  if (!session || !session.ticket) return null;
  const record = buildHistoryRecord(session, finishedAt);
  const dateKey = record.date;

  if (isUsingFirebase && fbApi && fbDb && activeBranchUid) {
    try {
      const dayRef = fbApi.ref(fbDb, `${getBranchBasePath()}/history/${dateKey}`);
      await fbApi.push(dayRef, record);
    } catch (err) {
      console.error('[Firebase History Push Error]', err);
    }
  } else {
    const storageKey = LOCAL_STORAGE_KEYS.HISTORY_PREFIX + dateKey;
    const existing = readLocalJSON(storageKey, {});
    const newId = `rec_${finishedAt}_${Math.random().toString(36).slice(2, 8)}`;
    existing[newId] = record;
    writeLocalJSON(storageKey, existing);
    notifyBroadcast('history', { dateKey });
  }
  return record;
}

function incrementDailySummary(state, session, finishedAt) {
  const today = getTodayKey(finishedAt);
  if (!state.dailySummary || state.dailySummary.date !== today) {
    state.dailySummary = {
      date: today,
      totalServed: 0,
      priorityServed: 0,
      totalServiceSec: 0
    };
  }
  const calledAt = Number(session.calledAt) || finishedAt;
  const serviceSec = Math.max(1, Math.round((finishedAt - calledAt) / 1000));
  state.dailySummary.totalServed += 1;
  if (session.isPriority) state.dailySummary.priorityServed += 1;
  state.dailySummary.totalServiceSec += serviceSec;
}

// ============================================================================
// CÁC NGHIỆP VỤ GHI DỮ LIỆU CHÍNH (CONFIG, KIOSK, TELLER, HISTORY)
// ============================================================================

/**
 * Ghi cập nhật cấu hình vào nhánh config/ (chỉ ghi nhánh config/)
 */
export async function saveConfig(nextConfigPartial) {
  const merged = normalizeConfig({
    ...getConfig(),
    ...nextConfigPartial
  });

  if (isUsingFirebase && fbApi && configRef) {
    await fbApi.set(configRef, merged);
    await syncPublicInfo(merged);
    setConfig(merged);
    return merged;
  }

  writeLocalJSON(LOCAL_STORAGE_KEYS.CONFIG, merged);
  writeLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_INFO, buildPublicInfoPayload(merged));
  setConfig(merged);
  notifyBroadcast('config');
  return merged;
}

/**
 * Cấp phiếu số thứ tự mới tại Kiosk bằng transaction() an toàn trên nhánh live/
 */
export async function issueTicket(groupPrefix, isPriority = false) {
  const cfg = getConfig();
  const grp = getGroupByPrefix(groupPrefix, cfg);
  if (!grp) {
    return { status: 'error', message: 'Nhóm dịch vụ không tồn tại.' };
  }

  let issuedNum = '';
  let aheadCount = 0;

  const mutate = (raw) => {
    // BẮT BUỘC reset biến trạng thái ở đầu mỗi lần callback chạy (phòng transaction retry)
    issuedNum = '';
    aheadCount = 0;

    const state = normalizeLiveState(raw, cfg);
    state.queues[groupPrefix] = state.queues[groupPrefix] || [];
    state.priorityQueues[groupPrefix] = state.priorityQueues[groupPrefix] || [];
    state.lastSeq[groupPrefix] = Number(state.lastSeq[groupPrefix]) || 0;
    state.lastPrioritySeq[groupPrefix] = Number(state.lastPrioritySeq[groupPrefix]) || 0;

    if (isPriority) {
      state.lastPrioritySeq[groupPrefix] += 1;
      issuedNum = `U${groupPrefix}${String(state.lastPrioritySeq[groupPrefix]).padStart(3, '0')}`;
      aheadCount = state.priorityQueues[groupPrefix].length;
      state.priorityQueues[groupPrefix].push(issuedNum);
    } else {
      state.lastSeq[groupPrefix] += 1;
      issuedNum = `${groupPrefix}${String(state.lastSeq[groupPrefix]).padStart(3, '0')}`;
      aheadCount = state.priorityQueues[groupPrefix].length + state.queues[groupPrefix].length;
      state.queues[groupPrefix].push(issuedNum);
    }

    state.ticketMeta = state.ticketMeta || {};
    state.ticketMeta[issuedNum] = {
      ticket: issuedNum,
      group: groupPrefix,
      isPriority: Boolean(isPriority),
      issuedAt: Date.now()
    };

    return state;
  };

  const { error, committed } = await executeLiveTransaction(mutate);
  if (error || !committed || !issuedNum) {
    return { status: 'error', message: 'Lỗi kết nối máy chủ, vui lòng chạm lấy số lại!' };
  }

  // Sinh mã xác thực bí mật dùng 1 lần cho mã QR đánh giá + ghi thông tin phiếu công khai (không kèm token)
  const dateKey = getTodayKey();
  const ticketKey = getTicketKey(issuedNum);
  const ticketToken = generateTicketToken(8);
  const createdAt = Date.now();

  const validRecord = {
    token: ticketToken,
    ticket: issuedNum,
    group: groupPrefix,
    date: dateKey,
    createdAt
  };
  const publicRecord = {
    ticket: issuedNum,
    group: groupPrefix,
    date: dateKey,
    counter: 0,
    tellerName: ''
  };

  if (isUsingFirebase && fbApi && fbDb && activeBranchUid) {
    try {
      const validRef = fbApi.ref(fbDb, `${getBranchBasePath()}/validTickets/${dateKey}/${ticketKey}`);
      const pubRef = fbApi.ref(fbDb, `${getBranchBasePath()}/publicTickets/${dateKey}/${ticketKey}`);
      await Promise.all([
        fbApi.set(validRef, validRecord),
        fbApi.set(pubRef, publicRecord)
      ]);
    } catch (err) {
      console.warn('[Firebase] Không thể lưu mã xác thực QR phiếu:', err);
    }
  } else {
    const validBucket = readLocalJSON(LOCAL_STORAGE_KEYS.VALID_TICKETS_PREFIX + dateKey, {});
    validBucket[ticketKey] = validRecord;
    writeLocalJSON(LOCAL_STORAGE_KEYS.VALID_TICKETS_PREFIX + dateKey, validBucket);

    const pubBucket = readLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_TICKETS_PREFIX + dateKey, {});
    pubBucket[ticketKey] = publicRecord;
    writeLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_TICKETS_PREFIX + dateKey, pubBucket);
  }

  return {
    status: 'ok',
    ticket: issuedNum,
    ticketToken,
    branchUid: activeBranchUid,
    aheadCount,
    isPriority: Boolean(isPriority),
    group: grp
  };
}

/**
 * Gọi số tiếp theo tại Quầy giao dịch bằng transaction() an toàn
 * Sửa triệt để lỗi báo rỗng nhầm: reset isEmpty = false ở đầu mutate & kiểm tra (!committed && isEmpty)
 */
export async function callNextTicket(counterId) {
  const cfg = getConfig();
  const counterCfg = cfg.counters.find((c) => String(c.id) === String(counterId));
  if (!counterCfg) {
    return { status: 'error', message: 'Không tìm thấy cấu hình quầy đã chọn.' };
  }

  const groupPrefix = counterCfg.group;
  const grp = getGroupByPrefix(groupPrefix, cfg);
  let isEmpty = false;
  let completedSession = null;
  let calledTicket = null;
  let calledPriority = false;

  const mutate = (raw) => {
    // BẮT BUỘC reset toàn bộ cờ ở đầu mỗi lần callback mutate được gọi
    isEmpty = false;
    completedSession = null;
    calledTicket = null;
    calledPriority = false;

    const state = normalizeLiveState(raw, cfg);
    const pQueue = state.priorityQueues[groupPrefix] || [];
    const nQueue = state.queues[groupPrefix] || [];

    if (pQueue.length > 0) {
      calledTicket = pQueue.shift();
      calledPriority = true;
    } else if (nQueue.length > 0) {
      calledTicket = nQueue.shift();
      calledPriority = false;
    } else {
      isEmpty = true;
      return undefined; // Hủy transaction khi hàng chờ thực sự rỗng
    }

    state.priorityQueues[groupPrefix] = pQueue;
    state.queues[groupPrefix] = nQueue;

    const nowTs = Date.now();
    state.activeSessions = state.activeSessions || {};

    // Nếu quầy đang có khách trước chưa bấm Hoàn tất, trích phiên cũ để ghi lịch sử sau khi commit
    const prevSession = state.activeSessions[counterId];
    if (prevSession && prevSession.ticket) {
      completedSession = { ...prevSession };
      incrementDailySummary(state, completedSession, nowTs);
    }

    const meta = (state.ticketMeta && state.ticketMeta[calledTicket]) || {};
    const tellerName = (state.tellerNames && state.tellerNames[counterId]) || `GDV Quầy ${counterId}`;

    state.activeSessions[counterId] = {
      ticket: calledTicket,
      group: groupPrefix,
      groupName: grp ? grp.name : groupPrefix,
      isPriority: calledPriority,
      counter: Number(counterId),
      tellerName,
      issuedAt: meta.issuedAt || nowTs,
      calledAt: nowTs,
      recallCount: 0
    };

    if (state.ticketMeta && state.ticketMeta[calledTicket]) {
      delete state.ticketMeta[calledTicket];
    }

    state.counterStates[counterId] = {
      current: calledTicket,
      isPriority: calledPriority,
      updatedAt: nowTs
    };

    const callEntry = {
      id: `${nowTs}-${Math.random().toString(36).slice(2, 7)}`,
      ticket: calledTicket,
      group: groupPrefix,
      isPriority: calledPriority,
      counter: Number(counterId),
      isRecall: false,
      time: new Date(nowTs).toLocaleTimeString('vi-VN')
    };

    state.lastCall = callEntry;
    state.recentCalls = [callEntry, ...(state.recentCalls || [])].slice(0, 5);

    return state;
  };

  const { error, committed } = await executeLiveTransaction(mutate);

  if (error) {
    return { status: 'error', message: 'Lỗi kết nối mạng khi gọi số, vui lòng thử lại!' };
  }

  if (!committed && isEmpty) {
    return {
      status: 'empty',
      groupName: grp ? grp.name : `Nhóm ${groupPrefix}`
    };
  }

  if (!committed || !calledTicket) {
    return { status: 'error', message: 'Không thể chốt lượt gọi do xung đột đồng thời, vui lòng bấm lại!' };
  }

  // Đẩy bản ghi phiên trước (nếu có) vào history/YYYY-MM-DD/ bằng push() sau khi đã commit
  if (completedSession) {
    await pushSessionToHistory(completedSession, Date.now());
  }

  // Cập nhật thông tin Quầy phục vụ lên publicTickets để trang rate.html tự nhận diện Quầy (không cần đọc live/)
  const dateKey = getTodayKey();
  const ticketKey = getTicketKey(calledTicket);
  const liveNow = getLive();
  const tellerName = (liveNow.tellerNames && liveNow.tellerNames[counterId]) || `GDV Quầy ${counterId}`;
  const pubTicketPayload = {
    ticket: calledTicket,
    group: groupPrefix,
    date: dateKey,
    counter: Number(counterId),
    tellerName
  };

  if (isUsingFirebase && fbApi && fbDb && activeBranchUid) {
    try {
      const pubRef = fbApi.ref(fbDb, `${getBranchBasePath()}/publicTickets/${dateKey}/${ticketKey}`);
      await fbApi.set(pubRef, pubTicketPayload);
    } catch (err) {
      console.warn('[Firebase] Không thể cập nhật publicTickets:', err);
    }
  } else {
    const pubBucket = readLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_TICKETS_PREFIX + dateKey, {});
    pubBucket[ticketKey] = pubTicketPayload;
    writeLocalJSON(LOCAL_STORAGE_KEYS.PUBLIC_TICKETS_PREFIX + dateKey, pubBucket);
  }

  return {
    status: 'ok',
    ticket: calledTicket,
    isPriority: calledPriority,
    counter: Number(counterId)
  };
}

/**
 * Gọi lại số đang phục vụ tại quầy hiện tại
 */
export async function recallCurrentTicket(counterId) {
  const cfg = getConfig();
  const live = getLive();
  const cState = live.counterStates?.[counterId];

  if (!cState || !cState.current) {
    return { status: 'empty', message: 'Quầy hiện chưa có số nào đang phục vụ để gọi lại.' };
  }

  let recalledTicket = null;

  const mutate = (raw) => {
    recalledTicket = null;
    const state = normalizeLiveState(raw, cfg);
    const cur = state.counterStates?.[counterId];
    if (!cur || !cur.current) {
      return undefined;
    }

    recalledTicket = cur.current;
    const nowTs = Date.now();
    if (state.activeSessions && state.activeSessions[counterId]) {
      state.activeSessions[counterId].recallCount =
        (Number(state.activeSessions[counterId].recallCount) || 0) + 1;
    }

    const counterObj = cfg.counters.find((c) => String(c.id) === String(counterId));
    const callEntry = {
      id: `${nowTs}-${Math.random().toString(36).slice(2, 7)}`,
      ticket: cur.current,
      group: counterObj ? counterObj.group : '',
      isPriority: Boolean(cur.isPriority),
      counter: Number(counterId),
      isRecall: true,
      time: new Date(nowTs).toLocaleTimeString('vi-VN')
    };

    state.lastCall = callEntry;
    state.recentCalls = [
      callEntry,
      ...(state.recentCalls || []).filter(
        (item) => !(item.ticket === callEntry.ticket && String(item.counter) === String(counterId))
      )
    ].slice(0, 5);

    return state;
  };

  const { error, committed } = await executeLiveTransaction(mutate);
  if (error || !committed || !recalledTicket) {
    return { status: 'error', message: 'Không thể gọi lại lúc này, vui lòng kiểm tra lại quầy.' };
  }

  return { status: 'ok', ticket: recalledTicket };
}

/**
 * Hoàn tất lượt phục vụ hiện tại và đẩy vào history/YYYY-MM-DD/ bằng push()
 */
export async function finishCurrentTicket(counterId) {
  const cfg = getConfig();
  let completedSession = null;
  let hadTicket = false;

  const mutate = (raw) => {
    completedSession = null;
    hadTicket = false;

    const state = normalizeLiveState(raw, cfg);
    const cur = state.counterStates?.[counterId];
    const active = state.activeSessions?.[counterId];

    if ((!cur || !cur.current) && (!active || !active.ticket)) {
      return undefined;
    }

    hadTicket = true;
    const nowTs = Date.now();
    if (active && active.ticket) {
      completedSession = { ...active };
      incrementDailySummary(state, completedSession, nowTs);
      delete state.activeSessions[counterId];
    } else if (cur && cur.current) {
      const counterObj = cfg.counters.find((c) => String(c.id) === String(counterId));
      completedSession = {
        ticket: cur.current,
        group: counterObj ? counterObj.group : cfg.serviceGroups[0]?.prefix || 'A',
        isPriority: Boolean(cur.isPriority),
        counter: Number(counterId),
        tellerName: state.tellerNames?.[counterId] || `GDV Quầy ${counterId}`,
        issuedAt: cur.updatedAt || nowTs,
        calledAt: cur.updatedAt || nowTs,
        recallCount: 0
      };
      incrementDailySummary(state, completedSession, nowTs);
    }

    state.counterStates[counterId] = {
      current: null,
      isPriority: false,
      updatedAt: nowTs
    };

    return state;
  };

  const { error, committed } = await executeLiveTransaction(mutate);
  if (error) {
    return { status: 'error', message: 'Lỗi kết nối mạng khi hoàn tất giao dịch.' };
  }
  if (!committed && !hadTicket) {
    return { status: 'empty', message: 'Quầy hiện đang trống, chưa có giao dịch cần hoàn tất.' };
  }
  if (!committed) {
    return { status: 'error', message: 'Không thể cập nhật trạng thái quầy, vui lòng thử lại.' };
  }

  const finishedAt = Date.now();
  if (completedSession) {
    await pushSessionToHistory(completedSession, finishedAt);
  }

  return { status: 'ok' };
}

/**
 * Lưu họ tên Giao dịch viên phụ trách quầy vào nhánh live/tellerNames
 */
export async function updateTellerName(counterId, rawName) {
  const cfg = getConfig();
  const cleanName = String(rawName || '').trim() || `GDV Quầy ${counterId}`;

  if (isUsingFirebase && fbApi && fbDb && liveCacheReady && activeBranchUid) {
    const nameRef = fbApi.ref(fbDb, `${getBranchBasePath()}/live/tellerNames/${counterId}`);
    await fbApi.set(nameRef, cleanName);
    return cleanName;
  }

  await executeLiveTransaction((raw) => {
    const state = normalizeLiveState(raw, cfg);
    state.tellerNames = state.tellerNames || {};
    state.tellerNames[counterId] = cleanName;
    return state;
  });
  return cleanName;
}

/**
 * Reset số thứ tự đầu ngày (đưa bộ đếm & hàng chờ về 0, giữ nguyên tellerNames, config/ và history/)
 */
export async function resetDailyQueue() {
  const cfg = getConfig();

  const mutate = (raw) => {
    const current = normalizeLiveState(raw, cfg);
    const fresh = createDefaultLiveState(cfg);
    // Giữ lại họ tên GDV đã nhập tại các quầy
    fresh.tellerNames = { ...fresh.tellerNames, ...(current.tellerNames || {}) };
    return fresh;
  };

  const { error, committed } = await executeLiveTransaction(mutate);
  if (error || !committed) {
    return { status: 'error', message: 'Không thể reset hàng chờ lúc này, vui lòng thử lại!' };
  }
  return { status: 'ok' };
}

// ============================================================================
// ĐỌC DỮ LIỆU LỊCH SỬ THEO NGÀY (TIẾT KIỆM BĂNG THÔNG SPARK PLAN)
// Chỉ gọi khi mở Modal Thống kê — Kiosk & TV không bao giờ tải nhánh history/
// ============================================================================

/**
 * Chỉ tải danh sách giao dịch của đúng 1 ngày YYYY-MM-DD
 */
export async function fetchHistoryByDate(dateKey) {
  if (!dateKey) return [];

  if (isUsingFirebase && fbApi && fbDb && activeBranchUid) {
    try {
      const dayRef = fbApi.ref(fbDb, `${getBranchBasePath()}/history/${dateKey}`);
      const snap = await fbApi.get(dayRef);
      const val = snap.val();
      if (!val || typeof val !== 'object') return [];
      return Object.values(val).sort((a, b) => (a.calledAt || 0) - (b.calledAt || 0));
    } catch (err) {
      console.error('[Firebase] Lỗi tải lịch sử theo ngày:', err);
      return [];
    }
  }

  const storageKey = LOCAL_STORAGE_KEYS.HISTORY_PREFIX + dateKey;
  const saved = readLocalJSON(storageKey, {});
  return Object.values(saved).sort((a, b) => (a.calledAt || 0) - (b.calledAt || 0));
}

/**
 * Tải lịch sử tổng hợp nhiều ngày (chỉ thực thi khi người dùng bấm nút "Tất cả các ngày" trong Modal)
 * Giới hạn tối đa 30 ngày gần nhất trên Firebase để bảo vệ hạn mức miễn phí Spark Plan
 */
export async function fetchRecentHistoryAllDays(maxDays = 30) {
  if (isUsingFirebase && fbApi && historyRootRef) {
    try {
      const q = fbApi.query(historyRootRef, fbApi.limitToLast(maxDays));
      const snap = await fbApi.get(q);
      const val = snap.val();
      if (!val || typeof val !== 'object') return [];
      const allRows = [];
      Object.values(val).forEach((dayBucket) => {
        if (dayBucket && typeof dayBucket === 'object') {
          Object.values(dayBucket).forEach((rec) => {
            if (rec && rec.ticket) allRows.push(rec);
          });
        }
      });
      return allRows.sort((a, b) => (a.calledAt || 0) - (b.calledAt || 0));
    } catch (err) {
      console.error('[Firebase] Lỗi tải tổng hợp lịch sử:', err);
      return [];
    }
  }

  const allRows = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LOCAL_STORAGE_KEYS.HISTORY_PREFIX)) {
        const dayObj = readLocalJSON(key, {});
        Object.values(dayObj).forEach((rec) => {
          if (rec && rec.ticket) allRows.push(rec);
        });
      }
    }
  } catch {
    // Bỏ qua lỗi truy cập storage
  }
  return allRows.sort((a, b) => (a.calledAt || 0) - (b.calledAt || 0));
}

// ============================================================================
// ĐỌC DỮ LIỆU ĐÁNH GIÁ KHÁCH HÀNG (NHÁNH ratings/YYYY-MM-DD/) THEO YÊU CẦU
// ============================================================================

export async function fetchRatingsByDate(dateKey) {
  if (!dateKey) return [];

  if (isUsingFirebase && fbApi && fbDb && activeBranchUid) {
    try {
      const dayRef = fbApi.ref(fbDb, `${getBranchBasePath()}/ratings/${dateKey}`);
      const snap = await fbApi.get(dayRef);
      const val = snap.val();
      if (!val || typeof val !== 'object') return [];
      return Object.values(val).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch (err) {
      console.error('[Firebase] Lỗi tải đánh giá theo ngày:', err);
      return [];
    }
  }

  const storageKey = LOCAL_STORAGE_KEYS.RATINGS_PREFIX + dateKey;
  const saved = readLocalJSON(storageKey, {});
  return Object.values(saved).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function fetchRecentRatingsAllDays(maxDays = 30) {
  if (isUsingFirebase && fbApi && ratingsRootRef) {
    try {
      const q = fbApi.query(ratingsRootRef, fbApi.limitToLast(maxDays));
      const snap = await fbApi.get(q);
      const val = snap.val();
      if (!val || typeof val !== 'object') return [];
      const allRatings = [];
      Object.values(val).forEach((dayBucket) => {
        if (dayBucket && typeof dayBucket === 'object') {
          Object.values(dayBucket).forEach((rec) => {
            if (rec && rec.stars) allRatings.push(rec);
          });
        }
      });
      return allRatings.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } catch (err) {
      console.error('[Firebase] Lỗi tải tổng hợp đánh giá:', err);
      return [];
    }
  }

  const allRatings = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LOCAL_STORAGE_KEYS.RATINGS_PREFIX)) {
        const dayObj = readLocalJSON(key, {});
        Object.values(dayObj).forEach((rec) => {
          if (rec && rec.stars) allRatings.push(rec);
        });
      }
    }
  } catch {
    // Bỏ qua lỗi đọc storage
  }
  return allRatings.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}
