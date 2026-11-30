// Генерирует patches/*.patch (см. patches/README.md). Запуск: node scripts/make-patches.mjs
// Каждая правка — «было → стало» относительно извлечённого renderer; вхождение «было» должно быть ровно одно.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTwoFilesPatch } from 'diff';
import * as ex from './extract-upstream.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let text = ex.extractRenderer(readFileSync(ex.INJECT_PATH, 'utf8'));

// count — сколько ровно вхождений «было» ожидается (по умолчанию 1); заменяются все
function replaceExact(src, from, to, count = 1) {
  const n = src.split(from).length - 1;
  if (n !== count) throw new Error(`ожидалось вхождений: ${count}, найдено ${n}: ${from.slice(0, 80)}`);
  return src.split(from).join(to);
}

function makePatch(file, why, edits) {
  const before = text;
  for (const [from, to, count] of edits) text = replaceExact(text, from, to, count);
  const diff = createTwoFilesPatch('a/renderer.js', 'b/renderer.js', before, text, '', '', { context: 3 });
  const header = why.map((l) => '# ' + l).join('\n') + '\n';
  // убираем строку "===" и Index, оставляем ---/+++/@@
  const body = diff
    .split('\n')
    .filter((l) => !/^={3,}$/.test(l) && !l.startsWith('Index:'))
    .join('\n');
  writeFileSync(join(root, 'patches', file), header + body);
  console.log('ok', file);
}

makePatch(
  '001-web-api-prefix.patch',
  [
    'Зачем: веб-клиент music.yandex.ru ходит в https://api.music.yandex.ru/, а не в api.music.yandex.net',
    '(десктоп). Без этого не срабатывает ни один перехват API: метаданные, удалённые треки, тексты, лайки.',
    'См. docs/RECON.md §3a, docs/DECISIONS.md ADR-007. Кандидат в PR апстриму (выбор хоста по клиенту).',
  ],
  [
    [
      "    const API_PREFIX = 'https://api.music.yandex.net/';",
      "    const API_PREFIX = 'https://api.music.yandex.ru/';",
    ],
  ],
);

makePatch(
  '002-web-api-auth.patch',
  [
    'Зачем: веб-клиент авторизуется cookie, заголовка authorization нет. Заголовки клиента запоминаем',
    'по x-yandex-music-client (+ multi-auth-user-id), а свои запросы к API шлём с credentials:include,',
    'иначе они уйдут без cookie. Запросы идут только на API_PREFIX (ADR-008). ADR-007.',
  ],
  [
    [
      "    const API_HEADERS = ['authorization', 'x-yandex-music-client', 'x-yandex-music-device', 'accept-language'];",
      "    const API_HEADERS = ['authorization', 'x-yandex-music-client', 'x-yandex-music-device', 'x-yandex-music-multi-auth-user-id', 'accept-language'];",
    ],
    [
      "                    if (h.has('authorization')) {",
      "                    if (h.has('authorization') || h.has('x-yandex-music-client')) {",
    ],
    [
      '        return fetch(API_PREFIX + path, Object.assign({}, init, { headers }));',
      "        return fetch(API_PREFIX + path, Object.assign({ credentials: 'include' }, init, { headers }));",
    ],
  ],
);

