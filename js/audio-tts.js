// ============================================================================
// HỆ THỐNG ÂM THANH CHUÔNG "TING" & GIỌNG ĐỌC NỮ MIỀN BẮC (AUDIO & TTS)
// - Chuông ngân hàng Web Audio API (E6 = 1318.51 Hz)
// - Giọng nữ miền Bắc Online (Google TTS) + Fallback speechSynthesis lọc 100% giọng nam
// - Hàng đợi phát tuần tự announcementQueue không bao giờ cắt ngang câu
// ============================================================================

import { LOCAL_STORAGE_KEYS } from './config.js';
import { getConfig } from './store.js';

let audioEnabled = false;
let audioCtx = null;
let currentAudioEl = null;
let selectedFemaleVoice = null;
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
// QUẢN LÝ TÙY CHỌN TỐC ĐỘ ĐỌC & BỘ LỌC GIỌNG NỮ MIỀN BẮC
// ============================================================================

export function loadAudioPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEYS.AUDIO_PREFS) || '{}');
    const rateSel = document.getElementById('speech-rate-select');
    if (saved.rate && rateSel) {
      rateSel.value = String(saved.rate);
    }
  } catch {
    // Bỏ qua lỗi JSON cũ
  }
}

export function saveAudioPrefs() {
  const rateSel = document.getElementById('speech-rate-select');
  try {
    localStorage.setItem(
      LOCAL_STORAGE_KEYS.AUDIO_PREFS,
      JSON.stringify({ rate: rateSel ? rateSel.value : '0.96' })
    );
  } catch {
    // Bỏ qua lỗi quota
  }
}

function getSpeechRate() {
  const rateSel = document.getElementById('speech-rate-select');
  return rateSel ? parseFloat(rateSel.value) || 0.96 : 0.96;
}

/**
 * Chấm điểm giọng đọc trình duyệt: loại bỏ tuyệt đối 100% giọng nam
 */
function scoreNorthernFemaleVoice(voice) {
  const name = (voice.name || '').toLowerCase();
  const lang = (voice.lang || '').toLowerCase();

  if (!lang.startsWith('vi') && !name.includes('vietnam') && !name.includes('tiếng việt')) {
    return -1;
  }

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
  if (name.includes('female') || name.includes('nữ') || name.includes('mai')) return 75;
  if (name.includes('linh')) return 30;
  return 50;
}

