import { toView, unknownView, type View } from '../shared/view';

export const BLOCK_ID = 'gog-family-library-check';
export const TIMEOUT_MS = 5000;
const COLORS: Record<View['kind'], string> = { owned: '#a4d007', sale: '#66c0f4', none: '#8f98a0', unknown: '#d9a441' };

export const appIdOf = (url: string) =>
	/^https:\/\/store\.steampowered\.com\/app\/([1-9]\d*)(?:[/?#]|$)/.exec(url)?.[1] ?? null;

/** Steam marks DLC, soundtrack and similar pages with a bubble above the title. */
const isExtra = (doc: Document) => doc.querySelector('.game_area_bubble, .game_area_dlc_bubble, .game_area_soundtrack_bubble') !== null;

/** The first purchase box; pages without one (free, unreleased, delisted) fall back to neighbours. */
function findSpot(doc: Document): { parent: Element; before: Element | null } | null {
	for (const selector of ['#game_area_purchase', '.game_area_purchase', '.game_area_purchase_game_wrapper', '.game_area_comingsoon', '#game_area_description']) {
		const el = doc.querySelector(selector);
		if (el?.parentElement) return { parent: el.parentElement, before: el };
	}
	return null;
}

export function draw(doc: Document, view: View | null, onRetry: () => void): void {
	let block = doc.getElementById(BLOCK_ID);
	if (!block) {
		const spot = findSpot(doc);
		if (!spot) return;
		block = doc.createElement('div');
		block.id = BLOCK_ID;
		block.setAttribute('role', 'status');
		spot.parent.insertBefore(block, spot.before);
	}
	const color = view ? COLORS[view.kind] : COLORS.none;
	block.style.cssText = `margin:0 0 16px;padding:12px 16px;border-left:4px solid ${color};border-radius:2px;background:rgba(0,0,0,.35);color:#c6d4df;font-size:14px;line-height:1.4;`;

	// textContent only: names and prices come from the network.
	const title = doc.createElement('div');
	title.textContent = view ? view.title : 'GOG: проверяю…';
	title.style.cssText = `font-size:16px;color:${color};`;
	block.replaceChildren(title);
	if (!view) return;

	for (const note of view.notes) {
		const line = doc.createElement('div');
		line.textContent = note;
		line.style.cssText = 'font-size:12px;color:#8f98a0;';
		block.append(line);
	}
	const action = (el: HTMLElement, text: string) => {
		el.textContent = text;
		el.style.cssText = 'display:inline-block;margin:8px 16px 0 0;padding:0;border:0;background:none;color:#66c0f4;font:inherit;text-decoration:underline;cursor:pointer;';
		block!.append(el);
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
