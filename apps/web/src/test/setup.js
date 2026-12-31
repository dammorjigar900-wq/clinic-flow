import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

globalThis.ResizeObserver = globalThis.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };

// Stores are imported lazily: a static import here would load them BEFORE a test file's vi.mock('../api/kanban')
// is registered, and they would keep talking to the real API client.
beforeEach(async () => {
  localStorage.clear();
  (await import('../store/boardStore')).useBoardStore.getState().reset();
  (await import('../store/uiStore')).useUiStore.getState().clear();
  (await import('../store/authStore')).useAuthStore.setState({ token: null, user: null });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
