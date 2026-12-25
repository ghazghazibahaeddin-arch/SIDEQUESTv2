fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sq_event_guard'
author 'SIDEQUEST NETWORK'
description 'Server-side event cooldown, source validation, ACE guard, and violation policy middleware library.'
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
