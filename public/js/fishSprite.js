const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// How fast each speed setting swims, relative to normal.
const SPEED_MULT = { slow: 0.55, normal: 1, fast: 1.7 };

export const STOMACH = {
  pellet: 0.08,        // one food pellet (about 20 in a row is fatal)
  prey: 0.45,          // a whole fish
  bloated: 1.0,        // above this: swollen and sluggish
  burst: 1.6,          // above this: the fish dies
  digestPerSec: 0.03,
  hungry: 0.6,         // predators only hunt below this
};

/**
 * One swimming fish. Priorities each frame, highest first:
 *   dead (floats up) → flee a predator → chase prey → chase food → play with decor → wander.
 * Drawings face right; we mirror when swimming left.
 */
export class FishSprite {
  constructor(fish, bounds, { entering = false } = {}) {
    this.fish = fish;
    this.img = new Image();
    this.img.src = fish.imageUrl;
    this.ready = false;
    this.img.onload = () => { this.ready = true; };

    this.mult = SPEED_MULT[fish.speed] ?? 1;
    this.speed = rand(30, 70) * this.mult;    // cruising px/s
    this.dir = Math.random() < 0.5 ? -1 : 1;
    this.vx = this.dir * this.speed;
    this.vy = 0;
    this.targetVy = 0;
    this.facing = this.dir;
    this.flip = this.dir;                     // animated -1..1 for a smooth turn
    this.phase = rand(0, Math.PI * 2);
    this.retargetIn = rand(1, 4);
    this.scaleIn = entering ? 0 : 1;
    this.highlight = 0;

    this.food = null;                         // pellet being chased
    this.prey = null;                         // fish being hunted (predators)
    this.preyTime = 0;
    this.threat = null;                       // predator to run from
    this.play = null;                         // { x, y, decor, dur, t, arrived }
    this.playIn = rand(4, 14);
    this.huntIn = rand(2, 6);

    this.full = 0;                            // 0..1 "just ate" puff-up
    this.stomach = 0;
    this.dead = false;
    this.deadTime = 0;
    this.bumpCooldown = 0;
    this.swam = false;                        // one frame: turned or darted (for sound)
    this.wasBusy = false;

    const { w, h } = this.size();
    this.x = entering ? (this.dir > 0 ? -w : bounds.width + w) : rand(w, bounds.width - w);
    this.y = rand(bounds.top + h, bounds.bottom - h);
  }

  get predator() { return Boolean(this.fish.predator); }
  get bloated() { return this.stomach > STOMACH.bloated; }
  get alive() { return !this.dead && this.scaleIn === 1; }

  size() {
    // Popular fish grow a bit; predators are bigger; overfed fish swell up.
    const base = 120
      * (1 + Math.min(this.fish.likes, 25) * 0.025)
      * (this.predator ? 1.35 : 1)
      * this.scaleIn
      * (1 + this.full * 0.12)
      * (1 + Math.max(0, this.stomach - 0.8) * 0.4);
    const ratio = this.ready ? this.img.naturalHeight / this.img.naturalWidth : 0.6;
    return { w: base, h: base * ratio };
  }

  /** Where the fish's mouth is: the front edge in the direction it faces. */
  mouth() { return { x: this.x + this.facing * this.size().w * 0.42, y: this.y }; }

  /** Adds food to the stomach; returns true if the fish ate itself to death. */
  eat(amount) {
    this.stomach += amount;
    this.full = 1;
    if (this.stomach >= STOMACH.burst) { this.die(); return true; }
    return false;
  }

  die() {
    this.dead = true;
    this.deadTime = 0;
    this.food = this.prey = this.play = this.threat = null;
  }

