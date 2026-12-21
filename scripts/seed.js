/**
 * Seeds the tank with 20 sample sea creatures.
 *   npm run seed            # adds any sample animals that are missing
 *   npm run seed -- --png   # also writes the PNGs to data/samples/ for inspection
 * Safe to run repeatedly: animals already seeded (by name) are skipped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db.js';
import { createDiskStorage } from '../server/storage.js';
import { createEventBus } from '../server/events.js';
import { createFishRepo } from '../server/repositories/fishRepo.js';
import { createFishService } from '../server/services/fishService.js';
import { rasterize } from './raster.js';
import { ANIMALS } from './animals.js';

const SEED_USER = '00000000-0000-4000-8000-000000000000';
const ARTIST = 'FishTank Crew';

const config = loadConfig();
const db = openDatabase(config.dbFile);
const repo = createFishRepo(db);
const service = createFishService({ repo, storage: createDiskStorage(config.imageDir), bus: createEventBus(), config });
const writePng = process.argv.includes('--png');

repo.ensureUser(SEED_USER);
const existing = new Set(repo.listByUser({ viewer: SEED_USER, limit: 1000 }).map((f) => f.name));

let added = 0;
for (const animal of ANIMALS) {
  if (existing.has(animal.name)) continue;
  const png = rasterize(animal.w, animal.h, animal.shapes);
  if (writePng) {
    const dir = path.join(config.dataDir, 'samples');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${animal.name.replace(/\W+/g, '-').toLowerCase()}.png`), png);
  }
  await service.create({
    userId: SEED_USER, name: animal.name, artist: ARTIST,
    image: `data:image/png;base64,${png.toString('base64')}`,
  });
  added++;
  console.log(`  + ${animal.name}`);
}

console.log(`Seeded ${added} new animal(s); ${ANIMALS.length - added} already present.`);
db.close();
