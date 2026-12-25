'use client';

import React, { useState } from 'react';
import type { DistributionSlice, GroupedBarRow, TimelineBucket } from '../lib/analytics';

export function DistributionDonutChart({
  title,
  subtitle,
  slices,
  centerLabel = 'Total',
  emptyText = 'No records available yet.',
}: {
  title: string;
  subtitle?: string;
  slices: DistributionSlice[];
  centerLabel?: string;
  emptyText?: string;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const total = slices.reduce((sum, s) => sum + s.value, 0);

  const radius = 56;
  const strokeWidth = 18;
  const circumference = 2 * Math.PI * radius;

  const segments = slices.reduce<
    (DistributionSlice & { dashArray: string; dashOffset: number; pct: number })[]
  >((acc, slice) => {
    const prevRatio = acc.reduce((sum, item) => sum + (total > 0 ? item.value / total : 0), 0);
    const ratio = total > 0 ? slice.value / total : 0;
    const len = ratio * circumference;
    acc.push({
      ...slice,
      pct: Math.round(ratio * 100),
      dashArray: `${Math.max(0, len - 1.5)} ${circumference}`,
      dashOffset: -prevRatio * circumference,
    });
    return acc;
  }, []);

  const activeSlice = hoveredIdx !== null ? segments[hoveredIdx] : null;

  return (
    <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 flex flex-col justify-between gap-4">
      <div>
        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
        {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
      </div>

      {total === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">{emptyText}</div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-4 xl:gap-6 min-w-0">
          <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 148 148" className="w-full h-full -rotate-90" role="img" aria-label={title}>
              <circle
                cx="74"
                cy="74"
                r={radius}
                fill="none"
                className="stroke-slate-100 dark:stroke-slate-800"
                strokeWidth={strokeWidth}
              />
              {segments.map((seg, idx) => {
                const isHovered = hoveredIdx === idx;
                return (
                  <circle
                    key={seg.label}
                    cx="74"
                    cy="74"
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
                    strokeDasharray={seg.dashArray}
                    strokeDashoffset={seg.dashOffset}
                    className="transition-all duration-150 cursor-pointer"
                    opacity={hoveredIdx === null || isHovered ? 1 : 0.45}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                  />
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
              <span className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {activeSlice ? activeSlice.value : total}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[92px]">
                {activeSlice ? `${activeSlice.pct}%` : centerLabel}
              </span>
            </div>
          </div>

          <div className="flex-1 min-w-0 w-full divide-y divide-slate-200 dark:divide-slate-800">
            {segments.map((seg, idx) => (
              <div
                key={seg.label}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={`py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-xs cursor-pointer transition-opacity ${
                  hoveredIdx !== null && hoveredIdx !== idx ? 'opacity-50' : 'opacity-100'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span className="text-slate-700 dark:text-slate-300 truncate">{seg.label}</span>
                </div>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white shrink-0">
                  {seg.value} <span className="text-slate-500">({seg.pct}%)</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function TimelineTrendChart({
  title,
  subtitle,
  buckets,
  emptyText = 'No timestamped activity available yet.',
}: {
  title: string;
  subtitle?: string;
  buckets: TimelineBucket[];
  emptyText?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 640;
  const height = 210;
  const padLeft = 34;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 28;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const maxVal = Math.max(
    1,
    ...buckets.flatMap((b) => [b.issues, b.verifications, b.releasesAndPosts])
  );
  const yTicks = [0, Math.ceil(maxVal / 2), maxVal];

  const xForIndex = (idx: number) => {
    if (buckets.length <= 1) return padLeft + innerW / 2;
    return padLeft + (idx / (buckets.length - 1)) * innerW;
  };
  const yForValue = (val: number) => padTop + innerH - (val / maxVal) * innerH;

  const buildLinePath = (selector: (b: TimelineBucket) => number) => {
    if (buckets.length === 0) return '';
    return buckets
      .map((b, idx) => `${idx === 0 ? 'M' : 'L'} ${xForIndex(idx).toFixed(1)} ${yForValue(selector(b)).toFixed(1)}`)
      .join(' ');
  };

  const buildAreaPath = (selector: (b: TimelineBucket) => number) => {
    if (buckets.length === 0) return '';
    const line = buildLinePath(selector);
    const lastX = xForIndex(buckets.length - 1).toFixed(1);
    const firstX = xForIndex(0).toFixed(1);
    const baseY = (padTop + innerH).toFixed(1);
    return `${line} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`;
  };

  const activeBucket = hoverIdx !== null ? buckets[hoverIdx] : null;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" />
            <span>Issues Reported</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
            <span>Fix Verifications</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
            <span>Releases & Posts</span>
          </span>
        </div>
      </div>

      {buckets.length === 0 ? (
        <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">{emptyText}</div>
      ) : (
        <div className="space-y-2">
          <div className="w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="w-full min-w-[420px] h-52 select-none"
              role="img"
              aria-label={title}
            >
              {/* Horizontal Gridlines & Y-Axis Ticks */}
              {yTicks.map((tick) => {
                const y = yForValue(tick);
                return (
                  <g key={tick}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={width - padRight}
                      y2={y}
                      className="stroke-slate-200 dark:stroke-slate-800"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={padLeft - 8}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {tick}
                    </text>
                  </g>
                );
              })}

              {/* Soft Area Fills */}
              <path d={buildAreaPath((b) => b.issues)} fill="#2563EB" opacity="0.10" />
              <path d={buildAreaPath((b) => b.verifications)} fill="#10B981" opacity="0.08" />

              {/* Series Lines */}
              <path
                d={buildLinePath((b) => b.releasesAndPosts)}
                fill="none"
                stroke="#F59E0B"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={buildLinePath((b) => b.verifications)}
                fill="none"
                stroke="#10B981"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={buildLinePath((b) => b.issues)}
                fill="none"
                stroke="#2563EB"
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Hover Crosshair + Data Points + X Labels */}
              {buckets.map((b, idx) => {
                const x = xForIndex(idx);
                const isHover = hoverIdx === idx;
                const sliceW = buckets.length > 1 ? innerW / (buckets.length - 1) : innerW;
                return (
                  <g key={b.key}>
                    {isHover && (
                      <line
                        x1={x}
                        y1={padTop}
                        x2={x}
                        y2={padTop + innerH}
                        className="stroke-slate-400 dark:stroke-slate-600"
                        strokeWidth="1"
                      />
                    )}
                    <circle
                      cx={x}
                      cy={yForValue(b.issues)}
                      r={isHover ? 4.5 : 3}
                      fill="#2563EB"
                    />
                    <circle
                      cx={x}
                      cy={yForValue(b.verifications)}
                      r={isHover ? 4.5 : 3}
                      fill="#10B981"
                    />
                    <circle
                      cx={x}
                      cy={yForValue(b.releasesAndPosts)}
                      r={isHover ? 4 : 2.5}
                      fill="#F59E0B"
                    />
                    <text
                      x={x}
                      y={height - 8}
                      textAnchor="middle"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {b.label}
                    </text>
                    <rect
                      x={x - sliceW / 2}
                      y={padTop}
                      width={sliceW}
                      height={innerH + padBottom}
                      fill="transparent"
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverIdx(idx)}
                      onMouseLeave={() => setHoverIdx(null)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Interactive Readout Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {activeBucket ? (
              <>
                <span className="text-slate-900 dark:text-white font-semibold">{activeBucket.key}</span>
                <span>
                  Issues: {activeBucket.issues} · Verifications: {activeBucket.verifications} · Releases & Posts:{' '}
                  {activeBucket.releasesAndPosts}
                </span>
              </>
            ) : (
              <>
                <span>{buckets.length} active day bucket{buckets.length === 1 ? '' : 's'}</span>
                <span>Hover points for per-day breakdown</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function GroupedBarChart({
  title,
  subtitle,
  rows,
  maxScale,
  emptyText = 'No chart data available.',
}: {
  title: string;
  subtitle?: string;
  rows: GroupedBarRow[];
  maxScale?: number;
  emptyText?: string;
}) {
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);

  const legendItems = rows[0]?.values || [];
  const computedMax = Math.max(
    1,
    maxScale || 0,
    ...rows.flatMap((r) => r.values.map((v) => v.value))
  );

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        {legendItems.length > 1 && (
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
            {legendItems.map((series) => (
              <span key={series.key} className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: series.color }} />
                <span>{series.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">{emptyText}</div>
      ) : (
        <div className="space-y-3.5">
          {rows.map((row, idx) => {
            const isHovered = hoveredRow === idx;
            return (
              <div
                key={`${row.label}-${idx}`}
                onMouseEnter={() => setHoveredRow(idx)}
                onMouseLeave={() => setHoveredRow(null)}
                className={`space-y-1.5 rounded-lg p-2 -mx-2 transition-colors ${
                  isHovered ? 'bg-slate-50 dark:bg-slate-800/40' : ''
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 sm:gap-3 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900 dark:text-white truncate block">
                      {row.label}
                    </span>
                    {row.sublabel && (
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {row.sublabel}
                      </span>
                    )}
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300 break-words sm:shrink-0">
                    {row.values
                      .map((v) => `${row.values.length > 1 ? `${v.label}: ` : ''}${v.value}${v.unit || ''}`)
                      .join(' · ')}
                  </div>
                </div>

                <div className="space-y-1">
                  {row.values.map((v) => {
                    const widthPct = Math.max(v.value > 0 ? 3 : 0, Math.min(100, (v.value / computedMax) * 100));
                    return (
                      <div
                        key={v.key}
                        className="h-2 rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden"
                        title={`${row.label} — ${v.label}: ${v.value}${v.unit || ''}`}
                      >
                        <div
                          className="h-full rounded-sm transition-all duration-300"
                          style={{ width: `${widthPct}%`, backgroundColor: v.color }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
