// Загрузка базы замен — порт netGet/githubParts/listUrlAtHead/fetchList/loadListNow апстрима
// на fetch. Зависимости (fetch, хранилище) передаются явно — так загрузчик тестируется без браузера.

import { LIST_URL } from '../shared/config';
import type { StoredList } from '../shared/state';
import { parseListV2, safeParseJson, type ParsedList } from './list';

export interface ListHead {
  sha: string;
  etag: string;
}

export interface LoaderDeps {
  fetch: typeof fetch;
  getHead(): Promise<ListHead | null>;
  setHead(h: ListHead): Promise<void>;
  now(): number;
}

export interface GithubParts {
  owner: string;
  repo: string;
  branch: string;
  path: string;
}

// Список на GitHub: raw.githubusercontent.com/<владелец>/<репозиторий>/refs/heads/<ветка>/<путь>.
export function githubParts(url: string): GithubParts | null {
  const p = (url.split('://').pop() ?? '').split('/');
  const [host, owner, repo, refs, heads, branch] = p;
  if (host !== 'raw.githubusercontent.com' || refs !== 'refs' || heads !== 'heads' || p.length < 7) return null;
  if (!owner || !repo || !branch) return null;
  return { owner, repo, branch, path: p.slice(6).join('/') };
}

const rawAt = (g: GithubParts, sha: string) =>
  `https://raw.githubusercontent.com/${g.owner}/${g.repo}/${sha}/${g.path}`;

// Адрес ветки ещё несколько минут после коммита отдаёт прежний файл. Поэтому спрашиваем
// последний коммит ветки (повтор с прежним ETag отвечает 304 и не тратит лимит API)
// и берём список этого коммита.
export async function listUrlAtHead(listUrl: string, deps: LoaderDeps): Promise<{ url: string; sha: string } | null> {
  const g = githubParts(listUrl);
  if (!g) return null;
  const known = await deps.getHead();
  const headers: Record<string, string> = { Accept: 'application/vnd.github.sha' };
  if (known) headers['If-None-Match'] = known.etag;
  let head = known;
  try {
    const r = await deps.fetch(`https://api.github.com/repos/${g.owner}/${g.repo}/commits/${g.branch}`, {
      headers,
      cache: 'no-store',
      credentials: 'omit',
    });
    const body = r.status === 200 ? (await r.text()).trim() : '';
    if (r.status === 200 && /^[0-9a-f]{40}$/.test(body)) {
      head = { sha: body, etag: r.headers.get('etag') || `"${body}"` };
      await deps.setHead(head);
    } else if (r.status !== 304) {
      return null; // лимит API или сбой — возьмём по адресу ветки
    }
  } catch {
    return known ? { url: rawAt(g, known.sha), sha: known.sha } : null;
  }
  return head ? { url: rawAt(g, head.sha), sha: head.sha } : null;
}

/** Быстрый некриптографический хэш (FNV-1a) — только чтобы не пересохранять ту же базу. */
export function textHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + ':' + s.length;
}

export type LoadResult =
  { ok: true; changed: false } | { ok: true; changed: true; list: StoredList } | { ok: false; error: string };

/**
 * Скачивает и разбирает базу. prev — сохранённая база: при совпадении хэша changed=false,
 * а пустой список вместо непустого (почти наверняка смена формата) не принимается.
 */
export async function loadList(fresh: boolean, prev: StoredList | null, deps: LoaderDeps): Promise<LoadResult> {
  const atHead = await listUrlAtHead(LIST_URL, deps);
  if (atHead && prev && prev.sha === atHead.sha && !fresh) return { ok: true, changed: false };
  const url = atHead?.url ?? (fresh ? LIST_URL + (LIST_URL.includes('?') ? '&' : '?') + 't=' + deps.now() : LIST_URL);
  let text: string;
  try {
    const r = await deps.fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (r.status !== 200) return { ok: false, error: `HTTP ${r.status}` };
    text = await r.text();
  } catch (e) {
    return { ok: false, error: 'сеть: ' + (e instanceof Error ? e.message : String(e)) };
  }
  const hash = textHash(text);
  if (prev && prev.hash === hash) return { ok: true, changed: false };
  let parsed: ParsedList;
  try {
    parsed = parseListV2(safeParseJson(text) as Record<string, unknown>);
  } catch (e) {
    return { ok: false, error: 'разбор: ' + (e instanceof Error ? e.message : String(e)) };
  }
  const count = Object.keys(parsed.replacements).length;
  if (count === 0 && prev && prev.count > 0) {
    return { ok: false, error: 'в новой базе нет ни одного трека — оставлена прежняя' };
  }
  return { ok: true, changed: true, list: { ...parsed, hash, sha: atHead?.sha ?? null, count } };
}
