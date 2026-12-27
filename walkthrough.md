# Security Summary

**Reviewed Files**: 49
**Issues Resolved**: 30

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Host Header Origin Poisoning | `src/lib/oauth.ts` | 206 | `resolveRequestOrigin` accepted arbitrary `X-Forwarded-Host` / `Host` domains if they lacked slashes, `@`, or backslashes, letting spoofed hosts influence signed OAuth `state.origin` and callback `postMessage` targets. | High | Fixed | Restricted host-header resolution strictly through `normalizeCanonicalOrigin` (canonical allowlist, loopback `http://`, or configured `APP_URL`/`NEXT_PUBLIC_APP_URL`). |
| Token Structure & Expiry Validation | `src/lib/oauth.ts` | 268 | `decodeSignedState` and `decodeSessionCookie` did not enforce exactly two dot-separated segments, plain-object payloads, or finite numeric `exp` timestamps. | Medium | Fixed | Rejected malformed tokens with extra dots, non-object JSON payloads, or non-finite expiration timestamps before returning decoded claims. |
| Free Paid-Plan Self-Upgrade Bypass | `app/api/ecosystem/route.ts` | 1074 | Any organization owner could call `update_org_plan` to switch directly to `pro` or `enterprise` (unlocking higher seat quotas and `whiteLabelEnabled: true`) without billing or admin verification, invalid plans defaulted silently to `pro`, and downgrades never reset `whiteLabelEnabled`. | High | Fixed | Enforced strict `free`/`pro`/`enterprise` validation (HTTP `400`), required platform moderator/admin privileges for paid upgrades (HTTP `402`), allowed immediate owner downgrades, reset `whiteLabelEnabled` strictly to `plan === 'enterprise'`, and locked upgrade buttons in Settings UI. |
| Missing Email Verification Default | `src/lib/auth.ts` | 119 | When `email_confirmed_at` was absent and `app_metadata.provider` was undefined, `undefined !== 'email'` evaluated to `true`. | Medium | Fixed | Required a non-empty string provider other than `'email'` when `email_confirmed_at` is missing. |
| Non-CSPRNG Issue Codes | `src/lib/auth.ts` | 28 | `generateUniqueIssueRef` used `Math.random()` to generate `SQ-XXXX` tracking codes. | Low | Fixed | Switched to `crypto.randomInt(1050, 9950)`. |
| Campaign Expiration & Input Caps | `app/api/ecosystem/route.ts` | 121 | `submit_campaign_entry` accepted entries after `endDate` had elapsed and did not cap `notes`, `rules`, or description lengths. | Medium | Fixed | Rejected submissions past `endDate` with HTTP `400` and capped campaign/submission text lengths. |
| Silent Status Defaults | `app/api/ecosystem/route.ts` | 216 | `review_submission` defaulted invalid statuses to `'verified'` and `review_moderation_report` defaulted invalid statuses to `'resolved'`. | Medium | Fixed | Returned HTTP `400` unless exact allowed statuses (`verified`/`rejected` or `resolved`/`dismissed`) are provided. |
| Server & User Reference Checks | `app/api/ecosystem/route.ts` | 645 | `configure_integration` accepted arbitrary `serverId` values without ownership checks, and `create_managed_client` did not verify `clientUserId` existed in `users`. | High | Fixed | Verified server management authorization (`403`) in `configure_integration` and validated `clientUserId` existence (`400`/`404`) in `create_managed_client`. |
| Revoked Credential & Integer Parsing | `app/api/ecosystem/route.ts` | 1353 | `toggle_credential_consent` and `mark_notifications_read` used raw `Number(...)`, causing PostgreSQL `NaN` errors on invalid IDs, and revoked credentials could be toggled back to visible. | Medium | Fixed | Switched both to `parsePositiveInt` (HTTP `400` on invalid input) and blocked making revoked credentials visible again. |
| GitHub Webhook Scoping & Payload Check | `app/api/integrations/github/webhook/route.ts` | 53 | Non-object JSON payloads could crash webhook handling, and `issues` events queried `githubIssueUrl` globally without matching the webhook's `repoSlug`. | High | Fixed | Verified parsed webhook payloads are plain objects (`400`) and enforced `htmlUrl` prefix matching `https://github.com/<repoSlug>/`. |
| Search Null-Body Crash & `NaN` Limits | `app/api/search/route.ts` | 751 | `POST /api/search` threw on JSON `null` bodies, and `GET`/`POST` search plus `GET /api/activity` could propagate `NaN` limits. | Medium | Fixed | Switched `POST /api/search` to `parseJsonBody` with explicit type checks and guarded numeric `limit` values with `Number.isFinite`. |
| Bulk Triage Foreign-Key Validation | `app/api/issues/route.ts` | 600 | `bulk_triage` silently ignored invalid priorities and accepted unverified `assignedDeveloperId`/`clusterId` values that could trigger DB foreign-key errors. | Medium | Fixed | Validated priority allowlist (`400`) and confirmed referenced developer user and incident cluster records exist (`404`). |
| OBS & YouTube Clip `NaN` Guards | `app/api/integrations/obs/sync/route.ts` | 107 | Telemetry calculations and `mapYoutubeVideoToClipStudioDraft` could produce `NaN` metrics or malformed `00:NaN` / truncated `00:59` timestamps. | Low | Fixed | Coerced non-finite telemetry inputs safely to `0` and formatted clip `endTime` across minutes properly. |
| Baseline HTTP Security Headers | `next.config.mjs` | 50 | Responses did not emit `X-Content-Type-Options`, `Referrer-Policy`, or `Permissions-Policy` headers. | Low | Fixed | Added safe global headers in `next.config.mjs` without `X-Frame-Options` so iframe preview continues working. |
| Arabic RTL Layout & Localization | `src/components/SidequestApp.tsx` | 628 | Setup/Sample/Orientation banners rendered English prose inside `dir="rtl"`, flipping sentence punctuation backwards in Arabic mode. | Low | Fixed | Localized setup, Sample Mode, and orientation banners to Arabic and isolated English technical tokens and the Role Setup Guide with `dir="ltr"`. |
| V1.1 Visibility & Storefront Fail-Closed | `src/lib/resource-access.ts`, `src/lib/resource-access-scope.ts` | 1 | Non-exact visibility strings could fail open and expose restricted metadata. | High | Fixed | `normalizeResourceVisibility` fails closed to `'private'` and storefront sanitizers strip restricted fields and links. |
| V1.1 Billing Downgrade & Price Bounds | `src/lib/billing/catalog.ts`, `src/lib/billing/provider.ts`, `app/api/billing/route.ts` | 575 | Free downgrade risked dropping access before Whop confirmed cancellation; `WHOP_PRICES_JSON` needed strict bounds. | High | Fixed | Confirmed `cancelAtPeriodEnd === true` (else `502`), kept paid access active until `effectiveAt` (`HTTP 202`), bounded paid overrides `[50%, 200%]` and `free === 0`. |
| V1.1 Blender / OBS / Agent Hardening | `app/api/integrations/blender/upload/route.ts`, `packages/sidequest-obs-bridge/src/credential-store.js`, `packages/sidequest-desktop-agent/src/license-client.mjs` | 1 | Nonce replay risk on Blender uploads, deterministic legacy OBS key, permissive Desktop Agent backend URL. | High | Fixed | Atomic `blender_upload_grants` nonce table in migration `0019`, per-install CSPRNG `aes2:` key file (`0600`), HTTPS/loopback-only URL validation + required `signedToken`. |
| V1.1 FiveM Ledger Validation & Cloning | `packages/sidequest-resources/sq_inventory_audit/server.lua` | 57 | Invalid/NaN/infinite `delta` consumed `txId` before validation, and exported getters returned mutable internal tables. | Medium | Fixed | Validated finite non-NaN `delta` before checking/recording `txId` and returned cloned tables via `cloneEntryList()`. |
| V1.1 Granular Health Readiness Flags | `app/api/health/route.ts` | 160 | `/api/health` lacked per-domain booleans separating core, database, billing, commerce, storage, and integrations readiness. | Low | Fixed | Added `coreReady`, `databaseReady`, `billingReady`, `commerceReady`, `storageReady`, `integrationsReady`, `missingCommerceTables`, `missingIntegrationTables`, and `devLicenseSecretConfigured`. |
| V1.2 Paid Storefront Discovery | `src/lib/resource-access-scope.ts` | 191 | `visibility === 'paid'` resources were completely hidden instead of appearing as redacted storefront cards. | High | Fixed | Included `vis === 'paid'` for redacted storefront card visibility while keeping manifests and downloads locked until entitled. |
| V1.2 Fail-Closed Entitlement Expiry | `src/lib/resource-access.ts` | 65 | Corrupted/unparseable non-empty `expiresAt` values fell through as `'active'`. | High | Fixed | Returned `'expired'` when `expiresAt` is non-empty and `!Number.isFinite(exp)`. |
| V1.2 Strict Active Account Check | `src/lib/auth.ts` | 336 | `verifyBearerUser` checked `user.accountStatus && user.accountStatus !== 'active'`, failing open if missing/empty. | High | Fixed | Changed to `if (user.accountStatus !== 'active') return null;`. |
| V1.2 Resources Route Hardening | `app/api/resources/route.ts` | 1 | Public default visibility, time-based slug suffix, non-transactional quota+insert & delete, uncapped guides, unvalidated `githubRepo`, missing `compatServerId` check, and private manifest existence leak. | High | Fixed | Defaulted visibility to `'private'` (`400` on invalid), used `crypto.randomBytes(3).toString('hex')`, wrapped quota+insert and delete in `db.transaction`, capped guides to 20k chars, sanitized `githubRepo`, verified `compatServerId` access, and returned `404` on unauthorized private manifests. |
| V1.2 Transactional Account Deletion & Anonymization | `app/api/me/route.ts` | 551 | Account cleanup ran outside a transaction and anonymization fallback kept `supabaseUserId`, `emailVerified`, `accountStatus`, and `roles`. | High | Fixed | Wrapped pre-user cleanup inside `db.transaction` and cleared `supabaseUserId: null`, `emailVerified: false`, `accountStatus: 'deleted'`, and `roles: ['Player']` on fallback outside the tx. |
| V1.2 Public Catalog Env Disclosure | `app/api/billing/catalog/route.ts` | 18 | Unauthenticated `/api/billing/catalog` exposed `missingConfigVars` and `missingPlanMappings` arrays. | Medium | Fixed | Returned `[]` for both arrays on the public catalog endpoint (admins still inspect config state via authenticated `/api/billing`). |
| V1.2 Whop Webhook Recovery & Unknown Variant Audit | `app/api/billing/webhook/whop/route.ts` | 599 | Failed old membership cancel after upgrade only logged audit without notifying owner or saving retry ref; unknown variants were silent. | High | Fixed | Persisted `pendingCancelOldMembershipId` in subscription metadata, inserted `billing_warning` notification for owner, and logged `unknownVariantId` in sync audit metadata. |
| V1.2 Dev Products Rate-Limit Outage Code | `app/api/dev-products/run/route.ts` | 62 | Returned HTTP `429` even when rate-limit backend was `'unavailable'`. | Low | Fixed | Returned HTTP `503` when `rl.backend === 'unavailable'`. |
| V1.2 GitHub Sync App 401 & Partial Failures | `app/api/integrations/github/sync/route.ts` | 603 | App token `401` erroneously expired user's OAuth token, and failed sub-fetches were swallowed silently. | Medium | Fixed | Guarded OAuth expiry with `!verifiedViaApp`, and surfaced `partialFailures` + `partialSync` in response and audit log. |
| V1.2 Checkout Redirect Scheme, CI Glob, Dockerignore & OBS Test | `src/components/BillingView.tsx`, `.dockerignore`, `.github/workflows/playwright-e2e.yml`, `packages/sidequest-obs-bridge/tests/obs-ws-v5.test.js` | 1 | Unchecked `checkoutUrl` scheme, archives allowed into Docker context, hardcoded 4 TS test files in CI, stale `aes:` assertion in OBS test. | Medium | Fixed | Validated `https?://` on `checkoutUrl`, excluded `*.zip`/`*.patch`/`SIDEQUEST_V1_*`, updated CI to `bun test tests/*.test.ts`, updated OBS test to verify `aes2:` and key file. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Environment Keys | `.env.example` | Private secrets stay server-side via `process.env` and are left blank in `.env.example`. |
| Parameterized Database Queries | `src/db/index.ts` | All queries use Drizzle ORM parameterized builders against PostgreSQL. |
| DNS-Aware SSRF Protection | `src/lib/validation.ts` | Outbound webhooks and managed-agent URLs block loopback, private, CGNAT, link-local, and metadata IPs after DNS lookup. |
| Dependency Audit | `package.json` | Ran `bun audit` (read-only); flagged 29 transitive build/dev advisories (23 high, 6 moderate) across `esbuild`, `postcss`, `postcss-selector-parser`, and `tar` — documented for scheduled upgrade without risking breaking changes. |
| Auth & Session Revocation | `src/lib/auth.ts` | Protected mutations verify server-side sessions and check revoked `jti` records on logout. |
| Live Readiness Truth | `app/api/health/route.ts` | Reports `commerceReady: false` (`DEV_LICENSE_SIGNING_SECRET` unset) and `integrationsReady: false` (`blender_upload_grants` pending migration `0019`). |
| Rust Toolchain Availability | Environment | `rustc`/`cargo` are not installed in this runtime container; security-critical crypto, HMAC, AES-256-GCM, and validation safeguards are implemented with Node.js native OpenSSL (`node:crypto`) and strict TypeScript checks. |

