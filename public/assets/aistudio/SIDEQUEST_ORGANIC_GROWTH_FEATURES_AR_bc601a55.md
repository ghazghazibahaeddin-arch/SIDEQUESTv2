# SIDEQUEST — ثلاث ميزات نمو عضوي ذات قيمة حقيقية

**مرجع التنفيذ:** `SIDEQUESTv2-main` من الأرشيف `SIDEQUESTv2-main (3).zip` الذي أُرسل في هذه المحادثة.

**القرار المنتج:** إضافة ثلاث ميزات فقط، واحدة للاعب العادي المجاني، واحدة قوية لمالك Discord، وميزة مشتركة لـBlender وYouTube. لا تعتمد أي ميزة على إعلانات مدفوعة أو توليد AI سحابي أو معالجة فيديو على خوادم SIDEQUEST أو مهام polling مستمرة.

> لا يمكن ضمان الانتشار العضوي، ولا ينبغي إجبار المستخدم على النشر أو حجب الوظيفة الأساسية حتى يشارك. التصميم الصحيح يجعل المشاركة مفيدة للمستخدم نفسه: يحتاج اللاعب إلى دعوة فريقه، ويحتاج مالك المجتمع إلى لوحة شفافة لجذب الأعضاء، ويحتاج صانع Blender إلى رابط يعرض عمله ويوصل مشاهدي الفيديو إلى الأصل. المشاركة اختيارية ولا تمنح مكافآت على النقرات أو التفاعلات الوهمية.

---

# 1) اللاعب العادي — Squad Ready Pass

## الاسم المعروض
**Squad Ready Pass — بطاقة لمّة اللاعبين**

## الفكرة
ميزة مجانية لأي لاعب: يختار سيرفر FiveM عامًّا ومتاحًا للمشاركة، وينشئ بطاقة دعوة لمجموعته صالحة لمدة محددة (افتراضيًا 12 ساعة، بحد أقصى 24 ساعة). البطاقة تجمع المعلومات التي يحتاجها صديقه قبل الانضمام:

- اسم السيرفر ورابط صفحة الحالة العامة.
- Framework والمنطقة واللغة، فقط إذا كانت هذه البيانات منشورة للعامة.
- كود CFX العام إذا كان مالك السيرفر قد أدخله ونشره.
- حالة السيرفر من أحدث heartbeat حقيقي، مع وقت آخر نبضة؛ إذا كانت النبضة قديمة نعرض **Unknown / Last seen** ولا نقول Live.
- عدد الأماكن المتبقية في المجموعة، لا عدد اللاعبين في السيرفر.
- أبرز 3 بلاغات FIXLOOP عامة فقط، دون البلاغات الخاصة أو بيانات المبلّغ.
- زر “I'm joining” للأصدقاء المسجلين. لا نقول إنهم دخلوا FXServer فعلًا؛ نسميها “Joined the squad / أعلن انضمامه”.
- تعليمات انضمام قصيرة ورابط Discord العام للسيرفر عند وجوده.

الحد الافتراضي للمجموعة 4 أشخاص، والحد الأعلى 8. ينضم منشئ البطاقة تلقائيًا. تنتهي البطاقة تلقائيًا عند `expires_at` دون الحاجة إلى cron؛ كل قراءة أو انضمام يتحقق من انتهاء الوقت.

## لماذا ستنتشر؟
اللاعب لا يشارك إعلانًا عن SIDEQUEST؛ هو يرسل لأصدقائه الشيء الذي يحتاجونه فعلًا للعب سويًا: السيرفر، حالة موثوقية محدثة، طريقة الانضمام، ومقاعد المجموعة. إذا أراد ملء المجموعة فلا بد أن يرسل رابطها إلى أصدقائه، وهذه مشاركة ناتجة عن فائدة مباشرة وليست شرطًا مفروضًا.

كل صديق يفتح الصفحة يرى المعلومات ويستطيع الانضمام. التسجيل لا يُطلب لمشاهدة البطاقة؛ يُطلب فقط لحجز مقعد في المجموعة. لا تكافئ الزيارات أو النقرات، ولا تسمِّ RSVP دخولًا مؤكدًا إلى اللعبة.

## القيمة
- تقليل أسئلة “ما هو السيرفر؟” و“كيف أنضم؟” و“هل يعمل الآن؟”.
- تقليل إرسال عنوان السيرفر أو نسخة المتطلبات يدويًا في كل مرة.
- جعل بلاغات FIXLOOP العامة مفيدة قبل دخول اللاعب.
- إعطاء اللاعب رابطًا واحدًا يمكن مشاركته في Discord أو الرسائل.
- إدخال لاعبين جدد إلى صفحة عامة ذات قيمة، ثم إلى حساب SIDEQUEST عند رغبتهم في الانضمام.

## تكلفة التشغيل
- لا YouTube API ولا Discord API ولا AI.
- لا polling ولا WebSocket ولا مهمة خلفية.
- قراءة محدودة من `servers` و`fivem_heartbeats` و`issues` عند فتح البطاقة.
- كتابة واحدة لإنشاء المجموعة، وكتابة واحدة عند RSVP.
- فهرس قاعدة بيانات على رمز الدعوة والسيرفر ووقت الانتهاء.
- استخدام `navigator.share()` أو Clipboard من المتصفح.

لا يوجد نظام رقمي مجاني حرفيًا من تكلفة خوادم؛ المقصود عدم إضافة مزود مدفوع أو استهلاك API خارجي أو عمليات ثقيلة. ضع rate limits وحدود الاحتفاظ.

## أماكن الإضافة في المشروع
- واجهة اللاعب: `src/components/ServersView.tsx` أو قسم جديد في `src/components/MessagesAndProfileViews.tsx` بجوار Player Pass.
- صفحة عامة: `app/squad/[token]/page.tsx`.
- API: `app/api/player/squads/route.ts` و`app/api/player/squads/[token]/route.ts`.
- Migration جديدة: `supabase/migrations/0023_player_squad_pass.sql` (رقم migration النهائي يُراجع مقابل آخر migration عند التنفيذ).
- لا تستبدل `/pass/[slug]`؛ هذه بطاقة هوية اللاعب. Squad Pass شيء منفصل ومؤقت.

## موافقة الخصوصية
السيرفر لا يظهر في القائمة إلا إذا كان `publicStatusEnabled = true` و`isDemoData = false`. لا تُعرض المفاتيح أو IP داخلي أو معرّفات Discord الداخلية. استخدم `cfxCode` فقط إذا كان عامًا. لا تعرض بيانات أعضاء المجموعة إلا بموافقة منفصلة؛ العدد فقط هو الافتراضي.

