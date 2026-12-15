import './style.css';
import { Chess } from 'chess.js';
import { Engine } from './engine.js';
import { Board, isKnightJump } from './board.js';
import {
  classifyMove, winPctFor, winPctWhite, evalText, moveAccuracy, gameAccuracy, badgeSVG,
  CLASSES, CLASS_ORDER, uciToObj, lineEval, VALUES,
} from './classify.js';
import {
  explainUserMove, explainCoachMoveWithVoice, hintWithVoice, gameOverWithVoice,
  greetingWithVoice, retryWithVoice, resetDialogueMemory, sanOf, lineSan, josa,
} from './coach.js';
import {
  playSound, setSound, setVoice, unlockAudio, speakCoach, stopVoice, isSpeaking, preloadVoiceClips,
} from './sound.js';
import { ICONS } from './icons.js';
import { PIECES } from './data/pieces.js';
import OPENINGS from './data/openings.json';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
// Asymmetric fast profiles: MultiPV 2 (~300ms) while user thinks, MultiPV 1 (~66-180ms) on reply,
// plus background pondering of top 2 candidate moves for 0ms cache hits.
const ANALYSIS_BEFORE = { depth: 12, multipv: 2, movetime: 450 };
const ANALYSIS_AFTER = { depth: 12, multipv: 1, movetime: 350 };
const ANALYSIS_PONDER = { depth: 11, multipv: 1, movetime: 300, background: true };
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PRELOAD_CLIPS = ['greet_w_1', 'greet_w_2', 'greet_b_1', 'greet_b_2', 'book_generic_1', 'best_1', 'coach_book'];

const COACHES = {
  jun: { key: 'jun', name: '코치 준', img: `${import.meta.env.BASE_URL}img/coach-jun.jpg`, tagline: '친절하고 차근차근 설명해요' },
  sora: { key: 'sora', name: '코치 소라', img: `${import.meta.env.BASE_URL}img/coach-sora.jpg`, tagline: '전술과 계산을 꼼꼼히 짚어줘요' },
};

// Below 1400 a custom weakening is used (Stockfish's UCI_Elo floor is 1320).
const LEVELS = [
  { elo: 250, label: '입문', depth: 1, multipv: 12, tol: 30, random: 0.25 },
  { elo: 400, label: '초보', depth: 2, multipv: 10, tol: 20, random: 0.15 },
  { elo: 600, label: '초급', depth: 3, multipv: 8, tol: 12, random: 0.08 },
  { elo: 800, label: '초급+', depth: 4, multipv: 6, tol: 7, random: 0.04 },
  { elo: 1000, label: '중급', depth: 6, multipv: 5, tol: 4.5, random: 0.02 },
  { elo: 1200, label: '중급+', depth: 8, multipv: 4, tol: 2.5, random: 0.01 },
  { elo: 1400, label: '클럽', uci: true, movetime: 300 },
  { elo: 1600, label: '클럽+', uci: true, movetime: 360 },
  { elo: 1800, label: '상급', uci: true, movetime: 420 },
  { elo: 2000, label: '전문가', uci: true, movetime: 500 },
  { elo: 2200, label: '마스터', uci: true, movetime: 600 },
  { elo: 2500, label: '그랜드마스터', uci: true, movetime: 700 },
  { elo: 3000, label: '최대 강도', max: true, movetime: 900 },
];

const SETTINGS_KEY = 'coach-settings-v1';
const settings = Object.assign(
  { evalBar: true, threats: false, badges: true, pause: true, sound: true, voice: true, boardTheme: 'green' },
  JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'),
);
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
setSound(settings.sound);
setVoice(settings.voice);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const $ = (s) => document.querySelector(s);
const opp = (c) => (c === 'w' ? 'b' : 'w');
const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mobileQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(max-width: 980px)')
  : { matches: false };
const isMobileViewport = () => Boolean(mobileQuery.matches);

const S = {
  game: new Chess(),
  history: [],
  viewPly: 0,
  userColor: 'w',
  coachColor: 'b',
  level: LEVELS[4],
  coachKey: 'jun',
  coach: COACHES.jun,
  phase: 'setup', // setup | user | coach | paused | over
  token: 0,
  hint: 0,
  showBest: null,
  result: null,
  threat: null,
  bot: null,
  liveEval: null,
  coachNote: null,
  nextBoardOpts: null,
  speechKind: null,
  lastSpokenText: '',
  lastVoiceId: null,
  queuedCoachCallout: null,
  queuedToken: 0,
};

const cache = new Map(); // fen -> Promise<analysis>
const results = new Map(); // fen -> analysis (resolved)
const threatCache = new Map();

let analysisEngine;
let botEngine;
let board;

// ---------------------------------------------------------------------------
// Coach Voice (Studio Neural Clips) & Mobile Sheet Helpers
// ---------------------------------------------------------------------------
function setSpeakingUI(active) {
  $('#coach-zone')?.classList.toggle('speaking', Boolean(active));
}

function clearQueuedCallout() {
  S.queuedCoachCallout = null;
  S.queuedToken = 0;
}

function currentReplayItem() {
  if (bubble && !bubble.thinking && bubble.voiceId) {
    return { text: bubble.text || '', voiceId: bubble.voiceId };
  }
  if (S.coachNote?.voiceId && S.phase !== 'over') {
    return { text: S.coachNote.text || '', voiceId: S.coachNote.voiceId };
  }
  return { text: S.lastSpokenText || '', voiceId: S.lastVoiceId };
}

function sayCoach(text, { kind = 'normal', voiceId = null } = {}) {
  if (!voiceId && !text) return false;
  S.lastSpokenText = text || '';
  if (voiceId) S.lastVoiceId = voiceId;
  S.speechKind = kind;
  if (!settings.voice || !voiceId) {
    setSpeakingUI(false);
    return false;
  }
  const ok = speakCoach(text, {
    coachKey: S.coachKey,
    voiceId,
    onStart: () => setSpeakingUI(true),
    onEnd: () => {
      if (S.queuedCoachCallout && S.queuedToken === S.token && settings.voice) {
        const followUp = S.queuedCoachCallout;
        clearQueuedCallout();
        sayCoach(followUp.text, { kind: 'coach-callout', voiceId: followUp.voiceId });
        return;
      }
      clearQueuedCallout();
      setSpeakingUI(false);
    },
  });
  if (!ok) setSpeakingUI(false);
  return ok;
}

function queueOrSayCoachMove(text, token, { urgent = false, voiceId = null } = {}) {
  if (!voiceId || !settings.voice) return;
  // Never cut off user-move feedback or opening greeting mid-sentence when coach replies ~700ms later
  if (isSpeaking() && (S.speechKind === 'user-feedback' || S.speechKind === 'greeting')) {
    if (urgent) {
      S.queuedCoachCallout = { text, voiceId };
      S.queuedToken = token;
    }
    return;
  }
  sayCoach(text, { kind: 'coach-move', voiceId });
}

function hydrateIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => {
    const svg = ICONS[el.dataset.icon];
    if (svg) el.innerHTML = svg;
  });
}

function applyBoardTheme(theme = settings.boardTheme || 'green') {
  const valid = ['green', 'brown', 'blue'].includes(theme) ? theme : 'green';
  settings.boardTheme = valid;
  const app = $('#app');
  if (app) {
    app.classList.remove('theme-green', 'theme-brown', 'theme-blue');
    app.classList.add(`theme-${valid}`);
  }
  document.querySelectorAll('.theme-btn[data-theme]').forEach((b) => {
    b.classList.toggle('active', b.dataset.theme === valid);
  });
}