makePatch(
  '003-web-media-resolver.patch',
  [
    'Зачем: CSP music.yandex.ru (media-src) не пускает raw.githubusercontent.com, но разрешает blob:.',
    'Адрес замены превращается в blob: через расширение — window.__fkcResolveMedia из page-shim',
    '(расширение скачивает файл и отдаёт байты странице). Не скачалось — играет оригинал Яндекса,',
    'а не тишина. Свои файлы пользователя уже blob: и проходят без изменений. ADR-006.',
    'Кандидат в PR апстриму: точка расширения «резолвер адреса звука» (на десктопе — адрес как есть).',
  ],
  [
    [
      '    function makeDownloadInfo(base, trackId, url, quality) {',
      [
        '    // Веб-порт: адрес замены → адрес, который страница может играть (blob: из расширения)',
        '    async function resolveAudio(trackId, url) {',
        '        const r = window.__fkcResolveMedia;',
        "        if (typeof r !== 'function') return url;",
        '        try { return await r(url); }',
        "        catch (e) { console.error('[F_ckCensor] замена не скачалась:', trackId, e && e.message); return null; }",
        '    }',
        '',
        '    function makeDownloadInfo(base, trackId, url, quality) {',
      ].join('\n'),
    ],
    [
      [
        '        proto.getFileInfo = async function(params, ...rest) {',
        '            const trackId = params && params.trackId;',
        '            const url = getReplacementUrl(trackId);',
        '            if (!url) return origSingle.call(this, params, ...rest);',
        '',
        '            // Сначала настоящий ответ: из него берём остальные поля. Если трек недоступен',
        '            // или запрос упал — собираем ответ сами. Свой трек сервер не знает — его не спрашиваем.',
        '            let res = null;',
        '            if (!isCustomId(trackId)) {',
        '                try { res = await origSingle.call(this, params, ...rest); } catch(_) {}',
        '            }',
      ].join('\n'),
      [
        '        proto.getFileInfo = async function(params, ...rest) {',
        '            const trackId = params && params.trackId;',
        '            const remote = getReplacementUrl(trackId);',
        '            if (!remote) return origSingle.call(this, params, ...rest);',
        '',
        '            // Сначала настоящий ответ: из него берём остальные поля. Если трек недоступен',
        '            // или запрос упал — собираем ответ сами. Свой трек сервер не знает — его не спрашиваем.',
        '            let res = null;',
        '            if (!isCustomId(trackId)) {',
        '                try { res = await origSingle.call(this, params, ...rest); } catch(_) {}',
        '            }',
        '            const url = await resolveAudio(trackId, remote);',
        '            if (!url) {',
        '                if (res) return res;',
        '                return origSingle.call(this, params, ...rest);',
        '            }',
      ].join('\n'),
    ],
    [
      [
        '                for (const id of hits) {',
        '                    const url = getReplacementUrl(id);',
        '                    const i = list.findIndex((d) => d && String(d.trackId) === id);',
      ].join('\n'),
      [
        '                const resolved = await Promise.all(hits.map((id) => resolveAudio(id, getReplacementUrl(id))));',
        '                for (const [n, id] of hits.entries()) {',
        '                    const url = resolved[n];',
        '                    if (!url) continue;',
        '                    const i = list.findIndex((d) => d && String(d.trackId) === id);',
      ].join('\n'),
    ],
  ],
);

