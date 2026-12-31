import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
vi.mock('../api/kanban', async () => (await import('../test/apiMock.js')).API_MOCK());
import { kanbanApi } from '../api/kanban';
import { ApiError } from '../api/client';
import { schemas, validate } from '../lib/shared';
import { installApi, installIntersectionObserver, renderBoard, cellOf, liveRegion, mkCard, BOARD, HEX, HEX_BOARD } from '../test/helpers.jsx';

const cardIn = async (lane, col, name) => within(await waitFor(() => cellOf(lane, col))).findByRole('button', { name });
const focus = (el) => act(() => el.focus());

beforeEach(() => { installIntersectionObserver(); });

describe('loading, error and empty states', () => {
  it('shows a loading state, then swimlanes, columns and cards', async () => {
    installApi({ cards: [mkCard('c1', 'cardio', 'reg'), mkCard('c2', 'derm', 'con')] });
    renderBoard();
    expect(screen.getByRole('status')).toHaveTextContent(/loading board/i);
    expect(await screen.findByRole('heading', { name: 'Patient flow' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Cardiology swimlane' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Dermatology swimlane' })).toBeInTheDocument();
    ['Registration', 'Consultation', 'Billing'].forEach((n) => expect(screen.getByRole('heading', { name: n })).toBeInTheDocument());
    expect(await cardIn('Cardiology', 'Registration', /Case c1/)).toBeInTheDocument();
    expect(await cardIn('Dermatology', 'Consultation', /Case c2/)).toBeInTheDocument();
  });

  it('shows an error with Retry when the board fails to load, and recovers', async () => {
    const user = userEvent.setup();
    installApi({ cards: [] });
    kanbanApi.getBoard.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Cannot reach the server.'));
    renderBoard();
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot reach the server/i);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('heading', { name: 'Patient flow' })).toBeInTheDocument();
  });

  it('shows an empty state for a board with no cases and "No cases" in each list', async () => {
    installApi({ cards: [] });
    renderBoard();
    expect(await screen.findByText('No cases on this board yet')).toBeInTheDocument();
    await waitFor(() => expect(within(cellOf('Cardiology', 'Registration')).getByText('No cases')).toBeInTheDocument());
  });

  it('a cell whose page fails shows its own error with Retry (other cells are unaffected)', async () => {
    const user = userEvent.setup();
    installApi({ cards: [mkCard('c1', 'cardio', 'reg'), mkCard('d1', 'derm', 'reg')] });
    const impl = kanbanApi.listCards.getMockImplementation();
    kanbanApi.listCards.mockImplementationOnce(async () => { throw new ApiError(500, 'X', 'Cell failed'); });
    renderBoard();
    const failed = await waitFor(() => { const el = screen.getAllByRole('alert').find((a) => /Cell failed/.test(a.textContent)); expect(el).toBeTruthy(); return el; });
    expect(await cardIn('Dermatology', 'Registration', /Case d1/)).toBeInTheDocument();
    kanbanApi.listCards.mockImplementation(impl);
    await user.click(within(failed).getByRole('button', { name: 'Retry' }));
    expect(await cardIn('Cardiology', 'Registration', /Case c1/)).toBeInTheDocument();
  });
});

