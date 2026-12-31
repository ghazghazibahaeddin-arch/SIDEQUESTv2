import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { creatorLinkInBio } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} — Creator · SIDEQUEST NETWORK`, openGraph: { title: `${slug} Link-in-Bio`, type: 'profile' } };
}

export default async function PublicCreatorPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let bio: typeof creatorLinkInBio.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    let dbAvailable = true;
    try {
      const [row] = await db.select().from(creatorLinkInBio).where(eq(creatorLinkInBio.slug, slug)).limit(1);
      bio = row && row.isPublic ? row : null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
      dbAvailable = false;
    }
    if (dbAvailable && !bio) {
      notFound();
    }
  }
  return (
    <PublicSharePage
      kindLabel="Creator Link-in-Bio"
      slug={`creator/${slug}`}
      title={bio?.displayTitle || slug}
      subtitle={bio?.subtitle || 'Public creator profile & allowlisted links on SIDEQUEST NETWORK.'}
      details={[
        { label: 'Theme', value: bio?.themeMode || 'dark' },
        { label: 'Links', value: String(bio?.linksJson?.length || 0) },
      ]}
      extraLinks={(bio?.linksJson || []).map((l) => ({ label: l.label, url: l.url }))}
    />
  );
}
