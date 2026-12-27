# تقرير التنفيذ والتدقيق الشامل — SIDEQUEST V1.1

**التاريخ:** 2026-12-26 (UTC: 2026-12-27)  
**المرجع:** `public/assets/aistudio/SIDEQUEST_MASTER_REPAIR_PROMPT_V1_1_AR_fd1105eb.md`  
**الحالة الإجمالية للإصدار:** **PARTIAL / STAGING-PENDING (NOT CERTIFIED FOR PRODUCTION)** — اجتازت جميع فحوصات TypeScript وESLint واختبارات الوحدة والعقود (Bun 80/80، Node 84/84 مشغّل + 7 متخطى بسبب غياب `DATABASE_URL` في CLI، Blender Python 5/5)، لكن تبقى بنود **BLOCKED / NOT_RUN** موثّقة أدناه بصدق (تطبيق migration `0019` على قاعدة البيانات الحية، ضبط `DEV_LICENSE_SIGNING_SECRET`، اختبارات DB الـ7 في CLI، بناء `next build` الكامل بسبب مهلة حاوية RPC، `bun audit` 29 تنبيهاً في اعتماديات transitive، واختبارات Whop Sandbox / OAuth / GUI الحية).

---

## 1. ملخص تنفيذي وتوضيح خط الأساس (Baseline Honesty)

- **خط الأساس الفعلي:** الملف `SIDEQUEST_REPAIRED_v1.zip` غير موجود في `/app/applet` أو `/public/assets/aistudio/`، كما أن الدليل `/tmp/sq_v1_baseline` غير موجود بعد إعادة تشغيل الحاوية، ولا يوجد `.git` داخل مساحة العمل. لذلك اعتُمدت شيفرة `/app/applet` الحية (الهجرات `0001`–`0018`) كخط أساس عملي، وتمت إضافة الهجرة `0019_v1_1_security_entitlement_concurrency.sql` وكافة إصلاحات V1.1 فوقها.
- **نقطة مهمة حول `SIDEQUEST_V1_1_CHANGES.patch`:** لأن الأرشيف الأصلي V1 ونسخة `/tmp/sq_v1_baseline` غير متاحين حالياً في بيئة التنفيذ، يوثّق ملف الباتش هذا القيد صراحةً بدلاً من اختلاق diff مزيف، ويتضمن قائمة SHA-256 الكاملة لملفات الإصدار V1.1 القابلة للتحقق.
- **القاعدة المتصلة بالخادم الحي (`/api/health`):** خادم التطوير على `http://127.0.0.1:3000` متصل بـ Supabase PostgreSQL (`database: "connected"`, `schemaReady: true`, `billingSchemaReady: true`, `missingCommerceTables: []`) لكنه يكشف بصدق:
  - `missingIntegrationTables: ["blender_upload_grants"]` (متوقع حتى تطبيق migration `0019`)
  - `devLicenseSecretConfigured: false` (لذلك `commerceReady: false` و`integrationsReady: false`)
  - `coreReady: true`, `databaseReady: true`, `billingReady: true`, `storageReady: true`, `stagingReady: true`.

---

## 2. مصفوفة تتبّع البنود (Finding Traceability Matrix)

