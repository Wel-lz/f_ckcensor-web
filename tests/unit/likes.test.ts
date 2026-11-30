// Лайки треков вне каталога (ADR-018): порт upstream internal/store/likes_test.go и разбор входных данных.

import { describe, expect, it } from 'vitest';
import {
  LIKES_PER_UID_MAX,
  applyLikeOps,
  isLikeOpApplied,
  likeTime,
  parseLikes,
  toLikeOp,
  type LikeOp,
} from '../../src/shared/likes';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const add = (uid: string, id: string, timestamp = '', albumId = ''): LikeOp => ({
  op: 'add',
  uid,
  id,
  albumId,
  timestamp,
});
const remove = (uid: string, id: string): LikeOp => ({ op: 'remove', uid, id, albumId: '', timestamp: '' });

describe('applyLikeOps (как Likes.Apply апстрима)', () => {
  it('сохраняет лайки по аккаунтам, новые сверху', () => {
    const { likes, changed } = applyLikeOps(
      {},
      [
        add('1', '600000001000002', '2026-11-11T10:00:00+00:00', '2000000001'),
        add('1', '110945089', '2026-11-11T12:00:00+00:00', '24720439'),
        add('2', '5', '2026-11-11T09:00:00+00:00'),
      ],
      NOW,
    );
    expect(changed).toBe(true);
    expect(likes['1']!.map((l) => l.id)).toEqual(['110945089', '600000001000002']);
    expect(likes['1']![1]).toEqual({
      id: '600000001000002',
      albumId: '2000000001',
      timestamp: '2026-11-11T10:00:00+00:00',
    });
    expect(likes['2']).toHaveLength(1);
  });

  it('повторный лайк — не дубль, а перенос наверх', () => {
    const { likes: a } = applyLikeOps(
      {},
      [add('1', '600000001000002', '2026-11-11T10:00:00+00:00'), add('1', '110945089', '2026-11-11T12:00:00+00:00')],
      NOW,
    );
    const { likes } = applyLikeOps(a, [add('1', '600000001000002', '2026-11-11T13:00:00+00:00')], NOW);
    expect(likes['1']!.map((l) => l.id)).toEqual(['600000001000002', '110945089']);
  });

  it('снятие несуществующего — не изменение; последнее снятие убирает аккаунт', () => {
    const { likes: a } = applyLikeOps({}, [add('2', '5', '2026-11-11T09:00:00+00:00')], NOW);
    const none = applyLikeOps(a, [remove('1', '777')], NOW);
    expect(none.changed).toBe(false);
    expect(none.likes).toBe(a);
    const gone = applyLikeOps(a, [remove('2', '5')], NOW);
    expect(gone.changed).toBe(true);
    expect(gone.likes).toEqual({});
  });

  it('без времени — текущее в формате Яндекса; исходный объект не меняется', () => {
    const prev = Object.freeze({
      '1': Object.freeze([{ id: '9', albumId: '', timestamp: '2020-01-01T00:00:00+00:00' }]),
    });
    const { likes } = applyLikeOps(prev as never, [add('1', '8')], NOW);
    expect(likes['1']![0]).toEqual({ id: '8', albumId: '', timestamp: '2026-11-30T12:00:00+00:00' });
    expect(prev['1']).toHaveLength(1);
  });

  it('пустые uid и id пропускаются', () => {
    expect(applyLikeOps({}, [add('', '1'), add('1', '')], NOW).changed).toBe(false);
  });

  it('на аккаунт хранится не больше LIKES_PER_UID_MAX (старые отпадают)', () => {
    const many = Array.from({ length: LIKES_PER_UID_MAX + 3 }, (_, i) =>
      add('1', String(i + 1), likeTime(NOW + i * 1000)),
    );
    const { likes } = applyLikeOps({}, many, NOW);
    expect(likes['1']).toHaveLength(LIKES_PER_UID_MAX);
    expect(likes['1']![0]!.id).toBe(String(LIKES_PER_UID_MAX + 3));
  });
});

describe('isLikeOpApplied', () => {
  const likes = { '1': [{ id: '5', albumId: '', timestamp: '2026-11-11T09:00:00+00:00' }] };
  it('лайк виден только с тем же временем (повторный лайк ещё не дошёл)', () => {
    expect(isLikeOpApplied(likes, add('1', '5', '2026-11-11T09:00:00+00:00'))).toBe(true);
    expect(isLikeOpApplied(likes, add('1', '5', '2026-11-11T10:00:00+00:00'))).toBe(false);
    expect(isLikeOpApplied(likes, add('2', '5', '2026-11-11T09:00:00+00:00'))).toBe(false);
  });
  it('снятие видно, когда трека нет', () => {
    expect(isLikeOpApplied(likes, remove('1', '5'))).toBe(false);
    expect(isLikeOpApplied(likes, remove('1', '6'))).toBe(true);
  });
});

describe('разбор входных данных', () => {
  it('toLikeOp: числа → строки, мусор → null, лишние поля отбрасываются', () => {
    expect(toLikeOp({ op: 'add', uid: 1, id: 600000001000002, albumId: 7, timestamp: 'x', evil: 1 })).toEqual({
      op: 'add',
      uid: '1',
      id: '600000001000002',
      albumId: '7',
      timestamp: 'x',
    });
    expect(toLikeOp({ op: 'drop', uid: '1', id: '2' })).toBeNull();
    expect(toLikeOp({ op: 'add', uid: '1', id: '<img>' })).toBeNull();
    expect(toLikeOp({ op: 'add', uid: '1', id: '2', albumId: '<b>' })?.albumId).toBe('');
  });

  it('parseLikes: мусор отбрасывается поштучно, пустые аккаунты — целиком', () => {
    expect(
      parseLikes({
        '1': [{ id: 5, albumId: 7, timestamp: 't' }, { id: '<x>' }, 'str', null],
        '<uid>': [{ id: '1', timestamp: 't' }],
        '2': [],
        '3': 'nope',
      }),
    ).toEqual({ '1': [{ id: '5', albumId: '7', timestamp: 't' }] });
    expect(parseLikes(null)).toEqual({});
    expect(parseLikes([])).toEqual({});
  });
});
