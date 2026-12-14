// Natural-language (Korean) coaching engine: deep tactical & positional board analysis,
// distinct coach personalities (Jun & Sora), opening family tips, and anti-repetition memory.
import { Chess } from 'chess.js';
import { VALUES, materialBalance, playLine, uciToObj, evalText, CLASSES } from './classify.js';
import { VOICE_SET } from './voiceManifest.js';

export const PIECE_KO = { p: '폰', n: '나이트', b: '비숍', r: '룩', q: '퀸', k: '킹' };

// ---- Korean particles ------------------------------------------------------
const DIGIT_FINAL = { 0: 'ㅇ', 1: 'ㄹ', 2: '', 3: 'ㅁ', 4: '', 5: '', 6: 'ㄱ', 7: 'ㄹ', 8: 'ㄹ', 9: '' };
const LATIN_FINAL = { l: 'ㄹ', m: 'ㅁ', n: 'ㄴ', r: 'ㄹ' };

function finalOf(word) {
  const w = String(word ?? '').replace(/[^0-9A-Za-z\uAC00-\uD7A3]+$/g, '');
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

export function josa(word, pair) {
  if (word === null || word === undefined || word === '') return '';
  const s = String(word);
  const f = finalOf(s);
  const has = f !== '';
  switch (pair) {
    case '을':
    case '를':
      return s + (has ? '을' : '를');
    case '이':
    case '가':
      return s + (has ? '이' : '가');
    case '은':
    case '는':
      return s + (has ? '은' : '는');
    case '와':
    case '과':
      return s + (has ? '과' : '와');
    case '으로':
    case '로':
      return s + (has && f !== 'ㄹ' ? '으로' : '로');
    case '이었':
    case '였':
      return s + (has ? '이었어요' : '였어요');
    case '이에요':
    case '예요':
      return s + (has ? '이에요!' : '예요!');
    case '이라':
    case '라':
      return s + (has ? '이라' : '라');
    case '이라는':
    case '라는':
      return s + (has ? '이라는' : '라는');
    case '이나':
    case '나':
      return s + (has ? '이나' : '나');
    case '에':
      return s + '에';
    case '의':
      return s + '의';
    case '도':
      return s + '도';
    case '만':
      return s + '만';
    default:
      return s;
  }
}

export function listKo(names) {
  const clean = (names || []).filter(Boolean);
  if (clean.length <= 1) return clean[0] || '';
  return clean.slice(0, -1).map((n) => josa(n, '와')).join(' ') + ' ' + clean[clean.length - 1];
}

// ---- Anti-repetition ring buffer -------------------------------------------
const bucketMemory = new Map();
const globalMemory = [];
const GLOBAL_RING_MAX = 18;

export function resetDialogueMemory() {
  bucketMemory.clear();
  globalMemory.length = 0;
}

export function pickFresh(key, pool) {
  if (!Array.isArray(pool) || pool.length === 0) return '';
  if (pool.length === 1) return pool[0];
  const bucketKey = String(key || 'default');
  const recent = bucketMemory.get(bucketKey) || [];
  const maxBucket = Math.max(1, Math.min(pool.length - 1, 9));

  let candidates = pool.filter((item) => !recent.includes(item) && !globalMemory.includes(item));
  if (!candidates.length) {
    candidates = pool.filter((item) => !recent.includes(item));
  }
  if (!candidates.length) {
    candidates = pool;
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  recent.push(chosen);
  while (recent.length > maxBucket) recent.shift();
  bucketMemory.set(bucketKey, recent);

  globalMemory.push(chosen);
  while (globalMemory.length > GLOBAL_RING_MAX) globalMemory.shift();
  return chosen;
}

function validVoice(id, fallback = 'best_1') {
  if (id && VOICE_SET.has(id)) return id;
  return VOICE_SET.has(fallback) ? fallback : 'best_1';
}

function pickVoice(bucketKey, pool, fallback = 'best_1') {
  const validPool = (pool || []).filter((id) => VOICE_SET.has(id));
  if (!validPool.length) return validVoice(fallback);
  return pickFresh(`voice:${bucketKey}`, validPool);
}

function resolveCoach(val) {
  if (!val) return 'jun';
  if (typeof val === 'string') {
    const low = val.toLowerCase();
    return low.includes('sora') || low.includes('소라') ? 'sora' : 'jun';
  }
  if (typeof val === 'object') {
    return resolveCoach(val.coachKey || val.key || val.id || val.name);
  }
  return 'jun';
}

const opp = (c) => (c === 'w' ? 'b' : 'w');

export function sanOf(fen, uci) {
  if (!uci) return '';
  try {
    return new Chess(fen).move(uciToObj(uci)).san;
  } catch {
    return uci;
  }
}

export function lineSan(fen, pv, n = 6) {
  if (!pv || !pv.length) return '';
  const { sans } = playLine(fen, pv, 'w', n);
  const turn = fen.split(' ')[1];
  let num = parseInt(fen.split(' ')[5], 10) || 1;
  let out = '';
  sans.forEach((s, i) => {
    const white = (turn === 'w') === (i % 2 === 0);
    if (white) out += `${num}. ${s} `;
    else out += (i === 0 ? `${num}... ` : '') + s + ' ';
    if (!white) num++;
  });
  return out.trim();
}

// ---- Board & geometry helpers ----------------------------------------------
const ORTHO_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL_DIRS = [...ORTHO_DIRS, ...DIAG_DIRS];

const fileOf = (sq) => sq.charCodeAt(0) - 97;
const rankOf = (sq) => sq.charCodeAt(1) - 49;
const sqAt = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? String.fromCharCode(97 + f) + (r + 1) : null);

function isSliderForDir(pieceType, df, dr) {
  const isOrtho = df === 0 || dr === 0;
  if (pieceType === 'q') return true;
  if (pieceType === 'r') return isOrtho;
  if (pieceType === 'b') return !isOrtho;
  return false;
}

/** Walk a ray from `sq` along `(df, dr)`, returning up to `limit` occupied squares `{ sq, piece }`. */
function walkRay(chess, sq, df, dr, limit = 2) {
  const hits = [];
  let f = fileOf(sq) + df;
  let r = rankOf(sq) + dr;
  while (f >= 0 && f < 8 && r >= 0 && r < 8) {
    const cur = sqAt(f, r);
    const p = chess.get(cur);
    if (p) {
      hits.push({ sq: cur, piece: p });
      if (hits.length >= limit) break;
    }
    f += df;
    r += dr;
  }
  return hits;
}

function findKing(chess, color) {
  for (const row of chess.board()) {
    for (const p of row) {
      if (p && p.color === color && p.type === 'k') return p.square;
    }
  }
  return null;
}

function countAllPieces(chess) {
  let total = 0;
  let nonPawnVal = 0;
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p) continue;
      total++;
      if (p.type !== 'p' && p.type !== 'k') nonPawnVal += VALUES[p.type];
    }
  }
  return { total, nonPawnVal };
}

function cheapestAttackerValue(chess, sq, byColor) {
  const atk = chess.attackers(sq, byColor);
  if (!atk.length) return Infinity;
  let best = Infinity;
  for (const s of atk) {
    const p = chess.get(s);
    if (!p) continue;
    const v = p.type === 'k' ? 99 : VALUES[p.type];
    if (v < best) best = v;
  }
  return best;
}

function isSquareSafeFor(chess, sq, color) {
  const piece = chess.get(sq);
  if (!piece) return true;
  const enemy = opp(color);
  const atk = chess.attackers(sq, enemy);
  if (!atk.length) return true;
  const def = chess.attackers(sq, color);
  const minAtk = cheapestAttackerValue(chess, sq, enemy);
  if (!def.length) return false;
  return minAtk >= VALUES[piece.type];
}

function hangingPiecesOf(chess, color) {
  const enemy = opp(color);
  const out = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== color || VALUES[p.type] < 3) continue;
      const atk = chess.attackers(p.square, enemy);
      if (!atk.length) continue;
      const def = chess.attackers(p.square, color);
      const minAtk = cheapestAttackerValue(chess, p.square, enemy);
      if (!def.length || minAtk < VALUES[p.type]) {
        out.push(p);
      }
    }
  }
  return out.sort((a, b) => VALUES[b.type] - VALUES[a.type]);
}

/** Material after an exchange sequence settles. */
function settled(line, start) {
  const { mats, moves } = line;
  if (!mats.length) return start;
  for (let i = 1; i < mats.length; i++) {
    if (!moves[i].captured && !moves[i + 1]?.captured && !moves[i].promotion) return mats[i];
  }
  return mats[mats.length - 1];
}

function capturedBy(line, byColor) {
  return line.moves.filter((m) => m.color === byColor && m.captured).map((m) => m.captured);
}

function diffPieces(a, b) {
  const rest = [...b];
  const out = [];
  for (const p of a) {
    const i = rest.indexOf(p);
    if (i >= 0) rest.splice(i, 1);
    else out.push(p);
  }
  return out.sort((x, y) => VALUES[y] - VALUES[x]);
}

/** Pieces of `victim` attacked by the piece on `sq` that are worth taking. */
function threatenedBy(chess, sq, victim) {
  const attacker = chess.get(sq);
  if (!attacker) return [];
  const out = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== victim) continue;
      const atk = chess.attackers(p.square, attacker.color);
      if (!atk.includes(sq)) continue;
      if (p.type === 'k') { out.push(p); continue; }
      const defended = chess.attackers(p.square, victim).length > 0;
      if (VALUES[p.type] > VALUES[attacker.type] || !defended) out.push(p);
    }
  }
  return out.sort((a, b) => (b.type === 'k' ? 100 : VALUES[b.type]) - (a.type === 'k' ? 100 : VALUES[a.type]));
}

function mateFor(ev, color) {
  if (!ev || ev.mate === null || ev.mate === undefined || ev.mate === 0) return 0;
  const n = ev.mate;
  return color === 'w' ? n : -n;
}

// ---- Concrete Tactical & Strategic Detectors -------------------------------

/** Detect if moving from `move.from` to `move.to` unleashed a discovered check or discovered attack. */
function detectDiscovered(chAfter, move, color) {
  const enemy = opp(color);
  let bestHit = null;
  for (const [df, dr] of ALL_DIRS) {
    const back = walkRay(chAfter, move.from, -df, -dr, 1)[0];
    if (!back || back.piece.color !== color || back.sq === move.to) continue;
    if (!isSliderForDir(back.piece.type, df, dr)) continue;
    const fwd = walkRay(chAfter, move.from, df, dr, 1)[0];
    if (!fwd || fwd.piece.color !== enemy || fwd.sq === move.to) continue;
    if (fwd.piece.type === 'k') {
      return { kind: 'discoveredCheck', slider: back.piece, target: fwd.piece };
    }
    const undef = chAfter.attackers(fwd.sq, enemy).length === 0;
    if (VALUES[fwd.piece.type] >= 5 || (VALUES[fwd.piece.type] >= 3 && (undef || VALUES[fwd.piece.type] > VALUES[back.piece.type]))) {
      if (!bestHit || VALUES[fwd.piece.type] > VALUES[bestHit.target.type]) {
        bestHit = { kind: 'discoveredAttack', slider: back.piece, target: fwd.piece };
      }
    }
  }
  return bestHit;
}

/** Detect if `sq` (occupied by `color`'s slider) pins an enemy piece to King or higher-value piece. */
function detectPinFromSquare(chess, sq, color) {
  const mover = chess.get(sq);
  if (!mover || !['b', 'r', 'q'].includes(mover.type)) return null;
  const enemy = opp(color);
  const dirs = mover.type === 'r' ? ORTHO_DIRS : mover.type === 'b' ? DIAG_DIRS : ALL_DIRS;
  let best = null;
  for (const [df, dr] of dirs) {
    const hits = walkRay(chess, sq, df, dr, 2);
    if (hits.length < 2) continue;
    const [first, second] = hits;
    if (first.piece.color !== enemy || second.piece.color !== enemy) continue;
    if (first.piece.type === 'k') continue;
    if (second.piece.type === 'k' && VALUES[first.piece.type] >= 3) {
      return { absolute: true, pinned: first.piece, behind: second.piece };
    }
    if (VALUES[second.piece.type] >= 5 && VALUES[second.piece.type] > VALUES[first.piece.type] && VALUES[first.piece.type] >= 3) {
      if (VALUES[second.piece.type] > VALUES[mover.type] || chess.attackers(second.sq, enemy).length === 0) {
        best = { absolute: false, pinned: first.piece, behind: second.piece };
      }
    }
  }
  return best;
}

/** Check if an enemy piece at `targetSq` is currently pinned to its King or Queen by any slider of `color`. */
function isPiecePinned(chess, targetSq, enemyColor) {
  const byColor = opp(enemyColor);
  for (const [df, dr] of ALL_DIRS) {
    const towardBehind = walkRay(chess, targetSq, df, dr, 1)[0];
    if (!towardBehind || towardBehind.piece.color !== enemyColor) continue;
    if (towardBehind.piece.type !== 'k' && towardBehind.piece.type !== 'q') continue;
    const towardPinner = walkRay(chess, targetSq, -df, -dr, 1)[0];
    if (!towardPinner || towardPinner.piece.color !== byColor) continue;
    if (isSliderForDir(towardPinner.piece.type, df, dr)) {
      if (towardBehind.piece.type === 'k' || VALUES[towardBehind.piece.type] > VALUES[chess.get(targetSq)?.type || 'p']) {
        return towardBehind.piece;
      }
    }
  }
  return null;
}

/** Detect a skewer from `sq`: attacking King/Queen/Rook in front of another valuable enemy piece. */
function detectSkewerFromSquare(chess, sq, color) {
  const mover = chess.get(sq);
  if (!mover || !['b', 'r', 'q'].includes(mover.type)) return null;
  if (!isSquareSafeFor(chess, sq, color)) return null;
  const enemy = opp(color);
  const dirs = mover.type === 'r' ? ORTHO_DIRS : mover.type === 'b' ? DIAG_DIRS : ALL_DIRS;
  for (const [df, dr] of dirs) {
    const hits = walkRay(chess, sq, df, dr, 2);
    if (hits.length < 2) continue;
    const [front, back] = hits;
    if (front.piece.color !== enemy || back.piece.color !== enemy) continue;
    if (VALUES[back.piece.type] < 3) continue;
    const frontHigh = front.piece.type === 'k' || (VALUES[front.piece.type] >= 5 && VALUES[front.piece.type] > VALUES[mover.type]);
    if (!frontHigh) continue;
    if (front.piece.type === 'k' || VALUES[front.piece.type] > VALUES[back.piece.type]) {
      const backUndef = chess.attackers(back.sq, enemy).length === 0;
      if (backUndef || VALUES[back.piece.type] > VALUES[mover.type] || front.piece.type === 'k') {
        return { front: front.piece, back: back.piece };
      }
    }
  }
  return null;
}

