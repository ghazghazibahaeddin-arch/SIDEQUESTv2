fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sidequest'
description 'Official SIDEQUEST NETWORK FiveM resource: in-game /sqreport NUI & server diagnostics heartbeat'
author 'SIDEQUEST NETWORK'
version '1.2.0'

ui_page 'html/index.html'

files {
    'html/index.html',
    'html/style.css',
    'html/app.js'
}

shared_scripts {
    'config.lua',
    'adapters/standalone.lua',
    'adapters/esx.lua',
    'adapters/qbcore.lua'
}

client_script 'client.lua'

-- Strictly server-side scripts: secrets are NEVER transmitted to game clients
server_scripts {
    'server_config.lua',
    'server.lua'
}
