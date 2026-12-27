// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appIdOf, BLOCK_ID, run } from '../webview/block';

const URL_ = 'https://store.steampowered.com/app/1091500/Cyberpunk_2077/';
const answer = (over = {}) => JSON.stringify({
	match: 'found', reason: null, ownedByMe: false, ownedByPartner: true, partnerName: '<img src=x>', myUpdatedAt: new Date().toISOString(), partnerUpdatedAt: new Date().toISOString(),
	store: 'available', title: 'Cyberpunk 2077', price: 393, basePrice: 1310, currency: 'CZK', url: 'https://www.gog.com/en/game/cyberpunk_2077', ...over,
});
const OWNED = answer();
const block = () => document.getElementById(BLOCK_ID)!;

beforeEach(() => {
	document.documentElement.removeAttribute('data-gog-owned');
	document.documentElement.lang = 'ru';
	document.body.innerHTML = '<div id="col"><div id="game_area_purchase"><div class="game_area_purchase_game_wrapper" id="buy"></div></div></div>';
});

it('reads the appid only on app pages', () => {
	expect(appIdOf(URL_)).toBe('1091500');
	expect(appIdOf('https://store.steampowered.com/app/10?snr=1')).toBe('10');
	for (const url of ['https://store.steampowered.com/bundle/10/', 'https://store.steampowered.com/', 'https://steamcommunity.com/app/10', 'https://store.steampowered.com/app/10x']) expect(appIdOf(url)).toBe(null);
});

it('puts the block before the purchase box and leaves the rest alone', async () => {
	await run(document, URL_, async () => JSON.parse(OWNED)); // Millennium hands over an object
	expect(block().parentElement?.id).toBe('game_area_purchase');
	expect(block().nextElementSibling?.id).toBe('buy');
	expect(block().querySelector('img')).toBe(null);
	expect(block().textContent).toContain('<img src=x>');
});

it('leaves the GOG offer to the public extension', async () => {
	await run(document, URL_, async () => answer({ ownedByPartner: false }));
	expect(block().textContent).toBe('Нет в ваших библиотеках GOG');
	expect(block().querySelector('a')).toBe(null);
});

it('stays under the card of the public extension, whichever loads first', async () => {
	const area = document.getElementById('game_area_purchase')!;
	const addCard = () => area.insertAdjacentHTML('afterbegin', '<div class="gog-card"></div>');
	const order = () => [...area.children].map((el) => el.id || el.className);
	addCard();
	await run(document, URL_, async () => OWNED);
	expect(order()).toEqual(['gog-card', BLOCK_ID, 'buy']);
	area.querySelector('.gog-card')!.remove();
	addCard();
	expect(order()).toEqual(['gog-card', BLOCK_ID, 'buy']);
});

describe('the mark for the public extension', () => {
	const mark = () => document.documentElement.getAttribute('data-gog-owned');

	it.each([
		['mine', async () => answer({ ownedByMe: true, ownedByPartner: false }), 'yes'],
		['of both', async () => answer({ ownedByMe: true }), 'yes'],
		["only the partner's", async () => OWNED, 'yes'],
		['of nobody', async () => answer({ ownedByPartner: false }), null],
		['not known', async () => '{"error":"bad_token"}', null],
	])('holds the card while checking, then says whether the family has the game: %s', async (_, check, expected) => {
		const done = run(document, URL_, check);
		expect(mark()).toBe('checking');
		await done;
		expect(mark()).toBe(expected);
	});

	it('lets the card go after both timeouts', async () => {
		await run(document, URL_, () => new Promise(() => {}), 5);
		expect(mark()).toBe(null);
	});

	it('is not set when nothing is checked', async () => {
		document.body.insertAdjacentHTML('afterbegin', '<div class="game_area_bubble"></div>');
		const done = run(document, URL_, vi.fn());
		expect(mark()).toBe(null);
		await done;
		expect(mark()).toBe(null);
	});
});

