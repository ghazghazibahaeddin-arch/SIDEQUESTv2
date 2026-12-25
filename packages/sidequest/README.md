# SIDEQUEST FiveM Resource (`sidequest`)

Official CfxLua resource connecting your FXServer to **SIDEQUEST NETWORK** (https://networkofgta.ai.studio).

## Installation
1. Extract this archive so the folder is named `sidequest` inside your server's `resources/` directory:
   `resources/[standalone]/sidequest/fxmanifest.lua`
2. Add the following lines to your `server.cfg`:
```cfg
# SIDEQUEST NETWORK FiveM Integration (your-server-slug)
# Recommended: keep your API key in server.cfg convar (never shared with clients)
set sidequest_server_id 0
set sidequest_endpoint "https://networkofgta.ai.studio/api/integrations/fivem"
set sidequest_ingest_key "PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE"
ensure sidequest
```
3. Run `refresh` and `ensure sidequest` in your FXServer console.
4. Return to **SIDEQUEST → Server Hub** and click **Test Connection** to confirm the live heartbeat.

## Player Command
Players type `/sqreport` in-game to open the NUI report modal, select a category, describe the issue, and receive a real tracking case ID (`SQ-XXXX`) and tracking URL.

## Security & Privacy
- `ServerConfig.IngestKey` and `sidequest_ingest_key` live strictly in server-side scripts/convars and are **never** sent to FiveM clients or NUI JavaScript.
- `Config.CollectRawIdentifiers` defaults to `false`.
- `Config.IncludeMapCoords` defaults to `false`.
