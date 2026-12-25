import type { ReleaseKey, Store } from './store.ts';

const HOUR = 3600e3;
const DAY = 24 * HOUR;
export const TTL = { found: 30 * DAY, notFound: 7 * DAY, store: 12 * HOUR };
const COUNTRY = 'CZ';
const CURRENCY = 'CZK';

export type Release = { type: string; title: string; gogIds: number[] };
export type Product = {
  id: number;
  title: string;
  type: string; // GAME | PACK | DLC
  forSale: boolean;
  url: string | null;
  developers: string[];
  includes: number[];
  includedIn: number[];
  requiredBy: number[]; // mostly DLC
  editions: number[];
};
export type Price = { amount: number; base: number | null; currency: string }; // base: before the discount
export type CatalogHit = { id: number; title: string };
export type Options = { fetch?: typeof fetch; now?: () => number; gapMs?: number; timeoutMs?: number };

const isObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function toId(value: unknown): number | null {
  if (!/^[1-9]\d*$/.test(String(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}
const unique = (ids: (number | null)[]) => [...new Set(ids.filter((id) => id !== null))];

// --- parsers: they throw on an unexpected shape, so a changed API never looks like "not found" ---

export function parseRelease(body: unknown): Release {
  if (!isObject(body) || typeof body.type !== 'string' || !isObject(body.game) || !Array.isArray(body.game.releases)) {
    throw new Error('unexpected GamesDB response');
  }
  const gogIds = body.game.releases.map((r: unknown) => (isObject(r) && r.platform_id === 'gog' ? toId(r.external_id) : null));
  const title = body.title?.['*'] ?? body.game.title?.['*'];
  return { type: body.type, title: typeof title === 'string' ? title : '', gogIds: unique(gogIds) };
}

export function parseProduct(id: number, body: unknown): Product {
  const product = isObject(body) ? body._embedded?.product : null;
  if (!isObject(body) || !isObject(product) || typeof product.isAvailableForSale !== 'boolean') {
    throw new Error('unexpected GOG product');
  }
  const linked = (name: string) => {
    const links = body._links?.[name];
    return Array.isArray(links) ? unique(links.map((l) => toId(/\/games\/(\d+)/.exec(l?.href)?.[1]))) : [];
  };
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  const href = body._links?.store?.href;
  return {
    id,
    title: String(product.title ?? ''),
    type: String(body._embedded.productType ?? ''),
    forSale: product.isAvailableForSale,
    url: typeof href === 'string' && href.startsWith('https://www.gog.com/') ? href : null,
    developers: list(body._embedded.developers).map((d) => String(d?.name)),
    includes: linked('includesGames'),
    includedIn: linked('isIncludedInGames'),
    requiredBy: linked('isRequiredByGames'),
    editions: unique(list(body._embedded.editions).map((e) => toId(e?.id))),
  };
}

// "39300 CZK" is 393.00
export function parsePrice(body: unknown): Price {
  const prices = isObject(body) ? body._embedded?.prices : null;
  if (!Array.isArray(prices)) throw new Error('unexpected GOG prices');
  const entry = prices.find((p) => p?.currency?.code === CURRENCY);
  const parse = (value: unknown) => {
    const match = /^(\d+) ([A-Z]{3})$/.exec(String(value));
    return match && match[2] === CURRENCY ? Number(match[1]) / 100 : null;
  };
  const amount = parse(entry?.finalPrice);
  if (amount === null) throw new Error('unexpected GOG price');
  const base = parse(entry.basePrice);
  return { amount, base: base !== null && base > amount ? base : null, currency: CURRENCY };
}

export function parseCatalog(body: unknown): CatalogHit[] {
  if (!isObject(body) || !Array.isArray(body.products)) throw new Error('unexpected GOG catalog');
  return body.products.flatMap((p) => {
    const id = toId(p?.id);
    return id && typeof p.title === 'string' ? [{ id, title: p.title }] : [];
  });
}

// --- client: SQLite cache, one request per key at a time, limited rate ---

export function createGog(store: Store, options: Options = {}) {
  const { fetch: doFetch = fetch, now = Date.now, gapMs = 50, timeoutMs = 8000 } = options;
  const MAX_ACTIVE = 6;
  let active = 0;
  let nextStart = 0;
  const waiting: (() => void)[] = [];
  const blockedUntil = new Map<string, number>(); // host -> time, after a 429

  async function request(url: string): Promise<{ status: number; body: unknown }> {
    if (active >= MAX_ACTIVE) await new Promise<void>((resolve) => waiting.push(resolve)); // takes over a slot
    else active++;
    try {
      const start = Math.max(Date.now(), nextStart);
      nextStart = start + gapMs;
      if (start > Date.now()) await new Promise((resolve) => setTimeout(resolve, start - Date.now()));

      const { host } = new URL(url);
      if ((blockedUntil.get(host) ?? 0) > now()) throw new Error(`${host} is rate limiting`);
      const res = await doFetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } });
      if (res.status === 429) {
        const seconds = Number(res.headers.get('retry-after')) || 60;
        blockedUntil.set(host, now() + Math.min(seconds, 3600) * 1000);
      }
      return { status: res.status, body: await res.json().catch(() => null) };
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  }

  const pending = new Map<string, Promise<unknown>>();
  function cached<T>(key: string | ReleaseKey, load: () => Promise<T>, ttl: (value: T) => number): Promise<T> {
    const name = JSON.stringify(key);
    const running = pending.get(name);
    if (running) return running as Promise<T>;
    const promise = (async () => {
      const hit = store.readCache(key, now());
      if (hit !== undefined) return hit as T;
      const value = await load(); // throws on errors, so they are never cached
      store.writeCache(key, value, now() + ttl(value));
      return value;
    })().finally(() => pending.delete(name));
    pending.set(name, promise);
    return promise;
  }

  return {
    // null: GamesDB doesn't know this release.
    release(platform: 'steam' | 'gog', externalId: number): Promise<Release | null> {
      return cached(
        { platform, externalId: String(externalId) },
        async () => {
          const { status, body } = await request(
            `https://gamesdb.gog.com/platforms/${platform}/external_releases/${externalId}`,
          );
          if (status === 404 && isObject(body) && body.error === 'not_found') return null;
          if (status !== 200) throw new Error(`GamesDB ${status}`);
          return parseRelease(body);
        },
        (release) => (release?.gogIds.length ? TTL.found : TTL.notFound),
      );
    },
    // null: GOG has no such product any more.
    product(id: number): Promise<Product | null> {
      return cached(
        `product:${id}`,
        async () => {
          const { status, body } = await request(`https://api.gog.com/v2/games/${id}?locale=en-US`);
          if (status === 404 && isObject(body) && /not found/i.test(body.message)) return null;
          if (status !== 200) throw new Error(`GOG product ${status}`);
          return parseProduct(id, body);
        },
        () => TTL.store,
      );
    },
    // null: not sold in this country.
    price(id: number): Promise<Price | null> {
      return cached(
        `prices:${COUNTRY}:${id}`,
        async () => {
          const { status, body } = await request(
            `https://api.gog.com/products/${id}/prices?countryCode=${COUNTRY}&currency=${CURRENCY}`,
          );
          if (isObject(body) && body.reason === 'PRICES_NOT_FOUND') return null;
          if (status !== 200) throw new Error(`GOG prices ${status}`);
          return parsePrice(body);
        },
        () => TTL.store,
      );
    },
    search(title: string): Promise<CatalogHit[]> {
      return cached(
        `search:${COUNTRY}:${title}`,
        async () => {
          const query = new URLSearchParams({
            query: `like:${title}`,
            productType: 'in:game,pack',
            limit: '48',
            countryCode: COUNTRY,
            currencyCode: CURRENCY,
            locale: 'en-US',
          });
          const { status, body } = await request(`https://catalog.gog.com/v1/catalog?${query}`);
          if (status !== 200) throw new Error(`GOG catalog ${status}`);
          return parseCatalog(body);
        },
        () => TTL.store,
      );
    },
  };
}

export type Gog = ReturnType<typeof createGog>;
