import {
  buildResult,
  splitLines,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_FRAMEWORK_MIG = `local QBCore = exports['qb-core']:GetCoreObject()
RegisterNetEvent('job:pay', function()
    local src = source
    local Player = QBCore.Functions.GetPlayer(src)
    Player.Functions.AddMoney('bank', 500)
    TriggerClientEvent('QBCore:Notify', src, 'Paid $500', 'success')
end)`;

function runQbcQboxEsxMigrator(input: string) {
  const findings: ToolFinding[] = [];
  const rules: Array<[RegExp, string, string]> = [
    [/exports\['qb-core'\]:GetCoreObject\(\)/g, '-- Qbox uses direct exports.qbx_core:* calls (no GetCoreObject)', 'GetCoreObject -> exports.qbx_core'],
    [/QBCore\.Functions\.GetPlayer\(([^)]+)\)/g, 'exports.qbx_core:GetPlayer($1)', 'GetPlayer -> qbx_core:GetPlayer'],
    [/QBCore\.Functions\.CreateCallback\(/g, 'lib.callback.register(', 'CreateCallback -> ox_lib callback'],
    [/QBCore\.Functions\.TriggerCallback\(/g, 'lib.callback.await(', 'TriggerCallback -> ox_lib await'],
    [/TriggerClientEvent\('QBCore:Notify',\s*([^,]+),\s*([^,)]+)(?:,\s*'([^']+)')?\)/g, "exports.qbx_core:Notify($1, $2, '$3')", 'QBCore:Notify -> qbx_core:Notify'],
  ];

  let out = input;
  let count = 0;
  for (const [re, rep, label] of rules) {
    const matches = input.match(re);
    if (matches) {
      count += matches.length;
      out = out.replace(re, rep);
      findings.push({ id: `MIG-${count}`, severity: 'low', rule: 'framework-api-mapped', title: `Mapped ${matches.length}x ${label}`, message: 'Review surrounding nil checks and parameter order after migration.' });
    }
  }
  if (count === 0) findings.push({ id: 'MIG-NONE', severity: 'info', title: 'No QBCore migration rules matched', message: 'Paste QBCore Lua code to preview Qbox/ox_lib transformations.' });

  return buildResult(
    `Generated Qbox migration rewrite with ${count} automated API replacement(s).`,
    findings,
    [
      { label: 'API Rewrites', value: count, tone: count > 0 ? 'good' : 'neutral' },
      { label: 'Manual Review', value: 'Recommended', tone: 'warn' },
    ],
    ['Run `ox_lib` + `qbx_core` compatibility checks in staging before removing `qb-core`.'],
    { label: 'Migrated Qbox Lua Draft', filename: 'migrated_qbox.lua', output: out },
    count > 0 ? 88 : 100
  );
}

const SAMPLE_ESX_TO_QBOX = `ESX = nil
TriggerEvent('esx:getSharedObject', function(obj) ESX = obj end)
local xPlayer = ESX.GetPlayerFromId(source)
xPlayer.addMoney(250)
xPlayer.showNotification('Received reward')
xPlayer.addInventoryItem('water', 2)`;

function runEsxLegacyToQboxMap(input: string) {
  let out = input;
  let changes = 0;
  const mappings: Array<[RegExp, string, string]> = [
    [/TriggerEvent\('esx:getSharedObject',[^)]+\)\s*/g, '-- Removed legacy getSharedObject (use exports.qbx_core)\n', 'Legacy esx:getSharedObject'],
    [/ESX\.GetPlayerFromId\(([^)]+)\)/g, 'exports.qbx_core:GetPlayer($1)', 'ESX.GetPlayerFromId'],
    [/(\w+)\.addMoney\(([^)]+)\)/g, "$1.Functions.AddMoney('cash', $2)", 'xPlayer.addMoney'],
    [/(\w+)\.showNotification\(([^)]+)\)/g, "exports.qbx_core:Notify(src, $2, 'inform')", 'xPlayer.showNotification'],
    [/(\w+)\.addInventoryItem\(([^,]+),\s*([^)]+)\)/g, 'exports.ox_inventory:AddItem(src, $2, $3)', 'xPlayer.addInventoryItem'],
  ];
  const findings: ToolFinding[] = [];
  for (const [re, rep, label] of mappings) {
    const m = input.match(re);
    if (m) {
      changes += m.length;
      out = out.replace(re, rep);
      findings.push({ id: `ESX-${changes}`, severity: 'low', title: `Mapped ${m.length}x ${label}`, message: 'Converted ESX Legacy call to Qbox/ox_inventory equivalent.' });
    }
  }
  return buildResult(
    `Mapped ${changes} ESX Legacy call(s) to Qbox + ox_inventory.`,
    findings.length > 0 ? findings : [{ id: 'ESX-INFO', severity: 'info', title: 'No ESX Legacy calls matched', message: 'Paste ESX Lua snippets using `xPlayer` or `esx:getSharedObject`.' }],
    [{ label: 'ESX Calls Mapped', value: changes, tone: changes > 0 ? 'good' : 'neutral' }],
    ['Verify `src` is captured locally wherever `showNotification` or `AddItem` was rewritten.'],
    { label: 'Qbox + ox_inventory Mapping', filename: 'esx_to_qbox.lua', output: out },
    changes > 0 ? 86 : 100
  );
}

