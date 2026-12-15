import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { version } from './mcp.mjs';
export const period = 30 * 86400000;
const repo = 'lightningsoon/memory-hub-backup';
const endpoint = 'https://api.github.com/repos/' + repo + '/releases/latest';
const warning = '关闭检查可能错过新模型、客户端和 MCP 协议的兼容修复以及安全更新。';
const valid = /^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
export function newer(tag, current = version) {
  const n = valid.exec(tag);
  if (!n) return false;
  const now = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (Number(n[i + 1]) !== now[i]) return Number(n[i + 1]) > now[i];
  return false;
}
// Manual staging only. Never extract an archive or execute code from a release.
export async function downloadRelease(request = fetch, current = version) {
  const meta = await request(endpoint, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Memory-Hub-Release-Checker' },
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (!meta.ok) throw Error('无法获取发行信息。');
  const info = await meta.json();
  if (info.draft || info.prerelease || typeof info.tag_name !== 'string' || !valid.test(info.tag_name))
    throw Error('版本号异常。');
  if (!newer(info.tag_name, current)) return null;
  const name = 'Memory-Hub-Backup-selfhost.zip',
    asset = info.assets?.find((a) => a.name === name);
  if (
    !asset ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !(asset.size > 0 && asset.size < 32 * 1024 * 1024)
  )
    throw Error('缺少有效的发行包摘要。');
  const response = await request(
    'https://github.com/' + repo + '/releases/download/' + info.tag_name + '/' + name,
    { signal: AbortSignal.timeout(90000) },
  );
  if (!response.ok) throw Error('无法取得发行包。');
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > asset.size) throw Error('文件大小异常。');
    parts.push(part);
  }
  const bytes = Buffer.concat(parts);
  if (
    size !== asset.size ||
    'sha256:' + createHash('sha256').update(bytes).digest('hex') !== asset.digest
  )
    throw Error('发行包校验失败。');
  return { file: 'Memory-Hub-Backup-' + info.tag_name + '-selfhost.zip', bytes, digest: asset.digest };
}
export function releaseChecks(hub, { enabled = true, clock = Date.now, request = fetch } = {}) {
  const query = hub.releaseQuery;
  async function status() {
    const state = await query('SELECT * FROM hub_release WHERE id=1');
    const active = enabled && !!state.enabled;
    const latest = state.latest;
    const available = newer(latest);
    return {
      version,
      enabled: active,
      envDisabled: !enabled,
      warning: active ? undefined : warning,
      latest,
      available,
      checkedAt: Number(state.checked_at) || null,
      nextCheckAt: active ? Number(state.due) || clock() : null,
      failed: !!state.failed,
      url: available ? 'https://github.com/' + repo + '/releases/tag/' + latest : undefined,
    };
  }
  async function toggle(on) {
    if (on && !enabled) throw Error('请先设置 AUTO_CHECK_UPDATES=true 并重启。');
    await query('UPDATE hub_release SET enabled=? WHERE id=1 RETURNING id', on ? 1 : 0);
    return status();
  }
  async function check(force = false) {
    if (!enabled) return;
    const time = clock();
    // Claim a short lease before any external I/O. The row is shared across restarts and replicas.
    const lease = time + 60000;
    const row = await query(
      'UPDATE hub_release SET lease=? WHERE id=1 AND enabled=1 AND lease<=? AND (due<=? OR ?=1) RETURNING id',
      lease,
      time,
      time,
      force ? 1 : 0,
    );
    if (!row) return;
    let tag = null;
    try {
      const response = await request(endpoint, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Memory-Hub-Release-Checker' },
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw Error();
      const value = await response.json();
      if (
        value.draft ||
        value.prerelease ||
        typeof value.tag_name !== 'string' ||
        !valid.test(value.tag_name)
      )
        throw Error();
      tag = value.tag_name;
    } catch {
      /* Offline installations keep the last successful result. */
    }
    await query(
      'UPDATE hub_release SET lease=0,checked_at=?,due=?,latest=COALESCE(?,latest),failed=? WHERE id=1 AND lease=? RETURNING id',
      time,
      time + period,
      tag,
      tag ? 0 : 1,
      lease,
    );
    return status();
  }
  function schedule() {
    if (!enabled) return () => {};
    const run = () =>
      check()
        .then((result) => {
          if (result?.failed)
            console.warn('Memory Hub 版本检查失败，可用 node updates.mjs check 手动重试。');
          else if (result?.available) console.log('Memory Hub 发现新版本', result.latest, result.url);
        })
        .catch(() => console.warn('Memory Hub 检查状态暂不可用。'));
    run();
    const timer = setInterval(run, 3600000);
    timer.unref();
    return () => clearInterval(timer);
  }
  return { status, toggle, check, schedule };
}
async function main() {
  const cmd = process.argv[2] || 'status';
  if (!['status', 'on', 'off', 'check', 'download'].includes(cmd))
    throw Error('node updates.mjs status | on | off | check | download');
  const e = process.env;
  const hub = e.DATABASE_URL
    ? await (await import('./postgres.mjs')).postgres({ url: e.DATABASE_URL, migrate: false })
    : (await import('./store.mjs')).library({ dir: e.DATA_DIR });
  try {
    const service = releaseChecks(hub, { enabled: e.AUTO_CHECK_UPDATES !== 'false' });
    if (cmd === 'download') {
      if (!(await service.status()).enabled) throw Error('请先启用更新检查。');
      const staged = await downloadRelease();
      if (!staged) {
        console.log('没有更新的稳定版。');
        return;
      }
      writeFileSync(staged.file, staged.bytes, { mode: 0o600, flag: 'wx' });
      console.log(staged.file, staged.digest, '已校验。请先备份，按 CONNECT.md 升级。');
      return;
    }
    if (cmd === 'off' || cmd === 'on') await service.toggle(cmd === 'on');
    if (cmd === 'check' || cmd === 'on') await service.check(cmd === 'check');
    const result = await service.status();
    console.log(JSON.stringify(result, null, 2));
    if (cmd === 'check' && (!result.enabled || result.failed)) process.exitCode = 1;
  } finally {
    await hub.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(
      e.code === 'EEXIST'
        ? '本地已有同名文件，未覆盖。'
        : e.message.startsWith('请先') ||
            e.message.startsWith('node updates') ||
            e.message.endsWith('。')
          ? e.message
          : '检查或下载失败，请核对网络、写入权限和数据库配置。',
    );
    process.exitCode = 1;
  });
