const http = require('node:http');
const { DeliveryReplayCache, verifyAgentRequest } = require('./verify');
const { runManagedOperation } = require('./executors');

const MAX_BODY_BYTES = 64 * 1024;

function createAgentServer(options = {}) {
  const secret = options.secret !== undefined ? options.secret : process.env.SIDEQUEST_AGENT_SECRET || '';
  const replayCache = new DeliveryReplayCache();
  const auditTrail = [];
  const rawAllowedClients =
    options.allowedClientIds !== undefined
      ? options.allowedClientIds
      : process.env.SQ_ALLOWED_CLIENT_IDS || '';
  const allowedClientSet = new Set(
    (Array.isArray(rawAllowedClients)
      ? rawAllowedClients
      : String(rawAllowedClients).split(','))
      .map((s) => String(s).trim())
      .filter(Boolean)
  );
  const hookMap = options.hookMap || {
    restart: process.env.SQ_CMD_RESTART || '',
    backup: process.env.SQ_CMD_BACKUP || '',
    deploy: process.env.SQ_CMD_DEPLOY || '',
    rollback: process.env.SQ_CMD_ROLLBACK || '',
    health_check: process.env.SQ_CMD_HEALTH_CHECK || '',
    maintenance_notice: process.env.SQ_CMD_MAINTENANCE || '',
  };

  return http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && (reqUrl === '/health' || reqUrl === '/status')) {
      const configuredWorkspace =
        options.workspaceRoot !== undefined ? options.workspaceRoot : process.env.SQ_WORKSPACE_ROOT || '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'sidequest-managed-agent',
          secretConfigured: Boolean(secret && secret.length >= 32),
          workspaceConfigured: Boolean(configuredWorkspace),
          tenantAllowlistActive: allowedClientSet.size > 0,
          configuredHooks: Object.keys(hookMap).filter((k) => Boolean(hookMap[k])),
          recentDeliveries: auditTrail.length,
        })
      );
      return;
    }

    if (req.method !== 'POST' || (reqUrl !== '/hook' && reqUrl !== '/')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        aborted = true;
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Payload too large (max 64KB).' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', async () => {
      if (aborted) return;
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const check = verifyAgentRequest({
        headers: req.headers,
        rawBody,
        secret,
        replayCache,
      });

      if (!check.ok) {
        res.writeHead(check.status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: check.error }));
        return;
      }

      if (allowedClientSet.size > 0 && !allowedClientSet.has(String(check.payload.clientId ?? ''))) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Client ID is not authorized for this Managed Agent host.' }));
        return;
      }

      try {
        const result = await runManagedOperation(check.operation, check.payload, {
          ...options,
          hookMap,
        });
        auditTrail.push({
          deliveryId: check.deliveryId,
          operation: check.operation,
          executionState: result.executionState,
          executed: Boolean(result.executed),
          clientId: check.payload.clientId ?? null,
          recordedAt: result.recordedAt,
        });
        if (auditTrail.length > 100) auditTrail.shift();

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            deliveryId: check.deliveryId,
            ...result,
          })
        );
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: false,
            executionState: 'failed',
            executed: false,
            operation: check.operation,
            error: err instanceof Error ? err.message : 'Hook failed',
          })
        );
      }
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.BIND_HOST || '127.0.0.1';
  const server = createAgentServer();
  server.listen(port, host, () => {
    console.log(`SIDEQUEST Managed Agent listening on http://${host}:${port}/hook`);
  });
}

module.exports = { createAgentServer };
