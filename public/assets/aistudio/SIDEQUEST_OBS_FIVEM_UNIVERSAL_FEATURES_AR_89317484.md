# SIDEQUEST — ميزات OBS وFiveM وميزة النمو المجانية العامة

**مواصفات تنفيذ هندسية مبنية على شجرة المصدر المرفقة**  
النسخة التي تمت معاينتها: `SIDEQUESTv2-main` المستخرجة من `SIDEQUESTv2-main (3).zip`  
الحالة: تصميم تنفيذي وكود مرجعي، **وليس دمجًا فعليًا في ملفات المصدر**.

---

## القرار المنتجّي

نضيف ثلاث ميزات فقط، لكل واحدة وظيفة محددة وقيمة قابلة للقياس:

1. **OBS Moment Desk** — علامات لحظات البث وقائمة تسليم للمحرر، دون تسجيل الفيديو أو رفعه أو معالجته سحابيًا.
2. **FiveM Restart Readiness** — فحص جاهزية قبل إعادة التشغيل أو النشر، اعتمادًا على حالة الموارد والاعتماديات وإعدادات وجودها، دون الادعاء أنه يفحص الكود أو يمنع إعادة التشغيل آليًا.
3. **SIDEQUEST Rally** — لوحة تعاون عامة مجانية لأي شخص: لعب، اختبار إصلاح، مراجعة أصل Blender، جلسة مشاهدة، أو طلب مساعدة. الرابط هو أداة التنسيق نفسها، لذلك يرسله المنشئ للمشاركين بطبيعة المهمة، لا لأن الوصول إلى الميزة محجوب خلف المشاركة.

لا ننشئ ميزة رابعة، ولا نكرر Squad Ready Pass أو Community Trust Board أو Build Story Kit من الوثيقة السابقة. Rally أوسع من دعوة فريق لعب: هي لوحة عمل قصيرة العمر لأي نشاط جماعي.

## قواعد تمنع الضرر والتكلفة

- لا فيديوهات ولا صور مرفوعة ولا ملفات ZIP لهذه الميزات.
- لا استدعاء AI ولا polling دائم ولا مهام خلفية ثقيلة.
- OBS يرسل حدثًا صغيرًا عند ضغط المستخدم فقط.
- FiveM يرسل Snapshot عند طلب `/sqready` أو من لوحة المالك، لا كل ثانية.
- صفحات Rally تنفذ استعلامًا محدودًا وتستخدم انتهاء صلاحية تلقائيًا.
- لا نعرض اتصالًا أو بثًا أو جاهزية إلا بدليل حديث ومن المصدر الصحيح.
- لا نجعل النشر القسري أو دعوة الأصدقاء شرطًا للوصول إلى الوظيفة الأساسية.
- لا نمنح مكافآت على عدد النقرات أو الزيارات؛ هذا يصنع تلاعبًا وسبامًا.

---

# 1) OBS Moment Desk

## 1.1 المشكلة التي يحلها

أثناء البث، يلاحظ المبدع لحظة مهمة: لقطة مضحكة، خطأ تقني، لحظة فوز، سؤال من الجمهور، أو مقطع يريد إرساله للمحرر. غالبًا يضطر إلى تدوين التوقيت يدويًا أو البحث لساعات في التسجيل بعد البث.

Moment Desk يحول هذه اللحظة إلى Bookmark دقيق داخل جلسة OBS، مع اسم المشهد وملاحظة قصيرة وتصنيف. بعد البث ينشئ Edit Handoff يمكن إرساله إلى المحرر أو المشرف أو Discord.

**لا يدّعي النظام أنه أنشأ Clip أو MP4.** هو يحفظ التوقيت والبيانات فقط، ويربطها بعنوان VOD يضيفه المبدع إن كان متاحًا.

## 1.2 المستخدم المستهدف والقيمة

- المبدع: لا ينسى اللحظات المهمة ولا يعيد مشاهدة ساعات كاملة للبحث عنها.
- المحرر: يستلم قائمة توقيتات وتعليمات بدل رسائل مبعثرة.
- المشرف: يميز لحظات الجمهور والأسئلة والحوادث التي تحتاج متابعة.
- SIDEQUEST: يصبح رابط Moment Board مادة عمل حقيقية يشاركها المبدع مع فريقه ومجتمعه.

## 1.3 تجربة الاستخدام

1. يفتح المبدع `Creator Studio → OBS → Moment Desk`.
2. يختار جهاز OBS النشط ويشاهد هل OBS متصل وهل يوجد Stream Session فعلية.
3. أثناء البث يضغط زر `Mark Moment` داخل لوحة OBS، أو يستخدم Hotkey اختياريًا يفعّله محليًا من OBS Bridge.
4. يختار تصنيفًا سريعًا: `Highlight`, `Funny`, `Bug`, `Question`, `Sponsor`, `Editor Note` ويضيف ملاحظة لا تتجاوز 240 حرفًا.
5. Bridge يرسل Marker إلى SIDEQUEST، والخادم يحسب التوقيت من `obs_stream_sessions.started_at`، لا من توقيت يرسله العميل.
6. بعد البث يضيف المبدع رابط VOD يدويًا أو يختار رابطًا معروفًا من اتصاله. لأن YouTube الحالي Read-only، لا نعد بإنشاء فيديو أو Clip أو نشره.
7. ينشئ رابط `Editor Handoff` بصلاحية قراءة فقط، منتهي الصلاحية وقابل للإلغاء.
8. المحرر يفتح الصفحة، يرى التوقيتات والملاحظات، وينسخ قائمة المونتاج بصيغة CSV أو نص.

## 1.4 موضع الدمج في الكود الحالي

- الواجهة: `src/components/ObsStudioPanel.tsx`
- API OBS الحالي: `app/api/integrations/obs/route.ts`
- مزامنة Bridge الحالية: `app/api/integrations/obs/sync/route.ts`
- تطبيق Bridge: `packages/sidequest-obs-bridge/src/main.js`
- IPC: `packages/sidequest-obs-bridge/src/preload.js`
- واجهة Bridge: `packages/sidequest-obs-bridge/src/renderer/index.html` و`renderer.js`
- اتصال OBS WebSocket: `packages/sidequest-obs-bridge/src/obs-ws-v5.js`
- مخطط Drizzle: `src/db/schema.ts`
- الترحيل التالي المقترح: `supabase/migrations/0023_obs_moment_desk.sql`

لا تنشئ OBS Bridge جديدًا. استخدم الاتصال المحلي الحالي، ونظام pairing/token الحالي، ولا تسمح للمتصفح بالاتصال مباشرة بـOBS WebSocket.

## 1.5 قاعدة البيانات — SQL Migration

