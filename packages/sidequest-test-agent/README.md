# SIDEQUEST Local FXServer Test Agent (Allowlisted Architecture)

This agent runs strictly on a **developer's local machine or isolated staging host** where an official FXServer binary is installed. It **never** accepts arbitrary remote shell commands.

## Strict Security Controls
1. **Allowlisted Jobs Only**:
   - `validate_manifest`
   - `analyze_lua`
   - `run_unit_tests`
   - `start_fxserver_test`
   - `stop_fxserver_test`
   - `collect_logs`
   - `inspect_database`
   - `run_framework_tests`
2. **Temporary Isolated Sandbox**: Every run extracts the tested resource into a fresh temp directory, computes SHA-256 hash, launches FXServer on a loopback test port with staging-only credentials, captures logs, and tears down cleanly.
3. **Zero Production Access**: The agent refuses any config tagged `production` or pointing at non-loopback production DB hosts.
4. **Honest Status Reporting**: Reports `PASSED`, `FAILED`, `BLOCKED`, or `CANCELLED` directly back to SIDEQUEST Studio with log excerpts redacted of secrets.

## Current Status
- Specification & Allowlist: **READY** (`packages/sidequest-test-agent/agent.mjs` skeleton)
- Live FXServer Runtime Verification: **BLOCKED** (no FXServer binary available in cloud build container)
