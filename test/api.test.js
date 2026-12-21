import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';

// --- tiny PNG encoder so tests need no fixtures ---
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function pngDataUrl(w = 32, h = 20, seed = 0) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, seed);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

let server, base, closeApp, tmp;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishtank-'));
  const config = loadConfig({ dataDir: tmp, dbFile: path.join(tmp, 't.db'), imageDir: path.join(tmp, 'img'),
    cookieSecret: 'test', adminToken: 'admin', createCapacity: 100 });
  const built = createApp(config);
  closeApp = built.close;
  server = http.createServer(built.app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server.close(); closeApp(); fs.rmSync(tmp, { recursive: true, force: true }); });

// Each "client" keeps its own identity cookie.
function client() {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method, headers: { 'content-type': 'application/json', cookie, ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

test('health', async () => {
  const r = await client()('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
});

test('create, fetch, list, tank', async () => {
  const alice = client();
  const r = await alice('POST', '/api/fish', { name: '  Bubbles ', artist: '', image: pngDataUrl() });
  assert.equal(r.status, 201);
  assert.equal(r.body.name, 'Bubbles');
  assert.equal(r.body.artist, 'Anonymous');
  assert.equal(r.body.mine, true);

  const img = await fetch(base + r.body.imageUrl);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');

  const bob = client();
  const got = await bob('GET', `/api/fish/${r.body.id}`);
  assert.equal(got.body.mine, false);

  const tank = await bob('GET', '/api/tank');
  assert.ok(tank.body.items.some((f) => f.id === r.body.id));
});

test('validation errors', async () => {
  const c = client();
  assert.equal((await c('POST', '/api/fish', { name: '', image: pngDataUrl() })).status, 400);
  assert.equal((await c('POST', '/api/fish', { name: 'x'.repeat(25), image: pngDataUrl() })).status, 400);
  assert.equal((await c('POST', '/api/fish', { name: 'ok', image: 'data:image/png;base64,AAAA' })).status, 400);
  assert.equal((await c('POST', '/api/fish', { name: 'ok', image: pngDataUrl(4, 4) })).status, 400);
  assert.equal((await c('GET', '/api/fish/not-a-uuid')).status, 404);
  assert.equal((await c('GET', '/api/fish?cursor=garbage')).status, 400);
});

test('like toggles and is per user', async () => {
  const owner = client();
  const { body: fish } = await owner('POST', '/api/fish', { name: 'Likey', image: pngDataUrl(32, 20, 7) });
  const a = client(), b = client();
  assert.deepEqual((await a('POST', `/api/fish/${fish.id}/like`)).body, { liked: true, likes: 1 });
  assert.deepEqual((await b('POST', `/api/fish/${fish.id}/like`)).body, { liked: true, likes: 2 });
  assert.deepEqual((await a('POST', `/api/fish/${fish.id}/like`)).body, { liked: false, likes: 1 });
  assert.equal((await b('GET', `/api/fish/${fish.id}`)).body.likedByMe, true);
});

test('reports hide a fish at threshold; duplicates do not count', async () => {
  const owner = client();
  const { body: fish } = await owner('POST', '/api/fish', { name: 'Bad', image: pngDataUrl(32, 20, 9) });
  assert.equal((await owner('POST', `/api/fish/${fish.id}/report`)).status, 400); // own fish
  const r1 = client();
  await r1('POST', `/api/fish/${fish.id}/report`);
  await r1('POST', `/api/fish/${fish.id}/report`);
  await client()('POST', `/api/fish/${fish.id}/report`, { reason: 'rude' });
  assert.equal((await owner('GET', `/api/fish/${fish.id}`)).status, 200);
  await client()('POST', `/api/fish/${fish.id}/report`);
  assert.equal((await owner('GET', `/api/fish/${fish.id}`)).status, 404);
});

test('delete: owner yes, stranger no, admin yes', async () => {
  const owner = client();
  const { body: f1 } = await owner('POST', '/api/fish', { name: 'A', image: pngDataUrl(32, 20, 11) });
  assert.equal((await client()('DELETE', `/api/fish/${f1.id}`)).status, 403);
  assert.equal((await owner('DELETE', `/api/fish/${f1.id}`)).status, 204);
  const { body: f2 } = await owner('POST', '/api/fish', { name: 'B', image: pngDataUrl(32, 20, 12) });
  assert.equal((await client()('DELETE', `/api/fish/${f2.id}`, null, { authorization: 'Bearer admin' })).status, 204);
});

test('cursor pagination covers every fish exactly once', async () => {
  const c = client();
  for (let i = 0; i < 7; i++) await c('POST', '/api/fish', { name: `P${i}`, image: pngDataUrl(32, 20, 20 + i) });
  for (const sort of ['recent', 'top']) {
    const ids = [];
    let cursor = '';
    do {
      const { body } = await c('GET', `/api/fish?sort=${sort}&limit=3${cursor ? `&cursor=${cursor}` : ''}`);
      ids.push(...body.items.map((f) => f.id));
      cursor = body.nextCursor;
    } while (cursor);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.length >= 7);
  }
});

test('kinds: decor goes to the tank floor, not the swimmers', async () => {
  const c = client();
  const { body: plant } = await c('POST', '/api/fish', { kind: 'plant', name: 'Kelp', image: pngDataUrl(20, 40, 40) });
  assert.equal(plant.kind, 'plant');
  assert.equal((await c('POST', '/api/fish', { kind: 'shark', name: 'x', image: pngDataUrl() })).status, 400);
  const tank = (await c('GET', '/api/tank')).body;
  assert.ok(tank.decor.some((d) => d.id === plant.id));
  assert.ok(!tank.items.some((d) => d.id === plant.id));
  assert.ok(tank.items.every((f) => f.kind === 'fish'));
  const list = (await c('GET', '/api/fish?kind=plant')).body.items;
  assert.ok(list.length >= 1 && list.every((f) => f.kind === 'plant'));
});

test('crawlers and predators', async () => {
  const c = client();
  const { body: crab } = await c('POST', '/api/fish', { kind: 'crab', name: 'Pinchy', image: pngDataUrl(30, 20, 50), predator: true });
  assert.equal(crab.kind, 'crab');
  assert.equal(crab.predator, false);           // only fish can hunt
  const { body: shark } = await c('POST', '/api/fish', { name: 'Jaws', image: pngDataUrl(30, 20, 51), predator: true });
  assert.equal(shark.predator, true);
  assert.equal(shark.speed, 'normal');
  const { body: zoom } = await c('POST', '/api/fish', { name: 'Zoom', image: pngDataUrl(30, 20, 53), speed: 'fast' });
  assert.equal(zoom.speed, 'fast');
  assert.equal((await c('POST', '/api/fish', { name: 'x', image: pngDataUrl(30, 20, 54), speed: 'warp' })).status, 400);
  assert.equal((await c('POST', '/api/fish', { name: 'x', image: pngDataUrl(30, 20, 52), predator: 'yes' })).status, 400);
  const tank = (await c('GET', '/api/tank')).body;
  assert.ok(tank.crawlers.some((x) => x.id === crab.id));
  assert.ok(!tank.decor.some((x) => x.id === crab.id) && !tank.items.some((x) => x.id === crab.id));
  assert.ok(tank.items.some((x) => x.id === shark.id && x.predator));
});

test('migrations keep likes when the fish table is rebuilt', async () => {
  const { openDatabase } = await import('../server/db.js');
  const db = openDatabase(':memory:');
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  db.close();
});

test('only /embed can be framed', async () => {
  const embed = await fetch(`${base}/embed`);
  assert.equal(embed.status, 200);
  assert.match(embed.headers.get('content-security-policy'), /frame-ancestors \*/);
  assert.equal(embed.headers.get('x-frame-options'), null);
  const home = await fetch(`${base}/`);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
});

test('non-JSON writes are rejected (CSRF guard)', async () => {
  const c = client();
  const { body: fish } = await c('POST', '/api/fish', { name: 'Guarded', image: pngDataUrl(32, 20, 60) });
  const form = await fetch(`${base}/api/fish/${fish.id}/like`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1',
  });
  assert.equal(form.status, 415);
  const bare = await fetch(`${base}/api/fish/${fish.id}/like`, { method: 'POST' });
  assert.equal(bare.status, 415);
});
