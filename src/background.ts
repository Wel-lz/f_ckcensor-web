// Background service worker. Этап 2 — каркас: отвечает мосту на hello.
// На этапе 3 здесь появятся загрузка базы замен, chrome.alarms, reachable и blob-мост (ADR-006).

import { ext } from './shared/browser';
import { PAGE_ORIGIN } from './shared/config';
import { parseSwRequest, type SwHelloResponse } from './shared/protocol';

/** true только в тестовой сборке (npm run build:test); в продакшене esbuild вырезает ветку. */
declare const __TEST__: boolean;

function senderAllowed(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== ext.runtime.id) return false;
  const url = sender.url ?? sender.tab?.url;
  if (!url) return false;
  try {
    const u = new URL(url);
    if (u.origin === PAGE_ORIGIN) return true;
    return __TEST__ && u.protocol === 'http:' && u.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

ext.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  if (!senderAllowed(sender)) return false;
  const req = parseSwRequest(raw);
  if (!req) return false;
  if (req.type === 'hello') {
    const res: SwHelloResponse = { type: 'hello', version: ext.runtime.getManifest().version };
    sendResponse(res);
  }
  return false;
});
