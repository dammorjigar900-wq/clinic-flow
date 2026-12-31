const http = require('http');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../../src/app');
const { attachRealtime } = require('../../src/realtime');
const bus = require('../../src/realtime/bus');

/** Real HTTP + Socket.io server on an ephemeral port. */
async function startServer() {
  const server = http.createServer(createApp());
  const io = attachRealtime(server, { corsOrigin: true });
  await new Promise((r) => server.listen(0, r));
  const clients = [];
  return {
    url: `http://localhost:${server.address().port}`,
    connect(token, extra = {}) {
      return new Promise((resolve, reject) => {
        const s = ioc(`http://localhost:${server.address().port}`, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true, ...extra });
        clients.push(s);
        s.once('connect', () => resolve(s));
        s.once('connect_error', reject);
      });
    },
    async close() { clients.forEach((c) => c.disconnect()); bus.set(null); await new Promise((r) => io.close(r)); },
  };
}

const emit = (socket, event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
const collect = (socket, event) => { const got = []; socket.on(event, (e) => got.push(e)); return got; };
async function until(fn, ms = 2500) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error('until(): timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { startServer, emit, collect, until, pause };
