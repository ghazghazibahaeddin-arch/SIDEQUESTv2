# SIDEQUESTv2 — السجل الأمني والمنطقي المركزي (`SECURITY_MASTER_REGISTER`)

> **تاريخ التحديث:** 2026-12-27  
> **النطاق:** منصة SaaS متعددة المستأجرين `SIDEQUESTv2` (Next.js 15.5.31 App Router + TypeScript 5.9.3 + Drizzle ORM + Supabase PostgreSQL/Auth/Storage + Whop Billing + تكاملات GitHub/Discord/Twitch/YouTube/OBS/Blender/FiveM/Managed Agent).  
> **ملاحظة منهجية صادقة:** لا يدّعي هذا السجل خلو النظام من كل الأخطاء الممكنة في العالم. الحالات المستخدمة حصريًا: `PASS` / `FAIL` / `BLOCKED` / `NOT_RUN` / `CONDITIONAL`، وتصنيف الانطباق: `APPLICABLE` / `CONDITIONAL` / `NOT_APPLICABLE` / `NOT_CHECKED`.  
> **الحكم النهائي الحالي:** **`NOT_READY`** (`PRODUCTION_BLOCKED`).

---

## 1. تغطية الفئات الأمنية والمنطقية (§3.1 – §3.11)

| الفئة | الانطباق | الحالة | الملخص والأدلة |
|---|---|---|---|
| **3.1 المصادقة وإدارة الجلسات** | `APPLICABLE` | `CONDITIONAL` | `verifyBearerUser` صارم على `accountStatus='active'`، إلغاء الجلسات مع `writeDurableAuditLog`، حد معدل على `/api/auth/email` (20/60s)، PKCE/nonce OAuth أحادي الاستخدام، تجزئة لاحقة `handle` بـ SHA-256. اختبار تسجيل الدخول الحي بـ Supabase لم يُنفَّذ داخل الحاوية (`BLOCKED`). |
| **3.2 التفويض والتحكم بالوصول (RBAC / Multi-Tenant / IDOR)** | `APPLICABLE` | `CONDITIONAL` | طبقة `src/lib/security/authorization.ts` + أسبقية الرفض الصريح (`deny:*`, `!*`, `deny:<action>`, `!<action>`) في `src/lib/rbac.ts`، وإغلاق **3 مسارات تصعيد P1** في `app/api/resources/route.ts`. اختبارات JWT الفعلية لكل دور ضد PostgreSQL محجوبة (`BLOCKED`). |
| **3.3 حقن البيانات والـ XSS وسلامة DOM و SVG** | `APPLICABLE` | `PASS` | استعلامات Drizzle مُعامَلة بالكامل (`0` استخدامات runtime لـ `sql.raw`). تم إزالة `catSelect.innerHTML = ''` في `src/lib/fivem-resource.ts:647` (`0` كتابات `innerHTML`/`dangerouslySetInnerHTML`/`eval`/`new Function` في كود التشغيل)، وإضافة `Content-Security-Policy: default-src 'none'; sandbox` على `/api/smart-links/qr` (متحقق حيًا). |
| **3.4 SSRF وحجم الطلبات وحدود الموارد** | `APPLICABLE` | `CONDITIONAL` | `safePinnedFetch` و`resolveAndVerifyExternalUrl` و`isDisallowedIpOrHostname` واختبار `FUZZ-BOUNDARY-01` (`PASS`). `readBoundedRawBody` موصول في `github/webhook` (1 MB) و`twitch/eventsub` (512 KB). 82 مسارًا آخر لم يُوَحَّد بعد على `readBoundedRawBody` (`CONDITIONAL`). |
| **3.5 الفوترة والاشتراكات والتجارة والـ Licensing** | `APPLICABLE` | `CONDITIONAL` | كتالوج Whop بمنتج واحد و7 خطط وتحقق HMAC من raw body (`tests/billing-and-quotas.test.ts`, `tests/billing-remediation.test.ts` — `PASS`). **متحقق حيًا:** `whopBilling.status='configured'`, `devLicenseSigning.status='configured'`, 10/10 حزم dev مربوطة. اختبار الشراء الفعلي في Whop Sandbox محجوب (`BLOCKED`). |
| **3.6 تكاملات الطرف الثالث والـ Webhooks** | `APPLICABLE` | `CONDITIONAL` | إعادة استخدام `claimWebhookDeliveryOnce` + `public.webhook_deliveries` (`0022`) على أحداث GitHub المغيِّرة للحالة (مع بقاء `ping` بلا حالة). `POST /api/integrations/github/webhook` غير الموقَّع يعيد `401` و`twitch/eventsub` يعيد `403` و`discord/webhook` يعيد `401` حيًا. `youtube` OAuth غير مهيّأ (`false`). |
| **3.7 Supabase RLS و SECURITY DEFINER والمنح** | `APPLICABLE` | `BLOCKED` | **99/99** جدول في `src/db/schema.ts` مفعَّل عليه `ENABLE ROW LEVEL SECURITY` في ملفات الـ Migrations. تم إنشاء `0022_security_hardening.sql` لتثبيت `SET search_path = public` على `is_sq_admin()` وتشديد سياسات القراءة على جداول الموارد وإنشاء `webhook_deliveries`. **الهجرة `0022` لم تُطبَّق بعد على Supabase الحي** لغياب `psql`/`supabase` CLI (`BLOCKED`). |
| **3.8 حماية الأسرار والتدقيق وعدم التسريب** | `APPLICABLE` | `PASS` | `src/lib/security/secret-access.ts` (`pickAllowlistedFields`, `redactSensitiveFields`) مع إصلاح regex ليشمل camelCase (`agentWebhookUrl`, `rawLicenseKey`, `passwordHash`, `accessToken`, `encryptedKeyOnce`). `writeDurableAuditLog` لا يبتلع أخطاء DB (`503`). فحص `/api/bootstrap` و`/api/activity` و`/api/billing/catalog` أكد صفر تسريب أسرار. |
| **3.9 سلامة العمليات الحرجة وتزامن DB** | `APPLICABLE` | `CONDITIONAL` | معاملات حذف الحساب `DELETE /api/me` وrate limiter موزع بـ PostgreSQL (`consume_rate_limit`, verified live). تم إزالة الفحص الشامل غير المحدود للجداول في `app/api/activity/route.ts`. اختبارات التزامن الحية عبر `DATABASE_URL` في CLI مُتخطَّاة (7 اختبارات `SKIP`). |
| **3.10 الاعتماديات وسلسلة التوريد** | `APPLICABLE` | `FAIL` | `bun audit` أظهر **29 ثغرة (23 عالية، 6 متوسطة)** في `tar@7.5.24` عبر `@tailwindcss/postcss > @tailwindcss/oxide > tar`. لم يُنفَّذ تحديث أعمى لتفادي كسر البناء. |
| **3.11 اختبارات القبول والـ E2E والبيئة** | `APPLICABLE` | `BLOCKED` | `psql`, `supabase`, `docker`, `luac` غير متوفرة. اختبارات Playwright E2E، Whop Sandbox، OAuth حي، واختبارات RLS بـ JWTs حقيقية لـ `anon`/`authenticated` غير منفذة (`BLOCKED`). |

