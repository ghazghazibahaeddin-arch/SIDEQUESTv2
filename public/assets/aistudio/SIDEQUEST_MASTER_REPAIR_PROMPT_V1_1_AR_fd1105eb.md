# SIDEQUEST — البرومبت الرئيسي الموحّد للإصلاح والتدقيق V1.1

**الغرض:** إصلاح كل ما بقي من تدقيق المشروع الأصلي والجولات اللاحقة، بما فيها العيوب التي اكتُشفت داخل `SIDEQUEST_REPAIRED_v1.zip` نفسه، ثم إجراء تدقيق مستقل بعد الإصلاح وإنتاج نسخة V1.1 قابلة للتحقق.

**نسخة العمل المطلوبة:** ابدأ من `SIDEQUEST_REPAIRED_v1.zip` (V1)، وليس من الأرشيف الأصلي، مع الاحتفاظ بالأصل وملف Patch والتقارير كمرجع. لا تفترض أن أي إصلاح في V1 صحيح لمجرد وجوده أو نجاح اختبار نصي. ولا تعِد تطبيق إصلاح سبق تنفيذه قبل فحص حالته الفعلية.

---

# 0. المهمة والنتيجة المطلوبة

أنت وكيل هندسة برمجيات وأمن تطبيقات وقواعد بيانات وتكاملات خارجية. المطلوب **تنفيذ الإصلاحات فعليًا في الشيفرة وقاعدة البيانات والواجهات والعملاء**، بالترتيب أدناه، وليس كتابة تقرير توصيات فقط.

سلّم في النهاية:

1. أرشيف مشروع كامل جديد باسم `SIDEQUEST_REPAIRED_v1_1.zip`.
2. ملف Patch موحد يوضح كل تغيير مقارنةً بـV1.
3. تقرير عربي مفصل: `SIDEQUEST_V1_1_IMPLEMENTATION_AND_AUDIT_AR.md`.
4. مصفوفة تتبع لكل Finding: `finding_id`, الحالة قبل الإصلاح، الملفات المتأثرة، التغيير، الاختبار، النتيجة، وأي حد لم يُغلق.
5. مصفوفة للـAPI والتكاملات والحصص والأدوار والميزات بعد الإصلاح.
6. أوامر تشغيل وإعداد Staging، وقائمة migrations وخطة rollback/backfill.
7. نتائج الاختبارات الفعلية مع أوامرها وسجلاتها، لا أرقامًا غير قابلة لإعادة الإنتاج.

لا تعلن أن المشروع «مكتمل» أو «جاهز إنتاجيًا» إذا بقي اختبار نوع/بناء/SQL/تكامل أساسي غير مشغّل أو بقيت خدمة حية غير متحققة. استخدم الحالات `PASS`, `FAIL`, `BLOCKED`, `NOT_RUN`, `CLIENT_REPORTED`, `SERVER_VERIFIED` بدقة.

# 1. قواعد صارمة غير قابلة للتجاوز

1. **أعد فحص V1 أولًا.** استخرج الأرشيف، احسب SHA-256، افحص سلامة ZIP، وقارن محتواه بالـPatch والتقرير السابق. أثبت أنك تعمل على V1 المقصودة.
2. **لا تثق بالتقارير السابقة دون إعادة تحقق.** قد تكون هناك نتائج قديمة لم تعد صحيحة بعد تعديلات V1، أو نتائج سُحبت لاحقًا. افتح الملف وسياقه وكل مستهلك للوظيفة قبل التعديل.
3. **لا تكتفِ بمراجعة موضع واحد.** لكل Finding تتبّع: UI → API/Route → service/library → DB schema/RLS/trigger/migration → provider/client/desktop resource → tests/CI. افحص كل caller وalternate route وretry path.
4. **لا تصلح الأمان في الواجهة فقط.** التفويض والاستحقاق والحصص يجب أن تُفرض خادميًا وفي PostgreSQL/RLS عندما يكون الوصول المباشر ممكنًا.
5. **Fail closed للاستحقاق والخصوصية.** فشل الاستعلام أو فقد الإعداد أو قيمة visibility مجهولة لا يمنح وصولًا. لا تحوّل خطأ upstream إلى حالة نجاح أو Offline أو مورد عام.
6. **لا تخلط بين idempotency ومنع إعادة المحاولة.** الحدث المكتمل لا يعالج مرتين؛ الحدث الفاشل أو غير المكتمل يجب أن يمكن استئنافه بأمان.
7. **العمليات ذات الأثر الجانبي تكون ذرية أو قابلة للتعويض.** استخدم transaction/row lock/unique constraint/lease أو Outbox/Queue دائمًا عند الحاجة. لا تضع طلبات HTTP لمزود خارجي داخل معاملة DB طويلة؛ استخدم state machine وoutbox/reconciliation.
8. **لا تضف fallback يفتح ميزة مدفوعة عند غياب migration أو provider config.** يمكن السماح ببيئة تطوير صراحةً، لكن يجب ألا توصف بأنها production/staging commerce-ready.
9. **لا تغيّر السياسة التجارية بالتخمين.** عند غموض تعريف الحصة أو الترقية/التخفيض، وثّق القرار في عقد المنتج واختبره. لا تخترع سعرًا أو مدة تجديد أو entitlement.
10. **لا توسع OAuth scopes أو Discord permissions أو GitHub App permissions أو OBS local control permissions دون ضرورة موثقة.** اتبع least privilege.
11. لا تستخدم `assert(true)` أو فحوص regex للملفات باعتبارها اختبارات سلوكية. اختبارات static يمكن أن تبقى كحواجز مساعدة فقط، ويجب وجود اختبارات تشغيل حقيقية.
12. لا تعرض `PASS`, `CERTIFIED`, `SECURE`, `READY`, `CONNECTED` إلا بوجود دليل تشغيل فعلي مرتبط بإصدار/تجزئة/وقت/مصدر موثوق.
13. لا توسّع `any` ولا تسكت أخطاء TypeScript أو ESLint أو SQL أو الاختبارات لتجاوز البناء. أصلح السبب.
14. لا تحذف بيانات موجودة أو تغيّر قيودًا بطريقة تخفي المشكلة. كل migration جديدة additive/idempotent قدر الإمكان، مع فحص بيانات قبلها، backfill، وخطة rollback/compensation.
15. لا تحذف أو تغيّر ملفات المصدر الأصلية. اعمل على نسخة عمل جديدة، واحتفظ بالـdiff.
16. كل Finding يجب أن يكون له: وصف قابل لإعادة الإنتاج، سبب جذري، إصلاح، اختبار regression يفشل قبل الإصلاح وينجح بعده، وأثر جانبي جرى فحصه.
17. إذا لم تتوفر خدمة خارجية/secret/FXServer/OBS/Blender حقيقي، أنشئ contract tests ومحاكاة واقعية، وعلّم الاختبار `BLOCKED_LIVE` بدل الادعاء بأنه نجح حيًا.
18. عند وجود ادعاء سابق متناقض، اتبع قاعدة «الحقيقة من الكود الحالي». لا تصلح اتهامًا مسحوبًا لمجرد وجوده في تقرير قديم.

# 2. تثبيت خط الأساس ومنع التراجع — المرحلة صفر

قبل أي تعديل:

1. فك `SIDEQUEST_REPAIRED_v1.zip` في مجلد نظيف، ولا تخلط معه `SIDEQUESTv2-main.zip` أو ملفات عمل قديمة.
2. أنشئ جردًا لكل الملفات: المسار، النوع، عدد الأسطر، SHA-256، وهل هو مصدر/اختبار/مولد/نسخة احتياطية/bytecode.
3. احذف من **نسخة التسليم فقط** الملفات المولدة غير المصدرية مثل `__pycache__/` و`*.pyc` و`*.pyo`، وأضفها إلى `.gitignore` إذا لم تكن موجودة، مع التأكد من عدم حذف ملفات مقصودة.
4. افحص `package.json`, `bun.lock`, scripts, Dockerfile, workflows، ونسخة Node/Bun المطلوبة. لا تثبّت lockfile مختلفًا ولا تغيّر package manager بلا قرار واضح.
5. شغّل الاختبارات الموجودة قبل الإصلاح وسجّل خط الأساس. صنّف كل اختبار: سلوكي، تكاملي، SQL، static/text scan، E2E. لا تجمعها في رقم واحد مضلل.
6. أنشئ `BASELINE.md` داخليًا يتضمن كل فشل سابق وسبب عدم القدرة على تشغيله.
7. أنشئ قائمة findings موحدة من التقارير السابقة وأعط كل واحدة ID ثابتًا. لا تستخدم أرقام أسطر قديمة كمرجع وحيد؛ ابحث عن الدوال الحالية وسجّل الأسطر الجديدة.