function syncVoiceUI() {
  const on = Boolean(settings.voice);
  const svg = on ? ICONS.voiceOn : ICONS.voiceOff;
  const topBtn = $('#btn-voice-top');
  if (topBtn) {
    topBtn.innerHTML = svg;
    topBtn.classList.toggle('is-on', on);
    topBtn.setAttribute('aria-pressed', String(on));
  }

  const voiceToggleInput = document.querySelector('[data-setting="voice"]');
  if (voiceToggleInput) voiceToggleInput.checked = on;

  const bubToggle = document.querySelector('#bubble [data-action="toggle-voice"]');
  if (bubToggle) {
    bubToggle.innerHTML = svg;
    bubToggle.classList.toggle('is-on', on);
    bubToggle.classList.toggle('is-off', !on);
  }
}

function applyVoiceSetting(on, { announceIfEnabled = false } = {}) {
  unlockAudio();
  settings.voice = Boolean(on);
  saveSettings();
  setVoice(settings.voice);
  if (!settings.voice) {
    clearQueuedCallout();
    setSpeakingUI(false);
  } else if (announceIfEnabled) {
    const replay = currentReplayItem();
    if (replay.voiceId) sayCoach(replay.text, { kind: 'replay', voiceId: replay.voiceId });
  }
  syncVoiceUI();
}

function toggleVoice() {
  applyVoiceSetting(!settings.voice, { announceIfEnabled: true });
}

function replayVoice() {
  unlockAudio();
  clearQueuedCallout();
  if (!settings.voice) {
    settings.voice = true;
    saveSettings();
    setVoice(true);
    syncVoiceUI();
  }
  const replay = currentReplayItem();
  if (replay.voiceId) sayCoach(replay.text, { kind: 'replay', voiceId: replay.voiceId });
}

function openMobileSheet() {
  $('#panel-drawer')?.classList.add('sheet-open');
}

function closeMobileSheet() {
  $('#panel-drawer')?.classList.remove('sheet-open');
}

function toggleMobileSheet() {
  $('#panel-drawer')?.classList.toggle('sheet-open');
}

// ---------------------------------------------------------------------------
// Engine helpers (fast asymmetric MultiPV + background pondering)
// ---------------------------------------------------------------------------
function terminalOf(fen) {
  const ch = new Chess(fen);
  if (ch.isCheckmate()) return { mate: 0, cp: null, winner: opp(ch.turn()) };
  if (ch.isGameOver()) return { cp: 0, mate: null };
  return null;
}

function analyzePos(fen, opts = ANALYSIS_BEFORE) {
  const reqMpv = opts.multipv || 1;
  const cached = cache.get(fen);
  if (cached && cached.multipv >= reqMpv) {
    if (!opts.background && cached.background) {
      // Upgrade a running background ponder to foreground if needed
      cached.background = false;
    }
    return cached.promise;
  }

  const term = terminalOf(fen);
  let p;
  if (term) {
    p = Promise.resolve({ terminal: term, lines: [] });
  } else {
    p = analysisEngine.analyze(fen, {
      ...opts,
      onInfo: (e) => {
        if (currentFen() === fen && e.depth >= 7) {
          S.liveEval = { fen, ev: lineEval(e) };
          renderEval();
        }
      },
    });
  }

  const entry = { multipv: reqMpv, background: Boolean(opts.background), promise: null };
  entry.promise = p.then((r) => {
    if (r && r.cancelled && (!r.lines || !r.lines.length)) {
      if (cache.get(fen) === entry) cache.delete(fen);
      return r;
    }
    if (r && (r.terminal || (r.lines && r.lines.length))) {
      const prev = results.get(fen);
      if (!prev || (r.lines?.length || 0) >= (prev.lines?.length || 0)) {
        results.set(fen, r);
      }
      if (currentFen() === fen) renderEval();
    }
    return r;
  });
  cache.set(fen, entry);
  return entry.promise;
}

/** Speculatively pre-analyze top 2 candidate user moves while the user thinks. */
async function ponderTopMoves(fen, before, token) {
  if (!before?.lines?.length) return;
  const candidates = before.lines.slice(0, 2).map((l) => l.pv?.[0]).filter(Boolean);
  for (const uci of candidates) {
    if (token !== S.token || S.phase !== 'user' || S.game.fen() !== fen) return;
    let nextFen;
    try {
      const ch = new Chess(fen);
      ch.move(uciToObj(uci));
      nextFen = ch.fen();
    } catch {
      continue;
    }
    if (cache.has(nextFen) || terminalOf(nextFen)) continue;
    const res = await analyzePos(nextFen, ANALYSIS_PONDER);
    if (res?.cancelled) return;
  }
}

function evalOf(fen) {
  const r = results.get(fen);
  if (r) return r.terminal || lineEval(r.lines[0]);
  if (S.liveEval && S.liveEval.fen === fen) return S.liveEval.ev;
  return null;
}

async function chooseBotMove(fen, level) {
  const ch = new Chess(fen);
  const legal = ch.moves({ verbose: true });
  if (legal.length === 1) return legal[0].from + legal[0].to + (legal[0].promotion || '');
  if (level.max) {
    const r = await botEngine.analyze(fen, { depth: 22, movetime: level.movetime });
    return r.bestmove;
  }
  if (level.uci) {
    const r = await botEngine.analyze(fen, { depth: 40, movetime: level.movetime, limitElo: level.elo });
    return r.bestmove;
  }
  const r = await botEngine.analyze(fen, { depth: level.depth, multipv: level.multipv });
  const lines = r.lines.filter((l) => l.pv && l.pv.length);
  if (!lines.length) return r.bestmove;
  const me = ch.turn();
  if (Math.random() < level.random) return lines[Math.floor(Math.random() * lines.length)].pv[0];
  const wps = lines.map((l) => winPctFor(lineEval(l), me));
  const top = Math.max(...wps);
  const weights = wps.map((w) => Math.exp(-(top - w) / level.tol));
  let x = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lines.length; i++) {
    x -= weights[i];
    if (x <= 0) return lines[i].pv[0];
  }
  return lines[0].pv[0];
}

// ---------------------------------------------------------------------------
// Game helpers
// ---------------------------------------------------------------------------
const currentFen = () => (S.viewPly === 0 ? S.history.startFen || START_FEN : S.history[S.viewPly - 1].fenAfter);
const isLive = () => S.viewPly === S.history.length;

function gameResult(ch) {
  if (ch.isCheckmate()) return { winner: opp(ch.turn()), reason: '체크메이트' };
  if (ch.isStalemate()) return { winner: null, reason: '스테일메이트' };
  if (ch.isInsufficientMaterial()) return { winner: null, reason: '기물 부족' };
  if (ch.isThreefoldRepetition()) return { winner: null, reason: '3회 반복' };
  if (ch.isDrawByFiftyMoves()) return { winner: null, reason: '50수 규칙' };
  return null;
}

function openingFor(ply) {
  for (let i = ply; i >= 1; i--) {
    const o = OPENINGS[epd(S.history[i - 1].fenAfter)];
    if (o) return { eco: o[0], name: o[1] };
  }
  return null;
}

function rebuildGame() {
  S.game = new Chess();
  for (const h of S.history) S.game.move(h.move);
}

function soundFor(move, ch, isUser = true) {
  if (ch.isCheck()) return 'check';
  if (move.promotion) return 'promote';
  if (move.flags.includes('k') || move.flags.includes('q')) return 'castle';
  if (move.captured) return 'capture';
  return isUser ? 'move-self' : 'move-opponent';
}

function classifyEntry(i, before, after) {
  const h = S.history[i];
  if (h.cls) return h;
  const prev = S.history[i - 1];
  const prevOpp = prev && prev.res ? { loss: prev.res.loss, wpBeforeMine: 100 - prev.res.wpBefore } : null;
  const isBook = !!OPENINGS[epd(h.fenAfter)];
  const res = classifyMove({
    color: h.color, fenBefore: h.fenBefore, move: h.move, before, after, isBook, prevOpp, prevMove: prev?.move,
  });
  h.res = res;
  h.cls = res.cls;
  h.before = before;
  h.after = after;
  h.accuracy = moveAccuracy(res.wpBefore, res.wpAfter);
  return h;
}

