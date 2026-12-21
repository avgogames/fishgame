import { api } from './api.js';
import { connectRealtime } from './realtime.js';
import { Tank } from './tank.js';
import { DrawPad, COLORS } from './drawPad.js';
import { SoundEngine } from './audio.js';

const $ = (sel) => document.querySelector(sel);

// ---------- embed mode ----------
// /embed?controls=0&music=1 runs inside an iframe on another site.
const params = new URLSearchParams(location.search);
const EMBED = location.pathname === '/embed';
if (EMBED) {
  document.body.classList.add('embed');
  if (params.get('controls') === '0') document.body.classList.add('no-controls');
  const badge = $('#embed-badge');
  badge.href = location.origin + '/';
  badge.hidden = false;
}

// ---------- helpers ----------
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const units = [[60, 'min'], [24, 'h'], [30, 'd'], [12, 'mo']];
  let v = s / 60;
  for (let i = 0; i < units.length; i++) {
    const next = units[i + 1]?.[0];
    if (!next || v < next) return `${Math.floor(v)}${units[i][1]} ago`;
    v /= next;
  }
  return `${Math.floor(v)}y ago`;
}

document.addEventListener('click', (e) => {
  const closer = e.target.closest('[data-close]');
  if (!closer) return;
  const dialog = closer.closest('dialog');
  if (dialog) dialog.close(); else closer.closest('.card').hidden = true;
});
// Clicking the backdrop closes a dialog.
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

// ---------- tank ----------
const tank = new Tank($('#tank'));
let totalFish = 0;
let myClientId = null;

function refreshCounts() {
  $('#fish-count').textContent = totalFish;
  $('#empty-hint').hidden = tank.count > 0;
}

async function loadTank() {
  try {
    const { items, decor, crawlers, total } = await api.tank();
    tank.setItems(items, decor, crawlers);
    totalFish = total;
    refreshCounts();
  } catch (err) {
    toast('Could not load the tank. Retrying…');
    setTimeout(loadTank, 5000);
  }
}

const LABEL = { fish: '🐟', plant: '🌿', branch: '🪵', decor: '🏰', crab: '🦀', starfish: '⭐' };

const realtime = connectRealtime((event) => {
  const { type, payload } = event;
  if (type === 'hello') { $('#online').textContent = payload.online; myClientId = payload.clientId; }
  if (type === 'fish.created' && !tank.has(payload.id)) {
    if (payload.kind === 'fish') totalFish++;
    tank.add(payload);
    toast(`${LABEL[payload.kind] ?? '✨'} ${payload.name} was just added to the tank!`);
  }
  if (type === 'fish.updated') {
    tank.updateItem(payload.id, { likes: payload.likes });
    if (cardFish?.id === payload.id) { cardFish.likes = payload.likes; renderCard(); }
  }
  if (type === 'fish.removed' && tank.has(payload.id)) {
    if (tank.isFish(payload.id)) totalFish = Math.max(0, totalFish - 1);
    tank.remove(payload.id);
    if (cardFish?.id === payload.id) $('#fish-card').hidden = true;
  }
  // Food dropped by someone else: positions are fractions of the tank.
  if (type === 'tank.fed' && payload.from !== myClientId) tank.dropFood(payload.x * innerWidth, payload.y * innerHeight);
  refreshCounts();
}, (status) => { if (status === 'open') loadTank(); }); // resync after reconnects

// ---------- sound ----------
// Embeds stay quiet unless the site owner asked for music (music=1); effects still play after a click.
const sound = new SoundEngine({ musicDefault: !EMBED || params.get('music') === '1' });
tank.onSound = (type, o) => {
  if (type === 'eat') sound.eat(o.pan);
  else if (type === 'swim') sound.swim(o.pan, o.size);
  else if (type === 'bump') sound.bump(o.pan, o.strength);
  else if (type === 'drop') sound.drop(o.pan);
  else if (type === 'chomp') sound.chomp(o.pan);
  else if (type === 'die') sound.die(o.pan);
  else if (type === 'rustle') sound.rustle(o.pan);
  else if (type === 'scuttle') sound.scuttle(o.pan);
};
tank.onEvent = (type, fish, predator) => {
  if (type === 'died') toast(`💀 ${fish.name} ate too much! It'll be back in a bit — go easy on the food.`);
  if (type === 'eaten') toast(`🦈 ${predator.name} ate ${fish.name}! It'll swim back soon.`);
};
// Browsers only allow audio after a gesture: start on the first interaction.
addEventListener('pointerdown', () => sound.unlock(), { capture: true });
addEventListener('keydown', () => sound.unlock(), { capture: true });

