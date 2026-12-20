// ============================================================================
// HỆ THỐNG ÂM THANH CHUÔNG "TING" & GIỌNG ĐỌC TIẾNG VIỆT (AUDIO & TTS)
// - Chuông ngân hàng Web Audio API (E6 = 1318.51 Hz)
// - Ưu tiên số 1: Bộ giọng nữ miền Bắc HoaiMy thu sẵn (audio/hoaimy/*.mp3)
//   ghép câu mượt mà bằng Web Audio API + tự cắt khoảng lặng (100% offline,
//   hoạt động giống hệt nhau trên Chrome, Edge, Safari, Android TV Box)
// - Fallback: Online Google TTS → Browser speechSynthesis (3 tầng)
// - Hàng đợi phát tuần tự announcementQueue không bao giờ cắt ngang câu
// ============================================================================

import { LOCAL_STORAGE_KEYS } from './config.js';
import { getConfig } from './store.js';

const VOICE_PACKS = {
  quynhanh: {
    id: 'quynhanh',
    label: 'Quỳnh Anh (Nữ miền Bắc — Viettel AI)',
    baseUrl: './audio/quynhanh'
  },
  hoaimy: {
    id: 'hoaimy',
    label: 'Hoài My (Nữ miền Nam — Microsoft)',
    baseUrl: './audio/hoaimy'
  }
};
const DEFAULT_VOICE_PACK = 'quynhanh';
const decodedClipCache = new Map();

let audioEnabled = false;
let audioCtx = null;
let currentAudioEl = null;
let currentUtterance = null;
let activeAudioSources = [];
let activeClipTimer = null;
let activeClipResolver = null;
let selectedVoiceInfo = { voice: null, tier: 'browser-default' };
let announcementQueue = [];
let isAnnouncing = false;

/**
 * Khởi tạo hoặc kích hoạt lại Web Audio Context sau tương tác người dùng
 */
export function initAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!audioCtx && AudioContextClass) {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

/**
 * Phát 1 tiếng chuông "TING" trong trẻo chuẩn quầy giao dịch ngân hàng
 */
export function playTingSound() {
  return new Promise((resolve) => {
    try {
      initAudioContext();
      if (!audioCtx) {
        resolve();
        return;
      }

      const now = audioCtx.currentTime;
      const oscMain = audioCtx.createOscillator();
      const oscOver = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const overGain = audioCtx.createGain();

      oscMain.type = 'sine';
      oscMain.frequency.setValueAtTime(1318.51, now); // Nốt E6

      oscOver.type = 'triangle';
      oscOver.frequency.setValueAtTime(2637.02, now); // Họa âm bậc hai
      overGain.gain.setValueAtTime(0.10, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.32, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.65);

      oscMain.connect(gain);
      oscOver.connect(overGain);
      overGain.connect(gain);
      gain.connect(audioCtx.destination);

      oscMain.start(now);
      oscOver.start(now);
      oscMain.stop(now + 0.70);
      oscOver.stop(now + 0.70);

      setTimeout(resolve, 700);
    } catch {
      resolve();
    }
  });
}

// ============================================================================
// QUẢN LÝ TÙY CHỌN TỐC ĐỘ ĐỌC & CHỌN GIỌNG TIẾNG VIỆT (3 TẦNG FALLBACK)
// ============================================================================

export function getSelectedVoicePackId() {
  const sel = document.getElementById('voice-pack-select');
  const val = sel ? sel.value : DEFAULT_VOICE_PACK;
  return VOICE_PACKS[val] ? val : DEFAULT_VOICE_PACK;
}

export function loadAudioPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEYS.AUDIO_PREFS) || '{}');
    const rateSel = document.getElementById('speech-rate-select');
    const packSel = document.getElementById('voice-pack-select');
    if (saved.rate && rateSel) {
      rateSel.value = String(saved.rate);
    }
    if (saved.voicePack && VOICE_PACKS[saved.voicePack] && packSel) {
      packSel.value = String(saved.voicePack);
    }
  } catch {
    // Bỏ qua lỗi JSON cũ
  }
}

