# SIDEQUEST — التدقيق الشامل للتكاملات والميزات والتنقل وأدوار المستخدمين

**الأرشيف المستهدف:** `SIDEQUESTv2-main (4).zip`  
**SHA-256:** `8412f3229288318eda8da4cad89a598313205216f5d04172c09805ecea8a502b`  
**تاريخ التدقيق:** 31 ديسمبر 2026  
**النسخة التي فُحصت:** المصدر المستخرج في `SIDEQUESTv2-main`، وليس نسخة منشورة متصلة بخدمات الإنتاج.

> هذا التقرير يجمع نتائج الجولات التي بدأت مباشرة بعد رفع الأرشيف الثاني، ويرتبها بحسب أول ظهورها في جولات التدقيق، ثم يضيف نتائج التعمق الأخيرة في مركز التكاملات والتنقل. أزيلت التكرارات، وصُححت النتائج التي ثبت لاحقًا أنها أُصلحت. أرقام الأسطر تشير إلى النسخة المذكورة أعلاه، ويجب إعادة مطابقتها إذا تغيرت الملفات قبل التنفيذ.

## حدود التحقق

- تم فحص مسارات الواجهة وAPI وDrizzle/SQL وملفات الحزم ذات الصلة بالتكاملات والميزات المذكورة.
- فحص صياغة TypeScript/TSX: 326/326. هذا ليس Typecheck دلاليًا.
- فحص صياغة JavaScript/MJS: 37/37.
- فحص Python AST: 7/7.
- اختبارات OBS Bridge وManaged Agent: 11/11 ناجحة.
- اختبارات Blender المحلية: 5/5 ناجحة.
- مجموعة MJS: 17/65 نجحت، و48 لم تُشغّل بسبب اعتماديات/محمل TypeScript غير متوفر. لا أصنف هذه الـ48 كأخطاء منتج مثبتة.
- لم يُنفذ Next Build أو Typecheck كامل أو E2E حي مع Supabase/Whop/Discord/Twitch/YouTube/GitHub/FXServer. لا توجد بيانات إنتاج أو حسابات مزودين في هذه البيئة.
- لم تُعدّل ملفات المشروع ولم تُنفذ عمليات نشر أو فصل أو دفع حقيقية.

---

# الجزء الأول — التسلسل الزمني للأخطاء منذ رفع الأرشيف الثاني

## الجولة الأولى: التدقيق العام للنسخة الثانية

### 1. [P0] حزم التنزيل العامة لا تطابق مصدر الإضافات الحالي
**المواضع:**
- `scripts/build-packages.mjs:44–101`
- `public/downloads/sidequest-fivem.zip`
- `packages/sidequest/server.lua`, `packages/sidequest/config.lua`
- `public/downloads/sidequest-obs-bridge.zip`
- `packages/sidequest-obs-bridge/src/main.js`, `credential-store.js`
- `public/downloads/sidequest-blender-extension.zip`
- `packages/sidequest-blender-extension/blender_manifest.toml`

**ما يحدث:** محتويات ZIP المنشورة تختلف عن ملفات `packages/` الحالية. حزمة FiveM لا تحمل آخر `server.lua/config.lua`، وحزمة OBS تحمل ملفات أقدم، وحزمة Blender تضع `blender_manifest.toml` داخل مجلد الإضافة بدل جذر الأرشيف الذي تتطلبه صيغة Blender Extension. 

**الأثر:** قد يصلح المطور المصدر بينما يثبت المستخدم نسخة قديمة أو حزمة غير صالحة؛ لذلك لا تصل ميزات مثل `/sqready` وMoment Desk وتعديلات Blender إلى العميل.

**الإصلاح الصحيح:** اعتماد `packages/` مصدر حقيقة وحيد. اجعل CI يعيد توليد حزم `public/downloads`، ثم يفك كل ZIP آليًا ويتحقق من manifest والمسارات وSHA-256 ومقارنة الملفات المصدرية. امنع النشر عند أي اختلاف. لا تجعل سكربت البناء يعيد كتابة مجلد مصدر من قالب أقدم.

### 2. [P1] فحص Health لا يتحقق من migrations الجديدة
**الموضع:** `app/api/health/dependencies/route.ts:29–89,102–167`

**ما يحدث:** الفحص يعرف migrations أقدم (0021/0022) ولا يتحقق من متطلبات 0023–0029 التي تعتمد عليها Rally وSquad Pass وBuild Story وOBS وFiveM. كما أن `ok` مرتبط بإمكانية الوصول لقاعدة البيانات أكثر من اكتمال مخطط الميزات.

**الأثر:** Health قد يقول إن النظام سليم بينما أول طلب لميزة جديدة يفشل بجدول أو عمود مفقود.

**الإصلاح:** إنشاء Schema Readiness Registry يربط كل ميزة بالجداول والأعمدة والفهارس المطلوبة، ويُظهر `ready/degraded/blocked`. اجعل HTTP health غير ناجح عند نقص migration إلزامية، وأضف اختبارات مخطط عند كل حد ترحيل.

### 3. [P1] FIXLOOP يخلط Watchers مع أصوات Me Too
**المواضع:**
- `supabase/migrations/0024_prompt2_billing_and_upload_safety.sql:29–37`
- `src/db/schema.ts:837–844`
- `app/api/issues/route.ts:984–1029,1104–1117,1207–1210,1441–1442`
- `src/components/FixloopView.tsx:563–598`

**ما يحدث:** Migration أنشأت `issue_watchers`، لكن Drizzle/API والواجهة تستمر في استخدام `issue_votes.watchUpdates` وتحتسب كل صفوف `issue_votes` أصواتًا.

**الأثر:** متابعة البلاغ ترفع رقم المتضررين، فتتغير أولوية الإصلاح وبياناته بصورة غير صحيحة.

**الإصلاح:** إضافة جدول Watchers إلى Drizzle واستعماله للمتابعة فقط، والإبقاء على `issue_votes` للتصويت الصريح. انقل المتابعات القديمة بترحيل دون حذف الأصوات الحقيقية، واختبر أن `watchOnly` لا يزيد `voteCount`.

### 4. [P0] تخفيض الاشتراك يُخزن ويُعالج كترقية فورية
**المواضع:**
- `app/api/billing/route.ts:826–865`
- `app/api/billing/webhook/whop/route.ts:679–713,846–903`
- `src/components/BillingView.tsx:1174–1185`

**ما يحدث:** واجهة Billing تميز Downgrade بالسعر، لكن الخادم يحول تغييرات الخطة غير الأولية إلى `orderType='upgrade'`. الـWebhook لا يطبق `effectiveTiming: period_end_scheduled` المخزن في metadata.

**الأثر:** تخفيض متوقع لنهاية الفترة قد يتحول إلى Checkout/اشتراك جديد فوري، مع احتمال تداخل الفترات أو تحصيل غير متوقع.

**الإصلاح:** حفظ `changeKind` الحقيقي كقيمة مستقلة، وجدولة downgrade في سجل تغيير واضح مع `effectiveAt=currentPeriodEnd`. لا تنشئ Checkout جديدًا عند تخفيض نهاية الفترة ما لم تعتمد سياسة proration معلنة. نفّذ التغيير عند موعده بمصالحة موثوقة، واختبر عدم وجود اشتراكين نشطين.

### 5. [P1] أعمدة Lease لـTwitch EventSub أضيفت ولم يستخدمها المعالج
**المواضع:**
- `supabase/migrations/0024_prompt2_billing_and_upload_safety.sql:39–43`
- `app/api/integrations/twitch/eventsub/route.ts:90–196`
- `src/db/schema.ts` تعريف `twitchEventSubEvents`

**ما يحدث:** أضيفت `lease_owner`, `lease_generation`, `lease_expires_at` لكن المعالج لا يطالب بملكية/جيل عند الحجز أو التحديث النهائي.

**الأثر:** عامل متأخر قد يكتب بعد أن استلم عامل آخر الحدث.

**الإصلاح:** Claim ذري يحدد owner وجيلًا متزايدًا ووقت انتهاء، وكل UPDATE/FAIL مشروط بنفس القيم. أضف اختبار عاملين متنافسين وتأخيرًا اصطناعيًا.

### 6. [P1] Migration تضيف عدادات OBS ومعرّف جلسة لكن Drizzle/Sync لا يحفظها
**المواضع:**
- `supabase/migrations/0024_prompt2_billing_and_upload_safety.sql:21–27`
- `src/db/schema.ts:994–1012`
- `app/api/integrations/obs/sync/route.ts:119–163,165–195`

**ما يحدث:** الأعمدة `session_uuid` ومجاميع/عدادات FPS وBitrate لا تظهر كاملة في Drizzle ولا تُكتب على كل UPDATE. كما أن UUID الذي ينشأ عند فتح جلسة لا يُحفظ كهوية ثابتة للجلسة.

**الأثر:** متوسطات OBS قد لا تكون تراكمية صحيحة، ومعرف الجلسة لا يحمي من خلط القياسات أو احتساب الجلسات.

**الإصلاح:** توحيد schema SQL/Drizzle، واعتماد session UUID من حدث بداية البث، وكتابة aggregates وsample counts ذريًا. اختبر عينات متعددة وإعادة إرسال العينة نفسها.

### 7. [P1] OBS Moment Desk يتجاهل الجلسة المختارة
**المواضع:**
- `src/components/obs/ObsMomentDeskPanel.tsx:116–137,237–255`
- `app/api/integrations/obs/markers/route.ts:111–120,150–171`

**ما يحدث:** الواجهة تغيّر الجلسة المعروضة، لكنها لا ترسل `selectedSessionId` عند إنشاء Marker. الخادم يختار أحدث OBS connection وأحدث session حية.

**الأثر:** Marker يربط بتوقيت/فيديو جلسة أخرى.

