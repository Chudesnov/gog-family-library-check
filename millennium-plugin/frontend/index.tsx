import { definePlugin } from 'millennium';
import React, { useEffect, useState } from 'react';
import { decodeReply } from '../shared/reply';
import { langOfClient, TEXTS, type Lang, type Texts } from '../shared/texts';

/** The settings live in the client, not on a store page. Millennium's Lua API has no locale, the client does. */
declare const SteamClient: { Settings: { GetCurrentLanguage(): Promise<string> } };

/** Error codes of the Lua backend. */
const MESSAGES: Record<string, keyof Texts> = {
	bad_url: 'bad_url', need_token: 'need_token', bad_token: 'bad_token_format', write_failed: 'write_failed',
};

// Plain elements: Steam's own controls are looked up in its minified code and break on updates.
const field = {
	display: 'block', boxSizing: 'border-box', width: '100%', margin: '4px 0 12px', padding: '8px 10px',
	border: '1px solid #3d4450', borderRadius: '2px', background: '#1b2838', color: '#c6d4df', font: 'inherit',
} as const;

function Settings() {
	const [url, setUrl] = useState('');
	const [token, setToken] = useState('');
	const [hasToken, setHasToken] = useState(false);
	const [message, setMessage] = useState<keyof Texts | null>(null);
	const [lang, setLang] = useState<Lang>('en');
	const t = TEXTS[lang];

	const fail = (err: unknown) => {
		console.error('settings', err); // shown in Millennium's Logs
		setMessage('noBackend');
	};
	const load = async () => {
		const status = decodeReply(await backend.get_status());
		setUrl(status.url);
		setHasToken(status.hasToken);
	};
	useEffect(() => {
		load().catch(fail);
		(async () => setLang(langOfClient(await SteamClient.Settings.GetCurrentLanguage())))().catch((err) => console.error('language', err));
	}, []);

	const save = async () => {
		setMessage('saving');
		try {
			const { error } = decodeReply(await backend.save_settings(url, token));
			if (error) return setMessage(MESSAGES[error] ?? 'error');
			setToken('');
			await load();
			setMessage('saved');
		} catch (err) {
			fail(err);
		}
	};

	return (
		<div style={{ padding: '8px 0', color: '#c6d4df', fontSize: '14px' }}>
			<label>
				URL API
				<input style={field} type="url" value={url} placeholder="https://….fly.dev" onChange={(e) => setUrl(e.target.value)} />
			</label>
			<label>
				{t.token}
				<input style={field} type="password" value={token} autoComplete="off" placeholder={hasToken ? t.tokenSaved : ''} onChange={(e) => setToken(e.target.value)} />
			</label>
			<button type="button" onClick={() => void save()} style={{ padding: '8px 20px', border: 0, borderRadius: '2px', background: '#1a9fff', color: '#fff', font: 'inherit', cursor: 'pointer' }}>
				{t.save}
			</button>
			<div role="status" style={{ marginTop: '8px', minHeight: '20px' }}>{message && t[message]}</div>
		</div>
	);
}

export default definePlugin(() => ({
	title: 'GOG Family Library Check',
	icon: <span>GOG</span>,
	content: <Settings />,
}));