## PoC Verification

### Host Header Poisoning on OAuth Origin Resolution

#### Summary
| Field | Value |
|---|---|
| Issue Type | Host / `X-Forwarded-Host` Header Poisoning |
| Impact | High |
| Affected File | `src/lib/oauth.ts:206` |
| Test Scenario | Send `GET /api/oauth/discord/url` with `X-Forwarded-Host: attacker.example` and no matching `APP_URL`. |

#### How It Was Fixed
`resolveRequestOrigin` now passes every candidate host header through `normalizeCanonicalOrigin`, rejecting any host outside the canonical allowlist, loopback `http://`, or configured `APP_URL`/`NEXT_PUBLIC_APP_URL`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request arrives with `X-Forwarded-Host: attacker.example` | Enters loop at `src/lib/oauth.ts:207` |
| 2 | `normalizeCanonicalOrigin('https://attacker.example')` runs | Returns `null` because host is not allowlisted |
| 3 | Falls back safely to configured `APP_URL` or `DEV_APP_URL` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Arbitrary proxy host headers can no longer poison signed OAuth state origins or `postMessage` targets.

### Paid Plan Self-Upgrade Bypass

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Payment / Privilege Check on Plan Upgrades |
| Impact | High |
| Affected File | `app/api/ecosystem/route.ts:1074` |
| Test Scenario | Authenticated non-admin org owner sends `POST /api/ecosystem` with `{ action: "update_org_plan", organizationId: 1, plan: "enterprise" }`. |

