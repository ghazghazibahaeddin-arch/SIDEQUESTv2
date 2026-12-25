# sq_inventory_audit (`SQ-C01`)

**Category:** C — Economy & Inventory Integrity  
**Pricing (Commercial Collection):** $15 USD — One-Time Purchase (Official Tebex / Cfx Asset Escrow path)  
**Version:** `1.0.0-alpha.1` (Wave 1 Build)  
**Framework:** Standalone (adapters compatible with QBCore, Qbox, ESX)

## Status (Honest)
- Static Analysis: **PASS**
- Secure Event Audit: **PASS**
- FXServer Boot Test: **NOT TESTED**
- FiveM Client In-Game Test: **NOT TESTED**
- Cfx.re Asset Escrow Packaging: **BLOCKED**
- Tebex Listing: **BLOCKED**

## Features
- Records server-authorized economy/item transactions via `exports.sq_inventory_audit:RecordTransaction(...)`.
- Detects duplicate `txId` retries (idempotency violation check).
- Flags oversized balance/item deltas exceeding configurable thresholds in `config.lua`.
- ACE-protected `/sqaudit` status command. Zero client write access.
