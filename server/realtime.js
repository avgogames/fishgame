import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const FEED_PER_SEC = 4;   // per connection; extra feed messages are dropped

/**
 * WebSocket endpoint at /ws.
 * Server → client: domain events from the bus, plus `tank.fed`.
 * Client → server: `{ type: 'feed', payload: { x, y } }` with x, y in 0..1
 * (fractions of the tank, so every screen size agrees on where food lands).
 * Feeding goes through the bus too, so it reaches every instance once the bus is Redis.
 */
export function attachRealtime(httpServer, bus) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 1024 });

  wss.on('connection', (socket) => {
    socket.id = crypto.randomUUID();
    socket.isAlive = true;
    socket.feed = { tokens: FEED_PER_SEC, at: Date.now() };
    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('message', (raw) => handleMessage(socket, raw));
    socket.send(JSON.stringify({ type: 'hello', payload: { online: wss.clients.size, clientId: socket.id } }));
  });

  function handleMessage(socket, raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg?.type !== 'feed') return;
    const { x, y } = msg.payload ?? {};
    if (![x, y].every((v) => typeof v === 'number' && v >= 0 && v <= 1)) return;
    const now = Date.now();
    const b = socket.feed;
    b.tokens = Math.min(FEED_PER_SEC, b.tokens + ((now - b.at) / 1000) * FEED_PER_SEC);
    b.at = now;
    if (b.tokens < 1) return;
    b.tokens -= 1;
    bus.publish('tank.fed', { x, y, from: socket.id });
  }

  const unsubscribe = bus.subscribe((event) => {
    const msg = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) client.send(msg);
    }
  });

  // Drop dead connections so the client set doesn't leak.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive) { socket.terminate(); continue; }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30_000);

  return {
    close() {
      clearInterval(heartbeat);
      unsubscribe();
      for (const c of wss.clients) c.terminate();
      wss.close();
    },
  };
}