| finding_id | الحالة قبل V1.1 | الملفات المتأثرة | التغيير المنفّذ فعلياً | الاختبار | النتيجة | حدود متبقية |
|---|---|---|---|---|---|---|
| `V11-VIS-01` | Fail-open أو قبول قيم `visibility` غير قياسية مثل `'PUBLIC '` | `src/lib/resource-access.ts`, `src/lib/resource-access-scope.ts` | جعل `normalizeResourceVisibility()` يفشل مغلقاً إلى `'private'` ولا يقبل سوى القيم الدقيقة `public` / `private` / `paid` | `tests/v1-1-security-and-contracts.test.ts` | `PASS` | — |
| `V11-VIS-02` | تسريب حقول الموارد الخاصة/المدفوعة والمشاريع العامة في storefront/activity/search/bootstrap | `app/api/activity/route.ts`, `app/api/search/route.ts`, `app/api/bootstrap/route.ts`, `app/api/resources/route.ts` | تطبيق `isPublicCommunity`, `isPublicActiveCampaign`, `isPublicEvent`, `isOpenPublicResource`, `sanitizeResourceForStorefront` وحجب `campaignSubmissions` و`locationOrLink` | `tests/v1-1-security-and-contracts.test.ts` | `PASS` | اختبارات DB الحية للتسريب عبر صفوف حقيقية `NOT_RUN` في CLI |
| `V11-DL-01` | احتمال خصم الحصة قبل فحص جاهزية التنزيل أو عند إعادة الإرسال | `app/api/resources/download/[releaseId]/route.ts` | فحص توفر الملف قبل الخصم وإضافة idempotency (نافذة 60 ثانية / ترويسة `operationId`) | `bun test`, `tsc`, `eslint` | `PASS` (ثابت/عقد) | اختبار تزامن حي ضد PostgreSQL `NOT_RUN` |
| `V11-BILL-01` | قيم `WHOP_PRICES_JSON` قد تفرض سعراً على الخطة المجانية أو خارج النطاق | `src/lib/billing/catalog.ts` | `parseWhopPriceOverrideMinor()` يُرجع نتيجة مهيكلة (`ok/value/reason`)، يفرض `0` لخطة `free`، ويحصر الخطط المدفوعة ضمن `[50%, 200%]` ما لم يُفعّل `WHOP_ALLOW_PRICE_PROMO=true` | `tests/v1-1-security-and-contracts.test.ts` | `PASS` | — |
| `V11-BILL-02` | التخفيض إلى Free قد يفشل صامتاً أو يسحب الوصول قبل تأكيد الإلغاء في Whop | `src/lib/billing/provider.ts`, `app/api/billing/route.ts`, `src/components/BillingView.tsx` | `evaluateCancelAtPeriodEndResponse()` و`cancelMembershipAtPeriodEnd()` يعيدان قراءة العضوية ويفشلان مغلقاً (`502`)؛ عند النجاح يُبقي الوصول المدفوع فعالاً حتى نهاية الفترة ويُرجع `HTTP 202` مع `scheduledDowngrade: true, effectiveAt` وتعرض الواجهة الإشعار | `tests/v1-1-security-and-contracts.test.ts` | `PASS` | تأكيد Sandbox حي مع Whop `BLOCKED` (لا يوجد Sandbox key/مستخدم اختبار هنا) |
| `V11-BILL-03` | مطابقة `stock metrics` و`webhook` وفشل المعالجة دون تحديث الحالة | `app/api/billing/route.ts`, `app/api/billing/webhook/whop/route.ts` | مطابقة مقاييس المخزون مع epoch دائم (`2020-01-01T00:00:00.000Z`)؛ تحديث حالة `billing_webhook_events` إلى `'failed'` في `catch` الخارجي؛ fallback إلى `previousMembershipId`؛ توسيع قيد الحالة و`attempt_count` في `0019` | `tests/billing-remediation.test.ts`, `tests/billing-and-quotas.test.ts`, live `POST /api/billing/webhook/whop` unsigned → `400` | `PASS` | إعادة إرسال Webhook حقيقي من Whop Sandbox `BLOCKED` |
| `V11-QUOTA-01` | تعارض مفاتيح idempotency أو تجاهل نقص المخطط في الإنتاج | `src/lib/billing/quota-store.ts`, `app/api/communities/route.ts` | إضافة `IdempotencyConflictError` (`409`) و`evaluateIdempotencyReplay()`؛ فشل مغلق `503` في الإنتاج عند `schema_missing`؛ قفل صفّي `FOR UPDATE` في `join_toggle`؛ منع `rsvp_event` لغير الأعضاء على `!isPublicCommunity(comm)` | `tests/v1-1-security-and-contracts.test.ts`, `tests/launch-readiness-fixes.test.ts` | `PASS` | اختبار سباق حي على DB `NOT_RUN` |
| `V11-STUDIO-01` | غياب بوابة موحّدة لـ Clip Studio عبر مسارات Clips / Twitch / YouTube | `src/lib/billing/entitlements.ts`, `app/api/clips/route.ts`, `app/api/integrations/twitch/sync/route.ts`, `app/api/integrations/youtube/route.ts` | إضافة `evaluateCreatorStudioAccess()` و`hasCreatorStudioAccess()` (تتطلب `accountStatus === 'active'` + دور صانع/ستريمر/أدمن أو اشتراك `creator`/`business` فعّال) | `tests/v1-1-security-and-contracts.test.ts` | `PASS` | — |
| `V11-INT-01` | Twitch EventSub بدون استرداد مهام عالقة أو fallback لحقل broadcaster؛ Twitch Sync يمسح آخر حالة جيدة؛ Discord يسمح بقنوات فارغة؛ GitHub header bug؛ YouTube quota تجميع في الذاكرة | `app/api/integrations/twitch/eventsub/route.ts`, `app/api/integrations/twitch/sync/route.ts`, `app/api/integrations/discord/channels/route.ts`, `app/api/integrations/github/sync/route.ts`, `app/api/integrations/youtube/quota/route.ts` | `503` عند نقص DB/مخطط؛ `received -> processed/revoked/failed` مع إعادة استرداد المهام الأقدم من 5 دقائق؛ حفظ آخر بيانات صالحة مع `degraded/stale/partialErrors`؛ رفض `syncedChannels.length === 0` (`400`)؛ تمرير `effectiveHeaders` في GitHub؛ تجميع `SUM(...)` SQL حسب `userId + dayKey` في YouTube | `tsc`, `eslint`, live `POST /api/integrations/twitch/eventsub` unsigned → `403` | `PASS` (ثابت/توقيع) | اختبارات OAuth/Webhook حية لـ Discord/YouTube/Twitch/GitHub `BLOCKED` |
| `V11-BLENDER-01` | حساب موقوف يمكنه إكمال PKCE أو استخدام grant رفع؛ إعادة استخدام `nonce`؛ إبقاء QA قديم عند رفع جديد بلا `static_blender_bpy` | `src/lib/blender-auth.ts`, `app/api/integrations/blender/oauth/token/route.ts`, `app/api/integrations/blender/upload/route.ts` | فرض `accountStatus === 'active'` قبل استهلاك رمز PKCE وقبل قبول signed upload grant؛ حجز `nonce` ذرياً في `public.blender_upload_grants`؛ قفل `assetProjects` (`FOR UPDATE`)؛ تصفير `qaSource/lastQaReport/polyCount` عند غياب `static_blender_bpy` | `tests/test_blender_extension.py` (5/5), live `POST /api/integrations/blender/upload` unsigned → `401` | `PASS` | تطبيق جدول `blender_upload_grants` عبر `0019` على DB الحية `NOT_RUN`؛ تخزين `access_token` في `auth_pkce.py` لا يزال ملف `session.json` بصلاحيات `0600` (قيد معروف، بدون OS keyring) |
| `V11-OBS-01` | سباق تزامن في جلسات OBS أو تفعيل/إنشاء presets؛ مفتاح مشتق من hostname/username في Bridge | `app/api/integrations/obs/sync/route.ts`, `app/api/integrations/obs/route.ts`, `packages/sidequest-obs-bridge/src/credential-store.js` | معاملات DB مع `FOR UPDATE` و`pg_advisory_xact_lock(71001, user.id)` والتقاط PG `23505`؛ فهرس جزئي فريد في `0019`؛ ترقية التخزين المحلي إلى مفتاح CSPRNG عشوائي لكل تثبيت (`sidequest-obs-vault.key`, `0600`, بادئة `aes2:`) مع توافق قراءة `aes:` | Node smoke test (`OBS_CREDENTIAL_STORE_OK`), `tsc`, `eslint` | `PASS` | عند غياب Electron `safeStorage`، يظل ملف المفتاح بجانب الـ vault على القرص بصلاحيات `0600`؛ اختبار OBS Studio GUI `BLOCKED` |
| `V11-FIVEM-01` | تصنيف حالات موارد FiveM غير صريح، غياب snapshot/dedupe على `/sqreport`، نمو غير محدود لـ `seenOpIds`، تسجيل `txId` قبل فحص `delta`، وإرجاع مراجع الجداول الداخلية مباشرة في Lua | `src/db/schema.ts`, `app/api/integrations/fivem/route.ts`, `packages/sidequest-resources/sq_inventory_audit/server.lua` | تصنيف `active/warning/unknown`؛ دعم `completeSnapshot === true` لوسم الموارد الغائبة بـ `'removed'`؛ دعم `clientEventId`/`Idempotency-Key`؛ ring buffer لـ `seenOpQueue`؛ **(أُصلح في هذه الجولة)** التحقق من `delta` (غير `nil`/غير `NaN`/محدود) قبل `rememberOpId(txId)`؛ نسخ الجداول في `GetRecentLedger()` و`GetAnomalies()` عبر `cloneEntryList()` | `tsc`, `eslint`, `tests/fivem-studio-engine.test.ts` | `PASS` (ثابت) | لا يتوفر `luac` أو `FXServer` للتحقق التشغيلي الحي (`BLOCKED`) |
| `V11-AGENT-01` | Desktop Agent يقبل HTTP غير مشفّر أو يصدق `valid: true` بدون `signedToken` | `packages/sidequest-desktop-agent/src/license-client.mjs` | إضافة `validateBackendUrl()` (HTTPS أو loopback HTTP فقط، بلا بيانات اعتماد مدمجة في الرابط) وفشل مغلق عند غياب `signedToken` | Node ESM smoke test (`DESKTOP_AGENT_URL_OK`) | `PASS` | تغليف Windows EXE `BLOCKED` |
| `V11-DEV-01` | تنفيذ أدوات المطورين مع توكن قديم بعد تعليق الترخيص/الحساب؛ قبول `verify` بدون `DEV_LICENSE_SIGNING_SECRET`؛ تبسيط `SQD-042` ومزاعم `CERTIFIED` في `SQD-100` | `app/api/dev-products/run/route.ts`, `app/api/dev-products/licenses/verify/route.ts`, `src/lib/dev-products/engine/sql-db.ts`, `src/lib/dev-products/engine/automated-testing.ts` | إعادة تحقق حي من `dev_product_licenses.status='active'` و`users.account_status='active'`؛ رفض `verify` بـ `503` قبل حجز أي جهاز عند غياب السر؛ قفل `FOR UPDATE OF l` داخل معاملة؛ حفظ أنواع الأعمدة في `SQD-042`؛ وسم `SQD-091` كـ scaffold؛ استبدال `CERTIFIED` بـ `SELF_DECLARED_OK` في `SQD-100` | `tests/v1-1-security-and-contracts.test.ts`, `tests/dev-tools-100-engine.test.ts`, live `POST /api/dev-products/run` unauth → `401` | `PASS` | `DEV_LICENSE_SIGNING_SECRET` غير مضبوط حالياً في بيئة التطوير الحية (`commerceReady: false`)؛ `SQD-042` مسودة DDL لا تغطي diff الكامل للقيود/الفهارس/FKs |
| `V11-ACCT-01` | حذف الحساب المحلي قد يكتمل رغم فشل حذف المستخدم من Supabase Auth | `app/api/me/route.ts` | `DELETE` يُلغي العملية بـ `503` عند غياب `sbAdmin` أو `502` عند فشل `deleteUser` قبل حذف الصفوف المحلية | `tsc`, `eslint` | `PASS` (ثابت) | اختبار حذف حي على Staging `NOT_RUN` |
| `V11-HEALTH-01` | غياب مؤشرات الجاهزية المفصّلة المطلوبة في §7.4 | `app/api/health/route.ts` | **(أُصلح في هذه الجولة)** إضافة `coreReady`, `databaseReady`, `billingReady`, `commerceReady`, `storageReady`, `integrationsReady`, `missingCommerceTables`, `missingIntegrationTables`, `devLicenseSecretConfigured` مع الإبقاء على كل الحقول السابقة | live `GET /api/health`, `tests/staging-infra-hardening.test.mjs` (`STAGE-INFRA-05`) | `PASS` (`SERVER_VERIFIED`) | — |
| `V11-DB-01` | سياسات RLS واسعة `USING (true)` وغياب قيود تفرد جزئية وجدول `blender_upload_grants` | `supabase/migrations/0019_v1_1_security_entitlement_concurrency.sql` | preflight SQL، `is_sq_active_user()`، تشديد `current_sq_user_id`/`is_sq_staff`/`is_sq_admin` (`SET search_path=public` + `account_status='active'`)، trigger منع تصعيد الصلاحيات، استبدال سياسات RLS المفتوحة، جدول `blender_upload_grants`، أعمدة `issues.client_event_id` و`community_events.idempotency_key`، فهارس التفرد الجزئية الـ4، تعليقات rollback | فحص قراءة/صياغة ومراجعة `STAGE-INFRA-06` | `PASS` (ملف فقط) | تنفيذ SQL فعلي على PostgreSQL / `psql` `NOT_RUN` (لا يوجد `psql` ولا `DATABASE_URL` في CLI) |

