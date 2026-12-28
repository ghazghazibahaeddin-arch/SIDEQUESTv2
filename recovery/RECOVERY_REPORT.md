# SIDEQUESTv2 — Recovery Report & User Action Playbook

> **تاريخ التقرير:** `2026-12-28T12:00Z`  
> **قواعد صارمة مُلتزَم بها:** لم يُضغط Publish / Republish / Sync / Push / Pull / Restore / Remix / Disconnect / Delete. لم يُمسّ Google Drive أو `.aistudio/` أو قاعدة بيانات الإنتاج. لم تُحفظ أي أسرار في النسخ الاحتياطية أو التقارير.

## 1. الحالة التنفيذية النهائية (بدون ادعاءات زائفة)

| المعيار | الحالة | الدليل |
|---|---|---|
| **`CHAT_HISTORY_RECOVERY`** | **`CHAT_HISTORY_RECOVERY_BLOCKED`** | سجل محادثة AI Studio Build يُخزَّن لدى خوادم Google / Google Drive، وليس داخل `/app/applet`. لا تملك بيئة الحاوية وصولًا إلى Drive أو Browser History أو Google Support. |
| **`PROJECT_CODE_RECOVERED`** | **`LOCAL_BASELINE_VERIFIED` (جزئي حتى مقارنة GitHub وAI Studio ZIP)** | النسخة المحلية (`495` ملفًا، `7,826,805` بايت) حُفظت في `backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip` (SHA-256: `d03170ba4478e623f75ac5a19ae705b835a171c0c29ec6a9622afc88d751e9c8`). إثبات Hash: صفر ملفات مفقودة مقارنة بـ `SIDEQUEST_REPAIRED_v1_2.zip` (`+61` مضاف، `0` محذوف، `41` معدل) وبـ `audit/SHA256SUMS.txt` (`+96` مضاف، `0` محذوف، `18` معدل). |
| **`CONVERSATION_CONTINUITY_PROTECTED`** | **`VERIFIED`** | أُنشئ `AGENTS.md` وذاكرة مشروع دائمة تحت `docs/ai-studio/` و`scripts/project-integrity.mjs` و`scripts/sync-safety-check.mjs` و`scripts/verify-deployment-fingerprint.mjs` وبوابة CI `.github/workflows/sync-safety.yml`. اختبارات الإثبات: `tests/sync-safety.test.mjs` (**12/12 PASS**)، فحص الأسرار (**0 hits**). |
| **`GITHUB_SYNC_VERIFIED`** | **`BLOCKED`** | لا يوجد مجلد `.git` أو وصول GitHub داخل الحاوية. |
| **`DEPLOYMENT_VERIFIED`** | **`FAILED_STALE_DEPLOYMENT`** | `https://networkofgta.ai.studio` ما زال يخدم البناء القديم `oS27_mqugPCIlJAqpjETM` (`503` على `/api/health`، `404` على 7+ صفحات و7+ مسارات API، `0/6` ترويسات أمان). |

> **فصل واضح للمصادر الأربعة:**
> - **(A) ملفات المشروع المحلية (`/app/applet`):** سليمة ومؤمَّنة بنسخة ZIP + Manifest SHA-256.
> - **(B) سجل محادثة AI Studio:** غير قابل للإصلاح أو الاسترجاع من داخل كود SIDEQUEST؛ يحتاج فحص Drive / Browser History / دعم Google.
> - **(C) مستودع GitHub:** غير متاح للفحص من داخل الحاوية (`BLOCKED`).
> - **(D) النسخة المنشورة (`https://networkofgta.ai.studio`):** مثبت أنها قديمة (`oS27_mqugPCIlJAqpjETM`).

## 2. أين تجد الحماية التي بُنيت الآن؟
- `backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip` (+ `.sha256`) — نسخة احتياطية نظيفة خالية من الأسرار أُخذت قبل أي تعديل.
- `AGENTS.md` — قواعد إلزامية تمنع الحذف والكتابة الفوقية والتغييرات الجماعية والنشر/المزامنة التلقائية.
- `docs/ai-studio/` — ذاكرة مشروع دائمة: `PROJECT_CONTEXT.md`, `SESSION_LOG.md`, `STATE_OF_WORK.md`, `SYNC_PROTOCOL.md`, `RELEASE_FINGERPRINT.md`, `RECOVERED_CONTEXT.md`, `OPEN_QUESTIONS.md`, `SYNC_SAFETY_TESTS.md`, `approved-deletions.yml`.
- `scripts/project-integrity.mjs` — فاحص SHA-256 للملفات النصية والثنائية مع استبعاد الأسرار ومجلدات البناء.
- `scripts/sync-safety-check.mjs` — بوابة أمان تمنع الحذف غير المصرَّح به، والحذف الجماعي، وغياب المجلدات الأساسية، والملفات ذات الحجم `0`، وتغييرات migrations غير المراجعة.
- `scripts/verify-deployment-fingerprint.mjs` + `src/lib/build-fingerprint.ts` + `GET /api/version` — بصمة بناء غير سرية تكشف أي نشر قديم تلقائيًا (وتكشف `oS27_mqugPCIlJAqpjETM`).
- `.github/workflows/sync-safety.yml` + خطوة في `.github/workflows/playwright-e2e.yml`.

