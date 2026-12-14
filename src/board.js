// Interactive chessboard: click / drag moves, legal-move hints, promotion picker,
// Chess.com-style animated pieces, mobile touch lift & target crosshair, arrows,
// square marks and move-classification badges.
import { PIECES } from './data/pieces.js';
import { badgeSVG } from './classify.js';

const FILES = 'abcdefgh';
const SLIDE_MS = 125;
const SLIDE_EASE = 'cubic-bezier(0.2, 0.85, 0.25, 1)';

export class Board {
  constructor(el, { onMove, canMove, onIllegalMove } = {}) {
    this.el = el;
    this.onMove = onMove;
    this.canMove = canMove || (() => false);
    this.onIllegalMove = onIllegalMove || null;
    this.orientation = 'w';
    this.pieceEls = new Map(); // square -> element
    this.legal = new Map(); // from -> [{to, promotion}]
    this.selected = null;
    this.userArrows = [];
    this.userMarks = new Set();
    this.arrows = [];
    this.lastDropped = null;
    this.build();
  }

  build() {
    this.el.innerHTML = '';
    this.el.classList.add('board');
    this.el.style.touchAction = 'none';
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
    window.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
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

  placeEl(el, sq, animate = true, durationMs = SLIDE_MS) {
    const [x, y] = this.xy(sq);
    const targetTransform = `translate(${x * 100}%, ${y * 100}%)`;

    if (el._slideTimer) {
      clearTimeout(el._slideTimer);
      el._slideTimer = null;
    }

    if (animate) {
      el.classList.add('anim');
      // Elevate sliding piece above stationary blockers so knights & castling rooks glide over pieces
      el.style.zIndex = '8';
      el.style.transition = `transform ${durationMs}ms ${SLIDE_EASE}`;
      el.style.transform = targetTransform;
      el._slideTimer = setTimeout(() => {
        el._slideTimer = null;
        el.classList.remove('anim');
        if (!el.classList.contains('dragging')) {
          el.style.zIndex = '';
          el.style.transition = '';
        }
      }, durationMs + 12);
    } else {
      el.classList.remove('anim');
      el.style.zIndex = '';
      el.style.transition = 'none';
      el.style.transform = targetTransform;
      // Commit immediate snap so subsequent animated slides start cleanly from this square
      void el.offsetWidth;
      el.style.transition = '';
    }
  }

  /** Render a position. Accepts optional `{ animate = true, dropped = false }`. */
  setPosition(board, { animate = true, dropped = false } = {}) {
    const next = new Map();
    for (const row of board) for (const p of row) if (p) next.set(p.square, p.color + p.type);

    const recentDrop = this.lastDropped && (performance.now() - this.lastDropped.at < 350)
      ? this.lastDropped
      : null;
    this.lastDropped = null;

    const old = new Map(this.pieceEls);
    const result = new Map();
    const movedEntries = [];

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
        const wasHandDropped = dropped || Boolean(recentDrop && recentDrop.to === sq && recentDrop.from === best);
        const pieceAnim = Boolean(animate && !wasHandDropped);
        this.placeEl(el, sq, pieceAnim);
        result.set(sq, el);
        movedEntries.push({ sq, el, pieceAnim });
      }
    }
    // 3. removed pieces (crisp ~90ms scale+fade capture exit rather than lingering 160ms)
    const removedCount = old.size;
    for (const [osq, el] of old) {
      if (el._slideTimer) {
        clearTimeout(el._slideTimer);
        el._slideTimer = null;
      }
      if (animate) {
        const [ox, oy] = this.xy(osq);
        el.classList.remove('anim');
        el.classList.add('fade');
        el.style.zIndex = '1';
        el.style.transformOrigin = '50% 50%';
        el.style.transition = 'opacity 85ms ease-out, transform 85ms ease-out';
        el.style.opacity = '0';
        el.style.transform = `translate(${ox * 100}%, ${oy * 100}%) scale(0.74)`;
        setTimeout(() => el.remove(), 92);
      } else {
        el.remove();
      }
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

    // 5. Subtle tactile micro-pop when a single piece lands on a capture
    if ((animate || dropped || recentDrop) && removedCount === 1 && movedEntries.length === 1) {
      const { sq, el, pieceAnim } = movedEntries[0];
      const delay = pieceAnim ? SLIDE_MS - 8 : 0;
      setTimeout(() => {
        if (this.pieceEls.get(sq) !== el || el.classList.contains('dragging')) return;
        el.classList.add('capture-land');
        setTimeout(() => el.classList.remove('capture-land'), 180);
        if (typeof el.animate === 'function') {
          const [tx, ty] = this.xy(sq);
          const base = `translate(${tx * 100}%, ${ty * 100}%)`;
          try {
            el.animate(
              [
                { transform: `${base} scale(1.07)` },
                { transform: `${base} scale(1)` },
              ],
              { duration: 105, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
            );
          } catch { /* ignore */ }
        }
      }, delay);
    }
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
    // Re-apply active drag target indicator if highlights redrew mid-drag
    if (this.drag && this.drag.moved && this.drag.over) {
      this.renderDragTarget(this.drag.over, this.drag.isTouch, this.drag.from);
    }
  }

  clearDragGuides() {
    this.hlLayer.querySelectorAll('.drag-over, .drag-guide').forEach((n) => n.remove());
  }

  renderDragTarget(over, isTouch, fromSq) {
    this.clearDragGuides();
    if (!over) return;
    const [x, y] = this.xy(over);
    const isLegal = Boolean(fromSq && (this.legal.get(fromSq) || []).some((m) => m.to === over));

    if (isTouch) {
      // Chess.com-style subtle file & rank crosshair bands so thumb never hides square alignment
      const bandColor = isLegal ? 'rgba(255, 255, 255, 0.09)' : 'rgba(255, 255, 255, 0.045)';
      const col = div('hl drag-guide');
      col.style.cssText = `left:${x * 12.5}%;top:0;width:12.5%;height:100%;background:${bandColor};pointer-events:none;`;
      const row = div('hl drag-guide');
      row.style.cssText = `left:0;top:${y * 12.5}%;width:100%;height:12.5%;background:${bandColor};pointer-events:none;`;
      this.hlLayer.append(col, row);
    }

    const h = div('hl drag-over' + (isTouch ? ' touch-over' : ''));
    h.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
    if (isTouch) {
      h.style.boxShadow = isLegal
        ? 'inset 0 0 0 3.5px rgba(255, 255, 255, 0.94), inset 0 0 0 5.5px rgba(0, 0, 0, 0.30)'
        : 'inset 0 0 0 2.5px rgba(255, 255, 255, 0.65)';
      if (isLegal) h.style.background = 'rgba(255, 255, 80, 0.24)';
    }
    this.hlLayer.appendChild(h);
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
    if (!r.width || !r.height) return null;
    const x = Math.floor(((e.clientX - r.left) / r.width) * 8);
    const y = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return this.squareAt(x, y);
  }

  onPointerDown(e) {
    if (this.promoPending) return;
    if (this.drag) return; // ignore secondary multi-touch finger while dragging
    const sq = this.sqFromEvent(e);
    if (!sq) return;
    if (e.button === 2) {
      this.rightStart = sq;
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (this.userArrows.length || this.userMarks.size) this.clearUserDrawings();

    const movable = this.canMove();
    if (this.selected && movable) {
      const targets = (this.legal.get(this.selected) || []).filter((m) => m.to === sq);
      if (targets.length) {
        e.preventDefault();
        this.tryMove(this.selected, sq, targets, false);
        return;
      }
    }
    if (movable && this.legal.has(sq)) {
      const wasSelected = this.selected === sq;
      this.selected = sq;
      this.redrawHighlights();
      const el = this.pieceEls.get(sq);
      if (el) {
        if (el._slideTimer) {
          clearTimeout(el._slideTimer);
          el._slideTimer = null;
        }
        this.drag = {
          from: sq,
          el,
          pointerId: e.pointerId,
          isTouch: e.pointerType === 'touch',
          startX: e.clientX,
          startY: e.clientY,
          moved: false,
          wasSelected,
          over: sq,
        };
        e.preventDefault();
      }
    } else {
      const hadSelection = Boolean(this.selected);
      this.selected = null;
      this.redrawHighlights();
      if (hadSelection && movable) {
        this.onIllegalMove?.({ from: null, to: sq });
      }
    }
  }

  onPointerMove(e) {
    if (!this.drag) return;
    const d = this.drag;
    if (e.pointerId !== undefined && d.pointerId !== undefined && e.pointerId !== d.pointerId) return;

    const threshold = d.isTouch ? 6 : 4;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < threshold) return;

    const firstMove = !d.moved;
    d.moved = true;
    const r = this.el.getBoundingClientRect();
    const size = r.width / 8;
    d.el.classList.remove('anim');
    d.el.classList.add('dragging');
    d.el.style.transition = 'none';
    d.el.style.zIndex = '10';

    const px = ((e.clientX - r.left - size / 2) / size) * 100;
    const py = ((e.clientY - r.top - size / 2) / size) * 100;

    if (d.isTouch) {
      // Lift dragged piece above the user's thumb while clamping near top edge so overflow:hidden doesn't clip it
      const liftedY = Math.max(-22, py - 54);
      d.el.style.transform = `translate(${px}%, ${liftedY}%) scale(1.18)`;
    } else {
      d.el.style.transform = `translate(${px}%, ${py}%) scale(1.05)`;
    }

    const over = this.sqFromEvent(e);
    if (firstMove || over !== d.over) {
      d.over = over;
      this.renderDragTarget(over, d.isTouch, d.from);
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
    if (e.pointerId !== undefined && d.pointerId !== undefined && e.pointerId !== d.pointerId) return;

    this.drag = null;
    this.clearDragGuides();
    d.el.classList.remove('dragging');
    d.el.style.zIndex = '';
    const sq = this.sqFromEvent(e);
    if (d.moved) {
      const targets = (this.legal.get(d.from) || []).filter((m) => m.to === sq);
      if (sq && targets.length && this.canMove()) {
        this.tryMove(d.from, sq, targets, true);
      } else {
        // Fast crisp snap-back if dropped on an invalid square; instant if released on origin
        const returnAnim = Boolean(sq && sq !== d.from);
        this.placeEl(d.el, d.from, returnAnim, 95);
        if (sq !== d.from) {
          this.selected = null;
          if (sq && this.canMove()) this.onIllegalMove?.({ from: d.from, to: sq });
        }
        this.redrawHighlights();
      }
    } else if (d.wasSelected) {
      this.selected = null;
      this.redrawHighlights();
    }
  }

  onPointerCancel(e) {
    this.rightStart = null;
    if (!this.drag) return;
    if (e && e.pointerId !== undefined && this.drag.pointerId !== undefined && e.pointerId !== this.drag.pointerId) return;
    const d = this.drag;
    this.drag = null;
    this.clearDragGuides();
    d.el.classList.remove('dragging');
    d.el.style.zIndex = '';
    this.placeEl(d.el, d.from, false);
    this.redrawHighlights();
  }

  tryMove(from, to, targets, dropped = false) {
    this.selected = null;
    const el = this.pieceEls.get(from);
    if (targets.some((m) => m.promotion)) {
      if (el && dropped) this.placeEl(el, to, false);
      this.showPromotion(from, to);
      return;
    }
    if (dropped) {
      if (el) this.placeEl(el, to, false);
      this.lastDropped = { from, to, at: performance.now() };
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
        ev.preventDefault();
        ev.stopPropagation();
        this.hidePromotion();
        this.lastDropped = { from, to, at: performance.now() };
        this.onMove?.({ from, to, promotion: p }, { dropped: true });
      });
      box.appendChild(b);
    }
    const cancel = document.createElement('button');
    cancel.className = 'promo-cancel';
    cancel.textContent = '✕';
    cancel.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.hidePromotion();
      const el = this.pieceEls.get(from);
      if (el) this.placeEl(el, from, false);
    });
    down ? box.appendChild(cancel) : box.prepend(cancel);
    this.promoLayer.appendChild(box);
    this.promoLayer.onpointerdown = (ev) => {
      if (ev.target === this.promoLayer) {
        ev.preventDefault();
        cancel.dispatchEvent(new PointerEvent('pointerdown'));
      }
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
