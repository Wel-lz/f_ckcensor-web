import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIST_URL } from '../../src/shared/config';
import type { StoredList } from '../../src/shared/state';
import { githubParts, listUrlAtHead, loadList, textHash, type ListHead, type LoaderDeps } from '../../src/sw/loader';

const fixture = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'list_v2.json'), 'utf8');
const SHA = 'a'.repeat(40);
const COMMITS = 'https://api.github.com/repos/fcensor-data/FkCensorData/commits/main';
const AT_SHA = `https://raw.githubusercontent.com/fcensor-data/FkCensorData/${SHA}/list_v2.json`;

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

function makeDeps(handler: Handler, head: ListHead | null = null) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  let stored = head;
  const deps: LoaderDeps = {
    fetch: async (input, init) => {
      const url = String(input);
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      return handler(url, init);
    },
    getHead: async () => stored,
    setHead: async (h) => {
      stored = h;
    },
    now: () => 1234,
  };
  return { deps, calls, head: () => stored };
}

const ok = (body: string, headers: Record<string, string> = {}) => new Response(body, { status: 200, headers });

describe('githubParts', () => {
  it('разбирает адрес ветки', () => {
    expect(githubParts(LIST_URL)).toEqual({
      owner: 'fcensor-data',
      repo: 'FkCensorData',
      branch: 'main',
      path: 'list_v2.json',
    });
  });
  it('не GitHub или не ветка — null', () => {
    expect(githubParts('https://example.com/a/b/refs/heads/main/x')).toBeNull();
    expect(githubParts('https://raw.githubusercontent.com/o/r/abc/x.json')).toBeNull();
  });
});

describe('listUrlAtHead', () => {
  it('берёт SHA последнего коммита и запоминает ETag', async () => {
    const { deps, head } = makeDeps((url) => (url === COMMITS ? ok(SHA + '\n', { etag: '"e1"' }) : ok('')));
    expect(await listUrlAtHead(LIST_URL, deps)).toEqual({ url: AT_SHA, sha: SHA });
    expect(head()).toEqual({ sha: SHA, etag: '"e1"' });
  });

  it('304 с прежним ETag — прежний коммит', async () => {
    const { deps, calls } = makeDeps(() => new Response(null, { status: 304 }), { sha: SHA, etag: '"e1"' });
    expect(await listUrlAtHead(LIST_URL, deps)).toEqual({ url: AT_SHA, sha: SHA });
    expect(calls[0]?.headers['If-None-Match']).toBe('"e1"');
  });

  it('лимит API (403) — null, база пойдёт по адресу ветки', async () => {
    const { deps } = makeDeps(() => new Response('rate limit', { status: 403 }));
    expect(await listUrlAtHead(LIST_URL, deps)).toBeNull();
  });

  it('сеть упала — последний известный коммит', async () => {
    const { deps } = makeDeps(() => Promise.reject(new TypeError('net')), { sha: SHA, etag: '"e1"' });
    expect(await listUrlAtHead(LIST_URL, deps)).toEqual({ url: AT_SHA, sha: SHA });
  });
});

describe('loadList', () => {
  const route: Handler = (url) =>
    url === COMMITS ? ok(SHA, { etag: '"e"' }) : url === AT_SHA ? ok(fixture) : ok('', {});

  it('загружает и разбирает базу по адресу коммита', async () => {
    const { deps } = makeDeps(route);
    const r = await loadList(false, null, deps);
    expect(r.ok && r.changed).toBe(true);
    if (!r.ok || !r.changed) return;
    expect(r.list.sha).toBe(SHA);
    expect(r.list.count).toBeGreaterThan(1000);
    expect(r.list.hash).toBe(textHash(fixture));
  });

  it('тот же коммит — без скачивания базы', async () => {
    const { deps, calls } = makeDeps(route);
    const prev = { sha: SHA, hash: 'x', count: 5 } as StoredList;
    expect(await loadList(false, prev, deps)).toEqual({ ok: true, changed: false });
    expect(calls.map((c) => c.url)).toEqual([COMMITS]);
  });

  it('тот же текст — changed=false', async () => {
    const { deps } = makeDeps(route);
    const prev = { sha: 'b'.repeat(40), hash: textHash(fixture), count: 5 } as StoredList;
    expect(await loadList(false, prev, deps)).toEqual({ ok: true, changed: false });
  });

  it('без SHA и fresh — адрес ветки с меткой против кэша', async () => {
    const { deps, calls } = makeDeps((url) => (url === COMMITS ? new Response('', { status: 403 }) : ok(fixture)));
    const r = await loadList(true, null, deps);
    expect(r.ok).toBe(true);
    expect(calls[1]?.url).toBe(LIST_URL + '?t=1234');
  });

  it('пустая база вместо непустой не принимается', async () => {
    const { deps } = makeDeps((url) => (url === COMMITS ? ok(SHA) : ok('{"sources":[]}')));
    const prev = { sha: null, hash: 'x', count: 100 } as unknown as StoredList;
    const r = await loadList(false, prev, deps);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('прежняя') });
  });

  it('HTTP-ошибка и битый JSON — ok:false', async () => {
    const e1 = await loadList(
      false,
      null,
      makeDeps((u) => (u === COMMITS ? ok(SHA) : new Response('', { status: 500 }))).deps,
    );
    expect(e1).toEqual({ ok: false, error: 'HTTP 500' });
    const e2 = await loadList(false, null, makeDeps((u) => (u === COMMITS ? ok(SHA) : ok('{oops'))).deps);
    expect(e2).toMatchObject({ ok: false, error: expect.stringContaining('разбор') });
  });

  it('запросы без cookie (credentials: omit)', async () => {
    const seen: (RequestCredentials | undefined)[] = [];
    const { deps } = makeDeps(route);
    const orig = deps.fetch;
    deps.fetch = (i, init) => {
      seen.push(init?.credentials);
      return orig(i, init);
    };
    await loadList(true, null, deps);
    expect(seen.every((c) => c === 'omit')).toBe(true);
  });
});
