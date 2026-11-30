import { describe, expect, it } from 'vitest';
import {
  CHANNEL,
  PROTOCOL_VERSION,
  isAllowedFetchUrl,
  parseBridgeMessage,
  parsePageMessage,
  parseSwHelloResponse,
  parseSwRequest,
} from '../../src/shared/protocol';

const env = (from: string) => ({ channel: CHANNEL, v: PROTOCOL_VERSION, from });

describe('parsePageMessage', () => {
  it('принимает hello и отбрасывает лишние поля', () => {
    expect(parsePageMessage({ ...env('page'), type: 'hello', evil: '<img>' })).toEqual({
      ...env('page'),
      type: 'hello',
    });
  });

  it.each([
    ['null', null],
    ['строка', 'hello'],
    ['массив', [1]],
    ['чужой канал', { channel: 'other', v: PROTOCOL_VERSION, from: 'page', type: 'hello' }],
    ['другая версия', { channel: CHANNEL, v: 99, from: 'page', type: 'hello' }],
    ['подделка под мост', { ...env('bridge'), type: 'hello' }],
    ['неизвестный тип', { ...env('page'), type: 'fetch' }],
  ])('отвергает: %s', (_name, msg) => {
    expect(parsePageMessage(msg)).toBeNull();
  });
});

describe('parseBridgeMessage', () => {
  it('принимает ready с версией', () => {
    expect(parseBridgeMessage({ ...env('bridge'), type: 'ready', extVersion: '0.1.0' })).toEqual({
      ...env('bridge'),
      type: 'ready',
      extVersion: '0.1.0',
    });
  });

  it.each([
    ['без версии', { ...env('bridge'), type: 'ready' }],
    ['версия не строка', { ...env('bridge'), type: 'ready', extVersion: 1 }],
    ['версия с мусором', { ...env('bridge'), type: 'ready', extVersion: '1.0<script>' }],
    ['страница выдаёт себя за мост? нет: from=page', { ...env('page'), type: 'ready', extVersion: '1.0' }],
  ])('отвергает: %s', (_name, msg) => {
    expect(parseBridgeMessage(msg)).toBeNull();
  });
});

describe('fetch через мост', () => {
  const f = (url: string, extra: object = {}) => ({
    ...env('page'),
    type: 'fetch',
    id: 1,
    url,
    kind: 'media',
    ...extra,
  });

  it('пропускает только https://raw.githubusercontent.com/', () => {
    expect(parsePageMessage(f('https://raw.githubusercontent.com/o/r/x'))).toMatchObject({ type: 'fetch' });
    for (const bad of [
      'http://raw.githubusercontent.com/o/r/x',
      'https://raw.githubusercontent.com.evil.example/x',
      'https://evil.example/https://raw.githubusercontent.com/',
      'https://user:pw@raw.githubusercontent.com/x',
      'https://raw.githubusercontent.com:8443/x',
      'blob:https://music.yandex.ru/123',
    ]) {
      expect(isAllowedFetchUrl(bad), bad).toBe(false);
      expect(parsePageMessage(f(bad)), bad).toBeNull();
    }
  });

  it('проверяет id и kind', () => {
    const url = 'https://raw.githubusercontent.com/o/r/x';
    expect(parsePageMessage(f(url, { id: -1 }))).toBeNull();
    expect(parsePageMessage(f(url, { id: 1.5 }))).toBeNull();
    expect(parsePageMessage(f(url, { kind: 'script' }))).toBeNull();
  });
});

