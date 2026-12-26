'use strict';

(() => {
  const el = id => document.getElementById(id);
  const langStorageKey = 'hot-word.language';
  const languageSelect = el('language');
  const dialog = document.querySelector('dialog');
  const root = document.documentElement;

  // Global error escape hatch
  function showErrorFallback(err) {
    const banner = el('errorBanner');
    const msg = el('errorMessage');
    if (!banner || !msg) return;
    const isZh = getLang().startsWith('zh');
    msg.textContent = (isZh ? '發生未預期的錯誤：' : 'Unexpected error: ') + String(err?.message || err || 'Unknown');
    banner.hidden = false;
  }
  window.addEventListener('error', e => showErrorFallback(e.error || e.message));
  window.addEventListener('unhandledrejection', e => showErrorFallback(e.reason));

  // Settings & persistent state (direct storage calls allow archive key isolation)
  let rawSavedSettings = null;
  try { rawSavedSettings = localStorage.getItem(HotWordEngine.STORAGE_KEY); } catch {}
  const settings = HotWordEngine.parseSettingsJson(rawSavedSettings);
  let customPrompts = HotWordEngine.parseCustomPrompts(settings.customRaw);
  if (settings.category === 'custom' && customPrompts.length === 0) {
    settings.category = 'mixed';
    settings.customOnly = false;
  }

  // Runtime round state
  const deckStates = new Map();
  const state = {
    phase: 'idle', // 'idle' | 'running' | 'paused' | 'exploded'
    activeCategory: settings.category,
    currentPrompt: null,
    passes: 0,
    durationMs: 0,
    elapsedMs: 0,
    lastTickTs: 0,
    nextBeatAtMs: 0,
    beatPulse: 0,
    rafId: 0,
    boomGuardUntil: 0,
    boomGuardTimer: 0,
    autoSpinTimer: 0,
    lastPassTs: 0,
    wheelDeg: 0,
    wheelSpinning: false,
    penaltySpun: false,
    drawnPenalty: null,
    lastTickSeg: -1
  };

  window.isRoundActive = () => state.phase === 'running' || state.phase === 'paused';

  // Language management (18 locales structure, rich zh-TW / en content)
  let choice = matchLanguage(new URLSearchParams(location.search).get('lang'));
  try { choice ||= matchLanguage(localStorage.getItem(langStorageKey)); } catch {}

  const getLang = () => choice || detectLanguage(navigator.languages, navigator.language);
  const isZhUI = () => getLang().startsWith('zh');

  function formatPromptText(promptObj) {
    if (!promptObj) return '';
    return isZhUI() ? promptObj.zh : promptObj.en;
  }

  function formatCategoryName(catId) {
    if (catId === 'custom') return messages[getLang()]?.customCategory || (isZhUI() ? '自訂題庫' : 'Custom');
    const cat = PROMPT_CATEGORIES.find(c => c.id === catId) || PROMPT_CATEGORIES[0];
    return isZhUI() ? cat.zh : cat.en;
  }

  function formatPenaltyFull(p) {
    if (!p) return '—';
    return isZhUI() ? p.zh : p.en;
  }

  function formatPenaltyShort(p) {
    return isZhUI() ? p.shortZh : p.shortEn;
  }

  // Toast (Top Layer popover, non-shifting, optional Undo action)
  let toastTimer = 0;
  function hideToast() {
    const node = el('toast');
    if (!node) return;
    clearTimeout(toastTimer);
    try { if (node.matches(':popover-open')) node.hidePopover(); } catch {}
    node.hidden = true;
    node.classList.remove('has-action');
    const actionBtn = el('toastAction');
    if (actionBtn) {
      actionBtn.hidden = true;
      actionBtn.onclick = null;
    }
  }

  function showToast(text, options = {}) {
    const node = el('toast');
    const textNode = el('toastText');
    const actionBtn = el('toastAction');
    if (!node || !textNode) return;
    textNode.textContent = text;
    const hasAction = Boolean(options.actionLabel && typeof options.onAction === 'function' && actionBtn);
    node.classList.toggle('has-action', hasAction);
    if (actionBtn) {
      if (hasAction) {
        actionBtn.textContent = options.actionLabel;
        actionBtn.hidden = false;
        actionBtn.onclick = () => {
          hideToast();
          options.onAction();
        };
      } else {
        actionBtn.hidden = true;
        actionBtn.onclick = null;
      }
    }
    node.hidden = false;
    try {
      if (typeof node.showPopover === 'function' && !node.matches(':popover-open')) {
        node.showPopover();
      }
    } catch {}
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, options.durationMs || (hasAction ? 5000 : 1850));
  }

  // WebAudio Synthesizer (created ONLY on user interaction; zero silent keep-alive!)
  let audioCtx = null;
  function ensureAudio() {
    if (settings.muted) return null;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    if (!audioCtx) {
      try { audioCtx = new AudioCtor(); } catch { return null; }
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playLubDub(gainScale = 0.4) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Lub (stronger lower thump)
    thump(ctx, now, 92, 42, 0.14, gainScale * 0.9);
    // Dub (slightly higher secondary thump)
    thump(ctx, now + 0.135, 78, 36, 0.12, gainScale * 0.62);
  }

  function thump(ctx, when, fStart, fEnd, dur, vol) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fStart, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, fEnd), when + dur);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.002, Math.min(0.85, vol)), when + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur + 0.04);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(when);
    osc.stop(when + dur + 0.06);
  }

  function playPassChime() {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(720, now + 0.07);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  function playTick() {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(980, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.055, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  function playBoom() {
    const ctx = ensureAudio();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Deep sub-bass drop
    thump(ctx, now, 130, 26, 0.72, 0.85);

    // Filtered noise burst for crisp explosion punch
    const bufLen = Math.floor(ctx.sampleRate * 0.65);
    const buffer = ctx.createBuffer(1, bufLen, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufLen; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufLen, 1.8);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + 0.58);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.65);
  }

  function vibrate(pattern) {
    if (!settings.vibrate) return;
    try { navigator.vibrate?.(pattern); } catch {}
  }

  // Persist helper
  function persistSettings() {
    try { localStorage.setItem(HotWordEngine.STORAGE_KEY, HotWordEngine.serializeSettings(settings)); } catch {}
  }

  // Version & language UI init
  el('version').textContent = RELEASE + ' · Beta';
  languageSelect.add(new Option('', 'auto'));
  for (const [code, text] of Object.entries(messages)) {
    languageSelect.add(new Option(text.name, code));
  }

  function renderCategories() {
    const container = el('categoryList');
    container.textContent = '';
    if (settings.category === 'custom' && customPrompts.length === 0) {
      settings.category = 'mixed';
      settings.customOnly = false;
    }
    for (const cat of PROMPT_CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-chip' + (settings.category === cat.id ? ' is-active' : '');
      const labelSpan = document.createElement('span');
      labelSpan.textContent = isZhUI() ? cat.zh : cat.en;
      btn.appendChild(labelSpan);

      let count = 0;
      if (cat.id === 'mixed') count = BUILTIN_PROMPTS.length + customPrompts.length;
      else count = BUILTIN_PROMPTS.filter(p => p.cat === cat.id).length;

      const badge = document.createElement('small');
      badge.className = 'chip-badge';
      badge.textContent = String(count);
      btn.appendChild(badge);

      btn.onclick = () => {
        settings.category = cat.id;
        settings.customOnly = false;
        persistSettings();
        renderCategories();
      };
      container.appendChild(btn);
    }
    if (customPrompts.length > 0) {
      const customBtn = document.createElement('button');
      customBtn.type = 'button';
      customBtn.className = 'cat-chip' + (settings.category === 'custom' ? ' is-active' : '');
      const labelSpan = document.createElement('span');
      labelSpan.textContent = formatCategoryName('custom');
      customBtn.appendChild(labelSpan);

      const badge = document.createElement('small');
      badge.className = 'chip-badge';
      badge.textContent = String(customPrompts.length);
      customBtn.appendChild(badge);

      customBtn.onclick = () => {
        settings.category = 'custom';
        settings.customOnly = true;
        persistSettings();
        renderCategories();
      };
      container.appendChild(customBtn);
    }
  }

  function renderPace() {
    for (const btn of document.querySelectorAll('#paceControl .seg-btn')) {
      btn.classList.toggle('is-active', btn.dataset.pace === settings.pace);
    }
  }

  function renderMute() {
    const t = messages[getLang()];
    const btn = el('muteBtn');
    btn.setAttribute('aria-pressed', String(settings.muted));
    btn.setAttribute('aria-label', settings.muted ? t.unmuteLabel : t.muteLabel);
  }

  function buildWheelSvg() {
    const svg = el('wheelSvg');
    svg.textContent = '';
    const ns = 'http://www.w3.org/2000/svg';
    const items = HotWordEngine.PENALTIES;
    const n = items.length;
    const cx = 120, cy = 120, r = 114;
    const segAngle = 360 / n;

    for (let i = 0; i < n; i++) {
      const a0 = ((i * segAngle) - 90) * Math.PI / 180;
      const a1 = (((i + 1) * segAngle) - 90) * Math.PI / 180;
      const x0 = cx + r * Math.cos(a0);
      const y0 = cy + r * Math.sin(a0);
      const x1 = cx + r * Math.cos(a1);
      const y1 = cy + r * Math.sin(a1);
      const large = segAngle > 180 ? 1 : 0;

      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', `M ${cx} ${cy} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`);
      path.setAttribute('fill', items[i].color);
      path.setAttribute('stroke', '#fffdf8');
      path.setAttribute('stroke-width', '2');
      svg.appendChild(path);

      const midDeg = i * segAngle + segAngle / 2;
      const isDark = ['#c93b2b', '#345747', '#b84b39', '#8e5a44', '#4c4640', '#d97a4a'].includes(items[i].color);
      const label = document.createElementNS(ns, 'text');
      label.setAttribute('x', String(cx));
      label.setAttribute('y', String(cy - 76));
      label.setAttribute('text-anchor', 'middle');
      label.setAttribute('dominant-baseline', 'middle');
      label.setAttribute('fill', isDark ? '#fffdf8' : '#23201e');
      label.setAttribute('font-size', isZhUI() ? '11.5' : '10.2');
      label.setAttribute('font-weight', '700');
      label.setAttribute('transform', `rotate(${midDeg.toFixed(2)} ${cx} ${cy})`);
      label.textContent = formatPenaltyShort(items[i]);
      svg.appendChild(label);
    }
    svg.style.transform = `rotate(${state.wheelDeg.toFixed(2)}deg)`;
  }

  function updateCustomStatus(msgText = '', isWarn = false) {
    const node = el('customStatus');
    const saveBtn = el('saveCustomBtn');
    const isDirty = el('customInput').value !== settings.customRaw;
    if (saveBtn) saveBtn.classList.toggle('is-dirty', isDirty);
    if (!node) return;
    node.classList.toggle('is-warn', Boolean(isWarn));
    if (msgText) {
      node.textContent = msgText;
      return;
    }
    if (isDirty) {
      node.classList.add('is-warn');
      node.textContent = isZhUI() ? '有未儲存變更' : 'Unsaved changes';
      return;
    }
    node.textContent = customPrompts.length
      ? (isZhUI() ? `已儲存 ${customPrompts.length} 題` : `${customPrompts.length} saved`)
      : '';
  }

  function translate() {
    const code = getLang();
    const t = messages[code];
    root.lang = code;
    root.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = t.appName;
    languageSelect.options[0].textContent = t.auto;
    languageSelect.value = choice || 'auto';
    for (const id of ['language', 'help', 'close']) {
      el(id).setAttribute('aria-label', t[id]);
    }
    el('customInput').placeholder = isZhUI() ? '每行輸入一題，例如：你最怕的昆蟲' : 'One prompt per line, e.g. A food you refuse to share';
    el('wheelCenterBtn').setAttribute('aria-label', t.spinBtn);
    for (const node of document.querySelectorAll('[data-text]')) {
      const key = node.dataset.text;
      if (t[key] !== undefined) node.textContent = t[key];
    }
    renderMute();
    renderCategories();
    renderPace();
    buildWheelSvg();
    updateCustomStatus();
    if (state.currentPrompt) {
      el('promptText').textContent = formatPromptText(state.currentPrompt);
      el('finalPrompt').textContent = formatPromptText(state.currentPrompt);
      el('activeCatBadge').textContent = state.currentPrompt.custom
        ? formatCategoryName('custom')
        : formatCategoryName(state.activeCategory);
    }
    if (state.drawnPenalty) {
      el('penaltyOutput').textContent = formatPenaltyFull(state.drawnPenalty);
    }
  }

  languageSelect.onchange = () => {
    choice = matchLanguage(languageSelect.value);
    try {
      if (choice) localStorage.setItem(langStorageKey, choice);
      else localStorage.removeItem(langStorageKey);
    } catch {}
    if (location.protocol !== 'file:') {
      const url = new URL(location.href);
      url.searchParams.delete('lang');
      history.replaceState(null, '', url);
    }
    translate();
  };
  window.addEventListener('languagechange', () => { if (!choice) translate(); });

  // Deck draw (no repeats until exhausted)
  function drawPrompt() {
    const useCustomOnly = settings.category === 'custom' && customPrompts.length > 0;
    const key = useCustomOnly ? 'custom-only' : `${settings.category}:${customPrompts.length}`;
    if (!deckStates.has(key)) deckStates.set(key, { queue: [], lastId: null });
    const pool = HotWordEngine.buildPool(BUILTIN_PROMPTS, customPrompts, settings.category, useCustomOnly);
    return HotWordEngine.drawFromBag(deckStates.get(key), pool);
  }

  function setWheelUiState(mode) {
    const actions = el('resultActions');
    if (actions) actions.dataset.wheelState = mode;
  }

  function clearRoundTimers() {
    clearTimeout(state.boomGuardTimer);
    clearTimeout(state.autoSpinTimer);
    state.boomGuardTimer = 0;
    state.autoSpinTimer = 0;
  }

  // View switching
  function setPhase(phase) {
    state.phase = phase;
    document.body.dataset.phase = phase;
    el('idleView').hidden = phase !== 'idle';
    el('playView').hidden = !(phase === 'running' || phase === 'paused');
    el('resultView').hidden = phase !== 'exploded';
    el('pausedOverlay').hidden = phase !== 'paused';
    if (phase === 'idle') {
      root.style.setProperty('--tension', '0');
      root.style.setProperty('--beat', '0');
    }
  }

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  }

  function frameLoop(now) {
    if (state.phase !== 'running') {
      state.rafId = 0;
      return;
    }
    const dt = Math.min(250, Math.max(0, now - state.lastTickTs));
    state.lastTickTs = now;
    state.elapsedMs += dt;

    if (state.elapsedMs >= state.durationMs) {
      explodeRound();
      return;
    }

    const hb = HotWordEngine.getHeartbeatState(state.elapsedMs, state.durationMs);
    if (state.elapsedMs >= state.nextBeatAtMs) {
      playLubDub(hb.gain);
      state.beatPulse = 1;
      if (hb.stage === 'critical') vibrate(32);
      else if (hb.stage === 'tense') vibrate(18);
      state.nextBeatAtMs = state.elapsedMs + HotWordEngine.jitterInterval(hb.intervalMs);
    } else {
      state.beatPulse = Math.max(0, state.beatPulse - dt / 240);
    }

    root.style.setProperty('--tension', hb.visualIntensity.toFixed(3));
    root.style.setProperty('--beat', state.beatPulse.toFixed(3));
    state.rafId = requestAnimationFrame(frameLoop);
  }

  function startRound() {
    stopLoop();
    clearRoundTimers();
    ensureAudio(); // Unlock audio immediately on user gesture
    state.activeCategory = settings.category;
    state.currentPrompt = drawPrompt();
    state.passes = 0;
    state.durationMs = HotWordEngine.pickRandomDurationMs(settings.pace);
    state.elapsedMs = 0;
    state.beatPulse = 0.8;
    state.nextBeatAtMs = 120; // Immediate opening lub-dub
    state.drawnPenalty = null;
    state.penaltySpun = false;
    state.wheelSpinning = false;
    state.lastPassTs = 0;
    state.lastTickTs = performance.now();

    el('activeCatBadge').textContent = state.currentPrompt?.custom
      ? formatCategoryName('custom')
      : formatCategoryName(state.activeCategory);
    el('promptText').textContent = formatPromptText(state.currentPrompt);
    el('passCount').textContent = '0';
    el('penaltyOutput').textContent = '—';
    el('spinBtn').disabled = false;
    el('wheelCenterBtn').disabled = false;
    setWheelUiState('idle');
    document.body.classList.remove('boom-shake');

    setPhase('running');
    state.rafId = requestAnimationFrame(frameLoop);
  }

  function passBomb() {
    if (state.phase !== 'running') return;
    const now = performance.now();
    if (now - state.lastPassTs < 150) return;
    state.lastPassTs = now;
    ensureAudio();
    state.passes += 1;
    el('passCount').textContent = String(state.passes);
    playPassChime();
    vibrate(20);
    // Keep same prompt OR advance? In classic Hot Word pass-the-bomb, one prompt stays for the whole table until someone explodes!
    // Give subtle visual confirmation pulse on the card without changing the prompt or revealing time.
    const card = document.querySelector('.prompt-card');
    if (card) {
      card.animate([
        { transform: 'scale(0.96)' },
        { transform: 'scale(1.015)' },
        { transform: 'scale(1)' }
      ], { duration: 150, easing: 'ease-out' });
    }
  }

  function skipPromptInRound() {
    if (state.phase !== 'paused') return;
    state.currentPrompt = drawPrompt();
    el('promptText').textContent = formatPromptText(state.currentPrompt);
    el('activeCatBadge').textContent = state.currentPrompt?.custom
      ? formatCategoryName('custom')
      : formatCategoryName(state.activeCategory);
    resumeRound();
    showToast(isZhUI() ? '已換下一題！' : 'Switched to a new prompt!');
  }

  function pauseRound() {
    if (state.phase !== 'running') return;
    stopLoop();
    setPhase('paused');
  }

  function resumeRound() {
    if (state.phase !== 'paused') return;
    ensureAudio();
    state.lastTickTs = performance.now();
    setPhase('running');
    state.rafId = requestAnimationFrame(frameLoop);
  }

  function endRoundToIdle() {
    stopLoop();
    clearRoundTimers();
    state.wheelSpinning = false;
    setPhase('idle');
  }

  function explodeRound() {
    stopLoop();
    clearRoundTimers();
    state.elapsedMs = state.durationMs;
    state.boomGuardUntil = performance.now() + 360;
    state.penaltySpun = false;
    state.drawnPenalty = null;
    root.style.setProperty('--tension', '1');
    root.style.setProperty('--beat', '1');
    playBoom();
    vibrate([120, 40, 220]);

    el('finalPrompt').textContent = formatPromptText(state.currentPrompt);
    el('finalPasses').textContent = String(state.passes);
    el('finalTime').textContent = (state.durationMs / 1000).toFixed(1) + 's';
    el('penaltyOutput').textContent = '—';
    el('nextRoundBtn').disabled = true;
    el('spinBtn').disabled = false;
    el('wheelCenterBtn').disabled = false;
    setWheelUiState('idle');

    setPhase('exploded');
    document.body.classList.remove('boom-shake');
    void document.body.offsetWidth;
    document.body.classList.add('boom-shake');

    state.boomGuardTimer = setTimeout(() => {
      el('nextRoundBtn').disabled = false;
    }, 360);

    // Automatically spin the penalty wheel right after the boom shake settles.
    state.autoSpinTimer = setTimeout(() => {
      if (state.phase === 'exploded' && !state.wheelSpinning && !state.penaltySpun) {
        spinPenaltyWheel();
      }
    }, 480);
  }

  // Penalty Wheel Spin
  function spinPenaltyWheel() {
    if (state.wheelSpinning || state.phase !== 'exploded') return;
    clearTimeout(state.autoSpinTimer);
    state.autoSpinTimer = 0;
    ensureAudio();
    state.wheelSpinning = true;
    setWheelUiState('spinning');
    const spinBtn = el('spinBtn');
    const hubBtn = el('wheelCenterBtn');
    spinBtn.disabled = true;
    hubBtn.disabled = true;

    const svg = el('wheelSvg');
    const items = HotWordEngine.PENALTIES;
    const startDeg = state.wheelDeg;
    const { targetIndex, nextDeg } = HotWordEngine.computeWheelSpin(startDeg, items.length);
    const totalDelta = nextDeg - startDeg;
    const duration = 2200;
    const startTs = performance.now();
    state.lastTickSeg = HotWordEngine.segmentUnderPointer(startDeg, items.length);

    function step(now) {
      if (state.phase !== 'exploded') {
        state.wheelSpinning = false;
        spinBtn.disabled = false;
        hubBtn.disabled = false;
        return;
      }
      const t = Math.min(1, (now - startTs) / duration);
      // Smooth cubic ease-out deceleration
      const eased = 1 - Math.pow(1 - t, 3.2);
      const deg = startDeg + totalDelta * eased;
      state.wheelDeg = deg;
      svg.style.transform = `rotate(${deg.toFixed(2)}deg)`;

      const seg = HotWordEngine.segmentUnderPointer(deg, items.length);
      if (seg !== state.lastTickSeg) {
        state.lastTickSeg = seg;
        playTick();
        vibrate(8);
      }

      if (t < 1) {
        requestAnimationFrame(step);
      } else {
        state.wheelSpinning = false;
        state.penaltySpun = true;
        spinBtn.disabled = false;
        hubBtn.disabled = false;
        state.drawnPenalty = items[targetIndex];
        el('penaltyOutput').textContent = formatPenaltyFull(state.drawnPenalty);
        setWheelUiState('done');
        vibrate(35);
      }
    }
    requestAnimationFrame(step);
  }

  // Sharing (R053: result screen report + Help top link)
  async function shareText(text, okLabel) {
    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast(okLabel);
      return;
    } catch {}
    // Fallback copy via temporary textarea
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch {}
    ta.remove();
    showToast(copied ? okLabel : text.slice(0, 60));
  }

  function shareReport() {
    const report = HotWordEngine.formatShareReport({
      passes: state.passes,
      elapsedSec: state.durationMs / 1000,
      promptText: formatPromptText(state.currentPrompt),
      penaltyText: state.drawnPenalty ? formatPenaltyFull(state.drawnPenalty) : '',
      isZh: isZhUI()
    });
    shareText(report, isZhUI() ? '已複製戰報！' : 'Report copied!');
  }

  function shareAppLink() {
    const text = isZhUI()
      ? `傳話炸彈 Hot Word — 聚會 1 秒開局，隱藏倒數心跳炸彈：${HotWordEngine.PUBLIC_URL}`
      : `Hot Word — zero-setup pass-the-phone party bomb game: ${HotWordEngine.PUBLIC_URL}`;
    shareText(text, isZhUI() ? '已複製遊戲連結！' : 'Link copied!');
  }

  // Wire controls
  el('muteBtn').onclick = () => {
    settings.muted = !settings.muted;
    persistSettings();
    renderMute();
    if (!settings.muted) {
      ensureAudio();
      playPassChime();
    }
    el('muteBtn').blur();
  };

  el('help').onclick = () => {
    el('customInput').value = settings.customRaw;
    el('vibrateToggle').checked = settings.vibrate;
    updateCustomStatus();
    dialog.showModal();
  };

  for (const btn of document.querySelectorAll('#paceControl .seg-btn')) {
    btn.onclick = () => {
      settings.pace = btn.dataset.pace;
      persistSettings();
      renderPace();
    };
  }

  el('startBtn').onclick = startRound;
  el('passBtn').onclick = passBomb;
  el('pauseBtn').onclick = pauseRound;
  el('resumeBtn').onclick = resumeRound;
  el('skipPromptBtn').onclick = skipPromptInRound;
  el('endRoundBtn').onclick = endRoundToIdle;
  el('nextRoundBtn').onclick = () => {
    if (performance.now() < state.boomGuardUntil) return;
    startRound();
  };
  el('spinBtn').onclick = spinPenaltyWheel;
  el('wheelCenterBtn').onclick = spinPenaltyWheel;
  el('shareResultBtn').onclick = shareReport;
  el('shareAppBtn').onclick = shareAppLink;
  el('backSetupBtn').onclick = endRoundToIdle;

  el('testSoundBtn').onclick = () => {
    if (settings.muted) {
      settings.muted = false;
      persistSettings();
      renderMute();
    }
    ensureAudio();
    playLubDub(0.55);
  };

  el('vibrateToggle').onchange = () => {
    settings.vibrate = el('vibrateToggle').checked;
    persistSettings();
    if (settings.vibrate) vibrate(24);
  };

  function saveCustomPromptsFromInput(autoSaved = false) {
    const raw = el('customInput').value;
    settings.customRaw = raw;
    customPrompts = HotWordEngine.parseCustomPrompts(raw);
    if (customPrompts.length === 0 && settings.category === 'custom') {
      settings.category = 'mixed';
      settings.customOnly = false;
    }
    deckStates.clear();
    persistSettings();
    renderCategories();
    const msg = isZhUI()
      ? (autoSaved ? `已自動儲存 ${customPrompts.length} 題自訂題目` : `已儲存 ${customPrompts.length} 題自訂題目`)
      : (autoSaved ? `Auto-saved ${customPrompts.length} custom prompts` : `Saved ${customPrompts.length} custom prompts`);
    updateCustomStatus(msg);
    if (autoSaved) showToast(msg);
  }

  el('customInput').addEventListener('input', () => {
    updateCustomStatus();
  });

  el('saveCustomBtn').onclick = () => {
    saveCustomPromptsFromInput(false);
  };

  el('customClearBtn').onclick = () => {
    const prevRaw = settings.customRaw;
    const prevCategory = settings.category;
    const prevHadContent = prevRaw.trim().length > 0 || el('customInput').value.trim().length > 0;
    const draftRaw = el('customInput').value;
    settings.customRaw = '';
    settings.customOnly = false;
    if (settings.category === 'custom') settings.category = 'mixed';
    customPrompts = [];
    el('customInput').value = '';
    deckStates.clear();
    persistSettings();
    renderCategories();
    const clearedMsg = isZhUI() ? '已清空自訂題目' : 'Custom prompts cleared';
    updateCustomStatus(clearedMsg);
    if (prevHadContent) {
      showToast(clearedMsg, {
        actionLabel: messages[getLang()]?.undoLabel || (isZhUI() ? '復原' : 'Undo'),
        onAction: () => {
          settings.customRaw = prevRaw || draftRaw;
          customPrompts = HotWordEngine.parseCustomPrompts(settings.customRaw);
          if (prevCategory === 'custom' && customPrompts.length > 0) {
            settings.category = 'custom';
            settings.customOnly = true;
          }
          el('customInput').value = settings.customRaw;
          deckStates.clear();
          persistSettings();
          renderCategories();
          updateCustomStatus(isZhUI() ? `已復原 ${customPrompts.length} 題` : `Restored ${customPrompts.length} prompts`);
        }
      });
    }
  };

  dialog.addEventListener('close', () => {
    const draft = el('customInput').value;
    if (draft !== settings.customRaw && draft.trim().length > 0) {
      saveCustomPromptsFromInput(true);
    }
  });

  el('reloadBtn').onclick = () => {
    el('errorBanner').hidden = true;
    endRoundToIdle();
    translate();
  };
  el('resetDataBtn').onclick = () => {
    try {
      localStorage.removeItem(HotWordEngine.STORAGE_KEY);
      localStorage.removeItem(langStorageKey);
    } catch {}
    Object.assign(settings, HotWordEngine.DEFAULT_SETTINGS);
    customPrompts = [];
    choice = undefined;
    deckStates.clear();
    el('errorBanner').hidden = true;
    endRoundToIdle();
    translate();
    showToast(isZhUI() ? '已重設設定' : 'Settings reset');
  };

  // Auto-pause on background / screen lock so bombs never blow up unseen
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.phase === 'running') {
      pauseRound();
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', e => {
    if (e.target instanceof Element && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (dialog.open) return;
    if (e.key === '?' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      el('help').click();
    } else if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey) {
      el('muteBtn').click();
    } else if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey) {
      if (state.phase === 'running') pauseRound();
      else if (state.phase === 'paused') resumeRound();
    } else if ((e.key === ' ' || e.key === 'Enter') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const targetBtn = e.target instanceof Element ? e.target.closest('button') : null;
      if (state.phase === 'running') {
        if (targetBtn && ['muteBtn', 'pauseBtn', 'help'].includes(targetBtn.id)) {
          targetBtn.blur();
        } else if (targetBtn && targetBtn.id !== 'passBtn') {
          return;
        }
        e.preventDefault();
        passBomb();
      } else if (targetBtn) {
        return;
      } else if (state.phase === 'idle') {
        e.preventDefault();
        startRound();
      } else if (state.phase === 'exploded') {
        if (!state.penaltySpun && !state.wheelSpinning) {
          e.preventDefault();
          spinPenaltyWheel();
        } else if (state.penaltySpun && performance.now() >= state.boomGuardUntil) {
          e.preventDefault();
          startRound();
        }
      }
    }
  });

  // Initial render
  translate();
  setPhase('idle');
})();
