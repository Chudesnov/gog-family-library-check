import { appIdOf, run } from './block';

/** Millennium calls this on every Steam web page. The client may show the store inside a frame. */
export default async function main(): Promise<void> {
	const appid = appIdOf(location.href);
	if (!appid) return;
	// console goes to Millennium's Logs; without this a missing block leaves no trace.
	// ASCII only: the Logs panel garbles anything else.
	console.log(`app ${appid}: started${window.top === window ? '' : ' in a frame'}`);
	try {
		if (document.readyState === 'loading') {
			await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
		}
		const shown = await run(document, location.href, (id) => backend.check_game(id));
		console.log(`app ${appid}: ${shown ?? 'no place for the block on this page'}`);
	} catch (err) {
		console.error(`app ${appid}:`, err);
	}
}
