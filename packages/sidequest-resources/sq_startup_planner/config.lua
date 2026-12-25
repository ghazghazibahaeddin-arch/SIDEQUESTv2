-- sq_startup_planner configuration (safe for editing; NEVER place secrets here)
Config = {}

Config.AutoRunOnBoot = true
Config.BootDelayMs = 3500
Config.AcePermission = 'sidequest.startup.admin'
Config.CommandName = 'sqstartup'
Config.SnapshotFileName = 'last_boot_snapshot.json'
Config.SaveSnapshotToDisk = false

-- Expected resources checked in boot order
Config.RequiredResources = {
    'mapmanager',
    'spawnmanager',
    'sessionmanager',
}

-- Optional resources reported as warnings if stopped
Config.RecommendedResources = {
    'oxmysql',
    'ox_lib',
}

-- Convar NAMES only (values are NEVER printed or exported)
Config.RequiredConvars = {
    'sv_hostname',
    'sv_maxclients',
}
