# F_ckCensor Web (неофициальный порт)

Браузерное расширение (Manifest V3) для веб-версии [music.yandex.ru](https://music.yandex.ru): возвращает
оригинальные версии зацензуренных треков, удалённые треки и альбомы, исправляет метаданные и тексты по общей базе
замен. Это порт десктопной программы [F_ckCensor](https://github.com/S4YN3X/F_ckCensor) от S4YN3X.

> ⚠️ **Статус: каркас (этап 2).** Расширение собирается и внедряется на страницу, но подмена пока не работает.
> Проект не связан с Яндексом и не является официальным продуктом авторов F_ckCensor.

## Сборка

```sh
git clone --recursive <адрес репозитория>   # или после клона: git submodule update --init
npm ci
npm run build          # → dist/: распакованное расширение
```

Установка в Chrome, Яндекс Браузере или Edge: `chrome://extensions` → «Режим разработчика» → «Загрузить
распакованное» → папка `dist/`.

## Разработка

| Команда | Что делает |
|---|---|
| `npm run build` / `build:test` | сборка в `dist/` или тестовая в `dist-test/` (+ mock-стенд) |
| `npm test` | unit-тесты, в том числе извлечение renderer из апстрима |
| `npm run test:e2e` | Playwright: распакованное расширение на mock-странице |
| `npm run lint` / `typecheck` | ESLint + Prettier / tsc |
| `npm run check:security` | запреты IDEA.md 5.3 и ADR-008 по коду и сборке |
| `npm run ci` | всё вышеперечисленное |

Как устроено:

```mermaid
flowchart LR
  subgraph page[music.yandex.ru]
    shim[page-shim.js · MAIN] --- renderer[renderer.js · MAIN · код апстрима]
    bridge[bridge.js · ISOLATED]
  end
  shim <-- postMessage + валидация --> bridge
  bridge <-- runtime.sendMessage --> sw[background.js · SW]
  sw -- база замен, звук --> gh[(raw.githubusercontent.com)]
```

`renderer.js` не хранится в репозитории: при сборке он извлекается из submodule `upstream/` (закреплённого на
SHA), после чего на него накладываются `patches/`. Решения описаны в [docs/DECISIONS.md](docs/DECISIONS.md),
результаты разведки — в [docs/RECON.md](docs/RECON.md).

## Приватность

Телеметрии нет. Расширение обращается только к GitHub (база замен и файлы) и не читает cookie сайта. Подробнее —
в ADR-008. Изменение работы клиента может нарушать пользовательское соглашение Яндекса: риск для аккаунта несёт
пользователь.

## Лицензия

MIT. См. [LICENSE](LICENSE) и [NOTICE](NOTICE) (атрибуция F_ckCensor, FckCensor, FckCensorData).
