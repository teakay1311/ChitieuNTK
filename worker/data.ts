import type { ClientBase } from 'pg';
import { rpc } from './rpc';

const common = ['id', 'user_id', 'created_at'];
const tables: Record<string, { filters: string[]; insert?: string[]; update?: string[]; delete?: true }> = {
  profiles: { filters: ['id'] },
  categories: {
    filters: common,
    insert: [...common, 'name', 'icon', 'color'],
    update: ['hidden_at', 'archived_at', 'merged_into_category_id', 'suggestion_intent'],
    delete: true,
  },
  expenses: {
    filters: [...common, 'category_id', 'date', 'timestamp', 'deleted_at'],
    insert: [...common, 'amount', 'category_id', 'date', 'timestamp', 'note', 'deleted_at', 'updated_at'],
    update: ['amount', 'category_id', 'date', 'timestamp', 'note', 'deleted_at', 'updated_at'],
    delete: true,
  },
  category_suggestion_aliases: {
    filters: [...common, 'deleted_at'],
    insert: ['user_id', 'category_id', 'phrase'],
    update: ['category_id', 'phrase', 'deleted_at', 'updated_at'],
  },
};

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function invalid(): never { throw new ApiError(400, 'INVALID_REQUEST'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid();
  return value as Record<string, unknown>;
}

export function isReadRequest(request: Request, resource: string) {
  const name = resource.startsWith('rpc/') ? resource.slice(4) : '';
  return request.method === 'GET' || request.method === 'HEAD'
    || (Object.hasOwn(rpc, name) && rpc[name].read === true);
}

const receiptFunctions = new Set(['save_expense_v2', 'save_expense_v3', 'save_expenses_v2', 'save_expenses_v3']);
const recoverableFunctions = new Set([...receiptFunctions,
  'sync_offline_expense_draft', 'sync_offline_expense_draft_v2', 'sync_offline_expense_draft_v3']);
export function wantsSaveReceipt(request: Request, resource: string) {
  return request.method === 'POST' && receiptFunctions.has(resource.replace(/^rpc\//, ''))
    && resource.startsWith('rpc/')
    && request.headers.get('prefer')?.split(',').some(token => token.trim() === 'ntk-save-receipt=v1') === true;
}

const maxBodyBytes = 4 * 1024 * 1024;
async function jsonBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return invalid();
  let bytes = 0;
  const decoder = new TextDecoder();
  let body = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBodyBytes) {
      await reader.cancel();
      throw new ApiError(413, 'REQUEST_TOO_LARGE');
    }
    body += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(body + decoder.decode()); } catch { return invalid(); }
}

function result(request: Request, rows: unknown[], headers: HeadersInit = {}) {
  if (request.headers.get('accept')?.includes('application/vnd.pgrst.object+json')) {
    if (rows.length !== 1) {
      return Response.json({
        code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object',
        details: 'The result contains ' + rows.length + ' rows', hint: null,
      }, { status: 406, headers });
    }
    return Response.json(rows[0], { headers });
  }
  return Response.json(rows, { headers });
}

type PreparedRpc = { name: string; sql: string; input: unknown[]; receiptIds: string[] | null };

