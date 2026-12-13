// Interactive chessboard: click / drag moves, legal-move hints, promotion picker,
// animated pieces, arrows, square marks and move-classification badges.
import { PIECES } from './data/pieces.js';
import { badgeSVG } from './classify.js';

const FILES = 'abcdefgh';

export class Board {
  constructor(el, { onMove, canMove } = {}) {
    this.el = el;
    this.onMove = onMove;
    this.canMove = canMove || (() => false);
    this.orientation = 'w';
    this.pieceEls = new Map(); // square -> element
    this.legal = new Map(); // from -> [{to, promotion}]
    this.selected = null;
    this.userArrows = [];
    this.userMarks = new Set();
    this.arrows = [];
    this.build();
  }

  build() {
    this.el.innerHTML = '';
    this.el.classList.add('board');
    this.sqLayer = div('squares');
    this.squares = {};
    for (let i = 0; i < 64; i++) {
      const s = div('sq');
      this.sqLayer.appendChild(s);
    }
    this.coordLayer = div('coords');
    this.hlLayer = div('highlights');
    this.pieceLayer = div('pieces');
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('viewBox', '0 0 800 800');
    this.svg.classList.add('arrows');
    this.badgeLayer = div('badges');
    this.promoLayer = div('promo hidden');
    this.el.append(this.sqLayer, this.coordLayer, this.hlLayer, this.pieceLayer, this.svg, this.badgeLayer, this.promoLayer);
    this.layoutSquares();

    this.el.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    window.addEventListener('pointercancel', () => this.onPointerCancel());
  }

