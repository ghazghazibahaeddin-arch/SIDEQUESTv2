import type { Metadata } from 'next';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { assetProjects } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  return { title: `${slug} — 3D Asset Project · SIDEQUEST NETWORK` };
}

export default async function PublicProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let proj: typeof assetProjects.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    try {
      const [row] = await db.select().from(assetProjects).where(eq(assetProjects.slug, slug)).limit(1);
      proj = row && row.visibility === 'public' ? row : null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }
  return (
    <PublicSharePage
      kindLabel="3D Project Showcase"
      slug={`project/${slug}`}
      title={proj?.name || slug}
      subtitle={proj?.description || 'Public 3D asset showcase from SIDEQUEST Blender 3D Asset Studio.'}
      details={[
        { label: 'Asset Type', value: proj?.assetType || '3D Asset' },
        { label: 'Version', value: proj?.currentVersion || 'Draft' },
        { label: 'License', value: proj?.license || 'Not specified' },
        { label: 'Software', value: proj?.softwareUsed || 'Blender 4.2+' },
      ]}
    />
  );
}
