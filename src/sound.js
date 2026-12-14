// Authentic Chess.com-style layered wooden WebAudio sound effects + Korean Coach Voice (TTS) engine.

let ctx = null;
let master = null;
let enabled = true;
let voiceEnabled = true;
let audioUnlocked = false;
let speechUnlocked = false;

let cachedVoices = [];
let activeUtterance = null; // retained at module scope so Chrome/WebKit GC never drops onend
let activeEndCb = null;
let fallbackTimer = null;
let startFallbackTimer = null;
let speakDelayTimer = null;
let speakSeq = 0;

export const setSound = (on) => { enabled = !!on; };
export const isSoundEnabled = () => enabled;

export function setVoice(on) {
  voiceEnabled = !!on;
  if (!voiceEnabled) stopVoice();
}
export const isVoiceEnabled = () => voiceEnabled;
export const isSpeaking = () => Boolean(activeUtterance);

const hasWindow = () => typeof window !== 'undefined';

function ac() {
  if (!hasWindow()) return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.88;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function out() {
  const c = ac();
  return c ? (master || c.destination) : null;
}

function refreshVoices() {
  if (!hasWindow() || !('speechSynthesis' in window)) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length) cachedVoices = list;
  } catch { /* ignore */ }
  return cachedVoices;
}

if (hasWindow() && 'speechSynthesis' in window) {
  refreshVoices();
  try {
    window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
  } catch {
    window.speechSynthesis.onvoiceschanged = refreshVoices;
  }
}

/**
 * Unlock WebAudio + Web Speech API inside a synchronous user gesture (pointerdown / click)
 * so iOS Safari and Android Chrome allow async playback after Stockfish finishes thinking.
 */
