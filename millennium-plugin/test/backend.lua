-- Runs the real backend under luajit with Millennium's modules stubbed.
local cjson = require("cjson")
local TOKEN = string.rep("t", 43)
local files, response, last, logs = {}, nil, nil, {}

local function log(_, message) logs[#logs + 1] = message end
package.preload["json"] = function() return cjson end
package.preload["logger"] = function() return { info = log, warn = log, error = log } end
package.preload["millennium"] = function() return { steam_path = function() return "/steam" end } end
package.preload["fs"] = function()
    return {
        join = function(...) return table.concat({ ... }, "/") end,
        exists = function(path) return files[path] ~= nil end,
        create_directories = function() return true end,
    }
end
package.preload["utils"] = function()
    return {
        read_file = function(path) return files[path] end,
        write_file = function(path, body) files[path] = body; return true end,
    }
end
package.preload["http"] = function()
    return { get = function(url, options)
        last = { url = url, options = options }
        if response == "raise" then error("boom " .. options.headers.Authorization) end
        return response, response == nil and "timeout" or nil
    end }
end
package.path = "backend/?.lua;" .. package.path
require("rpc_functions")

local count = 0
local function eq(actual, expected, name)
    count = count + 1
    if actual ~= expected then error(name .. ": expected " .. tostring(expected) .. ", got " .. tostring(actual), 2) end
end
local function err(raw) return cjson.decode(raw).error end

eq(err(check_game("10")), "not_configured", "no settings")
eq(last, nil, "no request without settings")
for _, url in ipairs({ "http://x.fly.dev", "x.fly.dev", "https://x.fly.dev@evil.com", "https://x.fly.dev/path", "" }) do
    eq(err(save_settings(url, TOKEN)), "bad_url", url)
end
eq(err(save_settings("https://x.fly.dev", "")), "need_token", "first save needs a token")
eq(err(save_settings("https://x.fly.dev", "a\r\nX: y")), "bad_token", "header injection")
eq(cjson.decode(save_settings(" https://X.fly.dev/ ", TOKEN)).ok, true, "save")
eq(cjson.decode(save_settings("https://x.fly.dev", "")).ok, true, "empty token keeps the saved one")
eq(err(save_settings("https://evil.example", "")), "need_token", "a new server needs the token again")

local status = get_status()
eq(status:find(TOKEN, 1, true), nil, "status hides the token")
eq(cjson.decode(status).hasToken, true, "hasToken")
eq(cjson.decode(status).url, "https://x.fly.dev", "url")

for _, id in ipairs({ "abc", "1/../x", "0", "12345678901", "" }) do eq(err(check_game(id)), "bad_appid", id) end

response = { status = 200, body = '{"match":"found"}' }
eq(check_game("10"), response.body, "passes the answer through")
eq(last.url, "https://x.fly.dev/v1/steam/10", "url")
eq(last.options.headers.Authorization, "Bearer " .. TOKEN, "auth header")
eq(last.options.timeout, 5, "timeout")
eq(last.options.follow_redirects, false, "no redirects with the token")

for _, case in ipairs({ { 401, "bad_token" }, { 404, "api" }, { 500, "api" }, { 302, "api" } }) do
    response = { status = case[1], body = "{}" }
    eq(err(check_game("10")), case[2], "status " .. case[1])
end
response = { status = 200, body = "<html>" }
eq(err(check_game("10")), "api", "not JSON")
response = nil
eq(err(check_game("10")), "network", "no network")
response = "raise"
eq(err(check_game("10")), "network", "exception")
files["/steam/config/gog-family-library-check/settings.json"] = "{broken"
eq(err(check_game("10")), "not_configured", "corrupt settings")
eq(table.concat(logs, "\n"):find(TOKEN, 1, true), nil, "token never logged")
print(count .. " backend checks passed")
