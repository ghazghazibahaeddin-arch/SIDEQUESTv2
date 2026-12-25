import {
  buildResult,
  uniqueStrings,
  type ToolFinding,
  type ToolRunnerSpec,
} from './types.ts';

const SAMPLE_COMPAT = `local QBCore = exports['qb-core']:GetCoreObject()
local ESX = nil
TriggerEvent('esx:getSharedObject', function(obj) ESX = obj end)

RegisterNetEvent('my_shop:server:buy', function(item)
    local src = source
    local Player = QBCore.Functions.GetPlayer(src)
    exports['qb-inventory']:AddItem(src, item, 1)
    exports['qb-target']:AddBoxZone('shop_1', vec3(0,0,0), 1.0, 1.0, {})
    local fuel = exports['LegacyFuel']:GetFuel(veh)
    TriggerClientEvent('QBCore:Notify', src, 'Bought!')
    lib.notify(src, { title = 'Done' })
    exports['pma-voice']:setRadioChannel(1)
    local ped = GetPlayerPed(src)
    local players = GetPlayers()
end)`;

function runMultiFrameworkMatrix(input: string) {
  const detectors = [
    { name: 'QBCore', re: /qb-core|QBCore|qb-inventory|qb-target/gi },
    { name: 'Qbox', re: /qbx_core|exports\.qbx_/gi },
    { name: 'ESX', re: /es_extended|esx:getSharedObject|xPlayer|ESX\./gi },
    { name: 'ox_lib', re: /\blib\.(notify|callback|registerContext|inputDialog|progressBar)\b|@ox_lib\/init\.lua/gi },
    { name: 'ox_inventory', re: /ox_inventory/gi },
    { name: 'ox_target', re: /ox_target/gi },
  ];
  const counts = detectors.map((d) => ({ name: d.name, hits: (input.match(d.re) || []).length }));
  const detected = counts.filter((c) => c.hits > 0).map((c) => c.name);
  const findings: ToolFinding[] = [];
  if (detected.includes('QBCore') && detected.includes('ESX')) {
    findings.push({ id: 'CMP-MIX', severity: 'high', rule: 'mixed-frameworks', title: 'Direct QBCore & ESX coupling detected', message: 'Mixing direct framework calls without a bridge adapter makes deployment fragile.', fix: 'Isolate framework calls behind a single bridge/adapter module.' });
  }
  if (/esx:getSharedObject/i.test(input)) {
    findings.push({ id: 'CMP-OLD-ESX', severity: 'high', rule: 'deprecated-esx-init', title: 'Deprecated esx:getSharedObject event', message: 'ESX Legacy uses exports["es_extended"]:getSharedObject().', fix: 'Replace TriggerEvent with the official ESX export.' });
  }
  if (!findings.length) findings.push({ id: 'CMP-PASS', severity: 'pass', title: 'Clean framework footprint', message: `Detected: ${detected.join(', ') || 'Standalone'}.` });

  return buildResult(
    `Compatibility matrix detected ${detected.length} ecosystems: ${detected.join(', ') || 'Standalone'}.`,
    findings,
    counts.map((c) => ({ label: c.name, value: c.hits, tone: c.hits > 0 ? 'good' : 'neutral' })),
    ['Expose QBCore/Qbox/ESX differences through a unified bridge module.']
  );
}

