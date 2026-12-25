'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bug,
  CheckCircle2,
  Clock,
  MessageCircle,
  Search,
  Send,
  ShieldCheck,
  AlertTriangle,
  ExternalLink,
  Maximize2,
  X,
} from 'lucide-react';
import type {
  FixVerificationItem,
  IssueCommentItem,
  IssueHistoryItem,
  IssueItem,
} from '../types/platform';
import { useModalFocusTrap } from '../lib/useModalFocusTrap';
import { useAuth } from '../context/AuthContext';
import { t } from '../lib/i18n';

export function FixloopTrackerClient({
  initialToken,
  initialRef,
}: {
  initialToken?: string;
  initialRef?: string;
}) {
  const { locale } = useAuth();
  const isAr = locale === 'ar';
  const [query, setQuery] = useState(initialToken || initialRef || '');
  const [unlockToken, setUnlockToken] = useState('');
  const [loading, setLoading] = useState(Boolean(initialToken || initialRef));
  const [error, setError] = useState<string | null>(null);
  const [issue, setIssue] = useState<IssueItem | null>(null);
  const [comments, setComments] = useState<IssueCommentItem[]>([]);
  const [history, setHistory] = useState<IssueHistoryItem[]>([]);
  const [verifications, setVerifications] = useState<FixVerificationItem[]>([]);

  const [commentBody, setCommentBody] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [verifyType, setVerifyType] = useState<'player_confirmed' | 'inconclusive'>('player_confirmed');
  const [verifyNotes, setVerifyNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const lightboxRef = useModalFocusTrap(Boolean(lightboxUrl), () => setLightboxUrl(null));

  const loadIssue = useCallback(async (lookup: string) => {
    const clean = lookup.trim();
    if (!clean) {
      setError('Enter a Case ID (e.g. SQ-1041) or Tracking Token (trk-...).');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const param = clean.toUpperCase().startsWith('SQ-')
        ? `ref=${encodeURIComponent(clean.toUpperCase())}`
        : `token=${encodeURIComponent(clean)}`;
      const res = await fetch(`/api/issues?${param}`, { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.issue) {
        setIssue(null);
        setError(json.error || 'Issue report not found.');
        return;
      }
      setIssue(json.issue);
      setComments(json.comments || []);
      setHistory(json.history || []);
      setVerifications(json.verifications || []);
    } catch {
      setError('Unable to reach SIDEQUEST FIXLOOP API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialLookup = (initialToken || initialRef || '').trim();
    if (!initialLookup) return;
    let cancelled = false;
    const param = initialLookup.toUpperCase().startsWith('SQ-')
      ? `ref=${encodeURIComponent(initialLookup.toUpperCase())}`
      : `token=${encodeURIComponent(initialLookup)}`;
    fetch(`/api/issues?${param}`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !json.issue) {
          setIssue(null);
          setError(json.error || 'Issue report not found.');
          return;
        }
        setIssue(json.issue);
        setComments(json.comments || []);
        setHistory(json.history || []);
        setVerifications(json.verifications || []);
      })
      .catch(() => {
        if (!cancelled) setError('Unable to reach SIDEQUEST FIXLOOP API.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialToken, initialRef]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    loadIssue(query);
  };

  const handleFollowUpComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issue) return;
    if (commentBody.trim().length < 2) {
      setCommentError('Please enter at least 2 characters for your follow-up note.');
      return;
    }
    setCommentError(null);
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueId: issue.id,
          action: 'comment',
          body: commentBody.trim(),
          visibility: 'public',
          trackingToken: issue.trackingToken,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not post follow-up note.');
        return;
      }
      setCommentBody('');
      setFeedback('Follow-up note added to this report.');
      await loadIssue(issue.trackingToken);
    } finally {
      setBusy(false);
    }
  };

  const handlePlayerVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issue) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueId: issue.id,
          action: 'verify_fix',
          verificationType: verifyType,
          verifierRole: 'player',
          environment: `${issue.framework || 'FiveM'} / ${issue.resourceVersion || 'live'}`,
          notes: verifyNotes.trim() || (verifyType === 'player_confirmed' ? 'Confirmed fixed in-game.' : 'Still occurring in-game.'),
          trackingToken: issue.trackingToken,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback(json.error || 'Could not record player confirmation.');
        return;
      }
      setVerifyNotes('');
      setFeedback('Fix verification recorded.');
      await loadIssue(issue.trackingToken);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main dir={isAr ? 'rtl' : 'ltr'} className="min-h-screen bg-[#0B0F17] text-slate-100 p-6 sm:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isAr ? 'العودة إلى SIDEQUEST NETWORK' : 'Back to SIDEQUEST NETWORK'}</span>
          </Link>
          <span className="text-xs font-mono text-slate-400">
            {isAr ? 'متتبع حالات FIXLOOP المباشر' : 'FIXLOOP Live Case Tracker'}
          </span>
        </div>

        <form
          noValidate
          onSubmit={handleSearch}
          className="rounded-xl border border-slate-800 bg-[#111827] p-4 flex flex-col sm:flex-row gap-2.5 focus-within:ring-2 focus-within:ring-blue-500"
        >
          <div className="flex-1 flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              value={query}
              aria-label="Case ID or Tracking Token"
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isAr
                  ? 'أدخل رقم الحالة (SQ-1041) أو رمز التتبع (trk-...)'
                  : 'Enter Case ID (SQ-1041) or Tracking Token (trk-...)'
              }
              className="w-full bg-transparent text-xs font-mono text-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0 disabled:opacity-50"
          >
            {loading ? (isAr ? 'جارٍ التحميل...' : 'Loading...') : isAr ? 'بحث عن الحالة' : 'Lookup Case'}
          </button>
        </form>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {feedback && (
          <div role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-300">
            {feedback}
          </div>
        )}

        {issue && (
          <div className="space-y-5">
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span className="text-blue-400 font-bold">{issue.referenceCode}</span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-300">{issue.category}</span>
                    <span className="text-slate-500">·</span>
                    <span className="uppercase text-amber-400">{issue.priority}</span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-300">{issue.isPublic ? 'Public' : 'Private'}</span>
                  </div>
                  <h1 className="font-display text-xl font-bold text-white flex items-center gap-2">
                    <Bug className="w-5 h-5 text-blue-500 shrink-0" />
                    <span>{issue.title}</span>
                  </h1>
                </div>
                <div className="text-end font-mono text-xs space-y-1">
                  <div className="text-emerald-400 font-semibold">{issue.status}</div>
                  <div className="text-slate-400">{issue.sourceChannel}</div>
                </div>
              </div>

              <p className="text-sm text-slate-300 whitespace-pre-wrap">{issue.description}</p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800 text-xs font-mono">
                <div>
                  <p className="text-slate-500">Resource</p>
                  <p className="text-slate-200">{issue.resourceName || 'General'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Framework</p>
                  <p className="text-slate-200">{issue.framework || 'FiveM'}</p>
                </div>
                <div>
                  <p className="text-slate-500">Fix Verification</p>
                  <p className="text-slate-200">{issue.fixVerificationState}</p>
                </div>
                <div>
                  <p className="text-slate-500">Updated</p>
                  <p className="text-slate-200">{new Date(issue.updatedAt).toLocaleDateString()}</p>
                </div>
              </div>

              {issue.evidenceUrls && issue.evidenceUrls.length > 0 && (
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  <p className="text-xs font-mono text-slate-400">
                    Evidence ({issue.evidenceUrls.length})
                  </p>
                  <div className="flex flex-wrap gap-3 text-xs">
                    {issue.evidenceUrls.map((url, idx) => {
                      const isImg =
                        url.startsWith('data:image/') ||
                        /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(url);
                      if (isImg) {
                        return (
                          <button
                            key={idx}
                            type="button"
                            aria-label={`Inspect case evidence screenshot #${idx + 1}`}
                            onClick={() => setLightboxUrl(url)}
                            className="group relative rounded-lg overflow-hidden border border-slate-700 bg-slate-950"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={url}
                              alt={`Case Evidence #${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="h-20 w-32 object-cover group-hover:opacity-80"
                            />
                            <span className="absolute bottom-1 end-1 p-1 rounded bg-black/70 text-white">
                              <Maximize2 className="w-3 h-3" />
                            </span>
                          </button>
                        );
                      }
                      if (/^https?:\/\//i.test(url)) {
                        return (
                          <a
                            key={idx}
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-blue-400 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Evidence #{idx + 1}</span>
                          </a>
                        );
                      }
                      return null;
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Player Verification & Follow-Up (No login needed if holding trackingToken) */}
            {issue.trackingToken ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <form
                  noValidate
                  onSubmit={handleFollowUpComment}
                  className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3"
                >
                  <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <MessageCircle className="w-4 h-4 text-blue-500" />
                    <span>{isAr ? 'إضافة ملاحظة متابعة من اللاعب' : 'Add Player Follow-Up Note'}</span>
                  </h2>
                  <textarea
                    rows={3}
                    required
                    value={commentBody}
                    aria-label="Follow-up note"
                    aria-invalid={Boolean(commentError)}
                    aria-describedby={commentError ? 'tracker-comment-error' : undefined}
                    onChange={(e) => {
                      setCommentBody(e.target.value);
                      if (commentError && e.target.value.trim().length >= 2) {
                        setCommentError(null);
                      }
                    }}
                    placeholder={
                      isAr
                        ? 'أضف خطوات إعادة الإنتاج أو تحديثاً لفريق السيرفر...'
                        : 'Add reproduction details or update for server staff...'
                    }
                    className={`w-full rounded-lg border bg-[#0B0F17] px-3 py-2 text-xs text-slate-100 ${
                      commentError ? 'border-rose-500' : 'border-slate-800'
                    }`}
                  />
                  {commentError && (
                    <p id="tracker-comment-error" role="alert" className="text-xs text-rose-400">
                      {commentError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إرسال المتابعة' : 'Send Follow-Up'}</span>
                  </button>
                </form>

                <form
                  onSubmit={handlePlayerVerification}
                  className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-3"
                >
                  <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <span>{isAr ? 'تأكيد حالة الإصلاح داخل اللعبة' : 'Confirm In-Game Fix Status'}</span>
                  </h2>
                  <select
                    aria-label="Fix verification status"
                    value={verifyType}
                    onChange={(e) => setVerifyType(e.target.value as 'player_confirmed' | 'inconclusive')}
                    className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100"
                  >
                    <option value="player_confirmed">
                      {isAr ? 'تم التأكيد — اختفت المشكلة داخل اللعبة' : 'Confirmed Fixed — Disappeared In-Game'}
                    </option>
                    <option value="inconclusive">
                      {isAr ? 'ما زالت تتكرر / تحتاج متابعة' : 'Still Reproducing / Needs Attention'}
                    </option>
                  </select>
                  <input
                    type="text"
                    aria-label="Verification note"
                    value={verifyNotes}
                    onChange={(e) => setVerifyNotes(e.target.value)}
                    placeholder={isAr ? 'ملاحظة اختبار اختيارية...' : 'Optional test note...'}
                    className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 text-xs font-medium disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إرسال التأكيد' : 'Submit Verification'}</span>
                  </button>
                </form>
              </div>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!unlockToken.trim()) return;
                  setQuery(unlockToken.trim());
                  void loadIssue(unlockToken.trim());
                }}
                className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-5 space-y-3"
              >
                <div className="space-y-1">
                  <h2 className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>{t(locale, 'fixloop_unlock_title')}</span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    {isAr
                      ? 'تم فتح البلاغ عبر رقم الحالة للعرض العام فقط. أدخل رمز التتبع الخاص بك لفتح المتابعة وتأكيد الإصلاح.'
                      : 'Public Case ID lookup is read-only. Enter your reporter tracking token (trk-...) to unlock follow-up notes and fix verification.'}
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={unlockToken}
                    onChange={(e) => setUnlockToken(e.target.value)}
                    placeholder={t(locale, 'fixloop_unlock_placeholder')}
                    className="flex-1 rounded-lg border border-slate-700 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-white"
                  />
                  <button
                    type="submit"
                    disabled={loading || !unlockToken.trim()}
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold disabled:opacity-50 shrink-0"
                  >
                    {t(locale, 'fixloop_unlock_btn')}
                  </button>
                </div>
              </form>
            )}

            {/* Timeline, Comments & Verifications */}
            <section className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-4 text-xs">
              <h2 className="font-semibold text-white flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-blue-500" />
                <span>{isAr ? 'الخط الزمني والتعليقات' : 'Audit Timeline & Comments'}</span>
              </h2>
              <div className="space-y-2">
                {history.map((h) => (
                  <div key={h.id} className="p-2.5 rounded-lg border border-slate-800 bg-[#0B0F17] flex items-center justify-between gap-2">
                    <span>
                      <strong className="text-slate-200">{h.actorLabel}</strong> · {h.fromStatus} → <span className="text-blue-400">{h.toStatus}</span>
                      {h.note ? ` — ${h.note}` : ''}
                    </span>
                    <span className="font-mono text-slate-500 shrink-0">{new Date(h.createdAt).toLocaleString()}</span>
                  </div>
                ))}
                {comments.map((c) => (
                  <div key={c.id} className="p-2.5 rounded-lg border border-slate-800 bg-[#0B0F17]">
                    <p className="font-mono text-slate-400">
                      {c.authorLabel} · {new Date(c.createdAt).toLocaleString()}
                    </p>
                    <p className="text-slate-200 mt-1">{c.body}</p>
                  </div>
                ))}
                {verifications.map((v) => (
                  <div key={v.id} className="p-2.5 rounded-lg border border-emerald-500/20 bg-emerald-500/5">
                    <p className="font-mono text-emerald-400">
                      {v.verificationType} · {v.verifierRole} · {v.environment}
                    </p>
                    {v.notes && <p className="text-slate-300 mt-0.5">{v.notes}</p>}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>

      <AnimatePresence>
        {lightboxUrl && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tracker-lightbox-title"
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 bg-black/80 backdrop-blur-xs"
              onClick={() => setLightboxUrl(null)}
            />
            <motion.div
              ref={lightboxRef}
              tabIndex={-1}
              initial={{ opacity: 0, scale: 0.97 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 max-w-4xl max-h-[90vh] rounded-xl border border-slate-700 bg-[#0B0F17] p-3 flex flex-col gap-2"
            >
              <div className="flex items-center justify-between text-xs text-slate-300 px-1">
                <span id="tracker-lightbox-title" className="font-mono">FIXLOOP Evidence Preview</span>
                <button
                  type="button"
                  onClick={() => setLightboxUrl(null)}
                  aria-label="Close preview"
                  className="p-1.5 rounded-lg hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxUrl}
                alt="Case Evidence Fullscreen"
                referrerPolicy="no-referrer"
                className="max-h-[78vh] w-auto object-contain rounded-lg"
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </main>
  );
}
