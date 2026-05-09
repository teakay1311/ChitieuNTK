import { createClient, type User } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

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

export function requireSupabaseConfig() {
  if (!isSupabaseConfigured) {
    throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment variables.');
  }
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
});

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
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) throw error;
  return data;
}

export async function sendPasswordReset(email: string) {
  requireSupabaseConfig();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${window.location.origin}/login`,
  });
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
  id = crypto.randomUUID()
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

export async function deleteCategory(userId: string, id: string) {
  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('user_id', userId)
    .eq('id', id);

  if (error) throw error;
}

export async function fetchExpenses(
  userId: string,
  options: { startTimestamp?: number; endTimestamp?: number; limit?: number } = {}
) {
  let request = supabase
    .from('expenses')
    .select('*')
    .eq('user_id', userId)
    .order('timestamp', { ascending: false });

  if (typeof options.startTimestamp === 'number') {
    request = request.gte('timestamp', options.startTimestamp);
  }

  if (typeof options.endTimestamp === 'number') {
    request = request.lte('timestamp', options.endTimestamp);
  }

  if (typeof options.limit === 'number') {
    request = request.limit(options.limit);
  }

  const { data, error } = await request;
  if (error) throw error;
  return (data || []).map(mapExpense);
}

export async function createExpense(
  userId: string,
  expense: { amount: number; categoryId: string; date: string; timestamp: number; note: string },
  id = crypto.randomUUID()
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
    })
    .select()
    .single();

  if (error) throw error;
  return mapExpense(data);
}

export async function createExpenses(
  userId: string,
  expenses: Array<{ id: string; amount: number; categoryId: string; date: string; timestamp: number; note: string }>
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
    })))
    .select();

  if (error) throw error;
  return (data || []).map(mapExpense);
}

export async function deleteExpense(userId: string, id: string) {
  const { error } = await supabase
    .from('expenses')
    .delete()
    .eq('user_id', userId)
    .eq('id', id);

  if (error) throw error;
}

export async function updateMonthlyBudget(userId: string, monthlyBudget: number) {
  const { error } = await supabase
    .from('profiles')
    .update({ monthly_budget: monthlyBudget, updated_at: nowIso() })
    .eq('id', userId);

  if (error) throw error;
}

export function subscribeToProfile(
  userId: string,
  onData: (profile: ReturnType<typeof mapProfile> | null) => void,
  onError: (error: unknown) => void
) {
  let active = true;
  const load = async () => {
    try {
      const profile = await fetchProfile(userId);
      if (active) onData(profile);
    } catch (error) {
      if (active) onError(error);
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
  const load = async () => {
    try {
      const categories = await fetchCategories(userId);
      if (active) onData(categories);
    } catch (error) {
      if (active) onError(error);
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
  options: { startTimestamp?: number; endTimestamp?: number; limit?: number },
  onData: (expenses: ReturnType<typeof mapExpense>[]) => void,
  onError: (error: unknown) => void
) {
  let active = true;
  const load = async () => {
    try {
      const expenses = await fetchExpenses(userId, options);
      if (active) onData(expenses);
    } catch (error) {
      if (active) onError(error);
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
