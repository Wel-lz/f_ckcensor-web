// Проверка обновлений апстрима (этап 8, docs/UPSTREAM.md). Только читает: submodule не переключается, файлы
// новой версии берутся через `git show`.
//
//   node scripts/upstream-check.mjs [--ref <тег|SHA>] [--no-fetch] [--json файл] [--md файл] [--github-output]
//
// Сравнивает закреплённый коммит (gitlink upstream в HEAD этого репозитория) с последним тегом vX.Y.Z апстрима
// (или --ref) и сообщает: коммиты между ними, изменённые файлы, насколько изменился renderer, применяются ли
// наши патчи к новой версии, компилируется ли результат, какие сетевые адреса появились в inject.js (ADR-008).

import { execFileSync } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { applyPatch, diffLines } from 'diff';
import { ExtractError, UPSTREAM_DIR, extractRenderer, readPatches } from './extract-upstream.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INJECT = 'assets/inject.js';
const TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
/** Что можно передать в --ref: тег или SHA, без пробелов и спецсимволов оболочки. */
const REF_RE = /^[\w.-]{1,100}$/;

// ---------- чистые функции (покрыты tests/unit/upstream-check.test.ts) ----------

/** Последний тег вида vX.Y.Z по семантической версии; null, если таких нет. */
export function latestTag(tags) {
  const parsed = tags
    .map((t) => [t, TAG_RE.exec(t)])
    .filter(([, m]) => m)
    .map(([t, m]) => [t, m.slice(1).map(Number)]);
  parsed.sort(([, a], [, b]) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2]);
  return parsed[0]?.[0] ?? null;
}

/** Хосты из адресов http(s), которые есть в after и которых не было в before. */
export function newHosts(before, after) {
  const hosts = (text) => {
    const out = new Set();
    for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/gi)) out.add(m[1].toLowerCase());
    return out;
  };
  const was = hosts(before);
  return [...hosts(after)].filter((h) => !was.has(h)).sort();
}

/** Сколько строк добавлено и удалено между двумя текстами. */
export function lineStats(before, after) {
  let added = 0;
  let removed = 0;
  for (const part of diffLines(before, after)) {
    if (part.added) added += part.count ?? 0;
    else if (part.removed) removed += part.count ?? 0;
  }
  return { added, removed };
}

/**
 * Примерить патчи по порядку. Неприменившийся пропускается, следующие пробуются дальше — так видно все
 * патчи, которые придётся обновить, а не только первый.
 */
export function tryPatches(text, patches) {
  let out = text;
  const results = [];
  for (const { name, content } of patches) {
    const next = applyPatch(out, content.replace(/\r\n/g, '\n'));
    results.push({ name, ok: next !== false });
    if (next !== false) out = next;
  }
  return { text: out, results };
}

/** Компилируется ли код (без выполнения). null — да, иначе текст ошибки. */
export function syntaxError(code) {
  try {
    new Script(code, { filename: 'renderer.js' });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// ---------- git ----------

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 }).trim();
const up = (...args) => git('-C', UPSTREAM_DIR, ...args);

function pinnedSha() {
  // gitlink в коммите этого репозитория: «160000 commit <sha>\tupstream»
  const m = /commit ([0-9a-f]{40})/.exec(git('ls-tree', 'HEAD', 'upstream'));
  if (!m) throw new Error('в HEAD нет submodule upstream');
  return m[1];
}

function describe(sha) {
  try {
    return up('describe', '--tags', '--exact-match', sha);
  } catch {
    return sha.slice(0, 7);
  }
}

// ---------- отчёт ----------

