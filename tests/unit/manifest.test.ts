import { describe, expect, it } from 'vitest';
import { TEST_MATCHES, buildManifest } from '../../scripts/manifest.mjs';
import { GECKO_ID } from '../../src/shared/config';

// Утверждённый список из docs/DECISIONS.md, ADR-013. Меняется только вместе с ADR.
const APPROVED_PERMISSIONS = ['alarms', 'storage'];
const APPROVED_HOST_PERMISSIONS = ['https://api.github.com/*', 'https://raw.githubusercontent.com/*'];
const APPROVED_MATCHES = ['https://music.yandex.ru/*'];

describe('manifest.json (ADR-013)', () => {
  const prod = buildManifest({ version: '0.1.0' });
  const test = buildManifest({ version: '0.1.0', test: true });

  it('permissions совпадают с утверждёнными', () => {
    expect([...prod.permissions].sort()).toEqual(APPROVED_PERMISSIONS);
    expect([...prod.host_permissions].sort()).toEqual(APPROVED_HOST_PERMISSIONS);
  });

  it('нет запрещённых разрешений', () => {
    for (const p of ['cookies', 'declarativeNetRequest', 'scripting', 'tabs', 'webRequest', '<all_urls>']) {
      expect(JSON.stringify(prod)).not.toContain(`"${p}"`);
    }
  });

  it('продакшен-сборка внедряется только в music.yandex.ru', () => {
    for (const cs of prod.content_scripts) expect(cs.matches).toEqual(APPROVED_MATCHES);
  });

  it('адрес mock-стенда есть только в тестовой сборке', () => {
    for (const cs of test.content_scripts) expect(cs.matches).toEqual([...APPROVED_MATCHES, ...TEST_MATCHES]);
    expect(JSON.stringify(prod)).not.toContain('127.0.0.1');
  });

  it('page-shim идёт до renderer в MAIN, мост — в ISOLATED', () => {
    const [main, isolated] = prod.content_scripts;
    expect(main?.world).toBe('MAIN');
    expect(main?.js).toEqual(['page-shim.js', 'renderer.js', 'page-gate.js']);
    expect(main?.run_at).toBe('document_start');
    expect(isolated && 'world' in isolated).toBe(false);
    expect(isolated?.js).toEqual(['bridge.js']);
  });
});

describe('manifest.json для Firefox (ADR-020)', () => {
  const chromium = buildManifest({ version: '0.1.0' });
  const firefox = buildManifest({ version: '0.1.0', browser: 'firefox' });

  it('те же разрешения, content scripts и popup, что у Chromium', () => {
    for (const k of ['permissions', 'host_permissions', 'content_scripts', 'action', 'icons', 'name'] as const) {
      expect(firefox[k]).toEqual(chromium[k]);
    }
  });

  it('фоновый скрипт вместо service worker, ID, сбора данных нет, Firefox от 140', () => {
    expect(firefox.background).toEqual({ scripts: ['background.js'] });
    expect(firefox).not.toHaveProperty('minimum_chrome_version');
    expect(firefox.browser_specific_settings?.gecko).toEqual({
      id: GECKO_ID,
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['none'] },
    });
  });

  it('у Chromium нет ключей Firefox', () => {
    expect(chromium.background).toEqual({ service_worker: 'background.js' });
    expect(chromium).not.toHaveProperty('browser_specific_settings');
  });
});
