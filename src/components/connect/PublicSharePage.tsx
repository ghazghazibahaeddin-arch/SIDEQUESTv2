import React from 'react';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck, ExternalLink } from 'lucide-react';

export function PublicSharePage({
  kindLabel,
  slug,
  title,
  subtitle,
  details,
  ctaLabel = 'Explore SIDEQUEST NETWORK',
  ctaHref = '/',
  extraLinks = [],
}: {
  kindLabel: string;
  slug: string;
  title: string;
  subtitle: string;
  details: Array<{ label: string; value: string }>;
  ctaLabel?: string;
  ctaHref?: string;
  extraLinks?: Array<{ label: string; url: string }>;
}) {
  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 px-4 py-12">
      <div className="max-w-2xl mx-auto space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>SIDEQUEST NETWORK</span>
        </Link>

        <article className="rounded-2xl border border-slate-800 bg-[#111827] p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 uppercase">
                {kindLabel}
              </span>
              <span className="text-slate-500">/{slug}</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-white">{title}</h1>
            <p className="text-sm text-slate-400 leading-relaxed">{subtitle}</p>
          </div>

          {details.length > 0 && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {details.map((d) => (
                <div
                  key={d.label}
                  className="p-3 rounded-xl border border-slate-800 bg-[#0B0F17]"
                >
                  <dt className="text-slate-500 font-mono text-[10px] uppercase">{d.label}</dt>
                  <dd className="text-slate-200 font-medium mt-0.5 break-words">{d.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {extraLinks.length > 0 && (
            <div className="space-y-2">
              {extraLinks.map((lnk) => (
                <a
                  key={`${lnk.label}-${lnk.url}`}
                  href={lnk.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between px-4 py-3 rounded-xl border border-slate-700 hover:border-blue-500 bg-[#0B0F17] text-sm font-medium transition-colors"
                >
                  <span>{lnk.label}</span>
                  <ExternalLink className="w-4 h-4 text-blue-400 shrink-0" />
                </a>
              ))}
            </div>
          )}

          <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <span>Public &amp; sanitized — zero secrets exposed</span>
            </span>
            <Link
              href={ctaHref}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              <span>{ctaLabel}</span>
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}
