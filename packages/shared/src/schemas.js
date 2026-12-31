'use strict';
const { z } = require('zod');
const C = require('./constants');
const { LIMITS: L, PATTERNS: P } = C;
const L_K = C.KANBAN_LIMITS;

/* ------------------------------------------------------------------ *
 * Field helpers.
 * They accept raw form values (strings from <input>) as well as JSON
 * values, so the *same* schema validates a browser form and an API body.
 * ------------------------------------------------------------------ */
const blankToUndefined = (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const id = (label = 'Id') =>
  z.string({ required_error: `${label} is required`, invalid_type_error: `${label} is invalid` })
    .regex(P.OBJECT_ID, `${label} is invalid`);

const text = (label, { min = 1, max = L.NAME_MAX } = {}) =>
  z.string({ required_error: `${label} is required`, invalid_type_error: `${label} must be text` })
    .trim()
    .min(min, min === 1 ? `${label} is required` : `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`);

const optionalText = (label, max = L.NOTE_MAX) =>
  z.preprocess(blankToUndefined, text(label, { min: 1, max }).optional());

const decimalPlaces = (v, dp) => Math.abs(v * 10 ** dp - Math.round(v * 10 ** dp)) < 1e-6;

const number = (label, { min, max, minInclusive = true, dp = 3 } = {}) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
    z.number({ required_error: `${label} is required`, invalid_type_error: `${label} must be a number` })
      .finite(`${label} must be a number`)
      .refine((v) => min === undefined || (minInclusive ? v >= min : v > min),
        minInclusive ? `${label} must be at least ${min}` : `${label} must be greater than ${min}`)
      .refine((v) => max === undefined || v <= max, `${label} must be at most ${max}`)
      .refine((v) => decimalPlaces(v, dp), `${label} allows at most ${dp} decimal places`),
  );

const quantity = (label = 'Quantity') => number(label, { min: 0, minInclusive: false, max: L.QTY_MAX, dp: 3 });
const level = (label) => number(label, { min: 0, max: L.QTY_MAX, dp: 3 });
const money = (label = 'Unit cost') => number(label, { min: 0, max: L.COST_MAX, dp: 2 });

