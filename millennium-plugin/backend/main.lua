local logger     = require("logger")
local millennium = require("millennium")

-- Defines the ---@ffi globals.
require("rpc_functions")

return {
    on_load = function()
        logger:info("Loaded with Millennium " .. millennium.version())
        millennium.ready()
    end,
    on_unload = function() end,
    on_frontend_loaded = function() end,
}
