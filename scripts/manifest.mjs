// Генерация manifest.json. Разрешения берутся из src/shared/config.ts (ADR-013),
// тест tests/unit/manifest.test.ts сверяет их с утверждённым списком.

import { HOST_PERMISSIONS, PAGE_MATCHES, PERMISSIONS } from '../src/shared/config.ts';
import { ICON_SIZES, iconPath } from '../src/shared/icon.ts';

/** Иконки «работает» по размерам; SW меняет иконку действия по состоянию (ADR-017). */
const icons = (sizes) => Object.fromEntries(sizes.map((s) => [String(s), iconPath('on', s)]));

/** Адреса mock-стенда: попадают ТОЛЬКО в тестовую сборку (IDEA.md 10.3). */
export const TEST_MATCHES = ['http://127.0.0.1/*'];

/**
 * @param {{ version: string, test?: boolean }} opts
 */
export function buildManifest({ version, test = false }) {
  const matches = test ? [...PAGE_MATCHES, ...TEST_MATCHES] : [...PAGE_MATCHES];
  return {
    manifest_version: 3,
    name: 'F_ckCensor Web (неофициальный порт)',
    short_name: 'F_ckCensor Web',
    description: 'Неофициальный веб-порт F_ckCensor для music.yandex.ru. Не связан с Яндексом.',
    version,
    minimum_chrome_version: '111',
    permissions: [...PERMISSIONS],
    host_permissions: [...HOST_PERMISSIONS],
    background: { service_worker: 'background.js' },
    icons: icons(ICON_SIZES),
    action: { default_title: 'F_ckCensor Web', default_popup: 'popup/popup.html', default_icon: icons([16, 32]) },
    content_scripts: [
      {
        // page-shim обязан идти раньше renderer: он готовит канал до того, как renderer начнёт работу;
        // page-gate — после renderer: придерживает ранние запросы к API до прихода базы (ADR-014)
        matches,
        js: ['page-shim.js', 'renderer.js', 'page-gate.js'],
        run_at: 'document_start',
        world: 'MAIN',
        all_frames: false,
      },
      {
        matches,
        js: ['bridge.js'],
        run_at: 'document_start',
        all_frames: false,
      },
    ],
  };
}