export function saveAudioPrefs() {
  const rateSel = document.getElementById('speech-rate-select');
  const packSel = document.getElementById('voice-pack-select');
  const voicePack = packSel && VOICE_PACKS[packSel.value] ? packSel.value : DEFAULT_VOICE_PACK;
  try {
    localStorage.setItem(
      LOCAL_STORAGE_KEYS.AUDIO_PREFS,
      JSON.stringify({
        rate: rateSel ? rateSel.value : '0.96',
        voicePack
      })
    );
  } catch {
    // Bỏ qua lỗi quota
  }
  if (audioEnabled) {
    preloadCommonVoiceClips(voicePack);
  }
}

function getSpeechRate() {
  const rateSel = document.getElementById('speech-rate-select');
  return rateSel ? parseFloat(rateSel.value) || 0.96 : 0.96;
}

function isVietnameseVoice(voice) {
  const name = (voice.name || '').toLowerCase();
  const lang = (voice.lang || '').toLowerCase();
  return (
    lang.startsWith('vi') ||
    name.includes('vietnam') ||
    name.includes('tiếng việt') ||
    name.includes('tieng viet')
  );
}

/**
 * Chấm điểm giọng nữ Tiếng Việt ưu tiên: HoaiMy, Google Tiếng Việt, Microsoft An, Linh...
 */
function scoreVietnameseFemaleVoice(voice) {
  if (!isVietnameseVoice(voice)) return -1;

  const name = (voice.name || '').toLowerCase();
  const maleKeywords = [
    'namminh', 'nam minh', 'male', ' nam', 'nam ', 'man', 'boy',
    'minh', 'hùng', 'hung', 'tuấn', 'tuan', 'quang', 'dũng', 'dung'
  ];
  if (maleKeywords.some((kw) => name.includes(kw))) {
    return -1;
  }

  if (name.includes('hoaimy') || name.includes('hoài my')) return 100;
  if (name.includes('google')) return 92;
  if (name.includes('microsoft an')) return 85;
  if (name.includes('linh')) return 80;
  if (name.includes('female') || name.includes('nữ') || name.includes('mai')) return 75;
  return 50;
}

/**
 * Chọn giọng Tiếng Việt tốt nhất từ danh sách voices của trình duyệt:
 * - Tầng 1: Giọng nữ Tiếng Việt khớp tên (HoaiMy, Google, Microsoft An, Linh...)
 * - Tầng 2: Bất kỳ giọng vi-VN nào có sẵn trên máy
 * - Tầng 3: null (vẫn gọi speechSynthesis.speak với utter.lang = 'vi-VN')
 */
function pickBestVietnameseVoice(allVoices) {
  if (!Array.isArray(allVoices) || allVoices.length === 0) {
    return { voice: null, tier: 'browser-default' };
  }

  const femaleCandidates = allVoices
    .map((v) => ({ voice: v, score: scoreVietnameseFemaleVoice(v) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score);

  if (femaleCandidates.length > 0) {
    return { voice: femaleCandidates[0].voice, tier: 'female-vi' };
  }

  const anyViVoices = allVoices.filter(isVietnameseVoice);
  if (anyViVoices.length > 0) {
    return { voice: anyViVoices[0], tier: 'any-vi' };
  }

  return { voice: null, tier: 'browser-default' };
}

export function populateVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  const allVoices = window.speechSynthesis.getVoices() || [];
  selectedVoiceInfo = pickBestVietnameseVoice(allVoices);
  return allVoices;
}

/**
 * Đảm bảo danh sách voices đã sẵn sàng (chờ sự kiện voiceschanged nếu lần gọi đầu trả mảng rỗng)
 */
function waitForVoices(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve([]);
      return;
    }

    const existing = window.speechSynthesis.getVoices() || [];
    if (existing.length > 0) {
      selectedVoiceInfo = pickBestVietnameseVoice(existing);
      resolve(existing);
      return;
    }

    console.info('[AudioTTS] getVoices() đang rỗng, chờ sự kiện voiceschanged...');
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged);
      clearTimeout(timer);
      const loaded = window.speechSynthesis.getVoices() || [];
      selectedVoiceInfo = pickBestVietnameseVoice(loaded);
      resolve(loaded);
    };

    const onVoicesChanged = () => {
      const loaded = window.speechSynthesis.getVoices() || [];
      if (loaded.length > 0) {
        console.info(`[AudioTTS] voiceschanged đã nạp ${loaded.length} giọng đọc trình duyệt.`);
        finish();
      }
    };

    window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged);
    const timer = setTimeout(() => {
      console.info('[AudioTTS] Hết thời gian chờ voiceschanged, tiếp tục với cấu hình mặc định vi-VN.');
      finish();
    }, timeoutMs);
  });
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  populateVoices();
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    const loaded = populateVoices();
    if (loaded.length > 0) {
      const chosenName = selectedVoiceInfo.voice
        ? `${selectedVoiceInfo.voice.name} (${selectedVoiceInfo.voice.lang})`
        : 'Mặc định trình duyệt (vi-VN)';
      console.info(
        `[AudioTTS] Đã cập nhật danh sách giọng trình duyệt (${loaded.length} giọng) → Ưu tiên: ${chosenName} [${selectedVoiceInfo.tier}]`
      );
    }
  });
}

