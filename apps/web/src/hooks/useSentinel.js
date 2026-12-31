import { useEffect, useRef } from 'react';

/**
 * Calls onVisible when the returned ref's element scrolls into view (IntersectionObserver).
 * fallback 'immediate': environments without IntersectionObserver run the callback straight away
 * (used for lazy first-load); 'none': do nothing and rely on the visible "Load more" button.
 */
export function useSentinel(onVisible, { enabled = true, rootRef, rootMargin = '160px', fallback = 'none' } = {}) {
  const ref = useRef(null);
  const cb = useRef(onVisible);
  cb.current = onVisible;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      if (fallback === 'immediate') cb.current();
      return undefined;
    }
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) cb.current(); },
      { root: (rootRef && rootRef.current) || null, rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [enabled, rootRef, rootMargin, fallback]);
  return ref;
}
