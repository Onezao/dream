# Dream 临时正式环境部署与域名迁移方案

> **状态**：已确认技术方案，待按步骤执行  
> **适用范围**：客户域名 `dreamvip.vip` ICP 备案完成前，以 `dreamvip.engtop.top` 承载临时正式环境；备案完成后平滑迁移至 `v.dreamvip.vip`。  
> **关联文档**：
> - [`deploy/README.md`](../deploy/README.md)
> - [`deploy/dream-frontend/DEPLOY-README.md`](../deploy/dream-frontend/DEPLOY-README.md)
> - [`deploy/dream-backend/DEPLOY-README.md`](../deploy/dream-backend/DEPLOY-README.md)
> - [`deploy/dream-worker/DEPLOY-README.md`](../deploy/dream-worker/DEPLOY-README.md)
> - [`deploy/cron-scheduler/README.md`](../deploy/cron-scheduler/README.md)

---

## 1. 已确认的关键决策

| 决策项 | 最终方案 | 说明 |
| :--- | :--- | :--- |
| **数据库 (PostgreSQL)** | 客户腾讯云 Lighthouse 服务器 | 公网 IP 直连（**不开启 SSL**，`DB_USE_SSL=false` / `DB_SSL=false`）；需配非默认端口 + 强密码 + 定时备份；迁移域名时**零数据搬迁** |
| **后端 / Worker / 平台服务 (`SCF`)** | 客户腾讯云 SCF Web Function | 含 `dream-backend-prod`、`dream-worker-prod`、`delivery-server`、`task-relay`、`cron-scheduler-server`、`sse-server`（共 6 个）；均使用默认 Function URL，无需备案 |
| **私有凭证桶 (`S3_PRI_*`)** | 客户腾讯云新建 | 不绑公网域名，仅通过后端签发短期预签名 URL 授权读写 |
| **公共媒体桶 (`S3_PUB_*`)** | 客户腾讯云新建 | 临时期间通过**我方 EdgeOne `https://dst.engtop.top`** 回源加速；备案完成后切换为**客户 EdgeOne `https://st.dreamvip.vip`** |
| **前端静态桶 (`dream-frontend`)** | 客户腾讯云新建（**公有读 + `cos-website` 源站**） | 开启静态网站托管，EdgeOne 回源 `*.cos-website.<region>.myqcloud.com`，避免默认域名强制下载 `index.html`，迁移零改动 |
| **EdgeOne 入口网关** | 临时用我方账号；备案后迁至客户账号 | 临时：`dreamvip.engtop.top` + `dst.engtop.top`；正式：`v.dreamvip.vip` + `st.dreamvip.vip` |
| **前端构建环境标识** | `_APP_ENV="product"`（方案 A） | 保留编译期 `APP_ENV`，归档包名加环境前缀区分（`dream-frontend-test-*.zip` / `dream-frontend-product-*.zip`）；同步前校验 `manifest.webmanifest` |
| **产物发布策略** | 测试产物晋级同步（不从源码重编） | SCF 后端/平台 zip 直接从测试环境归档同步；`cron-scheduler-server` 代码 zip 复用但 JSON 独立渲染；前端同步 `product` 归档包解压后分层上传 |

---

## 2. 总体网络拓扑

```mermaid
flowchart LR
    U["用户浏览器 / PWA"] -->|HTTPS| EO["临时: 我方 EdgeOne\ndreamvip.engtop.top\n备案后: 客户 EdgeOne\nv.dreamvip.vip"]
    EO -->|"静态资源 / SPA\n回源 cos-website"| COS_FE["客户 COS: 前端静态桶\n公有读 + 静态网站托管"]
    EO -->|"/api/(dream|auth)\nHTTPS + Host 覆盖"| SCF_BE["客户 SCF: dream-backend-prod\n默认 Function URL (PORT=9000)"]
    EO -->|"/api/sse/v1\nHTTPS + Host 覆盖"| SSE["客户 SCF: sse-server\n默认 Function URL (流式/长超时)"]
    U -->|"预签名直传 / 授权下载"| COS_PRI["客户 COS: 私有凭证桶\n(S3_PRI_*, 无公网域名)"]
    U -->|"公开媒体读取"| EO_ST["临时: 我方 EdgeOne\ndst.engtop.top\n备案后: 客户 EdgeOne\nst.dreamvip.vip"]
    EO_ST --> COS_PUB["客户 COS: 公共媒体桶\n(S3_PUB_*, 新建)"]
    TR["客户 SCF: task-relay\n+ cron-scheduler-server"] -->|"HTTPS + 验签头"| SCF_WK["客户 SCF: dream-worker-prod\n默认 Function URL (PORT=9000)"]
    SCF_BE -->|"HTTPS"| DL["客户 SCF: delivery-server"]
    SCF_WK -->|"HTTPS"| DL
    SCF_BE -->|"公网 IP (无 SSL)"| PG["客户 Lighthouse PG\n(生产库)"]
    SCF_WK -->|"公网 IP (无 SSL)"| PG
    TR -->|"公网 IP (无 SSL)"| PG
    DL -->|"公网 IP (无 SSL)"| PG
    SSE -->|"公网 IP (无 SSL)"| PG
```

---

## 3. 重要风险与前提说明

