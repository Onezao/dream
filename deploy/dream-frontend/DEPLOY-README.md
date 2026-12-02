# Dream Frontend (`dream-frontend`) 部署指南

本文档说明 Dream 前端应用（Vue 3 + Pinia + TDesign + Tailwind CSS）的构建产物结构、腾讯云 COS + EdgeOne 分级缓存发布流水线及本地预览方式。

---

## 1. 架构与域名策略

- **主站点域名**: `https://dream.engtop.top`（EdgeOne NS 接入模式，统一承载 SPA 壳层与 `/api/*` 反向代理）。
- **公共媒体加速域名**: `https://st.engtop.top`（复用现有 COS 存储桶 `engtop-st-1252740990`，`ap-beijing`，存放课程课件、头像等公开只读媒体）。
- **构建产物目录**: `dream-frontend/dist/`（由 `vue-tsc --noEmit && vite build` 生成，默认包含 `index.html`、`vite.svg` 与 `assets/`；若后续引入 `libs/` 或 `icons/`，流水线已通过 `[ -d ... ]` 防御式同步）。

### COS 分级缓存策略

| 目录 / 文件 | `Cache-Control` | 同步策略 | 说明 |
| :--- | :--- | :--- | :--- |
| `/` (`index.html`, `vite.svg`, `sw.js`, `manifest.webmanifest`) | `no-cache, no-store, must-revalidate` | 严格对比（不使用 `--size-only`） | 确保发版后终端立即感知入口更新 |
| `/assets/` (Vite Hash JS/CSS) | `public, max-age=8640000, immutable` | `--size-only` 快速同步 | 带 Content Hash，100 天强缓存 |
| `/libs/`、`/icons/`（可选） | `public, max-age=8640000, immutable` | 存在时同步 | 静态图标与第三方固定资产 |

---

## 2. Cloud Build 流水线与 Substitutions

配置文件位于 `deploy/dream-frontend/cloudbuild-scf.yaml`，**必须在项目根目录**执行：

```bash
gcloud builds submit --config deploy/dream-frontend/cloudbuild-scf.yaml . \
  --substitutions=\
_COS_BUCKET="your-dream-web-bucket",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="AKIDxxxxxxxx",\
_SECRET_VERSION="projects/YOUR_PROJECT_NUMBER/secrets/TENCENT_COS_SECRET_KEY/versions/latest"
```

### 参数说明

| Substitution 变量 | 默认值 / 占位符 | 说明 |
| :--- | :--- | :--- |
| `_COS_BUCKET` | `YOUR_FRONTEND_COS_BUCKET` | 存放前端静态文件的腾讯云 COS 桶名（静态网站开启或仅作 EdgeOne 源站） |
| `_COS_REGION` | `YOUR_COS_REGION` | COS 桶所在地域（如 `ap-guangzhou`、`ap-beijing`） |
| `_COS_ENDPOINT` | `https://cos.YOUR_COS_REGION.myqcloud.com` | COS S3 兼容 Endpoint（亦可使用 `https://cos.accelerate.myqcloud.com`） |
| `_COS_SECRET_ID` | `YOUR_COS_SECRET_ID` | 具备目标 COS 桶读写权限的腾讯云 SecretId |
| `_SECRET_VERSION` | `projects/YOUR_GCP_PROJECT_NUMBER/...` | GCP Secret Manager 中存放腾讯云 SecretKey 的版本路径 |
| `_VITE_API_BASE_URL` | `/api` | 预留构建期 API 基路径变量（当前前端源码默认采用相对路径 `/api` 走同域 EdgeOne 反代，供后续显式配置接入） |
| `_VITE_APP_BASE` | `/` | 预留 Vue Router `BASE_URL` 构建变量（当前源码默认固定为根路径 `/`） |
| `_VITE_ALLOWED_MEDIA_DOMAINS` | `dream.engtop.top,st.engtop.top` | 预留媒体域白名单构建变量（供后续显式媒体域校验接入） |

---

## 3. COS 存储桶注意事项

1. **静态网站与 SPA 回退**: 建议将 SPA 路由重写（无后缀路径重写为 `/index.html`）统一配置在 **EdgeOne 规则引擎**，避免 COS 默认错误页返回 `text/html` 掩盖真实 404 静态资源问题。
2. **MIME 与压缩**: 同步脚本不强行覆写 `Content-Encoding`，由 COS / EdgeOne 智能压缩自动下发 Brotli / Gzip。
3. **跨域（CORS）**: 前端与 `/api/*` 同域挂载在 `dream.engtop.top` 下，浏览器直传 COS（头像 / 凭证）的 CORS 规则需配置在 `engtop-st-1252740990` 与 `dream-private-1252740990` 上（详见 [deploy/README.md](../README.md)）。

---

## 4. 本地构建与预览

```bash
# 1. 类型检查 + 生产构建 + UI 合规门禁
npm run build --workspace=@topeetop/dream-frontend
npm run audit:ui --workspace=@topeetop/dream-frontend

# 2. 本地启动预览服务器（需先启动 dream-backend 监听 8070 端口）
npm run preview --workspace=@topeetop/dream-frontend -- --port 5173 --host 127.0.0.1
```

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*