const isoDate = (label) =>
  z.string({ required_error: `${label} is required`, invalid_type_error: `${label} is invalid` })
    .regex(P.ISO_DATE, `${label} must be a date (YYYY-MM-DD)`)
    .refine((s) => {
      const d = new Date(`${s}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
    }, `${label} is not a real calendar date`);

const email = z.string({ required_error: 'Email is required', invalid_type_error: 'Email is invalid' })
  .trim().toLowerCase().min(1, 'Email is required').email('Email is invalid').max(254, 'Email is too long');

const oneOf = (values, label) =>
  z.enum(values, {
    errorMap: (issue, ctx) => ({
      message: issue.code === 'invalid_type' && ctx.data === undefined
        ? `${label} is required`
        : `${label} must be one of: ${values.join(', ')}`,
    }),
  });

/* ------------------------------ Auth ------------------------------- */
const loginSchema = z.object({
  email,
  password: z.string({ required_error: 'Password is required' }).min(1, 'Password is required').max(200),
});

const passwordRule = z.string({ required_error: 'Password is required' })
  .min(L.PASSWORD_MIN, `Password must be at least ${L.PASSWORD_MIN} characters`)
  .max(200, 'Password is too long')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a digit');

const registerSchema = z.object({
  name: text('Name'),
  email,
  password: passwordRule,
  role: oneOf(C.ROLES, 'Role'),
  outlet: z.preprocess(blankToUndefined, id('Outlet').optional()),
}).superRefine((v, ctx) => {
  if (C.OUTLET_SCOPED_ROLES.includes(v.role) && !v.outlet) {
    ctx.addIssue({ code: 'custom', path: ['outlet'], message: 'Outlet is required for this role' });
  }
});

/* ------------------------------ Master data ------------------------ */
const outletBase = z.object({
  code: z.string({ required_error: 'Code is required' }).trim().toUpperCase()
    .regex(P.OUTLET_CODE, 'Code must look like BLR-01'),
  name: text('Name'),
  city: text('City', { max: 80 }),
  address: optionalText('Address', 250),
  active: z.boolean({ invalid_type_error: 'Active must be true or false' }).default(true),
});
const outletCreateSchema = outletBase;
const outletUpdateSchema = outletBase.omit({ code: true }).partial();

const supplierBase = z.object({
  name: text('Name'),
  contactEmail: email,
  phone: z.preprocess(blankToUndefined,
    z.string().trim().regex(P.PHONE, 'Phone number is invalid').optional()),
  paymentTermsDays: number('Payment terms', { min: 0, max: 120, dp: 0 }).default(30),
  active: z.boolean({ invalid_type_error: 'Active must be true or false' }).default(true),
});
const supplierCreateSchema = supplierBase;
const supplierUpdateSchema = supplierBase.partial();

const itemBase = z.object({
  sku: z.string({ required_error: 'SKU is required' }).trim().toUpperCase()
    .regex(P.SKU, 'SKU must be 3-20 characters: A-Z, 0-9 and dashes'),
  name: text('Name'),
  category: oneOf(C.ITEM_CATEGORIES, 'Category'),
  unit: oneOf(C.UNITS, 'Unit'),
  unitCost: money('Unit cost'),
  preferredSupplier: z.preprocess(blankToUndefined, id('Supplier').optional()),
  active: z.boolean({ invalid_type_error: 'Active must be true or false' }).default(true),
});
const itemCreateSchema = itemBase;
const itemUpdateSchema = itemBase.omit({ sku: true }).partial();

/* ------------------------------ Stock ------------------------------ */
const stockSettingsSchema = z.object({
  reorderLevel: level('Reorder level'),
  parLevel: level('Par level'),
}).superRefine((v, ctx) => {
  if (typeof v.reorderLevel === 'number' && typeof v.parLevel === 'number' && v.parLevel < v.reorderLevel) {
    ctx.addIssue({ code: 'custom', path: ['parLevel'], message: 'Par level must be at least the reorder level' });
  }
});

const stockAdjustSchema = z.object({
  outlet: id('Outlet'),
  item: id('Item'),
  type: oneOf(C.MANUAL_MOVEMENT_TYPES, 'Type'),
  // count_correction carries the *counted* quantity, which may legitimately be 0
  quantity: number('Quantity', { min: 0, max: L.QTY_MAX, dp: 3 }),
  note: optionalText('Note', 300),
}).superRefine((v, ctx) => {
  if (v.type !== 'count_correction' && typeof v.quantity === 'number' && v.quantity <= 0) {
    ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Quantity must be greater than 0' });
  }
  if (['wastage', 'count_correction'].includes(v.type) && !v.note) {
    ctx.addIssue({ code: 'custom', path: ['note'], message: 'A note is required for this movement type' });
  }
});

const stockTransferSchema = z.object({
  fromOutlet: id('Source outlet'),
  toOutlet: id('Destination outlet'),
  item: id('Item'),
  quantity: quantity('Quantity'),
  note: optionalText('Note', 300),
}).superRefine((v, ctx) => {
  if (v.fromOutlet && v.fromOutlet === v.toOutlet) {
    ctx.addIssue({ code: 'custom', path: ['toOutlet'], message: 'Destination must differ from the source outlet' });
  }
});

/* ------------------------------ Purchase orders -------------------- */
const poLineSchema = z.object({
  item: id('Item'),
  orderedQty: quantity('Ordered quantity'),
  unitCost: z.preprocess(blankToUndefined, money('Unit cost').optional()), // defaults to the item's current cost on the server
});

const uniqueLines = (v, ctx) => {
  if (!Array.isArray(v.lines)) return;
  const seen = new Map();
  v.lines.forEach((l, i) => {
    if (!l || !l.item) return;
    if (seen.has(l.item)) {
      ctx.addIssue({ code: 'custom', path: ['lines', i, 'item'], message: 'Item appears more than once' });
    }
    seen.set(l.item, i);
  });
};

const poBase = z.object({
  supplier: id('Supplier'),
  outlet: id('Outlet'),
  expectedDate: isoDate('Expected date'),
  notes: optionalText('Notes'),
  lines: z.array(poLineSchema, { required_error: 'At least one line is required' })
    .min(1, 'At least one line is required')
    .max(L.PO_MAX_LINES, `At most ${L.PO_MAX_LINES} lines are allowed`),
});
const poCreateSchema = poBase.superRefine(uniqueLines);
// Supplier and outlet are fixed once a PO is created.
const poUpdateSchema = poBase.omit({ supplier: true, outlet: true }).partial().superRefine(uniqueLines);

const poReceiveSchema = z.object({
  lines: z.array(z.object({
    item: id('Item'),
    receivedQty: quantity('Received quantity'),
  }), { required_error: 'At least one line is required' }).min(1, 'At least one line is required').max(L.PO_MAX_LINES),
  note: optionalText('Note', 300),
}).superRefine(uniqueLines);

const poReasonSchema = z.object({ reason: text('Reason', { min: 3, max: 300 }) });
const poNoteSchema = z.object({ note: optionalText('Note', 300) });

/* ------------------------------ Queries ---------------------------- */
const intParam = (label, def, max) =>
  z.preprocess(blankToUndefined,
    z.coerce.number({ invalid_type_error: `${label} must be a number` })
      .int(`${label} must be a whole number`).min(1, `${label} must be at least 1`)
      .max(max, `${label} must be at most ${max}`).default(def));

const paginationSchema = z.object({
  page: intParam('Page', 1, 1_000_000),
  limit: intParam('Limit', 25, L.PAGE_MAX),
});

const boolParam = z.preprocess(
  (v) => (v === 'true' ? true : v === 'false' ? false : v),
  z.boolean({ invalid_type_error: 'Must be true or false' }).optional(),
);

const stockSummaryQuerySchema = z.object({
  outlet: z.preprocess(blankToUndefined, id('Outlet').optional()),
  category: z.preprocess(blankToUndefined, oneOf(C.ITEM_CATEGORIES, 'Category').optional()),
  onlyLow: boolParam,
});

const stockLevelsQuerySchema = paginationSchema.extend({
  outlet: z.preprocess(blankToUndefined, id('Outlet').optional()),
  onlyLow: boolParam,
});

const poListQuerySchema = paginationSchema.extend({
  status: z.preprocess(blankToUndefined, oneOf(C.PO_STATUSES, 'Status').optional()),
  supplier: z.preprocess(blankToUndefined, id('Supplier').optional()),
  outlet: z.preprocess(blankToUndefined, id('Outlet').optional()),
});

const alertListQuerySchema = paginationSchema.extend({
  status: z.preprocess(blankToUndefined, oneOf(C.ALERT_STATUSES, 'Status').optional()),
  outlet: z.preprocess(blankToUndefined, id('Outlet').optional()),
});


/* ------------------------- Clinic Kanban (Stage 2) ------------------------- */
const wipLimit = number('WIP limit', { min: 0, max: L_K.WIP_MAX, dp: 0 }); // 0 = no limit
const stageName = (label) => text(label, { max: L_K.STAGE_NAME_MAX });
const optionalId = (label) => z.preprocess(blankToUndefined, id(label).optional());

const uniqueNames = (key, label) => (v, ctx) => {
  if (!Array.isArray(v[key])) return;
  const seen = new Set();
  v[key].forEach((x, i) => {
    const n = x && typeof x.name === 'string' ? x.name.trim().toLowerCase() : null;
    if (!n) return;
    if (seen.has(n)) ctx.addIssue({ code: 'custom', path: [key, i, 'name'], message: `${label} names must be unique` });
    seen.add(n);
  });
};

const boardCreateSchema = z.object({
  name: text('Board name'),
  wipMode: z.preprocess(blankToUndefined, oneOf(C.WIP_MODES, 'WIP mode').default('soft')),
  columns: z.array(z.object({ name: stageName('Column name'), wipLimit: wipLimit.default(0) }),
    { required_error: 'At least two columns are required' })
    .min(L_K.COLUMNS_MIN, `At least ${L_K.COLUMNS_MIN} columns are required`)
    .max(L_K.COLUMNS_MAX, `At most ${L_K.COLUMNS_MAX} columns are allowed`),
  lanes: z.array(z.object({
    name: stageName('Swimlane name'),
    color: z.preprocess(blankToUndefined, z.string().regex(P.HEX_COLOR, 'Colour must look like #1a73e8').optional()),
  }), { required_error: 'At least one swimlane is required' })
    .min(1, 'At least one swimlane is required')
    .max(L_K.LANES_MAX, `At most ${L_K.LANES_MAX} swimlanes are allowed`),
}).superRefine((v, ctx) => { uniqueNames('columns', 'Column')(v, ctx); uniqueNames('lanes', 'Swimlane')(v, ctx); });

const columnUpdateSchema = z.object({
  name: stageName('Column name').optional(),
  wipLimit: wipLimit.optional(),
}).superRefine((v, ctx) => {
  if (v.name === undefined && v.wipLimit === undefined) {
    ctx.addIssue({ code: 'custom', path: ['wipLimit'], message: 'WIP limit is required' });
  }
});

const boardSettingsSchema = z.object({ wipMode: oneOf(C.WIP_MODES, 'WIP mode') });

const cardBase = z.object({
  title: text('Title', { max: L_K.TITLE_MAX }),
  description: optionalText('Description', L_K.DESC_MAX),
  patientCode: z.string({ required_error: 'Patient code is required' }).trim().toUpperCase()
    .regex(P.PATIENT_CODE, 'Patient code must look like PT-10234'),
  assignee: optionalText('Assignee', 80),
  priority: z.preprocess(blankToUndefined, oneOf(C.PRIORITIES, 'Priority').default('normal')),
  branch: oneOf(C.CLINIC_BRANCHES, 'Branch'),
  lane: id('Swimlane'),
  column: id('Column'),
});
const cardCreateSchema = cardBase;
const versionField = z.preprocess(blankToUndefined, z.coerce.number().int().min(0).optional());
const cardUpdateSchema = cardBase.omit({ lane: true, column: true, patientCode: true }).partial()
  .extend({ version: versionField });

const cardMoveSchema = z.object({
  lane: id('Swimlane'),
  column: id('Column'),
  afterCardId: z.preprocess((v) => (v === '' ? null : v), id('Reference card').nullable().optional()),
  version: versionField,
});

const cursorFields = {
  cursor: z.preprocess(blankToUndefined, z.string().regex(P.CURSOR, 'Cursor is invalid').optional()),
  limit: z.preprocess(blankToUndefined,
    z.coerce.number({ invalid_type_error: 'Limit must be a number' }).int('Limit must be a whole number')
      .min(1, 'Limit must be at least 1').max(L_K.PAGE_MAX, `Limit must be at most ${L_K.PAGE_MAX}`).default(L_K.PAGE_DEFAULT)),
};
const cursorQuerySchema = z.object(cursorFields);
const cardsQuerySchema = z.object({ ...cursorFields, lane: id('Swimlane'), column: id('Column') });

/* ------------------- Staffing & payroll agency, real-time (Stage 3) ------------------- */
const dateTime = (label) =>
  z.string({ required_error: `${label} is required`, invalid_type_error: `${label} is invalid` })
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/, `${label} must be a date and time`)
    .refine((s) => !Number.isNaN(Date.parse(s)), `${label} is not a real date and time`);

const hourlyRate = (label) => number(label, { min: 0, minInclusive: false, max: 100000, dp: 2 });

const orderCreateSchema = z.object({
  title: text('Title', { max: 120 }),
  description: optionalText('Description', 500),
  location: text('Location', { max: 160 }),
  headcount: number('Headcount', { min: 1, max: 200, dp: 0 }),
  billRate: hourlyRate('Bill rate'),
  startsAt: dateTime('Start'),
  endsAt: dateTime('End'),
}).superRefine((v, ctx) => {
  if (v.startsAt && v.endsAt && Date.parse(v.endsAt) <= Date.parse(v.startsAt)) {
    ctx.addIssue({ code: 'custom', path: ['endsAt'], message: 'End must be after the start' });
  }
});
const orderTransitionSchema = z.object({ to: oneOf(C.ORDER_STATUSES, 'Status') });
const assignWorkerSchema = z.object({ worker: id('Worker'), payRate: hourlyRate('Pay rate') });
const myAssignmentSchema = z.object({ action: oneOf(C.WORKER_ACTIONS, 'Action') });
const orderNoteSchema = z.object({ text: text('Update', { max: 300 }) });
const broadcastSchema = z.object({
  title: text('Title', { max: 80 }),
  body: text('Message', { max: 500 }),
  audience: oneOf(C.BROADCAST_AUDIENCES, 'Audience'),
  severity: z.preprocess(blankToUndefined, oneOf(C.BROADCAST_SEVERITIES, 'Severity').default('info')),
});
const orderListQuerySchema = z.object({ ...cursorFields, status: z.preprocess(blankToUndefined, oneOf(C.ORDER_STATUSES, 'Status').optional()) });
const reportQuerySchema = z.object({
  from: z.preprocess(blankToUndefined, isoDate('From').optional()),
  to: z.preprocess(blankToUndefined, isoDate('To').optional()),
}).superRefine((v, ctx) => {
  if (v.from && v.to && v.to < v.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'To must not be before From' });
});
const workerListQuerySchema = z.object(cursorFields);
// socket payloads
const orderJoinSchema = z.object({ orderId: id('Order'), lastSeq: z.coerce.number().int().min(0).default(0) });
const broadcastSyncSchema = z.object({ lastSeq: z.coerce.number().int().min(0).nullable().default(null) });

const idParamSchema = z.object({ id: id('Id') });
const boardColumnParamsSchema = z.object({ id: id('Board id'), columnId: id('Column id') });
const orderWorkerParamsSchema = z.object({ id: id('Order id'), workerId: id('Worker id') });
const stockKeyParamsSchema = z.object({ outletId: id('Outlet id'), itemId: id('Item id') });

module.exports = {
  loginSchema, registerSchema,
  outletCreateSchema, outletUpdateSchema,
  supplierCreateSchema, supplierUpdateSchema,
  itemCreateSchema, itemUpdateSchema,
  stockSettingsSchema, stockAdjustSchema, stockTransferSchema,
  poCreateSchema, poUpdateSchema, poReceiveSchema, poReasonSchema, poNoteSchema,
  paginationSchema, stockSummaryQuerySchema, stockLevelsQuerySchema, poListQuerySchema, alertListQuerySchema,
  idParamSchema, stockKeyParamsSchema, boardColumnParamsSchema,
  boardCreateSchema, columnUpdateSchema, boardSettingsSchema,
  cardCreateSchema, cardUpdateSchema, cardMoveSchema, cursorQuerySchema, cardsQuerySchema,
  orderWorkerParamsSchema, orderCreateSchema, orderTransitionSchema, assignWorkerSchema, myAssignmentSchema, orderNoteSchema, broadcastSchema,
  orderListQuerySchema, reportQuerySchema, workerListQuerySchema, orderJoinSchema, broadcastSyncSchema,
};
