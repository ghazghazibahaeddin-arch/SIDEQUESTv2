'use client';

import React from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight } from 'lucide-react';

export interface QuotaLimitNoticeProps {
  metricLabel: string;
  used: number;
  limit: number;
  recommendedPlanName: string;
  recommendedPlanId: string;
  recommendedPlanPrice?: string;
  workspaceType?: 'personal' | 'server' | 'organization' | 'community';
  workspaceId?: number;
  workspaceName?: string;
  locale?: 'en' | 'ar';
}

/**
 * Reusable tenant-bound quota limit notice (Item 49).
 * Always deep-links to `/billing` with explicit `workspaceType` + `workspaceId`
 * and names a plan that actually raises the blocked metric.
 */
export function QuotaLimitNotice({
  metricLabel,
  used,
  limit,
  recommendedPlanName,
  recommendedPlanId,
  recommendedPlanPrice,
  workspaceType,
  workspaceId,
  workspaceName,
  locale = 'en',
}: QuotaLimitNoticeProps) {
  const isAr = locale === 'ar';
  const params = new URLSearchParams();
  if (workspaceType) params.set('workspaceType', workspaceType);
  if (workspaceType && workspaceType !== 'personal' && workspaceId && workspaceId > 0) {
    params.set('workspaceId', String(workspaceId));
  }
  params.set('plan', recommendedPlanId);
  const href = `/billing?${params.toString()}`;

  const isNotIncluded = limit <= 0;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      role="alert"
      className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
        <div className="space-y-0.5">
          <p className="font-semibold">
            {isNotIncluded
              ? isAr
                ? `${metricLabel}: غير متضمن في خطتك الحالية`
                : `${metricLabel}: Not included in current plan`
              : isAr
                ? `تم الوصول للحد (${used}/${limit}) — ${metricLabel}`
                : `Limit reached (${used}/${limit}) — ${metricLabel}`}
          </p>
          <p className="text-[11px] opacity-90">
            {isAr
              ? `للزيادة${workspaceName ? ` في ${workspaceName}` : ''}، انتقل إلى خطة ${recommendedPlanName}${recommendedPlanPrice ? ` (${recommendedPlanPrice}/شهريًا)` : ''}.`
              : `To raise this limit${workspaceName ? ` for ${workspaceName}` : ''}, upgrade to ${recommendedPlanName}${recommendedPlanPrice ? ` (${recommendedPlanPrice}/mo)` : ''}.`}
          </p>
        </div>
      </div>
      <Link
        href={href}
        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium shrink-0"
      >
        <span>{isAr ? `الترقية إلى ${recommendedPlanName}` : `Upgrade to ${recommendedPlanName}`}</span>
        <ArrowUpRight className="w-3.5 h-3.5" />
      </Link>
    </div>
  );
}
