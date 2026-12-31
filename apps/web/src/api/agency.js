import { request } from './client';

const qs = (o) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};
const post = (path, body) => request(`/agency${path}`, { method: 'POST', body: body || {} });

export const agencyApi = {
  listOrders: ({ cursor, limit, status } = {}) => request(`/agency/orders${qs({ cursor, limit, status })}`),
  getOrder: (id) => request(`/agency/orders/${id}`),
  createOrder: (body) => post('/orders', body),
  listEvents: (id, { cursor, limit } = {}) => request(`/agency/orders/${id}/events${qs({ cursor, limit })}`),
  transition: (id, to) => post(`/orders/${id}/transition`, { to }),
  assignWorker: (id, body) => post(`/orders/${id}/assignments`, body),
  removeWorker: (id, workerId) => request(`/agency/orders/${id}/assignments/${workerId}`, { method: 'DELETE' }),
  myAssignment: (id, action) => post(`/orders/${id}/my-assignment`, { action }),
  addNote: (id, text) => post(`/orders/${id}/notes`, { text }),
  listWorkers: ({ cursor, limit } = {}) => request(`/agency/workers${qs({ cursor, limit })}`),
  sendBroadcast: (body) => post('/broadcasts', body),
  report: (name, { from, to } = {}) => request(`/agency/reports/${name}${qs({ from, to })}`),
};