// ---------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------
function startGame({ coachKey, levelIdx, color }) {
  S.token++;
  clearQueuedCallout();
  stopVoice();
  resetDialogueMemory();
  analysisEngine.stop();
  botEngine.stop();
  botEngine.newGame();
  S.coachKey = COACHES[coachKey] ? coachKey : 'jun';
  S.coach = COACHES[S.coachKey];
  S.level = LEVELS[levelIdx];
  S.userColor = color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
  S.coachColor = opp(S.userColor);
  S.game = new Chess();
  S.history = [];
  S.viewPly = 0;
  S.hint = 0;
  S.showBest = null;
  S.result = null;
  S.threat = null;
  S.bot = null;
  S.liveEval = null;
  S.coachNote = null;
  S.nextBoardOpts = { animate: false, dropped: false };
  board.setOrientation(S.userColor);
  board.clearUserDrawings();
  closeMobileSheet();
  $('#setup').classList.add('hidden');
  $('#gameover').classList.add('hidden');

  preloadVoiceClips(S.coachKey, PRELOAD_CLIPS);
  const greet = greetingWithVoice({ coachKey: S.coachKey, userColor: S.userColor });
  setBubble({ text: greet.text, voiceId: greet.voiceId });
  playSound('start');
  sayCoach(greet.text, { kind: 'greeting', voiceId: greet.voiceId });
  render();

  if (S.userColor === 'w') {
    S.phase = 'user';
    startUserTurn(S.token);
  } else {
    S.phase = 'coach';
    coachTurn(S.token);
  }
}

function startUserTurn(token) {
  const fen = S.game.fen();
  render();
  analyzePos(fen, ANALYSIS_BEFORE).then((before) => {
    if (token !== S.token || S.phase !== 'user' || S.game.fen() !== fen) return;
    if (settings.threats) computeThreat(fen, token);
    ponderTopMoves(fen, before, token);
  });
}

async function onUserMove(mv, meta = {}) {
  if (S.phase !== 'user' || !isLive()) return;
  unlockAudio();
  const fenBefore = S.game.fen();
  let move;
  try {
    move = S.game.move(mv);
  } catch {
    playSound('illegal');
    render();
    return;
  }
  const token = ++S.token;
  clearQueuedCallout();
  const entry = { move, san: move.san, color: S.userColor, fenBefore, fenAfter: S.game.fen() };
  S.history.push(entry);
  const idx = S.history.length - 1;
  S.viewPly = S.history.length;
  S.hint = 0;
  S.threat = null;
  S.showBest = null;
  S.coachNote = null;
  S.nextBoardOpts = { animate: true, dropped: Boolean(meta?.dropped) };
  playSound(soundFor(move, S.game, true));
  const over = gameResult(S.game);
  S.phase = over ? 'over' : 'coach';

  // Start the coach's reply calculation immediately in parallel
  if (!over) S.bot = { fen: entry.fenAfter, promise: chooseBotMove(entry.fenAfter, S.level) };
  const t0 = performance.now();

  // Instant Opening Book Fast-Path (<10ms, zero waiting on Stockfish!)
  const bookHit = !over && S.history.length <= 16 && OPENINGS[epd(entry.fenAfter)];
  if (bookHit) {
    analysisEngine.cancelBackground();
    const op = openingFor(S.history.length);
    const cachedBefore = results.get(fenBefore) || { lines: [] };
    const cachedAfter = results.get(entry.fenAfter) || { lines: [] };
    entry.cls = 'book';
    entry.accuracy = 100;
    entry.res = { cls: 'book', loss: 0, wpBefore: 50, wpAfter: 50, isTop: true, bestUci: move.from + move.to + (move.promotion || '') };
    entry.feedback = explainUserMove({
      cls: 'book',
      color: S.userColor,
      fenBefore,
      move,
      before: cachedBefore,
      after: cachedAfter,
      opening: op?.name,
      ply: S.history.length,
      coachKey: S.coachKey,
      history: S.history,
    });
    showEntryFeedback(idx);
    render();
    sayCoach(`${entry.san}, ${entry.feedback.label}. ${entry.feedback.text}`, {
      kind: 'user-feedback',
      voiceId: entry.feedback.voiceId,
    });
    // Quietly update eval bar in background without delaying play
    analyzePos(entry.fenAfter, { ...ANALYSIS_AFTER, background: true });
    await sleep(260);
    if (token !== S.token) return;
    coachTurn(token);
    return;
  }

  // Cancel any background ponder/threat search and snap fenBefore if it already reached depth >= 9
  analysisEngine.cancelBackground();
  analysisEngine.stopIfDepthReached(fenBefore, 9);

  // Only show typing indicator if we actually need to wait (skip flicker on 0ms ponder cache hit!)
  const alreadyCached = results.has(fenBefore) && results.has(entry.fenAfter);
  if (!alreadyCached) {
    setBubble({ thinking: true });
    render();
  }

  const [before, after] = await Promise.all([
    analyzePos(fenBefore, ANALYSIS_BEFORE),
    analyzePos(entry.fenAfter, ANALYSIS_AFTER),
  ]);
  if (token !== S.token) return;
  classifyEntry(idx, before, after);
  const op = openingFor(S.history.length);
  entry.feedback = explainUserMove({
    cls: entry.cls,
    color: S.userColor,
    fenBefore,
    move,
    before,
    after,
    opening: op?.name,
    ply: S.history.length,
    sacrifice: entry.res.sacrifice,
    coachKey: S.coachKey,
    history: S.history,
  });
  const bad = ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(entry.cls);
  const evalCue = bad
    ? 'bad'
    : ['brilliant', 'great'].includes(entry.cls)
      ? 'brilliant'
      : entry.cls === 'best'
        ? 'good'
        : null;
  if (evalCue) playSound(evalCue);

  showEntryFeedback(idx);
  render();

  if (!over) {
    sayCoach(`${entry.san}, ${entry.feedback.label}. ${entry.feedback.text}`, {
      kind: 'user-feedback',
      voiceId: entry.feedback.voiceId,
    });
  }

  if (over) return finishGame(over);
  if (bad && settings.pause && entry.cls !== 'inaccuracy') {
    S.phase = 'paused';
    showEntryFeedback(idx);
    render();
    return;
  }
  const elapsed = performance.now() - t0;
  await sleep(Math.max(0, 260 - elapsed));
  if (token !== S.token) return;
  coachTurn(token);
}

