import { FixloopTrackerClient } from '@/src/components/FixloopTrackerClient';
import { SidequestApp } from '@/src/components/SidequestApp';

export const dynamic = 'force-dynamic';

export default async function FixloopTrackingPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; ref?: string }>;
}) {
  const sp = await searchParams;
  if (sp.token || sp.ref) {
    return <FixloopTrackerClient initialToken={sp.token} initialRef={sp.ref} />;
  }
  return <SidequestApp initialNav="fixloop" />;
}