const SAMPLE_QB_MENU = `exports['qb-menu']:openMenu({
    { header = 'Garage Menu', isMenuHeader = true },
    { header = 'Take Out Vehicle', txt = 'Spawn selected car', params = { event = 'garage:client:spawn' } },
    { header = 'Store Vehicle', txt = 'Park current car', params = { event = 'garage:client:store' } }
})`;

function runQbMenuToOxContext(input: string) {
  const titleMatch = input.match(/header\s*=\s*['"]([^'"]+)['"]\s*,\s*isMenuHeader\s*=\s*true/);
  const title = titleMatch ? titleMatch[1] : 'Converted Menu';
  const items = Array.from(input.matchAll(/header\s*=\s*['"]([^'"]+)['"][^}]*?txt\s*=\s*['"]([^'"]+)['"](?:[^}]*?event\s*=\s*['"]([^'"]+)['"])?/g));

  const options = items.map((m) => `    {\n        title = '${m[1]}',\n        description = '${m[2]}',${m[3] ? `\n        event = '${m[3]}',` : ''}\n    }`);
  const out = `lib.registerContext({\n    id = 'converted_menu',\n    title = '${title}',\n    options = {\n${options.join(',\n')}\n    }\n})\nlib.showContext('converted_menu')`;

  return buildResult(
    `Converted qb-menu "${title}" with ${items.length} option(s) to ox_lib registerContext.`,
    items.length > 0
      ? [{ id: 'MENU-OK', severity: 'pass', title: `Converted ${items.length} menu item(s)`, message: 'Review server events (`serverEvent`) and `args` tables manually if used.' }]
      : [{ id: 'MENU-NONE', severity: 'info', title: 'No qb-menu items matched', message: 'Paste an `exports[\'qb-menu\']:openMenu({...})` table.' }],
    [{ label: 'Options Converted', value: items.length, tone: items.length > 0 ? 'good' : 'neutral' }],
    ['Ensure `@ox_lib/init.lua` is listed under `shared_scripts` in `fxmanifest.lua`.'],
    { label: 'ox_lib Context Menu Lua', filename: 'ox_context_menu.lua', output: out }
  );
}

const SAMPLE_QB_INPUT = `local dialog = exports['qb-input']:ShowInput({
    header = 'Send Invoice',
    submitText = 'Send',
    inputs = {
        { text = 'Player ID', name = 'id', type = 'number', isRequired = true },
        { text = 'Amount', name = 'amount', type = 'number', isRequired = true },
        { text = 'Reason', name = 'reason', type = 'text', isRequired = false }
    }
})`;

