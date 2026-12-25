-- sq_inventory_audit configuration (safe for editing; zero secrets)
Config = {}

Config.MaxLedgerEntries = 500
Config.MaxAnomalyEntries = 150
Config.AdminAcePermission = 'sidequest.economy.admin'
Config.CommandName = 'sqaudit'

-- Thresholds per asset type for flagging large single deltas for staff review
Config.AnomalyThresholds = {
    cash = 50000,
    bank = 250000,
    default_item = 25,
}
