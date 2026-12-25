local nuiOpen = false

local function closeReportUi()
    if not nuiOpen then return end
    nuiOpen = false
    SetNuiFocus(false, false)
    SendNUIMessage({ action = 'close' })
end

RegisterCommand(Config.ReportCommand, function()
    if nuiOpen then
        closeReportUi()
        return
    end
    nuiOpen = true
    SetNuiFocus(true, true)
    SendNUIMessage({
        action = 'open',
        command = Config.ReportCommand,
        categories = Config.Categories,
        serverSlug = Config.ServerSlug,
        includeMapCoords = Config.IncludeMapCoords
    })
end, false)

RegisterNUICallback('close', function(_, cb)
    closeReportUi()
    cb({ ok = true })
end)

RegisterNUICallback('submitReport', function(data, cb)
    local category = tostring(data and data.category or 'Gameplay bugs')
    local description = tostring(data and data.description or ''):gsub('^%s+', ''):gsub('%s+$', '')
    local resourceName = tostring(data and data.resourceName or ''):gsub('^%s+', ''):gsub('%s+$', '')
    local reproSteps = tostring(data and data.reproductionSteps or ''):gsub('^%s+', ''):gsub('%s+$', '')

    if #description < 10 or #description > 1500 then
        cb({ ok = false, error = 'Please describe the issue (10 to 1500 characters).' })
        return
    end

    local coords = ''
    if Config.IncludeMapCoords then
        local ped = PlayerPedId()
        if ped and ped ~= 0 then
            local pos = GetEntityCoords(ped)
            coords = string.format('X: %.1f, Y: %.1f, Z: %.1f', pos.x, pos.y, pos.z)
        end
    end

    TriggerServerEvent('sidequest:submitIssue', {
        category = category,
        description = description,
        resourceName = resourceName,
        reproductionSteps = reproSteps,
        mapLocation = coords
    })
    cb({ ok = true })
end)

RegisterNetEvent('sidequest:reportResult', function(result)
    SendNUIMessage({
        action = 'result',
        ok = result and result.ok == true,
        referenceCode = result and result.referenceCode or nil,
        trackingUrl = result and result.trackingUrl or nil,
        error = result and result.error or nil
    })
end)

AddEventHandler('onResourceStop', function(resName)
    if resName == GetCurrentResourceName() and nuiOpen then
        SetNuiFocus(false, false)
        nuiOpen = false
    end
end)