## 3. Recovery Playbook — خطوات عملية للمستخدم

### الحالة A: اختفت المحادثة فقط لكن ملفات المشروع موجودة
1. **لا تضغط** Remix أو Copy أو Reset أو Disconnect.
2. تحقق أنك مسجَّل بنفس حساب Google (`ghazghazibahaeddin@gmail.com`) وافحص أي Chrome profile آخر استُخدم سابقًا.
3. افتح **Google Drive → My Drive → ابحث عن مجلد `Google AI Studio`** وتحقق من تواريخ التعديل و**Owner** و**Version history**.
4. افحص **Trash** في Drive (للمعاينة فقط — **لا تستعِد أو تحذف بشكل جماعي**).
5. افحص **Browser History** بحثًا عن روابط `aistudio.google.com` القديمة وجرّب فتح الرابط المباشر للمشروع/المحادثة.
6. **مهم:** إذا نزّلت ملفات المحادثة الداخلية من Drive، احتفظ بها كأرشيف **ولا تعِد رفعها إلى AI Studio**.
7. إن لم يظهر السجل في AI Studio أو Drive، افتح بلاغًا لدى دعم Google AI Studio مرفقًا بـ App ID ووقت المشكلة ولقطات شاشة منقحة (دون أي أسرار).

### الحالة B: إذا اختفت ملفات الكود / الـ Workspace
1. لا تطلب من Gemini إعادة بناء المشروع من الصفر.
2. نزّل ZIP من **AI Studio Code tab** (باسم زمني جديد، لا تستبدل أي ZIP سابق).
3. نزّل ZIP من **GitHub** (الفرع الحالي).
4. لا تستعد version قديمة في AI Studio قبل حفظ النسخة الحالية أولًا.
5. قارن المصادر باستخدام: `node scripts/project-integrity.mjs --compare <old.json> <new.json>`.
6. لا تدمج أي ملف مختلف قبل مراجعة `recovery/DIFF_REPORT.md` وموافقتك.

### الحالة C: إذا توقفت مزامنة GitHub (`Failed to check GitHub sync status` أو انفصال الربط)
1. **لا تفصل المستودع عشوائيًا.**
2. خذ ZIP backup من AI Studio + أنشئ فرع backup على GitHub: `backup/pre-ai-studio-sync-YYYYMMDD-HHMM`.
3. افتح **GitHub Settings → Applications → Installed GitHub Apps → Google AI Studio → Configure**، وتأكد من منح **Repository access** للمستودع الصحيح فقط (Contents read/write) ثم احفظ.
4. ارجع إلى AI Studio وأعد فحص الحالة مرة واحدة.
5. إذا انفصل الربط وأصبح AI Studio يعرض **Create new repository** فقط: احتفظ بالـ workspace القديم كأرشيف، ولا تحذف الـ repo، وبعد أخذ backup وموافقتك استخدم **Build + → Import from GitHub** إلى workspace جديد، ثم قارن hashes قبل أي نقل لرابط الإنتاج.

### الحالة D: إذا كانت النسخة المنشورة قديمة (الحالة المثبتة حاليًا على `networkofgta.ai.studio`)
1. لا تضغط Republish قبل إثبات المصدر الذي سيُنشر.
2. تحقق أولًا من الـ commit SHA والـ build source ومطابقتهما مع `backups/SIDEQUEST_LOCAL_BASELINE_20261228-1157.zip`.
3. تأكد أن جميع أسرار الإنتاج موجودة داخل بيئة **Production** (وليس Preview فقط) مع `SIDEQUEST_ENV=production` و`DISCORD_PUBLIC_KEY`، واضبط متغيرات البصمة غير السرية (`APP_BUILD_ID`, `APP_COMMIT_SHA`, `APP_GIT_BRANCH`, `APP_BUILD_TIME`).
4. بعد موافقتك الصريحة والنشر، شغّل فورًا:
   ```bash
   node scripts/verify-deployment-fingerprint.mjs --url https://networkofgta.ai.studio --expected-build <APP_BUILD_ID> --expected-sha <COMMIT_SHA>
   ```
5. ثم افحص `/api/health/live` و`/api/version` و`/api/health/dependencies` وتأكد أن `oS27_mqugPCIlJAqpjETM` اختفى.

## 4. ما المطلوب منك الآن (قبل أي Sync أو Publish)
1. نزّل **ZIP** من AI Studio Code tab وأرسل اسمه وSHA-256.
2. أرسل رابط/اسم مستودع GitHub والفرع وآخر commit SHA (أو نزّل ZIP للفرع).
3. تأكد مما وجدته في Google Drive / Trash / Browser History وChrome profiles.
4. تأكد هل رابط النشر المقصود هو `https://networkofgta.ai.studio` أم رابط آخر.
5. **لن يُنفَّذ أي Sync أو Push أو Publish تلقائيًا حتى تعطي موافقة صريحة بعد المقارنة.**
