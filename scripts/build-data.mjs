// Generates src/data/openings.json (EPD -> [eco, name]) from the lichess
// chess-openings TSV files, and src/data/pieces.js (cburnett piece SVGs).
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { Chess } from 'chess.js';

const root = new URL('..', import.meta.url).pathname;
mkdirSync(root + 'src/data', { recursive: true });

const epd = (fen) => fen.split(' ').slice(0, 4).join(' ');
const book = {};
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const lines = readFileSync(`${root}data/${f}.tsv`, 'utf8').trim().split('\n').slice(1);
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t');
    const chess = new Chess();
    const sans = pgn.replace(/\d+\.(\.\.)?/g, ' ').trim().split(/\s+/);
    try {
      for (const san of sans) {
        chess.move(san);
        const k = epd(chess.fen());
        // intermediate positions are book too (keep a name if none known yet)
        if (!book[k]) book[k] = [eco, name, 0];
      }
      // the exact final position gets the precise name
      book[epd(chess.fen())] = [eco, name, 1];
    } catch (e) {
      console.warn('bad line', line, e.message);
    }
  }
}
const out = {};
for (const [k, [eco, name]] of Object.entries(book)) out[k] = [eco, name];
writeFileSync(root + 'src/data/openings.json', JSON.stringify(out));
console.log('openings positions:', Object.keys(out).length);

const cssPath = '/tmp/cg/package/assets/chessground.cburnett.css';
if (existsSync(cssPath)) {
  const css = readFileSync(cssPath, 'utf8');
  const re = /piece\.(\w+)\.(white|black)\s*\{\s*background-image:\s*url\('([^']+)'\)/g;
  const map = {};
  const letter = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
  let m;
  while ((m = re.exec(css))) map[(m[2] === 'white' ? 'w' : 'b') + letter[m[1]]] = m[3];
  writeFileSync(root + 'src/data/pieces.js', 'export const PIECES = ' + JSON.stringify(map, null, 1) + ';\n');
  console.log('pieces:', Object.keys(map).length);
}
