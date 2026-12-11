# Dream Worker (`dream-worker`) 部署指南

本文档说明 `dream-worker`（后台批处理 Fastify 服务）的运行架构、环境变量配置、腾讯云 SCF Web Function 部署与本地验证方式。

---

## 1. 服务接口与运行契约

- **入口文件**: `dist/index.js`（由 `tsup` + `javascript-obfuscator` 生成的 CJS 混淆单文件）。
- **SCF 启动方式**: 通过 `scf_bootstrap` 直接执行 `/var/lang/node20/bin/node dist/index.js`（监听 `0.0.0.0:9000`，不使用 `@google-cloud/functions-framework`）。
- **暴露路由**:
  - `GET /health` — 健康检查（返回 `{ service: "dream-worker", status: "UP", timestamp }`）
  - `POST /internal/jobs/:jobKey` — 周期任务回调入口（鉴权请求头 `x-task-relay-token`，由 `TASK_RELAY_INBOUND_SECRET` 常量时间校验）
- **周期任务触发方式**:
  - TaskRelay V2 已移除 Worker 启动期的 `saveQueue` / `saveCron` 同步；周期任务改由 `@topeetop/cron-scheduler-server` 挂载 `deploy/cron-scheduler/cron-jobs.json` 后按 cron 生成并投递。
  - 本服务只负责接收回调、执行批处理，并在异步任务结束后调用 `completeTask(taskId, 'SUCCESS' | 'EXHAUSTED', result)`。
  - 运维配置（占位符替换、`tenants.json`、`queues.json`）见 [deploy/cron-scheduler/README.md](../cron-scheduler/README.md)。
- **网络拓扑说明**:
  - `dream-worker` **不挂载**在 `https://dream.engtop.top`（EdgeOne）域名下。
  - 它使用自身独立的 **腾讯云 SCF Web Function 公网 URL**（配置于 `WORKER_PUBLIC_BASE_URL`），专供 TaskRelay 发起加密回调。
  - `dream-worker` **无任何 S3 / COS 对象存储依赖**。

---

## 2. 生产环境变量清单 (SCF Web Function)

`dream-worker` 启动时直接校验 `process.env`（不读取本地 `.env` 文件）。在 `NODE_ENV=production` 下，`TASK_RELAY_ENDPOINT`、`TASK_RELAY_TOKEN`（或 `*_CIPHER`）、`WORKER_PUBLIC_BASE_URL` 均为强制必填项，用于异步任务回执与入站验签。周期任务由 `cron-scheduler-server` 挂载 `deploy/cron-scheduler/cron-jobs.json` 触发，Worker 启动时不再同步调度计划。

| 变量名 | 生产推荐值 / 示例 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | 控制运行模式：`development` 时开启 Fastify 请求日志；`production` 时执行入口 fail-fast 校验（TaskRelay 配置缺失或密钥解密失败即退出） |
| `PORT` / `HOST` | `9000` / `0.0.0.0` | 已由 `scf_bootstrap` 固定注入 |
| `SECRET_MASTER_KEY` | `your-master-key` | **必填**，用于解密 `*_CIPHER` 变量 |
| `DB_URL_CIPHER` | `encrypted-pg-url` | **必填**，Lighthouse PostgreSQL 连接串密文 |
| `DB_USE_SSL` | `true` | **必填**（代码同时兼容 `DB_SSL` / `DB_USE_SSL`），映射为 `{ rejectUnauthorized: false }` |
| `DB_POOL_MAX` | `10` | 数据库连接池上限 |
| `TASK_RELAY_ENDPOINT` | `https://task-relay.topee.top` | **必填**，TaskRelay 调度中心地址 |
| `TASK_RELAY_TOKEN_CIPHER` | `encrypted-token` | **必填**，TaskRelay PSK 令牌密文 |
| `TASK_RELAY_INBOUND_SECRET_CIPHER` | `encrypted-inbound-secret` | 入站回调验签密钥（未填时回退 `TASK_RELAY_TOKEN`，即租户 psk）。租户 `callback_token: true` 时必须留空或对齐为 psk；使用独立 `callback_token` 时必须设置为同一明文值。仅在租户未开启 `callback_token` 时才需要 `cron-jobs.json` 显式声明该头 |
| `WORKER_PUBLIC_BASE_URL` | `https://xxxx.scf.ap-guangzhou.tencentcs.com` | **必填**，当前 SCF Web Function 的独立函数 URL；运维需将 `deploy/cron-scheduler/cron-jobs.json` 中的整个子串 `https://<WORKER_PUBLIC_BASE_URL>` 整体替换为该变量的完整 URL（含协议） |
| `DELIVERY_ENDPOINT` | `https://delivery.topee.top` | delivery-server 地址（缺失时跳过邮件发送） |
| `DELIVERY_PSK` | `encrypted-psk` | delivery-server 访问令牌 |

