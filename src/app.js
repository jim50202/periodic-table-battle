(function (global) {
  'use strict';

  const SCORE_CORRECT_BASE = 10;
  const SPEED_BONUS_MAX = 10;
  const COMBO_STEP_BONUS = 2;
  const COMBO_BONUS_MAX = 10;
  const SCORE_WRONG = -5;
  const SCORE_MIN = 0;
  const FEEDBACK_DELAY_MS = 680;
  const HAS_POINTER_EVENTS = typeof global.PointerEvent !== 'undefined';

  // v9 雙人模式隱藏平衡參數（不顯示於規則說明）
  const ASSIST_DEFICIT_THRESHOLD = 50;
  const INTERFERENCE_LEAD_THRESHOLD = 70;
  const INTERFERENCE_COOLDOWN_MS = 10000;
  const INTERFERENCE_PENALTY_RATIO = 0.25;
  const INTERFERENCE_PENALTY_MIN = 15;
  const INTERFERENCE_PENALTY_MAX = 40;

  // ====== 零外部依賴離線音效合成器（相容 macOS Safari 與 Android Chrome 自動播放政策） ======
  const SoundFX = (function () {
    let ctx = null;
    let enabled = true;
    let unlocked = false;

    function ensureCtx() {
      if (!enabled) return null;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!ctx) {
        try {
          ctx = new AudioCtx();
        } catch (e) {
          return null;
        }
      }
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          const p = ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
      return ctx;
    }

    // 必須在使用者點擊「開始對戰」或「音效」的手勢中同步呼叫，以解鎖 macOS Safari / Android 音效
    function unlock() {
      const c = ensureCtx();
      if (!c || unlocked) return;
      try {
        const buffer = c.createBuffer(1, 1, 22050);
        const src = c.createBufferSource();
        src.buffer = buffer;
        src.connect(c.destination);
        if (typeof src.start === 'function') src.start(0);
        unlocked = true;
      } catch (e) {}
    }

    function tone(freq, duration, type, volume, startOffset, endFreq) {
      const c = ensureCtx();
      if (!c) return;
      try {
        const now = c.currentTime + (startOffset || 0);
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, now);
        if (endFreq && endFreq > 0) {
          osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
        }
        gain.gain.setValueAtTime(volume || 0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(now);
        osc.stop(now + duration);
      } catch (e) {}
    }

    function noiseBurst(duration, volume, filterFreq, startOffset) {
      const c = ensureCtx();
      if (!c) return;
      try {
        const now = c.currentTime + (startOffset || 0);
        const length = Math.max(1, Math.floor(c.sampleRate * duration));
        const buffer = c.createBuffer(1, length, c.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
        const src = c.createBufferSource();
        src.buffer = buffer;
        const filter = c.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(filterFreq || 900, now);
        filter.Q.setValueAtTime(1.4, now);
        const gain = c.createGain();
        gain.gain.setValueAtTime(volume || 0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        src.connect(filter);
        filter.connect(gain);
        gain.connect(c.destination);
        src.start(now);
        src.stop(now + duration);
      } catch (e) {}
    }

    return {
      isEnabled: function () { return enabled; },
      unlock: unlock,
      toggle: function () {
        enabled = !enabled;
        if (enabled) unlock();
        return enabled;
      },
      playCorrect: function () {
        tone(587.33, 0.09, 'triangle', 0.14, 0);
        tone(880, 0.16, 'triangle', 0.15, 0.07);
      },
      playWrong: function () {
        tone(210, 0.14, 'sawtooth', 0.12, 0);
        tone(155, 0.18, 'sawtooth', 0.11, 0.09);
      },
      playTimeout: function () {
        tone(330, 0.1, 'square', 0.08, 0);
        tone(262, 0.16, 'square', 0.08, 0.1);
      },
      playTick: function () {
        tone(760, 0.05, 'sine', 0.08, 0);
      },
      playFinish: function () {
        tone(523.25, 0.12, 'triangle', 0.15, 0);
        tone(659.25, 0.12, 'triangle', 0.15, 0.11);
        tone(783.99, 0.14, 'triangle', 0.16, 0.22);
        tone(1046.5, 0.32, 'triangle', 0.18, 0.34);
      },
      // ====== v9 雙人 8-bit 像素賽車音效 ======
      playRaceStart: function () {
        tone(440, 0.08, 'square', 0.09, 0);
        tone(587.33, 0.08, 'square', 0.09, 0.1);
        tone(880, 0.22, 'square', 0.11, 0.2);
      },
      playNitro: function (combo) {
        const boost = Math.min(260, (combo || 1) * 32);
        tone(420 + boost, 0.11, 'square', 0.09, 0, 760 + boost);
        tone(660 + boost, 0.14, 'triangle', 0.12, 0.06, 980 + boost);
      },
      playBrake: function () {
        tone(240, 0.14, 'sawtooth', 0.11, 0, 120);
        noiseBurst(0.14, 0.09, 1400, 0.02);
      },
      playSkid: function () {
        noiseBurst(0.38, 0.14, 1750, 0);
        tone(620, 0.16, 'sawtooth', 0.08, 0, 290);
        tone(480, 0.22, 'square', 0.07, 0.14, 190);
      },
      playCrash: function () {
        tone(150, 0.24, 'square', 0.16, 0, 42);
        noiseBurst(0.36, 0.2, 620, 0);
        noiseBurst(0.22, 0.15, 2100, 0.05);
        tone(310, 0.15, 'sawtooth', 0.09, 0.12, 95);
      },
      playOverheat: function () {
        tone(280, 0.12, 'sawtooth', 0.11, 0, 140);
        tone(210, 0.13, 'sawtooth', 0.1, 0.14, 95);
        tone(160, 0.18, 'square', 0.09, 0.28, 70);
        noiseBurst(0.34, 0.1, 950, 0.06);
      }
    };
  })();

  // ====== 跨瀏覽器全螢幕工具（支援 Android Chrome 與 macOS Safari WebKit） ======
  const FullscreenHelper = (function () {
    const doc = document;
    const root = doc.documentElement;

    function isSupported() {
      return Boolean(
        root.requestFullscreen ||
        root.webkitRequestFullscreen ||
        root.mozRequestFullScreen ||
        root.msRequestFullscreen
      );
    }

    function isActive() {
      return Boolean(
        doc.fullscreenElement ||
        doc.webkitFullscreenElement ||
        doc.mozFullScreenElement ||
        doc.msFullscreenElement
      );
    }

    function toggle() {
      try {
        if (!isActive()) {
          const req =
            root.requestFullscreen ||
            root.webkitRequestFullscreen ||
            root.mozRequestFullScreen ||
            root.msRequestFullscreen;
          if (req) {
            const p = req.call(root);
            if (p && typeof p.catch === 'function') p.catch(function () {});
          }
        } else {
          const exit =
            doc.exitFullscreen ||
            doc.webkitExitFullscreen ||
            doc.mozCancelFullScreen ||
            doc.msExitFullscreen;
          if (exit) {
            const p = exit.call(doc);
            if (p && typeof p.catch === 'function') p.catch(function () {});
          }
        }
      } catch (e) {}
    }

    return {
      isSupported: isSupported,
      isActive: isActive,
      toggle: toggle
    };
  })();


  // ====== 單人模式歷史最高分紀錄存取（依「難度＋固定時間」分別保存，支援 file:// 與無痕模式安全降級） ======
  const SoloRecordStore = (function () {
    const STORAGE_KEY = 'periodic_battle_solo_records_v1';
    let memoryCache = {};

    function readAll() {
      try {
        if (global.localStorage) {
          const raw = global.localStorage.getItem(STORAGE_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              memoryCache = parsed;
              return parsed;
            }
          }
        }
      } catch (e) {}
      return memoryCache;
    }

    function writeAll(data) {
      memoryCache = data;
      try {
        if (global.localStorage) {
          global.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        }
      } catch (e) {}
    }

    function makeKey(difficulty, duration) {
      return String(difficulty) + '_' + String(duration);
    }

    return {
      get: function (difficulty, duration) {
        const all = readAll();
        return all[makeKey(difficulty, duration)] || null;
      },
      save: function (difficulty, duration, record) {
        const all = Object.assign({}, readAll());
        all[makeKey(difficulty, duration)] = record;
        writeAll(all);
      }
    };
  })();

  // ====== 遊戲設定與狀態 ======
  const config = {
    mode: 'double', // 'double' | 'solo'
    difficulty: 'easy', // 'easy' | 'medium' | 'hard'
    duration: 90,
    questionLimit: 8,
    leftName: '元素藍隊',
    rightName: '元素橘隊',
    soloName: '元素挑戰者'
  };

  function createEmptyTeamState(side) {
    return {
      side: side,
      score: 0,
      combo: 0,
      maxCombo: 0,
      correct: 0,
      wrong: 0,
      timeout: 0,
      deck: [],
      deckIndex: 0,
      currentQuestion: null,
      activeOptions: [],
      locked: true,
      qRemainingMs: config.questionLimit * 1000,
      nextTimerId: null
    };
  }

  const state = {
    running: false,
    paused: false,
    mainRemainingMs: config.duration * 1000,
    lastTickTime: 0,
    lastWholeSecond: config.duration,
    rafId: null,
    mistakes: [],
    wrongElementSummaries: [],
    activeReviewTab: 'elements',
    activeElementFilter: 'all',
    interferenceCooldownUntil: 0,
    interferenceBag: [],
    lastInterferenceType: '',
    teams: {
      left: createEmptyTeamState('left'),
      right: createEmptyTeamState('right')
    }
  };

  // ====== DOM 參照 ======
  const $ = function (id) { return document.getElementById(id); };
  const dom = {
    appShell: $('app-shell'),
    raceStage: $('race-stage'),
    raceCanvasWrap: $('race-canvas-wrap'),
    raceCanvas: $('race-canvas'),
    raceEventBanner: $('race-event-banner'),
    raceLeftLabel: $('race-left-label'),
    raceRightLabel: $('race-right-label'),
    raceLeftSpeed: $('race-left-speed'),
    raceRightSpeed: $('race-right-speed'),
    raceStatusPill: $('race-status-pill'),
    leftColTitle: $('left-col-title'),
    leftPromptDir: $('left-prompt-dir'),
    soloHudBest: $('solo-hud-best'),
    nameSettingLabel: $('name-setting-label'),
    teamNamesDouble: $('team-names-double'),
    teamNamesSolo: $('team-names-solo'),
    inputSoloName: $('input-solo-name'),
    soloBestPreview: $('solo-best-preview'),
    statsCompareDouble: $('stats-compare-double'),
    statsCompareSolo: $('stats-compare-solo'),
    resSoloTitle: $('res-solo-title'),
    resSoloScore: $('res-solo-score'),
    resSoloPlayer: $('res-solo-player'),
    resSoloMaxCombo: $('res-solo-maxcombo'),
    resSoloCorrect: $('res-solo-correct'),
    resSoloWrong: $('res-solo-wrong'),
    resSoloTimeout: $('res-solo-timeout'),
    resSoloAcc: $('res-solo-acc'),
    resBestTitle: $('res-best-title'),
    resBestScore: $('res-best-score'),
    resBestNote: $('res-best-note'),
    resBestStatus: $('res-best-status'),
    resBestCorrect: $('res-best-correct'),
    resBestWrong: $('res-best-wrong'),
    resBestTimeout: $('res-best-timeout'),
    resBestAcc: $('res-best-acc'),
    setupModal: $('setup-modal'),
    pauseModal: $('pause-modal'),
    resultModal: $('result-modal'),
    resultModalTitle: $('result-modal-title'),
    difficultyHudPill: $('difficulty-hud-pill'),
    rulesSummary: $('rules-summary'),
    mainTimerBox: $('main-timer-box'),
    mainTimerValue: $('main-timer-value'),
    btnPause: $('btn-pause'),
    btnSound: $('btn-sound'),
    btnSoundIcon: $('btn-sound-icon'),
    btnSoundText: $('btn-sound-text'),
    btnFullscreen: $('btn-fullscreen'),
    btnFsIcon: $('btn-fs-icon'),
    btnFsText: $('btn-fs-text'),
    btnSetup: $('btn-setup'),
    btnStartMatch: $('btn-start-match'),
    btnResume: $('btn-resume'),
    btnPauseToSetup: $('btn-pause-to-setup'),
    btnRematch: $('btn-rematch'),
    btnResultSetup: $('btn-result-setup'),
    inputLeftName: $('input-left-name'),
    inputRightName: $('input-right-name'),
    winnerBanner: $('winner-banner'),
    tabElements: $('tab-elements'),
    tabDetails: $('tab-details'),
    elementFilterBar: $('element-filter-bar'),
    filterLeftBtn: $('filter-left-btn'),
    filterRightBtn: $('filter-right-btn'),
    wrongElementsPanel: $('wrong-elements-panel'),
    wrongElementsGrid: $('wrong-elements-grid'),
    mistakeList: $('mistake-list'),
    teams: {
      left: {
        name: $('left-team-name'),
        score: $('left-score'),
        combo: $('left-combo'),
        qCounter: $('left-q-counter'),
        tierBadge: $('left-tier-badge'),
        qTimerText: $('left-q-timer-text'),
        qTimerFill: $('left-q-timer-fill'),
        cardBody: $('left-card-body'),
        promptType: $('left-prompt-type'),
        promptMain: $('left-prompt-main'),
        promptNuclide: $('left-prompt-nuclide'),
        nuclideTop: $('left-nuclide-top'),
        nuclideBottom: $('left-nuclide-bottom'),
        nuclideZh: $('left-nuclide-zh'),
        nuclideSym: $('left-nuclide-sym'),
        promptTraits: $('left-prompt-traits'),
        promptSub: $('left-prompt-sub'),
        feedback: $('left-feedback'),
        options: $('left-options'),
        resName: $('res-left-name'),
        resScore: $('res-left-score'),
        resCorrect: $('res-left-correct'),
        resWrong: $('res-left-wrong'),
        resTimeout: $('res-left-timeout'),
        resAcc: $('res-left-acc')
      },
      right: {
        name: $('right-team-name'),
        score: $('right-score'),
        combo: $('right-combo'),
        qCounter: $('right-q-counter'),
        tierBadge: $('right-tier-badge'),
        qTimerText: $('right-q-timer-text'),
        qTimerFill: $('right-q-timer-fill'),
        cardBody: $('right-card-body'),
        promptType: $('right-prompt-type'),
        promptMain: $('right-prompt-main'),
        promptNuclide: $('right-prompt-nuclide'),
        nuclideTop: $('right-nuclide-top'),
        nuclideBottom: $('right-nuclide-bottom'),
        nuclideZh: $('right-nuclide-zh'),
        nuclideSym: $('right-nuclide-sym'),
        promptTraits: $('right-prompt-traits'),
        promptSub: $('right-prompt-sub'),
        feedback: $('right-feedback'),
        options: $('right-options'),
        resName: $('res-right-name'),
        resScore: $('res-right-score'),
        resCorrect: $('res-right-correct'),
        resWrong: $('res-right-wrong'),
        resTimeout: $('res-right-timeout'),
        resAcc: $('res-right-acc')
      }
    }
  };

  // ====== v9 雙人對戰限定：16-bit 像素賽車競速引擎（純原生 Canvas 零外部依賴） ======
  const PixelRaceEngine = (function () {
    const LOGICAL_H = 64;
    let logicalW = 360;
    const LANE_Y = { left: 24, right: 44 };

    // 26×12 16-bit 俯側視 F1 像素賽車精靈圖
    const CAR_SPRITE = [
      '.....KKKK........KKKK.....',
      '....KTTKKK......KKTTK.....',
      '..KKK111KKKKKKKKK111KK....',
      '.K31111111111111111111K...',
      '.K32HH111WWVVW1111HH211K..',
      '.K321111WWVVVVW11111111LK.',
      '.K32HH111WWVVW1111HH2111LK',
      '.K321111111111111111111LK.',
      '.KR22222222222222222222K..',
      '..KKK333KKKKKKKKK333KK....',
      '....KTTKKK......KKTTK.....',
      '.....KKKK........KKKK.....'
    ];

    const CAR_PALETTES = {
      left: {
        K: '#090d16',
        1: '#38bdf8',
        2: '#0284c7',
        3: '#0369a1',
        H: '#e0f2fe',
        W: '#0f172a',
        V: '#f8fafc',
        L: '#fef08a',
        R: '#ef4444'
      },
      right: {
        K: '#090d16',
        1: '#fb923c',
        2: '#ea580c',
        3: '#9a3412',
        H: '#ffedd5',
        W: '#0f172a',
        V: '#fef08a',
        L: '#fef08a',
        R: '#ef4444'
      }
    };

    // 3×5 迷你像素字體（用於賽道旁化學元素路牌）
    const MINI_FONT = {
      H: ['101', '101', '111', '101', '101'],
      E: ['111', '100', '110', '100', '111'],
      C: ['111', '100', '100', '100', '111'],
      N: ['101', '111', '111', '101', '101'],
      O: ['111', '101', '101', '101', '111'],
      A: ['010', '101', '111', '101', '101'],
      M: ['101', '111', '101', '101', '101'],
      G: ['111', '100', '101', '101', '111'],
      L: ['100', '100', '100', '100', '111'],
      F: ['111', '100', '110', '100', '100'],
      U: ['101', '101', '101', '101', '111'],
      Z: ['111', '001', '010', '100', '111'],
      S: ['111', '100', '111', '001', '111'],
      K: ['101', '110', '100', '110', '101'],
      P: ['111', '101', '111', '100', '100'],
      I: ['111', '010', '010', '010', '111']
    };

    const SIGN_ELEMENTS = ['H', 'HE', 'C', 'N', 'O', 'NA', 'MG', 'AL', 'CL', 'FE', 'CU', 'ZN', 'AG', 'AU', 'K', 'CA'];

    let scrollX = 0;
    let wheelClock = 0;
    let particles = [];
    let skidMarks = [];
    let oilPuddle = null;
    let activeHazard = null;
    let bannerTimerId = null;
    let shakeTimerId = null;
    let finishedCelebration = false;
    let hudThrottleMs = 0;

    function makeCarState(side) {
      return {
        side: side,
        x: 150,
        y: LANE_Y[side],
        angle: 0,
        boostMs: 0,
        boostLevel: 1,
        brakeMs: 0,
        slipstreamMs: 0,
        displaySpeed: 140
      };
    }

    const cars = {
      left: makeCarState('left'),
      right: makeCarState('right')
    };

    function syncCanvasResolution() {
      if (!dom.raceCanvas || !dom.raceCanvasWrap) return;
      const rect = dom.raceCanvasWrap.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 20) {
        const targetW = Math.max(240, Math.min(440, Math.round(LOGICAL_H * (rect.width / rect.height))));
        if (targetW !== logicalW || dom.raceCanvas.width !== targetW || dom.raceCanvas.height !== LOGICAL_H) {
          logicalW = targetW;
          dom.raceCanvas.width = logicalW;
          dom.raceCanvas.height = LOGICAL_H;
        }
      }
    }

    function computeTargetX(side) {
      const diff = state.teams.left.score - state.teams.right.score;
      const signedDiff = side === 'left' ? diff : -diff;
      const baseCenter = logicalW * 0.46;
      const maxSpan = logicalW * 0.30;
      const norm = Math.tanh(signedDiff / 95);
      const x = baseCenter + norm * maxSpan;
      return Math.max(30, Math.min(logicalW - 44, x));
    }

    function spawnParticle(x, y, vx, vy, color, size, lifeMs, gravity) {
      if (particles.length > 160) particles.shift();
      particles.push({
        x: x,
        y: y,
        vx: vx,
        vy: vy,
        color: color,
        size: size || 2,
        life: lifeMs,
        maxLife: lifeMs,
        gravity: gravity || 0
      });
    }

    function hideEventBanner() {
      if (bannerTimerId !== null) {
        clearTimeout(bannerTimerId);
        bannerTimerId = null;
      }
      if (dom.raceEventBanner) {
        dom.raceEventBanner.classList.add('is-hidden');
        dom.raceEventBanner.className = 'race-event-banner is-hidden';
      }
    }

    function showEventBanner(text, variantClass, durationMs) {
      if (!dom.raceEventBanner) return;
      if (bannerTimerId !== null) clearTimeout(bannerTimerId);
      dom.raceEventBanner.textContent = text;
      dom.raceEventBanner.className = 'race-event-banner ' + (variantClass || '');
      bannerTimerId = setTimeout(function () {
        bannerTimerId = null;
        if (dom.raceEventBanner) dom.raceEventBanner.classList.add('is-hidden');
      }, durationMs || 2200);
    }

    function triggerShake() {
      if (!dom.raceCanvasWrap) return;
      dom.raceCanvasWrap.classList.remove('is-shaking');
      void dom.raceCanvasWrap.offsetWidth;
      dom.raceCanvasWrap.classList.add('is-shaking');
      if (shakeTimerId !== null) clearTimeout(shakeTimerId);
      shakeTimerId = setTimeout(function () {
        shakeTimerId = null;
        if (dom.raceCanvasWrap) dom.raceCanvasWrap.classList.remove('is-shaking');
      }, 760);
    }

    function reset() {
      syncCanvasResolution();
      scrollX = 0;
      wheelClock = 0;
      particles = [];
      skidMarks = [];
      oilPuddle = null;
      activeHazard = null;
      finishedCelebration = false;
      hudThrottleMs = 0;
      hideEventBanner();

      const startX = Math.round(logicalW * 0.42);
      ['left', 'right'].forEach(function (side) {
        cars[side] = makeCarState(side);
        cars[side].x = startX;
      });

      if (dom.raceLeftLabel) dom.raceLeftLabel.textContent = config.leftName;
      if (dom.raceRightLabel) dom.raceRightLabel.textContent = config.rightName;
      updateRaceHUD(true);
      renderFrame();
    }

    function onCorrect(side, combo) {
      const c = cars[side];
      c.boostMs = combo >= 3 ? 950 : 680;
      c.boostLevel = combo >= 4 ? 3 : (combo >= 2 ? 2 : 1);
      c.brakeMs = 0;
      const flameColors = c.boostLevel >= 3
        ? ['#ffffff', '#fef08a', '#c084fc', '#38bdf8']
        : (side === 'left' ? ['#ffffff', '#7dd3fc', '#38bdf8'] : ['#ffffff', '#fef08a', '#fb923c']);
      for (let i = 0; i < 8; i++) {
        spawnParticle(
          c.x - 14,
          c.y + (Math.random() - 0.5) * 6,
          -(45 + Math.random() * 55),
          (Math.random() - 0.5) * 18,
          flameColors[i % flameColors.length],
          i % 2 === 0 ? 2 : 1,
          260 + Math.random() * 180
        );
      }
    }

    function onWrong(side) {
      const c = cars[side];
      c.brakeMs = 640;
      c.boostMs = 0;
      for (let i = 0; i < 7; i++) {
        spawnParticle(
          c.x - 10 + Math.random() * 6,
          c.y + (Math.random() > 0.5 ? 5 : -5),
          -(22 + Math.random() * 26),
          (Math.random() - 0.5) * 14,
          i % 2 === 0 ? '#cbd5e1' : '#94a3b8',
          2,
          340 + Math.random() * 180
        );
      }
    }

    function triggerHazard(type, victimSide, penaltyPoints) {
      const otherSide = victimSide === 'left' ? 'right' : 'left';
      const victimName = victimSide === 'left' ? config.leftName : config.rightName;
      const durationMs = type === 'collision' ? 2350 : 2150;

      activeHazard = {
        type: type,
        victim: victimSide,
        other: otherSide,
        elapsed: 0,
        duration: durationMs,
        impactDone: false,
        startVictimX: cars[victimSide].x,
        startOtherX: cars[otherSide].x
      };

      cars[victimSide].boostMs = 0;
      cars[victimSide].brakeMs = 900;

      if (type === 'spinout') {
        showEventBanner('🌀 過彎失速打滑！' + victimName + ' -' + penaltyPoints + ' 分', 'is-spin', durationMs);
        SoundFX.playSkid();
        triggerShake();
      } else if (type === 'collision') {
        showEventBanner('💥 失控與對方車對撞！' + victimName + ' -' + penaltyPoints + ' 分', 'is-crash', durationMs);
        SoundFX.playSkid();
      } else if (type === 'oil') {
        oilPuddle = {
          x: Math.min(logicalW - 18, cars[victimSide].x + 28),
          y: LANE_Y[victimSide]
        };
        showEventBanner('🛢 壓到路面油漬甩尾！' + victimName + ' -' + penaltyPoints + ' 分', 'is-oil', durationMs);
        SoundFX.playSkid();
        triggerShake();
      } else if (type === 'overheat') {
        showEventBanner('🔥 引擎過熱冒黑煙！' + victimName + ' -' + penaltyPoints + ' 分', 'is-overheat', durationMs);
        SoundFX.playOverheat();
        triggerShake();
      }
    }

    function triggerFinishConfetti() {
      finishedCelebration = true;
      const palette = ['#38bdf8', '#fb923c', '#facc15', '#4ade80', '#f43f5e', '#ffffff'];
      for (let i = 0; i < 42; i++) {
        spawnParticle(
          logicalW * (0.25 + Math.random() * 0.6),
          6 + Math.random() * 20,
          (Math.random() - 0.5) * 45,
          12 + Math.random() * 28,
          palette[i % palette.length],
          2,
          1200 + Math.random() * 600,
          18
        );
      }
      renderFrame();
    }

    function updateRaceHUD(force) {
      if (!dom.raceStatusPill || !dom.raceLeftSpeed || !dom.raceRightSpeed) return;
      const L = state.teams.left;
      const R = state.teams.right;
      const diff = L.score - R.score;
      const isFinalLap = state.running && state.mainRemainingMs <= 10000;

      dom.raceStatusPill.classList.remove('is-left-lead', 'is-right-lead', 'is-final-lap');
      if (isFinalLap) {
        dom.raceStatusPill.classList.add('is-final-lap');
        if (diff > 0) {
          dom.raceStatusPill.textContent = '🏁 最後衝刺！' + config.leftName + ' +' + diff;
        } else if (diff < 0) {
          dom.raceStatusPill.textContent = '🏁 最後衝刺！' + config.rightName + ' +' + Math.abs(diff);
        } else {
          dom.raceStatusPill.textContent = '🏁 最後衝刺！平手決戰';
        }
      } else if (diff > 0) {
        dom.raceStatusPill.classList.add('is-left-lead');
        dom.raceStatusPill.textContent = '🏎 ' + config.leftName + ' 領先 +' + diff + ' 分';
      } else if (diff < 0) {
        dom.raceStatusPill.classList.add('is-right-lead');
        dom.raceStatusPill.textContent = '🏎 ' + config.rightName + ' 領先 +' + Math.abs(diff) + ' 分';
      } else {
        dom.raceStatusPill.textContent = '🏁 雙車並駕齊驅';
      }

      ['left', 'right'].forEach(function (side) {
        const c = cars[side];
        const chip = side === 'left' ? dom.raceLeftSpeed : dom.raceRightSpeed;
        const isVictim = activeHazard && activeHazard.victim === side;
        chip.textContent = Math.round(c.displaySpeed) + ' KM/H';
        chip.classList.toggle('is-turbo', !isVictim && (c.boostMs > 0 || c.slipstreamMs > 0));
        chip.classList.toggle('is-hazard', Boolean(isVictim || c.brakeMs > 0));
      });
    }

    function update(deltaMs) {
      if (config.mode !== 'double') return;
      syncCanvasResolution();
      const dt = Math.min(0.05, deltaMs / 1000);
      const trackSpeed = state.running ? 118 : 26;
      scrollX = (scrollX + trackSpeed * dt) % 100000;
      wheelClock += deltaMs;

      // 更新粒子
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= deltaMs;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.gravity) p.vy += p.gravity * dt;
      }

      // 更新胎痕捲動
      for (let i = skidMarks.length - 1; i >= 0; i--) {
        const s = skidMarks[i];
        s.x -= trackSpeed * dt;
        s.life -= deltaMs;
        if (s.life <= 0 || s.x < -20) skidMarks.splice(i, 1);
      }

      // 更新油漬捲動
      if (oilPuddle) {
        oilPuddle.x -= trackSpeed * dt;
        if (oilPuddle.x < -26) oilPuddle = null;
      }

      // 基礎車輛平滑追隨分數差
      ['left', 'right'].forEach(function (side) {
        const c = cars[side];
        if (c.boostMs > 0) c.boostMs = Math.max(0, c.boostMs - deltaMs);
        if (c.brakeMs > 0) c.brakeMs = Math.max(0, c.brakeMs - deltaMs);
        if (c.slipstreamMs > 0) c.slipstreamMs = Math.max(0, c.slipstreamMs - deltaMs);

        const targetX = computeTargetX(side)
          + (c.boostMs > 0 ? 11 * (c.boostMs / 750) : 0)
          + (c.slipstreamMs > 0 ? 10 * (c.slipstreamMs / 900) : 0)
          - (c.brakeMs > 0 ? 8 * (c.brakeMs / 640) : 0);

        c.x += (targetX - c.x) * Math.min(1, dt * 4.2);
        c.y += (LANE_Y[side] - c.y) * Math.min(1, dt * 7);
        c.angle *= Math.max(0, 1 - dt * 10);

        const combo = state.teams[side].combo || 0;
        let targetSpeed = 148 + Math.min(55, combo * 10);
        if (c.boostMs > 0) targetSpeed += 72 + c.boostLevel * 18;
        if (c.slipstreamMs > 0) targetSpeed += 58;
        if (c.brakeMs > 0) targetSpeed = 82;
        if (activeHazard && activeHazard.victim === side) targetSpeed = 54;
        c.displaySpeed += (targetSpeed - c.displaySpeed) * Math.min(1, dt * 7);

        // 持續噴出微弱氮氣粒子
        if (c.boostMs > 0 && Math.random() < 0.65) {
          spawnParticle(
            c.x - 14,
            c.y + (Math.random() - 0.5) * 4,
            -60 - Math.random() * 30,
            (Math.random() - 0.5) * 10,
            c.boostLevel >= 3 ? '#facc15' : (side === 'left' ? '#7dd3fc' : '#fdba74'),
            2,
            190
          );
        }
      });

      // 處理 4 種隱藏干擾事件動態演出
      if (activeHazard) {
        activeHazard.elapsed += deltaMs;
        const p = Math.min(1, activeHazard.elapsed / activeHazard.duration);
        const vCar = cars[activeHazard.victim];
        const oCar = cars[activeHazard.other];
        const baseVY = LANE_Y[activeHazard.victim];
        const baseOY = LANE_Y[activeHazard.other];

        if (activeHazard.type === 'spinout') {
          // 過彎失速打滑：360°×2 甩尾打轉＋白煙胎痕火星
          const spinPhase = Math.sin(p * Math.PI);
          vCar.angle = p * Math.PI * 4;
          vCar.y = baseVY + Math.sin(p * Math.PI * 3) * 4.5 * spinPhase;
          vCar.x -= 26 * dt * spinPhase;
          if (Math.random() < 0.75) {
            skidMarks.push({ x: vCar.x - 4, y: vCar.y + 4, life: 1100 });
            skidMarks.push({ x: vCar.x - 4, y: vCar.y - 4, life: 1100 });
            spawnParticle(
              vCar.x + (Math.random() - 0.5) * 10,
              vCar.y + (Math.random() - 0.5) * 8,
              -30 - Math.random() * 25,
              (Math.random() - 0.5) * 26,
              Math.random() < 0.3 ? '#facc15' : '#e2e8f0',
              2,
              320
            );
          }
        } else if (activeHazard.type === 'collision') {
          // 與對方車對撞：先切入對方車道撞擊爆火花，領先車彈飛打轉，落後車無傷順勢尾流加速
          if (p < 0.35) {
            const k = p / 0.35;
            vCar.y = baseVY + (baseOY - baseVY) * (k * 0.78);
            const meetX = oCar.x + 12;
            vCar.x += (meetX - vCar.x) * Math.min(1, dt * 8);
            vCar.angle = (baseOY > baseVY ? 0.38 : -0.38) * k;
          } else {
            if (!activeHazard.impactDone) {
              activeHazard.impactDone = true;
              SoundFX.playCrash();
              triggerShake();
              oCar.slipstreamMs = 1100;
              const hitX = (vCar.x + oCar.x) * 0.5;
              const hitY = (vCar.y + oCar.y) * 0.5;
              const sparkColors = ['#ffffff', '#fef08a', '#fb923c', '#ef4444'];
              for (let i = 0; i < 24; i++) {
                const ang = (Math.PI * 2 * i) / 24 + Math.random() * 0.25;
                const spd = 25 + Math.random() * 65;
                spawnParticle(
                  hitX,
                  hitY,
                  Math.cos(ang) * spd,
                  Math.sin(ang) * spd,
                  sparkColors[i % sparkColors.length],
                  i % 3 === 0 ? 3 : 2,
                  420 + Math.random() * 240
                );
              }
            }
            const k2 = (p - 0.35) / 0.65;
            const bounce = Math.sin(k2 * Math.PI);
            vCar.y = baseVY + (baseOY - baseVY) * (1 - k2) * 0.55;
            vCar.angle = (1 - k2) * Math.PI * 3.2;
            vCar.x -= 28 * dt * bounce;
            // 落後車無傷順勢衝刺尾流特效
            if (Math.random() < 0.7) {
              spawnParticle(
                oCar.x - 15,
                oCar.y + (Math.random() - 0.5) * 6,
                -75,
                0,
                '#7dd3fc',
                2,
                220
              );
            }
          }
        } else if (activeHazard.type === 'oil') {
          // 路面油漬甩尾：車身劇烈蛇行＋紫黑油滴飛濺
          const wobble = Math.sin(p * Math.PI * 7);
          const env = Math.sin(p * Math.PI);
          vCar.y = baseVY + wobble * 6 * env;
          vCar.angle = wobble * 0.85 * env;
          vCar.x -= 20 * dt * env;
          if (Math.random() < 0.72) {
            skidMarks.push({ x: vCar.x - 5, y: vCar.y + 3, life: 1000 });
            spawnParticle(
              vCar.x - 6,
              vCar.y + (Math.random() - 0.5) * 6,
              -28 - Math.random() * 24,
              (Math.random() - 0.5) * 32,
              Math.random() < 0.55 ? '#6b21a8' : '#1e1b4b',
              2,
              320
            );
          }
        } else if (activeHazard.type === 'overheat') {
          // 引擎過熱冒煙：黑煙與紅橘火星從車頭湧出＋頓挫減速
          const env = Math.sin(p * Math.PI);
          vCar.y = baseVY + (Math.random() - 0.5) * 2.2 * env;
          vCar.angle = (Math.random() - 0.5) * 0.12 * env;
          vCar.x -= 22 * dt * env;
          if (Math.random() < 0.85) {
            spawnParticle(
              vCar.x + 8,
              vCar.y - 2,
              -24 - Math.random() * 20,
              -12 - Math.random() * 18,
              Math.random() < 0.28 ? '#f97316' : (Math.random() < 0.5 ? '#334155' : '#64748b'),
              3,
              420 + Math.random() * 180
            );
          }
        }

        if (activeHazard.elapsed >= activeHazard.duration) {
          vCar.angle = 0;
          vCar.y = baseVY;
          activeHazard = null;
        }
      }

      hudThrottleMs += deltaMs;
      if (hudThrottleMs >= 110) {
        hudThrottleMs = 0;
        updateRaceHUD(false);
      }

      renderFrame();
    }

    function drawMiniWord(ctx, word, startX, startY, color) {
      ctx.fillStyle = color;
      let cursorX = Math.floor(startX);
      for (let i = 0; i < word.length; i++) {
        const glyph = MINI_FONT[word[i]];
        if (!glyph) {
          cursorX += 3;
          continue;
        }
        for (let r = 0; r < glyph.length; r++) {
          for (let c = 0; c < glyph[r].length; c++) {
            if (glyph[r][c] === '1') {
              ctx.fillRect(cursorX + c, startY + r, 1, 1);
            }
          }
        }
        cursorX += 4;
      }
    }

    function drawCarSprite(ctx, car) {
      const palette = CAR_PALETTES[car.side];
      const treadColor = (Math.floor(wheelClock / 70) % 2 === 0) ? '#64748b' : '#1e293b';
      const isOverheating = activeHazard && activeHazard.type === 'overheat' && activeHazard.victim === car.side;
      const flashRed = isOverheating && (Math.floor(wheelClock / 90) % 2 === 0);
      const isBraking = car.brakeMs > 0;
      const spriteW = CAR_SPRITE[0].length;
      const spriteH = CAR_SPRITE.length;
      const halfW = Math.floor(spriteW / 2);
      const halfH = Math.floor(spriteH / 2);

      ctx.save();
      ctx.translate(Math.round(car.x), Math.round(car.y));

      // 車底像素陰影
      ctx.fillStyle = 'rgba(2, 6, 23, 0.55)';
      ctx.fillRect(-halfW + 1, halfH - 2, spriteW - 2, 3);

      if (Math.abs(car.angle) > 0.01) {
        ctx.rotate(car.angle);
      }

      // 氮氣噴射火焰（尾翼後方）
      if (car.boostMs > 0 || car.slipstreamMs > 0) {
        const flameLen = (car.boostLevel >= 3 ? 11 : 7) + (Math.floor(wheelClock / 45) % 4);
        ctx.fillStyle = car.boostLevel >= 3 ? '#facc15' : (car.side === 'left' ? '#38bdf8' : '#fb923c');
        ctx.fillRect(-halfW - flameLen, -2, flameLen, 5);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-halfW - Math.max(3, flameLen - 4), -1, Math.max(3, flameLen - 4), 3);
      }

      for (let r = 0; r < spriteH; r++) {
        const row = CAR_SPRITE[r];
        for (let col = 0; col < spriteW; col++) {
          const ch = row[col];
          if (ch === '.') continue;
          let fill = palette[ch];
          if (ch === 'T') fill = treadColor;
          if (ch === 'R' && isBraking) fill = '#ff3b3b';
          if (flashRed && (ch === '1' || ch === '2')) fill = '#ef4444';
          ctx.fillStyle = fill;
          ctx.fillRect(col - halfW, r - halfH, 1, 1);
        }
      }

      // 煞車紅光暈
      if (isBraking) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.75)';
        ctx.fillRect(-halfW - 2, -2, 2, 5);
      }

      ctx.restore();
    }

    function renderFrame() {
      if (!dom.raceCanvas) return;
      syncCanvasResolution();
      const ctx = dom.raceCanvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;

      const W = logicalW;
      const H = LOGICAL_H;
      const isBend = activeHazard && activeHazard.type === 'spinout';
      const bendShift = isBend ? Math.round(Math.sin((activeHazard.elapsed / activeHazard.duration) * Math.PI) * 3) : 0;

      // 1. 頂部觀眾台／元素路牌緩衝區 (y: 0..10)
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, W, 11);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 9, W, 2);

      // 捲動的元素週期表像素路牌
      const signSpacing = 54;
      const signOffset = Math.floor(scrollX * 0.75) % signSpacing;
      const firstSignIdx = Math.floor((scrollX * 0.75) / signSpacing);
      for (let x = -signOffset, k = 0; x < W + signSpacing; x += signSpacing, k++) {
        const elemSym = SIGN_ELEMENTS[(firstSignIdx + k) % SIGN_ELEMENTS.length];
        const bx = Math.floor(x);
        // 像素招牌框
        ctx.fillStyle = '#020617';
        ctx.fillRect(bx, 1, 18, 9);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(bx + 1, 2, 16, 7);
        ctx.fillStyle = (firstSignIdx + k) % 2 === 0 ? '#38bdf8' : '#fb923c';
        ctx.fillRect(bx + 1, 2, 16, 1);
        const wordW = elemSym.length * 4 - 1;
        drawMiniWord(ctx, elemSym, bx + Math.floor((18 - wordW) / 2), 4, '#f8fafc');
        // 觀眾彩點
        ctx.fillStyle = '#475569';
        ctx.fillRect(bx + 24, 5, 2, 2);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(bx + 29, 4, 2, 2);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(bx + 35, 5, 2, 2);
      }

      // 過彎打滑事件：頂部閃爍黃黑急彎警告箭頭
      if (isBend) {
        const flashOn = Math.floor(wheelClock / 110) % 2 === 0;
        ctx.fillStyle = flashOn ? '#facc15' : '#ef4444';
        for (let cx = 8; cx < W - 8; cx += 28) {
          ctx.fillRect(cx, 2, 6, 2);
          ctx.fillRect(cx + 2, 4, 6, 2);
          ctx.fillRect(cx, 6, 6, 2);
        }
      }

      // 2. 紅白像素路緣（上）
      const curbSeg = 12;
      const curbOff = Math.floor(scrollX) % (curbSeg * 2);
      for (let x = -curbOff; x < W + curbSeg * 2; x += curbSeg) {
        const idx = Math.floor((x + curbOff) / curbSeg);
        ctx.fillStyle = idx % 2 === 0 ? '#ef4444' : '#f8fafc';
        ctx.fillRect(Math.floor(x), 11 + bendShift, curbSeg, 3);
        ctx.fillRect(Math.floor(x), 55 + Math.round(bendShift * 0.5), curbSeg, 3);
      }

      // 3. 柏油賽道本體 (y: 14..54)
      ctx.fillStyle = '#1e2433';
      ctx.fillRect(0, 14 + bendShift, W, 41);
      // 雙車道微色差
      ctx.fillStyle = '#252c3e';
      ctx.fillRect(0, 16 + bendShift, W, 16);
      ctx.fillStyle = '#22293a';
      ctx.fillRect(0, 37 + bendShift, W, 16);

      // 柏油高速捲動微粒質感
      const grainOff = Math.floor(scrollX * 1.15) % 24;
      ctx.fillStyle = '#334155';
      for (let gx = -grainOff; gx < W + 24; gx += 24) {
        ctx.fillRect(gx + 3, 19 + bendShift, 2, 1);
        ctx.fillRect(gx + 14, 28 + bendShift, 3, 1);
        ctx.fillRect(gx + 7, 42 + bendShift, 2, 1);
        ctx.fillRect(gx + 18, 49 + bendShift, 3, 1);
      }

      // 中央虛線分隔線
      const dashSeg = 22;
      const dashOff = Math.floor(scrollX) % dashSeg;
      ctx.fillStyle = '#cbd5e1';
      for (let dx = -dashOff; dx < W + dashSeg; dx += dashSeg) {
        ctx.fillRect(Math.floor(dx), 34 + bendShift, 11, 2);
      }

      // 4. 底部草地肩帶 (y: 58..63)
      ctx.fillStyle = '#14532d';
      ctx.fillRect(0, 58, W, 6);
      const grassOff = Math.floor(scrollX * 0.9) % 16;
      ctx.fillStyle = '#166534';
      for (let gx = -grassOff; gx < W + 16; gx += 16) {
        ctx.fillRect(Math.floor(gx), 59, 8, 2);
        ctx.fillRect(Math.floor(gx) + 4, 61, 8, 2);
      }

      // 5. 最後 10 秒：黑白方格終點線由右方逼近衝刺！
      if ((state.running && state.mainRemainingMs <= 10000) || finishedCelebration) {
        const ratio = finishedCelebration ? 0 : Math.max(0, Math.min(1, state.mainRemainingMs / 10000));
        const leadX = Math.max(cars.left.x, cars.right.x) + 12;
        const finishX = Math.round(leadX + ratio * (W - leadX + 18));
        if (finishX < W + 12) {
          const sq = 4;
          for (let row = 0; row < 11; row++) {
            for (let col = 0; col < 3; col++) {
              ctx.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#090d16';
              ctx.fillRect(finishX + col * sq, 14 + row * sq, sq, sq);
            }
          }
        }
      }

      // 6. 胎痕
      ctx.fillStyle = 'rgba(9, 13, 22, 0.72)';
      for (let i = 0; i < skidMarks.length; i++) {
        ctx.fillRect(Math.round(skidMarks[i].x), Math.round(skidMarks[i].y), 5, 2);
      }

      // 7. 像素油漬潭（oil 事件）
      if (oilPuddle) {
        const ox = Math.round(oilPuddle.x);
        const oy = Math.round(oilPuddle.y);
        ctx.fillStyle = '#090d16';
        ctx.fillRect(ox - 10, oy - 4, 20, 9);
        ctx.fillStyle = '#3b0764';
        ctx.fillRect(ox - 8, oy - 3, 16, 7);
        ctx.fillStyle = '#7e22ce';
        ctx.fillRect(ox - 5, oy - 2, 7, 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(ox + 2, oy + 1, 4, 1);
      }

      // 8. 繪製兩台 16-bit 像素賽車
      drawCarSprite(ctx, cars.left);
      drawCarSprite(ctx, cars.right);

      // 9. 繪製像素粒子（氮氣火焰、輪胎煙、油滴、對撞火花、終點彩帶）
      for (let i = 0; i < particles.length; i++) {
        const pt = particles[i];
        ctx.fillStyle = pt.color;
        ctx.fillRect(Math.round(pt.x), Math.round(pt.y), pt.size, pt.size);
      }
    }

    return {
      reset: reset,
      update: update,
      renderFrame: renderFrame,
      onCorrect: onCorrect,
      onWrong: onWrong,
      triggerHazard: triggerHazard,
      triggerFinishConfetti: triggerFinishConfetti,
      updateRaceHUD: updateRaceHUD,
      hideEventBanner: hideEventBanner,
      isHazardActive: function () { return Boolean(activeHazard); }
    };
  })();

  // ====== v9 隱藏干擾事件輪替抽籤與觸發判斷（僅雙人對戰） ======
  function pickNextInterferenceType() {
    if (state.interferenceBag.length === 0) {
      const pool = ['spinout', 'collision', 'oil', 'overheat'];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
      }
      // 避免新一輪第一張與上一輪最後一張重複
      if (pool[0] === state.lastInterferenceType && pool.length > 1) {
        const swap = pool[0];
        pool[0] = pool[1];
        pool[1] = swap;
      }
      state.interferenceBag = pool;
    }
    const chosen = state.interferenceBag.shift();
    state.lastInterferenceType = chosen;
    return chosen;
  }

  function flashScorePenalty(side) {
    const scoreEl = dom.teams[side] && dom.teams[side].score;
    if (!scoreEl) return;
    scoreEl.classList.remove('is-penalty-flash');
    void scoreEl.offsetWidth;
    scoreEl.classList.add('is-penalty-flash');
    setTimeout(function () {
      scoreEl.classList.remove('is-penalty-flash');
    }, 520);
  }

  function maybeTriggerLeaderInterference(scoringSide) {
    if (config.mode !== 'double' || !state.running || state.paused) return false;
    if (state.mainRemainingMs <= 3000) return false;
    if (PixelRaceEngine.isHazardActive()) return false;

    const now = Date.now();
    if (now < state.interferenceCooldownUntil) return false;

    const otherSide = scoringSide === 'left' ? 'right' : 'left';
    const lead = state.teams[scoringSide].score - state.teams[otherSide].score;
    if (lead < INTERFERENCE_LEAD_THRESHOLD) return false;

    // 領先 ≥ 70 分起依分差遞增觸發機率（32% ～ 75%）
    const prob = Math.min(0.75, 0.32 + ((lead - INTERFERENCE_LEAD_THRESHOLD) / 80) * 0.43);
    if (Math.random() >= prob) return false;

    const penalty = Math.max(
      INTERFERENCE_PENALTY_MIN,
      Math.min(INTERFERENCE_PENALTY_MAX, Math.round(lead * INTERFERENCE_PENALTY_RATIO))
    );
    state.teams[scoringSide].score = Math.max(SCORE_MIN, state.teams[scoringSide].score - penalty);
    state.interferenceCooldownUntil = now + INTERFERENCE_COOLDOWN_MS;

    const eventType = pickNextInterferenceType();
    updateTeamHUD(scoringSide);
    flashScorePenalty(scoringSide);
    PixelRaceEngine.triggerHazard(eventType, scoringSide, penalty);
    PixelRaceEngine.updateRaceHUD(true);
    return true;
  }

  // ====== v9 落後方隱藏三選一輔助（分差 ≥ 50 分默默生效，追近自動恢復） ======
  function buildActiveOptionsForTeam(side, q) {
    const baseOpts = q.options.slice();
    if (config.mode !== 'double' || baseOpts.length <= 3) {
      return { options: baseOpts, isAssisted: false };
    }
    const otherSide = side === 'left' ? 'right' : 'left';
    const deficit = state.teams[otherSide].score - state.teams[side].score;
    if (deficit < ASSIST_DEFICIT_THRESHOLD) {
      return { options: baseOpts, isAssisted: false };
    }
    const correctOpt = baseOpts.find(function (o) { return o.isCorrect; });
    const wrongOpts = baseOpts.filter(function (o) { return !o.isCorrect; });
    if (!correctOpt || wrongOpts.length < 2) {
      return { options: baseOpts, isAssisted: false };
    }
    // 隨機保留 2 個錯誤選項＋1 個正解，並重新洗牌（不修改題庫原物件）
    for (let i = wrongOpts.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = wrongOpts[i];
      wrongOpts[i] = wrongOpts[j];
      wrongOpts[j] = tmp;
    }
    const reduced = [correctOpt, wrongOpts[0], wrongOpts[1]];
    for (let i = reduced.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = reduced[i];
      reduced[i] = reduced[j];
      reduced[j] = tmp;
    }
    return { options: reduced, isAssisted: true };
  }

  function getActiveSides() {
    return config.mode === 'solo' ? ['left'] : ['left', 'right'];
  }

  function updateSoloBestPreview() {
    const best = SoloRecordStore.get(config.difficulty, config.duration);
    const meta = global.PeriodicData.DIFFICULTY_META[config.difficulty] || global.PeriodicData.DIFFICULTY_META.easy;
    if (best) {
      dom.soloBestPreview.textContent = '🏆 ' + meta.badge + '・' + config.duration + '秒最高：' + best.score + ' 分';
    } else {
      dom.soloBestPreview.textContent = '🏆 ' + meta.badge + '・' + config.duration + '秒：尚無紀錄';
    }
  }

  function syncSetupModeUI() {
    const isSolo = config.mode === 'solo';
    dom.nameSettingLabel.textContent = isSolo ? '🏷 玩家名稱與歷史紀錄' : '🏷 隊伍名稱（選填）';
    dom.teamNamesDouble.classList.toggle('is-hidden', isSolo);
    dom.teamNamesSolo.classList.toggle('is-hidden', !isSolo);
    dom.btnStartMatch.textContent = isSolo ? '🚀 開始單人挑戰' : '🚀 開始對戰';
    updateSoloBestPreview();
  }

  function updateRulesPreview() {
    const meta = global.PeriodicData.DIFFICULTY_META[config.difficulty] || global.PeriodicData.DIFFICULTY_META.easy;
    if (config.mode === 'solo') {
      dom.rulesSummary.innerHTML =
        '<strong>目前難度（' + meta.badge + '｜單人挑戰）：</strong>' + meta.summary + '<br>' +
        '<strong>計分與紀錄：</strong>與雙人模式使用相同題庫與計分（基礎 <strong>+10 分</strong>＋<strong>速度加分 0～+10 分</strong>＋<strong>連擊加分 +2～+10 分</strong>，答錯 <strong>-5 分</strong>最低 0 分）；結算將並排比較本次固定時間分數與同設定歷史最高分。';
    } else {
      dom.rulesSummary.innerHTML =
        '<strong>目前難度（' + meta.badge + '）：</strong>' + meta.summary + '<br>' +
        '<strong>計分與規則：</strong>兩隊題庫相同但各自獨立洗牌；答對基礎 <strong>+10 分</strong>＋<strong>速度加分（越快最高 +10 分）</strong>＋<strong>連續答對額外加分（2 連擊起 +2～+10 分）</strong>；答錯 <strong>-5 分</strong>（最低 <strong>0 分</strong>），逾時 <strong>0 分</strong>強制換題。';
    }
    updateSoloBestPreview();
  }

  function clearAllTimers() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    ['left', 'right'].forEach(function (side) {
      const t = state.teams[side];
      if (t.nextTimerId !== null) {
        clearTimeout(t.nextTimerId);
        t.nextTimerId = null;
      }
    });
  }

  function updateTeamHUD(side) {
    const t = state.teams[side];
    const d = dom.teams[side];
    d.score.textContent = String(t.score);
    if (t.combo >= 2) {
      d.combo.textContent = '🔥 ' + t.combo + ' 連擊';
      d.combo.classList.add('is-visible');
    } else {
      d.combo.classList.remove('is-visible');
    }
  }

  function updateMainTimerUI() {
    const sec = Math.max(0, Math.ceil(state.mainRemainingMs / 1000));
    dom.mainTimerValue.textContent = String(sec);
    if (sec <= 10 && state.running) {
      dom.mainTimerBox.classList.add('is-danger');
    } else {
      dom.mainTimerBox.classList.remove('is-danger');
    }
    if (state.running && sec <= 5 && sec > 0 && sec !== state.lastWholeSecond) {
      SoundFX.playTick();
    }
    state.lastWholeSecond = sec;
  }

  function updateQuestionTimerUI(side) {
    const t = state.teams[side];
    const d = dom.teams[side];
    const limitMs = config.questionLimit * 1000;
    const clamped = Math.max(0, t.qRemainingMs);
    const pct = Math.max(0, Math.min(100, (clamped / limitMs) * 100));
    d.qTimerText.textContent = (clamped / 1000).toFixed(1) + 's';
    d.qTimerFill.style.width = pct.toFixed(1) + '%';
    if (clamped <= 2500) {
      d.qTimerFill.classList.add('is-urgent');
    } else {
      d.qTimerFill.classList.remove('is-urgent');
    }
  }

  // ====== 綁定作答按鈕跨平台零延遲多點觸控（Android 平板＋macOS 滑鼠／觸控板） ======
  function bindBattleButton(btn, side, idx) {
    if (HAS_POINTER_EVENTS) {
      btn.addEventListener('pointerdown', function (ev) {
        // macOS 滑鼠右鍵或中鍵不觸發作答
        if (ev.pointerType === 'mouse' && ev.button !== 0) return;
        ev.preventDefault();
        handleAnswer(side, idx);
      });
    } else {
      // 舊版 Android WebView 回退：獨立監聽 touchstart 支援多指同時作答
      btn.addEventListener('touchstart', function (ev) {
        ev.preventDefault();
        handleAnswer(side, idx);
      }, { passive: false });
      btn.addEventListener('mousedown', function (ev) {
        if (ev.button !== 0) return;
        ev.preventDefault();
        handleAnswer(side, idx);
      });
    }
    btn.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
  }

  // ====== 載入各隊下一題 ======
  function loadNextQuestion(side) {
    const t = state.teams[side];
    const d = dom.teams[side];

    if (t.deckIndex >= t.deck.length) {
      const reshuffled = t.deck.slice();
      for (let i = reshuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = reshuffled[i];
        reshuffled[i] = reshuffled[j];
        reshuffled[j] = tmp;
      }
      t.deck = reshuffled.map(global.PeriodicData.cloneQuestionWithShuffledOptions);
      t.deckIndex = 0;
    }

    const q = t.deck[t.deckIndex];
    t.deckIndex += 1;
    t.currentQuestion = q;
    t.locked = false;
    t.qRemainingMs = config.questionLimit * 1000;

    const totalDone = t.correct + t.wrong + t.timeout + 1;
    d.qCounter.textContent = '第 ' + totalDone + ' 題';

    d.tierBadge.classList.remove('is-uncommon', 'is-group', 'is-life', 'is-nuclide');
    if (q.tier === 'group') {
      d.tierBadge.textContent = q.isOddOut ? '找不同族' : '族共同特性';
      d.tierBadge.classList.add('is-group');
    } else if (q.tier === 'life') {
      d.tierBadge.textContent = '生活應用';
      d.tierBadge.classList.add('is-life');
    } else if (q.tier === 'nuclide') {
      d.tierBadge.textContent = '原子表示法';
      d.tierBadge.classList.add('is-nuclide');
    } else if (q.tier === 'uncommon') {
      d.tierBadge.textContent = '進階元素';
      d.tierBadge.classList.add('is-uncommon');
    } else {
      d.tierBadge.textContent = '常見元素';
    }

    d.cardBody.classList.toggle('is-odd-card', Boolean(q.isOddOut));
    d.promptType.textContent = q.promptTypeLabel;
    d.promptType.classList.toggle('is-odd-out', Boolean(q.isOddOut));

    d.promptMain.classList.remove('is-prop', 'is-group-title', 'is-hidden');
    if (q.promptMain) {
      d.promptMain.textContent = q.promptMain;
      if (q.isPropPrompt) {
        d.promptMain.classList.add('is-prop');
      } else if (q.isOddOut || q.qType === 'group_to_group_prop') {
        d.promptMain.classList.add('is-group-title');
      }
    } else {
      d.promptMain.textContent = '';
      d.promptMain.classList.add('is-hidden');
    }

    if (q.promptNuclide) {
      d.nuclideTop.textContent = String(q.promptNuclide.mass);
      d.nuclideBottom.textContent = String(q.promptNuclide.num);
      d.nuclideZh.textContent = q.promptNuclide.zh;
      d.nuclideSym.textContent = q.promptNuclide.sym;
      d.promptNuclide.classList.remove('is-hidden');
    } else {
      d.promptNuclide.classList.add('is-hidden');
    }

    d.promptTraits.innerHTML = '';
    if (Array.isArray(q.promptTraits) && q.promptTraits.length > 0) {
      q.promptTraits.forEach(function (line) {
        const li = document.createElement('li');
        li.textContent = line;
        d.promptTraits.appendChild(li);
      });
      d.promptTraits.classList.remove('is-hidden');
    } else {
      d.promptTraits.classList.add('is-hidden');
    }

    const optionPack = buildActiveOptionsForTeam(side, q);
    t.activeOptions = optionPack.options;

    let displayPromptSub = q.promptSub;
    if (optionPack.isAssisted && q.isOddOut && typeof displayPromptSub === 'string') {
      displayPromptSub = displayPromptSub.replace('3 個同族', '2 個同族');
    }

    d.promptSub.textContent = displayPromptSub;
    d.promptSub.classList.toggle('is-odd-hint', Boolean(q.isOddOut));

    d.feedback.className = 'feedback-banner';
    d.feedback.textContent = q.isOddOut ? '選出唯一「不同族」的元素' : '請選出正確答案';

    d.options.innerHTML = '';
    d.options.classList.toggle('is-three-opts', t.activeOptions.length === 3);
    t.activeOptions.forEach(function (opt, idx) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'opt-btn';
      btn.dataset.index = String(idx);

      const lbl = document.createElement('span');
      lbl.className = 'opt-label' + (opt.isLongText ? ' is-long' : '');
      lbl.textContent = opt.label;
      btn.appendChild(lbl);

      if (opt.subLabel) {
        const sub = document.createElement('span');
        sub.className = 'opt-sub';
        sub.textContent = opt.subLabel;
        btn.appendChild(sub);
      }

      bindBattleButton(btn, side, idx);
      d.options.appendChild(btn);
    });

    updateQuestionTimerUI(side);
  }

  function recordMistake(side, q, reason) {
    const promptDisplay = q.promptNuclide
      ? ('上' + q.promptNuclide.mass + ' / 下' + q.promptNuclide.num + ' ' + q.promptNuclide.zh + '（' + q.promptNuclide.sym + '）')
      : (q.promptMain ? q.promptMain : (Array.isArray(q.promptTraits) ? q.promptTraits.join('／') : ''));

    state.mistakes.push({
      side: side,
      teamName: config.mode === 'solo' ? config.soloName : (side === 'left' ? config.leftName : config.rightName),
      reason: reason,
      summaryKind: q.summaryKind || 'element',
      summaryKey: q.summaryKey || q.elementSymbol,
      elementSymbol: q.elementSymbol,
      elementZh: q.elementZh,
      elementEn: q.elementEn,
      elementAtomicNumber: q.elementAtomicNumber,
      elementAtomicMass: q.elementAtomicMass,
      elementGroup: q.elementGroup,
      tier: q.tier,
      qType: q.qType,
      promptType: q.promptTypeLabel,
      promptMain: promptDisplay,
      answerDisplay: q.answerDisplay,
      elementSummary: q.elementSummary,
      elementProperties: q.elementProperties
    });
  }

  function buildWrongElementsSummary() {
    const map = {};

    state.mistakes.forEach(function (m) {
      const key = m.summaryKey || m.elementSymbol;
      if (!map[key]) {
        map[key] = {
          summaryKind: m.summaryKind || 'element',
          symbol: m.elementSymbol,
          zhName: m.elementZh,
          enName: m.elementEn,
          atomicNumber: m.elementAtomicNumber,
          atomicMass: m.elementAtomicMass,
          group: m.elementGroup,
          tier: m.tier,
          properties: m.elementProperties,
          leftWrong: 0,
          leftTimeout: 0,
          rightWrong: 0,
          rightTimeout: 0,
          totalCount: 0,
          weakTypes: []
        };
      }
      const entry = map[key];
      entry.totalCount += 1;
      if (m.side === 'left') {
        if (m.reason === 'timeout') entry.leftTimeout += 1;
        else entry.leftWrong += 1;
      } else {
        if (m.reason === 'timeout') entry.rightTimeout += 1;
        else entry.rightWrong += 1;
      }
      if (entry.weakTypes.indexOf(m.promptType) === -1) {
        entry.weakTypes.push(m.promptType);
      }
    });

    const list = Object.keys(map).map(function (k) {
      const item = map[k];
      item.leftTotal = item.leftWrong + item.leftTimeout;
      item.rightTotal = item.rightWrong + item.rightTimeout;
      item.bothWrong = item.leftTotal > 0 && item.rightTotal > 0;
      return item;
    });

    list.sort(function (a, b) {
      if (a.bothWrong !== b.bothWrong) return a.bothWrong ? -1 : 1;
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return (a.atomicNumber || 0) - (b.atomicNumber || 0);
    });

    return list;
  }

  function renderWrongElementsSummary() {
    const grid = dom.wrongElementsGrid;
    grid.innerHTML = '';

    const allItems = state.wrongElementSummaries;
    const filter = state.activeElementFilter;

    const filtered = allItems.filter(function (item) {
      if (filter === 'both') return item.bothWrong;
      if (filter === 'left') return item.leftTotal > 0;
      if (filter === 'right') return item.rightTotal > 0;
      return true;
    });

    if (allItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state-box';
      empty.textContent = config.mode === 'solo' ? '🎉 太厲害了！本場挑戰完全零錯誤、零逾時！' : '🎉 太厲害了！本場兩隊完全零錯誤、零逾時！';
      grid.appendChild(empty);
      return;
    }

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state-box';
      empty.style.color = '#cbd5e1';
      empty.textContent = '此篩選條件下沒有錯誤項目。';
      grid.appendChild(empty);
      return;
    }

    filtered.forEach(function (item) {
      const isGroupCard = item.summaryKind === 'group';
      const isAlloyCard = item.summaryKind === 'alloy';
      const isSixTarget = !isGroupCard && !isAlloyCard && global.PeriodicData.isAtomicNumTarget(item.symbol);
      const card = document.createElement('article');
      card.className = 'elem-summary-card' + (item.bothWrong ? ' is-both-wrong' : '');

      const top = document.createElement('div');
      top.className = 'elem-card-top';

      const identity = document.createElement('div');
      identity.className = 'elem-identity';

      const symBox = document.createElement('div');
      symBox.className = 'elem-symbol-box' + (isGroupCard ? ' is-group-box' : '');
      const symTxt = document.createElement('span');
      symTxt.className = 'elem-symbol-text';
      symTxt.textContent = item.symbol;
      symBox.appendChild(symTxt);

      if (isSixTarget) {
        const numMini = document.createElement('span');
        numMini.className = 'elem-num-mini';
        numMini.textContent = '#' + item.atomicNumber;
        symBox.appendChild(numMini);
      }

      const nameBlock = document.createElement('div');
      nameBlock.className = 'elem-name-block';
      const zhTitle = document.createElement('span');
      zhTitle.className = 'elem-zh-title';
      zhTitle.textContent = item.zhName;
      const enSub = document.createElement('span');
      enSub.className = 'elem-en-sub';
      enSub.textContent = (isGroupCard || isAlloyCard) ? item.enName : (item.symbol + ' / ' + item.enName);
      nameBlock.appendChild(zhTitle);
      nameBlock.appendChild(enSub);

      identity.appendChild(symBox);
      identity.appendChild(nameBlock);

      const badges = document.createElement('div');
      badges.className = 'elem-count-badges';

      if (item.bothWrong) {
        const bothTag = document.createElement('span');
        bothTag.className = 'm-tag both';
        bothTag.textContent = '⚠️ 雙方皆錯';
        badges.appendChild(bothTag);
      }

      if (item.leftTotal > 0) {
        const lTag = document.createElement('span');
        lTag.className = 'm-tag left';
        lTag.textContent = (config.mode === 'solo' ? config.soloName : config.leftName) + ' ×' + item.leftTotal;
        badges.appendChild(lTag);
      }

      if (item.rightTotal > 0) {
        const rTag = document.createElement('span');
        rTag.className = 'm-tag right';
        rTag.textContent = config.rightName + ' ×' + item.rightTotal;
        badges.appendChild(rTag);
      }

      if (isGroupCard) {
        const gTag = document.createElement('span');
        gTag.className = 'm-tag tier-group';
        gTag.textContent = '族共同特性';
        badges.appendChild(gTag);
      } else if (isAlloyCard) {
        const aTag = document.createElement('span');
        aTag.className = 'm-tag tier-alloy';
        aTag.textContent = '生活合金';
        badges.appendChild(aTag);
      } else if (item.tier === 'uncommon') {
        const uTag = document.createElement('span');
        uTag.className = 'm-tag tier-uncommon';
        uTag.textContent = '進階';
        badges.appendChild(uTag);
      }

      top.appendChild(identity);
      top.appendChild(badges);
      card.appendChild(top);

      const factsRow = document.createElement('div');
      factsRow.className = 'elem-facts-row';

      if (isGroupCard || isAlloyCard) {
        const chipMembers = document.createElement('span');
        chipMembers.className = 'fact-chip';
        chipMembers.textContent = item.group;
        factsRow.appendChild(chipMembers);
      } else {
        if (config.difficulty !== 'easy' && isSixTarget) {
          const chipNum = document.createElement('span');
          chipNum.className = 'fact-chip';
          chipNum.textContent = '原子序 ' + item.atomicNumber;
          factsRow.appendChild(chipNum);

          const chipMass = document.createElement('span');
          chipMass.className = 'fact-chip';
          chipMass.textContent = '質量數 ' + item.atomicMass;
          factsRow.appendChild(chipMass);
        }
        const chipGroup = document.createElement('span');
        chipGroup.className = 'fact-chip';
        chipGroup.textContent = '族別：' + item.group;
        factsRow.appendChild(chipGroup);
      }

      card.appendChild(factsRow);

      const propText = document.createElement('div');
      propText.className = 'elem-prop-text';
      propText.textContent = (isGroupCard ? '共同特性：' : (isAlloyCard ? '應用說明：' : '核心特性：')) + item.properties;
      card.appendChild(propText);

      const weakRow = document.createElement('div');
      weakRow.className = 'elem-weak-types';
      weakRow.textContent = '失誤題型：' + item.weakTypes.join('、');
      card.appendChild(weakRow);

      grid.appendChild(card);
    });
  }

  function switchReviewTab(tabName) {
    state.activeReviewTab = tabName;
    const isElements = tabName === 'elements';
    dom.tabElements.classList.toggle('is-active', isElements);
    dom.tabDetails.classList.toggle('is-active', !isElements);
    dom.wrongElementsPanel.classList.toggle('is-hidden', !isElements);
    dom.elementFilterBar.classList.toggle('is-hidden', !isElements || config.mode === 'solo');
    dom.mistakeList.classList.toggle('is-hidden', isElements);
  }

  function handleAnswer(side, optionIndex) {
    if (!state.running || state.paused) return;
    const t = state.teams[side];
    if (t.locked || !t.currentQuestion) return;

    const q = t.currentQuestion;
    const activeOpts = (t.activeOptions && t.activeOptions.length > 0) ? t.activeOptions : q.options;
    const chosen = activeOpts[optionIndex];
    if (!chosen) return;

    t.locked = true;
    const d = dom.teams[side];
    const buttons = d.options.querySelectorAll('.opt-btn');

    buttons.forEach(function (btn, i) {
      btn.classList.add('is-locked');
      if (activeOpts[i] && activeOpts[i].isCorrect) {
        btn.classList.add(i === optionIndex ? 'is-correct' : 'is-reveal');
      } else if (i === optionIndex) {
        btn.classList.add('is-wrong');
      }
    });

    const isDouble = config.mode === 'double';

    if (chosen.isCorrect) {
      t.combo += 1;
      if (t.combo > t.maxCombo) t.maxCombo = t.combo;
      const limitMs = config.questionLimit * 1000;
      const speedRatio = limitMs > 0 ? Math.max(0, Math.min(1, t.qRemainingMs / limitMs)) : 0;
      const speedBonus = Math.round(speedRatio * SPEED_BONUS_MAX);
      const comboBonus = t.combo >= 2 ? Math.min(COMBO_BONUS_MAX, (t.combo - 1) * COMBO_STEP_BONUS) : 0;
      const gained = SCORE_CORRECT_BASE + speedBonus + comboBonus;
      t.score += gained;
      t.correct += 1;
      d.feedback.className = 'feedback-banner is-correct';
      if (comboBonus > 0) {
        d.feedback.textContent = '✅ 答對！+' + gained + ' 分（速 +' + speedBonus + '｜連擊 +' + comboBonus + '）';
      } else {
        d.feedback.textContent = '✅ 答對！+' + gained + ' 分（基礎 ' + SCORE_CORRECT_BASE + '＋速度 +' + speedBonus + '）';
      }
      if (isDouble) {
        const triggered = maybeTriggerLeaderInterference(side);
        if (!triggered) {
          PixelRaceEngine.onCorrect(side, t.combo);
          SoundFX.playNitro(t.combo);
        }
      } else {
        SoundFX.playCorrect();
      }
    } else {
      t.score = Math.max(SCORE_MIN, t.score + SCORE_WRONG);
      t.combo = 0;
      t.wrong += 1;
      d.feedback.className = 'feedback-banner is-wrong';
      d.feedback.textContent = '❌ 答錯 ' + SCORE_WRONG + ' 分｜正解：' + q.answerDisplay;
      recordMistake(side, q, 'wrong');
      if (isDouble) {
        PixelRaceEngine.onWrong(side);
        SoundFX.playBrake();
      } else {
        SoundFX.playWrong();
      }
    }

    updateTeamHUD(side);
    if (isDouble) PixelRaceEngine.updateRaceHUD(true);
    scheduleTeamNextQuestion(side);
  }

  function handleQuestionTimeout(side) {
    if (!state.running || state.paused) return;
    const t = state.teams[side];
    if (t.locked || !t.currentQuestion) return;

    t.locked = true;
    t.combo = 0;
    t.timeout += 1;
    const q = t.currentQuestion;
    const activeOpts = (t.activeOptions && t.activeOptions.length > 0) ? t.activeOptions : q.options;
    const d = dom.teams[side];
    const buttons = d.options.querySelectorAll('.opt-btn');

    buttons.forEach(function (btn, i) {
      btn.classList.add('is-locked');
      if (activeOpts[i] && activeOpts[i].isCorrect) {
        btn.classList.add('is-reveal');
      }
    });

    d.feedback.className = 'feedback-banner is-timeout';
    d.feedback.textContent = '⏱ 逾時 0 分換題｜正解：' + q.answerDisplay;
    recordMistake(side, q, 'timeout');
    updateTeamHUD(side);
    if (config.mode === 'double') {
      PixelRaceEngine.onWrong(side);
      PixelRaceEngine.updateRaceHUD(true);
    }
    SoundFX.playTimeout();

    scheduleTeamNextQuestion(side);
  }

  function scheduleTeamNextQuestion(side) {
    const t = state.teams[side];
    if (t.nextTimerId !== null) clearTimeout(t.nextTimerId);
    t.nextTimerId = setTimeout(function () {
      t.nextTimerId = null;
      if (state.running && !state.paused) {
        loadNextQuestion(side);
      }
    }, FEEDBACK_DELAY_MS);
  }

  function gameLoop() {
    if (!state.running || state.paused) return;

    const now = Date.now();
    const delta = Math.min(200, now - state.lastTickTime);
    state.lastTickTime = now;

    state.mainRemainingMs -= delta;
    updateMainTimerUI();

    if (state.mainRemainingMs <= 0) {
      finishMatch();
      return;
    }

    getActiveSides().forEach(function (side) {
      const t = state.teams[side];
      if (!t.locked) {
        t.qRemainingMs -= delta;
        updateQuestionTimerUI(side);
        if (t.qRemainingMs <= 0) {
          handleQuestionTimeout(side);
        }
      }
    });

    if (config.mode === 'double') {
      PixelRaceEngine.update(delta);
    }

    state.rafId = requestAnimationFrame(gameLoop);
  }

  function startMatch() {
    // 在直接點擊手勢中立即解鎖 macOS Safari 與 Android Chrome Web Audio
    SoundFX.unlock();
    clearAllTimers();

    const isSolo = config.mode === 'solo';
    dom.appShell.classList.toggle('is-solo', isSolo);
    dom.appShell.classList.toggle('is-double-race', !isSolo);

    config.leftName = (dom.inputLeftName.value || '').trim() || '元素藍隊';
    config.rightName = (dom.inputRightName.value || '').trim() || '元素橘隊';
    config.soloName = (dom.inputSoloName.value || '').trim() || '元素挑戰者';

    if (isSolo) {
      dom.teams.left.name.textContent = config.soloName;
      dom.leftColTitle.textContent = '🎯 觸控作答區';
      dom.leftPromptDir.textContent = '🎯 單人挑戰題目';
      const best = SoloRecordStore.get(config.difficulty, config.duration);
      dom.soloHudBest.textContent = best
        ? ('🏆 歷史最高（' + config.duration + '秒）：' + best.score + ' 分')
        : ('🏆 歷史最高（' + config.duration + '秒）：尚無紀錄');
    } else {
      dom.teams.left.name.textContent = config.leftName;
      dom.teams.right.name.textContent = config.rightName;
      dom.leftColTitle.textContent = '⬅ 藍隊觸控作答區';
      dom.leftPromptDir.textContent = '⬅ 藍隊題目';
    }

    const meta = global.PeriodicData.DIFFICULTY_META[config.difficulty] || global.PeriodicData.DIFFICULTY_META.easy;
    dom.difficultyHudPill.textContent = meta.badge;

    const decks = global.PeriodicData.buildMatchDecks(config.difficulty, 70);

    state.running = true;
    state.paused = false;
    state.mainRemainingMs = config.duration * 1000;
    state.lastWholeSecond = config.duration;
    state.mistakes = [];
    state.wrongElementSummaries = [];
    state.activeReviewTab = 'elements';
    state.activeElementFilter = 'all';
    state.interferenceCooldownUntil = 0;
    state.interferenceBag = [];
    state.lastInterferenceType = '';

    state.teams.left = createEmptyTeamState('left');
    state.teams.right = createEmptyTeamState('right');
    state.teams.left.deck = decks.leftDeck;
    state.teams.right.deck = decks.rightDeck;

    dom.setupModal.classList.add('is-hidden');
    dom.pauseModal.classList.add('is-hidden');
    dom.resultModal.classList.add('is-hidden');

    updateTeamHUD('left');
    if (!isSolo) {
      updateTeamHUD('right');
      PixelRaceEngine.reset();
      SoundFX.playRaceStart();
    }
    updateMainTimerUI();

    loadNextQuestion('left');
    if (!isSolo) loadNextQuestion('right');

    state.lastTickTime = Date.now();
    state.rafId = requestAnimationFrame(gameLoop);
  }

  function pauseMatch() {
    if (!state.running || state.paused) return;
    state.paused = true;
    clearAllTimers();
    dom.pauseModal.classList.remove('is-hidden');
  }

  function resumeMatch() {
    if (!state.running || !state.paused) return;
    SoundFX.unlock();
    state.paused = false;
    dom.pauseModal.classList.add('is-hidden');

    getActiveSides().forEach(function (side) {
      if (state.teams[side].locked) {
        loadNextQuestion(side);
      }
    });

    state.lastTickTime = Date.now();
    state.rafId = requestAnimationFrame(gameLoop);
  }

  function finishMatch() {
    state.running = false;
    state.paused = false;
    clearAllTimers();
    SoundFX.playFinish();

    ['left', 'right'].forEach(function (side) {
      state.teams[side].locked = true;
      dom.teams[side].options.querySelectorAll('.opt-btn').forEach(function (b) {
        b.classList.add('is-locked');
      });
    });

    const meta = global.PeriodicData.DIFFICULTY_META[config.difficulty] || global.PeriodicData.DIFFICULTY_META.easy;
    const isSolo = config.mode === 'solo';
    const L = state.teams.left;
    const R = state.teams.right;

    state.wrongElementSummaries = buildWrongElementsSummary();
    state.activeElementFilter = 'all';
    const unitLabel = config.difficulty === 'easy' ? ' 種' : ' 項';
    dom.winnerBanner.classList.toggle('is-race-win', !isSolo);

    if (isSolo) {
      dom.resultModalTitle.textContent = '🏁 單人挑戰結束！（' + meta.badge + '｜' + config.duration + ' 秒）';
      dom.statsCompareDouble.classList.add('is-hidden');
      dom.statsCompareSolo.classList.remove('is-hidden');

      const answered = L.correct + L.wrong + L.timeout;
      const acc = answered > 0 ? Math.round((L.correct / answered) * 100) : 0;
      const currentRecord = {
        score: L.score,
        correct: L.correct,
        wrong: L.wrong,
        timeout: L.timeout,
        acc: acc,
        maxCombo: L.maxCombo,
        playerName: config.soloName
      };

      const prevBest = SoloRecordStore.get(config.difficulty, config.duration);
      let displayBest = prevBest;

      dom.resBestStatus.classList.remove('is-new', 'is-tie', 'is-chase');
      if (!prevBest) {
        SoloRecordStore.save(config.difficulty, config.duration, currentRecord);
        displayBest = currentRecord;
        dom.winnerBanner.textContent = '🌟 首筆紀錄誕生！' + config.duration + ' 秒獲得 ' + L.score + ' 分';
        dom.resBestNote.textContent = '紀錄保持：' + currentRecord.playerName + '（首次建立）';
        dom.resBestStatus.textContent = '✨ 首次紀錄';
        dom.resBestStatus.classList.add('is-new');
      } else if (currentRecord.score > prevBest.score) {
        const diff = currentRecord.score - prevBest.score;
        SoloRecordStore.save(config.difficulty, config.duration, currentRecord);
        displayBest = currentRecord;
        dom.winnerBanner.textContent = '🏆 突破歷史新高！' + L.score + ' 分（超越原紀錄 ' + prevBest.score + ' 分，+' + diff + ' 分）';
        dom.resBestNote.textContent = '原最高 ' + prevBest.score + ' 分 ➔ 超越 +' + diff + ' 分';
        dom.resBestStatus.textContent = '🔥 刷新紀錄';
        dom.resBestStatus.classList.add('is-new');
      } else if (currentRecord.score === prevBest.score) {
        dom.winnerBanner.textContent = '🤝 追平歷史最高分！同樣獲得 ' + L.score + ' 分';
        dom.resBestNote.textContent = '紀錄保持：' + prevBest.playerName + '（最高連擊 ' + (prevBest.maxCombo || 0) + '）';
        dom.resBestStatus.textContent = '🤝 平紀錄';
        dom.resBestStatus.classList.add('is-tie');
      } else {
        const gap = prevBest.score - currentRecord.score;
        dom.winnerBanner.textContent = '🎯 本次 ' + config.duration + ' 秒得分 ' + L.score + ' 分｜距歷史最高差 ' + gap + ' 分';
        dom.resBestNote.textContent = '紀錄保持：' + prevBest.playerName + '（最高連擊 ' + (prevBest.maxCombo || 0) + '）';
        dom.resBestStatus.textContent = '差 ' + gap + ' 分破紀錄';
        dom.resBestStatus.classList.add('is-chase');
      }

      // 左側：本次固定時間成績
      dom.resSoloTitle.textContent = '🎯 本次成績（固定 ' + config.duration + ' 秒）';
      dom.resSoloScore.textContent = currentRecord.score + ' 分';
      dom.resSoloPlayer.textContent = '玩家：' + currentRecord.playerName;
      dom.resSoloMaxCombo.textContent = '最高連擊：' + currentRecord.maxCombo;
      dom.resSoloCorrect.textContent = String(currentRecord.correct);
      dom.resSoloWrong.textContent = String(currentRecord.wrong);
      dom.resSoloTimeout.textContent = String(currentRecord.timeout);
      dom.resSoloAcc.textContent = currentRecord.acc + '%';

      // 右側：歷史最高分數紀錄（同難度、同固定時間）
      dom.resBestTitle.textContent = '🏆 歷史最高分數（' + config.duration + ' 秒）';
      dom.resBestScore.textContent = displayBest.score + ' 分';
      dom.resBestCorrect.textContent = String(displayBest.correct);
      dom.resBestWrong.textContent = String(displayBest.wrong);
      dom.resBestTimeout.textContent = String(displayBest.timeout);
      dom.resBestAcc.textContent = displayBest.acc + '%';

      dom.soloHudBest.textContent = '🏆 歷史最高（' + config.duration + '秒）：' + displayBest.score + ' 分';
      dom.tabElements.textContent = '🧪 錯誤元素總結（' + state.wrongElementSummaries.length + unitLabel + '）';
      dom.tabDetails.textContent = '📝 逐題錯題明細（' + state.mistakes.length + ' 題）';
    } else {
      PixelRaceEngine.hideEventBanner();
      PixelRaceEngine.triggerFinishConfetti();
      dom.resultModalTitle.textContent = '🏁 像素賽車對戰結束！成績結算（' + meta.badge + '）';
      dom.statsCompareDouble.classList.remove('is-hidden');
      dom.statsCompareSolo.classList.add('is-hidden');

      if (L.score > R.score) {
        dom.winnerBanner.textContent = '🏁🏆 ' + config.leftName + ' 奪冠衝線！（' + L.score + ' : ' + R.score + '）';
      } else if (R.score > L.score) {
        dom.winnerBanner.textContent = '🏁🏆 ' + config.rightName + ' 奪冠衝線！（' + L.score + ' : ' + R.score + '）';
      } else {
        dom.winnerBanner.textContent = '🏁🤝 勢均力敵！雙方同時衝線平手（' + L.score + ' : ' + R.score + '）';
      }

      ['left', 'right'].forEach(function (side) {
        const t = state.teams[side];
        const d = dom.teams[side];
        const answered = t.correct + t.wrong + t.timeout;
        const acc = answered > 0 ? Math.round((t.correct / answered) * 100) : 0;
        d.resName.textContent = side === 'left' ? config.leftName : config.rightName;
        d.resScore.textContent = t.score + ' 分';
        d.resCorrect.textContent = String(t.correct);
        d.resWrong.textContent = String(t.wrong);
        d.resTimeout.textContent = String(t.timeout);
        d.resAcc.textContent = acc + '%';
      });

      dom.filterLeftBtn.textContent = config.leftName + '錯誤';
      dom.filterRightBtn.textContent = config.rightName + '錯誤';
      dom.elementFilterBar.querySelectorAll('.filter-pill-btn').forEach(function (btn) {
        btn.classList.toggle('is-active', btn.dataset.filter === 'all');
      });

      dom.tabElements.textContent = '🧪 兩隊錯誤元素總結（' + state.wrongElementSummaries.length + unitLabel + '）';
      dom.tabDetails.textContent = '📝 逐題錯題明細（' + state.mistakes.length + ' 題）';
    }

    renderWrongElementsSummary();
    switchReviewTab('elements');

    dom.mistakeList.innerHTML = '';
    if (state.mistakes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mistake-row';
      empty.style.textAlign = 'center';
      empty.style.color = '#86efac';
      empty.textContent = config.mode === 'solo' ? '🎉 太厲害了！本場挑戰零失誤且零逾時！' : '🎉 太厲害了！本場雙方零失誤且零逾時！';
      dom.mistakeList.appendChild(empty);
    } else {
      state.mistakes.forEach(function (m) {
        const row = document.createElement('div');
        row.className = 'mistake-row';

        const tags = document.createElement('span');
        tags.className = 'mistake-tags';

        const teamTag = document.createElement('span');
        teamTag.className = 'm-tag ' + m.side;
        teamTag.textContent = m.teamName;
        tags.appendChild(teamTag);

        if (m.reason === 'timeout') {
          const toTag = document.createElement('span');
          toTag.className = 'm-tag timeout';
          toTag.textContent = '逾時';
          tags.appendChild(toTag);
        }

        const headline = document.createElement('div');
        headline.appendChild(tags);
        const strong = document.createElement('strong');
        strong.textContent = '【' + m.promptType + '】' + m.promptMain + '  ➔  正解：' + m.answerDisplay;
        headline.appendChild(strong);

        const detail = document.createElement('div');
        detail.style.color = '#94a3b8';
        detail.style.marginTop = '3px';
        detail.textContent = m.elementSummary + '｜特性：' + m.elementProperties;

        row.appendChild(headline);
        row.appendChild(detail);
        dom.mistakeList.appendChild(row);
      });
    }

    dom.resultModal.classList.remove('is-hidden');
  }

  function syncFullscreenButton() {
    const active = FullscreenHelper.isActive();
    dom.btnFsIcon.textContent = active ? '✕' : '⛶';
    dom.btnFsText.textContent = active ? ' 退出' : ' 全螢幕';
  }

  function initControls() {
    // 設定視窗內使用 click 事件，確保 Android 平板在較矮橫向畫面可順暢觸控捲動不誤觸
    document.querySelectorAll('.mode-grid').forEach(function (group) {
      group.querySelectorAll('.mode-card-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          group.querySelectorAll('.mode-card-btn').forEach(function (b) { b.classList.remove('is-active'); });
          btn.classList.add('is-active');
          config.mode = btn.dataset.value;
          syncSetupModeUI();
          updateRulesPreview();
        });
      });
    });

    document.querySelectorAll('.difficulty-grid').forEach(function (group) {
      group.querySelectorAll('.diff-card-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          group.querySelectorAll('.diff-card-btn').forEach(function (b) { b.classList.remove('is-active'); });
          btn.classList.add('is-active');
          config.difficulty = btn.dataset.value;
          updateRulesPreview();
        });
      });
    });

    document.querySelectorAll('.segmented-row').forEach(function (group) {
      const key = group.dataset.setting;
      group.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          group.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('is-active'); });
          btn.classList.add('is-active');
          config[key] = Number(btn.dataset.value);
          if (key === 'duration') updateSoloBestPreview();
        });
      });
    });

    dom.tabElements.addEventListener('click', function () { switchReviewTab('elements'); });
    dom.tabDetails.addEventListener('click', function () { switchReviewTab('details'); });

    dom.elementFilterBar.querySelectorAll('.filter-pill-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        dom.elementFilterBar.querySelectorAll('.filter-pill-btn').forEach(function (b) {
          b.classList.remove('is-active');
        });
        btn.classList.add('is-active');
        state.activeElementFilter = btn.dataset.filter;
        renderWrongElementsSummary();
      });
    });

    dom.btnStartMatch.addEventListener('click', startMatch);
    dom.btnRematch.addEventListener('click', startMatch);

    dom.btnPause.addEventListener('click', function () {
      if (state.running && !state.paused) pauseMatch();
    });

    dom.btnResume.addEventListener('click', resumeMatch);

    function openSetup() {
      state.running = false;
      state.paused = false;
      clearAllTimers();
      PixelRaceEngine.hideEventBanner();
      dom.pauseModal.classList.add('is-hidden');
      dom.resultModal.classList.add('is-hidden');
      dom.setupModal.classList.remove('is-hidden');
      syncSetupModeUI();
      updateRulesPreview();
    }

    dom.btnSetup.addEventListener('click', openSetup);
    dom.btnPauseToSetup.addEventListener('click', openSetup);
    dom.btnResultSetup.addEventListener('click', openSetup);

    dom.btnSound.addEventListener('click', function () {
      const on = SoundFX.toggle();
      dom.btnSoundIcon.textContent = on ? '🔊' : '🔇';
      dom.btnSoundText.textContent = on ? ' 音效' : ' 靜音';
    });

    // 全螢幕按鈕：若目前環境不支援全螢幕（例如部分 WebView），自動隱藏避免點擊無反應
    if (!FullscreenHelper.isSupported()) {
      dom.btnFullscreen.classList.add('is-hidden');
    } else {
      dom.btnFullscreen.addEventListener('click', FullscreenHelper.toggle);
      document.addEventListener('fullscreenchange', syncFullscreenButton);
      document.addEventListener('webkitfullscreenchange', syncFullscreenButton);
    }

    // macOS 鍵盤便捷暫停／繼續（Esc），且不干擾隊名輸入框
    document.addEventListener('keydown', function (ev) {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      if (ev.key === 'Escape' && state.running) {
        if (state.paused) resumeMatch();
        else pauseMatch();
      }
    });

    // 切換分頁或鎖屏時自動暫停（避免 Android 平板切畫面時倒數偷偷跑完）
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.running && !state.paused) {
        pauseMatch();
      }
    });

    global.addEventListener('resize', function () {
      if (config.mode === 'double') {
        PixelRaceEngine.renderFrame();
      }
    });

    dom.appShell.classList.add('is-double-race');
    syncSetupModeUI();
    updateRulesPreview();
    PixelRaceEngine.reset();
  }

  initControls();
})(window);
