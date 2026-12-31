'use strict';
const router = require('express').Router();
const orders = require('../services/orderService');
const broadcasts = require('../services/broadcastService');
const reports = require('../services/reportService');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const idempotency = require('../middleware/idempotency');
const { schemas: S } = require('@ckn/shared');

const idParam = validate(S.idParamSchema, 'params');
router.use(authenticate);

/* orders */
router.get('/orders', validate(S.orderListQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await orders.listOrders(req.user, req.valid.query))));
router.post('/orders', authorize('customer'), idempotency, validate(S.orderCreateSchema), asyncHandler(async (req, res) => res.status(201).json({ data: await orders.createOrder(req.body, req.user) })));
router.get('/orders/:id', idParam, asyncHandler(async (req, res) => res.json({ data: await orders.getOrder(req.params.id, req.user) })));
router.get('/orders/:id/events', idParam, validate(S.cursorQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await orders.listEvents(req.user, req.params.id, req.valid.query))));
router.post('/orders/:id/transition', idParam, validate(S.orderTransitionSchema), asyncHandler(async (req, res) => res.json({ data: await orders.transition(req.params.id, req.body.to, req.user) })));
router.post('/orders/:id/assignments', authorize('admin'), idParam, validate(S.assignWorkerSchema), asyncHandler(async (req, res) => res.status(201).json({ data: await orders.assignWorker(req.params.id, req.body, req.user) })));
router.delete('/orders/:id/assignments/:workerId', authorize('admin'), validate(S.orderWorkerParamsSchema, 'params'), asyncHandler(async (req, res) => res.json({ data: await orders.removeWorker(req.params.id, req.params.workerId, req.user) })));
router.post('/orders/:id/my-assignment', authorize('worker'), idempotency, idParam, validate(S.myAssignmentSchema), asyncHandler(async (req, res) => res.json({ data: await orders.workerAction(req.params.id, req.body.action, req.user) })));
router.post('/orders/:id/notes', authorize('admin'), idempotency, idParam, validate(S.orderNoteSchema), asyncHandler(async (req, res) => res.status(201).json({ data: await orders.addNote(req.params.id, req.body.text, req.user) })));
router.get('/workers', authorize('admin'), validate(S.workerListQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await orders.listWorkers(req.valid.query))));

/* admin broadcast messages */
router.get('/broadcasts', validate(S.cursorQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await broadcasts.list(req.user, req.valid.query))));
router.post('/broadcasts', authorize('admin'), idempotency, validate(S.broadcastSchema), asyncHandler(async (req, res) => res.status(201).json({ data: await broadcasts.create(req.body, req.user) })));

/* reports: each is one aggregation pipeline, scoped to the caller inside the pipeline */
router.get('/reports/payroll', authorize('admin', 'worker'), validate(S.reportQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await reports.payroll(req.user, req.valid.query))));
router.get('/reports/billing', authorize('admin', 'customer'), validate(S.reportQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await reports.billing(req.user, req.valid.query))));
router.get('/reports/pipeline', authorize('admin', 'customer'), validate(S.reportQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await reports.pipeline(req.user, req.valid.query))));

module.exports = router;
