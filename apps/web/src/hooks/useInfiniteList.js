import { useCallback, useEffect, useRef, useState } from 'react';

const blank = { items: [], hasMore: true, loading: true, loadingMore: false, error: null, moreError: null };
const keyOf = (i) => i._id ?? i.seq; // rows are identified by _id (or seq for event logs)
const dedupe = (items) => { const seen = new Set(); return items.filter((i) => (seen.has(keyOf(i)) ? false : seen.add(keyOf(i)))); };

/**
 * Cursor-paginated list for the boards page and the activity feed.
 * fetchPage(cursor) -> { data, meta: { hasMore, nextCursor } }. The cursor is opaque: only the server understands it.
 */
export function useInfiniteList(fetchPage, deps = []) {
  const [state, setState] = useState(blank);
  const stateRef = useRef(state);
  stateRef.current = state;
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const cursorRef = useRef(null);
  const seq = useRef(0);
  const inflight = useRef(false);

  const loadFirst = useCallback(async () => {
    const id = ++seq.current;
    inflight.current = false;
    cursorRef.current = null;
    setState(blank);
    try {
      const res = await fetchRef.current(undefined);
      if (id !== seq.current) return;
      cursorRef.current = res.meta.nextCursor;
      setState({ items: res.data, hasMore: res.meta.hasMore, loading: false, loadingMore: false, error: null, moreError: null });
    } catch (e) {
      if (id !== seq.current) return;
      setState({ ...blank, loading: false, hasMore: false, error: e.message });
    }
  }, []);

  const loadMore = useCallback(async () => {
    const s = stateRef.current;
    if (inflight.current || s.loading || s.loadingMore || !s.hasMore || s.error) return;
    inflight.current = true;
    const id = seq.current;
    setState((p) => ({ ...p, loadingMore: true, moreError: null }));
    try {
      const res = await fetchRef.current(cursorRef.current);
      if (id !== seq.current) return;
      cursorRef.current = res.meta.nextCursor;
      setState((p) => ({ ...p, items: dedupe([...p.items, ...res.data]), hasMore: res.meta.hasMore, loadingMore: false }));
    } catch (e) {
      if (id !== seq.current) return;
      setState((p) => ({ ...p, loadingMore: false, moreError: e.message }));
    } finally {
      if (id === seq.current) inflight.current = false;
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { loadFirst(); }, deps);

  // Live updates (Socket.io) edit rows already on screen without refetching.
  const patch = useCallback((fn) => setState((p) => ({ ...p, items: fn(p.items) })), []);

  return { ...state, loadMore, patch, reload: loadFirst, retry: state.error ? loadFirst : loadMore };
}
