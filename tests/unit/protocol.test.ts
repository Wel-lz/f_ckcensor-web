import { describe, expect, it } from 'vitest';
import {
  CHANNEL,
  PROTOCOL_VERSION,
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

describe('SW-сообщения', () => {
  it('hello туда и обратно', () => {
    expect(parseSwRequest({ type: 'hello', x: 1 })).toEqual({ type: 'hello' });
    expect(parseSwRequest({ type: 'nope' })).toBeNull();
    expect(parseSwHelloResponse({ type: 'hello', version: '0.1.0' })).toEqual({ type: 'hello', version: '0.1.0' });
    expect(parseSwHelloResponse({ type: 'hello' })).toBeNull();
  });
});