**الإصلاح:** إرسال `connectionId` و`sessionId` المختارين، والتحقق من ملكيتهما وحالتهما على الخادم، ورفض العملية إذا انتهت الجلسة بدل اختيار جلسة مختلفة تلقائيًا.

### 8. [P2] Marker الويب لا يستخدم Idempotency ثابتًا
**المواضع:** `src/components/obs/ObsMomentDeskPanel.tsx:116–137`, `app/api/integrations/obs/markers/route.ts:150–157`

**ما يحدث:** مسار الويب يولد مفتاحًا عشوائيًا داخل الخادم لكل طلب، لذلك إعادة الطلب بعد Timeout تنشئ Marker آخر.

**الأثر:** تكرار لحظة في قائمة المحرر.

**الإصلاح:** أنشئ UUID في الواجهة لكل محاولة منطقية، احتفظ به عند Retry، وفرّض Unique Constraint مع المستخدم/الجلسة. لا تولد مفتاحًا جديدًا لإعادة المحاولة نفسها.

### 9. [P2] روابط OBS المنتهية تظهر كأنها Active
**المواضع:** `app/api/integrations/obs/shares/route.ts:27–45`, `src/components/obs/ObsMomentDeskPanel.tsx:326–346`

**ما يحدث:** GET يستبعد الملغاة فقط ولا يستبعد `expiresAt <= now`، والواجهة تسمي القائمة Active Share Links.

**الأثر:** يضغط المستخدم رابطًا منتهيًا ويظن أن النظام لم ينشئه أو أن المشاركة معطلة.

**الإصلاح:** فلترة الروابط النشطة بالانتهاء والإلغاء، وإظهار Expired وRevoked وActive منفصلة.

### 10. [P1] حالة FiveM Connected قد تعتمد على Owner Diagnostic
**المواضع:**
- `app/api/integrations/fivem/route.ts:103–129,219–239`
- `src/lib/integrations-hub.ts:138–174`

**ما يحدث:** GET العام يحتسب أحدث heartbeat دون استبعاد `metadata.authSource='owner_diagnostic'`، بينما `test_connection` يستبعده.

**الأثر:** لوحة FiveM قد تقول Connected مع أن مورد FXServer الحقيقي لا يرسل نبضة.

**الإصلاح:** مصدر واحد لحساب الحالة، يستبعد owner diagnostic من Live heartbeat. اعرض Owner Test كحالة منفصلة `Manual test passed` لا `Live connected`.

### 11. [P1] Snapshot FiveM فارغ/مشوه قد يتحول إلى READY
**الموضع:** `app/api/integrations/fivem/route.ts:276–310`

**ما يحدث:** قائمة checks غير الموجودة أو الفارغة تصبح `[]`، ويُحسب blocker/warning صفرًا، ثم قد تكون النتيجة `ready`.

**الأثر:** فحص لم ينفذ فعليًا يعرض READY.

**الإصلاح:** أضف `snapshotValid`, `checksExpected`, `checksReceived`, `truncated`, `sourceVersion`; أي Snapshot فارغ أو غير صالح يجب أن يكون `UNKNOWN/INCOMPLETE` لا READY.

### 12. [P2] Restart Readiness يقطع الموارد عند 120 دون إعلان أن الفحص ناقص
**المواضع:** `packages/sidequest/server.lua:252–318`, `packages/sidequest/config.lua:31–38`

**ما يحدث:** حد الموارد قد يسبب عدم فحص الموارد الزائدة من دون `truncated/incomplete` في النتيجة. وإذا كانت القيمة 0 أو صغيرة قد تتخطى معظم الفحوص.

**الأثر:** قد يعلن النظام READY رغم عدم فحص كل الموارد المطلوبة.

**الإصلاح:** حد أدنى آمن للقيمة، تحقق من config عند الإقلاع، وإظهار `INCOMPLETE` مع عدد الموارد التي لم تُفحص. لا تسمح READY ما لم تكتمل كل checks الإلزامية.

### 13. [P2] `sv_projectName` قد يكون شرطًا إلزاميًا دون أن يكون مطلوبًا لكل سيرفر
**الموضع:** `packages/sidequest/config.lua:31–38`

**ما يحدث:** Convar مدرج في RequiredConvars افتراضيًا وقد يحول سيرفرًا صالحًا إلى BLOCKED.

**الأثر:** False blocker لا يمثل مشكلة تشغيلية حقيقية.

**الإصلاح:** اجعل المتطلبات الافتراضية مبنية على متطلبات FXServer الفعلية والموارد التي اختارها المالك، وميّز Required عن Recommended. لا تعمم متطلبًا تجميليًا على جميع الخوادم.

### 14. [P2] Squad Pass يفقد رابط الدعوة عند تسجيل الدخول
**المواضع:** `src/components/player/SquadPassClient.tsx:162–169`

**ما يحدث:** مستخدم غير مسجل يُحوّل إلى Auth دون حفظ رابط العودة/رمز الدعوة.

**الأثر:** بعد تسجيل الدخول لا يعود إلى Squad Pass ولا يستطيع الانضمام بسهولة.

**الإصلاح:** حفظ `returnTo` مشفر/مقيّد بالمسار الداخلي مع الدعوة، والتحقق منه بعد OAuth، ثم العودة إلى نفس الصفحة. لا تقبل redirect خارجيًا.

### 15. [P2] بعض عمليات Squad Pass وOBS لا تعرض أخطاء الشبكة
**المواضع:** `src/components/player/SquadPassClient.tsx` معالجات join، و`src/components/obs/ObsMomentDeskPanel.tsx:116–179`

**ما يحدث:** بعض handlers تعتمد على finally أو لا تمسك network exception، فلا تعرض سبب فشل موثوقًا.

**الأثر:** المستخدم يرى زرًا توقف أو عملية لم تتضح نتيجتها.

**الإصلاح:** catch موحد، حالات `loading/success/partial/error`, رسائل قابلة لإعادة المحاولة مع الحفاظ على idempotency key. لا تعرض نجاحًا قبل رد API ناجح.

### 16. [P2] Rally يقبل وقت بداية بعد وقت انتهاء اللوحة
**المواضع:** `app/api/rally/route.ts` إنشاء Board، و`src/lib/rally.ts:99–104`

**ما يحدث:** لا يوجد تحقق صارم يضمن `startsAt < expiresAt`، كما أن بعض التواريخ غير الصالحة قد تُستبدل افتراضيًا.

**الأثر:** لوحة تنتهي قبل أن تبدأ أو تظهر بمدد غير مفهومة.

**الإصلاح:** parse strict لتواريخ ISO مع timezone، ارفض التاريخ غير الصحيح، افرض `startsAt < expiresAt` و`expiresAt` بعد الآن، واعرض الوقت المحلي والمنطقة الزمنية.

### 17. [P2] زر Report في Rally يعرض نجاحًا دون حفظ بلاغ
**المواضع:** API `app/api/rally/route.ts` مسار report؛ الواجهة `Rally` report handler

**ما يحدث:** يرجع الإجراء نجاحًا شكليًا ولا ينشئ سجل بلاغ أو إشعارًا، والواجهة تحول الحالة إلى Reported بناء على الرد.

**الأثر:** لا تصل إساءة الاستخدام إلى المشرفين رغم رسالة التأكيد.

**الإصلاح:** جدول Rally reports مع boardId/participantId/reporter/reason/status، rate limit، منع التكرار، moderation queue، وواجهة تعرض رقم البلاغ. لا ترجع 200 إلا بعد التخزين.

### 18. [P1] ضيف Rally الذي يسجل حسابًا قد يظهر مرتين
**المواضع:** `app/api/rally/route.ts` join path، `src/lib/rally.ts`

**ما يحدث:** عند وجود userId يُفحص تكرار المستخدم المسجل، وعند الضيف يُفحص guest token؛ لا تُدمج الهويتان بعد login.

**الأثر:** المقعد/الإحصائية يحتسبان الشخص مرتين.

**الإصلاح:** عند ربط الحساب بالضيف نفّذ Merge transaction على guestToken/userId، مع unique constraint منطقي على board+normalized identity، واحتفظ بالمقعد نفسه.

### 19. [P2] قائمة Rally Waitlist لا تُرقّي أول منتظر بعد خروج مشارك
**المواضع:** `app/api/rally/route.ts` مسارات leave/remove، `src/lib/rally.ts`

**ما يحدث:** تحرير المقعد لا يمرر أول منتظر تلقائيًا إلى admitted.

**الأثر:** مقعد فارغ وأشخاص منتظرون رغم توفر السعة.

**الإصلاح:** داخل transaction واحدة، حرر المقعد ثم اختر أقدم Waitlisted participant باستخدام ترتيب ثابت و`FOR UPDATE SKIP LOCKED`، وأرسل إشعار ترقية. عالج race بين leave وjoin.

### 20. [P2] قوالب Rally لا تجمع/تعرض Context الذي تعِد به
**المواضع:** `src/lib/rally.ts:99–104,180–255`, `RallyHomeView.tsx:67–81`

**ما يحدث:** templates توفر نوع المهمة/الدور لكن بعض تفاصيل القالب لا تنتقل إلى بيانات اللوحة أو لا تظهر في تفاصيلها.

**الأثر:** مستخدم يختار قالب اختبار/مراجعة ويجد لوحة عامة لا تحتوي الخطوات أو المتطلبات التي توقعها.

**الإصلاح:** تعريف Schema versioned لكل template، تخزين `templateId/templateVersion/context`, والتحقق من context وإظهاره في صفحة الانضمام. اختبر كل template من create إلى public view.

### 21. [P2] PATCH لأي Action غير معروف قد يغلق Rally Board
**الموضع:** `app/api/rally/route.ts:250–267`

**ما يحدث:** الفرع الافتراضي يتعامل مع action غير معروف كعملية close.

**الأثر:** typo أو طلب قديم قد يغلق لوحة المستخدم دون قصد.