export function unlockAudio() {
  if (!hasWindow()) return;
  try {
    const c = ac();
    if (c && !audioUnlocked) {
      const buf = c.createBuffer(1, 1, c.sampleRate || 44100);
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(out());
      src.start(0);
      audioUnlocked = true;
    }
  } catch { /* ignore */ }

  try {
    if (!speechUnlocked && 'speechSynthesis' in window) {
      speechUnlocked = true;
      refreshVoices();
      const synth = window.speechSynthesis;
      if (!synth.speaking && !synth.pending) {
        const u = new SpeechSynthesisUtterance(' ');
        u.lang = 'ko-KR';
        u.volume = 0;
        u.rate = 2;
        synth.speak(u);
      }
    }
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Layered Physical Wooden Sound Synthesis (Chess.com Wood Palette)
// ---------------------------------------------------------------------------

/** Low-end tabletop + hollow wooden board body thump with rapid exponential pitch drop. */
function bodyThump(t, fStart, fEnd, dur = 0.05, gain = 0.34, type = 'sine') {
  const c = ac();
  if (!c) return;
  const t0 = c.currentTime + t;
  const osc = c.createOscillator();
  const lp = c.createBiquadFilter();
  const g = c.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(fStart, t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(24, fEnd), t0 + dur * 0.88);

  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(460, t0);

  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  osc.connect(lp).connect(g).connect(out());
  osc.start(t0);
  osc.stop(t0 + dur + 0.015);
}

/** Filtered wood-grain impulse burst (hardwood resonance or crisp contact click). */
function woodGrain(t, freq, Q, dur, gain, decayPow = 5.5, lpFreq = 2600) {
  const c = ac();
  if (!c) return;
  const t0 = c.currentTime + t;
  const len = Math.max(16, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const env = Math.pow(1 - i / len, decayPow);
    d[i] = (Math.random() * 2 - 1) * env;
  }

  const src = c.createBufferSource();
  src.buffer = buf;

  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(freq, t0);
  bp.Q.setValueAtTime(Q, t0);

  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(lpFreq, t0);

  const g = c.createGain();
  g.gain.setValueAtTime(gain, t0);

  src.connect(bp).connect(lp).connect(g).connect(out());
  src.start(t0);
}

/** Complete 3-layer wooden piece placement (board thump + hardwood body + tabletop contact transient). */
function woodPlace(t, {
  fStart = 165,
  fEnd = 58,
  bodyDur = 0.048,
  bodyGain = 0.36,
  woodFreq = 720,
  woodQ = 2.1,
  woodDur = 0.036,
  woodGain = 0.95,
  clickFreq = 1920,
  clickGain = 0.26,
  lpFreq = 2500,
} = {}) {
  bodyThump(t, fStart, fEnd, bodyDur, bodyGain, 'sine');
  woodGrain(t, woodFreq, woodQ, woodDur, woodGain, 5.5, lpFreq);
  woodGrain(t, clickFreq, 1.7, 0.009, clickGain, 7.0, 4200);
}

/** Warm marimba / resonant chime note for subtle Chess.com UI & review cues. */
function chimeNote(t, freq, dur = 0.22, gain = 0.048, { type = 'sine', lpFreq = 3200, attack = 0.004, overtone = 0.22 } = {}) {
  const c = ac();
  if (!c) return;
  const t0 = c.currentTime + t;

  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(lpFreq, t0);

  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  const o1 = c.createOscillator();
  o1.type = type;
  o1.frequency.setValueAtTime(freq, t0);
  o1.connect(lp);

  lp.connect(g).connect(out());
  o1.start(t0);
  o1.stop(t0 + dur + 0.02);

  if (overtone > 0) {
    const o2 = c.createOscillator();
    const g2 = c.createGain();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(freq * 2, t0);
    g2.gain.setValueAtTime(0.0001, t0);
    g2.gain.linearRampToValueAtTime(gain * overtone, t0 + attack);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.55);
    o2.connect(g2).connect(lp);
    o2.start(t0);
    o2.stop(t0 + dur * 0.6 + 0.02);
  }
}

export function playSound(kind) {
  if (!enabled || !kind || !hasWindow()) return;
  try {
    switch (kind) {
      case 'move':
      case 'move-self':
        // Crisp, warm Chess.com standard wood placement
        woodPlace(0, {
          fStart: 168, fEnd: 58, bodyDur: 0.048, bodyGain: 0.37,
          woodFreq: 730, woodQ: 2.1, woodDur: 0.036, woodGain: 0.96,
          clickFreq: 1950, clickGain: 0.28, lpFreq: 2600,
        });
        break;

      case 'move-opponent':
        // Slightly deeper, warmer, softer wood placement so coach moves are audibly distinct
        woodPlace(0, {
          fStart: 142, fEnd: 51, bodyDur: 0.052, bodyGain: 0.31,
          woodFreq: 605, woodQ: 2.2, woodDur: 0.038, woodGain: 0.82,
          clickFreq: 1520, clickGain: 0.19, lpFreq: 2150,
        });
        break;

      case 'capture':
        // Punchy Chess.com wood-on-wood piece clack + firm board thud + subtle piece-knock tail
        bodyThump(0, 265, 92, 0.026, 0.26, 'triangle');
        woodGrain(0, 1480, 2.0, 0.024, 0.95, 5.0, 3800);
        woodGrain(0, 2450, 1.6, 0.008, 0.36, 7.5, 5000);
        woodPlace(0.017, {
          fStart: 184, fEnd: 54, bodyDur: 0.056, bodyGain: 0.44,
          woodFreq: 690, woodQ: 1.95, woodDur: 0.042, woodGain: 1.12,
          clickFreq: 2080, clickGain: 0.34, lpFreq: 2900,
        });
        woodGrain(0.052, 1180, 2.4, 0.018, 0.20, 6.0, 2400);
        break;

      case 'castle':
        // Sequential two-piece placement: King (0ms) -> Rook (~85ms)
        woodPlace(0, {
          fStart: 166, fEnd: 58, bodyDur: 0.046, bodyGain: 0.35,
          woodFreq: 710, woodGain: 0.92, clickFreq: 1880, clickGain: 0.26,
        });
        woodPlace(0.085, {
          fStart: 176, fEnd: 62, bodyDur: 0.044, bodyGain: 0.34,
          woodFreq: 790, woodGain: 0.94, clickFreq: 2040, clickGain: 0.28,
        });
        break;

      case 'check':
      case 'move-check':
        // Wood placement + Chess.com urgent crisp percussive check accent/ping
        woodPlace(0, {
          fStart: 174, fEnd: 60, bodyDur: 0.046, bodyGain: 0.36,
          woodFreq: 760, woodGain: 0.95, clickFreq: 2050, clickGain: 0.30,
        });
        woodGrain(0.004, 2650, 3.0, 0.014, 0.32, 6.5, 5200);
        chimeNote(0.006, 587.33, 0.17, 0.055, { type: 'triangle', lpFreq: 2400, attack: 0.003, overtone: 0.35 });
        chimeNote(0.012, 1174.66, 0.19, 0.048, { type: 'sine', lpFreq: 3800, attack: 0.003, overtone: 0.18 });
        break;

      case 'promote':
        // Wood placement + bright upward resonant chime
        woodPlace(0, {
          fStart: 168, fEnd: 58, bodyDur: 0.048, bodyGain: 0.35,
          woodFreq: 740, woodGain: 0.9, clickFreq: 1960, clickGain: 0.26,
        });
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          chimeNote(0.018 + i * 0.042, f, 0.24, 0.046, { type: 'sine', lpFreq: 3800, overtone: 0.25 });
        });
        break;

      case 'illegal':
        // Low muted Chess.com wooden dull double-bonk
        bodyThump(0, 138, 86, 0.085, 0.30, 'triangle');
        woodGrain(0, 290, 2.8, 0.032, 0.45, 5.0, 520);
        bodyThump(0.072, 112, 72, 0.095, 0.26, 'triangle');
        woodGrain(0.072, 245, 2.8, 0.034, 0.38, 5.0, 460);
        break;

      case 'start':
      case 'game-start':
        // Crisp Chess.com game-start wooden cue + warm rising fifth
        woodPlace(0, {
          fStart: 162, fEnd: 62, bodyDur: 0.04, bodyGain: 0.26,
          woodFreq: 760, woodDur: 0.028, woodGain: 0.68, clickFreq: 1950, clickGain: 0.2,
        });
        chimeNote(0.01, 392.0, 0.18, 0.042, { type: 'sine', lpFreq: 2400, overtone: 0.2 });
        chimeNote(0.075, 587.33, 0.26, 0.048, { type: 'sine', lpFreq: 2800, overtone: 0.22 });
        break;

      case 'end':
      case 'game-end':
        // Warm Chess.com game-over resonant chord/cadence
        woodPlace(0, {
          fStart: 150, fEnd: 55, bodyDur: 0.045, bodyGain: 0.22,
          woodFreq: 680, woodDur: 0.028, woodGain: 0.55, clickFreq: 1700, clickGain: 0.14,
        });
        [261.63, 392.0, 523.25, 659.25, 783.99].forEach((f, i) => {
          chimeNote(0.015 + i * 0.038, f, 0.55, 0.042, { type: 'sine', lpFreq: 2800, attack: 0.008, overtone: 0.16 });
        });
        break;

      case 'brilliant':
      case 'great':
        // Subtle, tasteful Chess.com sparkle review chime
        [783.99, 1046.5, 1318.51, 1567.98].forEach((f, i) => {
          chimeNote(i * 0.036, f, 0.28, 0.038, { type: 'sine', lpFreq: 4500, attack: 0.003, overtone: 0.28 });
        });
        break;

      case 'good':
      case 'best':
        // Clean soft ding for best / good moves
        chimeNote(0, 659.25, 0.14, 0.034, { type: 'sine', lpFreq: 3000, overtone: 0.18 });
        chimeNote(0.055, 880.0, 0.20, 0.036, { type: 'sine', lpFreq: 3200, overtone: 0.18 });
        break;

      case 'bad':
      case 'mistake':
      case 'blunder':
        // Subtle low muted marimba cue for mistake / blunder
        chimeNote(0, 329.63, 0.16, 0.044, { type: 'triangle', lpFreq: 950, overtone: 0.08 });
        chimeNote(0.085, 246.94, 0.24, 0.046, { type: 'triangle', lpFreq: 820, overtone: 0.06 });
        break;

      case 'hint':
      case 'notify':
        chimeNote(0, 783.99, 0.17, 0.034, { type: 'sine', lpFreq: 3000, overtone: 0.2 });
        break;

      default:
        break;
    }
  } catch { /* WebAudio unavailable */ }
}

