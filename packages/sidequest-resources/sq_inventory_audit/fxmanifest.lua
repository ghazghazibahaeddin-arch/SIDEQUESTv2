fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'sq_inventory_audit'
author 'SIDEQUEST NETWORK'
description 'Server-side economy and inventory reconciliation ledger with anomaly detection and duplicate idempotency checks.'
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
