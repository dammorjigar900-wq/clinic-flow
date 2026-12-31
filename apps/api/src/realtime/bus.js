'use strict';
// Holds the Socket.io server so services can publish without importing it (and REST tests can run without sockets).
let io = null;
module.exports = { set: (server) => { io = server; }, get: () => io };