/**
 * Đọc từng ký tự mã phiếu chuẩn phát âm miền Bắc (hỗ trợ đầy đủ chữ cái A-Z cho nhóm dịch vụ động)
 */
export function formatTicketForNorthernSpeech(ticket) {
  const charMap = {
    A: 'A', B: 'Bê', C: 'Xê', D: 'Đê', E: 'E', F: 'Ép',
    G: 'Giê', H: 'Hát', I: 'I', J: 'Gi', K: 'Ca', L: 'Lờ',
    M: 'Mờ', N: 'Nờ', O: 'O', P: 'Pê', Q: 'Quy', R: 'Rờ',
    S: 'Ét', T: 'Tê', U: 'U', V: 'Vê', W: 'Vê kép', X: 'Ích',
    Y: 'Y', Z: 'Dét',
    '0': 'không', '1': 'một', '2': 'hai', '3': 'ba', '4': 'bốn',
    '5': 'năm', '6': 'sáu', '7': 'bảy', '8': 'tám', '9': 'chín'
  };
  return String(ticket || '')
    .toUpperCase()
    .split('')
    .map((ch) => charMap[ch] || ch)
    .join(' ');
}

/**
 * Chuyển số quầy (1..99) sang chữ Tiếng Việt chuẩn tự nhiên (hỗ trợ cả Quầy 10, 11, 15, 21...)
 */
export function formatCounterForSpeech(counterNum) {
  const digitWords = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
  const n = parseInt(counterNum, 10);
  if (!Number.isFinite(n) || n <= 0) return String(counterNum);
  if (n < 10) return digitWords[n];
  if (n === 10) return 'mười';
  if (n < 20) {
    const unit = n % 10;
    if (unit === 5) return 'mười lăm';
    return `mười ${digitWords[unit]}`;
  }
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const unit = n % 10;
    if (unit === 0) return `${digitWords[tens]} mươi`;
    if (unit === 1) return `${digitWords[tens]} mươi mốt`;
    if (unit === 5) return `${digitWords[tens]} mươi lăm`;
    return `${digitWords[tens]} mươi ${digitWords[unit]}`;
  }
  return String(n);
}

// ============================================================================
// PHÁT GIỌNG ĐỌC ONLINE GOOGLE TTS & FALLBACK BROWSER SPEECHSYNTHESIS
// ============================================================================

