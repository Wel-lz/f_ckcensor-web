import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createPatch } from 'diff';
import {
  INJECT_PATH,
  applyPatches,
  extractRenderer,
  readPatches,
  ExtractError,
} from '../../scripts/extract-upstream.mjs';

const wrap = (body: string) =>
  ['function buildRendererScript() {', '    return buildDataScript() + `', body, '`;', '}', ''].join('\n');

describe('extractRenderer — синтетика', () => {
  it('вырезает тело между маркерами и нормализует CRLF', () => {
    const src = wrap('(function() {\n  run();\n})();').replace(/\n/g, '\r\n');
    expect(extractRenderer(src)).toBe('(function() {\n  run();\n})();\n');
  });

  it.each([
    ['обратная кавычка', 'const s = `x`;'],
    ['обратный слэш', 'const re = /\\d/;'],
    ['подстановка ${', "const s = '${x}';"],
  ])('падает, если в шаблоне есть %s', (_what, line) => {
    expect(() => extractRenderer(wrap(line))).toThrow(ExtractError);
  });

  it('падает без открывающего маркера', () => {
    expect(() => extractRenderer('return somethingElse() + `\nx\n`;')).toThrow(/ровно одна строка/);
  });

  it('падает, если открывающих маркеров два', () => {
    expect(() => extractRenderer(wrap('a') + wrap('b'))).toThrow(/найдено: 2/);
  });

  it('падает без закрывающего маркера', () => {
    expect(() => extractRenderer('    return buildDataScript() + `\nrun();\n')).toThrow(/закрывающая/);
  });
});

describe('applyPatches', () => {
  const base = 'a\nb\nc\n';
  it('применяет патч', () => {
    const patch = createPatch('renderer.js', base, 'a\nB\nc\n');
    expect(applyPatches(base, [{ name: '001.patch', content: patch }])).toBe('a\nB\nc\n');
  });
  it('падает с именем патча, если он не применился', () => {
    const patch = createPatch('renderer.js', 'x\ny\nz\n', 'x\nY\nz\n');
    expect(() => applyPatches(base, [{ name: '002-broken.patch', content: patch }])).toThrow(/002-broken\.patch/);
  });
});

describe('настоящий апстрим (submodule)', () => {
  const source = readFileSync(INJECT_PATH, 'utf8');
  const body = extractRenderer(source);

  it('извлекает renderer v2.3.9 целиком', () => {
    expect(body.startsWith('(function() {\n    if (window.__fkCensorInjected) return;')).toBe(true);
    expect(body.trimEnd().endsWith('})();')).toBe(true);
  });

  it('результат — синтаксически валидный JS', () => {
    // vm.Script только компилирует код, не выполняя его
    expect(() => new Script(body, { filename: 'renderer.js' })).not.toThrow();
  });

  it('все патчи из patches/ применяются', () => {
    expect(() => applyPatches(body, readPatches())).not.toThrow();
  });

  it('контракт глобальных переменных на месте (IDEA.md 3.3)', () => {
    for (const name of [
      '__fkCensorReplacements',
      '__fkCensorMeta',
      '__fkCensorEnabled',
      '__fkCensorActive',
      '__fkcLikes',
      '__fkcBadgesRefresh',
      '__fkcTake',
    ]) {
      expect(body, name).toContain('window.' + name);
    }
  });
});
