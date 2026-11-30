import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { test as base, chromium, type BrowserContext, type Page, type Worker } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXT_DIR = join(ROOT, 'dist-test');
const MOCK_DIR = join(ROOT, 'tests', 'e2e', 'mock');

/**
 * CSP mock-страницы — те же ограничения, что у music.yandex.ru (RECON §2, H4): GitHub не разрешён
 * ни в connect-src, ни в media-src, ни в img-src; blob: и data: разрешены. Хосты Яндекса (*.yandex.net — туда
 * загружаются свои треки) в connect-src есть (снято владельцем 2026-11-30).
 */
export const MOCK_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "connect-src 'self' blob: https://api.music.yandex.ru https://*.yandex.net",
  "media-src 'self' blob: data:",
  "img-src 'self' blob: data:",
].join('; ');

const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8' };

/** Сервер mock-страниц: отдаёт файлы из tests/e2e/mock/, HTML — с CSP. */
function startMockServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    // адреса релизов (/track/…, /album/…) отдают «не найдено», как веб для удалённых релизов
    const name = path === '/' ? 'index.html' : /^\/(track|album)\//.test(path) ? 'notfound.html' : path.slice(1);
    const m = /^[a-z0-9-]+\.(html|js)$/.exec(name);
    if (!m) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = readFileSync(join(MOCK_DIR, name));
      const headers: Record<string, string> = { 'content-type': TYPES[m[1]!]! };
      if (m[1] === 'html') headers['content-security-policy'] = MOCK_CSP;
      res.writeHead(200, headers).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

// ---- данные для тестов ----

export const RAW = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/';
export const TRACK_IN_BASE = '1001';
export const TRACK_NOT_IN_BASE = '2002';
/** «mp3» замены: содержимое не важно, проверяем, что байты дошли до страницы целиком. */
export const FAKE_MP3 = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));

/** Удалённый трек из базы: есть только в метаданных (как 36045842 «Отсиди» в настоящей базе). */
export const DELETED_TRACK = '3003';
export const DELETED_ARTIST = { id: '4622996', name: 'Овсянкин' };
/** Картинка 1×1 PNG — «обложка» с GitHub. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

export interface SeedOptions {
  enabled?: boolean;
  reachable?: boolean;
  /** Дополнительные поля метаданных базы (слияние по разделам). */
  meta?: Partial<Record<'tracks' | 'albums' | 'artists' | 'insertions' | 'trackAlbums', Record<string, unknown>>>;
  /** Ещё замены, кроме TRACK_IN_BASE (тогда waitReady ждёт их число в tracks). */
  replacements?: Record<string, { url: string }>;
}

/** Кладёт базу и состояние в chrome.storage.local расширения (в тестовой сборке SW GitHub не трогает). */
export async function seed(sw: Worker, opts: SeedOptions = {}): Promise<void> {
  const list = {
    replacements: { [TRACK_IN_BASE]: { url: RAW + TRACK_IN_BASE }, ...opts.replacements },
    meta: {
      tracks: { [DELETED_TRACK]: { title: 'Отсиди', artists: [DELETED_ARTIST] }, ...opts.meta?.tracks },
      albums: { ...opts.meta?.albums },
      artists: { ...opts.meta?.artists },
      insertions: { ...opts.meta?.insertions },
      trackAlbums: { ...opts.meta?.trackAlbums },
    },
    hash: 'test',
    sha: null,
    count: 1,
  };
  await sw.evaluate(
    async ([list, enabled, reachable]) => {
      await chrome.storage.local.set({
        'fkc:list': list,
        'fkc:settings': { enabled },
        'fkc:status': { reachable, lastLoadAt: 1, lastLoadOk: true, lastError: null, listUpdatedAt: 1 },
      });
    },
    [list, opts.enabled ?? true, opts.reachable ?? true] as const,
  );
}

/** Ждёт, пока данные из расширения дошли до страницы и renderer пропатчил ресурс. */
export async function waitReady(page: Page, active = true, tracks = 1): Promise<void> {
  await page.waitForFunction(
    ([active, tracks]) => window.__fkcWebStatus?.tracks === tracks && window.__fkcWebStatus.active === active,
    [active, tracks] as const,
  );
  await page.waitForFunction(
    () => (window as unknown as MockWindow).__mockApp?.Resource.prototype.__fkcPatched === true,
  );
}

export interface MockWindow {
  __mockApp: { Resource: { new (): MockResource; prototype: { __fkcPatched?: boolean } } };
  __mockCalls: { path: string; trackId: string }[];
}
export interface MockResource {
  getFileInfo(p: { trackId: string; quality?: string }): Promise<{ downloadInfo: DownloadInfo }>;
  getFileInfoBatch(p: { trackIds: string; quality?: string }): Promise<{ downloadInfos: DownloadInfo[] }>;
}
export interface DownloadInfo {
  trackId: string;
  transport: string;
  codec: string;
  urls: string[];
  key?: string;
}

export const test = base.extend<
  { context: BrowserContext; serviceWorker: Worker; mockUrl: string },
  { server: Server }
>({
  server: [
    // eslint-disable-next-line no-empty-pattern -- так Playwright объявляет фикстуру без зависимостей
    async ({}, use) => {
      const server = await startMockServer();
      await use(server);
      await new Promise((ok) => server.close(ok));
    },
    { scope: 'worker' },
  ],
  mockUrl: async ({ server }, use) => {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  },
  // eslint-disable-next-line no-empty-pattern -- см. выше
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
    });
    // Настоящий интернет тестам не нужен: всё внешнее либо подменяется в тестах, либо отклоняется.
    await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort('blockedbyclient'));
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(sw);
  },
});

export const expect = test.expect;