function speakWithOnlineNorthernFemale(text) {
  return new Promise((resolve, reject) => {
    try {
      const encoded = encodeURIComponent(text);
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${encoded}`;
      console.info(`[AudioTTS] Thử nguồn Online Google TTS (vi-VN): "${text}"`);

      const audio = new Audio();
      audio.referrerPolicy = 'no-referrer';
      audio.src = url;
      audio.playbackRate = getSpeechRate();
      audio.volume = 1.0;
      currentAudioEl = audio;

      let settled = false;
      const finish = (ok, reason = '') => {
        if (settled) return;
        settled = true;
        if (currentAudioEl === audio) currentAudioEl = null;
        if (ok) resolve();
        else reject(new Error(reason || 'Online TTS unavailable'));
      };

      // Chờ tải tối đa 3.5 giây và xóa ngay khi bắt đầu phát để không cắt cụt cuối câu
      const loadTimer = setTimeout(() => {
        try { audio.pause(); } catch {}
        finish(false, 'Timeout tải audio Online TTS (3.5s)');
      }, 3500);

      const maxTimer = setTimeout(() => {
        finish(true);
      }, 25000);

      audio.onplaying = () => {
        clearTimeout(loadTimer);
        console.info('[AudioTTS] Nguồn đang phát: Online Google TTS (giọng nữ miền Bắc vi-VN).');
      };
      audio.onended = () => {
        clearTimeout(loadTimer);
        clearTimeout(maxTimer);
        finish(true);
      };
      audio.onerror = () => {
        clearTimeout(loadTimer);
        clearTimeout(maxTimer);
        finish(false, 'Trình duyệt chặn hoặc lỗi tải luồng audio Online Google TTS');
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err) => {
          clearTimeout(loadTimer);
          clearTimeout(maxTimer);
          finish(false, err?.message || 'audio.play() bị từ chối');
        });
      }
    } catch (err) {
      reject(err);
    }
  });
}

async function speakWithBrowserVoice(text) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    console.warn('[AudioTTS] Trình duyệt không hỗ trợ Web Speech API (speechSynthesis).');
    return;
  }

  const voices = await waitForVoices(1500);
  const { voice, tier } = pickBestVietnameseVoice(voices);
  selectedVoiceInfo = { voice, tier };

  if (tier === 'female-vi' && voice) {
    console.info(
      `[AudioTTS] Nguồn đang phát: Browser Voice (Ưu tiên giọng nữ vi-VN) → "${voice.name}" [${voice.lang}]`
    );
  } else if (tier === 'any-vi' && voice) {
    console.info(
      `[AudioTTS] Nguồn đang phát: Browser Voice (Fallback giọng vi-VN có sẵn) → "${voice.name}" [${voice.lang}]`
    );
  } else {
    console.info(
      `[AudioTTS] Nguồn đang phát: Browser SpeechSynthesis mặc định (utter.lang = "vi-VN", tổng voices=${voices.length})`
    );
  }

  // Hủy phiên đọc cũ (nếu có) và chờ 40ms để tránh lỗi Chrome nuốt utterance mới
  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
    window.speechSynthesis.cancel();
    await new Promise((r) => setTimeout(r, 40));
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(safetyTimer);
      if (currentUtterance === utter) currentUtterance = null;
      resolve();
    };

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'vi-VN';
    if (voice) {
      utter.voice = voice;
    }
    utter.rate = getSpeechRate();
    utter.pitch = 1.05;
    utter.volume = 1.0;
    currentUtterance = utter;

    utter.onstart = () => {
      console.info(`[AudioTTS] Browser speechSynthesis đã bắt đầu đọc: "${text}"`);
    };
    utter.onend = () => {
      finish();
    };
    utter.onerror = (ev) => {
      console.warn('[AudioTTS] Browser speechSynthesis báo lỗi:', ev?.error || ev);
      finish();
    };

    // Timer an toàn tối đa 18s tránh kẹt hàng đợi nếu trình duyệt không bắn onend
    const safetyTimer = setTimeout(() => {
      console.warn('[AudioTTS] Hết thời gian chờ speechSynthesis.onend (18s), giải phóng hàng đợi.');
      finish();
    }, 18000);

    try {
      window.speechSynthesis.speak(utter);
    } catch (err) {
      console.warn('[AudioTTS] Lỗi gọi speechSynthesis.speak():', err);
      finish();
    }
  });
}

async function speakText(text) {
  if (navigator.onLine !== false) {
    try {
      await speakWithOnlineNorthernFemale(text);
      return;
    } catch (err) {
      console.info(`[AudioTTS] Chuyển sang Browser SpeechSynthesis vì Online TTS không khả dụng (${err?.message || 'lỗi mạng'}).`);
    }
  } else {
    console.info('[AudioTTS] Thiết bị đang offline, dùng trực tiếp Browser SpeechSynthesis.');
  }
  await speakWithBrowserVoice(text);
}

// ============================================================================
// BỘ GHÉP PHÁT GIỌNG NỮ MIỀN BẮC HOAIMY THU SẴN (100% OFFLINE — MỌI TRÌNH DUYỆT)
// ============================================================================

/**
 * Tự động phát hiện và cắt khoảng lặng thừa đầu/cuối của từng đoạn MP3
 * để khi ghép thành câu nghe tự nhiên, liền mạch như máy gọi số ngân hàng.
 */
function computeTrimmedBounds(audioBuffer) {
  const data = audioBuffer.getChannelData(0);
  const sampleRate = audioBuffer.sampleRate;
  const threshold = 0.012;

  let startSample = 0;
  for (let i = 0; i < data.length; i += 1) {
    if (Math.abs(data[i]) > threshold) {
      startSample = i;
      break;
    }
  }

  let endSample = data.length - 1;
  for (let i = data.length - 1; i >= startSample; i -= 1) {
    if (Math.abs(data[i]) > threshold) {
      endSample = i;
      break;
    }
  }

  const padStart = Math.floor(sampleRate * 0.012);
  const padEnd = Math.floor(sampleRate * 0.022);
  const trimmedStart = Math.max(0, startSample - padStart);
  const trimmedEnd = Math.min(data.length, endSample + padEnd);
  const startOffset = trimmedStart / sampleRate;
  const duration = Math.max(0.05, (trimmedEnd - trimmedStart) / sampleRate);

  return { buffer: audioBuffer, startOffset, duration };
}

async function loadVoiceClip(packId, clipKey) {
  const pack = VOICE_PACKS[packId] || VOICE_PACKS[DEFAULT_VOICE_PACK];
  const cacheKey = `${pack.id}:${clipKey}`;
  if (decodedClipCache.has(cacheKey)) {
    return decodedClipCache.get(cacheKey);
  }

  initAudioContext();
  if (!audioCtx) {
    throw new Error('Trình duyệt không hỗ trợ Web Audio API');
  }

  const url = `${pack.baseUrl}/${encodeURIComponent(clipKey)}.mp3`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Không tải được clip ${pack.id}/${clipKey}.mp3 (HTTP ${response.status})`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const decoded = await audioCtx.decodeAudioData(arrayBuffer);
  const clipInfo = computeTrimmedBounds(decoded);
  decodedClipCache.set(cacheKey, clipInfo);
  return clipInfo;
}

function stopActiveHoaiMyClips() {
  if (activeClipTimer) {
    clearTimeout(activeClipTimer);
    activeClipTimer = null;
  }
  activeAudioSources.forEach((src) => {
    try { src.stop(); } catch {}
    try { src.disconnect(); } catch {}
  });
  activeAudioSources = [];
  if (activeClipResolver) {
    const resolve = activeClipResolver;
    activeClipResolver = null;
    resolve();
  }
}

/**
 * Xây dựng chuỗi các đoạn âm thanh cho 1 lượt gọi số (ví dụ: B001 → Quầy 2)
 */
export function buildTicketClipSequence(callObj) {
  const clips = [];
  clips.push({
    key: callObj.isPriority ? 'invite_priority' : 'invite_normal',
    gapAfter: 0.085
  });

  const ticketStr = String(callObj.ticket || '').toUpperCase().trim();
  for (const ch of ticketStr) {
    if (ch >= 'A' && ch <= 'Z') {
      clips.push({ key: `l_${ch.toLowerCase()}`, gapAfter: 0.07 });
    } else if (ch >= '0' && ch <= '9') {
      clips.push({ key: `d_${ch}`, gapAfter: 0.055 });
    }
  }

  clips.push({ key: 'to_counter', gapAfter: 0.075 });

  const counterNum = parseInt(callObj.counter, 10);
  if (Number.isFinite(counterNum) && counterNum >= 1 && counterNum <= 9) {
    clips.push({ key: `d_${counterNum}`, gapAfter: 0 });
  } else if (Number.isFinite(counterNum) && counterNum >= 10 && counterNum <= 20) {
    clips.push({ key: `c_${counterNum}`, gapAfter: 0 });
  } else if (Number.isFinite(counterNum) && counterNum > 20) {
    for (const digit of String(counterNum)) {
      clips.push({ key: `d_${digit}`, gapAfter: 0.055 });
    }
  }

  return clips;
}

/**
 * Phát tuần tự danh sách clip giọng HoaiMy bằng Web Audio API (liền mạch, không khựng)
 */
async function playOfflineVoiceClipSequence(clipItems) {
  if (!Array.isArray(clipItems) || clipItems.length === 0) return;

  initAudioContext();
  if (!audioCtx) {
    throw new Error('AudioContext chưa sẵn sàng');
  }
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const packId = getSelectedVoicePackId();
  const pack = VOICE_PACKS[packId] || VOICE_PACKS[DEFAULT_VOICE_PACK];

  // Tải & giải mã song song các clip cần thiết (clip đã cache trả về tức thì)
  const uniqueKeys = [...new Set(clipItems.map((c) => c.key))];
  await Promise.all(uniqueKeys.map((k) => loadVoiceClip(pack.id, k)));

  const rate = getSpeechRate();
  // Giữ cố định playbackRate = 1.0 để bảo toàn 100% cao độ (pitch) nguyên bản của giọng đọc.
  // Tùy chọn Đọc chậm / Đọc chuẩn / Đọc nhanh sẽ điều chỉnh khoảng nghỉ tự nhiên giữa các từ.
  const gapScale = rate < 0.92 ? 1.65 : (rate > 1.01 ? 0.6 : 1.0);
  console.info(
    `[AudioTTS] Nguồn đang phát: Bộ giọng Offline ${pack.label} (${clipItems.length} đoạn, giữ nguyên cao độ 1.0x, nhịp ${gapScale}x).`
  );

  return new Promise((resolve) => {
    stopActiveHoaiMyClips();
    activeClipResolver = resolve;

    const startTime = audioCtx.currentTime + 0.03;
    let cursor = startTime;

    for (const item of clipItems) {
      const info = decodedClipCache.get(`${pack.id}:${item.key}`);
      if (!info) continue;

      const src = audioCtx.createBufferSource();
      src.buffer = info.buffer;
      src.playbackRate.value = 1.0;

      // Thêm micro fade-in/fade-out (10ms) qua GainNode để triệt tiêu hoàn toàn tiếng "bụp" tại điểm ghép
      const gainNode = audioCtx.createGain();
      const fadeIn = Math.min(0.010, info.duration * 0.2);
      const fadeOut = Math.min(0.014, info.duration * 0.25);
      const clipEnd = cursor + info.duration;

      gainNode.gain.setValueAtTime(0.0001, cursor);
      gainNode.gain.linearRampToValueAtTime(1.0, cursor + fadeIn);
      gainNode.gain.setValueAtTime(1.0, Math.max(cursor + fadeIn, clipEnd - fadeOut));
      gainNode.gain.linearRampToValueAtTime(0.0001, clipEnd);

      src.connect(gainNode);
      gainNode.connect(audioCtx.destination);
      src.start(cursor, info.startOffset, info.duration);
      activeAudioSources.push(src);

      const gap = (typeof item.gapAfter === 'number' ? item.gapAfter : 0.06) * gapScale;
      cursor += info.duration + gap;
    }

    const totalMs = Math.max(120, Math.ceil((cursor - startTime) * 1000) + 60);
    activeClipTimer = setTimeout(() => {
      activeClipTimer = null;
      activeAudioSources = [];
      if (activeClipResolver === resolve) {
        activeClipResolver = null;
        resolve();
      }
    }, totalMs);
  });
}

/**
 * Nạp trước các clip dùng thường xuyên sau khi người dùng bật loa TV hoặc đổi vùng miền
 */
function preloadCommonVoiceClips(packId = getSelectedVoicePackId()) {
  const common = ['invite_normal', 'invite_priority', 'to_counter', 'd_0', 'd_1', 'd_2', 'd_3', 'd_4', 'd_5'];
  common.forEach((k) => {
    loadVoiceClip(packId, k).catch(() => {});
  });
}

// ============================================================================
// HÀNG ĐỢI PHÁT THÔNG BÁO TUẦN TỰ (ANNOUNCEMENT QUEUE)
// ============================================================================

async function processAnnouncementQueue() {
  if (isAnnouncing || announcementQueue.length === 0) return;
  isAnnouncing = true;

  const item = announcementQueue.shift();
  try {
    if (item.withChime) {
      await playTingSound();
    }

    if (Array.isArray(item.clips) && item.clips.length > 0) {
      try {
        await playOfflineVoiceClipSequence(item.clips);
      } catch (err) {
        console.warn('[AudioTTS] Lỗi phát bộ giọng Offline, fallback sang TTS:', err?.message || err);
        if (item.text) {
          await speakText(item.text);
        }
      }
    } else if (item.text) {
      await speakText(item.text);
    }

    if (item.withChime) {
      await playTingSound();
    }
  } finally {
    setTimeout(() => {
      isAnnouncing = false;
      processAnnouncementQueue();
    }, 350);
  }
}

export function enqueueAnnouncement(text, withChime = true, clips = null) {
  if (!audioEnabled || (!text && (!clips || clips.length === 0))) {
    console.info(`[AudioTTS] Bỏ qua phát âm thanh (audioEnabled=${audioEnabled}, textEmpty=${!text}).`);
    return;
  }
  console.info(`[AudioTTS] Đưa vào hàng đợi phát: "${text}"`);
  announcementQueue.push({ text, withChime, clips });
  processAnnouncementQueue();
}

export function enqueueTicketCallAnnouncement(callObj) {
  if (!audioEnabled || !callObj || !callObj.ticket) return;
  const spokenNum = formatTicketForNorthernSpeech(callObj.ticket);
  const spokenCounter = formatCounterForSpeech(callObj.counter);
  const prefixText = callObj.isPriority
    ? 'Xin mời quý khách ưu tiên số'
    : 'Xin mời quý khách số';
  const clips = buildTicketClipSequence(callObj);
  enqueueAnnouncement(`${prefixText} ${spokenNum} đến quầy số ${spokenCounter}.`, true, clips);
}

export function isAudioEnabled() {
  return audioEnabled;
}

export function toggleAudioEnabled() {
  audioEnabled = !audioEnabled;
  if (audioEnabled) {
    initAudioContext();
    populateVoices();
    preloadCommonVoiceClips();
    const { branding } = getConfig();
    enqueueAnnouncement(
      `Hệ thống gọi số tự động ${branding.bankName} ${branding.branchName} đã sẵn sàng.`,
      true,
      [{ key: 'ready', gapAfter: 0 }]
    );
  } else {
    stopActiveHoaiMyClips();
    if (currentAudioEl) {
      try { currentAudioEl.pause(); } catch {}
      currentAudioEl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    currentUtterance = null;
    announcementQueue = [];
    isAnnouncing = false;
    console.info('[AudioTTS] Đã TẮT giọng đọc và xóa hàng đợi thông báo.');
  }
  return audioEnabled;
}

export function triggerTestAnnouncement() {
  if (!audioEnabled) {
    audioEnabled = true;
  }
  initAudioContext();
  populateVoices();
  const sampleCall = { ticket: 'B001', counter: 2, isPriority: false };
  const sampleTicket = formatTicketForNorthernSpeech(sampleCall.ticket);
  const clips = buildTicketClipSequence(sampleCall);
  enqueueAnnouncement(`Xin mời quý khách số ${sampleTicket} đến quầy số hai.`, true, clips);
  return audioEnabled;
}