makePatch(
  '004-web-routes.patch',
  [
    'Зачем: десктопный клиент адресует страницы параметрами (/album?albumId=…&trackId=…, /playlists?playlistUuid=…),',
    'а веб — путём (/album/5265133/track/40498600, /artist/<id>, /playlists/<uuid>). Без этого в вебе не находятся',
    'id трека/альбома/исполнителя: нет значков подменённых треков (BACKLOG B-002), «сейчас играет», пунктов меню',
    'и обновления страницы альбома. routeParam понимает оба формата. Кандидат в PR апстриму (без вреда десктопу).',
  ],
  [
    [
      '    window.__fkCensorInjected = true;\n',
      [
        '    window.__fkCensorInjected = true;',
        '',
        '    // Веб-порт: id из адреса страницы в обоих форматах — ?trackId=123 (десктоп) и /track/123 (веб)',
        "    const ROUTE_SEGMENT = { trackId: 'track', albumId: 'album', artistId: 'artist', playlistUuid: 'playlists' };",
        '    function routeParam(href, name) {',
        '        try {',
        '            const u = new URL(href, location.href);',
        '            const q = u.searchParams.get(name);',
        '            if (q) return q;',
        "            const parts = u.pathname.split('/').filter(Boolean);",
        '            const i = parts.lastIndexOf(ROUTE_SEGMENT[name]);',
        '            return i >= 0 && parts[i + 1] ? decodeURIComponent(parts[i + 1]) : null;',
        '        } catch (_) { return null; }',
        '    }',
        '    const pageParam = (name) => routeParam(location.href, name);',
        '',
      ].join('\n'),
    ],
    [
      [
        '                try {',
        "                    const q = new URL(link.getAttribute('href'), location.href).searchParams;",
        "                    trackId = q.get('trackId') || '';",
        "                    albumId = q.get('albumId') || '';",
        '                } catch (_) {}',
      ].join('\n'),
      [
        "                trackId = routeParam(link.getAttribute('href'), 'trackId') || '';",
        "                albumId = routeParam(link.getAttribute('href'), 'albumId') || '';",
      ].join('\n'),
    ],
    [
      [
        '        const a = title.querySelector(\'a[data-test-id="TRACK_TITLE"], a[href*="trackId="]\');',
        '        if (!a) return null;',
        "        try { return new URL(a.getAttribute('href'), location.href).searchParams.get('trackId'); }",
        '        catch (_) { return null; }',
      ].join('\n'),
      [
        '        const a = title.querySelector(\'a[data-test-id="TRACK_TITLE"], a[href*="trackId="], a[href*="/track/"]\');',
        '        if (!a) return null;',
        "        return routeParam(a.getAttribute('href'), 'trackId');",
      ].join('\n'),
    ],
    [
      ['        const params = new URLSearchParams(location.search);', '        const m = getMeta();'].join('\n'),
      '        const m = getMeta();',
    ],
    ["            const albumId = params.get('albumId');", "            const albumId = pageParam('albumId');"],
    ["            const artistId = params.get('artistId');", "            const artistId = pageParam('artistId');"],
    [
      [
        '        const link = scope && scope.querySelector(\'a[href*="trackId="]\');',
        '        if (link) {',
        "            try { return new URL(link.getAttribute('href'), location.href).searchParams.get('trackId'); } catch (_) {}",
        '        }',
      ].join('\n'),
      [
        '        const link = scope && scope.querySelector(\'a[href*="trackId="], a[href*="/track/"]\');',
        '        if (link) {',
        "            const id = routeParam(link.getAttribute('href'), 'trackId');",
        '            if (id) return id;',
        '        }',
      ].join('\n'),
    ],
    [
      [
        '                        let id = null;',
        "                        try { id = new URL(a.getAttribute('href'), location.href).searchParams.get('trackId'); } catch (_) {}",
      ].join('\n'),
      "                        const id = routeParam(a.getAttribute('href'), 'trackId');",
    ],
    [
      [
        '        const link = scope && scope.querySelector(\'a[href*="albumId="]\');',
        '        if (link) {',
        "            try { return new URL(link.getAttribute('href'), location.href).searchParams.get('albumId'); } catch (_) {}",
        '        }',
      ].join('\n'),
      [
        '        const link = scope && scope.querySelector(\'a[href*="albumId="], a[href*="/album/"]\');',
        '        if (link) {',
        "            const id = routeParam(link.getAttribute('href'), 'albumId');",
        '            if (id) return id;',
        '        }',
      ].join('\n'),
    ],
    [
      "        if (location.pathname.startsWith('/album')) return new URLSearchParams(location.search).get('albumId');",
      "        if (location.pathname.startsWith('/album')) return pageParam('albumId');",
    ],
    [
      [
        '        const q = new URLSearchParams(location.search);',
        "        if (location.pathname === '/album' && isNum(q.get('albumId') || '')) return { albumId: q.get('albumId') };",
        "        if (location.pathname.startsWith('/playlists') && (q.get('playlistUuid') || '').startsWith('lk.')) return { likes: true };",
      ].join('\n'),
      [
        "        const albumId = pageParam('albumId') || '';",
        "        if (location.pathname.startsWith('/album') && isNum(albumId) && !pageParam('trackId')) return { albumId };",
        "        if (location.pathname.startsWith('/playlists') && (pageParam('playlistUuid') || '').startsWith('lk.')) return { likes: true };",
      ].join('\n'),
    ],
    [
      "            if (!location.pathname.startsWith('/playlists') || !(new URLSearchParams(location.search).get('playlistUuid') || '').startsWith('lk.')) return;",
      "            if (!location.pathname.startsWith('/playlists') || !(pageParam('playlistUuid') || '').startsWith('lk.')) return;",
    ],
    [
      "        if (!location.pathname.startsWith('/album') || new URLSearchParams(location.search).get('albumId') !== String(albumId)) return;",
      "        if (!location.pathname.startsWith('/album') || pageParam('albumId') !== String(albumId)) return;",
    ],
  ],
);