1. **`CORS_ORIGIN` 当前不支持逗号分隔多域名**
   - `dream-backend/src/config/env.config.ts` 与 `dream-backend/src/app.ts` 将 `CORS_ORIGIN` 原样字符串传给 `@fastify/cors`。
   - 同域通过 EdgeOne 反代访问 `/api/*` 本身不触发跨域；迁移当天直接将 `CORS_ORIGIN` 从 `https://dreamvip.engtop.top` 切换为 `https://v.dreamvip.vip` 即可。如过渡期确需双域同时允许跨域，需另行修改代码支持数组解析。
2. **PWA 与登录态无法跨域名自动迁移**
   - 用户在 `dreamvip.engtop.top` 下的登录态、本地缓存与“添加到主屏幕”的 PWA **不会**自动迁移到 `v.dreamvip.vip`。请提前告知客户及运营人员，切换后需重新登录并重新安装。
3. **默认 Function URL 仅用于 API 回源与 Webhook**
   - 腾讯云对平台默认域名直接渲染 HTML 页面有安全限制，但作为 JSON API 回源源站和 TaskRelay 回调完全合规，且**无需备案**。
4. **`S3_PUB_PUBLIC_DOMAIN` 切换兼容性**
   - 后端 `StaffController` 已基于对象 `key` 动态拼接 `S3_PUB_PUBLIC_DOMAIN`；备案后切域名时，动态拼接的教师照片/视频自动生效。迁移前仍需排查数据库中是否存在写入绝对 URL（含 `dst.engtop.top`）的历史记录。
5. **部分密钥在代码中不走 `*_CIPHER` 解密**
   - `dream-backend` 中 **`DELIVERY_PSK`** 与 **`TASK_RELAY_TOKEN`** 直接读取明文（不在 `CIPHER_SECRET_KEYS` 列表内）；`dream-worker` 中 **`DELIVERY_PSK`** 同样直接读取明文。请勿错填为 `*_CIPHER` 或填入密文，否则会导致 401。
6. **生产登录验证码仅走邮件通道**
   - `dream-backend` 生产环境已禁用短信登录（`authCore.plugin.ts`），用户注册/登录依赖 `delivery-server` 邮件发信（采用 **AWS SES**，`ap-southeast-2`，发件人 `no-reply@engtop.top` / `DreamVip`）。发信不要求域名 ICP 备案，只需确保 `engtop.top` 的 DNS（SPF / DKIM / DMARC）已验证通过。
7. **`sse-server` 运行于 SCF 的配置基线**
   - 经测试环境验证，SCF 配置 **`60s` 超时 + `64MB` 内存**即可满足需求；前端 `@topeetop/sse-client` 会在断开后自动重连并通过 `onSyncRequired` 对齐，且低内存档位可将长连接计费控制在极低水平。

---

## 4. 第一阶段：部署临时正式环境（`dreamvip.engtop.top`）

### 4.1 客户腾讯云基础设施开通

#### (1) 创建 4 个生产 COS 桶（建议与 SCF 同地域，如 `ap-guangzhou`，严禁复用测试桶）

| 用途 | 命名示例 | 访问权限 | 特殊配置 |
| :--- | :--- | :--- | :--- |
| 前端静态桶 | `dream-web-prod-<appid>` | **公有读私有写** | 开启 **基础配置 → 静态网站**，获取 `*.cos-website.<region>.myqcloud.com` 域名；**不要**配置 COS 自定义 404 回退到 `index.html`（SPA 重写统一交给 EdgeOne） |
| SCF 部署临时桶 | `dream-scf-deploy-<appid>` | 私有读写 | 供 Cloud Build 上传 SCF zip 包 |
| 私有凭证桶 (`S3_PRI_BUCKET`) | `dream-private-prod-<appid>` | 私有读写 | **不绑定公网域名**，仅预签名读写 |
| 公共媒体桶 (`S3_PUB_BUCKET`) | `dream-public-prod-<appid>` | 公有读私有写（或私有读 + 我方 EdgeOne S3 V4 回源） | 存放头像、课件、教师展示媒体 |

#### (2) 配置 COS CORS 规则（`S3_PRI_BUCKET` 和 `S3_PUB_BUCKET` 分别配置）

- **Allowed Origins**：
  - `https://dreamvip.engtop.top`
  - `http://localhost:5173`（按需用于本地联调）
- **Allowed Methods**：`PUT`, `GET`, `POST`, `DELETE`, `HEAD`
- **Allow-Headers**：`*`
- **Expose-Headers**：`ETag, Content-Length, x-cos-request-id, Content-Range, Accept-Ranges`
- **返回 `Vary: Origin`**：**必须开启**

#### (3) 开通生产 Lighthouse PostgreSQL（公网 IP 直连，无 SSL）

1. **网络与基础加固**（因公网直连且不开 SSL，请务必做好以下补偿防线）：
   - 修改默认监听端口（勿用 `5432`），`pg_hba.conf` 使用 `scram-sha-256` 强密码校验，并按最小权限限定库名与用户名；
   - 按需启用系统级防爆破（如 `fail2ban`），Lighthouse 防火墙仅开放自定义 PG 端口与运维 SSH 端口；
   - 6 个 SCF 函数共用同一台 PG，按需调大 `max_connections`（或配 PgBouncer），避免多实例并发打满连接数。
