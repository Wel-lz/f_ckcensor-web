import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as port from '../../src/sw/list';
import { loadUpstreamMain } from './upstream-main';

const up = loadUpstreamMain();
const fixtureText = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'list_v2.json'), 'utf8');

// Результат сравниваем через JSON: так его видит страница (и chrome.storage), а объекты из vm
// имеют чужие прототипы, поэтому toEqual на них сам по себе ненадёжен.
const norm = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

describe('паритет разбора базы с апстримом (IDEA.md 10.2)', () => {
  it('COMPAT_VERSION совпадает', () => {
    expect(port.COMPAT_VERSION).toBe(up.COMPAT_VERSION);
  });

  it('parseListV2 на снимке list_v2.json: те же replacements и meta', () => {
    const a = norm(port.parseListV2(JSON.parse(fixtureText)));
    const b = norm(up.parseListV2(JSON.parse(fixtureText)));
    expect(a).toEqual(b);
    // sanity: снимок действительно непустой
    expect(Object.keys((a as { replacements: object }).replacements).length).toBeGreaterThan(1000);
  });

  it('mergeLists двух списков совпадает', () => {
    const one = JSON.parse(fixtureText);
    const two = JSON.parse(fixtureText);
    const p = [port.parseListV2(one), port.parseListV2(two)];
    const u = [up.parseListV2(JSON.parse(fixtureText)), up.parseListV2(JSON.parse(fixtureText))];
    expect(norm(port.mergeLists(p))).toEqual(norm(up.mergeLists(u)));
  });

  it('safeParseJson даёт тот же результат на снимке', () => {
    expect(norm(port.parseListV2(port.safeParseJson(fixtureText) as object))).toEqual(
      norm(up.parseListV2(JSON.parse(fixtureText))),
    );
  });

  // Синтетика на ветки, которых может не быть в снимке
  const synthetic = {
    sources: [
      {
        supportedVersions: '>=3.0.0',
        tracksStorages: [{ urlTemplate: 'skip.example/%%', trackIds: [1] }],
      },
      {
        supportedVersions: ['^2.0', '<2.5'],
        tracks: { '10': { title: 'T', artists: [{ id: 7, name: 'A' }] } },
        albums: { '100': { title: 'Al', coverUri: 'c/%%', volumes: [[10, { id: 11 }]] } },
        artistsInsertions: { '7': { tracks: [], albums: [] } },
        tracksStorages: [
          {
            urlTemplate: 'host.example/t/%%',
            tracks: { '10': { url: 'x.mp3', v: 3, durationMs: 1000 }, '12': 'https://full.example/a?b=1', '13': 42 },
            trackIds: [11, { id: 14, v: 'q', durationMs: 5 }, 10],
          },
        ],
      },
      {
        tracksStorages: [{ urlTemplate: 'late.example/%%', trackIds: [11, 99] }],
        albums: { '100': { title: 'ignored' } },
      },
    ],
  };

  it('синтетика: версии, шаблоны, v, durationMs, приоритеты', () => {
    const s = JSON.stringify(synthetic);
    expect(norm(port.parseListV2(JSON.parse(s)))).toEqual(norm(up.parseListV2(JSON.parse(s))));
  });

  it.each([
    ['2.0.0', '>=2.0.0'],
    ['2.0.0', '^2'],
    ['2.0.0', '^0.2.1'],
    ['2.0.0', '~2.0'],
    ['2.0.0', '!=2.0.0'],
    ['2.0.0', 'мусор'],
    ['2.0.0', '<3'],
  ])('versionSatisfies(%s, %s)', (a, c) => {
    expect(port.versionSatisfies(a, c)).toBe(up.versionSatisfies(a, c));
  });
});

describe('safeParseJson', () => {
  it('отбрасывает __proto__/constructor/prototype', () => {
    const x = port.safeParseJson('{"a":1,"__proto__":{"polluted":true},"b":{"constructor":{"x":1}}}') as Record<
      string,
      unknown
    >;
    expect(x).toEqual({ a: 1, b: {} });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
