import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { campaigns, campaignSubmissions } from '@/src/db/schema.ts';
import { desc, eq } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export default async function ObsCampaignOverlayPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  let campaign: typeof campaigns.$inferSelect | undefined;
  if (isDatabaseConfigured()) {
    try {
      const [found] = await db.select().from(campaigns).where(eq(campaigns.slug, slug)).limit(1);
      campaign = found;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }

  if (!campaign) {
    return (
      <main className="min-h-screen bg-transparent p-4 text-xs font-mono text-slate-400">
        Overlay campaign not found.
      </main>
    );
  }

  const submissions = await db
    .select()
    .from(campaignSubmissions)
    .where(eq(campaignSubmissions.campaignId, campaign.id))
    .orderBy(desc(campaignSubmissions.score));
  const verified = submissions.filter((s) => s.status === 'verified').slice(0, 6);

  return (
    <main className="min-h-screen bg-transparent p-4">
      <div className="max-w-sm rounded-xl bg-[#0B0F17]/90 border border-blue-500/40 p-4 text-white space-y-2.5">
        <div className="flex items-center justify-between text-[11px] font-mono text-blue-400">
          <span>SIDEQUEST LIVE OVERLAY</span>
          <span>{verified.length} VERIFIED</span>
        </div>
        <h1 className="font-display text-sm font-bold leading-snug">{campaign.title}</h1>
        <div className="space-y-1.5 pt-2 border-t border-slate-800">
          {verified.length === 0 ? (
            <p className="text-xs text-slate-400">Awaiting verified submissions...</p>
          ) : (
            verified.map((entry, idx) => (
              <div key={entry.id} className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span>#{idx + 1} {entry.participantName}</span>
                <span className="text-emerald-400">{entry.score} pts</span>
              </div>
            ))
          )}
        </div>
      </div>
    </main>
  );
}
