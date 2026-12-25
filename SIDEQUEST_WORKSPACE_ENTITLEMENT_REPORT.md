# SIDEQUEST NETWORK — Workspace Entitlement & Split-Brain Report

**Single Authoritative Module:** `src/lib/billing/entitlements.ts`

---

## Split-Brain Elimination

Previously, some routes inspected legacy `organizations.plan` (`free` / `pro` / `enterprise`) while billing routes read `billing_subscriptions` (`free` / `player_plus` / `creator` / `community` / `developer` / `server` / `business`), causing mismatched server limits, seat limits, and white-label flags.

### Implemented Resolution Architecture
1. **`resolveWorkspaceEntitlement({ workspaceType, workspaceId, actorUserId, now })`**
   - Queries the workspace record (`organizations`, `servers`, `communities`, or `personal`) and active `billing_subscriptions` row.
   - Server workspaces automatically inherit a parent organization's active subscription when it grants a higher plan rank (`inheritedFromOrganizationId` returned for traceability).
   - Evaluates expiration via `hasActiveEntitlementPeriod()` (honoring canceled-at-period-end until `currentPeriodEnd`, rejecting expired/refunded/disputed/pending).
   - Returns authoritative `planId`, derived `legacyOrgPlan` (`business → enterprise`, `developer/server → pro`, others → `free`), `whiteLabelEnabled` (`planId === 'business'`), `seatLimit`, `serverLimit`, and verified `cycleStart`/`cycleEnd`.
2. **`syncOrganizationLegacyPlanInTx(tx, organizationId, planId, subscriptionActive)`**
   - Executed **inside the same DB transaction** as `billing_subscriptions` writes in:
     - `app/api/billing/webhook/whop/route.ts` (activation, renewal failure, refund, dispute, membership sync).
     - `app/api/billing/route.ts` (Free plan activation).
   - Guarantees `organizations.plan` and `organizations.whiteLabelEnabled` never diverge from `billing_subscriptions`.

---

## Team Download Access Authorization (`app/api/resources/download/[releaseId]/route.ts`)

Uses `resolveUserEffectiveDownloadPlan(caller.id, activeOrgIds)` which aggregates active subscriptions from:
1. Caller's own subscriptions (`ownerUserId === caller.id`).
2. Organizations where caller is an active owner/member.
3. Servers belonging to those active organizations.
4. Communities where caller is an active `moderator`.

Strictly **denies** (via `pickHighestActivePlan` + `evaluateWorkspaceTeamEntitlement`):
- Unrelated users outside the workspace.
- Removed or banned members (`status !== 'active'`).
- Cross-workspace users.
- Expired, pending, refunded, or disputed subscriptions.

---

## 15-Persona Billing & Entitlement Matrix (Verified in `/api/billing/catalog`)

| # | User Type | Allowed Plan IDs | Default Plan | Billing Mode | Workspace Scope |
| --- | --- | --- | --- | --- | --- |
| 1 | Player | `free`, `player_plus` | `free` | Direct (Personal) | `personal` |
| 2 | Server Owner | `free`, `server`, `business` | `server` | Workspace Billing Owner | `server` |
| 3 | Server Staff | `server` | `server` | Included Seat (No checkout) | `server` |
| 4 | Server Administrator | `server` | `server` | Included Seat (No checkout) | `server` |
| 5 | Developer | `free`, `developer`, `business` | `developer` | Workspace Billing Owner | `organization` |
| 6 | Developer Team Member | `developer` | `developer` | Included Seat (No checkout) | `organization` |
| 7 | Creator | `free`, `creator` | `creator` | Direct (Personal) | `personal` |
| 8 | Streamer | `free`, `creator` | `creator` | Direct (Personal) | `personal` |
| 9 | Community Owner | `free`, `community`, `business` | `community` | Workspace Billing Owner | `community` |
| 10 | Community Moderator | `community` | `community` | Included Seat (No checkout) | `community` |
| 11 | 3D Artist | `free`, `developer`, `business` | `developer` | Workspace Billing Owner | `organization` |
| 12 | Asset Team Member | `developer` | `developer` | Included Seat (No checkout) | `organization` |
| 13 | Managed Provider | `free`, `business` | `business` | Workspace Billing Owner | `organization` |
| 14 | Provider Support Agent | `business` | `business` | Included Seat (No checkout) | `organization` |
| 15 | Enterprise Organization Owner | `free`, `business` | `business` | Workspace Billing Owner | `organization` |

### Role Security Guarantee
- `deriveWorkspaceEligibilityRoles()` derives eligibility roles solely for pricing display of workspaces the caller genuinely owns.
- Global `users.roles` is **never** mutated by billing selection or checkout requests.
- `SIDEQUEST Administrator` is explicitly stripped from workspace eligibility calculation and cannot be granted via browser requests or workspace ownership.
