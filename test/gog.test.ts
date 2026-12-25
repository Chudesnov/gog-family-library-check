import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createGog, parsePrice, parseProduct, parseRelease, TTL } from '../src/gog.ts';
import { createMatcher } from '../src/match.ts';
import { createApp } from '../src/server.ts';
import { openStore, type Store } from '../src/store.ts';

const A = 'a'.repeat(43);
const B = 'b'.repeat(43);
const users = { a: { name: 'Alice', token: A }, b: { name: 'Bob', token: B } };
const HOUR = 3600e3;

type Reply = { status?: number; body: unknown; delay?: number } | 'down';
let dir: string;
let store: Store;
let clock: number;
let replies: Record<string, Reply>;
let calls: string[];

const fakeFetch = (async (input: string) => {
  const url = new URL(input);
  const key = url.host === 'catalog.gog.com' ? `search ${url.searchParams.get('query')!.slice(5)}` : url.pathname;
  calls.push(key);
  const reply = replies[key] ?? (key.startsWith('search ') ? { body: { products: [] } } : undefined);
  if (!reply) return Response.json({ message: `Product ${key} not found`, error: 'not_found' }, { status: 404 });
  if (reply === 'down') throw new TypeError('fetch failed');
  if (reply.delay) await new Promise((resolve) => setTimeout(resolve, reply.delay));
  return Response.json(reply.body, { status: reply.status ?? 200 });
}) as typeof fetch;

const steam = (id: number) => `/platforms/steam/external_releases/${id}`;
const gog = (id: number) => `/platforms/gog/external_releases/${id}`;
const release = (title: string, ids: (string | number)[], type = 'game') => ({
  body: { type, title: { '*': title }, game: { releases: ids.map((id) => ({ platform_id: 'gog', external_id: String(id) })) } },
});
const hrefs = (ids: number[] = []) => ids.map((id) => ({ href: `https://api.gog.com/v2/games/${id}?locale=en-US` }));
type P = { type?: string; sale?: boolean; dev?: string; inc?: number[]; isIn?: number[]; req?: number[]; eds?: number[] };
function product(id: number, title: string, p: P = {}) {
  replies[`/v2/games/${id}`] = {
    body: {
      _links: {
        store: { href: `https://www.gog.com/en/game/p${id}` },
        includesGames: hrefs(p.inc), isIncludedInGames: hrefs(p.isIn), isRequiredByGames: hrefs(p.req),
      },
      _embedded: {
        product: { title, isAvailableForSale: p.sale ?? true },
        productType: p.type ?? 'GAME', developers: [{ name: p.dev ?? 'Dev' }], editions: (p.eds ?? []).map((e) => ({ id: e })),
      },
    },
  };
}
const price = (id: number, minor: number, base = minor) => {
  replies[`/products/${id}/prices`] = { body: { _embedded: { prices: [{ currency: { code: 'CZK' }, basePrice: `${base} CZK`, finalPrice: `${minor} CZK` }] } } };
};
const noPrice = (id: number) => {
  replies[`/products/${id}/prices`] = { status: 400, body: { reason: 'PRICES_NOT_FOUND' } };
};
const catalog = (query: string, ...items: [number, string][]) => {
  replies[`search ${query}`] = { body: { products: items.map(([id, title]) => ({ id: String(id), title })) } };
};
const client = () => createGog(store, { fetch: fakeFetch, now: () => clock, gapMs: 0 });

async function withApi(run: (get: (path: string, token?: string) => Promise<any>) => Promise<void>, deadline = 1000) {
  const server = createApp(store, users, createMatcher(client()), deadline);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await run(async (path, token = A) => {
      const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
      return { status: res.status, ...((await res.json()) as object) };
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'gog-match-'));
  store = openStore(join(dir, 'test.db'));
  clock = Date.now();
  replies = {};
  calls = [];
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true });
});

test('only numeric GOG releases survive', () => {
  const body = {
    type: 'game', title: { '*': 'X' },
    game: {
      releases: [
        { platform_id: 'gog', external_id: '10' }, { platform_id: 'gog', external_id: '10' },
        { platform_id: 'gog', external_id: 'gog_11' }, { platform_id: 'gog', external_id: '' },
        { platform_id: 'gog', external_id: '012' }, { platform_id: 'gog' }, null,
        { platform_id: 'steam', external_id: '13' }, { platform_id: 'origin', external_id: '14' },
      ],
    },
  };
  assert.deepEqual(parseRelease(body), { type: 'game', title: 'X', gogIds: [10] });
});

test('unexpected shapes are errors, not empty results', () => {
  for (const body of [null, {}, { type: 'game' }, { type: 'game', game: {} }]) assert.throws(() => parseRelease(body));
  assert.throws(() => parseProduct(1, { _embedded: {} }));
  assert.throws(() => parsePrice({ _embedded: { prices: [] } }));
});

test('the old price is optional and only kept for a discount', () => {
  const parse = (basePrice?: string) => parsePrice({ _embedded: { prices: [{ currency: { code: 'CZK' }, basePrice, finalPrice: '100 CZK' }] } }).base;
  assert.deepEqual([parse('200 CZK'), parse('100 CZK'), parse('x'), parse()], [2, null, null, null]);
});

