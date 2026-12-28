import { buildZipBuffer, type ZipEntryInput } from './zip-builder.ts';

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

export function generateFiveMResourceBundle(opts: FiveMResourceOptions) {
  const safeCommand = (opts.command || 'sqreport').replace(/^\//, '').replace(/[^a-zA-Z0-9_-]/g, '') || 'sqreport';
  const cleanOrigin = opts.endpointUrl.replace(/\/+$/, '');
  const key = opts.ingestKey && !opts.ingestKey.endsWith('...')
    ? opts.ingestKey
    : 'PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE';
  const framework = opts.framework || 'auto';

  const fxmanifest = `fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sidequest'
description 'Official SIDEQUEST NETWORK FiveM resource: in-game /sqreport NUI & server diagnostics heartbeat'
author 'SIDEQUEST NETWORK'
version '1.2.0'

ui_page 'html/index.html'

files {
    'html/index.html',
    'html/style.css',
    'html/app.js'
}

shared_scripts {
    'config.lua',
    'adapters/standalone.lua',
    'adapters/esx.lua',
    'adapters/qbcore.lua'
}

client_script 'client.lua'

-- Strictly server-side scripts: secrets are NEVER transmitted to game clients
server_scripts {
    'server_config.lua',
    'server.lua'
}
`;

  const configLua = `-- Shared configuration (visible to clients — DO NOT place API keys here)
Config = {}

Config.ServerSlug = '${escapeLuaString(opts.serverSlug)}'
Config.ServerId = ${Number.isFinite(opts.serverId) ? Math.trunc(opts.serverId) : 0}
Config.ReportCommand = '${escapeLuaString(safeCommand)}'
Config.Framework = '${escapeLuaString(framework)}' -- 'auto' | 'standalone' | 'esx' | 'qbcore' | 'qbox'
Config.AllowAnonymous = true

-- Privacy defaults: disabled unless explicitly enabled by the server owner
Config.IncludeMapCoords = false
Config.CollectRawIdentifiers = false

-- Rate limit & anti-spam controls
Config.ReportCooldownSeconds = 30
Config.HeartbeatIntervalMs = 60000
Config.RequestTimeoutMs = 8000
Config.MaxRetries = 2

Config.Categories = {
    'Gameplay bugs',
    'UI / NUI',
    'Crashes',
    'Economy / Inventory',
    'Vehicle / Map',
    'Other issues'
}
`;

  const serverConfigLua = `-- SERVER-ONLY CONFIGURATION
-- FiveM never sends server_scripts to clients.
-- You may also set this via server.cfg convars:
--   set sidequest_ingest_key "sq_srv_..."
--   set sidequest_endpoint "${cleanOrigin.replace(/[\r\n"]/g, '')}/api/integrations/fivem"

ServerConfig = {}

ServerConfig.IngestEndpoint = '${escapeLuaString(cleanOrigin)}/api/integrations/fivem'
ServerConfig.IngestKey = '${escapeLuaString(key)}'
ServerConfig.PublicBaseUrl = '${escapeLuaString(cleanOrigin)}'
`;

  const adapterStandaloneLua = `SidequestAdapters = SidequestAdapters or {}

function SidequestAdapters.DetectFramework()
    if Config.Framework and Config.Framework ~= 'auto' then
        return Config.Framework
    end
    if GetResourceState('qbx_core') == 'started' then
        return 'Qbox'
    end
    if GetResourceState('qb-core') == 'started' then
        return 'QBCore'
    end
    if GetResourceState('es_extended') == 'started' then
        return 'ESX'
    end
    return 'Standalone'
end
`;

  const adapterEsxLua = `SidequestAdapters = SidequestAdapters or {}

function SidequestAdapters.GetEsxMetadata()
    if GetResourceState('es_extended') ~= 'started' then
        return nil
    end
    return { framework = 'ESX', resource = 'es_extended' }
end
`;

  const adapterQbcoreLua = `SidequestAdapters = SidequestAdapters or {}

function SidequestAdapters.GetQbMetadata()
    if GetResourceState('qbx_core') == 'started' then
        return { framework = 'Qbox', resource = 'qbx_core' }
    end
    if GetResourceState('qb-core') == 'started' then
        return { framework = 'QBCore', resource = 'qb-core' }
    end
    return nil
end
`;

  const clientLua = `local nuiOpen = false

local function closeReportUi()
    if not nuiOpen then return end
    nuiOpen = false
    SetNuiFocus(false, false)
    SendNUIMessage({ action = 'close' })
end

RegisterCommand(Config.ReportCommand, function()
    if nuiOpen then
        closeReportUi()
        return
    end
    nuiOpen = true
    SetNuiFocus(true, true)
    SendNUIMessage({
        action = 'open',
        command = Config.ReportCommand,
        categories = Config.Categories,
        serverSlug = Config.ServerSlug,
        includeMapCoords = Config.IncludeMapCoords
    })
end, false)

RegisterNUICallback('close', function(_, cb)
    closeReportUi()
    cb({ ok = true })
end)

RegisterNUICallback('submitReport', function(data, cb)
    local category = tostring(data and data.category or 'Gameplay bugs')
    local description = tostring(data and data.description or '')
    local resourceName = tostring(data and data.resourceName or '')
    local reproSteps = tostring(data and data.reproductionSteps or '')

    if #description < 10 then
        cb({ ok = false, error = 'Please describe the issue (at least 10 characters).' })
        return
    end

    local coords = ''
    if Config.IncludeMapCoords then
        local ped = PlayerPedId()
        if ped and ped ~= 0 then
            local pos = GetEntityCoords(ped)
            coords = string.format('X: %.1f, Y: %.1f, Z: %.1f', pos.x, pos.y, pos.z)
        end
    end

    TriggerServerEvent('sidequest:submitIssue', {
        category = category,
        description = description,
        resourceName = resourceName,
        reproductionSteps = reproSteps,
        mapLocation = coords
    })
    cb({ ok = true })
end)

RegisterNetEvent('sidequest:reportResult', function(result)
    SendNUIMessage({
        action = 'result',
        ok = result and result.ok == true,
        referenceCode = result and result.referenceCode or nil,
        trackingUrl = result and result.trackingUrl or nil,
        error = result and result.error or nil
    })
end)

AddEventHandler('onResourceStop', function(resName)
    if resName == GetCurrentResourceName() and nuiOpen then
        SetNuiFocus(false, false)
        nuiOpen = false
    end
end)
`;

  const serverLua = `local resourceName = GetCurrentResourceName()
local startTime = os.time()
local playerCooldowns = {}
local isShuttingDown = false

local function getIngestKey()
    local convarKey = GetConvar('sidequest_ingest_key', '')
    if convarKey ~= '' then
        return convarKey
    end
    return ServerConfig and ServerConfig.IngestKey or ''
end

local function getEndpointUrl()
    local convarUrl = GetConvar('sidequest_endpoint', '')
    if convarUrl ~= '' then
        return convarUrl
    end
    return ServerConfig and ServerConfig.IngestEndpoint or ''
end

local function getServerId()
    local cid = GetConvarInt('sidequest_server_id', 0)
    if cid and cid > 0 then
        return cid
    end
    return Config and Config.ServerId or 0
end

local function hasConfiguredKey()
    local key = getIngestKey()
    return key ~= '' and not string.find(key, 'PASTE_YOUR', 1, true) and not string.find(key, 'GENERATE_KEY', 1, true)
end

local function postWithRetry(payload, attempt, cb)
    if isShuttingDown then return end
    local key = getIngestKey()
    local endpoint = getEndpointUrl()
    if not hasConfiguredKey() or endpoint == '' then
        if cb then cb(0, '{"error":"SIDEQUEST ingest key not configured in server_config.lua or server.cfg"}') end
        return
    end

    local encoded = json.encode(payload)
    local settled = false

    PerformHttpRequest(endpoint, function(statusCode, responseText, headers)
        if settled then return end
        settled = true

        local retryable = statusCode == 0 or statusCode == 408 or statusCode == 429 or (statusCode >= 500 and statusCode < 600)
        if retryable and attempt < (Config.MaxRetries or 2) and not isShuttingDown then
            local retryAfter = 2000 * (attempt + 1)
            if statusCode == 429 and headers and headers['Retry-After'] then
                local sec = tonumber(headers['Retry-After'])
                if sec and sec > 0 and sec <= 60 then
                    retryAfter = sec * 1000
                end
            end
            SetTimeout(retryAfter, function()
                postWithRetry(payload, attempt + 1, cb)
            end)
            return
        end

        if cb then cb(statusCode, responseText or '') end
    end, 'POST', encoded, {
        ['Content-Type'] = 'application/json',
        ['x-sidequest-key'] = key
    })

    SetTimeout(Config.RequestTimeoutMs or 8000, function()
        if not settled then
            settled = true
            if attempt < (Config.MaxRetries or 2) and not isShuttingDown then
                postWithRetry(payload, attempt + 1, cb)
            elseif cb then
                cb(408, '{"error":"Request timed out"}')
            end
        end
    end)
end

local function collectInstalledResources()
    local list = {}
    if type(GetNumResources) ~= 'function' or type(GetResourceByFindIndex) ~= 'function' then
        return list
    end
    local total = GetNumResources() or 0
    local cap = math.min(total - 1, 119)
    for i = 0, cap do
        local rName = GetResourceByFindIndex(i)
        if type(rName) == 'string' and rName ~= '' then
            local rState = type(GetResourceState) == 'function' and (GetResourceState(rName) or 'unknown') or 'unknown'
            local rVer = type(GetResourceMetadata) == 'function' and (GetResourceMetadata(rName, 'version', 0) or '') or ''
            list[#list + 1] = {
                name = string.sub(rName, 1, 80),
                state = string.sub(tostring(rState), 1, 24),
                version = string.sub(tostring(rVer), 1, 32)
            }
        end
    end
    return list
end

local function sendHeartbeat(statusOverride, errorMsg)
    if not hasConfiguredKey() then return end
    local players = GetPlayers()
    local maxClients = GetConvarInt('sv_maxclients', 64)
    local fxVersion = GetConvar('version', '')
    local fw = SidequestAdapters and SidequestAdapters.DetectFramework and SidequestAdapters.DetectFramework() or 'Standalone'
    local installed = collectInstalledResources()

    postWithRetry({
        action = 'heartbeat',
        serverId = getServerId(),
        availability = statusOverride or 'operational',
        status = statusOverride or 'operational',
        playerCount = #players,
        maxPlayers = maxClients,
        uptimeSeconds = math.max(0, os.time() - startTime),
        resourceVersion = '1.2.0',
        fxServerVersion = fxVersion,
        framework = fw,
        errorMessage = errorMsg or nil,
        metadata = {
            installedResources = installed,
            totalResourceCount = #installed
        }
    }, 0, function(statusCode, responseText)
        if statusCode ~= 200 and statusCode ~= 201 then
            print(('[SIDEQUEST] Heartbeat warning (HTTP %s): %s'):format(tostring(statusCode), tostring(responseText)))
        end
    end)
end

RegisterNetEvent('sidequest:submitIssue', function(payload)
    local src = source
    if not src or src <= 0 then return end

    local now = os.time()
    local lastAt = playerCooldowns[src] or 0
    local cooldown = Config.ReportCooldownSeconds or 30
    if now - lastAt < cooldown then
        local waitSec = cooldown - (now - lastAt)
        TriggerClientEvent('sidequest:reportResult', src, {
            ok = false,
            error = ('Please wait %d seconds before submitting another report.'):format(waitSec)
        })
        return
    end

    local description = type(payload) == 'table' and tostring(payload.description or '') or ''
    description = description:gsub('^%s+', ''):gsub('%s+$', '')
    if #description < 10 or #description > 2000 then
        TriggerClientEvent('sidequest:reportResult', src, {
            ok = false,
            error = 'Description must be between 10 and 2000 characters.'
        })
        return
    end

    playerCooldowns[src] = now
    local category = type(payload) == 'table' and tostring(payload.category or 'Gameplay bugs') or 'Gameplay bugs'
    local targetRes = type(payload) == 'table' and tostring(payload.resourceName or '') or ''
    local repro = type(payload) == 'table' and tostring(payload.reproductionSteps or '') or ''
    local mapLoc = (Config.IncludeMapCoords and type(payload) == 'table') and tostring(payload.mapLocation or '') or ''
    local reporterLabel = Config.AllowAnonymous and 'In-Game Reporter' or (GetPlayerName(src) or 'Player')
    local fw = SidequestAdapters and SidequestAdapters.DetectFramework and SidequestAdapters.DetectFramework() or 'Standalone'

    postWithRetry({
        action = 'report',
        serverId = getServerId(),
        title = '[In-Game] ' .. string.sub(description, 1, 72),
        description = description,
        reproductionSteps = repro,
        category = category,
        resourceName = targetRes,
        mapLocation = mapLoc,
        framework = fw,
        fivemArtifact = GetConvar('version', ''),
        isAnonymous = Config.AllowAnonymous,
        reporterLabel = reporterLabel,
        priority = 'medium'
    }, 0, function(statusCode, responseText)
        if statusCode == 200 or statusCode == 201 then
            local okDecode, data = pcall(json.decode, responseText)
            local ref = (okDecode and data and data.issue and data.issue.referenceCode) or 'SUBMITTED'
            local trackingUrl = (okDecode and data and data.trackingUrl) or ''
            TriggerClientEvent('sidequest:reportResult', src, {
                ok = true,
                referenceCode = ref,
                trackingUrl = trackingUrl
            })
        else
            local errMsg = 'Could not deliver report to SIDEQUEST (HTTP ' .. tostring(statusCode) .. ')'
            TriggerClientEvent('sidequest:reportResult', src, {
                ok = false,
                error = errMsg
            })
        end
    end)
end)

AddEventHandler('playerDropped', function()
    local src = source
    playerCooldowns[src] = nil
end)

AddEventHandler('onResourceStart', function(startedName)
    if startedName ~= resourceName then return end
    if not hasConfiguredKey() then
        print('[SIDEQUEST] WARNING: ServerConfig.IngestKey is not configured. Generate an API key in SIDEQUEST Server Hub.')
        return
    end
    SetTimeout(1500, function()
        sendHeartbeat('operational', nil)
    end)
end)

AddEventHandler('onResourceStop', function(stoppedName)
    if stoppedName ~= resourceName then return end
    isShuttingDown = true
end)

CreateThread(function()
    local interval = math.max(15000, Config.HeartbeatIntervalMs or 60000)
    while not isShuttingDown do
        Wait(interval)
        if not isShuttingDown then
            sendHeartbeat('operational', nil)
        end
    end
end)
`;

  const htmlIndex = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SIDEQUEST /sqreport</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <div id="overlay" class="overlay hidden">
    <div class="panel" role="dialog" aria-labelledby="sq-title">
      <header class="panel-header">
        <div>
          <span class="badge">SIDEQUEST FIXLOOP</span>
          <h1 id="sq-title">Submit In-Game Issue Report</h1>
        </div>
        <button id="close-btn" type="button" class="icon-btn" aria-label="Close">&times;</button>
      </header>

      <form id="report-form" class="panel-body">
        <div class="field">
          <label for="category">Problem Category</label>
          <select id="category" required></select>
        </div>

        <div class="field">
          <label for="resource-name">Related Resource (optional)</label>
          <input id="resource-name" type="text" maxlength="64" placeholder="e.g. ox_inventory, custom_hud" />
        </div>

        <div class="field">
          <label for="description">What happened? <span id="char-count">0 / 1500</span></label>
          <textarea id="description" rows="4" maxlength="1500" required placeholder="Describe the bug clearly so server staff can reproduce and fix it..."></textarea>
        </div>

        <div class="field">
          <label for="repro-steps">Steps to reproduce (optional)</label>
          <textarea id="repro-steps" rows="2" maxlength="800" placeholder="1. Open inventory... 2. Press E..."></textarea>
        </div>

        <div id="error-box" class="alert error hidden"></div>

        <div class="actions">
          <button type="button" id="cancel-btn" class="btn secondary">Cancel (ESC)</button>
          <button type="submit" id="submit-btn" class="btn primary">Submit Report</button>
        </div>
      </form>

      <div id="receipt-view" class="panel-body hidden">
        <div class="alert success">Report delivered to SIDEQUEST Network.</div>
        <div class="receipt-box">
          <div class="receipt-row">
            <span>Case ID</span>
            <strong id="receipt-ref" class="mono">SQ-0000</strong>
          </div>
          <div class="receipt-row">
            <span>Tracking Link</span>
            <span id="receipt-url" class="mono truncate"></span>
          </div>
        </div>
        <div class="actions">
          <button type="button" id="copy-link-btn" class="btn secondary">Copy Tracking Link</button>
          <button type="button" id="done-btn" class="btn primary">Close</button>
        </div>
      </div>
    </div>
  </div>
  <script src="app.js"></script>
</body>
</html>
`;

  const htmlCss = `* { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: transparent; color: #e2e8f0; }
.hidden { display: none !important; }
.overlay { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(11, 15, 23, 0.72); padding: 16px; }
.panel { width: 100%; max-width: 480px; background: #0B0F17; border: 1px solid #1E293B; border-radius: 12px; box-shadow: 0 24px 60px rgba(0,0,0,0.6); overflow: hidden; }
.panel-header { display: flex; align-items: flex-start; justify-content: space-between; padding: 16px 20px; border-bottom: 1px solid #1E293B; background: #111827; }
.badge { display: inline-block; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: #60A5FA; text-transform: uppercase; margin-bottom: 4px; }
h1 { margin: 0; font-size: 16px; font-weight: 700; color: #F8FAFC; }
.icon-btn { background: transparent; border: 1px solid #334155; color: #94A3B8; width: 28px; height: 28px; border-radius: 6px; font-size: 18px; line-height: 1; cursor: pointer; }
.icon-btn:hover { color: #FFF; border-color: #64748B; }
.panel-body { padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
.field { display: flex; flex-direction: column; gap: 6px; }
.field label { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; color: #CBD5E1; }
input, select, textarea { width: 100%; background: #111827; border: 1px solid #334155; color: #F8FAFC; border-radius: 8px; padding: 9px 11px; font-size: 13px; outline: none; }
input:focus, select:focus, textarea:focus { border-color: #3B82F6; }
.actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 4px; }
.btn { border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer; border: 1px solid transparent; }
.btn.primary { background: #3B82F6; color: #FFF; }
.btn.primary:disabled { opacity: 0.55; cursor: not-allowed; }
.btn.secondary { background: #111827; color: #CBD5E1; border-color: #334155; }
.alert { padding: 10px 12px; border-radius: 8px; font-size: 12px; font-weight: 500; }
.alert.error { background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.4); color: #FCA5A5; }
.alert.success { background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.4); color: #6EE7B7; }
.receipt-box { background: #111827; border: 1px solid #1E293B; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.receipt-row { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; color: #94A3B8; align-items: center; }
.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #F8FAFC; }
.truncate { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

  const htmlJs = `const resourceName = typeof GetParentResourceName === 'function' ? GetParentResourceName() : 'sidequest';
const overlay = document.getElementById('overlay');
const form = document.getElementById('report-form');
const receipt = document.getElementById('receipt-view');
const catSelect = document.getElementById('category');
const descInput = document.getElementById('description');
const charCount = document.getElementById('char-count');
const errorBox = document.getElementById('error-box');
const submitBtn = document.getElementById('submit-btn');
const receiptRef = document.getElementById('receipt-ref');
const receiptUrl = document.getElementById('receipt-url');
let currentTrackingUrl = '';

function postNui(event, data) {
  return fetch('https://' + resourceName + '/' + event, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data || {})
  }).then(function(r) { return r.json(); });
}

function closeModal() {
  overlay.classList.add('hidden');
  postNui('close', {});
}

descInput.addEventListener('input', function() {
  charCount.textContent = descInput.value.length + ' / 1500';
});

document.getElementById('close-btn').addEventListener('click', closeModal);
document.getElementById('cancel-btn').addEventListener('click', closeModal);
document.getElementById('done-btn').addEventListener('click', closeModal);

document.getElementById('copy-link-btn').addEventListener('click', function() {
  if (!currentTrackingUrl) return;
  const el = document.createElement('textarea');
  el.value = currentTrackingUrl;
  document.body.appendChild(el);
  el.select();
  document.execCommand('copy');
  document.body.removeChild(el);
  this.textContent = 'Copied!';
});

document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape' && !overlay.classList.contains('hidden')) {
    closeModal();
  }
});

form.addEventListener('submit', function(e) {
  e.preventDefault();
  errorBox.classList.add('hidden');
  const description = descInput.value.trim();
  if (description.length < 10) {
    errorBox.textContent = 'Please enter at least 10 characters.';
    errorBox.classList.remove('hidden');
    return;
  }
  submitBtn.disabled = true;
  submitBtn.textContent = 'Sending...';
  postNui('submitReport', {
    category: catSelect.value,
    resourceName: document.getElementById('resource-name').value.trim(),
    description: description,
    reproductionSteps: document.getElementById('repro-steps').value.trim()
  }).then(function(res) {
    if (res && !res.ok) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit Report';
      errorBox.textContent = res.error || 'Validation failed.';
      errorBox.classList.remove('hidden');
    }
  }).catch(function() {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Report';
    errorBox.textContent = 'Failed to reach FiveM client resource.';
    errorBox.classList.remove('hidden');
  });
});

window.addEventListener('message', function(event) {
  const data = event.data || {};
  if (data.action === 'open') {
    const cats = Array.isArray(data.categories) && data.categories.length
      ? data.categories
      : ['Gameplay bugs', 'UI / NUI', 'Crashes', 'Economy / Inventory', 'Vehicle / Map', 'Other issues'];
    catSelect.replaceChildren();
    cats.forEach(function(c) {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c;
      catSelect.appendChild(opt);
    });
    descInput.value = '';
    document.getElementById('resource-name').value = '';
    document.getElementById('repro-steps').value = '';
    charCount.textContent = '0 / 1500';
    errorBox.classList.add('hidden');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Report';
    form.classList.remove('hidden');
    receipt.classList.add('hidden');
    overlay.classList.remove('hidden');
  } else if (data.action === 'close') {
    overlay.classList.add('hidden');
  } else if (data.action === 'result') {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit Report';
    if (data.ok) {
      currentTrackingUrl = data.trackingUrl || '';
      receiptRef.textContent = data.referenceCode || 'SUBMITTED';
      receiptUrl.textContent = currentTrackingUrl || 'Check SIDEQUEST FIXLOOP';
      document.getElementById('copy-link-btn').textContent = 'Copy Tracking Link';
      form.classList.add('hidden');
      receipt.classList.remove('hidden');
    } else {
      errorBox.textContent = data.error || 'Failed to submit report to SIDEQUEST.';
      errorBox.classList.remove('hidden');
    }
  }
});
`;

  const serverCfgSnippet = `# SIDEQUEST NETWORK FiveM Integration (${opts.serverSlug})
# Recommended: keep your API key in server.cfg convar (never shared with clients)
set sidequest_server_id ${opts.serverId}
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

## Player Command
Players type \`/${safeCommand}\` in-game to open the NUI report modal, select a category, describe the issue, and receive a real tracking case ID (\`SQ-XXXX\`) and tracking URL.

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
