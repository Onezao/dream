# Dream 部署总览 (Tencent Cloud EdgeOne + COS + SCF + Lighthouse PG)

Dream 采用 **“动静分离 + EdgeOne 边缘路由收敛 + Serverless 零安装打包 (Zero-Install)”** 生产架构，通过 **Google Cloud Build** 构建产物并自动化发布至腾讯云。

---

## 1. 服务目录与部署组件

| 组件 | 部署目标 | 构建配置 / 说明 |
| :--- | :--- | :--- |
| **`@topeetop/dream-core`** | Google Artifact Registry (NPM) | [dream-core/cloudbuild.yaml](./dream-core/cloudbuild.yaml)（后端与 Worker 的前置依赖） |
| **`dream-frontend`** | 腾讯云 COS + EdgeOne (`dream.engtop.top`) | [dream-frontend/DEPLOY-README.md](./dream-frontend/DEPLOY-README.md) |
| **`dream-backend`** | 腾讯云 SCF Web Function (`PORT=9000`) | [dream-backend/DEPLOY-README.md](./dream-backend/DEPLOY-README.md) |
| **`dream-worker`** | 腾讯云 SCF Web Function（独立函数 URL） | [dream-worker/DEPLOY-README.md](./dream-worker/DEPLOY-README.md) |
| **`cron-scheduler-server` 配置** | TaskRelay V2 服务端静态配置 | [cron-scheduler/README.md](./cron-scheduler/README.md)（`cron-jobs.json` / `tenants.json` / `queues.json`） |
| **产物晋级流水线 (`promote`)** | 跨账号同步测试归档 zip 至客户正式环境（不重编） | [promote/README.md](./promote/README.md)（`cloudbuild-promote-scf.yaml` / `cloudbuild-promote-frontend.yaml`） |
| **临时正式环境与备案迁移方案** | `dreamvip.engtop.top` → `v.dreamvip.vip` | [docs/DEPLOYMENT_TEMP_PROD_AND_MIGRATION_PLAN.md](../docs/DEPLOYMENT_TEMP_PROD_AND_MIGRATION_PLAN.md) |
| **工程规范审计脚本** | CI / 发布前门禁校验 | [scripts/audit-conventions.sh](./scripts/audit-conventions.sh) |

---

## 2. 域名、存储桶与网络拓扑

### 2.1 域名与职责划分

- **`https://dream.engtop.top`**（EdgeOne **NS 接入模式**）：
  - 全站唯一前端入口与同域 API 网关，消除前端跨域与 PWA 作用域割裂。
  - 静态 SPA 壳层（`dream-frontend/dist/`）回源至前端专用 COS 桶。
  - API 流量（`/api/dream/v1/*`、`/api/auth/v1/*`）回源至 `dream-backend` SCF Function URL；SSE 实时推送流量（`/api/sse/v1/*`）回源至独立 `sse-server` 网关。
- **`https://st.engtop.top`**（复用公共媒体桶 `engtop-st-1252740990`，`ap-beijing`）：
  - 存放课件、头像等**公开只读媒体**，由 EdgeOne 边缘长缓存加速。
- **私有凭证桶 `dream-private-1252740990`（`ap-guangzhou`）**：
  - 存放转账凭证、清退单据等**隐私受保护文件**，**不绑定公网域名**，仅允许 `dream-backend` 签发短期预签名 URL（`S3_PRI_*`）进行授权读写。
- **`dream-worker` 独立函数 URL (`WORKER_PUBLIC_BASE_URL`)**：
  - **不挂载在 `dream.engtop.top` 下**，仅通过腾讯云 SCF 自带 Function URL 接收 TaskRelay 的 `/internal/jobs/:jobKey` 回调（由 `TASK_RELAY_INBOUND_SECRET` 验签）。
  - `dream-worker` **无任何 S3 / COS 依赖**。

---

## 3. 腾讯云 EdgeOne 规则引擎配置 (`dream.engtop.top`)

以下以 `dream.engtop.top` 为例；生产域名（拟定 `www.dreamvip.vip`，待确认）必须配置等价规则组。

EdgeOne 规则遵循 **“下方优先级更高 / 按命中顺序生效”**（请在控制台按以下逻辑从高到低或等价条件配置）：

