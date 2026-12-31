import { request } from './client';

const qs = (o) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, v); });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const kanbanApi = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),

  listBoards: ({ cursor, limit } = {}) => request(`/kanban/boards${qs({ cursor, limit })}`),
  createBoard: (body) => request('/kanban/boards', { method: 'POST', body }),
  getBoard: (id) => request(`/kanban/boards/${id}`),
  updateColumn: (boardId, columnId, body) => request(`/kanban/boards/${boardId}/columns/${columnId}`, { method: 'PATCH', body }),
  updateSettings: (boardId, body) => request(`/kanban/boards/${boardId}/settings`, { method: 'PATCH', body }),

  // One cursor-paginated list per (swimlane, column) cell
  listCards: (boardId, { lane, column, cursor, limit }) => request(`/kanban/boards/${boardId}/cards${qs({ lane, column, cursor, limit })}`),
  createCard: (boardId, body) => request(`/kanban/boards/${boardId}/cards`, { method: 'POST', body }),
  updateCard: (id, body) => request(`/kanban/cards/${id}`, { method: 'PATCH', body }),
  moveCard: (id, body) => request(`/kanban/cards/${id}/move`, { method: 'PATCH', body }),
  deleteCard: (id) => request(`/kanban/cards/${id}`, { method: 'DELETE' }),

  listActivity: (boardId, { cursor, limit }) => request(`/kanban/boards/${boardId}/activity${qs({ cursor, limit })}`),
};