  layoutSquares() {
    const sqs = this.sqLayer.children;
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const el = sqs[r * 8 + f];
        const sq = this.squareAt(f, r);
        el.className = 'sq ' + (((f + r) % 2 === 0) ? 'light' : 'dark');
        el.dataset.sq = sq;
      }
    }
    // coordinates (chess.com style: inside the edge squares)
    this.coordLayer.innerHTML = '';
    for (let r = 0; r < 8; r++) {
      const sq = this.squareAt(0, r);
      const c = div('coord rank ' + ((r % 2 === 0) ? 'on-light' : 'on-dark'));
      c.textContent = sq[1];
      c.style.top = `${r * 12.5}%`;
      this.coordLayer.appendChild(c);
    }
    for (let f = 0; f < 8; f++) {
      const sq = this.squareAt(f, 7);
      const c = div('coord file ' + (((f + 7) % 2 === 0) ? 'on-light' : 'on-dark'));
      c.textContent = sq[0];
      c.style.left = `${f * 12.5}%`;
      this.coordLayer.appendChild(c);
    }
  }

  // file/row index (screen space) -> square name
  squareAt(f, r) {
    return this.orientation === 'w' ? FILES[f] + (8 - r) : FILES[7 - f] + (r + 1);
  }

  xy(sq) {
    const f = FILES.indexOf(sq[0]);
    const rank = parseInt(sq[1], 10);
    return this.orientation === 'w' ? [f, 8 - rank] : [7 - f, rank - 1];
  }

  setOrientation(color) {
    if (this.orientation === color) return;
    this.orientation = color;
    this.layoutSquares();
    for (const [sq, el] of this.pieceEls) this.placeEl(el, sq, false);
    this.redrawOverlays();
  }

  placeEl(el, sq, animate = true) {
    const [x, y] = this.xy(sq);
    el.classList.toggle('anim', animate);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  /** Render a position. pieces: map sq -> code like 'wP' */
  setPosition(board, { animate = true } = {}) {
    const next = new Map();
    for (const row of board) for (const p of row) if (p) next.set(p.square, p.color + p.type);

    const old = new Map(this.pieceEls);
    const result = new Map();
    // 1. unchanged squares
    for (const [sq, code] of next) {
      const el = old.get(sq);
      if (el && el.dataset.code === code) {
        result.set(sq, el);
        old.delete(sq);
        next.delete(sq);
      }
    }
    // 2. moved pieces (nearest same-code element)
    for (const [sq, code] of [...next]) {
      let best = null;
      let bestD = 99;
      const [x, y] = this.xy(sq);
      for (const [osq, el] of old) {
        if (el.dataset.code !== code) continue;
        const [ox, oy] = this.xy(osq);
        const d = Math.abs(ox - x) + Math.abs(oy - y);
        if (d < bestD) { bestD = d; best = osq; }
      }
      if (best) {
        const el = old.get(best);
        old.delete(best);
        next.delete(sq);
        this.placeEl(el, sq, animate);
        result.set(sq, el);
      }
    }
    // 3. removed pieces
    for (const [, el] of old) {
      el.classList.add('fade');
      setTimeout(() => el.remove(), animate ? 160 : 0);
    }
    // 4. new pieces
    for (const [sq, code] of next) {
      const el = div('piece');
      el.dataset.code = code;
      el.style.backgroundImage = `url("${PIECES[code[0] + code[1]]}")`;
      this.placeEl(el, sq, false);
      this.pieceLayer.appendChild(el);
      result.set(sq, el);
    }
    this.pieceEls = result;
  }

  setLegalMoves(moves) {
    this.legal = new Map();
    for (const m of moves) {
      if (!this.legal.has(m.from)) this.legal.set(m.from, []);
      this.legal.get(m.from).push(m);
    }
  }

  // ---- highlights -------------------------------------------------------
  setHighlights({ lastMove = null, check = null, hint = null } = {}) {
    this.hl = { lastMove, check, hint };
    this.redrawHighlights();
  }

  redrawHighlights() {
    const { lastMove, check, hint } = this.hl || {};
    this.hlLayer.innerHTML = '';
    const add = (sq, cls) => {
      const h = div('hl ' + cls);
      const [x, y] = this.xy(sq);
      h.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
      this.hlLayer.appendChild(h);
      return h;
    };
    if (lastMove) { add(lastMove.from, 'last'); add(lastMove.to, 'last'); }
    for (const sq of this.userMarks) add(sq, 'mark');
    if (hint) add(hint, 'hint');
    if (check) add(check, 'check');
    if (this.selected) {
      add(this.selected, 'selected');
      const targets = this.legal.get(this.selected) || [];
      const seen = new Set();
      for (const m of targets) {
        if (seen.has(m.to)) continue;
        seen.add(m.to);
        add(m.to, this.pieceEls.has(m.to) || m.flags?.includes('e') ? 'capture-dot' : 'move-dot');
      }
    }
  }

  // ---- badges -----------------------------------------------------------
  setBadge(sq, cls) {
    this.badge = sq && cls ? { sq, cls } : null;
    this.redrawBadge();
  }

  redrawBadge() {
    this.badgeLayer.innerHTML = '';
    if (!this.badge) return;
    const b = div('badge pop');
    const [x, y] = this.xy(this.badge.sq);
    b.style.left = `${(x + 1) * 12.5}%`;
    b.style.top = `${y * 12.5}%`;
    b.innerHTML = badgeSVG(this.badge.cls);
    this.badgeLayer.appendChild(b);
  }

  // ---- arrows -----------------------------------------------------------
  setArrows(arrows) {
    this.arrows = arrows || [];
    this.drawArrows();
  }

  clearUserDrawings() {
    this.userArrows = [];
    this.userMarks.clear();
    this.drawArrows();
    this.redrawHighlights();
  }

  redrawOverlays() {
    this.redrawHighlights();
    this.redrawBadge();
    this.drawArrows();
  }

  drawArrows() {
    const all = [...this.arrows, ...this.userArrows.map((a) => ({ ...a, color: 'user' }))];
    const colors = {
      best: 'rgba(129, 182, 76, 0.85)',
      hint: 'rgba(255, 170, 0, 0.85)',
      threat: 'rgba(235, 64, 52, 0.8)',
      user: 'rgba(255, 170, 0, 0.8)',
      played: 'rgba(250, 65, 45, 0.75)',
    };
    let html = '';
    for (const a of all) {
      const col = colors[a.color] || a.color;
      html += arrowPath(this.xy(a.from), this.xy(a.to), col, a.knight);
    }
    this.svg.innerHTML = html;
  }

  // ---- interaction ------------------------------------------------------
  sqFromEvent(e) {
    const r = this.el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * 8);
    const y = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.squareAt(x, y);
  }

  onPointerDown(e) {
    if (this.promoPending) return;
    const sq = this.sqFromEvent(e);
    if (!sq) return;
    if (e.button === 2) {
      this.rightStart = sq;
      return;
    }
    if (e.button !== 0) return;
    if (this.userArrows.length || this.userMarks.size) this.clearUserDrawings();

    const movable = this.canMove();
    if (this.selected && movable) {
      const targets = (this.legal.get(this.selected) || []).filter((m) => m.to === sq);
      if (targets.length) {
        this.tryMove(this.selected, sq, targets);
        return;
      }
    }
    if (movable && this.legal.has(sq)) {
      const wasSelected = this.selected === sq;
      this.selected = sq;
      this.redrawHighlights();
      const el = this.pieceEls.get(sq);
      if (el) {
        this.drag = { from: sq, el, startX: e.clientX, startY: e.clientY, moved: false, wasSelected };
        e.preventDefault();
      }
    } else {
      this.selected = null;
      this.redrawHighlights();
    }
  }

  onPointerMove(e) {
    if (!this.drag) return;
    const d = this.drag;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
    d.moved = true;
    const r = this.el.getBoundingClientRect();
    const size = r.width / 8;
    d.el.classList.remove('anim');
    d.el.classList.add('dragging');
    const px = ((e.clientX - r.left - size / 2) / size) * 100;
    const py = ((e.clientY - r.top - size / 2) / size) * 100;
    d.el.style.transform = `translate(${px}%, ${py}%)`;
    const over = this.sqFromEvent(e);
    if (over !== d.over) {
      d.over = over;
      this.el.querySelector('.hl.drag-over')?.remove();
      if (over) {
        const h = div('hl drag-over');
        const [x, y] = this.xy(over);
        h.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
        this.hlLayer.appendChild(h);
      }
    }
  }

  onPointerUp(e) {
    if (e.button === 2 && this.rightStart) {
      const sq = this.sqFromEvent(e);
      const from = this.rightStart;
      this.rightStart = null;
      if (!sq) return;
      if (sq === from) {
        this.userMarks.has(sq) ? this.userMarks.delete(sq) : this.userMarks.add(sq);
        this.redrawHighlights();
      } else {
        const i = this.userArrows.findIndex((a) => a.from === from && a.to === sq);
        if (i >= 0) this.userArrows.splice(i, 1);
        else this.userArrows.push({ from, to: sq, knight: isKnightJump(from, sq) });
        this.drawArrows();
      }
      return;
    }
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    this.el.querySelector('.hl.drag-over')?.remove();
    d.el.classList.remove('dragging');
    const sq = this.sqFromEvent(e);
    if (d.moved) {
      const targets = (this.legal.get(d.from) || []).filter((m) => m.to === sq);
      if (sq && targets.length && this.canMove()) {
        this.tryMove(d.from, sq, targets, true);
      } else {
        this.placeEl(d.el, d.from, false);
        if (sq !== d.from) this.selected = null;
        this.redrawHighlights();
      }
    } else if (d.wasSelected) {
      this.selected = null;
      this.redrawHighlights();
    }
  }

  onPointerCancel() {
    this.rightStart = null;
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    this.el.querySelector('.hl.drag-over')?.remove();
    d.el.classList.remove('dragging');
    this.placeEl(d.el, d.from, false);
    this.redrawHighlights();
  }

  tryMove(from, to, targets, dropped = false) {
    this.selected = null;
    if (targets.some((m) => m.promotion)) {
      const el = this.pieceEls.get(from);
      if (el && dropped) this.placeEl(el, to, false);
      this.showPromotion(from, to);
      return;
    }
    this.redrawHighlights();
    this.onMove?.({ from, to }, { dropped });
  }

  showPromotion(from, to) {
    const color = this.pieceEls.get(from)?.dataset.code[0] || 'w';
    this.promoPending = true;
    const [x, y] = this.xy(to);
    const down = y === 0;
    this.promoLayer.innerHTML = '';
    this.promoLayer.classList.remove('hidden');
    const box = div('promo-box');
    box.style.left = `${x * 12.5}%`;
    box.style.top = down ? '0' : '50%';
    box.classList.toggle('up', !down);
    const opts = ['q', 'n', 'r', 'b'];
    if (!down) opts.reverse();
    for (const p of opts) {
      const b = document.createElement('button');
      b.className = 'promo-piece';
      b.style.backgroundImage = `url("${PIECES[color + p]}")`;
      b.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        this.hidePromotion();
        this.onMove?.({ from, to, promotion: p }, { dropped: true });
      });
      box.appendChild(b);
    }
    const cancel = document.createElement('button');
    cancel.className = 'promo-cancel';
    cancel.textContent = '✕';
    cancel.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      this.hidePromotion();
      const el = this.pieceEls.get(from);
      if (el) this.placeEl(el, from, false);
    });
    down ? box.appendChild(cancel) : box.prepend(cancel);
    this.promoLayer.appendChild(box);
    this.promoLayer.onpointerdown = (ev) => {
      if (ev.target === this.promoLayer) cancel.dispatchEvent(new PointerEvent('pointerdown'));
    };
  }

  hidePromotion() {
    this.promoPending = false;
    this.promoLayer.classList.add('hidden');
    this.promoLayer.innerHTML = '';
  }

  deselect() {
    this.selected = null;
    this.redrawHighlights();
  }
}

