# sq_startup_planner (`SQ-A01`)

**Category:** A — Core Diagnostics & Operations  
**Pricing (Commercial Collection):** $15 USD — One-Time Purchase (Official Tebex / Cfx Asset Escrow path)  
**Version:** `1.0.0-alpha.1` (Wave 1 Build)  
**Framework:** Standalone (works alongside QBCore, Qbox, ESX)

## Status (Honest)
- Static Analysis: **PASS** (checked by SIDEQUEST Resource Engine)
- Secure Event Audit: **PASS**
- FXServer Boot Test: **NOT TESTED** (run in staging FXServer before production use)
- FiveM Client In-Game Test: **NOT TESTED**
- Cfx.re Asset Escrow Packaging: **BLOCKED** (requires manual upload to Cfx.re Portal)
- Tebex Listing: **BLOCKED** (pending explicit commercial launch approval)

## Features
- Checks configured required & recommended resources via `GetResourceState()`.
- Verifies configured convar names exist **without printing secret values**.
- ACE-protected manual command (`/sqstartup` requiring `sidequest.startup.admin` or console).
- Server exports: `GetLastStartupReport()`, `RunStartupCheck()`.

## Installation
1. Copy `sq_startup_planner` into your server's `resources/` folder.
2. Add `ensure sq_startup_planner` near the bottom of `server.cfg`.
3. Optionally grant `add_ace group.admin sidequest.startup.admin allow`.
4. Edit `config.lua` to match your resource startup stack.

## Asset Escrow Notes
- `server.lua` and `client.lua` are eligible for Cfx.re Asset Escrow encryption.
- `config.lua` and `README.md` are listed in `escrow_ignore` so server owners can customize settings freely.