function syncSoundButtons() {
  $('#toggle-music').setAttribute('aria-pressed', String(sound.musicOn));
  $('#toggle-sfx').setAttribute('aria-pressed', String(sound.sfxOn));
  $('#toggle-sfx').textContent = sound.sfxOn ? '🔊' : '🔇';
}
syncSoundButtons();
$('#toggle-music').addEventListener('click', () => { sound.setMusic(!sound.musicOn); syncSoundButtons(); });
$('#toggle-sfx').addEventListener('click', () => { sound.setSfx(!sound.sfxOn); syncSoundButtons(); });

// ---------- feeding ----------
function feedAt(x, y) {
  tank.dropFood(x, y);
  realtime.send('feed', { x: Math.min(1, Math.max(0, x / innerWidth)), y: Math.min(1, Math.max(0, y / innerHeight)) });
}
tank.onWaterClick = (x, y) => feedAt(x, y);
$('#feed').addEventListener('click', () => {
  if (!tank.sprites.size) { toast('No fish to feed yet — draw one!'); return; }
  for (let i = 0; i < 3; i++) setTimeout(() => feedAt(innerWidth * (0.15 + Math.random() * 0.7), 80), i * 250);
});

// ---------- fish card ----------
let cardFish = null;

function renderCard() {
  const f = cardFish;
  $('#card-img').src = f.imageUrl;
  $('#card-img').alt = f.name;
  $('#card-name').textContent = f.name;
  $('#card-artist').textContent = f.artist;
  $('#card-age').textContent = timeAgo(f.createdAt);
  $('#card-tags').textContent = f.kind === 'fish'
    ? [f.predator ? '🦈 Predator' : '', { slow: '🐢 Slow', fast: '⚡ Fast' }[f.speed] ?? ''].filter(Boolean).join(' · ')
    : '';
  $('#card-likes').textContent = f.likes;
  $('#card-like').classList.toggle('on', f.likedByMe);
  $('#card-report').hidden = f.mine;
  $('#card-delete').hidden = !f.mine;
}

async function openCard(fish) {
  cardFish = { ...fish };
  renderCard();
  $('#fish-card').hidden = false;
  try { cardFish = await api.get(fish.id); renderCard(); } catch { /* keep the cached version */ }
}
tank.onItemClick = openCard;

$('#card-like').addEventListener('click', async () => {
  try {
    const { liked, likes } = await api.like(cardFish.id);
    Object.assign(cardFish, { likedByMe: liked, likes });
    tank.updateItem(cardFish.id, { likes });
    renderCard();
  } catch (err) { toast(err.message); }
});

$('#card-report').addEventListener('click', async () => {
  if (!confirm(`Report "${cardFish.name}" as inappropriate?`)) return;
  try { await api.report(cardFish.id); toast('Thanks — reported.'); $('#fish-card').hidden = true; }
  catch (err) { toast(err.message); }
});

$('#card-delete').addEventListener('click', async () => {
  if (!confirm(`Remove "${cardFish.name}" from the tank?`)) return;
  try { await api.remove(cardFish.id); if (tank.isFish(cardFish.id)) totalFish--; tank.remove(cardFish.id); refreshCounts(); $('#fish-card').hidden = true; toast('Removed from the tank.'); }
  catch (err) { toast(err.message); }
});