| 优先级 | 规则名称 | 匹配条件 (Match) | 源站与响应行为 |
| :--- | :--- | :--- | :--- |
| **1 (最高)** | `rule-block-sensitive` | URI 正则命中 `/(\.env\|\.git\|\.vscode\|\.npmrc\|wp-login\.php)` | 直接应答 **403**，阻止敏感路径扫描 |
| **2** | `rule-dream-sse` | Host = `dream.engtop.top` 且 URI 正则 `^/api/sse/v1(/\|$)` | 修改源站为 **独立 `sse-server` 网关地址**；**不缓存**；禁用缓冲并配置长回源超时（`SSE_ROUTE_PREFIX=/api/sse/v1`） |
| **3** | `rule-dream-api` | Host = `dream.engtop.top` 且 URI 正则 `^/api/(dream\|auth)(/\|$)` | 修改源站为 **`dream-backend` SCF Function URL**；**不缓存**；回源超时设 **60s** |
| **4** | `rule-invalid-api` | Host = `dream.engtop.top` 且 URI 匹配 `^/api/`（未命中白名单） | 直接应答 **404**，防止穿透到 COS 返回 `index.html` |
| **5** | `rule-dream-assets` | Host = `dream.engtop.top` 且 URI 匹配 `^/(assets\|libs\|icons)/` | 源站为前端 COS 桶；节点 & 浏览器 **100 天强缓存**（带 Hash 资产） |
| **6** | `rule-dream-shell` | Host = `dream.engtop.top` 且 URI 匹配 `^/(index\.html\|sw\.js\|manifest\.webmanifest\|vite\.svg\|workbox-[A-Za-z0-9_-]+\.js)$` | 源站为前端 COS 桶；**节点不缓存 (`no-cache`)**；覆盖构建产出的根 `workbox-<hash>.js`，禁止新旧 SW 与旧 helper 混用 |
| **7** | `rule-dream-spa` | Host = `dream.engtop.top` 且路径**不含后缀点号** (`^(/.*)?$` 且排除静态后缀) | URL 重写为 `/index.html`，回源前端 COS 桶；节点 **不缓存** |

### 跨域治理铁律 (Origin-First CORS)

- **禁止在 EdgeOne 层手动注入 `Access-Control-Allow-*` 响应头**。若 EdgeOne 与 COS / Fastify 同时返回 CORS 头（如 `*, *`），浏览器会直接拦截请求。
- EdgeOne 仅需透明回源并尊重原站返回的 `Vary: Origin` 头。

---

## 4. 腾讯云 COS 跨域配置 (CORS Specification)

针对 **`engtop-st-1252740990`**（公共媒体桶）和 **`dream-private-1252740990`**（私有凭证桶），在 COS 控制台配置如下 CORS 规则以支持前端预签名直传与读取：

- **来源 (Allowed Origins)**:
  - `https://dream.engtop.top`
  - `http://localhost:5173`（本地联调使用）
- **允许方法 (Methods)**: `PUT`, `GET`, `POST`, `DELETE`, `HEAD`
- **Allow-Headers**: `*`
- **Expose-Headers**: `ETag, Content-Length, x-cos-request-id, Content-Range, Accept-Ranges`
- **返回 `Vary: Origin`**: **必须开启**

---

## 5. 数据库 (Lighthouse PG 公网 SSL) 与内存缓存策略

### 5.1 Lighthouse PostgreSQL 公网 SSL 连接

1. **数据库侧准备**：
   - 在轻量应用服务器（Lighthouse）开启 PostgreSQL SSL（`ssl = on`）并配置 `pg_hba.conf` 使用 `hostssl` + `scram-sha-256` 强密码校验。
   - 在 Lighthouse 防火墙限制数据库端口（仅放行受信任运维 IP 与腾讯云 SCF 出口/VPC 段）。
2. **应用侧配置**：
   - `dream-backend` 与 `dream-worker` 均必须配置 `DB_USE_SSL=true`（`dream-worker` 同时兼容 `DB_SSL=true`）。
   - 两个服务的运行时代码均已将 `DB_USE_SSL=true` 映射为 `pg` 连接池的 `ssl: { rejectUnauthorized: false }`，以适配 Lighthouse PG 自签名证书并保障公网链路加密。
   - 生产环境必须通过 `DB_URL_CIPHER` + `SECRET_MASTER_KEY` 加密注入连接串。

### 5.2 缓存选型 (`CACHE_DRIVER=memory`)

- 上线初期统一在 `dream-backend` 设置 **`CACHE_DRIVER=memory`**，使用进程内整点分钟缓存（`0-60s` 边界对齐）承载角色目录与系统配置缓存，**无需额外部署 Redis**。

---

## 6. Google Cloud Build 发布操作手册

所有发布命令均必须在**项目根目录**执行。所有敏感/环境参数均通过 `--substitutions` 传入，**流水线 YAML 中不包含任何硬编码项目 ID 或私有桶名**。

### 第 0 步：运行工程规范审计（必选）

```bash
bash deploy/scripts/audit-conventions.sh
```

### 第 1 步：发布共享核心库 `@topeetop/dream-core`

