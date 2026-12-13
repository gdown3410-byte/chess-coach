// Node harness: runs real Stockfish analyses through the classifier + coach text.
import { spawn } from 'node:child_process';
import { Chess } from 'chess.js';
import { classifyMove, moveUci } from '../src/classify.js';
import { explainUserMove } from '../src/coach.js';
import { readFileSync } from 'node:fs';

const OPENINGS = JSON.parse(readFileSync(new URL('../src/data/openings.json', import.meta.url)));
const epd = (f) => f.split(' ').slice(0, 4).join(' ');

const sf = spawn(process.execPath, [new URL('../public/engine/stockfish-19-lite-single.js', import.meta.url).pathname]);
let buf = '';
const listeners = new Set();
sf.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    for (const l of [...listeners]) l(line);
  }
});
const send = (c) => sf.stdin.write(c + '\n');
const waitFor = (p) => new Promise((r) => { const f = (l) => { if (p(l)) { listeners.delete(f); r(l); } }; listeners.add(f); });

async function analyze(fen, depth = 16, multipv = 3) {
  const ch = new Chess(fen);
  if (ch.isCheckmate()) return { terminal: { mate: 0, cp: null, winner: ch.turn() === 'w' ? 'b' : 'w' }, lines: [] };
  if (ch.isGameOver()) return { terminal: { cp: 0, mate: null }, lines: [] };
  send(`setoption name MultiPV value ${multipv}`);
  send(`position fen ${fen}`);
  send('isready');
  await waitFor((l) => l === 'readyok');
  const wtm = fen.split(' ')[1] === 'w';
  const lines = [];
  const on = (line) => {
    if (!line.startsWith('info ') || !line.includes(' pv ') || line.includes('bound')) return;
    const t = line.split(' ');
    const g = (k) => t[t.indexOf(k) + 1];
    const si = t.indexOf('score');
    let v = parseInt(t[si + 2], 10);
    if (!wtm) v = -v;
    lines[(parseInt(g('multipv'), 10) || 1) - 1] = { cp: t[si + 1] === 'cp' ? v : null, mate: t[si + 1] === 'mate' ? v : null, pv: t.slice(t.indexOf('pv') + 1), depth: +g('depth') };
  };
  listeners.add(on);
  send(`go depth ${depth}`);
  await waitFor((l) => l.startsWith('bestmove'));
  listeners.delete(on);
  return { lines: lines.filter(Boolean) };
}

async function test(name, sanMoves, expect) {
  const ch = new Chess();
  const moves = sanMoves.split(' ');
  const last = moves.pop();
  for (const m of moves) ch.move(m);
  const prevMove = ch.history({ verbose: true }).slice(-1)[0];
  const fenBefore = ch.fen();
  const color = ch.turn();
  const move = ch.move(last);
  const [before, after] = [await analyze(fenBefore), await analyze(ch.fen())];
  const res = classifyMove({ color, fenBefore, move, before, after, isBook: !!OPENINGS[epd(ch.fen())], prevMove });
  const fb = explainUserMove({ cls: res.cls, color, fenBefore, move, before, after, opening: OPENINGS[epd(ch.fen())]?.[1], ply: moves.length + 1, sacrifice: res.sacrifice });
  const ok = expect.includes(res.cls);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${move.san} -> ${res.cls} (loss ${(res.loss * 100).toFixed(1)}%, wp ${res.wpBefore.toFixed(0)}→${res.wpAfter.toFixed(0)}) expected ${expect.join('/')}`);
  console.log(`     ${fb.text}${fb.showBest ? '  [best: ' + fb.bestSan + ' | ' + fb.bestLine + ']' : ''}`);
  return ok;
}

send('uci');
await waitFor((l) => l === 'uciok');
const results = [];
results.push(await test('Book move', 'e4 e5 Nf3', ['book']));
results.push(await test('Allow mate in 1', 'e4 e5 Qh5 Nc6 Bc4 Nf6', ['blunder']));
results.push(await test('Deliver mate', 'e4 e5 Qh5 Nc6 Bc4 Nf6 Qxf7#', ['best']));
results.push(await test('Hang the queen', 'e4 e5 Nf3 Nc6 Bc4 Nf6 Qe2 d5 exd5 Nxd5 Qe4', ['blunder', 'mistake']));
results.push(await test('Blackburne trap Nxf7', 'e4 e5 Nf3 Nc6 Bc4 Nd4 Nxe5 Qg5 Nxf7', ['blunder']));
results.push(await test('Legal sacrifice', 'e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5', ['brilliant', 'best', 'great']));
results.push(await test('Missed free queen', 'e4 e5 Nf3 Qh4 d3', ['mistake', 'blunder', 'miss']));
results.push(await test('Only recapture', 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nxd4 Qxd4', ['best', 'book', 'great']));
results.push(await test('Scholar fork defense', 'e4 e5 Qh5 Nc6 Bc4 g6', ['best', 'great', 'excellent', 'good', 'book']));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
send('quit');
process.exit(0);