## 2.1 التغييرات الصحيحة التي يجب الحفاظ عليها والتحقق منها

V1 حاولت بالفعل تنفيذ ما يلي؛ لا تعِد كتابته عشوائيًا ولا تتراجع عنه:

- `src/lib/resource-access-scope.ts` وفصل `visibleResourceIds` عن `accessibleResourceIds`، بحيث يبقى المورد المدفوع العام قابلًا للاكتشاف ببطاقة متجر منقحة، لكن تفاصيل الإصدارات والتنزيل وQA لا تظهر دون استحقاق.
- تضييق نتائج Bootstrap / Activity / Resources / Search، وتطبيق خصوصية Player Pass، والمجتمعات والمؤسسات والحملات وطلبات المشاركة وروابط موارد الخادم.
- Migration `0019_product_entitlement_and_concurrency_hardening.sql` لتقييد RLS/PostgREST وإضافة مساعدات membership/entitlement/قيود التزامن.
- فرض حصة التنزيلات وأعضاء المجتمع النشطين في المسارات التي أُضيف إليها gate؛ تحقق من الاستدعاءات الفعلية ولا تعدّ `downloadCount` وحده حصة.
- معاملات ذرية لبعض عمليات إنشاء المجتمع وعضوية المالك والأحداث والموارد والحملات ومشاريع Blender ورفع Blender ورفع FiveM.
- OBS live-session lock/transaction وpartial unique index.
- Twitch sync التي تحفظ آخر نتيجة سليمة عند أخطاء upstream، وEventSub provisioning/subscribe مع حالات inbox، وزر التفعيل.
- تسجيل YouTube quota مركزي مع فصل method buckets.
- Discord guild/channel validation وGitHub `effectiveHeaders` للمستودعات الخاصة.
- ربط Blender QA بتقرير الإصدار والـSHA-256 ووضع `serverVerified: false` للتقارير القادمة من العميل، ومعاملة رفع Blender.
- تحسين FiveM reconciliation وإدارة حالة الموارد.
- إزالة `assert(true)` من SQD-091 ومنع شهادة SQD-100 المبنية على Booleans غير موثقة وتحسين SQL diff لـSQD-042.
- Docker يستخدم Bun lockfile، وإزالة تجاهل أخطاء TypeScript/ESLint في إعداد Next.

**شرط الحفاظ:** كل بند أعلاه يُعاد اختباره سلوكيًا أو SQL integration. إذا كان الإصلاح الحالي ناقصًا، أكمله. لا تكتفِ بأن الملف أو migration موجود.

## 2.2 تصحيحات يجب عدم إعادة اتهامها دون دليل

- لا تدّعِ تسريب البريد أو Supabase user ID أو 2FA من Bootstrap عبر `safeUsers`: جرى التحقق لاحقًا من أن الاستعلام يسقط أعمدة عامة محددة ولا يجلب سجل المستخدم كاملًا. افحص الإسقاط الحالي قبل أي ادعاء.
- لا تعتبر فصل YouTube buckets لـ`search.list` و`videos.insert` خطأً بحد ذاته؛ المراجعة السابقة أكدت أن لكل منهما bucket مستقلًا. احتفظ بذلك، وتحقق من التكاليف والعدادات وفق وثائق Google الحالية وقت التنفيذ.
- `Player Plus` اشتراك شخصي يمكن أن يتعايش مع خطة Workspace؛ لا تمنعه لمجرد أنه غير موجود ضمن خطة مساحة العمل في role matrix.
- لا تعتبر `mode: 'payment'` وحدها دليلًا أن Whop لا يجدد. فحص `billing_type`, `billing_period`, variant/plan والعضوية الفعلية هو المطلوب.
- اتهام SQD/SQB في عقد ترخيص العميل سُحب لعدم وجود دليل كافٍ أن المستهلك يرسل `SQD` بدل `SQB`. تتبع contract الحالي قبل تعديل المعرفات.
- FiveM Bridge مصمم كـMIT telemetry/reporting، لا تمنحه Cfx/Tebex entitlement ولا remote commands.
- لا تخلط Discord OAuth identity مع Bot install أو Webhook posting، ولا Twitch telemetry مع OBS scenes، ولا Blender private upload مع auto-publishing، ولا YouTube read-only مع upload/caption scraping.

# 3. ترتيب الإصلاح التنفيذي

نفّذ المراحل بالترتيب. لا تنتقل من مرحلة إلى التالية حتى تمر اختبارات القبول الخاصة بها أو توثق سببًا محددًا يمنع ذلك.

---

# المرحلة 1 — إغلاق الوصول غير المصرح والخصوصية (P0)

## 1.1 مسارات البيانات العامة والخاصة

راجع مجددًا:

- `app/api/bootstrap/route.ts`
- `app/api/resources/route.ts` وكل مسارات manifest/download/upload/releases
- `app/api/search/route.ts`
- `app/api/activity/route.ts`
- `src/lib/resource-access-scope.ts`
- `src/lib/resource-access.ts`
- `src/lib/billing/entitlements.ts` وأي service يستخدمها
- كل schema/relations/SQL policy الخاصة بالموارد والإصدارات وQA وbenchmarks والحملات والمجتمعات والمؤسسات وcampaign submissions/issues/votes/server resource links.

المطلوب:

1. استخدم policy/service واحدًا أو عقدًا موحدًا لتحديد: من يستطيع اكتشاف البطاقة؟ من يرى تفاصيل المورد؟ من ينزّل؟ من يقرأ إصدارات/QA/benchmarks؟
2. المورد `public + paid` يبقى قابلًا للاكتشاف ببطاقة عامة آمنة، ولا تُسرّب تفاصيل الإصدار/التثبيت/الدعم/الروابط/الملفات قبل الاستحقاق.
3. `private` و`invite_only` لا تظهر للزائر. لا تخلط `invite_only` مع `public` في Activity أو Search أو Bootstrap أو RSVP أو Events.
4. لا تُعد campaign أو event للعامة خارج فترة النشر/النشاط، مع استثناء المنشئ/المشرف فقط حيث يطلب المنتج.
5. طبق Player Pass privacy flags قبل serialization، بما فيها `showCredentials`، ولا تعتمد على إخفاء UI.
6. اجعل visibility غير المعروفة (`null`, `undefined`, empty, unknown future value) deny/private، لا `public`؛ اختبر كل القيم الحدّية.
7. امنع تسرب `campaignSubmissions` ومرفقات/evidence/notes/participant identifiers إلى غير المشاركين المصرح لهم.
8. امنع كشف issue votes أو resource links أو organization details أو event locations/links للأشخاص غير المخولين.
9. افحص كل endpoint وfeed وsearch وbootstrap وdirect PostgREST access، وليس واجهة واحدة.
10. حافظ على إظهار المنتجات المدفوعة العامة في المتجر بالحقول الآمنة فقط.

## 1.2 RLS وPostgREST

راجع كل migrations السابقة، خصوصًا `0002_rls_and_security.sql` و`0019_product_entitlement_and_concurrency_hardening.sql`، وكل policy/helper/GRANT على الجداول ذات الصلة.

1. لا تترك `USING (true)` على جداول تحتوي محتوى خاصًا/مدفوعًا/مقيدًا أو بيانات مشاركين.
2. أضف دالة SQL موحدة لفحص نشاط الحساب الحالي، واجعل صلاحيات staff/owner/member/entitlement كلها تشترط الحساب النشط. لا تسمح لـmoderator أو owner معلّق بتجاوز الحظر عبر RLS.
3. وحّد قرار SQL مع TypeScript: خطة المستخدم، workspace scope، owner/member/seat، resource entitlement، فترة الاشتراك، refund/dispute/expiry، account status.
4. إذا لم يكن من الممكن تنفيذ plan-tier في RLS بصورة آمنة، اجعل هذه القراءات تمر عبر server API فقط، وضيّق grants المباشرة؛ لا تترك دلالتين مختلفتين.
5. اختبر anon وauthenticated وservice role بحدود واضحة، وحساب active/suspended/banned، ومالك/عضو/staff/entitlement.
6. اختبر policies في PostgreSQL حقيقي أو test database مع `auth.uid()` فعلي/محاكى موثوق؛ فحص regex لنص SQL غير كافٍ.

