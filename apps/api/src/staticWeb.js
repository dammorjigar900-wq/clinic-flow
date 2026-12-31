'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');

const TEXT = /\.(js|css|html|svg|json|webmanifest|txt)$/;
const NO_CACHE = /(^|[\\/])(index\.html|sw\.js|manifest\.webmanifest|offline\.html)$/;

function cacheHeaders(res, file) {
  if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); // content-hashed filenames
  else if (NO_CACHE.test(file)) res.setHeader('Cache-Control', 'no-cache');                                              // must always revalidate
  else res.setHeader('Cache-Control', 'public, max-age=86400');
}

/**
 * Serves the built React app from the API process.
 *  - assets are pre-compressed at build time (.br / .gz) and served with the best encoding the browser accepts
 *  - hashed assets are cached for a year; index.html, sw.js and the manifest are always revalidated
 *  - client-side routes (/orders/123) fall back to index.html; missing files and API paths stay 404s
 */
function staticWeb(dist) {
  const router = express.Router();
  const index = path.join(dist, 'index.html');

  router.get(TEXT, (req, res, next) => {
    const enc = req.acceptsEncodings('br', 'gzip');
    const file = path.join(dist, decodeURIComponent(req.path));
    if (!enc || !file.startsWith(dist)) return next();
    const packed = `${file}.${enc === 'br' ? 'br' : 'gz'}`;
    if (!fs.existsSync(packed)) return next();
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Vary', 'Accept-Encoding');
    res.type(path.extname(file));
    cacheHeaders(res, file);
    return fs.createReadStream(packed).pipe(res);
  });
  router.use(express.static(dist, { index: false, setHeaders: cacheHeaders }));
  router.get('*', (req, res, next) => {
    if (/^\/(api|socket\.io|health)(\/|$)/.test(req.path) || path.extname(req.path)) return next();
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(index);
  });
  return router;
}

module.exports = { staticWeb };