async function coachTurn(token) {
  S.phase = 'coach';
  render();
  const fen = S.game.fen();
  const t0 = performance.now();
  let uci;
  if (S.bot && S.bot.fen === fen) uci = await S.bot.promise;
  else uci = await chooseBotMove(fen, S.level);
  S.bot = null;
  if (token !== S.token) return;
  await sleep(Math.max(0, (S.history.length < 2 ? 260 : 140) - (performance.now() - t0)));
  if (token !== S.token) return;

  const fenBefore = fen;
  const move = S.game.move(uciToObj(uci));
  const entry = { move, san: move.san, color: S.coachColor, fenBefore, fenAfter: S.game.fen() };
  S.history.push(entry);
  const idx = S.history.length - 1;
  S.viewPly = S.history.length;
  S.showBest = null;
  S.nextBoardOpts = { animate: true, dropped: false };
  playSound(soundFor(move, S.game, false));
  const over = gameResult(S.game);
  S.phase = over ? 'over' : 'user';
  const isBook = !!OPENINGS[epd(entry.fenAfter)];
  const coachTalk = explainCoachMoveWithVoice({
    fenBefore,
    move,
    coachColor: S.coachColor,
    opening: openingFor(S.history.length)?.name,
    isBook,
    coachLoss: 0,
    coachKey: S.coachKey,
    ply: S.history.length,
  });
  entry.comment = coachTalk.text;
  entry.commentVoiceId = coachTalk.voiceId;

  const lastUser = S.history[idx - 1];
  if (idx === 0) {
    // Coach made the opening move (user plays Black): show directly in main bubble
    S.coachNote = null;
    setBubble({ subtag: `코치의 첫 수 · ${entry.san}`, text: entry.comment, voiceId: entry.commentVoiceId });
  } else {
    S.coachNote = { idx, text: entry.comment, voiceId: entry.commentVoiceId };
    if (lastUser && lastUser.color === S.userColor && lastUser.feedback) showEntryFeedback(idx - 1);
    else renderBubble();
  }
  render();

  if (!over) {
    const urgentCheck = S.game.inCheck() || idx === 0;
    queueOrSayCoachMove(entry.comment, token, { urgent: urgentCheck, voiceId: entry.commentVoiceId });
  }

  if (over) {
    await Promise.all([analyzePos(fenBefore, ANALYSIS_BEFORE), analyzePos(entry.fenAfter, ANALYSIS_AFTER)]);
    return finishGame(over);
  }
  startUserTurn(token);
  // Classify coach move once fenAfter is analysed (for "Miss" detection & coach slip callouts)
  const [before, after] = await Promise.all([
    analyzePos(fenBefore, { ...ANALYSIS_AFTER, background: true }),
    analyzePos(entry.fenAfter, ANALYSIS_BEFORE),
  ]);
  if (token !== S.token || before?.cancelled || after?.cancelled) return;
  if (before?.lines?.length && after?.lines?.length) {
    classifyEntry(idx, before, after);
    if (entry.res.loss >= 0.15) {
      const slipTalk = explainCoachMoveWithVoice({
        fenBefore,
        move,
        coachColor: S.coachColor,
        coachLoss: entry.res.loss,
        coachKey: S.coachKey,
        ply: idx + 1,
      });
      entry.comment = slipTalk.text;
      entry.commentVoiceId = slipTalk.voiceId;
      if (idx === 0) {
        setBubble({ subtag: `코치의 첫 수 · ${entry.san}`, text: entry.comment, voiceId: entry.commentVoiceId });
      } else if (S.coachNote?.idx === idx) {
        S.coachNote.text = entry.comment;
        S.coachNote.voiceId = entry.commentVoiceId;
        renderBubble();
      }
      queueOrSayCoachMove(entry.comment, token, { urgent: true, voiceId: entry.commentVoiceId });
    }
    render();
  }
}

function retryFrom(idx, retryObj) {
  const message = typeof retryObj === 'string' ? retryObj : retryObj?.text || '';
  const voiceId = typeof retryObj === 'object' ? retryObj?.voiceId || null : null;
  // remove the user's move at idx (and everything after it)
  S.token++;
  clearQueuedCallout();
  botEngine.stop();
  S.bot = null;
  S.history.length = idx;
  rebuildGame();
  S.viewPly = S.history.length;
  S.phase = 'user';
  S.hint = 0;
  S.showBest = null;
  S.threat = null;
  S.coachNote = null;
  S.nextBoardOpts = { animate: false, dropped: false };
  board.clearUserDrawings();
  playSound('move-self');
  setBubble({ text: message, voiceId });
  sayCoach(message, { kind: 'retry', voiceId });
  startUserTurn(S.token);
}

function takeback() {
  if (S.phase === 'over' || S.phase === 'setup') return;
  unlockAudio();
  let idx = -1;
  for (let i = S.history.length - 1; i >= 0; i--) {
    if (S.history[i].color === S.userColor) { idx = i; break; }
  }
  if (idx < 0) return;
  retryFrom(idx, retryWithVoice({ coachKey: S.coachKey, kind: 'undo' }));
}

function continueAfterPause() {
  if (S.phase !== 'paused') return;
  unlockAudio();
  S.showBest = null;
  S.viewPly = S.history.length;
  S.nextBoardOpts = { animate: false, dropped: false };
  coachTurn(S.token);
}

async function finishGame(result) {
  S.phase = 'over';
  S.result = result;
  S.token++;
  clearQueuedCallout();
  playSound('end');
  const overMsg = gameOverWithVoice(result, S.userColor, S.coachKey);
  setBubble({
    subtag: result.reason || '대국 종료',
    text: overMsg.text,
    voiceId: overMsg.voiceId,
    actions: [{ id: 'review', label: '게임 리뷰' }, { id: 'new', label: '새 게임', primary: true }],
  });
  sayCoach(overMsg.text, { kind: 'gameover', voiceId: overMsg.voiceId });
  render();
  // make sure every move is classified
  for (let i = 0; i < S.history.length; i++) {
    const h = S.history[i];
    const [b, a] = await Promise.all([analyzePos(h.fenBefore), analyzePos(h.fenAfter)]);
    classifyEntry(i, b, a);
  }
  render();
  showGameOver();
}

function resign() {
  if (S.phase === 'over' || S.phase === 'setup' || !S.history.length) return;
  unlockAudio();
  if (!confirm('정말 기권하시겠어요?')) return;
  finishGame({ winner: S.coachColor, reason: '기권' });
}

async function showHint() {
  if (S.phase !== 'user' || !isLive()) return;
  unlockAudio();
  const fen = S.game.fen();
  S.hint = Math.min(2, S.hint + 1);
  setBubble({ thinking: true });
  const a = await analyzePos(fen);
  if (S.game.fen() !== fen || S.phase !== 'user') return;
  const best = a.lines[0];
  if (!best) return;
  const hint = hintWithVoice(fen, best, S.hint, { ply: S.history.length, coachKey: S.coachKey });
  playSound('hint');
  clearQueuedCallout();
  setBubble({ text: hint.text, hint: true, voiceId: hint.voiceId });
  sayCoach(hint.text, { kind: 'hint', voiceId: hint.voiceId });
  render();
}

async function computeThreat(fen, token) {
  const ch = new Chess(fen);
  if (ch.inCheck()) return;
  const parts = fen.split(' ');
  parts[1] = opp(parts[1]);
  parts[3] = '-';
  const nullFen = parts.join(' ');
  try { new Chess(nullFen); } catch { return; }
  let p = threatCache.get(nullFen);
  if (!p) {
    p = analysisEngine.analyze(nullFen, { depth: 10, multipv: 1, movetime: 250, background: true });
    threatCache.set(nullFen, p);
  }
  const [r, cur] = await Promise.all([p, analyzePos(fen, ANALYSIS_BEFORE)]);
  if (r?.cancelled) {
    threatCache.delete(nullFen);
    return;
  }
  if (token !== S.token || S.game.fen() !== fen) return;
  const t = r.lines[0];
  if (!t || !cur.lines[0]) return;
  const gain = winPctFor(lineEval(t), S.coachColor) - winPctFor(lineEval(cur.lines[0]), S.coachColor);
  if (gain >= 8) {
    S.threat = { uci: t.pv[0], san: sanOf(nullFen, t.pv[0]) };
    render();
  }
}

// ---------------------------------------------------------------------------
// Coach bubble
// ---------------------------------------------------------------------------
let bubble = {};
function setBubble(b) {
  bubble = b;
  renderBubble();
}

function showEntryFeedback(idx) {
  const h = S.history[idx];
  if (!h || !h.feedback) return;
  const bad = ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(h.cls);
  const actions = [];
  if (h.feedback.showBest) actions.push({ id: 'best', label: S.showBest === idx ? '현재 위치로' : '최선의 수 보기', data: idx });
  if (bad && S.phase !== 'over') actions.push({ id: 'retry', label: '다시 시도', data: idx });
  if (S.phase === 'paused' && idx === S.history.length - 1) actions.push({ id: 'continue', label: '계속하기', primary: true });
  setBubble({
    cls: h.cls,
    label: h.feedback.label,
    san: h.san,
    text: h.feedback.text,
    voiceId: h.feedback.voiceId,
    actions,
    idx,
    extra: S.showBest === idx ? `최선의 수 ${h.feedback.bestSan} · ${h.feedback.bestLine}` : null,
  });
}

