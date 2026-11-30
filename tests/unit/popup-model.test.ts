import { describe, expect, it } from 'vitest';
import { ICON_COLORS, drawIcon } from '../../src/shared/icon';
import { DEFAULT_SETTINGS, DEFAULT_STATUS, stateInfo } from '../../src/shared/state';
import { ago } from '../../src/shared/time';
import { HISTORY_MAX, mergeHistory } from '../../src/sw/history';

describe('stateInfo (ADR-017)', () => {
  const on = DEFAULT_SETTINGS;
  const off = { ...DEFAULT_SETTINGS, enabled: false };
  const down = { ...DEFAULT_STATUS, reachable: false };
  it('работает / пауза / нет базы / GitHub недоступен', () => {
    expect(stateInfo(on, DEFAULT_STATUS, true).state).toBe('on');
    expect(stateInfo(off, down, false).state).toBe('off'); // пауза важнее проблем
    expect(stateInfo(on, DEFAULT_STATUS, false)).toMatchObject({ state: 'warn', title: 'База не загружена' });
    expect(stateInfo(on, down, true)).toMatchObject({ state: 'warn', title: 'GitHub недоступен' });
  });
});

describe('drawIcon', () => {
  const size = 32;
  const px = (d: Uint8ClampedArray, x: number, y: number) =>
    Array.from(d.slice((y * size + x) * 4, (y * size + x) * 4 + 4));
  const d = drawIcon(size, ICON_COLORS.on);
  it('углы прозрачные, центр — белая звёздочка, у края круга — цвет состояния', () => {
    expect(px(d, 0, 0)[3]).toBe(0);
    expect(px(d, 16, 16)).toEqual([255, 255, 255, 255]);
    expect(px(d, 16, 2)).toEqual([...ICON_COLORS.on, 255]);
  });
  it('размер буфера — size × size × RGBA', () => {
    expect(drawIcon(16, ICON_COLORS.off)).toHaveLength(16 * 16 * 4);
  });
});

describe('mergeHistory', () => {
  const ev = (id: string, url = 'https://x/' + id) => ({ trackId: id, url, title: 't' + id, artist: 'a' });
  it('один трек — одна строка, повтор поднимает наверх, свой файл помечен', () => {
    const h1 = mergeHistory([], [ev('1'), ev('2'), ev('1', 'local')], 10);
    expect(h1.map((e) => [e.trackId, e.local])).toEqual([
      ['1', true],
      ['2', false],
    ]);
    const h2 = mergeHistory(h1, [ev('2')], 20);
    expect(h2.map((e) => [e.trackId, e.at])).toEqual([
      ['2', 20],
      ['1', 10],
    ]);
  });
  it('пустое название в новом событии не затирает известное', () => {
    const h1 = mergeHistory([], [ev('1')], 10);
    const h2 = mergeHistory(h1, [{ trackId: '1', url: 'https://x/1', title: '', artist: '' }], 20);
    expect(h2[0]).toMatchObject({ trackId: '1', title: 't1', artist: 'a', at: 20 });
  });
  it('не длиннее HISTORY_MAX', () => {
    const many = Array.from({ length: HISTORY_MAX + 10 }, (_, i) => ev(String(i)));
    expect(mergeHistory([], many, 1)).toHaveLength(HISTORY_MAX);
  });
});

describe('ago', () => {
  const now = Date.UTC(2026, 10, 30, 12, 0);
  it('только что / минуты / часы / дата', () => {
    expect(ago(0, now)).toBe('ещё не было');
    expect(ago(now - 20_000, now)).toBe('только что');
    expect(ago(now - 5 * 60_000, now, true)).toBe('5 мин');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3 ч назад');
    expect(ago(now - 3 * 86_400_000, now)).toMatch(/27/);
  });
});
