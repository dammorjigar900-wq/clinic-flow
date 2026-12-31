import { describe, it, expect, vi, beforeEach } from 'vitest';
vi.mock('../api/kanban', async () => (await import('../test/apiMock.js')).API_MOCK());
import { kanbanApi } from '../api/kanban';
import { ApiError } from '../api/client';
import { useBoardStore, PAGE_SIZE } from '../store/boardStore';
import { useUiStore } from '../store/uiStore';
import { installApi, mkCard } from '../test/helpers.jsx';

const store = () => useBoardStore.getState();
const ids = (lane, col) => store().cells[`${lane}:${col}`]?.ids;

async function loaded(cards) {
  installApi({ cards });
  await store().loadBoard('board1');
  await Promise.all([['cardio', 'reg'], ['cardio', 'con'], ['derm', 'reg'], ['derm', 'con']].map(([l, c]) => store().loadCell(l, c)));
}

describe('loading & cursor pagination', () => {
  it('loadBoard stores structure + counts; failures surface as an error state', async () => {
    installApi({ cards: [mkCard('a', 'cardio', 'reg')] });
    await store().loadBoard('board1');
    expect(store().boardStatus).toBe('ready');
    expect(store().counts.reg.total).toBe(1);

    kanbanApi.getBoard.mockRejectedValueOnce(new ApiError(500, 'INTERNAL_ERROR', 'boom'));
    await store().loadBoard('board1');
    expect(store().boardStatus).toBe('error');
    expect(store().boardError).toBe('boom');
  });

  it('pages a cell with the server cursor, never duplicating cards, and stops at the end', async () => {
    const many = Array.from({ length: PAGE_SIZE + 3 }, (_, i) => mkCard(`r${i}`, 'cardio', 'reg', { position: i }));
    installApi({ cards: many });
    await store().loadBoard('board1');
    await store().loadCell('cardio', 'reg');
    expect(ids('cardio', 'reg')).toHaveLength(PAGE_SIZE);
    expect(store().cells['cardio:reg'].hasMore).toBe(true);

    await Promise.all([store().loadMore('cardio', 'reg'), store().loadMore('cardio', 'reg')]); // double trigger = ONE request
    expect(kanbanApi.listCards).toHaveBeenCalledTimes(2);
    expect(kanbanApi.listCards).toHaveBeenLastCalledWith('board1', { lane: 'cardio', column: 'reg', cursor: String(PAGE_SIZE), limit: PAGE_SIZE });
    expect(ids('cardio', 'reg')).toEqual(many.map((c) => c._id));
    expect(store().cells['cardio:reg'].hasMore).toBe(false);

    await store().loadMore('cardio', 'reg');
    expect(kanbanApi.listCards).toHaveBeenCalledTimes(2);
  });

  it('a failed next page keeps what is loaded and can be retried', async () => {
    const many = Array.from({ length: PAGE_SIZE + 2 }, (_, i) => mkCard(`r${i}`, 'cardio', 'reg'));
    installApi({ cards: many });
    await store().loadBoard('board1');
    await store().loadCell('cardio', 'reg');
    const impl = kanbanApi.listCards.getMockImplementation();
    kanbanApi.listCards.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    await store().loadMore('cardio', 'reg');
    expect(store().cells['cardio:reg']).toMatchObject({ moreError: 'offline', loadingMore: false, status: 'ready' });
    expect(ids('cardio', 'reg')).toHaveLength(PAGE_SIZE);
    kanbanApi.listCards.mockImplementation(impl);
    store().retryCell('cardio', 'reg');
    await vi.waitFor(() => expect(ids('cardio', 'reg')).toHaveLength(PAGE_SIZE + 2));
  });

  it('a failed first page puts the cell in an error state that retry recovers', async () => {
    installApi({ cards: [mkCard('a', 'cardio', 'reg')] });
    await store().loadBoard('board1');
    kanbanApi.listCards.mockRejectedValueOnce(new ApiError(500, 'X', 'nope'));
    await store().loadCell('cardio', 'reg');
    expect(store().cells['cardio:reg']).toMatchObject({ status: 'error', error: 'nope' });
    store().retryCell('cardio', 'reg');
    await vi.waitFor(() => expect(store().cells['cardio:reg'].status).toBe('ready'));
  });
});

