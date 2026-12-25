import type { Gog, Product } from './gog.ts';

export type Reason = 'not_a_game' | 'ambiguous' | 'upstream' | 'timeout';
export type Offer = {
  store: 'available' | 'unavailable' | 'unknown';
  title: string | null;
  price: number | null;
  basePrice: number | null; // only when discounted
  currency: string | null;
  url: string | null;
};
export type Match = {
  match: 'found' | 'not_found' | 'unknown';
  reason: Reason | null;
  ids: number[]; // every GOG product that means "this game"
  complete: boolean; // false: some lookups failed, so a missing ID proves nothing
  products: Product[];
};

const MAX_RELATED = 30;
const MAX_PRICES = 8;

const normalize = (title: string) =>
  title.replace(/[™®©]/g, '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Commas and the like are query syntax in the catalog.
const searchable = (title: string) => title.replace(/[™®©]/g, '').replace(/[^\p{L}\p{N}']+/gu, ' ').trim();

const unknown = (reason: Reason): Match => ({ match: 'unknown', reason, ids: [], complete: false, products: [] });
export const TIMED_OUT = unknown('timeout');
export const UNKNOWN_OFFER: Offer = { store: 'unknown', title: null, price: null, basePrice: null, currency: null, url: null };
const NO_OFFER: Offer = { ...UNKNOWN_OFFER, store: 'unavailable' };

export function createMatcher(gog: Gog) {
  // Failed lookups become undefined and mark the result incomplete.
  async function settle<T>(state: { complete: boolean }, promises: Promise<T>[]): Promise<(T | undefined)[]> {
    return (await Promise.allSettled(promises)).map((result) => {
      if (result.status === 'fulfilled') return result.value;
      state.complete = false;
      return undefined;
    });
  }
  const isProduct = (p: Product | null | undefined): p is Product => Boolean(p);
  const sameTitle = (a: string, b: string) => normalize(a) !== '' && normalize(a) === normalize(b);

  // GamesDB lists the games themselves. What GOG sells is often a pack around one of them,
  // so add packs with this game only, GOG's own editions and exact title matches.
  async function family(seedIds: number[], title: string): Promise<Match> {
    const state = { complete: true };
    const fetched = await settle(state, seedIds.map((id) => gog.product(id)));
    const seeds = fetched.filter(isProduct).filter((p) => p.type === 'GAME');
    // Delisted products (null) and failed lookups keep their ID: GamesDB vouches for it.
    const ids = new Set(seedIds.filter((_, i) => !fetched[i] || fetched[i].type === 'GAME'));
    if (!ids.size) return unknown('ambiguous');

    const editions = new Set(seeds.flatMap((p) => p.editions));
    const related = new Set([...editions, ...seeds.flatMap((p) => p.includedIn)].filter((id) => !ids.has(id)));
    if (related.size > MAX_RELATED) state.complete = false;

    const developers = new Set(seeds.flatMap((p) => p.developers.map(normalize)));
    const titles = [...new Map([title, ...seeds.map((p) => p.title)].map((t) => [normalize(t), searchable(t)]))];
    const [relatedProducts, searches] = await Promise.all([
      settle(state, [...related].slice(0, MAX_RELATED).map((id) => gog.product(id))),
      settle(state, titles.filter(([, query]) => query).slice(0, 3).map(([, query]) => gog.search(query))),
    ]);

    const accepted = relatedProducts.filter(isProduct).filter((pack) => {
      if (editions.has(pack.id)) return true;
      if (pack.type !== 'PACK') return false;
      const base = seeds.filter((p) => pack.includes.includes(p.id));
      const own = new Set(base.flatMap((p) => [p.id, ...p.requiredBy]));
      return base.length > 0 && (pack.includes.every((id) => own.has(id)) || base.some((p) => sameTitle(p.title, pack.title)));
    });

    const known = new Set([...ids, ...accepted.map((p) => p.id)]);
    const names = new Set(titles.map(([name]) => name));
    const hits = searches.flatMap((found) => found ?? []).filter((h) => names.has(normalize(h.title)) && !known.has(h.id));
    const byTitle = (await settle(state, [...new Set(hits.map((h) => h.id))].map((id) => gog.product(id))))
      .filter(isProduct)
      // Different games share titles (Prey 2006 and 2017), so the developer has to match too.
      .filter((p) => p.type !== 'DLC' && p.developers.some((d) => developers.has(normalize(d))));
    // Buyers of such a pack also own the game inside it, which GamesDB may file separately.
    const inner = (await settle(state, byTitle.filter((p) => p.includes.length <= 10).flatMap((p) => p.includes).map((id) => gog.product(id))))
      .filter(isProduct)
      .filter((p) => p.type === 'GAME' && names.has(normalize(p.title)));

    const products = [...new Map([...seeds, ...accepted, ...byTitle, ...inner].map((p) => [p.id, p])).values()];
    for (const { id } of products) ids.add(id);
    return { match: 'found', reason: state.complete ? null : 'upstream', ids: [...ids], complete: state.complete, products };
  }

  async function steam(appid: number): Promise<Match> {
    const release = await gog.release('steam', appid);
    const notFound: Match = { match: 'not_found', reason: null, ids: [], complete: true, products: [] };
    if (!release) return notFound;
    if (release.type !== 'game') return unknown('not_a_game');
    if (release.gogIds.length) return family(release.gogIds, release.title);
    // GamesDB sees no GOG release, but GOG sells something with this very title: can't tell.
    const query = searchable(release.title);
    const hits = query ? await gog.search(query) : [];
    return hits.some((hit) => sameTitle(hit.title, release.title)) ? unknown('ambiguous') : notFound;
  }

  async function gogProduct(id: number): Promise<Match> {
    const product = await gog.product(id);
    let game = product;
    if (product?.type === 'PACK') {
      // The page sells a pack: find the one game inside.
      if (!product.includes.length || product.includes.length > MAX_RELATED) return unknown('ambiguous');
      const inside = await Promise.all(product.includes.map((inner) => gog.product(inner)));
      const games = inside.filter(isProduct).filter((p) => p.type !== 'DLC');
      if (games.length !== 1 || games[0]!.type !== 'GAME') return unknown('ambiguous');
      game = games[0]!;
    } else if (product && product.type !== 'GAME') return unknown('not_a_game');
    const release = await gog.release('gog', game?.id ?? id);
    if (release && release.type !== 'game') return release.type === 'dlc' ? unknown('not_a_game') : unknown('ambiguous');
    const seedIds = [...new Set([game?.id ?? id, ...(release?.gogIds ?? [])])];
    const result = await family(seedIds, release?.title || game?.title || '');
    return result.match === 'found' ? { ...result, ids: [...new Set([...result.ids, id])] } : result;
  }

  // Same lookup for both users runs once. Never rejects: any failure is "unknown".
  const pending = new Map<string, Promise<Match>>();
  function shared(key: string, run: () => Promise<Match>): Promise<Match> {
    let promise = pending.get(key);
    if (!promise) {
      promise = run()
        .catch((err: unknown) => {
          console.warn('lookup failed:', key, err instanceof Error ? err.message : 'unknown');
          return unknown('upstream');
        })
        .finally(() => pending.delete(key));
      pending.set(key, promise);
    }
    return promise;
  }

  return {
    steam: (appid: number) => shared(`steam:${appid}`, () => steam(appid)),
    gog: (id: number) => shared(`gog:${id}`, () => gogProduct(id)),

    // The cheapest way to buy this game. Never rejects.
    async offer({ match, complete, products }: Match): Promise<Offer> {
      if (match === 'not_found') return NO_OFFER;
      if (match === 'unknown') return UNKNOWN_OFFER;
      const state = { complete };
      const forSale = products.filter((p) => p.forSale && p.url && !/\bdemo\b/i.test(p.title));
      if (forSale.length > MAX_PRICES) state.complete = false;
      const list = forSale.slice(0, MAX_PRICES);
      const prices = await settle(state, list.map((p) => gog.price(p.id)));
      const [best] = list
        .flatMap((p, i) => (prices[i] ? [{ ...prices[i], title: p.title, url: p.url }] : []))
        .sort((x, y) => x.amount - y.amount);
      if (best) {
        return { store: 'available', title: best.title, price: best.amount, basePrice: best.base, currency: best.currency, url: best.url };
      }
      return state.complete ? NO_OFFER : UNKNOWN_OFFER;
    },
  };
}

export type Matcher = ReturnType<typeof createMatcher>;
