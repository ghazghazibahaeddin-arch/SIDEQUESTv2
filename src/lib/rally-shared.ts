export type RallyRegistrationPhase = 'pre_registration' | 'live' | 'closed' | 'expired';

/**
 * Explicit Rally startsAt policy (Item 113):
 * Pre-registration is allowed before startsAt so groups can RSVP in advance.
 * Both API and SSR/client UI share this single browser-safe phase calculation.
 */
export function resolveRallyRegistrationPhase(
  status: string,
  startsAt: Date | string | null | undefined,
  expiresAt: Date | string,
  nowMs: number = Date.now()
): { effectiveStatus: string; phase: RallyRegistrationPhase; isPreRegistration: boolean } {
  const expiresMs = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  const effectiveStatus = status === 'open' && expiresMs <= nowMs ? 'expired' : status;
  if (effectiveStatus === 'expired') {
    return { effectiveStatus, phase: 'expired', isPreRegistration: false };
  }
  if (effectiveStatus !== 'open') {
    return { effectiveStatus, phase: 'closed', isPreRegistration: false };
  }
  if (startsAt) {
    const startMs = startsAt instanceof Date ? startsAt.getTime() : new Date(startsAt).getTime();
    if (Number.isFinite(startMs) && startMs > nowMs) {
      return { effectiveStatus, phase: 'pre_registration', isPreRegistration: true };
    }
  }
  return { effectiveStatus, phase: 'live', isPreRegistration: false };
}
