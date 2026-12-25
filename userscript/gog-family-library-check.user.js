// ==UserScript==
// @name         GOG Family Library Check
// @namespace    gog-family-library-check
// @version      1.7.0
// @description  Shows on GOG which games the other family member already owns
// @description:ru  Показывает на GOG, какие игры уже есть у второго члена семьи
// @match        https://www.gog.com/*
// @run-at       document-end
// @inject-into  content
// @noframes
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.xmlHttpRequest
// @connect      __API_HOST__
// @updateURL    https://chudesnov.github.io/gog-family-library-check/gog-family-library-check.user.js
// @downloadURL  https://chudesnov.github.io/gog-family-library-check/gog-family-library-check.user.js
// ==/UserScript==

(async () => {
  'use strict';

  const API_URL = '__API_URL__'; // the build puts the address here, see scripts/
  const HOUR = 3600e3;
  const DAY = 24 * HOUR;
  const STALE_AFTER = 7 * DAY;
  const MARK = 'data-gflc';

  // --- state (GM storage is the source of truth, `state` is this tab's copy) ---

  const DEFAULTS = {
    config: null, // { token }
    partner: null, // { name, ids, updatedAt, etag, fetchedAt }
    partnerTry: { at: 0, error: null },
    syncTry: { at: 0, okAt: 0, count: 0, error: null },
    products: {}, // slug -> { id, editions?: [[id, name]] }, learned from visited pages
    families: {}, // product ID -> { ids, until }, all editions of the same game, from the API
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

  // --- texts: follow the site's "Language & currency" setting, English otherwise ---

  // Placeholders: {n} partner name, {d} relative time, {c} count, {x} details.
  // Avoid wording that needs the name declined. In `ru` {n} is genitive; names missing
  // from NAMES use RU_PLAIN instead.
  const TEXTS = {
    en: {
      title: 'Family library',
      yes: '{n} owns this', partial: '{n} owns part of this: {x}', other: '{n} owns another edition',
      no: '{n}: not found (data: {d}). Bundles and other editions may go undetected',
      noStale: '{n}: not found, but the data is out of date ({d})',
      unknown: 'Not checked: {x}', noId: 'could not get the game ID', checking: 'Checking…', dataAge: ' (data: {d})',
      notConfigured: 'script is not set up', notLoaded: 'list not loaded yet',
      notSent: '{n}: list not sent yet', stale: '{n}: data is out of date ({d})', incomplete: 'Labels incomplete. {x}',
      buyAgain: 'Buy again',
      token: 'Token', tokenSaved: 'saved, type to replace', save: 'Save', sync: 'Sync now',
      syncing: 'Syncing…', done: 'Done', partly: 'Something failed, see above',
      needToken: 'Enter the token',
      partnerInfo: '{n}: {c}, updated {d}.', ownInfo: 'My list: {c}, sent {d}.', ownNone: 'My list has not been sent yet.', error: 'Error: {x}.',
      apiDown: 'API unavailable', apiTimeout: 'API timed out', apiToken: 'API rejected the token', apiStatus: 'API error {x}', apiBad: 'unexpected API response',
      gogDown: 'GOG unavailable', gogLogin: 'not signed in to GOG', gogStatus: 'GOG error {x}', gogBad: 'unexpected GOG response', gogEmpty: 'GOG returned an empty list',
      failed: 'unknown error',
    },
    ru: {
      title: 'Библиотека семьи',
      yes: 'Есть у {n}', partial: 'Частично есть у {n}: {x}', other: 'Есть другое издание у {n}',
      no: 'Не найдено у {n} (данные: {d}). Бандлы и другие издания могут не распознаться',
      noStale: 'Не найдено у {n}, но данные устарели ({d})',
      unknown: 'Не проверено: {x}', noId: 'не удалось узнать ID игры', checking: 'Проверяю…', dataAge: ' (данные: {d})',
      notConfigured: 'скрипт не настроен', notLoaded: 'список ещё не загружен',
      notSent: 'у {n} список ещё не отправлен', stale: 'данные {n} устарели ({d})', incomplete: 'Метки неполные: {x}',
      buyAgain: 'Купить ещё раз',
      token: 'Токен', tokenSaved: 'сохранён, введите для замены', save: 'Сохранить', sync: 'Синхронизировать сейчас',
      syncing: 'Синхронизирую…', done: 'Готово', partly: 'Не всё получилось, подробности выше',
      needToken: 'Введите токен',
      partnerInfo: 'У {n}: {c}, обновлено {d}.', ownInfo: 'Мой список: {c}, отправлен {d}.', ownNone: 'Мой список ещё не отправлен.', error: 'Ошибка: {x}.',
      apiDown: 'API недоступен', apiTimeout: 'API не ответил вовремя', apiToken: 'API не принял токен', apiStatus: 'ошибка API {x}', apiBad: 'непонятный ответ API',
      gogDown: 'GOG недоступен', gogLogin: 'вы не вошли в GOG', gogStatus: 'ошибка GOG {x}', gogBad: 'непонятный ответ GOG', gogEmpty: 'GOG вернул пустой список',
      failed: 'неизвестная ошибка',
    },
    de: {
      title: 'Familienbibliothek',
      yes: '{n} besitzt das bereits', partial: '{n} besitzt einen Teil davon: {x}', other: '{n} besitzt eine andere Edition',
      no: '{n}: nicht gefunden (Daten: {d}). Bundles und andere Editionen werden eventuell nicht erkannt',
      noStale: '{n}: nicht gefunden, aber die Daten sind veraltet ({d})',
      unknown: 'Nicht geprüft: {x}', noId: 'Spiel-ID konnte nicht ermittelt werden', checking: 'Wird geprüft…', dataAge: ' (Daten: {d})',
      notConfigured: 'Skript ist nicht eingerichtet', notLoaded: 'Liste noch nicht geladen',
      notSent: '{n}: Liste noch nicht gesendet', stale: '{n}: Daten sind veraltet ({d})', incomplete: 'Markierungen unvollständig. {x}',
      buyAgain: 'Erneut kaufen',
      token: 'Token', tokenSaved: 'gespeichert, zum Ersetzen eingeben', save: 'Speichern', sync: 'Jetzt synchronisieren',
      syncing: 'Wird synchronisiert…', done: 'Fertig', partly: 'Etwas ist fehlgeschlagen, siehe oben',
      needToken: 'Token eingeben',
      partnerInfo: '{n}: {c}, aktualisiert {d}.', ownInfo: 'Meine Liste: {c}, gesendet {d}.', ownNone: 'Meine Liste wurde noch nicht gesendet.', error: 'Fehler: {x}.',
      apiDown: 'API nicht erreichbar', apiTimeout: 'Zeitüberschreitung der API', apiToken: 'API hat das Token abgelehnt', apiStatus: 'API-Fehler {x}', apiBad: 'unerwartete API-Antwort',
      gogDown: 'GOG nicht erreichbar', gogLogin: 'nicht bei GOG angemeldet', gogStatus: 'GOG-Fehler {x}', gogBad: 'unerwartete GOG-Antwort', gogEmpty: 'GOG hat eine leere Liste geliefert',
      failed: 'unbekannter Fehler',
    },
    pl: {
      title: 'Biblioteka rodzinna',
      yes: '{n} już to ma', partial: '{n} ma część: {x}', other: '{n} ma inną edycję',
      no: '{n}: nie znaleziono (dane: {d}). Pakiety i inne edycje mogą nie zostać rozpoznane',
      noStale: '{n}: nie znaleziono, ale dane są nieaktualne ({d})',
      unknown: 'Nie sprawdzono: {x}', noId: 'nie udało się ustalić ID gry', checking: 'Sprawdzanie…', dataAge: ' (dane: {d})',
      notConfigured: 'skrypt nie jest skonfigurowany', notLoaded: 'lista nie została jeszcze wczytana',
      notSent: '{n}: lista nie została jeszcze wysłana', stale: '{n}: dane są nieaktualne ({d})', incomplete: 'Oznaczenia niepełne. {x}',
      buyAgain: 'Kup ponownie',
      token: 'Token', tokenSaved: 'zapisany, wpisz, aby zmienić', save: 'Zapisz', sync: 'Synchronizuj teraz',
      syncing: 'Synchronizowanie…', done: 'Gotowe', partly: 'Coś się nie udało, szczegóły powyżej',
      needToken: 'Wpisz token',
      partnerInfo: '{n}: {c}, zaktualizowano {d}.', ownInfo: 'Moja lista: {c}, wysłano {d}.', ownNone: 'Moja lista nie została jeszcze wysłana.', error: 'Błąd: {x}.',
      apiDown: 'API niedostępne', apiTimeout: 'API nie odpowiedziało na czas', apiToken: 'API odrzuciło token', apiStatus: 'błąd API {x}', apiBad: 'nieoczekiwana odpowiedź API',
      gogDown: 'GOG niedostępny', gogLogin: 'brak zalogowania w GOG', gogStatus: 'błąd GOG {x}', gogBad: 'nieoczekiwana odpowiedź GOG', gogEmpty: 'GOG zwrócił pustą listę',
      failed: 'nieznany błąd',
    },
    fr: {
      title: 'Bibliothèque familiale',
      yes: '{n} possède déjà ce titre', partial: '{n} en possède une partie : {x}', other: '{n} possède une autre édition',
      no: '{n} : introuvable (données : {d}). Les packs et autres éditions peuvent ne pas être reconnus',
      noStale: '{n} : introuvable, mais les données sont obsolètes ({d})',
      unknown: 'Non vérifié : {x}', noId: 'ID du jeu introuvable', checking: 'Vérification…', dataAge: ' (données : {d})',
      notConfigured: 'script non configuré', notLoaded: 'liste pas encore chargée',
      notSent: '{n} : liste pas encore envoyée', stale: '{n} : données obsolètes ({d})', incomplete: 'Étiquettes incomplètes. {x}',
      buyAgain: 'Acheter à nouveau',
      token: 'Jeton', tokenSaved: 'enregistré, saisir pour remplacer', save: 'Enregistrer', sync: 'Synchroniser',
      syncing: 'Synchronisation…', done: 'Terminé', partly: 'Une erreur est survenue, voir ci-dessus',
      needToken: 'Saisissez le jeton',
      partnerInfo: '{n} : {c}, mise à jour {d}.', ownInfo: 'Ma liste : {c}, envoyée {d}.', ownNone: 'Ma liste n’a pas encore été envoyée.', error: 'Erreur : {x}.',
      apiDown: 'API indisponible', apiTimeout: 'délai de l’API dépassé', apiToken: 'jeton refusé par l’API', apiStatus: 'erreur API {x}', apiBad: 'réponse inattendue de l’API',
      gogDown: 'GOG indisponible', gogLogin: 'non connecté à GOG', gogStatus: 'erreur GOG {x}', gogBad: 'réponse inattendue de GOG', gogEmpty: 'GOG a renvoyé une liste vide',
      failed: 'erreur inconnue',
    },
    es: {
      title: 'Biblioteca familiar',
      yes: '{n} ya lo tiene', partial: '{n} ya tiene una parte: {x}', other: '{n} ya tiene otra edición',
      no: '{n}: no encontrado (datos: {d}). Puede que no se reconozcan packs ni otras ediciones',
      noStale: '{n}: no encontrado, pero los datos están desactualizados ({d})',
      unknown: 'Sin comprobar: {x}', noId: 'no se pudo obtener el ID del juego', checking: 'Comprobando…', dataAge: ' (datos: {d})',
      notConfigured: 'el script no está configurado', notLoaded: 'la lista aún no se ha cargado',
      notSent: '{n}: lista aún no enviada', stale: '{n}: datos desactualizados ({d})', incomplete: 'Etiquetas incompletas. {x}',
      buyAgain: 'Comprar de nuevo',
      token: 'Token', tokenSaved: 'guardado, escribe para reemplazarlo', save: 'Guardar', sync: 'Sincronizar ahora',
      syncing: 'Sincronizando…', done: 'Listo', partly: 'Algo ha fallado, consulta arriba',
      needToken: 'Introduce el token',
      partnerInfo: '{n}: {c}, actualizado {d}.', ownInfo: 'Mi lista: {c}, enviada {d}.', ownNone: 'Mi lista aún no se ha enviado.', error: 'Error: {x}.',
      apiDown: 'API no disponible', apiTimeout: 'la API no respondió a tiempo', apiToken: 'la API rechazó el token', apiStatus: 'error de la API {x}', apiBad: 'respuesta inesperada de la API',
      gogDown: 'GOG no disponible', gogLogin: 'sin sesión iniciada en GOG', gogStatus: 'error de GOG {x}', gogBad: 'respuesta inesperada de GOG', gogEmpty: 'GOG devolvió una lista vacía',
      failed: 'error desconocido',
    },
    zh: {
      title: '家庭游戏库',
      yes: '{n} 已拥有', partial: '{n} 已拥有部分内容：{x}', other: '{n} 已拥有其他版本',
      no: '{n}：未找到（数据：{d}）。捆绑包和其他版本可能无法识别',
      noStale: '{n}：未找到，但数据已过期（{d}）',
      unknown: '未检查：{x}', noId: '无法获取游戏 ID', checking: '正在检查…', dataAge: '（数据：{d}）',
      notConfigured: '脚本尚未设置', notLoaded: '列表尚未加载',
      notSent: '{n}：列表尚未发送', stale: '{n}：数据已过期（{d}）', incomplete: '标记不完整：{x}',
      buyAgain: '再次购买',
      token: '令牌', tokenSaved: '已保存，输入可替换', save: '保存', sync: '立即同步',
      syncing: '正在同步…', done: '完成', partly: '部分操作失败，详见上方',
      needToken: '请输入令牌',
      partnerInfo: '{n}：{c}，更新于{d}。', ownInfo: '我的列表：{c}，发送于{d}。', ownNone: '我的列表尚未发送。', error: '错误：{x}。',
      apiDown: 'API 不可用', apiTimeout: 'API 响应超时', apiToken: 'API 拒绝了令牌', apiStatus: 'API 错误 {x}', apiBad: 'API 响应异常',
      gogDown: 'GOG 不可用', gogLogin: '未登录 GOG', gogStatus: 'GOG 错误 {x}', gogBad: 'GOG 响应异常', gogEmpty: 'GOG 返回了空列表',
      failed: '未知错误',
    },
  };
  const siteLang = document.documentElement.lang.slice(0, 2).toLowerCase();
  const LANG = Object.hasOwn(TEXTS, siteLang) ? siteLang : 'en';
  const RU_PLAIN = {
    yes: '{n}: уже есть', partial: '{n}: есть частично ({x})', other: '{n}: есть другое издание',
    no: '{n}: не найдено (данные: {d}). Бандлы и другие издания могут не распознаться',
    noStale: '{n}: не найдено, но данные устарели ({d})',
    notSent: '{n}: список ещё не отправлен', stale: '{n}: данные устарели ({d})',
    partnerInfo: '{n}: {c}, обновлено {d}.',
  };

  // Common Russian names with Latin spellings; the first one is shown outside Russian.
  const NAMES = `
    Александр Alexander Aleksandr, Александра Alexandra Aleksandra, Алексей Alexey Aleksey Alexei, Алёна Alena Alyona,
    Алина Alina, Алиса Alisa Alice, Алла Alla, Алёша Alyosha Alesha, Анастасия Anastasia Anastasiya, Анатолий Anatoly Anatoliy,
    Ангелина Angelina, Андрей Andrey Andrei, Анна Anna, Антон Anton, Аня Anya, Аркадий Arkady, Арсений Arseny Arseniy,
    Артём Artem Artyom, Артур Artur Arthur, Ася Asya, Богдан Bogdan, Борис Boris, Боря Borya, Вадим Vadim,
    Валентин Valentin, Валентина Valentina, Валерий Valery Valeriy, Валерия Valeria Valeriya, Валя Valya, Ваня Vanya,
    Варвара Varvara, Варя Varya, Василий Vasily Vasiliy, Вася Vasya, Вера Vera, Вероника Veronika Veronica, Виктор Viktor Victor,
    Виктория Viktoria Victoria Viktoriya, Вика Vika, Виталий Vitaly Vitaliy, Витя Vitya, Влад Vlad, Владимир Vladimir,
    Владислав Vladislav, Вова Vova, Вячеслав Vyacheslav, Галина Galina, Галя Galya, Геннадий Gennady Gennadiy,
    Георгий Georgy Georgiy, Глеб Gleb, Григорий Grigory Grigoriy, Гриша Grisha, Даниил Daniil, Данила Danila, Даня Danya,
    Даша Dasha, Дарья Daria Darya, Денис Denis, Дима Dima, Дмитрий Dmitry Dmitriy Dmitri, Ева Eva, Евгений Evgeny Evgeniy Eugene,
    Евгения Evgenia Evgeniya, Егор Egor Yegor, Екатерина Ekaterina, Елена Elena, Елизавета Elizaveta, Женя Zhenya, Жанна Zhanna,
    Захар Zakhar, Зоя Zoya, Иван Ivan, Игорь Igor, Илья Ilya Ilia, Инна Inna, Ира Ira, Ирина Irina, Катя Katya, Кирилл Kirill,
    Константин Konstantin, Костя Kostya, Кристина Kristina Christina, Ксения Ksenia Kseniya, Ксюша Ksyusha, Лариса Larisa,
    Лев Lev, Лена Lena, Леонид Leonid, Лёша Lyosha Lesha, Лида Lida, Лидия Lidia Lidiya, Лиза Liza Lisa, Люба Lyuba,
    Любовь Lyubov, Людмила Lyudmila Ludmila, Люда Lyuda, Макс Max Maks, Максим Maxim Maksim, Маргарита Margarita, Марина Marina,
    Мария Maria Mariya, Марк Mark, Матвей Matvey, Маша Masha, Михаил Mikhail, Миша Misha, Надежда Nadezhda, Надя Nadya,
    Настя Nastya, Наталья Natalia Natalya, Наташа Natasha, Никита Nikita, Николай Nikolay Nikolai, Коля Kolya, Нина Nina,
    Оксана Oksana, Олег Oleg, Олеся Olesya, Ольга Olga, Оля Olya, Павел Pavel, Паша Pasha, Пётр Petr Pyotr, Петя Petya,
    Полина Polina, Рита Rita, Роман Roman, Рома Roma, Руслан Ruslan, Саша Sasha, Света Sveta, Светлана Svetlana, Семён Semyon Semen,
    Сергей Sergey Sergei, Серёжа Seryozha, Слава Slava, Соня Sonya, София Sofia, Софья Sofya, Станислав Stanislav, Стас Stas,
    Степан Stepan, Таня Tanya, Татьяна Tatiana Tatyana, Тимофей Timofey, Тимур Timur, Толя Tolya, Ульяна Ulyana, Фёдор Fedor Fyodor,
    Федя Fedya, Юлия Yulia Julia Yuliya, Юля Yulya, Юра Yura, Юрий Yury Yuri Yuriy, Яна Yana, Ярослав Yaroslav`
    .split(',').map((entry) => entry.trim().split(' '));

  const normalizeName = (name) => name.trim().toLowerCase().replaceAll('ё', 'е');
  const findName = (name) => NAMES.find((forms) => forms.some((form) => normalizeName(form) === normalizeName(name)));

  // Covers the names above, not Russian in general.
  function genitive(name) {
    const irregular = { Лев: 'Льва', Любовь: 'Любови', Павел: 'Павла', Пётр: 'Петра' }[name];
    if (irregular) return irregular;
    const stem = name.slice(0, -1);
    if (name.endsWith('а')) return stem + (/[гкхжчшщ]$/.test(stem) ? 'и' : 'ы');
    if (name.endsWith('я')) return `${stem}и`;
    if (/[йь]$/.test(name)) return `${stem}я`;
    return `${name}а`;
  }

  function partnerName() {
    const known = findName(state.partner.name);
    if (!known) return state.partner.name;
    return LANG === 'ru' ? genitive(known[0]) : known[1];
  }
  function template(key) {
    const plain = LANG === 'ru' && key in RU_PLAIN && !findName(state.partner?.name ?? '');
    return plain ? RU_PLAIN[key] : TEXTS[LANG][key];
  }
  const t = (key, values = {}) => template(key).replace(/\{(\w)\}/g, (_, name) => values[name] ?? '');

  // Errors are stored as "code" or "code detail", so they show in the current language.
  function errorText(stored) {
    const [code, detail] = stored.split(' ');
    return Object.hasOwn(TEXTS.en, code) ? t(code, { x: detail }) : t('failed');
  }

  // --- network ---

  function api(method, path, { headers = {}, body } = {}) {
    const { token } = state.config;
    return new Promise((resolve, reject) => {
      const request = GM.xmlHttpRequest({
        method,
        url: API_URL + path,
        headers: { Authorization: `Bearer ${token}`, ...headers },
        data: body,
        timeout: 30e3, // the Fly machine may need a cold start
        onload: resolve,
        onerror: () => reject(new Error('apiDown')),
        ontimeout: () => reject(new Error('apiTimeout')),
        onabort: () => reject(new Error('apiDown')),
      });
      // Promise-returning managers also reject; the callbacks above already handle it.
      request?.catch?.(() => reject(new Error('apiDown')));
    });
  }

  const apiError = (status) => new Error(status === 401 ? 'apiToken' : `apiStatus ${status}`);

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
        if (typeof name !== 'string' || !Array.isArray(ids)) throw new Error('apiBad');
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
      throw new Error('gogDown');
    });
    if (res.status === 401 || res.status === 403 || res.redirected) throw new Error('gogLogin');
    if (!res.ok) throw new Error(`gogStatus ${res.status}`);
    const owned = (await res.json().catch(() => null))?.owned;
    if (!Array.isArray(owned) || !owned.every((id) => Number.isSafeInteger(id) && id > 0)) {
      throw new Error('gogBad');
    }
    if (!owned.length) throw new Error('gogEmpty');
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
  async function lookUp(slug, href) {
    if (lookups.has(slug) || state.products[slug]?.editions) return;
    lookups.set(slug, 'pending');
    try {
      // Keep the link's own language prefix: another one could change the site language cookie.
      const res = await fetch(new URL(new URL(href, location.origin).pathname, location.origin), { signal: AbortSignal.timeout(30e3) });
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

  // Other editions of the same game, including those the page doesn't mention.
  // Asked only for game pages and the checkout; lists use what is already cached.
  const familyLookups = new Set(); // one attempt per page load
  async function lookUpFamily(id) {
    if (!id || !state.config || !state.partner?.updatedAt || partnerIds.has(id)) return;
    if (familyLookups.has(id) || state.families[id]?.until > Date.now()) return;
    familyLookups.add(id);
    let entry = { ids: state.families[id]?.ids ?? [], until: Date.now() + HOUR }; // failed: keep the old answer, retry later
    try {
      const res = await api('GET', `/v1/gog/${id}`);
      if (res.status !== 200) throw apiError(res.status);
      const { match, reason, complete, ids } = JSON.parse(res.responseText);
      if (!Array.isArray(ids)) throw new Error('apiBad');
      if (match === 'found') entry = { ids, until: Date.now() + (complete ? 7 * DAY : HOUR) };
      else if (reason !== 'timeout' && reason !== 'upstream') entry = { ids: [], until: Date.now() + 7 * DAY };
    } catch (err) {
      console.warn('[gog-family-library-check] editions', err);
    }
    // Merge, so parallel tabs don't drop each other's entries.
    await save('families', { ...(await GM.getValue('families', {})), [id]: entry });
    render();
  }

  // --- verdicts ---

  const relative = new Intl.RelativeTimeFormat(LANG, { numeric: 'auto' });
  const age = (iso) => {
    const hours = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / HOUR));
    if (hours < 1) return relative.format(0, 'second'); // "now"
    return hours < 48 ? relative.format(-hours, 'hour') : relative.format(-Math.floor(hours / 24), 'day');
  };
  const isStale = () => Date.now() - Date.parse(state.partner.updatedAt) > STALE_AFTER;

  // Why the partner list can't be trusted, or null.
  function dataProblem() {
    if (!state.config) return t('notConfigured');
    if (!state.partner) return state.partnerTry.error ? errorText(state.partnerTry.error) : t('notLoaded');
    if (!state.partner.updatedAt) return t('notSent', { n: partnerName() });
    if (isStale()) return t('stale', { n: partnerName(), d: age(state.partner.updatedAt) });
    return null;
  }

  // kind: yes | partial | no | unknown
  function verdict(id, editions = []) {
    const { partner } = state;
    if (!partner?.updatedAt) return { kind: 'unknown', text: t('unknown', { x: dataProblem() }) };
    if (!id) return { kind: 'unknown', text: t('unknown', { x: t('noId') }) };
    const values = { n: partnerName(), d: age(partner.updatedAt) };
    const suffix = isStale() ? t('dataAge', values) : '';
    if (partnerIds.has(id)) return { kind: 'yes', text: t('yes', values) + suffix };
    const other = editions.filter(([editionId]) => partnerIds.has(editionId)).map(([, name]) => name);
    if (other.length) return { kind: 'partial', text: t('partial', { ...values, x: other.join(', ') }) + suffix };
    if (state.families[id]?.ids.some((otherId) => partnerIds.has(otherId))) {
      return { kind: 'partial', text: t('other', values) + suffix };
    }
    return isStale() ? { kind: 'unknown', text: t('noStale', values) } : { kind: 'no', text: t('no', values) };
  }

  // --- rendering ---

  // Hits look like GOG's own "in library" mark in the same place; everything else is a quiet note.
  const CHECK = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M3 8.5 6.5 12 13 4.5"/></svg>`;
  const PEOPLE = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true" style="display:block">
    <circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.4c2.1.8 3.5 2.8 3.5 5.6"/></svg>`;
  const LOOKS = {
    note: { css: 'display:block;margin:8px 0;font-size:12px;font-weight:400;line-height:1.4;text-align:left;text-transform:none;white-space:normal;overflow-wrap:anywhere;opacity:.8;' },
    // Classes and colours below are GOG's. The game page chip is darker than theirs (#8f8f8f) to stay readable.
    game: {
      className: 'owned-status',
      icon: '<svg class="ic-svg owned-status__icon" aria-hidden="true"><use href="#owned"></use></svg>',
      css: 'box-sizing:border-box;flex:none;max-width:100%;align-items:center;color:#404040;line-height:1.2;',
    },
    tile: {
      css: `display:block;box-sizing:border-box;width:fit-content;max-width:100%;margin:0 0 4px;padding:3px 5px;border-radius:3px;
        border:1px solid var(--c-inlibrary-border,rgba(64,64,64,.15));background:var(--c-inlibrary-body,#ededed);color:var(--c-inlibrary-content,#404040);
        font-size:10px;font-weight:700;line-height:1.2;text-transform:uppercase;white-space:normal;overflow-wrap:anywhere;`,
    },
    miniCart: { className: 'menu-v3__cart-row-status', icon: CHECK, css: 'display:flex;padding:0 8px 8px;font-size:12px;' },
    miniCartNote: { className: 'menu-v3__cart-row-status', css: 'display:flex;padding:0 8px 8px;font-size:12px;line-height:1.3;' },
    checkout: {
      css: `display:block;box-sizing:border-box;width:fit-content;max-width:100%;margin:8px 0;padding:4px 8px;border-radius:3px;
        border:1px solid var(--tan-200,#d5d2c8);background:var(--tan-100,#edebe4);color:var(--tan-1000,#403d33);
        font-size:12px;line-height:1.3;text-transform:uppercase;overflow-wrap:anywhere;`,
    },
    wishlist: { iconOnly: true, icon: PEOPLE(16), css: 'display:inline-block;vertical-align:middle;margin-right:5px;' },
  };
  const isHit = ({ kind }) => kind === 'yes' || kind === 'partial';

  function badge(parent, before, { kind, text }, look) {
    const { className = '', css, icon = '', iconOnly } = LOOKS[look];
    let el = parent.querySelector(`:scope > [${MARK}]`);
    if (!el) {
      el = document.createElement('span');
      el.setAttribute(MARK, '');
    }
    const key = `${kind}|${look}|${text}`;
    if (el.getAttribute(MARK) !== key) {
      el.setAttribute(MARK, key);
      el.className = className;
      el.style.cssText = css;
      el.innerHTML = icon;
      if (iconOnly) {
        el.title = text;
        el.setAttribute('role', 'img');
        el.setAttribute('aria-label', text);
        if (kind === 'partial') el.style.opacity = '.5';
      } else {
        const label = document.createElement('span');
        label.textContent = text;
        el.append(label);
      }
    }
    if (el.parentElement !== parent) parent.insertBefore(el, before);
  }
  const unbadge = (parent) => parent?.querySelector(`:scope > [${MARK}]`)?.remove();

  // This very product is in the partner's library: the buttons turn grey but still work.
  // GOG hides the ones that don't apply, so the "in cart" and "buy as a gift" states stay as they are.
  const cartLabels = new WeakMap(); // text node -> GOG's own text
  function dimPurchase(buttons, owned) {
    for (const button of buttons?.querySelectorAll('.cart-button:not(.cart-button--in-cart), .buy-now-button') ?? []) {
      const filter = owned ? 'grayscale(1)' : '';
      if (button.style.filter !== filter) button.style.filter = filter;
    }
    const label = buttons?.querySelector('.cart-button:not(.cart-button--in-cart) .cart-button__state-default');
    const text = [...(label?.childNodes ?? [])].findLast((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
    if (!text) return;
    if (!cartLabels.has(text)) cartLabels.set(text, text.data);
    const wanted = owned ? t('buyAgain') : cartLabels.get(text);
    if (text.data !== wanted) text.data = wanted;
  }

  function renderGamePage() {
    const root = document.querySelector('[card-product]');
    const id = toId(root?.getAttribute('card-product'));
    if (!id) return;
    const editions = pageEditions(id);
    learn(slugOf(location.pathname), id, editions);
    lookUpFamily(id);
    const buttons = root.querySelector(`[main-button-decider="${id}"]`);
    const actions = buttons?.parentElement ?? root.querySelector('.product-actions');
    const native = root.querySelector(`.owned-status:not([${MARK}])`);
    const result = verdict(id, editions);
    dimPurchase(buttons, result.kind === 'yes');
    if (native && isHit(result)) {
      badge(native.parentElement, native.nextSibling, result, 'game');
      native.parentElement.style.flexWrap = 'wrap'; // or a narrow screen squeezes the rating
      native.parentElement.style.rowGap = '8px';
      unbadge(actions);
    } else {
      unbadge(native?.parentElement);
      if (actions) badge(actions, buttons ?? actions.firstChild, result, isHit(result) ? 'tile' : 'note');
    }
  }

  function renderTiles() {
    for (const tile of document.querySelectorAll('[data-product-id]')) {
      const id = toId(tile.getAttribute('data-product-id'));
      const slug = slugOf(hrefIn(tile));
      learn(slug, id);
      const parent = tile.querySelector('.product-tile__info') ?? tile;
      const result = verdict(id, state.products[slug]?.editions);
      // Only hits here; renderUi() says when the data is not usable at all.
      if (id && isHit(result)) badge(parent, parent.firstChild, result, 'tile');
      else unbadge(parent);
    }
  }

  // Wishlist and other account lists: an icon in front of the title.
  function renderRows() {
    for (const row of document.querySelectorAll('.product-row[gog-product]')) {
      const id = toId(row.getAttribute('gog-product'));
      const slug = slugOf(hrefIn(row));
      learn(slug, id);
      const parent = row.querySelector('.product-title') ?? row.querySelector('.product-row__title');
      if (!parent) continue;
      const result = verdict(id, state.products[slug]?.editions);
      if (id && isHit(result)) badge(parent, parent.firstChild, result, 'wishlist');
      else unbadge(parent);
    }
  }

  function renderMenu() {
    for (const item of document.querySelectorAll('[menu-product]')) {
      const id = toId(item.getAttribute('menu-product'));
      const slug = slugOf(hrefIn(item));
      learn(slug, id);
      if (!id || !item.getAttribute('ng-repeat')?.includes('cart.products')) continue;
      const result = verdict(id, state.products[slug]?.editions);
      badge(item, null, result, isHit(result) ? 'miniCart' : 'miniCartNote');
    }
  }

  function renderCheckout() {
    for (const row of document.querySelectorAll('[data-testid="cart-section-product-item"]')) {
      const href = hrefIn(row);
      const slug = slugOf(href);
      if (!slug) continue;
      const product = state.products[slug];
      if (state.partner?.updatedAt) lookUp(slug, href);
      lookUpFamily(product?.id);
      const result =
        lookups.get(slug) === 'pending'
          ? { kind: 'no', text: t('checking') }
          : verdict(product?.id, product?.editions);
      const main = row.querySelector('.product-item__wrapper');
      badge(main?.parentElement ?? row, main?.nextSibling ?? null, result, isHit(result) ? 'checkout' : 'note');
    }
  }

  // --- settings: an item in GOG's own menu that expands in place ---

  const LABEL = t('title');
  const ui = {};

  function buildUi() {
    // Light DOM, so GOG's own classes style it like the neighbouring items.
    ui.entry = document.createElement('button');
    ui.entry.type = 'button';
    ui.entry.setAttribute(MARK, 'entry');
    ui.entry.setAttribute('aria-expanded', 'false');
    ui.row = document.createElement('li');
    ui.dot = document.createElement('span');
    ui.dot.setAttribute(MARK, 'dot');
    ui.dot.style.cssText = `position:absolute;top:0;right:0;transform:translate(40%,-40%);width:8px;height:8px;border-radius:50%;
      background:#b91c1c;box-shadow:0 0 0 2px #212121;pointer-events:none;`;

    ui.host = document.createElement('div');
    ui.host.setAttribute(MARK, 'ui');
    ui.host.hidden = true;
    const root = ui.host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        * { box-sizing: border-box; }
        form { padding: 4px 16px 16px; font-size: 14px; line-height: 1.4; text-align: left;
          text-transform: none; letter-spacing: normal; white-space: normal; }
        p { margin: 0 0 8px; overflow-wrap: anywhere; }
        label { display: block; margin: 0 0 8px; }
        input, button { min-height: 44px; border: 1px solid currentColor; border-radius: 4px; color: inherit; background: transparent; }
        input { display: block; width: 100%; margin-top: 4px; padding: 8px;
          font: inherit; font-size: 16px; } /* under 16px iOS zooms the page */
        input::placeholder { color: inherit; opacity: .7; }
        button { flex: 1 1 auto; padding: 8px 12px; font: inherit; font-weight: 600; cursor: pointer; touch-action: manipulation; }
        button[type=submit] { background: #7b237f; border-color: #7b237f; color: #fff; }
        button:disabled { opacity: .6; }
        button:focus-visible, input:focus-visible { outline: 3px solid #1b63ff; outline-offset: 1px; }
        .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
      </style>
      <form class="panel" autocomplete="off">
        <p class="partner"></p>
        <p class="own"></p>
        <label>${t('token')}<input name="token" type="password" autocapitalize="off" autocomplete="off"></label>
        <p class="message" role="status"></p>
        <div class="row">
          <button type="submit">${t('save')}</button>
          <button type="button" class="sync">${t('sync')}</button>
        </div>
      </form>`;
    for (const name of ['panel', 'partner', 'own', 'message', 'sync']) ui[name] = root.querySelector(`.${name}`);
    const { token } = ui.panel.elements;

    const open = (shown) => {
      ui.host.hidden = !shown;
      ui.entry.setAttribute('aria-expanded', String(shown));
      if (!shown) return;
      token.value = '';
      token.placeholder = state.config ? t('tokenSaved') : '';
      ui.message.textContent = '';
      ui.host.scrollIntoView({ block: 'nearest' });
    };
    const syncAll = async () => {
      ui.sync.disabled = true;
      ui.message.textContent = t('syncing');
      await Promise.all([syncOwn(true), refreshPartner(true)]);
      ui.sync.disabled = false;
      ui.message.textContent = state.syncTry.error || state.partnerTry.error ? t('partly') : t('done');
    };

    ui.entry.addEventListener('click', () => open(ui.host.hidden));
    ui.panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // close the settings, not the whole menu
      open(false);
      ui.entry.focus();
    });
    // Keep GOG's menu from treating our clicks as its own.
    for (const el of [ui.entry, ui.host]) el.addEventListener('click', (e) => e.stopPropagation());
    ui.sync.addEventListener('click', () => {
      if (state.config) return syncAll();
      ui.message.textContent = t('needToken');
    });
    ui.panel.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nextToken = token.value.trim() || state.config?.token;
      if (!nextToken) return void (ui.message.textContent = t('needToken'));
      if (nextToken !== state.config?.token) {
        // Another account: cached data no longer applies.
        for (const key of ['partner', 'partnerTry', 'syncTry']) await save(key, structuredClone(DEFAULTS[key]));
      }
      await save('config', { token: nextToken });
      token.value = '';
      token.placeholder = t('tokenSaved');
      await syncAll();
    });
  }

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  const isVisible = (el) => Boolean(el?.getClientRects().length);
  function findSpot() {
    // The account menu is one and the same list on mobile and desktop.
    const after = document.querySelector('.menu-v3__user-list [data-header-item="orders_settings"]')?.closest('li');
    if (!after) return { kind: 'float' }; // no such menu
    const triggers = ['.menu-v3__button--avatar', '[gog-menu-v3-dropdown-trigger="mobile-nav"]'];
    return { kind: 'menu', after, trigger: triggers.map((s) => document.querySelector(s)).find(isVisible) };
  }

  const STYLES = {
    menu: {
      className: 'menu-v3__dropdown-item',
      html: `<span class="menu-v3__dropdown-item-label">${LABEL}</span>`,
      entry: 'width:100%;text-align:left;',
      host: '',
    },
    float: {
      className: '',
      html: PEOPLE(22),
      entry: `position:fixed;z-index:2147483000;right:calc(12px + env(safe-area-inset-right));bottom:calc(12px + env(safe-area-inset-bottom));
        display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:50%;background:#7b237f;color:#fff;cursor:pointer;`,
      host: `position:fixed;z-index:2147483000;right:12px;bottom:68px;width:min(340px,calc(100vw - 24px));max-height:calc(100vh - 84px);
        overflow:auto;padding-top:16px;font-family:system-ui,sans-serif;border-radius:8px;background:#fff;color:#212121;box-shadow:0 4px 24px #0008;`,
    },
  };

  function placeUi() {
    const spot = findSpot();
    if (ui.kind !== spot.kind) {
      ui.kind = spot.kind;
      const style = STYLES[spot.kind];
      ui.entry.className = style.className;
      ui.entry.innerHTML = style.html;
      ui.entry.style.cssText = style.entry;
      ui.entry.setAttribute('aria-label', LABEL);
      ui.host.style.cssText = style.host;
      if (spot.kind === 'menu') ui.row.append(ui.entry, ui.host);
      else ui.row.remove();
    }
    if (spot.kind === 'float') {
      if (ui.entry.parentElement !== document.body) document.body.append(ui.entry, ui.host);
      return spot;
    }
    if (ui.row.parentElement !== spot.after.parentElement) spot.after.after(ui.row);
    // Follow the menu theme: take the colour of a neighbouring item.
    const { color } = getComputedStyle(spot.after.firstElementChild);
    if (ui.host.style.color !== color) ui.host.style.color = color;
    return spot;
  }

  function renderUi() {
    if (!ui.host) buildUi();
    const spot = placeUi();
    const trigger = spot.trigger ?? ui.entry;
    const { partner, partnerTry, syncTry } = state;
    const problem = dataProblem();

    if (problem && ui.dot.parentElement !== trigger) {
      if (getComputedStyle(trigger).position === 'static') trigger.style.position = 'relative';
      trigger.append(ui.dot);
    } else if (!problem) ui.dot.remove();

    // Lists mark only hits, so say when their absence means nothing.
    const row = document.querySelector('.product-row[gog-product]');
    const list = document.querySelector('[selenium-id="paginatedProductsGrid"]') ?? row?.closest('.list') ?? row?.parentElement;
    if (list && problem) badge(list.parentElement, list, { kind: 'unknown', text: t('incomplete', { x: problem }) }, 'note');
    else if (list) unbadge(list.parentElement);

    const withError = (text, error) => (error ? `${text} ${t('error', { x: errorText(error) })}` : text);
    setText(ui.partner, withError(
      partner?.updatedAt
        ? t('partnerInfo', { n: partnerName(), c: partner.ids.length, d: age(partner.updatedAt) })
        : `${problem[0].toUpperCase()}${problem.slice(1)}.`,
      partnerTry.error,
    ));
    setText(ui.own, withError(
      syncTry.okAt ? t('ownInfo', { c: syncTry.count, d: age(new Date(syncTry.okAt).toISOString()) }) : t('ownNone'),
      syncTry.error,
    ));
  }

  function render() {
    // Menu and tiles first: they teach the slug -> ID map the checkout needs.
    for (const step of [renderMenu, renderTiles, renderRows, renderGamePage, renderCheckout, renderUi]) {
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
    attributeFilter: ['card-product', 'data-product-id', 'gog-product', 'menu-product', 'href', 'data-theme'],
  });
  addEventListener('resize', renderUi); // the menu differs between mobile and desktop widths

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
