# SIDEQUEST NETWORK — Real Integrations Architecture & Setup Guide

This document describes the production-ready integrations implemented inside **SIDEQUEST NETWORK**, their exact database tables, API endpoints, security guarantees, and manual setup requirements for external desktop software and cloud credentials.

---

## 1. Central Integrations Hub & Security Guarantees

- **Normalized Health Model**: Every integration reports one of five strict states via `GET /api/integrations/status` and `POST /api/integrations/status` (live check / disconnect):
  - `not_configured`: Required credentials, resource keys, or pairing setup has not been completed.
  - `pending`: Setup or pairing initiated (e.g., server key generated awaiting first FXServer heartbeat, or OBS pairing code waiting for desktop claim).
  - `connected`: Verified real external connection or heartbeat recorded.
  - `error`: Real upstream failure or expired token with safe user-facing diagnostics.
  - `disconnected`: Explicitly revoked or unlinked by the owner.
- **Credential Vault (`src/lib/crypto-vault.ts`)**:
  - OAuth access tokens and refresh tokens are encrypted at rest with **AES-256-GCM** (`enc:v1:<iv>:<tag>:<ciphertext>`).
  - FiveM ingest keys (`sq_srv_*`), OBS Bridge bearer tokens (`sq_obs_*`), Blender extension bearer tokens (`sq_bl_*`), and PKCE auth codes are stored strictly as **SHA-256 hashes** (`hashToken`).
  - **Fail-Closed Behavior**: No integration ever synthesizes fake heartbeats, simulated servers, placeholder OBS scenes, or fabricated transcripts.

---

## 2. FiveM Resource (`sidequest`)

### Package Location & Download
- Disk source: `packages/sidequest/`
- Server-customized download: `GET /api/integrations/fivem/download?serverId=<id>` (downloads `sidequest-<slug>.zip` with server ID, report command, and framework configured; secrets remain strictly in `server.cfg` convars)
- Static generic archive: `/downloads/sidequest-fivem.zip` (also returned when `serverId` is omitted from `/api/integrations/fivem/download`)

### Security Isolation
- `fxmanifest.lua` separates `config.lua` (`shared_scripts`) from `server_config.lua` and `server.lua` (`server_scripts`).
- `ServerConfig.IngestKey` and `sidequest_ingest_key` convar exist **strictly server-side** and are never sent to FiveM clients or NUI HTML/JS.
- Privacy defaults: `Config.CollectRawIdentifiers = false`, `Config.IncludeMapCoords = false`, 30-second per-player report cooldown (`Config.ReportCooldownSeconds = 30`).

### Server Owner Setup
1. Open **Dashboard → Server Hub → Add Server** (`POST /api/servers`).
2. Copy the **one-time private API key** (`sq_srv_...`) immediately when generated (only its SHA-256 hash is stored).
3. Download `sidequest-<slug>.zip` (or `/downloads/sidequest-fivem.zip`) and extract the `sidequest/` folder into `resources/[standalone]/sidequest/`.
4. Add the exact generated convar snippet to `server.cfg`:
   ```cfg
   set sidequest_server_id <your-server-id>
   set sidequest_endpoint "https://<your-domain>/api/integrations/fivem"
   set sidequest_ingest_key "sq_srv_..."
   ensure sidequest
   ```
5. Run `refresh` and `ensure sidequest` in FXServer console, then click **Test Connection** in **Server Hub → FiveM /sqreport Resource**.

### Player `/sqreport` Flow & Anonymous Tracking
- Players run `/sqreport` in-game to open the NUI dialog (`html/index.html`).
- Submitting sends the payload from client → server (`sidequest:submitIssue`) → HTTPS `POST /api/integrations/fivem` with `x-sidequest-key`.
- SIDEQUEST persists the issue in PostgreSQL (`issues` table), generates a case ID (`SQ-XXXX`) and tracking token (`trk-...` from FiveM ingest, `SQT-...` on web FIXLOOP), and returns `/fixloop?token=trk-...` so players can follow progress or reply anonymously at `/fixloop`.

---

## 3. OBS Studio Desktop Bridge (`SIDEQUEST OBS Bridge`)

### Package Location & Download
- Source: `packages/sidequest-obs-bridge/`
- Dynamic & static download: `GET /api/integrations/obs/download` or `/downloads/sidequest-obs-bridge.zip`
- Note: The downloaded `.zip` archive contains the Electron application **source + automated Windows setup script** (`install-windows.ps1`), not a prebuilt `.exe`. Standalone Windows NSIS installers (`SIDEQUEST-OBS-Bridge-Setup-<version>.exe`) and portable executables (`SIDEQUEST-OBS-Bridge-Portable-<version>.exe`) are compiled and published to GitHub Releases via `.github/workflows/build-obs-bridge-win.yml` (or locally on Windows via `npm run build:win`).

