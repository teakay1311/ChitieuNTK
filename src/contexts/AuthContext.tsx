import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  type AppUser,
  PASSWORD_RECOVERY_STORAGE_KEY,
  createCategory,
  ensureProfile,
  fetchCategories,
  signOut as supabaseSignOut,
  supabase,
} from '../lib/supabase';

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  logout: async () => {},
});

const DEFAULT_CATEGORIES = [
  { name: 'Ăn uống', icon: 'Utensils', color: '#ef4444' },     // red-500
  { name: 'Di chuyển', icon: 'Car', color: '#3b82f6' },        // blue-500
  { name: 'Mua sắm', icon: 'ShoppingBag', color: '#ec4899' },  // pink-500
  { name: 'Hóa đơn', icon: 'Receipt', color: '#eab308' },      // yellow-500
  { name: 'Giải trí', icon: 'Clapperboard', color: '#a855f7' },// purple-500
  { name: 'Khác', icon: 'Wallet', color: '#64748b' },          // slate-500
];

const pendingUserInitializations = new Map<string, Promise<void>>();

async function initializeUserData(userAuth: AppUser) {
  const existingInitialization = pendingUserInitializations.get(userAuth.id);
  if (existingInitialization) {
    await existingInitialization;
    return;
  }

  const initialization = (async () => {
    await ensureProfile(userAuth);
    const categories = await fetchCategories(userAuth.id);
    if (categories.length === 0) {
      for (const cat of DEFAULT_CATEGORIES) {
        await createCategory(userAuth.id, cat);
      }
    }
  })();

  pendingUserInitializations.set(userAuth.id, initialization);

  try {
    await initialization;
  } finally {
    pendingUserInitializations.delete(userAuth.id);
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    let initializedUserId: string | null = null;

    const loadUser = async (userAuth: AppUser | null) => {
      if (userAuth) {
        if (initializedUserId !== userAuth.id) {
          initializedUserId = userAuth.id;
          try {
            await initializeUserData(userAuth);
          } catch (error) {
            console.error('Failed to initialize user profile/categories:', error);
          }
        }
        if (mounted) setUser(userAuth);
      } else {
        initializedUserId = null;
        if (mounted) setUser(null);
      }
      if (mounted) setLoading(false);
    };

    supabase.auth.getSession()
      .then(({ data }) => loadUser(data.session?.user ?? null))
      .catch((error) => {
        console.error('Failed to read Supabase session:', error);
        if (mounted) setLoading(false);
      });

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        sessionStorage.setItem(PASSWORD_RECOVERY_STORAGE_KEY, 'true');
      } else if (event === 'SIGNED_OUT') {
        sessionStorage.removeItem(PASSWORD_RECOVERY_STORAGE_KEY);
      }
      setTimeout(() => loadUser(session?.user ?? null), 0);
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const logout = async () => {
    await supabaseSignOut();
  };

  return (
    <AuthContext.Provider value={{ user, loading, logout }}>
      {!loading && children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
