/** Stand-in for a socket.io client socket: tests play the SERVER (fire events, drop and restore the connection). */
export class FakeSocket {
  static last = null;
  constructor(url, opts) { this.url = url; this.opts = opts; this.handlers = {}; this.connected = false; this.emitted = []; this.responders = {}; FakeSocket.last = this; }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  removeAllListeners() { this.handlers = {}; }
  emit(ev, payload, ack) {
    this.emitted.push({ ev, payload });
    if (typeof ack !== 'function') return;
    const r = this.responders[ev];
    const dflt = { ok: true, events: [], snapshotRequired: false, latestSeq: payload && payload.lastSeq ? payload.lastSeq : 0, broadcasts: [] };
    ack(r ? r(payload) : dflt);
  }
  disconnect() { this.connected = false; this.fire('disconnect', 'io client disconnect'); }
  fire(ev, ...args) { (this.handlers[ev] || []).forEach((fn) => fn(...args)); }
  serverConnect() { this.connected = true; this.fire('connect'); }
  serverDrop(reason = 'transport close') { this.connected = false; this.fire('disconnect', reason); }
  sent(ev) { return this.emitted.filter((e) => e.ev === ev).map((e) => e.payload); }
}
export const makeIoMock = () => ({ io: (url, opts) => new FakeSocket(url, opts) });
