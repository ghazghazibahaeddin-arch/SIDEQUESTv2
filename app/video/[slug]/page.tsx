import type { Metadata } from 'next';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `Video: ${slug} — SIDEQUEST NETWORK` };
}

export default async function PublicVideoPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return (
    <PublicSharePage
      kindLabel="Video Showcase"
      slug={`video/${slug}`}
      title={`Video: ${slug}`}
      subtitle="Public video showcase page. SIDEQUEST never scrapes captions or incentivizes fake views, likes, or subscriptions."
      details={[
        { label: 'Reference', value: slug },
        { label: 'Engagement Policy', value: 'Organic only (zero fake rewards)' },
      ]}
      ctaHref="/growth"
      ctaLabel="Open Growth Engine"
    />
  );
}
