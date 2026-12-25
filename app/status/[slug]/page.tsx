import Link from 'next/link';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { servers, issues } from '@/src/db/schema.ts';
import { desc, eq } from 'drizzle-orm';
import { CheckCircle2, AlertTriangle, ArrowLeft, ExternalLink } from 'lucide-react';
import { sanitizeHttpUrl } from '@/src/lib/validation.ts';

export const dynamic = 'force-dynamic';

export default async function PublicServerStatusPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let server: typeof servers.$inferSelect | undefined;
  if (isDatabaseConfigured()) {
    try {
      const [found] = await db.select().from(servers).where(eq(servers.slug, slug)).limit(1);
      server = found;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }

  if (!server || !server.publicStatusEnabled) {
    return (
      <main className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl border border-slate-800 bg-[#111827] p-6 text-center space-y-3">
          <h1 className="font-display text-lg font-bold">Server Status Unavailable</h1>
          <p className="text-xs text-slate-400">
            This server status page either does not exist or has been set to private by its owner.
          </p>
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to SIDEQUEST NETWORK</span>
          </Link>
        </div>
      </main>
    );
  }

  const serverIssues = await db
    .select()
    .from(issues)
    .where(eq(issues.serverId, server.id))
    .orderBy(desc(issues.createdAt));
  const publicIssues = serverIssues.filter((i) => i.isPublic);
  const openPublic = publicIssues.filter((i) => !['Resolved', "Won't Fix", 'Duplicate'].includes(i.status));
  const resolvedPublic = publicIssues.filter((i) => ['Resolved', 'Fix Released'].includes(i.status));

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 p-6 sm:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>SIDEQUEST NETWORK</span>
          </Link>
          <div className="flex items-center gap-3 text-xs">
            {sanitizeHttpUrl(server.discordUrl) && (
              <a href={sanitizeHttpUrl(server.discordUrl)!} target="_blank" rel="noreferrer" className="text-slate-300 hover:text-white inline-flex items-center gap-1">
                <span>Discord</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {sanitizeHttpUrl(server.websiteUrl) && (
              <a href={sanitizeHttpUrl(server.websiteUrl)!} target="_blank" rel="noreferrer" className="text-slate-300 hover:text-white inline-flex items-center gap-1">
                <span>Website</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>

        <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">{server.name}</h1>
              <p className="text-xs font-mono text-slate-400 mt-1">
                {server.framework} · {server.region} · {server.language} · Report command: {server.reportCommand}
              </p>
            </div>
            <Link
              href={`/?tab=fixloop&report=1&server=${server.id}`}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium text-center shrink-0"
            >
              Report Problem via FIXLOOP
            </Link>
          </div>
          {server.description && <p className="text-sm text-slate-300">{server.description}</p>}

          <div className="flex items-center gap-2 pt-2 text-sm font-medium">
            {server.availability === 'operational' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-500" />
            )}
            <span className="capitalize">Status: {server.availability}</span>
          </div>

          {server.maintenanceNote && (
            <div className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-300">
              Maintenance / Notice: {server.maintenanceNote}
            </div>
          )}

          {server.publicDiagnosticsOptIn && (
            <div className="grid grid-cols-3 gap-4 pt-4 border-t border-slate-800 text-xs font-mono tabular-nums">
              <div>
                <span className="text-slate-400 block">Uptime</span>
                <span className="text-white">{server.uptimePercent}%</span>
              </div>
              <div>
                <span className="text-slate-400 block">Network Latency</span>
                <span className="text-white">{server.networkLatencyMs} ms</span>
              </div>
              <div>
                <span className="text-slate-400 block">Artifact</span>
                <span className="text-white">{server.artifactVersion}</span>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <h2 className="font-display text-base font-semibold text-white">
            Public Incidents ({openPublic.length} open · {resolvedPublic.length} resolved)
          </h2>
          {publicIssues.length === 0 ? (
            <p className="text-xs text-slate-500">No public incidents reported.</p>
          ) : (
            <div className="space-y-2">
              {publicIssues.map((i) => (
                <div key={i.id} className="p-3 rounded-lg border border-slate-800 bg-[#0B0F17] flex items-center justify-between text-xs">
                  <span>
                    <strong className="font-mono text-blue-400">{i.referenceCode}</strong> — {i.title}
                  </span>
                  <span className="font-mono text-slate-400 shrink-0">{i.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
