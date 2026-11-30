// Протокол сообщений между мирами (IDEA.md 5.3, 11.4).
//
// MAIN (page-shim) ⇄ ISOLATED (bridge): window.postMessage. Канал виден странице, поэтому каждое
// входящее сообщение проверяется по схеме, а лишние поля отбрасываются (парсеры возвращают копию).
// ISOLATED (bridge) / popup ⇄ SW: chrome.runtime.sendMessage.

import type { Meta, Replacement } from '../sw/list';
import type { LikeOp } from './state';

export const CHANNEL = 'fkc-web';
export const PROTOCOL_VERSION = 1;

/** Размеры и лимиты для данных со страницы. */
export const LIMITS = {
  takeEvents: 100,
  likeOps: 200,
  text: 300,
  url: 2048,
  fetchId: 1e9,
} as const;

interface Envelope<F extends 'page' | 'bridge'> {
  channel: typeof CHANNEL;
  v: typeof PROTOCOL_VERSION;
  from: F;
}

/** Что запрашивается через мост: звук (влияет на reachable) или прочие данные (тексты, обложки). */
export type FetchKind = 'media' | 'data';

// ---- MAIN → ISOLATED ----

export type PageMessage = Envelope<'page'> &
  (
    | { type: 'hello' }
    | { type: 'fetch'; id: number; url: string; kind: FetchKind }
    | { type: 'take'; events: TakeEvent[]; likeOps: LikeOp[] }
  );

export interface TakeEvent {
  trackId: string;
  /** Адрес файла замены (https) или 'local' для своего файла пользователя. */
  url: string;
  title: string;
  artist: string;
}

// ---- ISOLATED → MAIN ----

export interface PageData {
  /** trackId → { url, durationMs? } */
  replacements: Record<string, Replacement>;
  meta: Meta;
}

export type BridgeMessage = Envelope<'bridge'> &
  (
    | { type: 'ready'; extVersion: string }
    | { type: 'data'; data: PageData }
    | { type: 'state'; enabled: boolean; active: boolean }
    | { type: 'fetch-result'; id: number; ok: true; status: number; contentType: string; body: ArrayBuffer }
    | { type: 'fetch-result'; id: number; ok: false; error: string }
  );

// ---- ISOLATED / popup → SW ----

export type SwRequest =
  | { type: 'hello' }
  | { type: 'reload' }
  | { type: 'media-result'; ok: boolean }
  | { type: 'take'; events: TakeEvent[]; likeOps: LikeOp[] };

export interface SwHelloResponse {
  type: 'hello';
  version: string;
}

export interface SwReloadResponse {
  type: 'reload';
  ok: boolean;
  error: string | null;
}

// ---- валидация ----

export function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function hasEnvelope(x: Record<string, unknown>, from: 'page' | 'bridge'): boolean {
  return x.channel === CHANNEL && x.v === PROTOCOL_VERSION && x.from === from;
}

const env = <F extends 'page' | 'bridge'>(from: F): Envelope<F> => ({ channel: CHANNEL, v: PROTOCOL_VERSION, from });

const str = (x: unknown, max: number): string | null => (typeof x === 'string' && x.length <= max ? x : null);
/** Строка или число → строка (id в апстриме бывают и тем, и другим). */
const idStr = (x: unknown): string | null =>
  typeof x === 'number' && Number.isFinite(x)
    ? String(x)
    : typeof x === 'string' && /^[\w:.-]{1,64}$/.test(x)
      ? x
      : null;
const clip = (x: unknown): string => (typeof x === 'string' ? x.slice(0, LIMITS.text) : '');

const RAW_GITHUB = 'https://raw.githubusercontent.com/';

/** Адрес, который мост согласен скачать: только https://raw.githubusercontent.com/ без логина и порта. */
export function isAllowedFetchUrl(url: string): boolean {
  if (url.length > LIMITS.url || !url.startsWith(RAW_GITHUB)) return false;
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' && u.hostname === 'raw.githubusercontent.com' && !u.port && !u.username && !u.password
    );
  } catch {
    return false;
  }
}

function parseTakeEvents(x: unknown): TakeEvent[] | null {
  if (!Array.isArray(x) || x.length > LIMITS.takeEvents) return null;
  const out: TakeEvent[] = [];
  for (const e of x) {
    if (!isRecord(e)) return null;
    const trackId = idStr(e.trackId);
    const url = str(e.url, LIMITS.url);
    if (!trackId || url === null || !(url === 'local' || isAllowedFetchUrl(url))) return null;
    out.push({ trackId, url, title: clip(e.title), artist: clip(e.artist) });
  }
  return out;
}

