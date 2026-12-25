// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Same as Millennium's lua_interop.cc: strings that hold JSON arrive parsed.
for (const [name, wire, language, placeholder, done] of [
	['parsed', JSON.parse, 'russian', 'сохранён', 'Сохранено'],
	['raw', (s: string) => s, 'czech', 'saved', 'Saved'],
] as const) {
	it(`settings load and save with ${name} replies`, async () => {
		const save_settings = vi.fn(async () => wire('{"ok":true}'));
		vi.stubGlobal('backend', { get_status: async () => wire('{"url":"https://x.fly.dev","hasToken":true}'), save_settings });
		vi.stubGlobal('SteamClient', { Settings: { GetCurrentLanguage: async () => language } });
		const { default: plugin } = await import('../frontend/index');
		const host = document.createElement('div');
		await act(async () => createRoot(host).render((plugin as any)().content));
		expect(host.querySelector<HTMLInputElement>('[type=url]')!.value).toBe('https://x.fly.dev');
		expect(host.querySelector<HTMLInputElement>('[type=password]')!.placeholder).toContain(placeholder);
		await act(async () => host.querySelector('button')!.click());
		expect(save_settings).toHaveBeenCalledWith('https://x.fly.dev', '');
		expect(host.textContent).toContain(done);
	});
}