// ---------------------------------------------------------------------------
// Korean Chess SAN Pronunciation Normalizer & Coach Voice (TTS)
// ---------------------------------------------------------------------------

const SAN_PIECE_KO = { K: '킹', Q: '퀸', R: '룩', B: '비숍', N: '나이트' };
const DIGIT_FINAL = { 0: 'ㅇ', 1: 'ㄹ', 2: '', 3: 'ㅁ', 4: '', 5: '', 6: 'ㄱ', 7: 'ㄹ', 8: 'ㄹ', 9: '' };
const LATIN_FINAL = { l: 'ㄹ', m: 'ㅁ', n: 'ㄴ', r: 'ㄹ' };

function finalConsonant(word) {
  const w = String(word).replace(/[^0-9A-Za-z\uAC00-\uD7A3]+$/g, '');
  const ch = w[w.length - 1];
  if (!ch) return '';
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    if (!jong) return '';
    return jong === 8 ? 'ㄹ' : 'x';
  }
  if (/[0-9]/.test(ch)) return DIGIT_FINAL[ch];
  return LATIN_FINAL[ch.toLowerCase()] || '';
}

function fixParticle(spoken, particle) {
  if (!particle) return spoken;
  const f = finalConsonant(spoken);
  const has = f !== '';
  switch (particle) {
    case '을':
    case '를':
      return spoken + (has ? '을' : '를');
    case '이':
    case '가':
      return spoken + (has ? '이' : '가');
    case '은':
    case '는':
      return spoken + (has ? '은' : '는');
    case '과':
    case '와':
      return spoken + (has ? '과' : '와');
    case '으로':
    case '로':
      return spoken + (has && f !== 'ㄹ' ? '으로' : '로');
    case '이었어요':
    case '였어요':
      return spoken + (has ? '이었어요' : '였어요');
    case '이에요':
    case '예요':
      return spoken + (has ? '이에요' : '예요');
    default:
      return spoken + particle;
  }
}

