import { transaction } from '../db.js';

/** The only module that knows SQL. Re-implement this for Postgres. */
export function createFishRepo(db) {
  const s = {
    ensureUser: db.prepare('INSERT OR IGNORE INTO users (id, created_at) VALUES (?, ?)'),
    insert: db.prepare(`INSERT INTO fish (id, user_id, kind, predator, speed, name, artist, image_key, created_at)
                        VALUES (:id, :userId, :kind, :predator, :speed, :name, :artist, :imageKey, :createdAt)`),
    byId: db.prepare(`SELECT f.*, EXISTS(SELECT 1 FROM likes l WHERE l.fish_id = f.id AND l.user_id = :viewer) AS liked
                      FROM fish f WHERE f.id = :id`),
    recent: db.prepare(`SELECT f.*, EXISTS(SELECT 1 FROM likes l WHERE l.fish_id = f.id AND l.user_id = :viewer) AS liked
                        FROM fish f
                        WHERE f.status = 'visible' AND (:kinds = '' OR instr(:kinds, ',' || f.kind || ',') > 0)
                          AND (f.created_at < :cAt OR (f.created_at = :cAt AND f.id < :cId))
                        ORDER BY f.created_at DESC, f.id DESC LIMIT :limit`),
    top: db.prepare(`SELECT f.*, EXISTS(SELECT 1 FROM likes l WHERE l.fish_id = f.id AND l.user_id = :viewer) AS liked
                     FROM fish f
                     WHERE f.status = 'visible' AND (:kinds = '' OR instr(:kinds, ',' || f.kind || ',') > 0)
                       AND (f.likes_count < :cLikes
                            OR (f.likes_count = :cLikes AND f.created_at < :cAt)
                            OR (f.likes_count = :cLikes AND f.created_at = :cAt AND f.id < :cId))
                     ORDER BY f.likes_count DESC, f.created_at DESC, f.id DESC LIMIT :limit`),
    byUser: db.prepare(`SELECT f.*, EXISTS(SELECT 1 FROM likes l WHERE l.fish_id = f.id AND l.user_id = :viewer) AS liked
                        FROM fish f WHERE f.user_id = :viewer AND f.status = 'visible'
                        ORDER BY f.created_at DESC LIMIT :limit`),
    likeInsert: db.prepare('INSERT OR IGNORE INTO likes (fish_id, user_id, created_at) VALUES (?, ?, ?)'),
    likeDelete: db.prepare('DELETE FROM likes WHERE fish_id = ? AND user_id = ?'),
    likeCountAdd: db.prepare('UPDATE fish SET likes_count = likes_count + ? WHERE id = ?'),
    reportInsert: db.prepare('INSERT OR IGNORE INTO reports (fish_id, user_id, reason, created_at) VALUES (?, ?, ?, ?)'),
    reportCountInc: db.prepare('UPDATE fish SET reports_count = reports_count + 1 WHERE id = ?'),
    setStatus: db.prepare('UPDATE fish SET status = ? WHERE id = ?'),
    count: db.prepare(`SELECT COUNT(*) AS n FROM fish f WHERE f.status = 'visible' AND (:kinds = '' OR instr(:kinds, ',' || f.kind || ',') > 0)`),
  };

  const BIG = Number.MAX_SAFE_INTEGER;
  const kindList = (kinds) => (kinds.length ? `,${kinds.join(',')},` : '');
  const MAX_ID = '\uffff';

  return {
    ensureUser: (id) => s.ensureUser.run(id, Date.now()),
    insert: (fish) => s.insert.run(fish),
    findById: (id, viewer) => s.byId.get({ id, viewer: viewer ?? '' }) ?? null,
    // `kinds`: [] for every kind, or a list such as ['plant', 'branch'].
    listRecent: ({ viewer, limit, cursor, kinds = [] }) =>
      s.recent.all({ viewer, limit, kinds: kindList(kinds), cAt: cursor?.createdAt ?? BIG, cId: cursor?.id ?? MAX_ID }),
    listTop: ({ viewer, limit, cursor, kinds = [] }) =>
      s.top.all({ viewer, limit, kinds: kindList(kinds), cLikes: cursor?.likes ?? BIG, cAt: cursor?.createdAt ?? BIG, cId: cursor?.id ?? MAX_ID }),
    listByUser: ({ viewer, limit }) => s.byUser.all({ viewer, limit }),
    countVisible: (kinds = []) => s.count.get({ kinds: kindList(kinds) }).n,
    setStatus: (id, status) => s.setStatus.run(status, id),

    /** Toggles a like atomically; returns whether it is now liked. */
    toggleLike: (fishId, userId) => transaction(db, () => {
      const added = s.likeInsert.run(fishId, userId, Date.now()).changes === 1;
      if (!added) s.likeDelete.run(fishId, userId);
      s.likeCountAdd.run(added ? 1 : -1, fishId);
      return added;
    }),

    /** Records a report once per user; returns true if it was new. */
    addReport: (fishId, userId, reason) => transaction(db, () => {
      const added = s.reportInsert.run(fishId, userId, reason, Date.now()).changes === 1;
      if (added) s.reportCountInc.run(fishId);
      return added;
    }),
  };
}