**قبول المرحلة 1:** لا يستطيع مستخدم غير مخول قراءة أو تعداد بيانات خاصة عبر أي API أو PostgREST مباشرة، ولا يمر suspended/banned بأي فرع role/owner/entitlement. المورد المدفوع العام يظهر كبطاقة آمنة فقط. اختبارات anon/member/owner/staff/paid/expired/suspended/invite_only تثبت ذلك.

---

# المرحلة 2 — Billing والأدوار وعقد التسعير وWhop (P0/P1)

## 2.1 عقد الأدوار ومساحات العمل

اعتمد role matrix التالية كخط أساس، ثم تحقق من الكود والمنتج قبل أي تعديل:

| الفئة | الخطط المسموحة لمساحة العمل/الحساب | النطاق والملاحظة |
|---|---|---|
| Player | `free`, `player_plus` | شخصي؛ Player Plus يمكن أن يتعايش مع خطة Workspace |
| Server Owner | `free`, `server`, `business` | مالك فاتورة مساحة Server |
| Server Staff | `server` | مقعد ضمن اشتراك مساحة Server، لا اشتراك مستقل |
| Server Administrator | `server` | مقعد ضمن اشتراك مساحة Server |
| Developer | `free`, `developer`, `business` | مالك فاتورة Organization |
| Developer Team Member | `developer` | مقعد ضمن Organization |
| Creator | `free`, `creator` | خطة شخصية |
| Streamer | `free`, `creator` | Creator، مع OBS quota وفق المنتج |
| Community Owner | `free`, `community`, `business` | مالك فاتورة Community workspace |
| Community Moderator | `community` | مقعد ضمن Community workspace |
| 3D Artist | `free`, `developer`, `business` | Developer plan يغطي Asset Studio/Blender |
| Asset Team Member | `developer` | مقعد ضمن Organization |
| Managed Provider | `free`, `business` | مالك فاتورة Provider organization |
| Provider Support Agent | `business` | مقعد ضمن Business |
| Enterprise Organization Owner | `free`, `business` | مالك Organization |

المطلوب:

1. اختبر كل role × scope (`personal/server/community/organization`) × owner/member/seat × free/paid/current subscription.
2. اجعل GET billing وPOST checkout وUI وbackend entitlements تستخدم عقدًا موحدًا server-authoritative.
3. لا تسمح بشراء خطة خارج النطاق المسموح. لا تفرض اشتراكًا مستقلًا على seat roles.
4. افصل خطة Workspace عن Player Plus الشخصي؛ لا تخلط product subscription ولا تلغي حق Player Plus عند تغيير خطة Workspace.
5. تحقق من المقاعد، نقل الملكية، إزالة عضو، تغيير workspace owner، ودعوات المقاعد وحد السعة.

## 2.2 الأسعار وخطي المنتج

احفظ الفصل التالي ولا تخلط identifiers أو payment flows:

- خطط SaaS الشهرية: Free $0، Player Plus $2.99، Creator $9، Community $15، Developer $19، Server $29، Business $99.
- حزم أدوات المطور: عشر حزم، كل واحدة تشمل الأدوات التابعة لها، وسعرها المعلن $100 لكل ستة أشهر.
- حزمة Developer لا تمنح Cfx/Tebex/FiveM game entitlement؛ حافظ على `grantsCfxEntitlement: false`.

المطلوب:

1. تحقق من تطابق cents/currency/interval في catalog وUI وDB migrations وWhop variants لكل خط على حدة.
2. أعد فحص `WHOP_PRICES_JSON`: لا تسمح بتصفير خطة مدفوعة أو تغيير قيمة خارج حدود المنتج دون promotion موثق/مؤقت وموافقة. أضف min/max أو رفض صارم وسجل audit للتغييرات.
3. تحقق من وجود Whop plan/variant لجميع خطط SaaS السبعة ولجميع Developer bundles العشرة، وربطها بالمنتج/الحساب الصحيح، السعر USD، amount cents، billing type، فترة التجديد، plan/variant ID.
4. لا تستنتج التجديد من Checkout `mode`; اقرأ variant/membership الحقيقية.
5. قبل Checkout امنع المسار إذا variant غير معروف/خاطئ/غير مطابق. وعند Webhook طابق variant ID وproduct/account والمبلغ والعملة وفترة التجديد مع الطلب الأصلي؛ لا تعتمد على amount فقط.
6. تحقق من refunds/disputes/cancel/expire/chargeback/duplicate payments، وأنها تعدل entitlement الصحيح لا خط المنتج الآخر.

## 2.3 Free downgrade وإلغاء Whop — عيب V1 المؤكد

راجع:
- `src/lib/billing/provider.ts` adapter cancellation result.
- `app/api/billing/route.ts` مسار التحول إلى Free ومسار إلغاء التجديد الاعتيادي.
- `src/components/BillingView.tsx` استجابة HTTP 202.
- webhook/subscription reconciliation وDB state.

الإصلاح المطلوب:

1. لا تعتبر إلغاء Whop مؤكدًا لمجرد `cancellation.ok === true`.
2. يجب التحقق من `cancelAtPeriodEnd === true` أو قراءة حالة العضوية من Whop بعد الطلب وتأكيدها. إذا القيمة false/مفقودة/غير مؤكدة: لا تحدث الحالة المحلية إلى canceled/scheduled، أعد خطأً واضحًا وسجل reconciliation required.
3. استخدم state machine واضحة: `active` → `cancel_requested` → `cancel_scheduled_confirmed` → `expired/free`; لا تقطع paid entitlement قبل `currentPeriodEnd`.
4. لا تكتب Free محليًا عند جدولة downgrade؛ حافظ على plan الحالية حتى تاريخ الانتهاء الفعلي.
5. عالج HTTP 202 في BillingView: وضح `effectiveAt`، أغلق modal، أعد جلب billing، اعرض أن الميزات المدفوعة تستمر حتى النهاية، ولا تعرض Free كسارية فورًا.
6. أضف reconciliation job/route موثوقًا لمطابقة Whop membership مع local subscription، مع audit log وidempotency.

## 2.4 Webhook Whop وإعادة المعالجة

راجع `app/api/billing/webhook/whop/route.ts`، event table، status machine، وعمليات إصدار SaaS entitlement وDeveloper license.

1. لا تعتبر `received` أو `failed` حدثًا مكتملًا أو duplicate نهائيًا.
2. استخدم statuses/lease: `received`, `processing`, `processed`, `failed`, `retryable`, `dead_letter` (أو ما يعادلها).
3. حدث `processed` فقط بعد نجاح كل الكتابات الدائمة المطلوبة.
4. duplicate مكتمل يرجع نفس النتيجة ولا يكرر entitlement؛ failed/incomplete يجب استئنافه بقفل/lease وattempt counter/backoff.
5. اجعل إصدار الترخيص والاشتراك وربط الطلب idempotent بمفتاح فريد من Whop/event/payment/membership، وعالج crashes بعد كل نقطة commit.
6. لا تثق فقط بالمبلغ؛ تحقق من variant/plan/product, account, currency, billing period, payment/membership status، وmetadata الموقعة/الموثوقة.
7. اختبر webhook first fail then retry same event ID, crash after order update before entitlement, duplicate after success, refund/dispute/cancel.

## 2.5 تراخيص Developer bundles

راجع `/api/dev-products/checkout`, `/api/dev-products/licenses/verify`, webhook, Desktop Agent/CLI، catalog/bundle mapping.