function parseLikeOps(x: unknown): LikeOp[] | null {
  if (!Array.isArray(x) || x.length > LIMITS.likeOps) return null;
  const out: LikeOp[] = [];
  for (const o of x) {
    if (!isRecord(o) || (o.op !== 'add' && o.op !== 'remove')) return null;
    const uid = idStr(o.uid);
    const id = idStr(o.id);
    if (!uid || !id) return null;
    out.push({
      op: o.op,
      uid,
      id,
      albumId: idStr(o.albumId) ?? '',
      timestamp: typeof o.timestamp === 'string' ? o.timestamp.slice(0, 64) : '',
    });
  }
  return out;
}

/** Сообщение от страницы (принимает мост). Возвращает нормализованную копию или null. */
export function parsePageMessage(x: unknown): PageMessage | null {
  if (!isRecord(x) || !hasEnvelope(x, 'page')) return null;
  switch (x.type) {
    case 'hello':
      return { ...env('page'), type: 'hello' };
    case 'fetch': {
      const url = str(x.url, LIMITS.url);
      if (
        typeof x.id !== 'number' ||
        !Number.isInteger(x.id) ||
        x.id < 0 ||
        x.id > LIMITS.fetchId ||
        url === null ||
        !isAllowedFetchUrl(url) ||
        (x.kind !== 'media' && x.kind !== 'data')
      ) {
        return null;
      }
      return { ...env('page'), type: 'fetch', id: x.id, url, kind: x.kind };
    }
    case 'take': {
      const events = parseTakeEvents(x.events);
      const likeOps = parseLikeOps(x.likeOps);
      if (!events || !likeOps) return null;
      return { ...env('page'), type: 'take', events, likeOps };
    }
    default:
      return null;
  }
}

const VERSION_RE = /^\d{1,5}(\.\d{1,5}){0,3}$/;

/** Сообщение от моста (принимает page-shim). Страница может подделать и его — данные здесь не секретны. */
export function parseBridgeMessage(x: unknown): BridgeMessage | null {
  if (!isRecord(x) || !hasEnvelope(x, 'bridge')) return null;
  switch (x.type) {
    case 'ready':
      return typeof x.extVersion === 'string' && VERSION_RE.test(x.extVersion)
        ? { ...env('bridge'), type: 'ready', extVersion: x.extVersion }
        : null;
    case 'data': {
      const d = x.data;
      if (!isRecord(d) || !isRecord(d.replacements) || !isRecord(d.meta)) return null;
      return { ...env('bridge'), type: 'data', data: d as unknown as PageData };
    }
    case 'state':
      return typeof x.enabled === 'boolean' && typeof x.active === 'boolean'
        ? { ...env('bridge'), type: 'state', enabled: x.enabled, active: x.active }
        : null;
    case 'fetch-result': {
      if (typeof x.id !== 'number') return null;
      if (x.ok === true && x.body instanceof ArrayBuffer && typeof x.status === 'number') {
        return {
          ...env('bridge'),
          type: 'fetch-result',
          id: x.id,
          ok: true,
          status: x.status,
          contentType: typeof x.contentType === 'string' ? x.contentType.slice(0, 200) : '',
          body: x.body,
        };
      }
      if (x.ok === false) {
        return { ...env('bridge'), type: 'fetch-result', id: x.id, ok: false, error: clip(x.error) };
      }
      return null;
    }
    default:
      return null;
  }
}

/** Запрос к SW. */
export function parseSwRequest(x: unknown): SwRequest | null {
  if (!isRecord(x)) return null;
  switch (x.type) {
    case 'hello':
      return { type: 'hello' };
    case 'reload':
      return { type: 'reload' };
    case 'media-result':
      return typeof x.ok === 'boolean' ? { type: 'media-result', ok: x.ok } : null;
    case 'take': {
      const events = parseTakeEvents(x.events);
      const likeOps = parseLikeOps(x.likeOps);
      return events && likeOps ? { type: 'take', events, likeOps } : null;
    }
    default:
      return null;
  }
}

export function parseSwHelloResponse(x: unknown): SwHelloResponse | null {
  if (!isRecord(x) || x.type !== 'hello' || typeof x.version !== 'string' || !VERSION_RE.test(x.version)) {
    return null;
  }
  return { type: 'hello', version: x.version };
}