function runQbInputToOxDialog(input: string) {
  const header = input.match(/header\s*=\s*['"]([^'"]+)['"]/)?.[1] || 'Converted Dialog';
  const fields = Array.from(input.matchAll(/text\s*=\s*['"]([^'"]+)['"][^}]*?name\s*=\s*['"]([^'"]+)['"][^}]*?type\s*=\s*['"]([^'"]+)['"]/g));
  const oxFields = fields.map((f) => `    { type = '${f[3] === 'number' ? 'number' : 'input'}', label = '${f[1]}', required = true }, -- ${f[2]}`);
  const out = `local input = lib.inputDialog('${header}', {\n${oxFields.join('\n')}\n})\nif not input then return end\n-- Access positional values: ${fields.map((f, i) => `input[${i + 1}] (${f[2]})`).join(', ')}`;

  return buildResult(
    `Converted qb-input "${header}" (${fields.length} field(s)) to ox_lib inputDialog.`,
    fields.length > 0
      ? [{ id: 'INP-OK', severity: 'pass', title: `Mapped ${fields.length} dialog field(s)`, message: 'Note that ox_lib returns positional array indexes (`input[1]`, `input[2]`).' }]
      : [{ id: 'INP-NONE', severity: 'info', title: 'No qb-input fields matched', message: 'Paste a `ShowInput({...})` block.' }],
    [{ label: 'Fields Converted', value: fields.length, tone: fields.length > 0 ? 'good' : 'neutral' }],
    ['Update downstream handlers from `dialog.fieldName` to positional `input[i]` indexes.'],
    { label: 'ox_lib inputDialog Lua', filename: 'ox_input_dialog.lua', output: out }
  );
}

const SAMPLE_ITEMS_LUA = `['water_bottle'] = { name = 'water_bottle', label = 'Water Bottle', weight = 500, type = 'item', unique = false, useable = true, description = 'Fresh water' },
['lockpick'] = { name = 'lockpick', label = 'Lockpick', weight = 160, type = 'item', unique = false, useable = true, description = 'Opens doors' },`;

function runItemsLuaSchemaConverter(input: string) {
  const entries = Array.from(input.matchAll(/\[['"]([^'"]+)['"]\]\s*=\s*\{([^}]+)\}/g));
  const outItems = entries.map((m) => {
    const id = m[1];
    const body = m[2];
    const label = body.match(/label\s*=\s*['"]([^'"]+)['"]/)?.[1] || id;
    const weight = Number(body.match(/weight\s*=\s*(\d+)/)?.[1] || 100);
    const unique = /unique\s*=\s*true/.test(body);
    const desc = body.match(/description\s*=\s*['"]([^'"]+)['"]/)?.[1] || '';
    return `    ['${id}'] = {\n        label = '${label}',\n        weight = ${weight},\n        stack = ${unique ? 'false' : 'true'},\n        description = '${desc}',\n    },`;
  });

  return buildResult(
    `Converted ${entries.length} item definition(s) from QBCore format to ox_inventory schema.`,
    entries.length > 0
      ? [{ id: 'ITM-OK', severity: 'pass', title: `Converted ${entries.length} item(s)`, message: 'Mapped `unique` -> inverse `stack` and preserved weights/descriptions.' }]
      : [{ id: 'ITM-NONE', severity: 'info', title: 'No item definitions matched', message: 'Paste `[\'item_name\'] = { label = ..., weight = ... }` entries.' }],
    [{ label: 'Items Converted', value: entries.length, tone: entries.length > 0 ? 'good' : 'neutral' }],
    ['Copy output into `ox_inventory/data/items.lua` and verify client icon PNGs exist.'],
    { label: 'ox_inventory items.lua', filename: 'ox_items.lua', output: `return {\n${outItems.join('\n')}\n}` }
  );
}

const SAMPLE_VEHICLES_LUA = `{ model = 'adder', name = 'Adder', brand = 'Truffade', price = 1000000, category = 'super' },
{ model = 'sultan', name = 'Sultan', brand = 'Karin', price = 45000, category = 'sports' },`;

function runVehiclesCatalogConverter(input: string) {
  const rows = Array.from(input.matchAll(/model\s*=\s*['"]([^'"]+)['"][^}]*?name\s*=\s*['"]([^'"]+)['"][^}]*?brand\s*=\s*['"]([^'"]+)['"][^}]*?price\s*=\s*(\d+)(?:[^}]*?category\s*=\s*['"]([^'"]+)['"])?/g));
  const json = rows.map((r) => ({ model: r[1], name: r[2], brand: r[3], price: Number(r[4]), category: r[5] || 'compacts' }));

  return buildResult(
    `Converted ${rows.length} vehicle catalog entry(s) into normalized JSON & SQL.`,
    rows.length > 0
      ? [{ id: 'VEH-OK', severity: 'pass', title: `Parsed ${rows.length} vehicle(s)`, message: 'Verified numeric prices and model keys.' }]
      : [{ id: 'VEH-NONE', severity: 'info', title: 'No vehicle entries matched', message: 'Paste Lua rows with `model`, `name`, `brand`, and `price`.' }],
    [{ label: 'Vehicles Parsed', value: rows.length, tone: rows.length > 0 ? 'good' : 'neutral' }],
    ['Confirm each spawn `model` exists in GTA or your custom vehicle stream pack.'],
    { label: 'Normalized Vehicle JSON', filename: 'vehicles_catalog.json', output: JSON.stringify(json, null, 2) }
  );
}