```sql
CREATE TABLE IF NOT EXISTS public.obs_session_markers (
  id BIGSERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES public.obs_stream_sessions(id) ON DELETE CASCADE,
  connection_id INTEGER NOT NULL REFERENCES public.obs_connections(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(80) NOT NULL,
  offset_seconds INTEGER NOT NULL CHECK (offset_seconds >= 0),
  category TEXT NOT NULL CHECK (category IN (
    'highlight', 'funny', 'bug', 'question', 'sponsor', 'editor_note'
  )),
  note VARCHAR(240) NOT NULL DEFAULT '',
  scene_name VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_obs_markers_session_offset
  ON public.obs_session_markers(session_id, offset_seconds ASC);

CREATE INDEX IF NOT EXISTS idx_obs_markers_user_created
  ON public.obs_session_markers(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.obs_session_shares (
  id BIGSERIAL PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES public.obs_stream_sessions(id) ON DELETE CASCADE,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  include_scene_names BOOLEAN NOT NULL DEFAULT FALSE,
  vod_url TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_obs_session_shares_session
  ON public.obs_session_shares(session_id);

ALTER TABLE public.obs_session_markers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.obs_session_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS obs_markers_owner_select ON public.obs_session_markers;
CREATE POLICY obs_markers_owner_select ON public.obs_session_markers
  FOR SELECT TO authenticated
  USING (user_id = public.current_sq_user_id() OR public.is_sq_staff());

DROP POLICY IF EXISTS obs_shares_owner_all ON public.obs_session_shares;
CREATE POLICY obs_shares_owner_all ON public.obs_session_shares
  FOR ALL TO authenticated
  USING (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff())
  WITH CHECK (owner_user_id = public.current_sq_user_id() OR public.is_sq_staff());

-- لا تمنح anon صلاحية قراءة الجدولين مباشرة. القراءة العامة تكون من API
-- يتحقق من hash الرمز وتاريخ الصلاحية ويختار أعمدة آمنة فقط.
```

إذا كان `obs_stream_sessions.id` في قاعدة الإنتاج من نوع `serial/integer` كما في `src/db/schema.ts`، أبقِ FK من النوع integer؛ لا تنشئ `bigint` FK غير متطابق.

### Drizzle schema المقترح

أضف في `src/db/schema.ts` تعريفين يطابقان SQL حرفيًا:

```ts
export const obsSessionMarkers = pgTable('obs_session_markers', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id').references(() => obsStreamSessions.id, { onDelete: 'cascade' }).notNull(),
  connectionId: integer('connection_id').references(() => obsConnections.id, { onDelete: 'cascade' }).notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  offsetSeconds: integer('offset_seconds').notNull(),
  category: text('category').notNull(),
  note: text('note').default('').notNull(),
  sceneName: text('scene_name'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const obsSessionShares = pgTable('obs_session_shares', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id').references(() => obsStreamSessions.id, { onDelete: 'cascade' }).notNull(),
  ownerUserId: integer('owner_user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  includeSceneNames: boolean('include_scene_names').default(false).notNull(),
  vodUrl: text('vod_url'),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
```

أضف `uniqueIndex` في Drizzle على `(connectionId, idempotencyKey)` حتى يطابق قيد SQL. لا تعتمد على TypeScript وحده في منع التكرار.

## 1.6 API — تسجيل Marker من Bridge

المسار المقترح: `app/api/integrations/obs/markers/route.ts`

العقد:

- `POST` يقبل Bearer Bridge Token فقط.
- لا يقبل `userId` أو `sessionId` من جسم الطلب كمصدر ثقة.
- يستخرج `obs_connections` من تجزئة الرمز.
- يبحث عن أحدث جلسة `status='live'` لنفس `connectionId`.
- يحسب `offsetSeconds` من وقت الخادم.
- يستخدم `idempotencyKey` الذي أنشأه Bridge محليًا.
- لا يُدخل Marker إذا لا توجد جلسة Live.
- لا يغيّر Heartbeat أو حالة اتصال OBS.

```ts
const MARKER_CATEGORIES = new Set([
  'highlight', 'funny', 'bug', 'question', 'sponsor', 'editor_note',
]);

function cleanNote(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 240);
}

// بعد findBridgeByBearer(req) والتحقق من rate limit وJSON:
const category = String(body.category || 'highlight');
if (!MARKER_CATEGORIES.has(category)) {
  return NextResponse.json({ error: 'Unsupported marker category' }, { status: 400 });
}
const idempotencyKey = String(body.idempotencyKey || '');
if (!/^[A-Za-z0-9_-]{16,80}$/.test(idempotencyKey)) {
  return NextResponse.json({ error: 'Invalid idempotency key' }, { status: 400 });
}

const [session] = await db.select().from(obsStreamSessions)
  .where(and(
    eq(obsStreamSessions.connectionId, conn.id),
    eq(obsStreamSessions.userId, conn.userId),
    eq(obsStreamSessions.status, 'live'),
  ))
  .orderBy(desc(obsStreamSessions.startedAt))
  .limit(1);

if (!session) {
  return NextResponse.json({ error: 'No active OBS stream session' }, { status: 409 });
}

const offsetSeconds = Math.max(0, Math.floor((Date.now() - session.startedAt.getTime()) / 1000));
const note = cleanNote(body.note);
const sceneName = String(body.sceneName || '').trim().slice(0, 120) || null;

// استخدم INSERT ... ON CONFLICT DO NOTHING ثم اقرأ السجل الموجود عند التكرار.
// يجب أن يكون الإدخال وقراءة النتيجة داخل مسار idempotent، وألا يصنع Marker ثانيًا.
```

**مهم:** `findBridgeByBearer` موجود حاليًا داخل `app/api/integrations/obs/sync/route.ts` بوصفه helper محليًا. انقله إلى `src/lib/obs-bridge-auth.ts` مع اختبارات، ثم استورده في sync وmarkers بدل نسخ التحقق بنسختين.

## 1.7 Bridge — Hotkey وOutbox محلي

في `main.js`:

- استخدم `globalShortcut` من Electron بعد تفعيل اختصار يختاره المستخدم.
- سجّل hotkey واحدًا فقط، وألغِ تسجيله في `will-quit`.
- لا تسجل اختصارًا افتراضيًا قد يتعارض مع اختصارات ألعاب المستخدم. اجعل الافتراضي `غير مفعّل` إلى أن يختاره.
- عند الضغط، أنشئ `idempotencyKey` عشوائيًا في Bridge.
- أرسل إلى API عبر Bridge Token الحالي.
- إذا فشل الاتصال، احتفظ بـOutbox صغير محلي (حد أقصى 50 Marker) في CredentialStore، ثم أعد المحاولة عند Sync لاحق.
- لا تُعد إرسال Marker بعد رد `200/201`، واحفظ تأكيد الخادم قبل حذف العنصر من Outbox.
- لا تعرض `Saved` قبل أن يؤكد الخادم الحفظ. استخدم حالات `Queued locally`, `Syncing`, `Saved`, `Failed`.

