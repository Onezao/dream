# Dream Backend (`dream-backend`) 部署指南

本文档说明 `dream-backend`（Fastify HTTP API 服务，入口 `dist/app.js`）的环境变量契约、腾讯云 SCF Web Function 部署流程与本地容器/SCF 模拟验证方法。

---

## 1. 服务接口与运行契约

- **入口文件**: `dist/app.js`（由 `tsup` + `javascript-obfuscator` 生成的 CJS 混淆单文件）。
- **SCF 启动方式**: 通过 `scf_bootstrap` 直接执行 `/var/lang/node20/bin/node dist/app.js`（监听 `0.0.0.0:9000`，不使用 `@google-cloud/functions-framework`）。
- **路由前缀**:
  - `GET /health` — 健康检查（返回 `{ status: "ok", service: "dream-backend", timestamp }`）
  - `/api/dream/v1/*` — 教务排班、课酬、分账与文件签名接口
  - `/api/auth/v1/*` & `/api/auth/.well-known/*` — `@topeetop/auth-core` 认证与 JWKS 插件
  - `/api/notification/v1/*` — `@topeetop/sse-core` 站内通知与 SSE 插件

---

## 2. 生产环境变量清单 (SCF Web Function)

在生产环境（`NODE_ENV=production` 且未设置 `PREVIEW_MODE`）中，关键密钥**强制要求使用 `*_CIPHER` 密文**（由 `SECRET_MASTER_KEY` 解密），明文配置会被 `env.config.ts` 拒绝启动。

| 变量名 | 生产推荐值 / 示例 | 说明 |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | 启用严格密文校验与生产日志模式 |
| `PORT` / `HOST` | `9000` / `0.0.0.0` | 已由 `scf_bootstrap` 固定注入 |
| `APP_TIMEZONE` | `Asia/Shanghai` | 全局业务时区 |
| `SECRET_MASTER_KEY` | `your-master-key` | **必填**，用于解密所有 `*_CIPHER` 变量 |
| `DB_URL_CIPHER` | `encrypted-pg-url` | **必填**，Lighthouse PostgreSQL 连接串密文 |
| `DB_USE_SSL` | `true` | **必填**，公网 SSL 连接 Lighthouse PG（代码自动映射为 `{ rejectUnauthorized: false }`） |
| `DB_POOL_MAX` | `10` | SCF 单实例连接池上限（建议 `5-10`） |
| `CACHE_DRIVER` | `memory` | 初期采用内存整点分钟缓存，无需 Redis |
| `CORS_ORIGIN` | `https://dream.engtop.top` | 允许的前端来源（同域部署时亦建议锁定） |
| `MOUNT_AUTH_PLUGIN` | `true` | 挂载 `/api/auth/v1/*` 与 JWKS |
| `MOUNT_NOTIFICATION_PLUGIN` | `true` | 挂载 `/api/notification/v1/*` 与 SSE |
| `AUTH_BASE_URL` | `https://dream.engtop.top` | 认证中心对外基地址 |
| `JWT_CURRENT_VERSION` | `v2` | 当前签名密钥版本 |
| `JWT_CURRENT_PUBLIC_KEY` | `-----BEGIN PUBLIC KEY-----\n...` | 当前 JWT 公钥（支持 `\n` 转义） |
| `JWT_CURRENT_PRIVATE_KEY_CIPHER` | `encrypted-private-key` | **必填**，当前 JWT 私钥密文 |
| `JWT_PREVIOUS_VERSION` / `_PUBLIC_KEY` | `v1` / `-----BEGIN ...` | 双槽平滑轮转用上一代公钥 |
| `S3_PUB_BUCKET` | `engtop-st-1252740990` | 公共媒体存储桶（复用 `ap-beijing`） |
| `S3_PUB_REGION` | `ap-beijing` | 公共媒体桶地域 |
| `S3_PUB_ENDPOINT` | `https://cos.ap-beijing.myqcloud.com` | 公共媒体桶 COS S3 Endpoint |
| `S3_PUB_PUBLIC_DOMAIN` | `https://st.engtop.top` | 公共媒体 CDN 访问域名 |
| `S3_PUB_ACCESS_KEY_ID_CIPHER` | `encrypted-ak` | 公共桶 SecretId 密文 |
| `S3_PUB_SECRET_ACCESS_KEY_CIPHER` | `encrypted-sk` | 公共桶 SecretKey 密文 |
| `S3_PRI_BUCKET` | `dream-private-1252740990` | **必填且必须与公共桶不同**（私有凭证桶） |
| `S3_PRI_REGION` | `ap-guangzhou` | 私有桶地域 |
| `S3_PRI_ENDPOINT` | `https://cos.ap-guangzhou.myqcloud.com` | 私有桶 COS S3 Endpoint |
| `S3_PRI_ACCESS_KEY_ID_CIPHER` | `encrypted-pri-ak` | 私有桶 SecretId 密文 |
| `S3_PRI_SECRET_ACCESS_KEY_CIPHER` | `encrypted-pri-sk` | 私有桶 SecretKey 密文 |
| `SMS_PROVIDER` / `SMS_ACCESS_KEY_ID` / `SMS_ACCESS_KEY_SECRET_CIPHER` | `aliyun` / `...` | 短信验证码服务配置 |
| `DELIVERY_ENDPOINT` / `DELIVERY_PSK` | `https://delivery.topee.top` / `encrypted` | delivery-server 邮件/短信发送配置（生产必填） |
| `DELIVERY_TENANT_ID` | `dream` | delivery-server 租户标识（可选） |
| `TELEMETRY_PROVIDER` | `TENCENT` | 云原生结构化日志输出 |

