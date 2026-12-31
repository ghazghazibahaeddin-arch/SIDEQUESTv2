export type DistributionPlatform =
  | 'sidequest_feed'
  | 'discord_webhook'
  | 'discord_bot'
  | 'twitch_live'
  | 'youtube_checklist'
  | 'smart_link';

export type DeliveryStatus =
  | 'Published'
  | 'Failed'
  | 'Permission Missing'
  | 'Needs User Action'
  | 'Not Supported';

export interface DistributionDeliveryResult {
  platform: DistributionPlatform;
  status: DeliveryStatus;
  message: string;
  externalUrl?: string | null;
  externalId?: string | null;
}

export function aggregateDistributionStatus(
  deliveries: DistributionDeliveryResult[]
): 'published' | 'partial' | 'action_required' | 'failed' {
  if (deliveries.length === 0) return 'failed';
  const okCount = deliveries.filter((d) => d.status === 'Published').length;
  const failCount = deliveries.filter((d) => d.status === 'Failed').length;
  if (okCount === deliveries.length) return 'published';
  if (okCount === 0 && failCount === 0) return 'action_required';
  if (okCount === 0) return 'failed';
  return 'partial';
}

export const DISTRIBUTION_PLATFORM_META: Record<
  DistributionPlatform,
  { labelEn: string; labelAr: string; capabilityNoteEn: string; capabilityNoteAr: string }
> = {
  sidequest_feed: {
    labelEn: 'SIDEQUEST Social Feed',
    labelAr: 'تغذية SIDEQUEST الاجتماعية',
    capabilityNoteEn: 'Publishes natively to the community feed.',
    capabilityNoteAr: 'نشر مباشر داخل تغذية المجتمع.',
  },
  discord_webhook: {
    labelEn: 'Discord Webhook (Push-Only)',
    labelAr: 'ويب هوك Discord (إرسال فقط)',
    capabilityNoteEn: 'Sends formatted embed to your configured webhook URL.',
    capabilityNoteAr: 'يرسل بطاقة منسقة إلى رابط الويب هوك المربوط.',
  },
  discord_bot: {
    labelEn: 'Discord Bot Channel',
    labelAr: 'قناة بوت Discord',
    capabilityNoteEn: 'Requires Bot consent, token, and mapped channel.',
    capabilityNoteAr: 'يتطلب موافقة البوت والتوكن وتحديد القناة.',
  },
  twitch_live: {
    labelEn: 'Twitch Go-Live Announcement',
    labelAr: 'إعلان بث Twitch المباشر',
    capabilityNoteEn: 'Sends Twitch channel link via connected Webhook/Feed; does not alter Twitch stream state.',
    capabilityNoteAr: 'يرسل رابط قناة Twitch عبر الويب هوك/التغذية ولا يغيّر حالة البث.',
  },
  youtube_checklist: {
    labelEn: 'YouTube Studio Workflow Handoff',
    labelAr: 'قائمة عمل YouTube Studio',
    capabilityNoteEn: 'Direct YouTube upload API is not enabled (least-privilege readonly). Produces copy-ready title/description checklist.',
    capabilityNoteAr: 'رفع الفيديو المباشر غير مفعّل (صلاحية قراءة فقط). ينتج نصاً جاهزاً للنسخ إلى YouTube Studio.',
  },
  smart_link: {
    labelEn: 'Smart Link Studio Slug',
    labelAr: 'رابط ذكي قصير (Smart Link)',
    capabilityNoteEn: 'Creates an allowlisted short redirect link with QR support.',
    capabilityNoteAr: 'ينشئ رابطاً قصيراً آمناً مع رمز QR.',
  },
};
