import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { screen } from '@testing-library/react';
import { kanbanApi } from '../api/kanban';
import { Toasts, LiveRegion } from '../components/Toasts';
import { useAuthStore } from '../store/authStore';
import BoardPage from '../features/BoardPage';

export const BOARD = {
  _id: 'board1', name: 'Patient flow', wipMode: 'soft',
  columns: [{ _id: 'reg', name: 'Registration', wipLimit: 0 }, { _id: 'con', name: 'Consultation', wipLimit: 2 }, { _id: 'bil', name: 'Billing', wipLimit: 0 }],
  lanes: [{ _id: 'cardio', name: 'Cardiology' }, { _id: 'derm', name: 'Dermatology' }],
};

// Same shape as BOARD but with real 24-hex ids, which is what the shared schemas (and the API) require for forms.
export const HEX = { cardio: 'a'.repeat(24), derm: 'b'.repeat(24), reg: 'c'.repeat(24), con: 'd'.repeat(24), bil: 'e'.repeat(24) };
export const HEX_BOARD = {
  ...BOARD,
  columns: BOARD.columns.map((c) => ({ ...c, _id: HEX[c._id] })),
  lanes: BOARD.lanes.map((l) => ({ ...l, _id: HEX[l._id] })),
};

export const mkCard = (id, lane, column, extra = {}) => ({
  _id: id, board: 'board1', lane, column, title: `Case ${id}`, patientCode: 'PT-1001', priority: 'normal',
  branch: 'Satellite', assignee: 'Dr. Shah', position: 1000, version: 0, ...extra,
});

export function countsOf(cards) {
  const counts = {};
  for (const c of cards) {
    counts[c.column] = counts[c.column] || { total: 0, lanes: {} };
    counts[c.column].total += 1;
    counts[c.column].lanes[c.lane] = (counts[c.column].lanes[c.lane] || 0) + 1;
  }
  return counts;
}

/** Fake server: serves cards per (lane, column) cell with an offset cursor, like the real cursor API. */
export function installApi({ board = BOARD, cards = [], counts } = {}) {
  const byCell = {};
  cards.forEach((c) => { (byCell[`${c.lane}:${c.column}`] ||= []).push(c); });
  kanbanApi.getBoard.mockResolvedValue({ data: board, counts: counts ?? countsOf(cards) });
  kanbanApi.listCards.mockImplementation(async (_b, { lane, column, cursor, limit }) => {
    const list = byCell[`${lane}:${column}`] || [];
    const start = cursor ? Number(cursor) : 0;
    const data = list.slice(start, start + limit);
    const end = start + data.length;
    return { data, meta: { limit, hasMore: end < list.length, nextCursor: end < list.length ? String(end) : null } };
  });
  kanbanApi.moveCard.mockImplementation(async (id, body) => {
    const moved = cards.map((c) => (c._id === id ? { ...c, lane: body.lane, column: body.column } : c));
    return { data: { ...moved.find((c) => c._id === id), version: 1 }, counts: countsOf(moved), warnings: [] };
  });
}

/** IntersectionObserver stub: lazy-load probes fire at once; sentinels fire when a test calls trigger(el). */
export function installIntersectionObserver() {
  const observers = [];
  class MockIO {
    constructor(cb, opts) { this.cb = cb; this.opts = opts; this.els = new Set(); observers.push(this); }
    observe(el) {
      this.els.add(el);
      if (el.hasAttribute && el.hasAttribute('data-lazy-probe')) queueMicrotask(() => this.cb([{ isIntersecting: true, target: el }]));
    }
    unobserve(el) { this.els.delete(el); }
    disconnect() { this.els.clear(); }
    takeRecords() { return []; }
  }
  vi.stubGlobal('IntersectionObserver', MockIO);
  return { trigger: (el) => observers.filter((o) => o.els.has(el)).forEach((o) => o.cb([{ isIntersecting: true, target: el }])) };
}

export function signIn(role = 'admin') {
  useAuthStore.setState({ token: 't', user: { _id: 'u1', name: 'Asha Patel', role } });
}

export function renderBoard({ role = 'admin' } = {}) {
  signIn(role);
  return render(
    <MemoryRouter initialEntries={['/boards/board1']}>
      <Routes><Route path="/boards/:boardId" element={<BoardPage />} /></Routes>
      <Toasts /><LiveRegion />
    </MemoryRouter>,
  );
}

export const cellOf = (lane, column) => screen.getByRole('group', { name: new RegExp(`^${lane}, ${column}:`) });
export const liveRegion = () => screen.getByTestId('live-region');
