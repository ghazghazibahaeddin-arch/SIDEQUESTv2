# sq_bridge — Free Open-Source FiveM Bridge

**License:** MIT (Free & Open Source)  
**Product Line:** SIDEQUEST FiveM Resource Collection (NO Whop License required)

## Purpose
`sq_bridge` is a lightweight, read-only FXServer resource that exposes:
- Periodic local heartbeat snapshot
- Basic server identity (`sv_hostname`, `sv_maxclients`, game build)
- Basic server health (uptime, connected player count, started resource count)
- Non-secret resource metadata (`name`, `state`, `version`, `author`)
- ACE-guarded console diagnostic command (`sq_bridge_status`)

## Security Guarantees
- **Zero Secrets:** Never embeds API keys, tokens, database strings, or Discord webhooks.
- **Zero Remote Commands:** Cannot run RCON/shell/server commands remotely.
- **Zero Remote Code Loading:** Never calls `load()` / `loadstring()` / remote code fetch.
- **Zero License Locks:** Works standalone forever without any Whop purchase or subscription.
- **Zero Obfuscation:** 100% readable Lua 5.4 source code.

## Installation
1. Copy `sq_bridge` into your FXServer `resources/[sidequest]/` directory.
2. Add `ensure sq_bridge` to `server.cfg`.
3. Optionally grant read-only command access:
   ```cfg
   add_ace group.admin sidequest.bridge.read allow
   set sq_bridge_label "My Staging Server"
   set sq_bridge_log_heartbeats 1
   ```
4. Run `sq_bridge_status` in the FXServer console to inspect a live health snapshot.

## Verification Status
- Static Analysis: PASS (checked by SIDEQUEST Compatibility Doctor)
- Security Audit: PASS (zero secrets, zero remote execution)
- FXServer Boot: NOT TESTED (requires external FXServer instance)
- In-Game Test: NOT TESTED