const SAMPLE_JOBS_LUA = `['police'] = { label = 'LSPD', grades = { ['0'] = { name = 'Cadet', payment = 150 }, ['1'] = { name = 'Officer', payment = 250 } } }`;

function runJobsGangsSchemaPorter(input: string) {
  const jobId = input.match(/\[['"]([a-zA-Z0-9_]+)['"]\]\s*=\s*\{/)?.[1] || 'custom_job';
  const label = input.match(/label\s*=\s*['"]([^'"]+)['"]/)?.[1] || jobId;
  const grades = Array.from(input.matchAll(/\[['"](\d+)['"]\]\s*=\s*\{[^}]*?name\s*=\s*['"]([^'"]+)['"][^}]*?payment\s*=\s*(\d+)/g));
  const sql = [
    `INSERT IGNORE INTO \`jobs\` (\`name\`, \`label\`) VALUES ('${jobId}', '${label}');`,
    ...grades.map((g) => `INSERT IGNORE INTO \`job_grades\` (\`job_name\`, \`grade\`, \`name\`, \`label\`, \`salary\`) VALUES ('${jobId}', ${g[1]}, '${g[2].toLowerCase().replace(/\s+/g, '_')}', '${g[2]}', ${g[3]});`),
  ];

  return buildResult(
    `Ported job "${jobId}" (${grades.length} grade(s)) to idempotent ESX SQL rows.`,
    grades.length > 0
      ? [{ id: 'JOB-OK', severity: 'pass', title: `Generated SQL for "${jobId}"`, message: `${grades.length} grade(s) converted with INSERT IGNORE.` }]
      : [{ id: 'JOB-INFO', severity: 'info', title: 'No grades matched', message: 'Paste a QBCore job table with grade entries.' }],
    [{ label: 'Job Grades', value: grades.length, tone: grades.length > 0 ? 'good' : 'neutral' }],
    ['Review boss-grade flags (`isboss`) manually if converting permissions.'],
    { label: 'ESX Job SQL Seed', filename: `${jobId}_job_seed.sql`, output: sql.join('\n') }
  );
}

const SAMPLE_MIG_RISK_LUA = `local QBCore = exports['qb-core']:GetCoreObject()
MySQL.Sync.fetchAll('SELECT * FROM players')
exports['qb-menu']:openMenu({})
exports['qb-input']:ShowInput({})
TriggerEvent('esx:getSharedObject', function() end)
RegisterNUICallback('buy', function(d, cb) cb('ok') end)`;

function runMigrationRiskEstimator(input: string) {
  const weights: Array<[RegExp, number, string]> = [
    [/GetCoreObject|esx:getSharedObject/g, 12, 'Core object bootstrap'],
    [/MySQL\.Sync\./g, 10, 'Synchronous mysql-async query'],
    [/qb-menu|qb-input/g, 6, 'Legacy UI library call'],
    [/RegisterNUICallback/g, 5, 'NUI callback contract'],
    [/Player\.Functions\.|xPlayer\./g, 8, 'Framework player method'],
  ];
  let effort = 0;
  const findings: ToolFinding[] = [];
  for (const [re, w, label] of weights) {
    const hits = (input.match(re) || []).length;
    if (hits > 0) {
      effort += hits * w;
      findings.push({ id: `RISK-${label.replace(/\W/g, '')}`, severity: hits * w >= 20 ? 'high' : 'medium', title: `${label}: ${hits} hit(s) (+${hits * w} pts)`, message: 'Each hit requires rewrite + regression testing.' });
    }
  }
  const tier = effort >= 50 ? 'High' : effort >= 20 ? 'Medium' : 'Low';
  return buildResult(
    `Migration effort estimate: ${tier} (${effort} complexity pts, ~${Math.max(1, Math.ceil(effort / 10))} dev hour(s)).`,
    findings.length > 0 ? findings : [{ id: 'RISK-LOW', severity: 'pass', title: 'Minimal framework coupling detected', message: 'Low migration risk.' }],
    [
      { label: 'Risk Tier', value: tier, tone: tier === 'High' ? 'bad' : tier === 'Medium' ? 'warn' : 'good' },
      { label: 'Complexity Pts', value: effort, tone: effort >= 50 ? 'bad' : 'good' },
      { label: 'Est. Hours', value: Math.max(1, Math.ceil(effort / 10)), tone: 'neutral' },
    ],
    ['Tackle core bootstrap + DB async calls first, then UI dialogs.'],
    undefined,
    Math.max(10, 100 - effort)
  );
}

const SAMPLE_CALLBACK_LUA = `QBCore.Functions.CreateCallback('shop:getItems', function(source, cb, shopId)
    cb(Config.Shops[shopId])
end)

ESX.RegisterServerCallback('garage:getCars', function(source, cb)
    cb(cars)
end)`;

function runCallbackApiModernizer(input: string) {
  let out = input
    .replace(/QBCore\.Functions\.CreateCallback\s*\(\s*(['"][^'"]+['"])\s*,\s*function\s*\(\s*source\s*,\s*cb\s*(?:,\s*([^)]*))?\)/g, 'lib.callback.register($1, function(source$2)')
    .replace(/ESX\.RegisterServerCallback\s*\(\s*(['"][^'"]+['"])\s*,\s*function\s*\(\s*source\s*,\s*cb\s*(?:,\s*([^)]*))?\)/g, 'lib.callback.register($1, function(source$2)')
    .replace(/\bcb\s*\(([^)]+)\)/g, 'return $1');
  const count = (input.match(/CreateCallback|RegisterServerCallback/g) || []).length;

  return buildResult(
    `Modernized ${count} legacy callback handler(s) to ox_lib \`lib.callback.register\`.`,
    count > 0
      ? [{ id: 'CB-OK', severity: 'pass', title: `Rewrote ${count} callback(s)`, message: 'Replaced callback `cb(...)` with direct `return` values.' }]
      : [{ id: 'CB-NONE', severity: 'info', title: 'No legacy callbacks detected', message: 'Paste `CreateCallback` or `RegisterServerCallback` blocks.' }],
    [{ label: 'Callbacks Modernized', value: count, tone: count > 0 ? 'good' : 'neutral' }],
    ['Verify client callers switch to `lib.callback.await(\'name\', false, ...)`.'],
    { label: 'Modernized ox_lib Callbacks', filename: 'ox_callbacks.lua', output: out }
  );
}

const SAMPLE_STANDALONE_LUA = `local QBCore = exports['qb-core']:GetCoreObject()
function CalculateDistance(a, b) return #(a - b) end
function FormatCurrency(n) return '$' .. tostring(n) end
function RewardPlayer(src, amt)
    local p = QBCore.Functions.GetPlayer(src)
    p.Functions.AddMoney('cash', amt)
end`;

function runStandaloneExtractorAdvisor(input: string) {
  const lines = splitLines(input);
  const fns = Array.from(input.matchAll(/function\s+([A-Za-z0-9_]+)\s*\(/g)).map((m) => m[1]);
  const coupled = lines.filter((l) => /QBCore|ESX|exports\['(?:qb|esx)/i.test(l)).length;
  const purity = Math.max(0, Math.round(100 - (coupled / Math.max(1, lines.length)) * 180));

  return buildResult(
    `Standalone extraction score: ${purity}% (${fns.length} function(s), ${coupled} framework-coupled line(s)).`,
    [
      {
        id: 'EXT-SCORE',
        severity: purity >= 75 ? 'pass' : purity >= 45 ? 'medium' : 'high',
        title: `${fns.length} function(s) inspected; ${coupled} coupled line(s)`,
        message: 'Pure helper functions (math, formatting, validation) can be extracted into a shared framework-agnostic module immediately.',
        fix: 'Isolate player money/item calls behind a small `Bridge.AddMoney(src, amt)` adapter file.',
      },
    ],
    [
      { label: 'Standalone Purity', value: `${purity}%`, tone: purity >= 75 ? 'good' : 'warn' },
      { label: 'Coupled Lines', value: coupled, tone: coupled > 2 ? 'warn' : 'good' },
      { label: 'Functions Found', value: fns.length, tone: 'neutral' },
    ],
    ['Wrap framework-specific calls in a single `bridge/` adapter folder so core logic remains 100% standalone.'],
    undefined,
    purity
  );
}

export const FRAMEWORK_MIGRATION_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-071', slug: 'qbcore-qbox-esx-migrator', categoryId: 'framework-migration', inputLabel: 'QBCore Lua Source', inputLabelAr: 'كود QBCore Lua', inputPlaceholder: 'Paste QBCore code to convert to Qbox...', sampleInput: SAMPLE_FRAMEWORK_MIG, run: runQbcQboxEsxMigrator },
  { productId: 'SQD-072', slug: 'esx-legacy-to-qbox-map', categoryId: 'framework-migration', inputLabel: 'ESX Legacy Lua Source', inputLabelAr: 'كود ESX Legacy Lua', inputPlaceholder: 'Paste ESX xPlayer code...', sampleInput: SAMPLE_ESX_TO_QBOX, run: runEsxLegacyToQboxMap },
  { productId: 'SQD-073', slug: 'qb-menu-to-ox-context-tool', categoryId: 'framework-migration', inputLabel: 'qb-menu Lua Block', inputLabelAr: 'كود قائمة qb-menu', inputPlaceholder: 'Paste exports["qb-menu"]:openMenu({...})', sampleInput: SAMPLE_QB_MENU, run: runQbMenuToOxContext },
  { productId: 'SQD-074', slug: 'qb-input-to-ox-dialog-tool', categoryId: 'framework-migration', inputLabel: 'qb-input Lua Block', inputLabelAr: 'كود نافذة qb-input', inputPlaceholder: 'Paste exports["qb-input"]:ShowInput({...})', sampleInput: SAMPLE_QB_INPUT, run: runQbInputToOxDialog },
  { productId: 'SQD-075', slug: 'items-lua-schema-converter', categoryId: 'framework-migration', inputLabel: 'QBCore items.lua Snippet', inputLabelAr: 'مقطع items.lua', inputPlaceholder: 'Paste item definitions...', sampleInput: SAMPLE_ITEMS_LUA, run: runItemsLuaSchemaConverter },
  { productId: 'SQD-076', slug: 'vehicles-catalog-converter', categoryId: 'framework-migration', inputLabel: 'Vehicle Catalog Lua', inputLabelAr: 'كتالوج المركبات Lua', inputPlaceholder: 'Paste vehicle rows...', sampleInput: SAMPLE_VEHICLES_LUA, run: runVehiclesCatalogConverter },
  { productId: 'SQD-077', slug: 'jobs-gangs-schema-porter', categoryId: 'framework-migration', inputLabel: 'Jobs / Gangs Lua Table', inputLabelAr: 'جدول الوظائف والعصابات', inputPlaceholder: 'Paste QBCore job definition...', sampleInput: SAMPLE_JOBS_LUA, run: runJobsGangsSchemaPorter },
  { productId: 'SQD-078', slug: 'migration-risk-estimator', categoryId: 'framework-migration', inputLabel: 'Resource Lua Snapshot', inputLabelAr: 'لقطة كود المورد', inputPlaceholder: 'Paste resource Lua code to estimate effort...', sampleInput: SAMPLE_MIG_RISK_LUA, run: runMigrationRiskEstimator },
  { productId: 'SQD-079', slug: 'callback-api-modernizer', categoryId: 'framework-migration', inputLabel: 'Legacy Callback Lua', inputLabelAr: 'كود Callbacks القديم', inputPlaceholder: 'Paste CreateCallback / RegisterServerCallback...', sampleInput: SAMPLE_CALLBACK_LUA, run: runCallbackApiModernizer },
  { productId: 'SQD-080', slug: 'standalone-extractor-advisor', categoryId: 'framework-migration', inputLabel: 'Framework-Coupled Lua', inputLabelAr: 'كود مرتبط بإطار العمل', inputPlaceholder: 'Paste Lua code to measure standalone purity...', sampleInput: SAMPLE_STANDALONE_LUA, run: runStandaloneExtractorAdvisor },
];