**الإصلاح:** allowlist صريحة للـactions؛ أي قيمة غير معروفة ترجع 400 `UNKNOWN_ACTION`. لا تستخدم default كعملية مدمرة.

### 22. [P2] إزالة مشارك Rally قد تعرض نجاحًا دون تعديل صف
**الموضع:** `app/api/rally/route.ts:250–259`

**ما يحدث:** يرجع ok حتى إذا لم يتغير أي row.

**الأثر:** المشرف يعتقد أن المشارك أزيل بينما لا يزال في اللوحة.

**الإصلاح:** افحص `RETURNING`/rowCount، وأعد 404/409 إذا لم يكن participant موجودًا أو لم يكن بالحالة المتوقعة.

### 23. [P2] Rally لا يعرض أخطاء الشبكة بشكل ثابت
**المواضع:** `src/components/RallyHomeView.tsx` وواجهات board/public

**ما يحدث:** بعض الطلبات لا تربط catch برسالة الخطأ ولا تعيد الحالة إلى ما يسمح بمحاولة جديدة.

**الأثر:** واجهة ساكنة أو نجاح غير مؤكد.

**الإصلاح:** hook موحد للطلبات، error boundary للصفحة، retry محدود مع idempotency، ورسائل حالة ظاهرة.

### 24. [P1] `boardEnabled=false` لا يوقف Community Trust Board
**المواضع:**
- `app/api/communities/board/route.ts:37–55,277–288`
- `app/community/[slug]/board/page.tsx:33–40`
- `app/api/integrations/discord/interactions/route.ts:261–284`

**ما يحدث:** إعداد Board يكتب `boardEnabled`، لكن GET الصفحة العامة والـAPI وأمر Discord لا يشترطونه.

**الأثر:** تعطيل اللوحة من الإعداد لا يمنع الوصول العام.

**الإصلاح:** شرط مركزي `visibility=public && boardEnabled===true && isDemoData=false` يُستخدم في page/API/Discord. عند false ارجع 404/410 ولا تسرب البيانات.

### 25. [P1] Discord Commands تستخدم مفاتيح ربط مختلفة للسيرفر
**المواضع:** `app/api/integrations/discord/interactions/route.ts:221–244,261–284,452–464`

**ما يحدث:** `/sq status` و`/sq report` يقرآن `serverId`، و`/sq board` يقرأ `linkedServerId`. و`/sq report` قد يختار أول سيرفر لمالك المجتمع عند غياب serverId.

**الأثر:** الحالة تعرض سيرفرًا، والبلاغ يُربط بسيرفر آخر أو اختيار غير حتمي.

**الإصلاح:** تعريف `community.serverLink.serverId` واحد مُتحقق منه في DB/JSON schema، وتستخدمه كل الأوامر. إذا لم يوجد ربط صريح، اطلب إعدادًا ولا تختر أول سيرفر.

### 26. [P2] Trust Board وDiscord تعرضان مجموعات FIXLOOP مختلفة
**المواضع:** `app/api/communities/board/route.ts:131–148`, `app/community/[slug]/board/page.tsx:91–107`, `app/api/integrations/discord/interactions/route.ts:310–325`

**ما يحدث:** استعلامات الصفحة تستبعد Duplicate وWon't Fix لكنها لا تستبعد Resolved، بينما Discord يستبعد Resolved أيضًا.

**الأثر:** البلاغ يظهر مفتوحًا في اللوحة العامة لكنه لا يظهر في Discord Board.

**الإصلاح:** helper واحد `getPublicOpenIssueStatuses()` أو استعلام مركزي مشترك، مع حالات موحدة لـOpen/Resolved/Released/Verified.

### 27. [P2] أرقام الإصلاحات في Trust Board تعدّ سجلات التحقق لا البلاغات الفريدة
**المواضع:** `src/db/schema.ts:370–381`, `app/api/communities/board/route.ts:150–170`, `app/community/[slug]/board/page.tsx:109–120`, `interactions/route.ts:327–335`

**ما يحدث:** `count(*)` على `fix_verifications` قد يحسب أكثر من سجل لنفس issue.

**الأثر:** أرقام Releases وPlayer Verified أكبر من عدد البلاغات الفريدة.

**الإصلاح:** قرر معنى الرقم: Events أو Issues. إذا Issues فاستخدم `COUNT(DISTINCT issue_id)` أو قيدًا فريدًا لكل issue/type عند توافق السياسة. سمّ الرقم بوضوح.

### 28. [P2] فعالية Demo/غير منشورة قد تظهر في Community Board
**المواضع:** `app/api/communities/board/route.ts:173–182`, `app/community/[slug]/board/page.tsx:123–128`

**ما يحدث:** الاستعلام يفلتر communityId وstartsAt فقط، ولا يطبق شروط demo/publication الموجودة في كيان الفعالية إذا كانت معرفة.

**الأثر:** قد يظهر Event تجريبي أو غير منشور في صفحة عامة.

**الإصلاح:** اربط الفعالية بحالة نشر صريحة و`isDemoData=false`، ولا تعرض إلا `published=true` و`startsAt >= now`. أضف اختبارًا لحدث Demo/ Draft.

### 29. [P2] Build Story إنشاء متزامن قد ينتج 500
**المواضع:** `app/api/build-stories/route.ts:138–196`; Migration 0029 unique constraint

**ما يحدث:** يتحقق المسار من عدم وجود Story ثم يدرج، بينما قيد التفرد قد يرفض طلبًا متزامنًا.

**الأثر:** طلب مزدوج/إعادة إرسال يعطي 500 بدل نتيجة idempotent.

**الإصلاح:** INSERT ON CONFLICT مع إرجاع السجل الموجود، أو transaction lock على project/version. أعد 200 مع السجل القائم عند نفس الطلب، لا 500.

### 30. [P1] صفحة Build Story تبقى عامة بعد سحب موافقة الأصل
**المواضع:** `app/build/[slug]/page.tsx:34–59,102–159`

**ما يحدث:** سحب الموافقة يعطل التنزيل فقط، بينما بيانات القصة العامة تبقى قابلة للقراءة.

**الأثر:** قد تظل معلومات أصل/نسخة وترخيص/وصف متاحة بعد سحب مالك الأصل موافقته.

**الإصلاح:** عند `approvalRevoked/unpublished` امنع تحميل الصفحة العامة كلها (404/410) وليس زر التنزيل فقط. راجع cache/CDN/OG metadata ونسخ API.

### 31. [P2] لا توجد عملية Unpublish/Withdraw لقصة Build Story
**المواضع:** `app/api/build-stories/route.ts`, `src/components/creators/BuildStoryKitPanel.tsx`, migrations الخاصة بحالات story

**ما يحدث:** توجد حالات في المخطط لكن واجهة/API لا تقدم عملية واضحة لسحب أو إلغاء النشر.

**الأثر:** صاحب الأصل لا يستطيع إدارة صفحة عامة بعد النشر بصورة متسقة.

**الإصلاح:** endpoint `PATCH action=unpublish/withdraw` محمي بصلاحية مالك الأصل، يغير الحالة ويُلغي public access والcache، مع audit trail وإمكانية إعادة المراجعة.

### 32. [P2] حقول الترخيص والتوافق في Build Story لا تُرسل إلى API
**المواضع:** `src/components/creators/BuildStoryKitPanel.tsx:40–42,84–93,118–133,211–225`; `app/api/build-stories/route.ts:125–136`

**ما يحدث:** الواجهة تجمع license/framework وتعرضهما ضمن نص YouTube، لكنها لا ترسل كل هذه القيم في API؛ وقد تختلف صفحة Build العامة عن وصف الفيديو.

**الأثر:** تناقض في الترخيص/التوافق بين بطاقة الأصل والمحتوى المنشور.

**الإصلاح:** مصدر بيانات موحد من Asset Version المعتمد؛ لا تسمح بإدخال License مستقل يدويًا إلا إذا اعتمده مالك الأصل. احفظ القيم المصرح بها في Story DTO وولّد النصوص منها.

### 33. [P2] Parser SRT/VTT قد يحول النص العادي إلى فصول YouTube
**الموضع:** parser المستخدم في Build Story/Clip captions، راجع موضع التحويل في `BuildStoryKitPanel.tsx` والـAPI المرتبط

**ما يحدث:** يتم التعامل مع بعض أسطر التوقيت كمقاطع فصول، مع دعم محدود لتنسيقات timestamps، وقد لا يدعم `mm:ss.mmm` الشائع أو يميز Cue عن Chapter.

**الأثر:** وصف YouTube قد ينتج فصولًا خاطئة أو يتجاهل الترجمة.

**الإصلاح:** parser SRT/VTT كامل يقرأ Cue sequence وstart/end/text، وميزة Chapters منفصلة لا تُولد إلا بطلب صريح وبقواعد YouTube (ترتيب زمني، أول فصل 00:00، حد أدنى للمدة). لا تحول كل Cue تلقائيًا إلى Chapter.

### 34. [P2] قوالب YouTube يمكن أن تنسخ رابط Story غير صحيح
**الموضع:** `src/components/creators/BuildStoryKitPanel.tsx:108–137,265–280`

**ما يحدث:** fallback إلى `/build/example` أو `stories[0]` حتى إذا لم يكن Story منشورًا أو مطابقًا للأصل المختار.

**الأثر:** ينسخ المستخدم رابطًا عامًا غير صالح أو يعود إلى مشروع آخر.

**الإصلاح:** لا تعرض Copy/YouTube templates إلا عند وجود `story.slug` صالح ومطابق للمشروع/الإصدار المحدد. وإلا اعرض `Create and publish story first`.

### 35. [P2] OBS Outbox يحذف رفض 400/401/409 دون قرار واضح
**الموضع:** `packages/sidequest-obs-bridge/src/main.js:184–241`

**ما يحدث:** حالات الرفض الدائمة لا تبقى في الطابور، بل تُسقط من `remaining`.

