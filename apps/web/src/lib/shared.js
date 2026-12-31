// Single import point for the validation rules shared with the API (packages/shared).
// The SAME schema objects the server runs are what the forms run, so rules cannot drift.
import shared from '@ckn/shared';

export const schemas = shared.schemas;
export const validate = shared.validate;
export const PRIORITIES = shared.PRIORITIES;
export const CLINIC_BRANCHES = shared.CLINIC_BRANCHES;
export const WIP_MODES = shared.WIP_MODES;
export const ORDER_TRANSITIONS = shared.ORDER_TRANSITIONS;
export const ORDER_CUSTOMER_CANCELLABLE = shared.ORDER_CUSTOMER_CANCELLABLE;
