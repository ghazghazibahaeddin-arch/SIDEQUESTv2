export type ToolSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info' | 'pass';

export interface ToolFinding {
  id: string;
  severity: ToolSeverity;
  title: string;
  message: string;
  line?: number;
  file?: string;
  rule?: string;
  fix?: string;
}

export interface ToolMetric {
  label: string;
  value: string | number;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}

export interface ToolRunResult {
  productId: string;
  slug: string;
  ok: true;
  summary: string;
  score: number; // 0..100
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  executionMs: number;
  metrics: ToolMetric[];
  findings: ToolFinding[];
  generatedOutput?: string;
  generatedOutputLabel?: string;
  generatedOutputFilename?: string;
  recommendations: string[];
}

export interface ToolRunnerMetadata {
  productId: string;
  slug: string;
  categoryId: string;
  inputLabel: string;
  inputLabelAr: string;
  inputPlaceholder: string;
  secondaryInputLabel?: string;
  secondaryInputLabelAr?: string;
  secondaryPlaceholder?: string;
  sampleInput: string;
  sampleSecondaryInput?: string;
}

export interface ToolRunnerSpec extends ToolRunnerMetadata {
  run: (input: string, secondary?: string) => Omit<ToolRunResult, 'productId' | 'slug' | 'ok' | 'executionMs'>;
}

export function computeScoreFromFindings(findings: ToolFinding[], base = 100): number {
  let score = base;
  for (const f of findings) {
    if (f.severity === 'critical') score -= 22;
    else if (f.severity === 'high') score -= 12;
    else if (f.severity === 'medium') score -= 6;
    else if (f.severity === 'low') score -= 2;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function scoreToGrade(score: number): 'A' | 'B' | 'C' | 'D' | 'F' {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 55) return 'D';
  return 'F';
}

export function splitLines(input: string): string[] {
  return String(input || '').replace(/\r\n/g, '\n').split('\n');
}

export function stripLuaComments(line: string): string {
  const idx = line.indexOf('--');
  if (idx === -1) return line;
  const prefix = line.slice(0, idx);
  const singleQuotes = (prefix.match(/'/g) || []).length;
  const doubleQuotes = (prefix.match(/"/g) || []).length;
  if (singleQuotes % 2 === 1 || doubleQuotes % 2 === 1) return line;
  return prefix;
}

export function buildResult(
  summary: string,
  findings: ToolFinding[],
  metrics: ToolMetric[],
  recommendations: string[] = [],
  generated?: { output: string; label: string; filename: string },
  scoreOverride?: number
): Omit<ToolRunResult, 'productId' | 'slug' | 'ok' | 'executionMs'> {
  const score = typeof scoreOverride === 'number' ? Math.max(0, Math.min(100, Math.round(scoreOverride))) : computeScoreFromFindings(findings);
  return {
    summary,
    score,
    grade: scoreToGrade(score),
    metrics,
    findings,
    ...(generated
      ? {
          generatedOutput: generated.output,
          generatedOutputLabel: generated.label,
          generatedOutputFilename: generated.filename,
        }
      : {}),
    recommendations,
  };
}

export function uniqueStrings(items: string[]): string[] {
  return Array.from(new Set(items.filter(Boolean)));
}

export function countBySeverity(findings: ToolFinding[]): Record<ToolSeverity, number> {
  const counts: Record<ToolSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    pass: 0,
  };
  for (const f of findings) counts[f.severity]++;
  return counts;
}