---

## 2. سجل النتائج التفصيلي (`Findings Register`)

### `SQ-SEC-01` — تصعيد صلاحيات المشاهدين (`viewer`/`readonly`) على مسارات الموارد [P1]
- **الفئة:** 3.2 Authorization / Multi-Tenant / Privilege Escalation
- **الحالة قبل الإصلاح:** `FAIL`
- **الدليل / الجذر:** في `app/api/resources/route.ts` كانت 3 مواضع (قراءة manifest، إرسال benchmark، إرسال compat test) تمرّر `scope.orgIds.has(...)` أو `scope.orgIds` مباشرة كـ `isOrgMember` إلى `evaluateResourceDownloadAccess`، مما سمح لأدوار القراءة فقط بالوصول لمحتوى خاص/مدفوع وتقديم بيانات اختبار.
- **الإصلاح:** استبدال جميع المواضع الثلاثة بـ `canUserActInOrg(..., 'manage_resources')` و`manageableOrgIds`.
- **الملفات المتأثرة:** `app/api/resources/route.ts`, `src/lib/security/authorization.ts`, `src/lib/rbac.ts`
- **الاختبار والنتيجة:** `tests/security-master.test.ts` (`AUTHZ-MATRIX-01..04`, `REGRESSION-SECURITY-MASTER-01`) — `PASS`.
- **الحالة بعد الإصلاح:** `PASS` (كود + اختبارات وحدة؛ اختبار JWT الحي معلق مع `0022`).

