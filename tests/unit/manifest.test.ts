import { describe, expect, it } from 'vitest';
import { TEST_MATCHES, buildManifest } from '../../scripts/manifest.mjs';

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
