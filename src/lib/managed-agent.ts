import crypto from 'node:crypto';
import { getIntegrationEncryptionSecret, readCleanSecretEnv } from './secrets.ts';

export const ALLOWED_MANAGED_OPERATIONS = [
  'health_check',
  'restart',
  'backup',
  'deploy',
  'rollback',
  'maintenance_notice',
] as const;

export const ALLOWED_CLIENT_PORTAL_OPERATIONS = [
  'health_check',
  'restart',
  'backup',
] as const;

export type ManagedOperation = (typeof ALLOWED_MANAGED_OPERATIONS)[number];

export function normalizeManagedOperation(raw: unknown): ManagedOperation | null {
  const op = String(raw || '').trim().toLowerCase();
  if ((ALLOWED_MANAGED_OPERATIONS as readonly string[]).includes(op)) {
    return op as ManagedOperation;
  }
  return null;
}

export function isClientPortalAllowedOperation(op: ManagedOperation): boolean {
  return (ALLOWED_CLIENT_PORTAL_OPERATIONS as readonly string[]).includes(op);
}

export interface HostingCapabilitiesConfig {
  regions: string[];
  slaTarget: string;
  supportHours: string;
  websiteUrl: string;
}

export function sanitizeHostingCapabilities(input: unknown): HostingCapabilitiesConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { regions: [], slaTarget: '', supportHours: '', websiteUrl: '' };
  }
  const obj = input as Record<string, unknown>;
  const regions = Array.isArray(obj.regions)
    ? Array.from(new Set(obj.regions.map((r) => String(r).trim().slice(0, 40)).filter(Boolean))).slice(0, 12)
    : [];
  const rawWebsite = typeof obj.websiteUrl === 'string' ? obj.websiteUrl.trim().slice(0, 240) : '';
  const websiteUrl = /^https?:\/\/[^\s]+$/i.test(rawWebsite) ? rawWebsite : '';
  return {
    regions,
    slaTarget: typeof obj.slaTarget === 'string' ? obj.slaTarget.trim().slice(0, 80) : '',
    supportHours: typeof obj.supportHours === 'string' ? obj.supportHours.trim().slice(0, 80) : '',
    websiteUrl,
  };
}

/**
 * Derives a deterministic, tenant-scoped HMAC-SHA256 signing secret for a Managed FiveM Client.
 * Uses the environment's persistent vault/agent key without storing plaintext webhook secrets in Postgres.
 */
export function deriveManagedAgentSecret(clientId: number, ownerId: number): string {
  const configured = readCleanSecretEnv('MANAGED_AGENT_WEBHOOK_SECRET');
  const baseSecret = configured.length >= 32 ? configured : getIntegrationEncryptionSecret();
  return crypto
    .createHmac('sha256', baseSecret)
    .update(`sidequest:managed-agent:v1:${ownerId}:${clientId}`)
    .digest('hex');
}

export function buildManagedWebhookSignature(params: {
  secret: string;
  timestampSec: string;
  deliveryId: string;
  rawBody: string;
}): string {
  const { secret, timestampSec, deliveryId, rawBody } = params;
  const mac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${deliveryId}.${rawBody}`)
    .digest('hex');
  return `sha256=${mac}`;
}
