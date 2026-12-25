export type TruthStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'EXPIRED'
  | 'NEEDS_PERMISSION'
  | 'NEEDS_SETUP'
  | 'ERROR'
  | 'NOT_TESTED';

export interface IntegrationCategoryMeta {
  id: string;
  labelEn: string;
  labelAr: string;
  descriptionEn: string;
  descriptionAr: string;
}

export const INTEGRATION_CATEGORIES: IntegrationCategoryMeta[] = [
  {
    id: 'identity',
    labelEn: '1. Identity & Sign-In',
    labelAr: '1. الهوية وتسجيل الدخول',
    descriptionEn: 'Authentication only — signing in NEVER grants Bot, Guild, YouTube, or FXServer admin permissions.',
    descriptionAr: 'للمصادقة فقط — تسجيل الدخول لا يمنح صلاحيات البوت أو السيرفر أو YouTube أو FXServer تلقائياً.',
  },
  {
    id: 'community',
    labelEn: '2. Discord Community & Bot',
    labelAr: '2. مجتمع Discord والبوت',
    descriptionEn: 'Separate Guild OAuth, Bot Installation, Channel Mappings, and Push-Only Webhooks.',
    descriptionAr: 'فصل كامل بين صلاحيات السيرفر، وتثبيت البوت، وتعيين القنوات، والويب هوك.',
  },
  {
    id: 'creator_streaming',
    labelEn: '3. Creator Streaming (Twitch & YouTube)',
    labelAr: '3. البث وصناعة المحتوى (Twitch و YouTube)',
    descriptionEn: 'Real Helix/Data API connections with EventSub signatures and quota tracking.',
    descriptionAr: 'ربط حقيقي مع واجهات Helix و YouTube مع توقيع EventSub ومراقبة الحصة اليومية.',
  },
  {
    id: 'desktop_production',
    labelEn: '4. Desktop Production (OBS & Blender)',
    labelAr: '4. أدوات سطح المكتب (OBS و Blender)',
    descriptionEn: 'Localhost-first desktop bridges paired with single-use codes or PKCE sessions.',
    descriptionAr: 'جسور محلية آمنة تُربط بأكواد مؤقتة أو جلسات PKCE.',
  },
  {
    id: 'developer_git',
    labelEn: '5. Developer & GitHub',
    labelAr: '5. المطورون و GitHub',
    descriptionEn: 'Repository linking, release sync, and FIXLOOP issue escalation.',
    descriptionAr: 'ربط المستودعات ومزامنة الإصدارات وتصعيد بلاغات FIXLOOP.',
  },
  {
    id: 'fivem_server',
    labelEn: '6. FiveM FXServer Bridge',
    labelAr: '6. جسر سيرفر FiveM (FXServer)',
    descriptionEn: 'Free open-source MIT Lua resource sending heartbeats with zero secrets exposed to clients.',
    descriptionAr: 'مورد Lua مجاني ومفتوح المصدر يرسل نبضات الحالة دون كشف أسرار للاعبين.',
  },
  {
    id: 'commerce_growth',
    labelEn: '7. Commerce, Links & Distribution',
    labelAr: '7. المتجر والروابط والنشر',
    descriptionEn: 'Whop signed webhooks, Smart Link Studio, QR codes, and cross-platform distribution.',
    descriptionAr: 'ويب هوك Whop الموقّع، استوديو الروابط الذكية، رموز QR، ومركز النشر متعدد المنصات.',
  },
];

export const SEPARATION_MATRIX = [
  { key: 'google_signin', labelEn: 'Google Sign-In (Removed)', labelAr: 'دخول Google (تمت إزالته)', grantsEn: 'Disabled — returns 410 Gone', grantsAr: 'معطّل — يرجع 410 Gone', doesNotGrantEn: 'Use Email, GitHub, Discord, or Twitch', doesNotGrantAr: 'استخدم البريد أو GitHub أو Discord أو Twitch' },
  { key: 'youtube_oauth', labelEn: 'YouTube OAuth', labelAr: 'ربط YouTube OAuth', grantsEn: 'youtube.readonly channel/videos', grantsAr: 'قراءة القناة والفيديوهات', doesNotGrantEn: 'Does NOT upload videos or scrape captions', doesNotGrantAr: 'لا يرفع فيديو ولا يسحب ترجمات' },
  { key: 'discord_oauth', labelEn: 'Discord Login/OAuth', labelAr: 'دخول Discord OAuth', grantsEn: 'Identity + guild list read', grantsAr: 'الهوية وقائمة السيرفرات', doesNotGrantEn: 'Does NOT install Bot or post messages', doesNotGrantAr: 'لا يثبت البوت ولا يرسل رسائل' },
  { key: 'discord_bot', labelEn: 'Discord Bot Install', labelAr: 'تثبيت بوت Discord', grantsEn: 'Channel mapping + /sq commands', grantsAr: 'ربط القنوات وأوامر /sq', doesNotGrantEn: 'Requires Manage Server + explicit consent', doesNotGrantAr: 'يتطلب صلاحية إدارة السيرفر وموافقة صريحة' },
  { key: 'discord_webhook', labelEn: 'Discord Webhook', labelAr: 'ويب هوك Discord', grantsEn: 'Push-only alerts to 1 channel', grantsAr: 'إرسال تنبيهات فقط لقناة واحدة', doesNotGrantEn: 'Cannot read chat or verify roles', doesNotGrantAr: 'لا يقرأ الدردشة ولا يتحقق من الأدوار' },
  { key: 'twitch_oauth', labelEn: 'Twitch Creator OAuth', labelAr: 'ربط Twitch OAuth', grantsEn: 'Live status, clips & EventSub', grantsAr: 'حالة البث والمقاطع و EventSub', doesNotGrantEn: 'Does NOT control OBS desktop scenes', doesNotGrantAr: 'لا يتحكم بمشاهد OBS المحلية' },
  { key: 'obs_bridge', labelEn: 'OBS Desktop Bridge', labelAr: 'جسر OBS المحلي', grantsEn: 'Localhost WS v5 scenes/telemetry', grantsAr: 'مشاهد وبيانات WS v5 محلية', doesNotGrantEn: 'Does NOT imply Twitch/YouTube is live', doesNotGrantAr: 'لا يعني أن البث مباشر على Twitch/YouTube' },
  { key: 'blender_connect', labelEn: 'Blender PKCE Add-on', labelAr: 'إضافة Blender PKCE', grantsEn: 'Private asset version uploads', grantsAr: 'رفع إصدارات الأصول الخاصة', doesNotGrantEn: 'Does NOT auto-publish or bypass QA', doesNotGrantAr: 'لا ينشر تلقائياً ولا يتجاوز الفحص' },
  { key: 'fivem_bridge', labelEn: 'FiveM Bridge (MIT)', labelAr: 'جسر FiveM (مجاني MIT)', grantsEn: 'Heartbeats & /sqreport ingest', grantsAr: 'نبضات الحالة واستقبال /sqreport', doesNotGrantEn: 'Requires NO Whop license & runs NO remote commands', doesNotGrantAr: 'لا يتطلب ترخيص Whop ولا ينفذ أوامر عن بُعد' },
];