---

## 3. مصفوفة API والتكاملات والحصص والأدوار والميزات بعد الإصلاح

| المجال | المسار / المكون | المصادقة / الحماية | التحقق الحي |
|---|---|---|---|
| الصحة والجاهزية | `GET /api/health` | عام (بلا أسرار) | `SERVER_VERIFIED` — `200`, `coreReady: true`, `databaseReady: true`, `billingReady: true`, `storageReady: true`, `commerceReady: false`, `integrationsReady: false` |
| الفوترة والخطط الـ7 | `GET / POST /api/billing` | Bearer + ownership + role-aware catalog + server price only | `SERVER_VERIFIED` — unauth `GET` → `401`, cross-origin unauth `POST` → `401` |
| Webhook Whop | `POST /api/billing/webhook/whop` | Raw-body HMAC + inbox idempotency + failed status tracking | `SERVER_VERIFIED` — unsigned → `400` |
| أدوات المطورين (100 أداة) | `POST /api/dev-products/run`, `/licenses/verify` | Bearer + live DB license & active account check + `DEV_LICENSE_SIGNING_SECRET` fail-closed | `SERVER_VERIFIED` — unauth → `401` |
| الموارد والتنزيلات | `GET /api/resources`, `POST /api/resources/download/[releaseId]` | Fail-closed visibility + storefront redaction + pre-charge availability + idempotency | `SERVER_VERIFIED` — unauth `GET /api/resources` → `200` |
| المجتمعات والأحداث | `GET / POST /api/communities` | `isPublicCommunity` + `FOR UPDATE` + `Idempotency-Key` + restricted RSVP block | `PASS` (وحدة/عقد) |
| Clip Studio | `POST /api/clips`, Twitch `import_clip`, YouTube `send_to_clip_studio` | `hasCreatorStudioAccess()` (active + role أو `creator`/`business`) | `PASS` (وحدة/عقد) |
| Twitch EventSub | `POST /api/integrations/twitch/eventsub` | HMAC signature + `503` unconfigured DB + stale reclaim (>5m) | `SERVER_VERIFIED` — unsigned → `403` |
| Blender OAuth / Upload | `/api/integrations/blender/oauth/token`, `/upload` | PKCE S256 + `accountStatus === 'active'` + atomic `nonce` in `blender_upload_grants` | `SERVER_VERIFIED` — unauth upload → `401`؛ 5/5 Python unit tests |
| OBS Bridge & Sync | `/api/integrations/obs`, `/sync`, `credential-store.js` | `FOR UPDATE` + `pg_advisory_xact_lock` + `safeStorage` / `aes2:` (`0600`) | `PASS` (`OBS_CREDENTIAL_STORE_OK`) |
| FiveM Heartbeat & Lua | `/api/integrations/fivem`, `sq_inventory_audit/server.lua` | Explicit resource state classification + snapshot + `clientEventId` dedupe + bounded `seenOpQueue` + delta-before-txId + cloned getters | `PASS` (ثابت/عقد) |
| Desktop Agent | `packages/sidequest-desktop-agent/src/license-client.mjs` | HTTPS/loopback-only + mandatory `signedToken` | `PASS` (`DESKTOP_AGENT_URL_OK`) |

