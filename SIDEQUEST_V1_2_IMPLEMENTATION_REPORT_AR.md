# تقرير تنفيذ وتدقيق SIDEQUEST — الإصدار V1.2

- **المرجع الأساسي (Baseline):** `SIDEQUEST_REPAIRED_v1_1.zip` (SHA-256 مطابق تمامًا: `6f5fb78308888589c8081514df4f8f8121f81b859d11e86354a9446f28e7a759`).
- **نطاق التعديلات الفعلي مقارنةً بـ V1.1:** 13 ملفًا معدّلًا + ملف اختبار جديد واحد (`tests/v1-2-audit-repairs.test.ts`).
- **الحكم النهائي:** **`NOT READY FOR PRODUCTION`** (بسبب العوائق الخارجية وقاعدة البيانات وتنبيهات الاعتماديات الموثّقة أدناه).

## 1. الإصلاحات الفعلية المنفّذة في V1.2

| # | الملف | الخلل قبل الإصلاح | التغيير المنفّذ | التحقق |
|---|---|---|---|---|
| 1 | `src/lib/resource-access-scope.ts:191` | الموارد ذات `visibility === 'paid'` كانت تختفي كليًا من بطاقات المتجر | السماح بظهور `public` و`paid` كبطاقات منقّحة (`sanitizeResourceForStorefront`) مع بقاء التحميل والـ manifest مقفلين | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 2 | `src/lib/resource-access.ts:65` | قيمة `expiresAt` غير صالحة/تالفة كانت تمر كـ `active` (فشل مفتوح) | إرجاع `'expired'` إذا كانت `expiresAt` غير فارغة وغير قابلة للتحليل (`!Number.isFinite(exp)`) | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 3 | `src/lib/auth.ts:336` | التحقق `if (user.accountStatus && user.accountStatus !== 'active')` يفشل مفتوحًا لو كانت القيمة فارغة | تشديد الشرط ليصبح `if (user.accountStatus !== 'active') return null;` | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 4 | `app/api/resources/route.ts` | افتراضي `visibility: 'public'`، توليد slug بآخر 4 أرقام وقت، استهلاك الحصة خارج transaction، غياب حدود لطول الأدلة وتنقية `githubRepo`، حذف غير ذري، ربط `compatServerId` دون صلاحية، وكشف وجود slug خاص في manifest | افتراضي `'private'` مع `400` لقيمة غير صالحة، لاحقة `crypto.randomBytes(3).toString('hex')`، `consumeWorkspaceQuotaAtomicWithTx` + إدراج داخل `db.transaction`، سقف 20,000 حرف للأدلة وتنقية `githubRepo`، `db.transaction` للحذف، التحقق من ملكية/علنية الخادم، وإرجاع `404` للـ manifest الخاص غير المصرح به | `tests/v1-2-audit-repairs.test.ts` + `tsc` + `eslint` (`PASS`) |
| 5 | `app/api/me/route.ts` | تنظيف حذف الحساب خارج transaction، ومسار إخفاء الهوية لا يصفّر `supabaseUserId` و`emailVerified` و`accountStatus` و`roles` | تغليف عمليات التنظيف داخل `db.transaction`، وإبقاء `delete(users)`/`update(users)` خارجها حتى لا يؤدي خطأ `23503` لإلغاء التراجع، مع تصفير `supabaseUserId: null`, `emailVerified: false`, `accountStatus: 'deleted'`, `roles: ['Player']` | `tests/v1-2-audit-repairs.test.ts` + `DELETE /api/me` (`401` unauth) |
| 6 | `app/api/billing/catalog/route.ts:18-19` | المسار العام غير المصرح يكشف `missingConfigVars` و`missingPlanMappings` (أسماء متغيرات البيئة) | إرجاع مصفوفات فارغة `[]` في المسار العام مع إبقاء مؤشرات `configured` المنطقية | فحص حي `GET /api/billing/catalog` (`PASS`) |
| 7 | `app/api/billing/webhook/whop/route.ts` | فشل إلغاء العضوية السابقة عند الترقية يسجّل audit فقط دون إشعار المستخدم أو حفظ المعرّف للمتابعة؛ وvariant غير معرّف لا يظهر في السجل | حفظ `pendingCancelOldMembershipId` وتفاصيل الخطأ داخل `metadata` وإرسال إشعار `billing_warning` للمالك، وتسجيل `unknownVariantId` في سجل المزامنة عند عدم تطابق الـ variant | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 8 | `app/api/dev-products/run/route.ts:62` | تعطل محدِّد المعدل يرجع `429` بدل `503` | إرجاع `503` عندما يكون `rl.backend === 'unavailable'` | `tests/v1-2-audit-repairs.test.ts` + `POST` unauth `401` |
| 9 | `app/api/integrations/github/sync/route.ts` | خطأ `401` من توكن GitHub App كان يعلّم تكامل OAuth الشخصي كـ `expired`؛ وفشل جلب `releases`/`tags`/`issues` كان يُبلع بصمت | منع إنهاء OAuth عند `verifiedViaApp === true`، وإرجاع `partialFailures` و`partialSync` وتسجيلها في السجل | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 10 | `src/components/BillingView.tsx:408` | تحويل مباشر لـ `json.checkoutUrl` بدون تحقق من البروتوكول | التحقق أن الرابط يبدأ بـ `http://` أو `https://` قبل التحويل | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 11 | `.dockerignore` | لم يستبعد ملفات `*.zip` و`*.patch` ومخرجات `SIDEQUEST_V1_*` | إضافة استثناءات `*.zip`, `*.patch`, `SIDEQUEST_V1_*` لتصغير سياق Docker ومنع تضمين الأرشيفات | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 12 | `.github/workflows/playwright-e2e.yml:75` | تشغيل 4 ملفات اختبار ثابتة فقط بدل كامل ملفات `tests/*.test.ts` | تحديث الأمر إلى `bun test tests/*.test.ts` | `tests/v1-2-audit-repairs.test.ts` (`PASS`) |
| 13 | `packages/sidequest-obs-bridge/tests/obs-ws-v5.test.js:82` | اختبار قديم يتوقع بادئة `aes:` بعد ترقية V1.1 إلى `aes2:` بمفتاح تثبيت عشوائي (كان يفشل في CI!) | تحديث الاختبار ليتحقق من `aes2:` ووجود ملف المفتاح `keyFilePath` | `node --test packages/sidequest-obs-bridge/tests/*.test.js` (`11/11 PASS`) |
| 14 | `tests/v1-2-audit-repairs.test.ts` | غياب اختبارات انحدار مخصصة لإصلاحات V1.2 | إضافة 10 اختبارات سلوكية وثابتة تغطي جميع الإصلاحات | `bun test tests/*.test.ts` (`90/90 PASS`) |

