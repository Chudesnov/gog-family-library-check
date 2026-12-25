import { describe, expect, it } from 'vitest';
import { genitive, safeLink, toView, unknownView } from '../shared/view';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const fresh = '2026-12-23T12:00:00Z';
const answer = (over = {}) =>
	JSON.stringify({
		match: 'found', reason: null, ownedByMe: false, ownedByPartner: false, partnerName: 'Анна', myUpdatedAt: fresh, partnerUpdatedAt: fresh,
		store: 'available', price: 393, currency: 'CZK', url: 'https://www.gog.com/en/game/cyberpunk_2077', ...over,
	});
const view = (over = {}) => toView(answer(over), NOW);

describe('toView', () => {
	it('ownership wins over the store', () => {
		expect(view({ ownedByMe: true }).title).toBe('Уже есть на GOG: у вас');
		expect(view({ ownedByPartner: true, store: 'unknown' }).title).toBe('Уже есть на GOG: у Анны');
		expect(view({ ownedByMe: true, ownedByPartner: true }).title).toBe('Уже есть на GOG: у обоих');
	});
	it('shows the price and link', () => {
		const v = view();
		expect(v.title).toBe('Продаётся на GOG'); // an older API sends neither the title nor the old price
		expect(v.price!.now.replace(/\s/g, ' ')).toBe('393 CZK');
		expect(v.price!.discount).toBe(null);
		expect(v.link).toBe('https://www.gog.com/en/game/cyberpunk_2077');
		expect(v.notes).toEqual([]);
		expect(view({ price: 0 }).price!.now).toBe('бесплатно');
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
		for (const raw of bad) expect(toView(raw, NOW).kind).toBe('unknown');
	});
	it('accepts a reply that Millennium has already parsed', () => {
		expect(toView(JSON.parse(answer()), NOW)).toEqual(view());
		expect(toView({ error: 'not_configured' }, NOW).notes[0]).toMatch(/настройках/);
		for (const raw of [[], {}, 5, true]) expect(toView(raw, NOW).kind).toBe('unknown');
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
		expect(unknownView('network').retry).toBe(true);
		expect(unknownView('not_a_game').retry).toBe(false);
	});
	it('declines only what it knows how to', () => {
		expect(['Анна', 'Ольга', 'Маша', 'Аня', 'Андрей', 'Игорь', 'Иван', 'Anna', 'Отто'].map(genitive)).toEqual(['Анны', 'Ольги', 'Маши', 'Ани', 'Андрея', 'Игоря', 'Ивана', 'Anna', 'Отто']);
	});
	it('links only to GOG', () => {
		for (const url of ['https://evil.com/', 'javascript:alert(1)', 'https://www.gog.com.evil.com/x', 'https://www.gog.com/x?y=1', null]) expect(safeLink(url)).toBe(null);
	});
});