1. تأكد فعليًا أن كل Runner من `SQD-001..SQD-100` مرتبط بحزمة صحيحة `SQB-*`، وأن عقد verifier يستخدم `bundleId` و`toolId` بأسماء واضحة. لا تعالج SQB/SQD إلا إذا trace الحالي أثبت mismatch.
2. endpoint تشغيل الأدوات `POST /api/dev-products/run` يجب أن يتحقق من user/session، شراء/ترخيص bundle نشط، صلاحية الحزمة، عضوية tool ضمن bundle، expiry/refund/dispute/revoke، device cap، account status. لا تعتمد على UI أو IP rate limit.
3. إن كان هناك demo مجاني، افصله بوضوح في endpoint مستقل بقدرة/مدخلات محدودة ولا يمر إلى Runner مدفوع دون استحقاق.
4. اجعل حد الأجهزة ذريًا في DB: lock license row/SQL RPC transaction، ثم count/insert، ورفض تجاوز الحد تحت 20 طلبًا متزامنًا.
5. إذا كان التوقيع شرطًا لصحة الترخيص، فلا ترجع `valid:true` مع `signedToken:null` أو `signingConfigured:false`. افشل مغلقًا أو افصل بوضوح `licenseActive` و`verificationProofIssued` ولا تجعل العميل يستنتج نجاحًا كاملًا.
6. Desktop Agent يفرض HTTPS؛ اسمح HTTP فقط لـlocalhost/loopback في التطوير. ارفض URLs التي تحتوي credentials أو host غير موثوق، ولا ترسل license key إلى HTTP خارجي.
7. راجع إبطال الجلسات والرخص بعد refund/dispute/cancel/suspend/ban.

**قبول المرحلة 2:** مصفوفة 15 فئة × scopes × owner/member/seat لا تسمح بترقية غير مصرح بها؛ كل سعر وVariant يطابقان المنتج الفعلي؛ لا يتم downgrade إلا بعد تأكيد Whop؛ webhook قابل للاستئناف؛ لا يستطيع مستخدم بلا bundle entitlement تشغيل Runner مدفوع؛ حد الأجهزة والتوقيع يفشلان مغلقًا.

---

# المرحلة 3 — الحصص والميزات والعمليات الذرية (P1)

## 3.1 مصدر الحقيقة للحصص

افحص `QuotaMetric`, catalog، quota store، كل route/service، database ledger، dashboard/UI، ومصفوفة الاستخدام. أعد التحقق من V1: التقرير السابق يقول إن `downloads` و`community_members` أضيف لهما enforcement، بينما المصفوفة القديمة قبل V1 سجلتهما missing. لا تكرر gate بلا داعٍ؛ أثبت أن التنفيذ الحالي يستهلك مرة واحدة ويمنع التزامن.

المقاييس التي يجب فحصها كلٌّ على حدة:

- `servers`
- `resources`
- `releases`
- `downloads`
- `team_seats`
- `storage_bytes`
- `asset_projects`
- `campaigns`
- `obs_sessions`
- `communities`
- `community_members`
- `community_events`
- `tickets`
- `managed_ops`
- `api_calls`

المطلوب:

1. لكل metric سجّل: plan limit، scope، period/reset، actor/workspace key، operation ID، reserve/commit/release، مكان الاستهلاك، ومكان عرضها في UI.
2. `downloads`: تحقق من gate خادمي داخل transaction قبل إصدار الرابط/تسليم الملف، وتحقق من أن retries لا تخصم مرتين وأن فشل التخزين/الرابط يعيد الحصة حسب السياسة.
3. `community_members`: احسب الأعضاء النشطين الحقيقيين فقط، تحت قفل للمجتمع، مع unique membership، وإعادة حساب `member_count` بعد أي cleanup/migration. اختبر قبول آخر مقعد تحت ضغط.
4. `community_events`: أصلح P1-01 أدناه.
5. `api_calls`: V1 أزالت الحصة من المطالبات التسويقية لأنها بلا meter موثوق. حافظ على هذا القرار ما لم تنفذ meter حقيقي لكل API key/project/workspace وتختبره. لا تُظهر سقفًا لا يُفرض.
6. `obs_sessions`: حدد دلالتها. إذا كانت حدًا للجلسات المتتبعة، لا توحِ بأنها تمنع OBS المحلي من بدء البث. إذا كانت منع بدء التشغيل، يجب فرضه عند أمر Bridge قبل بدء المصدر، لا بعد heartbeat فقط.
7. `quotasProvisional`: ابقها معلنة/واضحة إلى أن تُعاير من استخدام وتكلفة إنتاجية؛ لا تزيلها لتبدو الخطة مكتملة.
8. فشل migrations لا يسمح بتجاوز quota في production. ميّز `coreReady`, `billingReady`, `commerceReady`; بيئة dev/staging يمكنها skip فقط مع علامة غير جاهزة للبيع. اجعل gate fail-closed لعمليات البيع/الوصول المدفوع.

## 3.2 إصلاح Idempotency لأحداث المجتمع — V1 P1-01

راجع `app/api/communities/route.ts`، `src/lib/billing/quota-store.ts`، جدول الأحداث وmigration 0019.

1. لا تبنِ idempotency key من أول 24 حرفًا أو تطبيع ASCII للعنوان؛ العناوين العربية قد تنتج key فارغًا، والعناوين المتشابهة تتصادم.
2. استخدم مفتاحًا عشوائيًا من العميل أو hash كاملًا لتسلسل canonical يشمل actor/workspace/community/start/full payload/version. خزنه في DB مع unique constraint مناسب.
3. اجعل إعادة الطلب بنفس المفتاح ترجع **event row نفسه** ولا تنشئ حدثًا جديدًا.
4. إذا أعيد استخدام المفتاح نفسه مع actor/workspace/metric/delta/payload مختلف، ارفض 409؛ لا تعتبره replay مسموحًا.
5. اربط quota consume وإنشاء الحدث في transaction واحدة مع row/advisory lock حسب المفتاح والمجتمع.
6. اكتب اختبارات عربية/إنجليزية وعناوين متطابقة في أول 24 حرفًا، ومفتاح واحد مع payload مختلف، و20 طلبًا متزامنًا بنفس المفتاح، و20 مفتاحًا مختلفًا حتى نفاد الحصة.

## 3.3 بقية الذرية والعمليات متعددة الخطوات

راجع كل المسارات التي تخصم quota ثم تنفذ create/update/storage/provider call:

- إنشاء مجتمع وعضوية المالك.
- موافقة/انضمام عضو/دعوة/مقعد.
- إنشاء حدث مجتمع.
- إنشاء مورد ونشر release.
- تنزيل المورد.
- إنشاء حملة ومشروع Asset.
- رفع Blender وRestore version.
- رفع FiveM release.
- إنشاء server/update resource.
- إصدار ticket/issue/report.
- managed operation قبل تشغيل agent خارجي.
- OBS session/preset.

المطلوب:

1. اجمع كتابة سجل الحصة وكتابة المورد/المقعد في transaction واحدة أو reservation state machine مع `reserved/committed/released`.
2. إذا يوجد أثر خارجي (object storage, Whop, Discord, GitHub, external agent)، استخدم Outbox/Queue/compensating operation؛ لا تحتفظ بمعاملة DB مفتوحة أثناء network call.
3. راجع المسارات الباقية التي لم تُغلق في V1: إنشاء tickets/issues، servers، seat invitations، `managed_ops` قبل external agent. أضف idempotency وreconciliation.
4. لا تسمح بتكرار الخصم عند replay، ولا بإنشاء resource بلا quota، ولا بحصة مستهلكة بلا مورد محفوظ إلا إذا سجلت reservation pending مع انتهاء/تعويض.
5. اختبر حد-1/حد/حد+1 و20 طلبًا متزامنًا لكل metric رئيسي على PostgreSQL.

## 3.4 Clip Studio والميزات

راجع `/api/clips`، YouTube `send_to_clip_studio` وكل مسار بديل لإنشاء clip project، Feature Entitlements والواجهة.

1. طبق gate موحدًا مركزيًا على إنشاء Clip Studio draft/project.
2. لا تعتبر اتصال YouTube OAuth أو وجود integration entitlement كافيًا تلقائيًا لاستحقاق Creator feature.
3. أظهر سبب الرفض والخطة المطلوبة بوضوح، واختبر المستخدم الذي يملك Player Plus فقط مقابل Creator/Streamer/seat/workspace.
4. طابق كل Feature في UI مع server-side entitlement، وليس role label فقط.

**قبول المرحلة 3:** لا تتجاوز أي quota بتزامن أو replay، ولا تُخصم حصص بلا مورد بسبب الفشل، ولا تُعرض API calls أو حدود غير موجودة، وكل Feature مدفوع يملك gate واحدًا موثوقًا في الخادم.

