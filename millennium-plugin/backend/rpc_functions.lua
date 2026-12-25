--- Functions callable from the store page and the settings panel.
--- None of them returns the token.

local api_url  = require("api_url")
local http     = require("http")
local json     = require("json")
local logger   = require("logger")
local settings = require("settings")

local TIMEOUT_SECONDS = 10

local function failure(code)
    return json.encode({ error = code })
end

---@ffi
--- The API's answer for one Steam app as JSON, or {"error": code}.
---@param appid string
---@return string
function check_game(appid)
    appid = tostring(appid)
    if not appid:match("^[1-9]%d*$") or #appid > 10 then return failure("bad_appid") end

    local config = settings.load()
    if not config.token then return failure("not_configured") end

    -- pcall: an exception must not reach the page or the log with request details.
    local ok, res = pcall(http.get, api_url .. "/v1/steam/" .. appid, {
        headers = { Authorization = "Bearer " .. config.token },
        timeout = TIMEOUT_SECONDS,
        follow_redirects = false,
    })
    if not ok or type(res) ~= "table" then
        logger:warn("API request failed")
        return failure("network")
    end
    if res.status == 401 then return failure("bad_token") end
    if res.status ~= 200 then
        logger:warn("API status " .. tostring(res.status))
        return failure("api")
    end
    local parsed, body = pcall(json.decode, res.body)
    if not parsed or type(body) ~= "table" then return failure("api") end
    return res.body
end

---@ffi
--- {"hasToken": boolean}
---@return string
function get_status()
    local config = settings.load()
    return json.encode({ hasToken = config.token ~= nil })
end

---@ffi
--- {"ok": true} or {"error": code}
---@param token string empty keeps the saved one
---@return string
function save_settings(token)
    local err = settings.save(token)
    if err then return failure(err) end
    return json.encode({ ok = true })
end
