SidequestAdapters = SidequestAdapters or {}

function SidequestAdapters.DetectFramework()
    if Config.Framework and Config.Framework ~= 'auto' then
        return Config.Framework
    end
    if GetResourceState('qbx_core') == 'started' then
        return 'Qbox'
    end
    if GetResourceState('qb-core') == 'started' then
        return 'QBCore'
    end
    if GetResourceState('es_extended') == 'started' then
        return 'ESX'
    end
    return 'Standalone'
end
