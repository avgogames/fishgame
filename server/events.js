import { EventEmitter } from 'node:events';

/**
 * In-process event bus. Services publish domain events; realtime.js fans them out.
 * To run several instances, replace with a Redis pub/sub implementation that
 * exposes the same publish/subscribe API.
 */
export function createEventBus() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  return {
    publish: (type, payload) => emitter.emit('event', { type, payload }),
    subscribe: (fn) => {
      emitter.on('event', fn);
      return () => emitter.off('event', fn);
    },
  };
}