  /** Points the fish at (x, y) and returns the speed it should swim at. */
  #steer(x, y, min, max, fromMouth = true) {
    const from = fromMouth ? this.mouth() : this;
    const dx = x - from.x, dy = y - from.y;
    if (Math.abs(dx) > 6) this.dir = Math.sign(dx);
    this.targetVy = clamp(dy * 2, -90, 90);
    return clamp(Math.abs(dx) * 1.5, min * this.mult, max * this.mult);
  }

  update(dt, bounds) {
    this.phase += dt * (2 + this.speed / 30);
    this.scaleIn = Math.min(1, this.scaleIn + dt * 1.5);
    this.highlight = Math.max(0, this.highlight - dt);
    this.full = Math.max(0, this.full - dt * 0.4);
    this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    this.swam = false;

    if (this.dead) {
      // Belly-up, drifting to the surface.
      this.deadTime += dt;
      this.vx *= 1 - dt * 2;
      this.vy += (-28 - this.vy) * dt * 2;
      this.x += this.vx * dt;
      this.y = Math.max(bounds.top - 20, this.y + this.vy * dt);
      this.phase += dt;
      return;
    }

    this.stomach = Math.max(0, this.stomach - STOMACH.digestPerSec * dt);
    this.huntIn = Math.max(0, this.huntIn - dt);
    this.playIn = Math.max(0, this.playIn - dt);
    if (this.prey && (this.prey.dead || !this.prey.alive)) this.prey = null;
    if (this.food?.eaten) this.food = null;

    const prevFacing = this.facing;
    const { w, h } = this.size();
    let speed = this.speed;

    if (this.threat) {
      // Run! Away horizontally, and dive or climb away from it.
      this.play = null;
      const dx = this.x - this.threat.x, dy = this.y - this.threat.y;
      this.dir = Math.sign(dx) || 1;
      // Cornered against a wall: turn and dash past instead of pinning there.
      if ((this.dir > 0 && this.x > bounds.width - w) || (this.dir < 0 && this.x < w)) this.dir = -this.dir;
      this.targetVy = clamp(Math.sign(dy || 1) * 80, -90, 90);
      speed = 135 * this.mult;
    } else if (this.prey) {
      this.preyTime += dt;
      speed = this.#steer(this.prey.x, this.prey.y, 90, 175);
      if (this.preyTime > 8) { this.prey = null; this.huntIn = 8; }   // give up
    } else if (this.food) {
      speed = this.#steer(this.food.x, this.food.y, 60, 150);
    } else if (this.play) {
      const p = this.play;
      if (!p.arrived && (p.x - this.x) ** 2 + (p.y - this.y) ** 2 < 40 ** 2) { p.arrived = true; p.t = 0; }
      if (p.arrived) {
        // Loop around the spot: weaving through a plant, circling a castle.
        p.t += dt;
        const a = p.t * 1.7;
        speed = this.#steer(p.x + Math.cos(a) * 45, p.y + Math.sin(a) * 20, 25, 60, false);
        if (p.t > p.dur) { this.play = null; this.playIn = rand(8, 20); }
      } else {
        speed = this.#steer(p.x, p.y, 35, 75, false);
      }
    } else {
      this.retargetIn -= dt;
      if (this.retargetIn <= 0) {
        this.retargetIn = rand(2, 6);
        this.targetVy = rand(-20, 20);
        if (Math.random() < 0.15) this.dir *= -1;                 // occasional change of mind
        this.speed = clamp(this.speed + rand(-15, 15), 20 * this.mult, 90 * this.mult);
      }
      // Turn around near walls (only once fully inside the tank).
      if (this.x > bounds.width - w / 2 && this.dir > 0 && this.scaleIn === 1) this.dir = -1;
      if (this.x < w / 2 && this.dir < 0 && this.scaleIn === 1) this.dir = 1;
      speed = this.speed;
    }
    if (this.bloated) speed *= 0.6;

    const busy = Boolean(this.threat || this.prey || this.food);
    if (busy && !this.wasBusy) this.swam = true;                   // darting off
    this.wasBusy = busy;

    if (this.y < bounds.top + h / 2) this.targetVy = Math.abs(this.targetVy) + 5;
    if (this.y > bounds.bottom - h / 2) this.targetVy = -Math.abs(this.targetVy) - 5;

    const ease = 1 - Math.exp(-dt * (busy ? 3 : 1.5));
    this.vx += (this.dir * speed - this.vx) * ease;
    this.vy += (this.targetVy - this.vy) * ease;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (this.scaleIn === 1) this.x = clamp(this.x, w * 0.3, bounds.width - w * 0.3);

    if (Math.abs(this.vx) > 5) this.facing = Math.sign(this.vx);
    if (this.facing !== prevFacing && this.scaleIn === 1) this.swam = true;
    this.flip += (this.facing - this.flip) * (1 - Math.exp(-dt * 8));
  }

  /** 1 while visible, fading out a few seconds after death. */
  get opacity() { return this.dead ? clamp(1 - (this.deadTime - 5) / 2.5, 0, 1) : 1; }

  draw(ctx, { crowned }) {
    if (!this.ready) return;
    const { w, h } = this.size();
    const bob = this.dead ? Math.sin(this.phase * 2) * 2 : Math.sin(this.phase) * 3;
    const wiggle = this.dead ? 0 : Math.sin(this.phase * 1.7) * 0.04;   // subtle tail-wag squash
    ctx.save();
    ctx.globalAlpha = this.opacity;
    ctx.translate(this.x, this.y + bob);
    if (!this.dead) ctx.rotate(Math.atan2(this.vy, Math.abs(this.vx) + 40) * this.facing * 0.6);
    ctx.scale(this.flip * (1 + wiggle), (this.dead ? -1 : 1) * (1 - wiggle));   // belly-up when dead
    if (this.dead) ctx.filter = 'grayscale(0.8) brightness(0.9)';
    else if (this.bloated) ctx.filter = `saturate(${1 - (this.stomach - 1) * 0.8}) hue-rotate(${(this.stomach - 1) * 60}deg)`;
    if (this.highlight > 0) { ctx.shadowColor = 'rgba(255,255,255,.9)'; ctx.shadowBlur = 20 * this.highlight; }
    ctx.drawImage(this.img, -w / 2, -h / 2, w, h);
    ctx.restore();

    const tag = this.dead ? '💀 ' : this.bloated ? '🤢 ' : this.threat ? '😱 ' : crowned ? '👑 ' : this.predator ? '🦈 ' : '';
    ctx.save();
    ctx.globalAlpha = this.opacity;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(232,246,255,.75)';
    ctx.fillText(tag + this.fish.name, this.x, this.y + bob + h / 2 + 16);
    ctx.restore();
  }

  /** Bounces off another fish; returns the impact speed (0 if no collision). */
  collide(other) {
    if (!this.alive || !other.alive || this.bumpCooldown || other.bumpCooldown) return 0;
    if (this.prey === other || other.prey === this) return 0;   // that's a hunt, not a bump
    const a = this.size(), b = other.size();
    const dx = other.x - this.x, dy = other.y - this.y;
    // Treat each fish as an ellipse slightly smaller than its drawing.
    const nx = dx / ((a.w + b.w) * 0.4), ny = dy / ((a.h + b.h) * 0.4);
    if (nx * nx + ny * ny > 1) return 0;
    const impact = Math.abs(this.vx - other.vx) + Math.abs(this.vy - other.vy);
    if (impact < 15) return 0;               // drifting side by side isn't a bump
    const away = Math.sign(dx) || 1;
    this.dir = -away; other.dir = away;
    this.vx = -away * Math.abs(this.vx) * 0.7; other.vx = away * Math.abs(other.vx) * 0.7;
    const up = Math.sign(dy) || 1;
    this.targetVy = -up * 30; other.targetVy = up * 30;
    this.bumpCooldown = other.bumpCooldown = 1.2;
    this.retargetIn = other.retargetIn = 1.5;
    return impact;
  }

  hit(px, py) {
    const { w, h } = this.size();
    return Math.abs(px - this.x) < w / 2 && Math.abs(py - this.y) < h / 2;
  }
}