/** Detect if `move.captured` removed a defender of another enemy piece (`VALUES >= 3`). */
function detectRemovedDefender(chBefore, chAfter, move, color) {
  if (!move.captured) return null;
  const enemy = opp(color);
  for (const row of chAfter.board()) {
    for (const p of row) {
      if (!p || p.color !== enemy || VALUES[p.type] < 3) continue;
      const wasDefByVictim = chBefore.attackers(p.square, enemy).includes(move.to);
      if (!wasDefByVictim) continue;
      const attackedNow = chAfter.attackers(p.square, color).length > 0;
      if (!attackedNow) continue;
      const defNow = chAfter.attackers(p.square, enemy).length;
      const minAtk = cheapestAttackerValue(chAfter, p.square, color);
      if (defNow === 0 || minAtk < VALUES[p.type]) {
        return p;
      }
    }
  }
  return null;
}

/** Detect back-rank weakness / threat against `victimColor`'s king. */
function hasBackRankBox(chess, victimColor) {
  const homeRank = victimColor === 'w' ? 0 : 7;
  const shieldRank = victimColor === 'w' ? 1 : 6;
  const kSq = findKing(chess, victimColor);
  if (!kSq || rankOf(kSq) !== homeRank) return false;
  const kf = fileOf(kSq);
  const attacker = opp(victimColor);
  for (let df = -1; df <= 1; df++) {
    const esc = sqAt(kf + df, shieldRank);
    if (!esc) continue;
    const occ = chess.get(esc);
    if (occ && occ.color === victimColor) continue;
    if (chess.attackers(esc, attacker).length === 0) return false;
  }
  return true;
}

/** Detect if an enemy piece newly attacked by `move.to` is completely trapped (or is the Queen hit with tempo). */
function detectTrappedOrQueenTempo(chBefore, chAfter, move, color) {
  if (!isSquareSafeFor(chAfter, move.to, color)) return null;
  const enemy = opp(color);
  const candidates = threatenedBy(chAfter, move.to, enemy).filter(
    (p) => p.type !== 'k' && VALUES[p.type] > VALUES[move.piece] && VALUES[p.type] >= 3,
  );
  if (!candidates.length) return null;

  // In chAfter it is `enemy`'s turn, so chAfter.moves({ square }) gives exact legal escapes!
  const attackerCanBeWon = cheapestAttackerValue(chAfter, move.to, enemy) <= VALUES[move.piece]
    && (chAfter.attackers(move.to, color).length === 0 || cheapestAttackerValue(chAfter, move.to, enemy) < VALUES[move.piece]);

  for (const target of candidates) {
    if (!attackerCanBeWon && !chAfter.inCheck()) {
      const escapes = chAfter.moves({ square: target.square, verbose: true });
      const safeEscapes = escapes.filter((em) => {
        const sim = new Chess(chAfter.fen());
        sim.move(em);
        const minA = cheapestAttackerValue(sim, em.to, color);
        const def = sim.attackers(em.to, enemy).length > 0;
        return minA === Infinity || (def && minA >= VALUES[target.type]);
      });
      if (escapes.length > 0 && safeEscapes.length === 0) {
        return { kind: 'trapped', target };
      }
    }
    if (target.type === 'q') {
      const wasAlreadyHit = chBefore.attackers(target.square, color).length > 0;
      if (!wasAlreadyHit) return { kind: 'queenTempo', target };
    }
  }
  return null;
}

/** Is the pawn on `sq` a passed pawn for `color`? */
function isPassedPawn(chess, sq, color) {
  const p = chess.get(sq);
  if (!p || p.type !== 'p' || p.color !== color) return false;
  const enemy = opp(color);
  const f0 = fileOf(sq);
  const r0 = rankOf(sq);
  const step = color === 'w' ? 1 : -1;
  for (let r = r0 + step; r >= 0 && r < 8; r += step) {
    for (let df = -1; df <= 1; df++) {
      const s = sqAt(f0 + df, r);
      if (!s) continue;
      const occ = chess.get(s);
      if (occ && occ.color === enemy && occ.type === 'p') return false;
    }
  }
  return true;
}

/** Check file openness (`'open' | 'semi' | 'closed'`) for `color` on `fileChar`. */
function fileState(chess, fileChar, color) {
  const f = fileChar.charCodeAt(0) - 97;
  let ownPawns = 0;
  let enemyPawns = 0;
  for (let r = 0; r < 8; r++) {
    const p = chess.get(sqAt(f, r));
    if (p && p.type === 'p') {
      if (p.color === color) ownPawns++;
      else enemyPawns++;
    }
  }
  if (ownPawns === 0 && enemyPawns === 0) return 'open';
  if (ownPawns === 0 && enemyPawns > 0) return 'semi';
  return 'closed';
}

/** Check if `color`'s two rooks are connected on the back rank (or same file/rank). */
function areRooksConnected(chess, color) {
  const rooks = [];
  for (const row of chess.board()) {
    for (const p of row) {
      if (p && p.color === color && p.type === 'r') rooks.push(p.square);
    }
  }
  if (rooks.length < 2) return false;
  const [r1, r2] = rooks;
  const df = Math.sign(fileOf(r2) - fileOf(r1));
  const dr = Math.sign(rankOf(r2) - rankOf(r1));
  if (df !== 0 && dr !== 0) return false;
  const hit = walkRay(chess, r1, df, dr, 1)[0];
  return !!hit && hit.sq === r2;
}

/** Detect outpost knight on central/advanced square protected by friendly pawn and immune to enemy pawns. */
function isOutpostKnight(chess, sq, color) {
  const p = chess.get(sq);
  if (!p || p.type !== 'n' || p.color !== color) return false;
  const f = fileOf(sq);
  const r = rankOf(sq);
  if (f < 1 || f > 6) return false;
  const relRank = color === 'w' ? r + 1 : 8 - r;
  if (relRank < 4 || relRank > 6) return false;

  // Protected by a friendly pawn?
  const pawnRank = color === 'w' ? r - 1 : r + 1;
  let pawnSupport = false;
  for (const df of [-1, 1]) {
    const ps = sqAt(f + df, pawnRank);
    const pp = ps && chess.get(ps);
    if (pp && pp.color === color && pp.type === 'p') pawnSupport = true;
  }
  if (!pawnSupport) return false;

  // Can any enemy pawn on adjacent files ever attack this square?
  const enemy = opp(color);
  const step = color === 'w' ? 1 : -1;
  for (let rr = r + step; rr >= 0 && rr < 8; rr += step) {
    for (const df of [-1, 1]) {
      const es = sqAt(f + df, rr);
      const ep = es && chess.get(es);
      if (ep && ep.color === enemy && ep.type === 'p') return false;
    }
  }
  return true;
}

/** Check if opponent had a mate-in-1 threat if `color` passed the turn. */
function hadImmediateMateThreat(fenBefore, color) {
  const ch = new Chess(fenBefore);
  if (ch.inCheck()) return false;
  const parts = fenBefore.split(' ');
  parts[1] = opp(color);
  parts[3] = '-';
  let oppCh;
  try {
    oppCh = new Chess(parts.join(' '));
  } catch {
    return false;
  }
  for (const m of oppCh.moves({ verbose: true })) {
    oppCh.move(m);
    const mated = oppCh.isCheckmate();
    oppCh.undo();
    if (mated) return m;
  }
  return null;
}

// ---- Opening Family Knowledge Base -----------------------------------------
const OPENING_TIPS = [
  {
    match: /sicilian/i,
    ko: '시실리안 디펜스',
    voiceId: 'book_sicilian',
    jun: [
      '비대칭 중앙 싸움으로 역동적인 승부를 만드는 인기 오프닝이에요.',
      '흑은 c파일 반열린 길을 활용하고, 백은 중앙과 킹사이드 주도권을 노려요.',
      '서로 다른 날개에서 공격이 펼쳐지는 흥미진진한 정석이에요.',
    ],
    sora: [
      'c5로 d4 전진을 견제하며 불균형한 전술전을 유도하는 정석이에요.',
      '반열린 c파일 압박과 중앙 d4 돌파 타이밍이 핵심인 오프닝이네요.',
      '템포 하나가 치명적인 날카로운 시실리안 이론 수순이에요.',
    ],
  },
  {
    match: /italian|giuoco|evans gambit|two knights/i,
    ko: '이탈리안 게임',
    voiceId: 'book_italian',
    jun: [
      '비숍을 좋은 대각선에 빠르게 전개하고 중앙을 탄탄히 다지는 정석이에요.',
      'f7 약점을 은근히 겨냥하면서 빠른 캐슬링과 c3-d4 전진을 준비해요.',
      '기물들이 자연스럽게 조화를 이루는 클래식한 오프닝이에요.',
    ],
    sora: [
      'a2-g8 대각선 압박과 빠른 중앙 d4 브레이크를 노리는 정석이에요.',
      '기물 전개 속도와 중앙 통제권을 두고 정교하게 맞붙는 라인이네요.',
      'f7을 향한 전술적 시선과 안정적인 킹 안전을 동시에 챙기는 수순이에요.',
    ],
  },
  {
    match: /ruy lopez|spanish/i,
    ko: '루이 로페즈',
    voiceId: 'book_ruy',
    jun: [
      'e5 폰을 지키는 나이트를 압박하며 장기적인 중앙 우위를 노리는 명품 정석이에요.',
      '서두르지 않고 캐슬링과 중앙 정비를 마친 뒤 서서히 압박을 높여가요.',
      '수백 년 동안 세계 챔피언들이 사랑해 온 깊이 있는 오프닝이에요.',
    ],
    sora: [
      'c6 나이트를 견제해 간접적으로 e5 중앙에 지속적인 압력을 가하는 정석이에요.',
      '핀과 공간 우위를 바탕으로 미들게임 주도권을 설계하는 클래식 라인이네요.',
      '정교한 기물 재배치와 d4·c3 구조가 핵심이 되는 전략적 오프닝이에요.',
    ],
  },
  {
    match: /french/i,
    ko: '프렌치 디펜스',
    voiceId: 'book_french',
    jun: [
      '단단한 폰 사슬을 세운 뒤 c5나 f6로 백의 중앙을 흔드는 견고한 오프닝이에요.',
      '백은 넓은 공간을 활용하고, 흑은 탄탄한 역습 타이밍을 노려요.',
      '인내심 있게 구조를 다지다가 반격하는 매력이 있는 정석이에요.',
    ],
    sora: [
      'e6-d5 폰 체인을 구축하고 c5 카운터로 백의 d4 거점을 타격하는 정석이에요.',
      '백의 공간 우위와 흑의 폰 구조 파괴력이 정면으로 충돌하는 라인이네요.',
      '밝은 칸 비숍의 활용과 c파일 반격 템포가 승부처가 되는 오프닝이에요.',
    ],
  },
  {
    match: /caro-kann/i,
    ko: '카로칸 디펜스',
    voiceId: 'book_carokann',
    jun: [
      '비숍이 나오는 길을 막지 않으면서 중앙 d5를 든든하게 받쳐주는 안정적인 정석이에요.',
      '약점이 적은 단단한 폰 구조 덕분에 엔드게임까지 믿음직한 오프닝이에요.',
      '무리하지 않고 탄탄하게 균형을 맞추는 현명한 선택이에요.',
    ],
    sora: [
      '밝은 칸 비숍의 활로를 확보한 채 중앙 d5를 지지하는 견고한 정석이에요.',
      '건전한 폰 구조와 c5·e6 정비로 백의 과신장을 노리는 전략적 라인이네요.',
      '수비 약점을 최소화하면서 후반 포지셔널 우위를 꾀하는 오프닝이에요.',
    ],
  },
  {
    match: /queen's gambit/i,
    ko: '퀸즈 갬빗',
    voiceId: 'book_qg',
    jun: [
      '측면 c폰을 내밀어 상대의 중앙 폰을 끌어내고 중앙을 장악하려는 고전 정석이에요.',
      '기물들이 넓고 쾌적하게 전개될 수 있도록 중앙 길을 열어주는 수순이에요.',
      '전략과 전술의 균형이 아주 잘 잡힌 대표적인 d4 오프닝이에요.',
    ],
    sora: [
      'c4로 흑의 d5 중앙 거점을 즉시 압박해 중앙 주도권을 다투는 정석이에요.',
      'c파일 압박과 중앙 공간 장악을 결합한 가장 정통적인 포지셔널 오프닝이네요.',
      '폰 구조의 긴장감을 유지하며 기물 활동성을 극대화하는 라인이에요.',
    ],
  },
  {
    match: /semi-slav|slav defense/i,
    ko: '슬라브 디펜스',
    jun: [
      'c6으로 d5 중앙 폰을 튼튼하게 지키면서 비숍 길도 열어두는 알찬 정석이에요.',
      '수비가 단단하면서도 기회가 오면 c5나 e5로 힘차게 반격할 수 있어요.',
    ],
    sora: [
      'c6 지지로 d5 거점을 유지하며 밝은 칸 비숍 전개 문제를 해결하는 정석이에요.',
      '견고한 수비 위에서 dxc4 후 b5·c5 역습을 노리는 날카로운 라인이네요.',
    ],
  },
  {
    match: /king's indian/i,
    ko: '킹스 인디언 디펜스',
    voiceId: 'book_indian',
    jun: [
      '비숍을 g7에 피앙케토해 긴 대각선을 노리고, 중앙과 킹사이드 역습을 준비하는 정석이에요.',
      '백에게 중앙 공간을 먼저 내주지만 나중에 e5나 f5로 폭발적인 반격을 펼쳐요.',
    ],
    sora: [
      '초반 중앙 점유를 허용한 뒤 e5·f5 폰 브레이크로 역공하는 하이퍼모던 정석이에요.',
      'g7 비숍의 레이저 대각선과 킹사이드 공격력이 핵심인 역동적 오프닝이네요.',
    ],
  },
  {
    match: /nimzo-indian|queen's indian|bogo-indian/i,
    ko: '인디언 디펜스',
    voiceId: 'book_indian',
    jun: [
      '폰 대신 기물과 핀을 활용해 백의 중앙 전진을 세련되게 억제하는 정석이에요.',
      '유연하게 기물을 배치하면서 상대의 폰 구조 약점을 유도해요.',
    ],
    sora: [
      '기물 압박과 핀으로 e4 중앙 장악을 간접 통제하는 정교한 인디언 정석이에요.',
      '유연한 폰 구조를 유지한 채 어두운 칸 통제권을 확보하는 라인이네요.',
    ],
  },
  {
    match: /grünfeld|grunfeld/i,
    ko: '그륀펠트 디펜스',
    jun: [
      '백이 만든 큰 중앙을 멀리서 비숍과 폰으로 집중 공략하는 역동적인 정석이에요.',
    ],
    sora: [
      '백의 거대한 폰 중앙을 표적 삼아 g7 비숍과 c5로 타격하는 날카로운 정석이에요.',
    ],
  },
  {
    match: /english opening/i,
    ko: '잉글리시 오프닝',
    jun: [
      '측면 c4 폰으로 d5 중앙 칸을 비스듬히 통제하며 유연하게 판을 짜는 정석이에요.',
      '피앙케토 비숍과 궁합이 좋아서 긴 대각선 압박을 만들기 좋아요.',
    ],
    sora: [
      'c4로 d5를 선점하며 다양한 구조로 전환할 수 있는 유연한 측면 오프닝이에요.',
      '긴 대각선 장악과 퀸사이드 공간 확장을 노리는 전략적 수순이네요.',
    ],
  },
  {
    match: /scandinavian/i,
    ko: '스칸디나비안 디펜스',
    voiceId: 'book_scandinavian',
    jun: [
      '첫 수부터 중앙 e4에 정면 도전해 빠르게 라인을 여는 적극적인 정석이에요.',
      '퀸이 일찍 나오더라도 안전한 칸으로 물러나 단단한 구조를 만들 수 있어요.',
    ],
    sora: [
      '초반 d5로 중앙 폰 교환을 강제해 명확한 폰 구조를 만드는 정석이에요.',
      '백의 템포 이득과 흑의 견고한 c6-e6 요새 구조가 맞붙는 라인이네요.',
    ],
  },
  {
    match: /london/i,
    ko: '런던 시스템',
    voiceId: 'book_london',
    jun: [
      '어두운 칸 비숍을 미리 밖으로 빼고 단단한 피라미드 폰 구조를 세우는 믿음직한 정석이에요.',
      '상대가 어떻게 두든 안정적으로 기물을 전개할 수 있어 실전에서 정말 강력해요.',
    ],
    sora: [
      'Bf4와 d4-e3-c3 삼각 구조로 중앙 e5 거점을 단단히 장악하는 시스템 정석이에요.',
      '견고한 구조 위에서 e5 나이트 전초기지와 킹사이드 공격을 노리는 라인이네요.',
    ],
  },
  {
    match: /catalan/i,
    ko: '카탈란 오프닝',
    jun: [
      '퀸즈 갬빗과 g3 피앙케토를 결합해 긴 대각선을 우아하게 지배하는 정석이에요.',
    ],
    sora: [
      'g2 비숍의 장기적인 대각선 압박으로 흑의 퀸사이드를 묶어두는 세련된 정석이에요.',
    ],
  },
  {
    match: /scotch/i,
    ko: '스카치 게임',
    jun: [
      '빠른 d4 전진으로 중앙을 시원하게 열고 기물 활동성을 높이는 정석이에요.',
    ],
    sora: [
      '즉각적인 d4 돌파로 흑의 중앙 거점을 제거하고 열린 기물전을 유도하는 정석이에요.',
    ],
  },
  {
    match: /king's gambit/i,
    ko: '킹스 갬빗',
    jun: [
      'f4로 과감하게 폰을 내밀어 중앙과 f파일 공격로를 여는 낭만적인 공격 정석이에요.',
    ],
    sora: [
      'f4 갬빗으로 흑의 e5 폰을 유인하고 반열린 f파일과 빠른 전개를 노리는 공격 정석이에요.',
    ],
  },
  {
    match: /vienna|bishop's opening/i,
    ko: '비엔나·비숍 오프닝',
    jun: [
      '기물을 침착하게 전개하면서 f4 전진이나 킹사이드 압박을 준비하는 정석이에요.',
    ],
    sora: [
      '중앙 통제를 유지하면서 f4 브레이크와 활발한 대각선 압박을 노리는 정석이에요.',
    ],
  },
  {
    match: /four knights|petrov|russian|philidor/i,
    ko: '클래식 e4 정석',
    jun: [
      '원칙에 충실하게 양쪽 나이트와 중앙을 정비하는 균형 잡힌 오프닝이에요.',
      '무리하지 않고 기본기에 충실하게 기물을 깨우는 정석 수순이에요.',
    ],
    sora: [
      '대칭과 균형 속에서 미세한 전개 템포와 중앙 주도권을 다투는 정석이에요.',
      '탄탄한 중앙 수비와 정확한 기물 배치가 요구되는 이론 수순이네요.',
    ],
  },
  {
    match: /alekhine|pirc|modern|benoni|dutch|réti|reti|zukertort|nimzo-larsen|bird/i,
    ko: '하이퍼모던 정석',
    jun: [
      '개성 있는 구조로 상대의 중앙을 유인하고 측면에서 활로를 찾는 창의적인 정석이에요.',
    ],
    sora: [
      '비대칭 폰 구조와 측면 대각선 압박으로 역동적인 반격을 설계하는 정석이에요.',
    ],
  },
];

