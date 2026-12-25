import type { Metadata } from 'next';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import { referralInvites } from '@/src/db/schema.ts';
import { eq } from 'drizzle-orm';
import { PublicSharePage } from '@/src/components/connect/PublicSharePage';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }): Promise<Metadata> {
  const { code } = await params;
  return { title: `Invite ${code} — SIDEQUEST NETWORK` };
}

export default async function PublicInvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  let invite: typeof referralInvites.$inferSelect | null = null;
  if (isDatabaseConfigured()) {
    try {
      const [row] = await db.select().from(referralInvites).where(eq(referralInvites.code, code.toUpperCase())).limit(1);
      invite = row && row.isActive ? row : null;
    } catch (err) {
      if (!classifyDatabaseSetupError(err)) throw err;
    }
  }
  return (
    <PublicSharePage
      kindLabel="Verified Invite"
      slug={`invite/${code.toUpperCase()}`}
      title={invite ? invite.label : `SIDEQUEST Invite: ${code.toUpperCase()}`}
      subtitle={
        invite
          ? 'You have been invited to join SIDEQUEST NETWORK. Rewards apply only after real verified actions (no fake engagement).'
          : 'This invite code is inactive or not found. You can still sign up directly on SIDEQUEST NETWORK.'
      }
      details={[
        { label: 'Code', value: code.toUpperCase() },
        { label: 'Type', value: invite?.inviteType || 'platform_invite' },
        { label: 'Status', value: invite ? 'Active' : 'Inactive / Not Found' },
      ]}
      ctaHref="/"
      ctaLabel="Accept & Open SIDEQUEST"
    />
  );
}
