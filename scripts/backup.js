/**
 * Consistent snapshot of the live database (safe while the server runs):
 * writes <DATA_DIR>/backups/latest.db using SQLite's VACUUM INTO.
 * Drawings in <DATA_DIR>/images are immutable files, so copying them is enough.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../server/config.js';

const config = loadConfig();
const dir = path.join(config.dataDir, 'backups');
fs.mkdirSync(dir, { recursive: true });
const out = path.join(dir, 'latest.db');
fs.rmSync(out, { force: true });

const db = new DatabaseSync(config.dbFile, { readOnly: true });
db.exec(`VACUUM INTO '${out.replaceAll("'", "''")}'`);
const n = db.prepare('SELECT COUNT(*) AS n FROM fish').get().n;
db.close();
console.log(`Backed up ${n} item(s) to ${out}`);