describe('WIP limits', () => {
  const over = [mkCard('a', 'cardio', 'con'), mkCard('b', 'cardio', 'con'), mkCard('c', 'derm', 'con')];

  it('shows count/limit, a text label and a board banner when a column is over its limit', async () => {
    installApi({ cards: over });
    renderBoard();
    expect(await screen.findByText('3/2')).toBeInTheDocument();
    expect(screen.getByText(/Over limit by 1/)).toBeInTheDocument();
    expect(screen.getByText(/WIP limit exceeded:/).closest('.banner')).toHaveTextContent(/Consultation \(\+1\)/);
  });

  it('shows "At limit" without the banner when exactly at the limit', async () => {
    installApi({ cards: over.slice(0, 2) });
    renderBoard();
    expect(await screen.findByText('2/2')).toBeInTheDocument();
    expect(screen.getByText(/At limit/)).toBeInTheDocument();
    expect(screen.queryByText(/WIP limit exceeded/)).not.toBeInTheDocument();
  });

  it('managers can edit a limit with the shared validation; staff do not get the control', async () => {
    const user = userEvent.setup();
    installApi({ cards: [] });
    kanbanApi.updateColumn.mockResolvedValue({ data: { ...BOARD, columns: BOARD.columns.map((c) => (c._id === 'con' ? { ...c, wipLimit: 5 } : c)) }, counts: {} });
    renderBoard({ role: 'outlet_manager' });
    await user.click(await screen.findByRole('button', { name: 'Edit WIP limit for Consultation' }));
    const dialog = screen.getByRole('dialog', { name: /WIP limit: Consultation/ });
    const input = within(dialog).getByLabelText('WIP limit');
    await user.clear(input);
    await user.type(input, '-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save limit' }));
    const expected = validate(schemas.columnUpdateSchema, { wipLimit: '-1' }).errors.wipLimit;
    expect(await within(dialog).findByText(expected)).toBeInTheDocument();
    expect(kanbanApi.updateColumn).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, '5');
    await user.click(within(dialog).getByRole('button', { name: 'Save limit' }));
    await waitFor(() => expect(kanbanApi.updateColumn).toHaveBeenCalledWith('board1', 'con', { wipLimit: 5 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('0/5')).toBeInTheDocument();
  });

  it('staff cannot see the WIP edit control or the enforcement switch', async () => {
    installApi({ cards: [] });
    renderBoard({ role: 'staff' });
    await screen.findByRole('heading', { name: 'Patient flow' });
    expect(screen.queryByRole('button', { name: /Edit WIP limit/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('WIP limit enforcement')).not.toBeInTheDocument();
  });
});

describe('infinite scroll with server-side cursors', () => {
  const eight = Array.from({ length: 8 }, (_, i) => mkCard(`r${i}`, 'cardio', 'reg', { position: i }));

  it('loads the next page with the server cursor when the end of the list scrolls into view', async () => {
    const io = installIntersectionObserver();
    installApi({ cards: eight });
    renderBoard();
    const cell = await waitFor(() => cellOf('Cardiology', 'Registration'));
    await within(cell).findByRole('button', { name: /Case r0/ });
    expect(within(cell).getAllByRole('button', { name: /^Case r/ })).toHaveLength(6);
    expect(kanbanApi.listCards).toHaveBeenCalledWith('board1', { lane: 'cardio', column: 'reg', cursor: undefined, limit: 6 });

    const sentinel = within(cell).getByRole('button', { name: 'Load more' }).parentElement;
    await act(async () => io.trigger(sentinel));
    expect(await within(cell).findByRole('button', { name: /Case r7/ })).toBeInTheDocument();
    expect(kanbanApi.listCards).toHaveBeenLastCalledWith('board1', { lane: 'cardio', column: 'reg', cursor: '6', limit: 6 });
    expect(within(cell).getAllByRole('button', { name: /^Case r/ })).toHaveLength(8);
    expect(within(cell).queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('the visible "Load more" button works too (keyboard and screen-reader users)', async () => {
    const user = userEvent.setup();
    installApi({ cards: eight });
    renderBoard();
    const cell = await waitFor(() => cellOf('Cardiology', 'Registration'));
    await user.click(await within(cell).findByRole('button', { name: 'Load more' }));
    expect(await within(cell).findByRole('button', { name: /Case r7/ })).toBeInTheDocument();
  });

  it('each cell paginates independently', async () => {
    installApi({ cards: [...eight, mkCard('d0', 'derm', 'reg')] });
    renderBoard();
    await cardIn('Dermatology', 'Registration', /Case d0/);
    expect(within(cellOf('Dermatology', 'Registration')).queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    expect(within(cellOf('Cardiology', 'Registration')).getByRole('button', { name: 'Load more' })).toBeInTheDocument();
  });
});

describe('keyboard-accessible drag and drop', () => {
  const cards = () => [mkCard('c1', 'cardio', 'reg', { position: 1 }), mkCard('c2', 'cardio', 'reg', { position: 2 }), mkCard('x', 'cardio', 'con')];

  it('cards form ONE tab stop (roving tabindex) and arrow keys move focus around the grid', async () => {
    const user = userEvent.setup();
    installApi({ cards: cards() });
    renderBoard();
    const c1 = await cardIn('Cardiology', 'Registration', /Case c1/);
    await cardIn('Cardiology', 'Consultation', /Case x/);
    const all = screen.getAllByRole('button', { name: /^Case / });
    expect(all.filter((el) => el.getAttribute('tabindex') === '0')).toHaveLength(1);
    focus(c1);
    await user.keyboard('{ArrowDown}');
    expect(await cardIn('Cardiology', 'Registration', /Case c2/)).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(await cardIn('Cardiology', 'Consultation', /Case x/)).toHaveFocus();
  });

  it('Space picks up, Arrow moves, Space drops: persists the move and announces it', async () => {
    const user = userEvent.setup();
    installApi({ cards: cards() });
    renderBoard();
    const c1 = await cardIn('Cardiology', 'Registration', /Case c1/);
    await cardIn('Cardiology', 'Consultation', /Case x/);
    focus(c1);

    await user.keyboard(' ');
    expect(c1).toHaveAttribute('aria-pressed', 'true');
    expect(liveRegion()).toHaveTextContent(/Grabbed Case c1/);

    await user.keyboard('{ArrowRight}');
    expect(await cardIn('Cardiology', 'Consultation', /Case c1/)).toHaveFocus(); // focus follows the card
    expect(liveRegion()).toHaveTextContent(/Consultation, Cardiology, position 1 of 2/);
    expect(kanbanApi.moveCard).not.toHaveBeenCalled();

    await user.keyboard(' ');
    await waitFor(() => expect(kanbanApi.moveCard).toHaveBeenCalledWith('c1', { lane: 'cardio', column: 'con', afterCardId: null, version: 0 }));
    await waitFor(() => expect(liveRegion()).toHaveTextContent(/Saved\. Case c1 is in Consultation/));
  });

  it('reordering inside a list sends the card it now follows; Shift+Arrow changes swimlane', async () => {
    const user = userEvent.setup();
    installApi({ cards: cards() });
    renderBoard();
    const c1 = await cardIn('Cardiology', 'Registration', /Case c1/);
    focus(c1);
    await user.keyboard(' {ArrowDown} ');
    await waitFor(() => expect(kanbanApi.moveCard).toHaveBeenCalledWith('c1', expect.objectContaining({ column: 'reg', afterCardId: 'c2' })));

    const c2 = await cardIn('Cardiology', 'Registration', /Case c2/);
    focus(c2);
    await user.keyboard(' {Shift>}{ArrowDown}{/Shift} ');
    await waitFor(() => expect(kanbanApi.moveCard).toHaveBeenCalledWith('c2', expect.objectContaining({ lane: 'derm', column: 'reg' })));
  });

  it('Escape cancels: the card returns and nothing is sent to the server', async () => {
    const user = userEvent.setup();
    installApi({ cards: cards() });
    renderBoard();
    const c1 = await cardIn('Cardiology', 'Registration', /Case c1/);
    focus(c1);
    await user.keyboard(' {ArrowRight}{Escape}');
    expect(await cardIn('Cardiology', 'Registration', /Case c1/)).toHaveAttribute('aria-pressed', 'false');
    expect(kanbanApi.moveCard).not.toHaveBeenCalled();
    expect(liveRegion()).toHaveTextContent(/Move cancelled/);
  });

  it('moving into a column over its limit warns the user (toast) after saving', async () => {
    const user = userEvent.setup();
    installApi({ cards: [mkCard('c1', 'cardio', 'reg'), mkCard('x', 'cardio', 'con'), mkCard('y', 'derm', 'con')] });
    kanbanApi.moveCard.mockResolvedValue({
      data: mkCard('c1', 'cardio', 'con', { version: 1 }), counts: { con: { total: 3, lanes: { cardio: 2, derm: 1 } } },
      warnings: [{ code: 'WIP_LIMIT_EXCEEDED', column: 'con', columnName: 'Consultation', count: 3, limit: 2 }],
    });
    renderBoard();
    focus(await cardIn('Cardiology', 'Registration', /Case c1/));
    await user.keyboard(' {ArrowRight} ');
    await waitFor(() => expect(document.querySelector('.toast--warning')).toHaveTextContent(/Consultation is over its WIP limit: 3 cards, limit 2/));
    expect(liveRegion()).toHaveTextContent(/Warning: Consultation is over its WIP limit/); // screen readers hear it too
    expect(await screen.findByText('3/2')).toBeInTheDocument();
  });

  it('a failed save puts the card back and shows the reason', async () => {
    const user = userEvent.setup();
    installApi({ cards: cards() });
    kanbanApi.moveCard.mockRejectedValue(new ApiError(409, 'WIP_LIMIT_REACHED', '"Consultation" is at its WIP limit of 2.'));
    renderBoard();
    focus(await cardIn('Cardiology', 'Registration', /Case c1/));
    await user.keyboard(' {ArrowRight} ');
    await waitFor(() => expect(document.querySelector('.toast--error')).toHaveTextContent(/is at its WIP limit of 2/));
    expect(await cardIn('Cardiology', 'Registration', /Case c1/)).toBeInTheDocument();
    expect(within(cellOf('Cardiology', 'Consultation')).queryByRole('button', { name: /Case c1/ })).not.toBeInTheDocument();
    expect(liveRegion()).toHaveTextContent(/Move failed and was undone/);
  });

  it('the card dialog offers a "Move to" alternative to dragging', async () => {
    const user = userEvent.setup();
    installApi({ cards: cards() });
    renderBoard();
    focus(await cardIn('Cardiology', 'Registration', /Case c1/));
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: /Case: Case c1/ });
    await user.selectOptions(within(dialog).getByLabelText('Column', { selector: '#f-moveColumn' }), 'bil');
    await user.click(within(dialog).getByRole('button', { name: /Move to top of that list/ }));
    await waitFor(() => expect(kanbanApi.moveCard).toHaveBeenCalledWith('c1', { lane: 'cardio', column: 'bil', afterCardId: null, version: 0 }));
  });
});

describe('card forms use the shared validation rules', () => {
  it('create: empty submit shows exactly the shared-schema messages; valid submit normalises and posts', async () => {
    const user = userEvent.setup();
    installApi({ board: HEX_BOARD, cards: [] });
    kanbanApi.createCard.mockResolvedValue({ data: mkCard('new', HEX.cardio, HEX.reg, { title: 'Follow-up' }), counts: {}, warnings: [] });
    renderBoard();
    await user.click(await screen.findByRole('button', { name: '+ New case' }));
    const dialog = screen.getByRole('dialog', { name: 'New case' });
    await user.click(within(dialog).getByRole('button', { name: 'Add case' }));

    const expected = validate(schemas.cardCreateSchema, { title: '', patientCode: '', description: '', assignee: '', priority: 'normal', branch: '', lane: HEX.cardio, column: HEX.reg }).errors;
    expect(Object.keys(expected).sort()).toEqual(['branch', 'patientCode', 'title']);
    for (const msg of Object.values(expected)) expect(await within(dialog).findByText(msg)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Title')).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText('Title')).toHaveFocus(); // focus jumps to the first invalid field
    expect(kanbanApi.createCard).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Title'), '  Follow-up  ');
    await user.type(within(dialog).getByLabelText('Patient code'), 'pt-1234');
    await user.selectOptions(within(dialog).getByLabelText('Branch'), 'Bopal');
    await user.click(within(dialog).getByRole('button', { name: 'Add case' }));
    await waitFor(() => expect(kanbanApi.createCard).toHaveBeenCalledWith('board1', {
      title: 'Follow-up', patientCode: 'PT-1234', priority: 'normal', branch: 'Bopal', lane: HEX.cardio, column: HEX.reg,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('server 422 messages land on the same fields', async () => {
    const user = userEvent.setup();
    installApi({ board: HEX_BOARD, cards: [] });
    kanbanApi.createCard.mockRejectedValue(new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', { patientCode: 'Already in use' }));
    renderBoard();
    await user.click(await screen.findByRole('button', { name: '+ New case' }));
    const dialog = screen.getByRole('dialog', { name: 'New case' });
    await user.type(within(dialog).getByLabelText('Title'), 'X');
    await user.type(within(dialog).getByLabelText('Patient code'), 'PT-1234');
    await user.selectOptions(within(dialog).getByLabelText('Branch'), 'Gota');
    await user.click(within(dialog).getByRole('button', { name: 'Add case' }));
    expect(await within(dialog).findByText('Already in use')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Patient code')).toHaveAttribute('aria-invalid', 'true');
  });

  it('edit: clearing the title shows the shared message and does not call the API; Esc closes and restores focus', async () => {
    const user = userEvent.setup();
    installApi({ cards: [mkCard('c1', 'cardio', 'reg')] });
    renderBoard();
    const card = await cardIn('Cardiology', 'Registration', /Case c1/);
    focus(card);
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: /Case: Case c1/ });
    await user.clear(within(dialog).getByLabelText('Title'));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    const expected = validate(schemas.cardUpdateSchema, { title: '' }).errors.title;
    expect(await within(dialog).findByText(expected)).toBeInTheDocument();
    expect(kanbanApi.updateCard).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await cardIn('Cardiology', 'Registration', /Case c1/)).toHaveFocus();
  });
});

describe('activity feed (cursor-paginated)', () => {
  it('opens a drawer and loads older entries with the cursor', async () => {
    const user = userEvent.setup();
    installApi({ cards: [] });
    const row = (n) => ({ _id: `a${n}`, type: 'moved', cardTitle: `Case ${n}`, byName: 'Asha', from: { lane: 'Cardiology', column: 'Registration' }, to: { lane: 'Cardiology', column: 'Triage' }, createdAt: '2026-12-05T10:00:00.000Z' });
    kanbanApi.listActivity
      .mockResolvedValueOnce({ data: [row(1), row(2)], meta: { hasMore: true, nextCursor: 'CUR1' } })
      .mockResolvedValueOnce({ data: [row(3)], meta: { hasMore: false, nextCursor: null } });
    renderBoard();
    await user.click(await screen.findByRole('button', { name: 'Activity' }));
    const dialog = await screen.findByRole('dialog', { name: 'Board activity' });
    expect(await within(dialog).findByText(/Case 2/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Load more' }));
    expect(await within(dialog).findByText(/Case 3/)).toBeInTheDocument();
    expect(kanbanApi.listActivity).toHaveBeenLastCalledWith('board1', { cursor: 'CUR1', limit: 12 });
    expect(within(dialog).queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});
