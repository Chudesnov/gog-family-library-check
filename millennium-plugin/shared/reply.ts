/** Millennium parses JSON strings returned by Lua on the way here, older versions pass them as is. Throws if it is not an object. */
export function decodeReply(raw: unknown): Record<string, any> {
	const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
	if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('unexpected backend reply');
	return value;
}