2. **初始化全部 5 个 Schema（严禁执行 `seed_dev.sql`）**：
   - `dream` schema：执行 `db-schema/schema.sql`（或按序执行 `migration_v001.sql` 至最新 `migration_v021.sql`）；
   - 平台依赖 schema：同步初始化 **`auth`**（`@topeetop/auth-core`）、**`sse`**（`sse.messages`）、**`taskrelay`**、**`delivery`** 对应表结构，并为各服务分配独立最小权限账号（可选但推荐）。
3. **引导唯一永久主管理员**：
   - 首个平台负责人注册账号后，必须执行一次 `dream-backend/scripts/bootstrap-master-admin.ts --email=<owner_email> --name=<display_name>`，确立全平台唯一的 `is_permanent_primary = TRUE` 记录，解锁后台管理员增删与 M5A/M5B 资金终审。
   - 上线前执行 `scripts/audit-db-invariants.sql` 做不变量体检。
4. **自动备份（后续补齐）**：
   - 上线后尽快补上 Lighthouse 每日 `pg_dump` 压缩备份并上传至客户私有 COS 桶（配置生命周期规则保留 30 天），并开启 Lighthouse 定期自动快照。

#### (4) 创建 6 个 SCF Web Function（Custom Runtime / Node.js 20，端口 `9000`）

| 函数名 | 角色 | 超时 | 内存 | 公网访问 / 鉴权 |
| :--- | :--- | :--- | :--- | :--- |
| `dream-backend-prod` | 业务 API 服务 | `60s` | `512MB–1024MB` | 开启 Function URL（开放/匿名，应用层 JWT 鉴权） |
| `dream-worker-prod` | 后台批处理服务 | `300s` | `512MB–1024MB` | 开启 Function URL（`TASK_RELAY_INBOUND_SECRET` 验签） |
| `delivery-server` | 邮件投递服务 | `30s–60s` | `256MB–512MB` | 开启 Function URL（`DELIVERY_PSK` 鉴权） |
| `task-relay` | 异步任务调度中心 | `60s` | `256MB–512MB` | 开启 Function URL（`TASK_RELAY_TOKEN` / PSK 鉴权） |
| `cron-scheduler-server` | 周期任务生成器 | `60s–180s` | `256MB–512MB` | 开启 Function URL 或配合 SCF 定时触发器，挂载 `cron-jobs.json` / `tenants.json` / `queues.json` |
| `sse-server` | 实时消息推送网关 | `60s` | `64MB` | 开启 Function URL（测试环境已验证）；配 `SSE_ROUTE_PREFIX=/api/sse/v1`、`SSE_ENFORCE_UA_CHECK=true` 及与后端一致的 `JWT_CURRENT_PUBLIC_KEY` |

> 以上 6 个服务**均无需在 SCF 上绑定自定义域名**，直接使用各自的默认 Function URL；迁移至 `v.dreamvip.vip` 时全部无需改动。

#### (5) 创建 3 个最小权限 CAM 子账号（仅勾选「编程访问」）与服务角色

- **服务角色确认**：确认客户账号已开通腾讯云 SCF 默认服务角色（`SCF_QcsRole`），具备从同地域 `dream-scf-deploy-<appid>` 桶拉取代码 zip 的权限。

| 子账号（建议命名） | 访问方式 | 授予权限 | 用途 |
| :--- | :---: | :--- | :--- |
| **`dream-prod-deployer`** | 编程访问 | 6 个目标 SCF 函数的 `scf:UpdateFunctionCode`（或 SCF 部署权限）+ `dream-scf-deploy-*` / `dream-web-prod-*` 桶读写 | 给 GCP Cloud Build `promote` 触发器使用（`SecretId` 填 `_DST_COS_SECRET_ID`，`SecretKey` 存入我方 GCP Secret Manager） |
| **`dream-prod-cos-pub`** | 编程访问 | 仅 `S3_PUB_BUCKET`（公共媒体桶）读写 | 加密写入 `dream-backend-prod` 的 `S3_PUB_ACCESS_KEY_ID_CIPHER` / `S3_PUB_SECRET_ACCESS_KEY_CIPHER` |
| **`dream-prod-cos-pri`** | 编程访问 | 仅 `S3_PRI_BUCKET`（私有凭证桶）读写 | 加密写入 `dream-backend-prod` 的 `S3_PRI_ACCESS_KEY_ID_CIPHER` / `S3_PRI_SECRET_ACCESS_KEY_CIPHER` |

> 注：因前端静态桶已选定「公有读 + `cos-website` 源站」，**无需**额外为我方 EdgeOne 创建只读回源子账号。

---

### 4.2 环境变量与调度配置

#### (1) `dream-backend-prod` SCF 环境变量（严格密文模式）

