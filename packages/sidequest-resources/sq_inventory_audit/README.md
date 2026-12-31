# sq_inventory_audit (`SQ-C01`)

**Category:** C — Economy & Inventory Integrity  
**Distribution (This Repository):** Free Open-Source (MIT, zero license required) — Wave 1 alpha source. Commercial Tebex / Cfx Asset Escrow listings are **NOT active** in this build.  
**Version:** `1.0.0-alpha.1` (Wave 1 Build — NOT tested on live FXServer)  
**Framework:** Standalone (adapters compatible with QBCore, Qbox, ESX)

## Status (Honest)
- Static Analysis: **PASS** (automated check only; verify manually before production)
- Secure Event Audit: **PASS** (static review only)
- FXServer Boot Test: **NOT TESTED**
- FiveM Client In-Game Test: **NOT TESTED**
- Cfx.re Asset Escrow Packaging: **NOT ACTIVE**
- Tebex Listing: **NOT ACTIVE**

## Features
- Records server-authorized economy/item transactions via `exports.sq_inventory_audit:RecordTransaction(...)`.
- Detects duplicate `txId` retries (idempotency violation check).
- Flags oversized balance/item deltas exceeding configurable thresholds in `config.lua`.
- ACE-protected `/sqaudit` status command. Zero client write access.
