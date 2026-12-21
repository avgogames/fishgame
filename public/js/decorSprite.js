// Max size (w, h) of each kind of floor item, in CSS pixels.
const BOX = { plant: [190, 230], branch: [280, 140], decor: [190, 170] };

/** Deterministic 0..1 values from an id, so every viewer gets the same layout. */
export function hash01(id, salt) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * A plant, branch or decoration standing on the sand. Its bottom edge sits on
 * the floor; plants sway from the base like seaweed.
 */
export class DecorSprite {
  constructor(item) {
    this.fish = item;                // named `fish` so the card / likes code is shared
    this.img = new Image();
    this.img.src = item.imageUrl;
    this.ready = false;
    this.img.onload = () => { this.ready = true; };
    this.u = hash01(item.id, 1);     // horizontal position
    this.depth = hash01(item.id, 2); // 0 = back, 1 = front
    this.phase = hash01(item.id, 3) * Math.PI * 2;
    this.x = 0; this.base = 0;
    this.rustle = 0;                 // 0..1, raised when fish play in or around it
  }

  /** Called while a fish is touching / playing with this item. */
  touch(dt) { this.rustle = Math.min(1, this.rustle + dt * 2.5); }

  layout(width, floorY, floorDepth) {
    this.x = 60 + this.u * Math.max(0, width - 120);
    this.base = floorY + this.depth * floorDepth;
  }

  size() {
    if (!this.ready) return { w: 0, h: 0 };
    const [bw, bh] = BOX[this.fish.kind] ?? BOX.decor;
    const s = Math.min(bw / this.img.naturalWidth, bh / this.img.naturalHeight) * (0.85 + this.depth * 0.3);
    return { w: this.img.naturalWidth * s, h: this.img.naturalHeight * s };
  }

  update(dt) { this.rustle = Math.max(0, this.rustle - dt * 0.8); }

  draw(ctx, time) {
    if (!this.ready) return;
    const { w, h } = this.size();
    ctx.save();
    ctx.translate(this.x, this.base);
    if (this.fish.kind === 'plant') {
      // Skew relative to the base: the top moves, the bottom stays planted.
      // Fish swimming through make it sway harder and faster.
      const sway = Math.sin(time * (1.1 + this.rustle * 4) + this.phase) * (0.12 + this.rustle * 0.22);
      ctx.transform(1, 0, sway, 1, 0, 0);
    } else if (this.rustle > 0) {
      ctx.rotate(Math.sin(time * 18) * 0.025 * this.rustle);   // a little nudge
    }
    ctx.drawImage(this.img, -w / 2, -h, w, h);
    ctx.restore();
  }

  /** True if a point is inside the item's drawn box (used for touches). */
  contains(px, py, margin = 0) {
    const { w, h } = this.size();
    return Math.abs(px - this.x) < w / 2 + margin && py < this.base + margin && py > this.base - h - margin;
  }

  hit(px, py) {
    const { w, h } = this.size();
    return Math.abs(px - this.x) < w / 2 && py < this.base && py > this.base - h;
  }
}
