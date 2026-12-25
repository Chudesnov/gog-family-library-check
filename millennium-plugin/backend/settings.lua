--- The token, kept in <Steam>/config/gog-family-library-check/settings.json.
--- Not in millennium.config: Millennium pushes that to the UI, and the token must stay here.

local fs         = require("fs")
local json       = require("json")
local millennium = require("millennium")
local utils      = require("utils")

local M = {}

local function dir()
    return fs.join(millennium.steam_path(), "config", "gog-family-library-check")
end

--- @return table settings { token = string|nil }
function M.load()
    local path = fs.join(dir(), "settings.json")
    if not fs.exists(path) then return {} end
    local ok, data = pcall(function() return json.decode(utils.read_file(path)) end)
    if not ok or type(data) ~= "table" then return {} end
    return { token = type(data.token) == "string" and data.token or nil }
end

--- An empty token keeps the saved one.
--- @return string|nil error code
function M.save(token)
    token = tostring(token or ""):match("^%s*(.-)%s*$")
    if token == "" then
        token = M.load().token
        if not token then return "need_token" end
    elseif not token:match("^[%w%-_]+$") then
        return "bad_token"
    end
    local ok, written = pcall(function()
        if not fs.exists(dir()) then fs.create_directories(dir()) end
        return utils.write_file(fs.join(dir(), "settings.json"), json.encode({ token = token }))
    end)
    if not ok or written == false then return "write_failed" end
    return nil
end

return M