### Architecture & Security
- Electron desktop application targeting Windows 10/11 (structured cleanly for macOS/Linux).
- Pure Node.js RFC 6455 WebSocket + **OBS WebSocket v5** client (`src/obs-ws-v5.js`) connecting strictly to local `127.0.0.1` / `localhost` port `4455`.
- Computes official OBS WebSocket v5 auth challenge response: `Base64(SHA-256(Base64(SHA-256(password + salt)) + challenge))`.
- **Never transmits the OBS local WebSocket password to SIDEQUEST servers.**
- Stores Bridge token and local OBS password using Electron `safeStorage` OS encryption when available (`src/credential-store.js`).
- Outbound HTTPS telemetry (`POST /api/integrations/obs/sync`) pushes scene lists, active program scene, streaming/recording status, and pulls pending challenge/submission alerts.

### Windows Installation (Including Streamers Without Node.js)
1. In **Creator Hub → OBS Bridge & Overlay**, click **Connect / Generate Pairing Code** (`POST /api/integrations/obs`).
2. Download and extract `sidequest-obs-bridge.zip`.
3. Right-click `install-windows.ps1` → **Run with PowerShell** (automatically installs Node.js LTS via Windows `winget` if missing, installs Electron, and prepares `run-bridge.bat`; pass `--build-exe` to build a standalone Windows `.exe`), or run a prebuilt release `.exe` generated via `.github/workflows/build-obs-bridge-win.yml`.
4. Launch `run-bridge.bat` (or the built `.exe`), paste your SIDEQUEST URL and single-use `SQ-XXXX-XXXX` pairing code, and connect to local OBS WebSocket `127.0.0.1:4455`.
5. Add `/overlay/obs/<your-overlay-token>` in OBS Studio under **Sources → + → Browser** (`1920x1080`).

---

## 4. Blender 4.2+ Extension (`SIDEQUEST CONNECT`)

### Package Location & Download
- Source: `packages/sidequest-blender-extension/`
- Extension ZIP: `GET /api/integrations/blender/extension-download` or `/downloads/sidequest-blender-extension.zip`
- `blender_manifest.toml` is placed directly at the archive root to satisfy Blender 4.2+ `Extensions → Install from Disk...`.

### Command-Line Validation (Blender 4.2+)
```bash
blender --command extension validate sidequest-blender-extension.zip
blender --command extension install-file -r user_default -e sidequest-blender-extension.zip
blender --background --python-expr "import bpy, addon_utils; addon_utils.enable('bl_ext.user_default.sidequest_connect'); print(bpy.ops.sidequest.run_asset_qa())"
```

### OAuth 2.0 PKCE + Explicit Consent Publish
- Click **Connect SIDEQUEST Account** inside Blender (`N-panel → SIDEQUEST`).
- The add-on generates an S256 PKCE verifier/challenge, binds a loopback listener on `127.0.0.1:<port>/callback`, and opens `/auth/blender/authorize`.
- Upon approval, `/api/integrations/blender/oauth/authorize` issues a single-use code (`sq_blcode_...`) exchanged at `/api/integrations/blender/oauth/token` for an opaque token stored hashed in `blender_sessions`.
- **Static QA Inspector (`qa_inspector.py`)**: Inspects `bpy.data` objects, polygon/triangle counts, non-applied transforms, missing UV maps, and external textures cleanly without side effects.
- **Explicit Consent Uploads**: Uploads via `/api/integrations/blender/upload` default to `visibility: 'private'` and `publishApproved: false`, requiring explicit creator confirmation before public listing or download (`GET /api/integrations/blender/download/[versionId]`).

---

## 5. YouTube Data API v3 & Caption Search

### Scope Limitations (`youtube.readonly`)
- `youtube.readonly` strictly authorizes `channels.list`, `playlistItems.list`, `videos.list`, and `search.list`.
- Direct `captions.download` is **NOT authorized** under `youtube.readonly` (requires `youtube.force-ssl` and explicit video owner/editor permissions). Creator-uploaded `.srt` / `.vtt` is the default, intentional transcript ingestion path.

### Google Cloud OAuth2 Setup
1. In Google Cloud Console, enable **YouTube Data API v3**.
2. Create an OAuth 2.0 Web Client and register these **exact** Authorized Redirect URIs:
   - Platform: `https://networkofgta.ai.studio/auth/youtube/callback`
   - Development: `https://ais-dev-qw367as2f774t6grbo7pnw-441981771031.europe-west3.run.app/auth/youtube/callback`
3. Set server-only environment variables (see `.env.example`):
   - `GOOGLE_YOUTUBE_CLIENT_ID`
   - `GOOGLE_YOUTUBE_CLIENT_SECRET`
   - Optional: `YOUTUBE_API_KEY` (for unauthenticated public search fallback)
4. Connect in **Creator Hub → YouTube & Captions**. Refresh tokens are encrypted with AES-256-GCM at rest (`youtube_connections`), auto-refreshed server-side, and revoked via `https://oauth2.googleapis.com/revoke` on Disconnect.
5. Upload `.srt` or `.vtt` caption files (`POST /api/integrations/youtube/transcripts`) for deterministic timestamped cue search returning deep links (`?t=XXs`).