**الأثر:** علامة لم تُحفظ قد تختفي من الجهاز بلا إمكانية تصحيح أو إعادة إرسال.

**الإصلاح:** صنّف أخطاء دائمة/مؤقتة. احتفظ بالـRejected مع سبب قابل للعرض، واسمح بإعادة المصادقة أو تعديل payload، ولا تحذف إلا بعد ACK أو إلغاء المستخدم.

### 36. [P2] نجاح جزئي في Flush قد يخفي علامات فاشلة
**الموضع:** `packages/sidequest-obs-bridge/src/main.js:184–241`

**ما يحدث:** إذا نجح إرسال بعض العلامات وفشل بعضها، قد تعتبر الواجهة العملية ناجحة لأن `sent>0`.

**الأثر:** المستخدم يظن أن كل العلامات وصلت.

**الإصلاح:** أرجع نتائج لكل marker: sent/queued/rejected مع أعداد واضحة. لا تستخدم toast عام Success عند وجود failures.

### 37. [P2] تجاوز 50 Marker يحذف الأقدم بصمت
**الموضع:** `packages/sidequest-obs-bridge/src/main.js:244–264`

**ما يحدث:** قائمة Outbox تقص للأحدث `slice(-50)` دون إشعار أو ضمان تم إرسال القديم.

**الأثر:** فقد علامات مهمة أثناء انقطاع طويل.

**الإصلاح:** حد أقصى معلن مع Backpressure، أو تخزين دائم أكبر مع تحذير عند بلوغ الحد. لا تحذف عنصرًا غير مؤكد الإرسال تلقائيًا.

### 38. [P2] Flush متزامن يستطيع الكتابة فوق Queue أحدث
**الموضع:** `packages/sidequest-obs-bridge/src/main.js:184–264`

**ما يحدث:** أكثر من flush يمكن أن يقرأ نفس النسخة ثم يكتب remaining قديم فوق تعديلات أحدث.

**الأثر:** فقد أو تكرار markers.

**الإصلاح:** Mutex واحد للـOutbox أو SQLite transaction/atomic file update مع revision، واختبار Promise concurrency.

### 39. [P2] تغيير جلسة OBS قد يبقي Share Links قديمة عند فشل تحميل الجديد
**الموضع:** `src/components/obs/ObsMomentDeskPanel.tsx:74–103`

**ما يحدث:** عند تغيير الجلسة ثم فشل طلب الروابط لا تُمسح القائمة السابقة.

**الأثر:** تظهر روابط جلسة A وكأنها تخص جلسة B.

**الإصلاح:** اربط البيانات بـselected session ID، امسح/اعزل الحالة عند التغيير، ولا تعرض cache إلا مع label يحدد الجلسة المصدر.

### 40. [P2] OBS أزرار Moment Desk لا تعرض الشبكة/الأخطاء بوضوح
**المواضع:** `src/components/obs/ObsMomentDeskPanel.tsx:116–179`

**ما يحدث:** بعض handlers تستخدم finally دون catch أو لا تحول response غير الناجح إلى حالة واجهة واضحة.

**الأثر:** عدم معرفة هل Marker أو Share Link حُفظ.

**الإصلاح:** API client typed مع catch ورسائل، busy per action، منع ضغط متكرر، وRetry بنفس idempotency key.

### 41. [P2] Restart Readiness قد تعرض عدادات Snapshot قديمة في حالة Unknown
**المواضع:** مكوّن `src/components/fivem/RestartReadinessCard.tsx` وحالة Snapshot الممررة إليه

**ما يحدث:** عند تحول الحالة إلى Unknown/Stale، لا تُمسح/تُعلّم كل العدادات القديمة على أنها قديمة، وقد تبقى blocker/warning counts مرئية وكأنها نتيجة حالية.

**الأثر:** المالك يتخذ قرار Restart من تقرير قديم.

**الإصلاح:** كل Snapshot لها `capturedAt`, `age`, `sourceVersion`, `freshness`. عند stale اعرض البيانات السابقة في قسم Last Known فقط وبشارة واضحة، ولا تعرضها كتقييم حالي.

### 42. [P1] Migration 0024 قد تفشل عند وجود Pending duplicates
**الموضع:** `supabase/migrations/0024_prompt2_billing_and_upload_safety.sql` فهارس فريدة للطلبات Pending

**ما يحدث:** إنشاء unique index قد يفشل إذا كانت قاعدة الإنتاج تحتوي مسبقًا على صفوف pending مكررة.

**الأثر:** الترحيل يتوقف قبل نشر الميزات الجديدة.

**الإصلاح:** Migration preflight يعدّ التكرارات ويوقف الترحيل برسالة واضحة أو يدمج/يعلّم الزائد منها بسياسة موثقة قبل إنشاء الفهرس. لا تحذف طلبات دفع دون مصالحة مالية.

### 43. [P2] Developer Bundle متزامن قد ينتهي بـ500 عام
**الموضع:** `app/api/dev-products/checkout/route.ts` فحص/إنشاء الطلب، مع قيد التفرد ذي الصلة في migrations

**ما يحدث:** طلبان متزامنان قد يصطدمان بقيد فريد بعد فحص مبدئي ثم يعاد خطأ عام.

**الأثر:** المشتري لا يعرف هل أنشئ الطلب أو يجب أن يعيد المحاولة، وقد يكرر Checkout.

**الإصلاح:** idempotency key وقفل/قيد فريد مع معالجة conflict بإرجاع الطلب الموجود. لا تجعل التعارض العام ينشئ عملية دفع جديدة.

## الجولة الثانية: تدقيق الميزات المضافة وتوزيعها

### 44. [P0] سكربت بناء FiveM يعيد إنشاء Resource من قالب أقدم من package source
**المواضع:** `scripts/build-packages.mjs:44–81`, `src/lib/fivem-resource.ts`, `packages/sidequest/server.lua`

**ما يحدث:** عملية البناء تستخدم `src/lib/fivem-resource.ts` كمصدر قالب، وهذا القالب لا يعكس بعض الوظائف الموجودة في `packages/sidequest/server.lua` مثل `/sqready`. وقد ينتج البناء ملفات قديمة حتى لو كان مجلد package محدثًا.

**الإصلاح:** اختيار مصدر وحيد: إما تحويل `packages/sidequest` إلى source of truth، أو توليد الملف منه بلا نسخ قالب موازٍ. أضف snapshot test يثبت أن `/sqready` وجميع exports/commands موجودة في ZIP النهائي.

### 45. [P1] Squad Pass API لا يعيد التحقق من خصوصية السيرفر وقت الانضمام
**المواضع:** `src/components/player/SquadPassClient.tsx` join flow، ومسار join في `app/api/squad-pass/route.ts` (راجع السطر الحالي بالبحث عن `join` و`publicStatusEnabled`)

**ما يحدث:** صفحة العرض تتحقق من Public Status، لكن POST join لا يعيد تطبيق كل شروط public visibility/demo state على السيرفر بعد جلب الدعوة.

**الأثر:** الرابط النشط قد يسمح بانضمام بعد أن جعل المالك السيرفر خاصًا.

**الإصلاح:** إعادة التحقق داخل transaction من `publicStatusEnabled`, `isDemoData`, حالة الدعوة، الانتهاء، وسعة الفريق في لحظة الانضمام. لا تعتمد على فحص الصفحة السابقة.

### 46. [P1] Community Trust Board لا يحترم boardEnabled
**مكرر مرجعيًا للبند 24 — لا يُعد عيبًا جديدًا.** يُغلق فقط عندما page/API/Discord كلها ترفض القراءة بعد التعطيل.

### 47. [P1] Discord `/sq report` قد يختار أول سيرفر عشوائيًا
**مكرر مرجعيًا للبند 25 — لا يُعد عيبًا جديدًا.** يجب توحيد server link وممانعة fallback.

### 48. [P2] Build Story لا يملك مسار Withdraw كاملًا
**مكرر مرجعيًا للبند 31.**

## الجولة الثالثة: تدقيق واجهة الدفع والحصص التي تظهر داخل تكاملات المستخدم

### 49. [P1] API يعيد upgradeUrl عند نفاد الحصة لكن الواجهة لا تعرض CTA
**المواضع:** `src/lib/billing/quota-store.ts:481–530`, `app/api/servers/route.ts:169–178,421–430`, `src/components/ServersView.tsx:492–530`

**ما يحدث:** الAPI يرجع metric/used/limit/upgradeUrl، والواجهة تعرض error string فقط.

**الإصلاح:** مكون `QuotaLimitNotice` موحد يحمل tenantType/tenantId والـmetric، ويوجه المستخدم إلى الخطة التي تزيد هذا الحد تحديدًا.

### 50. [P1] Upgrade Modal تختار أول خطة مدفوعة لا الخطة التي تزيد الحصة
**الموضع:** `src/components/BillingView.tsx:534–554`

**الإصلاح:** Recommendation حسب metric والـscope والدور، والتحقق أن limit للخطة المقترحة أكبر من الحالي.

### 51. [P1] استجابة Billing قديمة تستبدل الكيان الجديد بعد تبديل المساحة
**الموضع:** `src/components/BillingView.tsx:248–298,344–372,847–872`

**الإصلاح:** AbortController/sequence token مع loadedContext، وإخفاء بيانات الكيان السابق أثناء التحميل أو عند الخطأ.

### 52. [P1] إشعار Quota يفتح Billing للسياق الحالي بدل الكيان الذي نفد
**المواضع:** `src/lib/billing/quota-store.ts:386–393`, `src/components/AppShell.tsx:1024–1043`

**الإصلاح:** tenant-bound deep link والتحقق من عضوية الكيان عند الفتح.

