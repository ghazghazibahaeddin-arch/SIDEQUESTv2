import { db } from '../../db/index.ts';
import { auditLogs } from '../../db/schema.ts';
import { SecurityError } from './errors.ts';
import { redactSensitiveFields } from './secret-access.ts';

/**
 * Durable security audit log writer that NEVER swallows DB errors.
 * Use for financial state changes, policy consents, session revocations,
 * and privilege mutations where a missing audit record must abort success.
 */
export async function writeDurableAuditLog(params: {
  actorUserId?: number | null;
  organizationId?: number | null;
  action: string;
  targetType: string;
  targetId: string;
  requestId?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const safeMeta = redactSensitiveFields({
    ...(params.metadata || {}),
    ...(params.requestId ? { requestId: params.requestId } : {}),
  }) as Record<string, unknown>;

  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      organizationId: params.organizationId ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      metadata: safeMeta,
    });
  } catch {
    throw new SecurityError(
      'AUDIT_PERSIST_FAILED',
      'Unable to persist required security audit record.',
      503,
      params.requestId
    );
  }
}
