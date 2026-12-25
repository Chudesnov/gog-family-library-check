import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { genitive, localName, NAMES } from '../shared/names';
import { langOf, langOfClient, TEXTS, type Lang } from '../shared/texts';
import { safeLink, toView, unknownView } from '../shared/view';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const fresh = '2026-12-23T12:00:00Z';
const answer = (over = {}) =>
	JSON.stringify({
		match: 'found', reason: null, ownedByMe: false, ownedByPartner: false, partnerName: 'Анна', myUpdatedAt: fresh, partnerUpdatedAt: fresh,
		store: 'available', price: 393, currency: 'CZK', url: 'https://www.gog.com/en/game/cyberpunk_2077', ...over,
	});
const view = (over = {}, lang: Lang = 'ru') => toView(answer(over), lang, NOW);

describe('toView', () => {
	it('ownership wins over the store', () => {
		expect(view({ ownedByMe: true }).title).toBe('Уже есть на GOG: у вас');
		expect(view({ ownedByPartner: true, store: 'unknown' }).title).toBe('Уже есть на GOG: у Анны');
		expect(view({ ownedByMe: true, ownedByPartner: true }).title).toBe('Уже есть на GOG: у обоих');
	});
	it('labels owned games only', () => {
		expect(view({ ownedByMe: true }).flag).toEqual({ text: 'В вашей библиотеке GOG', family: false });
		expect(view({ ownedByPartner: true }).flag).toEqual({ text: 'В семейной библиотеке GOG', family: true });
		expect([view(), view({ match: 'not_found' }), unknownView('ru', 'api')].map((v) => v.flag)).toEqual([undefined, undefined, undefined]);
	});
	it('shows the price and link', () => {
		const v = view();
		expect(v.title).toBe('Продаётся на GOG'); // an older API sends neither the title nor the old price
		expect(v.price!.now.replace(/\s/g, ' ')).toBe('393 CZK');
		expect(v.price!.discount).toBe(null);
		expect(v.link).toBe('https://www.gog.com/en/game/cyberpunk_2077');
		expect(v.notes).toEqual([]);
		expect(view({ price: 0 }).price!.now).toBe('Бесплатно');
		const sale = view({ title: 'Cyberpunk 2077', price: 196, basePrice: 656 });
		expect(sale.title).toBe('Купить Cyberpunk 2077 на GOG');
		expect([sale.price!.before!.replace(/\s/g, ' '), sale.price!.discount]).toEqual(['656 CZK', '-70%']);
		expect(view({ price: null, currency: null }).price).toBe(undefined);
	});
	it('separates "not found" from "not sold now"', () => {
		expect(view({ match: 'not_found', store: 'unavailable', url: null }).title).toBe('На GOG не найдено');
		expect(view({ store: 'unavailable', url: null }).title).toBe('Сейчас не продаётся на GOG');
	});
	it('never turns an error into "no"', () => {
		const bad = [undefined, null, '', 'nope', 'null', '[]', '{}', '{"error":"network"}', '{"error":"surprise"}', answer({ match: 'x' }), answer({ ownedByMe: undefined }), answer({ match: 'unknown', reason: 'timeout' }), answer({ store: 'unknown' })];
		for (const raw of bad) expect(toView(raw, 'ru', NOW).kind).toBe('unknown');
	});
	it('accepts a reply that Millennium has already parsed', () => {
		expect(toView(JSON.parse(answer()), 'ru', NOW)).toEqual(view());
		expect(toView({ error: 'not_configured' }, 'ru', NOW).notes[0]).toMatch(/настройках/);
		for (const raw of [[], {}, 5, true]) expect(toView(raw, 'ru', NOW).kind).toBe('unknown');
	});
	it('mentions missing and stale libraries', () => {
		expect(view({ ownedByMe: null, myUpdatedAt: null }).notes).toEqual(['Ваша библиотека: не загружена']);
		expect(view({ partnerUpdatedAt: '2026-12-14T12:00:00Z' }).notes).toEqual(['Библиотека Анны: данные устарели, 10 дн. назад']);
		expect(view({ partnerUpdatedAt: '2026-12-17T12:00:00Z' }).notes).toEqual([]);
	});
	it('says so when some editions were not checked', () => {
		expect(view({ ownedByPartner: null }).notes[0]).toMatch(/Не все издания/);
	});
	it('offers a retry only when it can help', () => {
		expect(unknownView('ru', 'network').retry).toBe(true);
		expect(unknownView('ru', 'not_a_game').retry).toBe(false);
	});
	it('declines only what it knows how to', () => {
		expect(['Анна', 'Ольга', 'Маша', 'Аня', 'Андрей', 'Игорь', 'Иван', 'Anna', 'Отто'].map(genitive)).toEqual(['Анны', 'Ольги', 'Маши', 'Ани', 'Андрея', 'Игоря', 'Ивана', 'Anna', 'Отто']);
	});
	it('links only to GOG', () => {
		for (const url of ['https://evil.com/', 'javascript:alert(1)', 'https://www.gog.com.evil.com/x', 'https://www.gog.com/x?y=1', null]) expect(safeLink(url)).toBe(null);
	});
});

describe('languages', () => {
	it('follows the page and the client, English otherwise', () => {
		expect(['ru', 'en', 'es-419', 'zh-cn', 'zh-tw', 'cs', 'pt-br', '', 'toString'].map(langOf)).toEqual(['ru', 'en', 'es', 'zh', 'zh', 'en', 'en', 'en', 'en']);
		expect(['russian', 'latam', 'tchinese', 'czech', ''].map(langOfClient)).toEqual(['ru', 'es', 'zh', 'en', 'en']);
	});
	it('every translation has the placeholders of the English text', () => {
		const marks = (text: string) => (text.match(/\{\w\}/g) ?? []).sort().join();
		for (const [lang, texts] of Object.entries(TEXTS)) {
			for (const [key, text] of Object.entries(texts)) {
				if (lang === 'ru' && key === 'ownedBoth') continue; // "у обоих" needs no name
				expect([lang, key, marks(text)]).toEqual([lang, key, marks(TEXTS.en[key as keyof typeof TEXTS.en])]);
			}
		}
	});
	it('shows names and prices the local way', () => {
		const liza = { partnerName: 'Лиза', ownedByPartner: true };
		expect(view(liza, 'en').title).toBe('Already on GOG: Liza owns it');
		expect(view({ ...liza, partnerName: 'Liza' }, 'ru').title).toBe('Уже есть на GOG: у Лизы');
		expect(localName('Zed', 'en')).toBe('Zed');
		expect(view({ title: 'Game {n}' }, 'de').title).toBe('Game {n} auf GOG kaufen');
		expect(view({}, 'en').price!.now.replace(/\s/g, ' ')).toBe('CZK 393');
	});
	it('knows the same names as the userscript', () => {
		const source = readFileSync(new URL('../../userscript/gog-family-library-check.user.js', import.meta.url), 'utf8');
		const list = /const NAMES = `([^`]*)`/.exec(source)![1]!;
		expect(NAMES).toEqual(list.split(',').map((entry) => entry.trim().split(' ')));
	});
});
