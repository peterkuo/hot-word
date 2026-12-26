'use strict';

// Pure game logic, timing curves, shuffle bag, custom prompt parser, wheel math and safe storage.
// Works both in browser globals and Node.js CommonJS unit tests.

const SCHEMA_VERSION = 1;
const STORAGE_KEY = 'hot-word.state';
const PUBLIC_URL = 'https://peterkuo.github.io/hot-word/';

const PACE_PRESETS = {
  fast:   { id: 'fast',   minSec: 10, maxSec: 22 },
  normal: { id: 'normal', minSec: 18, maxSec: 45 },
  slow:   { id: 'slow',   minSec: 30, maxSec: 60 }
};

const PENALTIES = [
  { id: 'sip',       zh: '喝一大口',           en: 'Take a big sip',             shortZh: '喝一口',   shortEn: 'Big sip',      color: '#c93b2b' },
  { id: 'truth',     zh: '真心話 1 題',        en: 'Answer 1 truth',             shortZh: '真心話',   shortEn: 'Truth',        color: '#e6dfd3' },
  { id: 'praise',    zh: '誇右邊 3 句',        en: 'Give 3 compliments',         shortZh: '誇右邊',   shortEn: 'Praise',       color: '#d97a4a' },
  { id: 'safe',      zh: '免死金牌！躲過一劫', en: 'Lucky pass — safe!',         shortZh: '免死',     shortEn: 'Safe!',        color: '#345747' },
  { id: 'sing',      zh: '哼唱 10 秒副歌',     en: 'Hum a 10s chorus',           shortZh: '哼副歌',   shortEn: 'Hum 10s',      color: '#ece6da' },
  { id: 'animal',    zh: '學一種動物叫 5 秒',  en: 'Animal impression (5s)',     shortZh: '學動物',   shortEn: 'Animal',       color: '#b84b39' },
  { id: 'squat',     zh: '原地深蹲 5 下',      en: 'Do 5 quick squats',          shortZh: '深蹲 5',   shortEn: '5 squats',     color: '#dfd7c8' },
  { id: 'intro',     zh: '用誇張語氣自我介紹', en: 'Dramatic movie-trailer intro', shortZh: '誇張介紹', shortEn: 'Intro',      color: '#8e5a44' },
  { id: 'pick',      zh: '指定下一位開場者',   en: 'Pick who starts next',       shortZh: '指定下家', shortEn: 'Pick next',    color: '#efe9df' },
  { id: 'bonus',     zh: '再來一口／加碼一輪', en: 'Bonus sip + start next',     shortZh: '加碼',     shortEn: 'Bonus',        color: '#4c4640' }
];

const DEFAULT_SETTINGS = {
  schemaVersion: SCHEMA_VERSION,
  category: 'mixed',
  pace: 'normal',
  muted: false,
  vibrate: true,
  customOnly: false,
  customRaw: ''
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function parseCustomPrompts(raw) {
  if (typeof raw !== 'string') return [];
  const seen = new Set();
  const list = [];
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ id: 'c' + String(list.length + 1).padStart(3, '0'), cat: 'custom', zh: text, en: text, custom: true });
    if (list.length >= 200) break;
  }
  return list;
}

function buildPool(builtins, customPrompts, category, customOnly) {
  if ((category === 'custom' || customOnly) && customPrompts.length > 0) return customPrompts.slice();
  if (category === 'mixed') return builtins.concat(customPrompts);
  const filtered = builtins.filter(item => item.cat === category);
  if (filtered.length > 0) return filtered;
  return builtins.concat(customPrompts);
}

function shuffleArray(items, rng = Math.random) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function createShuffleBag(items, lastId = null, rng = Math.random) {
  const queue = shuffleArray(items, rng);
  if (queue.length > 1 && lastId && queue[0].id === lastId) {
    const swapIdx = 1 + Math.floor(rng() * (queue.length - 1));
    const tmp = queue[0];
    queue[0] = queue[swapIdx];
    queue[swapIdx] = tmp;
  }
  return queue;
}

function drawFromBag(state, pool, rng = Math.random) {
  if (!Array.isArray(pool) || pool.length === 0) return null;
  if (!Array.isArray(state.queue) || state.queue.length === 0) {
    state.queue = createShuffleBag(pool, state.lastId, rng);
  }
  const item = state.queue.shift();
  state.lastId = item.id;
  return item;
}

function pickRandomDurationMs(paceId, rng = Math.random) {
  const preset = PACE_PRESETS[paceId] || PACE_PRESETS.normal;
  const sec = preset.minSec + rng() * (preset.maxSec - preset.minSec);
  return Math.round(sec * 1000);
}

