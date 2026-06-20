import { createClient, type User } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const appUrl = import.meta.env.VITE_APP_URL as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const PASSWORD_RECOVERY_STORAGE_KEY = 'chi-tieu-ntk-password-recovery';

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key'
);

export type AppUser = User;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface SupabaseErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
}

export function handleSupabaseError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: SupabaseErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
  console.error('Supabase Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function logSupabaseError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: SupabaseErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
  };
  console.error('Supabase Error: ', JSON.stringify(errInfo));
}

export function requireSupabaseConfig() {
  if (!isSupabaseConfigured) {
    throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment variables.');
  }
}

export function getAuthRedirectUrl(path = '/') {
  const baseUrl = appUrl || (typeof window !== 'undefined' ? window.location.origin : '');
  const normalizedBase = baseUrl.replace(/\/$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

export const nowIso = () => new Date().toISOString();

export const mapProfile = (row: any) => ({
  id: row.id,
  email: row.email,
  monthlyBudget: row.monthly_budget || 0,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const mapCategory = (row: any) => ({
  id: row.id,
  userId: row.user_id,
  name: row.name,
  icon: row.icon,
  color: row.color,
  hiddenAt: row.hidden_at || null,
  archivedAt: row.archived_at || null,
  mergedIntoCategoryId: row.merged_into_category_id || null,
  createdAt: row.created_at,
});

export const mapExpense = (row: any) => ({
  id: row.id,
  userId: row.user_id,
  amount: Number(row.amount || 0),
  categoryId: row.category_id,
  date: row.date,
  timestamp: Number(row.timestamp || 0),
  note: row.note || '',
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  deletedAt: row.deleted_at || null,
});

export type ExpenseInput = {
  amount: number;
  categoryId: string;
  date: string;
  timestamp: number;
  note: string;
};

export type ExpenseRecord = ReturnType<typeof mapExpense>;
export type CategoryRecord = ReturnType<typeof mapCategory>;

export function isCategorySelectable(category: CategoryRecord) {
  return !category.hiddenAt && !category.archivedAt && !category.mergedIntoCategoryId;
}

export class CategoryInUseError extends Error {
  count: number;

  constructor(count: number) {
    super('CATEGORY_IN_USE');
    this.name = 'CategoryInUseError';
    this.count = count;
  }
}

export function isCategoryInUseError(error: unknown): error is CategoryInUseError {
  return error instanceof CategoryInUseError;
}

export type SystemCheckResult = {
  key: string;
  ok: boolean;
  label: string;
  detail: string;
};

export async function signInWithEmail(email: string, password: string) {
  requireSupabaseConfig();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signUpWithEmail(email: string, password: string) {
  requireSupabaseConfig();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: getAuthRedirectUrl('/auth/callback?type=signup'),
    },
  });
  if (error) throw error;
  return data;
}

export async function sendPasswordReset(email: string) {
  requireSupabaseConfig();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: getAuthRedirectUrl('/reset-password'),
  });
  if (error) throw error;
}

export async function updatePassword(password: string) {
  requireSupabaseConfig();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function fetchProfile(userId: string) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw error;
  return data ? mapProfile(data) : null;
}

export async function ensureProfile(user: User) {
  const profile = await fetchProfile(user.id);
  if (profile) return profile;

  const { data, error } = await supabase
    .from('profiles')
    .insert({
      id: user.id,
      email: user.email || '',
      created_at: nowIso(),
      updated_at: nowIso(),
    })
    .select()
    .single();

  if (error) throw error;
  return mapProfile(data);
}

export async function fetchCategories(userId: string) {
  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data || []).map(mapCategory);
}

export async function createCategory(
  userId: string,
  category: { name: string; icon: string; color: string },
  id: string = crypto.randomUUID()
) {
  const { data, error } = await supabase
    .from('categories')
    .insert({
      id,
      user_id: userId,
      name: category.name,
      icon: category.icon,
      color: category.color,
      created_at: nowIso(),
    })
    .select()
    .single();

  if (error) throw error;
  return mapCategory(data);
}

export async function countExpensesForCategory(userId: string, id: string) {
  const { count, error } = await supabase
    .from('expenses')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('category_id', id);

  if (error) throw error;
  return count || 0;
}

export async function deleteCategory(userId: string, id: string) {
  const usageCount = await countExpensesForCategory(userId, id);
  if (usageCount > 0) throw new CategoryInUseError(usageCount);

  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('user_id', userId)
    .eq('id', id);

  if (error) throw error;
}

export async function updateCategoryState(
  userId: string,
  id: string,
  updates: { hidden?: boolean; archived?: boolean; mergedIntoCategoryId?: string | null }
) {
  const now = nowIso();
  const payload: Record<string, string | null> = {};

  if (typeof updates.hidden === 'boolean') {
    payload.hidden_at = updates.hidden ? now : null;
  }

  if (typeof updates.archived === 'boolean') {
    payload.archived_at = updates.archived ? now : null;
    if (!updates.archived) payload.merged_into_category_id = null;
  }

  if ('mergedIntoCategoryId' in updates) {
    payload.merged_into_category_id = updates.mergedIntoCategoryId || null;
  }

  const { data, error } = await supabase
    .from('categories')
    .update(payload)
    .eq('user_id', userId)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return mapCategory(data);
}

