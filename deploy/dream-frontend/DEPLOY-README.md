# Dream Frontend (`dream-frontend`) 部署指南

本文档说明 Dream 前端应用（Vue 3 + Pinia + TDesign + Tailwind CSS）的构建产物结构、腾讯云 COS + EdgeOne 分级缓存发布流水线及本地预览方式。

---

## 1. 架构与域名策略

- **测试环境入口**: `https://dream.engtop.top`（EdgeOne NS 接入模式，统一承载 SPA 壳层与 `/api/*` 反向代理）。
- **生产环境入口**: `https://www.dreamvip.vip`（**拟定，待确认**；上线前以产品/运维最终确认域名为准，不得直接沿用测试域名发布）。
- **公共媒体加速域名**: `https://st.engtop.top`（复用现有 COS 存储桶 `engtop-st-1252740990`，`ap-beijing`，存放课程课件、头像等公开只读媒体）。
- **构建产物目录**: `dream-frontend/dist/`（由 `vue-tsc --noEmit && vite build` 生成，包含 `index.html`、`vite.svg`、`sw.js`、`manifest.webmanifest`、根 `workbox-<hash>.js`、`assets/` 与 `icons/`）。
- **构建环境标识**: 必须在构建时注入 `APP_ENV=test` 或 `APP_ENV=product`；缺失或非法值时 Vite 直接构建失败，不允许产出环境标识不明的产物。

### 双环境发布检查清单

| 维度 | 测试环境 | 生产环境 | 发布前确认 |
| :--- | :--- | :--- | :--- |
| 入口域名 | `dream.engtop.top` | `www.dreamvip.vip`（待确认） | Host 与 `APP_ENV` 匹配 |
| `APP_ENV` | `test` | `product` | 在 `dist/assets/*.js` 中核对编译期注入值，或启动目标构建核对横幅（测试有、生产无） |
| manifest id | `/dream-test/` | `/dream-product/` | 两个环境安装实例互不覆盖 |
| 安装名称 / 短名 | `Dream 测试` / `Dream Test` | `Dream 教务排课` / `Dream` | 测试名含“测试”，生产名不含 |
| 图标 | 琥珀色 + 测试标识，`pwa-*-test-v1.png` | 品牌蓝，`pwa-*-v1.png` | 文件一眼可区分且带版本后缀 |
| 主题色 | `#f59e0b` | `#0f172a` | `theme-color` 与 manifest 一致 |
| 静态资源桶 | 测试专用 COS bucket | 生产专用 COS bucket | 凭据、桶名不得交叉 |
| 后端函数 | 测试 SCF 函数 | 生产 SCF 函数 | `/api/*` 回源目标正确 |
| 数据库 | 独立测试库 | 生产库（独立凭据） | 测试操作绝不写入生产数据 |
| 应用内标识 | 顶栏常驻“测试环境 · 数据仅用于验证” | 无横幅 | 检查登录页、首页、「我的」页 |

发布步骤：

1. 按目标环境通过 `--substitutions=_APP_ENV=test` 或 `_APP_ENV=product` 构建；`cloudbuild-scf.yaml` 已把该 substitution 注入 Build-Frontend 步骤的 `APP_ENV`。
2. 核对 `dist/manifest.webmanifest` 中的名称、图标、主题色，并在 `dist/assets/*.js` 中核对编译期 `APP_ENV` 字面量，或启动该构建核对顶栏横幅（测试环境有、生产环境无）；`dist/index.html` 只包含版本化图标链接，不能据此确认 `APP_ENV`。
3. 按域名分别应用等价 EdgeOne 规则：根目录 no-cache（含 `workbox-*.js`）、`/assets/` 长缓存、`/api/*` 不缓存；禁止用 SPA 壳吞掉接口 404。
4. 静态同步按下方缓存表执行；发布后在两个环境分别验证安装引导与版本更新入口。

### COS 分级缓存策略

| 目录 / 文件 | `Cache-Control` | 同步策略 | 说明 |
| :--- | :--- | :--- | :--- |
| `/` (`index.html`, `vite.svg`, `sw.js`, `manifest.webmanifest`, `workbox-<hash>.js`) | `no-cache, no-store, must-revalidate` | 严格对比（不使用 `--size-only`） | 确保发版后终端立即感知入口与 SW 更新 |
| `/assets/` (Vite Hash JS/CSS) | `public, max-age=8640000, immutable` | `--size-only` 快速同步 | 带 Content Hash，100 天强缓存 |
| `/libs/`、`/icons/`（可选） | `public, max-age=8640000, immutable` | 存在时同步 | 静态图标与第三方固定资产 |