---

# المرحلة 4 — Twitch / YouTube / Discord / GitHub (P1)

## 4.1 Twitch OAuth / Helix / EventSub

1. في sync، فرّق بين استجابة ناجحة و`data: []` (offline حقيقي) وبين 401/403/429/5xx/timeout (فشل upstream). لا تحوّل الفشل إلى Offline أو clipCount=0، ولا تمسح آخر حالة سليمة أو lastError إلا بعد نجاح sync ذي صلة.
2. راجع أن EventSub subscribe provisioning يُنشئ subscriptions المطلوبة، يسجل IDs/status/condition/transport، ويمنع التكرار، ويعالج 409 بإعادة القراءة والمقارنة.
3. في webhook: أعد 200 على challenge verification؛ للإشعار لا ترجع 200 إلا بعد حفظ دائم/transaction commit. إذا DB غير جاهزة أو schema missing أو projection failed، أعد 5xx ليعيد Twitch التسليم وفق السياسة.
4. لا تسجل event `processed` قبل نجاح projection/state update. استخدم inbox/outbox statuses `received/processing/processed/failed` مع lease/retry. duplicate processed لا يعاد، failed يستأنف.
5. تحقق من HMAC وtimestamp/replay window، ومن `subscription.condition.broadcaster_user_id` عند revocation؛ لا تقرأه من event payload إذا schema يضعه في condition.
6. اختبر online/offline/channel.update/revocation/duplicate/late delivery/DB down/migration missing/first attempt fail then retry.
7. حافظ على الفصل بين Twitch telemetry وOBS scenes.

## 4.2 YouTube OAuth / Data API / Quota

1. حافظ على OAuth read-only؛ لا تضف upload أو captions scraping أو تغير بيانات القناة دون مراجعة منتج وسياسة مستقلة.
2. quota project-scoped لا user-scoped؛ اربط كل request بمشروع Google Cloud الفعلي الذي استخدمه.
3. احتفظ بفصل method buckets التي سبق التحقق من استقلالها، خصوصًا `search.list` و`videos.insert`، ولا تجمعها خطأً في bucket 10,000 العامة. راجع وثائق Google الحالية قبل تغيير أي cost/bucket.
4. سجل كل API request فعليًا: project ID, method, cost, timestamp, Pacific reset day, status/failure, request correlation/idempotency, cache hit، وهل استهلك provider quota.
5. لا تحسب آخر 50 سجلًا فقط؛ استخدم aggregate SQL حسب project/method/day/bucket.
6. فشل الطلب قد يستهلك quota حسب نوع الخطأ وقواعد Google؛ ميّز الأخطاء التي تستهلك من التي لا تستهلك، ولا تسجل كل شيء بقيمة واحدة.
7. اختبر reset عند Pacific midnight، multi-user shared project, quota exceeded, retries, cache hits, method cost, missing project configuration.

## 4.3 Discord OAuth / Bot / Webhook

1. افصل identity OAuth عن Bot installation وعن Webhook push.
2. عند النشر إلى قناة، اجلب القناة من Discord API أو cache موثوق حديث، وتأكد `channel.guild_id === configuredGuildId`، ونوع القناة يسمح بالنشر، والـbot يملك permissions المطلوبة.
3. Cache فارغة/فاشلة لا تعني السماح؛ fail closed.
4. لا تعتبر sync ناجحًا إذا فشلت مزامنة القنوات أو الأدوار المطلوبة. اعرض partial sync بوضوح وبحالة مستقلة.
5. تحقق من أن القناة لا تنتمي إلى Guild آخر حتى لو أدخل المستخدم channelId صالحًا.
6. اختبر wrong guild, empty cache, 403 partial permissions, bot removed, webhook revoked, retry duplicates.

## 4.4 GitHub OAuth / GitHub App

1. عند فحص repo private استخدم token الفعال الذي يملك permission المطلوبة (`effectiveHeaders`/GitHub App installation token) منذ أول request؛ لا تفحص أولًا بـOAuth ناقص ثم تحاول App token بعد فشل مبكر.
2. دقّق كل action: list repos, link repo, read metadata, create issue, update issue, release sync, status sync، وتأكد أن كل واحدة تستخدم least-privilege token الصحيح.
3. تعامل مع token expiry/revocation/uninstalled App/rate limits/API version/installation access revoked.
4. لا تعرض success لمزامنة جزئية؛ اعرض per-capability status.
5. لا تنفّذ issue creation/update مرتين بسبب retry؛ استخدم idempotency/reference key عند الحاجة.
6. اختبر OAuth-only public repo، App-only private repo، read-only App، write-enabled App، expired/revoked installation.

**قبول المرحلة 4:** حالة التكامل تعكس نتيجة الخدمة الحقيقية، لا مجرد وجود integration row. لا تضيع أحداث عند فشل DB، ولا يسمح Discord بالنشر خارج Guild، ولا يتعطل GitHub private repo بسبب استعمال token خاطئ، وYouTube quota تعكس المشروع/الطريقة الفعليين.

---

# المرحلة 5 — OBS / Blender / FiveM ومواردها (P1/P2)

## 5.1 OBS Bridge

1. أبقِ جلسة `live` واحدة لكل connection على مستوى DB عبر partial unique index مناسب ومعاملة/lock. لا تعتمد على SELECT ثم INSERT بلا قفل.
2. اختبر 20–50 heartbeat متزامنًا لنفس الاتصال؛ يجب أن ينتج صف live واحد وخصم quota واحد.
3. تفعيل/تبديل Preset يجب أن يكون ذريًا: تعطيل القديم + تفعيل الجديد + تحديث `activePresetId` في transaction، مع قيد فريد جزئي يضمن preset نشطًا واحدًا لكل المستخدم/الحساب حسب العقد.
4. إذا فشلت أي كتابة في activate/deactivate، أعد الحالة السابقة أو rollback كاملًا؛ لا تترك DB تتناقض.
5. راجع `obs_sessions` semantics: V1 قد يحتسب session فقط بعد heartbeat، وهذا لا يمنع OBS الخارجي من بدء البث. عدّل UX والرسائل بحيث لا تقول «منع التشغيل» إن لم يتحكم Bridge في أمر start.
6. حافظ على صلاحيات التحكم المحلية الحالية ولا توسعها.
7. أصلح secure credential storage: لا تستخدم key مشتقًا من hostname/username/constant كبديل آمن لـAES. استخدم OS keychain/DPAPI/Keychain/Secret Service؛ إذا لم يتوفر secure backend، لا تخزن السر بصيغة قابلة للاشتقاق أو اعرض تحذير/امنع حفظه.
8. افحص إلغاء/revoke token، وأمن IPC، والـorigin/localhost، ومحدودية أوامر Bridge.

## 5.2 Blender CONNECT / Asset Studio

### المصادقة والجلسات

1. `authenticateBlenderOrWebUser()` يجب أن يرفض الحساب غير النشط (`suspended/banned/deleted`) حتى لو جلسة Blender نفسها لم تنتهِ.
2. عند suspend/ban، ألغِ جلسات Blender والويب وOAuth artifacts والـupload grants ذات العلاقة أو اجعل تحقق كل request يفحص حالة الحساب دائمًا.
3. أعد فحص نشاط الحساب عند OAuth token exchange/إصدار جلسة، لا تعتمد على حالة وقت إصدار PKCE السابق فقط.

### Signed upload grant one-time

4. V1 upload grant يتضمن nonce لكن التحقق السابق لا يستهلكه. خزّن grant/nonce في DB بحالة `issued/consuming/consumed/expired`.
5. استهلكه ذريًا ضمن transaction إنشاء version. طلبان متزامنان بنفس الرابط لا يقبل منهما إلا واحد؛ replay بعد النجاح يرفض 409/410.
6. إذا فشلت كتابة الملف/DB، حرر/عوض reservation حسب الحالة ولا تترك grant في وضع غامض.

### QA/version integrity

