import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error plain JavaScript, run directly by the build
import { apiUrl, insert } from '../scripts/api-url.mjs';

test('API_URL must be a plain https origin', () => {
  assert.deepEqual(apiUrl(' https://name.fly.dev/ '), { url: 'https://name.fly.dev', host: 'name.fly.dev' });
  for (const bad of ['', 'http://x.fly.dev', 'x.fly.dev', 'https://x.fly.dev/path', 'https://x@evil.com', "https://x.dev'+y", 'https://x.dev\nz']) {
    assert.throws(() => apiUrl(bad), /Set API_URL/);
  }
});

test('exactly one placeholder is replaced', () => {
  assert.equal(insert('a X b', 'X', '$&'), 'a $& b');
  assert.throws(() => insert('a b', 'X', 'y'));
  assert.throws(() => insert('X X', 'X', 'y'));
});
