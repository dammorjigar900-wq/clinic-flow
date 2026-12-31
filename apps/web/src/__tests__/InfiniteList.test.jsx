import { describe, it, expect, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InfiniteList } from '../components/InfiniteList';
import { installIntersectionObserver } from '../test/helpers.jsx';

const base = { items: [], renderItem: (i) => <li key={i}>{i}</li>, label: 'Things', onLoadMore: vi.fn(), onRetry: vi.fn(), hasMore: false, empty: <p>Nothing here</p> };

describe('InfiniteList states', () => {
  it('loading: accessible skeleton', () => {
    render(<InfiniteList {...base} loading hasMore />);
    expect(screen.getByRole('status')).toHaveTextContent(/loading things/i);
  });
  it('error: message with a working Retry', async () => {
    const onRetry = vi.fn();
    render(<InfiniteList {...base} error="Server exploded" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Server exploded');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it('empty: shows the empty node', () => {
    render(<InfiniteList {...base} />);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });
  it('items: renders a labelled list; no "Load more" at the end', () => {
    render(<InfiniteList {...base} items={['a', 'b']} />);
    expect(screen.getByRole('list', { name: 'Things' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
  it('more pages: sentinel scrolling OR the button triggers loading; stops while a page is loading', async () => {
    const io = installIntersectionObserver();
    const onLoadMore = vi.fn();
    const { rerender } = render(<InfiniteList {...base} items={['a']} hasMore onLoadMore={onLoadMore} />);
    await act(async () => io.trigger(screen.getByRole('button', { name: 'Load more' }).parentElement));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(onLoadMore).toHaveBeenCalledTimes(2);
    rerender(<InfiniteList {...base} items={['a']} hasMore loadingMore onLoadMore={onLoadMore} />);
    expect(screen.getByText(/loading more/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
  it('a failed next page keeps the items and offers Retry', async () => {
    const onRetry = vi.fn();
    render(<InfiniteList {...base} items={['a']} hasMore moreError="offline" onRetry={onRetry} />);
    expect(screen.getByText('a')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load more.*offline/i);
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });
});