makePatch(
  '005-fake-response-clone.patch',
  [
    'Зачем: веб-клиент читает ответы API через response.clone() (каждый ответ — дважды). Свой ответ',
    'fakeJsonResponse получает адрес через defineProperty на экземпляре, а clone() его теряет (url === ""),',
    'и подмена такой копии не применяется. Пример: блок альбомов исполнителя без своих альбомов',
    '(сервер отвечает 404 → пустой блок → альбомы из базы не вставляются). Адрес переживает clone().',
    'Кандидат в PR апстриму (десктопу не вредит).',
  ],
  [
    [
      [
        '    function fakeJsonResponse(url, body, status) {',
        "        const r = new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });",
        "        Object.defineProperty(r, 'url', { value: url });",
        '        return r;',
        '    }',
      ].join('\n'),
      [
        '    // адрес должен пережить clone(): веб-клиент читает ответы через копию',
        '    function withUrl(r, url) {',
        "        Object.defineProperty(r, 'url', { value: url });",
        '        const clone = r.clone;',
        "        Object.defineProperty(r, 'clone', { value: function() { return withUrl(clone.call(this), url); } });",
        '        return r;',
        '    }',
        '    function fakeJsonResponse(url, body, status) {',
        "        const r = new Response(JSON.stringify(body), { status: status || 200, headers: { 'Content-Type': 'application/json' } });",
        '        return withUrl(r, url);',
        '    }',
      ].join('\n'),
    ],
  ],
);

makePatch(
  '006-web-lyrics-blob.patch',
  [
    'Зачем: текст песни апстрим отдаёт клиенту ссылкой data:text/plain (downloadUrl), а клиент скачивает',
    'её запросом. В CSP music.yandex.ru в connect-src нет data:, зато есть blob: (RECON §2, H4) — отдаём',
    'тот же текст адресом blob:. Адреса переиспользуются для одинакового текста; старые освобождаются',
    '(не больше LYRICS_BLOBS_MAX). Кандидат в PR апстриму (на десктопе blob: тоже работает).',
  ],
  [
    [
      '    async function lyricsResponse(url, id, raw) {',
      [
        '    // текст → адрес blob: (connect-src веба пускает blob:, но не data:)',
        '    const LYRICS_BLOBS_MAX = 32;',
        '    const lyricsBlobs = new Map();',
        '    function lyricsDownloadUrl(body) {',
        '        let u = lyricsBlobs.get(body);',
        '        if (u) { lyricsBlobs.delete(body); lyricsBlobs.set(body, u); return u; }',
        "        u = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));",
        '        lyricsBlobs.set(body, u);',
        '        if (lyricsBlobs.size > LYRICS_BLOBS_MAX) {',
        '            const [oldBody, oldUrl] = lyricsBlobs.entries().next().value;',
        '            lyricsBlobs.delete(oldBody);',
        '            URL.revokeObjectURL(oldUrl);',
        '        }',
        '        return u;',
        '    }',
        '    async function lyricsResponse(url, id, raw) {',
      ].join('\n'),
    ],
    [
      "            downloadUrl: 'data:text/plain;charset=utf-8,' + encodeURIComponent(body),",
      '            downloadUrl: lyricsDownloadUrl(body),',
    ],
  ],
);

makePatch(
  '007-web-reports-off.patch',
  [
    'Зачем: жалобы и журнал своих треков выключены до разрешения авторов очередей (ADR-008). Без патча',
    'апстрим при сохранении своей подмены молча шлёт жалобу в Supabase, а в окнах подмены трека и альбома',
    'есть кнопка «Сообщить о цензуре». reportCensor и logAddedTracks выходят сразу, без сети; кнопки не',
    'показываются. Вторая линия защиты — page-shim отклоняет запросы к *.supabase.co.',
  ],
  [
    [
      '    async function logAddedTracks(albumId, albumTitle, albumArtists, tracks) {\n',
      [
        '    // Веб-порт: жалобы и журнал своих треков выключены (ADR-008) — ни одного запроса в очереди',
        '    const REPORTS_OFF = true;',
        '',
        '    async function logAddedTracks(albumId, albumTitle, albumArtists, tracks) {',
        '        if (REPORTS_OFF) return;',
        '',
      ].join('\n'),
    ],
    [
      '    async function reportCensor(id, replaced, info, type, extra) {\n',
      '    async function reportCensor(id, replaced, info, type, extra) {\n        if (REPORTS_OFF) return false;\n',
    ],
    [
      '        foot.appendChild(report);\n        foot.appendChild(right);\n',
      [
        '        // кнопка жалобы не показывается (ADR-008); кнопки справа остаются справа',
        "        if (REPORTS_OFF) right.style.marginLeft = 'auto';",
        '        else foot.appendChild(report);',
        '        foot.appendChild(right);',
        '',
      ].join('\n'),
      2,
    ],
  ],
);

