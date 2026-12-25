fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sq_bridge'
author 'SIDEQUEST NETWORK'
description 'Free, open-source (MIT) read-only FXServer bridge for heartbeat, server identity, basic health, resource metadata, and authorized diagnostics. Zero secrets, zero remote commands, zero license locks.'
version '1.0.0'

shared_scripts {
    'config.lua'
}

server_scripts {
    'server.lua'
}
