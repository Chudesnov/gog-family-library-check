import { definePlugin } from 'millennium';
import React, { useEffect, useState } from 'react';
import { decodeReply } from '../shared/reply';

const MESSAGES: Record<string, string> = {
	bad_url: 'Нужен адрес вида https://имя.fly.dev',
	need_token: 'Введите токен',
	bad_token: 'В токене недопустимые символы',
	write_failed: 'Не удалось записать файл настроек',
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
	const [message, setMessage] = useState('');

	const fail = (err: unknown) => {
		console.error('settings', err); // shown in Millennium's Logs
		setMessage('Бэкенд плагина не отвечает, подробности в логах Millennium');
	};
	const load = async () => {
		const status = decodeReply(await backend.get_status());
		setUrl(status.url);
		setHasToken(status.hasToken);
	};
	useEffect(() => {
		load().catch(fail);
	}, []);

	const save = async () => {
		setMessage('Сохраняю…');
		try {
			const { error } = decodeReply(await backend.save_settings(url, token));
			if (error) return setMessage(MESSAGES[error] ?? 'Ошибка');
			setToken('');
			await load();
			setMessage('Сохранено. Обновите страницу магазина');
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
				Токен
				<input style={field} type="password" value={token} autoComplete="off" placeholder={hasToken ? 'сохранён, введите для замены' : ''} onChange={(e) => setToken(e.target.value)} />
			</label>
			<button type="button" onClick={() => void save()} style={{ padding: '8px 20px', border: 0, borderRadius: '2px', background: '#1a9fff', color: '#fff', font: 'inherit', cursor: 'pointer' }}>
				Сохранить
			</button>
			<div role="status" style={{ marginTop: '8px', minHeight: '20px' }}>{message}</div>
		</div>
	);
}

export default definePlugin(() => ({
	title: 'GOG Family Library Check',
	icon: <span>GOG</span>,
	content: <Settings />,
}));