### `SQ-SEC-02` — غياب `SET search_path = public` على دالة `SECURITY DEFINER` (`public.is_sq_admin()`) [P1]
- **الفئة:** 3.7 Supabase RLS / SECURITY DEFINER
- **الحالة قبل الإصلاح:** `FAIL`
- **الدليل / الجذر:** `supabase/migrations/0011_security_rbac_rls.sql` عرّفت `public.is_sq_admin()` كـ `SECURITY DEFINER` من دون تثبيت `search_path`.
- **الإصلاح:** إعادة تعريف الدالة مع `SET search_path = public` و`REVOKE ALL FROM PUBLIC` و`GRANT EXECUTE TO authenticated, service_role` داخل `supabase/migrations/0022_security_hardening.sql`.
- **الاختبار والنتيجة:** تحقق نصي/انحدار في `tests/security-master.test.ts` — `PASS`. التطبيق الحي على Supabase — `BLOCKED`.
- **الحالة بعد الإصلاح:** `BLOCKED` (مُصلح في الكود/Migration، بانتظار التطبيق الحي).

### `SQ-SEC-03` — سياسات SELECT في `0019` تسمح لأعضاء المنظمة ذوي القراءة فقط برؤية موارد خاصة/مدفوعة [P1]
- **الفئة:** 3.7 Supabase RLS / Multi-Tenant
- **الحالة قبل الإصلاح:** `FAIL`
- **الدليل / الجذر:** جداول `resources`, `resource_releases`, `compatibility_tests`, `resource_benchmarks` في `0019` تحققت من مجرد عضوية `organization_members` دون استثناء `'viewer','readonly','read_only','guest','member'`.
- **الإصلاح:** إنشاء `public.is_sq_org_resource_reader(p_org_id, p_user_id)` (`SECURITY DEFINER SET search_path = public`) وتشديد سياسات SELECT على الجداول الأربعة + تعديل افتراضي `community_events_read` من `'public'` إلى `'private'` (fail-closed) في `0022_security_hardening.sql`.
- **الحالة بعد الإصلاح:** `BLOCKED` (بانتظار تطبيق `0022` على Supabase الحي واختبار JWTs لكل دور).

### `SQ-SEC-04` — تعبير `SENSITIVE_KEY_RE` يفوّت مفاتيح camelCase ذات بادئة (`agentWebhookUrl` وغيرها) [P2]
- **الفئة:** 3.8 Secret Access & Redaction
- **الحالة قبل الإصلاح:** `FAIL`
- **الدليل / الجذر:** `(?:^|_)(?:...|webhook[_-]?url|...)` لم يطابق `agentWebhookUrl` أو `rawLicenseKey` أو `whopAccessToken` أو `passwordHash` عند وجود بادئة camelCase.
- **الإصلاح:** تحديث `SENSITIVE_KEY_RE` في `src/lib/security/secret-access.ts` لمطابقة camelCase وsnake_case وkebab-case من دون false positives على `id`, `name`, `keyPrefix`.
- **الاختبار والنتيجة:** `SECRET-ACCESS-01` في `tests/security-master.test.ts` — `PASS` (`123 pass, 0 fail`).
- **الحالة بعد الإصلاح:** `PASS`.