describe('optimistic moves & persistence', () => {
  it('moveLocal reorders, switches cell and adjusts WIP counts instantly', async () => {
    await loaded([mkCard('a', 'cardio', 'reg'), mkCard('b', 'cardio', 'reg'), mkCard('x', 'cardio', 'con')]);
    store().moveLocal('a', { laneId: 'cardio', columnId: 'con', index: 1 });
    expect(ids('cardio', 'reg')).toEqual(['b']);
    expect(ids('cardio', 'con')).toEqual(['x', 'a']);
    expect(store().counts.con.total).toBe(2);
    expect(store().counts.reg.total).toBe(1);
  });

  it('commitMove sends the card that now sits above it (afterCardId) and adopts the server version', async () => {
    await loaded([mkCard('a', 'cardio', 'reg'), mkCard('b', 'cardio', 'reg'), mkCard('x', 'cardio', 'con')]);
    const origin = { laneId: 'cardio', columnId: 'reg', index: 0 };
    store().moveLocal('a', { laneId: 'cardio', columnId: 'con', index: 1 });
    const res = await store().commitMove('a', origin);
    expect(res.ok).toBe(true);
    expect(kanbanApi.moveCard).toHaveBeenCalledWith('a', { lane: 'cardio', column: 'con', afterCardId: 'x', version: 0 });
    expect(store().cards.a.version).toBe(1);
  });

  it('moving to the top sends afterCardId null; an unchanged position never calls the API', async () => {
    await loaded([mkCard('a', 'cardio', 'reg'), mkCard('b', 'cardio', 'reg')]);
    const origin = { laneId: 'cardio', columnId: 'reg', index: 1 };
    store().moveLocal('b', { laneId: 'cardio', columnId: 'reg', index: 0 });
    await store().commitMove('b', origin);
    expect(kanbanApi.moveCard).toHaveBeenCalledWith('b', expect.objectContaining({ afterCardId: null }));
    kanbanApi.moveCard.mockClear();
    const same = { laneId: 'cardio', columnId: 'reg', index: 0 };
    expect((await store().commitMove('b', same)).unchanged).toBe(true);
    expect(kanbanApi.moveCard).not.toHaveBeenCalled();
  });

  it('a rejected move rolls the card and the counts back and shows an error toast', async () => {
    await loaded([mkCard('a', 'cardio', 'reg'), mkCard('x', 'cardio', 'con')]);
    kanbanApi.moveCard.mockRejectedValueOnce(new ApiError(409, 'WIP_LIMIT_REACHED', 'Consultation is at its WIP limit of 1.'));
    const origin = { laneId: 'cardio', columnId: 'reg', index: 0 };
    store().moveLocal('a', { laneId: 'cardio', columnId: 'con', index: 0 });
    const res = await store().commitMove('a', origin);
    expect(res.ok).toBe(false);
    expect(ids('cardio', 'reg')).toEqual(['a']);
    expect(ids('cardio', 'con')).toEqual(['x']);
    expect(store().counts.con.total).toBe(1);
    expect(useUiStore.getState().toasts[0]).toMatchObject({ kind: 'error', title: 'WIP limit reached' });
  });

  it('a stale-version conflict undoes the move and resyncs from the server', async () => {
    await loaded([mkCard('a', 'cardio', 'reg')]);
    kanbanApi.moveCard.mockRejectedValueOnce(new ApiError(409, 'STALE_CARD', 'changed by someone else'));
    store().moveLocal('a', { laneId: 'cardio', columnId: 'con', index: 0 });
    await store().commitMove('a', { laneId: 'cardio', columnId: 'reg', index: 0 });
    await vi.waitFor(() => expect(kanbanApi.getBoard).toHaveBeenCalledTimes(2));
    expect(store().cells).toEqual({});
  });

  it('server WIP warnings become a warning toast', async () => {
    await loaded([mkCard('a', 'cardio', 'reg')]);
    kanbanApi.moveCard.mockResolvedValueOnce({
      data: mkCard('a', 'cardio', 'con', { version: 1 }), counts: { con: { total: 3, lanes: { cardio: 3 } } },
      warnings: [{ code: 'WIP_LIMIT_EXCEEDED', column: 'con', columnName: 'Consultation', count: 3, limit: 2 }],
    });
    store().moveLocal('a', { laneId: 'cardio', columnId: 'con', index: 0 });
    await store().commitMove('a', { laneId: 'cardio', columnId: 'reg', index: 0 });
    expect(useUiStore.getState().toasts[0]).toMatchObject({ kind: 'warning', title: 'WIP limit exceeded' });
    expect(store().counts.con.total).toBe(3);
  });

  it('two quick moves of the same card are serialised so the second uses the fresh version', async () => {
    await loaded([mkCard('a', 'cardio', 'reg')]);
    const order = [];
    kanbanApi.moveCard.mockImplementation(async (id, body) => {
      order.push(body.version);
      await new Promise((r) => setTimeout(r, 15));
      return { data: mkCard('a', body.lane, body.column, { version: body.version + 1 }), counts: {}, warnings: [] };
    });
    store().moveLocal('a', { laneId: 'cardio', columnId: 'con', index: 0 });
    const p1 = store().commitMove('a', { laneId: 'cardio', columnId: 'reg', index: 0 });
    store().moveLocal('a', { laneId: 'cardio', columnId: 'bil', index: 0 });
    const p2 = store().commitMove('a', { laneId: 'cardio', columnId: 'con', index: 0 });
    await Promise.all([p1, p2]);
    expect(order).toEqual([0, 1]);
  });

  it('dropAt (pointer drag) moves locally, persists and clears the drag state', async () => {
    await loaded([mkCard('a', 'cardio', 'reg'), mkCard('x', 'derm', 'con')]);
    store().startDrag('a');
    expect(store().dragging).toBe('a');
    await store().dropAt('a', { laneId: 'derm', columnId: 'con', index: 1 });
    expect(kanbanApi.moveCard).toHaveBeenCalledWith('a', { lane: 'derm', column: 'con', afterCardId: 'x', version: 0 });
    expect(store().dragging).toBeNull();
    expect(ids('derm', 'con')).toEqual(['x', 'a']);
  });
});

