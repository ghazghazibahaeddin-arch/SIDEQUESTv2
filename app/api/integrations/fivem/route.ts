import { NextRequest, NextResponse } from 'next/server';
import { classifyDatabaseSetupError, db, isDatabaseConfigured } from '@/src/db/index.ts';
import {
  fivemHeartbeats,
  fivemOpsSnapshots,
  fivemServerKeys,
  integrations,
  issueHistory,
  issues,
  notifications,
  resources,
  serverResources,
  servers,
} from '@/src/db/schema.ts';
import { correlateIssueWithNetwork } from '@/src/lib/correlation.ts';
import { emitPlatformEvent, generateUniqueIssueRef, recordAuditLog, verifyBearerUser } from '@/src/lib/auth.ts';
import { hashToken } from '@/src/lib/crypto-vault.ts';
import { checkEndpointRateLimit, extractClientIp, rateLimitHeaders } from '@/src/lib/rate-limit.ts';
import { dispatchDiscordAutomationWebhook } from '@/src/lib/integrations.ts';
import { resolveRequestOrigin } from '@/src/lib/oauth.ts';
import { canManageServerRow } from '@/src/lib/rbac.ts';
import { compareSemver } from '@/src/lib/semver.ts';
import { parseJsonBody, parsePositiveInt } from '@/src/lib/validation.ts';
import { and, desc, eq, or } from 'drizzle-orm';
import crypto from 'node:crypto';

export const dynamic = 'force-dynamic';

async function authenticateFivemServer(req: NextRequest, ingestKey: string, serverId: number) {
  if (ingestKey) {
    const keyHash = hashToken(ingestKey);
    const [keyRow] = await db
      .select()
      .from(fivemServerKeys)
      .where(and(eq(fivemServerKeys.keyHash, keyHash), eq(fivemServerKeys.status, 'active')))
      .limit(1);

    if (keyRow) {
      const [srv] = await db.select().from(servers).where(eq(servers.id, keyRow.serverId)).limit(1);
      if (srv && (!serverId || srv.id === serverId)) {
        return { srv, keyRow };
      }
      return null;
    }

    // Legacy compatibility: allow exact unmasked pre-migration key ONLY if it doesn't end with '...'
    if (!ingestKey.endsWith('...')) {
      const [legacySrv] = await db.select().from(servers).where(eq(servers.ingestKey, ingestKey)).limit(1);
      if (legacySrv && (!serverId || legacySrv.id === serverId)) {
        return { srv: legacySrv, keyRow: null };
      }
    }
    return null;
  }

  const bearerUser = await verifyBearerUser(req);
  if (bearerUser && serverId) {
    const [srv] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
    if (srv && (await canManageServerRow(bearerUser.id, srv))) {
      return { srv, keyRow: null };
    }
  }

  return null;
}

