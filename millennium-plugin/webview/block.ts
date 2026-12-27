import { langOf, TEXTS } from '../shared/texts';
import { toView, unknownView, type View } from '../shared/view';

export const BLOCK_ID = 'gog-family-library-check';
const FLAG_ID = `${BLOCK_ID}-flag`;
/** On <html>, tells the public extension to hold or hide its GOG card. The contract is in the README of steam-alt-store-links. */
const OWNED_MARK = 'data-gog-owned';
export const TIMEOUT_MS = 10_000;
/** 16px icons drawn here, so nothing is loaded and Steam's own files are not relied on. */
const ICONS: Record<View['kind'] | 'family' | 'loading', { color: string; path: string; solid?: true }> = {
	family: { color: '#bfbfbf', solid: true, path: 'M8 3.4a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM4.2 14.5c0-3.6 1.5-5.8 3.8-5.8s3.8 2.2 3.8 5.8zM3 1.8A1.7 1.7 0 1 1 3 5.2 1.7 1.7 0 0 1 3 1.8zM0 11.4C0 8.2 1.1 6.3 3 6.3c.8 0 1.5.3 2 .9-1.2 1-1.9 2.5-2.1 4.2zM13 1.8a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4zM16 11.4c0-3.2-1.1-5.1-3-5.1-.8 0-1.5.3-2 .9 1.2 1 1.9 2.5 2.1 4.2z' },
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

/** Steam's "A member of your Steam Family already owns this game", rendered by the server. */
const steamNotice = (doc: Document) => doc.querySelector<HTMLElement>('.game_purchase_area_owned_by_family');

/**
 * Right before Steam's own purchase box, over which the label hangs. The public extension prepends its GOG card to the same area, so the
 * order on the page is the same whichever of the two loads first.
 */
function insert(doc: Document, block: HTMLElement): boolean {
	const box = doc.querySelector('.game_area_purchase_game_wrapper');
	const area = doc.querySelector('#game_area_purchase, .game_area_purchase');
	if (!box && area) {
		area.prepend(block);
		return true;
	}
	const neighbour = box ?? doc.querySelector('.game_area_comingsoon') ?? doc.querySelector('#game_area_description');
	neighbour?.before(block);
	return !!neighbour;
}

function icon(doc: Document, kind: keyof typeof ICONS, size = 16, color = ICONS[kind].color): Element {
	const { solid, path: shape } = ICONS[kind];
	const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
	const attributes = {
		viewBox: '0 0 16 16', width: String(size), height: String(size), fill: solid ? color : 'none', stroke: solid ? 'none' : color,
		'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
	};
	for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
	path.setAttribute('d', shape);
	svg.append(path);
	return svg;
}

const NOTICE = 'position:relative;box-sizing:border-box;min-height:40px;padding:12px 16px 12px 46px;border-radius:4px;background:rgba(0,0,0,.2);color:#acb2b8;font-size:12px;line-height:16px;';
const LINK = 'padding:0;border:0;background:none;color:#66c0f4;font:inherit;text-decoration:underline;cursor:pointer;';

function element(doc: Document, tag: string, css: string, text?: string): HTMLElement {
	const el = doc.createElement(tag);
	el.style.cssText = css;
	if (text !== undefined) el.textContent = text; // never HTML: names come from the network
	return el;
}

function retryButton(doc: Document, onRetry: () => void): HTMLElement {
	const button = element(doc, 'button', LINK, textsOf(doc).retry);
	button.setAttribute('type', 'button');
	button.addEventListener('click', onRetry);
	return button;
}

/**
 * Steam's "In Steam Family Library" label (.package_in_library_flag), in GOG's purple. It hangs over the box below,
 * or stands right after Steam's label if the box already has one.
 */
function flag(doc: Document, block: HTMLElement, { text, family }: NonNullable<View['flag']>): void {
	const steamLabel = doc.querySelector('.game_area_purchase_game_wrapper')?.querySelector('.package_in_library_flag');
	const place = steamLabel ? 'inset-inline-start:calc(100% + 4px);top:0;' : 'inset-inline-start:-6px;bottom:-10px;';
	const label = element(doc, 'div', `position:absolute;${place}z-index:5;display:flex;align-items:center;gap:3px;height:18px;padding:0 6px 0 4px;background:linear-gradient(to right,#c65bd0 5%,#7b237f 60%);box-shadow:1px 1px 2px #000;color:#eee;font-family:"Motiva Sans",sans-serif;font-size:10px;line-height:19px;text-transform:uppercase;white-space:nowrap;`);
	label.id = FLAG_ID;
	label.append(icon(doc, family ? 'family' : 'owned', 10, '#eee'), element(doc, 'span', '', text));
	(steamLabel ?? block).append(label);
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
	const kind = !view ? 'loading' : view.flag?.family ? 'family' : view.kind;
	const mark = icon(doc, kind) as SVGElement;
	mark.style.cssText = 'position:absolute;inset-inline-start:15px;top:12px;';
	return [mark, row, ...notes];
}

export function draw(doc: Document, view: View | null, onRetry: () => void): void {
	// Steam's notice already says the game is in the family. Only a copy on GOG adds to that, so nothing
	// else is shown next to it, not even "checking": the block would appear just to go away.
	const steam = steamNotice(doc);
	if (steam && !view?.steamTitle) return;
	let block = doc.getElementById(BLOCK_ID);
	if (!block) {
		block = doc.createElement('div');
		block.id = BLOCK_ID;
		block.setAttribute('role', 'status');
		block.lang = pageLang(doc); // differs from the page's when falling back to English
		// One line about both: Steam's text gives way to ours, its box and icon stay.
		if (steam) (steam.querySelector('.family_info p') ?? steam.querySelector('.family_info') ?? steam).replaceChildren(block);
		else if (!insert(doc, block)) return;
	}
	if (steam) {
		block.style.cssText = 'display:inline;';
		block.textContent = view!.steamTitle!;
		block.title = view!.notes.join('\n');
	} else {
		block.style.cssText = NOTICE;
		block.replaceChildren(...notice(doc, view, onRetry));
	}
	doc.getElementById(FLAG_ID)?.remove();
	if (view?.flag) flag(doc, block, view.flag);
}

type Check = (appid: string) => Promise<unknown>;

/** Resolves to the kind of answer for the log, or null if the page has no place for the block. */
export async function run(doc: Document, url: string, check: Check, timeoutMs = TIMEOUT_MS): Promise<string | null> {
	const appid = appIdOf(url);
	const shown = (kind: View['kind']) => (doc.getElementById(BLOCK_ID) ? kind : steamNotice(doc) ? `${kind}, not shown next to the Steam Family notice` : null);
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
		if (view.kind === 'owned') doc.documentElement.setAttribute(OWNED_MARK, 'yes');
		draw(doc, view, () => {
			draw(doc, null, () => {});
			void attempt(false);
		});
		return view.kind;
	};
	const root = doc.documentElement;
	root.setAttribute(OWNED_MARK, 'checking');
	try {
		draw(doc, null, () => {});
		return shown(await attempt(true));
	} finally {
		// Not owned or not known: the card must not wait any longer.
		if (root.getAttribute(OWNED_MARK) === 'checking') root.removeAttribute(OWNED_MARK);
	}
}