### 53. [P1] مزايا Creator تظهر قابلة للاستخدام ثم ترفض دون Paywall
**المواضع:** `app/api/clips/route.ts:51–56`, `app/api/integrations/youtube/route.ts:394–400`, `src/components/CreatorsAndStudioView.tsx:228–263,1787–1801`

**الإصلاح:** Capability registry واحد للـUI/API، يعرض Preview/Locked state قبل الضغط ويحوّل `upgradeRequired` إلى Upgrade Modal صحيح.

### 54. [P1] نافذة Upgrade لمقعد المؤسسة لا تحمل workspaceType/workspaceId
**الموضع:** `src/components/BillingView.tsx:534–554`, `src/components/UpgradeModal.tsx:24–30,170–213`

**الإصلاح:** تمرير tenant context والتحقق من دور Owner/Member قبل طلب الترقية.

### 55. [P1] لا توجد Resume واضحة بعد Cancel Renewal
**الموضع:** `src/components/BillingView.tsx:456–475,906–915`, `app/api/billing/route.ts:953–1004`

**الإصلاح:** Resume API إن كان المزود يدعمها، أو رابط موثوق إلى Whop مع حالة `cancel scheduled` وتاريخ انتهاء الوصول.

### 56. [P1] لون الاشتراك وتاريخ التجديد لا يتبعان الحالة الحقيقية
**الموضع:** `src/components/BillingView.tsx:885–903`

**الإصلاح:** map صريح للحالات Active/Past due/Canceled/Free، والتمييز بين Renewal وQuota Reset وAccess Ends.

### 57. [P1] Payment History لا يوضح Tenant، والفواتير التي يعيدها API غير ظاهرة
**المواضع:** `app/api/billing/route.ts:264–293,387–391` ومكون BillingView الخاص بسجل الدفع

**الإصلاح:** عرض tenantName/type/id وinvoice link/status لكل عملية، مع منع خلط سجلات المؤسسات والسيرفرات.

### 58. [P2] رسالة Terms تنفي الرسوم التلقائية رغم وجود اشتراك متكرر
**الموضع:** `src/components/UpgradeModal.tsx:143–147`

**الإصلاح:** بيان واضح: اشتراك متكرر، موعد التجديد، الإلغاء، وعدم وجود رسوم زيادة على الحصة إن كان ذلك صحيحًا.

### 59. [P2] الحصص الصفرية تظهر 0/0 بدل Not included
**الموضع:** `src/components/BillingView.tsx` quota rendering

**الإصلاح:** التمييز بين غير مشمول (0) وغير محدود (null/-1 وفق catalog) وبين الاستهلاك المقاس.

### 60. [P2] API Calls تظهر كحصة طبيعية رغم عدم وجود قياس/إنفاذ شامل
**المواضع:** `src/lib/billing/catalog.ts`, `src/lib/billing/quota-store.ts`, صفحة Billing

**الإصلاح:** لا تعرض حدًا/استهلاكًا كحقيقة حتى يمر كل route داخل middleware/consumer مركزي ويُقاس. وإلا سمّه Planned/Not metered.

### 61. [P2] Billing يعرض الحصص Provisional دون إيضاحها قبل الدفع
**المواضع:** `src/lib/billing/catalog.ts`, `src/components/BillingView.tsx`

**الإصلاح:** إظهار ما هو نهائي وما هو تجريبي بوضوح، وعدم تحصيل سعر على وعد حصة لم تعتمد.

### 62. [P2] خطط شخصية تعرض Seats لا يستطيع المستخدم استخدامها
**الموضع:** `src/lib/billing/catalog.ts` + عرض plan features في Billing

**الإصلاح:** إظهار مقاعد الفريق فقط للخطط/النطاقات التي تدعم فريقًا فعليًا، أو توضيح أين تستخدم.

### 63. [P2] Billing/Upgrade Modal لا يتبعان لغة RTL/locale التطبيق
**المواضع:** `src/components/BillingView.tsx`, `src/components/UpgradeModal.tsx`, `src/app/layout.tsx` (lang)

**الإصلاح:** كل النصوص عبر قاموس الترجمة، direction وفق locale، وتوحيد العملة/تنسيق التاريخ.

### 64. [P2] أسعار الكتالوج مكررة يدويًا بين صفحة الهبوط وBilling
**المواضع:** `src/lib/billing/catalog.ts` مع مكونات Landing/Billing

**الإصلاح:** مصدر واحد للأسعار والميزات، ومنع إدخال literal prices في JSX. أضف اختبار مقارنة صفحة الهبوط وBilling بالـcatalog.

---

# الجولة الرابعة: التعمق في مركز التكاملات وترابط الخدمات والتنقل

### 65. [P1] Discord Webhook يظهر له Test Live لكنه يستدعي endpoint لا يدعمه
**المواضع:** `src/lib/integrations-hub.ts:343–357`, `src/components/connect/IntegrationsCenterView.tsx:128–142,297–305`, `app/api/integrations/status/route.ts:468–469`

**ما يحدث:** `canTest=true` يعرض الزر، والزر يرسل إلى `/api/integrations/status`، لكن endpoint يرفض ويطلب استخدام `/api/integrations/discord/webhook`.

**الإصلاح:** ربط كل card بـtest handler صحيح أو `testAction` typed، وعدم اشتقاق ظهور الزر من Boolean لا يطابق endpoint.

### 66. [P1] Twitch EventSub يعرض Connected بمجرد وجود Secret
**المواضع:** `app/api/integrations/twitch/eventsub/route.ts:18–25`, `src/components/connect/IntegrationsCenterView.tsx:394–419`

**ما يحدث:** `eventsubConfigured = Boolean(TWITCH_EVENTSUB_SECRET)` ثم UI تحول true إلى connected. لا يتم التحقق من وجود Callback موثق أو EventSub subscriptions قائمة في حساب Twitch.

**الإصلاح:** حالات مستقلة `secret_configured`, `endpoint_verified`, `subscriptions_active`, `last_event_received`. لا تعرض Connected إلا إذا ثبتت subscription المطلوبة من Twitch API.

### 67. [P1] Re-verify Live يعيد تحميل قاعدة البيانات ولا يجري تحققًا حيًا
**المواضع:** `src/components/connect/IntegrationsCenterView.tsx:96–119,212–219`, `src/lib/integrations-hub.ts:32–80`

**ما يحدث:** loadAll يقرأ status/quota فقط. وOAuth row متصل يعاد على أنه Connected and Verified حتى لو لم ينفذ اتصالًا حديثًا بالمزود.

**الإصلاح:** فصل `Saved Authorization` عن `Provider Reachability` وعن `Feature Ready`. عند ضغط Re-verify نفّذ لكل provider test حقيقيًا ومحددًا، وأظهر وقت التحقق ونتيجته؛ لا تسمّ قراءة DB تحققًا حيًا.

### 68. [P1] Integration Hub يختزل Discord Webhooks متعددة في عنصر واحد
**الموضع:** `src/lib/integrations-hub.ts:122–132,343–361`

**الكود الحالي:**
```ts
const byProvider = new Map(userInts.map((i) => [i.provider, i]));
```

**المشكلة:** كل سجل يحمل provider نفسه يطغى على الذي قبله، رغم أن Webhooks مرتبطة بسيرفر/مؤسسة مختلفة.

**الإصلاح:** لا تجعل provider هو المفتاح الوحيد. استخدم `(provider, scopeType, entityId, connectionId)` وأظهر كل webhook بسيرفره وقناته.

### 69. [P1] بطاقة FiveM تجمع Heartbeat من كل السيرفرات ثم تعرض اسم أول سيرفر
**المواضع:** `src/lib/integrations-hub.ts:138–174,403–424`

**ما يحدث:** latestHeartbeat يأتي من أحدث سيرفر ضمن القائمة، بينما `connectedAccount` يساوي `userServers[0]`.

**الأثر:** الحالة قد تكون من سيرفر B لكن الاسم المعروض A.

**الإصلاح:** بطاقة مستقلة لكل Server ID، أو aggregate واضح يعرض كل السيرفرات وحالاتها. اربط label وheartbeat/key/lastSeen بنفس serverId.

### 70. [P1] OBS card تعرض جهازًا واحدًا وزر Disconnect قد يفصل الكل
**المواضع:** `src/lib/integrations-hub.ts:126–127,194–227,427–445`, `IntegrationsCenterView.tsx:144–162`, `app/api/integrations/status/route.ts:152–173`

**ما يحدث:** hub تختار `userObsConns[0]` فقط، والواجهة لا ترسل `connectionId`. والخادم عند غياب ID يحدّث كل أجهزة المستخدم.

**الإصلاح:** قائمة devices مع deviceId/name/lastHeartbeat/OBS state، وفصل الجهاز المختار فقط. اجعل Disconnect All زرًا مختلفًا مع تأكيد وعدد الأجهزة.

### 71. [P1] YouTube يدعم عدة قنوات في DB لكن UI/HUB يختاران قناة واحدة
**المواضع:** `src/db/schema.ts:1109–1128`, `src/lib/integrations-hub.ts:129,259–284,471–489`, `src/components/CreatorsAndStudioView.tsx:1544–1549,840–860`

**ما يحدث:** DB تحفظ عدة connections، لكن Hub وCreator view يعرضان أول/أحدث اتصال دون مبدل قناة واضح.

**الإصلاح:** YouTube Channel selector entity-scoped؛ كل تبويب (captions, clip import, analytics) يحمل channelId/connectionId صراحة ويعرض الاسم المختار.

### 72. [P1] YouTube API قد يسكت عن connectionId غير صالح ويختار قناة أخرى
**الموضع:** `app/api/integrations/youtube/route.ts:67–73`

**الكود الحالي:**
```ts
const activeConn =
  (requestedConnectionId ? conns.find((c) => c.id === requestedConnectionId && c.status !== 'disconnected') : null) ||
  conns.find((c) => c.status !== 'disconnected') || null;
```

