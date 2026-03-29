/**
 * ============================================================
 *  STOPWATCH TIMER — script.js
 *  Architecture: SOLID principles · Vanilla JS · ES2020+
 * ============================================================
 *
 *  SOLID mapping:
 *  S — Single Responsibility : each class owns one concern
 *       · TimerEngine   → pure time math
 *       · LapRepository → lap data storage
 *       · DisplayService → DOM rendering
 *       · SoundService  → (future) audio feedback placeholder
 *       · StopwatchController → orchestrates all the above
 *       · KeyboardService → keyboard shortcuts
 *
 *  O — Open/Closed : classes expose hooks; adding features
 *       (e.g. audio, export) doesn't modify existing code.
 *
 *  L — Liskov Sub. : formatter helpers are pure functions;
 *       any can be swapped without breaking callers.
 *
 *  I — Interface Segregation : services only consume the
 *       deps they need via constructor injection.
 *
 *  D — Dependency Inversion : StopwatchController depends on
 *       abstractions (passed instances), not concretions.
 * ============================================================
 */

'use strict';

/* ────────────────────────────────────────────────────────────
   §0 · LOGGER
   Centralised logging so every module prefixes its output.
   ──────────────────────────────────────────────────────────── */
const Logger = Object.freeze({
  _fmt: (level, module, msg) => `[${level}] [${module}] ${msg}`,

  info:  (module, msg) => console.info( Logger._fmt('INFO ', module, msg)),
  warn:  (module, msg) => console.warn( Logger._fmt('WARN ', module, msg)),
  error: (module, msg, err) => {
    console.error(Logger._fmt('ERROR', module, msg));
    if (err) console.error(err);
  },
  debug: (module, msg) => console.debug(Logger._fmt('DEBUG', module, msg)),
  group: (label)  => console.group(label),
  groupEnd: ()    => console.groupEnd(),
});

Logger.info('Logger', 'Logger initialised');


/* ────────────────────────────────────────────────────────────
   §1 · TIME FORMATTER  (pure utility — no side-effects)
   ──────────────────────────────────────────────────────────── */
const TimeFormatter = Object.freeze({
  /**
   * Pad a number to at least `digits` characters.
   * @param {number} n
   * @param {number} digits
   * @returns {string}
   */
  pad(n, digits = 2) {
    try {
      if (typeof n !== 'number' || isNaN(n)) {
        Logger.warn('TimeFormatter', `pad() received non-number: ${n}`);
        return '00';
      }
      return String(Math.floor(n)).padStart(digits, '0');
    } catch (err) {
      Logger.error('TimeFormatter', 'pad() threw unexpectedly', err);
      return '00';
    }
  },

  /**
   * Break raw milliseconds into {h, m, s, ms} components.
   * @param {number} totalMs
   * @returns {{ h:number, m:number, s:number, ms:number }}
   */
  decompose(totalMs) {
    try {
      const safe = Math.max(0, Math.floor(totalMs));
      const ms = safe % 1000;
      const total_s = Math.floor(safe / 1000);
      const s = total_s % 60;
      const total_m = Math.floor(total_s / 60);
      const m = total_m % 60;
      const h = Math.min(Math.floor(total_m / 60), 99); // max 2-digit hours
      return { h, m, s, ms };
    } catch (err) {
      Logger.error('TimeFormatter', 'decompose() threw unexpectedly', err);
      return { h: 0, m: 0, s: 0, ms: 0 };
    }
  },

  /**
   * Format totalMs as "HH:MM:SS.cc" string (cc = centiseconds 0-99).
   * @param {number} totalMs
   * @returns {string}
   */
  toString(totalMs) {
    try {
      const { h, m, s, ms } = this.decompose(totalMs);
      const cs = Math.floor(ms / 10); // centiseconds
      return `${this.pad(h)}:${this.pad(m)}:${this.pad(s)}.${this.pad(cs)}`;
    } catch (err) {
      Logger.error('TimeFormatter', 'toString() threw unexpectedly', err);
      return '00:00:00.00';
    }
  },

  /**
   * Format totalMs as "+SS.cc" delta string (relative to previous lap).
   * @param {number} deltaMs
   * @returns {string}
   */
  toDelta(deltaMs) {
    try {
      const { h, m, s, ms } = this.decompose(Math.abs(deltaMs));
      const cs = Math.floor(ms / 10);
      if (h > 0) return `+${this.pad(h)}:${this.pad(m)}:${this.pad(s)}.${this.pad(cs)}`;
      if (m > 0) return `+${this.pad(m)}:${this.pad(s)}.${this.pad(cs)}`;
      return `+${this.pad(s)}.${this.pad(cs)}`;
    } catch (err) {
      Logger.error('TimeFormatter', 'toDelta() threw', err);
      return '+00.00';
    }
  },
});