---

## 4. ترتيب الهجرات (0001–0019) وخطة Preflight / Backfill / Rollback

الترتيب الدقيق للملفات في `supabase/migrations/`:
1. `0001_initial_schema.sql`
2. `0002_rls_and_security.sql`
3. `0003_storage_buckets_and_policies.sql`
4. `0004_supabase_rate_limiting.sql`
5. `0005_fivem_ecosystem_and_storage.sql`
6. `0006_blender_asset_ecosystem.sql`
7. `0007_obs_streaming_ecosystem.sql`
8. `0008_player_pass_and_managed_hosting.sql`
9. `0009_external_integrations_sync.sql`
10. `0010_audit_fixes.sql`
11. `0011_security_admin_billing_quotas.sql`
12. `0012_whop_7_plans_billing.sql`
13. `0013_drop_legacy_rate_limit_overload.sql`
14. `0014_fivem_studio.sql`
15. `0015_fivem_commerce_governance.sql`
16. `0016_dual_product_lines.sql`
17. `0017_connect_growth_studio.sql`
18. `0018_dev_bundle_tier_pricing.sql`
19. `0019_v1_1_security_entitlement_concurrency.sql` **(جديد — لم يُطبّق بعد على DB الحية)**

- **Preflight قبل تطبيق `0019`:** نفّذ استعلامات الفحص المضمّنة في رأس `0019_v1_1_security_entitlement_concurrency.sql` للتأكد من عدم وجود تكرارات متعارضة في `obs_stream_sessions`, `obs_overlay_presets`, `blender_asset_versions`, `community_members`.
- **Backfill:** تعيد `0019` إزالة التكرار وإعادة احتساب `communities.member_count` وتضيف أعمدة nullable (`issues.client_event_id`, `community_events.idempotency_key`) بدون حذف بيانات تشغيلية.
- **Rollback:** يحتوي ذيل `0019_v1_1_security_entitlement_concurrency.sql` على تعليقات SQL جاهزة للتراجع عن الفهارس الجزئية و`blender_upload_grants` والـ trigger عند الحاجة، ويُوصى بأخذ `pg_dump` / snapshot كامل في Supabase قبل التشغيل.