مثال آلية outbox:

```js
async function submitMarker(marker) {
  const current = store.load();
  const outbox = Array.isArray(current.markerOutbox) ? current.markerOutbox : [];
  const queued = [...outbox, marker].slice(-50);
  store.save({ ...current, markerOutbox: queued });
  return flushMarkerOutbox();
}

async function flushMarkerOutbox() {
  const creds = store.load();
  const outbox = Array.isArray(creds.markerOutbox) ? creds.markerOutbox : [];
  const remaining = [];
  for (const marker of outbox) {
    try {
      const res = await fetch(`${creds.sidequestUrl}/api/integrations/obs/markers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creds.bridgeToken}`,
        },
        body: JSON.stringify(marker),
      });
      if (!res.ok && res.status !== 409) remaining.push(marker);
      // 409 تعني لا توجد جلسة Live؛ لا تحولها إلى Marker محفوظ.
      // احتفظ بها فقط إذا اختير سلوك إعادة المحاولة الموثق، وإلا اعرض فشلًا واضحًا.
    } catch {
      remaining.push(marker);
    }
  }
  store.save({ ...creds, markerOutbox: remaining });
}
```

الكود أعلاه Skeleton؛ قبل اعتماده يجب حسم سياسة `409`: Marker خارج جلسة البث لا يُقبل بصمت. الأفضل إظهار رسالة `لا توجد جلسة بث نشطة` وعدم تخزينه كأنه توقيت صالح.

## 1.8 Edit Handoff Share

- أنشئ رمزًا عشوائيًا 32 بايت، لا تستعمل session ID أو user ID في الرابط.
- خزّن `SHA-256(token)` فقط في `token_hash`.
- أظهر الرمز الخام مرة واحدة لصاحب الجلسة عند إنشاء الرابط.
- `expires_at` الافتراضي 7 أيام، مع زر revoke.
- لا تسمح للزائر العام بالتعليق أو تعديل Marker. النسخة الأولى قراءة/نسخ فقط.
- `vod_url` يقبل HTTPS على YouTube/Twitch فقط، ولا تجلب الصفحة من الخادم.
- لا تُظهر FPS/CPU أو أسماء المشاهد افتراضيًا؛ `include_scene_names=false`.
- صفحة عامة `app/s/obs/[token]/page.tsx` وAPI عام يقدمان فقط: عنوان الجلسة/مدة الجلسة/التوقيت/التصنيف/الملاحظة ورابط VOD إن وافق المالك.

## 1.9 اختبارات OBS الإلزامية

1. Marker بدون جلسة Live يعيد `409` ولا يخزن سجلًا.
2. Bridge Token من جهاز A لا يستطيع Marker على جهاز B.
3. إرسال idempotencyKey نفسه مرتين ينشئ Marker واحدًا.
4. العميل يرسل `offsetSeconds=999999` ويتم تجاهله؛ الحساب من وقت الخادم.
5. انتهاء الجلسة بين جلبها والإدخال لا ينتج Marker يتجاوز مدة الجلسة بلا تحقق.
6. فشل الشبكة يحفظ Marker محليًا ويعيده مرة واحدة فقط بعد الاتصال.
7. Share token منتهي/ملغى لا يعرض شيئًا.
8. Share لا يكشف userId أو connectionId أو bridgeToken أو telemetry.
9. إدخال رابط `javascript:` أو `http://127.0.0.1` يرفض.
10. Hotkey غير مسجل افتراضيًا ولا يسجل مرتين.

**مقياس نجاح الميزة:** نسبة Markers التي تأكد حفظها، وعدد جلسات تسليم المحرر المفتوحة، لا عدد مرات فتح رابط تسويقي.

---

# 2) FiveM Restart Readiness

## 2.1 المشكلة التي يحلها

قبل أن يعلن مالك السيرفر عن فتحه أو ينفذ Restart بعد تحديث Script، يحتاج إلى معرفة هل الموارد الأساسية بدأت، وهل الاعتماديات المطلوبة متاحة، وهل الإعدادات الأساسية موجودة. اليوم توجد نبضة FiveM وجرد موارد، ويوجد `sq_startup_planner` مساعد، لكن لا توجد نتيجة preflight موحدة تميز بين:

- سيرفر متصل.
- سيرفر موارده الأساسية جاهزة.
- سيرفر به موارد ناقصة أو متوقفة.
- فحص قديم لا يجوز استخدامه للحكم الحالي.

ميزة Restart Readiness تنشئ Snapshot محدودًا قبل النشر/إعادة التشغيل. **هي لا تنفذ Restart، ولا توقف FXServer، ولا تعد بفحص جودة الكود أو سلامة جميع Scripts.**

## 2.2 القيمة

- مالك السيرفر: يكتشف الموارد الناقصة قبل فتح السيرفر للاعبين.
- المطور: يرى أي dependency يجب أن تعمل قبل اختبار Script.
- اللاعب: لا يرى إلا حالة عامة بسيطة إذا اختار المالك نشرها.
- Discord: يمكن نشر رسالة مختصرة: `Ready`, `Blocked`, `Unknown` مع وقت الفحص، دون أسماء Convars أو أسرار أو قائمة موارد خاصة.

## 2.3 ما يفحصه فعلًا

**Mandatory checks** يحددها المالك يدويًا داخل `config.lua`:

- حالة الموارد الأساسية من `GetResourceState`.
- توافر أسماء Convars المطلوبة فقط (هل القيمة غير فارغة، دون إرسال القيمة).
- إصدار Resource الخاص بـSIDEQUEST.
- FXServer Artifact Version كما يوفّره `GetConvar('version', '')`.
- Framework الذي اكتشفه Adapter.
- عدد اللاعبين الحالي والحد الأقصى (اختياري، ولا يؤثر في readiness إلا إذا وضع المالك قاعدة صريحة).

**لا يفحص:**
- صحة اتصال قاعدة البيانات الداخلية إلا إذا قدم المورد اختبارًا صريحًا وآمنًا.
- صحة كود كل Resource.
- عدم وجود Errors في كل موارد FXServer.
- سلامة ملفات العميل أو أداء الشبكة في كل اللاعبين.
- أن السيرفر قابل للانضمام من الإنترنت إذا لم ينفذ فحص اتصال خارجي مستقل.

## 2.4 موضع الدمج الحالي

