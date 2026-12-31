import { vi } from 'vitest';
export const AGENCY_MOCK = () => ({
  agencyApi: Object.fromEntries(['listOrders', 'getOrder', 'createOrder', 'listEvents', 'transition', 'assignWorker', 'removeWorker', 'myAssignment', 'addNote', 'listWorkers', 'sendBroadcast', 'report'].map((k) => [k, vi.fn()])),
});
