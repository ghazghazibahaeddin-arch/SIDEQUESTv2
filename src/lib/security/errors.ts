import { NextResponse } from 'next/server';
import { formatSafeError } from '../safe-log.ts';
import type { SecurityErrorCode } from './types.ts';

export class SecurityError extends Error {
  public readonly code: SecurityErrorCode;
  public readonly httpStatus: number;
  public readonly requestId?: string;

  constructor(code: SecurityErrorCode, message: string, httpStatus: number, requestId?: string) {
    super(message);
    this.name = 'SecurityError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.requestId = requestId;
  }
}

export function securityErrorResponse(
  err: SecurityError | { code: SecurityErrorCode; message: string; httpStatus: number },
  requestId?: string,
  extraHeaders?: Record<string, string>
): NextResponse {
  const rid = requestId || (err instanceof SecurityError ? err.requestId : undefined);
  const headers: Record<string, string> = {
    'Cache-Control': 'no-store',
    ...(rid ? { 'X-Request-Id': rid } : {}),
    ...(extraHeaders || {}),
  };
  return NextResponse.json(
    {
      error: formatSafeError(err.message),
      code: err.code,
      ...(rid ? { requestId: rid } : {}),
    },
    { status: err.httpStatus, headers }
  );
}
