// Загрузка ОРИГИНАЛЬНЫХ функций разбора базы из main-части апстрима (upstream/assets/inject.js)
// в изолированный node:vm — для теста паритета (IDEA.md 10.2). Функции чистые: им не нужны
// require/electron, поэтому вырезаем их текст по маркерам и выполняем без заглушек.

import { readFileSync } from 'node:fs';
import { Script, createContext } from 'node:vm';
import { INJECT_PATH } from '../../scripts/extract-upstream.mjs';

function slice(src: string, from: string, to: string): string {
  const a = src.indexOf(from);
  if (a === -1) throw new Error(`upstream-main: не найден маркер «${from}»`);
  const b = src.indexOf(to, a + from.length);
  if (b === -1) throw new Error(`upstream-main: не найден маркер «${to}»`);
  return src.slice(a, b);
}

export interface UpstreamMain {
  COMPAT_VERSION: string;
  compareVersions(a: string, b: string): number;
  versionSatisfies(a: string, c: unknown): boolean;
  sourceSupported(s: unknown): boolean;
  httpsify(u: string): string;
  withV(u: string, v: unknown): string;
  mergeFirst(t: object, s: object): void;
  parseListV2(json: unknown): { replacements: object; meta: object };
  postProcessMeta(m: object): void;
  mergeLists(lists: unknown[]): { replacements: object; meta: object };
}

export function loadUpstreamMain(): UpstreamMain {
  const src = readFileSync(INJECT_PATH, 'utf8').replace(/\r\n/g, '\n');
  const compat = /const COMPAT_VERSION = '([^']+)';/.exec(src)?.[1];
  if (!compat) throw new Error('upstream-main: не найден COMPAT_VERSION');
  const pure = slice(src, '    function compareVersions(', '    // Последний удачно загруженный');
  const merge = slice(src, '    function mergeLists(', '\n    }\n') + '\n    }\n';
  const code =
    `'use strict';\nconst COMPAT_VERSION = ${JSON.stringify(compat)};\n${pure}\n${merge}\n` +
    'globalThis.__exports = { COMPAT_VERSION, compareVersions, versionSatisfies, sourceSupported, httpsify, ' +
    'withV, mergeFirst, parseListV2, postProcessMeta, mergeLists };';
  const ctx = createContext({});
  new Script(code, { filename: 'upstream-main.js' }).runInContext(ctx);
  return (ctx as { __exports: UpstreamMain }).__exports;
}
