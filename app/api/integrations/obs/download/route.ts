import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { buildZipBuffer, type ZipEntryInput } from '@/src/lib/zip-builder.ts';

export const dynamic = 'force-dynamic';

function collectDirEntries(rootDir: string, zipPrefix: string): ZipEntryInput[] {
  const entries: ZipEntryInput[] = [];
  const walk = (dir: string, relBase: string) => {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.name === 'node_modules' || item.name === 'dist' || item.name.startsWith('.')) continue;
      const fullPath = path.join(dir, item.name);
      const relPath = relBase ? `${relBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(fullPath, relPath);
      } else if (item.isFile()) {
        const zipRelPath = relPath === 'package.manifest.json' ? 'package.json' : relPath;
        entries.push({
          path: `${zipPrefix}/${zipRelPath}`,
          content: fs.readFileSync(fullPath),
        });
      }
    }
  };
  walk(rootDir, '');
  return entries;
}

export async function GET() {
  try {
    const pkgDir = path.join(process.cwd(), 'packages', 'sidequest-obs-bridge');
    const entries = collectDirEntries(pkgDir, 'sidequest-obs-bridge');
    const zipBuffer = buildZipBuffer(entries);
    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="sidequest-obs-bridge.zip"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('OBS Bridge download error:', err);
    return NextResponse.json({ error: 'Failed to package OBS Bridge' }, { status: 500 });
  }
}
