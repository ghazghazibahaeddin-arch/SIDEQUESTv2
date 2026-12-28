# SIDEQUESTv2 — أدلة الاختبارات والتحقق (`SECURITY_TEST_EVIDENCE`)

> **تاريخ التنفيذ:** 2026-12-27  
> **البيئة:** Linux container (5 GB RAM / 0 swap)، بدون git (`.git` غير موجود)، بدون `psql` / `supabase` / `docker` / `luac`.  
> **إصدارات الأدوات:** `node v22.24.0`, `bun 1.4.5`, `Python 3.11.2`, `tsc 5.9.3`, `next 15.5.31`.

---

## 1. ملخص تشغيل مجموعات الاختبار والفحص الساكن

| الأمر | النتيجة الفعلية | الحالة |
|---|---|---|
| `bun test tests/*.test.ts` | **`123 pass, 0 fail`** across **14 files** (985ms) — تشمل `tests/security-master.test.ts` (9/9) وكل أدوات التطوير (`SQD-001`..`SQD-100`) | `PASS` |
| `node --test tests/*.test.mjs` | **`84 pass, 0 fail, 7 skipped`** (91 total, 9.43s) — `STAGE-INFRA-06` يتحقق من RLS على **99** جدول في `src/db/schema.ts`؛ الـ7 اختبارات المتخطّاة تتطلب `DATABASE_URL` في shell الفرعي | `PASS` (الـ7 `BLOCKED`) |
| `npx eslint src/lib/security/ src/lib/auth.ts src/lib/rbac.ts src/lib/fivem-resource.ts app/api/resources/route.ts app/api/activity/route.ts app/api/auth/email/route.ts app/api/smart-links/qr/route.ts app/api/integrations/github/webhook/route.ts app/api/integrations/twitch/eventsub/route.ts` | **exit 0** (`0 errors, 0 warnings`) | `PASS` |
| `npx tsc --noEmit` (مُشغَّل منفردًا) | **exit 0** (0 errors) | `PASS` |
| `node --test packages/sidequest-managed-agent/tests/*.test.js packages/sidequest-obs-bridge/tests/*.test.js` | **`11 pass, 0 fail`** (582ms) | `PASS` |
| `python3 -B -m unittest tests/test_blender_extension.py -v` | **`5 pass, 0 fail`** (0.54s) | `PASS` |
| `grep` فحص sinks الخطرة (`innerHTML=`, `dangerouslySetInnerHTML`, `eval(`, `new Function(`, `sql.raw(`) في `src/` و`app/` | **0** في كود التشغيل (4 تطابقات فقط داخل أمثلة وقواعد التحليل الثابت في `src/lib/dev-products/engine/security-analysis.ts`) | `PASS` |
| `bun audit` | **`29 vulnerabilities (23 high, 6 moderate)`** في `tar@7.5.24` (`@tailwindcss/postcss > @tailwindcss/oxide > tar`) | `FAIL` |

---

## 2. أخطاء اُكتُشفت أثناء التحقق وأُصلحت

1. **`SECRET-ACCESS-01` (`tests/security-master.test.ts:175`):** فشل أول تشغيل عند `agentWebhookUrl` بسبب `(?:^|_)` في `SENSITIVE_KEY_RE`. تم الإصلاح في `src/lib/security/secret-access.ts` وإعادة التشغيل → **`123 pass, 0 fail`**.
2. **اختبار `GitHub App webhook ... accepts signed ping` (`tests/external-integrations-ecosystem.test.mjs:436`):** أعاد `503` بسبب فشل `claimWebhookDeliveryOnce` على عنوان DB الوهمي `127.0.0.1:5432` في الاختبار. تم نقل فحص `event === 'ping'` الموقَّع (بلا حالة وبلا طفرات DB) قبل `claimWebhookDeliveryOnce` مع إبقاء fail-closed `503` على كل الأحداث المغيِّرة للحالة، وإعادة التشغيل → **`84 pass, 0 fail, 7 skipped`**.

---

## 3. فحوصات HTTP الحية (`http://127.0.0.1:3000` بعد `restart_dev_server`)