// ---------- drawing ----------
const pad = new DrawPad($('#pad'));
const KIND_TEXT = {
  fish: { hint: 'Draw it facing <strong>right →</strong> so it swims the right way.', label: 'Fish name', placeholder: 'Sir Bubbles' },
  plant: { hint: 'Draw it <strong>standing up</strong> — its bottom gets planted in the sand, and it will sway.', label: 'Plant name', placeholder: 'Wiggly Kelp' },
  branch: { hint: 'Draw a branch or driftwood. Its <strong>bottom edge</strong> rests on the sand.', label: 'Branch name', placeholder: 'Old Driftwood' },
  decor: { hint: 'A castle, treasure chest, rock, shell… Its <strong>bottom edge</strong> sits on the sand.', label: 'Decoration name', placeholder: 'Sunken Castle' },
  crab: { hint: 'Draw your crab from the front. It will <strong>scuttle sideways</strong> along the sand and pick up sunken food.', label: 'Crab name', placeholder: 'Mr Pinchy' },
  starfish: { hint: 'Draw a starfish. It <strong>creeps slowly</strong> over the sand and nibbles food that sinks.', label: 'Starfish name', placeholder: 'Patty' },
};
let drawSpeed = 'normal';
$('#speed-picker').addEventListener('click', (e) => {
  const b = e.target.closest('.tab'); if (!b) return;
  drawSpeed = b.dataset.speed;
  for (const x of document.querySelectorAll('#speed-picker .tab')) x.classList.toggle('selected', x === b);
});
let drawKind = 'fish';

function setKind(kind) {
  drawKind = kind;
  for (const b of document.querySelectorAll('#kind-picker .tab')) b.classList.toggle('selected', b.dataset.kind === kind);
  const t = KIND_TEXT[kind];
  $('#draw-hint').innerHTML = t.hint;  // static strings above, never user input
  $('#name-label').textContent = t.label;
  $('#fish-name').placeholder = t.placeholder;
  $('#fish-options').hidden = kind !== 'fish';   // speed and predator only apply to fish
}
setKind('fish');
$('#kind-picker').addEventListener('click', (e) => { const b = e.target.closest('.tab'); if (b) setKind(b.dataset.kind); });

const palette = $('#palette');
for (const color of COLORS) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'swatch'; b.dataset.color = color;
  b.style.background = color;
  b.setAttribute('aria-label', color);
  palette.append(b);
}
palette.firstChild.classList.add('selected');

function setTool(tool) {
  pad.tool = tool;
  for (const b of document.querySelectorAll('#tools .tool')) b.classList.toggle('selected', b.dataset.tool === tool);
  $('#pad').classList.toggle('fill-mode', tool === 'fill');
}
$('#tools').addEventListener('click', (e) => { const b = e.target.closest('.tool'); if (b) setTool(b.dataset.tool); });

palette.addEventListener('click', (e) => {
  const b = e.target.closest('.swatch'); if (!b) return;
  palette.querySelector('.selected')?.classList.remove('selected');
  b.classList.add('selected');
  pad.color = b.dataset.color;
  if (pad.tool === 'eraser') setTool('brush');
});
document.querySelector('.sizes').addEventListener('click', (e) => {
  const b = e.target.closest('.size'); if (!b) return;
  document.querySelector('.size.selected')?.classList.remove('selected');
  b.classList.add('selected');
  pad.size = Number(b.dataset.size);
  if (pad.tool === 'fill') setTool('brush');
});
$('#tool-undo').addEventListener('click', () => pad.undo());
$('#tool-clear').addEventListener('click', () => pad.clear());

const ARTIST_KEY = 'fishtank.artist';
$('#open-draw').addEventListener('click', () => {
  $('#draw-error').textContent = '';
  $('#fish-artist').value = localStorage.getItem(ARTIST_KEY) ?? '';
  $('#draw-dialog').showModal();
});

$('#draw-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#draw-error');
  const image = pad.export();
  if (!image) { err.textContent = 'Draw something first!'; return; }
  const name = $('#fish-name').value.trim();
  if (!name) { err.textContent = 'Give it a name.'; return; }
  const artist = $('#fish-artist').value.trim();
  const btn = $('#draw-submit');
  btn.disabled = true; err.textContent = '';
  try {
    const extra = drawKind === 'fish' ? { speed: drawSpeed, predator: $('#fish-predator').checked } : {};
    const item = await api.create({ kind: drawKind, name, artist, image, ...extra });
    localStorage.setItem(ARTIST_KEY, artist);
    if (!tank.has(item.id)) { if (item.kind === 'fish') totalFish++; tank.add(item); }
    refreshCounts();
    pad.clear(); $('#fish-name').value = '';
    $('#draw-dialog').close();
    $('#fish-predator').checked = false;
    toast(item.kind === 'fish' ? `${item.name} is swimming! 🎉` : `${item.name} is in the tank! ${LABEL[item.kind]}`);
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
  }
});

