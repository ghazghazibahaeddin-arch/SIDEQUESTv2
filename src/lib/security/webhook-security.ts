import crypto from 'node:crypto';

const REPLAY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_MEM_DELIVERIES = 5000;

const gStore = globalThis as typeof globalThis & {
  __sqWebhookDeliveries?: Map<string, number>;
};
const memDeliveries = (gStore.__sqWebhookDeliveries ??= new Map());

function hashDeliveryKey(provider: string, deliveryId: string): string {
  return crypto
    .createHash('sha256')
    .update(`${provider.trim().toLowerCase()}:${deliveryId.trim()}`, 'utf8')
    .digest('hex');
}

function claimInMemory(key: string): boolean {
  const now = Date.now();
  for (const [k, exp] of memDeliveries.entries()) {
    if (exp <= now) memDeliveries.delete(k);
  }
  while (memDeliveries.size >= MAX_MEM_DELIVERIES) {
    const oldest = memDeliveries.keys().next().value;
    if (!oldest) break;
    memDeliveries.delete(oldest);
  }
  if (memDeliveries.has(key)) return false;
  memDeliveries.set(key, now + REPLAY_TTL_MS);
  return true;
}

/**
 * Atomic single-use webhook delivery deduplication backed by `public.webhook_deliveries`
 * (migration 0022_security_hardening.sql). Falls back to bounded in-memory ONLY on 42P01
 * or unconfigured DB during local unit tests; fails closed on unexpected DB errors.
 */
export async function claimWebhookDeliveryOnce(
  provider: string,
  deliveryId: string | null | undefined,
  eventType?: string | null
): Promise<{ claimed: boolean; duplicate: boolean; backend: 'db' | 'memory_fallback' | 'error' }> {
  const cleanId = String(deliveryId || '').trim();
  if (!cleanId) {
    return { claimed: true, duplicate: false, backend: 'memory_fallback' };
  }
  const key = hashDeliveryKey(provider, cleanId);
  try {
    const [{ sql }, { db, isDatabaseConfigured }] = await Promise.all([
      import('drizzle-orm'),
      import('../../db/index.ts'),
    ]);
    if (!isDatabaseConfigured()) {
      const ok = claimInMemory(key);
      return { claimed: ok, duplicate: !ok, backend: 'memory_fallback' };
    }
    const expiresAt = new Date(Date.now() + REPLAY_TTL_MS);
    const res = await db.execute(sql`
      INSERT INTO public.webhook_deliveries (delivery_hash, provider, event_type, expires_at)
      VALUES (${key}, ${provider.slice(0, 40)}, ${(eventType || 'unknown').slice(0, 80)}, ${expiresAt})
      ON CONFLICT (delivery_hash) DO NOTHING
      RETURNING delivery_hash
    `);
    void db.execute(sql`DELETE FROM public.webhook_deliveries WHERE expires_at < NOW()`).catch(() => {});
    const inserted = Boolean(res.rows?.[0]);
    return { claimed: inserted, duplicate: !inserted, backend: 'db' };
  } catch (err) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } } | null)?.code ||
      (err as { cause?: { code?: string } } | null)?.cause?.code ||
      '';
    if (pgCode === '42P01') {
      const ok = claimInMemory(key);
      return { claimed: ok, duplicate: !ok, backend: 'memory_fallback' };
    }
    console.error('[SIDEQUEST] Webhook delivery dedup failed closed:', pgCode || 'unknown_error');
    return { claimed: false, duplicate: false, backend: 'error' };
  }
}