Logger.info('TimeFormatter', 'TimeFormatter ready');


/* ────────────────────────────────────────────────────────────
   §2 · TIMER ENGINE  (S: only time-counting responsibility)
   ──────────────────────────────────────────────────────────── */
class TimerEngine {
  /** @type {number|null} */
  #rafId = null;
  /** @type {number} Accumulated ms before current run */
  #accumulated = 0;
  /** @type {number|null} timestamp when current run started */
  #startTs = null;
  /** @type {boolean} */
  #running = false;
  /** @type {Function} callback(elapsedMs) */
  #onTick;

  /**
   * @param {Function} onTick - called every animation frame with totalMs
   */
  constructor(onTick) {
    Logger.info('TimerEngine', 'Constructor called');
    try {
      if (typeof onTick !== 'function') {
        throw new TypeError('TimerEngine: onTick must be a function');
      }
      this.#onTick = onTick;
    } catch (err) {
      Logger.error('TimerEngine', 'Constructor failed', err);
      throw err;
    }
  }

  get isRunning() { return this.#running; }
  get elapsedMs() {
    if (!this.#running) return this.#accumulated;
    return this.#accumulated + (performance.now() - this.#startTs);
  }

  start() {
    try {
      if (this.#running) {
        Logger.warn('TimerEngine', 'start() called while already running — ignored');
        return;
      }
      this.#startTs = performance.now();
      this.#running = true;
      this.#loop();
      Logger.info('TimerEngine', `Started. Accumulated before start: ${this.#accumulated.toFixed(0)}ms`);
    } catch (err) {
      Logger.error('TimerEngine', 'start() failed', err);
    }
  }

  pause() {
    try {
      if (!this.#running) {
        Logger.warn('TimerEngine', 'pause() called while not running — ignored');
        return;
      }
      this.#accumulated += performance.now() - this.#startTs;
      this.#startTs = null;
      this.#running = false;
      if (this.#rafId !== null) {
        cancelAnimationFrame(this.#rafId);
        this.#rafId = null;
      }
      Logger.info('TimerEngine', `Paused at ${this.#accumulated.toFixed(0)}ms`);
    } catch (err) {
      Logger.error('TimerEngine', 'pause() failed', err);
    }
  }

  reset() {
    try {
      this.pause();
      this.#accumulated = 0;
      this.#startTs = null;
      Logger.info('TimerEngine', 'Reset. elapsed set to 0.');
    } catch (err) {
      Logger.error('TimerEngine', 'reset() failed', err);
    }
  }

  #loop() {
    try {
      if (!this.#running) return;
      this.#onTick(this.elapsedMs);
      this.#rafId = requestAnimationFrame(() => this.#loop());
    } catch (err) {
      Logger.error('TimerEngine', '#loop() threw — stopping timer', err);
      this.#running = false;
    }
  }
}

Logger.info('TimerEngine', 'Class defined');


/* ────────────────────────────────────────────────────────────
   §3 · LAP REPOSITORY  (S: only lap data management)
   ──────────────────────────────────────────────────────────── */
class LapRepository {
  /** @type {Array<{index:number, totalMs:number, deltaMs:number}>} */
  #laps = [];

  get count() { return this.#laps.length; }
  get all()   { return [...this.#laps]; } // defensive copy

  /**
   * Add a new lap entry.
   * @param {number} totalMs  — absolute elapsed at lap moment
   * @returns {{ index:number, totalMs:number, deltaMs:number }}
   */
  add(totalMs) {
    try {
      if (typeof totalMs !== 'number' || totalMs < 0) {
        throw new RangeError(`LapRepository.add: invalid totalMs → ${totalMs}`);
      }
      const prev = this.#laps.at(-1)?.totalMs ?? 0;
      const deltaMs = totalMs - prev;
      const entry = { index: this.#laps.length + 1, totalMs, deltaMs };
      this.#laps.push(entry);
      Logger.info('LapRepository', `Lap #${entry.index} saved — total:${TimeFormatter.toString(totalMs)} delta:${TimeFormatter.toDelta(deltaMs)}`);
      return entry;
    } catch (err) {
      Logger.error('LapRepository', 'add() failed', err);
      throw err;
    }
  }

  clear() {
    const prev = this.#laps.length;
    this.#laps = [];
    Logger.info('LapRepository', `Cleared ${prev} laps`);
  }

  /** Index of the lap with the shortest delta (best lap) */
  bestIndex() {
    try {
      if (!this.#laps.length) return -1;
      return this.#laps.reduce((best, lap, i, arr) =>
        lap.deltaMs < arr[best].deltaMs ? i : best, 0);
    } catch (err) {
      Logger.error('LapRepository', 'bestIndex() failed', err);
      return -1;
    }
  }

  /** Index of the lap with the longest delta (worst lap) */
  worstIndex() {
    try {
      if (!this.#laps.length) return -1;
      return this.#laps.reduce((worst, lap, i, arr) =>
        lap.deltaMs > arr[worst].deltaMs ? i : worst, 0);
    } catch (err) {
      Logger.error('LapRepository', 'worstIndex() failed', err);
      return -1;
    }
  }
}

Logger.info('LapRepository', 'Class defined');


/* ────────────────────────────────────────────────────────────
   §4 · DISPLAY SERVICE  (S: only DOM rendering responsibility)
   ──────────────────────────────────────────────────────────── */
class DisplayService {
  /** @type {Map<string, HTMLElement>} */
  #els = new Map();

  constructor() {
    Logger.info('DisplayService', 'Constructor called — querying DOM elements');
    this.#bindElements();
  }

  #bindElements() {
    const ids = [
      'disp-h', 'disp-m', 'disp-s', 'disp-ms',
      'sep-1', 'sep-2',
      'status-dot', 'status-label',
      'btn-primary', 'btn-lap', 'btn-reset',
      'laps-section', 'laps-list', 'lap-count',
      'btn-clear-laps',
    ];

    try {
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el) {
          Logger.warn('DisplayService', `Element #${id} not found in DOM`);
        }
        this.#els.set(id, el);
      }
      Logger.info('DisplayService', `Bound ${this.#els.size} elements`);
    } catch (err) {
      Logger.error('DisplayService', '#bindElements() failed', err);
    }
  }

  /** @param {string} id */
  #el(id) {
    const el = this.#els.get(id);
    if (!el) Logger.warn('DisplayService', `#el() — #${id} is null/undefined`);
    return el;
  }

  /**
   * Update the main time display.
   * @param {number} totalMs
   */
  updateTime(totalMs) {
    try {
      const { h, m, s, ms } = TimeFormatter.decompose(totalMs);
      const cs = Math.floor(ms / 10);

      const hEl  = this.#el('disp-h');
      const mEl  = this.#el('disp-m');
      const sEl  = this.#el('disp-s');
      const msEl = this.#el('disp-ms');

      if (hEl)  hEl.textContent  = TimeFormatter.pad(h);
      if (mEl)  mEl.textContent  = TimeFormatter.pad(m);
      if (sEl)  sEl.textContent  = TimeFormatter.pad(s);
      if (msEl) msEl.textContent = `.${TimeFormatter.pad(cs)}`;
    } catch (err) {
      Logger.error('DisplayService', 'updateTime() failed', err);
    }
  }

  /**
   * Set UI status: 'idle' | 'running' | 'paused'
   * @param {'idle'|'running'|'paused'} state
   */
  setStatus(state) {
    try {
      Logger.debug('DisplayService', `setStatus(${state})`);
      const dot   = this.#el('status-dot');
      const label = this.#el('status-label');
      const sep1  = this.#el('sep-1');
      const sep2  = this.#el('sep-2');

      const CONFIG = {
        idle:    { dotClass: '',        labelText: 'IDLE',    labelColor: '#003a55', sepClass: 'time-sep' },
        running: { dotClass: 'active',  labelText: 'RUNNING', labelColor: '#00d4ff', sepClass: 'time-sep running' },
        paused:  { dotClass: 'paused',  labelText: 'PAUSED',  labelColor: '#ff6a00', sepClass: 'time-sep' },
      };

      const cfg = CONFIG[state] ?? CONFIG.idle;

      if (dot)   { dot.className = `status-dot ${cfg.dotClass}`; }
      if (label) { label.textContent = cfg.labelText; label.style.color = cfg.labelColor; }
      if (sep1)  sep1.className = cfg.sepClass;
      if (sep2)  sep2.className = cfg.sepClass;
    } catch (err) {
      Logger.error('DisplayService', `setStatus(${state}) failed`, err);
    }
  }

  /**
   * Update primary button appearance.
   * @param {'start'|'pause'|'resume'} mode
   */
  setPrimaryBtn(mode) {
    try {
      const btn = this.#el('btn-primary');
      if (!btn) return;

      const CONFIG = {
        start:  { cls: 'btn-start', label: '▶ START',  aria: 'Start stopwatch'  },
        pause:  { cls: 'btn-pause', label: '‖ PAUSE',  aria: 'Pause stopwatch'  },
        resume: { cls: 'btn-start', label: '▶ RESUME', aria: 'Resume stopwatch' },
      };

      const cfg = CONFIG[mode] ?? CONFIG.start;

      // Remove all variant classes first
      btn.classList.remove('btn-start', 'btn-pause');
      btn.classList.add(cfg.cls);
      btn.textContent = cfg.label;
      btn.setAttribute('aria-label', cfg.aria);
      Logger.debug('DisplayService', `setPrimaryBtn(${mode})`);
    } catch (err) {
      Logger.error('DisplayService', `setPrimaryBtn(${mode}) failed`, err);
    }
  }

  /**
   * Enable or disable action buttons.
   * @param {{ lap?: boolean, reset?: boolean }} state
   */
  setButtonsEnabled({ lap, reset } = {}) {
    try {
      const lapBtn   = this.#el('btn-lap');
      const resetBtn = this.#el('btn-reset');

      if (lapBtn   && lap   !== undefined) lapBtn.disabled   = !lap;
      if (resetBtn && reset !== undefined) resetBtn.disabled = !reset;

      Logger.debug('DisplayService', `setButtonsEnabled lap=${lap} reset=${reset}`);
    } catch (err) {
      Logger.error('DisplayService', 'setButtonsEnabled() failed', err);
    }
  }

  /**
   * Re-render the full laps list.
   * @param {Array<{index,totalMs,deltaMs}>} laps
   * @param {number} bestIdx
   * @param {number} worstIdx
   */
  renderLaps(laps, bestIdx, worstIdx) {
    try {
      const container = this.#el('laps-list');
      const section   = this.#el('laps-section');
      const countEl   = this.#el('lap-count');

      if (!container) return;

      // Show / hide laps section without layout shifts to top card
      if (section) {
        if (laps.length > 0) section.classList.add('visible');
        else section.classList.remove('visible');
      }

      if (countEl) countEl.textContent = laps.length;

      // Build DOM in one pass — avoids repeated reflows
      const fragment = document.createDocumentFragment();

      // Render newest first (reverse) so latest lap is at top
      [...laps].reverse().forEach((lap, revIdx) => {
        const origIdx = laps.length - 1 - revIdx;
        const item = document.createElement('div');
        item.className = 'lap-item';
        item.setAttribute('role', 'listitem');
        item.setAttribute('aria-label', `Lap ${lap.index}: ${TimeFormatter.toString(lap.totalMs)}`);

        if (laps.length > 1) {
          if (origIdx === bestIdx)  item.classList.add('lap-best');
          if (origIdx === worstIdx) item.classList.add('lap-worst');
        }

        const numEl   = document.createElement('span');
        numEl.className   = 'lap-number';
        numEl.textContent = TimeFormatter.pad(lap.index);

        const timeEl  = document.createElement('span');
        timeEl.className   = 'lap-time';
        timeEl.textContent = TimeFormatter.toString(lap.totalMs);

        const deltaEl = document.createElement('span');
        deltaEl.className   = 'lap-delta';
        deltaEl.textContent = TimeFormatter.toDelta(lap.deltaMs);

        item.append(numEl, timeEl, deltaEl);
        fragment.appendChild(item);
      });

      container.textContent = ''; // clear
      container.appendChild(fragment);

      Logger.debug('DisplayService', `renderLaps() — rendered ${laps.length} entries`);
    } catch (err) {
      Logger.error('DisplayService', 'renderLaps() failed', err);
    }
  }

  /** Reset all display to initial state. */
  resetDisplay() {
    try {
      this.updateTime(0);
      this.setStatus('idle');
      this.setPrimaryBtn('start');
      this.setButtonsEnabled({ lap: false, reset: false });
      Logger.info('DisplayService', 'resetDisplay() complete');
    } catch (err) {
      Logger.error('DisplayService', 'resetDisplay() failed', err);
    }
  }
}

Logger.info('DisplayService', 'Class defined');


/* ────────────────────────────────────────────────────────────
   §5 · KEYBOARD SERVICE  (S: only keyboard input handling)
   ──────────────────────────────────────────────────────────── */
class KeyboardService {
  /** @type {Map<string, Function>} */
  #handlers = new Map();
  #bound = null;

  constructor() {
    Logger.info('KeyboardService', 'Constructor called');
  }

  /**
   * @param {string} key - e.g. ' ', 'l', 'r'
   * @param {Function} handler
   */
  register(key, handler) {
    try {
      if (typeof handler !== 'function') throw new TypeError('handler must be a function');
      this.#handlers.set(key.toLowerCase(), handler);
      Logger.debug('KeyboardService', `Registered key: "${key}"`);
    } catch (err) {
      Logger.error('KeyboardService', `register("${key}") failed`, err);
    }
  }

  attach() {
    try {
      if (this.#bound) {
        Logger.warn('KeyboardService', 'attach() called more than once — skipping');
        return;
      }
      this.#bound = (e) => this.#onKey(e);
      document.addEventListener('keydown', this.#bound);
      Logger.info('KeyboardService', 'Keyboard listener attached');
    } catch (err) {
      Logger.error('KeyboardService', 'attach() failed', err);
    }
  }

  detach() {
    try {
      if (this.#bound) {
        document.removeEventListener('keydown', this.#bound);
        this.#bound = null;
        Logger.info('KeyboardService', 'Keyboard listener detached');
      }
    } catch (err) {
      Logger.error('KeyboardService', 'detach() failed', err);
    }
  }

  #onKey(e) {
    try {
      // Ignore when focus is on an input
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;

      const key = e.key === ' ' ? ' ' : e.key.toLowerCase();
      const handler = this.#handlers.get(key);
      if (handler) {
        e.preventDefault();
        Logger.debug('KeyboardService', `Key triggered: "${e.key}"`);
        handler();
      }
    } catch (err) {
      Logger.error('KeyboardService', '#onKey() threw', err);
    }
  }
}

Logger.info('KeyboardService', 'Class defined');


/* ────────────────────────────────────────────────────────────
   §6 · STOPWATCH CONTROLLER  (orchestrator — D principle)
   ──────────────────────────────────────────────────────────── */
class StopwatchController {
  /** @type {'idle'|'running'|'paused'} */
  #state = 'idle';

  /**
   * @param {TimerEngine}    engine
   * @param {LapRepository}  lapRepo
   * @param {DisplayService} display
   * @param {KeyboardService} keyboard
   */
  constructor(engine, lapRepo, display, keyboard) {
    Logger.info('StopwatchController', 'Constructor called');
    try {
      if (!(engine   instanceof TimerEngine))    throw new TypeError('engine must be TimerEngine');
      if (!(lapRepo  instanceof LapRepository))  throw new TypeError('lapRepo must be LapRepository');
      if (!(display  instanceof DisplayService)) throw new TypeError('display must be DisplayService');
      if (!(keyboard instanceof KeyboardService)) throw new TypeError('keyboard must be KeyboardService');

      this.#engine   = engine;
      this.#lapRepo  = lapRepo;
      this.#display  = display;
      this.#keyboard = keyboard;
    } catch (err) {
      Logger.error('StopwatchController', 'Constructor failed', err);
      throw err;
    }
  }

  /** @type {TimerEngine}    */ #engine;
  /** @type {LapRepository}  */ #lapRepo;
  /** @type {DisplayService} */ #display;
  /** @type {KeyboardService} */ #keyboard;

  init() {
    Logger.group('StopwatchController.init()');
    try {
      this.#bindButtons();
      this.#bindKeyboard();
      this.#display.resetDisplay();
      this.#display.renderLaps([], -1, -1);
      Logger.info('StopwatchController', 'Initialised successfully');
    } catch (err) {
      Logger.error('StopwatchController', 'init() failed', err);
    }
    Logger.groupEnd();
  }

  #bindButtons() {
    try {
      const bind = (id, handler) => {
        const el = document.getElementById(id);
        if (!el) { Logger.warn('StopwatchController', `Button #${id} not found`); return; }
        el.addEventListener('click', () => {
          try { handler(); }
          catch (err) { Logger.error('StopwatchController', `Handler for #${id} threw`, err); }
        });
        Logger.debug('StopwatchController', `Bound click on #${id}`);
      };

      bind('btn-primary',    () => this.#onPrimary());
      bind('btn-lap',        () => this.#onLap());
      bind('btn-reset',      () => this.#onReset());
      bind('btn-clear-laps', () => this.#onClearLaps());

      Logger.info('StopwatchController', 'Buttons bound');
    } catch (err) {
      Logger.error('StopwatchController', '#bindButtons() failed', err);
    }
  }

  #bindKeyboard() {
    try {
      this.#keyboard.register(' ', () => this.#onPrimary());
      this.#keyboard.register('l', () => this.#onLap());
      this.#keyboard.register('r', () => this.#onReset());
      this.#keyboard.attach();
      Logger.info('StopwatchController', 'Keyboard bindings registered');
    } catch (err) {
      Logger.error('StopwatchController', '#bindKeyboard() failed', err);
    }
  }

  /* ── Actions ─────────────────────────────────── */

  #onPrimary() {
    try {
      Logger.info('StopwatchController', `#onPrimary() — current state: ${this.#state}`);
      if (this.#state === 'idle' || this.#state === 'paused') {
        this.#start();
      } else if (this.#state === 'running') {
        this.#pause();
      }
    } catch (err) {
      Logger.error('StopwatchController', '#onPrimary() failed', err);
    }
  }

  #start() {
    try {
      this.#engine.start();
      this.#state = 'running';
      this.#display.setStatus('running');
      this.#display.setPrimaryBtn('pause');
      this.#display.setButtonsEnabled({ lap: true, reset: true });
      Logger.info('StopwatchController', 'Timer started/resumed');
    } catch (err) {
      Logger.error('StopwatchController', '#start() failed', err);
    }
  }

  #pause() {
    try {
      this.#engine.pause();
      this.#state = 'paused';
      this.#display.setStatus('paused');
      this.#display.setPrimaryBtn('resume');
      this.#display.setButtonsEnabled({ lap: true, reset: true });
      Logger.info('StopwatchController', `Timer paused at ${TimeFormatter.toString(this.#engine.elapsedMs)}`);
    } catch (err) {
      Logger.error('StopwatchController', '#pause() failed', err);
    }
  }

  #onLap() {
    try {
      if (this.#state !== 'running') {
        Logger.warn('StopwatchController', 'Lap attempted while not running — ignored');
        return;
      }
      const totalMs = this.#engine.elapsedMs;
      const entry   = this.#lapRepo.add(totalMs);

      Logger.group(`Lap #${entry.index} saved`);
      Logger.info('StopwatchController', `  Absolute : ${TimeFormatter.toString(entry.totalMs)}`);
      Logger.info('StopwatchController', `  Delta    : ${TimeFormatter.toDelta(entry.deltaMs)}`);
      Logger.groupEnd();

      this.#refreshLaps();
    } catch (err) {
      Logger.error('StopwatchController', '#onLap() failed', err);
    }
  }

  #onReset() {
    try {
      Logger.info('StopwatchController', `#onReset() — state was: ${this.#state}`);
      this.#engine.reset();
      this.#lapRepo.clear();
      this.#state = 'idle';
      this.#display.resetDisplay();
      this.#display.renderLaps([], -1, -1);
    } catch (err) {
      Logger.error('StopwatchController', '#onReset() failed', err);
    }
  }

  #onClearLaps() {
    try {
      Logger.info('StopwatchController', '#onClearLaps() called');
      this.#lapRepo.clear();
      this.#refreshLaps();
    } catch (err) {
      Logger.error('StopwatchController', '#onClearLaps() failed', err);
    }
  }

