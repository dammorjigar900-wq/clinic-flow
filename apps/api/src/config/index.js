'use strict';
require('dotenv').config();
const path = require('path');

const env = process.env.NODE_ENV || 'development';

const config = {
  env,
  isProd: env === 'production',
  isTest: env === 'test',
  port: Number(process.env.PORT) || 3000,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/cloud_kitchen',
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
  },
  corsOrigin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',') : false,
  jobs: {
    enabled: process.env.ENABLE_JOBS !== 'false',
    lowStockCron: process.env.LOW_STOCK_CRON || '*/15 * * * *',
    timezone: process.env.CRON_TZ || 'UTC',
    webhookUrl: process.env.ALERT_WEBHOOK_URL || '',
  },
  rateLimitEnabled: env !== 'test',
  // Authenticated user lookups are cached briefly (a deactivated account stops working within this many ms). 0 = off.
  userCacheTtlMs: Number(process.env.USER_CACHE_TTL_MS ?? (env === 'test' ? 0 : 5000)),
  // One-service deployment: the API also serves the built React app (same origin: no CORS, sockets just work).
  serveWeb: process.env.SERVE_WEB === 'true',
  webDist: process.env.WEB_DIST || path.resolve(__dirname, '../../../web/dist'),
};

if (config.isProd && !process.env.MONGO_URI) throw new Error('MONGO_URI must be set in production');

if (!config.jwt.secret || config.jwt.secret.length < 32) {
  throw new Error('JWT_SECRET must be set and at least 32 characters long');
}

module.exports = config;
