import { defineConfig } from '@playwright/test';

// Mock-стенд (IDEA.md 10.3): распакованная тестовая сборка dist-test/ + локальная страница на 127.0.0.1.
// Настоящий music.yandex.ru здесь не используется (ADR-012).
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
});