| 变量名 | 生产配置值 / 说明 |
| :--- | :--- |
| `NODE_ENV` | `production` |
| `PORT` / `HOST` | `9000` / `0.0.0.0`（`scf_bootstrap` 已注入） |
| `APP_TIMEZONE` | `Asia/Shanghai` |
| `CACHE_DRIVER` | `memory` |
| `SECRET_MASTER_KEY` | **全新独立生产主密钥**（禁止复用测试环境） |
| `DB_URL_CIPHER` | 客户 Lighthouse PG 公网连接串密文（含自定义端口） |
| `DB_USE_SSL` / `DB_POOL_MAX` | `false` / `3–5`（6 个 SCF 共用 PG，勿全设 `10`） |
| `CORS_ORIGIN` | `https://dreamvip.engtop.top` |
| `MOUNT_AUTH_PLUGIN` / `AUTH_BASE_URL` | `true` / `https://dreamvip.engtop.top` |
| `JWT_CURRENT_VERSION` | 生产当前版本（如 `v1`） |
| `JWT_CURRENT_PUBLIC_KEY` | 独立生产 JWT 公钥（支持 `\n` 转义，需同步配给 `sse-server`） |
| `JWT_CURRENT_PRIVATE_KEY_CIPHER` | 独立生产 JWT 私钥密文 |
| `S3_PUB_BUCKET` | 客户新公共媒体桶名 |
| `S3_PUB_REGION` | 如 `ap-guangzhou` |
| `S3_PUB_ENDPOINT` | 如 `https://cos.ap-guangzhou.myqcloud.com` |
| `S3_PUB_PUBLIC_DOMAIN` | `https://dst.engtop.top` |
| `S3_PUB_ACCESS_KEY_ID_CIPHER` / `S3_PUB_SECRET_ACCESS_KEY_CIPHER` | 公共桶凭据密文 |
| `S3_PRI_BUCKET` | 客户新私有凭证桶名（**必须与公共桶不同**） |
| `S3_PRI_REGION` | 如 `ap-guangzhou` |
| `S3_PRI_ENDPOINT` | 如 `https://cos.ap-guangzhou.myqcloud.com` |
| `S3_PRI_ACCESS_KEY_ID_CIPHER` / `S3_PRI_SECRET_ACCESS_KEY_CIPHER` | 私有桶凭据密文 |
| `DELIVERY_ENDPOINT` / `DELIVERY_PSK` / `DELIVERY_TENANT_ID` | 客户 `delivery-server` 默认 Function URL（含 `https://`）、**明文 PSK（不走 `*_CIPHER`）** 及租户标识 `dream` |
| `TASK_RELAY_ENDPOINT` / `TASK_RELAY_TOKEN` / `WORKER_PUBLIC_BASE_URL` | 客户 `task-relay` 默认 Function URL、**明文 PSK（不走 `*_CIPHER`）**、客户 `dream-worker-prod` 完整 Function URL（供后端投递 `<3h` 等单次延迟任务） |
| `TELEMETRY_PROVIDER` | `TENCENT` |

> 注：Dream 生产环境已禁用短信登录验证码，`SMS_*` 无需配置；登录验证码完全走 `delivery-server` 的 **AWS SES** 邮件通道（`ap-southeast-2`，`no-reply@engtop.top`）。

#### (2) `dream-worker-prod` SCF 环境变量

- `NODE_ENV=production`
- `SECRET_MASTER_KEY`、`DB_URL_CIPHER`、`DB_USE_SSL=false`（或 `DB_SSL=false`）、`DB_POOL_MAX=3`（或 `5`）
- `TASK_RELAY_ENDPOINT` = 客户 `task-relay` 默认 Function URL（含 `https://`）、`TASK_RELAY_TOKEN_CIPHER`、`TASK_RELAY_INBOUND_SECRET_CIPHER`
- `WORKER_PUBLIC_BASE_URL` = 客户 `dream-worker-prod` 完整 Function URL（含 `https://`）
- `DELIVERY_ENDPOINT` = 客户 `delivery-server` 默认 Function URL（含 `https://`）、`DELIVERY_PSK`（**明文，不走 `*_CIPHER`**）
- `REPORT_SOFT_BUDGET_MS=210000`（**必填防超时**：默认值 `1200000` 远超 SCF `300s` 超时，设 `210000` 即 3.5 分钟，确保报表重算在被 SCF 硬杀前触发优雅续跑）

> **部署顺序建议**：先初始化 Lighthouse PG 5 个 schema → 先部署基础平台服务（`delivery-server`、`task-relay`、`sse-server`）拿到各自默认 Function URL → 再部署 `dream-worker-prod` 拿到 Worker URL → 渲染并部署 `cron-scheduler-server`（挂载 `cron-jobs.json` / `tenants.json` / `queues.json`）→ 最后部署 `dream-backend-prod`（填入 `DELIVERY_ENDPOINT`、`TASK_RELAY_ENDPOINT`、`WORKER_PUBLIC_BASE_URL`）并引导首位永久主管理员。

#### (3) `cron-scheduler-server` 配置

1. 将 `deploy/cron-scheduler/cron-jobs.json` 中整个子串 `https://<WORKER_PUBLIC_BASE_URL>` 替换为客户 `dream-worker-prod` 的完整 Function URL（**勿出现 `https://https://`**）。
2. 在 `tenants.json` 的 `allowed_domains` 中加入客户 Worker SCF 的纯域名（不含协议与路径）。
3. 运行占位符校验（预期输出 `12`）：

```bash
node -e "const fs=require('fs'); const raw=fs.readFileSync('./deploy/cron-scheduler/cron-jobs.json','utf8'); if (/<[A-Z0-9_]+>|\$\{/.test(raw)) throw new Error('Unresolved placeholder'); const c=JSON.parse(raw); console.log(c.jobs.length)"
```

---

### 4.3 产物晋级与同步发布（不从客户侧源码构建）

采用 **“测试环境构建归档 → Cloud Build 手动触发器录入具体 `_ZIP_FILE_NAME` 同步到客户环境”** 的策略（单次晋级约 **30–60 秒**）：