#### How It Was Fixed
`update_org_plan` strictly validates the requested plan (`free`, `pro`, `enterprise`), compares rank against the current plan, and returns HTTP `402` (`billingRequired: true`) for upgrades unless the caller is a platform moderator/admin; downgrades reset `whiteLabelEnabled` to `false`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `update_org_plan` with `plan: "enterprise"` | Validated against strict allowlist (`app/api/ecosystem/route.ts:1078`) |
| 2 | `PLAN_RANK['enterprise'] > PLAN_RANK['free']` and `!isPlatformAdmin` | Returns HTTP `402` before any DB update |
| 3 | Organization remains on `free` with `whiteLabelEnabled: false` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Organization owners cannot grant themselves paid `pro` or `enterprise` tiers without billing verification or platform administrator approval.

### Cross-Repo GitHub Issue Webhook Scoping

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Repository Webhook Tampering |
| Impact | High |
| Affected File | `app/api/integrations/github/webhook/route.ts:239` |
| Test Scenario | Valid HMAC-signed `issues` webhook from `attacker/repo` containing `issue.html_url: "https://github.com/victim/repo/issues/1"`. |

#### How It Was Fixed
The webhook handler verifies parsed JSON is a plain object and checks `htmlUrl.toLowerCase().startsWith("https://github.com/" + repoSlug.toLowerCase() + "/")` before querying or updating `issues`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Webhook payload passes HMAC check and enters `event === 'issues'` | `expectedRepoPrefix` built for `https://github.com/attacker/repo/` |
| 2 | `htmlUrl` for `victim/repo` fails prefix check | Skips DB query and issue transition |
| 3 | Returns `{ ok: true, updatedCount: 0 }` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Webhook issue events can only update linked FIXLOOP cases belonging to the exact same GitHub repository.
