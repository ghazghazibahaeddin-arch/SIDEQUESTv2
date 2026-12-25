# SIDEQUEST Managed Hosting Agent

Zero-dependency Node.js webhook receiver that executes explicit customer-authorized **FiveM Managed Hosting** lifecycle operations (`health_check`, `restart`, `backup`, `deploy`, `rollback`, `maintenance_notice`) dispatched from SIDEQUEST NETWORK.

## Built-in Executors vs Dry-Run Transparency

The agent strictly distinguishes **Executed** (`executionState: "executed"`, `executed: true`) from **Accepted Dry-Run** (`executionState: "accepted_dry_run"`, `executed: false`):

- **Custom Executable Hooks (`SQ_CMD_*`)**: Runs your allowlisted script via `execFile` (no shell interpolation) and returns `mode: "hook_executed"`.
- **Built-In Confined Workspace Executors (`SQ_WORKSPACE_ROOT`)**: When `SQ_WORKSPACE_ROOT` is set without a custom hook:
  - `health_check`: Probes `SQ_HEALTHCHECK_URL`, checks `SQ_PID_FILE` process aliveness, verifies `SQ_WORKSPACE_ROOT/current`, and reports live host uptime/memory.
  - `backup`: Creates a `.zip` archive of `server-data/` (or `SQ_BACKUP_SOURCE_DIR`) into `backups/` (or `SQ_BACKUP_DEST_DIR`) along with a `.sha256` manifest.
  - `deploy` / `rollback`: Atomically switches `SQ_WORKSPACE_ROOT/current` symlink across `releases/<version>` and records `deploy-state.json`.
  - `maintenance_notice`: Atomically writes `SQ_WORKSPACE_ROOT/maintenance.json`.
  - `restart`: Signals a supervised worker PID when both `SQ_PID_FILE` and `SQ_PID_SIGNAL_MODE` (`SIGTERM` | `SIGHUP` | `SIGUSR1` | `SIGUSR2`) are set, or uses `SQ_CMD_RESTART`.
- If neither `SQ_CMD_*` nor `SQ_WORKSPACE_ROOT` / target config is present, the agent returns `executionState: "accepted_dry_run"` so SIDEQUEST never reports an unexecuted command as completed.

## Security Model

1. **HMAC-SHA256 Signature Verification** (`X-Sidequest-Signature: sha256=<hex>`) computed over `${X-Sidequest-Timestamp}.${X-Sidequest-Delivery-Id}.${rawBody}` using `crypto.timingSafeEqual`.
2. **Replay Window & Delivery Deduplication**: Rejects requests older than 300 seconds (`X-Sidequest-Timestamp`) or duplicate `X-Sidequest-Delivery-Id` values.
3. **Strict Command Allowlist & Path Confinement**: Only accepts the 6 operations above; all built-in filesystem actions are confined inside `SQ_WORKSPACE_ROOT`.
4. **No Shell Injection**: External hook execution uses `execFile` directly (no `/bin/sh -c`).
5. **Optional Tenant Pinning (`SQ_ALLOWED_CLIENT_IDS`)**: Set a comma-separated list of SIDEQUEST tenant IDs (e.g. `SQ_ALLOWED_CLIENT_IDS="42,43"`) to reject commands for any other `clientId` with HTTP `403`.
6. **Network Binding & HTTPS**: Listens on `127.0.0.1:8787` by default (`GET /health` & `GET /status` report configured hooks). Place behind Caddy/Nginx with TLS (`https://agent.yourdomain.com/hook`) before registering the URL in SIDEQUEST Managed Ops.

## Quick Setup

```bash
export SIDEQUEST_AGENT_SECRET="<paste-per-tenant-secret>"
export PORT=8787
export BIND_HOST="127.0.0.1"
export SQ_WORKSPACE_ROOT="/opt/fivem-host"
# export SQ_ALLOWED_CLIENT_IDS="42"
# Optional probes / process signaling / custom script hooks:
# export SQ_HEALTHCHECK_URL="http://127.0.0.1:30120/info.json"
# export SQ_PID_FILE="/opt/fivem-host/fxserver.pid"
# export SQ_PID_SIGNAL_MODE="SIGTERM"
# export SQ_CMD_RESTART="/opt/fivem/scripts/restart.sh"
npm start
```
