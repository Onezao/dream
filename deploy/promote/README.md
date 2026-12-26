# Dream 生产产物晋级指南 (`deploy/promote`)

本目录包含 2 套**纯产物同步（不从源码重新编译）**的 Google Cloud Build 流水线，用于将已通过测试验收的归档 zip 包按具体文件名晋级发布至客户正式环境：

| 文件 | 适用对象 | 核心流程 | 预计耗时 |
| :--- | :--- | :--- | :--- |
| [`cloudbuild-promote-scf.yaml`](./cloudbuild-promote-scf.yaml) | `dream-backend-prod`、`dream-worker-prod`、`delivery-server`、`task-relay`、`sse-server`（以及 `cron-scheduler-server` 代码部分） | 源 COS 下载 → 校验完整性与零 `.env`/`.npmrc` → 上传客户 COS → `tccli scf UpdateFunctionCode` | ~30–60 秒 |
| [`cloudbuild-promote-frontend.yaml`](./cloudbuild-promote-frontend.yaml) | `dream-frontend`（方案 A `APP_ENV=product` 归档包） | 源 COS 下载 → `unzip` → 校验 `manifest.webmanifest` 为 `product` → 分层 `aws s3 sync` 到客户前端 COS（严禁 `--delete`） | ~30–60 秒 |

> 完整临时正式环境搭建与备案后迁移方案见 [`docs/DEPLOYMENT_TEMP_PROD_AND_MIGRATION_PLAN.md`](../../docs/DEPLOYMENT_TEMP_PROD_AND_MIGRATION_PLAN.md)。

---

## 1. 一次性前置准备

### 1.1 开启前端 `product` 伴随归档

在现有测试触发器 **`cn-COS-dream--frontend`**（使用 `deploy/dream-frontend/cloudbuild-scf.yaml`）中新增归档桶与独立凭据变量：

- `_ARCHIVE_COS_BUCKET` = 你方归档 COS 桶名（可与后端/Worker 测试部署桶共用）。
- `_ARCHIVE_COS_SECRET_ID` = 归档桶所属腾讯云账号的 SecretId（与测试前端桶账号隔离）。
- `_ARCHIVE_SECRET_VERSION` = GCP Secret Manager 中存放归档桶 SecretKey 的完整版本路径（独立于 `_SECRET_VERSION`）。
- 若归档桶与测试前端桶地域不同，同步填写 `_ARCHIVE_COS_REGION` 与 `_ARCHIVE_COS_ENDPOINT`；同地域可留空自动继承。

开启后，每次测试构建日志末尾会直接打印可复制的目录与文件名：

```text
✅ Promote _SRC_OBJECT_DIR=dream-zip-repo/dream-frontend _ZIP_FILE_NAME=product_v0.1.70_1225132800.zip
```

后端与 Worker 测试构建同样会将 zip 归档至：

- 目录 `dream-zip-repo/dream-backend` → 文件 `<TAG_OR_VER>_<MMDDHHMMSS>.zip`
- 目录 `dream-zip-repo/dream-worker` → 文件 `<TAG_OR_VER>_<MMDDHHMMSS>.zip`

### 1.2 GCP Secret Manager 准备两份密钥

跨账号晋级中，源桶与客户目标桶的密钥在步骤级隔离（源步骤只读源密钥，目标步骤只读客户密钥）：

1. **我方源归档桶 SecretKey**：例如 `projects/<GCP_PROJECT_NUMBER>/secrets/TENCENT_SRC_COS_SECRET_KEY/versions/latest`
2. **客户部署子账号 SecretKey**：例如 `projects/<GCP_PROJECT_NUMBER>/secrets/CUSTOMER_DEPLOY_SECRET_KEY/versions/latest`

### 1.3 客户腾讯云权限检查

- 客户部署 CAM 子账号需具备：目标 COS 部署桶/前端桶读写权限 + 目标 SCF 函数的 `scf:UpdateFunctionCode` 权限。
- 客户账号需已开通默认服务角色 **`SCF_QcsRole`**，确保 SCF 能从同地域 COS 部署桶拉取 zip 包。

---