async function prepareRpc(request: Request, name: string): Promise<PreparedRpc> {
  if (!Object.hasOwn(rpc, name) || request.method !== 'POST') throw new ApiError(404, 'NOT_FOUND');
  const spec = rpc[name];
  const fields = spec.args ? spec.args.split(' ').map(field => field.split(':')) : [];
  const payload = object(await jsonBody(request));
  if (!fields.every(([key]) => Object.hasOwn(payload, key)) || Object.keys(payload).length !== fields.length) return invalid();
  let receiptIds: string[] | null = null;
  if (wantsSaveReceipt(request, 'rpc/' + name)) {
    const items = name.startsWith('save_expenses_') ? payload.p_expenses : [{ id: payload.p_expense_id }];
    // Invalid/legacy UUID representations retain the original RPC validation and errors.
    if (Array.isArray(items) && items.length > 0 && items.length <= 100
      && items.every(item => item && typeof item === 'object' && typeof item.id === 'string' && uuid.test(item.id))) {
      receiptIds = [...new Set(items.map(item => (item.id as string).toLowerCase()))].sort();
    }
  }
  const args = fields.map(([, cast], index) => '$' + (index + 1) + '::' + cast).join(', ');
  const input = fields.map(([key, cast]) => cast === 'jsonb' && payload[key] !== null
    ? JSON.stringify(payload[key]) : payload[key]);
  const call = 'public.' + name + '(' + args + ')';
  return { name, sql: spec.rows ? 'select to_jsonb(item) as data from ' + call + ' as item'
    : 'select to_jsonb(' + call + ') as data', input, receiptIds };
}

export async function prepareExpenseRpc(request: Request, resource: string) {
  const name = resource.startsWith('rpc/') ? resource.slice(4) : '';
  if (request.method !== 'POST' || !recoverableFunctions.has(name)) return undefined;
  return prepareRpc(request, name);
}

export async function executeRpc(client: ClientBase, request: Request, prepared: PreparedRpc, userId: string,
  control?: { beforeExecute(): Promise<void>; beforeMetadata(): Promise<void> }) {
  const { name, sql, input, receiptIds } = prepared;
  await control?.beforeExecute();
  const { rows } = await client.query(sql, input);
  const spec = rpc[name];
  if (spec.rows) {
    const records = rows.map(row => row.data);
    const headers = new Headers();
    if (receiptIds) {
      await control?.beforeMetadata();
      const { rows: [metadata] } = await client.query(`select current_setting('ntk.save_receipt_version', true) as version,
        current_setting('ntk.save_receipt_created_ids', true) as ids`);
      let created: unknown;
      try { created = JSON.parse(metadata?.ids ?? ''); } catch { /* Invalid metadata is unknown, not a failed save. */ }
      if (metadata?.version === '1' && Array.isArray(created) && created.length <= 100
        && created.every(id => typeof id === 'string' && uuid.test(id) && receiptIds.includes(id.toLowerCase())
          && records.some(row => row?.id === id.toLowerCase() && row.user_id === userId.toLowerCase() && row.deleted_at === null))) {
        headers.set('x-chitieu-save-receipt', JSON.stringify({ v: 1,
          createdIds: [...new Set(created.map(id => id.toLowerCase()))].sort() }));
      }
    }
    return result(request, records, headers);
  }
  return Response.json(rows[0].data);
}

async function callFunction(client: ClientBase, request: Request, name: string, userId: string) {
  return executeRpc(client, request, await prepareRpc(request, name), userId);
}

const operators = { eq: '=', lte: '<=', gte: '>=' };
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function queryOptions(query: URLSearchParams, filters: string[], bind: (value: unknown) => string) {
  const where: string[] = [];
  for (const [key, rule] of query) {
    if (['select', 'order', 'limit', 'offset', 'columns'].includes(key)) continue;
    if (!filters.includes(key)) return invalid();
    if (rule === 'is.null' || rule === 'not.is.null') {
      where.push(key + (rule === 'is.null' ? ' is null' : ' is not null'));
      continue;
    }
    const separator = rule.indexOf('.');
    if (separator <= 0) return invalid();
    const op = rule.slice(0, separator);
    const value = rule.slice(separator + 1);
    if (Object.hasOwn(operators, op)) {
      where.push(key + ' ' + operators[op as keyof typeof operators] + ' ' + bind(value));
    } else if (key === 'id' && op === 'in' && value.startsWith('(') && value.endsWith(')')) {
      const ids = value.slice(1, -1).split(',');
      if (ids.length > 1000 || !ids.every(id => uuid.test(id))) return invalid();
      where.push('id = any(' + bind(ids) + '::uuid[])');
    } else return invalid();
  }
  const order = query.get('order')?.split(',').map(term => {
    const [key, direction, extra] = term.split('.');
    if (!filters.includes(key) || !['asc', 'desc'].includes(direction) || extra !== undefined) return invalid();
    return key + ' ' + direction;
  }).join(', ');
  const limit = Number(query.get('limit') ?? 1000);
  const offset = Number(query.get('offset') ?? 0);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 1000 || !Number.isSafeInteger(offset) || offset < 0) return invalid();
  const projection = query.get('select') ?? '*';
  if (projection !== '*' && projection !== 'id') return invalid();
  return { where: where.length ? ' where ' + where.join(' and ') : '', order, limit, offset, projection };
}

