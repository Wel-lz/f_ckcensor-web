// Извлекает renderer-часть апстрима (S4YN3X/F_ckCensor, assets/inject.js) и накладывает patches/*.patch.
// См. docs/DECISIONS.md, ADR-001. Код в upstream/ не правится никогда.
//
// Использование: node scripts/extract-upstream.mjs [выходной файл]
// По умолчанию пишет в dist/renderer.js.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPatch } from 'diff';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const UPSTREAM_DIR = join(ROOT, 'upstream');
export const INJECT_PATH = join(UPSTREAM_DIR, 'assets', 'inject.js');
export const PATCHES_DIR = join(ROOT, 'patches');

/** Строка, которой открывается шаблон renderer-части (после неё начинается код). */
export const START_MARKER = 'return buildDataScript() + `';
/** Строка, которой шаблон закрывается. */
export const END_MARKER = '`;';

export class ExtractError extends Error {
  constructor(message) {
    super(`[extract-upstream] ${message}`);
    this.name = 'ExtractError';
  }
}

/**
 * Вырезает тело шаблона из inject.js. Падает, если маркеры не найдены однозначно
 * или в теле есть символы, которые шаблонная строка интерпретировала бы
 * (тогда текст перестаёт быть дословным JS).
 * @param {string} source
 * @returns {string}
 */
export function extractRenderer(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const starts = [];
  lines.forEach((line, i) => {
    if (line.trim() === START_MARKER) starts.push(i);
  });
  if (starts.length !== 1) {
    throw new ExtractError(
      `ожидалась ровно одна строка «${START_MARKER}», найдено: ${starts.length}. ` +
        'Апстрим изменил структуру inject.js — обнови извлечение (docs/UPSTREAM.md).',
    );
  }
  const start = starts[0];
  const end = lines.findIndex((line, i) => i > start && line.trim() === END_MARKER);
  if (end === -1) {
    throw new ExtractError(`не найдена закрывающая строка «${END_MARKER}» после строки ${start + 1}.`);
  }
  const body = lines.slice(start + 1, end);
  const bad = [
    ['`', 'обратная кавычка'],
    ['\\', 'обратный слэш'],
    ['${', 'подстановка ${'],
  ];
  for (const [needle, what] of bad) {
    const at = body.findIndex((line) => line.includes(needle));
    if (at !== -1) {
      throw new ExtractError(
        `в шаблоне есть ${what} (inject.js, строка ${start + 2 + at}): текст больше не дословный JS, ` +
          'нужно вычислять шаблон, а не вырезать его.',
      );
    }
  }
  if (body.length === 0) throw new ExtractError('шаблон пуст.');
  return body.join('\n') + '\n';
}

/**
 * Накладывает патчи по порядку имён. Любой неприменившийся патч — ошибка.
 * @param {string} text
 * @param {{ name: string, content: string }[]} patches
 * @returns {string}
 */
export function applyPatches(text, patches) {
  let out = text;
  for (const { name, content } of patches) {
    const next = applyPatch(out, content.replace(/\r\n/g, '\n'));
    if (next === false) {
      throw new ExtractError(
        `патч ${name} не применился: апстрим изменил этот участок. Обнови патч (docs/UPSTREAM.md).`,
      );
    }
    out = next;
  }
  return out;
}

/** @returns {{ name: string, content: string }[]} */
export function readPatches(dir = PATCHES_DIR) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.patch'))
    .sort()
    .map((name) => ({ name, content: readFileSync(join(dir, name), 'utf8') }));
}

export function upstreamSha() {
  try {
    return execFileSync('git', ['-C', UPSTREAM_DIR, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

export function buildRenderer(outFile) {
  if (!existsSync(INJECT_PATH)) {
    throw new ExtractError(`нет ${INJECT_PATH}. Submodule не инициализирован: выполни «git submodule update --init».`);
  }
  const body = applyPatches(extractRenderer(readFileSync(INJECT_PATH, 'utf8')), readPatches());
  const sha = upstreamSha();
  const header =
    `// Renderer-часть F_ckCensor, извлечена при сборке из S4YN3X/F_ckCensor@${sha}\n` +
    '// (assets/inject.js, buildRendererScript). MIT License, Copyright (c) 2026 S4YN3X.\n' +
    `// Патчи веб-порта: ${
      readPatches()
        .map((p) => p.name)
        .join(', ') || 'нет'
    }.\n`;
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, header + body);
  try {
    execFileSync(process.execPath, ['--check', outFile], { stdio: 'pipe' });
  } catch (e) {
    throw new ExtractError(`результат не проходит node --check: ${String(e.stderr || e.message)}`);
  }
  return { outFile, sha, lines: body.split('\n').length - 1 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = buildRenderer(resolve(process.argv[2] || join(ROOT, 'dist', 'renderer.js')));
    console.log(`renderer: ${r.lines} строк из upstream@${r.sha.slice(0, 7)} → ${r.outFile}`);
  } catch (e) {
    console.error(e instanceof ExtractError ? e.message : e);
    process.exit(1);
  }
}
