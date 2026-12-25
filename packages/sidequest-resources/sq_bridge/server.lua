-- sq_bridge server.lua (MIT License - Free & Open Source)
-- Read-only FXServer bridge for SIDEQUEST NETWORK.
-- Security guarantees:
--   1. ZERO secrets, ZERO API keys, ZERO license checks, ZERO Whop dependency.
--   2. ZERO remote command execution and ZERO remote code loading (load/loadstring never used).
--   3. strictly read-only metadata, basic health, server identity, and ACE-guarded diagnostics.

local RESOURCE_NAME = GetCurrentResourceName()
local BRIDGE_VERSION = '1.0.0'
local startedAtUnix = os.time()
local lastSnapshot = nil

local function collectResourceMetadata()
    local list = {}
    if not Config.IncludeResourceMetadata then
        return list
    end
    local count = GetNumResources()
    for i = 0, count - 1 do
        local name = GetResourceByFindIndex(i)
        if name then
            local state = GetResourceState(name)
            local version = GetResourceMetadata(name, 'version', 0) or 'unknown'
            local author = GetResourceMetadata(name, 'author', 0) or 'unknown'
            list[#list + 1] = {
                name = name,
                state = state,
                version = version,
                author = author,
            }
        end
    end
    return list
end

local function buildHealthSnapshot()
    local resources = collectResourceMetadata()
    local startedCount = 0
    for i = 1, #resources do
        if resources[i].state == 'started' then
            startedCount = startedCount + 1
        end
    end

    local uptimeSeconds = math.max(0, os.time() - startedAtUnix)
    local snapshot = {
        bridge = RESOURCE_NAME,
        version = BRIDGE_VERSION,
        license = 'MIT',
        remoteCommandsEnabled = false,
        remoteCodeLoadingEnabled = false,
        timestampUtc = os.date('!%Y-%m-%dT%H:%M:%SZ'),
        identity = {
            serverLabel = Config.ServerLabel,
            hostname = GetConvar('sv_hostname', 'Unnamed FiveM Server'),
            maxClients = GetConvarInt('sv_maxclients', 32),
            gameBuild = GetConvar('sv_enforceGameBuild', 'default'),
        },
        health = {
            uptimeSeconds = uptimeSeconds,
            playerCount = #GetPlayers(),
            resourcesTotal = #resources,
            resourcesStarted = startedCount,
        },
        resources = resources,
    }

    lastSnapshot = snapshot
    return snapshot
end

CreateThread(function()
    local interval = math.max(30000, tonumber(Config.HeartbeatIntervalMs) or 60000)
    buildHealthSnapshot()
    while true do
        Wait(interval)
        local snap = buildHealthSnapshot()
        if Config.LogHeartbeats then
            print(('[%s] Heartbeat players=%d resources_started=%d/%d uptime=%ds'):format(
                RESOURCE_NAME,
                snap.health.playerCount,
                snap.health.resourcesStarted,
                snap.health.resourcesTotal,
                snap.health.uptimeSeconds
            ))
        end
    end
end)

-- Strictly read-only console / ACE-guarded diagnostic command
RegisterCommand(Config.CommandName, function(src)
    if src > 0 and not IsPlayerAceAllowed(src, Config.AcePermission) then
        return
    end
    local snap = buildHealthSnapshot()
    print(('[%s] v%s (MIT) | Label=%s | Players=%d/%d | Resources=%d/%d | Uptime=%ds | RemoteExec=DISABLED'):format(
        RESOURCE_NAME,
        BRIDGE_VERSION,
        snap.identity.serverLabel,
        snap.health.playerCount,
        snap.identity.maxClients,
        snap.health.resourcesStarted,
        snap.health.resourcesTotal,
        snap.health.uptimeSeconds
    ))
end, true)

-- Read-only exports for other resources on the same FXServer
exports('GetBridgeSnapshot', function()
    if lastSnapshot == nil then
        return buildHealthSnapshot()
    end
    return lastSnapshot
end)

exports('GetBridgeHealth', function()
    local snap = buildHealthSnapshot()
    return snap.health
end)

exports('GetBridgeIdentity', function()
    local snap = buildHealthSnapshot()
    return snap.identity
end)
