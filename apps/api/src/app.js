'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const compression = require('compression');
const helmet = require('helmet');
const mongoose = require('mongoose');
const cors = require('cors');
const config = require('./config');
const routes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { staticWeb } = require('./staticWeb');

function createApp({ webDist } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProd) app.set('trust proxy', 1); // behind Render/Vercel/nginx: real client IP for rate limiting
  app.use(helmet({
    contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'connect-src': ["'self'", 'ws:', 'wss:'] } },
  }));
  app.use(compression({ threshold: 1024 })); // gzip JSON responses over 1 KB
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '100kb' }));
  app.get('/health', (_req, res) => res.json({ status: 'ok', uptime: Math.round(process.uptime()), db: mongoose.connection.readyState === 1 ? 'up' : 'down' }));
  app.use('/api/v1', routes);
  const dist = webDist || (config.serveWeb ? config.webDist : null);
  if (dist && fs.existsSync(path.join(dist, 'index.html'))) app.use(staticWeb(path.resolve(dist)));
  app.use(notFound);
  app.use(errorHandler); // centralised error handling: the ONLY place responses for errors are built
  return app;
}

module.exports = { createApp };