describe('next to the Steam Family notice', () => {
	const notice = () => document.querySelector<HTMLElement>('.game_purchase_area_owned_by_family')!;
	beforeEach(() => {
		document.getElementById('buy')!.innerHTML = '<div class="package_in_library_flag in_family_library"><span>In Steam Family Library</span></div>';
		document.getElementById('buy')!.insertAdjacentHTML('beforebegin', '<div class="game_purchase_area_owned_by_family"><div class="family_info"><p>In family</p></div></div>');
	});

	it.each([
		['not owned', async () => answer({ ownedByPartner: false }), 'none'],
		['not on GOG', async () => answer({ ownedByPartner: false, match: 'not_found' }), 'none'],
		['an error', async () => '{"error":"network"}', 'unknown'],
	])('never adds anything for %s, not even while checking', async (_, check, kind) => {
		const changed = vi.fn();
		const observer = new MutationObserver(changed);
		observer.observe(document.body, { childList: true, subtree: true, attributes: true });
		expect(await run(document, URL_, check)).toBe(`${kind}, not shown next to the Steam Family notice`);
		await new Promise((resolve) => setTimeout(resolve, 5));
		observer.disconnect();
		expect(changed).not.toHaveBeenCalled();
	});

	it('says both in its one line and adds a second label when the game is on GOG too', async () => {
		const done = run(document, URL_, async () => OWNED);
		expect(block()).toBe(null);
		expect(await done).toBe('owned');
		expect(notice().textContent).toBe('Уже есть в семье Steam и на GOG (у <img src=x>)');
		expect(notice().querySelector('img')).toBe(null);
		expect(document.querySelector('.package_in_library_flag')!.textContent).toBe('In Steam Family LibraryВ семейной библиотеке GOG');
	});
});

it('asks once more by itself after a timeout', async () => {
	const check = vi.fn<(id: string) => Promise<string>>().mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(OWNED);
	const seen: string[] = [];
	const observer = new MutationObserver(() => seen.push(block().textContent!));
	observer.observe(document.body, { childList: true, subtree: true });
	await run(document, URL_, check, 20);
	await new Promise((resolve) => setTimeout(resolve, 5));
	observer.disconnect();
	expect(seen.length).toBeGreaterThan(0);
	expect(seen.join()).not.toContain('неизвестно'); // no error flash before the retry
	expect(check).toHaveBeenCalledTimes(2);
	expect(block().textContent).toContain('Уже есть');
});

it('then gives up, retries on click, never duplicates', async () => {
	const never = new Promise<string>(() => {});
	const check = vi.fn<(id: string) => Promise<string>>().mockReturnValueOnce(never).mockReturnValueOnce(never).mockResolvedValueOnce(OWNED);
	const done = run(document, URL_, check, 20);
	expect(block().textContent).toContain('проверяю');
	await done;
	expect(check).toHaveBeenCalledTimes(2);
	expect(block().textContent).toContain('неизвестно');
	block().querySelector('button')!.click();
	await vi.waitFor(() => expect(block().textContent).toContain('Уже есть'));
	expect(document.querySelectorAll(`#${BLOCK_ID}`).length).toBe(1);
});

it('a backend exception is "unknown"', async () => {
	await run(document, URL_, () => { throw new Error('no backend'); });
	expect(block().textContent).toContain('неизвестно');
});

it('DLC and soundtrack pages are "unknown" without a request', async () => {
	document.body.insertAdjacentHTML('afterbegin', '<div class="game_area_bubble game_area_soundtrack_bubble "></div>');
	const check = vi.fn();
	await run(document, URL_, check);
	expect(check).not.toHaveBeenCalled();
	expect(block().textContent).toContain('неизвестно');
});

it('falls back to a neighbour, and draws nothing without one', async () => {
	document.body.innerHTML = '<div class="game_area_comingsoon"></div>';
	expect(await run(document, URL_, async () => OWNED)).toBe('owned');
	expect(block().nextElementSibling?.className).toBe('game_area_comingsoon');
	document.body.innerHTML = '<div id="game_area_purchase"><p></p></div>';
	await run(document, URL_, async () => OWNED);
	expect(block().nextElementSibling?.tagName).toBe('P');
	document.body.innerHTML = '<p></p>';
	expect(await run(document, URL_, async () => OWNED)).toBe(null);
});

it('speaks the language of the page', async () => {
	document.documentElement.lang = 'en';
	await run(document, URL_, async () => OWNED);
	expect(block().textContent).toContain('Already on GOG');
	expect(block().textContent).not.toMatch(/[а-яё]/i);
	document.documentElement.lang = 'cs';
	document.getElementById(BLOCK_ID)!.remove();
	await run(document, URL_, async () => '{"error":"network"}');
	expect(block().textContent).toContain('API unavailable');
	expect(block().lang).toBe('en');
});