## SQL Migration

```sql
CREATE TABLE IF NOT EXISTS public.player_squad_invites (
  id SERIAL PRIMARY KEY,
  token_hash CHAR(64) NOT NULL UNIQUE,
  server_id INTEGER NOT NULL REFERENCES public.servers(id) ON DELETE CASCADE,
  host_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title VARCHAR(80) NOT NULL,
  max_members SMALLINT NOT NULL DEFAULT 4 CHECK (max_members BETWEEN 2 AND 8),
  expires_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at),
  CHECK (expires_at <= created_at + INTERVAL '24 hours')
);

CREATE INDEX IF NOT EXISTS idx_player_squad_invites_server_expiry
  ON public.player_squad_invites(server_id, expires_at)
  WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.player_squad_members (
  id SERIAL PRIMARY KEY,
  squad_id INTEGER NOT NULL REFERENCES public.player_squad_invites(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (squad_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_player_squad_members_user
  ON public.player_squad_members(user_id, joined_at DESC);
```

## كود أساسي آمن لإنشاء رمز الدعوة

```ts
// src/lib/player-squad.ts
import { createHash, randomBytes } from 'node:crypto';

export function createSquadToken(): string {
  // 256-bit random token; only the hash is stored in PostgreSQL.
  return randomBytes(32).toString('base64url');
}

export function hashSquadToken(token: string): string {
  if (!/^[A-Za-z0-9_-]{40,50}$/.test(token)) {
    throw new Error('Invalid squad token format');
  }
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function safeSquadTitle(value: unknown): string {
  const title = String(value ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (title.length < 2 || title.length > 80) {
    throw new Error('Squad title must be between 2 and 80 characters');
  }
  return title;
}
```

## منطق API الأساسي

```ts
// POST /api/player/squads — core flow; wrap with the project's existing
// verifyBearerUser(), parseJsonBody(), checkEndpointRateLimit() helpers.
const user = await verifyBearerUser(req);
if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

const body = await parseJsonBody(req);
if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

const serverId = Number(body.serverId);
if (!Number.isSafeInteger(serverId) || serverId <= 0) {
  return NextResponse.json({ error: 'Valid serverId required' }, { status: 400 });
}

const [server] = await db.select({
  id: servers.id,
  slug: servers.slug,
  name: servers.name,
  publicStatusEnabled: servers.publicStatusEnabled,
  isDemoData: servers.isDemoData,
}).from(servers).where(eq(servers.id, serverId)).limit(1);

if (!server || !server.publicStatusEnabled || server.isDemoData) {
  return NextResponse.json({ error: 'This server has no public Squad Pass access' }, { status: 404 });
}

const token = createSquadToken();
const tokenHash = hashSquadToken(token);
const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
const title = safeSquadTitle(body.title || `Play together on ${server.name}`);
const maxMembers = Math.max(2, Math.min(8, Math.trunc(Number(body.maxMembers) || 4)));

const invite = await db.transaction(async (tx) => {
  const [created] = await tx.insert(playerSquadInvites).values({
    tokenHash,
    serverId: server.id,
    hostUserId: user.id,
    title,
    maxMembers,
    expiresAt,
  }).returning();

  await tx.insert(playerSquadMembers).values({ squadId: created.id, userId: user.id });
  return created;
});

return NextResponse.json({
  ok: true,
  invite: { expiresAt: invite.expiresAt, maxMembers: invite.maxMembers },
  shareUrl: `${resolveRequestOrigin(req)}/squad/${token}`,
}, { status: 201 });
```

## منطق الانضمام الذري

```ts
// POST /api/player/squads/[token]/join
const user = await verifyBearerUser(req);
if (!user) return NextResponse.json({ error: 'Sign in to join this squad' }, { status: 401 });

const tokenHash = hashSquadToken(tokenParam);
const result = await db.transaction(async (tx) => {
  const [invite] = await tx.select().from(playerSquadInvites)
    .where(eq(playerSquadInvites.tokenHash, tokenHash))
    .for('update');

  if (!invite || invite.closedAt || invite.expiresAt.getTime() <= Date.now()) {
    return { error: 'This Squad Pass has expired or closed', status: 410 };
  }
  if (invite.hostUserId === user.id) return { ok: true, alreadyJoined: true };

  const [existing] = await tx.select({ id: playerSquadMembers.id })
    .from(playerSquadMembers)
    .where(and(
      eq(playerSquadMembers.squadId, invite.id),
      eq(playerSquadMembers.userId, user.id),
    )).limit(1);
  if (existing) return { ok: true, alreadyJoined: true };

  const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` })
    .from(playerSquadMembers)
    .where(eq(playerSquadMembers.squadId, invite.id));
  if (count >= invite.maxMembers) return { error: 'Squad is full', status: 409 };

  await tx.insert(playerSquadMembers).values({ squadId: invite.id, userId: user.id });
  return { ok: true, joined: true };
});

