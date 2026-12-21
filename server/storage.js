import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Image storage adapter. Keys are content hashes, so images are immutable and
 * cacheable forever. An S3/R2 adapter only needs save() and publicUrl().
 */
export function createDiskStorage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return {
    async save(buffer) {
      const key = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 32);
      const file = path.join(dir, `${key}.png`);
      if (!fs.existsSync(file)) await fs.promises.writeFile(file, buffer);
      return key;
    },
    publicUrl: (key) => `/images/${key}.png`,
    dir,
  };
}