---

## 5. أوامر التشغيل وإعداد Staging

```bash
# 1) تثبيت الاعتماديات
bun install --frozen-lockfile

# 2) ضبط متغيرات البيئة المطلوبة على Staging (بما فيها DEV_LICENSE_SIGNING_SECRET)
cp .env.example .env.local
# املأ: DATABASE_URL, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
# SUPABASE_SECRET_KEY, SESSION_SECRET, INTEGRATION_ENCRYPTION_KEY,
# DEV_LICENSE_SIGNING_SECRET, WHOP_* (Sandbox أولاً)

# 3) تطبيق migration 0019 بعد أخذ نسخة احتياطية
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/0019_v1_1_security_entitlement_concurrency.sql

# 4) تشغيل فحوصات الجودة والاختبارات مع DATABASE_URL
npx tsc --noEmit
npm run lint
bun test tests/*.test.ts
DATABASE_URL="$STAGING_DATABASE_URL" node --test tests/*.test.mjs
python3 -B -m py_compile packages/sidequest-blender-extension/*.py
python3 -B -m unittest tests/test_blender_extension.py -v

# 5) التحقق من البناء الإنتاجي و /api/health
NODE_ENV=production npm run build
curl -sS http://127.0.0.1:3000/api/health
```

---

## 6. نتائج الاختبارات الفعلية القابلة لإعادة الإنتاج