  #refreshLaps() {
    try {
      this.#display.renderLaps(
        this.#lapRepo.all,
        this.#lapRepo.bestIndex(),
        this.#lapRepo.worstIndex(),
      );
    } catch (err) {
      Logger.error('StopwatchController', '#refreshLaps() failed', err);
    }
  }

  /** Called by TimerEngine on every animation frame tick */
  onTick(elapsedMs) {
    try {
      this.#display.updateTime(elapsedMs);
    } catch (err) {
      Logger.error('StopwatchController', 'onTick() failed', err);
    }
  }
}

Logger.info('StopwatchController', 'Class defined');


/* ────────────────────────────────────────────────────────────
   §7 · BOOTSTRAP  — wire everything together
   ──────────────────────────────────────────────────────────── */
(function bootstrap() {
  Logger.group('Bootstrap');
  try {
    Logger.info('Bootstrap', 'DOM ready — wiring dependencies');

    const lapRepo  = new LapRepository();
    const display  = new DisplayService();
    const keyboard = new KeyboardService();

    // TimerEngine needs a tick callback — inject controller's method post-construction
    let controller; // forward reference
    const engine = new TimerEngine((elapsedMs) => {
      try {
        controller?.onTick(elapsedMs);
      } catch (err) {
        Logger.error('Bootstrap', 'Tick propagation failed', err);
      }
    });

    controller = new StopwatchController(engine, lapRepo, display, keyboard);
    controller.init();

    Logger.info('Bootstrap', '✓ Stopwatch Timer ready');
  } catch (err) {
    Logger.error('Bootstrap', 'Fatal initialisation error — app cannot start', err);
    // Surface a minimal user-facing message
    const body = document.body;
    if (body) {
      const msg = document.createElement('div');
      msg.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#010810;color:#ff4444;font-family:monospace;font-size:1rem;z-index:99999;';
      msg.textContent = '[ERROR] App failed to initialise. Check the console for details.';
      body.appendChild(msg);
    }
  }
  Logger.groupEnd();
})();
