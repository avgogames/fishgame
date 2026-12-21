import { hash01 } from './decorSprite.js';

const rand = (a, b) => a + Math.random() * (b - a);
// Max drawn size (w, h) and walking speed (px/s) of each crawler kind.
const SPEC = {
  crab: { box: [120, 90], speed: 70 },
  starfish: { box: [95, 95], speed: 12 },
};

/**
 * A creature that lives on the sand. Crabs scuttle sideways in quick bursts
 * with pauses between; starfish creep slowly and wobble. Both walk over to
 * food that has sunk to the floor and eat it.
 */
export class CrawlerSprite {
  constructor(item) {
    this.fish = item;                 // named `fish` so the card / likes code is shared
    this.spec = SPEC[item.kind] ?? SPEC.crab;
    this.img = new Image();
    this.img.src = item.imageUrl;
    this.ready = false;
    this.img.onload = () => { this.ready = true; };
    this.u = hash01(item.id, 4);
    this.depth = hash01(item.id, 5);
    this.phase = rand(0, Math.PI * 2);
    this.x = null;
    this.vx = 0;
    this.state = 'pause';
    this.t = rand(0.3, 2);
    this.foodX = null;                // x of a pellet on the floor we're walking to
    this.started = false;             // set for one frame when a walk begins (for sound)
    this.full = 0;
  }

  get isCrab() { return this.fish.kind === 'crab'; }

  layout(width, floorY, floorDepth) {
    this.width = width;
    this.base = floorY + this.depth * floorDepth;
    if (this.x == null) this.x = 60 + this.u * Math.max(0, width - 120);
  }

  size() {
    if (!this.ready) return { w: 0, h: 0 };
    const [bw, bh] = this.spec.box;
    const s = Math.min(bw / this.img.naturalWidth, bh / this.img.naturalHeight) * (0.85 + this.depth * 0.3) * (1 + this.full * 0.1);
    return { w: this.img.naturalWidth * s, h: this.img.naturalHeight * s };
  }

  update(dt) {
    const { speed } = this.spec;
    this.started = false;
    this.full = Math.max(0, this.full - dt * 0.5);
    this.phase += dt * (this.isCrab ? 16 : 2);

    if (this.foodX != null) {
      const dx = this.foodX - this.x;
      const wasWalking = this.state === 'walk';
      this.state = Math.abs(dx) < 3 ? 'pause' : 'walk';
      this.vx = this.state === 'walk' ? Math.sign(dx) * speed * 1.3 : 0;
      if (!wasWalking && this.state === 'walk') this.started = true;
    } else {
      this.t -= dt;
      if (this.t <= 0) {
        if (this.state === 'walk') {
          this.state = 'pause'; this.vx = 0;
          this.t = rand(0.6, 2.5);
        } else {
          this.state = 'walk';
          this.t = rand(0.5, this.isCrab ? 2 : 7);
          this.vx = (Math.random() < 0.5 ? -1 : 1) * speed * rand(0.6, 1);
          this.started = true;
        }
      }
    }

    const { w } = this.size();
    this.x += this.vx * dt;
    const min = w / 2 + 4, max = (this.width ?? 1000) - w / 2 - 4;
    if (this.x < min) { this.x = min; this.vx = Math.abs(this.vx); }
    if (this.x > max) { this.x = max; this.vx = -Math.abs(this.vx); }
  }

  /** Where it eats from: the middle of its body, at the floor. */
  mouth() { return { x: this.x, y: this.base - this.size().h * 0.3 }; }

  draw(ctx, time) {
    if (!this.ready) return;
    const { w, h } = this.size();
    const walking = this.state === 'walk';
    ctx.save();
    ctx.translate(this.x, this.base);
    if (this.isCrab) {
      // Little hops and a side-to-side rock while scuttling.
      const hop = walking ? -Math.abs(Math.sin(this.phase)) * 3 : 0;
      ctx.translate(0, hop);
      ctx.rotate(walking ? Math.sin(this.phase) * 0.05 : 0);
      ctx.drawImage(this.img, -w / 2, -h, w, h);
    } else {
      // Starfish wobble around their centre.
      ctx.translate(0, -h / 2);
      ctx.rotate(Math.sin(time * 0.6 + this.phase) * 0.1);
      ctx.drawImage(this.img, -w / 2, -h / 2, w, h);
    }
    ctx.restore();

    ctx.save();
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(40,30,10,.6)';
    ctx.fillText(this.fish.name, this.x, this.base + 13);
    ctx.restore();
  }

  hit(px, py) {
    const { w, h } = this.size();
    return Math.abs(px - this.x) < w / 2 && py < this.base && py > this.base - h;
  }
}