export async function handleData(client: ClientBase, request: Request, resource: string, userId: string) {
  if (resource.startsWith('rpc/')) return callFunction(client, request, resource.slice(4), userId);
  if (!Object.hasOwn(tables, resource)) throw new ApiError(404, 'NOT_FOUND');
  const { filters, insert, update, delete: allowDelete } = tables[resource];
  const params: unknown[] = [];
  const bind = (value: unknown) => '$' + params.push(value);
  const table = 'public.' + resource;
  const query = new URL(request.url).searchParams;
  const { where, order, limit, offset, projection } = queryOptions(query, filters, bind);
  const prefer = request.headers.get('prefer') ?? '';
  if (request.method === 'GET' || request.method === 'HEAD') {
    const headers = new Headers();
    if (prefer.includes('count=exact')) {
      const { rows } = await client.query('select count(*) as total from ' + table + where, params);
      headers.set('content-range', '*/' + rows[0].total);
    }
    if (request.method === 'HEAD') return new Response(null, { headers });
    const { rows } = await client.query(
      'select to_jsonb(item) as data from (select ' + projection + ' from ' + table + where
      + (order ? ' order by ' + order : '') + ' limit ' + bind(limit) + ' offset ' + bind(offset) + ') as item', params,
    );
    return result(request, rows.map(row => row.data), headers);
  }

  const identity = query.get('id') ?? '';
  const hasExactIdentity = (identity.startsWith('eq.') && uuid.test(identity.slice(3))) || identity.startsWith('in.(');
  let mutation: string;
  if (request.method === 'POST' && insert && !where) {
    const body = await jsonBody(request);
    const values = (Array.isArray(body) ? body : [body]).map(object);
    if (!values.length || values.length > 1000) return invalid();
    const keys = Object.keys(values[0]);
    if (!keys.includes('user_id') || !keys.every(key => insert.includes(key))) return invalid();
    if (!values.every(item => item.user_id === userId && Object.keys(item).length === keys.length
      && keys.every(key => Object.hasOwn(item, key)))) return invalid();
    const rows = values.map(item => '(' + keys.map(key => bind(item[key])).join(', ') + ')');
    mutation = 'insert into ' + table + ' (' + keys.join(', ') + ') values ' + rows.join(', ');
  } else if ((request.method === 'PATCH' || request.method === 'DELETE') && where && hasExactIdentity) {
    if (request.method === 'DELETE' && allowDelete) {
      mutation = 'delete from ' + table + where;
    } else if (request.method === 'PATCH' && update) {
      const changes = Object.entries(object(await jsonBody(request)));
      if (!changes.length || !changes.every(([key]) => update.includes(key))) return invalid();
      mutation = 'update ' + table + ' set ' + changes.map(([key, value]) => key + ' = ' + bind(value)).join(', ') + where;
    } else throw new ApiError(405, 'METHOD_NOT_ALLOWED');
  } else throw new ApiError(405, 'METHOD_NOT_ALLOWED');

  if (!prefer.includes('return=representation')) {
    await client.query(mutation, params);
    return new Response(null, { status: 204 });
  }
  const { rows } = await client.query('with item as (' + mutation + ' returning *) select to_jsonb(item) as data from item', params);
  return result(request, rows.map(row => row.data));
}
