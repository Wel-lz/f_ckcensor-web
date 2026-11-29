import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXT_DIR = join(ROOT, 'dist-test');
const MOCK_DIR = join(ROOT, 'tests', 'e2e', 'mock');

/** Простой сервер mock-страниц: отдаёт файлы из tests/e2e/mock/. */
function startMockServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const name = (req.url ?? '/').split('?')[0] === '/' ? 'index.html' : (req.url ?? '').slice(1).split('?')[0];
    if (!name || !/^[a-z0-9-]+\.html$/.test(name)) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = readFileSync(join(MOCK_DIR, name));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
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
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(sw);
  },
});

export const expect = test.expect;