**المشكلة:** معرف غير صالح أو مملوك لاتصال آخر يسقط إلى أول قناة فعالة بدل رفض الطلب.

**الإصلاح:** إذا أرسل العميل connectionId، يجب العثور عليه ضمن userId/status وإلا 404/403. لا fallback صامت. fallback مسموح فقط إذا لم يرسل العميل ID وكان هناك اتصال واحد فقط.

### 73. [P1] فصل YouTube من الواجهة يلغي كل القنوات
**المواضع:** `src/components/CreatorsAndStudioView.tsx:825–836`, `app/api/integrations/youtube/oauth/route.ts:234–257`, `app/api/integrations/status/route.ts:183–205`

**ما يحدث:** DELETE لا يرسل channel connectionId، endpoint يسحب/يفصل كل صفوف المستخدم.

**الإصلاح:** فصل قناة بعينها بـconnectionId؛ عملية فصل الكل تتطلب تأكيدًا مستقلًا وتعرض عدد القنوات.

### 74. [P1] اختبار YouTube من Integration Hub قد يفحص قناة غير التي اختارها المستخدم
**الموضع:** `app/api/integrations/status/route.ts:353–359`

**ما يحدث:** الاختبار يختار أحدث قناة بناء على updatedAt.

**الإصلاح:** مرر connectionId من card/channel picker وأعد اختبار ذلك الاتصال فقط.

### 75. [P1] Blender OAuth session تظهر Connected and Verified دون إثبات أن الإضافة متصلة الآن
**المواضع:** `src/lib/integrations-hub.ts:234–257,447–469`, `app/api/integrations/status/route.ts:458–467`

**ما يحدث:** وجود session `active` وغير منتهية كافٍ لإظهار Connected، حتى لو Blender مغلق أو آخر اتصال قديم.

**الإصلاح:** فصل الحالات `OAuth Authorized`, `Extension Last Seen`, `Upload Test`, `QA Report Received`. لا تعرض Online إلا إذا lastSeen حديث من الإضافة مع nonce/session صحيحة.

### 76. [P1] GitHub OAuth لا يثبت أن GitHub App مثبت على المستودع
**المواضع:** `src/lib/integrations-hub.ts:363–380`, `src/types/platform.ts:943–952`, `src/components/DevelopersView.tsx:738–760,1473–1487`, `app/api/integrations/github/sync/route.ts:571–627`

**ما يحدث:** البطاقة العامة تعرض GitHub account connected، بينما إذن الكتابة/النشر يعتمد على GitHub App Installation أو OAuth write scope على المستودع المحدد.

**الإصلاح:** حالات per repo: Account Linked, Repository Selected, App Installed, Write Permission Verified, Webhook Active. لا تعرض Ready to Release من حالة OAuth وحدها. احتفظ بمنع 403 في الخادم.

### 77. [P1] Discord OAuth وBot وWebhook ممثلة كأنها اتصال متجانس
**المواضع:** `src/lib/integrations-truth.ts:70–80`, `src/types/platform.ts:943–971`, `src/lib/workspaces.ts:147–162`, `src/components/CommunitiesView.tsx:1794–1957`

**ما يحدث:** OAuth يقرأ الهوية/Guild membership، Bot يقرأ/يدير القنوات وفق consent وصلاحيات، Webhook يرسل إلى قناة؛ لكن Hub لا يقدم status entity-scoped لـBot، وأنواع status لا تحتوي `discord_bot`.

**الإصلاح:** عرض ثلاثة روابط مستقلة داخل Community/Guild: OAuth Authorization، Bot Installation + Permissions، Webhook Delivery. لا تخلطها تحت Discord Connected. يجب أن يكون لكل Guild connectionId وguildId وقناة إرسال.

### 78. [P1] Twitch Live UI لا يحترم stale state
**المواضع:** `src/components/CreatorsAndStudioView.tsx:992–1015`, `app/api/integrations/twitch/sync/route.ts:128–187`

**ما يحدث:** الواجهة تحسب live من `stream.live || config.streamLive==='true'` ولا تتحقق من `stream.stale`. عند فشل استعلام Twitch، API يحتفظ بالقيم السابقة ويعيد stale=true.

**الإصلاح:** الحالات `LIVE`, `OFFLINE`, `UNKNOWN/STALE`، ولا تحسم Live من config قديمة. اعرض وقت آخر تحقق وعدد المشاهدين كمعلومة قديمة فقط.

### 79. [P1] Twitch announce_live قد ينشر إعلانًا اعتمادًا على حالة قديمة
**الموضع:** `app/api/integrations/twitch/sync/route.ts:278–294`

**ما يحدث:** يشترط connected و`config.streamLive=true` دون التحقق من حداثة `lastSyncAt`. قد يكون status قديمًا.

**الإصلاح:** تحقق حيًا من Helix عند طلب الإعلان، أو حد freshness قصير، وإلا ارفضه كـUNKNOWN. احتفظ بخيار manualOverride لكن اجعل الرسالة صريحة بأنه إعلان يدوي غير متحقق.

### 80. [P2] YouTube quota logging يفشل بصمت
**الموضع:** `app/api/integrations/youtube/route.ts:75–86`

**ما يحدث:** فشل insert إلى youtubeQuotaLogs يُبتلع ولا يظهر على لوحة الاستخدام.

**الإصلاح:** اجعل logging durable أو outbox؛ إذا فشل القياس اعرض `Usage telemetry delayed` ولا تعرض رصيدًا دقيقًا مزيفًا. سجّل log monitoring دون كشف token.

### 81. [P1] إعداد السيرفر في Discord Bot لا يوحّد مصدر الربط بين الأوامر
**المواضع:** `app/api/integrations/discord/interactions/route.ts:221–244,261–284,452–464`

**ما يحدث:** `/sq board` يقرأ `linkedServerId` بينما status/report يقرآن `serverId`، وreport يختار أول سيرفر عند غياب الحقل.

**الإصلاح:** shared resolver واحد يفحص `guildId → communityId → linkedServerId`; كل الأوامر تستخدم resolver نفسه، وتفشل بوضوح إذا لم يوجد سيرفر مرتبط.

### 82. [P1] Board disabled لا يمنع القراءة العامة ولا أمر Discord
**مكرر مرجعيًا للبند 24.** لا تُغلقه باختبار POST الإعداد فقط؛ يجب اختبار GET العام والصفحة وDiscord.

### 83. [P2] FIXLOOP board counts قد تختلف بين الويب وDiscord
**مكرر مرجعيًا للبند 26/27.** اجعل مصدر الاستعلام واحدًا.

## الجولة الخامسة: منطق تنظيم المساحات والتنقل والتموضع

### 84. [P1] القائمة الجانبية للهاتف لا تتبع primaryNav للمساحة
**المواضع:** `src/components/AppShell.tsx:87–101,597–603,1277–1308`

**ما يحدث:** Desktop يفلتر NAV_ITEMS حسب `activeWsDef.primaryNav`. Mobile يرسم كل NAV_ITEMS مباشرة.

**الأثر:** يختلف المنتج حسب الشاشة؛ لاعب الهاتف يرى أقسام المطور والسيرفر وCreator حتى لو لم تظهر في Desktop. يزيد ذلك الالتباس ويجعل توجيه المستخدم حسب دوره غير موحد.

**الإصلاح:** احسب `visibleNavItems` مرة واحدة من `activeWsDef.primaryNav`، مع إضافة النشط عند deep link إن لزم، واستخدمها للـdesktop/mobile/top nav. اختبر كل workspace على عرض 375px و1440px.

### 85. [P2] Rally موجود في شريط الكمبيوتر فقط
**الموضع:** `src/components/AppShell.tsx:855–909`, مع `NAV_ITEMS:87–101`

**ما يحدث:** Rally رابط مستقل في شريط desktop وليس عنصر NAV_ITEMS؛ لذلك لا يظهر في mobile drawer ولا في role filtering.

**الإصلاح:** اجعله route/section رسميًا في تعريف التنقل والصلاحيات، أو أضف عنصرًا واضحًا ضمن قائمة الموبايل. اختبر فتحه من deep link والحالة النشطة.

### 86. [P2] روابط Integrations/Smart Links/Distribution/Growth تختفي عند تصغير sidebar
**الموضع:** `src/components/AppShell.tsx:660–696`

**ما يحدث:** الروابط السريعة ملفوفة بشرط `!collapsed`، ولا يوجد بديل أيقوني في الحالة المصغرة.

**الإصلاح:** اعرض Icons مع Tooltips وARIA labels في collapsed mode، أو انقلها إلى section قابل للفتح. لا تجعل الوصول إلى ميزة يعتمد على عرض القائمة.

### 87. [P1] Preview workspace يعرض تطبيقًا تشغيليًا كاملًا لمن لا يملك الدور
**المواضع:** `src/lib/workspaces.ts:252–310`, `src/components/AppShell.tsx:547–558`, `src/components/SidequestApp.tsx:519–543,820–919`

**ما يحدث:** يظهر Preview badge لكن الضغط ينقل المستخدم، ثم تُعرض المكونات الأصلية وأزرارها؛ فقط API يرفض بعض الأفعال لاحقًا.

**الأثر:** المستخدم يجرب رفع/ربط/تحرير ثم يتلقى 403، بدل أن يفهم أن هذه مساحة استكشاف فقط.

**الإصلاح:** `accessState=preview_only` يجب أن يحول العرض إلى Preview shell read-only مع عينات آمنة وCTA طلب الدور/إنشاء الكيان. لا تعرض submit buttons التي ستفشل.

### 88. [P1] Build Story Kit موضوع في Creator Hub/YouTube بدل مساحة Asset Studio
**المواضع:** `src/components/CreatorsAndStudioView.tsx:1544–1557`, `src/components/creators/BuildStoryKitPanel.tsx:163–225`, `app/api/build-stories/route.ts:97–115`