#### (0) 现有测试触发器一次性配置调整

- `cn-COS-dream--frontend`（使用 [`deploy/dream-frontend/cloudbuild-scf.yaml`](../deploy/dream-frontend/cloudbuild-scf.yaml)）：追加 Substitution `_ARCHIVE_COS_BUCKET`（填写你方测试归档 COS 桶，如与后端/Worker 共用的部署桶；若与前端桶同地域则 `_ARCHIVE_COS_REGION` / `_ARCHIVE_COS_ENDPOINT` 可留空自动继承）。开启后每次测试构建会自动顺带产出 `dream-zip-repo/dream-frontend/product_<tag>_<timestamp>.zip`。
- `cn-SCF-dream--backend` / `cn-SCF-dream--worker`：已升级为优先使用 Git `$TAG_NAME` 命名 zip（如 `dream-zip-repo/dream-backend/v0.1.70_1225124300.zip`），无需改触发器配置。
- 在 GCP Secret Manager 中维护两份密钥：我方源归档桶 SecretKey（`_SRC_SECRET_VERSION`）与客户部署子账号 SecretKey（`_DST_SECRET_VERSION`）。

#### (1) SCF 后端与平台服务（统一走 `deploy/promote/cloudbuild-promote-scf.yaml`）

`dream-backend-prod`、`dream-worker-prod`、`delivery-server`、`task-relay`、`sse-server` 共用同一个通用晋级模板 [`deploy/promote/cloudbuild-promote-scf.yaml`](../deploy/promote/cloudbuild-promote-scf.yaml)。

在 GCP Cloud Build 为每个正式服务建一个 **手动触发器**（固化源桶、`_SRC_OBJECT_DIR`、客户目标桶、目标 SCF 函数名与两份 Secret 路径），发版时点击运行并**仅录入 `_ZIP_FILE_NAME`**（也可本地直接命令行提交）：

```bash
# 示例：将测试归档的 dream-backend zip 晋级到客户 dream-backend-prod
gcloud builds submit --no-source --config deploy/promote/cloudbuild-promote-scf.yaml \
  --substitutions=\
_SRC_OBJECT_DIR="dream-zip-repo/dream-backend",\
_ZIP_FILE_NAME="v0.1.70_1225124300.zip",\
_SRC_COS_BUCKET="YOUR_SRC_ARCHIVE_COS_BUCKET",\
_SRC_COS_REGION="ap-guangzhou",\
_SRC_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_SRC_COS_SECRET_ID="YOUR_SRC_COS_SECRET_ID",\
_SRC_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_SRC_COS_SECRET_KEY/versions/latest",\
_DST_COS_BUCKET="CUSTOMER_SCF_DEPLOY_BUCKET",\
_DST_COS_REGION="ap-guangzhou",\
_DST_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_DST_COS_SECRET_ID="CUSTOMER_DEPLOY_SECRET_ID",\
_DST_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/CUSTOMER_DEPLOY_SECRET_KEY/versions/latest",\
_DST_SCF_FUNCTION_NAME="dream-backend-prod",\
_DST_SCF_REGION="ap-guangzhou"
```

- 流水线自动执行：**从我方 COS 下载 → 校验 zip 完整性与零 `.env*` / `.npmrc` 泄露 → 上传客户 COS 部署桶 → `tccli scf UpdateFunctionCode`**。
- **`cron-scheduler-server`**：代码 zip 可走同一流程，但 `cron-jobs.json` / `tenants.json` / `queues.json` **必须使用 §4.2 (3) 针对客户环境独立渲染的版本**（严禁直接沿用测试 JSON）。

#### (2) 前端 `dream-frontend`（方案 A：走 `deploy/promote/cloudbuild-promote-frontend.yaml`）

因 `APP_ENV` 为 Vite 编译期字面量（控制 `manifest.webmanifest`、图标与“测试环境”横幅），**禁止直接同步测试环境的 `dist/`**。

在 GCP Cloud Build 建立手动触发器（如 `prod-COS-dream--frontend`）指向 [`deploy/promote/cloudbuild-promote-frontend.yaml`](../deploy/promote/cloudbuild-promote-frontend.yaml)，固化 `_SRC_OBJECT_DIR=dream-zip-repo/dream-frontend`，发版时**仅录入 `_ZIP_FILE_NAME`**（来自 `cn-COS-dream--frontend` 构建日志打印的 `product_<tag>_<timestamp>.zip`）：

```bash
gcloud builds submit --no-source --config deploy/promote/cloudbuild-promote-frontend.yaml \
  --substitutions=\
_SRC_OBJECT_DIR="dream-zip-repo/dream-frontend",\
_ZIP_FILE_NAME="product_v0.1.70_1225132800.zip",\
_SRC_COS_BUCKET="YOUR_SRC_ARCHIVE_COS_BUCKET",\
_SRC_COS_REGION="ap-guangzhou",\
_SRC_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_SRC_COS_SECRET_ID="YOUR_SRC_COS_SECRET_ID",\
_SRC_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/YOUR_SRC_COS_SECRET_KEY/versions/latest",\
_DST_COS_BUCKET="CUSTOMER_WEB_PROD_BUCKET",\
_DST_COS_REGION="ap-guangzhou",\
_DST_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_DST_COS_SECRET_ID="CUSTOMER_DEPLOY_SECRET_ID",\
_DST_SECRET_VERSION="projects/YOUR_GCP_PROJECT_NUMBER/secrets/CUSTOMER_DEPLOY_SECRET_KEY/versions/latest"
```

