-- sq_inventory_audit server.lua
-- Server-only economy & inventory anomaly ledger. No client event can write or erase entries.

local ledger = {}
local anomalies = {}
local seenOpIds = {}
local seenOpQueue = {}

local function getMaxSeenOps()
    local explicit = tonumber(Config.MaxSeenOpIds)
    if explicit and explicit > 0 then
        return math.floor(explicit)
    end
    local base = tonumber(Config.MaxLedgerEntries) or 500
    return math.max(100, math.floor(base * 2))
end

local function rememberOpId(txId)
    seenOpIds[txId] = os.time()
    seenOpQueue[#seenOpQueue + 1] = txId
    local maxSeen = getMaxSeenOps()
    while #seenOpQueue > maxSeen do
        local oldest = table.remove(seenOpQueue, 1)
        if oldest then
            seenOpIds[oldest] = nil
        end
    end
end

local function pushBounded(tbl, item, maxLen)
    tbl[#tbl + 1] = item
    if #tbl > maxLen then
        table.remove(tbl, 1)
    end
end

local function flagAnomaly(entry, reason)
    local alert = {
        at = entry.at,
        reason = reason,
        txId = entry.txId,
        source = entry.source,
        resource = entry.resource,
        asset = entry.asset,
        delta = entry.delta,
    }
    pushBounded(anomalies, alert, Config.MaxAnomalyEntries)
    print(('^3[sq_inventory_audit] ANOMALY (%s): tx=%s asset=%s delta=%s resource=%s^7'):format(
        reason,
        tostring(entry.txId),
        tostring(entry.asset),
        tostring(entry.delta),
        tostring(entry.resource)
    ))
end

local function cloneEntryList(list)
    local out = {}
    for i = 1, #list do
        local src = list[i]
        if type(src) == 'table' then
            local copy = {}
            for k, v in pairs(src) do
                copy[k] = v
            end
            out[i] = copy
        else
            out[i] = src
        end
    end
    return out
end

local function recordTransaction(params)
    if type(params) ~= 'table' then
        return false, 'invalid_payload'
    end

    local delta = tonumber(params.delta)
    if not delta or delta ~= delta or delta == math.huge or delta == -math.huge then
        return false, 'invalid_delta'
    end

    local txId = tostring(params.txId or '')
    if txId ~= '' then
        if seenOpIds[txId] then
            flagAnomaly({
                at = os.date('!%Y-%m-%dT%H:%M:%SZ'),
                txId = txId,
                source = params.source or 0,
                resource = tostring(params.resource or 'unknown'),
                asset = tostring(params.asset or 'unknown'),
                delta = delta,
            }, 'duplicate_tx_id')
            return false, 'duplicate_tx_id'
        end
        rememberOpId(txId)
    end

    local asset = tostring(params.asset or 'unknown')
    local entry = {
        at = os.date('!%Y-%m-%dT%H:%M:%SZ'),
        txId = txId,
        source = tonumber(params.source) or 0,
        txType = tostring(params.txType or 'adjustment'),
        resource = tostring(params.resource or 'unknown'),
        asset = asset,
        delta = delta,
        balanceAfter = tonumber(params.balanceAfter),
        reason = tostring(params.reason or ''),
    }

    pushBounded(ledger, entry, Config.MaxLedgerEntries)

    local threshold = Config.AnomalyThresholds[asset] or Config.AnomalyThresholds.default_item
    if threshold and math.abs(delta) >= threshold then
        flagAnomaly(entry, 'threshold_exceeded')
    end

    return true, 'recorded'
end

RegisterCommand(Config.CommandName, function(src)
    if src > 0 and not IsPlayerAceAllowed(src, Config.AdminAcePermission) then
        return
    end
    print(('[sq_inventory_audit] Ledger entries=%d · Flagged anomalies=%d'):format(
        #ledger,
        #anomalies
    ))
end, true)

exports('RecordTransaction', recordTransaction)
exports('GetRecentLedger', function()
    return cloneEntryList(ledger)
end)
exports('GetAnomalies', function()
    return cloneEntryList(anomalies)
end)
