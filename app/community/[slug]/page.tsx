import type { Metadata } from 'next';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { communities } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} — Community · SIDEQUEST NETWORK` };
}

export default async function PublicCommunityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let comm: typeof communities.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    try {
      const [row] = await db.select().from(communities).where(eq(communities.slug, slug)).limit(1);
      comm = row && row.visibility === 'public' ? row : null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }
  return (
    <PublicSharePage
      kindLabel="Community"
      slug={`community/${slug}`}
      title={comm?.name || slug}
      subtitle={comm?.description || 'Public community hub connected on SIDEQUEST NETWORK.'}
      details={[
        { label: 'Language', value: comm?.language || 'English' },
        { label: 'Visibility', value: comm?.visibility || 'public' },
      ]}
      extraLinks={comm?.discordConfig?.inviteUrl ? [{ label: 'Join Discord Community', url: comm.discordConfig.inviteUrl }] : []}
    />
  );
}
