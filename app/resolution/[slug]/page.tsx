import type { Metadata } from 'next';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { fixloopPublicResolutions } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `FIXLOOP Resolution: ${slug} — SIDEQUEST NETWORK` };
}

export default async function PublicResolutionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let res: typeof fixloopPublicResolutions.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    try {
      const [row] = await db.select().from(fixloopPublicResolutions).where(eq(fixloopPublicResolutions.slug, slug)).limit(1);
      res = row && row.isPublic ? row : null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }
  return (
    <PublicSharePage
      kindLabel="FIXLOOP Resolution"
      slug={`resolution/${slug}`}
      title={res?.title || `Resolution ${slug}`}
      subtitle={res?.summary || 'Public sanitized FIXLOOP resolution summary. Secrets, IPs, emails, and webhooks are automatically stripped.'}
      details={[
        { label: 'Framework', value: res?.framework || 'Standalone' },
        { label: 'Resource', value: res?.resourceName || 'N/A' },
        { label: 'Verification', value: res?.verificationStatus || 'NOT TESTED' },
        { label: 'Steps', value: res?.resolutionSteps || 'No steps published yet.' },
      ]}
      ctaHref="/growth"
      ctaLabel="Publish a Resolution"
    />
  );
}
