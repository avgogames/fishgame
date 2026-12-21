import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const env = process.env;

export function loadConfig(overrides = {}) {
  const dataDir = overrides.dataDir ?? env.DATA_DIR ?? path.join(root, 'data');
  return {
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '0.0.0.0',   // 127.0.0.1 when a local reverse proxy fronts the app
    isProd: env.NODE_ENV === 'production',
    dataDir,
    dbFile: overrides.dbFile ?? env.DB_FILE ?? path.join(dataDir, 'fishtank.db'),
    imageDir: overrides.imageDir ?? path.join(dataDir, 'images'),
    publicDir: path.join(root, 'public'),
    // Signs the anonymous identity cookie. MUST be set in production.
    cookieSecret: overrides.cookieSecret ?? env.COOKIE_SECRET ?? crypto.randomBytes(32).toString('hex'),
    adminToken: overrides.adminToken ?? env.ADMIN_TOKEN ?? null,
    // Which sites may embed /embed in an iframe (CSP frame-ancestors). '*' = anyone.
    embedAncestors: overrides.embedAncestors ?? env.EMBED_ALLOWED_ORIGINS ?? '*',
    reportHideThreshold: Number(env.REPORT_HIDE_THRESHOLD ?? 3),
    maxImageBytes: 300 * 1024,
    tankSize: 40,
    decorSize: 30,
    crawlerSize: 20,
    createRate: { capacity: overrides.createCapacity ?? 5, perMs: 60_000 },
    ...overrides,
  };
}
