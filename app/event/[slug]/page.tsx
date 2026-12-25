import type { Metadata } from 'next';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `Event: ${slug} — SIDEQUEST NETWORK` };
}

export default async function PublicEventPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicSharePage
      kindLabel="Community Event"
      slug={`event/${slug}`}
      title={`Event: ${slug}`}
      subtitle="Community event share card on SIDEQUEST NETWORK. Join the workspace to RSVP and receive Discord reminders."
      details={[
        { label: 'Event Slug', value: slug },
        { label: 'Platform', value: 'SIDEQUEST NETWORK' },
      ]}
      ctaHref="/integrations"
      ctaLabel="Connect Discord Reminders"
    />
  );
}
