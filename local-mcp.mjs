// Local stdio-only MCP. The HTTP service never receives plaintext from this process.
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { taskTools, taskArgs, protocol, taskContext, linkToken } from './mcp.mjs';
import { seal, unseal, sealedDiff } from './seal.mjs';
import { lookup, remember } from './vault.mjs';
import { unpack, prefix } from './handoff.mjs';
import { RelayError, edit, validateText, bytes } from './changes.mjs';
export function encryptedClient(origin, token) {
  const base = new URL(origin);
  if (
    base.origin !== origin ||
    !(
      base.protocol === 'https:' ||
      (base.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(base.hostname))
    ) ||
    !/^mh[ga]_[\w-]{43}$/.test(token)
  )
    throw Error(
      '检查 HANDOFFLINK_URL 和 HANDOFFLINK_KEY。仅允许 HTTPS 或本机回环地址，地址结尾不加斜杠。',
    );
  async function request(action, args) {
    const response = await fetch(base.origin + '/api/hub', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, args }),
    });
    if (!response.ok)
      throw new RelayError(
        response.status === 409
          ? '版本冲突，请重读合并后再交接。'
          : response.status === 401
            ? '凭据失效，请检查客户端配置。'
            : '交接失败，HTTP ' + response.status,
      );
    return response.json();
  }
  return async function call(name, input = {}) {
    const args = taskArgs(name, input, true);
    if (name === 'lookup_handoff') {
      // Keep surrounding prompt text (including any private notes) on this device.
      const id = linkToken(args.prompt, base.origin);
      return request(name, { prompt: base.origin + '/r?k=' + id });
    }
    const { address, baseVersion } = args;
    if (name === 'task_activity') return request(name, args);
    const scope = JSON.stringify([base.origin, address]);
    const row = args.version
      ? await request('preview_backup', { address, backupId: args.version })
      : await request('read_memory', { address });
    const first = row.version === 'new';
    let previous = '',
      stored,
      env;
    if (!first) {
      env = unpack(row.content);
      if (!env) throw new RelayError('此项目不是完全加密的任务，请另选项目，不能覆盖。');
      try {
        stored = lookup(env, scope);
        previous = unseal(env, stored.key);
      } catch {
        throw new RelayError(
          '未找到匹配的本地密钥，或密文验证失败。请恢复原始密钥目录，账号不能找回密钥。已停止。',
        );
      }
    }
    if (name === 'resume_task')
      return taskContext({
        ...row,
        historical: !!args.version,
        address,
        content: previous,
        localKey: stored?.receipt,
      });
    if (baseVersion !== row.version) throw new RelayError('版本冲突，先调用 resume_task 再合并。');
    if (first && args.patch !== undefined) throw new RelayError('首次请提交完整文档。');
    const next = args.patch === undefined ? args.content : edit(previous, args.patch).text;
    validateText(next);
    if (previous === next)
      return {
        version: row.version,
        agent: row.agent,
        address,
        committed: false,
        localKey: stored.receipt,
        expiresAt: row.expiresAt,
      };
    const payload = { address, baseVersion };
    let receipt = stored?.receipt;
    if (!first && (env.patches?.length || 0) < 64) {
      // A large replace may be larger than the complete document. Use a checkpoint.
      let patch;
      try {
        patch = sealedDiff(env, stored.key, next);
      } catch (e) {
        if (e.message !== 'Invalid title or encrypted document too long') throw e;
      }
      if (patch) {
        const candidate = { ...env, patches: [...(env.patches || []), patch] };
        if (bytes(prefix + JSON.stringify(candidate)) <= 65536) {
          if (unseal(candidate, stored.key) !== next) throw Error('verification failed');
          payload.encryptedPatch = patch;
        }
      }
    }
    if (!payload.encryptedPatch) {
      const sealed = seal(
        env?.title ?? args.title ?? address,
        next,
        stored ? Buffer.from(stored.key, 'base64url') : undefined,
      );
      receipt = remember(sealed.envelope, sealed.key, scope);
      if (unseal(sealed.envelope, lookup(sealed.envelope, scope).key) !== next)
        throw Error('verification failed');
      payload.envelope = sealed.envelope;
    }
    const result = await request('sync_task', payload);
    return { ...result, address, localKey: receipt };
  };
}
async function main() {
  process.umask(0o077);
  const call = encryptedClient(
    process.env.HANDOFFLINK_URL || process.env.MEMORY_HUB_URL,
    process.env.HANDOFFLINK_KEY || process.env.MEMORY_HUB_KEY,
  );
  const tools = taskTools(true);
  const send = (obj) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Invalid JSON' } });
      continue;
    }
    if (!msg || typeof msg.method !== 'string') {
      send({ id: null, error: { code: -32600, message: 'Invalid request' } });
      continue;
    }
    const { method, id, params } = msg;
    if (id === undefined) continue;
    const result = protocol(method, params, tools);
    if (result) {
      send({ id, result });
      continue;
    }
    if (method !== 'tools/call' || !tools.some((t) => t.name === params?.name)) {
      send({ id, error: { code: -32601, message: 'Unknown method or tool' } });
      continue;
    }
    try {
      const data = await call(params.name, params.arguments ?? {});
      send({ id, result: { content: [{ type: 'text', text: JSON.stringify(data) }] } });
    } catch (e) {
      send({
        id,
        result: {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                e instanceof RelayError
                  ? e.message
                  : '交接失败。检查网络、文档大小和本地密钥存储，先读取最新版本再操作。',
            },
          ],
        },
      });
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error('请检查本地 MCP 配置和凭据。');
    process.exitCode = 1;
  });
