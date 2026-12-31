import { useSentinel } from '../hooks/useSentinel';
import { Skeleton, ErrorState } from './States';

/**
 * One list component for every list in the app: loading, error, empty, end-of-list, load-more-failed.
 * Scrolling the sentinel into view loads the next server page (cursor); a visible "Load more" button
 * does the same for keyboard / assistive-tech users, so infinite scroll is never mouse-only.
 */
export function InfiniteList({
  items, renderItem, loading, loadingMore, error, moreError, hasMore, onLoadMore, onRetry,
  empty = null, label, className = '', listClassName = 'list', rootRef, skeletons = 3,
}) {
  const sentinelRef = useSentinel(onLoadMore, { enabled: Boolean(hasMore && !loading && !loadingMore && !error && !moreError), rootRef });

  if (loading && items.length === 0) return <Skeleton count={skeletons} label={`Loading ${label || 'list'}`} />;
  if (error && items.length === 0) return <ErrorState message={error} onRetry={onRetry} compact />;
  if (items.length === 0 && !hasMore) return empty;

  return (
    <div className={className}>
      <ul aria-label={label} className={listClassName}>{items.map(renderItem)}</ul>
      {loadingMore && <p role="status" className="muted small">Loading more…</p>}
      {moreError && (
        <div role="alert" className="inline-error">
          <span>Could not load more. {moreError}</span>
          <button type="button" className="btn btn--small" onClick={onRetry}>Retry</button>
        </div>
      )}
      {hasMore && !loadingMore && !moreError && (
        <div ref={sentinelRef} className="sentinel">
          <button type="button" className="link-btn" onClick={onLoadMore}>Load more</button>
        </div>
      )}
    </div>
  );
}