- Lua resource: `packages/sidequest/server.lua`
- إعداد: `packages/sidequest/config.lua`
- إعداد Server only: `packages/sidequest/server_config.lua`
- API: `app/api/integrations/fivem/route.ts`
- صفحة السيرفر: `src/components/ServersView.tsx`
- مخطط قاعدة البيانات: `src/db/schema.ts`
- الترحيل: `supabase/migrations/0024_fivem_ops_readiness.sql`

**لا تنشئ موردًا ثانيًا** إذا كان `packages/sidequest` يؤدي وظيفة heartbeat وingame report بالفعل. أضف وظيفة Ops إليه مع إبقاء المفتاح server-only.

## 2.5 الإعداد في config.lua

```lua
Config.OpsReadiness = {
    Enabled = true,
    Command = 'sqready',
    -- أسماء الموارد المطلوبة. راجعها حسب Framework الفعلي للسيرفر.
    RequiredResources = { 'oxmysql' },
    OptionalResources = { 'qb-core' },
    -- تحقق من وجود الإعداد فقط؛ لا ترسل قيمته مطلقًا.
    RequiredConvars = { 'sv_projectName', 'sv_maxclients' },
    PublishPublicSummary = false,
    MaxSnapshotResources = 120,
}
```

لا تضع `mysql_connection_string` أو `sv_licenseKey` في تقرير عام. حتى لو فحصنا وجودها محليًا، لا نرسل قيمتها ولا نعرضها في واجهة الويب.

## 2.6 Lua — بناء تقرير Preflight آمن

أضف إلى `packages/sidequest/server.lua`:

```lua
local function safeResourceState(name)
    local clean = tostring(name or '')
    if clean == '' or #clean > 80 or clean:find('[^%w_%-]') then
        return 'invalid'
    end
    local ok, state = pcall(GetResourceState, clean)
    if not ok then return 'unknown' end
    return tostring(state or 'unknown')
end

local function buildOpsSnapshot()
    local ops = Config and Config.OpsReadiness or {}
    local required = type(ops.RequiredResources) == 'table' and ops.RequiredResources or {}
    local optional = type(ops.OptionalResources) == 'table' and ops.OptionalResources or {}
    local requiredConvars = type(ops.RequiredConvars) == 'table' and ops.RequiredConvars or {}
    local checks = {}
    local blockers, warnings = 0, 0

    for _, name in ipairs(required) do
        local state = safeResourceState(name)
        local ok = state == 'started'
        checks[#checks + 1] = {
            kind = 'resource', name = tostring(name):sub(1, 80),
            required = true, state = state, passed = ok
        }
        if not ok then blockers = blockers + 1 end
    end

    for _, name in ipairs(optional) do
        local state = safeResourceState(name)
        local ok = state == 'started'
        checks[#checks + 1] = {
            kind = 'resource', name = tostring(name):sub(1, 80),
            required = false, state = state, passed = ok
        }
        if not ok then warnings = warnings + 1 end
    end

    for _, name in ipairs(requiredConvars) do
        local key = tostring(name or ''):sub(1, 80)
        local value = key ~= '' and GetConvar(key, '') or ''
        local ok = value ~= nil and tostring(value) ~= ''
        checks[#checks + 1] = {
            kind = 'convar_presence', name = key,
            required = true, passed = ok
            -- لا ترسل value إطلاقًا.
        }
        if not ok then blockers = blockers + 1 end
    end

    local status = blockers > 0 and 'blocked' or (warnings > 0 and 'warning' or 'ready')
    return {
        status = status,
        blockers = blockers,
        warnings = warnings,
        checks = checks,
        resourceVersion = GetResourceMetadata(GetCurrentResourceName(), 'version', 0) or 'unknown',
        fxServerVersion = GetConvar('version', ''):sub(1, 80),
        framework = SidequestAdapters and SidequestAdapters.DetectFramework
            and SidequestAdapters.DetectFramework() or 'Standalone',
        playerCount = #GetPlayers(),
        maxPlayers = GetConvarInt('sv_maxclients', 64),
        createdAt = os.time()
    }
end

RegisterCommand('sqready', function(source)
    if source ~= 0 and not IsPlayerAceAllowed(source, 'sidequest.ops') then
        if source > 0 then
            TriggerClientEvent('chat:addMessage', source, {
                args = { 'SIDEQUEST', 'You are not allowed to run readiness checks.' }
            })
        end
        return
    end
    if not Config.OpsReadiness or Config.OpsReadiness.Enabled ~= true then
        print('[SIDEQUEST] Ops Readiness is disabled in config.lua.')
        return
    end
    local snapshot = buildOpsSnapshot()
    local requestId = ('ops-%s-%s-%s'):format(os.time(), math.random(100000, 999999), GetCurrentResourceName())
    postWithRetry({
        action = 'ops_snapshot',
        serverId = getServerId(),
        requestId = requestId,
        snapshot = snapshot
    }, 0, function(statusCode, responseText)
        if statusCode >= 200 and statusCode < 300 then
            print(('[SIDEQUEST] Readiness: %s (%s blockers, %s warnings)'):format(
                snapshot.status, snapshot.blockers, snapshot.warnings
            ))
        else
            print(('[SIDEQUEST] Readiness upload failed (HTTP %s). Snapshot was not confirmed.'):format(statusCode))
        end
    end)
end, false)
```

ملاحظات تصحيحية قبل الدمج:
- `GetPlayers()` يعيد قائمة؛ `#GetPlayers()` صالح في Lua Cfx.
- `IsPlayerAceAllowed` يستخدم ACE؛ أضف مثال `add_ace group.admin sidequest.ops allow` في README، ولا تجعل كل لاعب قادرًا على تنفيذ الأمر.
- `requestId` من العميل أداة idempotency فقط، وليس إثباتًا أمنيًا؛ تحقق من أن مفتاح السيرفر هو من وثّق الطلب.
- لا تجعل `ops_snapshot` يغيّر `monitoringConnected` أو `lastDiagnosticAt` أو جدول `fivem_heartbeats`؛ هذا سجل منفصل عن Heartbeat.

## 2.7 API — استقبال Snapshot منفصل عن Heartbeat

داخل `app/api/integrations/fivem/route.ts` بعد التحقق من Ingest Key وRate Limit وقبل فروع `heartbeat` و`report`، أضف فرعًا صريحًا لـ`ops_snapshot`.

قواعد الخادم:

- يحدد `serverId` من مفتاح Ingest الموثق، ولا يثق بمعرف سيرفر حر غير مطابق.
- يقبل `requestId` بنمط محدود وبحد أقصى 100 حرف.
- يقبل قائمة checks بحد أقصى 160 فحصًا.
- يقبل أسماء موارد ضمن 80 حرفًا، وحالة ضمن قائمة ثابتة.
- يمنع أي حقول مثل `convarValue`, `licenseKey`, `connectionString`, `playerIdentifiers`.
- لا يقبل status من العميل دون إعادة حسابه من checks.
- إذا تكرر `(server_id, request_id)` يعيد نفس `snapshotId` دون إدخال سجل جديد.
- لا يغيّر Heartbeat الحقيقي.

مثال خادم:

```ts
const validStates = new Set(['started', 'stopped', 'missing', 'unknown', 'invalid']);
const raw = body.snapshot;
if (action === 'ops_snapshot') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return NextResponse.json({ error: 'snapshot is required' }, { status: 400 });
  }
  const checks = Array.isArray(raw.checks) ? raw.checks.slice(0, 160) : [];
  const cleanChecks = checks.map((item: any) => {
    const kind = item?.kind === 'convar_presence' ? 'convar_presence' : 'resource';
    const name = String(item?.name || '').trim().slice(0, 80);
    const state = kind === 'resource' && validStates.has(String(item?.state))
      ? String(item.state)
      : undefined;
    return {
      kind, name,
      required: item?.required === true,
      passed: item?.passed === true,
      ...(state ? { state } : {}),
    };
  }).filter((x) => x.name.length > 0);
  const blockers = cleanChecks.filter((x) => x.required && !x.passed).length;
  const warnings = cleanChecks.filter((x) => !x.required && !x.passed).length;
  const status = blockers > 0 ? 'blocked' : warnings > 0 ? 'warning' : 'ready';
  // Insert باستخدام unique(serverId, requestId) / ON CONFLICT DO NOTHING.
  // لا تحفظ snapshot من client قبل تطهير القيم ولا تخزن أي Convar values.
}
```

أضف helper schema validation حقيقيًا (Zod أو validator المستخدم في المشروع) بدل اعتماد `any` في النسخة النهائية. المثال يوضح العقد فقط.

## 2.8 قاعدة البيانات

```sql
CREATE TABLE IF NOT EXISTS public.fivem_ops_snapshots (
  id BIGSERIAL PRIMARY KEY,
  server_id INTEGER NOT NULL REFERENCES public.servers(id) ON DELETE CASCADE,
  request_id VARCHAR(100) NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready', 'warning', 'blocked')),
  blocker_count INTEGER NOT NULL DEFAULT 0 CHECK (blocker_count >= 0),
  warning_count INTEGER NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
  checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  resource_version VARCHAR(32) NOT NULL DEFAULT 'unknown',
  fx_server_version VARCHAR(80) NOT NULL DEFAULT '',
  framework VARCHAR(40) NOT NULL DEFAULT '',
  player_count INTEGER NOT NULL DEFAULT 0 CHECK (player_count >= 0),
  max_players INTEGER NOT NULL DEFAULT 64 CHECK (max_players > 0),
  reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (server_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_fivem_ops_snapshots_server_time
  ON public.fivem_ops_snapshots(server_id, reported_at DESC);
ALTER TABLE public.fivem_ops_snapshots ENABLE ROW LEVEL SECURITY;
-- لا تمنح anon/authenticated access مباشرًا. كل API يحقق owner/org membership.
```

## 2.9 الواجهة

في `src/components/ServersView.tsx` أضف بطاقة `Restart Readiness` ضمن صفحة السيرفر المحدد، لا في صفحة عامة لجميع السيرفرات.

العناصر:
- زر `Run Readiness Check` يرسل طلبًا إلى الخادم أو يطلب من Resource تنفيذ `/sqready`.
- حالة `Ready`, `Warnings`, `Blocked`, `Unknown/Expired`.
- قائمة blockers/warnings من آخر Snapshot.
- وقت الفحص ومصدره: `FXServer resource`.
- مقارنة قصيرة مع آخر Snapshot: resource تغير حالته، dependency توقفت، convar مطلوب أصبح غير موجود.
- لا تعرض Ready إذا عمر Snapshot تجاوز 10 دقائق؛ اعرض `Unknown — check is stale`.
- لا تحول اختبار المالك من المتصفح إلى FXServer Snapshot. الاختبار اليدوي لا يكتب في `fivem_ops_snapshots` على أنه مصدر الخادم.

## 2.10 Discord

يمكن لاحقًا إضافة `/sq ready` لعرض آخر نتيجة فقط، بشرط:
- أن يكون Guild مرتبطًا بسيرفر محدد صراحة.
- أن يكون المالك فعّل مشاركة ملخص الحالة.
- إظهار `Last checked at`.
- لا تعرض اسماء Convars ولا كل الموارد ولا أي قيم حساسة.
- لا تنشر الحالة على أنها Live إذا Snapshot قديم.

## 2.11 اختبارات FiveM الإلزامية

1. Required Resource started = `ready` إذا بقية المطلوبات ناجحة.
2. Required Resource stopped/missing = `blocked`.
3. Optional Resource stopped = `warning` ولا يمنع الجاهزية.
4. Missing Required Convar يحسب blocker، ولا تحفظ قيمته.
5. Snapshot لا يغير `fivem_heartbeats` ولا `monitoringConnected`.
6. requestId المكرر لا ينشئ Snapshot ثانية.
7. مفتاح سيرفر A لا يكتب Snapshot للسيرفر B.
8. لاعب بلا ACE لا يستطيع تنفيذ `/sqready` داخل اللعبة.
9. Snapshot أقدم من 10 دقائق يصبح `Unknown` في الواجهة.
10. لا تظهر قيم `sv_licenseKey` أو قاعدة البيانات في أي API أو صفحة عامة.
11. قائمة موارد أكبر من الحد يتم رفضها أو قصها بقاعدة معلنة، ولا تثقل الخادم.
12. فشل رفع Snapshot لا يظهر في المنصة على أنه `Ready`.

**مقياس نجاح الميزة:** انخفاض عمليات Restart التي يعقبها فقدان مورد أساسي أو بلاغ دعم، وارتفاع نسبة Preflight checks التي تعالج blocker قبل فتح السيرفر.

---

# 3) SIDEQUEST Rally — أداة تعاون مجانية لكل المستخدمين

## 3.1 لماذا هذه هي ميزة النمو العامة؟

لا نريد صفحة Profile أخرى ولا رابط Bio آخر ولا صفحة موارد فقط. نريد أداة يحتاجها الناس عندما يريدون إنجاز شيء مع مجموعة.

Rally هي لوحة قصيرة العمر يفتحها أي مستخدم لإنجاز نشاط مشترك، ثم يشارك رابطها لأن المشاركين يحتاجونها للتنسيق:

- لاعب: تجميع فريق للعب على سيرفر، توزيع أدوار، وتأكيد من سيحضر.
- مالك Discord: تنظيم فعالية أو فريق Moderators أو جلسة اختبار.
- مطور FiveM: طلب لاعبين لاختبار إصلاح، مع خطوات إعادة إنتاج ونتيجة متوقعة.
- Blender Artist: طلب مراجعة أصل/مشهد أو اختبار توافق.
- Streamer/OBS: تنظيم مشاهدة أو طلب محرر/مراقب ومراجعة Moments.
- أي شخص: طلب مساعدة أو تنظيم مهمة بسيطة دون الحاجة إلى Discord OAuth أو تكامل خارجي.

**سبب المشاركة الطبيعي:** اللوحة لا تكمل هدفها إلا بوجود مشاركين. يرسل المنشئ الرابط إلى مجموعته لأنهم هم من سيختارون دورًا أو يؤكدون الحضور أو يساعدون في الاختبار. لا نمنع المستخدم من استخدام المنصة إن لم يشارك الرابط.

## 3.2 ما المختلف عن الميزات الحالية؟

- ليست بديلًا عن Community Events ذات الجدولة الرسمية.
- ليست حملة Creator مدفوعة.
- ليست FIXLOOP نفسها؛ يمكنها الإشارة إلى بلاغ عام، لكنها لا تنشئ إصلاحًا ولا تغير حالة البلاغ.
- ليست Squad Ready Pass؛ Rally تدعم `Play / Test / Build / Watch / Help` والمهام والأدوار، لا اللعب فقط.
- لا تحتاج Discord أو Twitch أو YouTube أو GitHub لتعمل.
- العرض والمشاركة والانضمام الأساسي مجاني لكل حساب، مع إمكانية انضمام ضيف دون إنشاء حساب.

## 3.3 قواعد مجانية قابلة للاستدامة

- إنشاء ما يصل إلى 3 لوحات نشطة في نفس الوقت لكل مالك، مجانًا.
- حتى 50 مشاركًا في اللوحة.
- اللوحة تنتهي تلقائيًا بعد 14 يومًا، ويمكن للمالك إغلاقها قبل ذلك.
- لا مرفقات ولا تخزين ملفات ولا رفع صور.
- وصف بحد 800 حرف، عنوان 90 حرفًا.
- لا AI ولا إشعارات polling.
- صفحة المشاركة تحمل سطر إسناد هادئ `Organized with SIDEQUEST` مع رابط المنصة، دون إعلانات منبثقة.
- المشاهدة لا تحتاج حسابًا. الانضمام كضيف يتم باسم عرض ودور فقط، دون طلب بريد أو رقم هاتف.

هذه الحدود حماية من إساءة الاستخدام وتكلفة التخزين، لا حجبًا للميزة خلف اشتراك.

## 3.4 تجربة إنشاء اللوحة

1. من Home أو Discover أو زر Create يختار المستخدم `Create a Rally`.
2. يختار قالبًا:
   - `Play Together`
   - `Test a Fix`
   - `Review a Build`
   - `Watch Together`
   - `Ask for Help`
3. يكتب العنوان والهدف والوقت (اختياري) والمنطقة/اللعبة (اختياري).
4. يضيف أدوارًا محددة مسبقًا، مثل `Player`, `Tester`, `Moderator`, `Reviewer`, `Editor`, `Helper`.
5. يحدد عدد المقاعد والموعد النهائي.
6. ينشئ النظام رابطًا عشوائيًا لا يكشف رقمًا تسلسليًا.
7. ينسخ الرابط أو يشاركه عبر Web Share API عند توفره.
8. المشاركون يفتحون الرابط، يقرؤون الهدف، ويختارون دورًا ويكتبون اسم عرض.
9. عند الانضمام تعرض الصفحة لهم زرًا لفتح الأداة المناسبة داخل SIDEQUEST بحسب القالب.
10. يستطيع المالك إغلاق اللوحة أو إزالة مشارك أو نسخ القائمة أو تنزيل CSV.

## 3.5 هيكل الروابط والتصفح

- الإنشاء والإدارة: `app/rally/page.tsx`.
- صفحة اللوحة العامة: `app/r/[token]/page.tsx`.
- API الإنشاء والإدارة: `app/api/rally/route.ts`.
- API العام للقراءة والانضمام: `app/api/public/rally/[token]/route.ts`.
- مكوّن الواجهة: `src/components/rally/RallyHomeView.tsx` و`RallyBoardClient.tsx`.
- إضافة رابط من Home/Discover وQuick Create في `AppShell.tsx`.
- لا تجعل صفحة Rally عنصرًا رئيسيًا مزدحمًا إذا كان ذلك يكسر بنية التنقل؛ ضع رابطًا واضحًا في Create وDiscover.

## 3.6 قاعدة البيانات

```sql
CREATE TABLE IF NOT EXISTS public.rally_boards (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  public_token_hash TEXT NOT NULL UNIQUE,
  template TEXT NOT NULL CHECK (template IN ('play', 'test', 'build', 'watch', 'help')),
  title VARCHAR(90) NOT NULL,
  description VARCHAR(800) NOT NULL DEFAULT '',
  action_label VARCHAR(40) NOT NULL DEFAULT 'Join',
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  max_participants INTEGER NOT NULL DEFAULT 12 CHECK (max_participants BETWEEN 2 AND 50),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rally_boards_owner_status
  ON public.rally_boards(owner_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rally_boards_expiry
  ON public.rally_boards(expires_at) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS public.rally_participants (
  id BIGSERIAL PRIMARY KEY,
  board_id BIGINT NOT NULL REFERENCES public.rally_boards(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  guest_token_hash TEXT,
  display_name VARCHAR(40) NOT NULL,
  role_key VARCHAR(32) NOT NULL,
  status TEXT NOT NULL DEFAULT 'joined' CHECK (status IN ('joined', 'waitlist', 'left')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (user_id IS NOT NULL OR guest_token_hash IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_rally_participants_board
  ON public.rally_participants(board_id, status, created_at ASC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rally_participants_user_active
  ON public.rally_participants(board_id, user_id)
  WHERE user_id IS NOT NULL AND status <> 'left';
CREATE UNIQUE INDEX IF NOT EXISTS idx_rally_participants_guest_active
  ON public.rally_participants(board_id, guest_token_hash)
  WHERE guest_token_hash IS NOT NULL AND status <> 'left';

ALTER TABLE public.rally_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rally_participants ENABLE ROW LEVEL SECURITY;
-- لا تمنح anon صلاحية مباشرة على الجداول. صفحات الضيوف تستخدم API محدودًا.
```

`context` يجب أن يخضع لـSchema حسب القالب؛ لا تقبل JSON حرًا بلا حدود. لا تخزن Discord Tokens أو GitHub Tokens أو كلمات مرور أو عناوين IP فيه.