## 2. ملخص التحقق الفعلي
- `npx tsc --noEmit`: **نجح (`exit 0`)**.
- `npm run lint`: **نجح (`exit 0`)**.
- `bun install --frozen-lockfile` / `bun install`: **نجح (`exit 0`)**.
- `bun test tests/*.test.ts`: **90/90 ناجح** (12 ملفًا).
- `node --test tests/*.test.mjs`: **84 ناجح / 0 فشل / 7 متخطاة** (`DATABASE_URL` غير متوفر في CLI).
- `python3 -B -m py_compile` و`unittest tests/test_blender_extension.py`: **5/5 ناجح**.
- اختبارات `sidequest-obs-bridge` و`sidequest-managed-agent`: **11/11 ناجح** + `OBS_CREDENTIAL_STORE_OK`.
- الفحوصات الحية على `http://127.0.0.1:3000`: `/api/health` (`200`)، `/api/billing/catalog` (`200` بلا تسريب أسماء المتغيرات)، `/api/billing` و`/api/integrations/{github,discord}/sync` و`/api/integrations/youtube` و`POST /api/dev-products/run` و`DELETE /api/me` كلها **`401`** بدون مصادقة، و`GET /api/me` يرجع `{"user":null}`.
- `bun audit`: **29 تنبيهًا (23 high, 6 moderate)** في `esbuild` و`postcss` و`postcss-selector-parser` و`tar`.
- `next build --turbopack`: اكتمل التجميع خلال **25.1 ثانية** ثم تجاوز مهلة RPC أثناء مرحلة التحقق من الأنواع والـ lint على حاوية 4GB RAM أثناء عمل خادم التطوير (`BLOCKED`).

## 3. لماذا الحكم `NOT READY FOR PRODUCTION`؟
لأن تطبيق migration `0019` (`blender_upload_grants`) ما زال معلّقًا على قاعدة البيانات الحية، و`DEV_LICENSE_SIGNING_SECRET` غير مضبوط، والاختبارات الحية السبعة لقاعدة البيانات لم تُنفّذ في CLI، إضافةً إلى 29 تنبيهًا في `bun audit`، وغياب اختبارات Whop Sandbox/OAuth الحية وتطبيقات سطح المكتب (Blender/OBS/FXServer) و`psql`/`docker`/`luac` محليًا. راجع `SIDEQUEST_V1_2_BLOCKERS.md` لخطوات الإغلاق المحددة.

## 4. ملاحظة حول الأرشيف النظيف
تم استبعاد ملفات `.aistudio/` الداخلية (32 ملفًا كانت ضمن أرشيف V1.1) و`walkthrough.md` والأسرار و`node_modules` و`.next*` وملفات التسليم اللاحقة، ليضم أرشيف `SIDEQUEST_REPAIRED_v1_2.zip` كافة ملفات المشروع الفعلية النظيفة (**434 ملفًا**).