function runOxLibReadiness(input: string) {
  const findings: ToolFinding[] = [];
  const hasInit = /@ox_lib\/init\.lua/.test(input);
  const usesLib = /\blib\.[a-zA-Z_]+/.test(input);
  const hasLua54 = /lua54\s+['"]yes['"]/.test(input);
  const opportunities = [
    { re: /qb-menu|ESX\.UI\.Menu/i, suggestion: 'lib.registerContext / lib.showContext' },
    { re: /qb-input/i, suggestion: 'lib.inputDialog' },
    { re: /QBCore\.Functions\.CreateCallback|ESX\.RegisterServerCallback/i, suggestion: 'lib.callback.register' },
    { re: /progressbar/i, suggestion: 'lib.progressBar / lib.progressCircle' },
  ].filter((o) => o.re.test(input));

  if (usesLib && !hasInit) findings.push({ id: 'OX-INIT', severity: 'critical', rule: 'missing-ox-init', title: 'Missing @ox_lib/init.lua in shared_scripts', message: 'Code calls lib.* but manifest does not load ox_lib init.', fix: "Add '@ox_lib/init.lua' to shared_scripts and 'ox_lib' to dependencies." });
  if (usesLib && !hasLua54) findings.push({ id: 'OX-LUA54', severity: 'high', rule: 'ox-requires-lua54', title: 'ox_lib requires lua54 yes', message: 'Add lua54 "yes" in fxmanifest.lua.', fix: "Add lua54 'yes'." });
  for (const o of opportunities) findings.push({ id: `OX-OPP-${o.suggestion}`, severity: 'info', rule: 'ox-upgrade', title: `Can adopt ${o.suggestion}`, message: `Detected legacy UI/callback pattern replaceable with ${o.suggestion}.` });
  if (!findings.length) findings.push({ id: 'OX-PASS', severity: 'pass', title: 'ox_lib ready', message: 'Zero blocking ox_lib readiness issues found.' });

  return buildResult(
    `ox_lib readiness: init=${hasInit ? 'yes' : 'no'}, ${opportunities.length} modernization opportunities.`,
    findings,
    [
      { label: '@ox_lib/init.lua', value: hasInit ? 'present' : 'missing', tone: hasInit ? 'good' : 'warn' },
      { label: 'lua54', value: hasLua54 ? 'yes' : 'no', tone: hasLua54 ? 'good' : 'warn' },
      { label: 'lib.* Calls', value: (input.match(/\blib\.[a-zA-Z_]+/g) || []).length },
      { label: 'Upgrade Opps', value: opportunities.length },
    ]
  );
}

function runTargetAdapterAudit(input: string) {
  const ox = (input.match(/ox_target/gi) || []).length;
  const qb = (input.match(/qb-target/gi) || []).length;
  const q = (input.match(/qtarget/gi) || []).length;
  const findings: ToolFinding[] = [];
  if (q > 0) findings.push({ id: 'TGT-QT', severity: 'medium', rule: 'deprecated-qtarget', title: `Deprecated qtarget references (${q})`, message: 'qtarget is unmaintained; migrate to ox_target.', fix: 'Use ox_target exports or an adapter.' });
  if (ox > 0 && qb > 0) findings.push({ id: 'TGT-DUAL', severity: 'low', rule: 'dual-target', title: 'Both ox_target and qb-target referenced', message: 'Verify runtime selection uses GetResourceState so only one executes.' });
  if (!ox && !qb && !q) findings.push({ id: 'TGT-NONE', severity: 'info', title: 'No target system calls detected', message: 'Paste code using ox_target, qb-target, or qtarget.' });
  else if (!findings.length) findings.push({ id: 'TGT-PASS', severity: 'pass', title: 'Single consistent target integration', message: `ox_target=${ox}, qb-target=${qb}.` });

  return buildResult(
    `Target systems detected: ox_target (${ox}), qb-target (${qb}), qtarget (${q}).`,
    findings,
    [
      { label: 'ox_target', value: ox },
      { label: 'qb-target', value: qb },
      { label: 'qtarget', value: q, tone: q > 0 ? 'warn' : 'good' },
    ]
  );
}

function runInventoryCompatChecker(input: string) {
  const providers = [
    { name: 'ox_inventory', hits: (input.match(/ox_inventory/gi) || []).length },
    { name: 'qb-inventory', hits: (input.match(/qb-inventory|Player\.Functions\.(Add|Remove)Item/gi) || []).length },
    { name: 'qs-inventory', hits: (input.match(/qs-inventory/gi) || []).length },
    { name: 'core_inventory', hits: (input.match(/core_inventory/gi) || []).length },
  ];
  const active = providers.filter((p) => p.hits > 0);
  const findings: ToolFinding[] = [];
  if (active.length > 1) findings.push({ id: 'INV-MULTI', severity: 'medium', rule: 'multi-inventory', title: 'Multiple inventory APIs detected', message: `Found ${active.map((a) => a.name).join(', ')}. Ensure guarded adapter dispatch.` });
  if (/Player\.Functions\.AddItem\s*\(/i.test(input) && !/TriggerClientEvent\(['"]inventory:client:ItemBox|ox_inventory/i.test(input)) {
    findings.push({ id: 'INV-UX', severity: 'low', rule: 'missing-item-feedback', title: 'AddItem without visible UI feedback', message: 'Consider notifying the player when inventory items change.' });
  }
  if (!findings.length) findings.push({ id: 'INV-PASS', severity: 'pass', title: 'Inventory usage looks clean', message: `Detected: ${active.map((a) => a.name).join(', ') || 'none'}.` });

  return buildResult(
    `Inventory audit across 4 APIs: ${active.map((a) => `${a.name} (${a.hits})`).join(', ') || 'none detected'}.`,
    findings,
    providers.map((p) => ({ label: p.name, value: p.hits, tone: p.hits > 0 ? 'good' : 'neutral' }))
  );
}

function runGamebuildNativeChecker(input: string) {
  const newerNatives: Array<{ native: string; minBuild: number }> = [
    { native: 'SetPedConfigFlag', minBuild: 1604 },
    { native: 'SetVehicleHandlingFloat', minBuild: 1604 },
    { native: 'GetEntityArchetypeName', minBuild: 2372 },
    { native: 'SetWeaponDamageModifier', minBuild: 2060 },
    { native: 'GetPlayerTargetEntity', minBuild: 1604 },
    { native: 'SetMapZoomDataLevel', minBuild: 2189 },
    { native: 'TaskGoStraightToCoordRelativeToEntity', minBuild: 2545 },
    { native: 'SetVehicleXenonLightsCustomColor', minBuild: 2699 },
    { native: 'NetworkGetEntityFromNetworkId', minBuild: 1604 },
  ];
  let requiredBuild = 1604;
  const findings: ToolFinding[] = [];
  for (const n of newerNatives) {
    if (input.includes(n.native)) {
      if (n.minBuild > requiredBuild) requiredBuild = n.minBuild;
      findings.push({ id: `GB-${n.native}`, severity: n.minBuild >= 2545 ? 'medium' : 'info', rule: 'gamebuild-native', title: `${n.native} (build ${n.minBuild}+)`, message: `Verify sv_enforceGameBuild is >= ${n.minBuild} before calling this native.` });
    }
  }
  if (!findings.length) findings.push({ id: 'GB-PASS', severity: 'pass', title: 'Standard gamebuild natives', message: 'Compatible with base gamebuild 1604+.' });

  return buildResult(
    `Estimated minimum recommended FiveM gamebuild: ${requiredBuild}.`,
    findings,
    [
      { label: 'Min Gamebuild', value: requiredBuild, tone: requiredBuild >= 2545 ? 'warn' : 'good' },
      { label: 'Natives Matched', value: findings.filter((f) => f.rule === 'gamebuild-native').length },
    ],
    [`Add "sv_enforceGameBuild ${requiredBuild}" to server.cfg if using higher-build assets or natives.`]
  );
}

function runOneSyncInfinityReadiness(input: string) {
  const findings: ToolFinding[] = [];
  const patterns: Array<{ re: RegExp; sev: 'high' | 'medium'; title: string; fix: string }> = [
    { re: /\bGetActivePlayers\s*\(/g, sev: 'medium', title: 'GetActivePlayers() only returns streamed-in clients', fix: 'Use server-side GetPlayers() for full server player lists under OneSync Infinity.' },
    { re: /\bfor\s+\w+\s*=\s*0\s*,\s*(?:31|63|127|255)\b/g, sev: 'high', title: 'Hardcoded player slot loop limit', fix: 'Iterate over GetPlayers() instead of fixed numeric slot indices.' },
    { re: /\bGetGamePool\s*\(/g, sev: 'medium', title: 'GetGamePool() only covers local scope', fix: 'Avoid assuming global visibility on clients in OneSync Infinity.' },
    { re: /\bTriggerClientEvent\s*\([^,]+,\s*-1\b/g, sev: 'high', title: 'Global broadcast TriggerClientEvent(..., -1)', fix: 'Scope broadcasts to nearby players or active participants to save OneSync bandwidth.' },
  ];
  for (const p of patterns) {
    if (p.re.test(input)) findings.push({ id: `OS-${p.title.slice(0, 10)}`, severity: p.sev, rule: 'onesync-infinity', title: p.title, message: 'OneSync Infinity scopes client entities by routing bucket & distance.', fix: p.fix });
  }
  if (!findings.length) findings.push({ id: 'OS-PASS', severity: 'pass', title: 'OneSync Infinity friendly', message: 'No slot-loop, global broadcast, or local-only player-pool traps found.' });

  return buildResult(
    `OneSync Infinity audit completed with ${findings.filter((f) => f.severity !== 'pass').length} findings.`,
    findings,
    [
      { label: 'Issues Found', value: findings.filter((f) => f.severity !== 'pass').length, tone: findings.some((f) => f.severity === 'high') ? 'bad' : 'good' },
      { label: 'Broadcast -1', value: (input.match(/TriggerClientEvent\s*\([^,]+,\s*-1\b/g) || []).length },
    ]
  );
}

function runBridgeAbstractionScorer(input: string) {
  const directCoupling = (input.match(/exports\s*\[['"](?:qb-core|es_extended|qbx_core|qb-inventory|ox_inventory)['"]\]/g) || []).length;
  const bridgeCalls = (input.match(/\b(Bridge|Framework|sq_bridge)\.[A-Za-z_]+/g) || []).length;
  const total = directCoupling + bridgeCalls;
  const ratio = total > 0 ? Math.round((bridgeCalls / total) * 100) : 100;
  const findings: ToolFinding[] = [];
  if (directCoupling > 0) findings.push({ id: 'BRG-COUPLED', severity: ratio < 50 ? 'high' : 'medium', rule: 'direct-coupling', title: `${directCoupling} direct framework export calls`, message: `Only ${ratio}% of framework calls go through a bridge abstraction.`, fix: 'Move direct exports into bridge/server.lua and bridge/client.lua.' });
  else findings.push({ id: 'BRG-PASS', severity: 'pass', title: 'Fully abstracted or standalone', message: 'Zero direct framework export coupling detected.' });

  return buildResult(
    `Bridge isolation score: ${ratio}% (${bridgeCalls} bridged vs ${directCoupling} direct calls).`,
    findings,
    [
      { label: 'Isolation Score', value: `${ratio}%`, tone: ratio >= 80 ? 'good' : ratio >= 50 ? 'warn' : 'bad' },
      { label: 'Bridge Calls', value: bridgeCalls },
      { label: 'Direct Exports', value: directCoupling, tone: directCoupling > 0 ? 'warn' : 'good' },
    ],
    ['Use open-source sq_bridge to decouple gameplay scripts from a single framework.'],
    undefined,
    ratio
  );
}

function runVoiceRadioCompat(input: string) {
  const systems = ['pma-voice', 'saltychat', 'mumble-voip', 'tokovoip_script'].map((s) => ({ s, hits: (input.match(new RegExp(s, 'gi')) || []).length }));
  const findings: ToolFinding[] = [];
  if (systems.find((x) => x.s === 'tokovoip_script' && x.hits > 0)) findings.push({ id: 'VOX-TOKO', severity: 'high', rule: 'legacy-tokovoip', title: 'Deprecated tokovoip_script detected', message: 'TokoVOIP is discontinued; migrate to pma-voice.' });
  if (systems.find((x) => x.s === 'mumble-voip' && x.hits > 0)) findings.push({ id: 'VOX-MUMBLE', severity: 'medium', rule: 'legacy-mumble', title: 'Legacy mumble-voip detected', message: 'pma-voice is the maintained successor to mumble-voip.' });
  if (!findings.length) findings.push({ id: 'VOX-PASS', severity: 'pass', title: 'Voice integration healthy', message: 'Compatible with modern pma-voice servers.' });

  return buildResult(
    `Voice/Radio check: ${systems.filter((x) => x.hits > 0).map((x) => `${x.s} (${x.hits})`).join(', ') || 'none detected'}.`,
    findings,
    systems.map((x) => ({ label: x.s, value: x.hits, tone: (x.s === 'tokovoip_script' && x.hits > 0) ? 'bad' : 'neutral' }))
  );
}

function runFuelKeysAudit(input: string) {
  const fuel = uniqueStrings([...input.matchAll(/LegacyFuel|ox_fuel|cdn-fuel|ps-fuel|lj-fuel/gi)].map((m) => m[0]));
  const keys = uniqueStrings([...input.matchAll(/qb-vehiclekeys|wasabi_carlock|cd_garage|ox_keys/gi)].map((m) => m[0]));
  const findings: ToolFinding[] = [];
  if (fuel.length > 1) findings.push({ id: 'FK-MULTI-FUEL', severity: 'medium', rule: 'multi-fuel', title: `Multiple fuel hooks: ${fuel.join(', ')}`, message: 'Ensure fallback checks use GetResourceState().' });
  if (keys.length > 1) findings.push({ id: 'FK-MULTI-KEYS', severity: 'medium', rule: 'multi-keys', title: `Multiple vehicle key hooks: ${keys.join(', ')}`, message: 'Avoid granting duplicate keys or throwing missing-export errors.' });
  if (!findings.length) findings.push({ id: 'FK-PASS', severity: 'pass', title: 'Fuel & keys hooks look consistent', message: `Fuel: ${fuel.join(', ') || 'none'}, Keys: ${keys.join(', ') || 'none'}.` });

  return buildResult(
    `Detected ${fuel.length} fuel integration(s) and ${keys.length} vehicle-key integration(s).`,
    findings,
    [
      { label: 'Fuel Systems', value: fuel.join(', ') || 'none' },
      { label: 'Key Systems', value: keys.join(', ') || 'none' },
    ]
  );
}

function runEnhancedVsLegacy(input: string) {
  const checks = [
    { label: "fx_version 'cerulean'", ok: /fx_version\s+['"]cerulean['"]/i.test(input) },
    { label: "lua54 'yes'", ok: /lua54\s+['"]yes['"]/i.test(input) },
    { label: 'No __resource.lua / resource_manifest_version', ok: !/resource_manifest_version/i.test(input) },
    { label: 'No MySQL.Async legacy calls', ok: !/MySQL\.Async\./.test(input) },
    { label: 'No Citizen.Wait / Citizen.CreateThread legacy aliases', ok: !/Citizen\.(Wait|CreateThread)/.test(input) },
    { label: 'No deprecated esx:getSharedObject', ok: !/esx:getSharedObject/i.test(input) },
  ];
  const passed = checks.filter((c) => c.ok).length;
  const pct = Math.round((passed / checks.length) * 100);
  const findings: ToolFinding[] = checks
    .filter((c) => !c.ok)
    .map((c, i) => ({ id: `EL-${i}`, severity: 'medium', rule: 'enhanced-readiness', title: `Missing: ${c.label}`, message: 'Update to modern Enhanced FXServer standards.' }));
  if (!findings.length) findings.push({ id: 'EL-PASS', severity: 'pass', title: '100% Enhanced readiness checklist passed', message: 'All modern FXServer compatibility checks satisfied.' });

  return buildResult(
    `Legacy vs Enhanced readiness: ${passed}/${checks.length} checks passed (${pct}%).`,
    findings,
    [
      { label: 'Passed Checks', value: `${passed}/${checks.length}`, tone: pct === 100 ? 'good' : pct >= 66 ? 'warn' : 'bad' },
      { label: 'Readiness Score', value: `${pct}%` },
    ],
    ['Complete any remaining items before targeting FiveM Enhanced server builds.'],
    undefined,
    pct
  );
}

export const FRAMEWORK_COMPAT_RUNNERS: ToolRunnerSpec[] = [
  { productId: 'SQD-021', slug: 'multi-framework-compat-matrix', categoryId: 'framework-compat', inputLabel: 'Resource Lua / Manifest Snippet', inputLabelAr: 'كود المورد لفحص توافق الأطر', inputPlaceholder: 'Paste Lua code referencing QBCore/Qbox/ESX/ox...', sampleInput: SAMPLE_COMPAT, run: (input) => runMultiFrameworkMatrix(input) },
  { productId: 'SQD-022', slug: 'ox-lib-readiness-checker', categoryId: 'framework-compat', inputLabel: 'Manifest + Lua Code', inputLabelAr: 'ملف fxmanifest وكود Lua', inputPlaceholder: 'Paste manifest and Lua code...', sampleInput: SAMPLE_COMPAT, run: (input) => runOxLibReadiness(input) },
  { productId: 'SQD-023', slug: 'target-system-adapter-audit', categoryId: 'framework-compat', inputLabel: 'Lua Code with Target Exports', inputLabelAr: 'كود Lua مع استدعاءات Target', inputPlaceholder: "exports['ox_target']:addBoxZone(...)", sampleInput: SAMPLE_COMPAT, run: (input) => runTargetAdapterAudit(input) },
  { productId: 'SQD-024', slug: 'inventory-api-compat-checker', categoryId: 'framework-compat', inputLabel: 'Lua Code with Inventory Calls', inputLabelAr: 'كود Lua مع استدعاءات المخزون', inputPlaceholder: "exports['qb-inventory']:AddItem(...)", sampleInput: SAMPLE_COMPAT, run: (input) => runInventoryCompatChecker(input) },
  { productId: 'SQD-025', slug: 'gamebuild-native-checker', categoryId: 'framework-compat', inputLabel: 'Lua Code Calling FiveM Natives', inputLabelAr: 'كود Lua يحتوي استدعاءات Natives', inputPlaceholder: 'SetVehicleXenonLightsCustomColor(...)', sampleInput: `SetVehicleXenonLightsCustomColor(veh, 255, 0, 128)\nGetEntityArchetypeName(ent)\nNetworkGetEntityFromNetworkId(netId)`, run: (input) => runGamebuildNativeChecker(input) },
  { productId: 'SQD-026', slug: 'onesync-infinity-readiness', categoryId: 'framework-compat', inputLabel: 'Client / Server Lua Code', inputLabelAr: 'كود Lua لفحص OneSync Infinity', inputPlaceholder: 'Paste code with loops, GetActivePlayers, TriggerClientEvent...', sampleInput: `for i = 0, 63 do\n    local p = GetActivePlayers()\nend\nTriggerClientEvent('news:broadcast', -1, 'hello')`, run: (input) => runOneSyncInfinityReadiness(input) },
  { productId: 'SQD-027', slug: 'bridge-abstraction-scorer', categoryId: 'framework-compat', inputLabel: 'Resource Lua Code', inputLabelAr: 'كود المورد لقياس العزل عن الإطار', inputPlaceholder: 'Paste Lua code...', sampleInput: SAMPLE_COMPAT, run: (input) => runBridgeAbstractionScorer(input) },
  { productId: 'SQD-028', slug: 'voice-radio-compat-check', categoryId: 'framework-compat', inputLabel: 'Voice / Radio Lua Code', inputLabelAr: 'كود الصوت والراديو', inputPlaceholder: "exports['pma-voice']:setRadioChannel(1)", sampleInput: SAMPLE_COMPAT, run: (input) => runVoiceRadioCompat(input) },
  { productId: 'SQD-029', slug: 'fuel-keys-compat-audit', categoryId: 'framework-compat', inputLabel: 'Vehicle Fuel / Keys Lua Code', inputLabelAr: 'كود الوقود ومفاتيح المركبات', inputPlaceholder: "exports['LegacyFuel']:GetFuel(veh)", sampleInput: `${SAMPLE_COMPAT}\nexports['ox_fuel']:SetFuel(veh, 100)\nTriggerEvent('qb-vehiclekeys:client:AddKeys', plate)`, run: (input) => runFuelKeysAudit(input) },
  { productId: 'SQD-030', slug: 'enhanced-vs-legacy-readiness', categoryId: 'framework-compat', inputLabel: 'Manifest + Lua Code', inputLabelAr: 'ملف fxmanifest وكود Lua', inputPlaceholder: 'Paste manifest and Lua snippet...', sampleInput: SAMPLE_COMPAT, run: (input) => runEnhancedVsLegacy(input) },
];