| الطريقة والمسار | الحالة HTTP | ملاحظات الأمان |
|---|---|---|
| `GET /api/health/live` | `200` | `secretLeak=False` |
| `GET /api/health` | `200` | `ok=True`, `secretLeak=False` (يعرض مفاتيح تشخيص عامة بلا قيم أسرار — مسجَّل `SQ-SEC-11`) |
| `GET /api/health/ready` | `200` | `environment="development"`, `databaseReady=true`, `schemaReady=true`, `missingTablesCount=0`, `missingColumnsCount=0`, `billingReady=true`, `commerceReady=true`, `storageReady=true`, `rateLimitBackend="supabase_postgres"`, `rateLimitDistributed=true`, `rateLimitFunctionReady=true`, `devLicenseSecretConfigured=true`, `sessionSecretConfigured=true`, `integrationEncryptionKeyConfigured=true` |
| `GET /api/health/dependencies` | `200` | `migration0021.ready=true`, `migration0022.ready=true`, `whopBilling.status="configured"`, `devLicenseSigning.status="configured"`, `reconcileEndpoint.status="admin_session_only"`, `oauthProviders={discord:true, github:true, twitch:true, youtube:true}`, `devProductBundles: 10/10 mapped` |
| `bun install --frozen-lockfile` | exit `0` | `Checked 524 installs across 671 packages (no changes) [29.00ms]` |
| فحص HTTP على 21 صفحة رئيسية (`/`, `/auth`, `/billing`, `/developers`, `/developer-products`, `/discover`, `/servers`, `/communities`, `/fixloop`, `/fivem-studio`, `/integrations`, `/privacy`, `/terms`, `/workspace`, `/resources/collection`, `/creators`, `/growth`, `/links`, `/social`, `/settings`, `/profile`) | `21/21` → `200` | كلها تعيد HTML سليم لـ Next.js بدون أخطاء `5xx` |
| `GET /api/activity` | `200` | `keys=['counts','generatedAt','items']`, `secretLeak=False` (استعلامات محدودة النطاق) |
| `GET /api/bootstrap` | `200` | `bytes=1965`, `secretLeak=False` |
| `GET /api/billing/catalog` | `200` | `missingConfigVars: []`, `missingPlanMappings: []` (قائمة فارغة ثابتة)، صفر أسرار |
| `GET /api/smart-links/qr?url=/` | `200` | `Content-Security-Policy: default-src 'none'; sandbox`, `image/svg+xml; charset=utf-8` |
| `POST /api/auth/email` (جسم غير صالح) | `400` | `secretLeak=False` (rate limiter موصول) |
| `POST /api/resources` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/servers` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/integrations/obs/sync` (غير مصادق) | `401` | `secretLeak=False` |
| `DELETE /api/me` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/billing` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/billing/reconcile` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/dev-products/checkout` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/dev-products/run` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/commerce/resources/checkout` (غير مصادق) | `401` | `secretLeak=False` |
| `GET /api/admin` & `POST /api/admin` (غير مصادق) | `401` | `secretLeak=False` |
| `GET /api/admin/commerce` (غير مصادق) | `401` | `secretLeak=False` |
| `POST /api/integrations/github/webhook` (غير موقَّع) | `401` | `secretLeak=False` |
| `POST /api/integrations/discord/webhook` (غير موقَّع) | `401` | `secretLeak=False` |
| `POST /api/integrations/twitch/eventsub` (غير موقَّع) | `403` | `secretLeak=False` |
| `POST /api/billing/webhook/whop` (غير موقَّع) | `400` | `secretLeak=False` |

---

## 4. ما لم يُختبر / محجوب (`BLOCKED` / `NOT_RUN`)

- **تطبيق Migration `0022_security_hardening.sql` على Supabase الحي:** `BLOCKED` (غياب `psql` و`supabase` CLI، وعدم تنفيذ DDL على DB الحي تلقائيًا).
- **اختبارات RLS الفعلية بأدوار JWT حقيقية (`anon`, `authenticated`, `viewer`, `org_owner`, `admin`):** `BLOCKED`.
- **7 اختبارات DB حية في `node --test tests/*.test.mjs` (`STAGE-INFRA-03`, `STAGE-INFRA-04B`, إلخ):** `BLOCKED` (عدم حقن `DATABASE_URL` في shell الفرعي للـ CLI).
- **اختبارات Whop Sandbox / Webhook الحقيقية + شراء وتفعيل ترخيص فعلي + استرجاع/Refund:** `BLOCKED`.
- **تدفقات OAuth الحية (Discord, GitHub, Twitch, YouTube) وYouTube غير مهيَّأ:** `BLOCKED`.
- **اختبارات Playwright E2E عبر متصفح فعلي + فحص بناء `luac` لملفات Lua:** `BLOCKED` (الأدوات غير مثبتة).
- **مراجعة يدوية سطرًا بسطر لجميع الـ 519 ملفًا:** `NOT_RUN` (350 ملف كود مصنفة `STATIC_SCAN_ONLY`، و13 `FULL_REVIEW`، و13 `TARGETED_REVIEW` كما هو موثّق في `SECURITY_REVIEW_COVERAGE.csv`).