function shortOpeningName(opening) {
  if (!opening) return '';
  const base = opening.split(':')[0].trim();
  return base.length > 28 ? base.slice(0, 28).trim() : base;
}

function describeBookMove(opening, move, color, chAfter, coach) {
  const family = opening ? OPENING_TIPS.find((f) => f.match.test(opening)) : null;
  const disp = shortOpeningName(opening);

  // Mix move-specific book observations with opening-family strategic tips so consecutive book plies stay varied.
  const moveNotes = [];
  const backRank = color === 'w' ? '1' : '8';
  if (move.flags.includes('k') || move.flags.includes('q')) {
    moveNotes.push(
      coach === 'sora'
        ? '이론 수순대로 캐슬링해 킹을 보호하고 중앙 작전을 준비하네요.'
        : '정석 흐름 속에서 캐슬링으로 킹을 안전하게 대피시켰어요.',
    );
  } else if (move.piece === 'b' && ['g2', 'b2', 'g7', 'b7'].includes(move.to)) {
    moveNotes.push(
      coach === 'sora'
        ? '긴 대각선을 장악하는 피앙케토 정석 배치예요.'
        : '비숍을 긴 대각선에 피앙케토해서 멀리까지 영향력을 넓혔어요.',
    );
  } else if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === backRank) {
    moveNotes.push(
      coach === 'sora'
        ? `${josa(PIECE_KO[move.piece], '을')} 활성 칸으로 전개하며 오프닝 템포를 이어가네요.`
        : `${josa(PIECE_KO[move.piece], '을')} 자연스럽게 깨우며 중앙 싸움에 힘을 보태고 있어요.`,
    );
  } else if (move.piece === 'p' && ['e4', 'd4', 'e5', 'd5', 'c4', 'c5'].includes(move.to)) {
    moveNotes.push(
      coach === 'sora'
        ? '중앙 핵심 칸에 폰을 세워 공간과 기물 활로를 동시에 확보하네요.'
        : '중앙에 든든한 폰 거점을 세우고 기물들이 나올 길을 열었어요.',
    );
  }

  if (family) {
    const pool = [...family[coach], ...moveNotes];
    const tip = pickFresh(`book:${coach}:${family.ko}`, pool);
    const voiceId = family.voiceId
      ? validVoice(family.voiceId, 'book_generic_1')
      : pickVoice('book:generic', ['book_generic_1', 'book_generic_2']);
    return { text: `${disp || family.ko} 정석이에요. ${tip}`, voiceId };
  }

  const genericVoice = pickVoice('book:generic', ['book_generic_1', 'book_generic_2']);

  if (disp) {
    const genericWithName = coach === 'sora'
      ? [
          `${disp} 이론 수순이에요. 정확한 전개로 초반 균형을 잡아가고 있어요.`,
          `${disp} 정석 라인이네요. 중앙과 전개 템포를 깔끔하게 챙겼어요.`,
          ...moveNotes.map((n) => `${disp} 정석이에요. ${n}`),
        ]
      : [
          `${disp} 정석대로 차분하게 잘 풀어가고 있어요.`,
          `${disp} 오프닝 이론에 딱 맞는 자연스러운 한 수예요.`,
          ...moveNotes.map((n) => `${disp} 정석이에요. ${n}`),
        ];
    return { text: pickFresh(`book:${coach}:named`, genericWithName), voiceId: genericVoice };
  }

  return {
    text: pickFresh(
      `book:${coach}:anon`,
      coach === 'sora'
        ? [
            '검증된 오프닝 이론 수순이에요. 기물 활동성과 중앙 통제가 깔끔하네요.',
            '정석 라인을 정확히 따라가고 있어요. 초반 템포 관리가 아주 좋아요.',
            '오프닝 원칙에 부합하는 정석 수예요.',
          ]
        : [
            '오프닝 정석에 있는 든든한 한 수예요. 출발이 아주 좋아요!',
            '이론대로 자연스럽게 기물과 중앙을 정돈하고 있어요.',
            '정석 흐름을 잘 타고 있어요. 편안하게 다음 전개를 준비해 봐요.',
          ],
    ),
    voiceId: genericVoice,
  };
}

