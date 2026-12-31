import { describe, it, expect } from 'vitest';
import { wipStatus, adjustCounts, wouldExceed, dropIndexFromRects, cellKey } from '../lib/boardMath';

describe('wipStatus', () => {
  it('has a text label for every level (never colour-only)', () => {
    expect(wipStatus(0, 9)).toMatchObject({ level: 'none', label: 'No limit' });
    expect(wipStatus(10, 3)).toMatchObject({ level: 'ok', label: 'Within limit' });
    expect(wipStatus(10, 8)).toMatchObject({ level: 'near', label: 'Near limit' });
    expect(wipStatus(10, 10)).toMatchObject({ level: 'at', label: 'At limit' });
    expect(wipStatus(10, 13)).toMatchObject({ level: 'over', over: 3, label: 'Over limit by 3' });
  });
});

describe('adjustCounts (optimistic WIP counts)', () => {
  const counts = { reg: { total: 2, lanes: { a: 1, b: 1 } }, con: { total: 1, lanes: { a: 1 } } };
  it('moves one card between columns and lanes without mutating the input', () => {
    const next = adjustCounts(counts, { laneId: 'a', columnId: 'reg' }, { laneId: 'b', columnId: 'con' });
    expect(next).toEqual({ reg: { total: 1, lanes: { b: 1 } }, con: { total: 2, lanes: { a: 1, b: 1 } } });
    expect(counts.reg.total).toBe(2);
  });
  it('removes an emptied column and is a no-op when the cell is unchanged', () => {
    expect(adjustCounts(counts, { laneId: 'a', columnId: 'con' }, { laneId: 'a', columnId: 'reg' }).con).toBeUndefined();
    expect(adjustCounts(counts, { laneId: 'a', columnId: 'reg' }, { laneId: 'a', columnId: 'reg' })).toBe(counts);
  });
});

describe('wouldExceed', () => {
  const board = { columns: [{ _id: 'con', wipLimit: 2 }, { _id: 'reg', wipLimit: 0 }] };
  it('warns only when a move would push a limited column over', () => {
    expect(wouldExceed(board, { con: { total: 2, lanes: {} } }, { column: 'reg' }, 'con')).toBe(true);
    expect(wouldExceed(board, { con: { total: 1, lanes: {} } }, { column: 'reg' }, 'con')).toBe(false);
    expect(wouldExceed(board, { con: { total: 5, lanes: {} } }, { column: 'con' }, 'con')).toBe(false); // reorder in same column
    expect(wouldExceed(board, { reg: { total: 50, lanes: {} } }, { column: 'con' }, 'reg')).toBe(false); // no limit
  });
});

describe('dropIndexFromRects (pointer drop position)', () => {
  const rects = [{ top: 0, height: 40 }, { top: 50, height: 40 }, { top: 100, height: 40 }];
  it('counts cards whose centre is above the dragged card', () => {
    expect(dropIndexFromRects(5, rects)).toBe(0);
    expect(dropIndexFromRects(60, rects)).toBe(1);
    expect(dropIndexFromRects(110, rects)).toBe(2); // centres are at y = 20, 70, 120
    expect(dropIndexFromRects(999, rects)).toBe(3);
    expect(dropIndexFromRects(10, [])).toBe(0);
  });
  it('builds cell keys', () => expect(cellKey('l', 'c')).toBe('l:c'));
});
