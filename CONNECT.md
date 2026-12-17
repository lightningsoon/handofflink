# HandoffLink · 连接与更新

[简体中文](#简体中文) · [English](#english) · [README](README.md)

## 简体中文

**One link, any agent.** 在同一个项目上交接工作，换个 AI 接着做。

从 v0.13 或更早版本升级时，保留原部署目录、Compose 项目名、卷和数据库连接。已有 PostgreSQL 部署沿用原数据库名和用户。先备份本地密钥目录。若未显式指定新目录，本地客户端会优先读取现有密钥。API 请求请使用新版请求头。

### 让多个 AI 接同一份工作

先启动自己的 [服务](README.md#自行部署)。所有客户端各配置一次，以后不必创建链接或复制提示词。在当前窗口说「去 HandoffLink 交接一下工作」，在新窗口说「从 HandoffLink 接手工作，先告诉我下一步」。多项目时，在各个窗口说同一个项目代号，例如 `player`。未指定代号时，普通连接使用 `handoff`，本地加密连接使用 `handoff-private`。它们与网页临时链接分开保存。

1. 注册后打开右上角账号，在「我的 AI」为每个客户端添加一个名称并分别保存 Key。免注册可选「接入与使用指南 → MCP 设置 → 创建访客 Key」。访客也能在「管理账号」中添加 AI。各客户端使用同一实例、同一任务库、同一种连接。个人 Key 默认有效期 90 天，重新生成会撤销旧 Key。访客 Key 按实例设置续期，默认 30 天。凭据可读写整个任务库，只放到受信任客户端的安全设置里。
2. 选择下方一种连接方式。客户端必须支持相应的 MCP 传输和工具调用。没有 MCP 的客户端仍可使用网页链接模式。只支持 OAuth 的客户端无法直接使用 Bearer 连接。
3. 让客户端刷新工具列表，确认能看到 `resume_task`、`handoff_task` 和 `task_activity`。用虚构任务验证。让 A 记录「时长改成 3 分钟，提示音不变」。让 B 复述这两项，再改成 4 分钟交接，让 A 接手核对。以版本号、改动历史和实际读回为准。客户端仍可能要求你批准工具调用。

### 用提示词查询临时仓库

在首页粘贴整段交接提示词，或通过 HTTP 或本地 MCP 调用 `lookup_handoff({"prompt":"复制的提示词或链接"})`。只提交本站生成的提示词，不要附带私钥、凭据或聊天记录。服务只解析一个本站链接，不抓取外部网址。成功查询返回最新版本、到期时间和正文，完全加密时仅返回标题和状态。查询续期 30 天，不写入新版本。转存后用 `list_projects` 和 `resume_task`。

### 按助手查找工作

例如给三个客户端分别命名「开发」「测试」「写作」，都指向项目 `player`。可以直接说「查一下测试最近读过哪一版，再给我看开发最后交接的内容」。同名时先列出候选 ID，确认要看哪一个。回看不改变当前版本，也无法重新打开第三方聊天窗口。

- `task_activity({"address":"player","agent":"开发"})` 按当时的完整名字查，改用完整 ID 可跨改名查。省略 `agent` 查整个项目。结果按最新操作优先，每页 20 条，下页传末条 `seq` 给 `before`。日志记录已有版本的读取、回看、交接、保存、备份与恢复，不含正文、失败请求或工具列表查询。
- 取交接操作的 `version` 调用 `resume_task({"address":"player","version":"版本号"})`。普通接手不传 `version`。`agent` 是当前连接，`lastAuthor` 是该版作者，旧记录可能缺失。多个 AI 同时修改时，后交的一方须重读最新版本，合并后再交。完全加密回看还需要原密钥目录。
- 身份由 Key 确定。改名、更换 Key 或重新启用会保留 ID。转注册后原访客凭据失效，在「我的 AI」重新启用。每把 Key 都能读写全库。区分两个窗口要求客户端允许分别配置凭据。共用 Key、旧记录和未署名的链接请求无法追溯到独立窗口。
- 临时链接可在 POST 加 `"ai":{"name":"测试","id":"本助手随机 UUID"}`。GET 用 `X-HandoffLink-AI` 传 `encodeURIComponent(JSON.stringify(ai))`。每个助手复用自己的 UUID。给原 URL 追加 `&activity=1` 查询，可追加 `agent` 和 `before`。标记为自报的 ID 带 `link-` 前缀，不能证明身份。转存保留操作与变更，只有最终文档形成任务库快照。

### 选择连接方式

**普通连接**　选择 Streamable HTTP。填写自己实例的 HTTPS 源加 `/mcp`，本机可用 `http://127.0.0.1:8787/mcp`。认证使用 `Authorization: Bearer <API_KEY>`。正文与差异历史在服务器端可读。加密交接必须在发送之前选用下面的本地连接，不能靠在普通聊天中口头要求加密来保护已发出的内容。

**完全加密连接**　在 AI 客户端本机解压 [发行包](https://github.com/lightningsoon/handofflink/releases/latest)，使用 Node.js 24.13 或更新的 24.x。把下列配置转换成客户端的 stdio 配置。可执行文件是 `node`，参数是 `local-mcp.mjs` 的绝对路径。把变量作为本地进程环境注入，使用客户端支持的凭据存储方式。不要把真实 Key 写进聊天、共享配置或代码仓库。

```json
{
  "mcpServers": {
    "handofflink": {
      "command": "node",
      "args": ["/absolute/path/to/handofflink/local-mcp.mjs"]
    }
  }
}
```

| 本地进程环境变量 | 用途 |
| --- | --- |
| `HANDOFFLINK_URL` | 服务器源，例如 `https://handoff.example.org`，末尾不带斜杠和路径 |
| `HANDOFFLINK_KEY` | 任务库 API 凭据，与文档解密密钥分开 |
| `HANDOFFLINK_KEY_DIR` | 可选。默认 `~/.handofflink/keys`，请使用本机持久、受保护的绝对路径 |

本地连接提供上述三项工具，使用 `/api/hub` 发送加密包或加密增量。模型仍能看到自己处理的正文，标题也会上传，请勿在标题中写敏感信息。工具首次生成随机密钥，先保存、读回并验证，再提交密文。更新时沿用密钥。到达增量链上限时建立加密检查点。账号版本保留完整可读快照或加密包，并另记变更。普通模式支持直接提交 patch。内容不变不产生新版本，旧版本写入会被拒绝。

### 密钥回执和找回

请在对话里保留标题、原始 32 字节密钥的 SHA-256 十六进制指纹和工具返回的命令。下面的占位符须换成真实的 64 位指纹。在可信发行包目录运行，使用相同的本地用户和密钥目录。

```sh
node seal.mjs locate YOUR_64_HEX_FINGERPRINT
```

命令校验指纹并显示路径，不打印密钥。密钥目录包含 `.key`、`.json` 和 `.index` 文件，使用受保护的加密存储独立备份整个目录。类 Unix 环境要求目录 0700、文件 0600，其他系统请核查访问控制。密钥文件本身未另加口令。不同设备需要安全恢复该目录，使用相同服务地址与项目名。账号、标题、指纹和命令都不能重建丢失的密钥。云端临时沙箱不适合保管唯一副本。账号 API Key 可以轮换，文档密钥独立保留。

网页链接模式可由受信任的本地 AI 在受保护的目录使用以下命令。只提交加密包。第二条命令也可用于核验从网页导出的完整加密包。输入输出文件名应互不重复。旧版 `seal` 命令生成的独立密钥仍使用 `open`。

```sh
node seal.mjs vault task.md task.json "非敏感标题"
node seal.mjs open-local task.json restored.md
```

### 自部署更新

v0.8.0 起，服务首次启动异步检查 [GitHub 最新稳定版](https://github.com/lightningsoon/handofflink/releases/latest)。之后每小时在本机判断一次是否已满 30 天，到期才联网，重启和多个副本共享数据库状态。检查请求不带任务、账号、密钥和本地版本。GitHub 能看到服务器的网络地址。失败时保留上次结果，下一轮仍按 30 天计算，可手动重试。登录后在右上角账号管理查看状态。检查不会自动安装或重启服务。

部署者在服务目录、使用与服务相同的环境变量运行。若服务用 `--env-file=.env` 启动，以下命令也要加同样的 Node 参数。没有管理员权限的普通网页登录用户不能切换整个实例的设置。

```sh
node updates.mjs status
node updates.mjs check
node updates.mjs off
node updates.mjs on
node updates.mjs download
```

关闭可能错过新模型、客户端和 MCP 协议的兼容修复以及安全更新。完全离线的环境请在首次启动前设置 `AUTO_CHECK_UPDATES=false`，所有副本应用该配置后连手动检查和下载也会禁用。恢复时把环境变量改回 true，重启并按需执行 on。检查只比较软件版本，不能判断每个模型是否兼容。

Docker 部署在宿主机通过以下方式管理，替换末尾操作即可。CLI 的 `download` 适合可写的本机安装目录，校验 GitHub 发行附件提供的 SHA-256 后只保存更新包，不覆盖旧文件。容器用户可直接在宿主机下载同版本 ZIP 和 SHA256SUMS 并核对。

```sh
docker compose exec -T hub node updates.mjs status
docker compose -f compose.postgres.yaml exec -T api node updates.mjs off
```

升级前备份数据库、配置和本地密钥目录。在新目录解压并检查版本说明，保留原数据目录或 Compose 项目名、卷和数据库连接。按原方案重新构建，切勿删除卷。验证健康检查、账号登录、旧任务读取和两端交接。单独更新两端的本地连接器。v0.7.1 及更早版本需先手动升级一次。

---

## English

**One link, any agent.** Pick up the same task in a different AI client.

Upgrading from v0.13 or earlier? Keep your existing deployment path, Compose project, volumes, database connection, database name and user. Back up the local key directory. The client reuses the existing vault unless you specify a different directory. Update HTTP clients to use the new headers.

### Connect once

Run a [self-hosted instance](README.md#quick-start). Configure each MCP client once against the same library and transport. In the first chat, say “Hand off my work to HandoffLink.” In the second, say “Resume my work from HandoffLink and tell me the next step.” For multiple projects, specify the same project slug in all chats. The default is `handoff` for HTTP or `handoff-private` for local encryption. Link-based handoffs remain separate.

Use account settings or create a guest library under **接入与使用指南** → **MCP 设置**. Open **我的 AI** and issue a named key for each client. A personal key lasts 90 days by default. Creating a replacement revokes the old key. Guest keys renew on use, by default for 30 days. Keys grant read and write access to the library. Store credentials only in trusted client settings. Refresh tools and check for `resume_task` and `handoff_task`. The client may request approval. Use a fictional task to test that each client can read the other’s latest version.

- **Streamable HTTP** uses the instance HTTPS origin plus `/mcp` with `Authorization: Bearer <API_KEY>`. The server can read content and change history. OAuth-only clients cannot directly use this setup.
- **Local encryption** uses Node.js 24.13+ in the 24.x series, stdio and the absolute path to `local-mcp.mjs` from the release. See the JSON example above. Set the child process environment securely. `HANDOFFLINK_URL` is your HTTPS origin without a trailing slash. `HANDOFFLINK_KEY` is the library credential. `HANDOFFLINK_KEY_DIR` defaults to `~/.handofflink/keys`. The model sees plaintext. The server receives a public title, metadata and encrypted content. The local connector also supports `task_activity` and `lookup_handoff`. It extracts the link locally before lookup.

### Look up a temporary handoff

Paste the copied prompt into the home page or use HTTP or local MCP with `lookup_handoff({"prompt":"copied prompt or link"})`. Omit keys, credentials and chat logs. Only one link from the current instance is accepted. No external URL is fetched. A successful lookup renews the link for 30 days and returns the latest revision, expiry and content. Fully encrypted tasks expose only the title and metadata. Use `list_projects` and `resume_task` for transferred projects.

### Find work by assistant

Give each client its own key for project `player`. Ask “Show me the last version the tester read, then the last handoff from the developer.” If two clients share a name, select by ID. This retrieves saved work. It cannot reopen external chats.

- `task_activity({"address":"player","agent":"Developer"})` filters by exact name at the time of the event. Use the full ID across renames. Omit `agent` to see all project activity. Pass the last `seq` as `before` for the next 20 results. Events cover reads of existing versions, previews, handoffs, saves, backups and restores. Activity excludes document bodies, failed requests and tool discovery.
- Pass a selected `version` and project to `resume_task` to preview a snapshot. Omit the version for the latest handoff. `agent` identifies your connection and `lastAuthor` the author when known. Encrypted previews require the original local keys.
- IDs survive renaming, rotation and reactivation. Reactivate clients after claiming a guest library. Keys have library-wide access. Separate windows need separate client credentials. Clients sharing a key cannot be distinguished. Historical records without identity remain anonymous.
- Links optionally accept `ai` with `name` and a per-assistant UUID in `id` on POST. GET accepts `X-HandoffLink-AI` containing `encodeURIComponent(JSON.stringify(ai))`. Append `&activity=1` to the URL with optional `agent` and `before` filters. Link IDs carry a `link-` prefix and are self-reported. Claiming preserves events and changes, with only the final document saved as a library snapshot.

The assistant should read the current version first, then submit merged content or incremental edits. Unchanged content creates no new revision. Stale writes require a fresh read and merge. The service stores version snapshots and a change log.

### Local keys

The local connector writes and verifies the key before upload. The receipt includes the title, SHA-256 fingerprint of the 32 raw key bytes and a command. Run `node seal.mjs locate YOUR_64_HEX_FINGERPRINT` in the trusted release directory with the same local settings to verify and locate the file without displaying the key. Back up the entire key directory separately in encrypted storage. Files are not individually password protected. Losing the key makes the document unrecoverable even with the account, fingerprint and title. Never rely on an ephemeral sandbox. To switch devices, restore the complete key directory securely and reuse the same origin and project.

Link-mode users can run `node seal.mjs vault task.md task.json "Public title"` locally and `node seal.mjs open-local task.json restored.md` to verify and decrypt. Keep all plaintext in a private directory. Upload only the encrypted envelope.

### Self-hosted updates

From v0.8.0, startup begins an asynchronous check against GitHub Releases. The server checks its database hourly and contacts GitHub when 30 days have elapsed since the last attempt. Replicas share state. Requests contain no tasks, keys, account data or installed version. GitHub sees the server IP. Failures retain prior results. Sign in to view status. No unattended installation or restart occurs.

Run `node updates.mjs` with one of `status`, `check`, `off`, `on` or `download` in the same environment as the server. For Docker, use the exec examples above. Set `AUTO_CHECK_UPDATES=false` before starting all replicas to block both manual and scheduled requests. Disabling updates may delay security patches and compatibility fixes for new AI models, clients and MCP versions.

The download command only stages a newer release in a writable directory after checking its GitHub asset SHA-256 digest. For containers, download the ZIP and checksums on the host. Back up database, settings and local keys. Extract separately, keep the existing data volume and Compose project name, rebuild and verify login, old tasks and both clients. Upgrade local connectors separately. Older versions need an initial manual upgrade.