makePatch(
  '008-web-track-card-menu.patch',
  [
    'Зачем: в карточке трека (TrackModal, адрес /album/<id>/track/<id>) у меню «⋯» нет data-test-id, его',
    'открывает кнопка TRACK_HEADER_CONTEXT_MENU_BUTTON. Пункт «Подменить трек» туда не добавлялся (smoke 4.10).',
    'Ссылки рядом с кнопкой ведут на похожие треки, поэтому id берём из пропа track компонента карточки',
    '(React fiber над кнопкой): карточка открывается и окном поверх другой страницы (/search?…), где в',
    'адресе трека нет. Запасной вариант — адрес страницы (pageParam). Разметка и fiber сняты владельцем',
    '2026-11-30. Кандидат в PR апстриму, если у десктопа та же карточка.',
  ],
  [
    [
      [
        '    function trackIdForMenu(menu) {',
        "        const holder = menu.closest('[aria-labelledby]');",
        "        const btn = holder && document.getElementById(holder.getAttribute('aria-labelledby'));",
        '        if (!btn) return null;',
        '',
      ].join('\n'),
      [
        '    function trackIdForMenu(menu) {',
        "        const holder = menu.closest('[aria-labelledby]');",
        "        const btn = holder && document.getElementById(holder.getAttribute('aria-labelledby'));",
        '        if (!btn) return null;',
        '        // карточка трека: трек — из пропа track карточки, иначе из адреса (ссылки рядом — на похожие треки)',
        "        if (btn.getAttribute('data-test-id') === TRACK_HEADER_MENU_BUTTON) return trackIdFromTrackProp(btn) || pageParam('trackId');",
        '',
      ].join('\n'),
    ],
    [
      ["    // id трека из аналитического контекста React (props objectType: 'track', objectId),"].join('\n'),
      [
        '    // id трека из пропа track ближайшего компонента выше (карточка трека: { track: { id, title, … } })',
        '    function trackIdFromTrackProp(el) {',
        "        const key = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));",
        '        let f = key ? el[key] : null;',
        '        for (let i = 0; f && i < 40; i++, f = f.return) {',
        '            const t = f.memoizedProps && f.memoizedProps.track;',
        "            if (t && typeof t === 'object' && t.id != null && isNum(String(t.id))) return String(t.id);",
        '        }',
        '        return null;',
        '    }',
        '',
        "    // id трека из аналитического контекста React (props objectType: 'track', objectId),",
      ].join('\n'),
    ],
    [
      [
        '    function injectTrackMenus() {',
        '        document.querySelectorAll(\'[data-test-id="TRACK_CONTEXT_MENU"], [data-test-id="VIBE_CONTEXT_MENU"]\').forEach((menu) => {',
      ].join('\n'),
      [
        '    // Меню «⋯» карточки трека: без data-test-id, открывается этой кнопкой',
        "    const TRACK_HEADER_MENU_BUTTON = 'TRACK_HEADER_CONTEXT_MENU_BUTTON';",
        '    function isTrackHeaderMenu(menu) {',
        "        const holder = menu.closest('[aria-labelledby]');",
        "        const btn = holder && document.getElementById(holder.getAttribute('aria-labelledby'));",
        "        return !!btn && btn.getAttribute('data-test-id') === TRACK_HEADER_MENU_BUTTON;",
        '    }',
        '',
        '    function injectTrackMenus() {',
        '        const menus = [...document.querySelectorAll(\'[data-test-id="TRACK_CONTEXT_MENU"], [data-test-id="VIBE_CONTEXT_MENU"]\')];',
        '        for (const m of document.querySelectorAll(\'[role="menu"]\')) if (!menus.includes(m) && isTrackHeaderMenu(m)) menus.push(m);',
        '        menus.forEach((menu) => {',
      ].join('\n'),
    ],
  ],
);

