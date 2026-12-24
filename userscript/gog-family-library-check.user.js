// ==UserScript==
// @name         GOG Family Library Check
// @namespace    gog-family-library-check
// @version      1.0.0
// @description  Показывает на GOG, какие игры уже есть у второго члена семьи
// @match        https://www.gog.com/*
// @run-at       document-end
// @inject-into  content
// @noframes
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @connect      fly.dev
// ==/UserScript==

(async () => {
  'use strict';

  const HOUR = 3600e3;
  const DAY = 24 * HOUR;
  const STALE_AFTER = 7 * DAY;
  const MARK = 'data-gflc';

  // --- state (GM storage is the source of truth, `state` is this tab's copy) ---

  const DEFAULTS = {
    config: null, // { url, token }
    partner: null, // { name, ids, updatedAt, etag, fetchedAt }
    partnerTry: { at: 0, error: null },
    syncTry: { at: 0, okAt: 0, count: 0, error: null },
    products: {}, // slug -> { id, editions?: [[id, name]] }, learned from visited pages
  };
  const state = {};
  let partnerIds = new Set();

  async function load(key) {
    state[key] = (await GM.getValue(key, null)) ?? structuredClone(DEFAULTS[key]);
    if (key === 'partner') partnerIds = new Set(state.partner?.ids);
  }
  async function save(key, value) {
    state[key] = value;
    if (key === 'partner') partnerIds = new Set(value?.ids);
    await GM.setValue(key, value);
  }

  // --- network ---

  function api(method, path, { headers = {}, body } = {}) {
    const { url, token } = state.config;
    return new Promise((resolve, reject) => {
      const request = GM.xmlHttpRequest({
        method,
        url: url + path,
        headers: { Authorization: `Bearer ${token}`, ...headers },
        data: body,
        timeout: 30e3, // the Fly machine may need a cold start
        onload: resolve,
        onerror: () => reject(new Error('API недоступен')),
        ontimeout: () => reject(new Error('API не ответил вовремя')),
        onabort: () => reject(new Error('запрос прерван')),
      });
      // Promise-returning managers also reject; the callbacks above already handle it.
      request?.catch?.(() => reject(new Error('API недоступен')));
    });
  }

  const apiError = (status) => new Error(status === 401 ? 'API не принял токен' : `ошибка API ${status}`);

  function responseHeader(res, name) {
    const line = (res.responseHeaders ?? '').split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${name}:`));
    return line?.slice(name.length + 1).trim() || null;
  }

  async function refreshPartner(force = false) {
    if (!state.config) return;
    await Promise.all([load('partner'), load('partnerTry')]);
    const now = Date.now();
    if (!force && now - (state.partner?.fetchedAt ?? 0) < HOUR) return;
    if (!force && now - state.partnerTry.at < 5 * 60e3) return;
    await save('partnerTry', { at: now, error: null });
    try {
      const cached = state.partner;
      const res = await api('GET', '/v1/partner', { headers: cached?.etag ? { 'If-None-Match': cached.etag } : {} });
      if (res.status === 304 && cached) {
        await save('partner', { ...cached, fetchedAt: now });
      } else if (res.status === 200) {
        const { name, ids, updatedAt } = JSON.parse(res.responseText);
        if (typeof name !== 'string' || !Array.isArray(ids)) throw new Error('непонятный ответ API');
        await save('partner', { name, ids, updatedAt, etag: responseHeader(res, 'etag'), fetchedAt: now });
      } else {
        throw apiError(res.status);
      }
    } catch (err) {
      await save('partnerTry', { at: now, error: err.message });
    }
    render();
  }

  // Resolves to a non-empty array of numeric IDs or throws; nothing is uploaded on throw.
  // Same origin, so the page's own login cookies apply (Safari may not share them with extensions).
  async function fetchOwnIds() {
    const res = await fetch('https://www.gog.com/user/data/games', {
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(30e3),
    }).catch(() => {
      throw new Error('GOG недоступен');
    });
    if (res.status === 401 || res.status === 403 || res.redirected) throw new Error('вы не вошли в GOG');
    if (!res.ok) throw new Error(`ошибка GOG ${res.status}`);
    const owned = (await res.json().catch(() => null))?.owned;
    if (!Array.isArray(owned) || !owned.every((id) => Number.isSafeInteger(id) && id > 0)) {
      throw new Error('непонятный ответ GOG');
    }
    if (!owned.length) throw new Error('GOG вернул пустой список');
    return owned;
  }

  async function syncOwn(force = false) {
    if (!state.config) return;
    await load('syncTry');
    const now = Date.now();
    const last = state.syncTry;
    if (!force && (now - last.okAt < DAY || now - last.at < HOUR)) return;
    await save('syncTry', { ...last, at: now, error: null });
    try {
      const ids = await fetchOwnIds();
      const res = await api('PUT', '/v1/library', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (res.status !== 200) throw apiError(res.status);
      await save('syncTry', { at: now, okAt: now, count: ids.length, error: null });
    } catch (err) {
      await save('syncTry', { ...last, at: now, error: err.message });
    }
    render();
  }

  // --- product IDs from the DOM ---

  const toId = (value) => (/^[1-9]\d*$/.test(value ?? '') ? Number(value) : null);
  const slugOf = (href) => /\/game\/([^/?#]+)/.exec(href ?? '')?.[1] ?? null;
  const hrefIn = (el) => (el.matches('a[href*="/game/"]') ? el : el.querySelector('a[href*="/game/"]'))?.getAttribute('href');

  let productsDirty = false;
  function learn(slug, id, editions) {
    if (!slug || !id) return;
    const known = state.products[slug];
    if (known?.id === id && (!editions || JSON.stringify(known.editions) === JSON.stringify(editions))) return;
    state.products[slug] = { id, ...((editions ?? known?.editions) && { editions: editions ?? known.editions }) };
    productsDirty = true;
  }
  async function saveProducts() {
    if (!productsDirty) return;
    productsDirty = false;
    // Merge, so parallel tabs don't drop each other's entries.
    await save('products', { ...(await GM.getValue('products', {})), ...state.products });
  }

  // The page's inline script holds `cardProduct: {...json...}`. Read it as text:
  // page globals are not reachable from the content scope in Safari.
  function readEditions(doc, id) {
    for (const script of doc.querySelectorAll('script:not([src])')) {
      const text = script.textContent;
      const at = text.indexOf('cardProduct: {');
      if (at < 0) continue;
      try {
        const product = JSON.parse(cutObject(text, at + 'cardProduct: '.length));
        if (Number(product.id) !== id) continue;
        return (product.editions ?? []).map((e) => [Number(e.id), String(e.name)]);
      } catch {
        // Layout changed: fall back to exact ID matching.
      }
    }
    return [];
  }
  let editionsCache = { id: null, editions: [] };
  function pageEditions(id) {
    if (editionsCache.id !== id) editionsCache = { id, editions: readEditions(document, id) };
    return editionsCache.editions;
  }
  function cutObject(text, start) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
    }
    throw new Error('unbalanced');
  }

  // Checkout rows only link to the game page, so read the ID and editions from its HTML.
  // One request per game, ever: the result is stored in `products`.
  const lookups = new Map(); // slug -> 'pending' | 'done', one attempt per page load
  async function lookUp(slug) {
    if (lookups.has(slug) || state.products[slug]?.editions) return;
    lookups.set(slug, 'pending');
    try {
      const res = await fetch(`https://www.gog.com/en/game/${slug}`, { signal: AbortSignal.timeout(30e3) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const id = toId(doc.querySelector('[card-product]')?.getAttribute('card-product'));
      if (!id) throw new Error('no product ID');
      learn(slug, id, readEditions(doc, id));
    } catch (err) {
      console.warn('[gog-family-library-check] lookup', err);
    }
    lookups.set(slug, 'done');
    render();
  }

  // --- verdicts ---

  const age = (iso) => {
    const hours = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / HOUR));
    return hours < 1 ? 'только что' : hours < 48 ? `${hours} ч назад` : `${Math.floor(hours / 24)} дн. назад`;
  };
  const isStale = () => Date.now() - Date.parse(state.partner.updatedAt) > STALE_AFTER;

  // Why the partner list can't be trusted, or null.
  function dataProblem() {
    if (!state.config) return 'скрипт не настроен';
    if (!state.partner) return state.partnerTry.error ?? 'список ещё не загружен';
    if (!state.partner.updatedAt) return `у ${state.partner.name} список ещё не отправлен`;
    if (isStale()) return `данные ${state.partner.name} устарели: ${age(state.partner.updatedAt)}`;
    return null;
  }

  // kind: yes | partial | no | unknown
  function verdict(id, editions = []) {
    const { partner } = state;
    if (!partner?.updatedAt) return { kind: 'unknown', text: `Не проверено: ${dataProblem()}` };
    const old = isStale() ? ` (данные ${age(partner.updatedAt)})` : '';
    if (!id) return { kind: 'unknown', text: 'Не проверено: не удалось узнать ID игры' };
    if (partnerIds.has(id)) return { kind: 'yes', text: `Есть у ${partner.name}${old}` };
    const other = editions.filter(([editionId]) => partnerIds.has(editionId)).map(([, name]) => name);
    if (other.length) return { kind: 'partial', text: `Частично есть у ${partner.name}: ${other.join(', ')}${old}` };
    if (old) return { kind: 'unknown', text: `Не найдено у ${partner.name}, но данные устарели: ${age(partner.updatedAt)}` };
    return { kind: 'no', text: `Не найдено у ${partner.name} (данные: ${age(partner.updatedAt)}). Бандлы и другие издания могут не распознаться` };
  }

  // --- rendering ---

  const COLORS = { yes: '#1c7c3c', partial: '#b45309', no: '#5d5d5d', unknown: '#b91c1c' };

  function badge(parent, before, { kind, text }, compact = false) {
    let el = parent.querySelector(`:scope > [${MARK}]`);
    if (!el) {
      el = document.createElement('span');
      el.setAttribute(MARK, '');
    }
    const css = `display:block;box-sizing:border-box;width:fit-content;max-width:100%;border-radius:4px;
      background:${COLORS[kind]};color:#fff;font:600 ${compact ? 11 : 14}px/1.3 system-ui,sans-serif;
      padding:${compact ? '3px 6px' : '6px 10px'};margin:${compact ? '4px 0' : '8px 0'};
      white-space:normal;overflow-wrap:anywhere;text-align:left;text-transform:none;letter-spacing:normal;`;
    const key = `${kind}|${text}`;
    if (el.getAttribute(MARK) !== key) {
      el.setAttribute(MARK, key);
      el.style.cssText = css;
      el.textContent = text;
    }
    if (el.parentElement !== parent) parent.insertBefore(el, before);
  }
  const unbadge = (parent) => parent.querySelector(`:scope > [${MARK}]`)?.remove();

  function renderGamePage() {
    const root = document.querySelector('[card-product]');
    const id = toId(root?.getAttribute('card-product'));
    if (!id) return;
    const editions = pageEditions(id);
    learn(slugOf(location.pathname), id, editions);
    const buttons = root.querySelector(`[main-button-decider="${id}"]`);
    const parent = buttons?.parentElement ?? root.querySelector('.product-actions');
    if (parent) badge(parent, buttons ?? parent.firstChild, verdict(id, editions));
  }

  function renderTiles() {
    for (const tile of document.querySelectorAll('[data-product-id]')) {
      const id = toId(tile.getAttribute('data-product-id'));
      const slug = slugOf(hrefIn(tile));
      learn(slug, id);
      const parent = tile.querySelector('.product-tile__info') ?? tile;
      const result = verdict(id, state.products[slug]?.editions);
      // Only hits here; the floating button shows whether the data is usable at all.
      if (id && (result.kind === 'yes' || result.kind === 'partial')) badge(parent, parent.firstChild, result, true);
      else unbadge(parent);
    }
  }

  function renderMenu() {
    for (const item of document.querySelectorAll('[menu-product]')) {
      const id = toId(item.getAttribute('menu-product'));
      const slug = slugOf(hrefIn(item));
      learn(slug, id);
      if (id && item.getAttribute('ng-repeat')?.includes('cart.products')) {
        badge(item, null, verdict(id, state.products[slug]?.editions), true);
      }
    }
  }

  function renderCheckout() {
    for (const row of document.querySelectorAll('[data-testid="cart-section-product-item"]')) {
      const slug = slugOf(hrefIn(row));
      if (!slug) continue;
      const product = state.products[slug];
      if (state.partner?.updatedAt) lookUp(slug);
      const result =
        lookups.get(slug) === 'pending'
          ? { kind: 'no', text: 'Проверяю…' }
          : verdict(product?.id, product?.editions);
      const main = row.querySelector('.product-item__wrapper');
      badge(main?.parentElement ?? row, main?.nextSibling ?? null, result);
    }
  }

  // --- floating button and settings panel (menu commands don't exist in Safari) ---

  const ui = {};
  function buildUi() {
    ui.host = document.createElement('div');
    ui.host.setAttribute(MARK, 'ui');
    const root = ui.host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; }
        [hidden] { display: none !important; }
        .wrap { position: fixed; z-index: 2147483000; color: #212121; font: 14px/1.4 system-ui, sans-serif;
          left: calc(12px + env(safe-area-inset-left)); bottom: calc(12px + env(safe-area-inset-bottom)); }
        button { font: 600 14px/1.2 system-ui, sans-serif; min-height: 44px; padding: 8px 12px; border: 0;
          border-radius: 8px; background: #7b237f; color: #fff; cursor: pointer; touch-action: manipulation; }
        button.secondary { background: #e4e4e4; color: #2e2e2e; }
        button:focus-visible, input:focus-visible { outline: 3px solid #1b63ff; outline-offset: 1px; }
        /* Right edge, mid-height: clear of GOG's bottom bars and of our left-aligned badges. */
        .toggle { position: fixed; right: env(safe-area-inset-right); top: 40%; max-width: 132px; font-size: 12px;
          text-align: left; border-radius: 8px 0 0 8px; box-shadow: 0 2px 8px #0006; opacity: .92; }
        .toggle.bad { background: #b91c1c; }
        .panel { width: min(340px, calc(100vw - 24px)); max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px);
          overflow: auto; padding: 16px; border-radius: 12px; background: #fff; box-shadow: 0 4px 24px #0008; }
        h2 { margin: 0 0 8px; font-size: 16px; }
        p { margin: 0 0 8px; overflow-wrap: anywhere; }
        label { display: block; margin: 0 0 8px; }
        input { display: block; width: 100%; min-height: 44px; margin-top: 4px; padding: 8px;
          border: 1px solid #767676; border-radius: 8px; background: #fff; color: #212121;
          font: 16px system-ui, sans-serif; } /* under 16px iOS zooms the page */
        .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      </style>
      <div class="wrap">
        <button class="toggle" type="button" aria-expanded="false"></button>
        <form class="panel" hidden autocomplete="off">
          <h2>Библиотека семьи</h2>
          <p class="partner"></p>
          <p class="own"></p>
          <label>URL API<input name="url" type="url" inputmode="url" autocapitalize="off" placeholder="https://….fly.dev" required></label>
          <label>Токен<input name="token" type="password" autocapitalize="off" autocomplete="off"></label>
          <p class="message" role="status"></p>
          <div class="row">
            <button type="submit">Сохранить</button>
            <button type="button" class="secondary sync">Синхронизировать сейчас</button>
            <button type="button" class="secondary close">Закрыть</button>
          </div>
        </form>
      </div>`;
    for (const name of ['toggle', 'panel', 'partner', 'own', 'message', 'sync', 'close']) {
      ui[name] = root.querySelector(`.${name}`);
    }
    const { url, token } = ui.panel.elements;

    const open = (shown) => {
      ui.panel.hidden = !shown;
      ui.toggle.hidden = shown;
      ui.toggle.setAttribute('aria-expanded', String(shown));
      if (!shown) return;
      url.value = state.config?.url ?? '';
      token.value = '';
      token.placeholder = state.config ? 'сохранён, введите для замены' : '';
      ui.message.textContent = '';
    };
    const syncAll = async () => {
      ui.sync.disabled = true;
      ui.message.textContent = 'Синхронизирую…';
      await Promise.all([syncOwn(true), refreshPartner(true)]);
      ui.sync.disabled = false;
      ui.message.textContent = state.syncTry.error || state.partnerTry.error ? 'Не всё получилось, подробности выше' : 'Готово';
    };

    ui.toggle.addEventListener('click', () => open(true));
    ui.close.addEventListener('click', () => open(false));
    ui.panel.addEventListener('keydown', (e) => e.key === 'Escape' && open(false));
    ui.sync.addEventListener('click', () => {
      if (state.config) return syncAll();
      ui.message.textContent = 'Сначала сохраните URL и токен';
    });
    ui.panel.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextToken = token.value.trim() || state.config?.token;
      let nextUrl;
      try {
        nextUrl = new URL(url.value.trim());
      } catch {}
      if (nextUrl?.protocol !== 'https:') return void (ui.message.textContent = 'Нужен адрес https://');
      if (!nextToken) return void (ui.message.textContent = 'Введите токен');
      if (nextUrl.origin !== state.config?.url || nextToken !== state.config?.token) {
        // Another account or server: cached data no longer applies.
        for (const key of ['partner', 'partnerTry', 'syncTry']) await save(key, structuredClone(DEFAULTS[key]));
      }
      await save('config', { url: nextUrl.origin, token: nextToken });
      token.value = '';
      token.placeholder = 'сохранён, введите для замены';
      await syncAll();
    });
  }

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }
  function renderUi() {
    if (!ui.host) buildUi();
    if (!ui.host.isConnected) document.body.append(ui.host);
    const { partner, partnerTry, syncTry } = state;
    const problem = dataProblem();
    ui.toggle.classList.toggle('bad', Boolean(problem));
    setText(ui.toggle, problem ? `⚠ ${problem}` : `👥 ${partner.ids.length}`);
    ui.toggle.setAttribute('aria-label', `Библиотека семьи: ${ui.toggle.textContent}`);
    setText(ui.partner, [
      partner?.updatedAt ? `У ${partner.name}: ${partner.ids.length} шт., обновлено ${age(partner.updatedAt)}.` : `Второй список: ${problem}.`,
      partnerTry.error && `Ошибка обновления: ${partnerTry.error}.`,
    ].filter(Boolean).join(' '));
    setText(ui.own, [
      syncTry.okAt ? `Мой список: ${syncTry.count} шт., отправлен ${age(new Date(syncTry.okAt).toISOString())}.` : 'Мой список ещё не отправлен.',
      syncTry.error && `Ошибка: ${syncTry.error}.`,
    ].filter(Boolean).join(' '));
  }

  function render() {
    // Menu and tiles first: they teach the slug -> ID map the checkout needs.
    for (const step of [renderMenu, renderTiles, renderGamePage, renderCheckout, renderUi]) {
      try {
        step();
      } catch (err) {
        console.warn('[gog-family-library-check]', step.name, err);
      }
    }
    saveProducts();
  }

  // --- start ---

  await Promise.all(Object.keys(DEFAULTS).map(load));
  render();

  // GOG is part SPA, part lazy-loaded; one throttled observer covers both.
  let timer = null;
  new MutationObserver(() => {
    timer ??= setTimeout(() => {
      timer = null;
      render();
    }, 200);
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['card-product', 'data-product-id', 'menu-product', 'href'],
  });

  const background = () => Promise.all([refreshPartner(), syncOwn()]);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    // Another tab may have changed settings or refreshed the cache.
    await Promise.all(Object.keys(DEFAULTS).filter((key) => key !== 'products').map(load));
    render();
    background();
  });
  await background();
})();
