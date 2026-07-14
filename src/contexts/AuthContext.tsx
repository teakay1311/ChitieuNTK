import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  type AppUser,
  PASSWORD_RECOVERY_STORAGE_KEY,
  bootstrapUserData,
  signOut as supabaseSignOut,
  supabase,
} from '../lib/supabase';
import { clearUserTabStates } from '../lib/tabState';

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

const pendingUserInitializations = new Map<string, Promise<void>>();

async function initializeUserData(userAuth: AppUser) {
  const existingInitialization = pendingUserInitializations.get(userAuth.id);
  if (existingInitialization) {
    await existingInitialization;
    return;
  }

  const initialization = (async () => {
    await bootstrapUserData();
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
    clearUserTabStates(user?.id);
  };

  return (
    <AuthContext.Provider value={{ user, loading, logout }}>
      {loading ? (
        <div role="status" aria-live="polite" className="flex min-h-dvh items-center justify-center bg-[#F7F6F3] dark:bg-[#151412]">
          <span className="size-8 animate-spin rounded-full border-2 border-primary/20 border-t-primary" />
          <span className="sr-only">Loading</span>
        </div>
      ) : children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