每次修改 `dream-core/` 或首次部署前，必须先将 `@topeetop/dream-core` 构建并推送至 Google Artifact Registry（GAR），以便后端与 Worker 的独立 `--omit=dev --no-workspaces` 安装能拉取到最新版本（若 GAR 仓库启用了不可变版本 / Immutable Versions，每次重新发布前需递增 `dream-core/package.json` 中的 `version`）：

```bash
gcloud builds submit --config deploy/dream-core/cloudbuild.yaml .
# 如 GAR 位于其他 GCP 项目，可追加：
# --substitutions=_GAR_PROJECT_ID="your-gar-project-id",_GAR_REGION="asia-northeast1",_GAR_REPO="topee-npm-repo"
```

> **版本预检**：`dream-backend` 与 `dream-worker` 流水线在打包前会核对 `dream-core/package.json` 的**精确版本**是否已发布到 GAR。未发布时每 15s 重试一次、最多 8 次（约 2 分钟），仍未发布则构建失败，避免把上一版 core 静默打进包。因此不要跳过本步骤；需要更长等待窗口时可用 `--substitutions=_CORE_VERSION_CHECK_MAX_SLEEPS=...` 调整。

### 第 2 步：部署 `dream-backend` 到腾讯云 SCF

```bash
gcloud builds submit --config deploy/dream-backend/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="YOUR_SCF_DEPLOY_COS_BUCKET",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SCF_FUNCTION_NAME="YOUR_BACKEND_SCF_FUNCTION_NAME",\
_SCF_REGION="ap-guangzhou",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

### 第 3 步：部署 `dream-worker` 到腾讯云 SCF

```bash
gcloud builds submit --config deploy/dream-worker/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_DEPLOY_BUCKET="YOUR_SCF_DEPLOY_COS_BUCKET",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SCF_FUNCTION_NAME="YOUR_WORKER_SCF_FUNCTION_NAME",\
_SCF_REGION="ap-guangzhou",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

### 第 4 步：部署 `dream-frontend` 到腾讯云 COS

```bash
gcloud builds submit --config deploy/dream-frontend/cloudbuild-scf.yaml . \
  --substitutions=\
_APP_ENV="test",\
_COS_BUCKET="YOUR_FRONTEND_COS_BUCKET",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="YOUR_COS_SECRET_ID",\
_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_COS_SECRET_KEY/versions/latest"
```

> `_APP_ENV` 只能传 `test` 或 `product`，必须与目标域名/COS 桶/SCF 函数一致；缺省占位值会让 Vite 构建失败，属于刻意保留的防呆门禁。
> 若需在测试构建时顺带归档一份 `APP_ENV=product` 的 zip 包用于晋级正式环境，追加 `_ARCHIVE_COS_BUCKET="YOUR_ARCHIVE_COS_BUCKET"`（可选 `_ARCHIVE_COS_REGION` / `_ARCHIVE_COS_ENDPOINT`），构建日志末尾将输出 `_SRC_OBJECT_DIR` 与 `_ZIP_FILE_NAME`。

### 第 5 步：跨账号晋级至客户正式环境（不从源码重编）

已通过测试验收的后端/平台 SCF zip 与前端 `product` 归档 zip，可通过手动触发器按 **`_SRC_OBJECT_DIR` + `_ZIP_FILE_NAME`** 直接晋级同步至客户正式环境（约 30–60 秒），详见 [promote/README.md](./promote/README.md)：

- **SCF 服务**（`dream-backend-prod`、`dream-worker-prod`、`delivery-server`、`task-relay`、`sse-server`）：使用 [promote/cloudbuild-promote-scf.yaml](./promote/cloudbuild-promote-scf.yaml)。
- **前端 `dream-frontend`**：使用 [promote/cloudbuild-promote-frontend.yaml](./promote/cloudbuild-promote-frontend.yaml)（强制校验 `manifest.webmanifest` 为 `product`，分层缓存同步且严禁 `--delete`）。

---

## 7. 本地联调与发布前仿真

### 7.1 日常本地联调 (Vite Proxy)

```bash
# 终端 1：启动后端 (http://127.0.0.1:8070)
npm run dev:backend

# 终端 2：启动 Worker (http://127.0.0.1:8072)
npm run dev:worker

# 终端 3：启动前端 (http://127.0.0.1:5173，/api 自动代理至 8070)
npm run dev:frontend
```

前端开发服务器默认使用测试环境标识，无需手动设置 `APP_ENV`；发布构建仍需显式指定 `test` 或 `product`。

### 7.2 发布前 SCF 打包与容器仿真

```bash
# 模拟 SCF 独立打包产出
./deploy/dream-backend/preview-scf.sh
./deploy/dream-worker/preview-scf.sh

# 运行全库规范审计
bash deploy/scripts/audit-conventions.sh
```

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*