## 3.7 أمثلة Context حسب القالب

```ts
type RallyContext =
  | { template: 'play'; game?: string; serverSlug?: string; region?: string; voiceRequired?: boolean }
  | { template: 'test'; issueRef?: string; resourceName?: string; expectedResult?: string; steps?: string[] }
  | { template: 'build'; projectPublicUrl?: string; reviewFocus?: string[] }
  | { template: 'watch'; streamUrl?: string; platform?: 'twitch' | 'youtube' | 'other' }
  | { template: 'help'; topic?: string; errorSummary?: string; helpType?: string };
```

لا تقبل `serverSlug` أو `issueRef` ثم تعرض بياناته الخاصة تلقائيًا. تحقق أن العنصر عام أو أن المالك مخول بمشاركته. إذا كان Private، لا تربط Rally به إلا عبر عنوان يدخله المالك مع إقرار بأن مشاركة العنوان مسؤولية المالك، أو لا تعرضه إطلاقًا.

## 3.8 إنشاء اللوحة — API منضبط

```ts
const TEMPLATE_SET = new Set(['play', 'test', 'build', 'watch', 'help']);

function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, max);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

// POST /api/rally — جلسة المستخدم مطلوبة لإنشاء اللوحة
const body = await parseJsonBody(req);
if (!body || !TEMPLATE_SET.has(String(body.template))) {
  return NextResponse.json({ error: 'Invalid rally template' }, { status: 400 });
}
const title = cleanText(body.title, 90);
const description = cleanText(body.description, 800);
if (title.length < 4) return NextResponse.json({ error: 'Title is too short' }, { status: 400 });

// داخل transaction:
// 1) pg_advisory_xact_lock على ownerUserId.
// 2) عدّ لوحات status='open' وexpires_at > NOW().
// 3) إذا كانت 3: أعد 409 مع اللوحات الحالية ولا تنشئ رابعة.
// 4) ولّد 32 byte token عبر crypto.randomBytes.
// 5) خزّن SHA-256(token) فقط.
// 6) expiresAt = min(requested, now + 14 days).
// 7) أرجع raw token مرة واحدة فقط للواجهة.
```

يجب أن يتم الحد من 3 لوحات نشطة داخل Transaction بقفل على المالك؛ فحص العدد خارج transaction يسمح بإنشاء لوحتين متزامنتين لتجاوز الحد.

## 3.9 انضمام الضيف بأمان

`POST /api/public/rally/[token]` مع `action='join'`:

- يتحقق من hash الرابط، أن اللوحة `open` وغير منتهية.
- يستخدم `displayName` 2–40 حرفًا، ويرفض التحكم والـHTML.
- `roleKey` يجب أن يكون من الأدوار التي سمح بها القالب/مالك اللوحة.
- `max_participants` يحسب داخل transaction مع `SELECT ... FOR UPDATE` على اللوحة.
- إذا امتلأت المقاعد، أضف إلى `waitlist` إن كان ذلك مفعلًا؛ لا تتجاوز العدد.
- أنشئ guest capability token عشوائيًا، خزّن hash فقط، وأعده في Cookie `HttpOnly; Secure; SameSite=Lax; Path=/api/public/rally` بمدة لا تتجاوز انتهاء اللوحة.
- عند التكرار في نفس المتصفح، حدّث الدور أو أعد نفس النتيجة بدل إنشاء مشارك ثانٍ.
- استخدم rate-limit منفصل: إنشاء 3/ساعة لكل user، ضيف join محدود لكل IP+board، مع عدم تخزين IP خام طويل الأمد.

لا تمنح الضيف صلاحية إدارة اللوحة. يستطيع الضيف تعديل/مغادرة عضويته فقط عندما يثبت guest token الخاص به.

## 3.10 الأمان والخصوصية

- الرمز العام لا يقل عن 32 بايت عشوائية؛ لا تستخدم رقمًا متسلسلًا أو slug قابلًا للتخمين.
- تخزين Hash الرمز فقط، ومقارنة ثابتة الزمن إن كانت مكتبة المشروع توفر ذلك.
- روابط عامة `noindex, nofollow` لتجنب فهرسة نشاطات مؤقتة أو أسماء المشاركين.
- لا تستخدم HTML خامًا ولا Markdown يسمح بإدراج روابط أو صور تلقائية.
- كل خروج إلى رابط خارجي يكون `https` فقط و`rel="noopener noreferrer"`، مع قائمة نطاقات مسموحة عند دمج الروابط مع خدمات SIDEQUEST.
- المالك يستطيع إغلاق/حذف اللوحة؛ الحذف يمسح المشاركين معها.
- أضف زر `Report board`، وحدًا أقصى للوصف والأسماء، وrate limit للـjoin.
- لا تُرسل رسائل DM أو Discord تلقائيًا؛ المالك ينسخ الرابط ويقرر أين يرسله.

## 3.11 دعوة الانتشار التي لا تزعج المستخدم

- زر واضح `Copy invite link` لأن مشاركته جزء من الوظيفة.
- زر `Share` يستخدم `navigator.share` إن توفر، وإلا ينسخ الرابط.
- بعد انضمام الشخص، تعرض الصفحة: `تم حجز مكانك` و`أرسل اللوحة إلى من سيعمل معك` مع نسخ الرابط.
- في أسفل اللوحة سطر `Organized with SIDEQUEST` ورابط يفتح صفحة تشرح Rally وأدوات المنصة.
- لا popup قبل إنجاز الانضمام، ولا مشاركة إجبارية، ولا عداد إحالات مزيف، ولا مكافأة لكل فتح.
- صفحة ختام اللوحة تعرض ملخصًا قابلًا للنسخ: من حضر، من اختبر، وما الخطوة التالية، إذا وافق المالك على عرض الأسماء.

## 3.12 الربط الذكي بالمنصة

بعد تحديد قالب Rally، اعرض CTA واحدًا مناسبًا:

- `play` → `Discover` أو صفحة السيرفر العام المحدد.
- `test` → FIXLOOP إذا كان issueRef عامًا أو يملكه المستخدم.
- `build` → صفحة المورد/الأصل العامة أو FiveM Studio/Blender Studio.
- `watch` → صفحة Creator/OBS أو رابط البث.
- `help` → FIXLOOP أو Messages بحسب طلب المساعدة.

لا تفتح صفحات خاصة دون Authentication. CTA لا يعتبر تنفيذًا للمهمة؛ هو انتقال إلى الأداة المناسبة.

## 3.13 اختبارات Rally الإلزامية