if ('error' in result) {
  return NextResponse.json({ error: result.error }, { status: result.status });
}
return NextResponse.json(result);
```

**ملاحظة تنفيذية:** هذا مقطع منطق، وليس ملف Route كاملًا. يجب إضافة `checkEndpointRateLimit` لكل POST، والتحقق من هوية المستخدم داخل المعاملة، وإضافة imports الفعلية لـDrizzle/schema، وإرجاع DTO آمن للصفحة العامة. لا تسمح بـRSVP مجهول، ولا تستخدم عدد الزيارات كمقياس نجاح.

## اختبار قبول اللاعب
1. مستخدم Player مجاني ينشئ Squad Pass دون اشتراك مدفوع.
2. لا يمكن إنشاء بطاقة لسيرفر خاص أو Demo.
3. الرمز العشوائي لا يُحفظ كنص صريح؛ يُحفظ SHA-256 فقط.
4. البطاقة تنتهي بعد `expires_at` حتى لو لم توجد مهمة تنظيف.
5. طلبا انضمام متزامنان لا يتجاوزان `max_members`.
6. نفس المستخدم لا يستهلك مقعدين عند تكرار الطلب.
7. لا تظهر معلومات خاصة أو مفاتيح أو بيانات اتصال داخلية.
8. لا تُعرض عبارة “Player Connected” عند RSVP؛ النص “Joined the squad” فقط.
9. لا تمنح مكافأة على زيارة أو نقرة أو حسابات ذاتية.

---

# 2) مالك Discord — Community Trust Board

## الاسم المعروض
**Community Trust Board — لوحة الثقة والتشغيل للمجتمع**

## الفكرة
ميزة قوية لمالك مجتمع Discord المرتبط بـSIDEQUEST. أمر واحد في Discord:

`/sq board`

ينشر في القناة (بشكل علني) لوحة موجزة فيها:

- حالة FXServer من أحدث heartbeat حقيقي: Operational / Degraded / Unknown.
- وقت آخر heartbeat؛ إذا انتهت نافذة حداثته نعرض “آخر اتصال منذ X دقيقة” بدل “Online”.
- عدد اللاعبين الذي أرسله FXServer في آخر heartbeat فقط، مع وقت العينة.
- عدد البلاغات العامة المفتوحة في FIXLOOP وأهم 3 بلاغات.
- عدد الإصلاحات المنشورة، مع فصلها عن الإصلاحات التي تحقق منها لاعبون فعليًا.
- الفعالية العامة القادمة ورابط RSVP إن كانت موجودة.
- رابط لوحة المجتمع العامة ورابط دعوة Discord الذي أدخله المالك.

تظهر صفحة عامة واحدة ` /community/[slug]/board ` بتفاصيل مفهومة، ومشاركة زر/رابط يمكن لصاحب المجتمع تثبيته في Discord أو وضعه في موقعه.

## لماذا ستنتشر؟
مالك المجتمع يحتاج أن يثبت للّاعبين الجدد أن السيرفر شفاف: هل هو متصل؟ ما المشاكل المعروفة؟ ما الذي أُصلح؟ متى الفعالية القادمة؟ بدل أن يرد على هذه الأسئلة يدويًا، يضع رابط اللوحة في وصف Discord ويرسله للمتقدمين واللاعبين.

كل لاعب يفتح اللوحة يحصل على معلومات حقيقية، وإذا وثق بالمجتمع يمكنه الانضمام. النمو هنا ناتج من أداة إدارة وثقة يستخدمها المالك لتقليل الدعم اليدوي وزيادة التحويل إلى أعضاء.

## القيمة لصاحب Discord
- تخفيض أسئلة الدعم المكررة.
- إظهار شفافية حالة الخادم والبلاغات.
- جعل الإصلاحات المنشورة قابلة للعثور بدل أن تضيع في الدردشة.
- تحويل صفحة Discord إلى نقطة دخول واضحة للمجتمع.
- أرشفة معلومات التشغيل العامة في رابط ثابت.

## بدون تكلفة خارجية إضافية
- Slash Command interaction قائم بالفعل.
- قراءة PostgreSQL من `communities`, `servers`, `fivem_heartbeats`, `issues`, `fix_verifications`, `community_events`.
- لا Discord Gateway طويل العمر ولا polling.
- لا AI ولا خدمة status page مدفوعة.
- استجابة `/sq board` وقت الطلب فقط؛ صفحة الويب تستخدم نفس مصدر الحقيقة.
- استعمل حدًا أقصى 3 بلاغات وفعالية واحدة، مع استعلامات محدودة وفهارس.

## تعديلات المشروع
- `src/lib/discord-commands.ts`: إضافة subcommand `board` مع `requiresManager: true`.
- `app/api/integrations/discord/interactions/route.ts`: تنفيذ `/sq board`.
- `src/components/connect/IntegrationsCenterView.tsx`: إظهار الأمر ودليل الربط.
- إعداد `communities.discord_config`: إضافة `linkedServerId` و`boardEnabled`.
- `app/community/[slug]/board/page.tsx`: صفحة عامة جديدة.
- `app/api/communities/board/route.ts`: DTO عام مشترك للصفحة/Discord إذا لزم.

## ربط Guild بسيرفر محدد

لا تبحث عن “أول سيرفر يملكه صاحب المجتمع”. يجب أن تكون العلاقة صريحة. أضف في نوع `discordConfig`:

```ts
// src/db/schema.ts — extend the existing discordConfig JSON type
linkedServerId?: number | null;
boardEnabled?: boolean;
boardUpdatedAt?: string | null;
```

عند حفظ `linkedServerId`:
1. يجب أن يكون المستخدم مالك المجتمع أو Discord Guild Manager بحسب الصلاحية الحالية.
2. يجب أن يثبت الخادم أن السيرفر تابع للمستخدم أو للمؤسسة التي يملك صلاحية إدارتها.
3. لا تقبل `serverId` من المتصفح دون إعادة فحص الملكية في الخادم.
4. عند فك الربط احذف `linkedServerId` فقط، ولا تمسح إعدادات Discord الأخرى.

## كود تعريف الأمر

```ts
// src/lib/discord-commands.ts
{
  name: 'sq',
  subcommand: 'board',
  descriptionEn: 'Post the verified community and FiveM status board.',
  descriptionAr: 'نشر لوحة حالة المجتمع وسيرفر FiveM الموثقة.',
  ephemeral: false,
  requiresManager: true,
},
```

## كود رد Discord مع Embed

```ts
function replyWithBoardEmbed(params: {
  title: string;
  description: string;
  url: string;
  fields: Array<{ name: string; value: string; inline?: boolean }>;
}) {
  return NextResponse.json({
    type: 4,
    data: {
      content: '',
      embeds: [{
        title: params.title.slice(0, 256),
        description: params.description.slice(0, 3500),
        url: params.url,
        fields: params.fields.slice(0, 8).map((f) => ({
          name: f.name.slice(0, 256),
          value: f.value.slice(0, 900),
          inline: Boolean(f.inline),
        })),
      }],
      allowed_mentions: { parse: [] },
    },
  });
}
```

## منطق الحالة الصحيحة

```ts
const HEARTBEAT_FRESH_MS = Number(process.env.FIVEM_HEARTBEAT_FRESH_MS || 180_000);