export async function mergeCategory(userId: string, sourceId: string, targetId: string) {
  if (sourceId === targetId) throw new Error('Cannot merge a category into itself.');

  const now = nowIso();
  const { data: target, error: targetError } = await supabase
    .from('categories')
    .select('*')
    .eq('user_id', userId)
    .eq('id', targetId)
    .maybeSingle();

  if (targetError) throw targetError;
  if (!target) throw new Error('Target category not found.');

  const { error: expensesError } = await supabase
    .from('expenses')
    .update({ category_id: targetId, updated_at: now })
    .eq('user_id', userId)
    .eq('category_id', sourceId);

  if (expensesError) throw expensesError;

  const { data, error } = await supabase
    .from('categories')
    .update({
      archived_at: now,
      hidden_at: null,
      merged_into_category_id: targetId,
    })
    .eq('user_id', userId)
    .eq('id', sourceId)
    .select()
    .single();

  if (error) throw error;
  return mapCategory(data);
}

export async function fetchExpenses(
  userId: string,
  options: { startTimestamp?: number; endTimestamp?: number; limit?: number; deleted?: 'active' | 'deleted' | 'all' } = {}
) {
  const buildRequest = (includeCount = false) => {
    let request = includeCount
      ? supabase.from('expenses').select('*', { count: 'exact' })
      : supabase.from('expenses').select('*');

    request = request
      .eq('user_id', userId)
      .order('timestamp', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (options.deleted === 'deleted') {
      request = request.not('deleted_at', 'is', null);
    } else if (options.deleted !== 'all') {
      request = request.is('deleted_at', null);
    }

    if (typeof options.startTimestamp === 'number') {
      request = request.gte('timestamp', options.startTimestamp);
    }

    if (typeof options.endTimestamp === 'number') {
      request = request.lte('timestamp', options.endTimestamp);
    }

    return request;
  };

  if (typeof options.limit === 'number') {
    const { data, error } = await buildRequest().limit(options.limit);
    if (error) throw error;
    return (data || []).map(mapExpense);
  }

  const pageSize = 1_000;
  const rows: any[] = [];
  let offset = 0;
  let totalCount: number | null = null;

  while (totalCount === null || rows.length < totalCount) {
    const { data, error, count } = await buildRequest(offset === 0)
      .range(offset, offset + pageSize - 1);

    if (error) throw error;

    const page = data || [];
    if (offset === 0) totalCount = count;
    rows.push(...page);

    if (page.length === 0 || (totalCount === null && page.length < pageSize)) break;
    offset += page.length;
  }

  return rows.map(mapExpense);
}

export async function createExpense(
  userId: string,
  expense: ExpenseInput,
  id: string = crypto.randomUUID()
) {
  const { data, error } = await supabase
    .from('expenses')
    .insert({
      id,
      user_id: userId,
      amount: expense.amount,
      category_id: expense.categoryId,
      date: expense.date,
      timestamp: expense.timestamp,
      note: expense.note,
      created_at: nowIso(),
      updated_at: nowIso(),
      deleted_at: null,
    })
    .select()
    .single();

  if (error) throw error;
  return mapExpense(data);
}

export async function createExpenses(
  userId: string,
  expenses: Array<ExpenseInput & { id: string }>
) {
  if (expenses.length === 0) return [];

  const now = nowIso();
  const { data, error } = await supabase
    .from('expenses')
    .insert(expenses.map(expense => ({
      id: expense.id,
      user_id: userId,
      amount: expense.amount,
      category_id: expense.categoryId,
      date: expense.date,
      timestamp: expense.timestamp,
      note: expense.note,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    })))
    .select();

  if (error) throw error;
  return (data || []).map(mapExpense);
}

export async function updateExpense(
  userId: string,
  id: string,
  expense: ExpenseInput
) {
  const { data, error } = await supabase
    .from('expenses')
    .update({
      amount: expense.amount,
      category_id: expense.categoryId,
      date: expense.date,
      timestamp: expense.timestamp,
      note: expense.note,
      updated_at: nowIso(),
    })
    .eq('user_id', userId)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return mapExpense(data);
}

export async function deleteExpense(userId: string, id: string) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ deleted_at: nowIso(), updated_at: nowIso() })
    .eq('user_id', userId)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return mapExpense(data);
}

export async function deleteExpenseIfExists(userId: string, id: string) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ deleted_at: nowIso(), updated_at: nowIso() })
    .eq('user_id', userId)
    .eq('id', id)
    .select()
    .maybeSingle();

  if (error) throw error;
  return data ? mapExpense(data) : null;
}

