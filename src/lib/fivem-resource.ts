import fs from 'node:fs';
import path from 'node:path';
import { buildZipBuffer, type ZipEntryInput } from './zip-builder.ts';

function readCanonicalFiveMFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), 'packages', 'sidequest', relPath), 'utf8');
}

export interface FiveMResourceOptions {
  serverSlug: string;
  serverId: number;
  command: string;
  endpointUrl: string;
  ingestKey?: string | null;
  framework?: string;
}

function escapeLuaString(val: string): string {
  return String(val || '')
    .replace(/[\r\n]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'");
}

/**
 * Generates the official SIDEQUEST FiveM resource bundle directly from `packages/sidequest/`
 * as the single source of truth (Items 1, 44). Applies only per-server configuration values.
 */
export function generateFiveMResourceBundle(opts: FiveMResourceOptions) {
  const safeCommand =
    (opts.command || 'sqreport').replace(/^\//, '').replace(/[^a-zA-Z0-9_-]/g, '') || 'sqreport';
  const cleanOrigin = opts.endpointUrl.replace(/\/+$/, '');
  const key =
    opts.ingestKey && !opts.ingestKey.endsWith('...')
      ? opts.ingestKey
      : 'PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE';
  const framework = opts.framework || 'auto';
  const safeServerId = Number.isFinite(opts.serverId) ? Math.trunc(opts.serverId) : 0;

  const fxmanifest = readCanonicalFiveMFile('fxmanifest.lua');
  const configLua = readCanonicalFiveMFile('config.lua')
    .replace(/Config\.ServerSlug = '[^']*'/, `Config.ServerSlug = '${escapeLuaString(opts.serverSlug)}'`)
    .replace(/Config\.ServerId = \d+/, `Config.ServerId = ${safeServerId}`)
    .replace(/Config\.ReportCommand = '[^']*'/, `Config.ReportCommand = '${escapeLuaString(safeCommand)}'`)
    .replace(/Config\.Framework = '[^']*'/, `Config.Framework = '${escapeLuaString(framework)}'`);
  const serverConfigLua = readCanonicalFiveMFile('server_config.lua')
    .replace(
      /ServerConfig\.IngestEndpoint = '[^']*'/,
      `ServerConfig.IngestEndpoint = '${escapeLuaString(cleanOrigin)}/api/integrations/fivem'`
    )
    .replace(/ServerConfig\.IngestKey = '[^']*'/, `ServerConfig.IngestKey = '${escapeLuaString(key)}'`)
    .replace(
      /ServerConfig\.PublicBaseUrl = '[^']*'/,
      `ServerConfig.PublicBaseUrl = '${escapeLuaString(cleanOrigin)}'`
    )
    .replace(/https:\/\/YOUR_SIDEQUEST_DOMAIN/g, cleanOrigin.replace(/[\r\n"]/g, ''));

  const adapterStandaloneLua = readCanonicalFiveMFile('adapters/standalone.lua');
  const adapterEsxLua = readCanonicalFiveMFile('adapters/esx.lua');
  const adapterQbcoreLua = readCanonicalFiveMFile('adapters/qbcore.lua');
  const clientLua = readCanonicalFiveMFile('client.lua');
  const serverLua = readCanonicalFiveMFile('server.lua');
  const htmlIndex = readCanonicalFiveMFile('html/index.html');
  const htmlCss = readCanonicalFiveMFile('html/style.css');
  const htmlJs = readCanonicalFiveMFile('html/app.js');

  const serverCfgSnippet = `# SIDEQUEST NETWORK FiveM Integration (${opts.serverSlug})
# Recommended: keep your API key in server.cfg convar (never shared with clients)
set sidequest_server_id ${safeServerId}
set sidequest_endpoint "${cleanOrigin}/api/integrations/fivem"
set sidequest_ingest_key "${key}"
ensure sidequest
`;

  const readmeMd = `# SIDEQUEST FiveM Resource (\`sidequest\`)

Official CfxLua resource connecting your FXServer to **SIDEQUEST NETWORK** (${cleanOrigin}).

## Installation
1. Extract this archive so the folder is named \`sidequest\` inside your server's \`resources/\` directory:
   \`resources/[standalone]/sidequest/fxmanifest.lua\`
2. Add the following lines to your \`server.cfg\`:
\`\`\`cfg
${serverCfgSnippet.trim()}
\`\`\`
3. Run \`refresh\` and \`ensure sidequest\` in your FXServer console.
4. Return to **SIDEQUEST → Server Hub** and click **Test Connection** to confirm the live heartbeat.

## Commands
- \`/${safeCommand}\` — Opens the in-game player NUI bug report modal and returns a case ID (\`SQ-XXXX\`).
- \`/sqready\` — Admin/console restart readiness snapshot check (presence-only convars; never transmits secret values).

## Security & Privacy
- \`ServerConfig.IngestKey\` and \`sidequest_ingest_key\` live strictly in server-side scripts/convars and are **never** sent to FiveM clients or NUI JavaScript.
- \`Config.CollectRawIdentifiers\` defaults to \`false\`.
- \`Config.IncludeMapCoords\` defaults to \`false\`.
`;

  return {
    fxmanifest,
    configLua,
    serverConfigLua,
    adapterStandaloneLua,
    adapterEsxLua,
    adapterQbcoreLua,
    clientLua,
    serverLua,
    htmlIndex,
    htmlCss,
    htmlJs,
    serverCfgSnippet,
    readmeMd,
  };
}

export function buildFiveMResourceZip(opts: FiveMResourceOptions): Buffer {
  const bundle = generateFiveMResourceBundle(opts);
  const prefix = 'sidequest';
  const entries: ZipEntryInput[] = [
    { path: `${prefix}/fxmanifest.lua`, content: bundle.fxmanifest },
    { path: `${prefix}/config.lua`, content: bundle.configLua },
    { path: `${prefix}/server_config.lua`, content: bundle.serverConfigLua },
    { path: `${prefix}/adapters/standalone.lua`, content: bundle.adapterStandaloneLua },
    { path: `${prefix}/adapters/esx.lua`, content: bundle.adapterEsxLua },
    { path: `${prefix}/adapters/qbcore.lua`, content: bundle.adapterQbcoreLua },
    { path: `${prefix}/client.lua`, content: bundle.clientLua },
    { path: `${prefix}/server.lua`, content: bundle.serverLua },
    { path: `${prefix}/html/index.html`, content: bundle.htmlIndex },
    { path: `${prefix}/html/style.css`, content: bundle.htmlCss },
    { path: `${prefix}/html/app.js`, content: bundle.htmlJs },
    { path: `${prefix}/server.cfg.snippet.txt`, content: bundle.serverCfgSnippet },
    { path: `${prefix}/README.md`, content: bundle.readmeMd },
  ];
  return buildZipBuffer(entries);
}