---

## 3. Cloud Build 发布（先发布 `@topeetop/dream-core`）

`dream-worker` 在独立打包阶段使用 `npm install --omit=dev --no-workspaces` 从 Google Artifact Registry 拉取 `@topeetop/dream-core`。修改 `dream-core` 后必须先发布：

```bash
# 1. 发布共享核心库
gcloud builds submit --config deploy/dream-core/cloudbuild.yaml .

# 2. 构建并部署 dream-worker 到腾讯云 SCF
gcloud builds submit --config deploy/dream-worker/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="your-scf-deploy-bucket",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="AKIDxxxxxxxx",\
_SCF_FUNCTION_NAME="dream-worker-prod",\
_SCF_REGION="ap-guangzhou",\
_SECRET_VERSION="projects/YOUR_PROJECT_NUMBER/secrets/TENCENT_COS_SECRET_KEY/versions/latest"
```

> **版本预检（刻意失败）**：流水线新增 `Preflight-Core-Version` 步骤，在打包前确认本地 `dream-core/package.json` 的精确版本已存在于 GAR。缺失时每 15s 重试、最多 8 次（约 2 分钟）；仍未发布则直接红构建，并提示先执行上面的第 1 步。打包完成后还会断言 `node_modules` 中实际安装的 core 版本与预期一致，防止依赖区间被旧版本满足而静默降级。等待窗口可通过 substitutions `_CORE_VERSION_CHECK_MAX_SLEEPS`、`_CORE_VERSION_CHECK_INTERVAL_SECONDS` 调整。

### 腾讯云 SCF Web Function 关键配置

- **运行环境**: Custom Runtime / Node.js 20（使用 zip 根目录 `scf_bootstrap` 启动）
- **监听端口**: `9000`
- **执行超时**: 建议 `180s - 300s`（保障批处理结课、周结单跑批及异步回执完成）
- **内存**: 建议 `512MB - 1024MB`
- **函数 URL**: 开启 **Web 函数公网访问 URL**，并将其填入环境变量 `WORKER_PUBLIC_BASE_URL`；建议仅允许 HTTPS 访问并在应用层通过 `TASK_RELAY_INBOUND_SECRET` 验签拦截未授权请求。

---

## 4. 本地 SCF 打包与 Docker 验证

### 本地 SCF 压缩包模拟

```bash
./deploy/dream-worker/preview-scf.sh
# 产物输出至 tmp/dream-worker-scf-preview.zip
```

### Docker 镜像本地验证（Zero-Install）

```bash
# 1. 组装产物并构建镜像
./deploy/dream-worker/preview-scf.sh
cp deploy/dream-worker/Dockerfile deploy/dream-worker/.dockerignore tmp/scf_deploy_worker/
docker build -t dream-worker:local tmp/scf_deploy_worker

# 2. 启动容器（通过 --env-file 传入环境变量；注意非严格测试时可设 NODE_ENV=development）
docker run --rm -p 8072:8072 \
  --env-file dream-worker/.env.dev-docker \
  -e NODE_ENV=development \
  dream-worker:local

# 3. 验证健康检查
curl http://127.0.0.1:8072/health
```

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*
