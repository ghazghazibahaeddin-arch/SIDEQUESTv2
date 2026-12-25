-- sq_event_guard configuration (NEVER put secrets or webhook URLs here)
Config = {}

Config.DefaultCooldownMs = 1500
Config.MaxViolationHistory = 200
Config.AdminAcePermission = 'sidequest.guard.admin'
Config.CommandName = 'sqguard'

-- Action policy: 'log' (recommended default) | 'drop' (only after careful staging tuning)
Config.ActionOnThreshold = 'log'
Config.ViolationThreshold = 10
Config.WebhookConvarName = 'sidequest_guard_webhook'
