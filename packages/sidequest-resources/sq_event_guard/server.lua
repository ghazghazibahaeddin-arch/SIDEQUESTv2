-- sq_event_guard server.lua
-- Defensive server-authoritative middleware for event validation and rate limiting.

local lastCalls = {}
local violationCounts = {}
local violationHistory = {}

local function isValidPlayerSource(src)
    if type(src) ~= 'number' then
        return false
    end
    local intSrc = math.floor(src)
    if intSrc <= 0 then
        return false
    end
    return GetPlayerName(intSrc) ~= nil
end

local function recordViolation(src, eventName, reason)
    local key = tostring(src)
    violationCounts[key] = (violationCounts[key] or 0) + 1

    local entry = {
        at = os.date('!%Y-%m-%dT%H:%M:%SZ'),
        source = src,
        player = isValidPlayerSource(src) and GetPlayerName(src) or 'unknown',
        eventName = tostring(eventName or 'unknown'),
        reason = tostring(reason or 'policy_violation'),
        count = violationCounts[key],
    }

    violationHistory[#violationHistory + 1] = entry
    if #violationHistory > Config.MaxViolationHistory then
        table.remove(violationHistory, 1)
    end

    print(('^3[sq_event_guard] Violation #%d src=%s event=%s reason=%s^7'):format(
        entry.count,
        tostring(src),
        entry.eventName,
        entry.reason
    ))

    local webhookUrl = GetConvar(Config.WebhookConvarName, '')
    if webhookUrl ~= '' then
        PerformHttpRequest(webhookUrl, function() end, 'POST', json.encode({
            content = ('[sq_event_guard] src=%s event=%s reason=%s count=%d'):format(
                tostring(src), entry.eventName, entry.reason, entry.count
            ),
        }), { ['Content-Type'] = 'application/json' })
    end

    if Config.ActionOnThreshold == 'drop' and entry.count >= Config.ViolationThreshold and isValidPlayerSource(src) then
        DropPlayer(src, 'Event rate limit threshold exceeded.')
    end

    return entry
end

local function checkCooldown(src, eventName, cooldownMs)
    if not isValidPlayerSource(src) then
        recordViolation(src, eventName, 'invalid_source')
        return false
    end

    local waitMs = tonumber(cooldownMs) or Config.DefaultCooldownMs
    local now = GetGameTimer()
    local bucketKey = tostring(src)

    if not lastCalls[bucketKey] then
        lastCalls[bucketKey] = {}
    end

    local prev = lastCalls[bucketKey][eventName]
    if prev ~= nil and (now - prev) < waitMs then
        recordViolation(src, eventName, 'cooldown_exceeded')
        return false
    end

    lastCalls[bucketKey][eventName] = now
    return true
end

local function requireAce(src, aceName, eventName)
    if not isValidPlayerSource(src) then
        recordViolation(src, eventName, 'invalid_source')
        return false
    end
    if not IsPlayerAceAllowed(src, aceName) then
        recordViolation(src, eventName, 'missing_ace:' .. tostring(aceName))
        return false
    end
    return true
end

local function validatePositiveInt(value, maxVal)
    local n = tonumber(value)
    if not n or n ~= n or n == math.huge or n == -math.huge or n ~= math.floor(n) or n <= 0 then
        return nil
    end
    if maxVal and n > maxVal then
        return nil
    end
    return math.floor(n)
end

AddEventHandler('playerDropped', function()
    local src = source
    local key = tostring(src)
    lastCalls[key] = nil
    violationCounts[key] = nil
end)

RegisterCommand(Config.CommandName, function(src)
    if src > 0 and not IsPlayerAceAllowed(src, Config.AdminAcePermission) then
        return
    end
    print(('[sq_event_guard] Active violation log entries: %d (policy=%s)'):format(
        #violationHistory,
        Config.ActionOnThreshold
    ))
end, true)

exports('IsValidPlayerSource', isValidPlayerSource)
exports('CheckCooldown', checkCooldown)
exports('RequireAce', requireAce)
exports('ValidatePositiveInt', validatePositiveInt)
exports('RecordViolation', recordViolation)
exports('GetViolationHistory', function()
    return violationHistory
end)
