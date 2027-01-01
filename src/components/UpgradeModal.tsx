'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, CreditCard, Lock, ShieldCheck, X } from 'lucide-react';
import { useModalFocusTrap } from '../lib/useModalFocusTrap';

export interface UpgradeModalContext {
  /** Feature or quota metric that triggered the prompt. */
  featureName: string;
  /** Plain-language explanation of why the current plan does not include this action. */
  reason: string;
  /** Name of the current plan (e.g. "Free"). */
  currentPlanName: string;
  /** Single plan that unlocks the restricted feature or higher quota. */
  requiredPlanId: string;
  requiredPlanName: string;
  /** Server-authoritative formatted monthly price (e.g. "$19"). */
  requiredPlanPriceFormatted: string;
  /** Optional usage threshold severity for quota warnings. */
  usageSeverity?: '80' | '95' | '100' | null;
  /** Optional exact usage ratio text (e.g. "4 / 5 used"). */
  usageSummary?: string;
  /** True when the user is an included seat member who should ask the workspace owner instead. */
  isIncludedSeat?: boolean;
  /** True when Whop checkout credentials are missing / blocked on this environment. */
  checkoutBlocked?: boolean;
  /** Optional workspace target enabling seat members to submit a real owner upgrade request or tenant-bound billing link. */
  workspaceType?: 'personal' | 'server' | 'community' | 'organization';
  workspaceId?: number;
  /** Optional locale for RTL alignment. */
  locale?: 'en' | 'ar';
}

export function UpgradeModal({
  open,
  context,
  busy = false,
  onClose,
  onStartUpgrade,
}: {
  open: boolean;
  context: UpgradeModalContext | null;
  busy?: boolean;
  onClose: () => void;
  onStartUpgrade?: (planId: string) => void;
}) {
  const [reqBusy, setReqBusy] = React.useState(false);
  const [reqMsg, setReqMsg] = React.useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const handleClose = React.useCallback(() => {
    setReqMsg(null);
    onClose();
  }, [onClose]);

  const modalRef = useModalFocusTrap(open, handleClose);

  if (!open || !context) return null;

  const severityLabel =
    context.usageSeverity === '100'
      ? 'Quota Reached (100% — Hard Stop)'
      : context.usageSeverity === '95'
      ? 'Important Warning (95% Used)'
      : context.usageSeverity === '80'
      ? 'Usage Warning (80% Used)'
      : 'Plan Feature Gate';

  const severityClasses =
    context.usageSeverity === '100'
      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
      : context.usageSeverity === '95' || context.usageSeverity === '80'
      ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
      : 'border-blue-500/40 bg-blue-500/10 text-blue-200';

  const isAr = context.locale === 'ar';
  const billingParams = new URLSearchParams();
  if (context.workspaceType) billingParams.set('workspaceType', context.workspaceType);
  if (context.workspaceType && context.workspaceType !== 'personal' && context.workspaceId && context.workspaceId > 0) {
    billingParams.set('workspaceId', String(context.workspaceId));
  }
  if (context.requiredPlanId) billingParams.set('plan', context.requiredPlanId);
  const billingHref = billingParams.toString() ? `/billing?${billingParams.toString()}` : '/billing';

  return (
    <div
      ref={modalRef}
      dir={isAr ? 'rtl' : 'ltr'}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sq-upgrade-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-xs"
        onClick={handleClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-slate-700 bg-[#111827] text-slate-100 shadow-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded border ${severityClasses}`}>
              {context.usageSeverity ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Lock className="w-3.5 h-3.5 shrink-0" />
              )}
              {severityLabel}
            </span>
            <h2 id="sq-upgrade-modal-title" className="font-display text-lg font-bold text-white">
              {context.featureName}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close upgrade dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-slate-300 leading-relaxed">{context.reason}</p>

        {context.usageSummary && (
          <div className="rounded-lg border border-slate-800 bg-[#0B1120] px-3 py-2 flex items-center justify-between text-xs">
            <span className="text-slate-400">Current Usage</span>
            <span className="font-mono font-semibold text-white">{context.usageSummary}</span>
          </div>
        )}

        <div className="rounded-xl border border-slate-800 bg-[#0B1120] p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Current Plan</span>
            <span className="font-semibold text-slate-200">{context.currentPlanName}</span>
          </div>
          {!context.isIncludedSeat && (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <div>
                <p className="text-slate-400 text-[11px]">Unlocks with</p>
                <p className="font-display text-sm font-bold text-white">{context.requiredPlanName}</p>
              </div>
              <div className="text-right">
                <p className="font-mono text-lg font-bold text-blue-400">
                  {context.requiredPlanPriceFormatted}
                  <span className="text-[10px] font-normal text-slate-400">/mo</span>
                </p>
                <p className="text-[10px] text-slate-500">USD · billed via Whop</p>
              </div>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-[11px] text-emerald-200 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
          <span>
            {isAr
              ? 'اشتراك شهري متكرر عبر Whop حتى الإلغاء. لا توجد رسوم شحن تلقائية أو رسوم تجاوز، ولا يتم حذف بياناتك.'
              : 'Recurring monthly subscription billed via Whop until canceled. No surprise top-ups, no overage fees, and no data deletion.'}
          </span>
        </div>

        {reqMsg && (
          <p
            className={`rounded-lg border px-3 py-2 text-[11px] ${
              reqMsg.kind === 'error'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            {reqMsg.text}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleClose}
            className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs text-slate-200 hover:bg-slate-800"
          >
            Not Now
          </button>
          {context.isIncludedSeat ? (
            context.workspaceType && context.workspaceId ? (
              <button
                type="button"
                disabled={reqBusy || reqMsg?.kind === 'ok'}
                onClick={async () => {
                  setReqBusy(true);
                  setReqMsg(null);
                  try {
                    const res = await fetch('/api/billing/upgrade-request', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        workspaceType: context.workspaceType,
                        workspaceId: context.workspaceId,
                        targetPlanId: context.requiredPlanId,
                        reason: context.reason.slice(0, 400),
                      }),
                    });
                    const payload = (await res.json().catch(() => ({}))) as { error?: string };
                    if (!res.ok) {
                      setReqMsg({ kind: 'error', text: payload.error || `Failed to notify owner (HTTP ${res.status}).` });
                      return;
                    }
                    setReqMsg({ kind: 'ok', text: 'Upgrade request sent to the workspace owner.' });
                  } catch {
                    setReqMsg({ kind: 'error', text: 'Network error sending upgrade request.' });
                  } finally {
                    setReqBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 disabled:opacity-50"
              >
                {reqMsg?.kind === 'ok' ? 'Request Sent' : reqBusy ? 'Sending...' : 'Request Owner Upgrade'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500"
              >
                Close — Contact Workspace Owner
              </button>
            )
          ) : onStartUpgrade ? (
            <button
              type="button"
              disabled={busy || context.checkoutBlocked}
              onClick={() => onStartUpgrade(context.requiredPlanId)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <CreditCard className="w-3.5 h-3.5" />
              {context.checkoutBlocked
                ? 'Whop Setup Pending'
                : busy
                ? 'Preparing checkout...'
                : `Upgrade to ${context.requiredPlanName}`}
            </button>
          ) : (
            <Link
              href={billingHref}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500"
            >
              <CreditCard className="w-3.5 h-3.5" />
              {isAr ? `مراجعة ${context.requiredPlanName} في الفوترة` : `Review ${context.requiredPlanName} in Billing`}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
