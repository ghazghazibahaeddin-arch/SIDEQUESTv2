# SIDEQUEST Desktop Agent (Windows-first Foundation)

Standalone local developer companion for **SIDEQUEST Developer Products**.

## Capabilities (Foundation v1.0.0-alpha.1)
- Read-only local project scanning (`fxmanifest.lua`, Lua `Wait(0)` loops, dangerous `loadstring`/`os.execute`/`io.popen` detection).
- Local `FXServer.exe` / `run.sh` binary detection (`detect-fxserver`).
- Backend-verified license activation (`verify-license`) using SHA-256 device fingerprints.

## Security & Honesty Boundaries
- **Zero Whop API Keys** exist in this Desktop Agent. All verification routes strictly through `POST /api/dev-products/licenses/verify`.
- **Zero Remote Code Loading** into FiveM resources. Free open-source FiveM resources run independently without this agent.
- **No Unbreakable Protection Claims:** Packaged binaries (e.g., Node SEA / Electron Builder + Windows Authenticode Code Signing) raise tampering effort, but **no client-side binary can ever be guaranteed impossible to reverse-engineer**. Sensitive signing and license authority stay strictly on the SIDEQUEST backend.
- **Installer/Code Signing Status:** NOT yet compiled into a signed Windows `.exe` installer (requires Windows EV/Authenticode signing certificate in CI).

## Usage
```bash
node packages/sidequest-desktop-agent/src/cli.mjs scan ./packages/sidequest-resources/sq_bridge
node packages/sidequest-desktop-agent/src/cli.mjs detect-fxserver
```