makePatch(
  '009-web-track-card-badge.patch',
  [
    'Зачем: в карточке трека (data-test-id TRACK_PAGE: своя страница или окно поверх другой) нет значка',
    'подмены — refreshBadges апстрима знает только строки списков и шапки альбома и исполнителя (smoke этапа 5).',
    'Значок встаёт в строку «Трек» сразу после родной метки 18+, а без неё — в конец этой строки. Трек — из',
    'пропа track карточки (trackIdFromTrackProp, патч 008), иначе из адреса.',
  ],
  [
    [
      '    function updateTrackTitle(title) {',
      [
        '    // Карточка трека: значок в строке «Трек» (ENTITY_NAME) после родной метки 18+',
        '    function updateTrackCard(card) {',
        '        const header = card.querySelector(\'[data-test-id="ENTITY_HEADER"]\') || card;',
        "        let badge = header.querySelector('[' + BADGE_ATTR + '][data-fkc-card]');",
        "        const btn = card.querySelector('[data-test-id=\"' + TRACK_HEADER_MENU_BUTTON + '\"]');",
        "        const id = (btn && trackIdFromTrackProp(btn)) || pageParam('trackId');",
        '        const name = header.querySelector(\'[data-test-id="ENTITY_NAME"]\');',
        '        if (!name || !isTrackSpoofed(id) || hasAddonBadge(header)) {',
        '            if (badge) badge.remove();',
        '            return;',
        '        }',
        '        if (!badge) {',
        "            badge = makeBadge('Трек был подменён F_ckCensor');",
        "            badge.setAttribute('data-fkc-card', '');",
        "            badge.style.verticalAlign = 'middle';",
        '        }',
        '        const mark = name.querySelector(\'svg[data-test-id="EXPLICIT_MARK_ICON"]:not([data-fkc-icon])\');',
        '        const after = mark && mark.parentElement !== name ? mark.parentElement : mark;',
        '        if (after) { if (after.nextElementSibling !== badge) after.after(badge); }',
        '        else if (name.lastElementChild !== badge) name.appendChild(badge);',
        '    }',
        '',
        '    function updateTrackTitle(title) {',
      ].join('\n'),
    ],
    [
      '        document.querySelectorAll(\'[class*="Meta_titleContainer__"]\').forEach(updateTrackTitle);\n',
      [
        '        document.querySelectorAll(\'[class*="Meta_titleContainer__"]\').forEach(updateTrackTitle);',
        '        document.querySelectorAll(\'[data-test-id="TRACK_PAGE"]\').forEach(updateTrackCard);',
        '',
      ].join('\n'),
    ],
  ],
);

makePatch(
  '010-web-history-titles.patch',
  [
    'Зачем: событие «замена играет» несёт название и исполнителей только из метаданных базы, а они есть',
    'у малой части треков (в базе 2026-11-30 — у 161 из ~2400). Десктопная программа ищет названия сама, а',
    'в вебе в истории popup оставалось «Трек <id>» (smoke этапа 5). rememberTrack запоминает ещё название и',
    'исполнителей трека — каким его видит пользователь, после подмены, — а noteReplaced берёт их, если в базе',
    'пусто. Кандидат в PR апстриму (программе тоже меньше искать).',
  ],
  [
    [
      [
        "            artistId: t.artists && t.artists[0] && t.artists[0].id != null ? String(t.artists[0].id) : '',",
        '        };',
      ].join('\n'),
      [
        "            artistId: t.artists && t.artists[0] && t.artists[0].id != null ? String(t.artists[0].id) : '',",
        "            title: typeof t.title === 'string' ? t.title : '',",
        "            artists: Array.isArray(t.artists) ? t.artists.map((a) => a && a.name).filter(Boolean).join(', ') : '',",
        '        };',
      ].join('\n'),
    ],
    [
      [
        "        const title = (dto && dto.title) || spoof.title || '';",
        '        const artists = (dto && dto.artists) || spoof.artists || [];',
        "        const artist = artists.map((a) => a && a.name).filter(Boolean).join(', ');",
      ].join('\n'),
      [
        '        // в базе названия нет — каким трек пришёл от Яндекса (уже с подменой), см. rememberTrack',
        '        const seen = knownTracks.get(id) || {};',
        "        const title = (dto && dto.title) || spoof.title || seen.title || '';",
        '        const artists = (dto && dto.artists) || spoof.artists || [];',
        "        const artist = artists.map((a) => a && a.name).filter(Boolean).join(', ') || seen.artists || '';",
      ].join('\n'),
    ],
  ],
);