// ---- Deep Good-Move Explanation (`describeGoodMove`) -----------------------
function describeGoodMove(fenBefore, move, color, after, ply, line, coach = 'jun') {
  const enemy = opp(color);
  const chBefore = new Chess(fenBefore);
  const chAfter = new Chess(fenBefore);
  chAfter.move(move);

  if (chAfter.isCheckmate()) {
    return {
      text: pickFresh(
        `mate:${coach}`,
        coach === 'sora'
          ? [
              '체크메이트! 빈틈없는 수읽기로 완벽하게 경기를 마무리했네요!',
              '정확한 피니시, 체크메이트예요! 상대 킹의 모든 퇴로를 차단했어요.',
            ]
          : [
              '체크메이트! 정말 멋진 마무리예요!',
              '깔끔한 체크메이트예요! 끝까지 집중력을 잘 유지했어요.',
            ],
      ),
      motifVoice: 'motif_mate',
    };
  }

  const reasons = [];
  let motifVoice = null;
  const addReason = (txt, voice = null) => {
    if (!reasons.length && voice) motifVoice = voice;
    reasons.push(txt);
  };

  const mt = mateFor(after?.terminal || (after?.lines?.[0] && { mate: after.lines[0].mate }), color);
  if (mt > 0) {
    addReason(
      mt === 1
        ? (coach === 'sora' ? '다음 수 체크메이트를 강제하는 결정타예요!' : '다음 수에 바로 체크메이트할 수 있어요!')
        : (coach === 'sora' ? `${mt}수 안 강제 체크메이트 수순에 돌입했어요!` : `${mt}수 안에 체크메이트로 이어지는 강력한 공격이에요!`),
      'motif_mate_threat',
    );
  }

  // 1. Double Check & Discovered Check/Attack
  const enemyKingSq = findKing(chAfter, enemy);
  const checkAttackers = chAfter.inCheck() && enemyKingSq ? chAfter.attackers(enemyKingSq, color) : [];
  const discovered = detectDiscovered(chAfter, move, color);

  if (checkAttackers.length >= 2) {
    addReason(
      coach === 'sora'
        ? '더블 체크예요! 두 기물의 동시 체크라 상대는 킹을 피하는 수밖에 없어요.'
        : '강력한 더블 체크예요! 두 방향에서 동시에 체크를 걸어 막을 수가 없어요.',
      'motif_double_check',
    );
  } else if (discovered?.kind === 'discoveredCheck') {
    addReason(
      coach === 'sora'
        ? `${PIECE_KO[discovered.slider.type]}의 길을 여는 디스커버드 체크로 강력한 템포를 잡았어요!`
        : `기물이 비켜서며 뒤의 ${josa(PIECE_KO[discovered.slider.type], '으로')} 디스커버드 체크를 걸었어요!`,
      'motif_discovered',
    );
  } else if (discovered?.kind === 'discoveredAttack') {
    const tName = PIECE_KO[discovered.target.type];
    addReason(
      coach === 'sora'
        ? `${PIECE_KO[discovered.slider.type]} 라인을 개방해 상대 ${josa(tName, '을')} 노리는 디스커버드 어택이에요!`
        : `뒤에 있던 ${PIECE_KO[discovered.slider.type]}의 공격 길을 열어 상대 ${josa(tName, '을')} 깜짝 압박해요!`,
      'motif_discovered',
    );
  }

  // 2. Promotion
  if (move.promotion) {
    const promoKo = PIECE_KO[move.promotion];
    if (move.promotion !== 'q') {
      addReason(
        coach === 'sora'
          ? `${josa(promoKo, '으로')} 언더프로모션하는 감각적인 전술 선택이에요!`
          : `퀸 대신 ${josa(promoKo, '으로')} 승진하는 재치 만점의 선택이에요!`,
        'motif_promote',
      );
    } else {
      addReason(
        coach === 'sora'
          ? '폰을 퀸으로 승진시켜 결정적인 화력 우위를 확보했어요!'
          : `끝까지 전진한 폰이 강력한 ${josa(promoKo, '으로')} 승진했어요!`,
        'motif_promote',
      );
    }
  }

  // 3. Castling
  if (move.flags.includes('k') || move.flags.includes('q')) {
    const qSide = move.flags.includes('q');
    addReason(
      qSide
        ? (coach === 'sora'
            ? '퀸사이드 캐슬링으로 킹을 대피시키면서 중앙 파일에 룩을 즉시 투입했어요.'
            : '퀸사이드 캐슬링으로 킹을 안전하게 옮기고 룩을 중앙 줄에 배치했어요.')
        : (coach === 'sora'
            ? '적절한 타이밍의 캐슬링으로 킹 안전과 룩 활성화를 동시에 해결했어요.'
            : '캐슬링으로 킹을 안전한 집으로 옮기고 룩이 나올 길을 열었어요.'),
      'motif_castle',
    );
  }

  // 4. Fork (including capture-forks such as Nxf7 or Nxc7+!)
  const threats = threatenedBy(chAfter, move.to, enemy);
  const forkTargets = threats.filter((p) => p.type === 'k' || VALUES[p.type] >= 3);
  const safeLanding = chAfter.inCheck() || isSquareSafeFor(chAfter, move.to, color);

  if (!reasons.length && forkTargets.length >= 2 && safeLanding) {
    const names = listKo(forkTargets.slice(0, 2).map((p) => PIECE_KO[p.type]));
    addReason(
      coach === 'sora'
        ? `날카로운 포크예요! ${josa(names, '을')} 동시에 겨냥해 전술적 이득을 강제하네요.`
        : `멋진 포크예요! ${josa(names, '을')} 한꺼번에 노리고 있어요.`,
      'motif_fork',
    );
  }

  // 5. Removing the defender & Material captures / Strategic trades
  const m0 = materialBalance(chBefore, color);
  const removedWard = detectRemovedDefender(chBefore, chAfter, move, color);
  if (!reasons.length && move.captured && line) {
    const gain = settled(line, m0) - m0;
    const capKo = PIECE_KO[move.captured];
    if (removedWard && gain >= 1) {
      addReason(
        coach === 'sora'
          ? `수비 기물인 ${josa(capKo, '을')} 제거해 ${removedWard.square}의 ${josa(PIECE_KO[removedWard.type], '을')} 무너뜨렸어요!`
          : `지켜주던 ${josa(capKo, '을')} 먼저 잡아 상대 ${PIECE_KO[removedWard.type]}의 수비를 허물었어요!`,
        'motif_remove_def',
      );
    } else if (gain >= 2) {
      addReason(
        coach === 'sora'
          ? `${josa(capKo, '을')} 잡아 확실한 기물 우위를 가져오네요.`
          : `${josa(capKo, '을')} 깔끔하게 잡아 기물 이득을 봤어요!`,
        'motif_capture_gain',
      );
    } else if (gain >= 1) {
      addReason(
        coach === 'sora'
          ? `${josa(capKo, '을')} 따내며 실속 있는 물질적 이득을 챙겼어요.`
          : `${josa(capKo, '을')} 잡아 알토란 같은 이득을 챙겼어요.`,
        'motif_capture_gain',
      );
    } else if (m0 >= 3 && VALUES[move.captured] >= 3) {
      addReason(
        coach === 'sora'
          ? `기물이 앞설 때 ${josa(capKo, '을')} 교환해 상대의 반격 여지를 줄이는 정확한 단순화예요.`
          : `유리한 상황에서 ${josa(capKo, '을')} 교환해 안전하게 승리를 굳혀가고 있어요.`,
      );
    } else {
      addReason(
        coach === 'sora'
          ? `${josa(capKo, '을')} 교환하며 국면의 주도권을 정돈하네요.`
          : `${josa(capKo, '을')} 잡으며 자연스럽게 기물 교환을 이어가요.`,
      );
    }
  }

  if (reasons.length < 2) {
    const skewer = detectSkewerFromSquare(chAfter, move.to, color);
    const pin = !skewer && detectPinFromSquare(chAfter, move.to, color);
    if (skewer) {
      addReason(
        coach === 'sora'
          ? `스큐어 전술이에요! 앞의 ${josa(PIECE_KO[skewer.front.type], '이')} 피하면 뒤쪽 ${josa(PIECE_KO[skewer.back.type], '이')} 노출돼요.`
          : `멋진 스큐어예요! ${josa(PIECE_KO[skewer.front.type], '을')} 압박해 뒤에 숨은 ${josa(PIECE_KO[skewer.back.type], '을')} 노려요.`,
        'motif_skewer',
      );
    } else if (pin) {
      addReason(
        pin.absolute
          ? (coach === 'sora'
              ? `상대 ${josa(PIECE_KO[pin.pinned.type], '을')} 킹 앞에 묶어두는 강력한 절대 핀이에요!`
              : `뒤에 킹이 있어서 상대 ${josa(PIECE_KO[pin.pinned.type], '이')} 꼼짝 못 하는 핀에 걸렸어요!`)
          : (coach === 'sora'
              ? `뒤쪽 ${PIECE_KO[pin.behind.type]} 때문에 ${josa(PIECE_KO[pin.pinned.type], '이')} 비키기 어려운 핀을 걸었네요.`
              : `상대 ${josa(PIECE_KO[pin.pinned.type], '을')} 뒤의 ${PIECE_KO[pin.behind.type]} 앞에 핀으로 묶어두었어요.`),
        'motif_pin',
      );
    } else {
      // Attacking an already-pinned enemy piece!
      const pinnedVictim = threats.find((p) => p.type !== 'k' && VALUES[p.type] >= 3 && isPiecePinned(chAfter, p.square, enemy));
      if (pinnedVictim && safeLanding) {
        addReason(
          coach === 'sora'
            ? `핀에 묶인 ${pinnedVictim.square} ${josa(PIECE_KO[pinnedVictim.type], '에')} 압박을 더하는 교과서적 전술이에요!`
            : `핀에 걸려 움직이기 힘든 상대 ${josa(PIECE_KO[pinnedVictim.type], '을')} 영리하게 압박했어요!`,
          'motif_pin',
        );
      }
    }
  }

  if (reasons.length < 2) {
    const trapOrQ = detectTrappedOrQueenTempo(chBefore, chAfter, move, color);
    if (trapOrQ?.kind === 'trapped') {
      const tKo = PIECE_KO[trapOrQ.target.type];
      addReason(
        coach === 'sora'
          ? `상대 ${trapOrQ.target.square} ${josa(tKo, '의')} 안전한 퇴로를 완전히 봉쇄했어요!`
          : `상대 ${josa(tKo, '이')} 도망갈 칸이 없게 멋지게 가두었어요!`,
        'motif_trap',
      );
    } else if (trapOrQ?.kind === 'queenTempo') {
      addReason(
        coach === 'sora'
          ? '노출된 상대 퀸을 공격하며 귀중한 전개 템포를 가져오네요!'
          : '상대 퀸을 쫓아내면서 기분 좋게 한 템포를 벌었어요!',
        'motif_queen_tempo',
      );
    }
  }

  // Back-rank threat
  if (reasons.length < 2 && (move.piece === 'r' || move.piece === 'q') && hasBackRankBox(chAfter, enemy)) {
    const enemyBackRank = enemy === 'w' ? '1' : '8';
    const onBack = move.to[1] === enemyBackRank;
    const fOpen = fileState(chAfter, move.to[0], color) === 'open';
    if (onBack || fOpen) {
      addReason(
        coach === 'sora'
          ? '상대의 답답한 백랭크 약점을 정확히 겨냥한 날카로운 압박이에요!'
          : '상대 킹의 도망갈 길이 막힌 백랭크 약점을 예리하게 노렸어요!',
        'motif_backrank',
      );
    }
  }

  // 6. Defending an immediate mate threat or saving/defending a hanging piece
  if (reasons.length < 2 && !move.captured) {
    const mateThreatBefore = hadImmediateMateThreat(fenBefore, color);
    if (mateThreatBefore && mt >= 0) {
      const mateAfter = hadImmediateMateThreat(chAfter.fen(), color);
      if (!mateAfter) {
        addReason(
          coach === 'sora'
            ? `상대의 ${mateThreatBefore.to} 체크메이트 위협을 정확히 차단한 침착한 수비예요!`
            : `상대가 노리던 위험한 체크메이트 위협을 든든하게 막아냈어요!`,
          'motif_save_piece',
        );
      }
    }
  }

  if (reasons.length < 2 && !move.captured) {
    const beforeHanging = hangingPiecesOf(chBefore, color);
    if (beforeHanging.length) {
      const afterHangingSqs = new Set(hangingPiecesOf(chAfter, color).map((p) => p.square));
      const saved = beforeHanging.find((p) => {
        if (move.from === p.square) return !afterHangingSqs.has(move.to);
        return !afterHangingSqs.has(p.square);
      });
      if (saved) {
        const sKo = PIECE_KO[saved.type];
        if (move.from === saved.square) {
          addReason(
            coach === 'sora'
              ? `공격받던 ${josa(sKo, '을')} 안전한 활성 칸으로 빼내며 손실을 막았어요.`
              : `위험에 처했던 ${josa(sKo, '을')} 안전한 자리로 잘 피했어요!`,
            'motif_save_piece',
          );
        } else {
          addReason(
            coach === 'sora'
              ? `노출되어 있던 ${saved.square} ${josa(sKo, '을')} 단단히 보강하는 정확한 수비예요.`
              : `공격받고 있던 ${josa(sKo, '을')} 든든하게 지켜냈어요!`,
            'motif_save_piece',
          );
        }
      }
    }
  }

  // 7. Passed Pawn & 7th-rank threat
  if (reasons.length < 2 && move.piece === 'p' && !move.promotion && isPassedPawn(chAfter, move.to, color)) {
    const seventhRank = color === 'w' ? '7' : '2';
    if (move.to[1] === seventhRank) {
      addReason(
        coach === 'sora'
          ? '통과폰이 승진 바로 앞 칸까지 도달해 상대 수비를 완전히 묶어두네요!'
          : '통과폰이 승진 한 칸 앞까지 전진했어요! 상대에게 엄청난 압박이에요.',
        'motif_passed_pawn',
      );
    } else {
      addReason(
        coach === 'sora'
          ? '앞길을 막는 상대 폰이 없는 패스드 폰을 밀어 올려 주도권을 넓히네요.'
          : '통과폰을 힘차게 전진시켜 승진 가능성을 키웠어요!',
        'motif_passed_pawn',
      );
    }
  }

  // 8. Check pressure
  if (!reasons.length && chAfter.inCheck()) {
    addReason(
      coach === 'sora'
        ? '체크로 상대 킹을 흔들며 응수를 강제하고 템포를 잡네요.'
        : '체크로 상대 킹을 압박하면서 흐름을 가져오고 있어요.',
      'motif_check',
    );
  }

  // 9. Single concrete piece threat
  const nonKingThreats = threats.filter((p) => p.type !== 'k');
  if (!reasons.length && nonKingThreats.length >= 1 && safeLanding) {
    const t = nonKingThreats[0];
    addReason(
      coach === 'sora'
        ? `${t.square}의 ${josa(PIECE_KO[t.type], '을')} 직접 겨냥해 상대의 수비를 강제하네요.`
        : `${t.square}에 있는 상대 ${josa(PIECE_KO[t.type], '을')} 기분 좋게 압박하고 있어요.`,
    );
  }

  // 10. Endgame Principles (`total <= 14`)
  const { total: pieceTotal } = countAllPieces(chAfter);
  if (!reasons.length && pieceTotal <= 14) {
    if (move.piece === 'k' && enemyKingSq) {
      const kf = fileOf(move.to);
      const kr = rankOf(move.to);
      const ekf = fileOf(enemyKingSq);
      const ekr = rankOf(enemyKingSq);
      const df = Math.abs(kf - ekf);
      const dr = Math.abs(kr - ekr);
      const oppDirect = (df === 0 && dr === 2) || (dr === 0 && df === 2);
      const distBefore = Math.hypot(fileOf(move.from) - 3.5, rankOf(move.from) - 3.5);
      const distAfter = Math.hypot(kf - 3.5, kr - 3.5);
      if (oppDirect) {
        addReason(
          coach === 'sora'
            ? '킹끼리 마주 서는 오포지션을 선점해 중요 침투 칸을 통제하네요!'
            : '오포지션을 정확히 잡아 상대 킹이 앞으로 나오지 못하게 막았어요!',
          'motif_endgame_king',
        );
      } else if (distAfter < distBefore - 0.15) {
        addReason(
          coach === 'sora'
            ? '엔드게임의 핵심인 킹 중앙 활성화로 전투력을 끌어올리네요.'
            : '엔드게임에서는 킹도 강력한 공격 기물이에요! 중앙으로 잘 이끌었어요.',
          'motif_endgame_king',
        );
      }
    } else if (move.piece === 'r') {
      const f = fileOf(move.to);
      let behindPassed = false;
      for (let r = 0; r < 8; r++) {
        const s = sqAt(f, r);
        const p = chAfter.get(s);
        if (p && p.type === 'p' && isPassedPawn(chAfter, s, p.color)) {
          const isBehind = p.color === 'w' ? rankOf(move.to) < r : rankOf(move.to) > r;
          if (isBehind) behindPassed = true;
        }
      }
      if (behindPassed) {
        addReason(
          coach === 'sora'
            ? '통과폰 뒤에 룩을 배치하는 타라쉬 원칙을 정확히 실천했네요!'
            : '룩은 통과폰 뒤에 두라는 격언처럼 아주 교과서적인 배치예요!',
          'motif_rook_file',
        );
      }
    }
  }

  // 11. Opening Principles (`ply <= 20`)
  if (!reasons.length && ply <= 20) {
    const backRank = color === 'w' ? '1' : '8';
    const connectedNow = !areRooksConnected(chBefore, color) && areRooksConnected(chAfter, color);
    if (move.piece === 'b' && ['g2', 'b2', 'g7', 'b7'].includes(move.to)) {
      addReason(
        coach === 'sora'
          ? '긴 대각선을 지배하는 피앙케토 배치로 중앙에 원거리 압박을 가하네요.'
          : '비숍을 피앙케토해서 긴 대각선을 시원하게 바라보고 있어요.',
        'motif_develop',
      );
    } else if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === backRank) {
      if (connectedNow) {
        addReason(
          coach === 'sora'
            ? `${josa(PIECE_KO[move.piece], '을')} 전개하면서 두 룩까지 깔끔하게 연결했어요!`
            : `마지막 기물을 전개해서 백랭크의 두 룩이 서로 든든하게 연결됐어요!`,
          'motif_develop',
        );
      } else {
        addReason(
          coach === 'sora'
            ? `${josa(PIECE_KO[move.piece], '을')} 활성 칸으로 전개해 중앙 통제력을 높였어요.`
            : `${josa(PIECE_KO[move.piece], '을')} 중앙 쪽으로 전개해 기물 활동성을 키웠어요.`,
          'motif_develop',
        );
      }
    } else if (move.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(move.to)) {
      addReason(
        coach === 'sora'
          ? '중앙 핵심 칸을 점유해 공간 우위와 기물 전개 루트를 확보했어요.'
          : '중앙 폰으로 넓은 공간을 확보하고 기물들이 나올 길을 열었어요.',
        'motif_center',
      );
    }
  }

  // 12. Middlegame Positional Motifs (7th rank rook, open/semi-open file, doubled rooks, outpost knight, long diagonal)
  if (!reasons.length) {
    const seventhRank = color === 'w' ? '7' : '2';
    if (move.piece === 'r' && move.to[1] === seventhRank) {
      addReason(
        coach === 'sora'
          ? `${seventhRank}번째 랭크에 룩이 침투해 상대 폰 구조와 킹을 동시에 위협하네요!`
          : `룩이 상대 진영 깊숙이 ${seventhRank}번째 랭크에 들어가 큰 압박을 주고 있어요!`,
        'motif_rook_file',
      );
    } else if (move.piece === 'r') {
      const fs = fileState(chAfter, move.to[0], color);
      const otherRookSameFile = chAfter.board().flat().some(
        (p) => p && p.color === color && p.type === 'r' && p.square !== move.to && p.square[0] === move.to[0],
      );
      if (otherRookSameFile && fs !== 'closed') {
        addReason(
          coach === 'sora'
            ? `${move.to[0]}파일에 두 룩을 중첩해 파일 지배력을 극대화했네요!`
            : `같은 ${move.to[0]}파일에 두 룩을 나란히 세워 강력한 포대를 만들었어요!`,
          'motif_rook_file',
        );
      } else if (fs === 'open') {
        addReason(
          coach === 'sora'
            ? `열린 ${move.to[0]}파일을 룩으로 선점해 침투 루트를 장악했어요.`
            : `뻥 뚫린 열린 ${move.to[0]}파일에 룩을 세워 길을 든든히 장악했어요!`,
          'motif_rook_file',
        );
      } else if (fs === 'semi') {
        addReason(
          coach === 'sora'
            ? `반열린 ${move.to[0]}파일에 룩을 배치해 상대 폰에 지속적인 압력을 가하네요.`
            : `반열린 ${move.to[0]}파일에 룩을 두어 상대 진영을 은근히 압박해요.`,
          'motif_rook_file',
        );
      }
    } else if (move.piece === 'n' && isOutpostKnight(chAfter, move.to, color)) {
      addReason(
        coach === 'sora'
          ? `상대 폰이 쫓아낼 수 없는 ${move.to} 아웃포스트에 나이트를 강력하게 심었네요!`
          : `${move.to} 칸은 상대 폰이 공격할 수 없는 멋진 나이트 전초기지예요!`,
        'motif_outpost',
      );
    } else if (move.piece === 'b' && (fileOf(move.to) === rankOf(move.to) || fileOf(move.to) + rankOf(move.to) === 7)) {
      addReason(
        coach === 'sora'
          ? '비숍을 긴 대각선에 배치해 판 전체를 가로지르는 영향력을 발휘하네요.'
          : '비숍이 긴 대각선을 시원하게 가로지르며 좋은 자리를 잡았어요.',
      );
    }
  }

  // 13. Varied positional fallbacks (never repetitive 3-liner!)
  if (!reasons.length) {
    addReason(
      pickFresh(
        `goodFallback:${coach}`,
        coach === 'sora'
          ? [
              '기물 조화와 포지션 균형을 정교하게 끌어올리는 수예요.',
              '상대의 반격 여지를 차단하면서 내 기물의 활동성을 높였어요.',
              '약점을 남기지 않는 탄탄한 포지셔널 운영이네요.',
              '다음 전술 작전을 위한 발판을 차분하게 마련했어요.',
              '공간 통제권을 유지하며 상대에게 까다로운 선택을 강요하네요.',
              '기물 배치를 최적화해 중반전 주도권을 이어가고 있어요.',
            ]
          : [
              '기물의 위치를 한층 더 좋은 자리로 개선했어요.',
              '무리하지 않고 진영을 탄탄하게 다지는 좋은 선택이에요.',
              '전체적인 기물 조화를 잘 살리는 침착한 한 수예요.',
              '상대에게 약점을 주지 않으면서 차근차근 판을 잘 짜고 있어요.',
              '내 기물들이 서로 잘 돕도록 자연스럽게 자리를 잡았어요.',
              '계획에 맞게 흐름을 안정적으로 이끌어가고 있어요.',
            ],
      ),
    );
  }
  return { text: reasons[0], motifVoice };
}