| الأمر | النتيجة المسجّلة | الحالة |
|---|---|---|
| `npx tsc --noEmit` | `TSC_EXIT=0` (0 أخطاء) | `PASS` |
| `timeout 120 npm run lint` | `LINT_EXIT=0` (`eslint .`, 0 أخطاء) | `PASS` |
| `bun test tests/*.test.ts` | `80 pass, 0 fail` (11 ملفاً، 1205ms) | `PASS` |
| `node --test tests/*.test.mjs` | `tests 91, pass 84, fail 0, skipped 7` (8561ms) | `PASS` (الـ7 المتخطّاة `NOT_RUN`) |
| `node --test tests/staging-infra-hardening.test.mjs` (بعد تحديث `/api/health`) | `tests 9, pass 7, fail 0, skipped 2` (`STAGE_TEST_EXIT=0`) | `PASS` |
| `python3 -B -m py_compile packages/sidequest-blender-extension/*.py` | `PY_COMPILE_EXIT=0` | `PASS` |
| `python3 -B -m unittest tests/test_blender_extension.py -v` | `Ran 5 tests in 0.559s — OK` (`PY_UNIT_EXIT=0`) | `PASS` |
| Node smoke: `CredentialStore` (`aes2:` + `0600`) | `OBS_CREDENTIAL_STORE_OK` | `PASS` |
| Node smoke: `validateBackendUrl` | `DESKTOP_AGENT_URL_OK` | `PASS` |
| Live HTTP `GET /` | `HTTP=200` | `SERVER_VERIFIED` |
| Live HTTP `GET /api/health` | `HTTP=200`, `coreReady:true`, `databaseReady:true`, `billingReady:true`, `storageReady:true`, `commerceReady:false`, `integrationsReady:false` | `SERVER_VERIFIED` |
| Live HTTP `POST /api/dev-products/run` (unauth) | `HTTP=401` | `SERVER_VERIFIED` |
| Live HTTP `GET /api/billing` (unauth) | `HTTP=401` | `SERVER_VERIFIED` |
| Live HTTP `POST /api/billing` (unauth, cross-origin) | `HTTP=401` | `SERVER_VERIFIED` |
| Live HTTP `GET /api/resources` (unauth) | `HTTP=200` | `SERVER_VERIFIED` |
| Live HTTP `POST /api/integrations/blender/upload` (unauth) | `HTTP=401` | `SERVER_VERIFIED` |
| Live HTTP `POST /api/integrations/twitch/eventsub` (unsigned) | `HTTP=403` | `SERVER_VERIFIED` |
| Live HTTP `POST /api/billing/webhook/whop` (unsigned) | `HTTP=400` | `SERVER_VERIFIED` |
| `bun install --frozen-lockfile` | `EXIT=0` (من الجولة السابقة) | `PASS` |
| `timeout 60 bun audit` | `29 vulnerabilities (23 high, 6 moderate)` في `esbuild@0.25.12/0.18.20/0.28.2`, `postcss@8.5.35/8.4.31`, `postcss-selector-parser@6.0.10`, `tar@7.5.24` | `FAIL` (اعتماديات transitive — لم يُشغّل `fix --latest` لتفادي كسر التوافق) |
| `NODE_ENV=production npm run build` | ترجم بنجاح في `24.7s` سابقاً ثم تجاوز مهلة `RPC::DEADLINE_EXCEEDED` خلال مرحلة lint/typecheck المكررة؛ لم يُعد تشغيله لتفادي تعليق الحاوية | `BLOCKED` |

