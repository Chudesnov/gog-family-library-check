/** Turns the API's answer into what the block says. No DOM, no network. */

import { localName } from './names';
import { decodeReply } from './reply';
import { fill, TEXTS, type Lang } from './texts';

/** The API also sends the GOG offer; showing it is the job of the public extension, steam-alt-store-links. */
export interface Answer {
	match: 'found' | 'not_found' | 'unknown';
	reason: string | null;
	ownedByMe: boolean | null;
	ownedByPartner: boolean | null;
	partnerName: string;
	myUpdatedAt: string | null;
	partnerUpdatedAt: string | null;
}

export interface View {
	kind: 'owned' | 'none' | 'unknown';
	title: string;
	notes: string[];
	retry: boolean;
	/** Says it together with Steam's own family notice; only for an owned game. */
	steamTitle?: string;
	/** The coloured label on the purchase box; only for an owned game. */
	flag?: { text: string; family: boolean };
	/** The user has the game, not only the partner. */
	mine?: boolean;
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
		retry: !FINAL.has(code),
	};
}

function libraryNote(missing: string, stale: string, name: string, updatedAt: string | null, now: number): string[] {
	if (!updatedAt) return [fill(missing, { n: name })];
	const age = now - Date.parse(updatedAt);
	return age > STALE_AFTER ? [fill(stale, { n: name, c: String(Math.floor(age / DAY)) })] : [];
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

	if (data.ownedByMe || data.ownedByPartner) {
		const title = data.ownedByMe && data.ownedByPartner ? t.ownedBoth : data.ownedByMe ? t.ownedMe : t.ownedPartner;
		const owner = data.ownedByMe && data.ownedByPartner ? fill(t.ownerBoth, { n: name }) : data.ownedByMe ? t.ownerMe : name;
		return {
			kind: 'owned',
			title: fill(title, { n: name }),
			steamTitle: fill(t.ownedSteam, { n: owner }),
			notes: libraries,
			retry: false,
			flag: { text: data.ownedByMe ? t.flagMine : t.flagFamily, family: !!data.ownedByPartner },
			mine: !!data.ownedByMe,
		};
	}
	if (data.match === 'not_found') return { kind: 'none', title: t.notFound, notes: libraries, retry: false };

	// null with a loaded library: some editions could not be checked.
	const unsure =
		(data.ownedByMe === null && data.myUpdatedAt) || (data.ownedByPartner === null && data.partnerUpdatedAt)
			? [t.unsure]
			: [];
	const notes = [...unsure, ...libraries];
	// "Not in your libraries" needs an answer for both of them.
	if (data.ownedByMe === null || data.ownedByPartner === null) return { kind: 'unknown', title: t.unknown, notes, retry: unsure.length > 0 };
	return { kind: 'none', title: t.notOwned, notes, retry: false };
}
