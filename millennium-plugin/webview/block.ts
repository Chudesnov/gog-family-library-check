import { toView, unknownView, type View } from '../shared/view';

export const BLOCK_ID = 'gog-family-library-check';
export const TIMEOUT_MS = 5000;
/** 16px icons drawn here, so nothing is loaded and Steam's own files are not relied on. */
const ICONS: Record<View['kind'] | 'loading', { color: string; path: string }> = {
	owned: { color: '#a3cf06', path: 'M2.5 8.5l3.5 3.5 7.5-8' },
	sale: { color: '#acb2b8', path: 'M2 2h5.5L14 8.5 8.5 14 2 7.5zM5 5h.01' },
	none: { color: '#acb2b8', path: 'M3 3l10 10M13 3L3 13' },
	unknown: { color: '#d9a441', path: 'M5 5.5a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.7M8 13.5h.01' },
	loading: { color: '#acb2b8', path: 'M3 8h.01M8 8h.01M13 8h.01' },
};

export const appIdOf = (url: string) =>
	/^https:\/\/store\.steampowered\.com\/app\/([1-9]\d*)(?:[/?#]|$)/.exec(url)?.[1] ?? null;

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

/**
 * Looks like Steam's "A member of your Steam Family already owns this game" notice. The values are
 * copied from its .game_purchase_area_owned_by_family, so a renamed class cannot break the block.
 */
export function draw(doc: Document, view: View | null, onRetry: () => void): void {
	let block = doc.getElementById(BLOCK_ID);
	if (!block) {
		block = doc.createElement('div');
		block.id = BLOCK_ID;
		block.setAttribute('role', 'status');
		block.style.cssText = 'position:relative;box-sizing:border-box;min-height:40px;margin-bottom:4px;padding:12px 16px 12px 46px;border-radius:4px;background-color:rgba(0,0,0,.2);color:#acb2b8;font-size:12px;line-height:16px;';
		if (!insert(doc, block)) return;
	}

	// textContent only: names and prices come from the network.
	const row = doc.createElement('div');
	row.style.cssText = 'display:flex;flex-wrap:wrap;gap:0 16px;';
	const title = doc.createElement('span');
	title.textContent = view ? view.title : 'GOG: проверяю…';
	title.style.cssText = 'margin-inline-end:auto;';
	row.append(title);
	block.replaceChildren(icon(doc, view ? view.kind : 'loading'), row);
	if (!view) return;

	for (const note of view.notes) {
		const line = doc.createElement('div');
		line.textContent = note;
		line.style.cssText = 'color:#8d9096;';
		block.append(line);
	}
	const action = (el: HTMLElement, text: string) => {
		el.textContent = text;
		el.style.cssText = 'padding:0;border:0;background:none;color:#66c0f4;font:inherit;text-decoration:underline;cursor:pointer;';
		row.append(el);
	};
	if (view.link) {
		const link = doc.createElement('a');
		link.href = `steam://openurl_external/${view.link}`; // Steam opens it in the system browser
		action(link, 'Открыть на GOG');
	}
	if (view.retry) {
		const button = doc.createElement('button');
		button.type = 'button';
		button.addEventListener('click', onRetry);
		action(button, 'Повторить');
	}
}

type Check = (appid: string) => Promise<unknown>;

/** Resolves to the kind of answer shown, or null if there is no block. */
export async function run(doc: Document, url: string, check: Check, timeoutMs = TIMEOUT_MS): Promise<View['kind'] | null> {
	const appid = appIdOf(url);
	const shown = (kind: View['kind']) => (doc.getElementById(BLOCK_ID) ? kind : null);
	if (!appid) return null;
	if (isExtra(doc)) {
		draw(doc, unknownView('not_a_game'), () => {});
		return shown('unknown');
	}

	const attempt = async (first: boolean): Promise<View['kind']> => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const late = new Promise<View>((resolve) => {
			timer = setTimeout(() => resolve(unknownView('timeout')), timeoutMs);
		});
		// The async wrapper also catches a missing backend function.
		const answer = (async () => toView(await check(appid)))().catch(() => unknownView('network'));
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
