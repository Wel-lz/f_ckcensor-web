// Проверки безопасности из IDEA.md 5.3 / 10.5 и ADR-008 по нашему коду и итоговой сборке.
// Код апстрима проверяется в составе сборки (dist/renderer.js) теми же правилами.
//
// Использование: node scripts/check-security.mjs [каталог сборки=dist]

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, process.argv[2] || 'dist');

/** @type {{ re: RegExp, why: string, scope: 'all' | 'src' }[]} */
const RULES = [
  { re: /\beval\s*\(/, why: 'eval', scope: 'all' },
  { re: /\bnew\s+Function\s*\(/, why: 'new Function', scope: 'all' },
  { re: /\.(innerHTML|outerHTML)\s*=(?!=)/, why: 'присваивание innerHTML/outerHTML', scope: 'all' },
  { re: /insertAdjacentHTML/, why: 'insertAdjacentHTML', scope: 'all' },
  { re: /document\.write\s*\(/, why: 'document.write', scope: 'all' },
  { re: /importScripts\s*\(/, why: 'importScripts (удалённый код)', scope: 'all' },
  { re: /\bimport\s*\(\s*['"`]https?:/, why: 'динамический import по сети', scope: 'all' },
  { re: /<script[^>]+src\s*=\s*["']?https?:/i, why: '<script src> по сети', scope: 'all' },
  { re: /document\.cookie/, why: 'чтение document.cookie (ADR-008)', scope: 'all' },
  { re: /chrome\.cookies|browser\.cookies/, why: 'cookies API (ADR-008)', scope: 'all' },
];

function walk(dir, exts) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return walk(p, exts);
    return exts.some((e) => name.endsWith(e)) ? [p] : [];
  });
}

const problems = [];

if (!existsSync(join(DIST, 'manifest.json'))) {
  console.error(`[check-security] нет сборки в ${DIST}: сначала npm run build`);
  process.exit(1);
}

const files = [...walk(join(ROOT, 'src'), ['.ts', '.html']), ...walk(DIST, ['.js', '.html', '.json'])];
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      if (rule.re.test(line)) problems.push(`${relative(ROOT, file)}:${i + 1}: ${rule.why}`);
    }
  });
}

// credentials:'include' допустим только рядом с адресом API Яндекса (ADR-008): в нашем коде — нигде, кроме патчей.
const isComment = (line) => /^\s*(\/\/|\/?\*)/.test(line);
for (const file of walk(join(ROOT, 'src'), ['.ts'])) {
  readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (!isComment(line) && /credentials\s*:\s*['"]include['"]/.test(line)) {
        problems.push(
          `${relative(ROOT, file)}:${i + 1}: credentials:'include' в нашем коде (ADR-008: только в патче apiFetch)`,
        );
      }
    });
}

// Манифест продакшен-сборки: без адресов mock-стенда и без лишних разрешений.
const manifest = readFileSync(join(DIST, 'manifest.json'), 'utf8');
if (!DIST.endsWith('dist-test') && manifest.includes('127.0.0.1'))
  problems.push(`${relative(ROOT, DIST)}/manifest.json: адрес mock-стенда в продакшене`);
for (const p of ['cookies', 'declarativeNetRequest', 'webRequest', '<all_urls>']) {
  if (manifest.includes(`"${p}"`)) problems.push(`manifest.json: запрещённое разрешение ${p}`);
}

if (problems.length) {
  console.error('[check-security] найдены нарушения:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`[check-security] OK: проверено файлов — ${files.length}`);