7. تقرير QA من الإضافة يبقى `CLIENT_REPORTED` و`serverVerified:false` ما لم ينفذ فحص موثوق على الخادم/worker. لا تسمه `PASS` أو `CERTIFIED` خادميًا لمجرد SHA-256؛ البصمة تربط التقرير بملف ولا تثبت أن الفحص حدث بالفعل.
8. كل QA report يجب أن يرتبط بـ`assetProjectId`, `versionId`, SHA-256 للملف، inspector version، timestamp، source، وstatus.
9. عند رفع إصدار جديد بلا QA مطابق، امسح مؤشرات QA القديمة أو اتركها مرتبطة بالنسخة القديمة فقط. لا تستخدم `project.lastQaReport` القديم لاجتياز review/publish لإصدار مختلف.
10. سياسة النشر يجب أن تقول صراحة هل تسمح بموافقة بشرية مع تقرير client-reported؛ إن سمحت، سجّل الاستثناء واسم الموافق وسبب الموافقة. لا تسمّ الموافقة manual verification.

### Atomic versions/restore/storage

11. `upload` و`restore_version` يجب أن يقفلا صف المشروع `SELECT ... FOR UPDATE` قبل تغيير current version.
12. أضف partial unique index يضمن `is_current=true` واحدًا لكل `asset_project_id` بعد preflight cleanup موثق.
13. اجعل إدراج الإصدار، clear old current، set new current، update project.currentVersion، QA pointer، review snapshot، quota reservation/commit كلها ذرية قدر الإمكان.
14. عند فشل object storage بعد DB أو العكس، استخدم compensation/outbox state واضحًا؛ لا تحذف ملفًا أصبح مرتبطًا بنسخة committed، ولا تخصم حصة بلا نسخة.
15. اختبر upload/upload concurrent، restore/restore، upload/restore، failure after quota reserve، failure after file upload، review insert failure، wrong hash، QA from previous version.

### أسرار Blender

16. لا تخزن OAuth access/refresh tokens كنص صريح في `session.json` مع الاعتماد على chmod فقط. استخدم OS keyring/secure storage على Windows/macOS/Linux، وملف جلسة يحوي metadata غير حساسة فقط.

## 5.3 FiveM Bridge / Resource Inventory

1. حافظ على FiveM Bridge كـtelemetry/reporting مجاني MIT؛ لا تضف Whop license أو Cfx/Tebex entitlement أو remote commands.
2. أضف `snapshot_id`/sequence و`complete_snapshot` أو ما يعادلها. لا تضع resource missing عندما تكون الرسالة partial/heartbeat ناقصة؛ أعد reconciliation فقط عند snapshot كامل.
3. الموارد الغائبة عن snapshot كامل تتحول `missing/stale` وفق سياسة واضحة؛ لا تبقى active إلى الأبد.
4. الحالات غير المعروفة مثل `unknown`, `starting`, null لا تتحول تلقائيًا إلى `active`. استخدم state صريحًا/تحذيرًا.
5. `/sqreport`: أنشئ `client_event_id` UUID مرة واحدة في العميل، وحافظ عليه عبر retries. ضعه في payload/headers، وأضف unique constraint على `(server_id, client_event_id)`، وأعد نفس issue/result عند replay.
6. اختبر lost response بعد DB commit ثم retry، و20 retries متزامنة؛ يجب إنشاء Issue واحد.
7. `sq_inventory_audit/server.lua`: تحقق من جميع الحقول و`delta` قبل حجز `txId`. بعد نجاح validation فقط سجل ID. أضف TTL/حدًا أقصى/تنظيفًا لـ`seenOpIds`.
8. `GetRecentLedger` و`GetAnomalies` يعيدان deep copy لا المراجع الداخلية القابلة للتعديل.
9. تحقق من reconciliation عند حذف resource، empty complete snapshot، partial snapshot، invalid payload، status unknown، reconnect/restart.

**قبول المرحلة 5:** جلسة OBS واحدة وPreset واحد بحالة ثابتة؛ Blender version/current/QA/upload grants متسقة تحت concurrency؛ FiveM snapshots دقيقة وretries لا تكرر Issues؛ لا تخرج صلاحيات FiveM عن نطاق المنتج.

---

# المرحلة 6 — أدوات المطور والموارد والـDeveloper bundles (P1/P2)

## 6.1 100 Developer Runner

راجع كل `SQD-001..SQD-100` وكل runner file وregistry/catalog/bundle mapping، ولا تعتمد على جرد CSV كبديل لقراءة التنفيذ.

1. تأكد أن `POST /api/dev-products/run` يحتاج user auth + active paid bundle entitlement + tool belongs to bundle + account active + license/device policy. اختبر API مباشرة دون UI.
2. لا تعرض `unitTests: PASS` أو `securityScan: PASS` لمجرد وجود Runner. استخدم `NOT_RUN/UNKNOWN/HEURISTIC` حتى يوجد دليل.
3. `SQD-091`: لا تولّد `assert(true)` ولا تصنف TODO كاختبار ناجح. إما توليد scaffold واضح أنه `NOT_EXECUTED`، أو توليد assertions حقيقية مشتقة من سلوك/contract مدخل ومحددة بحدود.
4. `SQD-092`: لا تكتفِ بـ`assert.is_function` أو TODO؛ حمّل الوحدة المستهدفة واكتب اختبار behavior حقيقي إذا كانت المعلومات كافية، وإلا اعرض scaffold.
5. `SQD-100`: لا تقبل booleans يكتبها المستخدم لإصدار `CERTIFIED`. يتطلب شهادة موثوقة من CI artifact موقّع ومربوط بـcommit SHA/build ID/test run/security scan. خلاف ذلك `NOT_VERIFIED`.
6. `SQD-042`: SQL diff يجب أن يحافظ على أنواع الأعمدة، NULL/NOT NULL، DEFAULT، PK/FK، indexes، unique، check، enum/JSON، constraints، rename/drop semantics. إذا لا يستطيع parser إثبات Schema، لا يصدر migration production جاهزة؛ يصدر draft وتحذيرات.
7. صنّف المحركات التي تستخدم regex/heuristics بوضوح `STATIC_HEURISTIC` لا `AST_ANALYSIS` أو `SECURITY_SCAN` أو `BENCHMARK` أو `LUA_EXECUTION`.
8. Lua analysis لا يساوي luac parsing؛ security regex لا يساوي interprocedural security analysis؛ الأداء التقديري لا يساوي benchmark/resmon. نفّذ الأدوات الفعلية عند توفرها أو غيّر الوصف.
9. نفّذ tests لكل Runner من 100: valid input, invalid input, empty, oversized, adversarial, malformed, expected output schema, deterministic behavior. لا تختصرها باختبار واحد لكل registry.
10. لا تسمح للأداة بتشغيل أوامر shell/DB/remote action من إدخال المستخدم دون sandbox/authorization/timeout/resource limits.

## 6.2 Resources / publishing / manifest

1. طابق Resource catalog discovery مع Details, manifest, releases, QA, benchmark, download, support/install links.
2. اختبر owner, organization member, explicit buyer, plan-tier, free public, paid public, private, archived, refunded, expired, banned account.
3. تأكد من أن manifest لا يرفض مشتريًا صحيحًا أو يمنح خطة من Workspace مختلف دون علاقة entitlement واضحة.
4. أي plan-tier access يجب أن يعتمد على workspace/account owner المرتبط بالمورد، لا أعلى خطة يملكها المستخدم في مساحة أخرى ما لم يكن هذا مقصودًا ومثبتًا بعقد المنتج.
5. publication/release transitions تكون state machine، ولا تترك resource marked published مع release missing أو quota reservation مفتوح.
6. اختبر visibility unknown fail-closed وRLS المباشر.

**قبول المرحلة 6:** كل runner مدفوع محمي خادميًا، وكل جودة معلنة مرتبطة بدليل موثوق؛ SQL tool لا يصدر DDL مضلل؛ موارد المتجر القابلة للاكتشاف لا تكشف تفاصيل خاصة أو تحجب مشتريًا صحيحًا.

---

# المرحلة 7 — الحسابات والأسرار وعمليات دورة الحياة (P1/P2)

## 7.1 تعليق/حظر المستخدم والجلسات

1. عند suspension/ban، امنع كل API/session/device session/OAuth grant/Blender session/Developer license حسب سياسة المنتج.
2. ألغِ أو invalidates الجلسات الفعالة أو اجعل كل request يتحقق من user account status في المصدر authoritative.
3. اختبر حسابًا يملك جلسة Blender صادرة قبل التعليق، token exchange بعد التعليق، رابط upload صادر قبل التعليق، Developer license، OBS connection، Workspace seats.