### الاختبارات الـ7 المتخطّاة في `node --test` (بسبب غياب `DATABASE_URL` في CLI)
1. `SEC-E2E-05`
2. `SEC-LIVE-06`
3. `PostgreSQL Schema & Live DB Hygiene`
4. `ROLE-MATRIX-02`
5. `ROLE-MATRIX-03`
6. `STAGE-INFRA-03`
7. `STAGE-INFRA-04B`

---

## 7. التدقيق المستقل: ما لم يُغلق بعد (Honest Remaining Gaps)

1. **تطبيق `0019_v1_1_security_entitlement_concurrency.sql` على قاعدة البيانات الحية / Staging:** ما زال جدول `blender_upload_grants` غائباً (`missingIntegrationTables: ["blender_upload_grants"]`).
2. **ضبط `DEV_LICENSE_SIGNING_SECRET`:** مفقود حالياً في بيئة التطوير (`devLicenseSecretConfigured: false`, `commerceReady: false`).
3. **أدوات غير متوفرة في بيئة CLI:** `psql`, `luac`, `docker`, `rustc`/`cargo`.
4. **اختبارات التكامل الخارجية الحية (`BLOCKED`):** Whop Sandbox checkout/renewal/cancel, Discord Bot/OAuth, YouTube OAuth/quota, Twitch EventSub, GitHub App webhooks.
5. **واجهات سطح المكتب والتغليف (`BLOCKED`):** Blender GUI (`bpy` الحقيقي)، OBS Studio، FXServer، تغليف Windows EXE.
6. **مخاطر/قيود معروفة:**
   - `auth_pkce.py` يحفظ `access_token` في `session.json` بصلاحيات `0600` (بدون OS keyring).
   - `credential-store.js` يستخدم ملف مفتاح `sidequest-obs-vault.key` (`0600`) بجانب الـ vault عند غياب Electron `safeStorage`.
   - `SQD-042` مسودة DDL لا تغطي diff الكامل للقيود والفهارس وإعادة التسمية.
   - `bun audit` يُظهر 29 تنبيهاً (23 عالياً، 6 متوسطاً) في اعتماديات transitive/dev (`esbuild`, `postcss`, `postcss-selector-parser`, `tar`).

