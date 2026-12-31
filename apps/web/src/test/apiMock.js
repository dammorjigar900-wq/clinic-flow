import { vi } from 'vitest';
// Kept separate from helpers.jsx so the mock factory never imports the module it replaces.
export const API_MOCK = () => ({
  kanbanApi: Object.fromEntries(['login', 'listBoards', 'createBoard', 'getBoard', 'updateColumn', 'updateSettings', 'listCards', 'createCard', 'updateCard', 'moveCard', 'deleteCard', 'listActivity'].map((k) => [k, vi.fn()])),
});
