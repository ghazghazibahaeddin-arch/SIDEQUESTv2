'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import type { User } from '@supabase/supabase-js';
import { createSupabaseBrowserClient } from '../lib/supabase/client';
import { getSupabasePublicConfig } from '../lib/supabase/config';
import type { Locale } from '../lib/i18n';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';

export interface ToastItem {
  id: string;
  message: string;
  tone: 'success' | 'error' | 'info';
}

export interface RegistrationOnboardingPayload {
  displayName?: string;
  handle?: string;
  roles?: string[];
  primaryRole?: string;
  activeWorkspace?: string;
  frameworks?: string[];
  languages?: string[];
  starterWorkspaceName?: string;
  locale?: Locale;
}

export interface OAuthLaunchResult {
  ok: boolean;
  configured?: boolean;
  error?: string;
  popupBlocked?: boolean;
  popupUrl?: string;
  missingEnvVars?: string[];
  callbackUrls?: { development: string; shared: string; production?: string };
}

export interface RegisterEmailResult {
  requiresEmailConfirmation: boolean;
  message?: string;
}

interface AuthContextValue {
  authUser: User | null;
  authReady: boolean;
  isAuthenticated: boolean;
  idToken: string | null;
  theme: 'dark' | 'light';
  locale: Locale;
  authModalOpen: boolean;
  authModalTab: 'signin' | 'register';
  openAuthModal: (tab?: 'signin' | 'register') => void;
  closeAuthModal: () => void;
  setTheme: (next: 'dark' | 'light') => void;
  setLocale: (next: Locale) => void;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (params: {
    email: string;
    password: string;
    registration: RegistrationOnboardingPayload;
  }) => Promise<RegisterEmailResult>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendConfirmationEmail: (email: string) => Promise<string>;
  launchOAuthPopup: (params: {
    provider: 'discord' | 'github' | 'twitch';
    mode: 'signin' | 'connect';
    registration?: RegistrationOnboardingPayload;
  }) => Promise<OAuthLaunchResult>;
  logout: () => Promise<void>;
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>;
  pushToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [oauthSessionToken, setOauthSessionToken] = useState<string | null>(null);
  const [serverAuthed, setServerAuthed] = useState<boolean>(false);
  const oauthSessionTokenRef = useRef<string | null>(null);
  const activePopupFlowRef = useRef(false);
  const [authReady, setAuthReady] = useState(false);
  const [theme, setThemeState] = useState<'dark' | 'light'>('dark');
  const [locale, setLocaleState] = useState<Locale>('en');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<'signin' | 'register'>('signin');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.sessionStorage.removeItem('sq_oauth_session');
        window.localStorage.removeItem('sq_oauth_session');
      } catch {}
      try {
        const savedTheme = window.localStorage.getItem('sq_theme');
        if (savedTheme === 'light' || savedTheme === 'dark') {
          setThemeState(savedTheme);
        }
      } catch {}
      try {
        const savedLocale = window.localStorage.getItem('sq_locale');
        if (savedLocale === 'en' || savedLocale === 'ar') {
          setLocaleState(savedLocale);
        }
      } catch {}
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const pushToast = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (theme === 'dark') document.documentElement.classList.add('dark');
    else document.documentElement.classList.remove('dark');
  }, [theme]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = locale;
    document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
  }, [locale]);

  const syncBrowserSession = useCallback(async (fallbackAccessToken?: string | null) => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      if (fallbackAccessToken) {
        setIdToken(fallbackAccessToken);
      }
      return { user: null as User | null, accessToken: fallbackAccessToken || null };
    }
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const session = sessionData?.session ?? null;
      let user: User | null = session?.user ?? null;
      if (session?.access_token) {
        const { data: userData } = await supabase.auth.getUser();
        if (userData?.user) user = userData.user;
      }
      const token = session?.access_token || fallbackAccessToken || null;
      if (user) {
        setAuthUser(user);
      }
      if (token) {
        setIdToken(token);
      }
      return { user, accessToken: token };
    } catch {
      if (fallbackAccessToken) {
        setIdToken(fallbackAccessToken);
      }
      return { user: null as User | null, accessToken: fallbackAccessToken || null };
    }
  }, []);

  useEffect(() => {
    const supabase = createSupabaseBrowserClient();
    let mounted = true;

    const checkServerSession = async () => {
      try {
        const res = await fetch('/api/me', { credentials: 'include', cache: 'no-store' });
        if (!mounted) return;
        if (res.ok) {
          const json = await res.json().catch(() => null);
          setServerAuthed(Boolean(json?.user?.id));
        } else {
          setServerAuthed(false);
        }
      } catch {
        // Keep current serverAuthed on transient network failure
      }
    };

    const initSession = async () => {
      try {
        if (supabase) {
          const { data: sessionData } = await supabase.auth.getSession();
          if (!mounted) return;
          const session = sessionData?.session ?? null;
          let user: User | null = session?.user ?? null;
          if (session?.access_token) {
            const { data: userData } = await supabase.auth.getUser();
            if (!mounted) return;
            if (userData?.user) user = userData.user;
          }
          const token = session?.access_token || null;
          setAuthUser(user);
          setIdToken(token);
          if (!user) {
            await checkServerSession();
          } else {
            setServerAuthed(true);
          }
        } else {
          await checkServerSession();
        }
      } catch {
        // Ignore unreachable auth endpoint errors on initial boot
      } finally {
        if (mounted) setAuthReady(true);
      }
    };
    void initSession();

    const onAuthUpdated = () => {
      void checkServerSession();
    };
    window.addEventListener('sidequest:auth-updated', onAuthUpdated);

    const sub = supabase
      ? supabase.auth.onAuthStateChange((_event, session) => {
          if (!mounted) return;
          setAuthUser(session?.user || null);
          setIdToken(session?.access_token || null);
          if (session?.user) {
            setServerAuthed(true);
          }
          setAuthReady(true);
        }).data
      : null;

    return () => {
      mounted = false;
      window.removeEventListener('sidequest:auth-updated', onAuthUpdated);
      sub?.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
    let bc: BroadcastChannel | null = null;
    try {
      bc = new BroadcastChannel('sidequest_oauth_result');
      bc.onmessage = (ev) => {
        if (activePopupFlowRef.current) return;
        const msg = ev.data as { type?: string; payload?: Record<string, unknown> } | null | undefined;
        if (msg?.type !== 'OAUTH_AUTH_RESULT') return;
        const p = msg.payload || {};
        if (p.ok && p.mode === 'signin') {
          if (typeof p.sessionToken === 'string' && p.sessionToken) {
            oauthSessionTokenRef.current = p.sessionToken;
            setOauthSessionToken(p.sessionToken);
          }
          const accessToken = typeof p.accessToken === 'string' && p.accessToken ? p.accessToken : null;
          const refreshToken = typeof p.refreshToken === 'string' && p.refreshToken ? p.refreshToken : null;
          if (accessToken) {
            setIdToken(accessToken);
            const supabase = createSupabaseBrowserClient();
            if (supabase && refreshToken) {
              void supabase.auth
                .setSession({ access_token: accessToken, refresh_token: refreshToken })
                .then(() => syncBrowserSession(accessToken));
            } else {
              void syncBrowserSession(accessToken);
            }
          } else {
            void syncBrowserSession();
          }
          setAuthModalOpen(false);
          window.dispatchEvent(new CustomEvent('sidequest:auth-updated'));
        }
      };
    } catch {}
    return () => {
      try {
        bc?.close();
      } catch {}
    };
  }, [syncBrowserSession]);

  const openAuthModal = useCallback((tab: 'signin' | 'register' = 'signin') => {
    setAuthModalTab(tab);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const setTheme = useCallback((next: 'dark' | 'light') => {
    setThemeState(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('sq_theme', next);
      } catch {}
    }
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      if (next === 'dark') {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    }
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('sq_locale', next);
      } catch {}
    }
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      root.lang = next;
      root.dir = next === 'ar' ? 'rtl' : 'ltr';
    }
  }, []);

  const persistOnboarding = useCallback(
    async (token: string | null, registration?: RegistrationOnboardingPayload) => {
      if (!registration) return;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch('/api/me', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify(registration),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error || 'Failed to save registration roles');
      }
    },
    []
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      const cleanEmail = email.trim();
      const res = await fetch('/api/auth/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'signin', email: cleanEmail, password }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Invalid email or password.');
      }

      const accessToken = typeof json.accessToken === 'string' && json.accessToken ? json.accessToken : null;
      const refreshToken = typeof json.refreshToken === 'string' && json.refreshToken ? json.refreshToken : null;
      if (accessToken) {
        setIdToken(accessToken);
        const supabase = createSupabaseBrowserClient();
        if (supabase && refreshToken) {
          await supabase.auth
            .setSession({ access_token: accessToken, refresh_token: refreshToken })
            .catch(() => {});
        }
      }
      await syncBrowserSession(accessToken);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sidequest:auth-updated'));
      }
    },
    [syncBrowserSession]
  );

  const registerWithEmail = useCallback(
    async ({
      email,
      password,
      registration,
    }: {
      email: string;
      password: string;
      registration: RegistrationOnboardingPayload;
    }): Promise<RegisterEmailResult> => {
      const cleanEmail = email.trim();
      const res = await fetch('/api/auth/email', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          email: cleanEmail,
          password,
          registration,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || 'Failed to create account with email.');
      }

      if (json.requiresEmailConfirmation) {
        return {
          requiresEmailConfirmation: true,
          message:
            typeof json.message === 'string'
              ? json.message
              : `Confirmation email sent to ${cleanEmail}. Check your inbox to activate your account.`,
        };
      }

      const accessToken = typeof json.accessToken === 'string' && json.accessToken ? json.accessToken : null;
      const refreshToken = typeof json.refreshToken === 'string' && json.refreshToken ? json.refreshToken : null;
      if (accessToken) {
        setIdToken(accessToken);
        const supabase = createSupabaseBrowserClient();
        if (supabase && refreshToken) {
          await supabase.auth
            .setSession({ access_token: accessToken, refresh_token: refreshToken })
            .catch(() => {});
        }
      }
      await syncBrowserSession(accessToken);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sidequest:auth-updated'));
      }
      return { requiresEmailConfirmation: false };
    },
    [syncBrowserSession]
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const cleanEmail = email.trim();
    const res = await fetch('/api/auth/email', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset_password', email: cleanEmail }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || 'Unable to send reset email.');
    }
  }, []);

  const resendConfirmationEmail = useCallback(async (email: string): Promise<string> => {
    const cleanEmail = email.trim();
    const res = await fetch('/api/auth/email', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resend_confirmation', email: cleanEmail }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || 'Unable to resend confirmation email.');
    }
    return typeof json.message === 'string'
      ? json.message
      : `Confirmation email re-sent to ${cleanEmail}.`;
  }, []);

  const apiFetch = useCallback(
    async (input: string, init: RequestInit = {}) => {
      let token = idToken;
      const supabase = createSupabaseBrowserClient();
      if (supabase && authUser) {
        try {
          const { data } = await supabase.auth.getSession();
          if (data?.session?.access_token) {
            token = data.session.access_token;
            if (token !== idToken) {
              setIdToken(token);
            }
          }
        } catch {}
      }
      const headers = new Headers(init.headers);
      if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
        headers.set('Content-Type', 'application/json');
      }
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      } else {
        const activeOauthToken = oauthSessionTokenRef.current || oauthSessionToken;
        if (activeOauthToken) {
          headers.set('Authorization', `Bearer sq_session:${activeOauthToken}`);
        }
      }
      return fetch(input, { ...init, headers, credentials: 'include' });
    },
    [authUser, idToken, oauthSessionToken]
  );

  const launchOAuthPopup = useCallback(
    async ({
      provider,
      mode,
      registration,
    }: {
      provider: 'discord' | 'github' | 'twitch';
      mode: 'signin' | 'connect';
      registration?: RegistrationOnboardingPayload;
    }): Promise<OAuthLaunchResult> => {
      const params = new URLSearchParams({ mode });
      if (registration?.roles?.length) params.set('roles', registration.roles.join(','));
      if (registration?.activeWorkspace) params.set('workspace', registration.activeWorkspace);
      if (registration?.displayName) params.set('displayName', registration.displayName);
      if (registration?.handle) params.set('handle', registration.handle);
      if (registration?.frameworks?.length) params.set('frameworks', registration.frameworks.join(','));
      if (registration?.languages?.length) params.set('languages', registration.languages.join(','));
      if (registration?.starterWorkspaceName) {
        params.set('starterWorkspaceName', registration.starterWorkspaceName);
      }
      if (registration?.locale) params.set('locale', registration.locale);
      if (typeof window !== 'undefined' && window.location?.origin) {
        params.set('clientOrigin', window.location.origin);
      }

      const urlRes = await apiFetch(`/api/oauth/${provider}/url?${params.toString()}`);
      const urlJson = await urlRes.json().catch(() => ({}));
      if (!urlRes.ok || !urlJson.url) {
        return {
          ok: false,
          configured: urlJson.configured,
          error: urlJson.error || `Unable to initialize ${provider} OAuth.`,
          missingEnvVars: urlJson.missingEnvVars,
          callbackUrls: urlJson.callbackUrls,
        };
      }

      const popup = window.open(
        urlJson.url,
        `sidequest_oauth_${provider}`,
        'width=540,height=680,menubar=no,toolbar=no'
      );
      if (!popup) {
        return {
          ok: false,
          popupBlocked: true,
          popupUrl: urlJson.url,
          error: 'Popup was blocked by browser settings. Use the direct OAuth authorization link below.',
        };
      }

      activePopupFlowRef.current = true;
      try {
        return await new Promise<OAuthLaunchResult>((resolve) => {
          let settled = false;
          let closeGraceTimer: ReturnType<typeof setTimeout> | null = null;
          let channel: BroadcastChannel | null = null;

          const cleanup = () => {
            clearInterval(timer);
            clearTimeout(maxTimeout);
            if (closeGraceTimer) clearTimeout(closeGraceTimer);
            window.removeEventListener('message', onMsg);
            if (channel) {
              try {
                channel.close();
              } catch {}
              channel = null;
            }
          };

          const handleAuthPayload = (data: { type?: string; payload?: Record<string, unknown> } | null | undefined) => {
            if (data?.type !== 'OAUTH_AUTH_RESULT') return;
            if (settled) return;
            settled = true;
            cleanup();
            const p = data.payload || {};
            if (p.ok && typeof p.sessionToken === 'string' && p.sessionToken) {
              oauthSessionTokenRef.current = p.sessionToken;
              setOauthSessionToken(p.sessionToken);
            }
            resolve({
              ok: Boolean(p.ok),
              error: typeof p.error === 'string' ? p.error : undefined,
            });
          };

          const onMsg = (event: MessageEvent) => {
            if (event.origin !== window.location.origin) return;
            if (popup && event.source && event.source !== popup) return;
            handleAuthPayload(event.data);
          };
          window.addEventListener('message', onMsg);

          try {
            if (typeof BroadcastChannel !== 'undefined') {
              channel = new BroadcastChannel('sidequest_oauth_result');
              channel.onmessage = (ev) => {
                handleAuthPayload(ev.data);
              };
            }
          } catch {}

          const maxTimeout = setTimeout(() => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve({ ok: false, error: 'OAuth window timed out before completing.' });
          }, 10 * 60 * 1000);

          const timer = setInterval(() => {
            if (popup.closed && !settled && !closeGraceTimer) {
              closeGraceTimer = setTimeout(async () => {
                if (settled) return;
                if (mode === 'signin') {
                  try {
                    const meRes = await fetch('/api/me', { credentials: 'include' });
                    if (meRes.ok) {
                      const meJson = await meRes.json().catch(() => null);
                      if (meJson?.user?.id) {
                        settled = true;
                        cleanup();
                        resolve({ ok: true });
                        return;
                      }
                    }
                  } catch {}
                }
                if (settled) return;
                settled = true;
                cleanup();
                resolve({ ok: false, error: 'OAuth window was closed before completing.' });
              }, 600);
            }
          }, 400);
        });
      } finally {
        activePopupFlowRef.current = false;
      }
    },
    [apiFetch]
  );

  const logout = useCallback(async () => {
    const headers: Record<string, string> = {};
    const activeOauthToken = oauthSessionTokenRef.current || oauthSessionToken;
    if (activeOauthToken) {
      headers.Authorization = `Bearer sq_session:${activeOauthToken}`;
    }
    oauthSessionTokenRef.current = null;
    const supabase = createSupabaseBrowserClient();
    await Promise.allSettled([
      supabase ? supabase.auth.signOut() : Promise.resolve(),
      fetch('/api/oauth/logout', { method: 'POST', credentials: 'include', headers }),
    ]);
    setAuthUser(null);
    setIdToken(null);
    setOauthSessionToken(null);
    setServerAuthed(false);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sidequest:auth-updated'));
    }
  }, [oauthSessionToken]);

  const isAuthenticated = Boolean(authUser || oauthSessionToken || serverAuthed);

  return (
    <MotionConfig reducedMotion="user">
      <AuthContext.Provider
        value={{
          authUser,
          authReady,
          isAuthenticated,
          idToken,
          theme,
          locale,
          authModalOpen,
          authModalTab,
          openAuthModal,
          closeAuthModal,
          setTheme,
          setLocale,
          signInWithEmail,
          registerWithEmail,
          sendPasswordReset,
          resendConfirmationEmail,
          launchOAuthPopup,
          logout,
          apiFetch,
          pushToast,
        }}
      >
        {children}
        <div
          aria-live="polite"
          className="fixed bottom-18 lg:bottom-5 end-4 z-[60] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] sm:w-full pointer-events-none"
        >
          <AnimatePresence initial={false}>
            {toasts.map((toast) => (
              <motion.div
                key={toast.id}
                layout
                initial={{ opacity: 0, y: 12, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className={`pointer-events-auto rounded-xl border px-3.5 py-2.5 shadow-lg text-xs flex items-center justify-between gap-2.5 backdrop-blur-md ${
                  toast.tone === 'success'
                    ? 'border-emerald-500/40 bg-white/95 dark:bg-[#111827]/95 text-emerald-700 dark:text-emerald-300'
                    : toast.tone === 'error'
                    ? 'border-rose-500/40 bg-white/95 dark:bg-[#111827]/95 text-rose-700 dark:text-rose-300'
                    : 'border-blue-500/40 bg-white/95 dark:bg-[#111827]/95 text-slate-800 dark:text-slate-100'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {toast.tone === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : toast.tone === 'error' ? (
                    <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />
                  ) : (
                    <Info className="w-4 h-4 text-blue-500 shrink-0" />
                  )}
                  <span className="break-words leading-snug font-medium">{toast.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-white shrink-0"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </AuthContext.Provider>
    </MotionConfig>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
