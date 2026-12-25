import { classifyDatabaseSetupError, isDatabaseConfigured } from '@/src/db/index.ts';
import { resolveObsOverlayPayload, type LiveOverlayPayload } from '@/src/lib/obs-overlay-data.ts';
import ObsLiveOverlayClient from '@/src/components/ObsLiveOverlayClient';

export const dynamic = 'force-dynamic';

export default async function ObsTokenOverlayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ preset?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const presetQuery = sp?.preset || null;

  let initialData: LiveOverlayPayload | null = null;

  if (isDatabaseConfigured()) {
    try {
      const resolved = await resolveObsOverlayPayload(token, presetQuery);
      if (resolved.ok) {
        initialData = resolved;
      }
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }

  return (
    <ObsLiveOverlayClient
      token={token}
      presetQuery={presetQuery}
      initialData={initialData}
    />
  );
}
