// Content script в ISOLATED world: мост window.postMessage ⇄ chrome.runtime.
// Страница видит канал postMessage, поэтому принимаем только сообщения из своего окна
// и своего origin, прошедшие валидацию по схеме (IDEA.md 5.3).

import { ext } from '../shared/browser';
import {
  CHANNEL,
  PROTOCOL_VERSION,
  parsePageMessage,
  parseSwHelloResponse,
  type BridgeMessage,
} from '../shared/protocol';

let extVersion: string | null = null;

function postToPage(msg: BridgeMessage): void {
  window.postMessage(msg, location.origin);
}

function announce(): void {
  if (extVersion) postToPage({ channel: CHANNEL, v: PROTOCOL_VERSION, from: 'bridge', type: 'ready', extVersion });
}

window.addEventListener('message', (event: MessageEvent<unknown>) => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = parsePageMessage(event.data);
  if (!msg) return;
  if (msg.type === 'hello') announce();
});

void (async () => {
  try {
    const res = parseSwHelloResponse(await ext.runtime.sendMessage({ type: 'hello' }));
    if (!res) throw new Error('некорректный ответ SW');
    extVersion = res.version;
    // page-shim мог прислать hello раньше, чем ответил SW, — объявляемся сами.
    announce();
  } catch (e) {
    console.error('[FckCensor Web] мост: SW не отвечает:', e instanceof Error ? e.message : e);
  }
})();