// ---- Deep Bad-Move Explanation (`explainBadMove`) --------------------------
function explainBadMove(fenBefore, move, color, before, after, bestSan, ply = 20, coach = 'jun') {
  const enemy = opp(color);
  const best = before?.lines?.[0];
  const chBefore = new Chess(fenBefore);
  const fenAfter = new Chess(fenBefore);
  fenAfter.move(move);
  const replyPv = after?.lines?.[0]?.pv || [];
  const replySan = replyPv[0] ? sanOf(fenAfter.fen(), replyPv[0]) : null;
  const afterEval = after?.lines?.[0] ? { cp: after.lines[0].cp, mate: after.lines[0].mate } : null;

  // 1. Allows forced checkmate
  const mAfter = mateFor(afterEval, color);
  const mBest = mateFor(best && { mate: best.mate }, color);
  if (mAfter < 0 && mBest >= 0) {
    const n = -mAfter;
    if (n === 1 && replySan) {
      const sim = new Chess(fenAfter.fen());
      let replyMove = null;
      try { replyMove = sim.move(uciToObj(replyPv[0])); } catch { /* ignore */ }
      const myHomeRank = color === 'w' ? '1' : '8';
      if (replyMove && (replyMove.piece === 'r' || replyMove.piece === 'q') && replyMove.to[1] === myHomeRank && hasBackRankBox(fenAfter, color)) {
        return {
          text: coach === 'sora'
            ? `백랭크 수비가 비어 상대가 ${josa(replySan, '으로')} 즉시 백랭크 체크메이트를 달성해요!`
            : `킹의 도망갈 숨구멍이 막혀 있어서 상대가 ${josa(replySan, '으로')} 바로 백랭크 메이트를 할 수 있어요!`,
          badVoice: 'bad_allow_mate',
        };
      }
      return {
        text: coach === 'sora'
          ? `치명적인 방심이에요! 상대에게 ${josa(replySan, '으로')} 1수 체크메이트를 허용했어요.`
          : `앗, 상대가 ${josa(replySan, '으로')} 바로 체크메이트할 수 있는 자리가 열렸어요!`,
        badVoice: 'bad_allow_mate',
      };
    }
    return {
      text: coach === 'sora'
        ? `상대에게 ${n}수 강제 체크메이트 수순을 허용해요. (${lineSan(fenAfter.fen(), replyPv, Math.min(n * 2 - 1, 5))})`
        : `이 수는 상대에게 ${n}수 안에 체크메이트당하는 길을 열어줘요. (${lineSan(fenAfter.fen(), replyPv, Math.min(n * 2 - 1, 5))})`,
      badVoice: 'bad_allow_mate',
    };
  }

  // 2. Missed forced checkmate
  if (mBest > 0 && mAfter <= 0 && bestSan) {
    return {
      text: mBest === 1
        ? (coach === 'sora'
            ? `${josa(bestSan, '으로')} 즉시 경기를 끝내는 1수 체크메이트가 있었어요!`
            : `아까워요! ${josa(bestSan, '으로')} 바로 체크메이트할 수 있었어요!`)
        : (coach === 'sora'
            ? `${josa(bestSan, '으로')} 시작하는 ${mBest}수 강제 체크메이트 수순을 놓쳤어요!`
            : `${mBest}수 메이트 기회가 있었어요! ${josa(bestSan, '으로')} 공격을 시작할 수 있었답니다.`),
      badVoice: 'bad_miss_mate',
    };
  }

  // 3. Accidental stalemate / draw from winning position
  if (after?.terminal && after.terminal.cp === 0) {
    return {
      text: coach === 'sora'
        ? '유리한 국면에서 스테일메이트나 무승부를 허용해 승리를 놓쳤어요!'
        : '앗, 상대 킹이 움직일 곳이 없어 무승부가 되어 버렸어요!',
      badVoice: 'bad_stalemate',
    };
  }

  // 4. Concrete tactical / material loss
  const start = materialBalance(chBefore, color);
  const lineP = playLine(fenBefore, [move.from + move.to + (move.promotion || ''), ...replyPv], color, 9);
  const lineB = playLine(fenBefore, best?.pv || [], color, 9);
  const matP = settled(lineP, start);
  const matB = settled(lineB, start);

  if (matB - matP >= 2) {
    const lost = diffPieces(capturedBy(lineP, enemy), capturedBy(lineB, enemy));
    const missed = diffPieces(capturedBy(lineB, color), capturedBy(lineP, color));
    const reply = lineP.moves[1];

    if (lost.length && (matP - start) <= -2) {
      const piece = PIECE_KO[lost[0]];
      if (reply && reply.captured === lost[0] && replySan) {
        if (reply.to === move.to) {
          const defended = fenAfter.attackers(move.to, color).length > 0;
          if (defended) {
            return {
              text: coach === 'sora'
                ? `상대가 ${josa(replySan, '으로')} 잡으면 더 낮은 가치의 기물과 교환되어 물질적 손실이 발생해요.`
                : `상대가 ${josa(replySan, '으로')} ${josa(piece, '을')} 잡을 수 있어요. 더 값싼 기물에게 잡히면 손해예요.`,
              badVoice: 'bad_bad_trade',
            };
          }
          return {
            text: coach === 'sora'
              ? `${move.to} 칸에 수비가 없어요. 상대가 ${josa(replySan, '으로')} 공짜로 ${josa(piece, '을')} 따내요!`
              : `방금 둔 ${josa(piece, '이')} 보호받지 못하고 있어요! 상대가 ${josa(replySan, '으로')} 그냥 잡을 수 있어요.`,
            badVoice: 'bad_hang_piece',
          };
        }
        return {
          text: coach === 'sora'
            ? `수비 공백이 생겨 상대가 ${josa(replySan, '으로')} 무방비 상태인 ${josa(piece, '을')} 바로 획득해요.`
            : `이 수 때문에 지켜야 할 ${josa(piece, '이')} 위험해졌어요. 상대가 ${josa(replySan, '으로')} 잡을 수 있어요.`,
          badVoice: 'bad_hang_piece',
        };
      }

      if (reply && replySan) {
        const afterReply = new Chess(fenAfter.fen());
        let repObj = null;
        try { repObj = afterReply.move(uciToObj(replyPv[0])); } catch { /* ignore */ }

        const forks = threatenedBy(afterReply, reply.to, color).filter((p) => p.type === 'k' || VALUES[p.type] >= 3);
        if (forks.length >= 2) {
          const forkedNames = listKo(forks.slice(0, 2).map((p) => PIECE_KO[p.type]));
          return {
            text: coach === 'sora'
              ? `상대의 ${josa(replySan, '이')} ${josa(forkedNames, '을')} 동시에 노리는 포크라 ${josa(piece, '을')} 잃게 돼요!`
              : `상대에게 ${josa(replySan, '으로')} ${josa(forkedNames, '을')} 동시에 노리는 포크를 허용해서 ${josa(piece, '을')} 잃어요.`,
            badVoice: 'bad_allow_fork',
          };
        }

        const pin = detectPinFromSquare(afterReply, reply.to, enemy);
        if (pin) {
          return {
            text: coach === 'sora'
              ? `상대가 ${josa(replySan, '으로')} 날카로운 핀을 걸어 결국 ${josa(piece, '을')} 회수해요!`
              : `상대가 ${josa(replySan, '으로')} 핀을 걸어서 꼼짝 못 하고 ${josa(piece, '을')} 잃게 돼요.`,
            badVoice: 'bad_allow_pin',
          };
        }

        const skewer = detectSkewerFromSquare(afterReply, reply.to, enemy);
        if (skewer) {
          return {
            text: coach === 'sora'
              ? `상대의 ${josa(replySan, '이')} 스큐어 전술로 관통해 뒤쪽 ${josa(piece, '을')} 잃게 돼요!`
              : `상대가 ${josa(replySan, '으로')} 스큐어를 걸어 뒤에 있는 ${josa(piece, '을')} 잡아가요.`,
            badVoice: 'bad_allow_tactic',
          };
        }

        const disc = repObj && detectDiscovered(afterReply, repObj, enemy);
        if (disc) {
          return {
            text: coach === 'sora'
              ? `상대가 ${josa(replySan, '으로')} 디스커버드 전술을 터뜨려 ${josa(piece, '을')} 잃는 수순이에요!`
              : `상대가 ${josa(replySan, '으로')} 숨겨진 공격 길을 열면서 결국 ${josa(piece, '을')} 잃게 돼요.`,
            badVoice: 'bad_allow_tactic',
          };
        }

        return {
          text: coach === 'sora'
            ? `상대의 정확한 반격 ${josa(replySan, '이')} 이어지면 강제 수순으로 ${josa(piece, '을')} 잃게 돼요.`
            : `상대가 ${josa(replySan, '으로')} 날카롭게 반격하면 결국 ${josa(piece, '을')} 잃게 돼요.`,
          badVoice: 'bad_allow_tactic',
        };
      }
    }

    if (missed.length && bestSan) {
      const mKo = PIECE_KO[missed[0]];
      return {
        text: coach === 'sora'
          ? `${josa(bestSan, '으로')} 상대의 ${josa(mKo, '을')} 따내는 결정적 전술 기회를 놓쳤어요!`
          : `아쉬워요! ${josa(bestSan, '으로')} 상대의 ${josa(mKo, '을')} 기분 좋게 잡을 수 있었어요.`,
        badVoice: 'bad_missed_capture',
      };
    }
  }

  // 5. Concrete Opening & Positional Diagnostics (instead of generic eval numbers every time!)
  const backRank = color === 'w' ? '1' : '8';
  if (ply <= 12 && move.piece === 'q' && !move.captured) {
    return {
      text: coach === 'sora'
        ? (replySan
            ? `초반 이른 퀸 출격이라 상대가 ${josa(replySan, '으로')} 퀸을 압박하며 전개 템포를 빼앗아요.`
            : '오프닝 초반에 퀸이 성급히 나오면 상대 기물 전개의 표적이 되어 템포를 잃어요.')
        : (replySan
            ? `초반에 퀸이 너무 일찍 나오면 상대가 ${josa(replySan, '으로')} 쫓아내며 빠르게 전개할 수 있어요.`
            : '오프닝 초반에는 퀸을 일찍 꺼내기보다 나이트와 비숍을 먼저 깨우는 게 안전해요.'),
      badVoice: 'bad_early_queen',
    };
  }

  if (ply <= 16 && (move.piece === 'n' || move.piece === 'b') && move.from[1] !== backRank && !move.captured) {
    let undevel = 0;
    for (const f of ['b', 'c', 'f', 'g']) {
      const p = chBefore.get(f + backRank);
      if (p && p.color === color && (p.type === 'n' || p.type === 'b')) undevel++;
    }
    if (undevel >= 2) {
      return {
        text: coach === 'sora'
          ? '아직 전개되지 않은 기물이 남아 있는데 같은 기물을 또 움직여 전개 템포가 뒤처졌어요.'
          : '이미 나온 기물을 여러 번 움직이기보다 아직 잠자고 있는 다른 기물을 먼저 전개해 보세요.',
        badVoice: 'bad_pos_drop',
      };
    }
  }

  if (ply >= 10 && ply <= 24 && (bestSan === 'O-O' || bestSan === 'O-O-O')) {
    const kSq = findKing(chBefore, color);
    if (kSq === (color === 'w' ? 'e1' : 'e8')) {
      return {
        text: coach === 'sora'
          ? `중앙에 남은 킹이 위험에 노출돼요. 지금은 ${josa(bestSan, '으로')} 킹 안전을 확보할 타이밍이었어요.`
          : `중앙이 열리기 전에 ${josa(bestSan, '으로')} 먼저 캐슬링해서 킹을 안전하게 지키는 게 좋았어요.`,
        badVoice: 'bad_no_castle',
      };
    }
  }

  if (ply <= 16 && move.piece === 'p' && ['a', 'h', 'g', 'b'].includes(move.from[0]) && !move.captured && bestSan && !['a', 'h'].includes(bestSan[0])) {
    return {
      text: coach === 'sora'
        ? `측면 폰 전진으로 귀중한 초반 템포를 흘렸어요. 중앙과 기물 전개가 우선인 국면이에요.`
        : `초반에는 구석 폰을 밀기보다 중앙을 차지하고 나이트·비숍을 먼저 꺼내는 게 훨씬 좋아요.`,
      badVoice: 'bad_pos_drop',
    };
  }

  if (start <= -3 && move.captured && VALUES[move.captured] >= 3) {
    return {
      text: coach === 'sora'
        ? '기물이 불리한 상황에서 주력 기물을 교환하면 상대의 우위가 굳어져 역전 동력이 사라져요.'
        : '기물이 부족할 때는 기물 교환을 피하고 복잡하게 기회를 노리는 편이 더 좋아요.',
      badVoice: 'bad_bad_trade',
    };
  }

  if (move.piece === 'p' && ['f', 'g'].includes(move.from[0]) && ply <= 26) {
    const kSq = findKing(fenAfter, color);
    if (kSq && ['e', 'f', 'g', 'h'].includes(kSq[0])) {
      return {
        text: coach === 'sora'
          ? (replySan
              ? `킹 주변 방어 폰을 밀어 대각선 약점이 노출됐어요. 상대의 ${josa(replySan, '이')} 매섭게 파고드네요.`
              : '킹 앞의 수비 폰을 성급히 전진시켜 킹 주변 대각선이 위험하게 열렸어요.')
          : '킹을 지켜주던 앞쪽 폰을 밀어서 킹 주변 바람막이가 약해졌어요.',
        badVoice: 'bad_king_shield',
      };
    }
  }

  // 6. Varied positional / evaluation shift explanations
  const pov = (ev) => (ev && color === 'b'
    ? { ...ev, cp: ev.cp === null || ev.cp === undefined ? ev.cp : -ev.cp, mate: ev.mate ? -ev.mate : ev.mate }
    : ev);
  const bestEval = best ? evalText(pov({ cp: best.cp, mate: best.mate })) : '0.0';
  const afterTxt = evalText(pov(afterEval));

  if (replySan) {
    return {
      text: pickFresh(
        `posBad:${coach}`,
        coach === 'sora'
          ? [
              `상대에게 좋은 반격 수인 ${josa(replySan, '을')} 내주어 형세가 ${bestEval}에서 ${josa(afterTxt, '으로')} 밀렸어요.`,
              `상대가 ${josa(replySan, '으로')} 주도권을 잡을 수 있어요. 평가치가 ${bestEval}에서 ${josa(afterTxt, '으로')} 하락했네요.`,
              `소극적인 선택이라 상대의 ${josa(replySan, '이')} 강력해져요. 평가가 ${bestEval}에서 ${josa(afterTxt, '으로')} 바뀌었어요.`,
            ]
          : [
              `상대가 ${josa(replySan, '으로')} 기분 좋게 응수할 수 있어요. 평가가 ${bestEval}에서 ${josa(afterTxt, '으로')} 내려갔어요.`,
              `상대에게 좋은 응수인 ${josa(replySan, '을')} 허용해 형세가 ${bestEval}에서 ${josa(afterTxt, '으로')} 아쉬워졌어요.`,
              `조금 수동적인 수여서 상대가 ${josa(replySan, '으로')} 흐름을 가져가요. (${bestEval} → ${afterTxt})`,
            ],
      ),
      badVoice: null,
    };
  }
  return {
    text: coach === 'sora'
      ? `포지션 주도권을 넘겨주어 평가치가 ${bestEval}에서 ${josa(afterTxt, '으로')} 하락했어요.`
      : `조금 아쉬운 방향이라 내 기준 평가가 ${bestEval}에서 ${josa(afterTxt, '으로')} 바뀌었어요.`,
    badVoice: null,
  };
}