function renderBubble() {
  const el = $('#bubble');
  const b = bubble;
  const toolsHtml = `
    <div class="bubble-tools">
      <button class="bub-tool" type="button" data-action="replay-voice" title="설명 다시 듣기" aria-label="설명 다시 듣기">${ICONS.replay}</button>
      <button class="bub-tool ${settings.voice ? 'is-on' : 'is-off'}" type="button" data-action="toggle-voice" title="코치 음성 켜기/끄기" aria-label="코치 음성 켜기/끄기">${settings.voice ? ICONS.voiceOn : ICONS.voiceOff}</button>
    </div>`;

  let html = '';
  if (b.thinking) {
    html = `
      <div class="bubble-top">
        <div class="bubble-head"><span class="bubble-subtag">${escapeHtml(S.coach.name)} · 분석 중…</span></div>
        ${toolsHtml}
      </div>
      <div class="typing"><span></span><span></span><span></span></div>`;
  } else {
    let headInner = '';
    if (b.cls) {
      headInner = `<span class="bubble-badge">${badgeSVG(b.cls)}</span><span class="bubble-label" style="color:${CLASSES[b.cls].color}">${escapeHtml(b.san)} · ${escapeHtml(b.label)}</span>`;
    } else if (b.hint) {
      headInner = `<span class="bubble-hint-tag"><span class="hint-svg">${ICONS.hint}</span>코치 힌트</span>`;
    } else {
      headInner = `<span class="bubble-subtag">${escapeHtml(b.subtag || S.coach.name)}</span>`;
    }

    const noteEntry = S.coachNote && S.phase !== 'over' && isLive() ? S.history[S.coachNote.idx] : null;
    const inlineReplyHtml = S.coachNote && S.phase !== 'over' && isLive()
      ? `<div class="bubble-reply"><b>${escapeHtml(noteEntry ? noteEntry.san : '')}</b>${escapeHtml(S.coachNote.text)}</div>`
      : '';

    html += `<div class="bubble-top"><div class="bubble-head">${headInner}</div>${toolsHtml}</div>`;
    html += '<div class="bubble-body">';
    html += `<p class="bubble-text">${escapeHtml(b.text || '')}</p>`;
    if (b.extra) html += `<p class="bubble-extra">${escapeHtml(b.extra)}</p>`;
    html += inlineReplyHtml;
    html += '</div>';
    if (b.actions?.length) {
      html += '<div class="bubble-actions">' + b.actions.map((a) => `<button class="btn ${a.primary ? 'btn-primary' : 'btn-soft'}" type="button" data-action="${a.id}" data-arg="${a.data ?? ''}">${escapeHtml(a.label)}</button>`).join('') + '</div>';
    }
  }
  el.innerHTML = html;
  el.classList.toggle('is-hint', !!b.hint);
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');

  const note = $('#coach-note');
  if (S.coachNote && S.phase !== 'over' && isLive()) {
    const h = S.history[S.coachNote.idx];
    note.innerHTML = `<span class="note-san">${escapeHtml(h ? h.san : '')}</span>${escapeHtml(S.coachNote.text)}`;
    note.classList.remove('hidden');
  } else {
    note.classList.add('hidden');
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

$('#bubble').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const id = btn.dataset.action;
  if (id === 'toggle-voice') { toggleVoice(); return; }
  if (id === 'replay-voice') { replayVoice(); return; }
  unlockAudio();
  const arg = btn.dataset.arg === '' ? null : Number(btn.dataset.arg);
  if (id === 'best') toggleBest(arg);
  else if (id === 'retry') retryFrom(arg, retryWithVoice({ coachKey: S.coachKey, kind: 'retry' }));
  else if (id === 'continue') continueAfterPause();
  else if (id === 'review') enterReview();
  else if (id === 'new') openSetup();
});

