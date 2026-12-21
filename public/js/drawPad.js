export const COLORS = ['#1d1d1f', '#ff7a59', '#ffc93c', '#5ac36d', '#2e8b57', '#2fa4d9', '#3b5bdb', '#9b59b6', '#ff6fa8', '#8d5a3b', '#c8a26b', '#ffffff'];

const FILL_TOLERANCE = 96;   // sum of channel differences still counted as "the same colour"

/**
 * Drawing surface with three tools: brush, eraser and fill bucket.
 * Every action is kept as an op so undo is "drop last op and replay".
 * Committed ops are cached as an ImageData snapshot, so a live stroke only
 * redraws itself on top of the snapshot instead of replaying every fill.
 */
export class DrawPad {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.ops = [];
    this.current = null;
    this.color = COLORS[0];
    this.size = 9;
    this.tool = 'brush';           // 'brush' | 'eraser' | 'fill'
    this.onChange = () => {};

    canvas.addEventListener('pointerdown', (e) => this.#start(e));
    canvas.addEventListener('pointermove', (e) => this.#move(e));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(t, () => this.#end());
    this.redraw();
  }

  get isEmpty() { return this.ops.length === 0; }

  #point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * (this.canvas.width / r.width), (e.clientY - r.top) * (this.canvas.height / r.height)];
  }

  #start(e) {
    e.preventDefault();
    const [x, y] = this.#point(e);
    if (this.tool === 'fill') {
      const op = { type: 'fill', color: this.color, x: Math.floor(x), y: Math.floor(y) };
      if (this.#fill(op)) { this.ops.push(op); this.#snapshot(); this.onChange(); }
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    this.current = { type: 'stroke', color: this.color, size: this.size, erase: this.tool === 'eraser', points: [[x, y]] };
    this.#drawLive();
  }

  #move(e) {
    if (!this.current) return;
    // Coalesced events give smooth lines on fast moves (the list can be empty).
    const coalesced = e.getCoalescedEvents?.() ?? [];
    for (const ev of coalesced.length ? coalesced : [e]) this.current.points.push(this.#point(ev));
    this.#drawLive();
  }

  #end() {
    if (!this.current) return;
    this.ops.push(this.current);
    this.current = null;
    this.#snapshot();
    this.onChange();
  }

  undo() { this.ops.pop(); this.redraw(); this.onChange(); }
  clear() { this.ops = []; this.redraw(); this.onChange(); }

  #snapshot() { this.base = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height); }

  #drawLive() {
    this.ctx.putImageData(this.base, 0, 0);
    this.#stroke(this.current);
  }

  redraw() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const op of this.ops) op.type === 'fill' ? this.#fill(op) : this.#stroke(op);
    this.#snapshot();
  }

  #stroke(s) {
    const { ctx } = this;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = ctx.fillStyle = s.color;
    ctx.lineWidth = s.size;
    const pts = s.points;
    if (pts.length === 1) {
      ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], s.size / 2, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      ctx.lineTo(pts.at(-1)[0], pts.at(-1)[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Flood fill from (x, y) with the op's colour. Fills the connected region of
   * similar colour, then grows it by one pixel so anti-aliased line edges don't
   * leave a pale halo. Returns false if nothing would change.
   */
  #fill({ x, y, color }) {
    const { width: w, height: h } = this.canvas;
    if (x < 0 || y < 0 || x >= w || y >= h) return false;
    const img = this.ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const fr = parseInt(color.slice(1, 3), 16), fg = parseInt(color.slice(3, 5), 16), fb = parseInt(color.slice(5, 7), 16);
    const start = (y * w + x) * 4;
    const [tr, tg, tb, ta] = [d[start], d[start + 1], d[start + 2], d[start + 3]];
    if (ta === 255 && tr === fr && tg === fg && tb === fb) return false;

    // Transparent pixels have meaningless RGB, so compare them on alpha only.
    const same = (i) => (ta < 20
      ? d[i + 3] < 20 + FILL_TOLERANCE / 2
      : Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) + Math.abs(d[i + 3] - ta) <= FILL_TOLERANCE);

    const mask = new Uint8Array(w * h);
    const stack = [y * w + x];
    mask[y * w + x] = 1;
    while (stack.length) {
      const p = stack.pop();
      const px = p % w, py = (p - px) / w;
      for (const n of [px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1, py > 0 ? p - w : -1, py < h - 1 ? p + w : -1]) {
        if (n >= 0 && !mask[n] && same(n * 4)) { mask[n] = 1; stack.push(n); }
      }
    }
    // Grow by one pixel into the edge of the boundary.
    const grow = [];
    for (let p = 0; p < mask.length; p++) {
      if (mask[p]) continue;
      const px = p % w;
      if ((px > 0 && mask[p - 1] === 1) || (px < w - 1 && mask[p + 1] === 1) || (p >= w && mask[p - w] === 1) || (p < mask.length - w && mask[p + w] === 1)) grow.push(p);
    }
    for (const p of grow) mask[p] = 2;
    for (let p = 0; p < mask.length; p++) {
      if (!mask[p]) continue;
      const i = p * 4;
      d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = 255;
    }
    this.ctx.putImageData(img, 0, 0);
    return true;
  }

  /** Returns a cropped PNG data URL, or null if nothing visible was drawn. */
  export({ maxSide = 320, pad = 6 } = {}) {
    const { width, height } = this.canvas;
    const data = this.ctx.getImageData(0, 0, width, height).data;
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] > 10) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
    const w = maxX - minX + 1, h = maxY - minY + 1;
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const out = document.createElement('canvas');
    out.width = Math.max(16, Math.round(w * scale));
    out.height = Math.max(16, Math.round(h * scale));
    const octx = out.getContext('2d');
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(this.canvas, minX, minY, w, h, 0, 0, out.width, out.height);
    return out.toDataURL('image/png');
  }
}
