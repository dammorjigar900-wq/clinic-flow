import { describe, it, expect } from 'vitest';
import { findFocusTarget } from '../lib/kbNav';

function grid() {
  // 2 lanes x 3 columns; ids like "<lane><column><n>"
  const root = document.createElement('div');
  const spec = { 'a:c1': 2, 'a:c2': 1, 'a:c3': 0, 'b:c1': 1, 'b:c2': 0, 'b:c3': 2 };
  Object.entries(spec).forEach(([k, n]) => {
    const [lane, col] = k.split(':');
    for (let i = 0; i < n; i++) {
      const el = document.createElement('div');
      Object.assign(el.dataset, { cardId: `${lane}${col}${i}`, lane, column: col });
      root.appendChild(el);
    }
  });
  return root;
}
const order = ['c1', 'c2', 'c3'];
const el = (root, id) => root.querySelector(`[data-card-id="${id}"]`);

describe('findFocusTarget', () => {
  it('Down/Up walks the same column across swimlanes', () => {
    const root = grid();
    expect(findFocusTarget(root, el(root, 'ac10'), 'down', order).dataset.cardId).toBe('ac11');
    expect(findFocusTarget(root, el(root, 'ac11'), 'down', order).dataset.cardId).toBe('bc10');
    expect(findFocusTarget(root, el(root, 'bc10'), 'up', order).dataset.cardId).toBe('ac11');
    expect(findFocusTarget(root, el(root, 'ac10'), 'up', order)).toBeNull();
  });
  it('Right/Left keeps the swimlane, keeps the position (clamped) and skips empty cells', () => {
    const root = grid();
    expect(findFocusTarget(root, el(root, 'ac11'), 'right', order).dataset.cardId).toBe('ac20'); // clamped to last card
    expect(findFocusTarget(root, el(root, 'ac20'), 'right', order)).toBeNull(); // lane a, column c3 is empty
    expect(findFocusTarget(root, el(root, 'bc10'), 'right', order).dataset.cardId).toBe('bc30'); // skips empty b:c2
    expect(findFocusTarget(root, el(root, 'bc31'), 'left', order).dataset.cardId).toBe('bc10');
  });
});
