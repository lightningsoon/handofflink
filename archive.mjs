import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { logSchema, schema, defaultDataDir } from './store.mjs';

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
    output.exec(
      'PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;' +
        schema +
        'CREATE TABLE relays(hash TEXT PRIMARY KEY,content TEXT NOT NULL,revision TEXT NOT NULL,expires INTEGER NOT NULL);' +
        logSchema,
    );
    output.prepare('ATTACH DATABASE ? AS live').run(source);
    const history = output
      .prepare("SELECT 1 FROM live.sqlite_master WHERE name='handoff_changes'")
      .get();
    const agents = output.prepare("SELECT 1 FROM live.sqlite_master WHERE name='ai_clients'").get();
    output.exec(`BEGIN;
      INSERT INTO main.owners SELECT * FROM live.owners WHERE expires IS NULL;
      INSERT INTO main.records SELECT r.* FROM live.records r JOIN main.owners a ON a.id=r.owner;
      ${history ? 'INSERT INTO main.handoff_changes SELECT c.* FROM live.handoff_changes c JOIN main.records r ON c.saved=r.version;' : ''}
      ${agents ? 'INSERT INTO main.ai_clients SELECT i.id,i.owner,i.label,NULL FROM live.ai_clients i JOIN main.owners o ON i.owner=o.id; INSERT INTO main.ai_activity SELECT e.* FROM live.ai_activity e JOIN main.records r ON e.saved=r.version;' : ''}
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
  if (process.env.DATABASE_URL) throw Error('PostgreSQL 请使用 pg_dump 或数据库备份工具。');
  process.umask(0o077);
  console.log(archive(process.env.DATA_DIR || defaultDataDir, process.env.ARCHIVE_DIR));
}