1. إنشاء Board لكل قالب من الخمسة.
2. لا يستطيع المستخدم تجاوز 3 لوحات نشطة بطلبين متزامنين.
3. رابط Token عشوائي لا يكشف board ID.
4. تخزين token hash فقط لا token الخام.
5. board المنتهي أو المغلق لا يقبل join.
6. مشارك مكرر لا ينشئ سجلين.
7. لا يمكن تجاوز max participants تحت طلبات join متزامنة.
8. guest لا يستطيع إغلاق Board أو إزالة مشارك آخر.
9. guest token لا يعمل على Board آخر.
10. owner يستطيع حذف Board وكل مشاركيها.
11. XSS في title/description/displayName يظهر كنص لا ككود.
12. `context` غير المطابق للقالب يعاد 400.
13. board لا يكشف مشروعًا خاصًا أو بيانات مؤسسة أخرى.
14. لا يسمح بروابط `javascript:`, `data:`, أو `http://127.0.0.1`.
15. rate limit يرد 429 برسالة واضحة ولا يخزن مشاركًا.
16. صفحة المشاركة تتضمن `noindex` ولا تُعرض في نتائج Discover العامة افتراضيًا.

**مقياس نجاح الميزة:** نسبة اللوحات التي تضم مشاركين حقيقيين، نسبة اللوحات المكتملة، وعدد الأشخاص الذين انتقلوا من لوحة عامة إلى ميزة SIDEQUEST مرتبطة بهدفهم. لا تُقاس بعدد مرات النسخ وحده.

---

# 4) ترتيب التنفيذ المقترح

## المرحلة A — قاعدة البيانات والمصادقة المشتركة

1. Migration OBS markers/shares.
2. Refactor helper توثيق OBS Bridge لاستخدامه في sync وmarkers.
3. Migration FiveM Ops snapshots.
4. Migration Rally boards/participants.
5. إضافة RLS deny-by-default والتحقق من عدم منح anon direct table access.
6. اختبارات migrations وDrizzle schema parity.

لا تبدأ واجهات المستخدم قبل نجاح ترحيلات هذه المرحلة.

## المرحلة B — FiveM Ops Readiness

1. إضافة Config.
2. إضافة `buildOpsSnapshot` و`/sqready` مع ACE.
3. إضافة فرع `ops_snapshot` منفصل عن heartbeat.
4. إضافة صفحة Readiness في `ServersView`.
5. اختبار `ready/blocked/warning/stale`.

السبب: هذه الميزة تعتمد على تقرير الخادم الحقيقي ولا تعتمد على بيانات البث أو محرك محلي معقد.

## المرحلة C — OBS Moment Desk

1. إضافة Marker API.
2. إضافة Marker UI في ObsStudioPanel.
3. إضافة Bridge local action/Hotkey اختياري.
4. إضافة local outbox وإقرار الخادم.
5. إضافة Share read-only.
6. اختبار idempotency وانقطاع الاتصال وعدم كشف بيانات Bridge.

## المرحلة D — SIDEQUEST Rally

1. إضافة API الإنشاء والإدارة.
2. إضافة Public read/join.
3. إضافة Guest capability cookie.
4. إضافة صفحة مشاركة `app/r/[token]`.
5. إضافة نقطة دخول من Home/Discover/Create.
6. إضافة CTA من القوالب للأدوات المناسبة.
7. اختبارات abuse/concurrency/privacy.

---

# 5) مصفوفة منع التكرار والتداخل

| الموجود الآن | ما نضيفه | الحد الفاصل |
|---|---|---|
| OBS Stream Sessions | Moment Desk | الجلسة قياسات؛ Moment Desk علامات تحرير فقط |
| OBS Overlay Presets | Edit Handoff | Overlay داخل OBS؛ Handoff خارج البث للمحرر |
| OBS Control Commands | Marker action | Marker لا يتحكم في OBS ولا يغير المشهد |
| FiveM Heartbeat | Restart Readiness | heartbeat يثبت وجود مورد؛ readiness فحص قائمة متطلبات |
| FiveM Inventory | Readiness checks | Inventory جرد؛ readiness يقارن متطلبات يحددها المالك |
| FIXLOOP | Rally Test a Fix | FIXLOOP سجل البلاغ؛ Rally تنسيق الأشخاص لاختبار البلاغ |
| Community Events | Rally | Events فعالية منظمة طويلة/رسمية؛ Rally لوحة عمل مؤقتة صغيرة |
| Squad Ready Pass | Rally Play | Squad Pass دعوة لعب؛ Rally يشمل اللعب والاختبار والبناء والمشاهدة والمساعدة |

---

# 6) متطلبات الجودة قبل إعلان الإطلاق

لا تعتبر أي ميزة مكتملة إلا إذا:

- انتهت DB migrations على قاعدة اختبار.
- schema Drizzle يطابق SQL.
- جميع API paths تتحقق من الملكية والصلاحية من جهة الخادم.
- لا توجد tokens خام محفوظة في DB أو logs.
- حالات الاتصال والجاهزية والتطبيق دقيقة ولا تُستنتج من بيانات قديمة.
- كل mutation لديه idempotency حيث يلزم.
- حالات Loading/Empty/Error/Success موجودة في الواجهة.
- أزرار Copy/Share/Retry/Close تعمل فعليًا.
- لا توجد `catch {}` صامتة للعمليات الأساسية.
- اختبارات concurrency وrate limit وRLS تنجح.
- TypeScript وLint وBuild تنجح.
- OBS Bridge package tests وFiveM Lua manual/staging tests موثقة.
- لا نكتب `Live`, `Saved`, `Ready`, `Applied`, أو`Published` إلا بعد دليل من المصدر الصحيح.

## Definition of Done

| الميزة | شرط الإغلاق |
|---|---|
| OBS Moment Desk | Marker محفوظ مرة واحدة بتوقيت خادم صحيح، مشاركة قابلة للإلغاء، ولا يوجد رفع فيديو |
| FiveM Readiness | Snapshot مصدره FXServer، لا يغير heartbeat، ويفرز blockers بدقة مع عمر صلاحية واضح |
| SIDEQUEST Rally | ضيف يستطيع الانضمام بأمان، لا يستطيع الإدارة، اللوحة تنتهي، والحدود لا تُتجاوز بالتزامن |

---

## ملاحظة تنفيذية أخيرة

هذه الوثيقة تحدد التصميم والعقود ومقتطفات الكود ومخطط SQL والاختبارات المطلوبة. لا يعني وجود الكود المرجعي أن الميزات أضيفت إلى المشروع. يجب على المنفذ تكييف الاستيرادات وأنواع Drizzle وطريقة المصادقة مع النسخة الحالية، ثم تنفيذ التغييرات في فرع منفصل، وتشغيل الاختبارات وتقديم Diff لكل ملف.
