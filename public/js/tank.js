import { FishSprite, STOMACH } from './fishSprite.js';
import { DecorSprite } from './decorSprite.js';
import { CrawlerSprite } from './crawlerSprite.js';

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MAX_FISH = 60;
const MAX_FOOD = 80;
const SIGHT = 420;          // px a fish can "see" food from
const HUNT_SIGHT = 520;     // px a predator spots prey from
const FLEE_RADIUS = 240;    // px at which a fish notices a predator and bolts
const FOOD_LIFETIME = 18;   // s before uneaten food dissolves
const RESPAWN_AFTER = { eaten: 30, died: 40 };   // s until a lost fish swims back in

/**
 * Full-screen aquarium and its little ecosystem. Everything here is a local
 * simulation: each viewer's tank plays out on its own, so a fish that is eaten
 * or overfed here is only gone from this screen, and swims back in later.
 * Layers, back to front: background → seaweed → decor → crawlers → food → fish → bubbles → effects.
 */
export class Tank {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sprites = new Map();       // id -> FishSprite
    this.decor = new Map();         // id -> DecorSprite
    this.crawlers = new Map();      // id -> CrawlerSprite
    this.away = new Map();          // id -> { item, at } fish waiting to respawn
    this.food = [];
    this.bubbles = [];
    this.effects = [];              // floating emoji (💗 eat, 💥 chomp, 💀 died)
    this.plants = [];
    this.time = 0;
    this.decorOrder = [];
    this.onItemClick = () => {};
    this.onWaterClick = () => {};
    this.onSound = () => {};        // (type, { pan, size, strength })
    this.onEvent = () => {};        // ('died' | 'eaten', fish, predator?)

    this.resize();
    addEventListener('resize', () => this.resize());
    canvas.addEventListener('click', (e) => {
      const s = this.itemAt(e.clientX, e.clientY);
      if (s) { s.highlight = 1; this.onItemClick(s.fish); } else this.onWaterClick(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => {
      canvas.classList.toggle('hovering', Boolean(this.itemAt(e.clientX, e.clientY)));
    });

    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);  // clamp after tab switches
      last = now;
      this.update(dt);
      this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  get bounds() { return { width: this.w, top: 70, bottom: this.h * 0.88 }; }
  get floorY() { return this.h * 0.9; }
  get floorDepth() { return this.h * 0.07; }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = this.w * dpr;
    this.canvas.height = this.h * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.plants = Array.from({ length: Math.ceil(this.w / 160) }, (_, i) => ({
      x: i * 160 + rand(-40, 40), height: rand(50, this.h * 0.18), hue: rand(110, 160), phase: rand(0, 6),
    }));
    this.background = this.#paintBackground();
    for (const d of [...this.decor.values(), ...this.crawlers.values()]) d.layout(this.w, this.floorY, this.floorDepth);
    this.#sortDecor();
  }