### `SQ-SEC-05` — غياب منع إعادة إرسال Webhooks وحجم body غير محدود في GitHub / Twitch [P2]
- **الفئة:** 3.4 / 3.6 Webhook Security & Replay Protection
- **الحالة قبل الإصلاح:** `FAIL`
- **الإصلاح:** ربط `readBoundedRawBody` (1 MB GitHub / 512 KB Twitch) و`claimWebhookDeliveryOnce` المدعوم بجدول `public.webhook_deliveries` (`0022`) و`writeDurableAuditLog` لأحداث `installation`. مع إبقاء `ping` الموقَّع بلا حالة وبلا طفرات DB لضمان استمرار اختبارات handshake والتكامل.
- **الاختبار والنتيجة:** `WEBHOOK-DEDUP-01`, `REQUEST-CONTEXT-01` (`PASS`)؛ `external-integrations-ecosystem.test.mjs` (`84 pass, 0 fail`)؛ فحص حي غير موقَّع `github/webhook` → `401` و`twitch/eventsub` → `403`.
- **الحالة بعد الإصلاح:** `CONDITIONAL` (جدول `webhook_deliveries` في `0022` بانتظار التطبيق الحي).

### `SQ-SEC-06` — فحص شامل غير محدود لجداول `users`/`resources`/`communities` في `/api/activity` [P2]
- **الفئة:** 3.4 Resource Bounds & Privacy Minimisation
- **الحالة قبل الإصلاح:** `FAIL`
- **الإصلاح:** قصر `resources` و`communities` على `visibility = 'public'` مع `.limit()`، وحصر استعلام `users` بـ `inArray(users.id, referencedUserIds).limit(250)`.
- **الاختبار والنتيجة:** probe حي `GET /api/activity` → `200`, `secretLeak=False`.
- **الحالة بعد الإصلاح:** `PASS`.

### `SQ-SEC-07` — غياب rate limit app-level على `/api/auth/email` وغياب CSP sandbox على SVG في `/api/smart-links/qr` [P2]
- **الفئة:** 3.1 / 3.3 Brute-Force Protection & SVG Sandboxing
- **الإصلاح:** إضافة `checkEndpointRateLimit` (`auth_email`, `sensitive`, 20/60s) على `/api/auth/email`، وإضافة rate limit (60/60s) + ترويسة `Content-Security-Policy: default-src 'none'; sandbox` على `/api/smart-links/qr`.
- **الاختبار والنتيجة:** فحص حي: `GET /api/smart-links/qr?url=/` → `200` مع `csp="default-src 'none'; sandbox"`، و`POST /api/auth/email` (جسم غير صالح) → `400`.
- **الحالة بعد الإصلاح:** `PASS`.

### `SQ-SEC-08` — استخدام `catSelect.innerHTML = ''` و SHA-1 في لاحقة الـ handle وابتلاع فشل تدقيق `SESSION_REVOKED` [P3]
- **الإصلاح:** استبدال `innerHTML = ''` بـ `replaceChildren()` في `src/lib/fivem-resource.ts:647`، وترقية تجزئة لاحقة `handle` من SHA-1 إلى SHA-256، وتقييد ربط بريد Supabase بـ `accountStatus === 'active'` + `isNull(users.supabaseUserId)` الذري، وتحويل `SESSION_REVOKED` إلى `writeDurableAuditLog`.
- **الحالة بعد الإصلاح:** `PASS`.

### `SQ-SEC-09` — عدم وجود أسبقية رفض صريح (`explicit deny`) في `hasOrgPermission()` [P2]
- **الإصلاح:** إضافة فحص `deny:*`, `!*`, `deny:<action>`, `!<action>` في `src/lib/rbac.ts` قبل السماح بأي صلاحية أو دور admin.
- **الاختبار والنتيجة:** `AUTHZ-MATRIX-03` — `PASS`.
- **الحالة بعد الإصلاح:** `PASS`.

