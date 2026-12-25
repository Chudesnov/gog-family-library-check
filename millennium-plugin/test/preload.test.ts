// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { BLOCK_ID } from '../webview/block';
import main from '../webview/preload';

const answer = {
	match: 'found', reason: null, ownedByMe: false, ownedByPartner: true, partnerName: 'Liza', myUpdatedAt: new Date().toISOString(),
	partnerUpdatedAt: new Date().toISOString(), store: 'available', price: 1, currency: 'CZK', url: null,
};

it('works inside a frame, as the Steam client may show the store, and leaves a trace in the log', async () => {
	(window as any).happyDOM.setURL('https://store.steampowered.com/app/1336490/Against_the_Storm/');
	document.documentElement.lang = 'en';
	document.body.innerHTML = '<div><div id="game_area_purchase"></div></div>';
	vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);
	vi.stubGlobal('backend', { check_game: async () => answer });
	const log = vi.spyOn(console, 'log').mockImplementation(() => {});
	await main();
	expect(document.getElementById(BLOCK_ID)!.textContent).toBe('Already on GOG: Liza owns itIn GOG family library');
	expect(log.mock.calls.flat()).toEqual(['app 1336490: started in a frame', 'app 1336490: owned']);
});
