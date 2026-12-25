SidequestAdapters = SidequestAdapters or {}

function SidequestAdapters.GetQbMetadata()
    if GetResourceState('qbx_core') == 'started' then
        return { framework = 'Qbox', resource = 'qbx_core' }
    end
    if GetResourceState('qb-core') == 'started' then
        return { framework = 'QBCore', resource = 'qb-core' }
    end
    return nil
end