const withBest = (expl, bestSan, tail) => {
  if (!bestSan) return expl;
  return expl.includes(bestSan) ? expl : `${expl} ${tail}`;
};

function computeFlowContext(history, color, cls, fenBefore, ply) {
  if (!Array.isArray(history) || !history.length) return { streak: 0, bounceBack: false };
  let slice = history;
  if (fenBefore) {
    const curIdx = history.findIndex((h) => h && h.fenBefore === fenBefore);
    if (curIdx >= 0) {
      slice = history.slice(0, curIdx);
    } else if (typeof ply === 'number' && ply > 0 && history.length >= ply && history[0]?.fenBefore) {
      slice = history.slice(0, ply - 1);
    }
  }
  const prior = slice.filter((h) => h && h.color === color && h.cls);
  if (!prior.length) return { streak: 0, bounceBack: false };
  const topSet = new Set(['brilliant', 'great', 'best']);
  const badSet = new Set(['mistake', 'blunder']);

  let streak = topSet.has(cls) ? 1 : 0;
  if (streak) {
    for (let i = prior.length - 1; i >= 0; i--) {
      if (topSet.has(prior[i].cls)) streak++;
      else break;
    }
  }
  const prev = prior[prior.length - 1];
  const bounceBack = topSet.has(cls) && !!prev && badSet.has(prev.cls);
  return { streak, bounceBack };
}

// ---- Public API: User Move Explanation -------------------------------------
export function explainUserMove({
  cls, color, fenBefore, move, before, after, opening, ply = 1, sacrifice,
  coachKey = 'jun', coach, history = [],
}) {
  const persona = resolveCoach(coach || coachKey);
  const best = before?.lines?.[0];
  const bestSan = best?.pv?.[0] ? sanOf(fenBefore, best.pv[0]) : null;
  const line = playLine(
    fenBefore,
    [move.from + move.to + (move.promotion || ''), ...(after?.lines?.[0]?.pv || [])],
    color,
    8,
  );
  const label = CLASSES[cls]?.ko || cls;
  const { streak, bounceBack } = computeFlowContext(history, color, cls, fenBefore, ply);
  let text = '';
  let showBest = false;
  let voiceId = null;

  switch (cls) {
    case 'book': {
      const book = describeBookMove(opening, move, color, line.chess, persona);
      text = book.text;
      voiceId = book.voiceId;
      break;
    }

    case 'brilliant': {
      const ch = new Chess(fenBefore);
      ch.move(move);
      const sp = PIECE_KO[sacrifice || move.piece];
      if (ch.isCheckmate()) {
        text = pickFresh(
          `brillMate:${persona}`,
          persona === 'sora'
            ? [
                `환상적인 ${sp} 희생 체크메이트예요! 수읽기의 정점을 보여주네요!`,
                `브릴리언트 피니시! ${josa(sp, '을')} 던져 단숨에 체크메이트를 완성했어요!`,
              ]
            : [
                `체크메이트로 끝내는 환상적인 ${sp} 희생이에요! 박수가 절로 나와요!`,
                `와, 정말 예술적인 희생 체크메이트예요! 최고예요!`,
              ],
        );
        voiceId = 'brilliant_mate';
      } else {
        const lead = pickFresh(
          `brill:${persona}`,
          persona === 'sora'
            ? [
                `소름 돋는 ${sp} 희생이에요! ${josa(sp, '을')} 내주는 대신 결정적인 전술 주도권을 가져오네요.`,
                `브릴리언트! ${josa(sp, '을')} 과감히 투자해 상대 수비망을 완전히 파괴하는 계산이에요!`,
                `깊은 수읽기가 빛나는 ${sp} 희생이네요! 상대가 잡더라도 더 큰 대가를 치르게 돼요.`,
              ]
            : [
                `${sp} 희생이 정말 눈부셔요! ${josa(sp, '을')} 내주더라도 훨씬 더 큰 보상을 얻게 돼요.`,
                `와, 용기 있고 멋진 ${sp} 희생이에요! 마스터 같은 상상력이네요!`,
                `감탄이 나오는 브릴리언트 수예요! ${josa(sp, '을')} 희생해서 승부의 흐름을 단숨에 뒤집었어요.`,
              ],
        );
        text = lead;
        voiceId = pickVoice('brilliant', ['brilliant_1', 'brilliant_2']);
      }
      break;
    }

    case 'great': {
      const lead = pickFresh(
        `great:${persona}`,
        persona === 'sora'
          ? [
              '까다로운 국면에서 유일하게 통하는 정교한 수를 찾아냈어요!',
              '결정적인 분수령에서 가장 날카로운 외길 수순을 정확히 짚었네요!',
              '전술 감각이 돋보여요! 다른 수들과 격차가 큰 핵심 한 수였어요.',
            ]
          : [
              '찾기 정말 어려운 수였는데 정확히 찾아냈어요!',
              '대단해요! 이 자리에서 가장 빛나는 유일한 좋은 수였어요.',
              '위기나 기회를 정확히 읽었네요! 정말 훌륭한 한 수예요.',
            ],
      );
      const good = describeGoodMove(fenBefore, move, color, after, ply, line, persona);
      text = `${lead} ${good.text}`;
      voiceId = good.motifVoice || pickVoice('great', ['great_1', 'great_2']);
      break;
    }

    case 'best': {
      let lead;
      let flowVoice = null;
      if (bounceBack) {
        lead = persona === 'sora'
          ? '이전 실수를 즉시 만회하는 정확한 최선의 수예요!'
          : '흔들리지 않고 바로 최선의 수로 흐름을 멋지게 되찾았어요!';
        flowVoice = 'best_bounceback';
      } else if (streak >= 3) {
        lead = persona === 'sora'
          ? `${streak}연속 최선의 수! 엔진 수준의 정확도예요.`
          : `와, ${streak}번 연속 최선의 수예요! 집중력이 대단해요!`;
        flowVoice = 'best_streak';
      } else {
        lead = pickFresh(
          `best:${persona}`,
          persona === 'sora'
            ? [
                '정확한 계산이에요!',
                '엔진의 1순위 선택과 완벽히 일치해요!',
                '빈틈없는 최선의 수예요!',
                '전술적으로 가장 날카로운 선택이네요!',
                '최고의 효율을 뽑아내는 한 수예요!',
                '판세를 정확히 꿰뚫어 본 최선의 수예요!',
              ]
            : [
                '최선의 수예요!',
                '완벽해요! 정말 잘 봤어요.',
                '좋아요! 엔진도 바로 이 수를 골랐어요.',
                '아주 깔끔하고 든든한 최선의 수예요!',
                '차근차근 정말 잘 풀어가고 있어요!',
                '멋진 감각이에요! 가장 좋은 자리를 찾았네요.',
              ],
        );
      }
      const good = describeGoodMove(fenBefore, move, color, after, ply, line, persona);
      text = good.text.startsWith('체크메이트!') ? good.text : `${lead} ${good.text}`;
      if (good.motifVoice === 'motif_mate') voiceId = 'motif_mate';
      else if (flowVoice) voiceId = flowVoice;
      else voiceId = good.motifVoice || pickVoice('best', ['best_1', 'best_2', 'best_3']);
      break;
    }

    case 'excellent': {
      const lead = pickFresh(
        `exc:${persona}`,
        persona === 'sora'
          ? [
              '탁월한 선택이에요.',
              '최선 못지않게 탄탄하고 날카로운 수네요.',
              '포지션의 핵심을 잘 짚은 수예요.',
              '주도권을 안정적으로 유지하는 좋은 계산이에요.',
            ]
          : [
              '탁월한 수예요!',
              '아주 좋아요! 흐름이 매끄러워요.',
              '기분 좋게 판을 이끌어가는 훌륭한 선택이에요.',
              '든든하고 믿음직한 한 수네요!',
            ],
      );
      const good = describeGoodMove(fenBefore, move, color, after, ply, line, persona);
      text = `${lead} ${good.text}`;
      voiceId = good.motifVoice || pickVoice('excellent', ['excellent_1', 'excellent_2']);
      break;
    }

    case 'good': {
      const lead = pickFresh(
        `good:${persona}`,
        persona === 'sora'
          ? ['나쁘지 않은 실전적인 수예요.', '무난하게 균형을 유지하는 수네요.', '충분히 둘 수 있는 선택이에요.']
          : ['좋은 수예요.', '괜찮은 선택이에요!', '무난하고 안정적인 한 수예요.'],
      );
      const tail = bestSan
        ? (persona === 'sora' ? `다만 ${josa(bestSan, '이')} 템포 면에서 조금 더 정교했어요.` : `다만 ${josa(bestSan, '이')} 조금 더 정확했어요.`)
        : '';
      const good = describeGoodMove(fenBefore, move, color, after, ply, line, persona);
      text = `${lead} ${good.text} ${tail}`;
      showBest = !!bestSan;
      voiceId = good.motifVoice || pickVoice('good', ['good_1', 'good_2']);
      break;
    }

    case 'inaccuracy': {
      const lead = pickFresh(
        `inac:${persona}`,
        persona === 'sora'
          ? ['약간 부정확한 수예요.', '미세하게 템포를 내주는 선택이네요.', '조금 더 날카로운 대안이 있었어요.']
          : ['조금 아쉬운 한 수예요.', '살짝 부정확했어요.', '나쁘진 않지만 더 좋은 길이 있었어요.'],
      );
      const tail = bestSan
        ? (persona === 'sora' ? `${josa(bestSan, '이')} 더 정확한 수였어요.` : `${josa(bestSan, '을')} 두었으면 더 좋았어요.`)
        : '';
      const bad = explainBadMove(fenBefore, move, color, before, after, bestSan, ply, persona);
      text = `${lead} ${withBest(bad.text, bestSan, tail)}`;
      showBest = true;
      voiceId = bad.badVoice || pickVoice('inaccuracy', ['inaccuracy_1', 'inaccuracy_2', 'bad_pos_drop']);
      break;
    }

    case 'mistake': {
      const lead = pickFresh(
        `mistake:${persona}`,
        persona === 'sora'
          ? ['수읽기에 허점이 생겼어요.', '주의가 필요한 실수예요!', '전술적 균열을 허용하는 수예요.']
          : ['앗, 실수가 나왔어요.', '잠깐, 조금 위험한 수예요!', '괜찮아요, 천천히 왜 위험한지 살펴봐요.'],
      );
      const tail = bestSan
        ? (persona === 'sora' ? `정확한 대응은 ${josa(bestSan, '이었')}.` : `여기서는 ${josa(bestSan, '이')} 더 안전했어요.`)
        : '';
      const bad = explainBadMove(fenBefore, move, color, before, after, bestSan, ply, persona);
      text = `${lead} ${withBest(bad.text, bestSan, tail)}`;
      showBest = true;
      voiceId = bad.badVoice || pickVoice('mistake', ['mistake_1', 'mistake_2']);
      break;
    }

    case 'miss': {
      const lead = pickFresh(
        `miss:${persona}`,
        persona === 'sora'
          ? [
              '결정적인 응징 타이밍을 놓쳤어요!',
              '상대의 빈틈을 타격할 전술 기회가 있었는데요!',
              '아깝네요, 상대 실수를 단숨에 응징할 수 있었어요!',
            ]
          : [
              '아까운 기회를 놓쳤어요!',
              '방금 상대의 실수를 멋지게 공략할 찬스가 있었는데요!',
              '조금만 더 살펴봤다면 큰 이득을 볼 수 있는 자리였어요!',
            ],
      );
      const tail = bestSan ? `${josa(bestSan, '이')} 찬스를 살리는 수였어요.` : '';
      const bad = explainBadMove(fenBefore, move, color, before, after, bestSan, ply, persona);
      text = `${lead} ${withBest(bad.text, bestSan, tail)}`;
      showBest = true;
      voiceId = bad.badVoice || pickVoice('miss', ['miss_1', 'miss_2']);
      break;
    }

    case 'blunder': {
      const lead = pickFresh(
        `blunder:${persona}`,
        persona === 'sora'
          ? [
              '치명적인 블런더예요!',
              '전술 레이더에 크게 걸리는 위험한 수예요!',
              '큰 손실을 허용하는 블런더가 나왔어요!',
            ]
          : [
              '앗, 큰 실수인 블런더예요!',
              '위험해요! 깜빡 놓친 함정이 있었어요.',
              '괜찮아요, 누구나 할 수 있는 실수예요! 다시 확인해 볼까요?',
            ],
      );
      const tail = bestSan
        ? (persona === 'sora' ? `최선의 수는 ${josa(bestSan, '이었')}.` : `더 좋은 수는 ${josa(bestSan, '이었')}.`)
        : '';
      const bad = explainBadMove(fenBefore, move, color, before, after, bestSan, ply, persona);
      text = `${lead} ${withBest(bad.text, bestSan, tail)}`;
      showBest = true;
      voiceId = bad.badVoice || pickVoice('blunder', ['blunder_1', 'blunder_2']);
      break;
    }

    default:
      text = '';
      voiceId = pickVoice('best', ['best_1', 'best_2', 'best_3']);
  }

  return {
    label,
    text: text.replace(/\s+/g, ' ').trim(),
    showBest,
    bestSan,
    bestLine: best ? lineSan(fenBefore, best.pv, 6) : '',
    voiceId: validVoice(voiceId, 'best_1'),
  };
}