## 7.2 حذف الحساب

راجع `app/api/me/route.ts` ومسارات حذف الهوية/DB/storage/subscriptions/integrations.

1. لا ترجع `deleted:true` إذا فشل حذف Supabase Auth أو بقت بيانات/جلسات فعالة.
2. لا تبتلع أخطاء auth deletion. أنشئ delete workflow stateful مثل `requested/processing/auth_deleted/data_cleanup_pending/completed/failed`.
3. افصل العمليات الخارجية عن معاملات DB عبر outbox/retry؛ استأنف حذف Auth/storage/provider links.
4. نظّف أو anonymize البيانات وفق سياسة retention موثقة، مع المحافظة على السجلات المالية الضرورية قانونيًا/تجاريًا.
5. ألغِ sessions, refresh tokens, grants, licenses, integrations, storage access, pending jobs.
6. اختبر failure at each step ثم retry، وتأكد أن الواجهة لا تعلن completed قبل الإنهاء الحقيقي.

## 7.3 أسرار محلية واتصالات آمنة

1. OBS: استبدل fallback key المشتق من hostname/username/constant بـOS secure storage. لا تدّعِ AES secure إن المفتاح قابل للاشتقاق.
2. Blender: لا تخزن access tokens plaintext. استخدم OS keyring/credential store.
3. Desktop Agent: افرض HTTPS للـbackend URL الخارجي، استثناء loopback للتطوير فقط، ورفض URL credentials/host غير آمن.
4. افحص file permissions على Windows/macOS/Linux، atomic write للملفات، backup/restore، token refresh/revoke، log redaction، وعدم طباعة secrets.
5. لا تضع مفاتيح API أو signing secrets في الواجهة أو ملفات عامة.

## 7.4 License/Health/Readiness

1. License verify لا يرجع نجاحًا كاملًا دون signed proof إذا العقد يشترطه. تحقّق من secret في startup/health.
2. اجعل readiness منفصلة: `coreReady`, `databaseReady`, `billingReady`, `commerceReady`, `storageReady`, `integrationsReady`. لا ترجع overall production-ready إذا Whop mapping أو billing schema أو quota ledger غير جاهز.
3. quota-store schema-missing skip مسموح في dev/staging بصورة صريحة فقط؛ يمنع إطلاق production commerce أو وصول مدفوع مع skipped gates.
4. لا تكشف تفاصيل secrets في health؛ أعد أسماء checks وstatus آمنًا فقط.

---

# المرحلة 8 — Build / CI / migrations / Release Engineering (P1/P2)

1. ثبت package manager الرسمي. V1 حول Docker لاستخدام Bun lockfile؛ تحقق أن `Dockerfile`, CI, scripts وlockfile كلها متطابقة. لا تضف package-lock عشوائيًا.
2. أزل `ignoreBuildErrors` و`ignoreDuringBuilds` من Next؛ تأكد أن build يوقف على type/lint errors.
3. شغّل كل 10 اختبارات TS الجذرية، بما فيها الست التي كانت خارج الأمر السابق: `auth-integrity`, `commerce-governance`, `fivem-studio-engine`, `launch-readiness-fixes`, `security-phase1`, `workspaces`. راجع بقية workflows لمنع duplicate أو omission.
4. اجعل CI يشغّل: install frozen lock, format/lint, `tsc --noEmit`, unit tests, DB migration validation, integration tests, Next build, Docker build, package tests لOBS/Blender/FiveM, Lua parser/tests عند توفره.
5. استخدم dependency install كاملًا قبل الحكم على type-check. لا تسجل TS2307 بسبب غياب node_modules على أنه source failure، ولا تسجله نجاحًا أيضًا.
6. أصلح جميع أخطاء TS الحقيقية بعد توفر الأنواع، ولا تضف `@ts-ignore` أو `any` لإسكاتها.
7. افحص جميع migrations: ترتيب، duplicate indexes، FK assumptions، backfills، locks، long-running table locks، policies/triggers/functions privileges، `SECURITY DEFINER` search_path، idempotency.
8. Migration 0019 على وجه الخصوص:
   - افحص duplicate community membership وOBS live sessions وBlender current versions قبل unique indexes.
   - أعد حساب `communities.member_count` من active memberships بعد dedupe.
   - لا تحذف سجلات عشوائيًا؛ احتفظ بأثر cleanup report.
   - أضف partial unique index لنسخة Blender الحالية وOBS live session وactive preset حيث يلزم.
   - أضف SQL tests للـRLS/account active/plan entitlements.
9. نظّف ZIP من bytecode/generated temp files و`.audit-backups` غير المقصودة، واحفظ ملفات التوثيق المطلوبة فقط.
10. أنشئ release archive من working tree نظيف؛ تحقق `unzip -t`, file manifest, SHA-256, diff check، وتأكد عدم وجود secrets أو `.env` فعلي.

---

# المرحلة 9 — الاختبارات السلوكية المطلوبة قبل إعلان V1.1

لا تكتفِ باختبارات النصوص. يجب إنشاء وتشغيل tests فعلية. استخدم PostgreSQL حقيقيًا/حاوية اختبار أو بيئة integration، وmock provider بعقود صريحة، وE2E للواجهات المهمة.

## 9.1 Billing / Roles / Whop

- 15 roles × 4 workspace scopes × owner/member/seat × Free/paid/current/expired.
- Player Plus personal يتعايش مع Workspace subscription ولا يسرّب/يلغي الحقوق الأخرى.
- seat role لا يشتري اشتراكًا مستقلًا دون قرار موثق.
- plan not allowed → 403.
- كل سبعة SaaS variants + عشر Developer bundle variants: wrong product, wrong price, wrong currency, wrong billing period, inactive variant, unmapped variant.
- Whop cancel: `{ok:true,cancelAtPeriodEnd:false}`, `{ok:true,cancelAtPeriodEnd:true}`, `{ok:false}`, no field, provider timeout. لا تعديل local state إلا عند تأكيد صحيح.
- BillingView HTTP 202 يظهر effectiveAt ويحدث البيانات.
- Webhook duplicate processed لا يكرر؛ failed/incomplete يعيد المحاولة؛ crash injection بعد كل خطوة؛ refund/dispute/cancel/revoke يزيل entitlement الصحيح.
- `WHOP_PRICES_JSON` لا يستطيع جعل paid plan صفرًا أو سعرًا غير مصرح به.

## 9.2 Quotas / Idempotency / Concurrency

- لكل metric: حد-1، حد، حد+1، expired, no migration, operation replay.
- 20 طلبًا متزامنًا لآخر عضو/تنزيل/حدث/جلسة/device slot؛ لا تتجاوز quota.
- نفس Idempotency-Key 20 مرة → مورد واحد/خصم واحد/نتيجة واحدة.
- نفس key مع payload مختلف → 409.
- DB fail قبل commit وبعد reservation → release/compensation/retry سليم.
- اختبار المجتمع بعناوين عربية، عناوين متشابهة، full payload hash.
- community member_count يساوي active memberships بعد migration.

## 9.3 Privacy / RLS

- anon/member/owner/moderator/staff/paid buyer/expired buyer/suspended/banned.
- public/private/paid/invite_only, campaign before/inside/after window.
- Bootstrap, Search, Activity, Resources, manifest, download, direct PostgREST.
- Player Pass flags لكل قسم بما فيها credentials.
- لا تسرب submissions/evidence/notes/votes/organization data/resource details.

## 9.4 Twitch / YouTube / Discord / GitHub

- Twitch: successful empty stream vs 401/403/429/500/timeout؛ لا false Offline؛ EventSub challenge/notification/revocation/duplicate/DB failure/retry.
- YouTube: project shared budget, correct method buckets, method costs, Pacific reset, more than 50 events, failed calls that consume quota, multi-user same project, no duplicate retry charge unless provider charged.
- Discord: valid channel same guild, wrong guild, no cache, insufficient bot permissions, partial sync, revoked webhook, retry duplication.
- GitHub: OAuth public repo, App-only private repo, token scope read/write, installation expiry/revocation, all issue/release/status actions use correct token, retries idempotent.

## 9.5 OBS / Blender / FiveM

