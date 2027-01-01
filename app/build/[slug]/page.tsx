import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  assetProjects,
  blenderAssetVersions,
  creatorBuildStories,
  users,
} from '@/src/db/schema.ts';
import { canPublishBuildStory, toYouTubeTimestamp } from '@/src/lib/build-story.ts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Build Story — SIDEQUEST',
};

export default async function BuildStoryPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  if (!isDatabaseConfigured()) notFound();
  const { slug } = await params;

  const [story] = await db
    .select()
    .from(creatorBuildStories)
    .where(eq(creatorBuildStories.slug, slug))
    .limit(1);

  if (!story || story.status !== 'published' || story.revokedAt || story.unpublishedAt) notFound();

  const [project] = await db
    .select()
    .from(assetProjects)
    .where(eq(assetProjects.id, story.assetProjectId))
    .limit(1);
  const [version] = await db
    .select()
    .from(blenderAssetVersions)
    .where(eq(blenderAssetVersions.id, story.assetVersionId))
    .limit(1);

  if (!project || !version) notFound();

  const isPublicApproved = canPublishBuildStory(project, version);
  // Strictly hide the entire Build Story page and metadata if project/version is unpublished or unapproved (Item 30).
  if (!isPublicApproved) notFound();
  const [owner] = await db
    .select({ displayName: users.displayName, handle: users.handle, playerPassSlug: users.playerPassSlug })
    .from(users)
    .where(eq(users.id, story.ownerUserId))
    .limit(1);

  const localQaPassed = Boolean(
    version.qaSummary && typeof version.qaSummary === 'object' && (version.qaSummary as Record<string, unknown>).passed
  );
  const sizeMb = version.fileSizeBytes > 0 ? (version.fileSizeBytes / (1024 * 1024)).toFixed(2) : null;

  return (
    <main className="min-h-screen bg-[#0B0F17] text-slate-100 py-10 px-4">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono uppercase text-blue-400">Build Story · {project.assetType}</span>
            <span className="font-mono text-slate-400">v{version.version}</span>
          </div>
          <h1 className="text-2xl font-bold text-white">{story.title}</h1>
          {owner && (
            <p className="text-xs text-slate-400">
              Creator:{' '}
              <Link href={`/pass/${owner.playerPassSlug}`} className="text-blue-400 hover:underline">
                {owner.displayName} (@{owner.handle})
              </Link>
            </p>
          )}
          {story.summary && <p className="text-sm text-slate-300 whitespace-pre-wrap">{story.summary}</p>}
        </div>

        {story.youtubeVideoId && (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">Linked YouTube Video</span>
              <span className="font-mono text-[11px] text-amber-300">
                {story.youtubeVideoVerified
                  ? 'Verified channel upload'
                  : 'YouTube link supplied by creator (ownership not OAuth-verified)'}
              </span>
            </div>
            <a
              href={`https://www.youtube.com/watch?v=${encodeURIComponent(story.youtubeVideoId)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium"
            >
              Watch Video on YouTube
            </a>
          </div>
        )}

        <div className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-white">Published Release Metadata (from database)</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
              <span className="text-slate-500 block">License</span>
              <span className="font-semibold text-slate-200">{project.license}</span>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
              <span className="text-slate-500 block">File / Size</span>
              <span className="font-mono text-slate-200">
                {version.fileName} {sizeMb ? `(${sizeMb} MB)` : ''}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
              <span className="text-slate-500 block">Blender / Poly Count</span>
              <span className="font-mono text-slate-200">
                Blender {project.compatibility?.blenderMinVersion || '4.2'}+ ·{' '}
                {project.polyCount > 0 ? `${project.polyCount.toLocaleString()} tris` : 'Not specified'}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-[#0B0F17] border border-slate-800">
              <span className="text-slate-500 block">QA &amp; Review Status</span>
              <span className="block font-mono text-slate-300">
                Local Blender QA: {localQaPassed ? 'Reported Passed (local bpy)' : 'Not reported'}
              </span>
              <span className="block font-mono text-emerald-400">
                Platform Review: {isPublicApproved ? 'Approved & Published' : 'Unpublished / Unavailable'}
              </span>
            </div>
          </div>

          {project.compatibility?.fivemFrameworks?.length > 0 && (
            <p className="text-slate-400">
              Frameworks: <span className="text-slate-200">{project.compatibility.fivemFrameworks.join(' · ')}</span>
            </p>
          )}
          {version.releaseNotes && (
            <div className="pt-2 border-t border-slate-800">
              <p className="font-semibold text-slate-200 mb-1">Release Notes</p>
              <p className="text-slate-300 whitespace-pre-wrap">{version.releaseNotes}</p>
            </div>
          )}

          {isPublicApproved ? (
            <div className="pt-2">
              <a
                href={`/api/integrations/blender/assets/${project.id}/versions/${version.id}/download`}
                className="inline-flex px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                View / Download Approved Release
              </a>
            </div>
          ) : (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-200">
              Download unavailable — this asset version is no longer public and approved.
            </div>
          )}
        </div>

        {Array.isArray(story.chapters) && story.chapters.length > 0 && (
          <div className="rounded-xl border border-slate-800 bg-[#111827] p-5 space-y-2 text-xs">
            <h2 className="text-sm font-semibold text-white">Creator-Suggested Chapters</h2>
            <p className="text-slate-500">Generated from creator-supplied timestamps or subtitle file (not AI or YouTube-verified).</p>
            <ul className="space-y-1 font-mono">
              {story.chapters.map((c, idx) => (
                <li key={idx} className="flex gap-3">
                  <span className="text-blue-400">{toYouTubeTimestamp(c.startSeconds)}</span>
                  <span className="text-slate-200">{c.title}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </main>
  );
}
