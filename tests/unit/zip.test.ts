import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { zipDir } from '../../scripts/zip.mjs';

/** Читает zip по центральному каталогу: имя → содержимое. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.set(name, inflateRawSync(buf.subarray(dataAt, dataAt + size)));
    p += 46 + nameLen;
  }
  return out;
}

describe('zipDir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fkc-zip-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const src = join(dir, 'src');
  mkdirSync(join(src, 'popup'), { recursive: true });
  writeFileSync(join(src, 'manifest.json'), '{"name":"тест"}');
  writeFileSync(join(src, 'popup', 'popup.html'), '<p>привет</p>'.repeat(100));
  writeFileSync(join(src, 'b.bin'), Buffer.from([0, 1, 2, 255]));

  it('файлы с путями через «/» и содержимым без потерь', () => {
    const names = zipDir(src, join(dir, 'a.zip'));
    expect(names).toEqual(['b.bin', 'manifest.json', 'popup/popup.html']);
    const files = unzip(readFileSync(join(dir, 'a.zip')));
    expect([...files.keys()]).toEqual(names);
    expect(files.get('manifest.json')?.toString()).toBe('{"name":"тест"}');
    expect(files.get('popup/popup.html')?.toString()).toBe('<p>привет</p>'.repeat(100));
    expect([...(files.get('b.bin') ?? [])]).toEqual([0, 1, 2, 255]);
  });

  it('детерминирован: та же папка — тот же архив', () => {
    zipDir(src, join(dir, 'x.zip'));
    zipDir(src, join(dir, 'y.zip'));
    expect(readFileSync(join(dir, 'x.zip')).equals(readFileSync(join(dir, 'y.zip')))).toBe(true);
  });
});
