import { afterEach, expect, it, vi } from 'vitest';
import { ExpenseConfirmationError, saveExpenseV2, saveExpenseV3, saveExpensesV2, saveExpensesV3 } from './backend';

const id = '91111111-1111-4111-8111-111111111151';
const other = '91111111-1111-4111-8111-111111111152';
const input = { id, amount: 31000, categoryId: other, date: '2026-12-21', timestamp: 1, note: 'QA' };
const row = { id, user_id: other, amount: 31000, category_id: other, date: input.date,
  timestamp: 1, note: 'QA', created_at: '2026-12-21', updated_at: '2026-12-21', deleted_at: null };
const calls = [
  ['save_expense_v2', () => saveExpenseV2(input), true],
  ['save_expense_v3', () => saveExpenseV3(input), true],
  ['save_expenses_v2', () => saveExpensesV2([input]), false],
  ['save_expenses_v3', () => saveExpensesV3([input]), false],
] as const;
afterEach(() => vi.unstubAllGlobals());

it.each(calls)('keeps the %s body and requests a receipt with the correct Accept', async (name, save, single) => {
  const fetch = vi.fn(async () => Response.json(single ? row : [row], { headers: {
    'x-chitieu-save-receipt': JSON.stringify({ v: 1, createdIds: [id] }), 'x-chitieu-mutation': '1',
  } }));
  vi.stubGlobal('fetch', fetch);
  const refresh = vi.fn(); window.addEventListener('chitieu-cloud-refresh', refresh);
  try {
    expect(await save()).toMatchObject({ records: [{ id, amount: 31000 }], createdIds: [id] });
    const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe('/api/v1/rpc/' + name);
    expect(new Headers(init.headers).get('prefer')).toBe('ntk-save-receipt=v1');
    expect(new Headers(init.headers).get('accept')).toBe(single ? 'application/vnd.pgrst.object+json' : 'application/json');
    const payload = JSON.parse(init.body as string);
    expect(single ? payload.p_expense_id : payload.p_expenses[0].id).toBe(id);
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally { window.removeEventListener('chitieu-cloud-refresh', refresh); }
});

it.each([null, '{bad', JSON.stringify({ v: 2, createdIds: [id] }), JSON.stringify({ v: 1, createdIds: [other] }),
  JSON.stringify({ v: 1, createdIds: [id, id] }), ' '.repeat(4097)])(
  'keeps confirmed rows without inventing creation evidence for invalid metadata %j', async receipt => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(row, { headers: receipt === null ? {} : { 'x-chitieu-save-receipt': receipt } })));
    expect(await saveExpenseV3(input)).toMatchObject({ records: [{ id }], createdIds: null });
  },
);
it('distinguishes an empty receipt from missing metadata and rejects a deleted created ID', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(row, { headers: {
    'x-chitieu-save-receipt': JSON.stringify({ v: 1, createdIds: [] }),
  } })).mockResolvedValueOnce(Response.json({ ...row, deleted_at: '2026-12-21' }, { headers: {
    'x-chitieu-save-receipt': JSON.stringify({ v: 1, createdIds: [id] }),
  } }));
  vi.stubGlobal('fetch', fetch);
  expect((await saveExpenseV3(input)).createdIds).toEqual([]);
  expect((await saveExpenseV3(input)).createdIds).toBeNull();
});
it.each([400, 409, 500])('preserves the HTTP %i error envelope without retrying POST', async status => {
  const fetch = vi.fn(async () => Response.json({ code: 'P0001', message: 'EXPENSE_CANCELLED', details: 'detail', hint: 'hint' }, { status }));
  vi.stubGlobal('fetch', fetch);
  await expect(saveExpenseV3(input)).rejects.toMatchObject({ status, code: 'P0001', message: 'EXPENSE_CANCELLED', details: 'detail', hint: 'hint' });
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('treats malformed success as unconfirmed and leaves network errors available to reconciliation', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response('<html>gateway</html>')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  vi.stubGlobal('fetch', fetch);
  await expect(saveExpenseV3(input)).rejects.toBeInstanceOf(ExpenseConfirmationError);
  await expect(saveExpenseV3(input)).rejects.toBeInstanceOf(TypeError);
  expect(fetch).toHaveBeenCalledTimes(2);
});
