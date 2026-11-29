// Content script в MAIN world, выполняется ДО renderer-части апстрима (порядок в manifest.json).
// Этап 2 — каркас: рукопожатие с мостом и статус для диагностики.
// На этапе 3: приём данных (window.__fkCensor*), опрос __fkcTake, обёртка fetch для GitHub (ADR-006).

import { CHANNEL, PROTOCOL_VERSION, parseBridgeMessage, type PageMessage } from '../shared/protocol';

/** Статус порта, виден странице: только безопасные для показа поля, без данных пользователя. */
interface WebStatus {
  shim: true;
  bridge: boolean;
  extVersion: string | null;
}

declare global {
  interface Window {
    __fkcWebStatus?: Readonly<WebStatus>;
  }
}

function setStatus(s: WebStatus): void {
  window.__fkcWebStatus = Object.freeze(s);
}

setStatus({ shim: true, bridge: false, extVersion: null });

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = parseBridgeMessage(event.data);
  if (!msg) return;
  if (msg.type === 'ready') setStatus({ shim: true, bridge: true, extVersion: msg.extVersion });
});

const hello: PageMessage = { channel: CHANNEL, v: PROTOCOL_VERSION, from: 'page', type: 'hello' };
window.postMessage(hello, location.origin);
