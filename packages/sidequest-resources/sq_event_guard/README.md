# sq_event_guard (`SQ-B01`)

**Category:** B — Security & Server Governance  
**Pricing (Commercial Collection):** $15 USD — One-Time Purchase (Official Tebex / Cfx Asset Escrow path)  
**Version:** `1.0.0-alpha.1` (Wave 1 Build)  
**Framework:** Standalone (works with QBCore, Qbox, ESX)

## Status (Honest)
- Static Analysis: **PASS**
- Secure Event Audit: **PASS**
- FXServer Boot Test: **NOT TESTED**
- FiveM Client In-Game Test: **NOT TESTED**
- Cfx.re Asset Escrow Packaging: **BLOCKED**
- Tebex Listing: **BLOCKED**

## Usage Example
```lua
RegisterNetEvent('my_job:server:collectReward', function(qty)
    local src = source
    if not exports.sq_event_guard:CheckCooldown(src, 'my_job:collectReward', 2000) then
        return
    end
    local safeQty = exports.sq_event_guard:ValidatePositiveInt(qty, 5)
    if not safeQty then
        exports.sq_event_guard:RecordViolation(src, 'my_job:collectReward', 'invalid_qty')
        return
    end
    -- Authoritative server logic continues safely
end)
```

## Optional Discord Alerts
Set strictly in `server.cfg` (NEVER in `config.lua`):
```
set sidequest_guard_webhook "https://discord.com/api/webhooks/..."
```