describe('keyboard grab / move / drop', () => {
  const setup = () => loaded([mkCard('a', 'cardio', 'reg'), mkCard('b', 'cardio', 'reg'), mkCard('x', 'cardio', 'con'), mkCard('y', 'derm', 'reg')]);
  const said = () => useUiStore.getState().announcement;

  it('moves between columns, reorders, changes swimlane, then drop persists once', async () => {
    await setup();
    store().grab('a');
    store().kbMove('right');
    expect(ids('cardio', 'con')).toEqual(['a', 'x']);
    store().kbMove('down');
    expect(ids('cardio', 'con')).toEqual(['x', 'a']);
    store().kbMove('laneDown');
    expect(store().cards.a.lane).toBe('derm');
    expect(kanbanApi.moveCard).not.toHaveBeenCalled(); // nothing saved until drop
    await store().drop();
    expect(kanbanApi.moveCard).toHaveBeenCalledTimes(1);
    expect(kanbanApi.moveCard).toHaveBeenCalledWith('a', expect.objectContaining({ lane: 'derm', column: 'con' }));
    expect(store().grabbed).toBeNull();
  });

  it('announces position and a WIP warning as you move', async () => {
    await setup();
    store().moveLocal('b', { laneId: 'cardio', columnId: 'con', index: 0 }); // con now has 2 (limit 2)
    store().grab('a');
    store().kbMove('right');
    expect(said()).toMatch(/Consultation, Cardiology, position 1 of 3/);
    expect(said()).toMatch(/over its WIP limit, 3 of 2/);
  });

  it('Escape (cancelGrab) restores the exact original position and makes no request', async () => {
    await setup();
    store().grab('b');
    store().kbMove('right');
    store().kbMove('laneDown');
    store().cancelGrab();
    expect(ids('cardio', 'reg')).toEqual(['a', 'b']);
    expect(store().counts.reg.total).toBe(3);
    expect(kanbanApi.moveCard).not.toHaveBeenCalled();
    expect(said()).toMatch(/cancelled/i);
  });

  it('says so at the edges instead of moving', async () => {
    await setup();
    store().grab('a');
    store().kbMove('left');
    expect(said()).toMatch(/cannot move left/i);
    store().kbMove('up');
    expect(ids('cardio', 'reg')).toEqual(['a', 'b']);
  });

  it('moveTo (dialog alternative) puts the card at the top of the chosen list', async () => {
    await setup();
    await store().moveTo('b', 'cardio', 'con');
    expect(ids('cardio', 'con')).toEqual(['b', 'x']);
    expect(kanbanApi.moveCard).toHaveBeenCalledWith('b', expect.objectContaining({ afterCardId: null, column: 'con' }));
  });
});
