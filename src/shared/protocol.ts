// Протокол сообщений между мирами (IDEA.md 5.3, 11.4).
//
// MAIN (page-shim) ⇄ ISOLATED (bridge): window.postMessage — канал виден странице, поэтому
// каждое входящее сообщение проверяется по схеме, а лишние поля отбрасываются.
// ISOLATED (bridge) ⇄ SW: chrome.runtime.sendMessage.

export const CHANNEL = 'fkc-web';
export const PROTOCOL_VERSION = 1;

// ---- MAIN → ISOLATED ----

export interface PageHello {
  channel: typeof CHANNEL;
  v: typeof PROTOCOL_VERSION;
  from: 'page';
  type: 'hello';
}

export type PageMessage = PageHello;

// ---- ISOLATED → MAIN ----

export interface BridgeReady {
  channel: typeof CHANNEL;
  v: typeof PROTOCOL_VERSION;
  from: 'bridge';
  type: 'ready';
  /** Версия расширения, полученная от SW (доказывает цепочку MAIN → ISOLATED → SW). */
  extVersion: string;
}

export type BridgeMessage = BridgeReady;

// ---- ISOLATED → SW ----

export interface SwHelloRequest {
  type: 'hello';
}

export interface SwHelloResponse {
  type: 'hello';
  version: string;
}

export type SwRequest = SwHelloRequest;

// ---- валидация ----

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function hasEnvelope(x: Record<string, unknown>, from: 'page' | 'bridge'): boolean {
  return x.channel === CHANNEL && x.v === PROTOCOL_VERSION && x.from === from;
}

/** Сообщение от страницы. Возвращает нормализованную копию или null. */
export function parsePageMessage(x: unknown): PageMessage | null {
  if (!isRecord(x) || !hasEnvelope(x, 'page')) return null;
  if (x.type === 'hello') return { channel: CHANNEL, v: PROTOCOL_VERSION, from: 'page', type: 'hello' };
  return null;
}

const VERSION_RE = /^\d{1,5}(\.\d{1,5}){0,3}$/;

/** Сообщение от моста (принимает page-shim). Возвращает нормализованную копию или null. */
export function parseBridgeMessage(x: unknown): BridgeMessage | null {
  if (!isRecord(x) || !hasEnvelope(x, 'bridge')) return null;
  if (x.type === 'ready' && typeof x.extVersion === 'string' && VERSION_RE.test(x.extVersion)) {
    return { channel: CHANNEL, v: PROTOCOL_VERSION, from: 'bridge', type: 'ready', extVersion: x.extVersion };
  }
  return null;
}

/** Запрос к SW. */
export function parseSwRequest(x: unknown): SwRequest | null {
  if (!isRecord(x)) return null;
  if (x.type === 'hello') return { type: 'hello' };
  return null;
}

export function parseSwHelloResponse(x: unknown): SwHelloResponse | null {
  if (!isRecord(x) || x.type !== 'hello' || typeof x.version !== 'string' || !VERSION_RE.test(x.version)) {
    return null;
  }
  return { type: 'hello', version: x.version };
}
