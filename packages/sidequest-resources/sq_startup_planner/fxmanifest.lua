fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sq_startup_planner'
author 'SIDEQUEST NETWORK'
description 'Standalone server boot dependency planner, export readiness validator, and convar presence checker.'
version '1.0.0-alpha.1'

shared_scripts {
    'config.lua'
}

server_scripts {
    'server.lua'
}

client_scripts {
    'client.lua'
}

escrow_ignore {
    'config.lua',
    'README.md'
}
