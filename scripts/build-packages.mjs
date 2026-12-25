import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateFiveMResourceBundle,
  buildFiveMResourceZip,
} from '../src/lib/fivem-resource.ts';
import { buildZipBuffer } from '../src/lib/zip-builder.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function collectDirEntries(rootDir, zipPrefix, skipNames = new Set()) {
  const entries = [];
  const walk = (dir, relBase) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skipNames.has(item.name) || item.name.startsWith('.')) continue;
      const full = path.join(dir, item.name);
      const rel = relBase ? `${relBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        walk(full, rel);
      } else if (item.isFile()) {
        const zipRel = rel === 'package.manifest.json' ? 'package.json' : rel;
        entries.push({
          path: zipPrefix ? `${zipPrefix}/${zipRel}` : zipRel,
          content: fs.readFileSync(full),
        });
      }
    }
  };
  walk(rootDir, '');
  return entries;
}

function writeFileEnsureDir(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content);
}

const publicUrl =
  process.env.NEXT_PUBLIC_APP_URL || 'https://networkofgta.ai.studio';

// 1. Sync canonical FiveM `sidequest` resource onto disk under packages/sidequest/
const fiveMOpts = {
  serverSlug: 'your-server-slug',
  serverId: 0,
  command: 'sqreport',
  endpointUrl: publicUrl,
  ingestKey: 'PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE',
  framework: 'auto',
};

const bundle = generateFiveMResourceBundle(fiveMOpts);
const fivemDiskDir = path.join(ROOT, 'packages', 'sidequest');
const fivemFiles = {
  'fxmanifest.lua': bundle.fxmanifest,
  'config.lua': bundle.configLua,
  'server_config.lua': bundle.serverConfigLua,
  'adapters/standalone.lua': bundle.adapterStandaloneLua,
  'adapters/esx.lua': bundle.adapterEsxLua,
  'adapters/qbcore.lua': bundle.adapterQbcoreLua,
  'client.lua': bundle.clientLua,
  'server.lua': bundle.serverLua,
  'html/index.html': bundle.htmlIndex,
  'html/style.css': bundle.htmlCss,
  'html/app.js': bundle.htmlJs,
  'server.cfg.snippet.txt': bundle.serverCfgSnippet,
  'README.md': bundle.readmeMd,
};

for (const [relPath, contents] of Object.entries(fivemFiles)) {
  writeFileEnsureDir(path.join(fivemDiskDir, relPath), contents);
}

const downloadsDir = path.join(ROOT, 'public', 'downloads');
fs.mkdirSync(downloadsDir, { recursive: true });

// 2. Build sidequest-fivem.zip (root folder: sidequest/)
const fivemZip = buildFiveMResourceZip(fiveMOpts);
fs.writeFileSync(path.join(downloadsDir, 'sidequest-fivem.zip'), fivemZip);

// 3. Build sidequest-obs-bridge.zip (root folder: sidequest-obs-bridge/)
const obsDir = path.join(ROOT, 'packages', 'sidequest-obs-bridge');
const obsEntries = collectDirEntries(
  obsDir,
  'sidequest-obs-bridge',
  new Set(['node_modules', 'dist'])
);
const obsZip = buildZipBuffer(obsEntries);
fs.writeFileSync(path.join(downloadsDir, 'sidequest-obs-bridge.zip'), obsZip);

// 4. Build sidequest-blender-extension.zip (blender_manifest.toml directly at root per Blender 4.2 spec)
const blenderDir = path.join(ROOT, 'packages', 'sidequest-blender-extension');
const blenderEntries = collectDirEntries(
  blenderDir,
  '',
  new Set(['__pycache__', 'dist'])
);
const blenderZip = buildZipBuffer(blenderEntries);
fs.writeFileSync(path.join(downloadsDir, 'sidequest-blender-extension.zip'), blenderZip);

console.log(
  JSON.stringify(
    {
      syncedFiveMFiles: Object.keys(fivemFiles).length,
      archives: {
        'public/downloads/sidequest-fivem.zip': fivemZip.length,
        'public/downloads/sidequest-obs-bridge.zip': obsZip.length,
        'public/downloads/sidequest-blender-extension.zip': blenderZip.length,
      },
    },
    null,
    2
  )
);
