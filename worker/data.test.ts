// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { handleData, ApiError, prepareExpenseRpc, executeRpc } from './data';
it('rejects a filter without a separator before SQL and binds a valid filter', async () => {
  const query=vi.fn().mockResolvedValue({rows:[]});
  const client={query} as any;
  await expect(handleData(client,new Request('http://localhost/api/v1/expenses?date=eqX'),'expenses','user'))
    .rejects.toBeInstanceOf(ApiError);
  expect(query).not.toHaveBeenCalled();
  const response=await handleData(client,new Request('http://localhost/api/v1/expenses?date=eq.2026-12-21'),'expenses','user');
  expect(response.status).toBe(200);
  expect(query.mock.calls[0][1]).toContain('2026-12-21');
  expect(query.mock.calls[0][0]).not.toContain('2026-12-21');
});

it('prepares ordered JSONB once, preserves SQL null and binds the same input on replay', async () => {
  const request = new Request('http://localhost/api/v1/rpc/save_expenses_v2', {
    method: 'POST', body: JSON.stringify({p_expenses: [{id: 'b'}, {id: 'a'}]}),
  });
  const reader = vi.spyOn(request.body!, 'getReader');
  const prepared = (await prepareExpenseRpc(request, 'rpc/save_expenses_v2'))!;
  const query = vi.fn().mockResolvedValue({rows: []});
  await executeRpc({query} as any, request, prepared, 'user');
  await executeRpc({query} as any, request, prepared, 'user');
  expect(reader).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0][1]).toEqual(['[{"id":"b"},{"id":"a"}]']);
  expect(query.mock.calls[1][1]).toBe(query.mock.calls[0][1]);
  const nullable = await prepareExpenseRpc(new Request(request.url, {method:'POST', body:'{"p_expenses":null}'}), 'rpc/save_expenses_v2');
  expect(nullable!.input).toEqual([null]);
});

it('accepts exactly 4 MiB and rejects one byte more before SQL', async () => {
  const make = (bytes: number) => new Request('http://localhost/api/v1/rpc/save_expenses_v3', {
    method:'POST', body: '{"p_expenses":null}' + ' '.repeat(bytes - 19),
  });
  const boundary = 4 * 1024 * 1024;
  expect(new TextEncoder().encode('{"p_expenses":null}').length).toBe(19);
  expect((await prepareExpenseRpc(make(boundary), 'rpc/save_expenses_v3'))!.input).toEqual([null]);
  await expect(prepareExpenseRpc(make(boundary+1), 'rpc/save_expenses_v3'))
    .rejects.toMatchObject({status:413, message:'REQUEST_TOO_LARGE'});
});
