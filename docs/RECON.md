# RECON — результаты этапа 0

Дата: 2026-11-30. Только чтение, кода проекта нет.

Источники:
- апстрим `S4YN3X/F_ckCensor`, клон на `2fa097d3722a6b62f976becff98445d27ac84f4b`;
- публичные (без входа в аккаунт) HTML, заголовки и 79 стартовых JS-чанков `music.yandex.ru`, фронтенд `v4.1780.1`;
- снимок `list_v2.json` (418 КБ).

## 1. Апстрим

| Факт из IDEA.md | Результат |
|---|---|
| Есть коммиты новее `v2.3.9` | **Нет.** `HEAD == v2.3.9 == 2fa097d`. Закрепляемся на нём |
| `assets/inject.js`: 4551 строка, шаблон начинается на 457 (`return buildDataScript() + \``) и заканчивается на 4216 (`` `; ``) | **Подтверждено** |
| В строках 458–4215 нет `\`, `` ` `` и `${` | **Подтверждено** (0 / 0 / 0) |
| Извлечённый текст — валидный JS | **Да**, `node --check` проходит |
| Список main-функций (раздел 3.1) | Совпадает: `compareVersions`, `versionSatisfies`, `sourceSupported`, `httpsify`, `withV`, `versionOf`, `mergeFirst`, `parseListV2`, `postProcessMeta`, `netGet`, `githubParts`, `listUrlAtHead`, `fetchList`, `mergeLists`, `loadList`, `loadListNow`, `isActive`, `buildDataScript`, `checkUrl`, `pushActive`, `effectiveLikes`, `likesScript`, `pushLikes`, `takeFromRenderers`, `savePendingReports`, `checkReports`, `appSyncOnce`, `reloadLists`, `startSyncLoop`, плюс 5 функций PulseSync (в вебе не нужны) |
| Глобальные переменные (раздел 3.3) | Совпадают. Renderer **читает `__fkCensorReplacements`, `__fkCensorMeta`, `__fkCensorEnabled`, `__fkCensorActive` при каждом обращении**, а не кэширует их при старте |
| Лицензия | MIT, `Copyright (c) 2026 S4YN3X` |

Кроме `window.fetch`, renderer патчит ещё и `XMLHttpRequest` (около строки 1450 шаблона) для `api.music.yandex.net`.

## 2. Гипотезы H1–H7

| # | Итог | Доказательство |
|---|---|---|
| H1 Next.js + `webpackChunk_N_E` | ✅ **подтверждена** | В рантайме `webpack-162765b9537a44a4.js` глобальная переменная — `webpackChunk_N_E`; App Router (`main-app-*.js`) |
| H2 модуль `get-file-info` / `resources/v2/file-info` с `getFileInfo` | ✅ **подтверждена статически** | Модуль `72882` в стартовом чанке экспортирует `K: class s extends n.X { async getFileInfo(...) { httpClient.get("resources/v2/file-info", ...) } }`. Есть и вариант с `"get-file-info"`, и `getFileInfoBatch`. Поиск апстрима (по строке в исходнике модуля + `prototype.getFileInfo` у экспорта) должен сработать. `localFileInfoProvider` в вебе **нет**, ветка скачанных треков просто не включится |
| H3 `api.music.yandex.net` + `authorization` | ❌ **опровергнута (Network владельца)** | Веб ходит в **`https://api.music.yandex.ru/`** (например, `GET /resources/v2/file-info`, перед ним CORS-preflight `OPTIONS`). Заголовка **`authorization` нет**, авторизация по **cookie**. Заголовки запроса: `x-yandex-music-client`, `x-yandex-music-multi-auth-user-id`, `x-yandex-music-without-invocation-info`, `x-request-id`, `x-requested-with`, `x-retpath-y`, `y-browser-experiments`, `accept-language`, `cookie` и стандартные `sec-*`. Последствия описаны в разделе 3a |
| H4 CSP | ❌ **CSP блокирует GitHub и Supabase** | CSP строгая (не report-only). `media-src`: `'self' data: blob: *.yandex.net …`. `connect-src`: `'self' blob: *.yandex.ru *.yandex.net …`. `img-src`: `… blob: data: …`. `raw.githubusercontent.com` и `*.supabase.co` нет ни в одной директиве. В `script-src` есть nonce, который меняется в каждом ответе |
| H5 плеер принимает обычный mp3 | ✅ **очень вероятно** (сейчас Яндекс отдаёт `transport:"encraw"` + `key`, `codec:"aac-mp4"`, `urls` на `strm-*.strm.yandex.net`) | Веб-плеер сам знает транспорт `RAW`: в `getMediaSource` при `ENCRAW` с неподдерживаемым кодеком он **сам перезапрашивает `transports:[RAW]`**. `createMediaSource` берёт `downloadInfo.urls[0]`, звук идёт через `<audio>` + `AudioContext.createMediaElementSource`. Апстрим отдаёт ровно это (`transport:'raw'`, `urls:[url]`). DRM обходить не нужно. Окончательно подтвердит прототип на этапе 3 |
| H6 десктоп-специфика | ✅ **минимальна** | Только `yandexmusic://` в `deeplink` (рядом есть `weblink`, вебу хватает) и `localFileInfoProvider` (в вебе нет, код это переживает). `require`, `process`, `electron` в renderer нет |
| H7 дословное извлечение | ✅ **подтверждена** | См. раздел 1 |

### Живая проверка у владельца (Chrome, вход в аккаунт)

- Сниппет 1: `{ webpack: true, ids: ["39968", "72882"] }`. H1 и H2 подтверждены в рантайме; `72882` совпадает со статическим анализом.
- Сниппеты на Resource Timing и `HTMLMediaElement.src` вернули пустой результат (две попытки). Вероятные причины: предзагрузка следующего трека, `<audio>` вне DOM или работа в другом контексте. На выводы это не влияет. Данные получены вручную через вкладку Network.

## 3a. Находка: API на `.ru` и авторизация по cookie

| Место в renderer (номер строки шаблона) | Что сломается в вебе | Нужная правка |
|---|---|---|
| 112: `const API_PREFIX = 'https://api.music.yandex.net/'`, используется в перехвате `fetch` (662, 698, 709), `XMLHttpRequest` (1450) и разборе URL (1031, 1380) | Не срабатывает ни один перехват API: метаданные, удалённые треки и альбомы, тексты, лайки | Патч: `API_PREFIX` → `https://api.music.yandex.ru/` (или выбор по `location.host`) |
| 655–667: заголовки сохраняются в `__fkcApiHeaders`, только если есть `authorization` | `__fkcApiHeaders` всегда пуст, поэтому выключены догрузки альбомов (179, 211) | Патч: условие по `x-yandex-music-client`; сохранять `x-yandex-music-client`, `x-yandex-music-multi-auth-user-id`, `accept-language` |
| 738–742: `apiFetch` без `credentials` | Свои запросы к API (другой origin) уходят без cookie, получаем 401/403 | Патч: `credentials: 'include'` |
| `hookFileInfo` / `makeDownloadInfo` | Не затронуты: патчится прототип ресурса, хост API не важен | — (остаётся blob-резолвер из раздела 3) |

Модель угроз меняется: токена в заголовке нет, охраняем **сессионные cookie и заголовки `x-yandex-music-*`**. Расширение не запрашивает permission `cookies` и не читает `document.cookie`. `credentials:'include'` используется только для `api.music.yandex.ru`, заголовки `x-yandex-music-*` не уходят на другие хосты.

## 3. Главная находка: CSP и контент с GitHub

В базе замен на GitHub лежит всё, кроме метаданных:

| Что | Сколько в `list_v2.json` | Кто грузит в апстриме | Директива CSP в вебе | Блокируется |
|---|---|---|---|---|
| Звук (`tracksStorages.urlTemplate`) | 17 хранилищ, 2368 треков | `<audio src>` через `urls[0]` | `media-src` | **да** |
| Тексты (`__fckCensor.lyrics`) | 633 | `fetch(url)` в renderer | `connect-src` | **да** |
| Обложки удалённых альбомов (`albums.coverUri`) | 25 из 66 | `<img>` в UI Яндекса и `fetch(url).blob()` | `img-src` / `connect-src` | **да** |
| Сама база | 1 файл | main-часть (`electron.net`) | — | нет: в расширении её грузит SW |

В Electron это не мешало, в браузере мешает. GitHub отдаёт `Access-Control-Allow-Origin: *`, поэтому CORS не проблема; проблема только в CSP страницы.

### Варианты доставки

```mermaid
flowchart LR
  R[renderer: url с GitHub] --> Q{как пройти CSP}
  Q -->|A. blob-мост| B[page-shim запрашивает байты у расширения] --> C[ISOLATED/SW fetch с host_permissions] --> D[ArrayBuffer → MAIN → URL.createObjectURL] --> E[blob: разрешён в media/img/connect-src]
  Q -->|B. ослабить CSP| F[declarativeNetRequest modifyHeaders на main_frame music.yandex.ru]
```

- **A. blob-мост (рекомендую).** Страница получает `blob:`-URL, а он разрешён во всех трёх директивах.
  - Тексты: page-shim оборачивает `window.fetch` **до** renderer и для `raw.githubusercontent.com` отвечает через мост. Апстрим патчить не нужно.
  - Звук: адрес подставляется в `getFileInfo` асинхронно. Нужен либо маленький патч `makeDownloadInfo`/`getReplacementUrl` (заменить URL на `await resolveMedia(url)`), либо обёртка поверх уже пропатченного прототипа. Трек занимает около 5–10 МБ в памяти вкладки; старые `blob:` нужно освобождать (`revokeObjectURL`). Перемотку и длительность на `blob:` проверить на этапе 3.
  - Обложки: 25 штук. Нужно выяснить, примет ли UI Яндекса `blob:`/`data:` в `coverUri` (он может дописывать `https://` и размер вместо `%%`). Вне MVP можно не показывать их или показать заглушку.
- **B. Ослабить CSP через DNR.** DNR умеет только `set`/`append`/`remove`. Добавленная вторая политика CSP только **ужесточает** (политики пересекаются). `set` целиком ломает динамический nonce в `script-src`. Остаётся `remove`, то есть полностью снять CSP с сайта. Это противоречит 5.3 IDEA.md. **Не рекомендую.**

## 4. Прочее

- **Гонка при старте (7.3).** Renderer читает данные лениво, а `hookFileInfo` повторяет попытки 150 × 200 мс. Поэтому достаточно ставить renderer на `document_start` в MAIN и досылать данные, когда они придут из SW, а потом вызывать `__fkcBadgesRefresh()`. Быстрый старт — кэш базы в `chrome.storage.local`. Модуль file-info лежит в стартовом чанке, то есть доступен рано.
- **Жалобы и журнал добавленных треков** в renderer ходят напрямую в Supabase (`pzomqvgckpgkshxhpite`, `mrqlfhiqjinueibsxnof`). В вебе их и так блокирует CSP, так что «выключено по умолчанию» получается само. Если включать, то только через SW.
- **База:** 1 источник без `supportedVersions`, 2368 треков, 66 альбомов.
- **Фронтенд Яндекса** версионирован (`music/v4.1780.1`). Версию стоит писать в лог и в popup: это поможет диагностировать поломки перехвата.

## 5. Выводы для выбора формата

H1, H2, H6 и H7 подтверждены, H5 очень вероятна, H3 опровергнута, но чинится точечно. Точки адаптации:

1. патч `API_PREFIX` → `api.music.yandex.ru`;
2. патч захвата заголовков (без `authorization`) и `credentials:'include'` в `apiFetch`;
3. патч или обёртка для асинхронной подстановки `blob:` в `getFileInfo`;
4. обёртка `fetch` для GitHub-ресурсов (в нашем коде, без патча апстрима);
5. жалобы и журнал — выключить (их и так блокирует CSP).

Это условия **варианта C** (submodule + извлечение + `patches/`). Дифф к апстриму — около 3 небольших патчей. Патчи 1–2 подходят для будущего PR автору («поддержка веб-клиента»).