- 流水线自动执行：**从我方 COS 下载 → `unzip` → 安全校验无 `.env*` → 严格核对 `manifest.webmanifest`（`id="/dream-product/"` 且 `name="Dream 教务排课"`）→ 分层 `aws s3 sync` 到客户前端 COS（根入口/`sw.js`/`workbox-*.js` 设 `no-cache` 严格对比，`/assets/`、`/libs/`、`/icons/` 设 100 天强缓存 + `--size-only`，严禁 `--delete`）**。

> 回滚只需重新运行对应触发器并填入上一个版本的 `_ZIP_FILE_NAME` 即可（详细参数与排查见 [`deploy/promote/README.md`](../deploy/promote/README.md)）。

---

### 4.4 我方 EdgeOne 配置

#### (1) 主站域名 `dreamvip.engtop.top`（HTTPS + 7 条规则引擎）

| 优先级 | 规则名称 | 匹配条件 | 源站与响应行为 |
| :--- | :--- | :--- | :--- |
| **1 (最高)** | `rule-block-sensitive` | URI 正则 `/(\.env\|\.git\|\.vscode\|\.npmrc\|wp-login\.php)` | 直接应答 **403** |
| **2** | `rule-dream-sse` | Host = `dreamvip.engtop.top` 且 URI 正则 `^/api/sse/v1(/\|$)` | 修改源站为客户 **`sse-server` SCF 默认 Function URL**；**HTTPS**；**Host 头覆盖为 SCF 默认域名本身**；**不缓存**；禁缓冲并配长回源超时 |
| **3** | `rule-dream-api` | Host = `dreamvip.engtop.top` 且 URI 正则 `^/api/(dream\|auth)(/\|$)` | 修改源站为客户 **`dream-backend-prod` 默认 Function URL**；**HTTPS**；**Host 头覆盖为 SCF 默认域名本身**；**不缓存**；超时 **60s** |
| **4** | `rule-invalid-api` | Host = `dreamvip.engtop.top` 且 URI 匹配 `^/api/` | 直接应答 **404**（防止穿透至 COS 返回 `index.html`） |
| **5** | `rule-dream-assets` | Host = `dreamvip.engtop.top` 且 URI 匹配 `^/(assets\|libs\|icons)/` | 源站为客户前端桶 **`*.cos-website.<region>.myqcloud.com`**（**Host 头覆盖为 `cos-website` 域名本身**）；节点 & 浏览器 **100 天强缓存** |
| **6** | `rule-dream-shell` | Host = `dreamvip.engtop.top` 且 URI 正则 `^/(index\.html\|sw\.js\|manifest\.webmanifest\|vite\.svg\|workbox-[A-Za-z0-9_-]+\.js)$` | 源站为客户前端桶 **`*.cos-website.<region>.myqcloud.com`**（Host 头覆盖）；**节点不缓存 (`no-cache`)** |
| **7** | `rule-dream-spa` | Host = `dreamvip.engtop.top` 且无静态后缀 | URL 重写为 `/index.html`，回源客户前端桶 **`*.cos-website.<region>.myqcloud.com`**（Host 头覆盖）；**不缓存** |

- **跨域治理铁律**：禁止在 EdgeOne 手动注入 `Access-Control-Allow-*` 响应头，保持透明回源并尊重源站 `Vary: Origin`。
- **`cos-website` 回源协议与防强制下载**：确认 `dream-web-prod-*` 桶内 `index.html` 的 `Content-Type` 为 `text/html; charset=utf-8`；若 `cos-website` 默认域使用 HTTPS 回源报证书/握手错误，直接将 EdgeOne 到 `cos-website` 的回源协议设为 **HTTP 回源**即可（客户端到 EdgeOne 仍保持全链路 HTTPS）。若曾误缓存过错误响应头，在 EdgeOne 执行一次缓存刷新（Purge）。

#### (2) 公共媒体域名 `dst.engtop.top`（HTTPS）

- **源站类型**：IP/域名，填写客户 `S3_PUB_BUCKET` 域名（公有读）；或选 **对象存储源站 → S3 兼容** + **AWS Signature V4**（若客户将公共桶设为私有读）。
- **缓存策略**：默认边缘长缓存加速公开媒体。
- **CORS**：遵循 Origin-First，不在 EdgeOne 手动叠加 `Access-Control-Allow-*`。

---

### 4.5 临时正式环境上线验收清单