---

## 8. تفاصيل الأرشيف والملفات المسلّمة (Sections 8–15 Consolidated Reference)

- **أرشيف الإصدار:** `/app/applet/SIDEQUEST_REPAIRED_v1_1.zip` (خارج `/public/downloads/`، يستبعد `.env`, `.env.local`, `node_modules`, `.next`, `.next-dev`, `.git`, `__pycache__`, `*.pyc`, `*.pyo`, `tsconfig.tsbuildinfo`).
- **ملف الباتش والمانيفست:** `/app/applet/SIDEQUEST_V1_1_CHANGES.patch` (يحتوي توثيق غياب V1/baseline + فروق هذه الجولة + manifest SHA-256).
- **ملخص الأمان المحدّث:** `/app/applet/walkthrough.md` (`# Security Summary` قبل `## PoC Verification`).
- **أحجام الملفات و SHA-256:** تُحسب وتُتحقق مباشرةً بعد إنشاء الأرشيف عبر `sha256sum` و`unzip -t` وتُعرض في الرد النهائي للمستخدم.
- **قواعد التسمية الصارمة:** لم يُستخدم `CERTIFIED` أو `PRODUCTION READY` لأي مكوّن غير مختبر حياً. كل نتيجة أعلاه مُرفقة بوسمها الفعلي (`PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` / `CLIENT_REPORTED` / `SERVER_VERIFIED`).
