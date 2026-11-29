// Разбор базы замен list_v2.json — порт main-части апстрима (assets/inject.js@2fa097d:
// compareVersions … postProcessMeta, mergeLists). Логика перенесена дословно: тест паритета
// (tests/unit/list-parity.test.ts) сравнивает результат с оригиналом на снимке базы.
// Отличие одно: safeParseJson отбрасывает ключи __proto__/constructor/prototype из чужого JSON.

/* eslint-disable @typescript-eslint/no-explicit-any --
   Формат list_v2.json — чужие данные без схемы; порт сохраняет поведение апстрима один в один,
   типизация полей изменила бы семантику. Корректность фиксирует тест паритета. */
type Obj = Record<string, any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Версия аддона FckCensor, формат данных которой понимает апстрим. */
export const COMPAT_VERSION = '2.0.0';

export interface Replacement {
  url: string;
  durationMs?: number | undefined;
}

export interface Insertion {
  releaseId: string;
  index: unknown;
}

export interface Meta {
  tracks: Record<string, Obj>;
  albums: Record<string, Obj>;
  artists: Record<string, Obj>;
  insertions: Record<string, { tracks: Insertion[]; albums: Insertion[] }>;
  trackAlbums: Record<string, string>;
}

export interface ParsedList {
  replacements: Record<string, Replacement>;
  meta: Meta;
}

const emptyMeta = (): Meta => ({ tracks: {}, albums: {}, artists: {}, insertions: {}, trackAlbums: {} });

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** JSON.parse без опасных ключей: чужие данные не должны трогать прототипы. */
export function safeParseJson(text: string): unknown {
  return JSON.parse(text, (key, value: unknown) => (BAD_KEYS.has(key) ? undefined : value));
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na !== nb) return na < nb ? -1 : 1;
  }
  return 0;
}