- [ ] 6 个 SCF 服务健康检查均正常（`dream-backend-prod`、`dream-worker-prod`、`delivery-server`、`task-relay`、`cron-scheduler-server`、`sse-server` 的 `/health`）
- [ ] `scripts/audit-db-invariants.sql` 校验通过，且已完成首位永久主管理员引导（`is_permanent_primary = TRUE`）
- [ ] 浏览器访问 `https://dreamvip.engtop.top` 正常渲染 HTML（**不触发强制下载**）
- [ ] 无“测试环境”顶栏横幅；`manifest.webmanifest` 名称为 `Dream 教务排课`、图标为品牌蓝
- [ ] 深层前端路由刷新不返回 404；未知接口 `https://dreamvip.engtop.top/api/not-exist` 返回 **404**
- [ ] 响应头无重复的 `Access-Control-Allow-Origin`；`index.html` / `sw.js` / `workbox-*.js` 未被 EdgeOne 缓存
- [ ] 实测邮件验证码收发（注册 / 登录收到 `delivery-server` 发出的验证码邮件）
- [ ] 实测永久主管理员登录进入管理台，管理员列表与 M5A/M5B 资金终审操作可用
- [ ] 实测媒体与实时链路：头像/教师展示媒体上传到 `S3_PUB_*` 并通过 `dst.engtop.top` 正常回显 → 凭证预签名直传 `S3_PRI_*` 并授权查看 → `POST /api/sse/v1/ticket` 与 `GET /api/sse/v1/events` 实时推送连通
- [ ] 观察 TaskRelay 至少一次定时任务执行（如每 10 分钟的 `dream:poll-leave-and-hold`），并核对 12 条 cron 任务均正常投递，无 `401` / `403 DOMAIN_NOT_ALLOWED`
- [ ] *(上线后跟进)* 完成 Lighthouse PG 每日 `pg_dump` 自动备份脚本并验证写入客户私有 COS 桶

---

## 5. 第二阶段：ICP 备案完成后的迁移步骤（→ `v.dreamvip.vip`）

因为 PostgreSQL、4 个 COS 桶、6 个 SCF 函数都在客户账号下，备案完成后的迁移**零数据搬迁、零数据库迁移、零 Worker / 平台服务改动**，仅需切换入口域名。

### 5.1 迁移前检查

- [ ] 确认 `dreamvip.vip` 工信部 ICP 备案状态为**已通过**，且接入商满足腾讯云大陆 EdgeOne 要求。
- [ ] 确认客户账号已完成 EdgeOne 开通，并确定 DNS 接入模式（推荐 **NS 接入模式**）。
- [ ] 排查数据库中是否有硬编码的绝对 URL 包含 `dst.engtop.top` 或 `dreamvip.engtop.top`（如历史富文本/外部头像字段）；动态拼接的 `S3_PUB_*` key 无需处理。
- [ ] 提前通知运营与用户：切换后需在 `https://v.dreamvip.vip` 重新登录并重新安装 PWA。

### 5.2 客户腾讯云 EdgeOne 配置

1. 在客户腾讯云 EdgeOne 接入站点 `dreamvip.vip`，开启免费 HTTPS 证书。
2. 为 **`v.dreamvip.vip`** 配置与 §4.4 (1) **完全等价的 7 条规则引擎**（仅将条件中的 Host 替换为 `v.dreamvip.vip`）：
   - `rule-block-sensitive` → 403
   - `rule-dream-sse` → 客户 `sse-server` 默认 Function URL（HTTPS、Host 覆盖、不缓存、长超时）
   - `rule-dream-api` → `dream-backend-prod` 默认 Function URL（HTTPS、Host 覆盖、不缓存、60s）
   - `rule-invalid-api` → 404
   - `rule-dream-assets` → 前端 `cos-website` 源站（100 天强缓存）
   - `rule-dream-shell` → 前端 `cos-website` 源站（`no-cache`）
   - `rule-dream-spa` → 重写 `/index.html`，回源前端 `cos-website` 源站（`no-cache`）
   - *(可选)* 迁移完成后在同一账号下，也可视需要将前端桶改为**私有读 + 同账号 EdgeOne COS 私有授权**。
3. 为 **`st.dreamvip.vip`** 配置媒体加速规则，回源客户 `S3_PUB_BUCKET`（边缘长缓存）。

### 5.3 更新 COS CORS 规则（双域过渡）

在客户 **`S3_PRI_BUCKET`** 与 **`S3_PUB_BUCKET`** 的 CORS 规则中，`Allowed Origins` **追加** `https://v.dreamvip.vip`（过渡期内**保留** `https://dreamvip.engtop.top`）：

- `https://v.dreamvip.vip`
- `https://dreamvip.engtop.top`（稳定后再删除）
- `http://localhost:5173`（按需保留）

### 5.4 更新 `dream-backend-prod` 环境变量

在客户 SCF 控制台更新以下 3 项并保存生效：

| 变量名 | 旧值 | 新值 |
| :--- | :--- | :--- |
| `AUTH_BASE_URL` | `https://dreamvip.engtop.top` | `https://v.dreamvip.vip` |
| `CORS_ORIGIN` | `https://dreamvip.engtop.top` | `https://v.dreamvip.vip` |
| `S3_PUB_PUBLIC_DOMAIN` | `https://dst.engtop.top` | `https://st.dreamvip.vip` |

> - 前端源码当前默认相对路径 `/api`，且静态包已在客户前端桶中，通常**无需重新构建前端**。
> - `dream-worker-prod`、`delivery-server`、`task-relay`、`cron-scheduler-server`、`sse-server`、Lighthouse PG、JWT 密钥、`SECRET_MASTER_KEY` 均**无需改动**（全部走默认 Function URL 与数据库内部通信）。
> - 如有微信/短信/第三方白名单，将 `v.dreamvip.vip` 加入白名单。

### 5.4.1 批量更新数据库中存量媒体 URL（`dst.engtop.top` → `st.dreamvip.vip`）

虽然多数业务媒体（如教师照片/视频）只存对象 `key` 并动态拼接 `S3_PUB_PUBLIC_DOMAIN`，但如 `tauth.users.avatar`、富文本/JSONB 字段等可能存有完整 URL。建议在切域前按以下 **“先全库扫描 → 备份 → 事务内批量替换”** 三步执行：