> **EdgeOne 规则必须覆盖 Workbox helper**：构建除根 `sw.js` 外还会输出根 `workbox-<hash>.js` 辅助文件。`deploy/README.md` 的 `rule-dream-shell` 已使用精确规则 `^/(index\.html|sw\.js|manifest\.webmanifest|vite\.svg|workbox-[A-Za-z0-9_-]+\.js)$` 将其纳入根目录 no-cache；测试与生产域名必须配置等价规则，禁止新旧 `sw.js` 与旧 helper 混用。

### 图标命名与 COS 同步

- `public/icons/` 下图标文件名必须包含**环境 + 尺寸 + 版本**后缀：测试 `pwa-192-test-v1.png` / `pwa-512-test-v1.png` / `apple-touch-test-v1.png`，生产 `pwa-192-v1.png` / `pwa-512-v1.png` / `apple-touch-v1.png`。图标内容或版本变更时同步递增版本后缀，禁止复用同名文件覆盖。
- 根目录入口文件（含 `sw.js`、`manifest.webmanifest`、`workbox-<hash>.js`）使用严格对比同步，**不使用 `--size-only`**；`/assets/`、`/libs/`、`/icons/` 使用 `--size-only` 快速同步。
- 任何 `aws s3 sync` 均**不得带 `--delete`**：已安装 PWA 的旧清单/图标引用需要在滚动更新与回滚窗口内继续可取，删除会造成白屏或图标丢失。

---

## 2. Cloud Build 流水线与 Substitutions

配置文件位于 `deploy/dream-frontend/cloudbuild-scf.yaml`，**必须在项目根目录**执行：

```bash
gcloud builds submit --config deploy/dream-frontend/cloudbuild-scf.yaml . \
  --substitutions=\
_APP_ENV="test",\
_COS_BUCKET="your-dream-web-bucket",\
_COS_REGION="ap-guangzhou",\
_COS_ENDPOINT="https://cos.ap-guangzhou.myqcloud.com",\
_COS_SECRET_ID="AKIDxxxxxxxx",\
_SECRET_VERSION="projects/YOUR_PROJECT_NUMBER/secrets/TENCENT_COS_SECRET_KEY/versions/latest"
```

### 参数说明

| Substitution 变量 | 默认值 / 占位符 | 说明 |
| :--- | :--- | :--- |
| `_APP_ENV` | `YOUR_APP_ENV` | 必须为 `test` 或 `product`，注入 Build-Frontend 的 `APP_ENV`；占位值会让 Vite 构建失败，防止误发 |
| `_COS_BUCKET` | `YOUR_FRONTEND_COS_BUCKET` | 存放前端静态文件的腾讯云 COS 桶名（静态网站开启或仅作 EdgeOne 源站） |
| `_COS_REGION` | `YOUR_COS_REGION` | COS 桶所在地域（如 `ap-guangzhou`、`ap-beijing`） |
| `_COS_ENDPOINT` | `https://cos.YOUR_COS_REGION.myqcloud.com` | COS S3 兼容 Endpoint（亦可使用 `https://cos.accelerate.myqcloud.com`） |
| `_COS_SECRET_ID` | `YOUR_COS_SECRET_ID` | 具备目标 COS 桶读写权限的腾讯云 SecretId |
| `_ARCHIVE_COS_BUCKET` | `""`（可选） | 伴随归档 `APP_ENV=product` zip 包的目标 COS 桶名；留空时跳过归档（向后兼容）。配置后会在同次构建中复用 `node_modules` 额外执行 `APP_ENV=product npx vite build --outDir dist-product`，校验 `manifest.webmanifest` 后打包上传至 `dream-zip-repo/dream-frontend/product_<TAG_OR_VER>_<MMDDHHMMSS>.zip` |
| `_ARCHIVE_COS_REGION` | `""`（可选） | 归档桶所在地域；留空时自动继承 `_COS_REGION` |
| `_ARCHIVE_COS_ENDPOINT` | `""`（可选） | 归档桶 COS S3 Endpoint；留空时自动继承 `_COS_ENDPOINT` |
| `_ARCHIVE_COS_SECRET_ID` | `""`（跨账号必填） | 归档桶所属腾讯云账号的 SecretId（启用 `_ARCHIVE_COS_BUCKET` 时必填） |
| `_ARCHIVE_SECRET_VERSION` | `projects/YOUR_GCP_PROJECT_NUMBER/...` | GCP Secret Manager 中存放归档桶 SecretKey 的版本路径（独立于 `_SECRET_VERSION`；触发器中需填写有效 Secret 版本路径） |
| `_SECRET_VERSION` | `projects/YOUR_GCP_PROJECT_NUMBER/...` | GCP Secret Manager 中存放腾讯云 SecretKey 的版本路径 |
| `_VITE_API_BASE_URL` | `/api` | 预留构建期 API 基路径变量（当前前端源码默认采用相对路径 `/api` 走同域 EdgeOne 反代，供后续显式配置接入） |
| `_VITE_APP_BASE` | `/` | 预留 Vue Router `BASE_URL` 构建变量（当前源码默认固定为根路径 `/`） |
| `_VITE_ALLOWED_MEDIA_DOMAINS` | `dream.engtop.top,st.engtop.top` | 预留媒体域白名单构建变量（供后续显式媒体域校验接入） |