function resolvePublicServerState(latest: {
  receivedAt: Date;
  status: string;
  errorMessage: string | null;
} | null, now = Date.now()) {
  if (!latest) return { state: 'UNKNOWN', label: 'No heartbeat received', ageSeconds: null };
  const ageMs = now - new Date(latest.receivedAt).getTime();
  const ageSeconds = Math.max(0, Math.floor(ageMs / 1000));
  if (ageMs > HEARTBEAT_FRESH_MS) {
    return { state: 'STALE', label: `Last heartbeat ${ageSeconds}s ago`, ageSeconds };
  }
  if (latest.status === 'error' || latest.errorMessage) {
    return { state: 'DEGRADED', label: 'Latest heartbeat reported an error', ageSeconds };
  }
  return { state: 'ONLINE', label: 'Recent FXServer heartbeat received', ageSeconds };
}
```

لا تستخدم `servers.availability = operational` وحده لإثبات Live، ولا تستخدم Owner Diagnostic Ping كـFXServer heartbeat. يجب أن تأتي النبضة من مسار FXServer/Bearer key المخصص. اضبط `FIVEM_HEARTBEAT_FRESH_MS` على ثلاثة أضعاف فترة heartbeat الفعلية التي يرسلها Resource، ولا تختر قيمة عشوائية منفصلة عن إعداد العميل.

## كود تجميع بيانات اللوحة

```ts
// Query only the chosen community/server and public records.
const [community] = await db.select().from(communities)
  .where(eq(communities.slug, slug)).limit(1);
if (!community || community.visibility !== 'public') notFound();

const linkedServerId = Number(community.discordConfig?.linkedServerId || 0);
const [server] = linkedServerId
  ? await db.select().from(servers).where(and(
      eq(servers.id, linkedServerId),
      eq(servers.publicStatusEnabled, true),
      eq(servers.isDemoData, false),
    )).limit(1)
  : [undefined];

// If no server is linked, show Community-only board. Never fallback to another owner server.
const latestHeartbeat = server
  ? await db.select().from(fivemHeartbeats)
      .where(eq(fivemHeartbeats.serverId, server.id))
      .orderBy(desc(fivemHeartbeats.receivedAt)).limit(1)
  : [];

const publicIssues = server
  ? await db.select({ referenceCode: issues.referenceCode, title: issues.title,
      status: issues.status, priority: issues.priority, createdAt: issues.createdAt })
      .from(issues)
      .where(and(eq(issues.serverId, server.id), eq(issues.isPublic, true)))
      .orderBy(desc(issues.createdAt)).limit(3)
  : [];
```

استكمل استعلام الفعالية العامة القادمة من `community_events` واستعلامات التحقق من الإصلاحات، مع استخدام `isDemoData = false` والقيود العامة. لا تُخرج `reporterUserId` أو `trackingToken` أو محتوى خاص.

## الاختبارات المطلوبة
1. Guild A مربوط بسيرفر A، وGuild B بسيرفر B؛ `/sq board` لا يقرأ السيرفر الآخر.
2. مالك لديه ثلاثة سيرفرات ولا يوجد `linkedServerId`: يعرض “لم يتم اختيار سيرفر” ولا يختار أول واحد.
3. آخر heartbeat حديث: يظهر وقت النبضة وحالة Online.
4. heartbeat قديم: يظهر Stale وليس Online.
5. Owner Diagnostic Ping لا يرفع الحالة إلى Online.
6. البلاغات الخاصة لا تظهر في Embed أو الصفحة العامة.
7. `Fix Released` لا يُعرض على أنه Player Verified إلا عند وجود تحقق لاعب فعلي.
8. الأمر يمنع العضو العادي من النشر إذا كانت الصلاحية Manager-only.
9. `allowed_mentions.parse = []` دائمًا لمنع mention spam.
10. لا تُستدعى Discord API أو أي خدمة مدفوعة عند كل فتح للصفحة.

---

# 3) Blender + YouTube — Build Story Kit

## الاسم المعروض
**Build Story Kit — من ملف Blender إلى قصة مشروع قابلة للاكتشاف على YouTube**

## الفكرة
ميزة واحدة تربط أصل Blender المنشور بفيديو YouTube يشرح بناءه. ينشئ صانع الأصل صفحة عامة بعنوان “Build Story” تحتوي على:

- فيديو YouTube الذي اختاره المستخدم (رابط أو فيديو من قائمته).
- اسم الأصل وصوره المسموح بنشرها.
- الإصدار المنشور، تاريخ الإصدار، ملاحظات التغيير.
- نوع الملف/الأصل، حجم الملف، Polygon/Triangle count إذا كانت موجودة.
- Blender Version وFramework/Artifact compatibility.
- الترخيص الفعلي.
- QA status بدقة: `Local Blender QA` أو `Platform Review Approved`؛ لا نخلط بينهما.
- زر مشاهدة الفيديو، وزر عرض/تنزيل الأصل إذا كان الإصدار Public وApproved فقط.
- نص وصف جاهز لنسخه إلى وصف فيديو YouTube.
- تعليق مثبت جاهز لنسخه.
- Chapters مقترحة من ملف SRT/VTT الذي رفعه المستخدم مسبقًا؛ لا ندّعي أنها generated by YouTube أو AI.

تظهر صفحة Build Story رابطًا واضحًا للمبدع والأصل. ويأخذ صانع المحتوى حزمة نصوص جاهزة يضعها يدويًا في وصف الفيديو أو التعليق المثبت.

## لماذا ستنتشر؟
المشاهد على YouTube يرى أصلًا ثلاثي الأبعاد في الفيديو، لكنه يريد معرفة: من صنعه؟ ما المتطلبات؟ هل يمكن تنزيله؟ ما الترخيص؟ هل يوجد إصدار متوافق؟ بدل أن يطلب هذه التفاصيل في التعليقات، يضغط رابط Build Story ويجدها كلها.

صانع المحتوى لديه سبب حقيقي لوضع الرابط في الوصف والتعليق المثبت: يوجه المشاهد إلى صفحة تعرض عمله وفيديوه وتزيد فرص تنزيل الأصل أو التواصل/التعاون. والمجتمع يستطيع مشاركة صفحة أصل مفهومة بدل إرسال ملف أو رابط فيديو منفصل.

## القيمة
للمبدع:
- تحويل مشاهدة الفيديو إلى زيارات لصفحة المشروع والأصل.
- توثيق الإصدار والمتطلبات والترخيص في مكان واحد.
- رابط ثابت يمكن إعادة استخدامه عند تحديث الأصل.
- عرض سجل QA دون ادعاءات غير مثبتة.

للمشاهد/المطور:
- الوصول إلى الأصل والمتطلبات والترخيص قبل التنزيل.
- معرفة الإصدار الذي ظهر في الفيديو.
- عدم تنزيل ملف خاص أو غير موافق عليه.
- مقارنة الفيديو بالأصل المنشور.

لـSIDEQUEST:
- اكتشاف عضوي من وصف الفيديو والتعليقات المثبتة والمجتمعات.
- حركة مرور ذات نية عالية؛ المشاهد وصل لأنه يريد الأصل نفسه.
- منشئو الأصول يضيفون صفحات إلى المنصة بدل أن تكون SIDEQUEST هي من تطلب منهم الترويج المجرد.

## تكلفة التشغيل
- Blender QA والـmanifest يجريان محليًا داخل Blender عبر `qa_inspector.py` الموجود.
- لا Rendering على خوادم SIDEQUEST.
- لا تحويل فيديو ولا رفع تلقائي لـYouTube.
- لا AI ولا توليد وصف مدفوع؛ النصوص Templates deterministic.
- لا Scope جديد في Google OAuth. الصلاحية الحالية `youtube.readonly` تظل للقراءة فقط.
- المستخدم ينسخ الوصف والتعليق يدويًا إلى YouTube Studio. لا ندّعي auto-publish.
- صفحة Build Story تقرأ سجلًا واحدًا وأصلًا وإصدارًا منشورًا.

## أماكن الإضافة
- Blender extension: `packages/sidequest-blender-extension/api_client.py`, `operators.py`, `panels.py`.
- API جديد: `app/api/build-stories/route.ts`.
- صفحة عامة: `app/build/[slug]/page.tsx`.
- YouTube view: `src/components/CreatorsAndStudioView.tsx` في تبويب YouTube/Asset.
- Schema: `src/db/schema.ts`.
- Migration: `supabase/migrations/0024_build_story_kit.sql` (راجع رقم آخر migration عند التنفيذ).

## SQL Migration

```sql
CREATE TABLE IF NOT EXISTS public.creator_build_stories (
  id BIGSERIAL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  owner_user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  asset_project_id INTEGER NOT NULL REFERENCES public.asset_projects(id) ON DELETE CASCADE,
  asset_version_id INTEGER NOT NULL REFERENCES public.blender_asset_versions(id) ON DELETE CASCADE,
  youtube_video_id VARCHAR(20),
  youtube_video_verified BOOLEAN NOT NULL DEFAULT FALSE,
  title VARCHAR(140) NOT NULL,
  summary VARCHAR(1200) NOT NULL DEFAULT '',
  chapters JSONB NOT NULL DEFAULT '[]'::jsonb,
  status VARCHAR(16) NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'unpublished')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at TIMESTAMPTZ,
  UNIQUE (asset_project_id, asset_version_id)
);

