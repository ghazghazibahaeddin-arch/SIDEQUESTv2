import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { buildZipBuffer, type ZipEntryInput } from '@/src/lib/zip-builder.ts';

export const dynamic = 'force-dynamic';

function readPackageEntries(rootDir: string, zipPrefix: string): ZipEntryInput[] {
  const entries: ZipEntryInput[] = [];
  if (!fs.existsSync(rootDir)) return entries;

  const walk = (dir: string) => {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.name === 'node_modules' || item.name === '.git') continue;
      const fullPath = path.join(dir, item.name);
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        const zipRelPath = relPath === 'package.manifest.json' ? 'package.json' : relPath;
        entries.push({
          path: `${zipPrefix}/${zipRelPath}`,
          content: fs.readFileSync(fullPath),
        });
      }
    }
  };

  walk(rootDir);
  return entries;
}

export async function GET() {
  try {
    const pkgDir = path.join(process.cwd(), 'packages', 'sidequest-managed-agent');
    const entries = readPackageEntries(pkgDir, 'sidequest-managed-agent');
    if (entries.length === 0) {
      return NextResponse.json(
        { error: 'Managed Agent package files not found on server.' },
        { status: 404 }
      );
    }

    const zipBuffer = buildZipBuffer(entries);
    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="sidequest-managed-agent.zip"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('Managed Agent zip download error:', err);
    return NextResponse.json({ error: 'Failed to package Managed Hosting Agent' }, { status: 500 });
  }
}