makePatch(
  '011-web-custom-full-info.patch',
  [
    'Зачем: карточка трека в вебе запрашивает tracks/{id}/full-info. Для своего трека базы апстрим отвечает на',
    'любой tracks/{id}/… «не найдено» (404), и карточка падает: «При выполнении действия произошла ошибка»',
    '(smoke 5.14, альбом 2000000001). Десктоп этот запрос, видимо, не делает. Отвечаем сами: трек — тот же',
    'объект, что на tracks/{id} (customTrackDto), похожих треков и других версий нет, исполнители — из базы.',
    'Поля — как в ответе Яндекса для обычного трека (снят владельцем 2026-11-30). Кандидат в PR апстриму.',
  ],
  [
    [
      '    function splitCustomIds(list) {',
      [
        '    // Карточка трека (tracks/{id}/full-info) для своего трека: как ответ Яндекса, без похожих треков',
        '    // и других версий; id трека и исполнителей здесь строками — как у Яндекса (патч 011)',
        '    function customFullInfo(id) {',
        '        const track = customTrackDto(id);',
        '        if (!track) return null;',
        '        track.id = String(track.id);',
        '        const artists = (track.artists || []).filter((a) => a && a.id != null).map((a) => ({',
        "            id: String(a.id), name: a.name || '', various: false, composer: false, available: true,",
        '            genres: [], disclaimers: [], links: [], ticketsAvailable: false,',
        '            counts: { tracks: 0, directAlbums: 0, alsoAlbums: 0, alsoTracks: 0 },',
        '            ratings: { week: 0, month: 0, day: 0 },',
        '        }));',
        '        return { track, similarTracks: [], otherVersions: {}, aliases: [], artists };',
        '    }',
        '',
        '    function splitCustomIds(list) {',
      ].join('\n'),
    ],
    [
      '            if (path.length === 2) out.fake = fakeJsonResponse(url, wrap([customTrackDto(id)].filter(Boolean)));',
      [
        '            if (path.length === 2) out.fake = fakeJsonResponse(url, wrap([customTrackDto(id)].filter(Boolean)));',
        "            else if (path.length === 3 && path[2] === 'full-info' && customFullInfo(id)) out.fake = fakeJsonResponse(url, wrap(customFullInfo(id)));",
      ].join('\n'),
    ],
  ],
);

makePatch(
  '012-web-playlist-route.patch',
  [
    'Зачем: после «Собрать без цензуры» кнопка «Открыть плейлист» переходит по адресу десктопа',
    '/playlists?playlistUuid=…, а веб адресует плейлист путём: /playlists/<uuid> (разведка владельца',
    '2026-11-30: «Мне нравится» открыт как /playlists/lk.…).',
  ],
  [
    [
      "window.next.router.push('/playlists?playlistUuid=' + r.uuid);",
      "window.next.router.push('/playlists/' + encodeURIComponent(r.uuid));",
    ],
  ],
);

makePatch(
  '013-web-build-needs-active.patch',
  [
    'Зачем: сборка берёт замены через getReplacementUrl, а он на паузе или при «GitHub недоступен» отдаёт null.',
    'Тогда повторное «Собрать» заменяет в плейлисте (*) все треки оригиналами с цензурой: апстрим очищает',
    'плейлист и вставляет треки заново. В вебе «недоступен» бывает и от короткого сбоя сети (smoke 5.14).',
    'Если подмена сейчас не работает, сборка не начинается и в аккаунте ничего не меняется. Кандидат в PR апстриму.',
  ],
  [
    [
      "                if (!uid) throw new Error('не удалось узнать аккаунт');",
      [
        "                if (!uid) throw new Error('не удалось узнать аккаунт');",
        '                // подмена на паузе или нет связи с GitHub: собрали бы оригиналы с цензурой (патч 013)',
        "                if (window.__fkCensorActive !== true) throw new Error('подмена сейчас не работает (пауза или нет связи с GitHub). Включите её и попробуйте ещё раз');",
      ].join('\n'),
    ],
  ],
);