---

## 3. Cloud Build 发布（先发布 `@topeetop/dream-core`）

`dream-backend` 在独立打包阶段使用 `npm install --omit=dev --no-workspaces` 从 Google Artifact Registry 拉取 `@topeetop/dream-core`。因此每次修改 `dream-core` 后必须先发布：

```bash
# 1. 发布共享核心库
gcloud builds submit --config deploy/dream-core/cloudbuild.yaml .

# 2. 构建并部署 dream-backend 到腾讯云 SCF
gcloud builds submit --config deploy/dream-backend/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="your-scf-deploy-bucket",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="AKIDxxxxxxxx",\
_SCF_FUNCTION_NAME="dream-backend-prod",\
_SCF_REGION="ap-guangzhou",\
_SECRET_VERSION="projects/YOUR_PROJECT_NUMBER/secrets/TENCENT_COS_SECRET_KEY/versions/latest"
```

> **版本预检（刻意失败）**：流水线新增 `Preflight-Core-Version` 步骤，在打包前确认本地 `dream-core/package.json` 的精确版本已存在于 GAR。缺失时每 15s 重试、最多 8 次（约 2 分钟）；仍未发布则直接红构建，并提示先执行上面的第 1 步。打包完成后还会断言 `node_modules` 中实际安装的 core 版本与预期一致，防止依赖区间被旧版本满足而静默降级。等待窗口可通过 substitutions `_CORE_VERSION_CHECK_MAX_SLEEPS`、`_CORE_VERSION_CHECK_INTERVAL_SECONDS` 调整。

### 腾讯云 SCF Web Function 关键配置

- **运行环境**: Custom Runtime / Node.js 20（使用 zip 根目录 `scf_bootstrap` 启动）
- **监听端口**: `9000`
- **执行超时**: 建议 `300s`（兼容 `/api/notification/v1` SSE 长连接，避免过早断开）
- **内存**: 建议 `512MB - 1024MB`
- **公网/回源 URL**: 开启 Function URL 供 EdgeOne 规则引擎回源（`dream.engtop.top/api/*`）

---

## 4. 本地 SCF 打包与 Docker 验证

### 本地 SCF 压缩包模拟

```bash
./deploy/dream-backend/preview-scf.sh
# 产物输出至 tmp/dream-backend-scf-preview.zip
```

### Docker 镜像本地验证（Zero-Install）

```bash
# 1. 在 tmp/scf_deploy_backend 中先通过 preview-scf.sh 组装产物，再构建镜像
./deploy/dream-backend/preview-scf.sh
cp deploy/dream-backend/Dockerfile deploy/dream-backend/.dockerignore tmp/scf_deploy_backend/
docker build -t dream-backend:local tmp/scf_deploy_backend

# 2. 启动容器（挂载本地 .env.dev-docker，启用 PREVIEW_MODE 跳过严格密文拦截）
docker run --rm -p 8070:8070 \
  -e NODE_ENV=production \
  -e PREVIEW_MODE=true \
  -e CONFIG_PATH=/mnt/config/prod.env \
  -v "$(pwd)/dream-backend/.env.dev-docker:/mnt/config/prod.env:ro" \
  dream-backend:local

# 3. 验证健康检查
curl http://127.0.0.1:8070/health
```

### Docker 生产镜像导出（上传服务器部署）

```bash
# 本机执行：构建 linux/amd64 镜像并导出为 gzip tar
./deploy/dream-backend/preview-docker.sh
# 默认产物：dream-backend-image-YYYYMMDD.tar.gz
# 可通过环境变量覆盖：IMAGE_TAG=dream-backend:v1 IMAGE_FILE=dream-backend-v1.tar.gz ./...
```

脚本行为：
1. 依次构建 `@topeetop/dream-core` 与混淆后的 `@topeetop/dream-backend`；
2. 在 `tmp/docker_backend_install` 中执行 `npm install --omit=dev --no-workspaces` 拉取生产依赖；
3. **用本地刚构建的 `dream-core` 覆盖 GAR 上的已发布版本**，确保镜像包含当前工作区代码；
4. 以 Zero-Install 方式组装 `dist/app.js + node_modules + package.json` 构建 `linux/amd64` 镜像；
5. `docker save | gzip` 导出交付文件，并清理临时目录。

服务器部署：

```bash
docker load < dream-backend-image-YYYYMMDD.tar.gz
docker run -d --name dream-backend -p 8070:8070 \
  --env-file .env.prod \
  --restart unless-stopped \
  dream-backend:latest
curl http://127.0.0.1:8070/health
```

> 生产 `.env.prod` 必须包含 `SECRET_MASTER_KEY` 与对应 `*_CIPHER` 密文；容器内监听 `0.0.0.0:8070`，可用 `-e PORT=...` 覆盖。

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*