// ---- Public API: Coach Move Commentary -------------------------------------
export function explainCoachMoveWithVoice({
  fenBefore, move, coachColor, opening, isBook, coachLoss = 0,
  coachKey = 'jun', coach, ply = 10,
}) {
  const persona = resolveCoach(coach || coachKey);
  const ch = new Chess(fenBefore);
  ch.move(move);
  const user = opp(coachColor);

  if (ch.isCheckmate()) {
    return {
      text: pickFresh(
        `coachMate:${persona}`,
        persona === 'sora'
          ? [
              '체크메이트예요! 수읽기 대결이 즐거웠어요. 리뷰에서 승부처를 복기해 봐요.',
              '체크메이트로 마무리할게요. 게임 리뷰에서 방어 수순을 함께 점검해 봐요!',
            ]
          : [
              '체크메이트! 끝까지 좋은 승부였어요. 리뷰를 보며 함께 돌아봐요!',
              '체크메이트예요. 잘 싸웠어요! 다음 판엔 훨씬 더 잘할 수 있을 거예요.',
            ],
      ),
      voiceId: validVoice('coach_mate'),
    };
  }

  // Intentional human-like slip at lower levels -> varied playful hints!
  if (coachLoss >= 0.12) {
    return {
      text: pickFresh(
        `coachSlip:${persona}`,
        persona === 'sora'
          ? [
              '앗, 제 수읽기에 빈틈이 생겼네요. 전술적으로 응징할 방법을 찾아보세요!',
              '잠깐, 제가 약점을 노출한 것 같아요. 날카로운 반격 수를 계산해 보세요!',
              '제 수에 허점이 있어요. 주도권을 단숨에 빼앗을 찬스예요!',
              '방금 제 선택이 부정확했네요. 어디가 비었는지 전술 레이더를 켜보세요!',
            ]
          : [
              '음, 제가 방금 실수한 것 같아요! 좋은 기회를 한번 찾아보세요!',
              '앗, 제 수가 조금 허술했네요. 어떻게 공략하면 좋을지 천천히 살펴보세요!',
              '살짝 빈틈을 보여드렸어요! 찬스를 살릴 멋진 수를 찾아볼까요?',
              '제 진영에 약점이 생겼어요. 침착하게 노려보면 좋은 일이 생길 거예요!',
            ],
      ),
      voiceId: pickVoice('coachSlip', ['coach_slip_1', 'coach_slip_2']),
    };
  }

  // Book move
  if (isBook && opening) {
    const disp = shortOpeningName(opening);
    return {
      text: pickFresh(
        `coachBook:${persona}`,
        persona === 'sora'
          ? [
              `${josa(move.san, '으로')} 이론 수순을 이어갈게요. ${disp} 라인이에요.`,
              `${disp} 정석에 따라 ${josa(move.san, '을')} 선택할게요.`,
              `정석 수인 ${josa(move.san, '으로')} 중앙 균형을 맞출게요. (${disp})`,
            ]
          : [
              `저는 정석대로 ${josa(move.san, '으로')} 둘게요. ${disp} 오프닝이에요.`,
              `${disp} 흐름에 맞춰 ${josa(move.san, '을')} 두어 볼게요!`,
              `이론에 있는 ${josa(move.san, '으로')} 응수할게요. 편안하게 다음 수를 준비해 봐요.`,
            ],
      ),
      voiceId: validVoice('coach_book'),
    };
  }

  // Check
  if (ch.inCheck()) {
    const kSq = findKing(ch, user);
    const dbl = kSq && ch.attackers(kSq, coachColor).length >= 2;
    const checkVoice = pickVoice('coachCheck', ['coach_check_1', 'coach_check_2']);
    if (dbl) {
      return {
        text: persona === 'sora'
          ? `${move.san} 더블 체크예요! 킹을 직접 움직여 피해야 해요.`
          : `${move.san} 더블 체크예요! 침착하게 킹이 피할 안전한 칸을 찾아보세요.`,
        voiceId: checkVoice,
      };
    }
    return {
      text: pickFresh(
        `coachCheck:${persona}`,
        persona === 'sora'
          ? [
              `${move.san} 체크! 피할지, 막을지, 잡을지 정확히 계산해 보세요.`,
              `${josa(move.san, '으로')} 체크를 걸어 템포를 가져올게요. 킹 안전을 확인하세요!`,
              `${move.san} 체크예요! 세 가지 응수 방법 중 가장 유리한 수를 골라보세요.`,
            ]
          : [
              `${move.san} 체크예요! 침착하게 킹을 지키는 방법을 찾아보세요.`,
              `${josa(move.san, '으로')} 체크를 걸게요. 막거나 피하거나 잡을 수 있는지 살펴봐요!`,
              `${move.san} 체크! 당황하지 말고 안전한 응수를 골라보세요.`,
            ],
      ),
      voiceId: checkVoice,
    };
  }

  // Castling
  if (move.flags.includes('k') || move.flags.includes('q')) {
    return {
      text: pickFresh(
        `coachCastle:${persona}`,
        persona === 'sora'
          ? [
              '캐슬링으로 킹을 안전지대에 두고 중앙에 룩을 연결할게요.',
              '먼저 캐슬링으로 수비 구조를 완성하고 중반전을 준비할게요.',
            ]
          : [
              '저는 캐슬링으로 킹을 안전한 집에 먼저 넣어둘게요!',
              '캐슬링으로 킹을 든든하게 보호하고 룩을 깨울게요.',
            ],
      ),
      voiceId: validVoice('coach_castle'),
    };
  }

  // Tactical threats by coach (Fork / Pin / Direct threat)
  const threats = threatenedBy(ch, move.to, user).filter((p) => p.type !== 'k');
  const bigThreats = threats.filter((p) => VALUES[p.type] >= 3);
  if (bigThreats.length >= 2 && isSquareSafeFor(ch, move.to, coachColor)) {
    const names = listKo(bigThreats.slice(0, 2).map((p) => PIECE_KO[p.type]));
    return {
      text: persona === 'sora'
        ? `${josa(move.san, '으로')} 당신의 ${josa(names, '을')} 동시에 겨냥하는 포크예요!`
        : `${josa(move.san, '은')} 포크예요! ${josa(names, '을')} 동시에 노리고 있으니 조심하세요.`,
      voiceId: validVoice('coach_fork'),
    };
  }

  const pin = detectPinFromSquare(ch, move.to, coachColor);
  if (pin) {
    return {
      text: persona === 'sora'
        ? `${josa(move.san, '으로')} 당신의 ${josa(PIECE_KO[pin.pinned.type], '에')} 핀 압박을 걸어볼게요.`
        : `${josa(move.san, '으로')} ${josa(PIECE_KO[pin.pinned.type], '을')} 핀으로 묶어두었어요. 어떻게 풀어낼까요?`,
      voiceId: validVoice('coach_pin'),
    };
  }

  if (threats.length === 1 && isSquareSafeFor(ch, move.to, coachColor)) {
    const t = threats[0];
    return {
      text: pickFresh(
        `coachThreat:${persona}`,
        persona === 'sora'
          ? [
              `${josa(move.san, '으로')} ${t.square}의 ${josa(PIECE_KO[t.type], '을')} 압박할게요. 수비 수순을 계산해 보세요.`,
              `${move.san}! ${t.square} ${josa(PIECE_KO[t.type], '을')} 겨냥했어요. 피할지 지킬지 판단해 보세요.`,
            ]
          : [
              `${josa(move.san, '으로')} ${t.square}에 있는 ${josa(PIECE_KO[t.type], '을')} 노리고 있어요. 어떻게 지킬까요?`,
              `${josa(move.san, '을')} 두어 ${t.square} ${josa(PIECE_KO[t.type], '에')} 질문을 던져볼게요!`,
            ],
      ),
      voiceId: validVoice('coach_threat'),
    };
  }

  // Captures
  if (move.captured) {
    const cKo = PIECE_KO[move.captured];
    return {
      text: pickFresh(
        `coachCap:${persona}`,
        persona === 'sora'
          ? [
              `${josa(move.san, '으로')} ${josa(cKo, '을')} 정리하며 국면을 전환할게요.`,
              `${josa(move.san, '으로')} ${josa(cKo, '을')} 잡을게요. 되잡는 수순을 잘 계산해 보세요.`,
              `${move.san}! ${josa(cKo, '을')} 교환해 볼게요.`,
            ]
          : [
              `${josa(move.san, '으로')} ${josa(cKo, '을')} 잡을게요. 차분하게 다음 수를 이어가 봐요!`,
              `${josa(move.san, '으로')} ${josa(cKo, '과')} 교환할게요. 당신 차례예요!`,
              `${josa(cKo, '을')} 잡으면서 ${josa(move.san, '으로')} 두었어요.`,
            ],
      ),
      voiceId: validVoice('coach_capture'),
    };
  }

  // Positional / phase-specific coach remarks
  const idleVoice = pickVoice('coachIdle', ['coach_idle_1', 'coach_idle_2']);
  const { total } = countAllPieces(ch);
  const backRank = coachColor === 'w' ? '1' : '8';
  if (total <= 14 && move.piece === 'k') {
    return {
      text: persona === 'sora'
        ? `${josa(move.san, '으로')} 엔드게임에서 킹을 중앙 전투에 합류시킬게요.`
        : `엔드게임이니 저도 ${josa(move.san, '으로')} 킹을 슬슬 중앙으로 움직여 볼게요!`,
      voiceId: idleVoice,
    };
  }
  if (total <= 14 && move.piece === 'p' && isPassedPawn(ch, move.to, coachColor)) {
    return {
      text: persona === 'sora'
        ? `${josa(move.san, '으로')} 통과폰을 전진시켜 승진 압박을 높일게요.`
        : `${josa(move.san, '으로')} 통과폰을 한 칸 밀어볼게요. 잘 막아보세요!`,
      voiceId: idleVoice,
    };
  }
  if (move.piece === 'r' && fileState(ch, move.to[0], coachColor) !== 'closed') {
    return {
      text: persona === 'sora'
        ? `${josa(move.san, '으로')} ${move.to[0]}파일에 룩을 배치해 라인을 장악할게요.`
        : `${josa(move.san, '으로')} 열린 줄에 룩을 세워 길을 잡아볼게요.`,
      voiceId: idleVoice,
    };
  }
  if (ply <= 18 && (move.piece === 'n' || move.piece === 'b') && move.from[1] === backRank) {
    return {
      text: pickFresh(
        `coachDev:${persona}`,
        persona === 'sora'
          ? [
              `${josa(move.san, '으로')} ${josa(PIECE_KO[move.piece], '을')} 전개해 중앙 통제에 가세할게요.`,
              `${move.san}. 기물 활동성을 높이며 다음 전술을 준비할게요.`,
            ]
          : [
              `저는 ${josa(move.san, '으로')} ${josa(PIECE_KO[move.piece], '을')} 자연스럽게 전개할게요.`,
              `${josa(move.san, '으로')} 기물을 하나 더 깨웠어요. 당신 차례예요!`,
            ],
      ),
      voiceId: idleVoice,
    };
  }

  return {
    text: pickFresh(
      `coachIdle:${persona}`,
      persona === 'sora'
        ? [
            `${josa(move.san, '으로')} 포지션을 정비할게요. 다음 계획을 세워보세요.`,
            `${move.san}. 제 배치를 마쳤으니 이제 당신의 구상을 보여주세요.`,
            `${josa(move.san, '으로')} 응수할게요. 상대의 의도와 약점을 함께 읽어보세요.`,
            `${josa(move.san, '을')} 선택할게요. 서두르지 말고 후보 수를 비교해 보세요.`,
            `제 선택은 ${josa(move.san, '이에요')} 중앙과 기물 활동성을 기준으로 좋은 수를 찾아보세요.`,
          ]
        : [
            `저는 ${josa(move.san, '을')} 둘게요. 천천히 좋은 수를 찾아보세요!`,
            `${josa(move.san, '으로')} 응수할게요. 막히면 언제든 힌트를 눌러도 괜찮아요!`,
            `${move.san}! 이제 당신 차례예요. 어떤 계획이 좋을까요?`,
            `차분하게 ${josa(move.san, '으로')} 두었어요. 편하게 생각하고 두어 보세요.`,
            `${josa(move.san, '으로')} 진영을 다져볼게요. 당신의 멋진 한 수를 기다릴게요!`,
          ],
    ),
    voiceId: idleVoice,
  };
}

export function explainCoachMove(opts) {
  return explainCoachMoveWithVoice(opts).text;
}

