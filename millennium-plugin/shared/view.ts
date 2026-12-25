/** Turns the API's answer into what the block says. No DOM, no network. */

import { localName } from './names';
import { decodeReply } from './reply';
import { fill, TEXTS, type Lang } from './texts';

export interface Answer {
	match: 'found' | 'not_found' | 'unknown';
	reason: string | null;
	ownedByMe: boolean | null;
	ownedByPartner: boolean | null;
	partnerName: string;
	myUpdatedAt: string | null;
	partnerUpdatedAt: string | null;
	store: 'available' | 'unavailable' | 'unknown';
	price: number | null;
	/** Missing in replies of an older API. */
	title?: string | null;
	basePrice?: number | null;
	currency: string | null;
	url: string | null;
}

export interface View {
	kind: 'owned' | 'sale' | 'none' | 'unknown';
	title: string;
	notes: string[];
	link: string | null;
	retry: boolean;
	/** The coloured label on the purchase box; only for an owned game. */
	flag?: { text: string; family: boolean };
	/** Formatted; only for a sale. */
	price?: { now: string; before: string | null; discount: string | null };
}

const DAY = 24 * 3600e3;
const STALE_AFTER = 7 * DAY;

const ERRORS = ['not_configured', 'bad_token', 'network', 'timeout', 'api', 'not_a_game', 'ambiguous', 'upstream'] as const;
/** Asking again can't change these. */
const FINAL = new Set(['not_a_game', 'ambiguous']);

export function unknownView(lang: Lang, code: string, notes: string[] = []): View {
	const t = TEXTS[lang];
	return {
		kind: 'unknown',
		title: t.unknown,
		notes: [t[ERRORS.find((known) => known === code) ?? 'api'], ...notes],
		link: null,
		retry: !FINAL.has(code),
	};
}

function libraryNote(missing: string, stale: string, name: string, updatedAt: string | null, now: number): string[] {
	if (!updatedAt) return [fill(missing, { n: name })];
	const age = now - Date.parse(updatedAt);
	return age > STALE_AFTER ? [fill(stale, { n: name, c: String(Math.floor(age / DAY)) })] : [];
}

/** Only GOG product pages may be opened. */
export function safeLink(url: unknown): string | null {
	return typeof url === 'string' && /^https:\/\/www\.gog\.com\/[\w/-]+$/.test(url) ? url : null;
}

function formatPrice(lang: Lang, price: number, currency: string): string {
	if (price === 0) return TEXTS[lang].free;
	return new Intl.NumberFormat(lang, { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions).format(price);
}

const oneOf = (value: unknown, options: unknown[]) => options.includes(value);

/** `raw` is whatever the Lua backend returned. */
export function toView(raw: unknown, lang: Lang, now = Date.now()): View {
	const t = TEXTS[lang];
	let data: Answer & { error?: string };
	try {
		data = decodeReply(raw) as typeof data;
	} catch {
		return unknownView(lang, 'api');
	}
	if (data.error) return unknownView(lang, data.error);
	if (
		!oneOf(data.match, ['found', 'not_found', 'unknown']) ||
		!oneOf(data.store, ['available', 'unavailable', 'unknown']) ||
		!oneOf(data.ownedByMe, [true, false, null]) ||
		!oneOf(data.ownedByPartner, [true, false, null]) ||
		typeof data.partnerName !== 'string'
	) {
		return unknownView(lang, 'api');
	}

	const name = localName(data.partnerName, lang);
	const libraries = [
		...libraryNote(t.myMissing, t.myStale, '', data.myUpdatedAt, now),
		...libraryNote(t.partnerMissing, t.partnerStale, name, data.partnerUpdatedAt, now),
	];
	if (data.match === 'unknown') return unknownView(lang, data.reason ?? 'api', FINAL.has(data.reason ?? '') ? [] : libraries);

	const link = safeLink(data.url);
	if (data.ownedByMe || data.ownedByPartner) {
		const title = data.ownedByMe && data.ownedByPartner ? t.ownedBoth : data.ownedByMe ? t.ownedMe : t.ownedPartner;
		return { kind: 'owned', title: fill(title, { n: name }), notes: libraries, link: null, retry: false, flag: { text: data.ownedByMe ? t.flagMine : t.flagFamily, family: !!data.ownedByPartner } };
	}
	if (data.match === 'not_found') return { kind: 'none', title: t.notFound, notes: libraries, link: null, retry: false };

	// null with a loaded library: some editions could not be checked.
	const unsure =
		(data.ownedByMe === null && data.myUpdatedAt) || (data.ownedByPartner === null && data.partnerUpdatedAt)
			? [t.unsure]
			: [];
	const notes = [...unsure, ...libraries];
	if (data.store === 'available') {
		const { price, basePrice, currency } = data;
		const view: View = { kind: 'sale', title: data.title ? fill(t.buy, { g: data.title }) : t.onSale, notes, link, retry: unsure.length > 0 };
		if (typeof price === 'number' && currency) {
			const discounted = typeof basePrice === 'number' && basePrice > price;
			view.price = {
				now: formatPrice(lang, price, currency),
				before: discounted ? formatPrice(lang, basePrice, currency) : null,
				discount: discounted ? `-${Math.round((1 - price / basePrice) * 100)}%` : null,
			};
		}
		return view;
	}
	if (data.store === 'unknown') return unknownView(lang, 'upstream', notes);
	return { kind: 'none', title: t.notSold, notes, link: null, retry: unsure.length > 0 };
}
