import { HttpError } from './errors.js';

/**
 * Token-bucket limiter keyed by user id (falls back to IP).
 * In-memory: swap the Map for Redis when running multiple instances.
 */
export function rateLimit({ capacity, perMs, name = 'default' }) {
  const buckets = new Map();
  const refillPerMs = capacity / perMs;

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets) if (now - b.updated > perMs * 2) buckets.delete(k);
  }, perMs);
  sweep.unref();

  return (req, res, next) => {
    const key = `${name}:${req.userId ?? req.ip}`;
    const now = Date.now();
    const b = buckets.get(key) ?? { tokens: capacity, updated: now };
    b.tokens = Math.min(capacity, b.tokens + (now - b.updated) * refillPerMs);
    b.updated = now;
    buckets.set(key, b);
    if (b.tokens < 1) {
      res.set('Retry-After', String(Math.ceil((1 - b.tokens) / refillPerMs / 1000)));
      return next(new HttpError(429, 'rate_limited', 'slow down a little — try again shortly'));
    }
    b.tokens -= 1;
    next();
  };
}
