export const CURRENT_POLICY_VERSION = '2026-12-23';

export interface PolicySection {
  id: string;
  titleEn: string;
  titleAr: string;
  bodyEn: string[];
  bodyAr: string[];
}

export const PRIVACY_SECTIONS: ReadonlyArray<PolicySection> = [
  {
    id: 'data-collected',
    titleEn: '1. Data We Collect',
    titleAr: '1. البيانات التي نجمعها',
    bodyEn: [
      'Account Identity: Email address, display name, unique handle, chosen roles, active workspace preference, theme, and language (EN/AR).',
      'Optional Public Profile (Player Pass): Bio, skills, frameworks, portfolio links, and communities — controlled directly by your Player Pass visibility toggles.',
      'User Content: FIXLOOP bug reports, server listings, posts, comments, direct messages, support tickets, and creator campaigns you explicitly submit.',
      'Integration Metadata: Only the provider account ID, username/channel name, and granted scopes when you connect Discord, GitHub, Twitch, YouTube, OBS Bridge, Blender Connect, or FXServer sq_bridge.',
    ],
    bodyAr: [
      'هوية الحساب: البريد الإلكتروني، الاسم الظاهر، المعرّف (`handle`)، الأدوار المختارة، المساحة النشطة، المظهر واللغة (العربية/الإنجليزية).',
      'الملف العام الاختياري (Player Pass): النبذة، المهارات، الأطر البرمجية، روابط الأعمال والمجتمعات — وتتحكم في ظهور كل بند عبر إعدادات الخصوصية.',
      'المحتوى الذي تنشره: بلاغات FIXLOOP، السيرفرات، المنشورات، التعليقات، الرسائل المباشرة، التذاكر وحملات صنّاع المحتوى.',
      'بيانات الربط الخارجي: معرّف الحساب، اسم المستخدم أو القناة، والصلاحيات الممنوحة فقط عند ربط Discord أو GitHub أو Twitch أو YouTube أو جسر OBS أو إضافة Blender أو إضافة FXServer.',
    ],
  },
  {
    id: 'oauth-and-bridges',
    titleEn: '2. OAuth Providers & Local Bridges',
    titleAr: '2. مزودو OAuth والجسور المحلية',
    bodyEn: [
      'We never ask for or store your Google, Discord, GitHub, Twitch, or YouTube passwords. Authentication uses OAuth 2.0 / PKCE and signed HTTP-only session cookies.',
      'YouTube OAuth tokens are encrypted at rest before storage. OBS Bridge and Blender Connect use SHA-256 hashed tokens and strict loopback/pairing authorization.',
      'FXServer resources such as sq_bridge are read-only MIT open-source scripts: they contain zero API keys, zero remote command execution, and zero obfuscated code.',
      'You can disconnect any external provider or local bridge at any time from this Privacy Center or from Settings.',
    ],
    bodyAr: [
      'لا نطلب ولا نخزّن كلمات مرور حسابات Google أو Discord أو GitHub أو Twitch أو YouTube أبداً. تتم المصادقة عبر OAuth 2.0 / PKCE وملفات تعريف جلسة HTTP-only موقّعة.',
      'تُشفّر رموز YouTube OAuth قبل حفظها. ويستخدم جسر OBS وإضافة Blender رموزاً مجزّأة بـ SHA-256 ومصادقة محلية مقيدة.',
      'موارد FXServer مثل sq_bridge مجانية ومفتوحة المصدر (MIT) للقراءة فقط: بدون مفاتيح API وبدون أوامر عن بُعد وبدون تشفير كود.',
      'يمكنك فصل أي ربط خارجي أو جسر محلي في أي وقت من مركز الخصوصية هذا أو من صفحة الإعدادات.',
    ],
  },
  {
    id: 'billing-and-cookies',
    titleEn: '3. Billing Data & Cookies',
    titleAr: '3. بيانات الفوترة وملفات الارتباط (Cookies)',
    bodyEn: [
      'Payments are processed by Whop. SIDEQUEST NETWORK does not store full credit card numbers or CVVs. Access is granted strictly after signed server-side Whop webhook verification — never from browser redirects.',
      'Essential cookies include sq_session (authenticated OAuth session), sq_oauth_nonce (single-use CSRF replay protection), and Supabase Auth PKCE verifier cookies.',
      'We do not sell personal data or run third-party advertising trackers.',
    ],
    bodyAr: [
      'تتم معالجة المدفوعات عبر Whop، ولا تخزّن منصة SIDEQUEST NETWORK أرقام البطاقات البنكية أو رموز CVV. لا يُفعّل أي اشتراك إلا بعد تأكيد Webhook موقّع من الخادم، وليس من مجرد رابط العودة في المتصفح.',
      'تشمل ملفات الارتباط الأساسية: sq_session (جلسة OAuth)، و sq_oauth_nonce (حماية CSRF لمرة واحدة)، وملفات PKCE الخاصة بـ Supabase Auth.',
      'لا نبيع بيانات المستخدمين ولا نستخدم متتبعات إعلانية خارجية.',
    ],
  },
  {
    id: 'your-rights',
    titleEn: '4. Your Privacy Rights & Retention',
    titleAr: '4. حقوقك والاحتفاظ بالبيانات',
    bodyEn: [
      'Export: Download a JSON copy of your profile identity and preferences anytime using the Export tool below (passwords and third-party secrets are excluded).',
      'Visibility Control: Control who can send you direct messages (everyone, friends, followed, or nobody) and toggle every field shown on your public Player Pass.',
      'Deletion: Delete your account directly from the Danger Zone below. This revokes active sessions, deletes OAuth/bridge connections and personal records, and anonymizes historical references required for public server/issue integrity.',
    ],
    bodyAr: [
      'التصدير: يمكنك تنزيل نسخة JSON من بيانات حسابك وتفضيلاتك في أي وقت عبر زر التصدير أدناه (باستثناء كلمات المرور وأسرار الطرف الثالث).',
      'التحكم بالظهور: حدد من يستطيع مراسلتك (الجميع، الأصدقاء، المتابَعون، أو لا أحد) وتحكم في كل بند يظهر في بطاقة Player Pass العامة.',
      'الحذف: يمكنك حذف حسابك مباشرة من قسم حذف الحساب أدناه. يتم إبطال الجلسات النشطة، وحذف ارتباطات OAuth والجسور والسجلات الشخصية، وإخفاء الهوية في السجلات التاريخية اللازمة لسلامة البلاغات العامة.',
    ],
  },
];