function checkSuffix(sym) {
  if (sym === '#') return ' 체크메이트';
  if (sym === '+') return ' 체크';
  return '';
}

// Attached Korean josa immediately following a SAN move or score token
const JOSA_TAIL = '(으로|로|이었어요|였어요|이에요|예요|은|는|이|가|을|를|과|와)?(?=$|[\\s.,!?~…;:)"\'\\]}])';

/**
 * Normalize coach text containing embedded chess SAN notation, scores, PV lines,
 * and emojis into clean, natural spoken Korean without mangling English opening names.
 */
export function chessTextForSpeech(text) {
  if (!text) return '';
  let s = String(text).trim();
  if (s === '+') return '체크';
  if (s === '#') return '체크메이트';

  // 1. Strip emojis, pictographs, variation selectors, markdown markers
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]+/gu, '');
  s = s.replace(/[*_`~]+/g, '');

  // 2. Strip parenthesized engine PV lines like (1... e5 2. Nf3 Nc6) or (1. e4 e5)
  s = s.replace(/\(\s*\d+\.{1,3}[^)]*\)/g, '');

  // 3. Replace visual separators (middots, em-dashes, arrows) with natural breath pauses
  s = s.replace(/\s*[·—–]\s*/g, ', ');
  s = s.replace(/→/g, '에서 ');

  // 4. Strip move-annotation glyphs (!!, ??, !?, ?!) attached right after moves
  s = s.replace(/(?<=[0-8+#O])([!?]{2}|\?!|!\?)/g, '');

  // 5. Castling: O-O-O / 0-0-0 -> 퀸사이드 캐슬링, O-O / 0-0 -> 킹사이드 캐슬링
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])(?:O-O-O|0-0-0)([+#])?${JOSA_TAIL}`, 'g'),
    (_, chk, josa) => fixParticle(`퀸사이드 캐슬링${checkSuffix(chk)}`, josa),
  );
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])(?:O-O|0-0)([+#])?${JOSA_TAIL}`, 'g'),
    (_, chk, josa) => fixParticle(`킹사이드 캐슬링${checkSuffix(chk)}`, josa),
  );

  // 6. Mate evaluation scores: +M3 / -M2 / M4
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])([+-])?M(\\d+)${JOSA_TAIL}`, 'g'),
    (_, sign, n, josa) => {
      const prefix = sign === '-' ? '마이너스 ' : sign === '+' ? '플러스 ' : '';
      return fixParticle(`${prefix}${n}수 메이트`, josa);
    },
  );

  // 7. Numeric evaluations: +1.8 -> 플러스 1.8, -0.6 -> 마이너스 0.6 (avoid 1-0 / 0-1)
  s = s.replace(
    /(?<![A-Za-z0-9.])\+([0-9]+(?:\.[0-9]+)?)(?![0-9])/g,
    '플러스 $1',
  );
  s = s.replace(
    /(?<![A-Za-z0-9.\-])-(?=[0-9]+\.[0-9]+|[0-9]+(?![0-9.\-]))([0-9]+(?:\.[0-9]+)?)/g,
    '마이너스 $1',
  );

  // 8. Piece SAN moves: Qxf7#, Bxf7+, Nxe5, Nf6, Rfe1, Qh4xe1+
  // Guarded so English words (Sicilian, Defense, King's) and ECO codes (B21, C50) never match.
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])([KQRBN])([a-h])?([1-8])?(x)?([a-h][1-8])([+#])?${JOSA_TAIL}`, 'g'),
    (_, piece, df, dr, _cap, sq, chk, josa) => {
      const disambig = `${df || ''}${dr || ''}`;
      const body = [SAN_PIECE_KO[piece], disambig, sq].filter(Boolean).join(' ') + checkSuffix(chk);
      return fixParticle(body, josa);
    },
  );

  // 9. Pawn captures (with optional promotion & check/mate): exd5, exd8=Q+
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])([a-h])x([a-h][1-8])(?:=([QRBN]))?([+#])?${JOSA_TAIL}`, 'g'),
    (_, file, sq, promo, chk, josa) => {
      const promoKo = promo ? ` ${SAN_PIECE_KO[promo]} 승진` : '';
      return fixParticle(`${file}폰 ${sq}${promoKo}${checkSuffix(chk)}`, josa);
    },
  );

  // 10. Pawn promotions without capture: e8=Q, a1=N#
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])([a-h][1-8])=([QRBN])([+#])?${JOSA_TAIL}`, 'g'),
    (_, sq, promo, chk, josa) => fixParticle(`${sq} ${SAN_PIECE_KO[promo]} 승진${checkSuffix(chk)}`, josa),
  );

  // 11. Pawn moves with check / checkmate: e4+, g7#
  s = s.replace(
    new RegExp(`(?<![A-Za-z0-9])([a-h][1-8])([+#])${JOSA_TAIL}`, 'g'),
    (_, sq, chk, josa) => fixParticle(`${sq}${checkSuffix(chk)}`, josa),
  );

  // 12. Collapse duplicate 체크 / 체크메이트 when SAN '+'/'#' is immediately followed by '체크'/'체크메이트'
  s = s.replace(/(체크메이트|체크)(?:,\s*|\s+)\1/g, '$1');

  // Collapse extra whitespace / duplicate commas
  s = s.replace(/,\s*,+/g, ', ').replace(/\s+/g, ' ').trim();
  return s;
}

