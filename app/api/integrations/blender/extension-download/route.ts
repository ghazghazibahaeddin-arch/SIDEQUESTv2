import { NextResponse } from 'next/server';
import fs from 'node:fs';
import path from 'node:path';
import { buildZipBuffer, type ZipEntryInput } from '@/src/lib/zip-builder.ts';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const extDir = path.join(process.cwd(), 'packages', 'sidequest-blender-extension');
    const entries: ZipEntryInput[] = [];
    const walk = (dir: string, relBase: string) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        if (item.name === '__pycache__' || item.name.startsWith('.')) continue;
        const full = path.join(dir, item.name);
        const rel = relBase ? `${relBase}/${item.name}` : item.name;
        if (item.isDirectory()) {
          walk(full, rel);
        } else if (item.isFile()) {
          entries.push({ path: rel, content: fs.readFileSync(full) });
        }
      }
    };
    // Blender 4.2 Extension specification requires blender_manifest.toml at archive root
    walk(extDir, '');
    const zipBuffer = buildZipBuffer(entries);
    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="sidequest-blender-extension.zip"',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error('Blender extension ZIP download error:', err);
    return NextResponse.json({ error: 'Failed to package Blender extension' }, { status: 500 });
  }
}