export function check({ ref = null, fetch = true } = {}) {
  if (ref && !REF_RE.test(ref)) throw new Error(`недопустимый --ref: ${ref}`);
  if (fetch) up('fetch', '--quiet', '--tags', '--force', 'origin');
  const pinned = pinnedSha();
  const target = ref || latestTag(up('tag', '--list').split('\n'));
  if (!target) throw new Error('у апстрима нет тегов vX.Y.Z');
  const targetSha = up('rev-parse', `${target}^{commit}`);

  const base = { pinned, pinnedName: describe(pinned), target, targetSha };
  const isAncestor = (a, b) => {
    try {
      up('merge-base', '--is-ancestor', a, b);
      return true;
    } catch {
      return false;
    }
  };
  if (targetSha === pinned || isAncestor(targetSha, pinned)) return { ...base, status: 'up-to-date' };

  const commits = up('log', '--format=%h %s', `${pinned}..${targetSha}`).split('\n').filter(Boolean);
  const files = up('diff', '--name-only', pinned, targetSha).split('\n').filter(Boolean);
  const oldInject = up('show', `${pinned}:${INJECT}`);
  const newInject = up('show', `${targetSha}:${INJECT}`);

  let renderer;
  try {
    const before = extractRenderer(oldInject);
    const after = extractRenderer(newInject);
    const { text, results } = tryPatches(after, readPatches());
    renderer = {
      extracted: true,
      changed: lineStats(before, after),
      patches: results,
      syntaxError: syntaxError(text),
    };
  } catch (e) {
    renderer = { extracted: false, error: e instanceof ExtractError ? e.message : String(e) };
  }

  return {
    ...base,
    status: 'update',
    commits,
    files,
    injectChanged: lineStats(oldInject, newInject),
    renderer,
    newHosts: newHosts(oldInject, newInject),
  };
}

export function toMarkdown(r) {
  if (r.status === 'up-to-date') return `Апстрим: обновлений нет (закреплён ${r.pinnedName}, проверена ${r.target}).\n`;
  const L = [];
  L.push(`## Апстрим: ${r.pinnedName} → ${r.target}`, '');
  L.push(`S4YN3X/F_ckCensor, закреплён \`${r.pinned.slice(0, 7)}\`, новая версия \`${r.targetSha.slice(0, 7)}\`.`);
  L.push(
    `Сравнение: https://github.com/S4YN3X/F_ckCensor/compare/${r.pinned.slice(0, 12)}...${r.targetSha.slice(0, 12)}`,
    '',
  );
  L.push(`### Коммиты (${r.commits.length})`, '', ...r.commits.map((c) => `- ${c}`), '');
  L.push(`### Файлы (${r.files.length})`, '', ...r.files.map((f) => `- \`${f}\``), '');
  const ic = r.injectChanged;
  L.push('### Renderer и патчи', '', `\`${INJECT}\`: +${ic.added} / −${ic.removed} строк.`);
  const rr = r.renderer;
  if (!rr.extracted) {
    L.push('', `**Renderer не извлекается:** ${rr.error}`);
  } else {
    L.push(`Renderer (то, что выполняет расширение): +${rr.changed.added} / −${rr.changed.removed} строк.`, '');
    const failed = rr.patches.filter((p) => !p.ok);
    L.push(
      failed.length
        ? `**Не применились патчи (${failed.length} из ${rr.patches.length}):** ${failed.map((p) => `\`${p.name}\``).join(', ')}`
        : `Все патчи применились (${rr.patches.length}).`,
    );
    L.push(rr.syntaxError ? `**Результат не компилируется:** ${rr.syntaxError}` : 'Результат компилируется.');
  }
  L.push('', '### Новые сетевые адреса в inject.js (ADR-008)', '');
  L.push(r.newHosts.length ? r.newHosts.map((h) => `- \`${h}\``).join('\n') : 'Нет.');
  L.push('');
  return L.join('\n');
}

// ---------- запуск ----------

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  try {
    const r = check({ ref: opt('--ref') || null, fetch: !args.includes('--no-fetch') });
    const md = toMarkdown(r);
    if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(r, null, 2) + '\n');
    if (opt('--md')) writeFileSync(opt('--md'), md);
    if (args.includes('--github-output') && process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `status=${r.status}\ntarget=${r.target}\ntarget_sha=${r.targetSha}\n`);
    }
    console.log(md);
  } catch (e) {
    console.error('[upstream-check]', e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
