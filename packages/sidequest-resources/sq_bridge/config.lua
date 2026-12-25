-- sq_bridge config.lua (MIT License - Free & Open Source)
-- Never put secrets, API keys, or webhooks inside this file.

Config = {}

-- Optional server label displayed inside read-only diagnostics output
Config.ServerLabel = GetConvar('sq_bridge_label', 'FiveM Server')

-- Read-only heartbeat interval in milliseconds (minimum recommended: 30000)
Config.HeartbeatIntervalMs = 60000

-- Print heartbeat summary to server console only when explicitly enabled
Config.LogHeartbeats = GetConvarInt('sq_bridge_log_heartbeats', 0) == 1

-- ACE permission required for authorized in-game/staff diagnostic reads
Config.AcePermission = 'sidequest.bridge.read'

-- Console command name (read-only snapshot)
Config.CommandName = 'sq_bridge_status'

-- Allow listing non-secret resource metadata (name, version, author, state)
Config.IncludeResourceMetadata = true

-- Strictly hardcoded safety guarantees (cannot be overridden at runtime)
Config.AllowRemoteCommands = false
Config.AllowRemoteCodeLoading = false
