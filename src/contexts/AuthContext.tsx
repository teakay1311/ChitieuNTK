import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  type AppUser,
  PASSWORD_RECOVERY_STORAGE_KEY,
  bootstrapUserData,
  signOut as supabaseSignOut,
  backendAuth,
} from '../lib/supabase';
import { clearUserTabStates } from '../lib/tabState';
import { usesCloudBackend } from '../lib/cloudBackend';

export type AuthState = 'checking_session' | 'bootstrapping' | 'ready' | 'initialization_error' | 'session_error';

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  state: AuthState;
  error: string | null;
  logout: () => Promise<void>;
  retryInitialization: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  state: 'checking_session',
  error: null,
  logout: async () => {},
  retryInitialization: async () => {},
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
  const [state, setState] = useState<AuthState>('checking_session');
  const [error, setError] = useState<string | null>(null);
  const loadUserRef = useRef<(nextUser: AppUser | null) => Promise<void>>(async () => {});
  const userRef = useRef<AppUser | null>(null);
  userRef.current = user;

  useEffect(() => {
    let mounted = true;
    let sessionEpoch = 0;

    const loadUser = async (userAuth: AppUser | null) => {
      const epoch = ++sessionEpoch;
      if (!userAuth) {
        if (!mounted || epoch !== sessionEpoch) return;
        setUser(null);
        setError(null);
        setState('ready');
        return;
      }
      if (mounted && epoch === sessionEpoch) {
        setUser(userAuth);
        setError(null);
        setState('bootstrapping');
      }
      try {
        await initializeUserData(userAuth);
        if (!mounted || epoch !== sessionEpoch) return;
        setState('ready');
      } catch (cause) {
        if (!mounted || epoch !== sessionEpoch) return;
        console.error('Failed to initialize user profile/categories:', cause);
        setError(cause instanceof Error ? cause.message : String(cause));
        setState('initialization_error');
      }
    };
    loadUserRef.current = loadUser;

    backendAuth.getSession()
      .then(({ data }) => loadUser(data.session?.user ?? null))
      .catch((error) => {
        console.error('Failed to read session:', error);
        if (mounted) {
          setError(error instanceof Error ? error.message : String(error));
          setState('session_error');
        }
      });

    const { data: authListener } = backendAuth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        sessionStorage.setItem(PASSWORD_RECOVERY_STORAGE_KEY, 'true');
      } else if (event === 'SIGNED_OUT') {
        sessionStorage.removeItem(PASSWORD_RECOVERY_STORAGE_KEY);
      }
      if (usesCloudBackend && event === 'SIGNED_OUT') {
        void loadUser(null);
      } else {
        setTimeout(() => loadUser(session?.user ?? null), 0);
      }
    });

    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const retryInitialization = useCallback(async () => {
    const current = userRef.current;
    if (current) {
      await loadUserRef.current(current);
      return;
    }
    setState('checking_session');
    try {
      const { data } = await backendAuth.getSession();
      await loadUserRef.current(data.session?.user ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setState('session_error');
    }
  }, []);

  const logout = useCallback(async () => {
    const userId = userRef.current?.id;
    await supabaseSignOut();
    if (userId) clearUserTabStates(userId);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading: state === 'checking_session' || state === 'bootstrapping', state, error, logout, retryInitialization }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
