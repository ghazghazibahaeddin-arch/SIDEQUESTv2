import Link from 'next/link';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { campaigns, campaignSubmissions } from '@/src/db/schema.ts';
import { desc, eq, sql } from 'drizzle-orm';
import { sanitizeHttpUrl } from '@/src/lib/url-safety.ts';
import { Trophy, ArrowLeft } from 'lucide-react';

export const dynamic = 'force-dynamic';

export default async function PublicCampaignPage({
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
      <main className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl border border-slate-800 bg-[#111827] p-6 text-center space-y-3">
          <h1 className="font-display text-lg font-bold">Campaign Not Found</h1>
          <Link href="/" className="text-xs text-blue-400 hover:underline">
            Return to SIDEQUEST NETWORK
          </Link>
        </div>
      </main>
    );
  }

  await db
    .update(campaigns)
    .set({ visitCount: sql`${campaigns.visitCount} + 1` })
    .where(eq(campaigns.id, campaign.id));

  const submissions = await db
    .select()
    .from(campaignSubmissions)
    .where(eq(campaignSubmissions.campaignId, campaign.id))
    .orderBy(desc(campaignSubmissions.score));
  const verified = submissions.filter((s) => s.status === 'verified');

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 p-6 sm:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>SIDEQUEST NETWORK</span>
        </Link>

        <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <p className="text-xs font-mono text-blue-400">
            CREATOR CAMPAIGN · {campaign.status.toUpperCase()} · {campaign.visitCount + 1} visits
          </p>
          <h1 className="font-display text-2xl font-bold text-white">{campaign.title}</h1>
          <p className="text-sm text-slate-300">{campaign.description}</p>
          {campaign.rules && <p className="text-xs text-slate-400">Rules: {campaign.rules}</p>}
          {(() => {
            const safeMediaUrl = sanitizeHttpUrl(campaign.featuredMedia?.url, 400);
            if (!campaign.featuredMedia || !safeMediaUrl) return null;
            return (
              <div className="rounded-lg border border-blue-500/30 bg-[#0B0F17] p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-mono uppercase text-blue-400">
                    Featured {campaign.featuredMedia.provider === 'youtube' ? 'YouTube Video' : `Twitch ${campaign.featuredMedia.mediaType}`}
                  </p>
                  <p className="text-sm font-medium text-white truncate">{campaign.featuredMedia.title}</p>
                </div>
                <a
                  href={safeMediaUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0"
                >
                  Watch on {campaign.featuredMedia.provider === 'youtube' ? 'YouTube' : 'Twitch'}
                </a>
              </div>
            );
          })()}
          <p className="text-xs font-mono text-slate-400">
            Ends: {new Date(campaign.endDate).toLocaleDateString()} · {submissions.length} submissions
          </p>
        </section>

        <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <h2 className="font-display text-base font-semibold flex items-center gap-2">
            <Trophy className="w-4 h-4 text-amber-400" />
            <span>Verified Standings ({verified.length})</span>
          </h2>
          {verified.length === 0 ? (
            <p className="text-xs text-slate-500">No verified entries yet.</p>
          ) : (
            <div className="divide-y divide-slate-800">
              {verified.map((entry, idx) => (
                <div key={entry.id} className="py-2.5 flex items-center justify-between text-xs font-mono">
                  <span className="text-white">#{idx + 1} {entry.participantName}</span>
                  <span className="text-emerald-400 tabular-nums">{entry.score} pts</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