function toggleBest(idx) {
  if (S.showBest === idx) {
    S.showBest = null;
    S.viewPly = S.history.length;
  } else {
    S.showBest = idx;
    S.viewPly = idx; // position before the move
  }
  S.nextBoardOpts = { animate: true, dropped: false };
  showEntryFeedback(idx);
  render();
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function render() {
  renderBoard();
  renderEval();
  renderMoves();
  renderMoveStrip();
  renderBars();
  renderControls();
  renderOpening();
}

function renderBoard() {
  const fen = currentFen();
  const ch = new Chess(fen);
  const boardOpts = S.nextBoardOpts || { animate: true, dropped: false };
  S.nextBoardOpts = null;
  board.setPosition(ch.board(), boardOpts);

  const live = isLive() && S.phase === 'user';
  board.setLegalMoves(live ? S.game.moves({ verbose: true }) : []);
  if (!live) board.deselect();

  const last = S.viewPly > 0 ? S.history[S.viewPly - 1] : null;
  let check = null;
  if (ch.inCheck()) {
    for (const row of ch.board()) for (const p of row) if (p && p.type === 'k' && p.color === ch.turn()) check = p.square;
  }
  let hintSq = null;
  const arrows = [];
  const a = results.get(fen);
  if (live && S.hint && a?.lines[0]) {
    const best = a.lines[0].pv[0];
    hintSq = best.slice(0, 2);
    if (S.hint >= 2) arrows.push({ from: best.slice(0, 2), to: best.slice(2, 4), color: 'hint', knight: isKnightJump(best.slice(0, 2), best.slice(2, 4)) });
  }
  if (live && settings.threats && S.threat) {
    const t = S.threat.uci;
    arrows.push({ from: t.slice(0, 2), to: t.slice(2, 4), color: 'threat', knight: isKnightJump(t.slice(0, 2), t.slice(2, 4)) });
  }
  // "show best move" (on the position before the move)
  const viewing = S.showBest !== null ? S.history[S.showBest] : null;
  if (viewing && viewing.res) {
    const b = viewing.res.bestUci;
    if (b) arrows.push({ from: b.slice(0, 2), to: b.slice(2, 4), color: 'best', knight: isKnightJump(b.slice(0, 2), b.slice(2, 4)) });
    const m = viewing.move;
    if (b !== m.from + m.to + (m.promotion || '')) arrows.push({ from: m.from, to: m.to, color: 'played', knight: isKnightJump(m.from, m.to) });
  } else if (S.phase === 'over' && last && last.res && !['best', 'book', 'brilliant', 'great'].includes(last.cls) && S.reviewArrows) {
    // review: best alternative for the move just shown
    const b = last.res.bestUci;
    const before = S.history[S.viewPly - 1];
    if (b && before) arrows.push({ from: b.slice(0, 2), to: b.slice(2, 4), color: 'best', knight: isKnightJump(b.slice(0, 2), b.slice(2, 4)) });
  }
  board.setArrows(arrows);
  board.setHighlights({ lastMove: viewing ? null : last ? { from: last.move.from, to: last.move.to } : null, check, hint: hintSq });
  const showBadge = viewing ? null : last && last.cls && settings.badges && (last.color === S.userColor || S.phase === 'over');
  board.setBadge(showBadge ? last.move.to : null, showBadge ? last.cls : null);
}

function renderEval() {
  $('#app').classList.toggle('no-eval', !settings.evalBar);
  const bar = $('#evalbar');
  bar.classList.toggle('hidden', !settings.evalBar);
  if (!settings.evalBar) return;
  const ev = evalOf(currentFen());
  const flipped = board.orientation === 'b';
  bar.classList.toggle('flipped', flipped);
  let pct = ev ? winPctWhite(ev) : 50;
  if (!(ev && ev.mate !== null && ev.mate !== undefined)) pct = Math.max(5, Math.min(95, pct));
  $('#eval-fill').style.height = `${pct}%`;
  const txt = ev ? evalText(ev).replace('+', '') : '0.0';
  const num = $('#eval-num');
  num.textContent = txt;
  const whiteAhead = pct >= 50;
  num.className = 'eval-num ' + (whiteAhead ? 'on-white' : 'on-black') + ((whiteAhead !== flipped) ? ' at-bottom' : ' at-top');
}

function renderMoves() {
  const el = $('#moves');
  if (!S.history.length) {
    el.innerHTML = '<div class="moves-empty">아직 둔 수가 없어요</div>';
    return;
  }
  let html = '';
  const start = S.history[0].color === 'b' ? 1 : 0;
  const cells = start ? [null, ...S.history] : [...S.history];
  for (let i = 0; i < cells.length; i += 2) {
    html += `<div class="move-row"><span class="move-no">${i / 2 + 1}.</span>`;
    for (let j = 0; j < 2; j++) {
      const h = cells[i + j];
      if (!h) { html += '<span class="move-cell empty"></span>'; continue; }
      const idx = S.history.indexOf(h);
      const showB = h.cls && settings.badges && (h.color === S.userColor || S.phase === 'over');
      html += `<button class="move-cell ${idx + 1 === S.viewPly ? 'active' : ''}" type="button" data-ply="${idx + 1}">${showB ? `<span class="mini-badge">${badgeSVG(h.cls)}</span>` : ''}<span>${escapeHtml(h.san)}</span></button>`;
    }
    html += '</div>';
  }
  el.innerHTML = html;
  const active = el.querySelector('.active');
  if (active) {
    const top = active.offsetTop - el.clientHeight / 2 + active.offsetHeight / 2;
    el.scrollTop = Math.max(0, top);
  } else if (isLive()) {
    el.scrollTop = el.scrollHeight;
  }
}

function renderMoveStrip() {
  const strip = $('#move-strip');
  if (!strip) return;
  const op = openingFor(S.viewPly);
  if (!S.history.length) {
    strip.innerHTML = '<span class="ms-empty">기보가 여기에 표시돼요</span>';
    return;
  }
  let html = op ? `<span class="ms-eco" title="${escapeHtml(op.name)}">${escapeHtml(op.eco)}</span>` : '';
  for (let i = 0; i < S.history.length; i++) {
    const h = S.history[i];
    if (h.color === 'w' || i === 0) {
      const moveNo = Math.floor((i + (S.history[0].color === 'b' ? 1 : 0)) / 2) + 1;
      html += `<span class="ms-no">${moveNo}.${h.color === 'b' ? '..' : ''}</span>`;
    }
    const showB = h.cls && settings.badges && (h.color === S.userColor || S.phase === 'over');
    html += `<button class="ms-move ${i + 1 === S.viewPly ? 'active' : ''}" type="button" data-ply="${i + 1}">${showB ? `<span class="mini-badge">${badgeSVG(h.cls)}</span>` : ''}<span>${escapeHtml(h.san)}</span></button>`;
  }
  strip.innerHTML = html;
  const active = strip.querySelector('.ms-move.active');
  if (active) {
    const left = active.offsetLeft - strip.clientWidth / 2 + active.offsetWidth / 2;
    strip.scrollLeft = Math.max(0, left);
  } else if (S.viewPly === 0) {
    strip.scrollLeft = 0;
  }
}

$('#moves').addEventListener('click', (e) => {
  const b = e.target.closest('.move-cell[data-ply]');
  if (!b) return;
  unlockAudio();
  if (isMobileViewport()) closeMobileSheet();
  goTo(Number(b.dataset.ply));
});

$('#move-strip')?.addEventListener('click', (e) => {
  const b = e.target.closest('.ms-move[data-ply]');
  if (!b) return;
  unlockAudio();
  goTo(Number(b.dataset.ply));
});

function renderBars() {
  const ch = new Chess(currentFen());
  const counts = { w: {}, b: {} };
  let mat = 0;
  for (const row of ch.board()) for (const p of row) if (p) {
    counts[p.color][p.type] = (counts[p.color][p.type] || 0) + 1;
    mat += (p.color === 'w' ? 1 : -1) * VALUES[p.type];
  }
  const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const capturedHtml = (victim) => {
    let h = '';
    for (const t of ['p', 'b', 'n', 'r', 'q']) {
      const n = Math.max(0, START[t] - (counts[victim][t] || 0));
      if (n) h += `<span class="cap-group">${Array.from({ length: n }, () => `<img src="${PIECES[victim + t]}" alt="">`).join('')}</span>`;
    }
    return h;
  };

  // Update mobile coach-avatar material summary
  const coachAdv = S.coachColor === 'w' ? mat : -mat;
  const coachCapsEl = $('#coach-caps');
  if (coachCapsEl) {
    coachCapsEl.innerHTML = `${capturedHtml(opp(S.coachColor))}${coachAdv > 0 ? `<span class="pb-adv">+${coachAdv}</span>` : ''}`;
  }

  const op = openingFor(S.viewPly);
  const inlineOpHtml = op
    ? `<span class="pb-opening-inline"><span class="eco">${escapeHtml(op.eco)}</span><span class="op-txt">${escapeHtml(op.name)}</span></span>`
    : '';

  const bar = (who) => {
    const color = who === 'coach' ? S.coachColor : S.userColor;
    const adv = color === 'w' ? mat : -mat;
    const thinking = who === 'coach' && S.phase === 'coach';
    const toMove = S.phase !== 'over' && S.phase !== 'setup' && S.game.turn() === color;
    return `
      <div class="pb-left">
        ${who === 'coach' ? `<img class="pb-avatar" src="${S.coach.img}" alt="">` : `<div class="pb-avatar pb-you">${color === 'w' ? '♔' : '♚'}</div>`}
        <div class="pb-info">
          <div class="pb-name">${who === 'coach' ? escapeHtml(S.coach.name) : '나'} <span class="pb-rating">${who === 'coach' ? `(${S.level.max ? 'MAX' : S.level.elo})` : ''}</span>${thinking ? '<span class="pb-thinking">생각 중…</span>' : ''}</div>
          <div class="pb-caps">${capturedHtml(opp(color))}${adv > 0 ? `<span class="pb-adv">+${adv}</span>` : ''}</div>
          ${who === 'you' ? inlineOpHtml : ''}
        </div>
      </div>
      <div class="pb-clock ${toMove ? 'active' : ''} ${color === 'w' ? 'white' : 'black'}"><span class="dot"></span>${toMove ? '차례' : ''}</div>`;
  };

  if (isMobileViewport()) {
    // On mobile, #coach-zone above the board always displays Coach, so #bar-bottom always displays You
    $('#bar-top').innerHTML = bar('coach');
    $('#bar-bottom').innerHTML = bar('you');
  } else {
    const topIsCoach = board.orientation === S.userColor;
    $('#bar-top').innerHTML = bar(topIsCoach ? 'coach' : 'you');
    $('#bar-bottom').innerHTML = bar(topIsCoach ? 'you' : 'coach');
  }
}

function renderControls() {
  const playing = S.phase !== 'over' && S.phase !== 'setup';
  const canHint = S.phase === 'user' && isLive();
  const hintLabel = S.hint === 1 ? '수 보기' : '힌트';
  const canUndo = playing && S.history.some((h) => h.color === S.userColor);
  const canPrev = S.viewPly > 0;
  const canNext = !isLive();
  const eloTxt = S.level.max ? 'MAX' : S.level.elo;
  const levelFull = `${S.level.label} · ${eloTxt}`;

  $('#btn-hint').disabled = !canHint;
  $('#btn-hint').querySelector('.lbl').textContent = hintLabel;
  $('#btn-undo').disabled = !canUndo;
  $('#btn-resign').disabled = !playing || !S.history.length;
  $('#nav-first').disabled = !canPrev;
  $('#nav-prev').disabled = !canPrev;
  $('#nav-next').disabled = !canNext;
  $('#nav-last').disabled = !canNext;

  // Mobile sticky dock controls
  const dockHint = $('#dock-hint');
  if (dockHint) {
    dockHint.disabled = !canHint;
    dockHint.querySelector('.lbl').textContent = hintLabel;
  }
  if ($('#dock-undo')) $('#dock-undo').disabled = !canUndo;
  if ($('#dock-prev')) $('#dock-prev').disabled = !canPrev;
  if ($('#dock-next')) $('#dock-next').disabled = !canNext;

  $('#level-tag').textContent = levelFull;
  if ($('#top-level')) $('#top-level').textContent = levelFull;
  if ($('#coach-elo-badge')) {
    $('#coach-elo-badge').textContent = S.phase === 'coach' ? '생각 중…' : eloTxt;
  }
  $('#coach-avatar').src = S.coach.img;
  $('#coach-name').textContent = S.coach.name;
  syncVoiceUI();
}

function renderOpening() {
  const op = openingFor(S.viewPly);
  const el = $('#opening');
  if (op) {
    el.innerHTML = `<span class="eco">${escapeHtml(op.eco)}</span><span class="op-name">${escapeHtml(op.name)}</span>`;
    el.classList.remove('hidden');
  } else el.classList.add('hidden');
}

function goTo(ply) {
  const target = Math.max(0, Math.min(S.history.length, ply));
  const delta = Math.abs(target - S.viewPly);
  const prevPly = S.viewPly;
  S.viewPly = target;
  S.nextBoardOpts = { animate: delta === 1, dropped: false };
  if (S.showBest !== null) S.showBest = null;
  S.reviewArrows = S.phase === 'over';

  if (delta > 0 && target > 0) {
    const stepped = S.history[target - 1];
    const ch = new Chess(stepped.fenAfter);
    playSound(soundFor(stepped.move, ch, stepped.color === S.userColor));
  }

  if (S.phase === 'over') {
    reviewBubble(prevPly !== target);
  } else if (isLive()) {
    const last = S.history.length - 1;
    const lastUser = S.history[last]?.color === S.userColor ? last : last - 1;
    if (S.history[lastUser]?.feedback) showEntryFeedback(lastUser);
    else if (S.history[0]?.comment) {
      setBubble({
        subtag: `코치의 첫 수 · ${S.history[0].san}`,
        text: S.history[0].comment,
        voiceId: S.history[0].commentVoiceId,
      });
    }
  } else if (S.viewPly === 0) {
    setBubble({ subtag: '시작 위치', text: '대국 시작 배치예요. ▶ 버튼으로 수순을 다시 따라가 볼 수 있어요.' });
  } else {
    const h = S.history[S.viewPly - 1];
    if (h?.feedback) {
      showEntryFeedback(S.viewPly - 1);
      if (prevPly !== target) {
        sayCoach(`${h.san}, ${h.feedback.label}. ${h.feedback.text}`, {
          kind: 'review',
          voiceId: h.feedback.voiceId,
        });
      }
    } else if (h?.comment) {
      setBubble({ subtag: `코치의 수 · ${h.san}`, text: h.comment, voiceId: h.commentVoiceId });
      if (prevPly !== target) {
        sayCoach(`${h.san}. ${h.comment}`, { kind: 'review', voiceId: h.commentVoiceId });
      }
    }
  }
  render();
}

function reviewBubble(speak = false) {
  const h = S.history[S.viewPly - 1];
  if (!h) {
    const intro = '게임 리뷰예요. 좌우 화살표나 아래 버튼으로 수를 넘겨 보세요. 각 수의 평가와 더 좋은 수를 보여드릴게요.';
    setBubble({ subtag: '게임 리뷰', text: intro, voiceId: 'review_intro' });
    if (speak) sayCoach(intro, { kind: 'review', voiceId: 'review_intro' });
    return;
  }
  if (!h.cls) { setBubble({ text: h.san }); return; }
  let fb = h.feedback;
  if (!fb) {
    if (h.color === S.userColor) {
      fb = explainUserMove({
        cls: h.cls,
        color: h.color,
        fenBefore: h.fenBefore,
        move: h.move,
        before: h.before,
        after: h.after,
        opening: openingFor(S.viewPly)?.name,
        ply: S.viewPly,
        sacrifice: h.res.sacrifice,
        coachKey: S.coachKey,
        history: S.history.slice(0, S.viewPly),
      });
    } else {
      const bestSan = h.res.bestUci ? sanOf(h.fenBefore, h.res.bestUci) : '';
      const good = ['best', 'brilliant', 'great', 'excellent', 'book'].includes(h.cls);
      fb = {
        label: CLASSES[h.cls].ko,
        text: `코치의 수. ${good ? (h.comment || '') : `더 좋은 수는 ${josa(bestSan, '이었')}.`}`,
        bestSan,
        bestLine: h.before?.lines[0] ? lineSan(h.fenBefore, h.before.lines[0].pv, 6) : '',
        voiceId: h.commentVoiceId || (good ? 'coach_idle_1' : 'coach_slip_1'),
      };
    }
    h.feedback = fb;
  }
  const notBest = !['best', 'book', 'brilliant', 'great'].includes(h.cls);
  setBubble({
    cls: h.cls,
    label: fb.label,
    san: h.san,
    text: fb.text,
    voiceId: fb.voiceId,
    extra: notBest && fb.bestSan ? `최선의 수 ${fb.bestSan} · ${fb.bestLine}` : null,
    actions: [],
  });
  if (speak) {
    clearQueuedCallout();
    sayCoach(`${h.san}, ${fb.label}. ${fb.text}`, { kind: 'review', voiceId: fb.voiceId });
  }
}

function enterReview() {
  unlockAudio();
  closeMobileSheet();
  $('#gameover').classList.add('hidden');
  S.reviewArrows = true;
  S.viewPly = -1; // ensure goTo(0) triggers review intro cleanly
  goTo(0);
}

// ---------------------------------------------------------------------------
// Game over modal
// ---------------------------------------------------------------------------
function showGameOver() {
  const r = S.result;
  const you = S.userColor;
  const title = r.winner === you ? '승리했어요!' : r.winner ? '코치가 이겼어요' : '무승부';
  $('#go-title').textContent = title;
  $('#go-reason').textContent = r.reason;
  $('#go-coach-img').src = S.coach.img;

  const acc = (c) => gameAccuracy(S.history.filter((h) => h.color === c && h.accuracy !== undefined).map((h) => h.accuracy));
  const ay = acc(you);
  const ac = acc(S.coachColor);
  $('#go-acc-you').textContent = ay === null ? '-' : ay.toFixed(1);
  $('#go-acc-coach').textContent = ac === null ? '-' : ac.toFixed(1);
  $('#go-name-coach').textContent = S.coach.name;

  const count = (c, k) => S.history.filter((h) => h.color === c && h.cls === k).length;
  $('#go-table').innerHTML = CLASS_ORDER.map((k) => `
    <div class="go-row"><span class="go-n">${count(you, k)}</span><span class="go-cls" style="color:${CLASSES[k].color}"><span class="mini-badge">${badgeSVG(k)}</span>${CLASSES[k].ko}</span><span class="go-n">${count(S.coachColor, k)}</span></div>`).join('');
  $('#go-graph').innerHTML = evalGraph();
  $('#gameover').classList.remove('hidden');
}

function evalGraph() {
  const pts = [50];
  for (const h of S.history) pts.push(winPctWhite(evalOf(h.fenAfter)));
  const W = 320;
  const H = 80;
  const n = Math.max(1, pts.length - 1);
  const xy = pts.map((p, i) => [(i / n) * W, H - (p / 100) * H]);
  const area = `M0,${H} ` + xy.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ') + ` L${W},${H} Z`;
  let marks = '';
  S.history.forEach((h, i) => {
    if (['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(h.cls)) {
      const [x, y] = xy[i + 1];
      marks += `<circle cx="${x}" cy="${y}" r="3.5" fill="${CLASSES[h.cls].color}" stroke="#222" stroke-width="1"/>`;
    }
  });
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><rect width="${W}" height="${H}" fill="#3a3835"/><path d="${area}" fill="#f4f1ea"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8b8987" stroke-dasharray="3 3" stroke-width="1"/>${marks}</svg>`;
}

// ---------------------------------------------------------------------------
// Setup modal
// ---------------------------------------------------------------------------
const setup = { coachKey: 'jun', levelIdx: 4, color: 'w' };
function openSetup() {
  closeMobileSheet();
  $('#gameover').classList.add('hidden');
  $('#setup').classList.remove('hidden');
  preloadVoiceClips(setup.coachKey, PRELOAD_CLIPS);
  renderSetup();
}

function renderSetup() {
  document.querySelectorAll('.coach-opt').forEach((b) => b.classList.toggle('selected', b.dataset.coach === setup.coachKey));
  document.querySelectorAll('.color-opt').forEach((b) => b.classList.toggle('selected', b.dataset.color === setup.color));
  const lv = LEVELS[setup.levelIdx];
  $('#level-range').value = setup.levelIdx;
  $('#level-elo').textContent = lv.max ? 'MAX' : lv.elo;
  $('#level-label').textContent = lv.label;
  $('#level-range').style.setProperty('--p', `${(setup.levelIdx / (LEVELS.length - 1)) * 100}%`);
}

document.querySelectorAll('.coach-opt').forEach((b) => b.addEventListener('click', () => {
  unlockAudio();
  setup.coachKey = b.dataset.coach;
  preloadVoiceClips(setup.coachKey, PRELOAD_CLIPS);
  renderSetup();
}));
document.querySelectorAll('.color-opt').forEach((b) => b.addEventListener('click', () => {
  unlockAudio();
  setup.color = b.dataset.color;
  renderSetup();
}));
$('#level-range').max = LEVELS.length - 1;
$('#level-range').addEventListener('input', (e) => { setup.levelIdx = Number(e.target.value); renderSetup(); });
$('#btn-start').addEventListener('click', () => {
  unlockAudio();
  localStorage.setItem('coach-setup', JSON.stringify(setup));
  startGame(setup);
});
$('#btn-setup-close').addEventListener('click', () => {
  if (S.phase !== 'setup') $('#setup').classList.add('hidden');
});

// ---------------------------------------------------------------------------
// Controls, Mobile Dock, Bottom Sheet & Settings
// ---------------------------------------------------------------------------
$('#btn-hint').addEventListener('click', showHint);
$('#btn-undo').addEventListener('click', takeback);
$('#btn-flip').addEventListener('click', () => {
  unlockAudio();
  board.setOrientation(opp(board.orientation));
  if (isMobileViewport()) closeMobileSheet();
  render();
});
$('#btn-resign').addEventListener('click', () => {
  if (isMobileViewport()) closeMobileSheet();
  resign();
});
$('#btn-new').addEventListener('click', () => { unlockAudio(); openSetup(); });
$('#btn-sheet-new')?.addEventListener('click', () => { unlockAudio(); openSetup(); });
$('#btn-voice-top')?.addEventListener('click', toggleVoice);

$('#nav-first').addEventListener('click', () => { unlockAudio(); goTo(0); });
$('#nav-prev').addEventListener('click', () => { unlockAudio(); goTo(S.viewPly - 1); });
$('#nav-next').addEventListener('click', () => { unlockAudio(); goTo(S.viewPly + 1); });
$('#nav-last').addEventListener('click', () => { unlockAudio(); goTo(S.history.length); });

// Mobile sticky dock & move-strip sheet openers
$('#dock-hint')?.addEventListener('click', showHint);
$('#dock-undo')?.addEventListener('click', takeback);
$('#dock-prev')?.addEventListener('click', () => { unlockAudio(); goTo(S.viewPly - 1); });
$('#dock-next')?.addEventListener('click', () => { unlockAudio(); goTo(S.viewPly + 1); });
$('#dock-voice')?.addEventListener('click', toggleVoice);
$('#dock-menu')?.addEventListener('click', () => { unlockAudio(); toggleMobileSheet(); });
$('#btn-strip-moves')?.addEventListener('click', () => { unlockAudio(); openMobileSheet(); });
$('#sheet-backdrop')?.addEventListener('click', closeMobileSheet);
$('#btn-sheet-close')?.addEventListener('click', closeMobileSheet);

$('#go-review').addEventListener('click', enterReview);
$('#go-new').addEventListener('click', () => { unlockAudio(); openSetup(); });
$('#go-close').addEventListener('click', () => $('#gameover').classList.add('hidden'));

document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') {
    if ($('#panel-drawer')?.classList.contains('sheet-open')) {
      closeMobileSheet();
      return;
    }
  }
  if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(S.viewPly - 1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); goTo(S.viewPly + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); goTo(0); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); goTo(S.history.length); }
  else if (e.key === 'f') { board.setOrientation(opp(board.orientation)); render(); }
});