## 2. 使用 `cloudbuild-promote-scf.yaml`（SCF 后端与平台服务）

### 2.1 在 GCP 控制台配置手动触发器（推荐）

为每个正式 SCF 服务新建一个 **Manual Trigger（手动触发器）**，例如：
- `prod-SCF-dream--backend`
- `prod-SCF-dream--worker`
- `prod-SCF-dream--delivery`
- `prod-SCF-dream--task-relay`
- `prod-SCF-dream--sse`

将除 `_ZIP_FILE_NAME` 外的固定参数（包括 `_SRC_OBJECT_DIR`）写入触发器配置；**每次发版点击“运行”，仅需填入 `_ZIP_FILE_NAME`**。

### 2.2 Substitutions 参数说明

| 变量名 | 是否每次修改 | 示例 / 说明 |
| :--- | :---: | :--- |
| `_ZIP_FILE_NAME` | **每次必填** | 纯 zip 文件名（不含 `/` 与空格，必须以 `.zip` 结尾），如 `v0.1.70_1225124300.zip` |
| `_SRC_OBJECT_DIR` | 固定 | 源桶内目录路径（不含首尾 `/`），如 `dream-zip-repo/dream-backend`（留空表示源桶根目录） |
| `_SRC_COS_BUCKET` | 固定 | 我方源归档 COS 桶名 |
| `_SRC_COS_REGION` | 固定 | 源桶地域，默认 `ap-guangzhou` |
| `_SRC_COS_ENDPOINT` | 固定 | 源桶 S3 兼容 Endpoint，默认 `https://cos.ap-guangzhou.myqcloud.com` |
| `_SRC_COS_SECRET_ID` | 固定 | 我方源桶 SecretId（只读权限即可） |
| `_SRC_SECRET_VERSION` | 固定 | 我方源桶 SecretKey 的 GCP Secret Manager 版本路径 |
| `_DST_COS_BUCKET` | 固定 | 客户 SCF 部署 COS 桶名 |
| `_DST_COS_REGION` | 固定 | 客户部署桶地域，默认 `ap-guangzhou` |
| `_DST_COS_ENDPOINT` | 固定 | 客户部署桶 Endpoint，默认 `https://cos.ap-guangzhou.myqcloud.com` |
| `_DST_COS_SECRET_ID` | 固定 | 客户部署子账号 SecretId |
| `_DST_SECRET_VERSION` | 固定 | 客户部署子账号 SecretKey 的 GCP Secret Manager 版本路径 |
| `_DST_SCF_FUNCTION_NAME` | 固定 | 客户目标 SCF 函数名，如 `dream-backend-prod` |
| `_DST_SCF_REGION` | 固定 | 客户 SCF 所在地域（建议与 `_DST_COS_REGION` 一致） |
| `_DST_OBJECT_DIR` | 可选（默认空） | 留空时默认与 `_SRC_OBJECT_DIR` 一致；填写如 `prod/backend` 则上传至 `prod/backend/<_ZIP_FILE_NAME>` |

### 2.3 命令行直接触发示例

