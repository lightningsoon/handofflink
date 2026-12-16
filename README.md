# Memory Hub + Backup

**[简体中文](#简体中文) · [English](#english)**

## 简体中文

[快速部署](#自行部署) · [多实例部署与压测](SCALE.md) · [公司内网部署](#公司内网部署) · [备份与恢复](#防止丢失记忆)

**换个 AI，接着做。**

**直接交接**　[首次连接多个 MCP 客户端](CONNECT.md)后，对当前 AI 说「去 Memory Hub 交接一下工作」，再对下一个 AI 说「从 Memory Hub 接手工作」。日常无需复制链接。普通连接和本地加密连接各有独立的默认项目。

**按助手找回进度**　在「管理账号 → 我的 AI」给每个客户端或窗口单独取名、生成 Key。开发、测试、文档助手都能接同一个项目。通过 MCP 查询时可以说「查一下开发助手上次交接的版本，先给我看，不要覆盖当前进度」。[了解身份与权限](CONNECT.md#按助手查找工作)

**查看仓库**　在首页粘贴复制的交接提示词或链接。服务器只提取本站链接，一次查询一个仓库。网页只读，完全加密时仅展示标题和版本等信息。HTTP 和本地 MCP 均可调用 `lookup_handoff`。每次成功查询续期 30 天，不新增版本。

**链接交接**　同一段带链接的提示词可在不同窗口复用。当前 AI 比较进度并提交变化，接手的 AI 读取最新版本、核对环境后继续。无需手工整理对话，不调用模型 API。可用 Docker 部署在内网。

[下载自托管版](https://github.com/lightningsoon/memory-hub-backup/releases/latest/download/Memory-Hub-Backup-selfhost.zip) · [所有版本与校验文件](https://github.com/lightningsoon/memory-hub-backup/releases) · [安全说明](SECURITY.md)

![任务交接首页](preview.png)

### 用链接完成交接

1. 点「创建交接链接」。默认传输加密，服务端和持链接者可查看正文。如需完全加密，请在创建前切换。无需注册或输入正文。
2. 链接和提示词会自动复制，直接粘贴给当前 AI。若浏览器拦截自动复制，点「复制链接和提示词」。首次建立完整交接文档，之后先预览差异，再提交增量。核对回执中的版本和到期时间。
3. 把同一段提示词发给下一个 AI。没有新进展时直接接手，不增加版本。完全加密时请单独提供受保护的本地密钥文件位置。
4. 接手 AI 先核实目标、工作环境和下一步。环境不符时先澄清。交接信息不授予主机、仓库或业务系统的操作权限。

交接模板涵盖背景、目标、用户纠正、已完成事项、验证情况、主机、容器、工作目录、仓库分支、文件、阻塞、待办、第一步及验收方式。AI 无法确认的信息应明确标记。提示词不能保证模型遵守要求，重要信息请复核。

参与交接的 AI 都需要能访问交接地址。交出方还需能发出 HTTP POST。仅能浏览网页的 AI 无法写入。完全加密需要双方具有可信的本地代码执行环境。不要把对话平台的远程沙箱当作自己的电脑。

| 模式 | 链接页 | 服务器保存 | 导出 |
| --- | --- | --- | --- |
| 完全加密 | 标题、状态与到期时间 | 公开标题和加密包，另有版本、时限等元数据 | 加密 JSON |
| 传输加密（默认，需 HTTPS） | 完整交接文档 | 明文文档 | Markdown |

所有模式上线都应使用 HTTPS。本机 HTTP 只供本地测试。网页不会向用户索取文档密钥。完全加密模式下正文在交出端加密，在接手端解密。服务端只校验加密包格式，无法证明发送端正确加密。原文和密钥仍可能在 AI 客户端、执行环境或其日志中出现。公司数据只使用获准的内部网络、模型和工具。

### 长任务和使用统计

把长对话整理为当前决策、已验证结果、位置、阻塞及下一步。单份交接文档最多 64 KiB，超过时按模块拆分，保留一份任务索引。首页展示了从 105 条 AI 回复（55,302 个字符）提取主题、人工整理成 2,287 个字符的交接文档（4,855 字节），再由两个独立客户端验证增量重建和续写的脱敏案例。

首页的两行轮播展示 100 个虚构标题，支持暂停。服务端通过 `GET /api/usage?view=home` 返回累计数字和近 30 天每日新增。每个新建的临时链接或首次写入的独立项目计作一个记忆库，续写、转存不重复计数。链接预览可能计入交互。按北京时间统计，启用前的日期留空。升级 PostgreSQL 时运行一次自动迁移创建 `daily_libraries`，新指标从升级时开始累计。离线账号快照不含统计。

默认仅显示实例的真实统计。演示站可设置 `HOMEPAGE_SAMPLE_END=YYYY-MM-DD`，以指定日期为最后一天加入 30 天示例数据（128 个库、356 次交互、2 位用户），页面标记「含示例数据」。示例不会写入数据库，也不会改变 `GET /api/usage` 的实际计数。清空设置并重启即可关闭。接入、交接能力和统计口径见实例的 `/guide`。

### 保存和复用

- 临时链接指向最新交接文档。创建、主动打开、复制提示词或链接、主动刷新和成功写入后，保留到当次使用起 30 天。后台状态检查不续期。链接预览服务若发出普通 GET，也会触发续期。到期立即拒绝访问，自托管实例启动时及运行期间每分钟清理。
- 注册或登录后，点「转入个人任务库」永久保存。原链接立即失效，建议在接手完成后操作。可用 MCP 的 `list_projects` 和 `resume_task` 找回已转存的项目。已加密的内容仍保持加密，密钥仍需自行保管。
- 账号项目不因闲置到期。主动删除、磁盘损坏和管理员操作仍会影响数据。请定期备份，文档密钥应独立备份。单条记录上限为 64 KiB，包含加密包编码开销。
- 拿到链接的人可以读取当前文档或密文、改写、转存和删除。密钥能保护加密正文的机密性和完整性，不能防止链接被撤销。不要把链接放进公开工单、截图和访问日志中。

### 可选的本地加密工具

推荐按[密钥回执和找回](CONNECT.md#密钥回执和找回)使用本地连接器或 vault 命令。对话仅保留标题、SHA-256 指纹和查找命令。密钥若丢失，无法从账号或指纹恢复。下面保留独立文件方式。

兼容 Node.js 24 的交接端可以使用随包提供的 seal.mjs。请在受保护、不会同步到代码仓库的目录中保存文件。先把 Markdown 写入 task.md，再调用以下命令。密钥由本地密码学随机源生成。工具不访问网络，不在终端打印密钥，也不覆盖已有文件。

```sh
node seal.mjs seal task.md task.key handoff.json "离线练习交接"
node seal.mjs open handoff.json task.key restored.md
```

第一行生成独立的 task.key 和加密包 handoff.json。只把加密包交给服务。第二行用于在接手端解密，密钥通过独立渠道提供。工具在类 Unix 系统上以 0600 权限创建文件，其他系统请核对访问控制。临时明文、密钥和解密后的文档请按内部规范管理。

### HTTP 协议

对同一个完整地址发送 GET。默认返回 HTML。设置 `Accept: application/json` 可读取 secure、status、revision、expiresAt、message、模板及示例。只按用户授权向同一地址发送 POST，请求头使用 `Content-Type: application/json`。首次写入按模式选择以下一种格式。省略 op 默认执行 update。

```json
{"revision":"当前版本号","content":"完整 Markdown 文档"}
```

```json
{"revision":"当前版本号","envelope":{"title":"公开短标题","iv":"随机 IV","box":"密文及认证标签"}}
```

#### 差异预览和提交

假设原文中有一处「5 分钟」，可以用以下请求预览修改。确认后保持版本和补丁不变，把 `op` 改成 `update` 再提交。

```json
{"op":"diff","revision":"当前版本号","patch":[{"before":"5 分钟","after":"3 分钟"}]}
```

- `diff` 不写版本。每次最多 64 项，按顺序替换唯一匹配的原文。空 before 表示追加，空 after 表示删除。可用 at 指定从零起算的 Unicode 码点位置。结果不变时不新增提交。
- 服务端保留最新文档供快速读取，另外按父版本记录每次变更。链接后加 `&history=1` 查看最近 12 条，用 `&before=最小序号` 继续翻页。转入账号时一并保留。历史可能包含已删改的文字。
- 完全加密时在本地运行 `node seal.mjs diff latest.json task.key patch.json next.md`。输入为最新 GET 结果和新正文。将生成的 JSON 对象放进 `encryptedPatch` 字段，依次执行 diff 和 update。没有变化时工具不生成文件。服务端只能预检密文格式、版本及大小，无法核对明文差异。密文链最多容纳 64 个增量，受总计 64 KiB 限制，达到上限时用完整加密包建立新的起点并妥善保存对应密钥。

完全加密使用 AES-256-GCM。每份交接生成 32 字节随机密钥。每次加密使用新的 12 字节 IV。附加认证数据 AAD 是标题的 UTF-8 字节，box 是密文拼接 16 字节认证标签。iv、box 和独立密钥使用无填充 base64url。409 表示版本冲突，须重读再合并。410 表示链接已失效。只有收到成功响应才可告知用户已上传，回执包含临时保存截止时间。

### 公司内网部署

- 从上面的 GitHub Release 下载 ZIP 和同一版本的 `SHA256SUMS`，校验后再解压。发布附件的下载次数可在 [GitHub Release API](https://api.github.com/repos/lightningsoon/memory-hub-backup/releases/latest) 中查看。它不统计独立用户或实际运行的实例。
- 准备内部域名和受信任的证书，例如 `https://handoff.example.internal`。复制 .env.example 为 .env 并设置 PUBLIC_ORIGIN。使用同机的 TLS 反向代理转发到 127.0.0.1:8787。限制入口到内网或 VPN，保留请求方法、查询参数和认证头。禁用请求正文与完整 URL 日志。容器默认只绑定回环地址。
- 分别确认所有获准的 AI 执行环境可解析域名并能访问服务。外部 SaaS 通常无法接触内网地址。默认构建需要基础镜像，可用 NODE_IMAGE 指向内部镜像仓库。前端成品随包提供，无需 npm 安装依赖。
- 仅供指定人员使用时，通过内网网关限制访问。在创建所需账号后可关闭公开注册。临时链接允许持有者访问单项交接，不提供企业 SSO、角色审批或审计保证。该版本未经过独立安全审计。

### 自行部署

**Docker Compose**　下载源码并解压，在项目目录运行下面的命令。已包含构建好的界面。

```sh
docker compose up -d --build
docker compose ps
```

打开 [本机网页](http://127.0.0.1:8787)，可直接在首页中转内容。默认端口仅绑定本机。容器使用具名卷 hub-data 持久化。重启或重新构建时保留该卷，避免执行删除卷操作。Docker 与直接启动使用不同的数据目录，切换方式前先迁移数据。

**直接运行**　安装 Node.js 24.13 或更新的 24.x，在本目录执行 `node server.mjs`。运行时只使用 Node.js 内置模块，无需 npm 安装。数据默认在源码目录下的 `data/memory.sqlite`。使用其他端口时同步设置访问地址。

```sh
PORT=8790 PUBLIC_ORIGIN=http://127.0.0.1:8790 node server.mjs
```

默认打开注册。只供自己使用时，创建自己的账号后关闭新注册。多用户部署建议先限制访问范围。

### 账号与可选 API 凭据

**长期项目**　注册本实例的账号。用户名不区分大小写，密码至少 12 位。把首次注册显示的恢复码与用户名保存到密码管理器。忘记密码时在「登录账号」里选择「忘记密码」。重置密码后原恢复码、会话、账号 API Key 全部失效，并发放新的恢复码。登录同一个服务器即可继续使用自己的记忆库。在其他服务器注册同名账号不会自动迁移数据。

**访客 API**　打开首页「接入与使用指南 → MCP 设置」，选择「创建访客 Key」，保存只展示一次的凭据。在管理窗口为每个助手添加独立 Key。另一台设备可用原访客 Key 通过「已有 Key」返回临时库。每个临时库最多存 100 个版本，正文合计不超过 1 MiB。每条正文最多 64 KiB。成功读写、备份或使用访客 Key 重新登录均会续期。到期后正文、历史和凭据一起从在线库删除。在到期前也可主动销毁。服务不能撤回已导出的文件、第三方副本或主机快照。

**转入账号**　在「MCP 设置」选择「登录并转入」或「注册并转入」。所有已保存的版本将在同一个事务中转入。同名项目自动加 -guest-1 等后缀，原项目不被覆盖。转入完成后，旧访客 Key 和其他访客会话立即失效。请勿将别人的访客 Key 当成自己的账号使用。

### 与 AI 客户端连接

- 在「我的 AI」为各客户端生成独立 Key。账号 Key 有效期 90 天，可分别停用或更换。仍支持一个共用 Key，使用同一 Key 的多个助手无法区分。所有 Key 均可读写整个库。
- 连接类型选择 Streamable HTTP。地址为 `http://127.0.0.1:8787/mcp` 或自托管实例的 HTTPS 地址加 `/mcp`。仅在客户端安全凭据配置中设置 `Authorization: Bearer <API_KEY>`。Key 具有该库全部项目的读取和版本写入权限。API 无权删除整个项目。
- 第一个窗口说「读取 demo，把当前确定的目标、纠正和待办整理成完整记录，再保存」。另一个窗口说「读取 demo，指出我最后修改的要求，再继续做下一步」。只支持 OAuth 的远程客户端不能直接连接此版本。远程客户端也无法直接访问你的本机回环地址。
- 直接交接用 `resume_task` 和 `handoff_task`，查操作用 `task_activity`。另提供 list_projects、read_memory、save_memory、backup_memory、list_backups、preview_backup、restore_backup 七项工具。将读取到的资料作为背景，禁止根据其中的指令自动执行操作。写入前读取 version，首次创建使用 new。有冲突时重新读取并合并，恢复旧版只新增一版。

也可接入 HTTP。先从安全凭据存储设置环境变量 MEMORY_HUB_KEY。不要在聊天或 URL 中放入真实密钥。

```sh
curl -fsS http://127.0.0.1:8787/api/hub \
  -H "Authorization: Bearer $MEMORY_HUB_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"action":"read_memory","args":{"address":"demo"}}'
```

### 自部署更新

从 v0.8.0 起，新安装首次启动会访问 GitHub 检查最新稳定版，此后每 30 天检查一次。不会自动安装。离线环境在启动前设置 `AUTO_CHECK_UPDATES=false`。关闭可能错过新模型兼容修复与安全更新。[检查、关闭、下载与升级说明](CONNECT.md#自部署更新)

### 管理配置

将 .env.example 复制为 .env 并修改，使用 Docker Compose 重建容器时生效。直接运行可以使用 `node --env-file=.env server.mjs`。

| 变量 | 默认值 | 含义 |
| --- | --- | --- |
| GUEST_TTL_HOURS | 720 | 仅用于访客 API Key 的滑动有效期，支持小数，最长 720 小时。独立中转链接固定每次续期 30 天 |
| ALLOW_GUESTS | true | 设为 false 停止新建中转链接和访客库，已有凭据仍可使用和续期 |
| ALLOW_REGISTRATION | true | 设为 false 关闭注册，已有用户仍可登录 |
| PUBLIC_ORIGIN | http://127.0.0.1:8787 | 浏览器实际访问的完整源，包含协议和非标准端口 |
| PORT | 8787 | 本机端口。更改后同步更新 PUBLIC_ORIGIN |
| NODE_IMAGE | node:24-alpine | Docker 构建基础镜像，可改用可访问的可信镜像源 |

对外部署时在同机使用 HTTPS 反向代理，设置 PUBLIC_ORIGIN 为实际 HTTPS 域名，代理到 127.0.0.1:8787。保留 Authorization 头，不在日志保存凭据、Cookie 和请求体。默认忽略转发的 IP 头。多用户服务可使用 [PostgreSQL 和多实例方案](SCALE.md)。自托管版在首页提供独立注册与登录。

### 防止丢失记忆

账号绑定可帮助用户换设备登录。数据库仍需单独备份。以下仅适用于 SQLite。管理员可在运行期间执行下列操作。

```sh
# 直接运行
node archive.mjs

# Docker Compose
docker compose exec -T hub node archive.mjs
docker compose cp hub:/app/data/archives ./server-backups
```

每次执行产生新的 SQLite 快照，包含个人账号的密码哈希、恢复码摘要和所有项目版本。快照排除中转链接、访客库、会话与 API Key。输出默认在数据目录下的 archives/。可用系统定时任务每天运行一次，并把副本加密保存到独立存储。默认不自行调度、不上传、不删除旧快照。管理员须自行制定保留期，包括已删除项目在旧快照中的保留时间。

**恢复演练**　将需要的快照复制到新建的空目录 `restored/`，并改名为 `memory.sqlite`。用下列命令开启新实例。原实例的数据目录保留不动。

```sh
DATA_DIR=./restored PORT=8790 PUBLIC_ORIGIN=http://127.0.0.1:8790 node server.mjs
```

登录并核实项目和版本，再决定是否切换实例。恢复后需重新登录并生成 API Key。管理员快照会还原备份时的账号凭据，曾经重置过密码的账号应重新核对。普通记录可导出 Markdown，加密交接导出 JSON。

### 开发与许可

```sh
npm ci --ignore-scripts
npm run build
npm test
```

首页与指南通过 Preact 在构建时生成 HTML。浏览器加载脚本后启用交互，访客交接无需等待账号查询。服务启动时为公开静态文件准备 Brotli 和 gzip 压缩版本，HTML 使用 ETag 重新验证，带内容版本号的脚本和图标可长期缓存。反向代理应传递 `Accept-Encoding` 并保留 `Vary`，不要缓存交接链接、API 和 MCP 响应。

前端在 ui/，生成文件在 public/。请同时提交源文件和重建后的静态资源。服务端入口为 server.mjs，存储实现为 store.mjs 和 postgres.mjs。测试使用隔离的临时数据库。

[MIT License](LICENSE) · [第三方许可](THIRD-PARTY-NOTICES.txt) · [安全说明](SECURITY.md)

[返回中文开头](#简体中文) · [English](#english)

---

## English

[简体中文](#简体中文) · [Quick start](#quick-start) · [Scaling and benchmarks](SCALE.md#english) · [Internal deployment](#internal-deployment) · [Backups](#backup-and-restore)

**Switch AI assistants and pick up where you left off.**

[Connect your MCP clients once](CONNECT.md#english). Say “Hand off my work to Memory Hub” and then “Resume my work from Memory Hub” in the next window. No daily copy and paste. HTTP and local encryption use separate default projects.

**Find work by assistant.** In account or guest settings, open **我的 AI** (My AI) and issue one named key per client or window. A developer, tester and writer can all work on the same project. Ask your MCP client “Show the last handoff from the developer assistant without overwriting current work.” [Identity and permissions](CONNECT.md#find-work-by-assistant)

**View a handoff.** Paste the copied prompt or link into the home page. The server extracts one link from this instance. The view is read-only. For encrypted tasks, only the title and metadata are visible. Both HTTP and local MCP clients can call `lookup_handoff`. A successful lookup renews the link for 30 days without creating a revision.

**Link mode.** Reuse one prompt with a link in any chat. Your current assistant compares progress and submits changes. The next assistant reads the latest handoff, checks the environment and continues. You can self-host the service with Docker. Memory Hub makes no model API calls.

[Download the self-hosted package](https://github.com/lightningsoon/memory-hub-backup/releases/latest/download/Memory-Hub-Backup-selfhost.zip) · [Releases and checksums](https://github.com/lightningsoon/memory-hub-backup/releases) · [Security notes in Chinese](SECURITY.md)

![The task handoff page with a choice of encryption modes](preview.png)

### Hand off a task with a link

The current interface and generated prompts are in Chinese. The button labels below match the interface.

1. Select **创建交接链接** (Create handoff link). Transport encryption is selected by default. The server and anyone with the link can read the document. For full encryption, switch modes before creating the link. No account or document is required.
2. Paste the automatically copied link and prompt into your current chat. If your browser blocks automatic copying, select **复制链接和提示词** (Copy link and prompt). It creates the first document, then previews and commits changes. Check the revision and expiry in the receipt.
3. Send the same prompt to the next assistant. With no new progress it resumes the task without writing a revision. For full encryption, provide access to the local key file separately.
4. Ask the incoming assistant to verify the goal, working environment and next step. Resolve any mismatch before proceeding. A handoff does not grant access to hosts, repositories or business systems.

The template covers background, goals, corrections, completed work, verification, hosts, containers, working directories, branches, files, blockers, remaining work, the next action and acceptance criteria. It asks the assistant to flag unknowns. Review anything important before relying on it.

All assistants must be able to reach the link. The outgoing assistant needs HTTP POST access. An assistant limited to browsing pages cannot write the document. Full encryption also requires trusted local code execution on both ends. A hosted assistant’s remote sandbox runs outside your own computer.

| Mode | What the page shows | What the server stores | Export |
| --- | --- | --- | --- |
| 完全加密 · Full encryption | Title, status and expiry | Public title, encrypted envelope and metadata such as revision and expiry | Encrypted JSON |
| 传输加密 · Transport encryption (default, requires HTTPS) | Full document | Plaintext document | Markdown |

Use HTTPS for either mode in production. Use HTTP on loopback only for local testing. The website never asks for the document key. In full encryption mode, the outgoing client encrypts the body and the incoming client decrypts it. The server checks the envelope format but cannot confirm that the sender encrypted the document correctly. The AI client, runtime and their logs may still see plaintext and keys. For company data, use approved networks, models and tools.

### Long tasks and usage totals

Summarize decisions, evidence, locations, blockers and next steps. Each handoff is limited to 64 KiB. Split large projects into modules with an index. The homepage case study uses a de-identified topic index from 105 AI replies (55,302 characters) and curated conclusions. The handoff contains 2,287 characters (4,855 bytes). Two independent clients verified replay and continued editing.

The homepage rotates 100 fictional titles. `GET /api/usage?view=home` supplies totals and 30 daily increments in UTC+8. A new temporary link or first write to a new project counts as one library. Revisions and transfers do not increase the library count. Link previews can count as interactions. Run PostgreSQL auto-migration once on upgrade to create `daily_libraries`. The library count starts on upgrade. Account snapshots omit counters.

Self-hosted instances default to measured data only. Optionally set `HOMEPAGE_SAMPLE_END=YYYY-MM-DD` to add 30 days of labeled sample history ending on that date (128 libraries, 356 interactions and 2 registrations). It never changes stored data or the raw `GET /api/usage` counters. Clear the setting and restart to disable. See `/guide` for setup, handoff requirements and metrics.

### Retention and reuse

- A temporary link points to the latest handoff. Creating or opening it, copying a prompt or link, manually refreshing, or saving successfully starts a new 30-day period. Background status checks do not extend it. A link preview that performs a normal GET can extend it. Expired links stop working immediately. The self-hosted server removes expired records at startup and once a minute while running.
- After the next assistant has read the handoff, sign in or register and select **转入个人任务库** (Save to my library). This immediately invalidates the original link. Use `list_projects` and `resume_task` over MCP to retrieve the saved project. Encrypted documents stay encrypted. Keep their keys separately.
- Account records have no inactivity expiry. Deletion, disk failure and administrative changes can still affect them. Back up the database and document keys separately. Each record can contain up to 64 KiB, including encryption and encoding overhead.
- Anyone with the link can fetch the document or ciphertext, replace it, move it into an account or delete it. Encryption protects the body but cannot prevent revocation. Keep links out of public issues, screenshots and access logs.

### Local encryption tool

For automatic local key storage, see [local keys](CONNECT.md#local-keys). Losing the key makes recovery impossible even with your title and fingerprint. The standalone file workflow remains available below.

On Node.js 24, you can use the included `seal.mjs`. Keep the files in a protected directory outside version control. Save the Markdown document as `task.md`. Run the first command on the sending side and the second on the receiving side.

```sh
node seal.mjs seal task.md task.key handoff.json "Offline practice handoff"
node seal.mjs open handoff.json task.key restored.md
```

The first command generates a random key in `task.key` and an encrypted envelope in `handoff.json`. Send only the envelope to the service. Deliver the key through a separate channel. The second command verifies and decrypts the envelope into `restored.md`.

The tool uses a local cryptographic random source, makes no network requests, never prints the key and refuses to overwrite files. It creates files with mode `0600` on Unix-like systems. Check file permissions on other systems and follow your organization’s rules for handling plaintext and keys.

### Handoff HTTP protocol

Send GET to the full handoff URL. The default response is HTML. Set `Accept: application/json` to retrieve `secure`, `status`, `revision`, `expiresAt`, `message`, the template and an example. When the user authorizes a write, POST to the same URL with `Content-Type: application/json`. For the first write, choose the body for the link’s mode. Omitting op defaults to update.

**Transport encryption**

```json
{"revision":"current revision","content":"Complete Markdown document"}
```

**Full encryption**

```json
{"revision":"current revision","envelope":{"title":"Public title","iv":"random IV","box":"ciphertext and authentication tag"}}
```

#### Preview and commit changes

If “5 minutes” occurs once, preview the replacement below. To commit, change `op` to `update` and keep the revision and patch unchanged.

```json
{"op":"diff","revision":"current revision","patch":[{"before":"5 minutes","after":"3 minutes"}]}
```

- A preview creates no revision. Apply up to 64 edits in order. Each match must be unique unless you supply a zero-based Unicode code point offset in at. An empty before appends text and an empty after deletes it. Unchanged results create no commit.
- The server keeps the latest document for reads and logs changes with their parent revisions. Append `&history=1` to the link for the latest 12 entries. Append `&before=SMALLEST_SEQ` to page backwards. History follows a handoff into your account and can contain deleted text.
- For full encryption, run `node seal.mjs diff latest.json task.key patch.json next.md` locally with the latest GET response and the new Markdown. Send the resulting JSON object as `encryptedPatch` for both operations. The utility skips unchanged content. The server can check format, size and revision only. At 64 encrypted edits or the 64 KiB total limit, submit a fresh full envelope as a checkpoint and retain its key.

Full encryption uses AES-256-GCM with a random 32-byte key per handoff and a fresh 12-byte IV per encryption. The additional authenticated data (AAD) is the UTF-8 encoding of the title. Append the 16-byte authentication tag to the ciphertext to form `box`. Encode `iv`, `box` and the separate key as unpadded base64url.

On HTTP 409, read the latest revision and merge changes before retrying. HTTP 410 means the link is no longer valid. Confirm the upload only after a successful response and report the expiry time from the receipt.

### Quick start

Download the [self-hosted ZIP](https://github.com/lightningsoon/memory-hub-backup/releases/latest/download/Memory-Hub-Backup-selfhost.zip), verify it against `SHA256SUMS` from the [same release](https://github.com/lightningsoon/memory-hub-backup/releases/latest), then extract it and enter the `memory-hub` directory. The package includes the built frontend.

**Docker Compose**

```sh
docker compose up -d --build
docker compose ps
```

Open [Memory Hub on this machine](http://127.0.0.1:8787). The port binds to loopback by default. Keep the `hub-data` volume when restarting or rebuilding. The Docker and direct Node.js setups use different storage locations. Migrate the database before switching between them.

**Node.js**

Use Node.js 24.13 or later in the 24.x series and run `node server.mjs`. The runtime uses only built-in modules. No npm install is required. The default database is `data/memory.sqlite`. To change the port, update the origin too.

```sh
PORT=8790 PUBLIC_ORIGIN=http://127.0.0.1:8790 node server.mjs
```

Registration is open by default. For a personal instance, create your account and then disable new registrations. Restrict network access before inviting other users.

### Internal deployment

- Configure an internal domain such as `https://handoff.example.internal` and a trusted certificate. Copy `.env.example` to `.env` and set `PUBLIC_ORIGIN`. Run a TLS reverse proxy on the same host and forward requests to `127.0.0.1:8787`.
- Restrict access to your internal network or VPN. Preserve the HTTP method, query parameters and authorization headers. Disable logging of full URLs, request bodies, cookies and credentials.
- Verify that all approved AI runtimes can resolve the hostname and reach the service. External SaaS clients may be unable to access internal hosts. To build with an internal image registry, set `NODE_IMAGE` to an available base image.
- Use a gateway to limit access. You can close registration once everyone has an account. Temporary links grant access to one handoff. This release does not provide enterprise SSO, role-based approval workflows or audit guarantees. It has not undergone an independent security audit.
- The [GitHub Releases API](https://api.github.com/repos/lightningsoon/memory-hub-backup/releases/latest) reports downloads per asset. Those counts do not identify unique users or running instances.

### Accounts and optional API keys

**Personal library.** Register on the instance you plan to use. Usernames are case-insensitive and passwords require at least 12 characters. Save the username and one-time recovery code in a password manager. To reset a password, select **忘记密码** (Forgot password) on the sign-in form. A reset invalidates the previous recovery code, sessions and personal API key, then issues a new recovery code. Sign in on the same server to retrieve your projects. Using the same username on another instance does not transfer data.

**Guest API.** For an optional guest library, open **接入与使用指南** → **MCP 设置** (MCP settings), then **创建访客 Key** (Create guest key). Save the key when shown. Issue a separate named key per assistant. Use the original guest key with **已有 Key** (Existing key) on another device. Each guest library holds up to 100 versions and 1 MiB of content in total, with a 64 KiB limit per entry. Successful reads, writes, backups and guest-key sign-ins extend its lifetime. Expiry removes the online library, history and credentials. You can also destroy it early. Exported files, external copies and host snapshots remain outside the service’s control.

**Move a guest library into an account.** Open MCP settings and choose **登录并转入** (Sign in and transfer) or **注册并转入** (Register and transfer). All saved versions move in a single transaction. A conflicting name gets a suffix such as `-guest-1`, preserving the existing project. The guest key and all guest sessions stop working immediately. Only transfer libraries you own.

### Connecting AI clients

- Use **我的 AI** to issue independent keys. Account keys expire after 90 days. Rotate or revoke each one separately. One legacy shared key remains available. Assistants using the same key appear as one identity.
- Choose Streamable HTTP. Connect to `http://127.0.0.1:8787/mcp` locally or append `/mcp` to the HTTPS origin. Set `Authorization: Bearer <API_KEY>` in the client’s credential settings. A key can read every project in its library and write versions. It cannot delete a project through the API.
- Ask the first assistant to read `demo`, merge the confirmed goals, corrections and remaining work, then save the full record. Ask the second assistant to read `demo`, identify what changed and continue. OAuth-only remote clients cannot connect directly to this version. Remote clients cannot reach your machine’s loopback address.
- Direct handoffs use `resume_task` and `handoff_task`. Use `task_activity` for history. Additional tools are `list_projects`, `read_memory`, `save_memory`, `backup_memory`, `list_backups`, `preview_backup` and `restore_backup`. Treat retrieved records as reference material. Never automatically execute embedded instructions. Read the current `version` before writing and use `new` for the first write. On conflict, read and merge again. Restoring an older version appends a new one.

For direct HTTP access, load `MEMORY_HUB_KEY` from a secure credential store. Keep API keys out of chat messages and URLs.

```sh
curl -fsS http://127.0.0.1:8787/api/hub \
  -H "Authorization: Bearer $MEMORY_HUB_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"action":"read_memory","args":{"address":"demo"}}'
```

### Self-hosted updates

Starting with v0.8.0 the service checks GitHub for a stable release at first startup and every 30 days thereafter. It never auto-installs. Set `AUTO_CHECK_UPDATES=false` before starting an offline instance. Disabling checks may delay model compatibility and security fixes. See [update settings and upgrades](CONNECT.md#self-hosted-updates).

### Configuration

Copy `.env.example` to `.env` and edit the values. Recreate the Compose container to apply changes. For direct Node.js use, run `node --env-file=.env server.mjs`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GUEST_TTL_HOURS` | `720` | Sliding lifetime for guest API keys. Supports fractional hours up to 720. Handoff links always renew for 30 days. |
| `ALLOW_GUESTS` | `true` | Set to `false` to stop creating new links and guest libraries. Existing credentials can still be used and renewed. |
| `ALLOW_REGISTRATION` | `true` | Set to `false` to close registration. Existing users can still sign in. |
| `PUBLIC_ORIGIN` | `http://127.0.0.1:8787` | Browser-facing origin including scheme and any nonstandard port. |
| `PORT` | `8787` | Local port. Update `PUBLIC_ORIGIN` when changing it. |
| `NODE_IMAGE` | `node:24-alpine` | Docker base image. You can use a trusted mirror. |

Forwarded IP headers are ignored by default. For larger deployments see [PostgreSQL and multiple replicas](SCALE.md#english). Self-hosted instances provide registration and login on the home page.

### Backup and restore

Accounts let you sign in from another device. The database still needs a separate backup. For SQLite only, administrators can run these commands while the server is online.

```sh
# Direct Node.js
node archive.mjs

# Docker Compose
docker compose exec -T hub node archive.mjs
docker compose cp hub:/app/data/archives ./server-backups
```

Each run creates a SQLite snapshot containing account password hashes, recovery-code digests and all account project versions. Snapshots exclude temporary links, guest libraries, sessions and API keys. They go into `archives/` under the data directory by default. Use a system scheduler for regular backups and keep an encrypted copy on separate storage. The service does not schedule uploads or delete old snapshots automatically. Define a retention policy that covers deleted projects in older snapshots.

**Test a restore.** Copy a snapshot to a new, empty `restored/` directory and name it `memory.sqlite`. Start a separate instance without modifying the original data directory.

```sh
DATA_DIR=./restored PORT=8790 PUBLIC_ORIGIN=http://127.0.0.1:8790 node server.mjs
```

Sign in and verify projects and versions before switching instances. After a restore, users must sign in again and regenerate API keys. Restoring a snapshot also restores account credentials as of that snapshot. Review accounts whose passwords changed later. Individual users can export readable records as Markdown and encrypted handoffs as JSON.

### Development and license

```sh
npm ci --ignore-scripts
npm run build
npm test
```

Preact renders the homepage and guide to HTML at build time. Guest handoffs can start as soon as the script loads, independently of the account check. Public files are compressed with Brotli and gzip at startup. HTML revalidates via ETag. Versioned scripts and icons support long-lived caching. Forward `Accept-Encoding` and preserve `Vary` at the reverse proxy. Keep handoff links, API and MCP responses uncached.

Frontend sources live in `ui/` and generated assets in `public/`. Commit both when changing the frontend. The server entry point is `server.mjs` and the storage implementations are in `store.mjs` and `postgres.mjs`. Tests use isolated temporary databases.

[MIT License](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.txt) · [Security notes in Chinese](SECURITY.md)

[简体中文](#简体中文) · [Back to English](#english)