function div(cls) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}

export function isKnightJump(from, to) {
  const df = Math.abs(FILES.indexOf(from[0]) - FILES.indexOf(to[0]));
  const dr = Math.abs(parseInt(from[1], 10) - parseInt(to[1], 10));
  return (df === 1 && dr === 2) || (df === 2 && dr === 1);
}

// Arrow in 800x800 viewBox (100 per square). Knight moves are drawn as an "L".
function arrowPath([fx, fy], [tx, ty], color, knight) {
  const c = (v) => v * 100 + 50;
  const W = 16; // shaft width
  const H = 38; // head width
  const L = 34; // head length
  let pts;
  const shape = (x1, y1, x2, y2, startInset) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const px = -uy;
    const py = ux;
    const sx = x1 + ux * startInset;
    const sy = y1 + uy * startInset;
    const bx = x2 - ux * L;
    const by = y2 - uy * L;
    return { sx, sy, bx, by, px, py, ux, uy };
  };
  if (knight) {
    // first leg along the longer axis
    const dx = tx - fx;
    const dy = ty - fy;
    const corner = Math.abs(dx) > Math.abs(dy) ? [tx, fy] : [fx, ty];
    const a = shape(c(fx), c(fy), c(corner[0]), c(corner[1]), 28);
    const b = shape(c(corner[0]), c(corner[1]), c(tx), c(ty), 0);
    const head = `${b.bx + b.px * (H / 2)},${b.by + b.py * (H / 2)} ${c(tx)},${c(ty)} ${b.bx - b.px * (H / 2)},${b.by - b.py * (H / 2)}`;
    return `<g opacity="1"><path d="M${a.sx},${a.sy} L${c(corner[0])},${c(corner[1])} L${b.bx},${b.by}" fill="none" stroke="${color}" stroke-width="${W}" stroke-linejoin="miter" stroke-linecap="butt"/><polygon points="${head}" fill="${color}"/></g>`;
  }
  const s = shape(c(fx), c(fy), c(tx), c(ty), 28);
  const w = W / 2;
  const h = H / 2;
  pts = [
    [s.sx + s.px * w, s.sy + s.py * w],
    [s.bx + s.px * w, s.by + s.py * w],
    [s.bx + s.px * h, s.by + s.py * h],
    [c(tx), c(ty)],
    [s.bx - s.px * h, s.by - s.py * h],
    [s.bx - s.px * w, s.by - s.py * w],
    [s.sx - s.px * w, s.sy - s.py * w],
  ];
  return `<polygon points="${pts.map((p) => p.join(',')).join(' ')}" fill="${color}"/>`;
}
