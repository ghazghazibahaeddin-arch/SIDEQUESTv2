# Security Summary

**Reviewed Files**: 24
**Issues Resolved**: 15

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

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Environment Keys | `.env.example` | Private secrets stay server-side via `process.env` and are left blank in `.env.example`. |
| Parameterized Database Queries | `src/db/index.ts` | All queries use Drizzle ORM parameterized builders against PostgreSQL. |
| DNS-Aware SSRF Protection | `src/lib/validation.ts` | Outbound webhooks and managed-agent URLs block loopback, private, CGNAT, link-local, and metadata IPs after DNS lookup. |
| Dependency Audit | `package.json` | Ran `bun audit` (read-only); flagged transitive build/framework advisories (`esbuild`, `postcss`, `tar`) require scheduled major upgrades outside this surgical patch. |
| Auth & Session Revocation | `src/lib/auth.ts` | Protected mutations verify server-side sessions and check revoked `jti` records on logout. |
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
