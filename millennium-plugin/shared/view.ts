/** Turns the API's answer into what the block says. No DOM, no network. */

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
	currency: string | null;
	url: string | null;
}

export interface View {
	kind: 'owned' | 'sale' | 'none' | 'unknown';
	title: string;
	notes: string[];
	link: string | null;
	retry: boolean;
}

const DAY = 24 * 3600e3;
const STALE_AFTER = 7 * DAY;

const ERRORS: Record<string, string> = {
	not_configured: 'Укажите URL и токен в настройках плагина',
	bad_token: 'API не принял токен',
	network: 'API недоступен',
	timeout: 'Нет ответа за 5 секунд',
	api: 'Ошибка API',
	not_a_game: 'DLC, саундтреки и другие дополнения не проверяются',
	ambiguous: 'Не удалось надёжно сопоставить игру с GOG',
	upstream: 'GOG сейчас не отвечает',
};
/** Asking again can't change these. */
const FINAL = new Set(['not_a_game', 'ambiguous']);

export function unknownView(code: string, notes: string[] = []): View {
	return {
		kind: 'unknown',
		title: 'GOG: неизвестно',
		notes: [ERRORS[code] ?? ERRORS.api!, ...notes],
		link: null,
		retry: !FINAL.has(code),
	};
}

function libraryNote(whose: string, updatedAt: string | null, now: number): string[] {
	if (!updatedAt) return [`${whose}: не загружена`];
	const age = now - Date.parse(updatedAt);
	return age > STALE_AFTER ? [`${whose}: данные устарели, ${Math.floor(age / DAY)} дн. назад`] : [];
}

/** Only GOG product pages may be opened. */
export function safeLink(url: unknown): string | null {
	return typeof url === 'string' && /^https:\/\/www\.gog\.com\/[\w/-]+$/.test(url) ? url : null;
}

function formatPrice(price: number, currency: string): string {
	if (price === 0) return 'бесплатно';
	return new Intl.NumberFormat('ru', { style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions).format(price);
}

/** "Анна" -> "Анны". Same rules as in the userscript; Latin and unusual names stay as they are. */
export function genitive(name: string): string {
	if (!/^[А-ЯЁ][а-яё]+$/.test(name)) return name;
	const irregular: Record<string, string> = { Лев: 'Льва', Любовь: 'Любови', Павел: 'Павла', Пётр: 'Петра' };
	if (irregular[name]) return irregular[name];
	const stem = name.slice(0, -1);
	if (name.endsWith('а')) return stem + (/[гкхжчшщ]$/.test(stem) ? 'и' : 'ы');
	if (name.endsWith('я')) return `${stem}и`;
	if (/[йь]$/.test(name)) return `${stem}я`;
	return /[бвгджзклмнпрстфхцчшщ]$/.test(name) ? `${name}а` : name;
}

const oneOf = (value: unknown, options: unknown[]) => options.includes(value);

/** `raw` is whatever the Lua backend returned. */
export function toView(raw: unknown, now = Date.now()): View {
	let data: Answer & { error?: string };
	try {
		data = JSON.parse(raw as string);
	} catch {
		return unknownView('api');
	}
	if (typeof data !== 'object' || data === null) return unknownView('api');
	if (data.error) return unknownView(data.error);
	if (
		!oneOf(data.match, ['found', 'not_found', 'unknown']) ||
		!oneOf(data.store, ['available', 'unavailable', 'unknown']) ||
		!oneOf(data.ownedByMe, [true, false, null]) ||
		!oneOf(data.ownedByPartner, [true, false, null]) ||
		typeof data.partnerName !== 'string'
	) {
		return unknownView('api');
	}

	const name = genitive(data.partnerName);
	const libraries = [
		...libraryNote('Ваша библиотека', data.myUpdatedAt, now),
		...libraryNote(`Библиотека ${name}`, data.partnerUpdatedAt, now),
	];
	if (data.match === 'unknown') return unknownView(data.reason ?? 'api', FINAL.has(data.reason ?? '') ? [] : libraries);

	const link = safeLink(data.url);
	if (data.ownedByMe || data.ownedByPartner) {
		const who = data.ownedByMe && data.ownedByPartner ? 'у обоих' : data.ownedByMe ? 'у вас' : `у ${name}`;
		return { kind: 'owned', title: `Уже есть на GOG: ${who}`, notes: libraries, link: null, retry: false };
	}
	if (data.match === 'not_found') return { kind: 'none', title: 'На GOG не найдено', notes: libraries, link: null, retry: false };

	// null with a loaded library: some editions could not be checked.
	const unsure =
		(data.ownedByMe === null && data.myUpdatedAt) || (data.ownedByPartner === null && data.partnerUpdatedAt)
			? ['Не все издания проверены, игра может уже быть в библиотеке']
			: [];
	const notes = [...unsure, ...libraries];
	if (data.store === 'available') {
		const price = typeof data.price === 'number' && data.currency ? `: ${formatPrice(data.price, data.currency)}` : '';
		return { kind: 'sale', title: `Продаётся на GOG${price}`, notes, link, retry: unsure.length > 0 };
	}
	if (data.store === 'unknown') return unknownView('upstream', notes);
	return { kind: 'none', title: 'Сейчас не продаётся на GOG', notes, link: null, retry: unsure.length > 0 };
}