export const TERMS_SECTIONS: ReadonlyArray<PolicySection> = [
  {
    id: 'workspaces-and-roles',
    titleEn: '1. Accounts, Roles & Isolated Workspaces',
    titleAr: '1. الحسابات والأدوار والمساحات المعزولة',
    bodyEn: [
      'Each person operates one unified SIDEQUEST identity and can switch freely between workspaces (Player, Server OS, Creator Hub, Developer Workbench, Community OS, 3D Studio, and Managed Ops).',
      'Privileged platform roles (Moderator / Administrator) cannot be self-assigned and require verified platform authorization.',
      'You are responsible for keeping your connected accounts, webhook URLs, and FXServer/OBS/Blender pairing credentials secure.',
    ],
    bodyAr: [
      'يستخدم كل شخص هوية موحّدة واحدة في SIDEQUEST ويمكنه التبديل بحرية بين المساحات (لاعب، إدارة السيرفر، صنّاع المحتوى، ورشة المطورين، المجتمعات، استوديو 3D، والاستضافة المُدارة).',
      'لا يمكن تعيين أدوار إدارة المنصة (مشرف / مدير) ذاتياً، وتقتصر على التفويض المعتمد.',
      'أنت مسؤول عن حماية حساباتك المربوطة وروابط Webhook وبيانات اقتران FXServer و OBS و Blender.',
    ],
  },
  {
    id: 'billing-separation',
    titleEn: '2. Three-Layer Pricing & Billing Policy',
    titleAr: '2. سياسة التسعير والفصل بين الطبقات الثلاث',
    bodyEn: [
      'Layer 1 — Workspace SaaS Plans ($0–$99/mo): Subscriptions are billed per workspace (workspaceType + workspaceId). Switching workspaces NEVER cancels, merges, or transfers an active subscription. Team staff/moderators occupy included seats and do not pay separately.',
      'Layer 2 — Free Open-Source FiveM Resources ($0 MIT): Built FXServer scripts in the Resource Collection require no Whop subscription, contain zero license locks, and remain usable independently.',
      'Layer 3 — Standalone Developer Tool Bundles ($100 USD every 6 months per 10-tool category bundle): Standalone developer software sold via Whop when configured. These bundles are NOT FiveM server resources and do NOT grant Cfx Asset Entitlements.',
      'All paid renewals can be canceled before the next billing cycle; access stays active until the end of the already-paid period. Refunds and disputes are verified server-side via Whop webhooks.',
    ],
    bodyAr: [
      'الطبقة 1 — اشتراكات المساحات الشهرية ($0 إلى $99/شهر): كل اشتراك مرتبط بمساحة محددة (workspaceType + workspaceId). تبديل المساحة لا يلغي ولا يدمج أي اشتراك قائم. أعضاء الطاقم والمشرفون يحصلون على مقاعد مشمولة بدون دفع إضافي.',
      'الطبقة 2 — موارد FiveM المجانية ($0 مفتوحة المصدر MIT): السكربتات المبنية في مجموعة الموارد لا تتطلب اشتراك Whop وتعمل بدون أقفال ترخيص.',
      'الطبقة 3 — حزم أدوات المطورين المستقلة ($100 USD كل 6 أشهر لكل حزمة تضم 10 أدوات): برامج مطورين مستقلة وليست موارد FiveM، ولا تمنح ترخيص Cfx Asset Entitlement.',
      'يمكن إلغاء التجديد التلقائي قبل الدورة القادمة مع بقاء الوصول حتى نهاية الفترة المدفوعة، وتُعالج الاستردادات والنزاعات من الخادم عبر Whop Webhooks.',
    ],
  },
  {
    id: 'cfx-compliance',
    titleEn: '3. Cfx.re / Rockstar & Tebex Compliance',
    titleAr: '3. الامتثال لسياسات Cfx.re و Rockstar و Tebex',
    bodyEn: [
      'SIDEQUEST NETWORK enforces strict compliance gates prohibiting unauthorized direct Whop sales or non-Tebex distribution of Cfx Asset Escrow-protected FiveM resources.',
      'Feature gates FIVEM_DIRECT_WHOP_PAYMENT_APPROVED and FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED default to FALSE and cannot be bypassed via browser requests.',
      'A Whop license key is never treated as a substitute for official Cfx Asset Entitlement.',
    ],
    bodyAr: [
      'تفرض SIDEQUEST NETWORK بوابات امتثال صارمة تمنع البيع المباشر غير المصرّح عبر Whop أو التوزيع خارج Tebex لأي موارد FiveM محمية بـ Cfx Asset Escrow.',
      'إعدادات الموافقة FIVEM_DIRECT_WHOP_PAYMENT_APPROVED و FIVEM_NON_TEBEX_ESCROW_DISTRIBUTION_APPROVED قيمتها الافتراضية FALSE ولا يمكن تجاوزها من المتصفح.',
      'لا يُعتبر مفتاح ترخيص Whop بديلاً عن Cfx Asset Entitlement الرسمي.',
    ],
  },
  {
    id: 'acceptable-use-fixloop',
    titleEn: '4. Acceptable Use, FIXLOOP & Moderation',
    titleAr: '4. الاستخدام المقبول ونزاهة FIXLOOP والإشراف',
    bodyEn: [
      'Do not submit fabricated crash logs, stolen/leaked scripts, malware, obfuscated remote loaders, harassment, or spam inside FIXLOOP, Social Hub, or Communities.',
      'Do not attempt to bypass authentication, CSRF guards, rate limits, workspace isolation, or Whop webhook verification.',
      'Violations may result in content removal, temporary suspension, or permanent account restriction recorded in platform moderation logs.',
    ],
    bodyAr: [
      'يُمنع رفع سجلات أخطاء مزيفة أو سكربتات مسروقة أو برمجيات خبيثة أو محمّلات كود عن بُعد مشفّرة أو محتوى تحرش أو سبام داخل FIXLOOP أو السوشال أو المجتمعات.',
      'يُمنع محاولة تجاوز المصادقة أو حماية CSRF أو حدود الطلبات أو عزل المساحات أو التحقق من Whop Webhooks.',
      'قد تؤدي المخالفات إلى إزالة المحتوى أو الإيقاف المؤقت أو الحظر الدائم الموثق في سجلات الإشراف.',
    ],
  },
];
