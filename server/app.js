import express from 'express';
import { openDatabase } from './db.js';
import { createEventBus } from './events.js';
import { createDiskStorage } from './storage.js';
import { createFishRepo } from './repositories/fishRepo.js';
import { createFishService } from './services/fishService.js';
import { fishRoutes } from './routes/fish.js';
import { identity } from './middleware/identity.js';
import { errorHandler, notFound, HttpError } from './middleware/errors.js';

/** Composition root: builds every dependency and wires the Express app. */
export function createApp(config) {
  const db = openDatabase(config.dbFile);
  const bus = createEventBus();
  const storage = createDiskStorage(config.imageDir);
  const repo = createFishRepo(db);
  const service = createFishService({ repo, storage, bus, config });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Only /embed may be framed by other sites; everything else refuses framing.
  app.use((req, res, next) => {
    const embeddable = req.path === '/embed';
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': embeddable ? 'strict-origin-when-cross-origin' : 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; style-src 'self'; script-src 'self'; "
        + `frame-ancestors ${embeddable ? config.embedAncestors : "'none'"}`,
    });
    if (!embeddable) res.set('X-Frame-Options', 'DENY');
    next();
  });

  // The embed is the same single-page app; the client switches to embed mode by path.
  app.get('/embed', (req, res) => res.sendFile('index.html', { root: config.publicDir }));

  app.use('/images', express.static(storage.dir, { immutable: true, maxAge: '365d', fallthrough: false }));
  app.use(express.static(config.publicDir, { maxAge: config.isProd ? '1h' : 0 }));

  app.get('/api/health', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, uptime: process.uptime() });
  });

  // CSRF guard: state-changing API calls must be JSON. Browsers can't send a
  // cross-site JSON request without a CORS preflight, which this API never allows.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.is('application/json')) return next();
    next(new HttpError(415, 'unsupported_media_type', 'requests must be JSON'));
  });

  app.use('/api', express.json({ limit: '512kb' }), identity({
    secret: config.cookieSecret,
    isProd: config.isProd,
    ensureUser: service.ensureUser,
  }), fishRoutes({ service, config }));

  app.use(notFound);
  app.use(errorHandler);

  return { app, bus, close: () => db.close() };
}
