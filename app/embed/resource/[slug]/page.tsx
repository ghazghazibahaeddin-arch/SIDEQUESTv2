import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { resources, compatibilityTests } from '@/src/db/schema.ts';
import { desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export default async function EmbedResourceWidgetPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let resource: typeof resources.$inferSelect | undefined;
  if (isDatabaseConfigured()) {
    try {
      const [found] = await db.select().from(resources).where(eq(resources.slug, slug)).limit(1);
      resource = found;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }

  if (!resource) {
    return (
      <main className="p-4 bg-[#0B0F17] text-xs font-mono text-slate-400">
        Resource profile not found.
      </main>
    );
  }

  const tests = await db
    .select()
    .from(compatibilityTests)
    .where(eq(compatibilityTests.resourceId, resource.id))
    .orderBy(desc(compatibilityTests.testedAt))
    .limit(3);

  const latest = tests[0];

  return (
    <main className="p-3 bg-[#0B0F17] text-slate-100">
      <div className="rounded-lg border border-slate-800 bg-[#111827] p-3.5 space-y-1.5 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono font-bold text-white">{resource.name}</span>
          <span className="font-mono text-blue-400">v{resource.currentVersion} · {resource.releaseChannel}</span>
        </div>
        <p className="text-slate-400">
          Frameworks: {resource.frameworkCompatibility.join(' / ')} · Artifact {resource.artifactCompatibility}
        </p>
        <p className="font-mono text-[11px] text-emerald-400">
          {latest
            ? `Compatibility Lab: ${latest.status} (${latest.framework} ${latest.frameworkVersion} · Artifact ${latest.fivemArtifact} · ${new Date(latest.testedAt).toLocaleDateString()})`
            : 'Compatibility Lab: Not Tested yet'}
        </p>
      </div>
    </main>
  );
}