export async function GET(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const user = await verifyBearerUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }
    const serverId = Number(req.nextUrl.searchParams.get('serverId') || 0);
    if (!serverId) {
      return NextResponse.json({ error: 'serverId is required' }, { status: 400 });
    }
    const [srv] = await db.select().from(servers).where(eq(servers.id, serverId)).limit(1);
    if (!srv || !(await canManageServerRow(user.id, srv))) {
      return NextResponse.json({ error: 'Server not found or unauthorized' }, { status: 404 });
    }

    const [keys, heartbeats, intRows, opsSnapshots] = await Promise.all([
      db
        .select({
          id: fivemServerKeys.id,
          serverId: fivemServerKeys.serverId,
          keyPrefix: fivemServerKeys.keyPrefix,
          label: fivemServerKeys.label,
          status: fivemServerKeys.status,
          lastUsedAt: fivemServerKeys.lastUsedAt,
          revokedAt: fivemServerKeys.revokedAt,
          createdAt: fivemServerKeys.createdAt,
        })
        .from(fivemServerKeys)
        .where(eq(fivemServerKeys.serverId, srv.id))
        .orderBy(desc(fivemServerKeys.createdAt)),
      db
        .select()
        .from(fivemHeartbeats)
        .where(eq(fivemHeartbeats.serverId, srv.id))
        .orderBy(desc(fivemHeartbeats.receivedAt))
        .limit(10),
      db
        .select()
        .from(integrations)
        .where(and(eq(integrations.serverId, srv.id), eq(integrations.provider, 'FiveM Server Resource')))
        .limit(1),
      db
        .select()
        .from(fivemOpsSnapshots)
        .where(eq(fivemOpsSnapshots.serverId, srv.id))
        .orderBy(desc(fivemOpsSnapshots.reportedAt))
        .limit(2),
    ]);

    const isOwnerDiagnostic = (hb: (typeof heartbeats)[number]) => {
      const meta = hb.metadata && typeof hb.metadata === 'object' ? (hb.metadata as Record<string, unknown>) : {};
      return meta.authSource === 'owner_diagnostic' || meta.source === 'owner_diagnostic';
    };
    const latest = heartbeats.find((hb) => !isOwnerDiagnostic(hb)) || null;
    const latestOwnerDiagnostic = heartbeats.find((hb) => isOwnerDiagnostic(hb)) || null;
    const ageSec = latest ? Math.round((Date.now() - new Date(latest.receivedAt).getTime()) / 1000) : null;
    const hasActiveKey = keys.some((k) => k.status === 'active');

    let state: 'not_configured' | 'pending' | 'connected' | 'error' = 'not_configured';
    if (latest?.errorMessage && latest.status === 'error') state = 'error';
    else if (latest && ageSec !== null && ageSec < 300) state = 'connected';
    else if (hasActiveKey) state = 'pending';

    return NextResponse.json({
      ok: true,
      serverId: srv.id,
      state,
      activeKeyCount: keys.filter((k) => k.status === 'active').length,
      keys,
      latestHeartbeat: latest,
      manualTestPassedAt: latestOwnerDiagnostic?.receivedAt ?? null,
      manualTestLabel: latestOwnerDiagnostic ? 'Manual test passed (not live FXServer)' : null,
      recentHeartbeats: heartbeats,
      latestOpsSnapshot: opsSnapshots[0] || null,
      previousOpsSnapshot: opsSnapshots[1] || null,
      integration: intRows[0]
        ? {
            status: intRows[0].status,
            lastSyncAt: intRows[0].lastSyncAt,
            lastError: intRows[0].lastError,
          }
        : null,
    });
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('FiveM integration GET error:', err);
    return NextResponse.json({ error: 'Failed to load FiveM status' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
      { status: 503 }
    );
  }
  try {
    const body = await parseJsonBody(req);
    if (!body) {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }
    const headerKey = req.headers.get('x-sidequest-key') || '';
    const ingestKey = String(headerKey || body.ingestKey || '').trim();
    const serverId = parsePositiveInt(body.serverId) ?? 0;
    const action = String(body.action || 'report');

    const authResult = await authenticateFivemServer(req, ingestKey, serverId);
    if (!authResult) {
      return NextResponse.json(
        { error: 'Invalid or revoked x-sidequest-key for FiveM server integration' },
        { status: 401 }
      );
    }

    const { srv, keyRow } = authResult;
    const isHeartbeat = action === 'heartbeat';
    const limit = await checkEndpointRateLimit({
      operation: isHeartbeat ? 'fivem_heartbeat' : 'fivem_report',
      ip: extractClientIp(req),
      deviceKey: `srv:${srv.id}:key:${keyRow?.id || 'owner'}`,
      maxRequests: isHeartbeat ? 30 : 20,
      ipMaxRequests: 60,
      windowMs: 60_000,
      sensitivity: isHeartbeat ? 'standard' : 'sensitive',
    });
    if (!limit.allowed) {
      return NextResponse.json(
        {
          error:
            limit.backend === 'unavailable'
              ? 'Rate limiting service unavailable for FiveM integration endpoint'
              : 'Rate limit exceeded for FiveM integration endpoint',
        },
        {
          status: limit.backend === 'unavailable' ? 503 : 429,
          headers: rateLimitHeaders(limit),
        }
      );
    }

    if (keyRow) {
      await db
        .update(fivemServerKeys)
        .set({ lastUsedAt: new Date() })
        .where(eq(fivemServerKeys.id, keyRow.id));
    }

    if (action === 'test_connection') {
      const recentHbs = await db
        .select()
        .from(fivemHeartbeats)
        .where(eq(fivemHeartbeats.serverId, srv.id))
        .orderBy(desc(fivemHeartbeats.receivedAt))
        .limit(10);
      const latestHb =
        recentHbs.find((hb) => {
          const meta = hb.metadata && typeof hb.metadata === 'object' ? (hb.metadata as Record<string, unknown>) : {};
          return meta.authSource !== 'owner_diagnostic' && meta.source !== 'owner_diagnostic';
        }) || null;
      const ageSec = latestHb ? Math.round((Date.now() - new Date(latestHb.receivedAt).getTime()) / 1000) : null;
      const connected = Boolean(latestHb && ageSec !== null && ageSec < 300);
      return NextResponse.json({
        ok: connected,
        state: connected ? 'connected' : 'pending',
        message: connected
          ? `FXServer heartbeat active ${ageSec}s ago (${latestHb!.playerCount}/${latestHb!.maxPlayers} players, v${latestHb!.resourceVersion})`
          : 'No live FXServer heartbeat received in the last 5 minutes (owner diagnostic pings do not count). Ensure sidequest is started in server.cfg.',
        latestHeartbeat: latestHb || null,
      });
    }

    if (action === 'ops_snapshot') {
      // Only authenticated FXServer ingest keys may write ops snapshots; owner browser diagnostics cannot spoof FXServer.
      if (!ingestKey) {
        return NextResponse.json(
          { error: 'FXServer ingest key is required to record Restart Readiness snapshots.' },
          { status: 403 }
        );
      }
      const raw = body.snapshot;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return NextResponse.json({ error: 'snapshot is required' }, { status: 400 });
      }
      const snapObj = raw as Record<string, unknown>;
      const requestId = String(body.requestId || '').trim();
      if (!/^[A-Za-z0-9_.:-]{8,100}$/.test(requestId)) {
        return NextResponse.json({ error: 'Invalid requestId format (8–100 safe chars required)' }, { status: 400 });
      }

      const forbiddenKeys = new Set([
        'convarValue',
        'convarValues',
        'licenseKey',
        'sv_licenseKey',
        'connectionString',
        'mysql_connection_string',
        'playerIdentifiers',
      ]);
      for (const k of Object.keys(snapObj)) {
        if (forbiddenKeys.has(k)) {
          return NextResponse.json({ error: `Forbidden snapshot field: ${k}` }, { status: 400 });
        }
      }

      const validStates = new Set(['started', 'stopped', 'missing', 'unknown', 'invalid']);
      const rawChecks = Array.isArray(snapObj.checks) ? snapObj.checks.slice(0, 160) : [];
      const cleanChecks: Array<{
        kind: 'resource' | 'convar_presence';
        name: string;
        required: boolean;
        passed: boolean;
        state?: string;
      }> = [];

      for (const entry of rawChecks) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const item = entry as Record<string, unknown>;
        const kind = item.kind === 'convar_presence' ? 'convar_presence' : 'resource';
        const name = String(item.name || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 80);
        if (!name) continue;
        // Strip any accidental convar values unconditionally.
        const state =
          kind === 'resource' && validStates.has(String(item.state || ''))
            ? String(item.state)
            : undefined;
        cleanChecks.push({
          kind,
          name,
          required: item.required === true,
          passed: kind === 'resource' ? state === 'started' : item.passed === true,
          ...(state ? { state } : {}),
        });
      }

      // Always recompute blockers, warnings, completeness, and status on the server from sanitized checks.
      const checksReceived = cleanChecks.length;
      const rawExpected = Number(snapObj.checksExpected);
      const checksExpected =
        Number.isFinite(rawExpected) && rawExpected >= 0 ? Math.trunc(rawExpected) : checksReceived;
      const truncated = snapObj.truncated === true || checksReceived < checksExpected;
      const snapshotValid = checksReceived > 0 && checksExpected > 0 && !truncated;
      const sourceVersion = String(snapObj.sourceVersion || snapObj.resourceVersion || 'unknown').slice(0, 32);

      const blockerCount = cleanChecks.filter((x) => x.required && !x.passed).length;
      const warningCount = cleanChecks.filter((x) => !x.required && !x.passed).length;
      let status: 'ready' | 'warning' | 'blocked' | 'incomplete' | 'unknown' = 'unknown';
      if (checksReceived === 0) {
        status = 'unknown';
      } else if (blockerCount > 0) {
        status = 'blocked';
      } else if (truncated || !snapshotValid) {
        status = 'incomplete';
      } else if (warningCount > 0) {
        status = 'warning';
      } else {
        status = 'ready';
      }

      const playerCount = Math.max(0, Math.min(4096, Math.trunc(Number(snapObj.playerCount) || 0)));
      const maxPlayers = Math.max(1, Math.min(4096, Math.trunc(Number(snapObj.maxPlayers) || 64)));

      const inserted = await db
        .insert(fivemOpsSnapshots)
        .values({
          serverId: srv.id,
          requestId,
          status,
          blockerCount,
          warningCount,
          checks: cleanChecks,
          snapshotValid,
          checksExpected,
          checksReceived,
          truncated,
          sourceVersion,
          resourceVersion: String(snapObj.resourceVersion || sourceVersion || 'unknown').slice(0, 32),
          fxServerVersion: String(snapObj.fxServerVersion || '').slice(0, 80),
          framework: String(snapObj.framework || '').slice(0, 40),
          playerCount,
          maxPlayers,
        })
        .onConflictDoNothing({ target: [fivemOpsSnapshots.serverId, fivemOpsSnapshots.requestId] })
        .returning();

      if (inserted[0]) {
        return NextResponse.json(
          { ok: true, deduplicated: false, snapshotId: inserted[0].id, snapshot: inserted[0] },
          { status: 201 }
        );
      }

      const [existing] = await db
        .select()
        .from(fivemOpsSnapshots)
        .where(and(eq(fivemOpsSnapshots.serverId, srv.id), eq(fivemOpsSnapshots.requestId, requestId)))
        .limit(1);

      return NextResponse.json({
        ok: true,
        deduplicated: true,
        snapshotId: existing?.id ?? null,
        snapshot: existing ?? null,
      });
    }

    if (action === 'heartbeat') {
      const rawCpu = Number(body.cpuUsage ?? srv.cpuUsage ?? 0);
      const rawMem = Number(body.memoryUsage ?? srv.memoryUsage ?? 0);
      const rawDisk = Number(body.diskUsage ?? srv.diskUsage ?? 0);
      const rawLatency = Number(body.networkLatencyMs ?? srv.networkLatencyMs ?? 0);
      const rawPlayers = Number(body.playerCount ?? 0);
      const rawMaxPlayers = Number(body.maxPlayers ?? 64);
      const rawUptime = Number(body.uptimeSeconds ?? 0);
      if (
        !Number.isFinite(rawCpu) ||
        !Number.isFinite(rawMem) ||
        !Number.isFinite(rawDisk) ||
        !Number.isFinite(rawLatency) ||
        !Number.isFinite(rawPlayers) ||
        !Number.isFinite(rawMaxPlayers) ||
        !Number.isFinite(rawUptime)
      ) {
        return NextResponse.json({ error: 'Heartbeat telemetry metrics must be finite numbers' }, { status: 400 });
      }
      const cpuUsage = Math.max(0, Math.min(100, rawCpu));
      const memoryUsage = Math.max(0, Math.min(100, rawMem));
      const diskUsage = Math.max(0, Math.min(100, rawDisk));
      const networkLatencyMs = Math.max(0, Math.min(5000, rawLatency));
      const uptimePercent = body.uptimePercent ? String(body.uptimePercent).slice(0, 12) : srv.uptimePercent;
      const availability = ['operational', 'degraded', 'maintenance', 'offline'].includes(String(body.availability))
        ? String(body.availability)
        : srv.availability;
      const playerCount = Math.max(0, Math.min(2048, Math.round(rawPlayers)));
      const maxPlayers = Math.max(1, Math.min(2048, Math.round(rawMaxPlayers)));
      const uptimeSeconds = Math.max(0, Math.round(rawUptime));
      const resourceVersion = String(body.resourceVersion || '1.2.0').slice(0, 24);
      const fxServerVersion = String(body.fxServerVersion || '').slice(0, 80);
      const framework = String(body.framework || srv.framework).slice(0, 40);
      const hbStatus = body.errorMessage ? 'error' : 'operational';
      const errorMessage = body.errorMessage ? String(body.errorMessage).slice(0, 300) : null;

      const sanitizedMetadata: Record<string, unknown> = {
        authSource: keyRow ? 'fivem_key' : 'owner_diagnostic',
      };
      let completeSnapshot = body.completeSnapshot === true;
      if (typeof body.metadata === 'object' && body.metadata && !Array.isArray(body.metadata)) {
        const rawMeta = body.metadata as Record<string, unknown>;
        if (rawMeta.completeSnapshot === true) completeSnapshot = true;
        if (Array.isArray(rawMeta.installedResources)) {
          const cleanResources = rawMeta.installedResources
            .slice(0, 120)
            .map((entry) => {
              if (!entry || typeof entry !== 'object') return null;
              const rec = entry as Record<string, unknown>;
              const name = String(rec.name || '').trim().slice(0, 80);
              if (!name) return null;
              const state = String(rec.state || 'unknown').trim().slice(0, 24);
              const version = String(rec.version || '').trim().slice(0, 32);
              return { name, state, version };
            })
            .filter((x): x is { name: string; state: string; version: string } => x !== null);
          const totalCount =
            typeof rawMeta.totalResourceCount === 'number' && Number.isFinite(rawMeta.totalResourceCount)
              ? Math.max(cleanResources.length, Math.min(2048, Math.trunc(rawMeta.totalResourceCount)))
              : cleanResources.length;
          const truncated = Boolean(rawMeta.truncated || totalCount > cleanResources.length || rawMeta.installedResources.length > 120);
          sanitizedMetadata.installedResources = cleanResources;
          sanitizedMetadata.reportedResourceCount = cleanResources.length;
          sanitizedMetadata.completeSnapshot = completeSnapshot && !truncated;
          sanitizedMetadata.truncated = truncated;
          sanitizedMetadata.totalResourceCount = totalCount;
        }
      }

      const [hbRow] = await db
        .insert(fivemHeartbeats)
        .values({
          serverId: srv.id,
          resourceVersion,
          fxServerVersion,
          framework,
          playerCount,
          maxPlayers,
          uptimeSeconds,
          status: hbStatus,
          errorMessage,
          metadata: sanitizedMetadata,
        })
        .returning();

      const [updated] = await db
        .update(servers)
        .set({
          cpuUsage,
          memoryUsage,
          diskUsage,
          networkLatencyMs,
          uptimePercent,
          availability,
          framework: framework || srv.framework,
          monitoringConnected: true,
          lastDiagnosticAt: new Date(),
        })
        .where(eq(servers.id, srv.id))
        .returning();

      const existingInt = await db
        .select()
        .from(integrations)
        .where(and(eq(integrations.serverId, srv.id), eq(integrations.provider, 'FiveM Server Resource')))
        .limit(1);

      if (existingInt.length > 0) {
        await db
          .update(integrations)
          .set({
            status: errorMessage ? 'error' : 'connected',
            lastSyncAt: new Date(),
            lastError: errorMessage,
          })
          .where(eq(integrations.id, existingInt[0].id));
      } else {
        await db.insert(integrations).values({
          userId: srv.ownerId,
          serverId: srv.id,
          provider: 'FiveM Server Resource',
          status: errorMessage ? 'error' : 'connected',
          scopes: ['ingame_reports', 'diagnostics_heartbeat'],
          config: { target: srv.slug, command: srv.reportCommand, version: resourceVersion },
          lastSyncAt: new Date(),
          lastError: errorMessage,
          dataDisclosure:
            'Receives opt-in /sqreport bug tickets and server resource diagnostics. Collects zero raw player IP addresses by default.',
        });
      }

      let reconciledInventoryCount = 0;
      const reportedInstalled = Array.isArray(sanitizedMetadata.installedResources)
        ? (sanitizedMetadata.installedResources as { name: string; state: string; version: string }[])
        : [];
      if (reportedInstalled.length > 0) {
        const [existingInv, catalogRows] = await Promise.all([
          db.select().from(serverResources).where(eq(serverResources.serverId, srv.id)),
          db
            .select({
              id: resources.id,
              name: resources.name,
              slug: resources.slug,
              currentVersion: resources.currentVersion,
            })
            .from(resources),
        ]);
        const catalogByKey = new Map<
          string,
          { id: number; name: string; slug: string; currentVersion: string }
        >();
        for (const cat of catalogRows) {
          catalogByKey.set(cat.name.toLowerCase(), cat);
          catalogByKey.set(cat.slug.toLowerCase(), cat);
        }
        const invByName = new Map(existingInv.map((row) => [row.resourceName.toLowerCase(), row]));

        const seenInvIds = new Set<number>();
        for (const entry of reportedInstalled) {
          const lower = entry.name.toLowerCase();
          const catalogMatch = catalogByKey.get(lower) || null;
          const existingRow =
            invByName.get(lower) ||
            (catalogMatch ? existingInv.find((row) => row.resourceId === catalogMatch.id) : undefined);

          const normalizedState = entry.state.trim().toLowerCase();
          const isRunning = ['started', 'running', 'active'].includes(normalizedState);
          const isBad = ['stopped', 'missing', 'error', 'failed', 'uninitialized'].includes(normalizedState);
          const isOutdated = Boolean(
            catalogMatch &&
              entry.version &&
              catalogMatch.currentVersion &&
              compareSemver(entry.version, catalogMatch.currentVersion) < 0
          );
          const nextInvStatus = !isRunning
            ? isBad
              ? 'warning'
              : 'unknown'
            : isOutdated
            ? 'outdated'
            : 'active';

          if (existingRow) {
            seenInvIds.add(existingRow.id);
            const nextResourceId = existingRow.resourceId ?? catalogMatch?.id ?? null;
            const nextDeclaredVersion = entry.version || existingRow.declaredVersion;
            const changed =
              nextResourceId !== existingRow.resourceId ||
              nextDeclaredVersion !== existingRow.declaredVersion ||
              nextInvStatus !== existingRow.status;

            if (changed) {
              await db
                .update(serverResources)
                .set({
                  resourceId: nextResourceId,
                  declaredVersion: nextDeclaredVersion,
                  status: nextInvStatus,
                  lastUpdatedAt: new Date(),
                })
                .where(eq(serverResources.id, existingRow.id));
              reconciledInventoryCount += 1;
            }
          } else if (catalogMatch) {
            const [inserted] = await db
              .insert(serverResources)
              .values({
                serverId: srv.id,
                resourceId: catalogMatch.id,
                resourceName: catalogMatch.name,
                declaredVersion: entry.version || catalogMatch.currentVersion,
                framework: framework || srv.framework,
                installSource: 'fivem_heartbeat',
                status: nextInvStatus,
              })
              .returning({ id: serverResources.id });
            if (inserted) seenInvIds.add(inserted.id);
            reconciledInventoryCount += 1;
          }
        }

        if (completeSnapshot) {
          for (const existingRow of existingInv) {
            if (
              !seenInvIds.has(existingRow.id) &&
              existingRow.installSource === 'fivem_heartbeat' &&
              existingRow.status !== 'removed'
            ) {
              await db
                .update(serverResources)
                .set({ status: 'removed', lastUpdatedAt: new Date() })
                .where(eq(serverResources.id, existingRow.id));
              reconciledInventoryCount += 1;
            }
          }
        }
      }

      return NextResponse.json({
        ok: true,
        serverId: updated.id,
        heartbeatId: hbRow.id,
        lastDiagnosticAt: updated.lastDiagnosticAt,
        reconciledInventoryCount,
        completeSnapshot,
      });
    }

    // In-game /sqreport issue submission
    const title = String(body.title || '').trim();
    const description = String(body.description || '').trim();
    if (!title || description.length < 10) {
      return NextResponse.json(
        { error: 'title and description (at least 10 characters) are required' },
        { status: 400 }
      );
    }

    const rawClientEventId = String(body.clientEventId || body.reportRequestId || req.headers.get('idempotency-key') || '').trim();
    const clientEventId =
      rawClientEventId && /^[A-Za-z0-9._:-]{6,100}$/.test(rawClientEventId) ? rawClientEventId : null;
    if (rawClientEventId && !clientEventId) {
      return NextResponse.json(
        { error: 'clientEventId must be 6-100 alphanumeric, dot, underscore, colon, or hyphen characters.' },
        { status: 400 }
      );
    }

    const origin = resolveRequestOrigin(req);
    if (clientEventId) {
      const [existingIssue] = await db
        .select()
        .from(issues)
        .where(and(eq(issues.serverId, srv.id), eq(issues.clientEventId, clientEventId)))
        .limit(1);
      if (existingIssue) {
        return NextResponse.json(
          {
            ok: true,
            idempotentReplay: true,
            issue: existingIssue,
            trackingUrl: `${origin}/fixloop?token=${existingIssue.trackingToken}`,
          },
          { status: 200 }
        );
      }
    }

    const referenceCode = await generateUniqueIssueRef();
    const trackingToken = `trk-${crypto.randomBytes(8).toString('hex')}`;
    const isAnonymous = body.isAnonymous !== false;
    const trackingUrl = `${origin}/fixloop?token=${trackingToken}`;

    const cleanResName = String(body.resourceName || '').trim().slice(0, 80);
    let matchedResourceRow: { id: number; developerId: number; name: string } | null = null;
    const explicitResourceId = body.resourceId ? parsePositiveInt(body.resourceId) : null;
    if (explicitResourceId) {
      const [resCheck] = await db
        .select({ id: resources.id, developerId: resources.developerId, name: resources.name })
        .from(resources)
        .where(eq(resources.id, explicitResourceId))
        .limit(1);
      if (resCheck) matchedResourceRow = resCheck;
    } else if (cleanResName) {
      const [resMatch] = await db
        .select({ id: resources.id, developerId: resources.developerId, name: resources.name })
        .from(resources)
        .where(or(eq(resources.name, cleanResName), eq(resources.slug, cleanResName.toLowerCase())))
        .limit(1);
      if (resMatch) matchedResourceRow = resMatch;
    }

    const issueIsPublic = Boolean(srv.publicIssuesEnabled && body.publicPublishConsent === true);

    let createdIssue: typeof issues.$inferSelect;
    try {
      const [insertedIssue] = await db
        .insert(issues)
        .values({
          referenceCode,
          trackingToken,
          clientEventId,
          serverId: srv.id,
          resourceId: matchedResourceRow?.id ?? null,
          resourceName: cleanResName || matchedResourceRow?.name || '',
          resourceVersion: String(body.resourceVersion || '').slice(0, 24),
          framework: String(body.framework || srv.framework).slice(0, 40),
          fivemArtifact: String(body.fivemArtifact || srv.artifactVersion).slice(0, 40),
          reporterUserId: null,
          reporterLabel: isAnonymous ? 'In-Game Reporter' : String(body.reporterLabel || 'Player').slice(0, 60),
          isAnonymous,
          isPublic: issueIsPublic,
          category: String(body.category || 'Gameplay bugs').slice(0, 60),
          title: title.slice(0, 140),
          description: description.slice(0, 3000),
          reproductionSteps: String(body.reproductionSteps || '').slice(0, 1500) || null,
          mapLocation: String(body.mapLocation || '').slice(0, 120),
          errorSignature: String(body.errorSignature || '').slice(0, 300),
          priority: ['low', 'medium', 'high', 'critical'].includes(body.priority) ? body.priority : 'medium',
          status: 'New',
          sourceChannel: 'fivem_ingame',
        })
        .returning();
      createdIssue = insertedIssue;
    } catch (insErr) {
      const code =
        (insErr as { code?: string; cause?: { code?: string } })?.code ||
        (insErr as { cause?: { code?: string } })?.cause?.code;
      if (code === '23505' && clientEventId) {
        const [replayIssue] = await db
          .select()
          .from(issues)
          .where(and(eq(issues.serverId, srv.id), eq(issues.clientEventId, clientEventId)))
          .limit(1);
        if (replayIssue) {
          return NextResponse.json(
            {
              ok: true,
              idempotentReplay: true,
              issue: replayIssue,
              trackingUrl: `${origin}/fixloop?token=${replayIssue.trackingToken}`,
            },
            { status: 200 }
          );
        }
      }
      throw insErr;
    }

    await db.insert(issueHistory).values({
      issueId: createdIssue.id,
      actorUserId: null,
      actorLabel: createdIssue.reporterLabel,
      fromStatus: 'New',
      toStatus: 'New',
      note: `Ingested live from FiveM server ${srv.name} (${srv.reportCommand}).`,
    });

    const fivemNotifyIds = new Set<number>([srv.ownerId]);
    if (matchedResourceRow?.developerId) {
      fivemNotifyIds.add(matchedResourceRow.developerId);
    }
    await db.insert(notifications).values(
      Array.from(fivemNotifyIds).map((uid) => ({
        userId: uid,
        type: 'issue_reported',
        title: `In-Game /sqreport ${createdIssue.referenceCode}: ${srv.name}`,
        body: createdIssue.title.slice(0, 160),
        linkPath: `/fixloop?issue=${createdIssue.referenceCode}`,
      }))
    );

    const correlation = await correlateIssueWithNetwork(createdIssue.id, {
      resourceName: createdIssue.resourceName || '',
      resourceVersion: createdIssue.resourceVersion || '',
      framework: createdIssue.framework || srv.framework,
      fivemArtifact: createdIssue.fivemArtifact || '',
      category: createdIssue.category,
      errorSignature: createdIssue.errorSignature || '',
      title: createdIssue.title,
      isPublic: issueIsPublic,
      serverId: srv.id,
    });

    await emitPlatformEvent({
      eventType: 'PlayerReportCreated',
      actorId: null,
      entityType: 'issue',
      entityId: createdIssue.referenceCode,
      payload: {
        serverId: srv.id,
        resourceId: createdIssue.resourceId,
        sourceChannel: 'fivem_ingame',
        clusterId: correlation.clusterId,
      },
    });

    await recordAuditLog({
      actorUserId: srv.ownerId,
      action: 'FIVEM_INGAME_REPORT',
      targetType: 'issue',
      targetId: createdIssue.referenceCode,
      metadata: { serverId: srv.id, resourceId: createdIssue.resourceId, category: createdIssue.category },
    });

    await dispatchDiscordAutomationWebhook({
      userId: srv.ownerId,
      serverId: srv.id,
      eventKey: 'fivem_ingame_report',
      title: `In-Game /sqreport · ${createdIssue.referenceCode}: ${createdIssue.title}`,
      description: createdIssue.description.slice(0, 400),
      color: createdIssue.priority === 'critical' ? 14431557 : 3899382,
      fields: [
        { name: 'Server', value: srv.name, inline: true },
        { name: 'Resource', value: createdIssue.resourceName || 'N/A', inline: true },
        { name: 'Priority', value: createdIssue.priority.toUpperCase(), inline: true },
      ],
    });

    return NextResponse.json(
      {
        ok: true,
        issue: createdIssue,
        trackingUrl,
        correlation,
      },
      { status: 201 }
    );
  } catch (err) {
    if (classifyDatabaseSetupError(err)) {
      return NextResponse.json(
        { error: 'Supabase PostgreSQL setup is pending.', setupRequired: true },
        { status: 503 }
      );
    }
    console.error('FiveM integration POST error:', err);
    return NextResponse.json({ error: 'Failed to process FiveM payload' }, { status: 500 });
  }
}