export function populateVoices() {
  if (!('speechSynthesis' in window)) return;
  const allVoices = window.speechSynthesis.getVoices();
  const femaleCandidates = allVoices
    .map((v) => ({ voice: v, score: scoreNorthernFemaleVoice(v) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) => b.score - a.score);

  selectedFemaleVoice = femaleCandidates.length > 0 ? femaleCandidates[0].voice : null;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  populateVoices();
  window.speechSynthesis.onvoiceschanged = populateVoices;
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
// PHÁT GIỌNG ĐỌC ONLINE GOOGLE TTS & FALLBACK OFFLINE SPEECHSYNTHESIS
// ============================================================================

function speakWithOnlineNorthernFemale(text) {
  return new Promise((resolve, reject) => {
    try {
      const encoded = encodeURIComponent(text);
      const url = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${encoded}`;
      const audio = new Audio();
      audio.referrerPolicy = 'no-referrer';
      audio.src = url;
      audio.playbackRate = getSpeechRate();
      audio.volume = 1.0;
      currentAudioEl = audio;

      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (currentAudioEl === audio) currentAudioEl = null;
        if (ok) resolve();
        else reject(new Error('Online TTS unavailable'));
      };

      // Tách riêng thời gian chờ tải (8 giây) và xóa ngay khi bắt đầu phát để không cắt cụt cuối câu
      const loadTimer = setTimeout(() => {
        try { audio.pause(); } catch {}
        finish(false);
      }, 8000);

      const maxTimer = setTimeout(() => {
        finish(true);
      }, 25000);

      audio.onplaying = () => {
        clearTimeout(loadTimer);
      };
      audio.onended = () => {
        clearTimeout(loadTimer);
        clearTimeout(maxTimer);
        finish(true);
      };
      audio.onerror = () => {
        clearTimeout(loadTimer);
        clearTimeout(maxTimer);
        finish(false);
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          clearTimeout(loadTimer);
          clearTimeout(maxTimer);
          finish(false);
        });
      }
    } catch (err) {
      reject(err);
    }
  });
}

function speakWithBrowserFemaleVoice(text) {
  return new Promise((resolve) => {
    if (!('speechSynthesis' in window)) {
      resolve();
      return;
    }
    if (!selectedFemaleVoice) populateVoices();
    if (!selectedFemaleVoice) {
      // Tuyệt đối không phát nếu máy không có giọng nữ Tiếng Việt để tránh rơi sang giọng nam
      resolve();
      return;
    }

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'vi-VN';
    utter.voice = selectedFemaleVoice;
    utter.rate = getSpeechRate();
    utter.pitch = 1.05;
    utter.volume = 1.0;
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    window.speechSynthesis.speak(utter);
  });
}

async function speakText(text) {
  if (navigator.onLine !== false) {
    try {
      await speakWithOnlineNorthernFemale(text);
      return;
    } catch {
      // Tự động chuyển sang giọng nữ dự phòng của trình duyệt khi mất mạng
    }
  }
  await speakWithBrowserFemaleVoice(text);
}

// ============================================================================
// HÀNG ĐỢI PHÁT THÔNG BÁO TUẦN TỰ (ANNOUNCEMENT QUEUE)
// ============================================================================

async function processAnnouncementQueue() {
  if (isAnnouncing || announcementQueue.length === 0) return;
  isAnnouncing = true;

  const item = announcementQueue.shift();
  if (item.withChime) {
    await playTingSound();
  }
  await speakText(item.text);
  if (item.withChime) {
    await playTingSound();
  }

  setTimeout(() => {
    isAnnouncing = false;
    processAnnouncementQueue();
  }, 350);
}

export function enqueueAnnouncement(text, withChime = true) {
  if (!audioEnabled || !text) return;
  announcementQueue.push({ text, withChime });
  processAnnouncementQueue();
}

export function enqueueTicketCallAnnouncement(callObj) {
  if (!audioEnabled || !callObj || !callObj.ticket) return;
  const spokenNum = formatTicketForNorthernSpeech(callObj.ticket);
  const spokenCounter = formatCounterForSpeech(callObj.counter);
  const prefixText = callObj.isPriority
    ? 'Xin mời quý khách ưu tiên số'
    : 'Xin mời quý khách số';
  enqueueAnnouncement(`${prefixText} ${spokenNum} đến quầy số ${spokenCounter}.`, true);
}

export function isAudioEnabled() {
  return audioEnabled;
}

export function toggleAudioEnabled() {
  audioEnabled = !audioEnabled;
  if (audioEnabled) {
    initAudioContext();
    populateVoices();
    const { branding } = getConfig();
    enqueueAnnouncement(
      `Hệ thống gọi số tự động ${branding.bankName} ${branding.branchName} đã sẵn sàng.`,
      true
    );
  } else {
    if (currentAudioEl) {
      try { currentAudioEl.pause(); } catch {}
      currentAudioEl = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    announcementQueue = [];
    isAnnouncing = false;
  }
  return audioEnabled;
}

export function triggerTestAnnouncement() {
  if (!audioEnabled) {
    audioEnabled = true;
  }
  initAudioContext();
  populateVoices();
  const sampleTicket = formatTicketForNorthernSpeech('B001');
  enqueueAnnouncement(`Xin mời quý khách số ${sampleTicket} đến quầy số hai.`, true);
  return audioEnabled;
}
