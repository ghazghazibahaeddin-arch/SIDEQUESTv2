-- SERVER-ONLY CONFIGURATION
-- FiveM never sends server_scripts to clients.
-- You may also set this via server.cfg convars:
--   set sidequest_ingest_key "sq_srv_..."
--   set sidequest_endpoint "https://YOUR_SIDEQUEST_DOMAIN/api/integrations/fivem"

ServerConfig = {}

ServerConfig.IngestEndpoint = 'https://YOUR_SIDEQUEST_DOMAIN/api/integrations/fivem'
ServerConfig.IngestKey = 'PASTE_YOUR_ONE_TIME_SIDEQUEST_API_KEY_HERE'
ServerConfig.PublicBaseUrl = 'https://YOUR_SIDEQUEST_DOMAIN'
