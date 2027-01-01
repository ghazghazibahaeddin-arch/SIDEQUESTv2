local resourceName = GetCurrentResourceName()
local startTime = os.time()
local playerCooldowns = {}
local isShuttingDown = false

local function trimString(s)
    return (tostring(s or ''):gsub('^%s+', ''):gsub('%s+$', ''))
end

local function getIngestKey()
    local convarKey = trimString(GetConvar('sidequest_ingest_key', ''))
    if convarKey ~= '' then
        return convarKey
    end
    return trimString(ServerConfig and ServerConfig.IngestKey or '')
end

local function getEndpointUrl()
    local convarUrl = trimString(GetConvar('sidequest_endpoint', ''))
    if convarUrl ~= '' then
        return convarUrl
    end
    return trimString(ServerConfig and ServerConfig.IngestEndpoint or '')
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

    local okEncode, encoded = pcall(json.encode, payload)
    if not okEncode or type(encoded) ~= 'string' then
        if cb then cb(400, '{"error":"Failed to encode JSON payload"}') end
        return
    end
    local settled = false

    PerformHttpRequest(endpoint, function(statusCode, responseText, headers)
        if settled then return end
        settled = true

        local retryable = statusCode == 0 or statusCode == 408 or statusCode == 429 or (statusCode >= 500 and statusCode < 600)
        if retryable and attempt < (Config.MaxRetries or 2) and not isShuttingDown then
            local retryAfter = 2000 * (attempt + 1)
            local retryHeader = headers and (headers['Retry-After'] or headers['retry-after'])
            if statusCode == 429 and retryHeader then
                local sec = tonumber(retryHeader)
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
        return list, 0, false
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
    return list, total, (total > 120)
end

local function sendHeartbeat(statusOverride, errorMsg)
    if not hasConfiguredKey() then return end
    local players = GetPlayers()
    local maxClients = GetConvarInt('sv_maxclients', 64)
    local fxVersion = GetConvar('version', '')
    local fw = SidequestAdapters and SidequestAdapters.DetectFramework and SidequestAdapters.DetectFramework() or 'Standalone'
    local installed, totalResources, resourcesTruncated = collectInstalledResources()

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
            reportedResourceCount = #installed,
            totalResourceCount = totalResources,
            truncated = resourcesTruncated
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

    local description = type(payload) == 'table' and trimString(payload.description or '') or ''
    if #description < 10 or #description > 1500 then
        TriggerClientEvent('sidequest:reportResult', src, {
            ok = false,
            error = 'Description must be between 10 and 1500 characters.'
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

    local reportRequestId = (type(payload) == 'table' and type(payload.reportRequestId) == 'string' and payload.reportRequestId ~= '')
        and string.sub(payload.reportRequestId, 1, 80)
        or string.format('sq-%d-%d-%d', src, now, math.random(100000, 999999))

    postWithRetry({
        action = 'report',
        reportRequestId = reportRequestId,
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
            playerCooldowns[src] = nil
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

local function safeResourceState(name)
    local clean = tostring(name or '')
    if clean == '' or #clean > 80 or clean:find('[^%w_%-]') then
        return 'invalid'
    end
    local ok, state = pcall(GetResourceState, clean)
    if not ok then return 'unknown' end
    return tostring(state or 'unknown')
end

local function buildOpsSnapshot()
    local ops = Config and Config.OpsReadiness or {}
    local required = type(ops.RequiredResources) == 'table' and ops.RequiredResources or {}
    local optional = type(ops.OptionalResources) == 'table' and ops.OptionalResources or {}
    local requiredConvars = type(ops.RequiredConvars) == 'table' and ops.RequiredConvars or {}
    local recommendedConvars = type(ops.RecommendedConvars) == 'table' and ops.RecommendedConvars or {}
    local rawMax = tonumber(ops.MaxSnapshotResources) or 120
    local maxChecks = math.max(10, math.min(math.floor(rawMax), 200))
    if rawMax < 10 then
        print(('[SIDEQUEST] WARNING: Config.OpsReadiness.MaxSnapshotResources (%s) is too small; clamping to 10.'):format(tostring(rawMax)))
    end
    local totalExpected = #required + #optional + #requiredConvars + #recommendedConvars
    local checks = {}
    local blockers, warnings = 0, 0
    local skippedCount = 0

    for _, name in ipairs(required) do
        if #checks >= maxChecks then
            skippedCount = skippedCount + 1
        else
            local state = safeResourceState(name)
            local ok = state == 'started'
            checks[#checks + 1] = {
                kind = 'resource',
                name = tostring(name):sub(1, 80),
                required = true,
                state = state,
                passed = ok
            }
            if not ok then blockers = blockers + 1 end
        end
    end

    for _, name in ipairs(optional) do
        if #checks >= maxChecks then
            skippedCount = skippedCount + 1
        else
            local state = safeResourceState(name)
            local ok = state == 'started'
            checks[#checks + 1] = {
                kind = 'resource',
                name = tostring(name):sub(1, 80),
                required = false,
                state = state,
                passed = ok
            }
            if not ok then warnings = warnings + 1 end
        end
    end

    for _, name in ipairs(requiredConvars) do
        if #checks >= (maxChecks + 40) then
            skippedCount = skippedCount + 1
        else
            local key = tostring(name or ''):sub(1, 80)
            local value = key ~= '' and GetConvar(key, '') or ''
            local ok = value ~= nil and tostring(value) ~= ''
            checks[#checks + 1] = {
                kind = 'convar_presence',
                name = key,
                required = true,
                passed = ok
                -- Never transmit convar values.
            }
            if not ok then blockers = blockers + 1 end
        end
    end

    for _, name in ipairs(recommendedConvars) do
        if #checks >= (maxChecks + 40) then
            skippedCount = skippedCount + 1
        else
            local key = tostring(name or ''):sub(1, 80)
            local value = key ~= '' and GetConvar(key, '') or ''
            local ok = value ~= nil and tostring(value) ~= ''
            checks[#checks + 1] = {
                kind = 'convar_presence',
                name = key,
                required = false,
                passed = ok
                -- Never transmit convar values.
            }
            if not ok then warnings = warnings + 1 end
        end
    end

    local truncated = skippedCount > 0 or (#checks < totalExpected)
    local snapshotValid = (totalExpected > 0) and (#checks == totalExpected) and (not truncated)
    local status = 'ready'
    if blockers > 0 then
        status = 'blocked'
    elseif truncated or not snapshotValid then
        status = 'incomplete'
    elseif warnings > 0 then
        status = 'warning'
    end

    local resVersion = GetResourceMetadata(GetCurrentResourceName(), 'version', 0) or 'unknown'
    return {
        status = status,
        blockers = blockers,
        warnings = warnings,
        checks = checks,
        checksExpected = totalExpected,
        checksReceived = #checks,
        skippedCount = skippedCount,
        truncated = truncated,
        snapshotValid = snapshotValid,
        sourceVersion = resVersion,
        resourceVersion = resVersion,
        fxServerVersion = GetConvar('version', ''):sub(1, 80),
        framework = SidequestAdapters and SidequestAdapters.DetectFramework
            and SidequestAdapters.DetectFramework() or 'Standalone',
        playerCount = #GetPlayers(),
        maxPlayers = GetConvarInt('sv_maxclients', 64),
        createdAt = os.time()
    }
end

local readyCommand = (Config.OpsReadiness and type(Config.OpsReadiness.Command) == 'string' and Config.OpsReadiness.Command ~= '')
    and Config.OpsReadiness.Command
    or 'sqready'

RegisterCommand(readyCommand, function(source)
    if source ~= 0 and not IsPlayerAceAllowed(source, 'sidequest.ops') then
        if source > 0 then
            TriggerClientEvent('chat:addMessage', source, {
                args = { 'SIDEQUEST', 'You are not allowed to run readiness checks.' }
            })
        end
        return
    end
    if not Config.OpsReadiness or Config.OpsReadiness.Enabled ~= true then
        print('[SIDEQUEST] Ops Readiness is disabled in config.lua.')
        return
    end
    local snapshot = buildOpsSnapshot()
    local requestId = ('ops-%s-%s-%s'):format(os.time(), math.random(100000, 999999), GetCurrentResourceName())
    postWithRetry({
        action = 'ops_snapshot',
        serverId = getServerId(),
        requestId = requestId,
        snapshot = snapshot
    }, 0, function(statusCode, responseText)
        if statusCode >= 200 and statusCode < 300 then
            print(('[SIDEQUEST] Readiness: %s (%s blockers, %s warnings)'):format(
                snapshot.status, snapshot.blockers, snapshot.warnings
            ))
        else
            print(('[SIDEQUEST] Readiness upload failed (HTTP %s). Snapshot was not confirmed.'):format(statusCode))
        end
    end)
end, false)

CreateThread(function()
    local interval = math.max(15000, Config.HeartbeatIntervalMs or 60000)
    while not isShuttingDown do
        Wait(interval)
        if not isShuttingDown then
            sendHeartbeat('operational', nil)
        end
    end
end)
