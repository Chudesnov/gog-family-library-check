// Turns starlight's .star into a plugin folder, dist/gog-family-library-check/.
// Millennium 3.9.0 runs a folder's store script in the page itself, and a .star's in an isolated
// world. In the real Windows client the second never started, while folder plugins work.
import { execFileSync } from 'node:child_process';
import { apiUrl, insert, PLACEHOLDER } from '../scripts/api-url.mjs';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const { url } = apiUrl();
const id = 'gog-family-library-check';
const star = `dist/${id}.star`;
const out = `dist/${id}`;
const query = (q) => execFileSync('npx', ['starlight', '-i', star, '-q', q], { encoding: 'utf8' });

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/.millennium/Dist`, { recursive: true });
for (const [section, file] of [['frontend', 'index.js'], ['webkit', 'webkit.js']]) {
	const code = query(`${section}:bundle.js`);
	if (!code.includes(id)) throw new Error(`no ${section} bundle in ${star}`);
	writeFileSync(`${out}/.millennium/Dist/${file}`, code);
}
cpSync('backend', `${out}/backend`, { recursive: true });
writeFileSync(`${out}/backend/api_url.lua`, insert(readFileSync('backend/api_url.lua', 'utf8'), PLACEHOLDER, url));
const field = (name) => new RegExp(`^${name} = "(.*)"$`, 'm').exec(readFileSync('millennium.toml', 'utf8'))[1];
writeFileSync(`${out}/plugin.json`, JSON.stringify({
	name: id, common_name: field('name'), description: field('description'), version: field('version'), backendType: 'lua',
}, null, 2));
rmSync(star);