// ---- Public API: Two-Step Hints --------------------------------------------
export function hintWithVoice(fen, best, level, plyOrOpts = 99, maybeCoachKey = 'jun') {
  let ply = 99;
  let coachRaw = maybeCoachKey;
  if (plyOrOpts && typeof plyOrOpts === 'object') {
    ply = plyOrOpts.ply ?? 99;
    coachRaw = plyOrOpts.coach || plyOrOpts.coachKey || maybeCoachKey;
  } else if (typeof plyOrOpts === 'number') {
    ply = plyOrOpts;
  } else if (typeof plyOrOpts === 'string') {
    coachRaw = plyOrOpts;
  }
  const persona = resolveCoach(coachRaw);
  if (!best?.pv?.[0]) {
    return {
      text: persona === 'sora'
        ? '중앙 통제와 기물 안전을 먼저 점검하며 후보 수를 찾아보세요.'
        : '천천히 중앙과 내 기물들이 안전한지 살펴보며 좋은 수를 찾아보세요!',
      voiceId: validVoice('hint1_general'),
    };
  }
  const chBefore = new Chess(fen);
  const color = fen.split(' ')[1];
  const m = chBefore.move(uciToObj(best.pv[0]));
  const pKo = PIECE_KO[m.piece];

  if (level === 1) {
    // Stage 1: Give piece & origin square + subtle strategic/tactical goal WITHOUT spoiling target square!
    if (chBefore.isCheckmate() || (best.mate && mateFor({ mate: best.mate }, color) > 0)) {
      return {
        text: persona === 'sora'
          ? `결정타가 있어요! ${m.from}의 ${josa(pKo, '으로')} 체크메이트 수순을 계산해 보세요.`
          : `승리를 결정지을 찬스예요! ${m.from}에 있는 ${josa(pKo, '으로')} 체크메이트를 노려보세요.`,
        voiceId: validVoice('hint1_mate'),
      };
    }
    if (m.flags.includes('k') || m.flags.includes('q')) {
      return {
        text: persona === 'sora'
          ? '지금은 킹의 안전과 룩 연결을 동시에 해결할 타이밍이에요. 캐슬링을 검토해 보세요!'
          : '킹을 안전한 집으로 옮기고 룩을 깨워줄 때예요. 캐슬링을 생각해 볼까요?',
        voiceId: validVoice('hint1_castle'),
      };
    }
    const wasHanging = hangingPiecesOf(new Chess(fen), color).some((p) => p.square === m.from);
    if (wasHanging) {
      return {
        text: persona === 'sora'
          ? `${m.from}의 ${josa(pKo, '이')} 공격에 노출되어 있어요. 안전하면서 활동적인 칸으로 옮겨보세요.`
          : `${m.from}에 있는 ${josa(pKo, '이')} 위험해요! 안전한 자리로 피할 곳을 찾아볼까요?`,
        voiceId: validVoice('hint1_hang'),
      };
    }
    if (m.captured) {
      return {
        text: persona === 'sora'
          ? `${m.from}의 ${josa(pKo, '으로')} 상대 진영의 허점을 타격할 포획 수를 찾아보세요.`
          : `${m.from}에 있는 ${josa(pKo, '으로')} 상대 기물을 기분 좋게 잡을 수 있는지 살펴보세요!`,
        voiceId: validVoice('hint1_capture'),
      };
    }
    const backRank = color === 'w' ? '1' : '8';
    if (ply <= 18 && (m.piece === 'n' || m.piece === 'b') && m.from[1] === backRank) {
      return {
        text: persona === 'sora'
          ? `${m.from}에 잠들어 있는 ${josa(pKo, '을')} 중앙이 잘 보이는 활성 칸으로 전개해 보세요.`
          : `아직 출발하지 않은 ${m.from}의 ${josa(pKo, '을')} 중앙 쪽으로 깨워 볼까요?`,
        voiceId: validVoice('hint1_develop'),
      };
    }
    return {
      text: pickFresh(
        `hint1:${persona}`,
        persona === 'sora'
          ? [
              `${m.from}의 ${josa(pKo, '을')} 활용해 포지션 주도권을 높일 칸을 찾아보세요.`,
              `핵심 기물은 ${m.from}의 ${pKo}이에요. 가장 날카로운 목표 칸을 계산해 보세요.`,
              `${m.from}의 ${josa(pKo, '이')} 더 활발하게 활약할 수 있는 자리를 찾아보세요.`,
            ]
          : [
              `${m.from}에 있는 ${josa(pKo, '을')} 더 좋은 자리로 움직여 볼까요?`,
              `힌트를 드릴게요! ${m.from}의 ${josa(pKo, '이')} 갈 수 있는 멋진 칸을 찾아보세요.`,
              `${m.from}의 ${josa(pKo, '을')} 활용하면 흐름이 훨씬 좋아져요. 어디가 좋을까요?`,
            ],
      ),
      voiceId: validVoice('hint1_general'),
    };
  }

  // Stage 2: Exact move + concrete tactical/positional reason
  const line = playLine(fen, best.pv, color, 8);
  const { text: reason } = describeGoodMove(fen, m, color, { lines: [{ mate: best.mate }] }, ply, line, persona);
  const prefix = pickFresh(
    `hint2:${persona}`,
    persona === 'sora'
      ? [`추천 수는 ${josa(m.san, '이에요')}`, `${josa(m.san, '을')} 두어 보세요.`, `정확한 수는 ${josa(m.san, '이에요')}`]
      : [`${josa(m.san, '을')} 두어 보세요!`, `여기서는 ${josa(m.san, '이')} 참 좋아요!`, `${josa(m.san, '으로')} 두면 어떨까요?`],
  );
  return {
    text: `${prefix} ${reason}`.replace(/\s+/g, ' ').trim(),
    voiceId: pickVoice('hint2', ['hint2_1', 'hint2_2']),
  };
}

export function hintText(fen, best, level, plyOrOpts = 99, maybeCoachKey = 'jun') {
  return hintWithVoice(fen, best, level, plyOrOpts, maybeCoachKey).text;
}

// ---- Public API: Game Over Summary -----------------------------------------
export function gameOverWithVoice(result, userColor, coachKeyOrOpts = 'jun') {
  const persona = resolveCoach(coachKeyOrOpts);
  const reason = result?.reason || '';

  if (result?.winner === userColor) {
    return {
      text: pickFresh(
        `win:${persona}`,
        persona === 'sora'
          ? [
              '축하해요, 깔끔한 승리예요! 게임 리뷰에서 정확도와 핵심 전술 수순을 확인해 보세요.',
              '훌륭한 수읽기로 승리를 거뒀네요! 리뷰에서 오늘 빛났던 최선의 수들을 복기해 봐요.',
              '완벽한 마무리였어요! 게임 리뷰를 열어 어느 순간에 승기를 잡았는지 분석해 보세요.',
            ]
          : [
              '축하해요, 멋지게 승리했어요! 게임 리뷰에서 내가 둔 좋은 수들을 확인해 보세요.',
              '정말 잘 싸워서 이겼어요! 리뷰를 보면서 오늘 잘했던 장면들을 함께 칭찬해 봐요.',
              '승리를 축하해요! 차근차근 집중한 보람이 있네요. 게임 리뷰도 꼭 살펴보세요!',
            ],
      ),
      voiceId: pickVoice('gameoverWin', ['gameover_win_1', 'gameover_win_2']),
    };
  }

  if (result?.winner) {
    if (reason.includes('기권')) {
      return {
        text: pickFresh(
          `resign:${persona}`,
          persona === 'sora'
            ? [
                '아쉽지만 다음 판을 기약해요! 게임 리뷰에서 형세가 기울었던 분기점을 정확히 짚어봐요.',
                '수고했어요. 리뷰를 통해 어느 전술 구간에서 흐름이 넘어갔는지 복기하면 금방 강해져요.',
              ]
            : [
                '수고 많았어요! 게임 리뷰에서 아쉬웠던 순간만 가볍게 확인하면 다음엔 훨씬 잘할 거예요.',
                '괜찮아요, 한 판씩 배워가는 거예요! 리뷰에서 더 좋았던 수를 함께 찾아봐요.',
              ],
        ),
        voiceId: validVoice('gameover_resign'),
      };
    }
    return {
      text: pickFresh(
        `loss:${persona}`,
        persona === 'sora'
          ? [
              '이번 판은 제가 가져갔네요. 게임 리뷰에서 놓친 전술과 방어 포인트를 함께 분석해 봐요!',
              '좋은 대국이었어요! 리뷰를 열어 실수가 나왔던 핵심 장면을 점검하면 실력이 훌쩍 늘 거예요.',
              '수고했어요! 승패보다 복기가 더 중요해요. 게임 리뷰에서 최선의 수순을 확인해 보세요.',
            ]
          : [
              '이번엔 제가 이겼지만 좋은 장면이 많았어요! 게임 리뷰에서 실수했던 부분만 함께 확인해 봐요.',
              '끝까지 최선을 다해 정말 멋졌어요! 리뷰를 보며 다음 판 승리 비결을 찾아볼까요?',
              '아쉽게 졌지만 실력은 이렇게 느는 거예요! 게임 리뷰에서 함께 차근차근 돌아봐요.',
            ],
      ),
      voiceId: pickVoice('gameoverLoss', ['gameover_loss_1', 'gameover_loss_2']),
    };
  }

  if (reason.includes('스테일메이트')) {
    return {
      text: persona === 'sora'
        ? '스테일메이트 무승부예요! 마지막 순간 킹의 도주로 계산이 승부를 갈랐네요. 리뷰로 확인해 봐요.'
        : '스테일메이트로 무승부가 되었어요! 체스에서 종종 나오는 극적인 장면이에요. 리뷰로 돌아볼까요?',
      voiceId: validVoice('gameover_draw'),
    };
  }
  if (reason.includes('반복')) {
    return {
      text: persona === 'sora'
        ? '3회 동형 반복 무승부예요. 서로 최선의 균형을 놓치지 않은 팽팽한 수읽기 대결이었네요!'
        : '같은 국면이 세 번 반복되어 무승부예요! 한 치의 양보도 없는 팽팽한 명승부였어요.',
      voiceId: validVoice('gameover_draw'),
    };
  }
  if (reason.includes('부족')) {
    return {
      text: persona === 'sora'
        ? '기물 부족 무승부예요. 마지막 기물까지 치열하게 교환된 엔드게임이었네요!'
        : '남은 기물로는 체크메이트할 수 없어 기물 부족 무승부예요! 끝까지 집중력 있게 잘 두었어요.',
      voiceId: validVoice('gameover_draw'),
    };
  }
  return {
    text: pickFresh(
      `draw:${persona}`,
      persona === 'sora'
        ? [
            `무승부예요 (${reason || '합의'}). 팽팽한 균형 감각이 돋보였어요! 리뷰에서 승부처를 확인해 봐요.`,
            `치열한 접전 끝에 무승부네요 (${reason || '무승부'}). 게임 리뷰로 더 날카로운 수가 있었는지 살펴봐요!`,
          ]
        : [
            `무승부예요 (${reason || '무승부'}). 끝까지 우열을 가리기 힘든 정말 좋은 승부였어요!`,
            `사이좋게 무승부로 끝났네요 (${reason || '무승부'}). 게임 리뷰에서 오늘의 명장면을 확인해 봐요!`,
          ],
    ),
    voiceId: validVoice('gameover_draw'),
  };
}

export function gameOverText(result, userColor, coachKeyOrOpts = 'jun') {
  return gameOverWithVoice(result, userColor, coachKeyOrOpts).text;
}

// ---- Optional Bonus Helpers for UI Greetings & Retry/Undo ------------------
export function greetingWithVoice({ coachKey = 'jun', coach, userColor = 'w' } = {}) {
  const persona = resolveCoach(coach || coachKey);
  if (userColor === 'w') {
    return {
      text: pickFresh(
        `greetW:${persona}`,
        persona === 'sora'
          ? [
              '안녕하세요, 코치 소라예요! 당신이 백이에요. 중앙을 노리는 첫 수로 주도권을 잡아보세요.',
              '반가워요, 코치 소라입니다! 백번이니 먼저 첫 수를 두어 보세요. 수읽기와 전술을 꼼꼼히 짚어드릴게요.',
            ]
          : [
              '안녕하세요, 코치 준이에요! 당신은 백이에요. 편하게 첫 수를 두어 보세요. 막히면 언제든 힌트를 눌러요!',
              '반가워요, 코치 준이에요! 백으로 먼저 시작해 볼까요? 실수해도 괜찮으니 자신 있게 두어 보세요.',
            ],
      ),
      voiceId: pickVoice('greetW', ['greet_w_1', 'greet_w_2']),
    };
  }
  return {
    text: pickFresh(
      `greetB:${persona}`,
      persona === 'sora'
        ? [
            '안녕하세요, 코치 소라예요! 당신은 흑이에요. 제 첫 수를 보고 중앙 대응 전략을 세워보세요.',
            '반가워요, 코치 소라입니다! 흑번이시네요. 제가 먼저 출발할 테니 날카롭게 응수해 보세요!',
          ]
        : [
            '안녕하세요, 코치 준이에요! 당신은 흑이에요. 제가 먼저 한 수 둘 테니 차분하게 따라와 보세요!',
            '반가워요, 코치 준이에요! 이번엔 흑으로 플레이하시네요. 제가 먼저 시작할게요!',
          ],
    ),
    voiceId: pickVoice('greetB', ['greet_b_1', 'greet_b_2']),
  };
}

export function greetingText(opts = {}) {
  return greetingWithVoice(opts).text;
}

export function retryWithVoice({ coachKey = 'jun', coach, kind = 'retry' } = {}) {
  const persona = resolveCoach(coach || coachKey);
  if (kind === 'undo') {
    return {
      text: pickFresh(
        `undo:${persona}`,
        persona === 'sora'
          ? [
              '수를 되돌렸어요. 상대의 위협과 내 후보 수를 다시 비교해 보세요!',
              '이전 국면으로 돌아왔어요. 더 정확한 전술 수순을 찾아보세요!',
            ]
          : [
              '수를 되돌렸어요. 숨을 고르고 천천히 다시 생각해 보세요!',
              '한 수 물렀어요! 이번엔 더 든든한 자리를 함께 찾아봐요.',
            ],
      ),
      voiceId: validVoice('undo_1'),
    };
  }
  return {
    text: pickFresh(
      `retry:${persona}`,
      persona === 'sora'
        ? [
            '좋아요, 다시 계산해 봐요! 상대의 반격을 막으면서 주도권을 지키는 수를 찾아보세요.',
            '다시 도전해 봐요! 기물들이 서로 연결되고 약점이 없는 최선의 수를 찾아보세요.',
          ]
        : [
            '좋아요, 다시 해봐요! 이번엔 훨씬 더 좋은 수를 찾을 수 있을 거예요.',
            '좋은 자세예요! 천천히 보드 전체를 둘러보고 더 안전한 수를 골라보세요.',
          ],
    ),
    voiceId: validVoice('retry_1'),
  };
}

export function retryText(opts = {}) {
  return retryWithVoice(opts).text;
}
