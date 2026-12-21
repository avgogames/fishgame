import crypto from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from '../middleware/rateLimit.js';
import { assertId, clampInt } from '../validation.js';

/** HTTP layer: parse/validate input, call the service, shape the response. */
export function fishRoutes({ service, config }) {
  const r = Router();
  const createLimiter = rateLimit({ ...config.createRate, name: 'create' });
  const actionLimiter = rateLimit({ capacity: 60, perMs: 60_000, name: 'action' });

  const isAdmin = (req) => {
    if (!config.adminToken) return false;
    const given = Buffer.from(req.get('authorization')?.replace(/^Bearer /, '') ?? '');
    const expected = Buffer.from(config.adminToken);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  };

  r.get('/tank', (req, res) => {
    res.json(service.tank({ viewer: req.userId, limit: clampInt(req.query.limit, { min: 1, max: 100, fallback: config.tankSize }) }));
  });

  r.get('/fish', (req, res) => {
    res.json(service.list({
      viewer: req.userId,
      sort: req.query.sort === 'top' ? 'top' : 'recent',
      limit: clampInt(req.query.limit, { min: 1, max: 50, fallback: 20 }),
      cursor: req.query.cursor,
      kind: req.query.kind,
    }));
  });

  r.get('/fish/mine', (req, res) => res.json({ items: service.mine(req.userId) }));

  r.get('/fish/:id', (req, res) => res.json(service.get(assertId(req.params.id), req.userId)));

  r.post('/fish', createLimiter, async (req, res) => {
    const { kind, predator, speed, name, artist, image } = req.body ?? {};
    res.status(201).json(await service.create({ userId: req.userId, kind, predator, speed, name, artist, image }));
  });

  r.post('/fish/:id/like', actionLimiter, (req, res) => {
    res.json(service.toggleLike(assertId(req.params.id), req.userId));
  });

  r.post('/fish/:id/report', actionLimiter, (req, res) => {
    res.json(service.report(assertId(req.params.id), req.userId, req.body?.reason));
  });

  r.delete('/fish/:id', (req, res) => {
    service.remove(assertId(req.params.id), req.userId, { isAdmin: isAdmin(req) });
    res.status(204).end();
  });

  return r;
}
