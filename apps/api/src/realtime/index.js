'use strict';
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/User');
const AgencyOrder = require('../models/AgencyOrder');
const AppError = require('../utils/AppError');
const orderService = require('../services/orderService');
const broadcastService = require('../services/broadcastService');
const rooms = require('./rooms');
const bus = require('./bus');
const { schemas, formatIssues } = require('@ckn/shared');

const unauthorized = (message) => Object.assign(new Error('unauthorized'), { data: { code: 'UNAUTHORIZED', message } });

/** Handshake auth: the JWT travels in socket.handshake.auth.token; nothing connects without a valid, active account. */
async function authenticate(socket, next) {
  const token = socket.handshake.auth && socket.handshake.auth.token;
  if (!token) return next(unauthorized('Missing token'));
  let payload;
  try { payload = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] }); } catch (e) {
    return next(unauthorized(e.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token'));
  }
  const user = await User.findById(payload.sub).lean().catch(() => null);
  if (!user || !user.active) return next(unauthorized('Account not found or disabled'));
  socket.data.user = { _id: String(user._id), name: user.name, role: user.role };
  socket.data.exp = payload.exp;
  return next();
}

/** Validate payload with the SHARED schema, run the handler, always answer through the ack callback. */
const handle = (schema, fn) => async (payload, ack) => {
  const reply = typeof ack === 'function' ? ack : () => {};
  const parsed = schema.safeParse(payload === undefined ? {} : payload);
  if (!parsed.success) return reply({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid request', fields: formatIssues(parsed.error) } });
  try {
    return reply({ ok: true, ...(await fn(parsed.data)) });
  } catch (e) {
    const known = e instanceof AppError;
    return reply({ ok: false, error: { code: known ? e.code : 'INTERNAL_ERROR', message: known ? e.message : 'Something went wrong' } });
  }
};

async function announcePresence(io, orderId) {
  const base = rooms.order(orderId).base;
  const count = (await io.in(base).fetchSockets()).length;
  io.to(base).emit('presence:update', { orderId: String(orderId), count });
}

function onConnection(io, socket) {
  const { user, exp } = socket.data;
  socket.join([rooms.user(user._id), rooms.role(user.role)]);

  // A token has a lifetime: end the connection when it expires instead of trusting it forever.
  const ttl = Math.min(Math.max(exp * 1000 - Date.now(), 0), 2 ** 31 - 1);
  const timer = setTimeout(() => { socket.emit('auth:expired'); socket.disconnect(true); }, ttl);

  const enter = async (orderId, lastSeq, join) => {
    const order = await AgencyOrder.findById(orderId).select('customer assignments').lean();
    if (!order) throw AppError.notFound('Order');
    if (!orderService.canAccess(order, user)) throw AppError.forbidden('You cannot access this order');
    const r = rooms.order(orderId);
    if (join) {
      const mine = { admin: r.admin, customer: r.customer }[user.role] || r.worker;
      await socket.join([r.base, mine, ...(user.role === 'worker' ? [r.user(user._id)] : [])]);
    } else if (!socket.rooms.has(r.base)) {
      throw AppError.forbidden('Join the order first');
    }
    // Read the counter AFTER joining: anything committed later arrives live, anything earlier is in the replay.
    // An event can show up twice (replay + live); clients drop duplicates by seq.
    const { eventSeq } = await AgencyOrder.findById(orderId).select('eventSeq').lean();
    const replay = await orderService.replayEvents(user, orderId, lastSeq, eventSeq);
    if (join) announcePresence(io, orderId);
    return { latestSeq: eventSeq, ...replay };
  };

  socket.on('order:join', handle(schemas.orderJoinSchema, ({ orderId, lastSeq }) => enter(orderId, lastSeq, true)));
  socket.on('order:sync', handle(schemas.orderJoinSchema, ({ orderId, lastSeq }) => enter(orderId, lastSeq, false)));
  socket.on('order:leave', handle(schemas.orderJoinSchema, async ({ orderId }) => {
    const r = rooms.order(orderId);
    await socket.leave(r.base); await socket.leave(r.admin); await socket.leave(r.customer); await socket.leave(r.worker); await socket.leave(r.user(user._id));
    announcePresence(io, orderId);
    return {};
  }));
  socket.on('broadcast:sync', handle(schemas.broadcastSyncSchema, ({ lastSeq }) => broadcastService.missedFor(user, lastSeq)));
  socket.on('admin:broadcast', handle(schemas.broadcastSchema, async (body) => {
    if (user.role !== 'admin') throw AppError.forbidden('Only admins can broadcast');
    return { broadcast: await broadcastService.create(body, user) };
  }));

  socket.on('disconnecting', () => {
    const watched = [...socket.rooms].filter((room) => /^order:[a-f\d]{24}$/.test(room)).map((room) => room.slice(6));
    setImmediate(() => watched.forEach((id) => announcePresence(io, id)));
  });
  socket.on('disconnect', () => clearTimeout(timer));
}

function attachRealtime(httpServer, { corsOrigin = config.corsOrigin } = {}) {
  const io = new Server(httpServer, { cors: { origin: corsOrigin } });
  io.use(authenticate);
  io.on('connection', (socket) => onConnection(io, socket));
  bus.set(io);
  return io;
}

module.exports = { attachRealtime };
