import { appIdOf, run } from './block';

/** Millennium calls this on every Steam web page, possibly before the DOM is ready. */
export default async function main(): Promise<void> {
	if (window.top !== window || !appIdOf(location.href)) return;
	if (document.readyState === 'loading') {
		await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
	}
	await run(document, location.href, (appid) => backend.check_game(appid));
}
