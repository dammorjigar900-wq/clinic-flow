/**
 * Keyboard focus navigation across the swimlane grid (roving tabindex).
 *   Up / Down    -> previous / next card in the same column (flows across swimlanes)
 *   Left / Right -> same position in the neighbouring column of the same swimlane
 * Reads data-* attributes only (no geometry), so it works for screen readers and in tests.
 */
export function findFocusTarget(root, current, dir, columnOrder) {
  const all = Array.from(root.querySelectorAll('[data-card-id]'));
  const col = current.dataset.column;
  const lane = current.dataset.lane;

  if (dir === 'up' || dir === 'down') {
    const sameColumn = all.filter((el) => el.dataset.column === col);
    return sameColumn[sameColumn.indexOf(current) + (dir === 'down' ? 1 : -1)] || null;
  }
  const step = dir === 'right' ? 1 : -1;
  const here = all.filter((el) => el.dataset.column === col && el.dataset.lane === lane);
  const idx = Math.max(0, here.indexOf(current));
  for (let c = columnOrder.indexOf(col) + step; c >= 0 && c < columnOrder.length; c += step) {
    const cell = all.filter((el) => el.dataset.column === columnOrder[c] && el.dataset.lane === lane);
    if (cell.length) return cell[Math.min(idx, cell.length - 1)];
  }
  return null;
}

export const KEY_TO_DIR = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
