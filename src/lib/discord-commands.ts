export interface DiscordSlashCommandDef {
  name: string;
  subcommand: string;
  descriptionEn: string;
  descriptionAr: string;
  ephemeral: boolean;
  requiresManager: boolean;
}

export const SIDEQUEST_DISCORD_COMMANDS: DiscordSlashCommandDef[] = [
  {
    name: 'sq',
    subcommand: 'status',
    descriptionEn: 'Check linked FiveM server & bridge heartbeat status (never exposes secrets).',
    descriptionAr: 'فحص حالة سيرفر FiveM المربوط ونبضة الجسر (دون كشف أي أسرار).',
    ephemeral: false,
    requiresManager: false,
  },
  {
    name: 'sq',
    subcommand: 'report',
    descriptionEn: 'Submit a structured player bug report directly to FIXLOOP triage.',
    descriptionAr: 'إرسال بلاغ خطأ منظم مباشرة إلى طابور FIXLOOP.',
    ephemeral: true,
    requiresManager: false,
  },
  {
    name: 'sq',
    subcommand: 'issue',
    descriptionEn: 'Look up a public FIXLOOP issue by reference code (e.g. SQ-1024).',
    descriptionAr: 'الاستعلام عن بلاغ FIXLOOP عام برقم المرجع (مثل SQ-1024).',
    ephemeral: true,
    requiresManager: false,
  },
  {
    name: 'sq',
    subcommand: 'fixloop',
    descriptionEn: 'Summarize open incidents & published sanitized resolution pages.',
    descriptionAr: 'ملخص الحوادث المفتوحة وصفحات الحلول المنشورة والمُنقّاة.',
    ephemeral: false,
    requiresManager: false,
  },
  {
    name: 'sq',
    subcommand: 'event',
    descriptionEn: 'Post upcoming community event details & safe RSVP Smart Link.',
    descriptionAr: 'عرض تفاصيل فعالية المجتمع القادمة ورابط RSVP الآمن.',
    ephemeral: false,
    requiresManager: true,
  },
  {
    name: 'sq',
    subcommand: 'creator',
    descriptionEn: 'Show linked creator profile & live Twitch status (only when verified live).',
    descriptionAr: 'عرض ملف صانع المحتوى وحالة Twitch الحية عند التحقق.',
    ephemeral: false,
    requiresManager: false,
  },
  {
    name: 'sq',
    subcommand: 'link',
    descriptionEn: 'Generate or share an allowlisted SIDEQUEST Smart Link for the guild.',
    descriptionAr: 'إنشاء أو مشاركة رابط ذكي آمن من SIDEQUEST داخل السيرفر.',
    ephemeral: true,
    requiresManager: true,
  },
  {
    name: 'sq',
    subcommand: 'connect',
    descriptionEn: 'Open onboarding checklist to connect Discord community with SIDEQUEST.',
    descriptionAr: 'فتح قائمة ربط مجتمع Discord بمنصة SIDEQUEST.',
    ephemeral: true,
    requiresManager: true,
  },
  {
    name: 'sq',
    subcommand: 'board',
    descriptionEn: 'Post the verified community and FiveM status board.',
    descriptionAr: 'نشر لوحة حالة المجتمع وسيرفر FiveM الموثقة.',
    ephemeral: false,
    requiresManager: true,
  },
];

export const DISCORD_CHANNEL_PURPOSES = [
  { key: 'announcements', labelEn: 'Announcements', labelAr: 'الإعلانات' },
  { key: 'support', labelEn: 'Support & Tickets', labelAr: 'الدعم والتذاكر' },
  { key: 'fixloop', labelEn: 'FIXLOOP Alerts', labelAr: 'تنبيهات FIXLOOP' },
  { key: 'dev_updates', labelEn: 'Developer Updates', labelAr: 'تحديثات المطورين' },
  { key: 'live', labelEn: 'Live Streams', labelAr: 'البثوث المباشرة' },
  { key: 'events', labelEn: 'Community Events', labelAr: 'فعاليات المجتمع' },
  { key: 'moderation', labelEn: 'Moderation Audit', labelAr: 'سجل الإشراف' },
] as const;

export const DISCORD_BOT_PERMISSION_DISCLOSURE = [
  { bit: 'VIEW_CHANNEL (0x400)', en: 'Read selected text channels', ar: 'قراءة القنوات النصية المختارة' },
  { bit: 'SEND_MESSAGES (0x800)', en: 'Post announcements & status replies', ar: 'نشر الإعلانات وردود الحالة' },
  { bit: 'EMBED_LINKS (0x4000)', en: 'Format rich FIXLOOP & event cards', ar: 'تنسيق بطاقات FIXLOOP والفعاليات' },
];

export function evaluateSlashCommandAuthorization(params: {
  subcommand: string;
  isGuildManager: boolean;
}): { allowed: boolean; ephemeral: boolean; reason?: string } {
  const def = SIDEQUEST_DISCORD_COMMANDS.find((c) => c.subcommand === params.subcommand);
  if (!def) {
    return { allowed: false, ephemeral: true, reason: `Unknown /sq subcommand "${params.subcommand}".` };
  }
  if (def.requiresManager && !params.isGuildManager) {
    return {
      allowed: false,
      ephemeral: true,
      reason: `Unauthorized: /sq ${def.subcommand} requires Discord Owner, Administrator, or Manage Server permission.`,
    };
  }
  return { allowed: true, ephemeral: def.ephemeral };
}
