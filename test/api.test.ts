import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp, MAX_BODY_BYTES, MAX_IDS } from '../src/server.ts';
import { openStore, type Store } from '../src/store.ts';

const A = 'a'.repeat(43);
const B = 'b'.repeat(43);
const users = { a: { name: 'Alice', token: A }, b: { name: 'Bob', token: B } };

let dir: string;
let store: Store;
let server: ReturnType<typeof createApp>;
let base: string;

async function start() {
  store = openStore(join(dir, 'test.db'));
  server = createApp(store, users);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function stop() {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  store.close();
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'gog-api-'));
  await start();
});
afterEach(async () => {
  await stop();
  rmSync(dir, { recursive: true });
});

const put = (token: string, body: unknown) =>
  fetch(`${base}/v1/library`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const partner = (token: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/v1/partner`, { headers: { Authorization: `Bearer ${token}`, ...headers } });
const partnerIds = async (token: string) => ((await (await partner(token)).json()) as { ids: number[] }).ids;

test('healthz needs no auth', async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test('rejects missing, wrong and malformed credentials', async () => {
  assert.equal((await fetch(`${base}/v1/partner`)).status, 401);
  assert.equal((await partner('wrong')).status, 401);
  assert.equal((await partner(`${A}x`)).status, 401);
  assert.equal((await put('wrong', { ids: [1] })).status, 401);
  assert.equal((await fetch(`${base}/v1/partner`, { headers: { Authorization: `Basic ${A}` } })).status, 401);
  assert.deepEqual(await partnerIds(A), []);
});

test('each user writes only their own list and reads only the partner', async () => {
  assert.equal((await put(A, { ids: [1, 2] })).status, 200);
  assert.deepEqual(await partnerIds(A), []);
  assert.deepEqual(await partnerIds(B), [1, 2]);

  await put(B, { ids: [3] });
  assert.deepEqual(await partnerIds(A), [3]);
  assert.deepEqual(await partnerIds(B), [1, 2]);

  const body = (await (await partner(B)).json()) as { name: string; updatedAt: string };
  assert.equal(body.name, 'Alice');
  assert.ok(Date.now() - Date.parse(body.updatedAt) < 60_000);
});

test('partner that never synced has updatedAt null', async () => {
  assert.deepEqual(await (await partner(A)).json(), { name: 'Bob', ids: [], updatedAt: null });
});

test('PUT replaces the whole list and dedupes', async () => {
  await put(A, { ids: [1, 2, 3] });
  await put(A, { ids: [9, 3, 9] });
  assert.deepEqual(await partnerIds(B), [3, 9]);
});

test('empty and invalid lists are rejected and keep the old data', async () => {
  await put(A, { ids: [1] });
  assert.equal((await put(A, { ids: [] })).status, 422);
  for (const ids of [['1'], [1.5], [-1], [0], [null], 'x', undefined, Array(MAX_IDS + 1).fill(1)]) {
    assert.equal((await put(A, { ids })).status, 422);
  }
  assert.equal((await put(A, 'null')).status, 422);
  assert.equal((await put(A, '{')).status, 400);
  assert.deepEqual(await partnerIds(B), [1]);
});

test('oversized body is rejected', async () => {
  assert.equal((await put(A, ' '.repeat(MAX_BODY_BYTES + 1))).status, 413);
});

test('ETag gives 304 until the partner list changes', async () => {
  await put(A, { ids: [1] });
  const etag = (await partner(B)).headers.get('etag')!;
  assert.ok(etag);

  const cached = await partner(B, { 'If-None-Match': etag });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), '');
  assert.equal((await partner(B, { 'If-None-Match': `W/${etag}` })).status, 304);

  await put(A, { ids: [1, 2] });
  const fresh = await partner(B, { 'If-None-Match': etag });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.headers.get('etag'), etag);
});

test('data survives a server restart', async () => {
  await put(A, { ids: [7] });
  await stop();
  await start();
  assert.deepEqual(await partnerIds(B), [7]);
});

test('unknown routes give 404', async () => {
  assert.equal((await fetch(`${base}/`)).status, 404);
  assert.equal((await fetch(`${base}/v1/library`)).status, 404);
});
