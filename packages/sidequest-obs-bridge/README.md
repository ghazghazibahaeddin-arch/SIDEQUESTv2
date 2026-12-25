# SIDEQUEST OBS Bridge

Official local desktop companion connecting **OBS Studio 28+ (WebSocket v5)** to **SIDEQUEST NETWORK**.

## Package Formats & End-User Distribution (No Node.js Required for `.exe` Releases)
- **Standalone Windows Installers (`.exe`)**: Built for regular streamers without Node.js via `.github/workflows/build-obs-bridge-win.yml` (`npm run build:win`):
  - `SIDEQUEST-OBS-Bridge-Setup-1.0.0.exe` (NSIS guided Windows installer)
  - `SIDEQUEST-OBS-Bridge-Portable-1.0.0.exe` (single-file portable Windows executable)
- **Source + Guided Setup Archive (`sidequest-obs-bridge.zip`)**: Downloaded from **Creator Hub → OBS Bridge & Overlay**. Contains the Electron application source (zero third-party runtime npm dependencies — uses pure Node.js built-ins, RFC 6455 WebSocket, and Electron `safeStorage`) plus `install-windows.ps1`, which automatically installs Node.js LTS via Windows `winget` if absent and prepares `run-bridge.bat` (or builds a local `.exe` when run with `--build-exe`).

## Security Architecture
- Connects strictly to local OBS WebSocket (`127.0.0.1:4455` / `localhost`). Never exposes port `4455` to the internet.
- SIDEQUEST cloud servers never connect inbound to your PC. The Bridge initiates outbound HTTPS telemetry sync using a device-bound bearer token (`sq_obs_*`, stored SHA-256 hashed server-side).
- Your local OBS WebSocket password is stored in your OS encrypted credential store (`safeStorage` / Windows DPAPI) and is **never** transmitted to SIDEQUEST servers.
- Optional **Scene & Source Controls** require BOTH an explicit local opt-in checkbox inside the Bridge app and per-scene/per-source allowlists configured in SIDEQUEST Creator Hub. Only `switch_scene`, `set_source_visibility`, and `refresh_browser_source` are permitted.

## End-to-End Streamer Setup Guide
1. **Install & Configure OBS Studio 28+**:
   - Open OBS Studio → **Tools → WebSocket Server Settings**.
   - Check **Enable WebSocket Server**, confirm port `4455`, and set a strong **Server Password**.
2. **Install SIDEQUEST OBS Bridge**:
   - **Option A (Prebuilt Release `.exe`)**: Download `SIDEQUEST-OBS-Bridge-Setup-1.1.0.exe` (or the Portable `.exe`) from GitHub Releases and launch it.
   - **Option B (`sidequest-obs-bridge.zip`)**: Extract the zip, right-click `install-windows.ps1` → **Run with PowerShell** (installs Node.js LTS via `winget` if missing and installs Electron), then double-click `run-bridge.bat`.
3. **Generate Pairing Code in SIDEQUEST**:
   - Sign in at **SIDEQUEST → Creator Hub → OBS Studio & Overlay**, enter your PC name, and click **Connect / Generate Pairing Code** (`SQ-XXXX-XXXX`, valid 10 minutes).
4. **Pair & Connect Local OBS**:
   - Paste your SIDEQUEST URL and pairing code into the Bridge and click **Pair Desktop Bridge**.
   - Enter `127.0.0.1`, port `4455`, and your OBS WebSocket password, then click **Connect Local OBS**.
   - Optionally check **Allow Creator Hub Scene & Source Controls** if you want to switch allowed scenes or toggle allowed sources from Creator Hub.
5. **Customize Overlay & Add Browser Source**:
   - Design one or more Overlay Presets inside **Creator Overlay Studio** (Profile, Live Campaign Progress, Community Events, Leaderboard, Announcements, and SIDEQUEST Alerts).
   - Copy your revocable **Browser Source URL** (`/overlay/obs/[token]`) and add it in OBS under **Sources → + → Browser** (`1920x1080`). Live alerts, campaign joins, and events update automatically via SSE stream with zero manual refresh.
6. **Disconnect & Revoke**:
   - Click **Disconnect Account** in the Bridge or **Revoke / Disconnect Bridge** in SIDEQUEST Creator Hub to immediately revoke active tokens and wipe local credentials.