test('found is cached for 30 days, not found for 7, across restarts', async () => {
  replies[steam(1)] = release('X', [10]);
  replies[steam(2)] = release('Y', []);
  const ask = async () => {
    calls = [];
    for (const id of [1, 2, 3]) await client().release('steam', id);
    return calls;
  };
  assert.deepEqual(await ask(), [steam(1), steam(2), steam(3)]);
  store.close();
  store = openStore(join(dir, 'test.db'));
  clock += TTL.notFound - 1;
  assert.deepEqual(await ask(), []);
  clock += 1;
  assert.deepEqual(await ask(), [steam(2), steam(3)]);
  clock += TTL.found - TTL.notFound;
  assert.ok((await ask()).includes(steam(1)));
});

test('store data is cached for 12 hours', async () => {
  price(10, 100);
  await client().price(10);
  clock += 12 * HOUR - 1;
  await client().price(10);
  assert.equal(calls.length, 1);
  clock += 1;
  await client().price(10);
  assert.equal(calls.length, 2);
});

test('GamesDB errors are never "not found" and are not cached', async () => {
  const failures: Reply[] = [
    'down', { status: 500, body: {} }, { status: 429, body: {} }, { status: 404, body: '<html>' }, { body: { changed: true } },
  ];
  for (const failure of failures) {
    replies[steam(1)] = failure;
    const matcher = createMatcher(client());
    const result = await matcher.steam(1);
    assert.deepEqual([result.match, result.reason], ['unknown', 'upstream']);
    assert.equal((await matcher.offer(result)).store, 'unknown');
  }
  delete replies[steam(1)];
  assert.equal((await createMatcher(client()).steam(1)).match, 'not_found');
});

test('after a 429 the host is left alone for a while', async () => {
  replies[steam(1)] = { status: 429, body: {} };
  const api = client();
  await assert.rejects(api.release('steam', 1));
  await assert.rejects(api.release('steam', 2));
  assert.equal(calls.length, 1);
  clock += 61_000;
  assert.equal(await api.release('steam', 2), null);
});

test('identical parallel requests are merged and concurrency is limited', async () => {
  let running = 0;
  let peak = 0;
  const slow = (async (url: string) => {
    calls.push(url);
    peak = Math.max(peak, ++running);
    await new Promise((resolve) => setTimeout(resolve, 5));
    running--;
    return Response.json({ error: 'not_found' }, { status: 404 });
  }) as typeof fetch;
  const api = createGog(store, { fetch: slow, gapMs: 0 });
  await Promise.all(Array.from({ length: 10 }, () => api.release('steam', 1)));
  assert.equal(calls.length, 1);
  await Promise.all(Array.from({ length: 30 }, (_, i) => api.release('steam', 100 + i)));
  assert.equal(calls.length, 31);
  assert.ok(peak <= 6, `peak ${peak}`);
});

test('packs around one game count, bundles do not', async () => {
  replies[steam(1)] = release('Game', [10]);
  product(10, 'Game', { sale: false, isIn: [20, 30], req: [11] });
  product(20, 'Game: Ultimate', { type: 'PACK', inc: [10, 11] });
  product(30, 'Mega Bundle', { type: 'PACK', inc: [10, 99] });
  price(20, 39300, 131000);
  price(30, 100);
  const matcher = createMatcher(client());
  const result = await matcher.steam(1);
  assert.deepEqual(result.ids, [10, 20]);
  assert.deepEqual(await matcher.offer(result), {
    store: 'available', title: 'Game: Ultimate', price: 393, basePrice: 1310, currency: 'CZK', url: 'https://www.gog.com/en/game/p20',
  });
});

test('an exact title finds what GamesDB files separately, if the developer matches', async () => {
  replies[steam(1)] = release('Game — Remastered', [10]);
  product(10, 'Game', { sale: false });
  catalog('Game Remastered', [40, 'Game: Remastered™'], [50, 'Game Remastered'], [60, 'Game Remastered 2']);
  product(40, 'Game: Remastered™', { type: 'PACK', inc: [41] });
  product(41, 'Game — Remastered', { sale: false });
  product(50, 'Game Remastered', { dev: 'Somebody else' });
  assert.deepEqual((await createMatcher(client()).steam(1)).ids, [10, 40, 41]);
});

test('no GOG release but the same title on sale is unknown', async () => {
  replies[steam(1)] = release('Prey', []);
  catalog('Prey', [50, 'Prey']);
  const result = await createMatcher(client()).steam(1);
  assert.deepEqual([result.match, result.reason], ['unknown', 'ambiguous']);
});

test('DLC and soundtracks are unknown', async () => {
  replies[steam(1)] = release('Game Soundtrack', [10], 'dlc');
  await withApi(async (get) => {
    const body = await get('/v1/steam/1');
    assert.deepEqual([body.match, body.reason, body.ownedByMe, body.ownedByPartner, body.store], ['unknown', 'not_a_game', null, null, 'unknown']);
  });
});