export async function restoreExpense(userId: string, id: string) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ deleted_at: null, updated_at: nowIso() })
    .eq('user_id', userId)
    .eq('id', id)
    .select()
    .single();

  if (error) throw error;
  return mapExpense(data);
}

export async function permanentlyDeleteExpense(userId: string, id: string) {
  const { error } = await supabase
    .from('expenses')
    .delete()
    .eq('user_id', userId)
    .eq('id', id);

  if (error) throw error;
}

export async function permanentlyDeleteExpenses(userId: string, ids: string[]) {
  if (ids.length === 0) return;

  const { error } = await supabase
    .from('expenses')
    .delete()
    .eq('user_id', userId)
    .in('id', ids);

  if (error) throw error;
}

export async function updateMonthlyBudget(userId: string, monthlyBudget: number) {
  const { error } = await supabase
    .from('profiles')
    .update({ monthly_budget: monthlyBudget, updated_at: nowIso() })
    .eq('id', userId);

  if (error) throw error;
}

async function runSystemCheck(key: string, label: string, action: () => Promise<void>): Promise<SystemCheckResult> {
  try {
    await action();
    return { key, label, ok: true, detail: 'OK' };
  } catch (error) {
    return {
      key,
      label,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function runSystemChecks(userId: string): Promise<SystemCheckResult[]> {
  const results: SystemCheckResult[] = [];

  results.push({
    key: 'env',
    label: 'Supabase env',
    ok: isSupabaseConfigured,
    detail: isSupabaseConfigured ? 'OK' : 'Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY',
  });

  results.push(await runSystemCheck('auth', 'Auth session', async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (!data.session?.user) throw new Error('No active Supabase session.');
  }));

  results.push(await runSystemCheck('profile', 'Profiles table/RLS', async () => {
    await fetchProfile(userId);
  }));

  results.push(await runSystemCheck('categories', 'Categories table/RLS', async () => {
    await fetchCategories(userId);
  }));

  results.push(await runSystemCheck('expenses', 'Expenses table/RLS', async () => {
    await fetchExpenses(userId, { limit: 1 });
  }));

  results.push(await runSystemCheck('realtime', 'Realtime channel', async () => {
    await new Promise<void>((resolve, reject) => {
      const channel = supabase.channel(`health:${userId}:${crypto.randomUUID()}`);
      let settled = false;
      let timer: number;

      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        void supabase.removeChannel(channel);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };

      timer = window.setTimeout(() => {
        finish(new Error('Realtime subscribe timed out.'));
      }, 5000);

      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          finish();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          finish(new Error(`Realtime status: ${status}`));
        }
      });
    });
  }));

  return results;
}

export function subscribeToProfile(
  userId: string,
  onData: (profile: ReturnType<typeof mapProfile> | null) => void,
  onError: (error: unknown) => void
) {
  let active = true;
  let loadVersion = 0;
  const load = async () => {
    const version = ++loadVersion;
    try {
      const profile = await fetchProfile(userId);
      if (active && version === loadVersion) onData(profile);
    } catch (error) {
      if (active && version === loadVersion) onError(error);
    }
  };

  load();
  const channel = supabase
    .channel(`profile:${userId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` }, load)
    .subscribe();

  return () => {
    active = false;
    supabase.removeChannel(channel);
  };
}

export function subscribeToCategories(
  userId: string,
  onData: (categories: ReturnType<typeof mapCategory>[]) => void,
  onError: (error: unknown) => void
) {
  let active = true;
  let loadVersion = 0;
  const load = async () => {
    const version = ++loadVersion;
    try {
      const categories = await fetchCategories(userId);
      if (active && version === loadVersion) onData(categories);
    } catch (error) {
      if (active && version === loadVersion) onError(error);
    }
  };

  load();
  const channel = supabase
    .channel(`categories:${userId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categories', filter: `user_id=eq.${userId}` }, load)
    .subscribe();

  return () => {
    active = false;
    supabase.removeChannel(channel);
  };
}

export function subscribeToExpenses(
  userId: string,
  options: { startTimestamp?: number; endTimestamp?: number; limit?: number; deleted?: 'active' | 'deleted' | 'all' },
  onData: (expenses: ReturnType<typeof mapExpense>[]) => void,
  onError: (error: unknown) => void
) {
  let active = true;
  let loadVersion = 0;
  const load = async () => {
    const version = ++loadVersion;
    try {
      const expenses = await fetchExpenses(userId, options);
      if (active && version === loadVersion) onData(expenses);
    } catch (error) {
      if (active && version === loadVersion) onError(error);
    }
  };

  load();
  const channel = supabase
    .channel(`expenses:${userId}:${crypto.randomUUID()}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: `user_id=eq.${userId}` }, load)
    .subscribe();

  return () => {
    active = false;
    supabase.removeChannel(channel);
  };
}

export function subscribeToDeletedExpenses(
  userId: string,
  onData: (expenses: ReturnType<typeof mapExpense>[]) => void,
  onError: (error: unknown) => void
) {
  return subscribeToExpenses(userId, { deleted: 'deleted' }, onData, onError);
}
