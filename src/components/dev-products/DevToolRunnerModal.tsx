'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Info,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { DevProductItem } from '../../lib/dev-products/types';
import type {
  ToolRunResult,
  ToolRunnerMetadata,
  ToolSeverity,
} from '../../lib/dev-products/engine/types';

function SeverityBadge({ severity }: { severity: ToolSeverity }) {
  const styles: Record<ToolSeverity, string> = {
    critical: 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300',
    high: 'border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300',
    medium: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
    low: 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300',
    info: 'border-slate-300 dark:border-slate-700 bg-slate-500/10 text-slate-600 dark:text-slate-300',
    pass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded font-mono text-[10px] uppercase font-semibold border ${styles[severity]}`}>
      {severity}
    </span>
  );
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function DevToolRunnerModal({
  tool,
  isAr,
  onClose,
}: {
  tool: DevProductItem;
  isAr: boolean;
  onClose: () => void;
}) {
  const [meta, setMeta] = useState<ToolRunnerMetadata | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [input, setInput] = useState('');
  const [secondaryInput, setSecondaryInput] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ToolRunResult | null>(null);
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/dev-products/run?id=${encodeURIComponent(tool.productId)}`)
      .then(async (res) => {
        const json = (await res.json().catch(() => ({}))) as { tool?: ToolRunnerMetadata; error?: string };
        if (!res.ok || !json.tool) throw new Error(json.error || 'Failed to load tool metadata.');
        return json.tool;
      })
      .then((m) => {
        if (!active) return;
        setMeta(m);
        setInput(m.sampleInput);
        setSecondaryInput(m.sampleSecondaryInput || '');
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load tool workbench.');
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, [tool.productId]);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch('/api/dev-products/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: tool.productId,
          input,
          secondaryInput: meta?.secondaryInputLabel ? secondaryInput : undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as ToolRunResult & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Tool run failed.');
      }
      setResult(json);
      setSeverityFilter('ALL');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Execution error.');
    } finally {
      setRunning(false);
    }
  };

  const filteredFindings = useMemo(() => {
    if (!result) return [];
    if (severityFilter === 'ALL') return result.findings;
    return result.findings.filter((f) => f.severity === severityFilter);
  }, [result, severityFilter]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Clipboard API may be blocked in restricted contexts
    }
  };

  const buildMarkdownReport = (r: ToolRunResult) => {
    const lines = [
      `# ${tool.productId} — ${tool.name}`,
      `**Score:** ${r.score}/100 (Grade ${r.grade}) | **Execution:** ${r.executionMs} ms`,
      '',
      `## Summary`,
      r.summary,
      '',
      '## Metrics',
      ...r.metrics.map((m) => `- **${m.label}:** ${m.value}`),
      '',
      '## Findings',
      ...r.findings.map(
        (f) => `- **[${f.severity.toUpperCase()}]** ${f.title}${f.line ? ` (Line ${f.line})` : ''}\n  - ${f.message}${f.fix ? `\n  - Fix: ${f.fix}` : ''}`
      ),
    ];
    if (r.recommendations.length > 0) {
      lines.push('', '## Recommendations', ...r.recommendations.map((rec) => `- ${rec}`));
    }
    if (r.generatedOutput) {
      lines.push('', `## ${r.generatedOutputLabel || 'Generated Output'}`, '```', r.generatedOutput, '```');
    }
    return lines.join('\n');
  };

  const scoreTone =
    !result
      ? ''
      : result.score >= 85
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : result.score >= 65
      ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
      : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300';

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-5xl max-h-[94vh] rounded-2xl border border-indigo-500/40 bg-white dark:bg-[#0E1420] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4 bg-slate-50/70 dark:bg-[#111827]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                {tool.bundleId} · {tool.productId}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                <Sparkles className="w-3 h-3" />
                {isAr ? 'محرك تحليل حقيقي' : 'Live Static Engine'}
              </span>
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white mt-0.5 truncate">
              {isAr ? tool.nameAr : tool.name}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close workbench"
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {loadingMeta ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{isAr ? 'جارٍ تحميل بيئة الأداة...' : 'Loading tool workbench...'}</span>
            </div>
          ) : (
            <>
              {/* Inputs */}
              <div className={`grid grid-cols-1 ${meta?.secondaryInputLabel ? 'lg:grid-cols-2' : ''} gap-4`}>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      {isAr ? meta?.inputLabelAr : meta?.inputLabel}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setInput(meta?.sampleInput || '');
                          setSecondaryInput(meta?.sampleSecondaryInput || '');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{isAr ? 'مثال جاهز' : 'Sample'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setInput('');
                          setSecondaryInput('');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{isAr ? 'مسح' : 'Clear'}</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={meta?.inputPlaceholder}
                    spellCheck={false}
                    rows={8}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                  />
                </div>

                {meta?.secondaryInputLabel && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block py-1">
                      {isAr ? meta.secondaryInputLabelAr : meta.secondaryInputLabel}
                    </label>
                    <textarea
                      value={secondaryInput}
                      onChange={(e) => setSecondaryInput(e.target.value)}
                      placeholder={meta.secondaryPlaceholder}
                      spellCheck={false}
                      rows={8}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#090D16] px-3.5 py-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/50"
                    />
                  </div>
                )}
              </div>

              {/* Action Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isAr
                      ? 'تحليل ثابت وآمن بالكامل — لا يتم تنفيذ أي كود أو استعلامات على السيرفر.'
                      : 'Safe static analysis & code generation only — untrusted input is never executed.'}
                  </span>
                </p>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void handleRun()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white text-xs font-semibold shadow-sm"
                >
                  {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  <span>{running ? (isAr ? 'جارٍ التشغيل...' : 'Running...') : isAr ? 'تشغيل الأداة الآن' : 'Run Analysis'}</span>
                </button>
              </div>

              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Results */}
              {result && (
                <div className="space-y-4 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className={`rounded-xl border px-4 py-3 flex items-center gap-4 ${scoreTone}`}>
                      <div className="text-center">
                        <p className="font-mono text-2xl font-bold leading-none">{result.score}</p>
                        <p className="font-mono text-[10px] uppercase mt-1 opacity-80">
                          {isAr ? `الدرجة ${result.grade}` : `Grade ${result.grade}`}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold">{result.summary}</p>
                        <p className="font-mono text-[10px] opacity-75 mt-0.5">{result.executionMs} ms</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => downloadTextFile(`${tool.productId}_report.md`, buildMarkdownReport(result), 'text/markdown;charset=utf-8')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isAr ? 'تقرير Markdown' : 'Export MD'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadTextFile(`${tool.productId}_report.json`, JSON.stringify(result, null, 2), 'application/json;charset=utf-8')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>JSON</span>
                      </button>
                    </div>
                  </div>

                  {/* KPI Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {result.metrics.map((m) => (
                      <div
                        key={m.label}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111827] px-3 py-2.5"
                      >
                        <p className="text-[11px] text-slate-500 truncate">{m.label}</p>
                        <p
                          className={`font-mono text-sm font-bold mt-0.5 truncate ${
                            m.tone === 'good'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : m.tone === 'warn'
                              ? 'text-amber-600 dark:text-amber-400'
                              : m.tone === 'bad'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {m.value}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Findings Filter + List */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                        <ShieldAlert className="w-3.5 h-3.5 text-indigo-500" />
                        <span>{isAr ? `النتائج (${filteredFindings.length})` : `Findings (${filteredFindings.length})`}</span>
                      </h3>
                      <div className="flex flex-wrap items-center gap-1">
                        {(['ALL', 'critical', 'high', 'medium', 'low', 'info', 'pass'] as const).map((sev) => (
                          <button
                            key={sev}
                            type="button"
                            onClick={() => setSeverityFilter(sev)}
                            className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase border ${
                              severityFilter === sev
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            {sev}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2 max-h-72 overflow-y-auto pe-1">
                      {filteredFindings.length === 0 ? (
                        <p className="text-xs text-slate-500 py-4 text-center">
                          {isAr ? 'لا توجد نتائج ضمن هذا المستوى.' : 'No findings match the selected severity filter.'}
                        </p>
                      ) : (
                        filteredFindings.map((f) => (
                          <div
                            key={f.id}
                            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <SeverityBadge severity={f.severity} />
                                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {f.title}
                                </span>
                              </div>
                              {f.line && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                                  L{f.line}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300">{f.message}</p>
                            {f.fix && (
                              <p className="text-[11px] text-emerald-700 dark:text-emerald-300 bg-emerald-500/[0.08] border border-emerald-500/20 rounded-lg px-2.5 py-1.5">
                                <strong>{isAr ? 'الإصلاح:' : 'Fix:'}</strong> {f.fix}
                              </p>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Generated Output / Patch */}
                  {result.generatedOutput && (
                    <div className="rounded-xl border border-indigo-500/30 bg-slate-950 text-slate-100 overflow-hidden">
                      <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900">
                        <span className="text-xs font-semibold flex items-center gap-1.5">
                          <FileCode2 className="w-3.5 h-3.5 text-indigo-400" />
                          {result.generatedOutputLabel || 'Generated Output'}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void copyText('output', result.generatedOutput || '')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px]"
                          >
                            {copiedKey === 'output' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedKey === 'output' ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(
                                result.generatedOutputFilename || `${tool.productId}_output.txt`,
                                result.generatedOutput || ''
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] font-medium"
                          >
                            <Download className="w-3 h-3" />
                            <span>{isAr ? 'تنزيل' : 'Download'}</span>
                          </button>
                        </div>
                      </div>
                      <pre className="p-3.5 text-[11px] font-mono overflow-x-auto max-h-72 whitespace-pre">
                        {result.generatedOutput}
                      </pre>
                    </div>
                  )}

                  {/* Recommendations */}
                  {result.recommendations.length > 0 && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#111827] p-3.5 space-y-1.5">
                      <p className="text-xs font-bold flex items-center gap-1.5 text-slate-800 dark:text-slate-200">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        <span>{isAr ? 'توصيات عملية' : 'Actionable Recommendations'}</span>
                      </p>
                      <ul className="list-disc ps-5 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        {result.recommendations.map((rec) => (
                          <li key={rec}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