// Та же семантика, что у version-utils.ts в аддоне FckCensor
export function versionSatisfies(actual: string, constraint: unknown): boolean {
  const m = String(constraint)
    .trim()
    .match(/^(>=|<=|!=|[><=^~])?\s*(\d+(?:\.\d+)*)$/);
  const op = m ? m[1] || '>=' : '>=';
  const version = m ? (m[2] ?? '0.0.0') : '0.0.0';
  const cmp = compareVersions(actual, version);

  switch (op) {
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
    case '=':
      return cmp === 0;
    case '!=':
      return cmp !== 0;
    case '^':
    case '~': {
      if (cmp < 0) return false;
      const parts = version.split('.').map(Number);
      const [major = 0, minor = 0, patch = 0] = parts;
      let upper: string;
      if (op === '^') {
        if (major > 0 || parts.length === 1) upper = `${major + 1}.0.0`;
        else if (minor > 0 || parts.length === 2) upper = `0.${minor + 1}.0`;
        else upper = `0.0.${patch + 1}`;
      } else {
        upper = parts.length === 1 ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`;
      }
      return compareVersions(actual, upper) < 0;
    }
    default:
      return false;
  }
}

export function sourceSupported(source: Obj): boolean {
  const sv = source.supportedVersions;
  if (!sv) return true;
  const constraints: unknown[] = Array.isArray(sv) ? sv : String(sv).split('&');
  return constraints.every((c) => versionSatisfies(COMPAT_VERSION, c));
}

export function httpsify(url: string): string {
  return url.includes('://') ? url : 'https://' + url;
}

// версия файла: при замене звука админка её меняет — адрес новый, старый файл из кэша не придёт
export function withV(url: string, v: unknown): string {
  return v !== undefined && v !== null && v !== ''
    ? url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(String(v))
    : url;
}

// Как MinifiedRemoteSource в аддоне: при совпадении id побеждает более ранний источник
export function mergeFirst(target: Obj, src: Obj | undefined | null): void {
  for (const [k, v] of Object.entries(src || {})) if (!(k in target)) target[k] = v;
}

// Разбор list_v2.json в плоскую карту trackId -> { url, durationMs }.
// Приоритет как в аддоне: хранилища более поздних источников проверяются первыми,
// внутри хранилища явная запись в tracks важнее trackIds.
export function parseListV2(json: Obj): ParsedList {
  let storages: Obj[] = [];
  const m = emptyMeta();
  for (const source of (json.sources || []) as Obj[]) {
    if (!sourceSupported(source)) continue;
    mergeFirst(m.tracks, source.tracks);
    mergeFirst(m.albums, source.albums);
    mergeFirst(m.artists, source.artists);
    mergeFirst(m.insertions, source.artistsInsertions);
    if (Array.isArray(source.tracksStorages)) {
      storages = [...source.tracksStorages, ...storages];
    }
  }
  const setDuration = (trackId: string, durationMs: unknown) => {
    if (typeof durationMs === 'number') m.tracks[trackId] = Object.assign({}, m.tracks[trackId], { durationMs });
  };

  const result: Record<string, Replacement> = {};
  for (const storage of storages) {
    const template: unknown = storage.urlTemplate;
    const fromTemplate = (raw: unknown): unknown => {
      if (typeof raw === 'number' || (typeof raw === 'string' && !raw.includes('://'))) {
        return template ? String(template).replace('%%', String(raw)) : null;
      }
      return raw;
    };

    for (const [trackId, value] of Object.entries((storage.tracks || {}) as Obj)) {
      if (trackId in result) continue;
      const isObj = typeof value === 'object' && value !== null;
      const raw = fromTemplate(isObj ? value.url : value);
      const url = typeof raw === 'string' && raw && isObj ? withV(raw, value.v) : raw;
      if (typeof url === 'string' && url) {
        result[trackId] = { url: httpsify(url), durationMs: isObj ? value.durationMs : undefined };
        setDuration(trackId, isObj ? value.durationMs : undefined);
      }
    }

    if (!template) continue;
    for (const item of (storage.trackIds || []) as unknown[]) {
      const trackId = String(typeof item === 'number' ? item : (item as Obj).id);
      if (trackId in result) continue;
      const isObj = typeof item === 'object' && item !== null;
      result[trackId] = {
        url: httpsify(withV(String(template).replace('%%', trackId), isObj ? (item as Obj).v : undefined)),
        durationMs: isObj ? (item as Obj).durationMs : undefined,
      };
      setDuration(trackId, isObj ? (item as Obj).durationMs : undefined);
    }
  }
  postProcessMeta(m);
  return { replacements: result, meta: m };
}

const volumeId = (x: unknown): string => String(x && typeof x === 'object' ? (x as Obj).id : x);

// То же, что postProcess в аддоне: треки и альбомы с подменой исполнителей попадают
// в профили этих исполнителей, треки восстановленных альбомов наследуют обложку альбома
export function postProcessMeta(m: Meta): void {
  for (const album of Object.values(m.albums)) {
    if ((Array.isArray(album.artists) && album.artists.length) || !Array.isArray(album.volumes)) continue;
    const count: Record<string, number> = {};
    const byKey: Record<string, unknown> = {};
    for (const vol of album.volumes as unknown[][]) {
      for (const x of vol) {
        const t = m.tracks[volumeId(x)];
        if (!t || !Array.isArray(t.artists) || !t.artists.length) continue;
        const key = (t.artists as Obj[]).map((a) => a && a.id).join(',');
        count[key] = (count[key] || 0) + 1;
        byKey[key] = t.artists;
      }
    }
    const best = Object.keys(count).sort((a, b) => (count[b] ?? 0) - (count[a] ?? 0))[0];
    if (best) album.__fckCensor = Object.assign({}, album.__fckCensor, { trackArtists: byKey[best] });
  }
  for (const [type, map] of [
    ['tracks', m.tracks],
    ['albums', m.albums],
  ] as const) {
    for (const [id, e] of Object.entries(map)) {
      const fc: Obj = e.__fckCensor || {};
      const artists = Array.isArray(e.artists) && e.artists.length ? e.artists : fc.trackArtists;
      if (!Array.isArray(artists) || !artists.length || fc.insertionIndex === null) continue;
      for (const a of artists as Obj[]) {
        if (!a || !a.id) continue;
        const ins: Record<string, Insertion[]> = (m.insertions[a.id] = Object.assign(
          { tracks: [], albums: [] },
          m.insertions[a.id],
        ));
        ins[type] = [...(ins[type] || []), { releaseId: id, index: fc.insertionIndex }];
      }
    }
  }
  for (const [albumId, album] of Object.entries(m.albums)) {
    if (!Array.isArray(album.volumes)) continue;
    for (const vol of album.volumes as unknown[][]) {
      for (const x of vol) {
        const id = volumeId(x);
        if (!(id in m.trackAlbums)) m.trackAlbums[id] = albumId;
        const t = m.tracks[id];
        if (album.coverUri && t && Object.keys(t).length && !('coverUri' in t)) t.coverUri = album.coverUri;
      }
    }
  }
}

// Объединение списков: при совпадении id побеждает список, который выше в LISTS;
// вставки в профили исполнителей складываются
export function mergeLists(parsedLists: ParsedList[]): ParsedList {
  const out: ParsedList = { replacements: {}, meta: emptyMeta() };
  for (const p of parsedLists) {
    mergeFirst(out.replacements, p.replacements);
    for (const k of ['tracks', 'albums', 'artists', 'trackAlbums'] as const) mergeFirst(out.meta[k], p.meta[k]);
    for (const [artistId, ins] of Object.entries(p.meta.insertions)) {
      const cur = (out.meta.insertions[artistId] = out.meta.insertions[artistId] || { tracks: [], albums: [] });
      cur.tracks = [...cur.tracks, ...(ins.tracks || [])];
      cur.albums = [...cur.albums, ...(ins.albums || [])];
    }
  }
  return out;
}