makePatch(
  '014-web-build-hidden-on-pause.patch',
  [
    'Зачем: на паузе звёздочка «Собрать без цензуры» и пункты меню оставались (smoke 6.3), хотя собрать нечего:',
    'замены выключены пользователем. Теперь на паузе их нет; после включения кнопка возвращается сразу',
    '(проверка и при обновлении значков, которое page-shim вызывает при смене состояния).',
    'При «GitHub недоступен» кнопка остаётся, а сборка отказывает с пояснением (патч 013).',
  ],
  [
    [
      '    function uncensoredContext() {',
      [
        '    function uncensoredContext() {',
        '        if (window.__fkCensorEnabled !== true) return null; // на паузе кнопки нет (патч 014)',
      ].join('\n'),
    ],
    [
      "            if (!location.pathname.startsWith('/playlists') || !(pageParam('playlistUuid') || '').startsWith('lk.')) return;",
      "            if (window.__fkCensorEnabled !== true || !location.pathname.startsWith('/playlists') || !(pageParam('playlistUuid') || '').startsWith('lk.')) return;",
    ],
    [
      '            last.parentElement.insertBefore(ugcItem, last);',
      '            if (window.__fkCensorEnabled === true) last.parentElement.insertBefore(ugcItem, last);',
    ],
    ['            try { refreshBadges(); }', '            try { refreshBadges(); injectUncensoredButton(); }'],
  ],
);

makePatch(
  '015-web-build-wait-uploads.patch',
  [
    'Зачем: после первой сборки альбома часть заменённых треков оказалась в начале плейлиста (*), а не на своих',
    'местах (smoke 6.5); повторная сборка, без новых загрузок, порядок исправила. Загрузку Яндекс сам кладёт в',
    'плейлист — сверху — когда обработает файл, а вставка ещё не обработанной загрузки пропадает. Перед',
    'расстановкой ждём, пока все новые загрузки появятся в плейлисте (до UGC_WAIT_MS). Не дождались —',
    'расставляем как есть и говорим, что нажать «Собрать» ещё раз. Кандидат в PR апстриму.',
  ],
  [
    [
      '    // сборка плейлиста key/title из треков source; step — подписи хода работы',
      [
        '    // Новые загрузки: обработанную Яндекс сам добавляет в плейлист. Ждём, пока появятся все;',
        '    // возвращает, сколько не дождались (патч 015)',
        '    const UGC_WAIT_MS = 90000;',
        '    async function waitUploads(uid, kind, ids, step) {',
        '        const until = Date.now() + UGC_WAIT_MS;',
        '        for (;;) {',
        '            const cur = await getPlaylist(uid, kind);',
        '            const have = new Set((cur.tracks || []).map((e) => String(idOf(e))));',
        '            const left = ids.filter((id) => !have.has(id)).length;',
        '            if (!left || Date.now() >= until) return left;',
        "            step('Яндекс обрабатывает загруженные треки: готово ' + (ids.length - left) + ' из ' + ids.length + '…');",
        '            await new Promise((r) => setTimeout(r, 3000));',
        '        }',
        '    }',
        '',
        '    // сборка плейлиста key/title из треков source; step — подписи хода работы',
      ].join('\n'),
    ],
    [
      '                        it.id = await uploadUgc(uid, pl.kind, it);',
      [
        '                        it.id = await uploadUgc(uid, pl.kind, it);',
        '                        it.fresh = true;',
      ].join('\n'),
    ],
    [
      '        // порядок — как в источнике',
      [
        '        // загруженное только что — ждём, пока Яндекс обработает: иначе оно встанет в начало (патч 015)',
        '        const fresh = ugcItems.filter((x) => x.fresh).map((x) => String(x.id));',
        '        const pending = fresh.length ? await waitUploads(uid, pl.kind, fresh, step) : 0;',
        '        // порядок — как в источнике',
      ].join('\n'),
    ],
    ['        return { total: want.length, ugc:', '        return { pending, total: want.length, ugc:'],
    [
      "                    + (r.skipped ? '. Пропущено своих треков без файла: ' + r.skipped : '') + '.';",
      [
        "                    + (r.skipped ? '. Пропущено своих треков без файла: ' + r.skipped : '')",
        "                    + (r.pending ? '. Яндекс ещё обрабатывает загруженные треки (' + r.pending + '): они встанут в начало плейлиста — через минуту нажмите «Собрать» ещё раз' : '') + '.';",
      ].join('\n'),
    ],
  ],
);
