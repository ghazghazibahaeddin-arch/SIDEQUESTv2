import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { verifyBearerUser } from '../auth.ts';
import { SecurityError } from './errors.ts';
import { toSecurityActor, type SecurityActor } from './types.ts';

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

export function resolveRequestId(req?: Pick<Request, 'headers'> | null): string {
  const incoming = req?.headers.get('x-request-id')?.trim() || '';
  if (incoming && REQUEST_ID_RE.test(incoming)) {
    return incoming;
  }
  return `sq_${crypto.randomBytes(8).toString('hex')}`;
}

export async function requireAuthenticatedActor(req: NextRequest): Promise<{
  user: NonNullable<Awaited<ReturnType<typeof verifyBearerUser>>>;
  actor: SecurityActor;
  requestId: string;
}> {
  const requestId = resolveRequestId(req);
  const user = await verifyBearerUser(req);
  if (!user) {
    throw new SecurityError('UNAUTHENTICATED', 'Authentication required.', 401, requestId);
  }
  return { user, actor: toSecurityActor(user), requestId };
}

/**
 * Reads a request body as UTF-8 text while enforcing a strict maximum byte limit
 * to protect webhook and ingestion handlers against oversized payload exhaustion.
 */
export async function readBoundedRawBody(
  req: Request,
  maxBytes: number,
  requestId?: string
): Promise<string> {
  const declaredLen = Number(req.headers.get('content-length') || '');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new SecurityError(
      'PAYLOAD_TOO_LARGE',
      `Request payload exceeds maximum allowed size (${maxBytes} bytes).`,
      413,
      requestId
    );
  }

  if (!req.body) {
    const text = await req.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new SecurityError(
        'PAYLOAD_TOO_LARGE',
        `Request payload exceeds maximum allowed size (${maxBytes} bytes).`,
        413,
        requestId
      );
    }
    return text;
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new SecurityError(
            'PAYLOAD_TOO_LARGE',
            `Request payload exceeds maximum allowed size (${maxBytes} bytes).`,
            413,
            requestId
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}