### 跨账号 / 正式环境产物晋级（不从源码重编）

若测试触发器已配置 `_ARCHIVE_COS_BUCKET`，构建日志末尾会输出：

```text
✅ Promote _SRC_OBJECT_DIR=dream-zip-repo/dream-frontend _ZIP_FILE_NAME=product_v0.1.70_1225132800.zip
```

发客户正式环境时，无需从源码重新编译，直接使用 [`deploy/promote/cloudbuild-promote-frontend.yaml`](../promote/cloudbuild-promote-frontend.yaml) 填入 `_ZIP_FILE_NAME` 即可完成下载、解压、`product` 身份防呆校验与分层同步（详见 [`deploy/promote/README.md`](../promote/README.md)）。

---

## 3. COS 存储桶注意事项

1. **静态网站与 SPA 回退**: 建议将 SPA 路由重写（无后缀路径重写为 `/index.html`）统一配置在 **EdgeOne 规则引擎**，避免 COS 默认错误页返回 `text/html` 掩盖真实 404 静态资源问题。
2. **MIME 与压缩**: 同步脚本不强行覆写 `Content-Encoding`，由 COS / EdgeOne 智能压缩自动下发 Brotli / Gzip。
3. **跨域（CORS）**: 前端与 `/api/*` 同域挂载在 `dream.engtop.top` 下，浏览器直传 COS（头像 / 凭证）的 CORS 规则需配置在 `engtop-st-1252740990` 与 `dream-private-1252740990` 上（详见 [deploy/README.md](../README.md)）。

---

## 4. 本地构建与预览

```bash
# 1. 类型检查 + 生产构建 + UI 合规门禁（按目标环境选择 APP_ENV）
APP_ENV=test npm run build --workspace=@topeetop/dream-frontend
npm run audit:ui --workspace=@topeetop/dream-frontend

# 2. 本地启动预览服务器（需先启动 dream-backend 监听 8070 端口；与上方构建产物保持同一环境标识）
APP_ENV=test npm run preview --workspace=@topeetop/dream-frontend -- --port 5173 --host 127.0.0.1
```

## 5. 回滚（含 Service Worker 退役）

- **优先回滚到仍然带 PWA 的构建**：保留 `sw.js`、`manifest.webmanifest` 与版本化图标，让浏览器继续按正常更新流程切换，风险最低。
- **若必须回滚到没有 SW 的旧构建**：先发布一个 kill-switch `sw.js` 到原根路径，待其激活并接管页面后，再部署旧壳层。**绝不直接删除 `sw.js`**：已安装的老 SW 会继续控制页面、保留旧缓存，且没有自清理入口。
- kill-switch SW 必须：`install` 中 `skipWaiting()`；`activate` 中 `clients.claim()`、`registration.unregister()`，并且**只删除** `dream-*` 与 `workbox-precache-*` 缓存，不触碰登录态、语言偏好、L3/IndexedDB 或其他业务缓存；随后通知已打开的窗口重新加载当前地址。

```js
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('dream-') || key.startsWith('workbox-precache-'))
          .map((key) => caches.delete(key))
      );
      await self.registration.unregister();
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) client.navigate(client.url);
    })()
  );
});
```

- 部署顺序：kill-switch `sw.js`（no-cache）→ 确认新 SW 已激活并接管 → 部署旧壳层 → 保留 `manifest.webmanifest` 与图标至少一个发布周期/7 天 → 确认没有受控客户端后再考虑清理。
- 回滚期间继续遵守根目录 no-cache、`/assets/` 100 天 immutable、接口零缓存的规则；不要因为回滚放宽缓存策略。

---

> *(c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.*