// ---------- gallery ----------
const gallery = { sort: 'recent', cursor: null, loading: false };

function galleryItem(f) {
  const li = document.createElement('li');
  const img = Object.assign(document.createElement('img'), { src: f.imageUrl, alt: f.name, loading: 'lazy' });
  const name = Object.assign(document.createElement('strong'), { textContent: f.name });
  const meta = Object.assign(document.createElement('p'), { className: 'muted', textContent: `${LABEL[f.kind] ?? ''} ${f.artist} · ♥ ${f.likes}` });
  li.append(img, name, meta);
  li.addEventListener('click', () => { $('#gallery-dialog').close(); openCard(f); });
  return li;
}

async function loadGallery(reset) {
  if (gallery.loading) return;
  gallery.loading = true;
  const grid = $('#gallery-grid');
  if (reset) { grid.replaceChildren(); gallery.cursor = null; }
  try {
    const { items, nextCursor } = gallery.sort === 'mine'
      ? { ...(await api.mine()), nextCursor: null }
      : await api.list({ sort: gallery.sort, cursor: gallery.cursor });
    grid.append(...items.map(galleryItem));
    if (!grid.children.length) {
      grid.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'No fish here yet.' }));
    }
    gallery.cursor = nextCursor;
    $('#gallery-more').hidden = !nextCursor;
  } catch (err) { toast(err.message); }
  finally { gallery.loading = false; }
}

$('#open-gallery').addEventListener('click', () => { $('#gallery-dialog').showModal(); loadGallery(true); });
$('#gallery-more').addEventListener('click', () => loadGallery(false));
document.querySelector('#gallery-dialog .tabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab'); if (!tab) return;
  document.querySelector('#gallery-dialog .tab.selected')?.classList.remove('selected');
  tab.classList.add('selected');
  gallery.sort = tab.dataset.sort;
  loadGallery(true);
});

// ---------- embed code generator ----------
function embedSize(value, fallback) {
  const v = String(value).trim();
  return /^\d{2,4}(px|%)?$/.test(v) ? v.replace(/px$/, '') : fallback;
}

function buildEmbed() {
  const width = embedSize($('#embed-width').value, '100%');
  const height = embedSize($('#embed-height').value, '500');
  const q = new URLSearchParams();
  if (!$('#embed-controls').checked) q.set('controls', '0');
  if ($('#embed-music').checked) q.set('music', '1');
  const src = `${location.origin}/embed${q.size ? `?${q}` : ''}`;
  $('#embed-preview').href = src;
  return `<iframe src="${src}" title="FishTank — a live shared aquarium" width="${width}" height="${height}" `
    + 'style="border:0;border-radius:12px;max-width:100%" loading="lazy" allow="autoplay" '
    + 'referrerpolicy="strict-origin-when-cross-origin"></iframe>';
}
const refreshEmbed = () => { $('#embed-code').value = buildEmbed(); };
for (const id of ['#embed-width', '#embed-height', '#embed-controls', '#embed-music']) $(id).addEventListener('input', refreshEmbed);

$('#open-embed').addEventListener('click', () => { refreshEmbed(); $('#embed-dialog').showModal(); $('#embed-code').select(); });
$('#embed-code').addEventListener('focus', (e) => e.target.select());
$('#embed-copy').addEventListener('click', async () => {
  const code = $('#embed-code');
  try { await navigator.clipboard.writeText(code.value); }
  catch { code.select(); document.execCommand('copy'); }   // older browsers / non-secure origins
  $('#embed-copy').textContent = 'Copied! ✓';
  setTimeout(() => { $('#embed-copy').textContent = 'Copy code'; }, 1800);
});