document.querySelectorAll('[data-setting]').forEach((inp) => {
  const k = inp.dataset.setting;
  inp.checked = !!settings[k];
  inp.addEventListener('change', () => {
    unlockAudio();
    if (k === 'voice') {
      applyVoiceSetting(inp.checked, { announceIfEnabled: true });
      render();
      return;
    }
    settings[k] = inp.checked;
    saveSettings();
    if (k === 'sound') setSound(inp.checked);
    if (k === 'threats' && inp.checked && S.phase === 'user') computeThreat(S.game.fen(), S.token);
    render();
  });
});
document.querySelectorAll('.theme-btn[data-theme]').forEach((btn) => {
  btn.addEventListener('click', () => {
    unlockAudio();
    applyBoardTheme(btn.dataset.theme);
    saveSettings();
  });
});

$('#btn-settings').addEventListener('click', () => $('#settings').classList.toggle('open'));

if (mobileQuery.addEventListener) {
  mobileQuery.addEventListener('change', () => {
    if (!isMobileViewport()) closeMobileSheet();
    renderBars();
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function boot() {
  hydrateIcons();
  applyBoardTheme(settings.boardTheme);
  const boardEl = $('#board');
  boardEl.addEventListener('pointerdown', () => unlockAudio(), { passive: true });
  board = new Board(boardEl, {
    onMove: (m, meta) => onUserMove(m, meta),
    canMove: () => S.phase === 'user' && isLive(),
    onIllegalMove: () => playSound('illegal'),
  });
  analysisEngine = new Engine('analysis');
  botEngine = new Engine('bot');
  const saved = JSON.parse(localStorage.getItem('coach-setup') || 'null');
  if (saved && COACHES[saved.coachKey] && LEVELS[saved.levelIdx]) {
    Object.assign(setup, saved);
    S.coachKey = setup.coachKey;
    S.coach = COACHES[setup.coachKey];
    S.level = LEVELS[setup.levelIdx];
  }
  S.nextBoardOpts = { animate: false, dropped: false };
  setBubble({ text: '코치를 고르고 게임을 시작하세요!' });
  render();
  openSetup();
  Promise.all([analysisEngine.ready, botEngine.ready]).then(() => {
    $('#engine-status').textContent = 'Stockfish 19 준비 완료';
    $('#engine-status').classList.add('ok');
  });
  window.__coach = { S, results, analyzePos, settings }; // debugging hook
}

boot();
