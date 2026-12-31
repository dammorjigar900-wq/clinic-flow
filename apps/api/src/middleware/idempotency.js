'use strict';
const IdempotencyKey = require('../models/IdempotencyKey');
const AppError = require('../utils/AppError');

const KEY = /^[A-Za-z0-9_-]{8,80}$/;

/**
 * Optional `Idempotency-Key` header on a mutating route. First request runs normally and its response is stored;
 * a retry with the same key (by the same user, same route) gets that stored response back without re-running the
 * handler. A retry that arrives while the first is still running gets 409 and may try again. 5xx responses are not
 * stored, so a failed attempt can be retried for real.
 */
module.exports = async function idempotency(req, res, next) {
  const key = req.get('Idempotency-Key');
  if (!key) return next();
  if (!KEY.test(key)) return next(AppError.badRequest('Idempotency-Key must be 8-80 characters: letters, digits, - or _', 'INVALID_IDEMPOTENCY_KEY'));
  const _id = `${req.user._id}:${key}`;
  const route = `${req.baseUrl}${req.route.path}`;
  try {
    await IdempotencyKey.create({ _id, method: req.method, path: route });
  } catch (e) {
    if (e.code !== 11000) return next(e);
    const prev = await IdempotencyKey.findById(_id).lean();
    if (!prev) return next(AppError.conflict('Please retry', 'IDEMPOTENCY_RETRY'));
    if (prev.method !== req.method || prev.path !== route) return next(AppError.invalid({ _form: 'This Idempotency-Key was already used for a different request' }));
    if (prev.state !== 'done') return next(AppError.conflict('The original request is still being processed', 'IDEMPOTENCY_IN_PROGRESS'));
    res.set('Idempotent-Replay', 'true');
    return res.status(prev.status).json(prev.body);
  }
  const json = res.json.bind(res);
  res.json = (body) => {
    const done = res.statusCode < 500
      ? IdempotencyKey.updateOne({ _id }, { $set: { state: 'done', status: res.statusCode, body } })
      : IdempotencyKey.deleteOne({ _id });
    done.catch(() => {}); // best effort: never fail the response because of bookkeeping
    return json(body);
  };
  return next();
};
