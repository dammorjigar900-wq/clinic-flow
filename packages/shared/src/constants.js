'use strict';
/**
 * Domain constants shared by client forms, Zod schemas AND Mongoose enums,
 * so a dropdown, a validation rule and a DB constraint can never drift apart.
 */
// 'customer' (agency client) and 'worker' (agency staff member) were added in Stage 3.
const ROLES = ['admin', 'procurement', 'outlet_manager', 'staff', 'customer', 'worker'];
const OUTLET_SCOPED_ROLES = ['outlet_manager', 'staff'];

const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack'];
const ITEM_CATEGORIES = ['produce', 'meat', 'seafood', 'dairy', 'dry_goods', 'beverages', 'packaging', 'other'];

const MOVEMENT_TYPES = [
  'stock_in', 'consumption', 'wastage', 'count_correction',
  'po_receipt', 'transfer_in', 'transfer_out',
];
/** Types a user may post directly via POST /stock/adjust */
const MANUAL_MOVEMENT_TYPES = ['stock_in', 'consumption', 'wastage', 'count_correction'];

const PO_STATUSES = ['draft', 'submitted', 'approved', 'partially_received', 'received', 'rejected', 'cancelled'];
/** Purchase-order state machine. Anything not listed is an illegal transition. */
const PO_TRANSITIONS = {
  draft: ['submitted', 'cancelled'],
  submitted: ['approved', 'rejected', 'cancelled'],
  approved: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received'],
  received: [],
  rejected: [],
  cancelled: [],
};
/** PO statuses in which goods are still expected to arrive ("on order"). */
const PO_OPEN_STATUSES = ['submitted', 'approved', 'partially_received'];

const ALERT_STATUSES = ['open', 'resolved'];

const LIMITS = {
  NAME_MAX: 120,
  NOTE_MAX: 500,
  PASSWORD_MIN: 10,
  PO_MAX_LINES: 50,
  QTY_MAX: 1_000_000,
  COST_MAX: 10_000_000,
  PAGE_MAX: 100,
};

const PATTERNS = {
  OBJECT_ID: /^[a-f\d]{24}$/i,
  OUTLET_CODE: /^[A-Z]{2,4}-\d{2,3}$/,
  SKU: /^[A-Z0-9][A-Z0-9-]{2,19}$/,
  PHONE: /^\+?[0-9][0-9\s-]{6,14}$/,
  ISO_DATE: /^\d{4}-\d{2}-\d{2}$/,
};

/* ------------------------- Clinic Kanban (Stage 2) ------------------------- */
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
// Branches of the Ahmedabad clinic chain
const CLINIC_BRANCHES = ['Satellite', 'Navrangpura', 'Bopal', 'Maninagar', 'Prahlad Nagar', 'Gota'];
const WIP_MODES = ['soft', 'hard']; // soft = warn, hard = block moves into a full column
const ACTIVITY_TYPES = ['created', 'updated', 'moved', 'deleted'];
const KANBAN_LIMITS = {
  COLUMNS_MIN: 2, COLUMNS_MAX: 12, LANES_MAX: 12,
  TITLE_MAX: 120, DESC_MAX: 1000, STAGE_NAME_MAX: 40, WIP_MAX: 999,
  PAGE_DEFAULT: 10, PAGE_MAX: 50,
};
PATTERNS.PATIENT_CODE = /^PT-\d{4,8}$/;
PATTERNS.HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
PATTERNS.CURSOR = /^[A-Za-z0-9_-]{1,300}$/;

/* ------------------- Staffing & payroll agency, real-time (Stage 3) ------------------- */
const ORDER_STATUSES = ['requested', 'confirmed', 'staffed', 'in_progress', 'completed', 'cancelled'];
// Transitions a PERSON may request. confirmed <-> staffed is also moved automatically (when enough workers accept).
const ORDER_TRANSITIONS = {
  requested: ['confirmed', 'cancelled'],
  confirmed: ['in_progress', 'cancelled'],
  staffed: ['in_progress', 'cancelled'],
  in_progress: ['completed'],
  completed: [],
  cancelled: [],
};
const ORDER_CUSTOMER_CANCELLABLE = ['requested', 'confirmed', 'staffed'];
const ASSIGNMENT_STATUSES = ['assigned', 'accepted', 'declined', 'checked_in', 'checked_out'];
const ASSIGNMENT_COMMITTED = ['accepted', 'checked_in', 'checked_out']; // counts toward "filled"
const WORKER_ACTIONS = ['accept', 'decline', 'check_in', 'check_out'];
const ORDER_EVENT_TYPES = ['status_changed', 'worker_assigned', 'worker_removed', 'worker_responded', 'worker_checked_in', 'worker_checked_out', 'note_added'];
const BROADCAST_AUDIENCES = ['all', 'customers', 'staff'];
const BROADCAST_SEVERITIES = ['info', 'warning', 'critical'];
const REALTIME = { MAX_REPLAY: 200, BROADCAST_REPLAY: 50 };

module.exports = {
  ORDER_STATUSES, ORDER_TRANSITIONS, ORDER_CUSTOMER_CANCELLABLE, ASSIGNMENT_STATUSES, ASSIGNMENT_COMMITTED,
  WORKER_ACTIONS, ORDER_EVENT_TYPES, BROADCAST_AUDIENCES, BROADCAST_SEVERITIES, REALTIME,
  PRIORITIES, CLINIC_BRANCHES, WIP_MODES, ACTIVITY_TYPES, KANBAN_LIMITS,
  ROLES, OUTLET_SCOPED_ROLES, UNITS, ITEM_CATEGORIES, MOVEMENT_TYPES, MANUAL_MOVEMENT_TYPES,
  PO_STATUSES, PO_TRANSITIONS, PO_OPEN_STATUSES, ALERT_STATUSES, LIMITS, PATTERNS,
};