test('in GamesDB does not mean on sale; a store error is not "unavailable"', async () => {
  replies[steam(1)] = release('Game', [10]);
  product(10, 'Game');
  noPrice(10);
  const ask = async () => {
    const matcher = createMatcher(client());
    return (await matcher.offer(await matcher.steam(1))).store;
  };
  assert.equal(await ask(), 'unavailable');
  clock += 12 * HOUR;
  replies['/products/10/prices'] = 'down';
  assert.equal(await ask(), 'unknown');
  replies['/v2/games/10'] = 'down';
  assert.equal(await ask(), 'unknown');
});

test('steam endpoint: ownership is per user, null means unknown', async () => {
  replies[steam(1)] = release('Game', [10, 12]);
  product(10, 'Game');
  price(10, 1050);
  await withApi(async (get) => {
    assert.equal((await get('/v1/steam/1', 'wrong')).status, 401);
    assert.equal((await get('/v1/gog/1', 'wrong')).status, 401);
    assert.equal((await get('/v1/steam/abc')).status, 422);

    let body = await get('/v1/steam/1');
    assert.deepEqual([body.ownedByMe, body.ownedByPartner, body.myUpdatedAt], [null, null, null]);

    store.replace('a', [10]);
    store.replace('b', [77]);
    body = await get('/v1/steam/1', A);
    assert.deepEqual([body.ownedByMe, body.ownedByPartner, body.partnerName], [true, false, 'Bob']);
    assert.deepEqual([body.match, body.store, body.price, body.currency], ['found', 'available', 10.5, 'CZK']);
    body = await get('/v1/steam/1', B);
    assert.deepEqual([body.ownedByMe, body.ownedByPartner, body.partnerName], [false, true, 'Alice']);
    assert.ok(body.myUpdatedAt && body.partnerUpdatedAt);
    assert.ok(!('ids' in body));
  });
});

test('an incomplete lookup keeps "yes" but turns "no" into null', async () => {
  replies[steam(1)] = release('Game', [10]);
  product(10, 'Game', { isIn: [20] });
  price(10, 100);
  replies['/v2/games/20'] = 'down';
  store.replace('a', [10]);
  store.replace('b', [77]);
  await withApi(async (get) => {
    const body = await get('/v1/steam/1');
    assert.deepEqual([body.match, body.ownedByMe, body.ownedByPartner, body.store], ['found', true, null, 'available']);
  });
});

test('a slow lookup answers "timeout" and still fills the cache', async () => {
  replies[steam(1)] = { ...release('Game', []), delay: 80 };
  await withApi(async (get) => {
    const body = await get('/v1/steam/1');
    assert.deepEqual([body.match, body.reason, body.store], ['unknown', 'timeout', 'unknown']);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal((await get('/v1/steam/1')).match, 'not_found');
  }, 30);
});

test('gog endpoint lists other editions, also from a pack page', async () => {
  replies[gog(10)] = release('Game', [10, 12]);
  product(10, 'Game', { isIn: [20], req: [11] });
  product(11, 'DLC', { type: 'DLC' });
  product(20, 'Game Deluxe', { type: 'PACK', inc: [10, 11] });
  product(30, 'Bundle', { type: 'PACK', inc: [10, 31] });
  product(31, 'Other game');
  await withApi(async (get) => {
    assert.deepEqual((await get('/v1/gog/10')).ids, [10, 12, 20]);
    assert.deepEqual((await get('/v1/gog/20')).ids, [10, 12, 20]);
    assert.deepEqual([(await get('/v1/gog/30')).match, (await get('/v1/gog/11')).match], ['unknown', 'unknown']);
  });
});

test('migration backs up and keeps a v0 database', () => {
  const path = join(dir, 'old.db');
  const old = new DatabaseSync(path);
  // The first release's schema, verbatim.
  old.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE library (slot TEXT PRIMARY KEY CHECK (slot IN ('a', 'b')), ids TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
    INSERT INTO library VALUES ('a', '[1,2,3]', '2026-12-24T12:59:03.467Z'), ('b', '[4]', '2026-12-24T14:11:40.707Z');`);
  // Left open: the copy must include rows that are still only in the WAL.
  const migrated = openStore(path);
  assert.deepEqual(migrated.get('a'), { ids: [1, 2, 3], updatedAt: '2026-12-24T12:59:03.467Z' });
  assert.deepEqual(migrated.get('b'), { ids: [4], updatedAt: '2026-12-24T14:11:40.707Z' });
  migrated.close();
  old.close();

  const backups = () => readdirSync(dir).filter((f) => f.startsWith('old.db.v0-') && f.endsWith('.bak'));
  assert.equal(backups().length, 1);
  const copy = new DatabaseSync(join(dir, backups()[0]!));
  assert.equal(copy.prepare('SELECT count(*) AS n FROM library').get()!.n, 2);
  copy.close();

  openStore(path).close();
  assert.equal(backups().length, 1); // nothing to migrate the second time
  assert.equal(readdirSync(dir).filter((f) => f.startsWith('test.db') && f.endsWith('.bak')).length, 0); // new file: no backup
});