  #paintBackground() {
    const off = document.createElement('canvas');
    off.width = this.canvas.width; off.height = this.canvas.height;
    const c = off.getContext('2d');
    c.setTransform(this.ctx.getTransform());
    const g = c.createLinearGradient(0, 0, 0, this.h);
    g.addColorStop(0, '#2a9fd0'); g.addColorStop(0.55, '#14628d'); g.addColorStop(1, '#073a57');
    c.fillStyle = g; c.fillRect(0, 0, this.w, this.h);
    c.globalAlpha = 0.07; c.fillStyle = '#fff';
    for (let i = 0; i < 6; i++) {
      const x = (i + 0.5) * (this.w / 6) + rand(-40, 40);
      c.beginPath(); c.moveTo(x - 30, 0); c.lineTo(x + 30, 0); c.lineTo(x + 160, this.h); c.lineTo(x + 40, this.h); c.fill();
    }
    c.globalAlpha = 1;
    const sandTop = this.h * 0.88;
    const sg = c.createLinearGradient(0, sandTop, 0, this.h);
    sg.addColorStop(0, '#d9c08a'); sg.addColorStop(1, '#a88a55');
    c.fillStyle = sg;
    c.beginPath(); c.moveTo(0, this.h);
    for (let x = 0; x <= this.w; x += 40) c.lineTo(x, sandTop + Math.sin(x / 120) * 8);
    c.lineTo(this.w, this.h); c.fill();
    for (let i = 0; i < this.w / 25; i++) {
      c.fillStyle = `hsl(${rand(20, 40)}, 25%, ${rand(45, 70)}%)`;
      c.beginPath(); c.ellipse(rand(0, this.w), rand(sandTop + 12, this.h - 4), rand(3, 8), rand(2, 5), 0, 0, Math.PI * 2); c.fill();
    }
    return off;
  }

  #drawSeaweed(ctx) {
    const base = this.h * 0.9;
    for (const p of this.plants) {
      ctx.strokeStyle = `hsl(${p.hue}, 45%, 28%)`;
      ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x, base);
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        ctx.lineTo(p.x + Math.sin(this.time * 1.2 + p.phase + t * 3) * 12 * t, base - p.height * t);
      }
      ctx.stroke();
    }
  }

  // ---------- items ----------
  setItems(fish, decor, crawlers = []) {
    const sync = (map, list, make) => {
      const keep = new Set(list.map((x) => x.id));
      for (const id of map.keys()) if (!keep.has(id)) map.delete(id);
      for (const x of list) if (!map.has(x.id)) make(x);
    };
    sync(this.sprites, fish.filter((f) => !this.away.has(f.id)), (f) => this.sprites.set(f.id, new FishSprite(f, this.bounds)));
    sync(this.decor, decor, (d) => this.#addFloor(this.decor, new DecorSprite(d)));
    sync(this.crawlers, crawlers, (c) => this.#addFloor(this.crawlers, new CrawlerSprite(c)));
    this.#sortDecor();
  }

  add(item) {
    if (this.has(item.id)) return;
    if (item.kind === 'crab' || item.kind === 'starfish') { this.#addFloor(this.crawlers, new CrawlerSprite(item)); return; }
    if (item.kind && item.kind !== 'fish') { this.#addFloor(this.decor, new DecorSprite(item)); this.#sortDecor(); return; }
    this.#addFish(item);
  }

  #addFish(item) {
    if (this.sprites.size >= MAX_FISH) {
      // Evict the least-liked, oldest fish to keep the tank readable.
      const victim = [...this.sprites.values()].sort((a, b) => a.fish.likes - b.fish.likes || a.fish.createdAt - b.fish.createdAt)[0];
      this.sprites.delete(victim.fish.id);
    }
    const s = new FishSprite(item, this.bounds, { entering: true });
    s.highlight = 3;
    this.sprites.set(item.id, s);
  }

  #addFloor(map, sprite) {
    sprite.layout(this.w, this.floorY, this.floorDepth);
    map.set(sprite.fish.id, sprite);
  }

  #sortDecor() { this.decorOrder = [...this.decor.values()].sort((a, b) => a.depth - b.depth); }

  #get(id) { return this.sprites.get(id) ?? this.decor.get(id) ?? this.crawlers.get(id); }
  has(id) { return Boolean(this.#get(id)) || this.away.has(id); }
  isFish(id) { return this.sprites.has(id) || this.away.has(id); }
  updateItem(id, patch) {
    const s = this.#get(id); if (s) Object.assign(s.fish, patch);
    const a = this.away.get(id); if (a) Object.assign(a.item, patch);
  }
  remove(id) {
    this.sprites.delete(id); this.crawlers.delete(id); this.away.delete(id);
    if (this.decor.delete(id)) this.#sortDecor();
  }
  get count() { return this.sprites.size + this.decor.size + this.crawlers.size + this.away.size; }

  itemAt(x, y) {
    const fish = [...this.sprites.values()].filter((s) => !s.dead);
    for (let i = fish.length - 1; i >= 0; i--) if (fish[i].hit(x, y)) return fish[i];
    for (const c of this.crawlers.values()) if (c.hit(x, y)) return c;
    for (let i = this.decorOrder.length - 1; i >= 0; i--) if (this.decorOrder[i].hit(x, y)) return this.decorOrder[i];
    return null;
  }

  #pan(x) { return (x / this.w) * 2 - 1; }
  #effect(emoji, x, y) { this.effects.push({ emoji, x, y, age: 0 }); }

  /** Takes a fish out of this tank for a while; it swims back in later. */
  #sendAway(s, reason) {
    this.sprites.delete(s.fish.id);
    this.away.set(s.fish.id, { item: s.fish, at: this.time + RESPAWN_AFTER[reason] });
  }

  // ---------- feeding ----------
  /** Drops a small cluster of pellets at a screen point. */
  dropFood(x, y) {
    this.onSound('drop', { pan: this.#pan(x) });
    for (let i = 0; i < 5; i++) {
      if (this.food.length >= MAX_FOOD) this.food.shift();
      this.food.push({ x: x + rand(-18, 18), y: Math.max(60, y) + rand(-8, 8), vy: rand(22, 40), age: 0, eaten: false,
        r: rand(3, 4.5), hue: rand(18, 38), p: rand(0, 6) });
    }
  }

  #updateFood(dt, alive) {
    const floor = this.floorY;
    for (const f of this.food) {
      f.age += dt;
      if (f.y < floor) { f.y += f.vy * dt; f.x += Math.sin(this.time * 2 + f.p) * 0.25; }
    }
    this.food = this.food.filter((f) => !f.eaten && f.age < FOOD_LIFETIME);

    // Fish: chase the nearest visible pellet (fleeing fish are too scared to eat).
    for (const s of alive) {
      if (s.threat || s.prey) { s.food = null; continue; }
      const m = s.mouth();
      let best = null, bestD = SIGHT * SIGHT;
      for (const f of this.food) {
        if (f.eaten) continue;
        const d = (f.x - m.x) ** 2 + (f.y - m.y) ** 2;
        if (d < bestD) { bestD = d; best = f; }
      }
      s.food = best;
      if (best && bestD < (14 + s.size().w * 0.08) ** 2) {
        best.eaten = true;
        this.onSound('eat', { pan: this.#pan(m.x) });
        if (s.eat(STOMACH.pellet)) this.#died(s);
        else this.#effect(s.bloated ? '🤢' : '💗', m.x, m.y - 10);
      }
    }

    // Crawlers: walk to food lying on the sand and eat it.
    for (const c of this.crawlers.values()) {
      let best = null, bestD = 350;
      for (const f of this.food) {
        if (f.eaten || f.y < floor - 1) continue;
        const d = Math.abs(f.x - c.x);
        if (d < bestD) { bestD = d; best = f; }
      }
      c.foodX = best ? best.x : null;
      if (best && bestD < Math.max(8, c.size().w * 0.25)) {
        best.eaten = true;
        c.full = 1;
        this.onSound('eat', { pan: this.#pan(c.x) });
        this.#effect('💗', c.x, c.base - c.size().h);
      }
    }
  }

  #died(s) {
    this.onSound('die', { pan: this.#pan(s.x) });
    this.#effect('💀', s.x, s.y - 20);
    this.onEvent('died', s.fish);
  }

  // ---------- predators and prey ----------
  #updateHunting(alive) {
    const predators = alive.filter((s) => s.predator);
    // Every non-predator keeps an eye out and bolts from the closest predator nearby.
    for (const s of alive) {
      if (s.predator) continue;
      let threat = null, best = FLEE_RADIUS * FLEE_RADIUS;
      for (const p of predators) {
        const d = (p.x - s.x) ** 2 + (p.y - s.y) ** 2;
        if (d < best) { best = d; threat = p; }
      }
      s.threat = threat;
    }
    for (const p of predators) {
      // Hungry predators pick the nearest fish that is smaller than them.
      if (!p.prey && !p.bloated && p.stomach < STOMACH.hungry && p.huntIn === 0) {
        const pw = p.size().w;
        let prey = null, best = HUNT_SIGHT * HUNT_SIGHT;
        for (const s of alive) {
          if (s === p || s.predator || s.size().w > pw * 0.9) continue;
          const d = (s.x - p.x) ** 2 + (s.y - p.y) ** 2;
          if (d < best) { best = d; prey = s; }
        }
        if (prey) { p.prey = prey; p.preyTime = 0; } else p.huntIn = 3;
      }
      if (!p.prey) continue;
      const m = p.mouth(), t = p.prey;
      const reach = t.size().w * 0.35 + 10;
      if ((t.x - m.x) ** 2 + (t.y - m.y) ** 2 < reach * reach) {
        this.onSound('chomp', { pan: this.#pan(t.x) });
        this.#effect('💥', t.x, t.y);
        this.#sendAway(t, 'eaten');
        this.onEvent('eaten', t.fish, p.fish);
        p.prey = null;
        p.huntIn = 6;
        if (p.eat(STOMACH.prey)) this.#died(p);
      }
    }
  }

  // ---------- playing with scenery ----------
  #updatePlay(dt, alive) {
    if (this.decorOrder.length) {
      for (const s of alive) {
        if (s.play || s.food || s.prey || s.threat || s.playIn > 0) continue;
        const d = this.decorOrder[Math.floor(Math.random() * this.decorOrder.length)];
        const { w, h } = d.size();
        if (!w) continue;
        s.play = {
          decor: d,
          x: clamp(d.x + rand(-0.3, 0.3) * w, 40, this.w - 40),
          y: clamp(d.base - h * rand(0.3, 0.8), this.bounds.top + 20, this.bounds.bottom - 10),
          dur: rand(3, 7), t: 0, arrived: false,
        };
      }
    }
    // Anything a fish swims through rustles (plants sway, decor wobbles).
    for (const d of this.decorOrder) {
      d.update(dt);
      for (const s of alive) {
        if (d.contains(s.x, s.y, -10)) {
          const quiet = d.rustle > 0.3;
          d.touch(dt);
          if (!quiet && d.fish.kind === 'plant') this.onSound('rustle', { pan: this.#pan(d.x) });
        }
      }
    }
  }

  // ---------- loop ----------
  update(dt) {
    this.time += dt;
    const b = this.bounds;
    const alive = [...this.sprites.values()].filter((s) => s.alive);

    this.#updateHunting(alive);
    this.#updateFood(dt, alive);
    this.#updatePlay(dt, alive);

    const fish = [...this.sprites.values()];
    for (const s of fish) {
      s.update(dt, b);
      if (s.swam) this.onSound('swim', { pan: this.#pan(s.x), size: s.size().w / 120 });
      if (s.dead && s.opacity === 0) this.#sendAway(s, 'died');
    }
    for (let i = 0; i < fish.length; i++) {
      for (let j = i + 1; j < fish.length; j++) {
        const impact = fish[i].collide(fish[j]);
        if (impact) this.onSound('bump', { pan: this.#pan((fish[i].x + fish[j].x) / 2), strength: impact / 160 });
      }
    }
    for (const c of this.crawlers.values()) {
      c.update(dt);
      if (c.started && c.isCrab) this.onSound('scuttle', { pan: this.#pan(c.x) });
    }
    for (const [id, a] of this.away) {
      if (this.time >= a.at) { this.away.delete(id); this.#addFish(a.item); }
    }

    if (Math.random() < dt * 4) this.bubbles.push({ x: rand(0, this.w), y: this.h, r: rand(2, 6), v: rand(30, 70), p: rand(0, 6) });
    for (const bub of this.bubbles) { bub.y -= bub.v * dt; bub.x += Math.sin(this.time * 2 + bub.p) * 0.3; }
    this.bubbles = this.bubbles.filter((bub) => bub.y > -10);
    this.effects = this.effects.filter((e) => (e.age += dt) < 1.4);
  }

  draw() {
    const { ctx } = this;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.background, 0, 0);
    ctx.restore();
    this.#drawSeaweed(ctx);
    for (const d of this.decorOrder) d.draw(ctx, this.time);
    for (const c of [...this.crawlers.values()].sort((a, b) => a.depth - b.depth)) c.draw(ctx, this.time);

    for (const f of this.food) {
      ctx.globalAlpha = Math.min(1, (FOOD_LIFETIME - f.age) / 2);
      ctx.fillStyle = `hsl(${f.hue}, 70%, 40%)`;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    let topId = null, topLikes = 2;   // need at least 3 likes for a crown
    for (const s of this.sprites.values()) if (s.fish.likes > topLikes) { topLikes = s.fish.likes; topId = s.fish.id; }
    for (const s of this.sprites.values()) s.draw(ctx, { crowned: s.fish.id === topId });

    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 1.2;
    for (const bub of this.bubbles) { ctx.beginPath(); ctx.arc(bub.x, bub.y, bub.r, 0, Math.PI * 2); ctx.stroke(); }

    ctx.font = '18px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const e of this.effects) {
      ctx.globalAlpha = 1 - e.age / 1.4;
      ctx.fillText(e.emoji, e.x, e.y - e.age * 30);
    }
    ctx.globalAlpha = 1;
  }
}
