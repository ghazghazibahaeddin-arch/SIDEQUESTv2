import type { NextRequest } from 'next/server';
import { db } from '../db/index.ts';
import { blenderSessions, users } from '../db/schema.ts';
import { verifyBearerUser, type DbUser } from './auth.ts';
import { hashToken } from './crypto-vault.ts';
import { and, eq } from 'drizzle-orm';

export async function authenticateBlenderOrWebUser(
  req: NextRequest,
  options?: { requiredScope?: string }
): Promise<{
  user: DbUser;
  authMode: 'blender_session' | 'web_session';
  sessionId?: number;
  scopes?: string[];
} | null> {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer sq_bld_')) {
    const rawToken = auth.slice('Bearer '.length).trim();
    const tokenHash = hashToken(rawToken);
    const [session] = await db
      .select()
      .from(blenderSessions)
      .where(and(eq(blenderSessions.accessTokenHash, tokenHash), eq(blenderSessions.status, 'active')))
      .limit(1);

    if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
      return null;
    }

    const grantedScopes = Array.isArray((session as unknown as { scopes?: unknown }).scopes)
      ? ((session as unknown as { scopes: string[] }).scopes.map(String))
      : typeof (session as unknown as { scope?: unknown }).scope === 'string'
        ? String((session as unknown as { scope: string }).scope).split(/\s+/).filter(Boolean)
        : [];
    if (options?.requiredScope && grantedScopes.length > 0 && !grantedScopes.includes(options.requiredScope) && !grantedScopes.includes('*')) {
      return null;
    }
    if (options?.requiredScope && grantedScopes.length === 0) {
      return null;
    }

    const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
    if (!user || user.accountStatus !== 'active') return null;

    await db
      .update(blenderSessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(blenderSessions.id, session.id));

    return { user, authMode: 'blender_session', sessionId: session.id, scopes: grantedScopes };
  }

  const webUser = await verifyBearerUser(req);
  if (!webUser) return null;
  return { user: webUser, authMode: 'web_session', scopes: ['*'] };
}
