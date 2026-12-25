# SIDEQUEST NETWORK — 7-Plans Pricing Report

- **Catalog Version:** `2` (`src/lib/billing/catalog.ts`)
- **Provider:** Whop (`@whop/sdk` v2.8.1)
- **Paid Seat Add-ons (v1):** `DISABLED`
- **Top-Ups & Auto Top-Up (v1):** `DISABLED`
- **Unit Cost Status:** All quota limits below are marked **`PROVISIONAL`** pending live production storage/bandwidth/API telemetry.

## 1. The Exact 7 Launch Plans

| Plan ID | Name | Monthly Price (USD) | Minor Units (cents) | Workspace Scope | Allowed Scopes | Included Team Seats |
|---|---|---:|---:|---|---|---:|
| `free` | Free | `$0` | `0` | `personal` | `personal, community, organization, server` | `1` |
| `player_plus` | Player Plus | `$2.99` | `299` | `personal` | `personal` | `1` |
| `creator` | Creator | `$9` | `900` | `personal` | `personal` | `2` |
| `community` | Community | `$15` | `1500` | `community` | `community` | `8` |
| `developer` | Developer | `$19` | `1900` | `organization` | `organization` | `6` |
| `server` | Server | `$29` | `2900` | `server` | `server` | `12` |
| `business` | Business | `$99` | `9900` | `organization` | `organization, server, community` | `30` |

## 2. Provisional Quotas per Plan (`PROVISIONAL`)

| Metric | Free | Player Plus | Creator | Community | Developer | Server | Business |
|---|---:|---:|---:|---:|---:|---:|---:|
| `servers` | 1 | 1 | 1 | 2 | 2 | 5 | 25 |
| `resources` | 1 | 2 | 2 | 2 | 20 | 15 | 100 |
| `releases` / mo | 3 | 6 | 10 | 10 | 150 | 100 | 500 |
| `downloads` / mo | 50 | 300 | 500 | 500 | 5,000 | 5,000 | 25,000 |
| `team_seats` | 1 | 1 | 2 | 8 | 6 | 12 | 30 |
| `storage_bytes` | 100 MB | 1 GB | 5 GB | 5 GB | 15 GB | 20 GB | 100 GB |
| `asset_projects` | 1 | 1 | 2 | 2 | 20 | 10 | 100 |
| `campaigns` / mo | 1 | 2 | 15 | 10 | 10 | 15 | 50 |
| `obs_sessions` / mo | 3 | 5 | 60 | 20 | 15 | 30 | 150 |
| `communities` | 1 | 1 | 1 | 3 | 1 | 2 | 10 |
| `community_members` | 50 | 100 | 250 | 1,000 | 250 | 1,000 | 5,000 |
| `community_events` / mo | 2 | 3 | 10 | 40 | 10 | 30 | 150 |
| `tickets` / mo | 5 | 30 | 50 | 200 | 150 | 400 | 2,000 |
| `managed_ops` / mo | 0 | 0 | 0 | 0 | 10 | 50 | 500 |
| `api_calls` / mo | 1,000 | 5,000 | 25,000 | 40,000 | 75,000 | 100,000 | 500,000 |

## 3. Mapping All 15 User Types → 7 Plans

| # | User Type | Allowed Plans | Billing Model | Scope |
|---:|---|---|---|---|
| 1 | Player | `free` / `player_plus` | Personal (coexists with workspace plans) | `personal` |
| 2 | Server Owner | `free` / `server` / `business` | Billing Owner | `server` |
| 3 | Server Staff | `server` | **Included Seat** (no separate payment) | `server` |
| 4 | Server Administrator | `server` | **Included Seat** (no separate payment) | `server` |
| 5 | Developer | `free` / `developer` / `business` | Billing Owner | `organization` |
| 6 | Developer Team Member | `developer` | **Included Seat** (no separate payment) | `organization` |
| 7 | Creator | `free` / `creator` | Billing Owner / Personal | `personal` |
| 8 | Streamer | `free` / `creator` | Billing Owner / Personal | `personal` |
| 9 | Community Owner | `free` / `community` / `business` | Billing Owner | `community` |
| 10 | Community Moderator | `community` | **Included Seat** (no separate payment) | `community` |
| 11 | 3D Artist | `free` / `developer` / `business` | Billing Owner | `organization` |
| 12 | Asset Team Member | `developer` | **Included Seat** (no separate payment) | `organization` |
| 13 | Managed Provider | `business` | Billing Owner | `organization` |
| 14 | Provider Support Agent | `business` | **Included Seat** (no separate payment) | `organization` |
| 15 | Enterprise Organization Owner | `business` | Billing Owner | `organization` |

## 4. Verification Status

| Check | Status | Notes |
|---|---|---|
| Exactly 7 plans in catalog & `/api/billing/catalog` | **PASS** | Confirmed via unit test `WHOP-CAT-01` and live `GET /api/billing/catalog`. |
| No per-role duplicate prices, paid seat add-ons, or top-ups | **PASS** | `paidSeatAddonsEnabled: false`, `topupsEnabled: false`, `autoTopupEnabled: false`. |
| 15 user types mapped & seat roles exempted from duplicate charge | **PASS** | Confirmed via `WHOP-MAP-01`. |
| Live cost telemetry calibrating quotas | **NOT TESTED** | Marked `PROVISIONAL` until production usage telemetry exists. |
