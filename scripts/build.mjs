// Сборка распакованного расширения.
//   node scripts/build.mjs         → dist/       (продакшен)
//   node scripts/build.mjs --test  → dist-test/  (+ mock-стенд 127.0.0.1 в matches, __TEST__=true)

import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildRenderer, ExtractError } from './extract-upstream.mjs';
import { writeIcons } from './icons.mjs';
import { buildManifest } from './manifest.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const test = process.argv.includes('--test');
const OUT = join(ROOT, test ? 'dist-test' : 'dist');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, 'popup'), { recursive: true });
  mkdirSync(join(OUT, 'icons'), { recursive: true });
  writeIcons(OUT);

  const r = buildRenderer(join(OUT, 'renderer.js'));

  await build({
    entryPoints: {
      background: join(ROOT, 'src/background.ts'),
      bridge: join(ROOT, 'src/content/bridge.ts'),
      'page-shim': join(ROOT, 'src/content/page-shim.ts'),
      'page-gate': join(ROOT, 'src/content/page-gate.ts'),
      'popup/popup': join(ROOT, 'src/popup/popup.ts'),
    },
    outdir: OUT,
    bundle: true,
    format: 'iife',
    target: ['chrome111', 'firefox128'],
    charset: 'utf8',
    legalComments: 'none',
    minify: false,
    sourcemap: test ? 'inline' : false,
    define: { __TEST__: JSON.stringify(test) },
    logLevel: 'warning',
  });

  for (const f of ['popup.html', 'popup.css']) copyFileSync(join(ROOT, 'src/popup', f), join(OUT, 'popup', f));
  for (const f of ['LICENSE', 'NOTICE']) copyFileSync(join(ROOT, f), join(OUT, f));

  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(buildManifest({ version, test }), null, 2) + '\n');
  console.log(`сборка ${test ? 'test' : 'prod'} v${version} → ${OUT} (renderer: upstream@${r.sha.slice(0, 7)})`);
}

main().catch((e) => {
  console.error(e instanceof ExtractError ? e.message : e);
  process.exit(1);
});
