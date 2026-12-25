import type { Metadata } from 'next';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { servers } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} — FiveM Server · SIDEQUEST NETWORK`, openGraph: { title: `${slug} on SIDEQUEST NETWORK`, type: 'website' } };
}

export default async function PublicServerPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let srv: typeof servers.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    try {
      const [row] = await db.select().from(servers).where(eq(servers.slug, slug)).limit(1);
      srv = row || null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }
  return (
    <PublicSharePage
      kindLabel="FiveM Server"
      slug={`server/${slug}`}
      title={srv ? srv.name : `Server: ${slug}`}
      subtitle={srv?.description || 'Public FiveM server profile on SIDEQUEST NETWORK. Connect to report bugs cleanly via FIXLOOP.'}
      details={[
        { label: 'Framework', value: srv?.framework || 'Not listed' },
        { label: 'Region', value: srv?.region || 'Global' },
        { label: 'Status', value: srv?.availability || 'Unverified' },
        { label: 'Report Command', value: srv?.reportCommand || '/sqreport' },
      ]}
      ctaHref={`/status/${slug}`}
      ctaLabel="View Public Status"
      extraLinks={srv?.discordUrl ? [{ label: 'Join Discord', url: srv.discordUrl }] : []}
    />
  );
}
