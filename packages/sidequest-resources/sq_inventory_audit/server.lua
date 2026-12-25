-- sq_inventory_audit server.lua
-- Server-only economy & inventory anomaly ledger. No client event can write or erase entries.

local ledger = {}
local anomalies = {}
local seenOpIds = {}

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

local function recordTransaction(params)
    if type(params) ~= 'table' then
        return false, 'invalid_payload'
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
                delta = tonumber(params.delta) or 0,
            }, 'duplicate_tx_id')
            return false, 'duplicate_tx_id'
        end
        seenOpIds[txId] = os.time()
    end

    local delta = tonumber(params.delta)
    if not delta or delta ~= delta then
        return false, 'invalid_delta'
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
    return ledger
end)
exports('GetAnomalies', function()
    return anomalies
end)
