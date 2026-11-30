// Архивы для распространения (ADR-011, ADR-020):
//   artifacts/f_ckcensor-web-<версия>-chromium.zip — Chrome, Яндекс Браузер, Edge («Загрузить распакованное»
//                                                    после распаковки);
//   artifacts/f_ckcensor-web-<версия>-firefox.zip  — Firefox: временная установка через about:debugging или
//                                                    загрузка на AMO для подписи (после подписи — .xpi).
// Перед упаковкой: обе сборки и web-ext lint сборки для Firefox, где любое предупреждение — ошибка.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipDir } from './zip.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ART = join(ROOT, 'artifacts');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const node = (...args) => execFileSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' });

node('scripts/build.mjs');
node('scripts/build.mjs', '--firefox');
node(
  'node_modules/web-ext/bin/web-ext.js',
  'lint',
  '--source-dir',
  'dist-firefox',
  '--warnings-as-errors',
  '--output',
  'text',
);

rmSync(ART, { recursive: true, force: true });
mkdirSync(ART);
for (const [dir, browser] of [
  ['dist', 'chromium'],
  ['dist-firefox', 'firefox'],
]) {
  const out = join(ART, `f_ckcensor-web-${version}-${browser}.zip`);
  const files = zipDir(join(ROOT, dir), out);
  console.log(`${out}: файлов ${files.length}`);
}
