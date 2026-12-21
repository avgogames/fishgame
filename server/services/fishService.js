import crypto from 'node:crypto';
import { HttpError } from '../middleware/errors.js';
import { cleanText, decodePng } from '../validation.js';

/** Business rules. Knows nothing about HTTP or SQL. */
export const KINDS = ['fish', 'plant', 'branch', 'decor', 'crab', 'starfish'];
// How the tank uses each kind: swimmers, floor scenery, and creatures that crawl on the sand.
export const GROUPS = { swimmers: ['fish'], decor: ['plant', 'branch', 'decor'], crawlers: ['crab', 'starfish'] };
export const SPEEDS = ['slow', 'normal', 'fast'];
function cleanSpeed(speed) {
  if (speed == null || speed === '') return 'normal';
  if (!SPEEDS.includes(speed)) throw new HttpError(400, 'invalid_input', `speed must be one of ${SPEEDS.join(', ')}`);
  return speed;
}

function cleanKind(kind) {
  if (kind == null || kind === '') return 'fish';
  if (!KINDS.includes(kind)) throw new HttpError(400, 'invalid_input', `kind must be one of ${KINDS.join(', ')}`);
  return kind;
}

export function createFishService({ repo, storage, bus, config }) {
  const toDto = (row, viewer) => ({
    id: row.id,
    kind: row.kind,
    predator: Boolean(row.predator),
    speed: row.speed,
    name: row.name,
    artist: row.artist,
    imageUrl: storage.publicUrl(row.image_key),
    likes: row.likes_count,
    likedByMe: Boolean(row.liked),
    mine: row.user_id === viewer,
    createdAt: row.created_at,
  });
  // Public version for broadcasts: no viewer-specific fields.
  const toPublic = (row) => { const { likedByMe, mine, ...rest } = toDto(row, null); return rest; };

  const encodeCursor = (row) => Buffer.from(JSON.stringify(
    { createdAt: row.created_at, id: row.id, likes: row.likes_count })).toString('base64url');
  const decodeCursor = (raw) => {
    if (!raw) return null;
    try {
      const c = JSON.parse(Buffer.from(String(raw), 'base64url').toString());
      if (typeof c.createdAt === 'number' && typeof c.id === 'string' && typeof c.likes === 'number') return c;
    } catch { /* fallthrough */ }
    throw new HttpError(400, 'invalid_cursor', 'invalid cursor');
  };

  function getVisible(id, viewer) {
    const row = repo.findById(id, viewer);
    if (!row || row.status !== 'visible') throw new HttpError(404, 'not_found', 'fish not found');
    return row;
  }

  return {
    ensureUser: (id) => repo.ensureUser(id),

    async create({ userId, kind, predator, speed, name, artist, image }) {
      const fish = {
        id: crypto.randomUUID(),
        userId,
        kind: cleanKind(kind),
        predator: 0,
        speed: cleanSpeed(speed),
        name: cleanText(name, { field: 'name', max: 24 }),
        artist: cleanText(artist, { field: 'artist', max: 24, fallback: 'Anonymous' }),
        createdAt: Date.now(),
      };
      if (predator != null && typeof predator !== 'boolean') throw new HttpError(400, 'invalid_input', 'predator must be true or false');
      fish.predator = predator && fish.kind === 'fish' ? 1 : 0;   // only fish hunt
      const png = decodePng(image, config.maxImageBytes);
      // Hook: run an "is this a fish?" / NSFW classifier here before storing.
      fish.imageKey = await storage.save(png);
      repo.insert(fish);
      const row = repo.findById(fish.id, userId);
      bus.publish('fish.created', toPublic(row));
      return toDto(row, userId);
    },

    get: (id, viewer) => toDto(getVisible(id, viewer), viewer),

    list({ viewer, sort, limit, cursor, kind }) {
      const c = decodeCursor(cursor);
      const kinds = kind ? [cleanKind(kind)] : [];
      const rows = sort === 'top'
        ? repo.listTop({ viewer, limit: limit + 1, cursor: c, kinds })
        : repo.listRecent({ viewer, limit: limit + 1, cursor: c, kinds });
      const page = rows.slice(0, limit);
      return {
        items: page.map((r) => toDto(r, viewer)),
        nextCursor: rows.length > limit ? encodeCursor(page.at(-1)) : null,
      };
    },

    mine: (viewer) => repo.listByUser({ viewer, limit: 50 }).map((r) => toDto(r, viewer)),

    /**
     * A tank mixes the newest items with all-time favourites. Fish swim;
     * everything else (plants, branches, decor) sits on the floor.
     */
    tank({ viewer, limit }) {
      const pick = (kinds, n) => {
        const top = repo.listTop({ viewer, limit: Math.ceil(n / 2), cursor: null, kinds });
        const recent = repo.listRecent({ viewer, limit: n, cursor: null, kinds });
        const seen = new Map();
        for (const r of [...top, ...recent]) if (!seen.has(r.id) && seen.size < n) seen.set(r.id, r);
        return [...seen.values()].map((r) => toDto(r, viewer));
      };
      return {
        items: pick(GROUPS.swimmers, limit),
        decor: pick(GROUPS.decor, config.decorSize),
        crawlers: pick(GROUPS.crawlers, config.crawlerSize),
        total: repo.countVisible(GROUPS.swimmers),
      };
    },

    toggleLike(id, viewer) {
      getVisible(id, viewer);
      const liked = repo.toggleLike(id, viewer);
      const row = repo.findById(id, viewer);
      bus.publish('fish.updated', { id, likes: row.likes_count });
      return { liked, likes: row.likes_count };
    },

    report(id, viewer, reason) {
      const row = getVisible(id, viewer);
      if (row.user_id === viewer) throw new HttpError(400, 'invalid_input', 'you cannot report your own fish');
      const cleanReason = cleanText(reason, { field: 'reason', max: 200, fallback: null });
      const added = repo.addReport(id, viewer, cleanReason);
      if (added && row.reports_count + 1 >= config.reportHideThreshold) {
        repo.setStatus(id, 'hidden');
        bus.publish('fish.removed', { id });
      }
      return { reported: true };
    },

    remove(id, viewer, { isAdmin }) {
      const row = getVisible(id, viewer);
      if (!isAdmin && row.user_id !== viewer) throw new HttpError(403, 'forbidden', 'not your fish');
      repo.setStatus(id, 'hidden');
      bus.publish('fish.removed', { id });
    },
  };
}
