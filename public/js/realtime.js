/** WebSocket client with exponential-backoff reconnect. */
export function connectRealtime(onEvent, onStatus = () => {}) {
  let delay = 1000;
  let socket;
  let stopped = false;

  function open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    socket = new WebSocket(`${proto}://${location.host}/ws`);
    socket.onopen = () => { delay = 1000; onStatus('open'); };
    socket.onmessage = (e) => {
      try { onEvent(JSON.parse(e.data)); } catch (err) { console.warn('bad ws message', err); }
    };
    socket.onclose = () => {
      onStatus('closed');
      if (stopped) return;
      setTimeout(open, delay + Math.random() * 500);
      delay = Math.min(delay * 2, 30_000);
    };
  }
  open();
  return {
    send(type, payload) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, payload }));
    },
    close() { stopped = true; socket?.close(); },
  };
}
