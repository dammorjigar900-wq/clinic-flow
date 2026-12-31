'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');
const User = require('../models/User');
const { OUTLET_SCOPED_ROLES } = require('@ckn/shared');

const signToken = (user) =>
  jwt.sign(
    { role: user.role, outlet: user.outlet ? String(user.outlet) : undefined },
    config.jwt.secret,
    { subject: String(user._id), expiresIn: config.jwt.expiresIn, algorithm: 'HS256' },
  );

// Short-lived cache: one DB round trip fewer per request. Deactivating an account takes effect within userCacheTtlMs.
const userCache = new Map();
async function loadUser(id) {
  const ttl = config.userCacheTtlMs;
  const hit = ttl && userCache.get(id);
  if (hit && hit.exp > Date.now()) return hit.user;
  const user = await User.findById(id).lean();
  if (ttl && user) { if (userCache.size > 500) userCache.clear(); userCache.set(id, { user, exp: Date.now() + ttl }); }
  return user;
}

/** Verifies the bearer token and loads the user (deactivation takes effect within the cache TTL, immediately when it is 0). */
const authenticate = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) throw AppError.unauthorized();

  let payload;
  try {
    payload = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] });
  } catch (err) {
    throw AppError.unauthorized(err.name === 'TokenExpiredError' ? 'Token expired' : 'Invalid token');
  }
  const user = await loadUser(payload.sub);
  if (!user || !user.active) throw AppError.unauthorized('Account not found or disabled');
  req.user = user;
  next();
});

const authorize = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(AppError.forbidden());

const isOutletScoped = (user) => OUTLET_SCOPED_ROLES.includes(user.role);

/** Outlet-scoped roles may only touch their own outlet; admin/procurement see all 12. */
const assertOutletAccess = (user, outletId) => {
  if (isOutletScoped(user) && String(user.outlet) !== String(outletId)) {
    throw AppError.forbidden('You can only access your own outlet');
  }
};

module.exports = { userCache, signToken, authenticate, authorize, assertOutletAccess, isOutletScoped };
