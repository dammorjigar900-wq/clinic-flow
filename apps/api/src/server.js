'use strict';
const http = require('http');
const mongoose = require('mongoose');
const config = require('./config');
const { createApp } = require('./app');
const { startJobs } = require('./jobs');
const { attachRealtime } = require('./realtime');

async function main() {
  await mongoose.connect(config.mongoUri);
  const server = http.createServer(createApp());
  attachRealtime(server); // Socket.io shares the HTTP server and port
  server.listen(config.port, () => console.log(`API listening on :${config.port} (REST + Socket.io)`));
  const tasks = startJobs();

  const shutdown = async (sig) => {
    console.log(`${sig} received, shutting down`);
    tasks.forEach((t) => t.stop());
    server.close(async () => { await mongoose.disconnect(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  ['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
}

main().catch((err) => { console.error(err); process.exit(1); });