const MALE_VOICE_RE = /injoon|minsu|minsoo|joon|male|남성|진호|민수/i;
const FEMALE_VOICE_RE = /sunhi|yuna|sora|seohyeon|female|여성|유나|소라|서현/i;

function selectCoachVoice(coachKey) {
  const voices = refreshVoices();
  const koVoices = voices.filter((v) => (
    (v.lang && /^ko([-_]|$)/i.test(v.lang)) || /korean|한국어/i.test(v.name || '')
  ));

  if (!koVoices.length) {
    return {
      voice: null,
      pitch: coachKey === 'sora' ? 1.14 : 0.91,
      rate: coachKey === 'sora' ? 1.05 : 1.03,
    };
  }

  // Rank higher-quality / natural voices first
  const score = (v) => {
    let pts = 0;
    const n = v.name || '';
    if (/natural|neural|online|premium|enhanced/i.test(n)) pts += 4;
    if (/google|microsoft|yuna|sunhi|injoon|sora/i.test(n)) pts += 3;
    if (!v.localService) pts += 1;
    return pts;
  };
  const sorted = [...koVoices].sort((a, b) => score(b) - score(a));

  if (coachKey === 'sora') {
    const fem = sorted.find((v) => FEMALE_VOICE_RE.test(v.name || ''));
    const nonMale = sorted.find((v) => !MALE_VOICE_RE.test(v.name || ''));
    const chosen = fem || nonMale || sorted[0];
    const sharedWithJun = sorted.length === 1;
    return {
      voice: chosen,
      pitch: sharedWithJun || !fem ? 1.14 : 1.08,
      rate: 1.05,
    };
  }

  // coachKey === 'jun'
  const male = sorted.find((v) => MALE_VOICE_RE.test(v.name || ''));
  if (male) {
    return { voice: male, pitch: 0.96, rate: 1.03 };
  }
  // If multiple ko voices exist without gender tags, pick an alternate voice from Sora's top choice if quality is close
  const chosen = sorted.length > 1 && !FEMALE_VOICE_RE.test(sorted[1].name || '') ? sorted[1] : sorted[0];
  return {
    voice: chosen,
    pitch: 0.90,
    rate: 1.03,
  };
}

