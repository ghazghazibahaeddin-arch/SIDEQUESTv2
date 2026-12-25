SidequestAdapters = SidequestAdapters or {}

function SidequestAdapters.GetEsxMetadata()
    if GetResourceState('es_extended') ~= 'started' then
        return nil
    end
    return { framework = 'ESX', resource = 'es_extended' }
end
