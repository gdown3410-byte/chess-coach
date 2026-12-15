// Move classification (chess.com "Expected Points" model), accuracy and helpers.
import { Chess } from 'chess.js';

export const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export const CLASSES = {
  brilliant: { ko: '브릴리언트', color: '#26c2a3', glyph: '!!' },
  great: { ko: '훌륭한 수', color: '#749bbf', glyph: '!' },
  best: { ko: '최선의 수', color: '#81b64c', glyph: 'star' },
  excellent: { ko: '탁월한 수', color: '#96bc4b', glyph: 'thumb' },
  good: { ko: '좋은 수', color: '#95b776', glyph: 'check' },
  book: { ko: '정석', color: '#d5a47d', glyph: 'book' },
  inaccuracy: { ko: '부정확한 수', color: '#f7c045', glyph: '?!' },
  mistake: { ko: '실수', color: '#ffa459', glyph: '?' },
  miss: { ko: '놓친 기회', color: '#ff7769', glyph: 'x' },
  blunder: { ko: '블런더', color: '#fa412d', glyph: '??' },
};
export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

export function badgeSVG(cls, size = '100%') {
  const c = CLASSES[cls];
  if (!c) return '';
  let g;
  switch (c.glyph) {
    case 'star':
      g = '<path d="M12 4.8l2.1 4.35 4.75.62-3.48 3.28.88 4.7L12 15.45l-4.25 2.3.88-4.7-3.48-3.28 4.75-.62z" fill="#fff"/>';
      break;
    case 'thumb':
      g = '<path d="M6.8 11.2h2.4v6.6H6.8zM10.4 17.8v-6.6l2.6-4.4c.35-.55 1.2-.42 1.38.22.08.3.05.62-.04.92L13.5 10.2h3.55c.85 0 1.48.8 1.28 1.64l-1.12 4.7c-.2.74-.84 1.26-1.6 1.26z" fill="#fff"/>';
      break;
    case 'check':
      g = '<path d="M7 12.4l3.2 3.3 6.8-7" stroke="#fff" stroke-width="2.9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
      break;
    case 'book':
      g = '<path d="M6.2 7.3c2-.65 4.1-.4 5.8.85 1.7-1.25 3.8-1.5 5.8-.85v9.4c-2-.65-4.1-.4-5.8.85-1.7-1.25-3.8-1.5-5.8-.85z" fill="#fff"/><path d="M12 8.15v9.4" stroke="' + c.color + '" stroke-width="1.3"/>';
      break;
    case 'x':
      g = '<path d="M8.1 8.1l7.8 7.8M15.9 8.1l-7.8 7.8" stroke="#fff" stroke-width="2.9" stroke-linecap="round"/>';
      break;
    case '!!':
      g = '<rect x="7.4" y="5.7" width="2.9" height="8.2" rx="1.45" fill="#fff"/><circle cx="8.85" cy="17.1" r="1.6" fill="#fff"/><rect x="13.7" y="5.7" width="2.9" height="8.2" rx="1.45" fill="#fff"/><circle cx="15.15" cy="17.1" r="1.6" fill="#fff"/>';
      break;
    case '!':
      g = '<rect x="10.4" y="5.4" width="3.2" height="8.8" rx="1.6" fill="#fff"/><circle cx="12" cy="17.3" r="1.75" fill="#fff"/>';
      break;
    default: {
      const fs = c.glyph.length > 1 ? 11.2 : 14.5;
      g = `<text x="12" y="12.5" text-anchor="middle" dominant-baseline="central" font-family="Montserrat, Inter, system-ui, sans-serif" font-weight="900" font-size="${fs}" fill="#fff" letter-spacing="-0.7">${c.glyph}</text>`;
    }
  }
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-label="${c.ko}"><circle cx="12" cy="12" r="11.4" fill="rgba(255,255,255,0.92)"/><circle cx="12" cy="12" r="10.3" fill="${c.color}"/>${g}</svg>`;
}

/** Win probability (0-100) for WHITE (lichess model). ev = { cp, mate, winner } */
export function winPctWhite(ev) {
  if (!ev) return 50;
  if (ev.mate !== null && ev.mate !== undefined) {
    if (ev.mate === 0) return ev.winner === 'w' ? 100 : ev.winner === 'b' ? 0 : 50;
    return ev.mate > 0 ? 100 : 0;
  }
  const cp = Math.max(-1000, Math.min(1000, ev.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const winPctFor = (ev, color) => (color === 'w' ? winPctWhite(ev) : 100 - winPctWhite(ev));

/** Per-move accuracy, lichess formula. */
export function moveAccuracy(wpBefore, wpAfter) {
  const diff = Math.max(0, wpBefore - wpAfter);
  const acc = 103.1668 * Math.exp(-0.04354 * diff) - 3.1669;
  return Math.max(0, Math.min(100, acc + 1));
}

export function gameAccuracy(list) {
  if (!list.length) return null;
  // mean of arithmetic and harmonic means (punishes big errors like chess.com does)
  const arith = list.reduce((a, b) => a + b, 0) / list.length;
  const harm = list.length / list.reduce((a, b) => a + 1 / Math.max(b, 5), 0);
  return (arith + harm) / 2;
}

export function evalText(ev) {
  if (!ev) return '0.0';
  if (ev.mate !== null && ev.mate !== undefined) {
    if (ev.mate === 0) return ev.winner === 'w' ? '1-0' : ev.winner === 'b' ? '0-1' : '½';
    return (ev.mate > 0 ? '' : '-') + 'M' + Math.abs(ev.mate);
  }
  const v = (ev.cp ?? 0) / 100;
  return (v > 0 ? '+' : '') + v.toFixed(Math.abs(v) >= 10 ? 0 : 1);
}

export function lineEval(line) {
  return line ? { cp: line.cp, mate: line.mate } : null;
}

/** Material balance from `color`'s point of view. */
export function materialBalance(chess, color) {
  let s = 0;
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p) continue;
      s += (p.color === color ? 1 : -1) * VALUES[p.type];
    }
  }
  return s;
}

export function uciToObj(uci) {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] };
}

export const moveUci = (m) => m.from + m.to + (m.promotion || '');

/**
 * Play a PV from a FEN, returning the sequence of material balances (for `color`)
 * after each ply plus the SAN list.
 */
export function playLine(fen, pv, color, maxPlies = 10) {
  const ch = new Chess(fen);
  const mats = [];
  const sans = [];
  const moves = [];
  for (const uci of pv.slice(0, maxPlies)) {
    let m;
    try {
      m = ch.move(uciToObj(uci));
    } catch {
      break;
    }
    sans.push(m.san);
    moves.push(m);
    mats.push(materialBalance(ch, color));
  }
  return { mats, sans, moves, chess: ch };
}

/** Is `move` (verbose) a piece sacrifice for `color`? */
export function isSacrifice(fenBefore, move, replyPv, color) {
  const ch = new Chess(fenBefore);
  const m0 = materialBalance(ch, color);
  ch.move(move);
  const fenAfter = ch.fen();
  const opp = color === 'w' ? 'b' : 'w';

  // (a) engine line: opponent wins material that is not immediately regained
  const { mats } = playLine(fenAfter, replyPv || [], color, 6);
  if (mats.length >= 1 && mats[0] <= m0 - 2 && (mats.length < 2 || mats[1] <= m0 - 2)) {
    const victim = ch.get(replyPv[0].slice(2, 4));
    return victim ? victim.type : move.piece;
  }

  // (b) a piece is left en prise and the opponent declines (because taking is bad)
  const gained = move.captured ? VALUES[move.captured] : 0;
  const beforeHanging = hangingSquares(new Chess(fenBefore), color);
  const afterHanging = hangingSquares(ch, color);
  const replyTo = replyPv && replyPv[0] ? replyPv[0].slice(2, 4) : null;
  for (const sq of afterHanging) {
    const p = ch.get(sq);
    const isMoved = sq === move.to;
    if (isMoved && VALUES[p.type] - gained < 2) continue;
    if (!isMoved && beforeHanging.has(sq)) continue; // was already hanging
    if (sq === replyTo) continue; // opponent takes it -> handled by (a)
    return p.type;
  }
  return null;
}

/** Squares of `color`'s pieces (minor or better) that can be won by the opponent. */
function hangingSquares(chess, color) {
  const opp = color === 'w' ? 'b' : 'w';
  const out = new Set();
  for (const row of chess.board()) {
    for (const p of row) {
      if (!p || p.color !== color || VALUES[p.type] < 3) continue;
      const atk = chess.attackers(p.square, opp);
      if (!atk.length) continue;
      const cheapest = Math.min(...atk.map((s) => {
        const v = VALUES[chess.get(s).type];
        return v === 0 ? 100 : v;
      }));
      const defended = chess.attackers(p.square, color).length > 0;
      if (cheapest < VALUES[p.type] || !defended) out.add(p.square);
    }
  }
  return out;
}

/**
 * Classify a move.
 * ctx: { color, fenBefore, move, before, after, isBook, prevOpp }
 *  - before: analysis of the position before the move (multipv >= 2)
 *  - after:  analysis of the position after the move
 *  - prevOpp: { loss, wpBefore } of the opponent's previous move (for "Miss")
 */
export function classifyMove(ctx) {
  const { color, fenBefore, move, before, after, isBook, prevOpp, prevMove } = ctx;
  const uci = moveUci(move);
  const lines = before.lines;
  const best = lines[0];
  const wpBest = winPctFor(lineEval(best), color);
  const wpSecond = lines[1] ? winPctFor(lineEval(lines[1]), color) : null;
  const sameLine = lines.find((l) => l.pv[0] === uci);

  let afterEval = after.terminal || lineEval(after.lines[0]);
  let wpAfter = winPctFor(afterEval, color);
  if (sameLine && !after.terminal) {
    // same search as the best move -> apples-to-apples comparison
    wpAfter = winPctFor(lineEval(sameLine), color);
  }
  const isTop = best && best.pv[0] === uci;
  const loss = Math.max(0, wpBest - wpAfter) / 100; // expected points lost

  const res = { loss, wpBefore: wpBest, wpAfter, isTop, bestUci: best?.pv[0], afterEval };

  // checkmate delivered is always the best move
  if (after.terminal && after.terminal.mate === 0 && after.terminal.winner === color) {
    res.cls = 'best';
    return res;
  }

  let cls;
  if (isTop || loss <= 0.003) cls = 'best';
  else if (loss <= 0.02) cls = 'excellent';
  else if (loss <= 0.05) cls = 'good';
  else if (loss <= 0.1) cls = 'inaccuracy';
  else if (loss <= 0.2) cls = 'mistake';
  else cls = 'blunder';

  // a longer mate when a faster one existed is not "best"
  if (cls === 'best' && !isTop && best?.mate && afterEval?.mate && Math.abs(afterEval.mate) > Math.abs(best.mate) + 1) cls = 'excellent';

  if (isBook && loss < 0.05) {
    res.cls = 'book';
    return res;
  }

  // Brilliant: a good sacrifice, not already completely winning, not worse afterwards
  if ((cls === 'best' || cls === 'excellent') && wpAfter >= 50 && wpBest < 97) {
    const sac = isSacrifice(fenBefore, move, after.lines[0]?.pv, color);
    if (sac) {
      res.sacrifice = sac;
      res.cls = 'brilliant';
      return res;
    }
  }

  // Great: the only good move (all alternatives clearly worse) or a critical turning point
  if (cls === 'best' && wpSecond !== null && wpBest - wpSecond >= 10 && wpAfter >= 30) {
    const recapture = prevMove && prevMove.captured && move.captured && prevMove.to === move.to;
    const legalCount = new Chess(fenBefore).moves().length;
    if (!recapture && legalCount > 1) cls = 'great';
  }

  // Miss: failed to punish the opponent's mistake (but didn't ruin your own position)
  if ((cls === 'mistake' || cls === 'blunder') && prevOpp && prevOpp.loss >= 0.1) {
    if (wpAfter >= prevOpp.wpBeforeMine - 5) cls = 'miss';
  }

  res.cls = cls;
  return res;
}
