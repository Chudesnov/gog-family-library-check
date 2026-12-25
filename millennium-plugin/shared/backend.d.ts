/** Lua functions marked ---@ffi in backend/rpc_functions.lua. Read the replies with decodeReply(). */
declare const backend: {
	check_game(appid: string): Promise<unknown>;
	get_status(): Promise<unknown>;
	save_settings(url: string, token: string): Promise<unknown>;
};