function getHeartbeatState(elapsedMs, durationMs) {
  const safeDur = Math.max(1000, durationMs);
  const progress = clamp(elapsedMs / safeDur, 0, 1);
  // Smooth non-linear acceleration: calm -> tense -> frantic
  const eased = Math.pow(progress, 1.85);
  const intervalMs = Math.round(980 - eased * 685); // ~980ms down to ~295ms
  const gain = 0.24 + eased * 0.42;
  const visualIntensity = clamp(0.14 + Math.pow(progress, 1.5) * 0.86, 0, 1);
  const stage = progress >= 0.85 ? 'critical' : progress >= 0.55 ? 'tense' : 'calm';
  return { progress, intervalMs, gain, visualIntensity, stage };
}

function jitterInterval(baseMs, rng = Math.random) {
  // Subtle +/- 6% jitter so players cannot count exact beats to reverse-engineer the fuse.
  const factor = 0.94 + rng() * 0.12;
  return Math.max(240, Math.round(baseMs * factor));
}

function computeWheelSpin(currentDeg, totalSegments, rng = Math.random) {
  const n = Math.max(1, totalSegments);
  const segAngle = 360 / n;
  const targetIndex = Math.floor(rng() * n);
  // Segment i center sits at i * segAngle + segAngle / 2 clockwise from top pointer (0 deg).
  // To align segment center under top pointer (0 deg), wheel rotation mod 360 must equal:
  const targetMod = (360 - (targetIndex * segAngle + segAngle * (0.22 + rng() * 0.56))) % 360;
  const currentMod = ((currentDeg % 360) + 360) % 360;
  let delta = targetMod - currentMod;
  if (delta < 0) delta += 360;
  const extraTurns = 4 + Math.floor(rng() * 3); // 4-6 full spins
  const nextDeg = currentDeg + extraTurns * 360 + delta;
  return { targetIndex, nextDeg };
}

function segmentUnderPointer(deg, totalSegments) {
  const n = Math.max(1, totalSegments);
  const segAngle = 360 / n;
  const norm = ((360 - (((deg % 360) + 360) % 360)) % 360);
  return Math.floor(norm / segAngle) % n;
}

function formatShareReport({ passes, elapsedSec, promptText, penaltyText, isZh, url = PUBLIC_URL }) {
  const secStr = Number(elapsedSec).toFixed(1);
  if (isZh) {
    const lines = [
      '【傳話炸彈 Hot Word】戰報',
      `最後一題：${promptText}`,
      `傳遞次數：${passes} 次`,
      `實際引爆：${secStr} 秒`
    ];
    if (penaltyText) lines.push(`懲罰建議：${penaltyText}`);
    lines.push(`一起來玩：${url}`);
    return lines.join('\n');
  }
  const lines = [
    '[Hot Word] Bomb Report',
    `Final prompt: ${promptText}`,
    `Passes: ${passes}`,
    `Fuse time: ${secStr}s`
  ];
  if (penaltyText) lines.push(`Penalty: ${penaltyText}`);
  lines.push(`Play: ${url}`);
  return lines.join('\n');
}

function sanitizeSettings(raw) {
  const base = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  if (['mixed', 'icebreaker', 'foodie', 'workplace', 'pop', 'custom'].includes(raw.category)) base.category = raw.category;
  if (Object.hasOwn(PACE_PRESETS, raw.pace)) base.pace = raw.pace;
  if (typeof raw.muted === 'boolean') base.muted = raw.muted;
  if (typeof raw.vibrate === 'boolean') base.vibrate = raw.vibrate;
  if (typeof raw.customOnly === 'boolean') base.customOnly = raw.customOnly;
  if (typeof raw.customRaw === 'string') base.customRaw = raw.customRaw.slice(0, 16000);
  if (base.customOnly && base.category !== 'custom') base.category = 'custom';
  return base;
}

function parseSettingsJson(text) {
  try {
    if (!text) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(text));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function serializeSettings(settings) {
  return JSON.stringify({ ...sanitizeSettings(settings), schemaVersion: SCHEMA_VERSION });
}

function safeLoadSettings(storage, key = STORAGE_KEY) {
  try {
    return parseSettingsJson(storage?.getItem(key));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function safeSaveSettings(storage, settings, key = STORAGE_KEY) {
  try {
    storage?.setItem(key, serializeSettings(settings));
    return true;
  } catch {
    return false;
  }
}

const HotWordEngine = {
  SCHEMA_VERSION,
  STORAGE_KEY,
  PUBLIC_URL,
  PACE_PRESETS,
  PENALTIES,
  DEFAULT_SETTINGS,
  clamp,
  parseCustomPrompts,
  buildPool,
  createShuffleBag,
  drawFromBag,
  pickRandomDurationMs,
  getHeartbeatState,
  jitterInterval,
  computeWheelSpin,
  segmentUnderPointer,
  formatShareReport,
  sanitizeSettings,
  parseSettingsJson,
  serializeSettings,
  safeLoadSettings,
  safeSaveSettings
};

if (typeof module !== 'undefined') {
  module.exports = HotWordEngine;
}
