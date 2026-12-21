import zlib from 'node:zlib';

/**
 * Tiny vector rasterizer: ellipses, polygons and thick lines, painted in order,
 * 3x3 supersampled for anti-aliasing, encoded as RGBA PNG. Zero dependencies.
 */
const DARK = '#1d2b36';

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

// ---- shape constructors (outline=true draws a dark border) ----
export const E = (cx, cy, rx, ry, fill, { rot = 0, outline = true } = {}) =>
  [...(outline ? [{ t: 'e', cx, cy, rx: rx + 2.5, ry: ry + 2.5, rot, fill: DARK }] : []),
    { t: 'e', cx, cy, rx, ry, rot, fill }];

export const P = (pts, fill, { outline = true } = {}) => {
  const ops = [{ t: 'p', pts, fill }];
  if (outline) pts.forEach((a, i) => ops.push(seg(a, pts[(i + 1) % pts.length], 3, DARK)));
  return ops;
};

const seg = ([x1, y1], [x2, y2], w, fill) => ({ t: 'l', x1, y1, x2, y2, r: w / 2, fill });

/** Polyline of thick segments; outline draws a darker, wider copy underneath. */
export const L = (pts, w, fill, { outline = false } = {}) => {
  const ops = [];
  const lines = (width, color) => { for (let i = 0; i < pts.length - 1; i++) ops.push(seg(pts[i], pts[i + 1], width, color)); };
  if (outline) lines(w + 5, DARK);
  lines(w, fill);
  return ops;
};

export const eye = (x, y, r = 8) => [...E(x, y, r, r, '#ffffff'), ...E(x + r * 0.25, y, r * 0.55, r * 0.55, DARK, { outline: false })];
export const dot = (x, y, r, fill = DARK) => E(x, y, r, r, fill, { outline: false });

export function star(cx, cy, R, r, n = 5) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const d = i % 2 ? r : R;
    pts.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d]);
  }
  return pts;
}

export const wave = (x0, x1, y, amp, waves, steps = 24) =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    return [x0 + (x1 - x0) * t, y + Math.sin(t * Math.PI * 2 * waves) * amp];
  });

// ---- hit tests ----
function inside(op, x, y) {
  if (op.t === 'e') {
    const c = Math.cos(-op.rot), s = Math.sin(-op.rot);
    const dx = x - op.cx, dy = y - op.cy;
    const u = dx * c - dy * s, v = dx * s + dy * c;
    return (u * u) / (op.rx * op.rx) + (v * v) / (op.ry * op.ry) <= 1;
  }
  if (op.t === 'p') {
    let hit = false;
    const p = op.pts;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      if ((p[i][1] > y) !== (p[j][1] > y) &&
          x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) hit = !hit;
    }
    return hit;
  }
  // thick line = capsule
  const vx = op.x2 - op.x1, vy = op.y2 - op.y1;
  const len2 = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, ((x - op.x1) * vx + (y - op.y1) * vy) / len2));
  const dx = x - (op.x1 + t * vx), dy = y - (op.y1 + t * vy);
  return dx * dx + dy * dy <= op.r * op.r;
}

function bbox(op) {
  if (op.t === 'e') { const m = Math.max(op.rx, op.ry); return [op.cx - m, op.cy - m, op.cx + m, op.cy + m]; }
  if (op.t === 'p') {
    const xs = op.pts.map((q) => q[0]), ys = op.pts.map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  return [Math.min(op.x1, op.x2) - op.r, Math.min(op.y1, op.y2) - op.r, Math.max(op.x1, op.x2) + op.r, Math.max(op.y1, op.y2) + op.r];
}

export function rasterize(width, height, shapes) {
  const ops = shapes.flat(Infinity).map((op) => ({ ...op, rgb: hex(op.fill), bb: bbox(op) }));
  const SS = 3;
  const out = Buffer.alloc(width * height * 4);
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS, y = py + (sy + 0.5) / SS;
          let hit = null;
          for (const op of ops) {
            const [x0, y0, x1, y1] = op.bb;
            if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && inside(op, x, y)) hit = op;
          }
          if (hit) { r += hit.rgb[0]; g += hit.rgb[1]; b += hit.rgb[2]; a++; }
        }
      }
      const i = (py * width + px) * 4;
      if (a) { out[i] = r / a; out[i + 1] = g / a; out[i + 2] = b / a; out[i + 3] = (a / (SS * SS)) * 255; }
    }
  }
  return encodePng(width, height, out);
}

// ---- PNG encoding ----
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
