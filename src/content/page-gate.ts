// Content script в MAIN world, выполняется ПОСЛЕ renderer (порядок в manifest.json). Холодная загрузка, ADR-014.
//
// Renderer решает, подменять ли запрос к API, в момент вызова fetch (тексты, блок альбомов исполнителя, лайки)
// и в момент чтения ответа (метаданные). Если страница обратилась к API раньше, чем мост прислал базу,
// подмена молча пропускается. Поэтому до сигнала page-shim (window.__fkcStarted: база и состояние пришли
// или вышло START_GATE_MS) запросы страницы к api.music.yandex.ru ждут, и только потом идут в renderer.
// После старта обёртка ничего не задерживает. Другие адреса не трогаются никогда.

import { YANDEX_API_PREFIX } from '../shared/config';

declare global {
  interface Window {
    __fkcStarted?: Promise<void>;
  }
}

const started = window.__fkcStarted;
if (started) {
  let done = false;
  void started.then(() => {
    done = true;
  });
  const inner = window.fetch;
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (!done) {
      try {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith(YANDEX_API_PREFIX)) return started.then(() => inner.call(this, input, init));
      } catch {
        /* не наш случай */
      }
    }
    return inner.call(this, input, init);
  };
}