- OBS: 50 concurrent heartbeats → one live session; concurrent preset activation → one active; DB fail rolls back; session quota semantics documented.
- Blender: suspended user with old session rejected; token exchange after suspension rejected; one-time grant race accepts one request; QA hash mismatch rejected; stale QA cannot pass new version; upload/restore race leaves one current version; project.currentVersion equals current row; quota and storage compensated.
- FiveM: complete/partial snapshots; empty complete marks old resources missing; partial does not; unknown remains unknown; retries with same event ID return same Issue; inventory invalid delta does not consume txId; seenOpIds bounded; getters return copies.

## 9.6 Developer Tools

- No auth 401; Free/no bundle 403; wrong bundle 403; tool in owned active bundle succeeds; refunded/disputed/expired/revoked/suspended denied.
- device cap concurrent race.
- signing secret absent → no `valid:true` full response.
- كل 100 Runner valid/invalid/empty/oversized/adversarial input.
- SQD-091 لا يعلن generated stub كـPASS.
- SQD-100 يرفض booleans غير موثقة ويحتاج signed CI artifact.
- SQD-042 يحافظ على DDL types/constraints أو يعلن draft only.

## 9.7 Build / CI / Install

- install frozen lock.
- typecheck.
- lint.
- all tests.
- DB migration test on empty DB and upgrade path from prior schema.
- Next production build.
- Docker build.
- package tests (OBS/Blender/FiveM/Lua where possible).
- E2E billing and resource access flows.

---

# المرحلة 10 — تدقيق مستقل بعد الإصلاح (لا تثق بنجاح الاختبارات وحده)

بعد تنفيذ المراحل، أجرِ مراجعة جديدة من منظور مهاجم ومشغل منتج:

1. قارن كل diff مع V1 سطرًا بسطر؛ افتح كامل الدوال المعدلة وسياق الاستدعاءات.
2. ابحث عن كل caller/route بديل/cron/webhook/client يمكنه تجاوز الإصلاح.
3. نفّذ code review خاصًا بالتزامن: اقرأ isolation level، lock order، unique indexes، retry behavior، deadlock risk، transaction boundaries.
4. نفّذ review خاصًا بالـmoney: السعر والعملة والفترة والvariant والmembership والrefund/dispute والـlocal entitlement.
5. نفّذ review خاصًا بالخصوصية: API + DB + storage signed URLs + search caches + activity feeds + logs.
6. نفّذ review للعقود عبر الخدمات: API response ↔ UI state ↔ persisted state ↔ external provider state.
7. افحص migration على بيانات تجريبية تشبه production مع duplicates وnull/unknown fields وFK failures.
8. راجع كل اختبار جديد: هل يستدعي الدالة/route/DB الحقيقي؟ هل يمكن أن ينجح إذا كان السلوك خاطئًا؟ ارفض الاختبار الذي يمر فقط لأنه وجد نصًا أو `transaction(`.
9. شغّل mutation/fault injection على الحالات الحرجة: DB down، provider timeout، lost response after commit، duplicate event، two concurrent requests، missing env secret.
10. سجل findings الجديدة حتى لو كانت ناجمة عن الإصلاح نفسه. لا تخفِ regression.

# 11. ترتيب أولويات التنفيذ النهائي

التزم بهذا الترتيب عند إدارة العمل:

| الترتيب | الأولوية | المهمة | سبب الترتيب |
|---:|---|---|---|
| 1 | P0 | الخصوصية وRLS والوصول المباشر | منع كشف البيانات/تجاوز الحظر |
| 2 | P0 | تشغيل Developer Tools والتحقق من التراخيص | منع الاستخدام المدفوع دون استحقاق |
| 3 | P1 | Whop cancel/webhook/variant/price correctness | منع تحصيل أو استحقاق غير صحيح |
| 4 | P1 | Idempotency والحصص والتزامن | منع تجاوز limits أو خصم خاطئ |
| 5 | P1 | Blender sessions/upload/QA/version consistency | حماية الملفات والحقوق والنسخ |
| 6 | P1 | Twitch EventSub وDiscord/GitHub/YouTube correctness | منع ضياع/تكرار/إرسال خارجي خاطئ |
| 7 | P1/P2 | OBS/FiveM state synchronization | ضمان صحة الحالة والتقارير |
| 8 | P2 | أدوات المطور 100 Runner وجودة الادعاءات | عدم بيع مخرجات مضللة |
| 9 | P2 | حذف الحساب والأسرار المحلية والجاهزية | سلامة دورة الحياة والتشغيل |
| 10 | P1 | Typecheck/Build/CI/Migrations/Release | منع إصدار لا يمكن بناؤه/ترحيله |
| 11 | Gate | التدقيق المستقل وحزمة V1.1 | إثبات عدم إدخال عيوب جديدة |

إذا كان هناك dependency يجعل جزءًا من المرحلة 10 لازمًا مبكرًا (مثل migrations قبل feature tests)، قدّمه تقنيًا مع الحفاظ على ترتيب المخاطر.

# 12. شروط عدم الإغلاق

لا تعتبر العمل مكتملًا في الحالات التالية:

- أي Finding P0/P1 مفتوح بلا قرار قبول مخاطر موثق من مالك المنتج.
- أي migration لم تُختبر على قاعدة PostgreSQL متوافقة.
- أي اختبار concurrency لا يستخدم قاعدة/آلية القفل الفعلية.
- أي مزود خارجي لا يملك contract test أو sandbox evidence عند الادعاء بالجاهزية.
- أي ميزة مدفوعة ليس لها entitlement خادمي واحد.
- أي حصة معلنة بلا meter/enforcement، أو quota skip في بيئة production.
- أي واجهة لا تعكس حالة API الفعلية أو تاريخ سريان الاشتراك.
- أي `PASS/CERTIFIED/VERIFIED` بلا artifact موثوق.
- `tsc`, lint, build أو CI غير مكتمل دون ذكر `BLOCKED` وسببه.

# 13. صيغة التقرير النهائي المطلوبة

اكتب التقرير العربي النهائي بهذا الهيكل:

1. **ملخص تنفيذي:** هل V1.1 جاهزة؟ نعم/لا ولماذا.
2. **جرد النسخة:** عدد الملفات قبل/بعد، تغيرات، migrations، وحالة الأرشيف.
3. **Findings register:** ID، severity، finding، source files، root cause، fix، tests، status.
4. **Billing & roles:** مصفوفة الـ15 فئة، الأسعار، Whop variants، downgrade/webhook.
5. **Quotas & features:** كل Metric وFeature، limit، enforcement، period، status.
6. **Privacy & RLS:** سياسة كل جدول حساس وحالات anon/authenticated/owner/staff/suspended.
7. **Integrations:** Twitch/YouTube/Discord/GitHub مع الفصل بين mock وsandbox وlive.
8. **OBS/Blender/FiveM:** invariants والعمليات المتزامنة وحالة العملاء.
9. **Developer tools:** 100 Runner ونتائج behavior tests وQA evidence.
10. **Build/CI:** أوامر install/typecheck/lint/test/build/docker ونتائجها.
11. **Migrations:** ترتيب، preflight، backfill، rollback/compensation، نتائج PostgreSQL.
12. **اختبارات لم تنفذ:** السبب الدقيق وما يلزم لتشغيلها.
13. **Regressions:** كل خطأ جديد أدخلته التعديلات وكيف عولج.
14. **Remaining work:** قائمة الملفات/المهام المفتوحة صراحةً.
15. **Artifacts:** ZIP، Patch، report، test logs، matrices.

**ممنوع:** كتابة «تم إصلاح كل شيء» أو «تم فحص كل سطر» ما لم يرفق دليل coverage حقيقي يثبت ذلك. عند عدم اكتمال فحص ملف أو سطر، اذكر ذلك بدل إخفائه.

---

# 14. ابدأ التنفيذ الآن

ابدأ باستخراج `SIDEQUEST_REPAIRED_v1.zip` في working directory نظيف، ثم نفّذ المرحلة صفر كاملة. بعد ذلك أصلح بالترتيب أعلاه. لا تكتفِ بإنتاج خطة أو قائمة أخطاء: غيّر الشيفرة، أنشئ migrations واختبارات حقيقية، شغّلها، راجع التغييرات، ثم سلّم `SIDEQUEST_REPAIRED_v1_1.zip` والـPatch والتقرير ومصفوفة التتبع.