export function stopVoice() {
  speakSeq++;
  if (speakDelayTimer) {
    clearTimeout(speakDelayTimer);
    speakDelayTimer = null;
  }
  if (startFallbackTimer) {
    clearTimeout(startFallbackTimer);
    startFallbackTimer = null;
  }
  if (fallbackTimer) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  activeUtterance = null;
  const endCb = activeEndCb;
  activeEndCb = null;
  if (hasWindow() && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch { /* ignore */ }
  }
  if (endCb) {
    try { endCb(); } catch { /* ignore */ }
  }
}

/**
 * Speak a coaching line in natural Korean TTS.
 * Always cancels any previous utterance so rapid moves never build a laggy queue,
 * and guarantees `onEnd` fires even if mobile Chrome/Safari drops `onend`.
 */
export function speakCoach(text, { coachKey = 'jun', onStart, onEnd } = {}) {
  if (!voiceEnabled || !text || !hasWindow() || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    return false;
  }
  const clean = chessTextForSpeech(text);
  if (!clean) return false;

  let synth;
  try {
    synth = window.speechSynthesis;
  } catch {
    return false;
  }
  if (!synth) return false;

  const wasActive = Boolean(activeUtterance || synth.speaking || synth.pending);
  stopVoice();

  const seq = ++speakSeq;
  const { voice, pitch, rate } = selectCoachVoice(coachKey);
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = voice?.lang || 'ko-KR';
  if (voice) u.voice = voice;
  u.pitch = pitch;
  u.rate = rate;
  u.volume = 1;

  let started = false;
  let finished = false;

  const fireStart = () => {
    if (started || finished || seq !== speakSeq) return;
    started = true;
    if (startFallbackTimer) {
      clearTimeout(startFallbackTimer);
      startFallbackTimer = null;
    }
    try { onStart?.(); } catch { /* ignore */ }
  };

  const finish = () => {
    if (finished || seq !== speakSeq) return;
    finished = true;
    if (startFallbackTimer) {
      clearTimeout(startFallbackTimer);
      startFallbackTimer = null;
    }
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    activeUtterance = null;
    activeEndCb = null;
    try { onEnd?.(); } catch { /* ignore */ }
  };

  activeUtterance = u;
  activeEndCb = () => {
    if (!finished) {
      finished = true;
      try { onEnd?.(); } catch { /* ignore */ }
    }
  };

  u.onstart = fireStart;
  u.onend = finish;
  u.onerror = finish;

  const dispatch = () => {
    if (seq !== speakSeq) return;
    try {
      synth.speak(u);
      speechUnlocked = true;
      // Some Android WebViews play audio without dispatching `onstart`
      startFallbackTimer = setTimeout(() => {
        if (seq === speakSeq && !finished && synth.speaking) fireStart();
      }, 280);
      // Safety timeout in case mobile Chrome / iOS Safari drops `onend`
      const maxMs = Math.min(20000, Math.max(3200, clean.length * 165));
      fallbackTimer = setTimeout(finish, maxMs);
    } catch {
      finish();
    }
  };

  // On iOS Safari / Android Chrome, calling speak() synchronously in the same tick as cancel()
  // when an utterance was actively playing can swallow the new utterance; a 25ms gap avoids it,
  // while immediate synchronous speak() when idle preserves user-gesture unlock!
  if (wasActive) {
    speakDelayTimer = setTimeout(() => {
      speakDelayTimer = null;
      dispatch();
    }, 25);
  } else {
    dispatch();
  }

  return true;
}
