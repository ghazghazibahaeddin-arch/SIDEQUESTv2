-- sq_startup_planner server.lua
-- Strictly server-side startup readiness checker. Never prints secret convar values.

local RESOURCE_NAME = GetCurrentResourceName()
local lastReport = nil

local function buildStartupReport()
    local report = {
        resource = RESOURCE_NAME,
        generatedAt = os.date('!%Y-%m-%dT%H:%M:%SZ'),
        required = {},
        recommended = {},
        convars = {},
        summary = {
            missingRequired = 0,
            missingRecommended = 0,
            missingConvars = 0,
        },
    }

    for i = 1, #Config.RequiredResources do
        local name = Config.RequiredResources[i]
        local state = GetResourceState(name)
        report.required[#report.required + 1] = { name = name, state = state, orderIndex = i }
        if state ~= 'started' then
            report.summary.missingRequired = report.summary.missingRequired + 1
        end
    end

    for i = 1, #Config.RecommendedResources do
        local name = Config.RecommendedResources[i]
        local state = GetResourceState(name)
        report.recommended[#report.recommended + 1] = { name = name, state = state }
        if state ~= 'started' then
            report.summary.missingRecommended = report.summary.missingRecommended + 1
        end
    end

    for i = 1, #Config.RequiredConvars do
        local key = Config.RequiredConvars[i]
        local val = GetConvar(key, '')
        local present = (val ~= nil and val ~= '')
        report.convars[#report.convars + 1] = { key = key, present = present }
        if not present then
            report.summary.missingConvars = report.summary.missingConvars + 1
        end
    end

    lastReport = report
    return report
end

local function printSummary(report)
    print(('[%s] Startup check: required_issues=%d recommended_issues=%d missing_convars=%d'):format(
        RESOURCE_NAME,
        report.summary.missingRequired,
        report.summary.missingRecommended,
        report.summary.missingConvars
    ))

    for i = 1, #report.required do
        local item = report.required[i]
        if item.state ~= 'started' then
            print(('^1[%s] REQUIRED NOT STARTED: %s (state=%s)^7'):format(RESOURCE_NAME, item.name, item.state))
        end
    end

    for i = 1, #report.recommended do
        local item = report.recommended[i]
        if item.state ~= 'started' then
            print(('^3[%s] RECOMMENDED NOT STARTED: %s (state=%s)^7'):format(RESOURCE_NAME, item.name, item.state))
        end
    end

    for i = 1, #report.convars do
        local item = report.convars[i]
        if not item.present then
            print(('^3[%s] CONVAR MISSING: %s (value redacted)^7'):format(RESOURCE_NAME, item.key))
        end
    end
end

local function runCheck()
    local report = buildStartupReport()
    printSummary(report)
    if Config.SaveSnapshotToDisk then
        SaveResourceFile(RESOURCE_NAME, Config.SnapshotFileName, json.encode(report), -1)
    end
    return report
end

CreateThread(function()
    if not Config.AutoRunOnBoot then
        return
    end
    Wait(Config.BootDelayMs)
    runCheck()
end)

RegisterCommand(Config.CommandName, function(src)
    if src > 0 and not IsPlayerAceAllowed(src, Config.AcePermission) then
        return
    end
    runCheck()
end, true)

exports('GetLastStartupReport', function()
    return lastReport
end)

exports('RunStartupCheck', function()
    return runCheck()
end)
