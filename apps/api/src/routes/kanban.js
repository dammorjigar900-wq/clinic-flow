'use strict';
const router = require('express').Router();
const kanban = require('../services/kanbanService');
const asyncHandler = require('../utils/asyncHandler');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { schemas } = require('@ckn/shared');

const S = schemas;
const manage = authorize('admin', 'outlet_manager'); // clinic managers configure boards and WIP limits
const idParam = validate(S.idParamSchema, 'params');
const boardCol = validate(S.boardColumnParamsSchema, 'params');

router.use(authenticate);

/* boards */
router.get('/boards', validate(S.cursorQuerySchema, 'query'), asyncHandler(async (req, res) => res.json(await kanban.listBoards(req.valid.query))));
router.post('/boards', manage, validate(S.boardCreateSchema), asyncHandler(async (req, res) => res.status(201).json({ data: await kanban.createBoard(req.body, req.user) })));
router.get('/boards/:id', idParam, asyncHandler(async (req, res) => res.json(await kanban.getBoard(req.params.id).then(({ board, counts }) => ({ data: board, counts })))));
router.patch('/boards/:id/settings', manage, idParam, validate(S.boardSettingsSchema), asyncHandler(async (req, res) => {
  const { board, counts } = await kanban.updateSettings(req.params.id, req.body);
  res.json({ data: board, counts });
}));
router.patch('/boards/:id/columns/:columnId', manage, boardCol, validate(S.columnUpdateSchema), asyncHandler(async (req, res) => {
  const { board, counts } = await kanban.updateColumn(req.params.id, req.params.columnId, req.body);
  res.json({ data: board, counts });
}));

/* cards: one cursor-paginated list per (swimlane, column) cell */
router.get('/boards/:id/cards', idParam, validate(S.cardsQuerySchema, 'query'), asyncHandler(async (req, res) =>
  res.json(await kanban.listCards(req.params.id, req.valid.query))));
router.post('/boards/:id/cards', idParam, validate(S.cardCreateSchema), asyncHandler(async (req, res) => {
  const { card, counts, warnings } = await kanban.createCard(req.params.id, req.body, req.user);
  res.status(201).json({ data: card, counts, warnings });
}));
router.patch('/cards/:id', idParam, validate(S.cardUpdateSchema), asyncHandler(async (req, res) => {
  const { card } = await kanban.updateCard(req.params.id, req.body, req.user);
  res.json({ data: card });
}));
router.patch('/cards/:id/move', idParam, validate(S.cardMoveSchema), asyncHandler(async (req, res) => {
  const { card, counts, warnings } = await kanban.moveCard(req.params.id, req.body, req.user);
  res.json({ data: card, counts, warnings });
}));
router.delete('/cards/:id', manage, idParam, asyncHandler(async (req, res) => {
  const { counts } = await kanban.deleteCard(req.params.id, req.user);
  res.json({ counts });
}));

/* activity feed (cursor-paginated, newest first) */
router.get('/boards/:id/activity', idParam, validate(S.cursorQuerySchema, 'query'), asyncHandler(async (req, res) =>
  res.json(await kanban.listActivity(req.params.id, req.valid.query))));

module.exports = router;
