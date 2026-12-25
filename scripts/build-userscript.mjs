// userscript/*.user.js + API_URL -> dist/gog-family-library-check.user.js
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { apiUrl, insert, PLACEHOLDER } from './api-url.mjs';

const name = 'gog-family-library-check.user.js';
const root = new URL('../', import.meta.url);
const { url, host } = apiUrl();
let source = readFileSync(new URL(`userscript/${name}`, root), 'utf8');
source = insert(source, PLACEHOLDER, url);
source = insert(source, '__API_HOST__', host);
mkdirSync(new URL('dist/', root), { recursive: true });
writeFileSync(new URL(`dist/${name}`, root), source);
