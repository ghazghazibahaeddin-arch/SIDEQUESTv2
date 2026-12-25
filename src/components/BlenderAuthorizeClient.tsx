'use client';

import React, { useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { safeReadJson } from '../lib/safe-json';
import { Box, CheckCircle2, Lock, ShieldAlert } from 'lucide-react';

interface Props {
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  scope: string;
  clientId: string;
}

export default function BlenderAuthorizeClient(props: Props) {
  const { authReady, isAuthenticated, openAuthModal, apiFetch } = useAuth();
  const [userHandle, setUserHandle] = useState<string | null>(null);
  const [userDisplay, setUserDisplay] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authorizedUrl, setAuthorizedUrl] = useState<string | null>(null);

  const validLoopback = (() => {
    try {
      const u = new URL(props.redirectUri);
      return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && Number(u.port) > 0;
    } catch {
      return false;
    }
  })();

  useEffect(() => {
    if (!authReady) return;
    let active = true;
    (async () => {
      setCheckingSession(true);
      try {
        const res = await apiFetch('/api/me');
        if (res.ok && active) {
          const parsed = await safeReadJson<{ user?: { handle?: string; displayName?: string } }>(res);
          setUserHandle(parsed.data?.user?.handle || null);
          setUserDisplay(parsed.data?.user?.displayName || null);
        } else if (active) {
          setUserHandle(null);
        }
      } catch {
        if (active) setUserHandle(null);
      } finally {
        if (active) setCheckingSession(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [authReady, isAuthenticated, apiFetch]);

  const handleAuthorize = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/integrations/blender/oauth/authorize', {
        method: 'POST',
        body: JSON.stringify({
          redirectUri: props.redirectUri,
          codeChallenge: props.codeChallenge,
          codeChallengeMethod: props.codeChallengeMethod,
          state: props.state,
          scope: props.scope,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.redirectTo) {
        setError(json.error || 'Authorization failed.');
        setSubmitting(false);
        return;
      }
      setAuthorizedUrl(json.redirectTo);
      window.location.href = json.redirectTo;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error.');
      setSubmitting(false);
    }
  };

  const handleDeny = () => {
    if (validLoopback) {
      const target = new URL(props.redirectUri);
      target.searchParams.set('error', 'access_denied');
      if (props.state) target.searchParams.set('state', props.state);
      window.location.href = target.toString();
    }
  };

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-slate-800 p-6 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
            <Box className="w-5 h-5 text-blue-400" />
          </div>
          <div>
            <p className="text-[11px] font-mono uppercase tracking-wider text-blue-400">
              PKCE S256 Authorization
            </p>
            <h1 className="text-base font-bold text-white">Authorize SIDEQUEST CONNECT for Blender</h1>
          </div>
        </div>

        {!validLoopback || !props.codeChallenge || props.codeChallengeMethod !== 'S256' ? (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Invalid PKCE Loopback Parameters</p>
              <p className="mt-1 text-rose-300/90">
                Launch this authorization directly from Blender → 3D Viewport Sidebar → SIDEQUEST → Connect Account.
              </p>
            </div>
          </div>
        ) : authorizedUrl ? (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs text-emerald-200 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Redirecting to Blender Extension...</p>
              <p className="mt-1 text-emerald-300/90">
                You may close this tab once Blender confirms your account is connected.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="rounded-xl bg-[#0B0F17] border border-slate-800 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between text-slate-400">
                <span>Client</span>
                <span className="font-mono text-slate-200">{props.clientId}</span>
              </div>
              <div className="flex items-center justify-between text-slate-400">
                <span>Loopback Callback</span>
                <span className="font-mono text-slate-200 truncate max-w-[230px]">{props.redirectUri}</span>
              </div>
              <div className="pt-2 border-t border-slate-800">
                <p className="text-[11px] font-semibold text-slate-300 mb-1.5 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-400" />
                  Requested Permissions
                </p>
                <ul className="space-y-1 text-slate-400 list-disc ps-4">
                  <li>Read your SIDEQUEST 3D Studio projects</li>
                  <li>Submit Blender static scene QA reports</li>
                  <li>Upload &amp; download asset versions (private until published)</li>
                </ul>
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            {checkingSession ? (
              <p className="text-xs text-slate-400 text-center py-2">Checking your SIDEQUEST session...</p>
            ) : !userHandle ? (
              <div className="space-y-3">
                <p className="text-xs text-slate-300">
                  Sign in to your SIDEQUEST account first so Blender can link to your 3D Studio workspace.
                </p>
                <button
                  type="button"
                  onClick={() => openAuthModal('signin')}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
                >
                  Sign In to SIDEQUEST
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-300">
                  Signed in as <strong className="text-white">{userDisplay}</strong>{' '}
                  <span className="font-mono text-slate-400">@{userHandle}</span>
                </p>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={handleDeny}
                    disabled={submitting}
                    className="flex-1 py-2.5 px-4 rounded-xl border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs font-semibold text-slate-200"
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    onClick={handleAuthorize}
                    disabled={submitting}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {submitting ? 'Authorizing...' : 'Authorize Blender'}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
