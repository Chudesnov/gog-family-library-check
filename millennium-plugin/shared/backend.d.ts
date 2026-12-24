/** Lua functions marked ---@ffi in backend/rpc_functions.lua. */
declare const backend: {
	check_game(appid: string): Promise<string>;
	get_status(): Promise<string>;
	save_settings(url: string, token: string): Promise<string>;
};