**ما يحدث:** أداة تحتاج assetProject/version وصلاحية `canAdminAssetProject` تظهر داخل تبويب YouTube. مصمم Blender في `asset_studio` لا يرى هذا التبويب ضمن primaryNav، وصانع المحتوى قد يرى أداة لا يملك الأصل.

**الإصلاح:** نقل إنشاء/إدارة Build Story إلى صفحة Asset Version داخل Asset Studio، مع زر `Create video package` يفتح خطوة اختيار/ربط قناة YouTube اختيارية. اجعل Creator Hub يرى فقط قصة منشورة قابلة للمشاركة إذا سمح مالك الأصل.

### 89. [P2] Moment Desk عميق في التنقل
**المواضع:** `src/lib/workspaces.ts:111–126`, `src/components/CreatorsAndStudioView.tsx:969–989,1494–1505`, `src/components/ObsStudioPanel.tsx:565–590,2094`

**ما يحدث:** Creator Hub → Creators → Overlay → OBS Studio → Moment Desk.

**الأثر:** أداة تستخدم أثناء البث يصعب الوصول لها، خصوصًا عند الحاجة السريعة.

**الإصلاح:** جعل Moment Desk عنصرًا ظاهرًا مباشرًا في Creator Hub/OBS workspace، مع المحافظة على رابط جلسة OBS المختارة، والاحتفاظ بالتبويب الداخلي للتحكم المتقدم.

### 90. [P2] Blender workflow موزع بين Workspace وCreator Hub
**المواضع:** `src/components/CreatorsAndStudioView.tsx:2262–2304,3769–3913` و`1544–1557`

**ما يحدث:** إدارة الاتصال/المشاريع/QA في WorkspaceStudioView، لكن Story Kit في YouTube tab.

**الإصلاح:** صفحة أصل واحدة تجمع Project → Blender Session → QA → Upload → Review → Approval → Build Story → Publish. يبقى YouTube ربط قناة/نشر نصوص لا مكان إدارة الأصل.

### 91. [P2] GitHub App readiness مخفية داخل Developer screen بدل اتصال repository واضح
**المواضع:** `src/components/DevelopersView.tsx:738–760,1473–1487`, `src/lib/integrations-hub.ts:363–380`

**ما يحدث:** صفحة المطور قد تعرض OAuth connected وتعرض رابط تثبيت App بشكل جانبي بعد تحميل repositories؛ Integration Hub لا يبين حالة App لكل repository.

**الإصلاح:** أضف Repo Connection detail ضمن Developer Workbench: OAuth identity, app installation, repo selection, write permission, webhook delivery. لا تكتفِ ببطاقة الحساب.

### 92. [P2] Twitch telemetry يظهر في Campaigns وClips بدل مساحة Streaming مفهومة
**المواضع:** `src/components/CreatorsAndStudioView.tsx:969–1015`

**ما يحدث:** لوحة Twitch Live Telemetry/Clip Importer تظهر فقط إذا tab campaigns أو clips، لا توجد تبويبة مستقلة لبث/قناة مباشرة رغم أن Creator Hub يصف Twitch/OBS محورًا أساسيًا.

**الإصلاح:** إضافة تبويب Streaming أو Live Center يجمع Twitch status + OBS Bridge + EventSub + Discord destination، ويترك Campaigns للحملات وClips للمقاطع.

### 93. [P1] تعريف Workspaces يخلط Bot/Apps مع حسابات OAuth في مفاتيح التكامل
**المواضع:** `src/lib/workspaces.ts:93–200`, `src/types/platform.ts:943–971`, `src/lib/integrations-truth.ts:70–80`

**ما يحدث:** Community OS يعلن OAuth/Webhook فقط ولا يذكر Bot installation؛ Developer Workbench يذكر GitHub OAuth/Discord webhook دون GitHub App; لا وجود `discord_bot` أو `github_app` في أنواع Integration Hub.

**الإصلاح:** أنواع اتصال منفصلة scoped to entity. لا يلزم أن تكون كلها في نفس بطاقة الحساب، لكن يجب تمثيلها في registry مع ownership وpermissions وhealth. مثال: Discord OAuth Account → Guild Bot Installation → Channel Webhook. GitHub Account → GitHub App Installation → Repo Permission.

### 94. [P1] OAuth status semantics تقول Connected and Verified اعتمادًا على صف DB
**الموضع:** `src/lib/integrations-hub.ts:32–80`

**ما يحدث:** عند `row.status==='connected'` ترجع الدالة `Connected and Verified`، ويكون سبب الحالة إما `lastSyncAt` المخزن أو أن OAuth handshake اكتمل. لا يوجد live provider check هنا.

**الإصلاح:** حالات منفصلة: `Authorized`, `Last sync succeeded at`, `Provider test passed at`, `Feature operation passed`. لا تستخدم Verified إلا مع اختبار فعلي وتاريخ دليل.

### 95. [P1] YouTube Quota telemetry قد تفشل بصمت وتعرض استخدامًا ناقصًا
**مكرر مرجعيًا للبند 80.**

### 96. [P2] YouTube sync endpoint لا يثبت أن channel picker هو المصدر المختار
**مكرر مرجعيًا للبند 71/72/74.**

### 97. [P1] حالة Twitch stale قد تؤثر في إعلان Go Live
**مكرر مرجعيًا للبند 78/79.**

### 98. [P1] Discord Webhook وBot لا يظهران كاتصالين لهما صلاحيات مختلفة
**مكرر مرجعيًا للبند 77.**

### 99. [P1] FiveM Hub وAPI لا يستخدمان نفس تعريف heartbeat الحقيقي
**مكرر مرجعيًا للبند 10/69.**

### 100. [P1] اختيار الحساب/القناة/الجهاز غير ثابت في مركز التكاملات
**ملخص عابر للخدمات:** Discord Webhooks متعددة، OBS Devices متعددة، Blender Sessions متعددة، YouTube Channels متعددة، FiveM Servers متعددة، GitHub Repositories متعددة؛ بينما الواجهة/الـtypes تعرض غالبًا بطاقة لكل provider أو أحدث اتصال.  
**الإصلاح:** connection registry entity-scoped؛ كل اتصال يملك `connectionId`, `provider`, `entityType`, `entityId`, `status`, `verifiedAt`, `lastSeenAt`, `permissions`, `lastError`. يجب أن ترسل الواجهة connection/entity ID في كل test/sync/disconnect/action. إذا كان ID موجودًا وغير صالح، ارفض ولا تختَر اتصالًا آخر.

---

# الجزء الثاني — هل أماكن التكاملات منطقية حسب نوع المستخدم؟

التقسيم الحالي في `src/lib/workspaces.ts:75–200` **منطقي إجمالًا** لكنه يحتاج تنظيمًا أدق داخل كل مساحة:

| فئة المستخدم | المساحة الحالية | التكاملات/الميزات الصحيحة | الحكم على التمركز الحالي |
|---|---|---|---|
| لاعب | `player` | Squad Pass، Rally، FIXLOOP، Discover، Discord OAuth اختياري | منطقي؛ لا ينبغي إظهار OBS/Blender/GitHub كأدوات إدارة له |
| مالك FiveM | `server_os` | FiveM Resource لكل سيرفر، Discord Guild Bot، Webhook قناة، Restart Readiness، Squad Pass | تصنيف صحيح، لكن حالة كل سيرفر ومجتمعه يجب أن تكون كيانًا منفصلًا |
| صانع محتوى/Streamer | `creator_hub` | OBS لكل جهاز، Twitch لكل قناة، YouTube لكل قناة، Discord announcement destination | التجميع صحيح، لكن يحتاج Live Center واضحًا وفصل اتصال OBS عن Twitch OAuth |
| مطور | `developer_workbench` | GitHub OAuth account، GitHub App installation per org/repo، Releases، FIXLOOP | صحيح، لكن OAuth لا يساوي صلاحية Release؛ اعرض حالة كل repo |
| مالك Discord | `community_os` | Discord OAuth للهوية/Guilds، Bot installation لكل Guild، Webhook لكل قناة، Trust Board | يجب أن يكون إعداد Bot/Board داخل community entity، مع بطاقة حالة مستقلة في مركز التكاملات |
| مصمم Blender | `asset_studio` | Blender Extension session، Asset Project، QA، Upload/Review، Build Story، YouTube optional | Blender موجود في المساحة الصحيحة؛ Build Story في YouTube/Creator Hub تموضع خاطئ |
| مزود Managed Ops | `managed_ops` | FiveM fleet، managed agent، Ops alerts | منطقي، ويحتاج fleet view لكل server مع حالة مستقلة |

**مبدأ الفصل:**
- OAuth Account = هوية/تفويض حساب مزود.
- App/Bot Installation = تطبيق مثبت وصلاحيات على مؤسسة/Guild/Repo.
- Webhook = وجهة إرسال واحدة.
- Local Bridge/Extension = جهاز/عملية محلية لها last heartbeat.
- Entity = قناة/سيرفر/مؤسسة/مستودع/مجتمع محدد.
- Feature = عمل فعلي مثل Release/Upload/Go Live/Marker.

لا يجوز أن تُختصر هذه كلها إلى `Connected` واحدة.

---

# الجزء الثالث — الشكل الصحيح المقترح لمركز التكاملات والتنقل

## 1. Integration Center

كل تكامل يظهر كبطاقة مجمعة مع قائمة كِياناتها، لا صف واحد لكل provider:

**Discord**
- Account: OAuth identity + Guilds read.
- لكل Guild: Bot installed? permissions? consent? selected announcement channel?
- لكل Channel Webhook: test result, last delivery, event toggles.

**FiveM**
- بطاقة لكل serverId: key status, actual runtime heartbeat, latest snapshot freshness, resource version.
- owner diagnostic منفصل عن runtime heartbeat.

**OBS**
- بطاقة لكل device connection: machine label, OBS websocket state, last heartbeat, active streaming session, pairing expiry.
- Disconnect/Rotate لكل جهاز.

