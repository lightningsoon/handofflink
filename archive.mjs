import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { schema, defaultDataDir } from './store.mjs';

// Build a fresh database containing no guest data, API tokens or browser sessions.
export function archive(dir, target = join(dir, 'archives')) {
  const source = resolve(dir, 'memory.sqlite');
  if (!existsSync(source)) throw Error('未找到记忆库，请先启动服务。');
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const file = join(target, 'accounts-' + Date.now() + '-' + randomUUID().slice(0, 8) + '.sqlite');
  const temp = file + '.tmp';
  const output = new DatabaseSync(temp);
  try {
    chmodSync(temp, 0o600);
    output.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;' + schema);
    output.prepare('ATTACH DATABASE ? AS live').run(source);
    output.exec(`BEGIN;
      INSERT INTO main.owners SELECT * FROM live.owners WHERE expires IS NULL;
      INSERT INTO main.records SELECT r.* FROM live.records r JOIN main.owners a ON a.id=r.owner;
      COMMIT;`);
    if (output.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
      throw Error('备份校验失败。');
    output.close();
    renameSync(temp, file);
    return file;
  } finally {
    if (output.isOpen) output.close();
    rmSync(temp, { force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077);
  console.log(archive(process.env.DATA_DIR || defaultDataDir, process.env.ARCHIVE_DIR));
}