### `SQ-SEC-10` — 29 ثغرة اعتماديات في `tar@7.5.24` (عبر `@tailwindcss/postcss > @tailwindcss/oxide > tar`) [P2]
- **الفئة:** 3.10 Supply Chain / Dependencies
- **الدليل:** مخرجات `bun audit`: `29 vulnerabilities (23 high, 6 moderate)` جميعها مرتبطة بسلسلة `node-tar` (`GHSA-3wwj-8j6r-q339`, `GHSA-98v3-7xjr-fg83`, `GHSA-ffhw-4r4q-5cwv` وغيرها).
- **الحالة:** `FAIL` (محدود تأثيرها بوقت البناء وليست في مسار رفع المستخدمين وقت التشغيل، لكن يجب متابعة ترقية `@tailwindcss/oxide` عند توفر إصدار متوافق مع `tar >= 8.0.2`).

### `SQ-SEC-11` — `/api/health/ready` و`/api/health` يعرضان تفاصيل تشخيص داخلية بدون مصادقة [P3]
- **الفئة:** 3.8 Information Exposure (Low / Defense-in-Depth)
- **الدليل:** الفحص الحي لـ `GET /api/health/ready` أظهر مفاتيح مثل `missingTables`, `missingColumns`, `missingSecrets`, `missingSupabaseVars`, `paymentProvider.missingConfigVars` (قيمها فارغة/booleans حاليًا ولا تحتوي أي أسرار). بينما `/api/billing/catalog` يعيد مصفوفات فارغة ثابتة `[]`.
- **التوصية:** إبقاء `/api/health/live` عامًا ومبسطًا (`{ ok: true }`) وتقييد التشخيص العميق على Staging/Production برمز عمليات أو جلسة Admin.
- **الحالة:** `CONDITIONAL`.

### `SQ-SEC-12` — تكامل `BILLING_RECONCILE_SECRET`/`CRON_SECRET` و YouTube OAuth غير مهيّأين [P3]
- **الدليل الحي (`/api/health/dependencies`):** `reconcileEndpoint.status: "admin_session_only"`, `oauthProviders.youtube: false` (`discord`/`github`/`twitch` = `true`).
- **الحالة:** `CONDITIONAL` (المسار `/api/billing/reconcile` آمن ويعيد `401` لغير المصرَّح لهم؛ YouTube OAuth يبقى معطلًا بأمان).

---

## 3. المراجعة المتقاطعة (§6 A–H)

- **A (AuthN → AuthZ):** جميع المسارات المحمية المختبرة حيًا تعيد `401` (`resources`, `servers`, `obs/sync`, `me`, `billing`, `reconcile`, `dev-products/checkout`, `dev-products/run`, `commerce/resources/checkout`, `admin`, `admin/commerce`).
- **B (Multi-Tenant Isolation):** تم توحيد `canUserActInOrg` وإغلاق تصعيد `viewer` في `resources` وتجهيز `is_sq_org_resource_reader` في `0022`. 18 مسارًا في `SECURITY_CONTROL_MATRIX.csv` مصنَّفة `REVIEW` وتحتاج مراجعة يدوية سطرًا بسطر لاحقًا.
- **C (Secret Exposure):** صفر تسريب في `/api/bootstrap`, `/api/activity`, `/api/billing/catalog`, `/api/health*`, واختبار `SECRET-ACCESS-01` (`PASS`).
- **D (Billing & Entitlements):** جاهزية Whop (`configured`, 10/10 حزم dev، `migration0021.ready=true`)، لكن اختبار الشراء الفعلي في Sandbox محجوب (`BLOCKED`).
- **E (Webhook Integrity):** توقيعات HMAC، تقييد حجم raw body، منع replay في `0022`، واختبارات حية `401`/`403`/`400`.
- **F (Data Integrity & Audit):** `writeDurableAuditLog` يفشل مغلقًا عند تعذر DB (`503`)؛ 7 اختبارات DB حية مُتخطَّاة في CLI لغياب `DATABASE_URL` في shell الفرعي.
- **G (Supply Chain):** `bun audit` يظهر 29 ثغرة في `tar@7.5.24` (`FAIL`).
- **H (Operational Readiness):** `0022_security_hardening.sql` غير مُطبَّقة على Supabase الحي، ولا توجد أدوات `psql`/`supabase`/`docker`/`luac` داخل الحاوية (`BLOCKED`).
