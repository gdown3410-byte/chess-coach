// Natural-language (Korean) coaching: explains the user's moves, the coach's own
// moves and hints, using the engine lines + concrete board facts.
import { Chess } from 'chess.js';
import { VALUES, materialBalance, playLine, uciToObj, evalText, CLASSES } from './classify.js';

export const PIECE_KO = { p: '폰', n: '나이트', b: '비숍', r: '룩', q: '퀸', k: '킹' };

// ---- Korean particles ------------------------------------------------------
const DIGIT_FINAL = { 0: 'ㅇ', 1: 'ㄹ', 2: '', 3: 'ㅁ', 4: '', 5: '', 6: 'ㄱ', 7: 'ㄹ', 8: 'ㄹ', 9: '' };
const LATIN_FINAL = { l: 'ㄹ', m: 'ㅁ', n: 'ㄴ', r: 'ㄹ' };
function finalOf(word) {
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
export function josa(word, pair) {
  const f = finalOf(word);
  const has = f !== '';
  switch (pair) {
    case '을': return word + (has ? '을' : '를');
    case '이': return word + (has ? '이' : '가');
    case '은': return word + (has ? '은' : '는');
    case '와': return word + (has ? '과' : '와');
    case '으로': return word + (has && f !== 'ㄹ' ? '으로' : '로');
    case '이었': return word + (has ? '이었어요' : '였어요');
    case '이에요': return word + (has ? '이에요!' : '예요!');
    default: return word;
  }
}

export function listKo(names) {
  if (names.length <= 1) return names[0] || '';
  return names.slice(0, -1).map((n) => josa(n, '와')).join(' ') + ' ' + names[names.length - 1];
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const opp = (c) => (c === 'w' ? 'b' : 'w');

export function sanOf(fen, uci) {
  try {
    return new Chess(fen).move(uciToObj(uci)).san;
  } catch {
    return uci;
  }
}

export function lineSan(fen, pv, n = 6) {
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
  return out;
}

function mateFor(ev, color) {
  if (!ev || ev.mate === null || ev.mate === undefined || ev.mate === 0) return 0;
  const n = ev.mate;
  return color === 'w' ? n : -n; // positive: `color` mates in n
}

// ---- move features (why a move is good) -----------------------------------
function describeGoodMove(fenBefore, move, color, after, ply, line) {
  const reasons = [];
  const ch = new Chess(fenBefore);
  ch.move(move);
  const mt = mateFor(after?.terminal || (after?.lines?.[0] && { mate: after.lines[0].mate }), color);
  if (ch.isCheckmate()) return '체크메이트! 정말 멋진 마무리예요. 🎉';
  if (mt > 0) reasons.push(mt === 1 ? '다음 수에 체크메이트가 가능해요!' : `${mt}수 안에 강제 체크메이트가 보여요!`);
  if (move.flags.includes('k') || move.flags.includes('q')) reasons.push('캐슬링으로 킹을 안전하게 하고 룩을 연결했어요.');
  if (move.promotion) reasons.push(`폰이 ${josa(PIECE_KO[move.promotion], '으로')} 승진했어요!`);
  if (move.captured && line) {
    const m0 = materialBalance(new Chess(fenBefore), color);
    const gain = settled(line, m0) - m0;
    if (gain >= 1) reasons.push(`${josa(PIECE_KO[move.captured], '을')} 잡아 기물 이득을 봤어요.`);
    else reasons.push(`${josa(PIECE_KO[move.captured], '을')} 잡으며 교환을 진행해요.`);
  }
  if (ch.inCheck() && !reasons.length) reasons.push('체크로 상대 킹을 압박해요.');
  const threats = threatenedBy(ch, move.to, opp(color)).filter((p) => p.type !== 'k');
  const bigThreats = threats.filter((p) => VALUES[p.type] >= 3);
  if (bigThreats.length >= 2 && !move.captured) {
    reasons.push(`포크! ${josa(listKo(bigThreats.map((p) => PIECE_KO[p.type])), '을')} 동시에 공격해요.`);
  } else if (threats.length === 1 && !reasons.length) {
    reasons.push(`${threats[0].square}의 ${josa(PIECE_KO[threats[0].type], '을')} 공격하고 있어요.`);
  }
  if (!reasons.length && ply < 20) {
    const backRank = color === 'w' ? '1' : '8';
    if ((move.piece === 'n' || move.piece === 'b') && move.from[1] === backRank) reasons.push(`${josa(PIECE_KO[move.piece], '을')} 전개해서 중앙을 노려요.`);
    else if (move.piece === 'p' && ['d4', 'e4', 'd5', 'e5', 'c4', 'c5'].includes(move.to)) reasons.push('중앙 폰으로 공간을 확보했어요.');
  }
  if (!reasons.length) {
    reasons.push(pick(['위치를 잘 개선했어요.', '견고하게 잘 두고 있어요.', '계획에 맞는 좋은 선택이에요.']));
  }
  return reasons.slice(0, 2).join(' ');
}

// ---- explaining a bad move -------------------------------------------------
function explainBadMove(fenBefore, move, color, before, after, bestSan) {
  const best = before.lines[0];
  const fenAfter = new Chess(fenBefore);
  fenAfter.move(move);
  const replyPv = after.lines[0]?.pv || [];
  const replySan = replyPv[0] ? sanOf(fenAfter.fen(), replyPv[0]) : null;
  const afterEval = after.lines[0] ? { cp: after.lines[0].cp, mate: after.lines[0].mate } : null;

  // 1. allows mate
  const mAfter = mateFor(afterEval, color);
  const mBest = mateFor(best && { mate: best.mate }, color);
  if (mAfter < 0 && mBest >= 0) {
    const n = -mAfter;
    if (n === 1) return `상대가 ${josa(replySan, '으로')} 바로 체크메이트할 수 있어요!`;
    return `이 수는 상대에게 ${n}수 강제 메이트를 허용해요. (${lineSan(fenAfter.fen(), replyPv, Math.min(n * 2 - 1, 7))})`;
  }
  // 2. missed mate
  if (mBest > 0 && mAfter <= 0) {
    return mBest === 1
      ? `${josa(bestSan, '으로')} 바로 체크메이트할 수 있었어요!`
      : `${mBest}수 메이트를 놓쳤어요! ${josa(bestSan, '으로')} 시작하는 공격이 있었어요.`;
  }

  // 3. material
  const start = materialBalance(new Chess(fenBefore), color);
  const lineP = playLine(fenBefore, [move.from + move.to + (move.promotion || ''), ...replyPv], color, 9);
  const lineB = playLine(fenBefore, best?.pv || [], color, 9);
  const matP = settled(lineP, start);
  const matB = settled(lineB, start);
  if (matB - matP >= 2) {
    const lost = diffPieces(capturedBy(lineP, opp(color)), capturedBy(lineB, opp(color)));
    const missed = diffPieces(capturedBy(lineB, color), capturedBy(lineP, color));
    const reply = lineP.moves[1];
    if (lost.length && (matP - start) <= -2) {
      const piece = PIECE_KO[lost[0]];
      if (reply && reply.captured === lost[0]) {
        if (reply.to === move.to) {
          const defended = fenAfter.attackers(move.to, color).length > 0;
          return defended
            ? `상대가 ${josa(replySan, '으로')} ${josa(piece, '을')} 잡을 수 있어요. 더 값싼 기물에게 공격받고 있어서 교환하면 손해예요.`
            : `${josa(piece, '이')} 보호받지 못하고 있어요. 상대가 ${josa(replySan, '으로')} 공짜로 잡을 수 있어요.`;
        }
        return `이 수 이후 상대가 ${josa(replySan, '으로')} 당신의 ${josa(piece, '을')} 잡을 수 있어요.`;
      }
      if (reply) {
        const afterReply = new Chess(fenAfter.fen());
        try { afterReply.move(uciToObj(replyPv[0])); } catch { /* ignore */ }
        const forks = threatenedBy(afterReply, reply.to, color).filter((p) => p.type === 'k' || VALUES[p.type] >= 3);
        if (forks.length >= 2) {
          return `상대의 ${josa(replySan, '은')} ${josa(listKo(forks.map((p) => PIECE_KO[p.type])), '을')} 동시에 노리는 포크예요. 결국 ${josa(piece, '을')} 잃게 돼요.`;
        }
        return `상대가 ${josa(replySan, '으로')} 응수하면 결국 ${josa(piece, '을')} 잃게 돼요.`;
      }
    }
    if (missed.length) {
      return `${josa(bestSan, '으로')} 상대의 ${josa(PIECE_KO[missed[0]], '을')} 얻을 수 있었어요.`;
    }
  }
  // 4. positional (evaluations shown from the mover's point of view)
  const pov = (ev) => (ev && color === 'b' ? { ...ev, cp: ev.cp === null || ev.cp === undefined ? ev.cp : -ev.cp, mate: ev.mate ? -ev.mate : ev.mate } : ev);
  const bestEval = best ? evalText(pov({ cp: best.cp, mate: best.mate })) : '';
  const afterTxt = evalText(pov(afterEval));
  if (after.terminal && after.terminal.cp === 0) return '이 수로 무승부가 되어 버렸어요.';
  if (replySan) return `상대가 ${josa(replySan, '으로')} 좋은 응수를 할 수 있어요. 내 기준 평가가 ${bestEval}에서 ${josa(afterTxt, '으로')} 바뀌었어요.`;
  return `내 기준 평가가 ${bestEval}에서 ${josa(afterTxt, '으로')} 바뀌었어요.`;
}

const withBest = (expl, bestSan, tail) => (bestSan && expl.includes(bestSan) ? expl : `${expl} ${tail}`);

/** Main coach feedback for a user's move. */
export function explainUserMove({ cls, color, fenBefore, move, before, after, opening, ply, sacrifice }) {
  const best = before.lines[0];
  const bestSan = best ? sanOf(fenBefore, best.pv[0]) : null;
  const line = playLine(fenBefore, [move.from + move.to + (move.promotion || ''), ...(after.lines[0]?.pv || [])], color, 8);
  const label = CLASSES[cls].ko;
  let text;
  let showBest = false;
  switch (cls) {
    case 'book':
      text = opening ? `${opening} — 정석대로 잘 두고 있어요.` : '오프닝 이론에 있는 정석 수예요.';
      break;
    case 'brilliant': {
      const ch = new Chess(fenBefore);
      ch.move(move);
      const sp = PIECE_KO[sacrifice || move.piece];
      text = `${sp} 희생이 정말 멋져요! ${josa(sp, '을')} 내주더라도 그 대가로 더 큰 것을 얻게 돼요.`;
      if (ch.isCheckmate()) text = '체크메이트로 끝내는 멋진 희생이에요! 🎉';
      break;
    }
    case 'great':
      text = `찾기 어려운 수예요! 이 자리에서 유일하게 좋은 수였어요. ${describeGoodMove(fenBefore, move, color, after, ply, line)}`;
      break;
    case 'best':
      text = `${pick(['최선의 수예요!', '완벽해요!', '엔진도 이 수를 골랐어요!'])} ${describeGoodMove(fenBefore, move, color, after, ply, line)}`;
      break;
    case 'excellent':
      text = `${pick(['탁월한 수예요.', '아주 좋아요.'])} ${describeGoodMove(fenBefore, move, color, after, ply, line)}`;
      break;
    case 'good':
      text = `좋은 수예요. ${describeGoodMove(fenBefore, move, color, after, ply, line)} 다만 ${josa(bestSan, '이')} 조금 더 정확했어요.`;
      showBest = true;
      break;
    case 'inaccuracy':
      text = `조금 부정확해요. ${withBest(explainBadMove(fenBefore, move, color, before, after, bestSan), bestSan, `${josa(bestSan, '이')} 더 좋았어요.`)}`;
      showBest = true;
      break;
    case 'mistake':
      text = `실수예요. ${withBest(explainBadMove(fenBefore, move, color, before, after, bestSan), bestSan, `더 좋은 수는 ${josa(bestSan, '이었')}`)}`;
      showBest = true;
      break;
    case 'miss':
      text = `기회를 놓쳤어요! 상대의 실수를 응징할 수 있었는데요. ${explainBadMove(fenBefore, move, color, before, after, bestSan)}`;
      showBest = true;
      break;
    case 'blunder':
      text = `앗, 블런더예요! ${withBest(explainBadMove(fenBefore, move, color, before, after, bestSan), bestSan, `더 좋은 수는 ${josa(bestSan, '이었')}`)}`;
      showBest = true;
      break;
    default:
      text = '';
  }
  return {
    label,
    text: text.replace(/\s+/g, ' ').trim(),
    showBest,
    bestSan,
    bestLine: best ? lineSan(fenBefore, best.pv, 6) : '',
  };
}

/** Coach comments on its own move. */
export function explainCoachMove({ fenBefore, move, coachColor, opening, isBook, coachLoss }) {
  const ch = new Chess(fenBefore);
  ch.move(move);
  const user = opp(coachColor);
  if (ch.isCheckmate()) return '체크메이트! 좋은 게임이었어요. 다음엔 더 잘할 수 있을 거예요.';
  if (coachLoss >= 0.15) return pick(['음... 제가 방금 실수한 것 같아요. 기회를 찾아보세요! 👀', '앗, 제 수가 좋지 않았네요. 응징할 방법을 찾아보세요!']);
  if (isBook && opening) return `저는 ${josa(move.san, '으로')} 둘게요. ${opening} 오프닝이에요.`;
  const threats = threatenedBy(ch, move.to, user).filter((p) => p.type !== 'k');
  const bigThreats = threats.filter((p) => VALUES[p.type] >= 3);
  if (ch.inCheck()) return `${move.san} 체크! 킹을 지키세요.`;
  if (move.flags.includes('k') || move.flags.includes('q')) return '저는 캐슬링으로 킹을 안전하게 할게요.';
  if (bigThreats.length >= 2) return `${josa(move.san, '은')} 포크예요! 당신의 ${josa(listKo(bigThreats.map((p) => PIECE_KO[p.type])), '을')} 동시에 노리고 있어요.`;
  if (threats.length === 1) return `${josa(move.san, '으로')} 당신의 ${threats[0].square} ${josa(PIECE_KO[threats[0].type], '을')} 노리고 있어요. 어떻게 대응할까요?`;
  if (move.captured) return `${josa(move.san, '으로')} ${josa(PIECE_KO[move.captured], '을')} 잡을게요.`;
  return pick([`저는 ${josa(move.san, '을')} 둘게요. 당신 차례예요!`, `${move.san}. 이제 당신 차례예요.`, `${josa(move.san, '으로')} 응수할게요. 잘 생각해 보세요.`]);
}

/** Two-step hint (piece first, then the move). */
export function hintText(fen, best, level, ply = 99) {
  const ch = new Chess(fen);
  const m = ch.move(uciToObj(best.pv[0]));
  if (level === 1) return `${m.from}의 ${josa(PIECE_KO[m.piece], '을')} 움직여 보세요. 🤔`;
  const color = fen.split(' ')[1];
  const line = playLine(fen, best.pv, color, 8);
  const reason = describeGoodMove(fen, m, color, { lines: [{ mate: best.mate }] }, ply, line);
  return `${josa(m.san, '을')} 두어 보세요. ${reason}`;
}

export function gameOverText(result, userColor) {
  if (result.winner === userColor) return '축하해요, 승리했어요! 🎉 게임 리뷰에서 내 수들을 확인해 보세요.';
  if (result.winner) return '이번엔 제가 이겼네요. 리뷰를 보면서 실수했던 부분을 함께 확인해 봐요.';
  return `무승부예요 (${result.reason}). 좋은 승부였어요!`;
}
