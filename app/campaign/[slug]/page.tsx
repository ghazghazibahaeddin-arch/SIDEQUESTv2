import type { Metadata } from 'next';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `Campaign: ${slug} — SIDEQUEST NETWORK` };
}

export default async function PublicCampaignAliasPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicSharePage
      kindLabel="Campaign"
      slug={`campaign/${slug}`}
      title={`Campaign: ${slug}`}
      subtitle="Open the full interactive campaign page for participation rules, milestones, and verified submissions."
      details={[{ label: 'Slug', value: slug }]}
      ctaHref={`/campaigns/${slug}`}
      ctaLabel="Open Full Campaign"
    />
  );
}
