# Dream Worker (`dream-worker`) 部署指南

本文档说明 `dream-worker`（后台批处理、Cron 调度同步与邮件异步回调 Fastify 服务）的运行架构、环境变量配置、腾讯云 SCF Web Function 部署与本地验证方式。

---

## 1. 服务接口与运行契约

- **入口文件**: `dist/index.js`（由 `tsup` + `javascript-obfuscator` 生成的 CJS 混淆单文件）。
- **SCF 启动方式**: 通过 `scf_bootstrap` 直接执行 `/var/lang/node20/bin/node dist/index.js`（监听 `0.0.0.0:9000`，不使用 `@google-cloud/functions-framework`）。
- **暴露路由**:
  - `GET /health` — 健康检查（返回 `{ service: "dream-worker", status: "UP", timestamp }`）
  - `POST /internal/jobs/:jobKey` — TaskRelay 定时批处理回调入口（鉴权请求头校验 `TASK_RELAY_INBOUND_SECRET`）
  - `POST /internal/jobs/send-notification-email` — Notification 异步邮件队列回调入口
- **网络拓扑说明**:
  - `dream-worker` **不挂载**在 `https://dream.engtop.top`（EdgeOne）域名下。
  - 它使用自身独立的 **腾讯云 SCF Web Function 公网 URL**（配置于 `WORKER_PUBLIC_BASE_URL`），专供 TaskRelay 发起加密回调。
  - `dream-worker` **无任何 S3 / COS 对象存储依赖**。

---

## 2. 生产环境变量清单 (SCF Web Function)

`dream-worker` 启动时直接校验 `process.env`（不读取本地 `.env` 文件）。在 `NODE_ENV=production` 下，`TASK_RELAY_ENDPOINT`、`TASK_RELAY_TOKEN`（或 `*_CIPHER`）、`WORKER_PUBLIC_BASE_URL` 均为强制必填项，启动即向 TaskRelay 同步 Cron 调度计划。

| 变量名 | 生产推荐值 / 示例 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | 开启生产校验与 TaskRelay 启动同步失败阻断 |
| `PORT` / `HOST` | `9000` / `0.0.0.0` | 已由 `scf_bootstrap` 固定注入 |
| `SECRET_MASTER_KEY` | `your-master-key` | **必填**，用于解密 `*_CIPHER` 变量 |
| `DB_URL_CIPHER` | `encrypted-pg-url` | **必填**，Lighthouse PostgreSQL 连接串密文 |
| `DB_USE_SSL` | `true` | **必填**（代码同时兼容 `DB_SSL` / `DB_USE_SSL`），映射为 `{ rejectUnauthorized: false }` |
| `DB_POOL_MAX` | `10` | 数据库连接池上限 |
| `TASK_RELAY_ENDPOINT` | `https://task-relay.topee.top` | **必填**，TaskRelay 调度中心地址 |
| `TASK_RELAY_TOKEN_CIPHER` | `encrypted-token` | **必填**，TaskRelay PSK 令牌密文 |
| `TASK_RELAY_QUEUE_NAME` | `dream-cron-jobs` | TaskRelay 队列名称 |
| `TASK_RELAY_INBOUND_SECRET_CIPHER` | `encrypted-inbound-secret` | 建议独立配置入站回调验签密钥（未填时回退 `TASK_RELAY_TOKEN`） |
| `WORKER_PUBLIC_BASE_URL` | `https://xxxx.scf.ap-guangzhou.tencentcs.com` | **必填**，当前 SCF Web Function 的独立函数 URL |
| `EMAIL_API_KEY_CIPHER` | `encrypted-brevo-key` | 邮件发送（Brevo）API Key 密文 |
| `EMAIL_SENDER_EMAIL` | `noreply@topee.top` | 发件人邮箱 |
| `EMAIL_SENDER_NAME` | `Dream System` | 发件人显示名称 |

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
