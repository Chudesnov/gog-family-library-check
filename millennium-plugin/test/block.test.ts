// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { appIdOf, BLOCK_ID, run } from '../webview/block';

const URL_ = 'https://store.steampowered.com/app/1091500/Cyberpunk_2077/';
const SALE = JSON.stringify({
	match: 'found', reason: null, ownedByMe: false, ownedByPartner: false, partnerName: '<img src=x>', title: 'Cyberpunk <img src=x> 2077', basePrice: 1310, myUpdatedAt: null, partnerUpdatedAt: null,
	store: 'available', price: 393, currency: 'CZK', url: 'https://www.gog.com/en/game/cyberpunk_2077',
});
const block = () => document.getElementById(BLOCK_ID)!;

beforeEach(() => {
	document.documentElement.lang = 'en';
	document.body.innerHTML = '<div id="col"><div id="game_area_purchase"><button id="buy">Buy</button></div></div>';
});

it('reads the appid only on app pages', () => {
	expect(appIdOf(URL_)).toBe('1091500');
	expect(appIdOf('https://store.steampowered.com/app/10?snr=1')).toBe('10');
	for (const url of ['https://store.steampowered.com/bundle/10/', 'https://store.steampowered.com/', 'https://steamcommunity.com/app/10', 'https://store.steampowered.com/app/10x']) expect(appIdOf(url)).toBe(null);
});

it('puts the block first in the purchase area and leaves the rest alone', async () => {
	await run(document, URL_, async () => JSON.parse(SALE)); // Millennium hands over an object
	expect(block().parentElement?.id).toBe('game_area_purchase');
	expect(block().nextElementSibling?.id).toBe('buy');
	expect(document.getElementById('buy')).toBeTruthy();
	expect(block().querySelector('a')!.getAttribute('href')).toBe('steam://openurl_external/https://www.gog.com/en/game/cyberpunk_2077');
	expect(block().querySelector('img')).toBe(null);
	expect(block().textContent).toContain('<img src=x>');
	expect(block().textContent).toContain('-70%');
});

it('asks once more by itself after a timeout', async () => {
	const check = vi.fn<(id: string) => Promise<string>>().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(SALE);
	const seen: string[] = [];
	const observer = new MutationObserver(() => seen.push(block().textContent!));
	observer.observe(document.body, { childList: true, subtree: true });
	await run(document, URL_, check, 20);
	await new Promise((resolve) => setTimeout(resolve, 5));
	observer.disconnect();
	expect(seen.length).toBeGreaterThan(0);
	expect(seen.join()).not.toContain('unknown'); // no error flash before the retry
	expect(check).toHaveBeenCalledTimes(2);
	expect(block().textContent).toContain('Buy');
});

it('then gives up, retries on click, never duplicates', async () => {
	const never = new Promise<string>(() => {});
	const check = vi.fn<(id: string) => Promise<string>>().mockReturnValueOnce(never).mockReturnValueOnce(never).mockResolvedValueOnce(SALE);
	const done = run(document, URL_, check, 20);
	expect(block().textContent).toContain('checking');
	await done;
	expect(check).toHaveBeenCalledTimes(2);
	expect(block().textContent).toContain('unknown');
	block().querySelector('button')!.click();
	await vi.waitFor(() => expect(block().textContent).toContain('Buy'));
	expect(document.querySelectorAll(`#${BLOCK_ID}`).length).toBe(1);
});

it('a backend exception is "unknown"', async () => {
	await run(document, URL_, () => { throw new Error('no backend'); });
	expect(block().textContent).toContain('unknown');
});

it('DLC and soundtrack pages are "unknown" without a request', async () => {
	document.body.insertAdjacentHTML('afterbegin', '<div class="game_area_bubble game_area_soundtrack_bubble "></div>');
	const check = vi.fn();
	await run(document, URL_, check);
	expect(check).not.toHaveBeenCalled();
	expect(block().textContent).toContain('unknown');
});

it('falls back to a neighbour, and draws nothing without one', async () => {
	document.body.innerHTML = '<div class="game_area_comingsoon"></div>';
	expect(await run(document, URL_, async () => SALE)).toBe('sale');
	expect(block().nextElementSibling?.className).toBe('game_area_comingsoon');
	document.body.innerHTML = '<p></p>';
	expect(await run(document, URL_, async () => SALE)).toBe(null);
});

it('speaks the language of the page', async () => {
	document.documentElement.lang = 'en';
	await run(document, URL_, async () => SALE);
	for (const text of ['Buy ', 'DRM-free version', 'Open on GOG']) expect(block().textContent).toContain(text);
	document.documentElement.lang = 'ru';
	await run(document, URL_, async () => SALE);
	expect(block().textContent).toContain('Версия без DRM');
	document.documentElement.lang = 'cs';
	document.getElementById(BLOCK_ID)!.remove();
	await run(document, URL_, async () => '{"error":"network"}');
	expect(block().textContent).toContain('API unavailable');
	expect(block().lang).toBe('en');
});
