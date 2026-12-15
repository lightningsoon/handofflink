# 多实例部署与压测 · Scaling and benchmarks

[简体中文](#简体中文) · [English](#english) · [README](README.md)

## 简体中文

目标为 100 万注册用户、1 万并发连接。以下是单机实验结果，生产容量取决于任务大小、活跃率、登录峰值、热点和延迟目标。

### 部署

1. 在新目录解压发行包。复制 `.env.example` 为 `.env`，限制文件权限。用 `openssl rand -hex 32` 生成随机密码，写入 `PG_PASSWORD`。设置 `PUBLIC_ORIGIN` 为实际 HTTPS 源，例如 `https://handoff.example.internal`。
2. 执行以下命令。首次启动会建表。该配置使用独立的 PostgreSQL 卷，不会自动迁移 SQLite 的账号和数据。

```sh
docker compose -f compose.postgres.yaml up -d --build
docker compose -f compose.postgres.yaml ps
curl -fsS http://127.0.0.1:18880/healthz
```

3. 参照 [Nginx 示例](nginx.example.conf) 在同机部署 HTTPS 网关，配置证书、域名、连接上限和文件描述符。4 个 API 副本仅监听主机回环端口 18880 至 18883。禁止绕过网关，覆盖 X-Real-IP，并把 `TRUSTED_PROXY_IP` 设为应用实际看到的、只属于该网关的源地址。留空会忽略转发头，来自同一代理的用户将共享每进程每分钟 600 次请求的限额。先验证真实客户端地址、限流和日志脱敏。网关示例未参加下面的压测。
4. API 实例通过 PostgreSQL 共享账号、会话、撤销状态、登录计数和版本。另接数据库可在安装运行依赖后向 Node 进程传入 `DATABASE_URL`。部署时独立设置受限数据库账号、网络加密和密钥管理。每副本 `PG_POOL_SIZE=12`，合计最多 48 个应用连接。为维护、迁移和监控预留连接。Compose 设置 `DB_QUEUE_LIMIT=3072`，超过等待阈值时返回 503。直接运行默认 512。用户端应退避，写入结果不明时先读取版本。
5. 每进程默认允许 `AUTH_SLOTS=2` 个并行密码计算，每个约需 128 MiB 加上运行时开销。密码计算与数据库事务分离。按峰值单独评估注册、登录和密码重置，网关增加跨实例的限流和防滥用策略。

### 本机实测

16 GiB 主机，PostgreSQL 16 容器限 3 个 CPU、1700 MiB 内存，4 个 Node.js 进程。100 万条模拟账号，有索引。预建 1 万个会话、1 万份约 2 KiB 的账号记录、1 万个不同的普通任务链接。预热后使用 1 万条 HTTP 长连接。每轮 1 万个请求，突发轮次在循环内连续发出。压测把单一回环 IP 的请求上限临时调高。

| 场景 | HTTP 200 | 整轮耗时 | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| 95% 读、5% 写，分散在 20 秒内 | 10,000 | 19.964 s | 12 ms | 21 ms |
| 集中读取账号任务 | 10,000 | 1.571 s | 1,472 ms | 1,491 ms |
| 集中预览 diff | 10,000 | 0.897 s | 736 ms | 752 ms |
| 集中提交 update | 10,000 | 2.703 s | 2,503 ms | 2,606 ms |

数据库核对到 10,000 条提交。较早的空账号突发实验使用 512 的队列阈值，有 7,206 次 503。放宽阈值会增加排队时间和内存消耗。以上测试未覆盖公网 TLS、万人同时登录、持续每秒万次写入、加密大文档或万人同时修改同一任务。两个客户端竞争同一版本的正确性另有自动化测试。

**复现**　在独立本机 PostgreSQL 建空库 `handoff_bench`，设置 `BENCH_DATABASE_URL` 指向 `127.0.0.1` 上的该库。为压测进程预留至少 65,536 个文件描述符。在源码目录执行 `npm ci --ignore-scripts` 和 `node bench/scale.mjs`。脚本保留模拟账号，仅用可丢弃的测试库。集成测试可另设 `TEST_DATABASE_URL` 指向独立测试库并运行 `npm test`。

**生产前**　示例使用单台数据库。用实际网关和独立压测机做长时间混合负载、热点冲突及故障切换演练。监测端到端 p95/p99、429/503、排队、数据库锁、磁盘增长和连接占用。配置数据库高可用、加密备份及时间点恢复，演练恢复后撤销过期凭据。全库备份可能包含临时内容。`archive.mjs` 仅适用于 SQLite。

## English

The design target is one million registered users and 10,000 concurrent connections. Production capacity depends on document size, activity, login peaks, contention and latency targets.

### Deployment

1. Extract a release into a fresh directory. Copy `.env.example` to `.env`, restrict file access, set `PG_PASSWORD` to a random value from `openssl rand -hex 32` and set `PUBLIC_ORIGIN` to the real HTTPS origin.
2. Run the commands below. Tables are created on startup. The PostgreSQL volume starts separately from SQLite. Existing users and tasks require a separate migration.

```sh
docker compose -f compose.postgres.yaml up -d --build
docker compose -f compose.postgres.yaml ps
curl -fsS http://127.0.0.1:18880/healthz
```

3. Adapt the [Nginx example](nginx.example.conf) for a local HTTPS gateway. Configure certificates, hostname, connection and file limits. Four API replicas bind to host loopback ports 18880 through 18883. Block direct access, overwrite X-Real-IP and set `TRUSTED_PROXY_IP` to the gateway’s exclusive peer address as seen by the app. When unset, forwarded IP headers are ignored and clients behind one proxy share 600 requests per minute per process. Verify client addresses, rate limits and log redaction. The gateway example was outside the benchmark.
4. PostgreSQL shares accounts, sessions, revocations, login counters and history across replicas. For an external database, install runtime dependencies and pass `DATABASE_URL` to Node. Configure restricted credentials, transport encryption and secret management. Four pools at `PG_POOL_SIZE=12` use up to 48 connections. Leave headroom for maintenance. Compose sets `DB_QUEUE_LIMIT=3072` per replica. Direct Node defaults to 512. Excess queue pressure returns 503. Back off and check revisions before retrying an uncertain write.
5. Each process defaults to `AUTH_SLOTS=2` concurrent password operations at roughly 128 MiB each plus runtime overhead. Password hashing runs outside database transactions. Size signup, login and reset traffic separately. Add shared gateway limits and abuse controls.

### Loopback benchmark

One 16 GiB machine, PostgreSQL 16 container limited to 3 CPUs and 1700 MiB, four Node.js workers. One million indexed synthetic accounts, 10,000 prebuilt sessions, 10,000 account records of about 2 KiB and 10,000 distinct plaintext handoffs. Each phase issued 10,000 requests over warmed keep-alive connections. Burst requests were issued in a tight loop. The single loopback IP received a higher rate limit for the test.

| Phase | HTTP 200 | Elapsed | p95 | p99 |
| --- | ---: | ---: | ---: | ---: |
| 95% reads, 5% writes over 20 seconds | 10,000 | 19.964 s | 12 ms | 21 ms |
| Account read burst | 10,000 | 1.571 s | 1,472 ms | 1,491 ms |
| Diff burst | 10,000 | 0.897 s | 736 ms | 752 ms |
| Update burst | 10,000 | 2.703 s | 2,503 ms | 2,606 ms |

The database confirmed 10,000 commits. An earlier empty-account burst with a 512 queue threshold returned 7,206 HTTP 503 responses. Larger queues cost memory and latency. The test excludes public TLS, simultaneous logins, sustained 10,000 writes per second, large encrypted tasks and 10,000 writers on one task. Automated tests cover a two-client revision race separately.

**Reproduce** using a disposable empty local PostgreSQL database named `handoff_bench`. Set `BENCH_DATABASE_URL` to its connection string using host `127.0.0.1`. Allow at least 65,536 open files. Run `npm ci --ignore-scripts` followed by `node bench/scale.mjs`. Synthetic accounts remain in the database. For integration tests, point `TEST_DATABASE_URL` at a separate test database and run `npm test`.

**Before launch**, test sustained mixed loads, contention and failover with the real gateway and separate load generators. Monitor end-to-end p95/p99, 429/503 rates, queues, locks, disk growth and connections. The example uses a single database. Configure redundancy, encrypted backups and point-in-time recovery. Rehearse restoration and credential revocation. Database backups may contain temporary records. `archive.mjs` supports SQLite only.
