# sq_event_guard (`SQ-B01`)

**Category:** B — Security & Server Governance  
**Distribution (This Repository):** Free Open-Source (MIT, zero license required) — Wave 1 alpha source. Commercial Tebex / Cfx Asset Escrow listings are **NOT active** in this build.  
**Version:** `1.0.0-alpha.1` (Wave 1 Build — NOT tested on live FXServer)  
**Framework:** Standalone (works with QBCore, Qbox, ESX)

## Status (Honest)
- Static Analysis: **PASS** (automated check only; verify manually before production)
- Secure Event Audit: **PASS** (static review only)
- FXServer Boot Test: **NOT TESTED**
- FiveM Client In-Game Test: **NOT TESTED**
- Cfx.re Asset Escrow Packaging: **NOT ACTIVE**
- Tebex Listing: **NOT ACTIVE**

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