CREATE INDEX IF NOT EXISTS idx_creator_build_stories_owner_updated
  ON public.creator_build_stories(owner_user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_creator_build_stories_public
  ON public.creator_build_stories(slug) WHERE status = 'published';
```

## شرط النشر — لا ثقة في بيانات الواجهة

```ts
function canPublishBuildStory(project: AssetProject, version: BlenderAssetVersion): boolean {
  return project.visibility === 'public'
    && project.reviewStatus === 'published'
    && version.visibility === 'public'
    && version.publishApproved === true
    && version.reviewStatus === 'approved';
}
```

عند اختلاف الحالة بين المشروع والإصدار، ارفض النشر بـ409. لا يكفي `qaSummary.passed === true` ولا `qaSource === 'blender_bpy'` للسماح بالتنزيل العام. `Local Blender QA` هو تقرير محلي من جهاز المستخدم؛ اعرضه بهذا الاسم وبمصدره. علامة المنصة `Approved` لا تأتي إلا من مراجعة SIDEQUEST الحالية.

## تحقق YouTube آمن

```ts
// Accept only a canonical YouTube video identifier; never accept arbitrary iframe URLs.
export function normalizeYoutubeVideoId(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  const match = raw.match(/^(?:[A-Za-z0-9_-]{11})$/);
  if (match) return raw;

  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const id = url.searchParams.get('v') || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
  } catch {
    return null;
  }
  return null;
}
```

إذا لم يتحقق الخادم أن الفيديو موجود ضمن uploads القناة المرتبطة، خزّن `youtube_video_verified = false` واعرض “YouTube link supplied by creator” فقط. لا تدّعِ أن الفيديو يعود لصاحب الحساب. لا تستخدم OAuth scope لرفع/تعديل الفيديو ما دام الاتصال Read-only.

## توليد وصف YouTube قابل للنسخ

```ts
export interface BuildStoryShareInput {
  title: string;
  storyUrl: string;
  license: string;
  compatibility: string[];
  chapters: Array<{ startSeconds: number; title: string }>;
}

function toYouTubeTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    : `${m}:${String(sec).padStart(2, '0')}`;
}

