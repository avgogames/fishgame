import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Append-only list. Each entry runs once; PRAGMA user_version tracks progress.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id          TEXT PRIMARY KEY,
    created_at  INTEGER NOT NULL
  );
  CREATE TABLE fish (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id),
    name          TEXT NOT NULL,
    artist        TEXT NOT NULL,
    image_key     TEXT NOT NULL,
    likes_count   INTEGER NOT NULL DEFAULT 0,
    reports_count INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden')),
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX idx_fish_status_created ON fish(status, created_at DESC);
  CREATE INDEX idx_fish_status_likes   ON fish(status, likes_count DESC);
  CREATE INDEX idx_fish_user           ON fish(user_id, created_at DESC);
  CREATE TABLE likes (
    fish_id    TEXT NOT NULL REFERENCES fish(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (fish_id, user_id)
  );
  CREATE TABLE reports (
    fish_id    TEXT NOT NULL REFERENCES fish(id) ON DELETE CASCADE,
    user_id    TEXT NOT NULL REFERENCES users(id),
    reason     TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (fish_id, user_id)
  );
  `,
  // v2: tanks hold more than fish — plants, branches and decorations sit on the floor.
  `
  ALTER TABLE fish ADD COLUMN kind TEXT NOT NULL DEFAULT 'fish'
    CHECK (kind IN ('fish','plant','branch','decor'));
  CREATE INDEX idx_fish_kind_status_created ON fish(kind, status, created_at DESC);
  `,
  // v3: crabs and starfish crawl on the sand; fish can be predators and slow/normal/fast.
  // SQLite can't change a CHECK constraint in place, so the table is rebuilt.
  `
  CREATE TABLE fish_v3 (
    id            TEXT PRIMARY KEY,
    user_id       TEXT NOT NULL REFERENCES users(id),
    kind          TEXT NOT NULL DEFAULT 'fish'
                  CHECK (kind IN ('fish','plant','branch','decor','crab','starfish')),
    predator      INTEGER NOT NULL DEFAULT 0 CHECK (predator IN (0, 1)),
    speed         TEXT NOT NULL DEFAULT 'normal' CHECK (speed IN ('slow','normal','fast')),
    name          TEXT NOT NULL,
    artist        TEXT NOT NULL,
    image_key     TEXT NOT NULL,
    likes_count   INTEGER NOT NULL DEFAULT 0,
    reports_count INTEGER NOT NULL DEFAULT 0,
    status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden')),
    created_at    INTEGER NOT NULL
  );
  INSERT INTO fish_v3 (id, user_id, kind, name, artist, image_key, likes_count, reports_count, status, created_at)
    SELECT id, user_id, kind, name, artist, image_key, likes_count, reports_count, status, created_at FROM fish;
  DROP TABLE fish;
  ALTER TABLE fish_v3 RENAME TO fish;
  CREATE INDEX idx_fish_status_created ON fish(status, created_at DESC);
  CREATE INDEX idx_fish_status_likes   ON fish(status, likes_count DESC);
  CREATE INDEX idx_fish_user           ON fish(user_id, created_at DESC);
  CREATE INDEX idx_fish_kind_status_created ON fish(kind, status, created_at DESC);
  `,
];

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

function migrate(db) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  if (current >= MIGRATIONS.length) return;
  // Table rebuilds must not cascade-delete likes/reports, so FKs are off while
  // migrating (this pragma can't change inside a transaction) and checked after.
  db.exec('PRAGMA foreign_keys = OFF');
  for (let v = current; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  db.exec('PRAGMA foreign_keys = ON');
  const broken = db.prepare('PRAGMA foreign_key_check').all();
  if (broken.length) throw new Error(`foreign key check failed after migration: ${JSON.stringify(broken)}`);
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