**Blender**
- جلسة لكل machine/Blender version: OAuth status، extension last seen، project context، upload/QA result.

**Twitch**
- قناة واحدة أو أكثر: OAuth authorized, Helix verified at, Live/Offline/Unknown.
- EventSub endpoint/secret/subscriptions/last event منفصلة.

**YouTube**
- قناة لكل connectionId: readonly scope، last API test، quota telemetry health، disconnect single channel.

**GitHub**
- Account OAuth، App Installation لكل org، Repo selection، write permission، webhook delivery منفصلة.

## 2. التنقل

- Player Network: Home / Discover / Rally / FIXLOOP / Communities / Squad Pass.
- Server OS: Servers / Restart Readiness / Community Link / Alerts / FIXLOOP / Squad Pass.
- Creator Hub: Live Center (OBS + Twitch + Discord) / Moment Desk / YouTube Channels / Clips / Campaigns.
- Developer Workbench: Repositories / GitHub App Status / Releases / FIXLOOP / Scripts.
- Community OS: Guild Connection / Bot & Permissions / Channel Webhooks / Trust Board / Events / Rally.
- Asset Studio: Projects / Blender Sessions / QA / Versions / Review / Build Story / Publish.
- Managed Ops: Fleet / Agents / Snapshots / Alerts / Team.

يجب أن يكون هذا التعريف نفسه مصدر desktop وmobile، وعدم جعل روابط الميزات مخفية فقط بسبب collapsed sidebar.

## 3. قواعد تسمية الحالات

لا تستخدم كلمة Connected لكل شيء. استخدم:
- `Not configured`
- `Credentials configured`
- `Authorized`
- `Installed`
- `Permission missing`
- `Reachability verified at [time]`
- `Last seen [time]`
- `Stale / Unknown`
- `Feature test passed`
- `Disconnected / Revoked / Expired`

---

# الجزء الرابع — الترتيب الصحيح للإصلاح

1. **مصدر الحقيقة والحزم:** امنع بناء ZIP من مصدرين، وابنِ FiveM/OBS/Blender من مصدر معتمد واحد، واختبر كل ملف داخل الأرشيف النهائي.
2. **إطار الاتصال والكيان:** أضف Entity-scoped connection IDs لجميع الأجهزة/القنوات/السيرفرات/Guilds/repos. لا تختزل provider إلى صف واحد.
3. **الصلاحيات:** افصل OAuth عن Bot/App/Webhook، وطبق Permission matrix حسب المستخدم والكيان والفعل.
4. **سلامة الحالة:** أصلح FiveM heartbeat، Twitch stale/EventSub، Blender lastSeen، YouTube channel selection، OBS device/session.
5. **Discord:** resolver واحد لمجتمع→سيرفر، Board Enabled enforcement، status filters/counts مشتركة.
6. **ميزات المستخدم:** إصلاح Squad Pass وRally وBuild Story وOBS Moment Desk وRestart Readiness حسب الترتيب أعلاه.
7. **تموضع الواجهة:** انقل Build Story إلى Asset Studio، Moment Desk إلى مدخل مباشر، Live Center يجمع OBS/Twitch، واجعل الهاتف والكمبيوتر يستخدمان نفس قائمة المساحة.
8. **Paywall/Quota:** اربط كل gate بزر الخطة التي تزيد metric الفعلي، وأرسل tenant context الصحيح.
9. **اختبارات تكامل:** mock + unit + DB integration + Playwright E2E + provider sandbox؛ لا تستخدم production actions.
10. **الإصدار:** ابنِ ZIPs، تحقق من SHA-256، وثبّت نسخة الإضافة في بيئة اختبار خارجية، ثم اختبر مسار install/update/uninstall.

---

# الجزء الخامس — اختبارات القبول الإلزامية

1. مستخدم لديه 3 FiveM servers: كل بطاقة تعرض heartbeat واسم serverId نفسه.
2. Owner diagnostic حديث مع runtime heartbeat قديم: الحالة Live لا تكون Connected.
3. OBS لديه 3 أجهزة: Disconnect لجهاز واحد لا يوقف البقية.
4. OBS Moment Desk: اختر session قديمة وأنشئ Marker؛ يجب أن يتبع Session ID المختار.
5. Marker request بعد timeout: Retry لا ينشئ Marker ثانيًا.
6. Outbox: 401 لا يحذف marker، بل يطلب re-auth ويحتفظ بها.
7. Outbox: 2 markers success + 1 rejected يعرض نجاحين ورفضًا واحدًا.
8. Outbox: flush متزامنان لا يضيعان أي عنصر.
9. YouTube لديه 3 قنوات: sync/delete/test على channel B لا يمس A/C.
10. YouTube connectionId غير صالح: 404/403، لا fallback إلى قناة أخرى.
11. Twitch Secret موجود لكن subscription غير مثبتة: الحالة Secret Configured وليس Connected.
12. Twitch sync stale مع config live=true: الواجهة UNKNOWN/STALE، ولا يصدر Go Live verified.
13. Discord OAuth فقط دون Bot: الواجهة لا تقول Bot Connected.
14. Bot مثبت في Guild A وWebhook لقناة B: لا تخلط حالة الإعدادين.
15. Community board disabled: GET page/API/Discord command كلها ترفض عرض المحتوى.
16. Community مرتبطة بـServer A: status/report/board كلها تستخدم A لا أول سيرفر لمالك المجتمع.
17. Trust Board وDiscord تعرضان نفس مجموعة issue statuses.
18. FIXLOOP watcher لا يغير Me Too votes.
19. GitHub OAuth connected دون App installation: repo release يظهر Missing App Permission لا Ready.
20. GitHub App مثبت على repo A فقط: repo B لا يُعرض Write Ready.
21. Blender جلسة صالحة لكن lastSeen قديم: Authorized وليس Extension Online.
22. Build Story بعد revoke: الصفحة العامة 404/410 ولا تعرض metadata.
23. Build Story create مرتين متزامنتين: يرجع نفس story/idempotent لا 500.
24. Squad Pass: جعل السيرفر Private بعد إنشاء الدعوة يمنع POST join.
25. Rally: Report ينشئ record حقيقيًا، وعدم الحفظ لا يظهر نجاحًا.
26. Rally: تسجيل guest بنفس الحساب يدمج participant ولا يكرر المقعد.
27. Rally: خروج admitted يرقّي أقدم waitlisted في transaction.
28. Rally: unknown action يرجع 400 ولا يغلق اللوحة.
29. Restart Readiness: Snapshot فارغ/مقطوع يعطي INCOMPLETE لا READY.
30. Restart Readiness: stale snapshot لا يعرض counts على أنها current.
31. Mobile/desktop: نفس primaryNav ونفس role permissions لكل workspace.
32. Preview-only workspace: لا يعرض forms تنتهي بـ403؛ يعرض Preview mode read-only.
33. Rally يظهر من قائمة الهاتف وdesktop، ويكون active route.
34. Collapsed sidebar: Integrations/Distribution/Growth ما زالت قابلة للوصول.
35. Build Story يوجد في Asset Studio، بينما Creator Hub يعرض رابط قصة منشورة فقط عند السماح.
36. Moment Desk يصل إليه المستخدم من مدخل واضح في Creator Hub دون 4 مستويات.
37. Discord Webhook Test يذهب إلى endpoint الصحيح ويعرض نتيجة حقيقية.
38. Re-verify Live ينفذ provider test ويعرض verifiedAt، وليس DB refresh.
39. Payment quota gate يقود إلى billing للـTenant نفسه، والخطة المقترحة ترفع metric المحدد.
40. Build outputs: كل ZIP يحمل ملفات المصدر الصحيحة؛ Blender manifest في الجذر؛ `/sqready` موجود في FiveM bundle.

---

# مراجع تفصيلية مرتبطة بهذه الجولة

للحفاظ على كل تفاصيل التدقيق السابقة وعدم إخفاء نتائج الدفع والميزة:

- `SIDEQUEST_UPDATED_ARCHIVE_FULL_AUDIT_AR.md` — تدقيق الأرشيف الثاني الأول، 27 نتيجة.
- `SIDEQUEST_ADDED_FEATURES_DEEP_LOGIC_AUDIT_AR.md` — تدقيق الميزات المضافة، 36 نتيجة.
- `SIDEQUEST_UI_BILLING_QUOTA_DEEP_AUDIT_AR.md` — تدقيق الواجهة والدفع والحصص، 23 نتيجة.

هذا التقرير يجمع النتائج ذات الصلة بالتكاملات والتموضع والـnavigation ويزيل التكرار بينها. يجب إغلاق أي بند فقط بعد اختبار قبول يثبت إصلاحه، وليس لمجرد تعديل النص أو إضافة Migration.

## الحكم النهائي

التقسيم الأساسي للمساحات في `workspaces.ts` منطقي من حيث أنواع المستخدمين، لكن مركز التكاملات الحالي لا يمثل تعدد الكيانات، ولا يفرق بصورة كاملة بين OAuth وBot/App/Webhook وLocal Bridge. لذلك توجد حالات Connected مضللة، وفصل جماعي غير مقصود، وقنوات/أجهزة مخفية، وتوجيه Discord غير ثابت. كما أن التنقل بين Desktop/Mobile وPreview mode غير موحد، وتموضع Build Story وMoment Desk يضع بعض الميزات في مساحات يصعب على جمهورها الصحيح العثور عليها.

**لم يُعدّل المصدر في هذه الجولة.** النتائج أعلاه مبنية على تدقيق الكود والاختبارات المحلية المتاحة. لا أدّعي أن كل التكاملات اختُبرت مع مزوديها الحقيقيين أو أن بناء الإنتاج نجح؛ تلك تحتاج بيئة staging وحسابات sandbox وأجهزة OBS/Blender/FXServer فعلية.
