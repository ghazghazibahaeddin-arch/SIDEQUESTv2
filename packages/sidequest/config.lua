-- Shared configuration (visible to clients — DO NOT place API keys here)
Config = {}

Config.ServerSlug = 'your-server-slug'
Config.ServerId = 0
Config.ReportCommand = 'sqreport'
Config.Framework = 'auto' -- 'auto' | 'standalone' | 'esx' | 'qbcore' | 'qbox'
Config.AllowAnonymous = true

-- Privacy defaults: disabled unless explicitly enabled by the server owner
Config.IncludeMapCoords = false
Config.CollectRawIdentifiers = false

-- Rate limit & anti-spam controls
Config.ReportCooldownSeconds = 30
Config.HeartbeatIntervalMs = 60000
Config.RequestTimeoutMs = 8000
Config.MaxRetries = 2

Config.Categories = {
    'Gameplay bugs',
    'UI / NUI',
    'Crashes',
    'Economy / Inventory',
    'Vehicle / Map',
    'Other issues'
}

-- FiveM Restart Readiness preflight check configuration.
-- RequiredConvars checks ONLY presence (non-empty); values are never transmitted.
Config.OpsReadiness = {
    Enabled = true,
    Command = 'sqready',
    RequiredResources = { 'oxmysql' },
    OptionalResources = { 'qb-core' },
    RequiredConvars = { 'sv_maxclients' },
    RecommendedConvars = { 'sv_projectName' },
    PublishPublicSummary = false,
    MaxSnapshotResources = 120, -- Validated to range [10..200]; lower values mark check incomplete
}
