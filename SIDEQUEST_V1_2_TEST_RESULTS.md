# SIDEQUEST V1.2 — Test Results & Verification Log

All statuses follow strict labels: `PASS`, `FAIL`, `BLOCKED`, `NOT_RUN`, `SERVER_VERIFIED`.

## Summary Table

| Verification Step | Command / Target | Result | Status |
|---|---|---|---|
| TypeScript check | `npx tsc --noEmit` | Exit `0`, zero errors | `PASS` |
| ESLint check | `timeout 120 npm run lint` | Exit `0`, zero errors/warnings | `PASS` |
| Bun unit & regression suite | `bun test tests/*.test.ts` | **90 pass / 0 fail** across 12 files (includes 10 new tests in `tests/v1-2-audit-repairs.test.ts`) | `PASS` |
| Node test suite | `node --test tests/*.test.mjs` | **84 pass / 0 fail / 7 skipped** (`DATABASE_URL` absent in CLI) | `PASS` (7 DB tests `NOT_RUN`) |
| Blender Python compile + unit tests | `python3 -B -m py_compile packages/sidequest-blender-extension/*.py && python3 -B -m unittest tests/test_blender_extension.py -v` | **5/5 pass** (0.560s) | `PASS` |
| OBS Bridge & Managed Agent tests | `node --test packages/sidequest-managed-agent/tests/*.test.js packages/sidequest-obs-bridge/tests/*.test.js` | **11/11 pass** (601ms) after fixing stale `aes:` assertion in `obs-ws-v5.test.js` to `aes2:` | `PASS` |
| OBS CredentialStore smoke test | Inline Node script saving/loading/clearing vault | `OBS_CREDENTIAL_STORE_OK` | `PASS` |
| Dependency install consistency | `bun install --frozen-lockfile` / `bun install` | Exit `0`, 524 installs across 671 packages (no changes) | `PASS` |
| Live `/api/health` | `GET http://127.0.0.1:3000/api/health` | `HTTP 200`, `database: connected`, `schemaReady: true`, `billingReady: true`, `missingIntegrationTables: ["blender_upload_grants"]`, `devLicenseSecretConfigured: false` | `SERVER_VERIFIED` |
| Live `/api/billing/catalog` | `GET http://127.0.0.1:3000/api/billing/catalog` | `ok: true`, `plans: 7`, `missingConfigVars: []`, `missingPlanMappings: []` | `SERVER_VERIFIED` |
| Live unauth protection probes | `GET /api/billing`, `/api/integrations/{github,discord}/sync`, `/api/integrations/youtube`, `POST /api/dev-products/run`, `DELETE /api/me` | All returned `401`; `GET /api/me` returned `200 {"user":null}`; `GET /api/dev-products/run` returned `200 {ok:true,total:100}`; `GET /api/resources` returned `200` (0 rows) | `SERVER_VERIFIED` |
| Dependency vulnerability audit | `bun audit` | 29 advisories (**23 high, 6 moderate**): `esbuild@0.25.12/0.18.20/0.28.2`, `postcss@8.5.35/8.4.31`, `postcss-selector-parser@6.0.10`, `tar@7.5.24` | `FAIL` (open advisories) |
| Production Next.js build | `timeout 150 env NODE_ENV=production npm run build` | Compiled in **25.1s**, then exceeded RPC deadline (`RPC::DEADLINE_EXCEEDED`) during `Linting and checking validity of types ...` on 4GB container while dev server ran | `BLOCKED` |
| Live PostgreSQL 7 DB tests | `node --test tests/*.test.mjs` DB tests | Skipped because `DATABASE_URL` is not injected in CLI subshells | `NOT_RUN` |
| Local PostgreSQL / RLS / concurrency | `psql`, `postgres`, `initdb`, `pg_ctl` | Binaries not installed in container | `BLOCKED` |
| Docker image build | `docker build` | `docker` binary not installed in container | `BLOCKED` |
| Lua 5.4 syntax check | `luac` / `lua5.4` | Binaries not installed in container | `BLOCKED` |
| Live Whop Sandbox / OAuth / Desktop GUIs | External services & Blender/OBS/FXServer GUIs | Not available inside CLI container | `BLOCKED` |
| Playwright E2E browser suite | `npx playwright test` | Deferred to CI (`playwright-e2e.yml`, 8+ GB runner + `STAGING_DATABASE_URL`) | `NOT_RUN` |

## Notes on Reproducibility
- Note: `packages/sidequest-obs-bridge/tests/obs-ws-v5.test.js` originally failed 1 assertion (`rawVault.startsWith('aes:')`) because V1.1 upgraded `CredentialStore` to random-key `aes2:`. V1.2 fixed that test assertion to verify `aes2:` and the generated per-install key file (`11/11` now pass).
- Running `next build --turbopack` concurrently with the running dev server on this 4GB RAM / 0B swap container caused resource exhaustion and an RPC timeout; run production builds on an 8+ GB CI runner (`.github/workflows/playwright-e2e.yml`).
- Baseline V1.1 checksum verified before V1.2 diffing: `6f5fb78308888589c8081514df4f8f8121f81b859d11e86354a9446f28e7a759` (`SIDEQUEST_REPAIRED_v1_1.zip`).
