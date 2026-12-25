import { langOf, TEXTS } from '../shared/texts';
import { toView, unknownView, type View } from '../shared/view';

export const BLOCK_ID = 'gog-family-library-check';
export const TIMEOUT_MS = 5000;
/** 16px icons drawn here, so nothing is loaded and Steam's own files are not relied on. */
const ICONS: Record<Exclude<View['kind'], 'sale'> | 'loading', { color: string; path: string }> = {
	owned: { color: '#a3cf06', path: 'M2.5 8.5l3.5 3.5 7.5-8' },
	none: { color: '#acb2b8', path: 'M3 3l10 10M13 3L3 13' },
	unknown: { color: '#d9a441', path: 'M5 5.5a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.7M8 13.5h.01' },
	loading: { color: '#acb2b8', path: 'M3 8h.01M8 8h.01M13 8h.01' },
};

export const appIdOf = (url: string) =>
	/^https:\/\/store\.steampowered\.com\/app\/([1-9]\d*)(?:[/?#]|$)/.exec(url)?.[1] ?? null;

/** The store's own language, so the block always matches the page. */
const pageLang = (doc: Document) => langOf(doc.documentElement.lang);
const textsOf = (doc: Document) => TEXTS[pageLang(doc)];

/** Steam marks DLC, soundtrack and similar pages with a bubble above the title. */
const isExtra = (doc: Document) => doc.querySelector('.game_area_bubble, .game_area_dlc_bubble, .game_area_soundtrack_bubble') !== null;

/** Inside the purchase area, where Steam puts its own notices; pages without one fall back to neighbours. */
function insert(doc: Document, block: HTMLElement): boolean {
	const area = doc.querySelector('#game_area_purchase, .game_area_purchase');
	if (area) {
		area.prepend(block);
		return true;
	}
	const neighbour = doc.querySelector('.game_area_purchase_game_wrapper') ?? doc.querySelector('.game_area_comingsoon') ?? doc.querySelector('#game_area_description');
	neighbour?.before(block);
	return !!neighbour;
}

function icon(doc: Document, kind: keyof typeof ICONS): Element {
	const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
	const attributes = {
		viewBox: '0 0 16 16', width: '16', height: '16', fill: 'none', stroke: ICONS[kind].color,
		'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
	};
	for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
	svg.style.cssText = 'position:absolute;inset-inline-start:15px;top:12px;';
	path.setAttribute('d', ICONS[kind].path);
	svg.append(path);
	return svg;
}

const NOTICE = 'position:relative;box-sizing:border-box;min-height:40px;margin-bottom:4px;padding:12px 16px 12px 46px;border-radius:4px;background:rgba(0,0,0,.2);color:#acb2b8;font-size:12px;line-height:16px;';
const CARD = 'position:relative;box-sizing:border-box;margin-bottom:32px;padding:16px 16px 30px;border-radius:4px;background:linear-gradient(-60deg,rgba(178,74,190,.6) 5%,rgba(86,36,94,.6) 95%);color:#dcc6e0;font-size:13px;line-height:18px;';
const LINK = 'padding:0;border:0;background:none;color:#66c0f4;font:inherit;text-decoration:underline;cursor:pointer;';

function element(doc: Document, tag: string, css: string, text?: string): HTMLElement {
	const el = doc.createElement(tag);
	el.style.cssText = css;
	if (text !== undefined) el.textContent = text; // never HTML: names and prices come from the network
	return el;
}

function retryButton(doc: Document, onRetry: () => void): HTMLElement {
	const button = element(doc, 'button', LINK, textsOf(doc).retry);
	button.setAttribute('type', 'button');
	button.addEventListener('click', onRetry);
	return button;
}

/** Laid out like Steam's "Buy <game>" box (.game_area_purchase_game), in GOG's purple. */
function card(doc: Document, view: View, onRetry: () => void): HTMLElement[] {
	const title = element(doc, 'div', 'font-family:"Motiva Sans",sans-serif;font-size:21px;line-height:23px;color:#fff;', view.title);
	const lines = [textsOf(doc).drmFree, ...view.notes].map((text) => element(doc, 'div', '', text));
	if (view.retry) lines.push(retryButton(doc, onRetry));

	const bar = element(doc, 'div', 'position:absolute;inset-inline-end:16px;bottom:-17px;display:flex;gap:2px;height:32px;padding:2px;border-radius:2px;background:#000;white-space:nowrap;');
	if (view.price) {
		const { now, before, discount } = view.price;
		if (discount) bar.append(element(doc, 'div', 'padding:0 6px;background:#8b3695;color:#fff;font-size:18px;font-weight:500;line-height:32px;', discount));
		const prices = element(doc, 'div', 'display:flex;flex-direction:column;justify-content:center;align-items:flex-end;padding:0 8px;color:#fff;font-size:14px;line-height:15px;');
		if (before) prices.append(element(doc, 's', 'color:#8b929a;font-size:11px;line-height:12px;', before));
		prices.append(element(doc, 'div', '', now));
		bar.append(prices);
	}
	if (view.link) {
		const link = element(doc, 'a', 'padding:0 15px;border-radius:1px;background:linear-gradient(to bottom,#a637ae 5%,#7f2a87 95%);color:#fff;font-size:15px;line-height:32px;text-decoration:none;cursor:pointer;', textsOf(doc).open);
		link.setAttribute('href', `steam://openurl_external/${view.link}`); // Steam opens it in the system browser
		bar.append(link);
	}
	return [title, ...lines, ...(bar.childElementCount ? [bar] : [])];
}

/**
 * Looks like Steam's "A member of your Steam Family already owns this game". The values here and
 * above are copied from Steam's CSS, so a renamed class cannot break the block.
 */
function notice(doc: Document, view: View | null, onRetry: () => void): Element[] {
	const row = element(doc, 'div', 'display:flex;flex-wrap:wrap;gap:0 16px;');
	row.append(element(doc, 'span', 'margin-inline-end:auto;', view ? view.title : textsOf(doc).checking));
	if (view?.retry) row.append(retryButton(doc, onRetry));
	const notes = (view?.notes ?? []).map((note) => element(doc, 'div', 'color:#8d9096;', note));
	return [icon(doc, view && view.kind !== 'sale' ? view.kind : 'loading'), row, ...notes];
}

export function draw(doc: Document, view: View | null, onRetry: () => void): void {
	let block = doc.getElementById(BLOCK_ID);
	if (!block) {
		block = doc.createElement('div');
		block.id = BLOCK_ID;
		block.setAttribute('role', 'status');
		block.lang = pageLang(doc); // differs from the page's when falling back to English
		if (!insert(doc, block)) return;
	}
	const sale = view?.kind === 'sale';
	block.style.cssText = sale ? CARD : NOTICE;
	block.replaceChildren(...(sale ? card(doc, view, onRetry) : notice(doc, view, onRetry)));
}

type Check = (appid: string) => Promise<unknown>;

/** Resolves to the kind of answer shown, or null if there is no block. */
export async function run(doc: Document, url: string, check: Check, timeoutMs = TIMEOUT_MS): Promise<View['kind'] | null> {
	const appid = appIdOf(url);
	const shown = (kind: View['kind']) => (doc.getElementById(BLOCK_ID) ? kind : null);
	if (!appid) return null;
	const lang = pageLang(doc);
	if (isExtra(doc)) {
		draw(doc, unknownView(lang, 'not_a_game'), () => {});
		return shown('unknown');
	}

	const attempt = async (first: boolean): Promise<View['kind']> => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const late = new Promise<View>((resolve) => {
			timer = setTimeout(() => resolve(unknownView(lang, 'timeout')), timeoutMs);
		});
		// The async wrapper also catches a missing backend function.
		const answer = (async () => toView(await check(appid), lang))().catch(() => unknownView(lang, 'network'));
		const view = await Promise.race([answer, late]);
		clearTimeout(timer);
		// The Fly machine sleeps when idle and takes about 5 s to wake up, so ask once more.
		// Keep the neutral "checking" state meanwhile: an error that corrects itself is just a flash.
		if (first && view.kind === 'unknown' && view.retry) return attempt(false);
		draw(doc, view, () => {
			draw(doc, null, () => {});
			void attempt(false);
		});
		return view.kind;
	};
	draw(doc, null, () => {});
	return shown(await attempt(true));
}
