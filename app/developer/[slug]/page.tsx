import type { Metadata } from 'next';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { users } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `@${slug} — Developer · SIDEQUEST NETWORK` };
}

export default async function PublicDeveloperPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let dev: typeof users.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    try {
      const [row] = await db.select().from(users).where(eq(users.handle, slug)).limit(1);
      dev = row && row.playerPassPublic ? row : null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }
  return (
    <PublicSharePage
      kindLabel="Developer Profile"
      slug={`developer/${slug}`}
      title={dev?.displayName || `@${slug}`}
      subtitle={dev?.bio || 'Public FiveM developer profile on SIDEQUEST NETWORK.'}
      details={[
        { label: 'Handle', value: `@${dev?.handle || slug}` },
        { label: 'Frameworks', value: dev?.frameworks?.join(', ') || 'Standalone' },
      ]}
      ctaHref="/developer-products"
      ctaLabel="View Developer Tool Bundles"
    />
  );
}
