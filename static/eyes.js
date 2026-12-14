/*!
 * CarEyes — occhi animati per Giallina (canvas 2D, zero dipendenze)
 *
 * Emozioni scelte dall'LLM : HAPPY EXCITED GOOFY SAD WISE CONFUSED ANGRY
 * Stati di sistema         : THINKING (pensa) LISTENING (ascolto) SLEEPING (dorme)
 * Nessuna bocca, nessuna pupilla: tutta l'espressione passa da forma, palpebre, colore e movimento.
 *
 * Uso minimo:
 *   const eyes = CarEyes.create(document.getElementById('eyes'));
 *   eyes.setIdle('HAPPY');            // espressione a riposo (dal mood)
 *   eyes.thinking(true);              // mentre aspetti l'API
 *   eyes.speak(audioEl, timeline);    // durante il parlato (timeline = [{emotion, at}])
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CarEyes = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Layout (spazio virtuale 640x360, poi scalato al canvas)
   * ------------------------------------------------------------------ */
  const VW = 640, VH = 360;
  const EYE_DX = 118;   // distanza di ogni occhio dal centro
  const EYE_Y = 182;    // quota del centro degli occhi
  const TAU = Math.PI * 2;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, k) => a + (b - a) * k;
  const rand = (a, b) => a + Math.random() * (b - a);
  const easeInOut = p => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${clamp(a, 0, 1).toFixed(3)})`;

  /* ------------------------------------------------------------------ *
   * Pose: ogni emozione è un insieme di parametri numerici. Il passaggio
   * da una all'altra è una molla (leggero rimbalzo), quindi le forme si
   * "trasformano" invece di cambiare di colpo.
   *
   *  w,h,r   dimensioni e raggio d'angolo
   *  top     copertura palpebra superiore (0..1), slant = inclinazione
   *          (>0 arrabbiato: interno più basso, <0 triste: esterno più basso)
   *  bot     copertura palpebra inferiore (0..1)
   *  bend    curvatura px (>0 arco ∩ felice, <0 arco ∪ occhio chiuso)
   *  x,y,rot offset (x verso l'esterno) e rotazione
   * ------------------------------------------------------------------ */
  const CYAN = [120, 232, 255], BLUE = [104, 152, 255], AMBER = [255, 196, 96];
  const RED = [255, 88, 58], DIM = [104, 158, 196];

  const BASE = {
    w: 150, h: 168, r: 46, top: 0, slant: 0, bot: 0, bend: 0,
    x: 0, y: 0, rot: 0, color: CYAN, glow: 1, alpha: 1, custom: 0,
  };

  const POSES = {
    NEUTRAL: {},
    HAPPY: { all: { w: 144, h: 144, top: 0.33, bot: 0.33, bend: 34, y: 12, glow: 1.15 } },
    EXCITED: { all: { w: 164, h: 188, r: 52, glow: 1.55, color: [170, 245, 255], x: -4 } },
    GOOFY: {
      all: { glow: 1.1 },
      L: { w: 116, h: 116, r: 34, rot: -0.2, y: 18, x: 6 },
      R: { w: 176, h: 178, r: 52, rot: 0.14, y: -12, x: -2 },
    },
    SAD: { all: { w: 142, h: 154, r: 44, top: 0.14, slant: -0.5, bot: 0.04, bend: -3, y: 16, glow: 0.8, color: BLUE } },
    WISE: { all: { w: 156, h: 150, r: 36, top: 0.46, bot: 0.2, bend: -6, y: 6, glow: 0.95, color: AMBER } },
    CONFUSED: { all: { custom: 1, glow: 1.1 } },
    ANGRY: { all: { w: 158, h: 140, r: 30, top: 0.26, slant: 0.7, bot: 0.08, y: 6, glow: 1.35, color: RED } },
    THINKING: {
      all: { glow: 1 },
      L: { w: 146, h: 140, top: 0.18, slant: 0.12, y: -2 },
      R: { w: 148, h: 172 },
    },
    LISTENING: { all: { w: 156, h: 182, r: 50, glow: 1.25, y: -4 } },
    SLEEPING: { all: { w: 126, h: 30, r: 15, bend: -16, y: 14, glow: 0.4, color: DIM } },
  };

  // Effetti di contorno (0/1 per emozione): rossore, linee di moto, onde sonore, bolle, zzz
  const FX = {
    HAPPY: { blush: 1 }, EXCITED: { lines: 1 }, LISTENING: { waves: 1 },
    THINKING: { bubbles: 1 }, SLEEPING: { zzz: 1 },
  };
  const FX_KEYS = ['blush', 'lines', 'waves', 'bubbles', 'zzz'];

  // Sguardo di base (spostamento di entrambi gli occhi) e quanto contano i micro-movimenti a riposo
  const GAZE = { THINKING: [-34, -40] };
  const GAZE_AMT = { THINKING: 0.25, GOOFY: 0.3, CONFUSED: 0.3, ANGRY: 0.35, SLEEPING: 0 };

  const ALIASES = {
    FELICE: 'HAPPY', ENTUSIASTA: 'EXCITED', BUFFO: 'GOOFY', TRISTE: 'SAD', SAGGIO: 'WISE',
    CONFUSO: 'CONFUSED', PENSA: 'THINKING', ASCOLTO: 'LISTENING', DORME: 'SLEEPING',
    ARRABBIATA: 'ANGRY', IDLE: 'NEUTRAL',
  };
  const EMOTIONS = Object.keys(POSES).filter(k => k !== 'NEUTRAL');

  function norm(e) {
    if (!e) return null;
    const k = String(e).trim().toUpperCase();
    const n = ALIASES[k] || k;
    return POSES[n] ? n : 'NEUTRAL';
  }

  function resolvePose(name, eye) {
    const p = POSES[name] || {};
    const o = Object.assign({}, BASE, p.all, eye === 0 ? p.L : p.R);
    const out = {};
    for (const k in o) if (k !== 'color') out[k] = o[k];
    out.cr = o.color[0]; out.cg = o.color[1]; out.cb = o.color[2];
    return out;
  }

  /* ------------------------------------------------------------------ *
   * Molle (rigidezza, smorzamento). Le forme rimbalzano appena, i colori no.
   * ------------------------------------------------------------------ */
  const KEYS = ['w', 'h', 'r', 'top', 'slant', 'bot', 'bend', 'x', 'y', 'rot', 'cr', 'cg', 'cb', 'glow', 'alpha', 'custom'];
  const SHAPE_SPR = [190, 17.5], SOFT_SPR = [60, 15.5];
  const SPR = {};
  KEYS.forEach(k => { SPR[k] = ['cr', 'cg', 'cb', 'glow', 'alpha', 'custom'].includes(k) ? SOFT_SPR : SHAPE_SPR; });

  /* ------------------------------------------------------------------ *
   * Movimenti procedurali sovrapposti alla posa (respiro, rimbalzi, tremori…)
   * I = intensità (0.55 a riposo, 1 quando parla)
   * ------------------------------------------------------------------ */
  function motion(emo, t, e, I) {
    const m = { x: 0, y: 0, rot: 0, sw: 1, sh: 1, top: 0, gl: 0 };
    const ph = e * 1.7;
    switch (emo) {
      case 'HAPPY':
        m.y = -Math.abs(Math.sin(t * 3.1)) * 6 * I;
        m.rot = Math.sin(t * 1.7) * 0.04 * I;
        m.sh = 1 + Math.sin(t * 6.2) * 0.012 * I;
        break;
      case 'EXCITED':
        m.y = -Math.abs(Math.sin(t * 8.5)) * 10 * I;
        m.x = Math.sin(t * 29 + ph) * 1.6 * I;
        m.sw = 1 + Math.sin(t * 17) * 0.03 * I;
        m.sh = 1 + Math.cos(t * 17) * 0.025 * I;
        break;
      case 'GOOFY':
        m.rot = Math.sin(t * 2.3 + ph * 1.3) * 0.17 * I;
        m.sw = 1 + Math.sin(t * 3.1 + ph * 2) * 0.07 * I;
        m.sh = 1 + Math.cos(t * 2.6 + ph) * 0.07 * I;
        m.y = Math.sin(t * 1.9 + ph * 2.2) * 7 * I;
        m.x = Math.sin(t * 0.9 + ph) * 5 * I;
        break;
      case 'SAD': {
        const sigh = Math.pow(Math.max(0, Math.sin(t * 1.05)), 6);
        m.y = Math.sin(t * 0.8) * 2.5 * I + sigh * 7 * I;
        m.sh = 1 - sigh * 0.04 * I;
        break;
      }
      case 'WISE':
        m.sh = 1 + Math.sin(t * 1.1) * 0.02 * I;
        m.top = Math.sin(t * 0.6) * 0.025 * I;
        break;
      case 'CONFUSED':
        m.y = Math.sin(t * 2.2 + ph) * 3.5 * I;
        m.rot = Math.sin(t * 1.3) * 0.05 * I;
        break;
      case 'THINKING':
        m.top = (e === 0 ? 0.05 : 0) * Math.sin(t * 1.3) * I;
        m.y = Math.sin(t * 1.1 + ph) * 3 * I;
        break;
      case 'LISTENING':
        m.sh = 1 + Math.sin(t * 5) * 0.012 * I;
        m.y = Math.sin(t * 1.8) * 2 * I;
        break;
      case 'SLEEPING': {
        const br = Math.sin(t * 1.5);
        m.sh = 1 + br * 0.14;
        m.y = br * 2.5;
        m.gl = br * 0.12;
        break;
      }
      case 'ANGRY':
        m.x = Math.sin(t * 51 + ph) * 1.3 * I;
        m.y = Math.sin(t * 57 + ph * 3) * 1.0 * I;
        m.top = Math.sin(t * 8) * 0.02 * I;
        m.gl = Math.sin(t * 5.5) * 0.18 * I;
        break;
      default:
        m.y = Math.sin(t * 1.4 + ph) * 2 * I;
    }
    return m;
  }

  /* ------------------------------------------------------------------ *
   * Disegno di un occhio: area tra due curve (palpebra sup. / inf.),
   * poi "gonfiata" con un tratto tondo di spessore 2r -> angoli sempre
   * arrotondati, anche sulle forme sottili (archi felici, occhi chiusi).
   * ------------------------------------------------------------------ */
  const N = 28;
  const bufT = new Float32Array(N + 1), bufB = new Float32Array(N + 1);

  function drawEyeShape(ctx, P, side, S, col, alpha, glow, lowPower) {
    const w = P.w, h = Math.max(8, P.h), hw = w / 2, hh = h / 2;
    let minThick = 1e9;
    for (let i = 0; i <= N; i++) {
      const t = -1 + (2 * i) / N;
      const inn = -side * t;                      // +1 = lato interno (verso il centro)
      const arch = P.bend * (1 - t * t);
      const cT = clamp(P.top + P.slant * 0.5 * inn, 0, 0.97);
      const cB = clamp(P.bot, 0, 0.97);
      let a = -hh + h * cT - arch, b = hh - h * cB - arch;
      if (b - a < 8) { const m = (a + b) / 2; a = m - 4; b = m + 4; }
      bufT[i] = a; bufB[i] = b;
      if (b - a < minThick) minThick = b - a;
    }
    const r = clamp(Math.min(P.r, minThick / 2, hw), 1, 999);
    const rx = Math.max(0, hw - r);

    ctx.beginPath();
    for (let i = 0; i <= N; i++) {
      const x = -rx + (2 * rx * i) / N;
      if (i === 0) ctx.moveTo(x, bufT[i] + r); else ctx.lineTo(x, bufT[i] + r);
    }
    for (let i = N; i >= 0; i--) ctx.lineTo(-rx + (2 * rx * i) / N, bufB[i] - r);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = r * 2;

    const light = [lerp(col[0], 255, 0.4), lerp(col[1], 255, 0.4), lerp(col[2], 255, 0.4)];
    const g = ctx.createLinearGradient(0, -hh, 0, hh);
    g.addColorStop(0, rgba(light, alpha));
    g.addColorStop(1, rgba(col, alpha));

    const OFF = 3000;                               // l'ombra viene disegnata con la forma fuori schermo,
    const halo = (blur, a) => {                     // così il bagliore non si sovrappone al corpo dell'occhio
      const m = ctx.getTransform();
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(-OFF, 0);
      ctx.shadowOffsetX = m.a * OFF;
      ctx.shadowOffsetY = m.b * OFF;
      ctx.shadowColor = rgba(col, a * Math.min(1, glow));
      ctx.shadowBlur = blur * glow * S;
      ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
      ctx.fill(); ctx.stroke();
      ctx.restore();
    };
    if (!lowPower) halo(70, 0.7);                  // alone ampio
    halo(22, 0.95);                                 // alone stretto
    ctx.fillStyle = g; ctx.strokeStyle = g;
    ctx.fill(); ctx.stroke();
  }

  /* Occhio "a spirale" di CONFUSED. Sostituibile con registerRenderer('CONFUSED', fn). */
  function drawSpiral(ctx, o) {
    const { cx, cy, side, t, alpha, color, size, S, glow } = o;
    const turns = 2.7, R = size * 0.47, steps = Math.round(turns * 28);
    const dir = side < 0 ? 1 : -1;                  // le due spirali girano in senso opposto
    const spin = t * 3.4 * dir;
    const sc = 0.7 + 0.3 * alpha;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sc, sc);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.072;
    ctx.strokeStyle = rgba(color, alpha);
    ctx.shadowColor = rgba(color, 0.9 * alpha);
    ctx.shadowBlur = 26 * glow * S;
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const k = i / steps, a = k * turns * TAU * dir + spin, rr = k * R;
      const x = Math.cos(a) * rr, y = Math.sin(a) * rr;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  /* ------------------------------------------------------------------ *
   * Classe principale
   * ------------------------------------------------------------------ */
  class Eyes {
    constructor(el, opts) {
      this.opts = Object.assign({
        background: null,        // es. '#05080c'; null = trasparente
        idle: 'NEUTRAL',         // espressione a riposo iniziale
        followPointer: true,     // gli occhi seguono dito/mouse
        sleepAfterMs: 120000,    // si addormenta dopo X ms senza attività (0 = mai)
        wakeOnInput: true,       // si sveglia al tocco/tasto
        lowPower: false,         // true = niente bloom (display lenti)
        useAudioAnalyser: false, // true = occhi che pulsano a tempo con l'audio vero
        maxDpr: 2,
        onEmotionChange: null,   // callback(newEmotion, prevEmotion) ad ogni cambio di espressione
      }, opts || {});

      if (el && el.tagName === 'CANVAS') this.canvas = el;
      else {
        this.canvas = document.createElement('canvas');
        this.canvas.style.cssText = 'display:block;width:100%;height:100%';
        (el || document.body).appendChild(this.canvas);
      }
      this.ctx = this.canvas.getContext('2d');
      this.renderers = { CONFUSED: drawSpiral };

      this.val = [{}, {}]; this.vel = [{}, {}]; this.tgt = [{}, {}];
      this.fx = {}; this.fxT = {}; this.fxV = {};
      FX_KEYS.forEach(k => { this.fx[k] = 0; this.fxT[k] = 0; this.fxV[k] = 0; });
      this.g = { x: 0, y: 0, vx: 0, vy: 0 };
      this.gazeBase = [0, 0]; this.gazeAmt = 1;
      this.sac = { x: 0, y: 0, next: 0 };
      this.look = null;
      this.level = 0; this._ext = 0; this._lvT = 0;
      this.I = 0.55;
      this.customName = 'CONFUSED';

      this.idle = norm(this.opts.idle) || 'NEUTRAL';
      this.override = null; this.overrideKind = null; this._holdTimer = null;
      this.speechEmotion = null; this._speech = null;
      this.cur = null;
      this._blink = null; this._nextBlink = 0;
      this._now = performance.now(); this._last = this._now;
      this.lastActivity = this._now;

      this._onPointer = this._onPointer.bind(this);
      this._onInput = this._onInput.bind(this);
      this._frame = this._frame.bind(this);
      this._resize = this._resize.bind(this);

      if (this.opts.followPointer) window.addEventListener('pointermove', this._onPointer, { passive: true });
      window.addEventListener('pointerdown', this._onInput, { passive: true });
      window.addEventListener('keydown', this._onInput);
      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(this._resize);
        this._ro.observe(this.canvas);
      } else window.addEventListener('resize', this._resize);

      this._resize();
      this._enter(this.idle, true);
      this._raf = requestAnimationFrame(this._frame);
    }

    /* ---------------------------- API pubblica ---------------------------- */

    get emotions() { return EMOTIONS.slice(); }
    get current() { return this.cur; }

    /** Espressione a riposo (di solito `idle_emotion` restituita dal server). */
    setIdle(e) { this.idle = norm(e) || 'NEUTRAL'; }

    /** Forza un'espressione. holdMs > 0: poi torna da sola a quella a riposo. */
    setEmotion(e, holdMs) {
      this._touch();
      this._setOverride(norm(e), 'manual');
      if (holdMs > 0) this._holdTimer = setTimeout(() => { if (this.overrideKind === 'manual') this._setOverride(null); }, holdMs);
    }

    /** Occhi "pensa" mentre aspetti la risposta del modello. */
    thinking(on = true) { this._modeOverride('THINKING', 'thinking', on); }

    /** Occhi "ascolto" (microfono/registrazione attiva). */
    listening(on = true) { this._modeOverride('LISTENING', 'listening', on); }

    sleep() { if (!this._speech) this._setOverride('SLEEPING', 'sleep'); }
    wake() { if (this.overrideKind === 'sleep') this._setOverride(null); this.lastActivity = performance.now(); }

    /**
     * Anima gli occhi durante l'audio. `timeline` = [{emotion, at}] con at in 0..1 (come da /api/chat).
     * Chiamala insieme ad audio.play(). Alla fine tornano all'espressione a riposo.
     */
    speak(audio, timeline) {
      this._touch();
      this.stopSpeaking();
      this._speech = { audio, timeline: this._tl(timeline), t0: performance.now(), analyser: null };
      if (this.opts.useAudioAnalyser) this._speech.analyser = this._analyser(audio);
    }

    /** Come speak() ma senza audio (TTS fallito o prova): durata in ms. */
    speakFor(ms, timeline) {
      this._touch();
      this.stopSpeaking();
      this._speech = { audio: null, dur: Math.max(300, ms), timeline: this._tl(timeline), t0: performance.now() };
    }

    stopSpeaking() { this._speech = null; this.speechEmotion = null; }

    /** Livello vocale/microfono 0..1: fa "respirare" gli occhi a tempo. */
    setLevel(v) { this._ext = clamp(+v || 0, 0, 1); }

    /** Sguardo manuale: x,y in -1..1; lookAt(null) per tornare automatico. */
    lookAt(x, y) { this.look = x == null ? null : { x: clamp(x, -1, 1), y: clamp(y, -1, 1), until: performance.now() + 2500 }; }

    /** Sostituisce il disegno di un'emozione "custom" (oggi solo CONFUSED).
     *  fn(ctx, { cx, cy, side, t, alpha, color, size, S, glow }): side -1 occhio sx, +1 dx. */
    registerRenderer(name, fn) { this.renderers[norm(name)] = fn; }

    destroy() {
      cancelAnimationFrame(this._raf);
      clearTimeout(this._holdTimer);
      window.removeEventListener('pointermove', this._onPointer);
      window.removeEventListener('pointerdown', this._onInput);
      window.removeEventListener('keydown', this._onInput);
      window.removeEventListener('resize', this._resize);
      if (this._ro) this._ro.disconnect();
    }

    /* ----------------------------- interni ----------------------------- */

    _tl(timeline) {
      const tl = (timeline || []).map(s => ({ emotion: norm(s.emotion), at: +s.at || 0 })).filter(s => s.emotion);
      tl.sort((a, b) => a.at - b.at);
      return tl;
    }

    _touch() { this.lastActivity = performance.now(); if (this.overrideKind === 'sleep') this._setOverride(null); }

    _setOverride(emo, kind) {
      clearTimeout(this._holdTimer);
      this.override = emo || null;
      this.overrideKind = emo ? (kind || 'manual') : null;
    }

    _modeOverride(emo, kind, on) {
      if (on) { this._touch(); this._setOverride(emo, kind); }
      else if (this.overrideKind === kind) this._setOverride(null);
    }

    _onInput() { if (this.opts.wakeOnInput) this.wake(); else this.lastActivity = performance.now(); }

    _onPointer(ev) {
      const r = this.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.look = {
        x: clamp(((ev.clientX - r.left) / r.width - 0.5) * 2, -1, 1),
        y: clamp(((ev.clientY - r.top) / r.height - 0.5) * 2, -1, 1),
        until: performance.now() + 2500,
      };
      this._onInput();
    }

    _analyser(audio) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this._ac = this._ac || new AC();
        if (this._ac.state === 'suspended') this._ac.resume().catch(() => {});
        this._mediaAnalysers = this._mediaAnalysers || new WeakMap();
        if (this._mediaAnalysers.has(audio)) return this._mediaAnalysers.get(audio);
        const src = this._ac.createMediaElementSource(audio);
        const an = this._ac.createAnalyser();
        an.fftSize = 256;
        src.connect(an); an.connect(this._ac.destination);   // l'audio resta udibile
        const entry = { an, buf: new Uint8Array(an.fftSize) };
        this._mediaAnalysers.set(audio, entry);
        return entry;
      } catch (e) { return null; }
    }

    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, this.opts.maxDpr);
      const r = this.canvas.getBoundingClientRect();
      const cw = r.width || this.canvas.clientWidth || VW;
      const ch = r.height || this.canvas.clientHeight || VH;
      this.canvas.width = Math.max(1, Math.round(cw * dpr));
      this.canvas.height = Math.max(1, Math.round(ch * dpr));
      const scale = Math.min(cw / VW, ch / VH);
      this.S = scale * dpr;
      this.ox = ((cw - VW * scale) / 2) * dpr;
      this.oy = ((ch - VH * scale) / 2) * dpr;
    }

    _enter(name, snap) {
      const prev = this.cur;
      this.cur = name;
      for (let e = 0; e < 2; e++) {
        this.tgt[e] = resolvePose(name, e);
        if (snap) { this.val[e] = Object.assign({}, this.tgt[e]); this.vel[e] = {}; KEYS.forEach(k => { this.vel[e][k] = 0; }); }
      }
      const fx = FX[name] || {};
      FX_KEYS.forEach(k => { this.fxT[k] = fx[k] || 0; if (snap) this.fx[k] = this.fxT[k]; });
      this.gazeBase = GAZE[name] || [0, 0];
      this.gazeAmt = GAZE_AMT[name] != null ? GAZE_AMT[name] : 1;
      if (POSES[name].all && POSES[name].all.custom) this.customName = name;
      if (snap) return;

      if (typeof this.opts.onEmotionChange === 'function') {
        try { this.opts.onEmotionChange(name, prev); } catch (e) {}
      }

      if (prev === 'SLEEPING') {                    // risveglio: apre di scatto con un piccolo salto
        this._blink = null;
        for (let e = 0; e < 2; e++) { this.vel[e].h += 320; this.vel[e].y -= 160; }
      } else if (name !== 'SLEEPING') {             // cambio espressione: ammicca e salta appena
        this._startBlink(this._now, 0.2);
        for (let e = 0; e < 2; e++) this.vel[e].y -= 90;
      }
    }

    _startBlink(now, dur) { this._blink = { t0: now, dur: (dur || 0.22) * 1000, dbl: Math.random() < 0.22 }; }

    _blinkVal(now) {
      const b = this._blink;
      if (!b) return 0;
      const p = (now - b.t0) / b.dur;
      if (p >= 1) { this._blink = b.dbl ? { t0: now, dur: 190, dbl: false } : null; return 0; }
      return p < 0.4 ? easeInOut(p / 0.4) : 1 - easeInOut((p - 0.4) / 0.6);
    }

    _speechState(now) {
      const s = this._speech;
      if (!s) return null;
      let p;
      if (s.audio) {
        const a = s.audio;
        if (a.ended || a.error) return null;
        if (a.paused && now - s.t0 > 6000) return null;          // play() mai partito
        const d = a.duration;
        p = isFinite(d) && d > 0 ? a.currentTime / d : 0;
      } else {
        p = (now - s.t0) / s.dur;
        if (p >= 1) return null;
      }
      let emo = s.timeline.length ? s.timeline[0].emotion : null;
      for (const seg of s.timeline) if (seg.at <= p + 0.001) emo = seg.emotion;
      return { emo, p };
    }

    _frame(now) {
      this._raf = requestAnimationFrame(this._frame);
      const dt = clamp((now - this._last) / 1000, 0, 0.05);
      this._last = now; this._now = now;
      this._update(now, dt);
      this._draw(now);
    }

    _update(now, dt) {
      const t = now / 1000;

      // parlato -> emozione per segmento
      const sp = this._speechState(now);
      if (this._speech && !sp) { this._speech = null; this.speechEmotion = null; }
      else this.speechEmotion = sp ? sp.emo : null;

      // sonno automatico
      if (this.opts.sleepAfterMs > 0 && !this.override && !this._speech && now - this.lastActivity > this.opts.sleepAfterMs) this.sleep();

      // emozione corrente
      const want = this.speechEmotion || this.override || this.idle;
      if (want !== this.cur) this._enter(want, false);

      // intensità: piena se c'è un evento, ridotta a riposo
      const loud = !!(this._speech || this.override);
      this.I += ((loud ? 1 : 0.55) - this.I) * (1 - Math.exp(-dt * 5));

      // ammiccamenti casuali
      if (this._nextBlink === 0) this._nextBlink = now + rand(1200, 3000);
      if (now > this._nextBlink && !this._blink && this.cur !== 'SLEEPING' && this.val[0].custom < 0.5) {
        this._startBlink(now, 0.22);
        this._nextBlink = now + rand(2400, 5800) * (this.cur === 'ANGRY' ? 1.8 : 1);
      }

      // micro-movimenti dello sguardo
      if (now > this.sac.next) {
        const still = Math.random() < 0.25;
        this.sac.x = still ? 0 : rand(-12, 12);
        this.sac.y = still ? 0 : rand(-7, 7);
        this.sac.next = now + rand(1000, 3200);
      }
      if (this.look && now > this.look.until) this.look = null;
      let tx = this.gazeBase[0] + this.sac.x * this.gazeAmt;
      let ty = this.gazeBase[1] + this.sac.y * this.gazeAmt;
      if (this.look) { tx += this.look.x * 16 * Math.max(this.gazeAmt, 0.35); ty += this.look.y * 10 * Math.max(this.gazeAmt, 0.35); }
      if (this.cur === 'SLEEPING') { tx = 0; ty = 0; }
      this._gTarget = [tx, ty];

      // livello vocale
      let lt = this._ext;
      if (this._speech) {
        const an = this._speech.analyser;
        if (an) {
          an.an.getByteTimeDomainData(an.buf);
          let sum = 0;
          for (let i = 0; i < an.buf.length; i++) { const v = (an.buf[i] - 128) / 128; sum += v * v; }
          lt = clamp(Math.sqrt(sum / an.buf.length) * 3.2, 0, 1);
        } else lt = Math.abs(Math.sin(t * 9.1) * Math.sin(t * 4.3 + 1.2)) * 0.9;
      }
      this.level += (lt - this.level) * (1 - Math.exp(-dt * 16));

      this._integrate(dt);
    }

    _integrate(dt) {
      const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
      for (let s = 0; s < n; s++) {
        for (let e = 0; e < 2; e++) {
          const v = this.val[e], vl = this.vel[e], tg = this.tgt[e];
          for (let i = 0; i < KEYS.length; i++) {
            const k = KEYS[i], sp = SPR[k];
            vl[k] += (sp[0] * (tg[k] - v[k]) - sp[1] * vl[k]) * h;
            v[k] += vl[k] * h;
          }
        }
        for (let i = 0; i < FX_KEYS.length; i++) {
          const k = FX_KEYS[i];
          this.fxV[k] += (SOFT_SPR[0] * (this.fxT[k] - this.fx[k]) - SOFT_SPR[1] * this.fxV[k]) * h;
          this.fx[k] += this.fxV[k] * h;
        }
        const g = this.g, gt = this._gTarget || [0, 0];
        g.vx += (110 * (gt[0] - g.x) - 19 * g.vx) * h; g.x += g.vx * h;
        g.vy += (110 * (gt[1] - g.y) - 19 * g.vy) * h; g.y += g.vy * h;
      }
    }

    /* ---------------------------- rendering ---------------------------- */

    _draw(now) {
      const ctx = this.ctx, S = this.S, t = now / 1000;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (this.opts.background) { ctx.fillStyle = this.opts.background; ctx.fillRect(0, 0, this.canvas.width, this.canvas.height); }
      else ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.setTransform(S, 0, 0, S, this.ox, this.oy);

      const I = this.I, lv = this.level;
      const blink = this._blinkVal(now);
      const v0 = this.val[0];
      const col = [clamp(v0.cr, 0, 255), clamp(v0.cg, 0, 255), clamp(v0.cb, 0, 255)];
      const fx = this.fx;

      this._fxBehind(ctx, t, S, col, lv);

      for (let e = 0; e < 2; e++) {
        const side = e === 0 ? -1 : 1;
        const v = this.val[e], m = motion(this.cur, t, e, I);
        const c = [clamp(v.cr, 0, 255), clamp(v.cg, 0, 255), clamp(v.cb, 0, 255)];
        const cust = clamp(v.custom, 0, 1);
        const bl = blink * (1 - cust);
        const sh = m.sh * (1 + lv * 0.07);
        const sw = m.sw * (1 - lv * 0.025);
        const P = {
          w: v.w * sw, h: lerp(v.h * sh, 8, bl), r: v.r,
          top: v.top + m.top, slant: v.slant, bot: v.bot, bend: v.bend,
        };
        const cx = VW / 2 + side * (EYE_DX + v.x + m.x) + this.g.x;
        const cy = EYE_Y + v.y + m.y + this.g.y;
        const rot = v.rot + m.rot;
        const glow = Math.max(0.05, v.glow + m.gl + lv * 0.25);
        
        if (cust < 0.6) {                 // l'occhio "pieno" si rimpicciolisce e sfuma mentre entra la spirale
          const k = 1 - cust * 0.6;
          const shapeAlpha = clamp(1 - cust / 0.6, 0, 1);
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(rot);
          ctx.scale(k, k);
          drawEyeShape(ctx, P, side, S, c, shapeAlpha, glow * shapeAlpha, this.opts.lowPower);
          ctx.restore();
        }
        if (cust > 0.01) {
          const fn = this.renderers[this.customName];
          if (fn) fn(ctx, { cx, cy, side, t, alpha: cust, color: c, size: Math.max(v.w, v.h), S, glow });
        }
        this._e = this._e || [];
        this._e[e] = { cx, cy, w: P.w, h: P.h, c };
      }

      if (fx.blush > 0.01) this._blush(ctx, S, fx.blush);
      this._fxFront(ctx, t, S, col);
    }

    _fxBehind(ctx, t, S, col, lv) {
      const fx = this.fx;
      if (fx.waves > 0.01) {            // onde sonore che convergono verso gli occhi
        ctx.save();
        ctx.lineCap = 'round'; ctx.lineWidth = 7;
        ctx.shadowColor = rgba(col, 0.8); ctx.shadowBlur = 14 * S;
        for (let e = 0; e < 2; e++) {
          const side = e === 0 ? -1 : 1, dir = side < 0 ? Math.PI : 0;
          const cx = VW / 2 + side * (EYE_DX + this.val[e].x) + this.g.x, cy = EYE_Y + this.val[e].y + this.g.y;
          for (let k = 0; k < 3; k++) {
            const p = (t * 0.85 + k / 3) % 1, R = 152 - p * 48;
            ctx.strokeStyle = rgba(col, Math.sin(p * Math.PI) * fx.waves * (0.55 + 0.45 * lv));
            ctx.beginPath(); ctx.arc(cx, cy, R, dir - 0.5, dir + 0.5); ctx.stroke();
          }
        }
        ctx.restore();
      }
      if (fx.lines > 0.01) {            // linee di moto dell'entusiasmo
        ctx.save();
        ctx.lineCap = 'round'; ctx.lineWidth = 6;
        ctx.shadowColor = rgba(col, 0.8); ctx.shadowBlur = 12 * S;
        for (let e = 0; e < 2; e++) {
          const side = e === 0 ? -1 : 1, up = side < 0 ? Math.PI + 0.7 : -0.7;
          const cx = VW / 2 + side * (EYE_DX + this.val[e].x) + this.g.x, cy = EYE_Y + this.val[e].y + this.g.y - 8;
          for (let j = -1; j <= 1; j++) {
            const R = 112 + (j === 0 ? 12 : 0) + Math.sin(t * 26 + j + e) * 3;
            ctx.strokeStyle = rgba(col, fx.lines * (0.45 + 0.55 * Math.abs(Math.sin(t * 13 + j * 1.3))));
            ctx.beginPath(); ctx.arc(cx, cy, R, up + j * 0.34 - 0.15, up + j * 0.34 + 0.15); ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    _blush(ctx, S, amt) {
      ctx.save();
      ctx.shadowColor = rgba([255, 120, 170], 0.9 * amt); ctx.shadowBlur = 18 * S;
      ctx.fillStyle = rgba([255, 150, 190], 0.9 * amt);
      for (let e = 0; e < 2; e++) {
        const side = e === 0 ? -1 : 1, E = this._e && this._e[e];
        if (!E) continue;
        ctx.beginPath();
        ctx.ellipse(E.cx + side * 26, E.cy + 56, 24, 11, side * -0.12, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    _fxFront(ctx, t, S, col) {
      const fx = this.fx;
      if (fx.bubbles > 0.01) {          // bollicine del pensiero
        const bx = VW / 2 + EYE_DX + 52, by = EYE_Y - 78;
        const spots = [[0, 0, 6], [28, -30, 10], [68, -68, 16]];
        const cyc = (t * 0.8) % 1.8;
        ctx.save();
        ctx.shadowColor = rgba(col, 0.8); ctx.shadowBlur = 12 * S;
        spots.forEach((s, k) => {
          const on = clamp((cyc - k * 0.4) * 4, 0, 1) * clamp((1.7 - cyc) * 4, 0, 1);
          const r = s[2] * (1 + 0.12 * Math.sin(t * 2.2 + k));
          ctx.strokeStyle = rgba(col, 0.9 * on * fx.bubbles);
          ctx.fillStyle = rgba(col, 0.25 * on * fx.bubbles);
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(bx + s[0], by + s[1] + Math.sin(t * 1.6 + k) * 2, r, 0, TAU); ctx.fill(); ctx.stroke();
        });
        ctx.restore();
      }
      if (fx.zzz > 0.01) {              // zzz che salgono
        ctx.save();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.shadowColor = rgba(col, 0.7); ctx.shadowBlur = 10 * S;
        for (let k = 0; k < 3; k++) {
          const p = (t * 0.33 + k / 3) % 1;
          ctx.fillStyle = rgba(col, Math.sin(p * Math.PI) * 0.85 * fx.zzz);
          ctx.font = `700 ${(16 + p * 26).toFixed(1)}px "Trebuchet MS", system-ui, sans-serif`;
          ctx.fillText(k === 0 ? 'z' : 'Z', VW / 2 + EYE_DX + 54 + p * 72 + Math.sin(t * 1.4 + k) * 4, EYE_Y - 54 - p * 112);
        }
        ctx.restore();
      }
    }
  }

  return {
    create: (el, opts) => new Eyes(el, opts),
    Eyes,
    EMOTIONS,
    normalize: norm,
  };
});