```bash
gcloud builds submit --no-source \
  --config deploy/promote/cloudbuild-promote-scf.yaml \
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

### 2.4 内置安全门禁

- 拒绝占位符、空值、含 `/` 或 `..` 的非法文件名，强制 `.zip` 后缀。
- `unzip -t` 校验压缩包完整性。
- 扫描压缩包内文件列表：发现任何 `.env`、`.env.*` 或 `.npmrc` 立即红构建中断，防止测试环境凭据泄露至客户正式环境。

> **关于 `cron-scheduler-server`**：代码 zip 可走本流水线，但 `cron-jobs.json` / `tenants.json` / `queues.json` 包含环境专属 URL 与 PSK，必须为客户环境单独渲染挂载，切勿直接复用测试环境 JSON。

---

## 3. 使用 `cloudbuild-promote-frontend.yaml`（前端 `product` 归档包）

### 3.1 在 GCP 控制台配置手动触发器（推荐）

新建手动触发器 **`prod-COS-dream--frontend`**，固化源桶、`_SRC_OBJECT_DIR=dream-zip-repo/dream-frontend` 与客户前端桶参数；**每次发版仅录入 `_ZIP_FILE_NAME`**。

### 3.2 Substitutions 参数说明

| 变量名 | 是否每次修改 | 示例 / 说明 |
| :--- | :---: | :--- |
| `_ZIP_FILE_NAME` | **每次必填** | 前端 `product` 归档纯文件名，如 `product_v0.1.70_1225132800.zip` |
| `_SRC_OBJECT_DIR` | 固定 | 源桶内目录路径，默认 `dream-zip-repo/dream-frontend` |
| `_SRC_COS_BUCKET` / `_SRC_COS_REGION` / `_SRC_COS_ENDPOINT` | 固定 | 我方源归档 COS 桶信息 |
| `_SRC_COS_SECRET_ID` / `_SRC_SECRET_VERSION` | 固定 | 我方源桶只读凭据 |
| `_DST_COS_BUCKET` / `_DST_COS_REGION` / `_DST_COS_ENDPOINT` | 固定 | 客户前端静态桶（`dream-web-prod-*`）信息 |
| `_DST_COS_SECRET_ID` / `_DST_SECRET_VERSION` | 固定 | 客户部署子账号凭据 |

### 3.3 命令行直接触发示例

```bash
gcloud builds submit --no-source \
  --config deploy/promote/cloudbuild-promote-frontend.yaml \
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

### 3.4 内置防呆与缓存策略

- **产品身份强校验**：解压后校验 `index.html`、`sw.js`、`manifest.webmanifest` 齐全，且 `manifest.webmanifest` 中 **`id == "/dream-product/"`** 且 **`name == "Dream 教务排课"`**；误传 `test` 包将直接失败中断。
- **敏感文件拦截**：禁止包内存在 `.env*` / `.npmrc`。
- **分级缓存与零删除**：
  - 根入口（`index.html`、`sw.js`、`manifest.webmanifest`、`vite.svg`、`workbox-*.js`）：严格对比 + `no-cache, no-store, must-revalidate`。
  - `/assets/`、`/libs/`、`/icons/`：`--size-only` + `public, max-age=8640000, immutable`。
  - 全程**不带 `--delete`**，确保已安装 PWA 在滚动更新与回滚窗口内旧资源不丢失。

---

## 4. 快速回滚

由于历史归档 zip 均保留在源归档桶中：

- **SCF 回滚**：重新运行对应手动触发器，把 `_ZIP_FILE_NAME` 填回上一个稳定版本的 zip 文件名即可。
- **前端回滚**：重新运行 `prod-COS-dream--frontend`，把 `_ZIP_FILE_NAME` 填回上一个稳定版本的 `product_*.zip` 文件名即可（仍保留带 PWA 的构建，严禁直接删除桶内 `sw.js`；如需退役 SW，见 [`deploy/dream-frontend/DEPLOY-README.md` §5](../dream-frontend/DEPLOY-README.md)）。

---

## 5. 常见报错速查

| 报错现象 | 常见原因与处理 |
| :--- | :--- |
| `Product identity gate failed` | 传入了 `test` 环境的前端包，请确认 `_ZIP_FILE_NAME` 以 `product_` 开头且来自 `_ARCHIVE_COS_BUCKET` |
| `_ZIP_FILE_NAME must be a plain filename` | `_ZIP_FILE_NAME` 混入了目录斜杠 `/`，目录请填在 `_SRC_OBJECT_DIR`，文件名只填 `xxx.zip` |
| `sensitive file(s) found inside zip` | 源测试 zip 打入了 `.env` 或 `.npmrc`，请先修正源构建再重新归档 |
| `Download-From-Source-COS` 404 / 403 | 检查 `_SRC_OBJECT_DIR` 与 `_ZIP_FILE_NAME` 拼写（不要多写桶名），或确认 `_SRC_COS_SECRET_ID` 对源桶有读权限 |
| `Update-Target-SCF` 权限错误 / 拉包失败 | 确认客户部署子账号具备 `scf:UpdateFunctionCode`，且客户账号已开通 `SCF_QcsRole` 并与 `_DST_COS_BUCKET` 同地域 |

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*