1. **只读扫描（找出所有含 `dst.engtop.top` 的表与列）**：
   ```sql
   DO $$
   DECLARE
     rec RECORD;
     hit_count bigint;
   BEGIN
     FOR rec IN
       SELECT table_schema, table_name, column_name, data_type
       FROM information_schema.columns
       WHERE table_schema IN ('dream', 'tauth')
         AND data_type IN ('character varying', 'text', 'jsonb')
       ORDER BY table_schema, table_name, column_name
     LOOP
       EXECUTE format(
         'SELECT count(*) FROM %I.%I WHERE %I::text LIKE ''%%dst.engtop.top%%''',
         rec.table_schema, rec.table_name, rec.column_name
       ) INTO hit_count;
       IF hit_count > 0 THEN
         RAISE NOTICE 'HIT: %.%.% (%) -> % rows',
           rec.table_schema, rec.table_name, rec.column_name, rec.data_type, hit_count;
       END IF;
     END LOOP;
   END $$;
   ```
2. **先备份再事务内替换**（对第 1 步扫出的每一列逐个执行）：
   - `text` / `character varying` 列：
     ```sql
     BEGIN;
     UPDATE <schema>.<table>
     SET <col> = replace(<col>, 'https://dst.engtop.top', 'https://st.dreamvip.vip')
     WHERE <col> LIKE '%https://dst.engtop.top%';
     -- 核对受影响行数无误后再 COMMIT;
     COMMIT;
     ```
   - `jsonb` 列：
     ```sql
     BEGIN;
     UPDATE <schema>.<table>
     SET <col> = replace(<col>::text, 'https://dst.engtop.top', 'https://st.dreamvip.vip')::jsonb
     WHERE <col>::text LIKE '%https://dst.engtop.top%';
     COMMIT;
     ```
3. **复检**：再次运行第 1 步扫描脚本，确认输出 **0 条 HIT**。

*(同时，在过渡期内保留我方 EdgeOne 的 `dst.engtop.top` → `st.dreamvip.vip` 301 重定向，可兜底浏览器缓存和外部已分享的旧链接。)*

### 5.5 新域名全链路验收（`https://v.dreamvip.vip`）

- [ ] 访问 `https://v.dreamvip.vip` 正常渲染，HTTPS 证书有效、无安全警告。
- [ ] `manifest.webmanifest` 名称为 `Dream 教务排课`、图标为品牌蓝、无测试横幅。
- [ ] 登录、刷新、深层路由跳转、`/api/not-exist` 返回 404 均正常。
- [ ] 公开媒体（头像/课件）图片 URL 域名已切换为 `https://st.dreamvip.vip` 且加载正常。
- [ ] 凭证预签名上传/下载（`S3_PRI_*`）在 `v.dreamvip.vip` 下无 CORS 报错。
- [ ] SSE 实时消息推送正常。
- [ ] 无重复的 `Access-Control-Allow-Origin` 响应头。

### 5.6 旧域名退役（`dreamvip.engtop.top`）

确认 `https://v.dreamvip.vip` 稳定可用后，按顺序执行：

1. **发布 kill-switch `sw.js` 到旧域**（避免已装在旧域的 PWA 一直命中旧缓存，详见 [`deploy/dream-frontend/DEPLOY-README.md` §5](../deploy/dream-frontend/DEPLOY-README.md)）：
   - 建议先将 `dreamvip.engtop.top` 的根 `sw.js` 指向一个 kill-switch 文件（通过 EdgeOne 规则或单独小桶），让受控客户端执行 `unregister()` 并仅清理 `dream-*` 与 `workbox-precache-*` 缓存。
   - **不要**直接影响客户前端桶（因为 `v.dreamvip.vip` 共用该前端桶的正式 `sw.js`）。
2. **配置 301 重定向**：在我方 EdgeOne 将 `https://dreamvip.engtop.top/*` **301 跳转**到 `https://v.dreamvip.vip/*`（或保留 `dst.engtop.top` → `st.dreamvip.vip` 301 跳转，防止历史分享链接失效）。
3. **观察期（1–2 周）**：确认我方 EdgeOne 的 `dreamvip.engtop.top` 流量基本归零。
4. **最终清理**：
   - 从 `S3_PRI_BUCKET` 与 `S3_PUB_BUCKET` 的 CORS 规则中移除 `https://dreamvip.engtop.top`。
   - 从外部第三方白名单中移除 `dreamvip.engtop.top`。
   - 下线我方 EdgeOne 上的 `dreamvip.engtop.top` 与 `dst.engtop.top` 规则。

### 5.7 应急回滚方案

若切换 `v.dreamvip.vip` 当天发现异常（如 DNS 传播、证书、规则漏配）：

1. 将 `dream-backend-prod` 的 `AUTH_BASE_URL`、`CORS_ORIGIN`、`S3_PUB_PUBLIC_DOMAIN` 改回 `dreamvip.engtop.top` / `dst.engtop.top`。
2. 因为我方 EdgeOne 规则与旧 CORS 均保留着，用户访问 `https://dreamvip.engtop.top` 可**秒级恢复**。
3. 修复 `v.dreamvip.vip` EdgeOne 规则后，重新执行 §5.4–§5.5。
