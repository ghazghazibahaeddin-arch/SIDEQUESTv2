import fs from 'node:fs';
import path from 'node:path';
import type { StudioProjectFile } from './types.ts';
import { classifyResourceFile } from './analyzer.ts';

const ALLOWED_WAVE1_SLUGS = new Set([
  'sq_bridge',
  'sq_startup_planner',
  'sq_event_guard',
  'sq_inventory_audit',
]);

export function isWave1ResourceSlug(slug: string): boolean {
  return ALLOWED_WAVE1_SLUGS.has(slug);
}

/**
 * Loads the real source files for a Wave 1 built FiveM resource directly from
 * packages/sidequest-resources/<slug> on disk.
 */
export function loadWave1ResourceFiles(slug: string): StudioProjectFile[] {
  if (!ALLOWED_WAVE1_SLUGS.has(slug)) {
    throw new Error(`Unknown or unbuilt resource slug: ${slug}`);
  }
  const baseDir = path.join(process.cwd(), 'packages', 'sidequest-resources', slug);
  if (!fs.existsSync(baseDir)) {
    return [];
  }

  const out: StudioProjectFile[] = [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/\.(lua|md|sql|json|js|css|html)$/i.test(entry.name) && entry.name.toUpperCase() !== 'LICENSE') continue;
    const fullPath = path.join(baseDir, entry.name);
    const content = fs.readFileSync(fullPath, 'utf8');
    out.push({
      path: entry.name,
      content,
      kind: classifyResourceFile(entry.name),
      sizeBytes: Buffer.byteLength(content, 'utf8'),
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export function listWave1ResourceSlugs(): string[] {
  return Array.from(ALLOWED_WAVE1_SLUGS);
}
