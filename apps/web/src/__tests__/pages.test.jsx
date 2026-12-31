import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
vi.mock('../api/kanban', async () => (await import('../test/apiMock.js')).API_MOCK());
vi.mock('socket.io-client', async () => (await import('../test/fakeSocket.js')).makeIoMock()); // App starts a socket after sign-in
import { kanbanApi } from '../api/kanban';
import { ApiError } from '../api/client';
import App from '../App';
import { useAuthStore } from '../store/authStore';
import { schemas, validate } from '../lib/shared';
import { CLINIC_TEMPLATE } from '../lib/templates';
import { installIntersectionObserver, signIn } from '../test/helpers.jsx';

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const renderApp = (path) => render(<MemoryRouter initialEntries={[path]}><App /><Where /></MemoryRouter>);

describe('routing & auth guard', () => {
  it('sends signed-out visitors to the login page and back to where they were headed after sign in', async () => {
    const user = userEvent.setup();
    kanbanApi.login.mockResolvedValue({ token: 'jwt', user: { _id: 'u', name: 'Asha', role: 'admin' } });
    kanbanApi.listBoards.mockResolvedValue({ data: [], meta: { hasMore: false, nextCursor: null } });
    renderApp('/boards');
    expect(await screen.findByRole('heading', { name: 'Clinic Flow' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
    await user.type(screen.getByLabelText('Email'), 'Admin@Example.com');
    await user.type(screen.getByLabelText('Password'), 'ChangeMe-12345');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/boards'));
    expect(kanbanApi.login).toHaveBeenCalledWith('admin@example.com', 'ChangeMe-12345'); // normalised by the SHARED schema
    expect(useAuthStore.getState().token).toBe('jwt');
  });

  it('unknown URLs show a not-found page', async () => {
    renderApp('/nope');
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });

  it('signing out returns to login', async () => {
    const user = userEvent.setup();
    signIn('staff');
    kanbanApi.listBoards.mockResolvedValue({ data: [], meta: { hasMore: false, nextCursor: null } });
    renderApp('/boards');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/login'));
  });
});

describe('login form (shared validation)', () => {
  it('shows exactly the shared-schema messages and does not call the API', async () => {
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    const expected = validate(schemas.loginSchema, { email: 'not-an-email', password: '' }).errors;
    expect(await screen.findByText(expected.email)).toBeInTheDocument();
    expect(screen.getByText(expected.password)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/fix the 2 highlighted fields/i);
    expect(kanbanApi.login).not.toHaveBeenCalled();
  });

  it('shows a wrong-password error from the server', async () => {
    const user = userEvent.setup();
    kanbanApi.login.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'Invalid email or password'));
    renderApp('/login');
    await user.type(screen.getByLabelText('Email'), 'a@b.com');
    await user.type(screen.getByLabelText('Password'), 'whatever-1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    expect(useAuthStore.getState().token).toBeNull();
  });
});

describe('boards list: infinite scroll, empty and error states', () => {
  const board = (n) => ({ _id: `b${n}`, name: `Board ${n}`, columns: [1, 2], lanes: [1], cardCount: n });
  beforeEach(() => signIn('staff'));

  it('loads page 1, then page 2 via the cursor when scrolled / Load more is used', async () => {
    const io = installIntersectionObserver();
    kanbanApi.listBoards
      .mockResolvedValueOnce({ data: [board(1), board(2)], meta: { hasMore: true, nextCursor: 'CUR' } })
      .mockResolvedValueOnce({ data: [board(3)], meta: { hasMore: false, nextCursor: null } });
    renderApp('/boards');
    expect(await screen.findByRole('link', { name: /Board 2/ })).toBeInTheDocument();
    expect(kanbanApi.listBoards).toHaveBeenCalledWith({ cursor: undefined, limit: 8 });
    const sentinel = screen.getByRole('button', { name: 'Load more' }).parentElement;
    await act(async () => io.trigger(sentinel));
    expect(await screen.findByRole('link', { name: /Board 3/ })).toBeInTheDocument();
    expect(kanbanApi.listBoards).toHaveBeenLastCalledWith({ cursor: 'CUR', limit: 8 });
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Board \d/ })).toHaveLength(3);
  });

  it('empty state differs for staff and managers', async () => {
    kanbanApi.listBoards.mockResolvedValue({ data: [], meta: { hasMore: false, nextCursor: null } });
    renderApp('/boards');
    expect(await screen.findByText('No boards yet')).toBeInTheDocument();
    expect(screen.getByText(/ask a clinic manager/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ New board' })).not.toBeInTheDocument();
  });

  it('error state with Retry', async () => {
    const user = userEvent.setup();
    kanbanApi.listBoards.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Cannot reach the server.'))
      .mockResolvedValueOnce({ data: [board(1)], meta: { hasMore: false, nextCursor: null } });
    renderApp('/boards');
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach the server/i);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('link', { name: /Board 1/ })).toBeInTheDocument();
  });

  it('managers create a board (shared validation, clinic template) and land on it', async () => {
    const user = userEvent.setup();
    signIn('admin');
    kanbanApi.listBoards.mockResolvedValue({ data: [], meta: { hasMore: false, nextCursor: null } });
    kanbanApi.createBoard.mockResolvedValue({ data: { _id: 'new1' } });
    const { container } = renderApp('/boards');
    await user.click(await screen.findByRole('button', { name: '+ New board' }));
    const dialog = screen.getByRole('dialog', { name: 'New board' });
    await user.click(within(dialog).getByRole('button', { name: 'Create board' }));
    const expected = validate(schemas.boardCreateSchema, { name: '', ...CLINIC_TEMPLATE }).errors.name;
    expect(await within(dialog).findByText(expected)).toBeInTheDocument();
    expect(kanbanApi.createBoard).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Board name'), 'Satellite Clinic');
    await user.click(within(dialog).getByRole('button', { name: 'Create board' }));
    await waitFor(() => expect(kanbanApi.createBoard).toHaveBeenCalledWith({ name: 'Satellite Clinic', wipMode: 'soft', ...CLINIC_TEMPLATE }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/boards/new1'));
    expect(container).toBeTruthy();
  });
});