export function buildYoutubeDescription(input: BuildStoryShareInput): string {
  const safeTitle = input.title.replace(/[\u0000-\u001F]/g, '').slice(0, 140);
  const safeUrl = new URL(input.storyUrl);
  if (safeUrl.protocol !== 'https:' || !safeUrl.hostname) {
    throw new Error('Build Story URL must be HTTPS');
  }
  const compatibility = input.compatibility
    .map((x) => x.replace(/[\r\n]/g, ' ').slice(0, 80))
    .filter(Boolean)
    .slice(0, 8);
  const chapters = input.chapters
    .filter((c) => Number.isFinite(c.startSeconds) && c.startSeconds >= 0)
    .slice(0, 30)
    .map((c) => `${toYouTubeTimestamp(c.startSeconds)} ${c.title.replace(/[\r\n]/g, ' ').slice(0, 70)}`);

  return [
    `${safeTitle} — project files, release details and license:`,
    safeUrl.toString(),
    '',
    `License: ${input.license.slice(0, 80)}`,
    compatibility.length ? `Compatibility: ${compatibility.join(' · ')}` : '',
    chapters.length ? `\nChapters\n${chapters.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}
```

لا تزعم أن Chapters متحققة من YouTube؛ هي اقتراحات مولدة من نص الترجمة المرفوع من المستخدم أو التي اختارها بنفسه.

## كود Blender API Client

```py
# packages/sidequest-blender-extension/api_client.py

def create_build_story(
    base_url: str,
    access_token: str,
    project_id: int,
    version_id: int,
    title: str,
    youtube_video_id: str = "",
) -> dict:
    safe_base = validate_sidequest_url(base_url).rstrip("/")
    if int(project_id) <= 0 or int(version_id) <= 0:
        raise RuntimeError("A valid published project and version are required.")
    video_id = str(youtube_video_id or "").strip()
    if video_id and not __import__("re").fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise RuntimeError("Enter a valid 11-character YouTube video ID.")
    return _json_request(
        f"{safe_base}/api/build-stories",
        access_token,
        "POST",
        {
            "assetProjectId": int(project_id),
            "assetVersionId": int(version_id),
            "title": str(title or "").strip()[:140],
            "youtubeVideoId": video_id or None,
        },
    )
```

يجب أن يستخدم الـOperator المشروع والإصدار المحددين صراحة، ويعرض اسم الإصدار وحالته قبل الإنشاء. لا تنشئ Story تلقائيًا عند كل Upload؛ إنشاء الصفحة ونشرها عملية منفصلة بموافقة المستخدم.

## كود توليد روابط المشاركة من الواجهة

```ts
export async function shareBuildStory(url: string, title: string) {
  const safe = new URL(url, window.location.origin);
  if (safe.origin !== window.location.origin) {
    throw new Error('Only SIDEQUEST Build Story links can be shared here.');
  }
  if (navigator.share) {
    await navigator.share({ title, url: safe.toString() });
    return 'shared' as const;
  }
  await navigator.clipboard.writeText(safe.toString());
  return 'copied' as const;
}
```

## اختبارات القبول
1. لا يمكن نشر Story لأصل خاص أو Draft أو إصدار غير Approved.
2. تغيير `assetProjectId` في طلب API لا يسمح بنشر إصدار يخص مشروعًا آخر.
3. المستخدم غير المالك/المتعاون المصرح به لا يستطيع إنشاء Story لذلك الأصل.
4. لا يمكن تضمين رابط iframe خارجي أو `javascript:`؛ نخزن video ID فقط.
5. فيديو YouTube غير مثبت الملكية يُعرض بوضوح كـCreator-supplied link.
6. YouTube يظل Read-only ولا توجد محاولة Upload/Update.
7. الملف والترخيص والنسخة في الصفحة تأتي من سجلات قاعدة البيانات المنشورة، لا من JSON يرسله Blender.
8. `Local QA` لا تظهر كـ`Platform Verified`.
9. Chapters لا تُولد إلا من SRT/VTT موجود أو إدخال المستخدم.
10. لا يحدث render أو transcode على خادم SIDEQUEST.
11. إذا أُلغي نشر الإصدار، تصبح Build Story غير متاحة للتنزيل أو تُخفى تلقائيًا.
12. مشاركة الصفحة لا تمنح مكافأة على النقرات؛ تُقاس زيارة الصفحة وتنزيل الأصل كمقاييس منفصلة مع منع التكرار.

---

# 4) قواعد مشتركة تمنع الأخطاء والسبام

## أ. لا تجعل المشاركة قسرية
- لا تقفل RSVP أو تنزيلًا مجانيًا خلف زر Share.
- لا تمنح XP أو رتبة على مجرد click أو visit.
- لا تنشر تلقائيًا في Discord أو YouTube دون تأكيد المستخدم.
- أظهر نص المشاركة قبل النشر، مع إمكانية التعديل.
- لا تستخدم `@everyone` أو `@here` أو mentions آلية.

## ب. لا تدّعِ حدثًا لم يحدث
- RSVP لا يعني دخول FXServer.
- آخر heartbeat قديم لا يعني Online.
- Fix Released لا يعني Player Verified.
- Local Blender QA لا يعني Platform Approved.
- YouTube linked لا يعني أن OAuth أثبت ملكية الفيديو.
- Generate Description لا يعني Publish Video.

## ج. عزل البيانات
- كل سجل مرتبط بالمالك/المشروع/السيرفر/المجتمع المناسب.
- لا تبحث عن “أول سيرفر” لمالك لديه عدة سيرفرات.
- API يعيد فحص الملكية والصلاحيات؛ لا يعتمد على IDs المرسلة من React أو Blender.
- الصفحة العامة تعرض Public DTO فقط، لا `SELECT *` من الجداول.
- الرموز العشوائية لا تحفظ كنص صريح إن كانت تعمل كدعوة.

## د. الكلفة والموارد
- لا تضف AI أو توليد صور سحابيًا أو video transcoding.
- لا تضف polling قصيرًا في صفحات عامة.
- استعمل البيانات المتاحة من آخر مزامنة، واكتب وقت المصدر.
- أضف فهارس للاستعلامات الجديدة وlimits للصفحات.
- rate-limit كل mutation endpoint.
- لا تنشئ cron لتنظيف السجلات المنتهية؛ تحقق من `expires_at`، وأضف تنظيفًا دوريًا فقط إذا ثبت أن حجم الجدول يستدعيه.

## هـ. مقاييس نجاح صادقة

| الميزة | مقياس مفيد | مقياس لا تستخدمه وحده |
|---|---|---|
| Squad Ready Pass | مجموعات بها عضو آخر واحد على الأقل، RSVP فريد، فتح صفحة من مستخدم مختلف | نسخ الرابط أو عدد النقرات وحدها |
| Community Trust Board | انتقال زوار اللوحة إلى انضمام Discord/المجتمع، انخفاض أسئلة الحالة المتكررة، فتح تقارير FIXLOOP | عدد مرات تشغيل `/sq board` فقط |
| Build Story Kit | نقرات الفيديو إلى Story، تنزيلات أصل معتمدة، متابعات/حفظ حقيقي، زيارات عائدة | عدد مرات نسخ الوصف وحده |

## و. ترتيب التنفيذ الصحيح
1. Migration + API + اختبارات ملكية/خصوصية لكل ميزة.
2. صفحة القراءة العامة وDTO محدود.
3. واجهة الإنشاء والنسخ/المشاركة.
4. ربط Discord command أو Blender extension بعد نجاح API.
5. الاختبارات السلبية والتزامن وRate Limits.
6. Feature flag لكل ميزة وإطلاق تدريجي.
7. راقب المقاييس أسبوعين على الأقل قبل إضافة حوافز أو توسيع الحدود.

## ز. شروط عدم كسر المنصة الحالية
- لا تستبدل Player Pass الحالي؛ Squad Pass مؤقت ومختلف.
- لا تغير صلاحيات Discord الحالية؛ الأمر الجديد Manager-only.
- لا تستخدم Discord guild ID كبديل عن Community ID أو Server ID؛ خزن الربط صراحة.
- لا تمنح ميزة مدفوعة أو تغير باقة بسبب هذه الإضافات؛ اللاعب يحصل على Squad Pass مجانًا.
- لا توسع YouTube OAuth من `youtube.readonly` إلى كتابة من أجل هذه الميزة.
- لا تغير Workflow رفع Blender الحالي؛ Build Story تنشأ بعد اعتماد أصل وإصداره.
- لا تعدّّل مخرجات FIXLOOP أو حالة الإصلاح بسبب إنشاء Squad Pass.

---

# قرار الإطلاق

ابدأ بـ**Squad Ready Pass** لأنه يعتمد على بيانات FiveM وFIXLOOP الموجودة ويختبر مشاركة اللاعب بأقل تعقيد. بعده أطلق **Community Trust Board** لأن قيمته تعتمد على صحة ربط Discord Guild بسيرفر محدد. أخيرًا أطلق **Build Story Kit**؛ فهو أعلى قيمة للمبدع لكنه يعتمد على صلاحية نشر الأصل، صحة QA، وربط فيديو YouTube دون تجاوز Read-only.

لا تُعلن أي ميزة “متاحة للجميع” قبل مرور اختبارات القبول الخاصة بها على بيئة Staging. هذه الوثيقة مواصفات وكود مرجعي للتنفيذ، وليست ادعاءً بأن الميزات أُضيفت بالفعل إلى الأرشيف الأصلي.

# 5) إضافات الكود التي يجب ألا تُنسى عند التطبيق

المقاطع السابقة تشرح منطق العمل. هذه تعريفات الربط الإضافية حتى لا يضيف المطور SQL وينسى Drizzle أو يضيف الواجهة دون types.

## 5.1 Drizzle schema لـSquad Pass

أضف في `src/db/schema.ts` بجوار جداول Player/FIXLOOP، مع استيراد `uniqueIndex` أو الاكتفاء بقيد SQL في migration إذا كان الإصدار الحالي لا يستخدمه:

```ts
export const playerSquadInvites = pgTable('player_squad_invites', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  serverId: integer('server_id').references(() => servers.id, { onDelete: 'cascade' }).notNull(),
  hostUserId: integer('host_user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  title: text('title').notNull(),
  maxMembers: integer('max_members').default(4).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const playerSquadMembers = pgTable('player_squad_members', {
  id: serial('id').primaryKey(),
  squadId: integer('squad_id').references(() => playerSquadInvites.id, { onDelete: 'cascade' }).notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex('uq_player_squad_members_squad_user').on(table.squadId, table.userId),
]);
```

**مهم:** في هذا التصميم تستخدم migration نوع `SERIAL` مع `INTEGER` للمفاتيح الأجنبية، ويقابله `serial` و`integer` في Drizzle. اجعل الأنواع مطابقة 100% بين migration وschema؛ لا تخلط `BIGINT` و`INTEGER` أو `BIGSERIAL` و`SERIAL`.

## 5.2 DTO عام آمن لبطاقة اللاعب

لا ترسل صف السيرفر الكامل أو صف المستخدم. استخدم Allowlist صريحة:

```ts
export function toPublicSquadDto(input: {
  invite: typeof playerSquadInvites.$inferSelect;
  server: typeof servers.$inferSelect;
  memberCount: number;
  latestHeartbeat?: typeof fivemHeartbeats.$inferSelect | null;
}) {
  const hb = input.latestHeartbeat || null;
  const ageSeconds = hb
    ? Math.max(0, Math.floor((Date.now() - hb.receivedAt.getTime()) / 1000))
    : null;
  const fresh = ageSeconds !== null && ageSeconds <= Math.floor(HEARTBEAT_FRESH_MS / 1000);

  return {
    title: input.invite.title,
    expiresAt: input.invite.expiresAt.toISOString(),
    memberCount: input.memberCount,
    maxMembers: input.invite.maxMembers,
    server: {
      name: input.server.name,
      slug: input.server.slug,
      region: input.server.region,
      language: input.server.language,
      framework: input.server.framework,
      publicStatusUrl: `/status/${input.server.slug}`,
      cfxCode: input.server.cfxCode || null,
    },
    runtime: {
      state: !hb ? 'UNKNOWN' : !fresh ? 'STALE' : hb.status === 'error' ? 'DEGRADED' : 'RECENT_HEARTBEAT',
      lastHeartbeatAt: hb?.receivedAt.toISOString() || null,
      ageSeconds,
      playerCountAtLastHeartbeat: fresh ? hb?.playerCount ?? null : null,
    },
  };
}
```

إذا كان `cfxCode` أو معلومات أخرى غير مصرح بنشرها في سياسة السيرفر، احذفها من DTO. لا تعرض `server.ingestKey` أو مفاتيح API أو raw metadata.

## 5.3 ربط Community Discord بـServer بأمان

عند تحديث `discordConfig.linkedServerId`، يجب استخدام تحقق الملكية الموجود في المشروع مثل `canManageServerRow`، وعدم الثقة بقيمة `linkedServerId` المرسلة من React:

```ts
const [community] = await db.select().from(communities)
  .where(eq(communities.id, communityId)).limit(1);
if (!community || community.ownerId !== user.id) {
  return NextResponse.json({ error: 'Community owner access required' }, { status: 403 });
}

const [server] = await db.select().from(servers)
  .where(eq(servers.id, linkedServerId)).limit(1);
if (!server || !(await canManageServerRow(user.id, server))) {
  return NextResponse.json({ error: 'You cannot manage this server' }, { status: 403 });
}

const nextConfig = {
  ...community.discordConfig,
  linkedServerId: server.id,
  boardEnabled: true,
};
await db.update(communities)
  .set({ discordConfig: nextConfig })
  .where(eq(communities.id, community.id));
```

إذا كان المشروع يسمح لمشرف Discord غير مالك SIDEQUEST بتكوين الربط، يلزم التحقق من Discord guild manager signature/permission الموجود، ثم التحقق المستقل من أن هذا السيرفر تابع للمؤسسة الصحيحة. لا تجعل صلاحية Discord وحدها تمنح ملكية FiveM.

## 5.4 تسجيل `/sq board` دون إعادة كشف بيانات المجتمع

داخل `app/api/integrations/discord/interactions/route.ts`، بعد التحقق من Discord Signature والصلاحية وربط Guild:

```ts
if (subcommand === 'board') {
  if (!linkedCommunity || linkedCommunity.visibility !== 'public') {
    return reply('This public Community Trust Board is not configured.', true);
  }
  const linkedServerId = Number(linkedCommunity.discordConfig?.linkedServerId || 0);
  if (!linkedServerId) {
    return reply('Choose the FiveM server linked to this Discord community in SIDEQUEST Integrations.', true);
  }
  const [srv] = await db.select().from(servers).where(and(
    eq(servers.id, linkedServerId),
    eq(servers.publicStatusEnabled, true),
    eq(servers.isDemoData, false),
  )).limit(1);
  if (!srv) return reply('The linked server is unavailable or private.', true);

  const [heartbeat] = await db.select().from(fivemHeartbeats)
    .where(eq(fivemHeartbeats.serverId, srv.id))
    .orderBy(desc(fivemHeartbeats.receivedAt)).limit(1);
  const serverState = resolvePublicServerState(heartbeat || null);
  const boardUrl = `${origin}/community/${linkedCommunity.slug}/board`;
  return replyWithBoardEmbed({
    title: `${linkedCommunity.name} — Community Board`,
    description: `${srv.name} · ${serverState.label}`,
    url: boardUrl,
    fields: [
      { name: 'FXServer', value: serverState.state, inline: true },
      { name: 'Last heartbeat', value: serverState.ageSeconds === null ? 'Unknown' : `${serverState.ageSeconds}s ago`, inline: true },
      { name: 'FIXLOOP', value: `${publicIssues.length} public open reports`, inline: true },
      { name: 'Community', value: boardUrl },
    ],
  });
}
```

يجب أن تُجلب `publicIssues` قبل بناء Embed، باستعلام محدود `serverId + isPublic + status`، وأن تُعرض عناوين قصيرة بلا بيانات خاصة. لا تعتمد على تعريف المتغيرات في المثال دون إضافتها في موضع التنفيذ؛ هذا قالب إدراج في المعالج الحالي.

## 5.5 إنشاء Build Story في API الخادم

```ts
// app/api/build-stories/route.ts — core POST checks
const user = await verifyBearerUser(req);
if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

const body = await parseJsonBody(req);
if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
const projectId = Number(body.assetProjectId);
const versionId = Number(body.assetVersionId);
if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Number.isSafeInteger(versionId) || versionId <= 0) {
  return NextResponse.json({ error: 'Valid project and version are required' }, { status: 400 });
}

const [project] = await db.select().from(assetProjects)
  .where(eq(assetProjects.id, projectId)).limit(1);
const [version] = await db.select().from(blenderAssetVersions)
  .where(and(
    eq(blenderAssetVersions.id, versionId),
    eq(blenderAssetVersions.assetProjectId, projectId),
  )).limit(1);
if (!project || !version) return NextResponse.json({ error: 'Asset version not found' }, { status: 404 });
if (!(await canUploadAssetVersion(user.id, project))) {
  return NextResponse.json({ error: 'Project collaborator permission required' }, { status: 403 });
}
if (!canPublishBuildStory(project, version)) {
  return NextResponse.json({ error: 'Only published and approved versions can have a public Build Story' }, { status: 409 });
}

const videoId = body.youtubeVideoId ? normalizeYoutubeVideoId(body.youtubeVideoId) : null;
if (body.youtubeVideoId && !videoId) {
  return NextResponse.json({ error: 'Invalid YouTube video link' }, { status: 400 });
}
const title = String(body.title || project.name).replace(/[\u0000-\u001F]/g, '').trim().slice(0, 140);
if (title.length < 2) return NextResponse.json({ error: 'Story title is too short' }, { status: 400 });

const slug = randomBytes(12).toString('base64url');
const [story] = await db.insert(creatorBuildStories).values({
  slug,
  ownerUserId: user.id,
  assetProjectId: project.id,
  assetVersionId: version.id,
  youtubeVideoId: videoId,
  youtubeVideoVerified: false, // never infer ownership from a well-formed URL
  title,
  summary: String(body.summary || '').replace(/[\u0000-\u001F]/g, '').slice(0, 1200),
  status: 'published',
  publishedAt: new Date(),
}).returning();

return NextResponse.json({
  ok: true,
  story: { slug: story.slug, url: `${resolveRequestOrigin(req)}/build/${story.slug}` },
}, { status: 201 });
```

قبل استخدام هذا الكود يجب:
- تعريف `creatorBuildStories` في Drizzle بما يطابق migration.
- استيراد `and`, `eq`, `randomBytes`, والجداول والمساعدات.
- تنفيذ rate limit على POST.
- إضافة `onConflict`/handle لخطأ Unique إذا أعاد المستخدم إنشاء Story للإصدار نفسه؛ الأفضل تحديث Draft الموجودة أو إرجاعها بدل تكرارها.
- التأكد من أن `canUploadAssetVersion` هو مستوى صلاحية مناسب للنشر؛ إن كان أوسع من مالك/Publisher فيجب استخدام فحص نشر منفصل.
- عدم نسخ ملف خاص إلى Bucket عام. Build Story تعرض روابط التنزيل الموجودة فقط بعد اعتماد النشر.

## 5.6 واجهة YouTube: عدم تجاوز Read-only

زر Build Story لا يستدعي YouTube Upload API. وظيفته:
1. اختيار فيديو أو إدخال رابطه.
2. إرسال video ID بعد التحقق من الصيغة.
3. إنشاء صفحة Story داخل SIDEQUEST.
4. توليد نص الوصف والتعليق المثبت محليًا.
5. زر “Copy description” و“Copy pinned comment”.
6. المستخدم يلصق النص بنفسه داخل YouTube Studio.

اعرض أعلى الوحدة: **“SIDEQUEST لا ينشر أو يعدّل فيديو YouTube تلقائيًا بهذا الاتصال؛ صلاحية YouTube الحالية للقراءة فقط.”**

---

# 6) قرار المنتج المختصر

| الميزة | المستخدم الأساسي | الفائدة التي تجعله يشارك | سبب العودة إلى SIDEQUEST |
|---|---|---|---|
| Squad Ready Pass | لاعب FiveM مجاني | يحتاج إرسال دعوة منظمة لأصدقائه كي يلعبوا سويًا | يرى RSVP وحالة السيرفر والبلاغات العامة |
| Community Trust Board | مالك Discord | يحتاج إثبات حالة المجتمع وشفافيته أمام أعضاء جدد | تتحدث اللوحة من بيانات FiveM وFIXLOOP والفعاليات |
| Build Story Kit | Blender Artist + YouTube Creator | يحتاج رابطًا مفيدًا يضعه في وصف الفيديو ليصل المشاهد إلى الأصل | صفحة الأصل تعرض الإصدار والمتطلبات والترخيص والفيديو |

**لا توجد مكافأة على مشاركة الرابط وحدها.** التحويل الحقيقي هو RSVP فريد، أو عضو جديد اختار الانضمام، أو تنزيل أصل منشور ومعتمد. هذه هي الطريقة التي تمنع شراء التفاعل أو تضخيم أرقام النمو، وتحمي سمعة SIDEQUEST على المدى الطويل.
