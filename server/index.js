import http from 'node:http';
import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { attachRealtime } from './realtime.js';

const config = loadConfig();
if (config.isProd && !process.env.COOKIE_SECRET) {
  console.error('COOKIE_SECRET must be set in production');
  process.exit(1);
}

const { app, bus, close } = createApp(config);
const server = http.createServer(app);
const realtime = attachRealtime(server, bus);

server.listen(config.port, config.host, () => console.log(`🐟 FishTank listening on ${config.host}:${config.port} (${config.isProd ? 'production' : 'development'})`));

function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  realtime.close();
  server.close(() => { close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