describe('take со страницы', () => {
  const t = (events: unknown, likeOps: unknown = []) => ({ ...env('page'), type: 'take', events, likeOps });
  const ev = { trackId: 5, url: 'https://raw.githubusercontent.com/o/r/5', title: 'T'.repeat(1000), artist: 'A' };

  it('нормализует события и обрезает длинный текст', () => {
    const m = parsePageMessage(t([ev, { trackId: '6', url: 'local' }]));
    expect(m).toMatchObject({ type: 'take' });
    if (m?.type !== 'take') return;
    expect(m.events[0]).toEqual({ trackId: '5', url: ev.url, title: 'T'.repeat(300), artist: 'A' });
    expect(m.events[1]).toEqual({ trackId: '6', url: 'local', title: '', artist: '' });
  });

  it('отвергает чужие адреса, лишние элементы и мусор в likeOps', () => {
    expect(parsePageMessage(t([{ ...ev, url: 'https://evil.example/' }]))).toBeNull();
    expect(parsePageMessage(t(Array(101).fill(ev)))).toBeNull();
    expect(parsePageMessage(t([], [{ op: 'drop', uid: 1, id: 2 }]))).toBeNull();
    expect(parsePageMessage(t([], [{ op: 'add', uid: '<x>', id: 2 }]))).toBeNull();
    expect(parsePageMessage(t([], [{ op: 'add', uid: 1, id: 2, albumId: 3 }]))).toMatchObject({
      likeOps: [{ op: 'add', uid: '1', id: '2', albumId: '3', timestamp: '' }],
    });
  });
});

describe('сообщения моста: data/state/fetch-result', () => {
  it('data требует объекты replacements и meta', () => {
    expect(parseBridgeMessage({ ...env('bridge'), type: 'data', data: { replacements: {}, meta: {} } })).not.toBeNull();
    expect(parseBridgeMessage({ ...env('bridge'), type: 'data', data: { replacements: [], meta: {} } })).toBeNull();
  });
  it('state — только булевы', () => {
    expect(parseBridgeMessage({ ...env('bridge'), type: 'state', enabled: true, active: false })).not.toBeNull();
    expect(parseBridgeMessage({ ...env('bridge'), type: 'state', enabled: 'yes', active: false })).toBeNull();
  });
  it('likes — объект; записи нормализуются (ADR-018)', () => {
    expect(
      parseBridgeMessage({
        ...env('bridge'),
        type: 'likes',
        likes: { '1': [{ id: 5, timestamp: 't', x: 1 }, { id: '<a>' }] },
      }),
    ).toEqual({ ...env('bridge'), type: 'likes', likes: { '1': [{ id: '5', albumId: '', timestamp: 't' }] } });
    expect(parseBridgeMessage({ ...env('bridge'), type: 'likes', likes: [] })).toBeNull();
    expect(parseBridgeMessage({ ...env('bridge'), type: 'likes' })).toBeNull();
  });
  it('fetch-result: тело — ArrayBuffer', () => {
    const ok = {
      ...env('bridge'),
      type: 'fetch-result',
      id: 1,
      ok: true,
      status: 200,
      contentType: 'a',
      body: new ArrayBuffer(2),
    };
    expect(parseBridgeMessage(ok)).toMatchObject({ ok: true, status: 200 });
    expect(parseBridgeMessage({ ...ok, body: 'text' })).toBeNull();
    expect(parseBridgeMessage({ ...env('bridge'), type: 'fetch-result', id: 1, ok: false, error: 'x' })).toMatchObject({
      ok: false,
    });
  });
});

describe('SW-сообщения', () => {
  it('reload и media-result', () => {
    expect(parseSwRequest({ type: 'reload' })).toEqual({ type: 'reload' });
    expect(parseSwRequest({ type: 'media-result', ok: false })).toEqual({ type: 'media-result', ok: false });
    expect(parseSwRequest({ type: 'media-result', ok: 'no' })).toBeNull();
  });

  it('hello туда и обратно', () => {
    expect(parseSwRequest({ type: 'hello', x: 1 })).toEqual({ type: 'hello' });
    expect(parseSwRequest({ type: 'nope' })).toBeNull();
    expect(parseSwHelloResponse({ type: 'hello', version: '0.1.0' })).toEqual({ type: 'hello', version: '0.1.0' });
    expect(parseSwHelloResponse({ type: 'hello' })).toBeNull();
  });
});
