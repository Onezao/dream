/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — 横切底座：基础设施与共享引擎 (Shared Foundations: Storage, Config, Caching, Pattern D & Audit/Relay)

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联架构基准** | [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [BUSINESS_RULES.md](../BUSINESS_RULES.md) |
| **关联需求 / 规范** | 横跨 M0–M5 全模块公共能力 ｜ [SYSTEM_CONFIG_PARAMETERS_CANDIDATES.md](../SYSTEM_CONFIG_PARAMETERS_CANDIDATES.md) ｜ [DESIGN.md](../../DESIGN.md) ｜ [s3-upload-guide.md](../../../packages/docs/s3-upload-guide.md) |
| **关联已落地 TDD** | [m0a_auth_and_roles.md](./m0a_auth_and_roles.md) ｜ [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md) ｜ [m1a_student_profile.md](./m1a_student_profile.md) |
| **文档状态** | 已评审定稿 (Approved) |
| **创建与更新日期** | 2026-12-02 (完成公私双桶物理隔离与跨地域 COS 升级定稿：拆分为 `S3_PUB_*` 与 `S3_PRI_*` 双独立 `S3Client` 配置及 `*_CIPHER` 解密、`normalizeS3Endpoint` 防止 Virtual-Hosted 双桶前缀、`FileStorageService` 双客户端隔离 + 单次 Fail-Closed 鉴权、`AvatarUploadService` 共享注入去冗余) |

---

## 1. 背景与上下文 (Context)

Dream 系统在 [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 中确立了 `dream-core` 的 6 层无环依赖分层（`L0 db` ← `L1 shared/identity/notification` ← `L2 master-data` ← `L3 orders/scheduling` ← `L4 settlement` ← `L5 workflows`）。当前仓库已在 M0A 落地了若干局部实现，但尚未抽象为可供 M1–M5 全域复用的标准底座：
- **媒体直传现状碎片化**：[AvatarUploadService.ts](../../dream-core/src/modules/identity/AvatarUploadService.ts) 仅支持 `dream/accounts/avatars/` 公开前缀的头像 `PUT` 预签名直传，[file.ts](../../dream-frontend/src/api/file.ts) 与 [avatarCrop.ts](../../dream-frontend/src/utils/avatarCrop.ts) 虽已具备 `POST /api/dream/v1/files/upload-url` 调用与 Canvas WebP 压缩能力，但尚缺**敏感凭证/私有二维码私密隔离桶（禁走公开 CDN、需鉴权签发短时效 `GetObject` URL）**以及**课件/风采照/视频/PDF 的统一白名单管道**；
- **服务端缓存与动态运营配置缺失公共载体**：[IdentityContextService.ts](../../dream-core/src/modules/identity/IdentityContextService.ts) 内置了整点分钟级目录缓存与 `single-flight` 防击穿逻辑，但未提取为通用 `MinuteBucketCache<T>`；同时 `dream.system_configs` 键值表及冷启动永久锁定的**全局 4 周轮次基准周一（`E`，UTC+8）**计算引擎尚未落盘；
- **端侧 PWA Pattern D 增量同步引擎尚未成型**：[l3Cache.ts](../../dream-frontend/src/utils/l3Cache.ts) 仅提供基础 `snapshots` 键值读写与按 `accountId` 清空，尚未支持 [TDD_STANDARDS.md §2.1a](../TDD_STANDARDS.md#21a-pwa-端侧增量缓存与离线只读协议规范-pattern-d) 要求的 `(created_at, id)` / `(updated_at, id)` Keyset 复合游标增量拉取、`90 天 / 2,000 条` 事务级滑动淘汰与离线只读状态条协议；
- **静默审计与异步任务协议待标准化**：[AuditLogMapper.ts](../../dream-core/src/db/AuditLogMapper.ts) 仅有 `append()`，缺少字段级 Diff 辅助与 Keyset 只读排查接口；TaskRelay 投递协议分散在插件配置中，需统一幂等键、原始 JSON Payload 与 `trace_id` 透传契约。

本底座（`infra_shared_foundations`）位于 `L1 dream-core/src/modules/shared/` 与对应接入层，为下游所有业务 TDD 提供**唯一、可复用、零循环依赖**的基础设施标准契约。

> [!IMPORTANT]
> **封板准出条件 (Sealing Exit Criteria)**：在正式作为 M1–M5 唯一冻结契约前，必须完成三项闭环验证：① 在 `env.config.ts` 与 `FileStorageService` 落地物理独立私有桶 `S3_PRI_BUCKET` 隔离（已拍板）；② `CycleAnchorCalculator` 通过 6 条黄金向量单测且落盘 DB `CHECK` 约束；③ 至少使用 1 个真实 D1 消费者（如 M2B 清退流水）与 1 个真实 D2 消费者（如 M3B 出勤异常）验证 `KeysetSyncHelper` 与 `FileAccessGuardPort` 无需破坏性返工。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 正在解决的核心痛点
1. **敏感业务文件公开泄露风险**：购课凭证、周转账水单、退款/清退截图、老师私域 ClassIn 二维码若与头像混用 `S3_PUB_PUBLIC_DOMAIN` 公开前缀，任何知晓 URL 的匿名用户均可直接读取（违反 `TDD_STANDARDS.md §3.6`）。
2. **业务参数硬编码与周期计算口径漂移**：临时课可约天数、家长请假/挪位截止时限、续费逾期小时数及全局 4 周轮次锚点若散落在 M1B/M2A/M3A/M3D/M5B 各自实现，极易出现各模块周序/下一轮首日算不一致的线上事故。
3. **重流水页面重复造轮子与移动端配额溢出**：M2B 清退流水、M3B 经办记录/出勤异常/授课历史、全实体状态流转历史均需走 Pattern D（离线只读 + 本地 0ms 筛选排序），若无统一的 Keyset 服务端基座与 IndexedDB 滑动淘汰引擎，将导致各模块接口格式分裂或无限拉全库引发移动端崩溃。
4. **重复开发基础设施引发耦合与规范漂移**：各垂直模块若各自写 S3 Client、各自写 `setInterval` 缓存或裸写 TaskRelay HTTP 调用，将破坏 Serverless 安全红线与 C-S-M 分层原则。

### 2.2 为什么必须现在解决？
- **前置依赖锁死**：按照 [TECHNICAL_MODULE_ARCHITECTURE.md §6](../TECHNICAL_MODULE_ARCHITECTURE.md#6-推荐-tdd-编写与研发落地顺序)，后续 M0、M1B、M1C/M1E、M2、M3、M4、M5 全部依赖本底座的 4 个能力模块；先封板横切底座，可让后续每份业务 TDD 精简 30% 以上重复篇幅并保持契约 100% 一致。

### 2.3 不解决的代价 (Impact of NOT Solving)
- 敏感付款凭证与二维码直接暴露在公网 CDN，造成严重隐私与合规漏洞；
- `4 周轮次首日` 计算逻辑若在 M1B 预约调价与 M2A 周一 `08:30` 自动续费之间差 1 天，会导致老师涨价生效日错位、续费算价错误；
- 客户端用 `Date.now()` 或单字段 `id > lastId` 做 `VARCHAR(12)` 游标同步会漏数据或死循环。

---

## 3. 范围边界 (Scope)

### ✅ 本期必须交付 (In Scope - V1)
1. **S3/R2 统一预签名直传与双桶隔离引擎 (`FileStorageService` + `/api/dream/v1/files/*`)**：
   - 统一公开前缀（`public/...`）与私有前缀（`private/...`，禁用公开域名直出）；
   - 按 `bizType` 严格强制后缀/MIME 白名单、大小上限及客户端前置 WebP 压缩基线；
   - 提供 `POST /api/dream/v1/files/upload-url`（`PUT` 预签名 `300s`）与 `POST /api/dream/v1/files/read-url`（或经 `FileAccessPort` 校验权限后签发 `60–300s` `GetObjectCommand` 临时读取链接）。
2. **无定时器整点分钟缓存与动态运营配置 (`MinuteBucketCache<T>` + `dream.system_configs` + `SystemConfigService`)**：
   - 抽象通用 `MinuteBucketCache<T>`（Serverless 安全，零 `setInterval`/`setTimeout`）；
   - 新增 `dream.system_configs` DDL 与 `SystemConfigMapper`、`SystemConfigService`；
   - 开放 P0 Top 5 动态运营参数给唯一「永久主管理员」维护（`GET/PUT /api/dream/v1/admin/configs`，强制 `requirePermanentMasterAdmin` + `verifyActiveAccount` + 审计留痕），并固化“仅对新单据/新操作生效、不追溯历史”铁律；
   - 内置冷启动永久只读锁定的 **`CycleAnchorCalculator`（全局 4 周轮次锚点计算器，锚定 `UTC+8`）**。
3. **PWA Pattern D Keyset 增量同步引擎 (`KeysetPagination` + `dream_pwa_l3_db` v2)**：
   - 后端统一 `KeysetSyncQuerySchema` / `KeysetSyncResponseSchema`（支持 `D1 (created_at, id)` 与 `D2 (updated_at, id)` 元组游标 + `limit + 1` 探针）；
   - 前端升级 `l3Cache.ts` 与新增 `utils/l3Sync/`（IndexedDB `dream_pwa_l3_db` v2 多 store 事务读写、`90 天 / 2,000 条` 滑动淘汰、`[accountId, roleScope, storeKey]` 分区隔离、断网降级只读横幅组件）。
4. **后台静默合规审计辅助与 TaskRelay 标准封装 (`AuditHelper` + `TaskRelayDispatcher`)**：
   - 统一 `computeFieldDiff` 工具（仅字段实际变化才写 `dream.audit_logs`）与透传 `telemetryContext` `trace_id`；
   - 统一 `@topeetop/task-relay-client` 调用协议（原始 JSON Payload $\le 200\text{KB}$、`idempotencyKey`、`x-trace-id`、SSRF 队列白名单与回调防重守卫）。

### ❌ 本期明确不做 (Out of Scope - V1)
- 不实现 SSE 信令总线与 `home-badges`（已由 [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md) 独立封板）；
- 不实现业务级站内通知主表 `dream.notifications` 与邮件模板（归属 `m4_notification_center.md`）；
- 不在管理后台开放 `global_4week_anchor_monday` 的任何在线修改入口（一经初始化即永久锁定，防止全校周序错乱）；
- 不支持文件分片断点续传（视频上限 50MB、图片经浏览器转 WebP 后 $< 1\text{MB}$，单次 `PUT` 直传即可稳定完成）。

### 🔮 未来规划与演进 (Future Considerations - V2+)
- 若全平台单实例部署扩展至多节点且动态配置需要亚秒级同步，可在 `MinuteBucketCache` 之上叠加基于 PostgreSQL `LISTEN/NOTIFY` 或轻量版本号校对的主动失效信号（当前 0–60 秒整点自然对齐已满足运营参数调整场景）；
- 对留存超过 1–2 年的 `dream.audit_logs` 按自然年归档至冷存分区表。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 架构全景与分层职责（严格对齐 C-S-M 与无环 DAG）

```mermaid
flowchart TB
    subgraph FE["dream-frontend (表现层)"]
        FE_Media["components/media/ + utils/avatarCrop.ts<br/>(vue-cropper 256x256 WebP / 768px / 1024px / QR原图)"]
        FE_L3["utils/l3Sync/ + utils/l3Cache.ts<br/>(dream_pwa_l3_db v2: 90d/2000条滑动淘汰 + 离线横幅)"]
        FE_Cfg["views/admin/SystemConfigView.vue<br/>(P0 Top 5 动态配置页)"]
    end

    subgraph BE["dream-backend (接入与编排层)"]
        BE_Files["files.routes.ts -> FileController<br/>(POST /files/upload-url & POST /files/read-url)"]
        BE_Cfg["admin.routes.ts -> AdminConfigController<br/>(GET/PUT /admin/configs · 永久主管理员)"]
        BE_Relay["internal/task-relay callbacks<br/>(幂等校验 + completeTask)"]
    end

    subgraph Core["dream-core L1 shared/ (核心引擎层)"]
        C_Storage["FileStorageService (S3Client + Presigner + 公开/私有桶分流)"]
        C_Cache["MinuteBucketCache<T> (无定时器整点分钟缓存 + single-flight)"]
        C_Config["SystemConfigService (P0校验 + 默认兜底 + 审计)"]
        C_Cycle["CycleAnchorCalculator (UTC+8 E + 28*k 确定性轮次计算)"]
        C_Keyset["KeysetSyncHelper (D1/D2 元组游标 + 90d截断 + Zod契约)"]
        C_Audit["AuditHelper (computeFieldDiff + trace_id 透传)"]
        C_Relay["TaskRelayDispatcher (raw JSON + idempotencyKey + 200KB限制)"]
    end

    subgraph DB["L0 Data Access & Infra"]
        M_Cfg["SystemConfigMapper (dream.system_configs)"]
        M_Audit["AuditLogMapper (dream.audit_logs)"]
        S3["S3 / Cloudflare R2 (Public Prefix + Private Prefix)"]
        TR["TaskRelay Service"]
    end

    FE_Media -. "1. 申请PUT/GET签名" .-> BE_Files
    FE_Media -. "2. 二进制直传" .-> S3
    FE_L3 -. "Keyset增量拉取" .-> BE
    FE_Cfg -. "HTTP" .-> BE_Cfg

    BE_Files --> C_Storage
    BE_Cfg --> C_Config
    C_Storage --> S3
    C_Config --> C_Cache
    C_Config --> M_Cfg
    C_Config --> C_Audit
    C_Audit --> M_Audit
    C_Relay --> TR
```

---

### 4.2 核心架构时序流向图 (Mermaid Sequence Diagrams)

#### 4.2.1 敏感私有文件 S3 双桶直传与鉴权读取流
```mermaid
sequenceDiagram
    autonumber
    actor User as 班长 / 家长 / 老师
    participant FE as dream-frontend (Canvas/vue-cropper)
    participant API as dream-backend (/files/upload-url & /read-url)
    participant Svc as FileStorageService (dream-core)
    participant S3 as S3 / R2 (Public & Private Prefixes)

    Note over User,FE: 1. 选图免限制原图大小，浏览器端压缩转码
    User->>FE: 选择凭证原图 (不限原始体积)
    FE->>FE: URL.createObjectURL -> Canvas 等比缩放 <=1024px 导出 image/webp
    FE->>API: POST /api/dream/v1/files/upload-url { bizType: "transfer_proof", contentType: "image/webp", contentLength }
    API->>API: JwtAuthHook + Zod Fail-Fast 校验白名单与上限
    API->>Svc: createUploadUrl(accountId, input)
    Svc->>Svc: 判定 isPrivate=true -> 生成 private/dream/transfers/proofs/{yyyy}/{mm}/{id}.webp
    Svc->>S3: PutObjectCommand 预签名 (expiresIn=300s, 锁定 ContentType)
    Svc-->>API: { uploadUrl, key, isPrivate: true, publicUrl: null, expiresInSeconds: 300 }
    API-->>FE: 200 OK
    FE->>S3: PUT uploadUrl (Header 仅带 Content-Type: image/webp)
    S3-->>FE: 200 OK
    FE->>API: 提交业务单据仅传相对 key

    Note over User,S3: 2. 鉴权查看私有敏感凭证 (禁止公开域名)
    User->>API: POST /api/dream/v1/files/read-url { key, resourceType, resourceId }
    API->>API: JwtAuthHook + 业务归属/角色权限校验 (IDOR 防线)
    API->>Svc: createPrivateReadUrl(key)
    Svc->>S3: GetObjectCommand 预签名 (expiresIn=180s)
    Svc-->>API: { readUrl, expiresInSeconds: 180 }
    API-->>User: 200 OK (短时效签名直读)
```

#### 4.2.2 Pattern D 端侧增量同步与滑动淘汰流
```mermaid
sequenceDiagram
    autonumber
    actor Client as PWA 前端 (l3SyncEngine)
    participant IDB as IndexedDB (dream_pwa_l3_db v2)
    participant API as 业务增量同步接口 (Mode D)
    participant Mapper as dream-core *Mapper (PostgreSQL)

    Client->>IDB: 读取本地分区快照 + sync_cursors[accountId::roleScope::storeKey]
    IDB-->>Client: 返回本地缓存 (0ms 立即渲染首屏)
    alt 处于离线态 (!navigator.onLine)
        Client->>Client: 顶部展示「离线只读 · 已同步至 YYYY-MM-DD HH:mm」
    else 在线静默增量追平
        loop hasMore === true
            Client->>API: GET ?cursorTs=...&cursorId=...&limit=200
            Note over API,Mapper: 服务端无游标冷启动时自动截断 windowDays=90 & maxItems=2000
            API->>Mapper: SELECT ... WHERE scope_filter AND (ts_col, id) > ($1, $2) ORDER BY ts_col ASC, id ASC LIMIT 201
            Mapper-->>API: rows (limit + 1)
            API->>API: DTO 脱敏与角色裁剪 (剔除 PII/敏感内部单价)
            API-->>Client: { items, nextCursor, hasMore, serverTime }
            Client->>IDB: 单事务写入 rows + 更新 sync_cursor + 清理超 90天/2000条 最旧记录
        end
    end
```

---

### 4.3 核心 API 契约设计 (API Contracts & Shared Zod Schemas)

#### 4.3.1 统一文件预签名接口（收敛并升级现有 `/files/upload-url`）

| 接口端点 (Endpoint) | HTTP 方法 | 权限守卫 | 请求 Schema (Zod) | 响应数据格式 |
|---|---|---|---|---|
| `/api/dream/v1/files/upload-url` | `POST` | `authenticateAndResolveProfile` | `CreateFileUploadUrlSchema` | `200 OK ({ data: FileUploadUrlDto })` |
| `/api/dream/v1/files/read-url` | `POST` | `authenticateAndResolveProfile` + 业务归属校验 | `CreatePrivateReadUrlSchema` | `200 OK ({ data: FileReadUrlDto })` |
| `/api/dream/v1/admin/configs` | `GET` | `requireRole(['admin'])` | - | `200 OK ({ data: SystemConfigItemDto[] })` |
| `/api/dream/v1/admin/configs/:key` | `PUT` | `requirePermanentMasterAdmin` + `verifyActiveAccount` | `UpdateSystemConfigSchema` | `200 OK ({ data: SystemConfigItemDto })` |

```typescript
// dream-core/src/modules/shared/shared.types.ts
import { z } from 'zod';

/**
 * 全站统一文件业务类型字典与公私桶隔离策略
 * - public 前缀允许返回 publicUrl (CDN)；private 前缀严禁返回 publicUrl，且优先落入独立私有桶 S3_PRI_BUCKET
 */
export const FILE_BIZ_POLICY_MAP = {
  account_avatar:      { visibility: 'public',  prefix: 'dream/accounts/avatars',       resourceType: null,                allowedMimes: ['image/webp'],                      maxBytes: 2 * 1024 * 1024 },
  student_avatar:      { visibility: 'public',  prefix: 'dream/students/avatars',       resourceType: null,                allowedMimes: ['image/webp'],                      maxBytes: 2 * 1024 * 1024 },
  teacher_photo:       { visibility: 'public',  prefix: 'dream/teachers/photos',        resourceType: null,                allowedMimes: ['image/webp'],                      maxBytes: 1 * 1024 * 1024 },
  teacher_video:       { visibility: 'public',  prefix: 'dream/teachers/videos',        resourceType: null,                allowedMimes: ['video/mp4'],                       maxBytes: 50 * 1024 * 1024 },
  courseware_cover:    { visibility: 'public',  prefix: 'dream/courseware/covers',      resourceType: null,                allowedMimes: ['image/webp'],                      maxBytes: 1 * 1024 * 1024 },
  courseware_sample:   { visibility: 'public',  prefix: 'dream/courseware/samples',     resourceType: null,                allowedMimes: ['image/webp'],                      maxBytes: 1 * 1024 * 1024 },
  teacher_classin_qr:  { visibility: 'private', prefix: 'private/dream/teachers/qr',    resourceType: 'teacher_classin_qr',allowedMimes: ['image/png', 'image/jpeg'],         maxBytes: 1 * 1024 * 1024 },
  monitor_wechat_qr:   { visibility: 'private', prefix: 'private/dream/monitors/qr',    resourceType: 'monitor_wechat_qr', allowedMimes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 1 * 1024 * 1024 },
  order_payment_proof: { visibility: 'private', prefix: 'private/dream/orders/proofs',  resourceType: 'course_order',      allowedMimes: ['image/webp', 'application/pdf'],   maxBytes: 10 * 1024 * 1024 },
  refund_proof:        { visibility: 'private', prefix: 'private/dream/refunds/proofs', resourceType: 'credit_deduction',  allowedMimes: ['image/webp', 'application/pdf'],   maxBytes: 10 * 1024 * 1024 },
  transfer_proof:      { visibility: 'private', prefix: 'private/dream/transfers/proofs',resourceType:'transfer_order',    allowedMimes: ['image/webp', 'application/pdf'],   maxBytes: 10 * 1024 * 1024 },
  salary_payout_proof: { visibility: 'private', prefix: 'private/dream/salaries/proofs',resourceType: 'salary_report',     allowedMimes: ['image/webp', 'application/pdf'],   maxBytes: 10 * 1024 * 1024 },
} as const;

export type FileBizType = keyof typeof FILE_BIZ_POLICY_MAP;

export const PRIVATE_RESOURCE_TYPES = [
  'teacher_classin_qr',
  'monitor_wechat_qr',
  'course_order',
  'credit_deduction',
  'transfer_order',
  'salary_report',
] as const;

export type PrivateResourceType = (typeof PRIVATE_RESOURCE_TYPES)[number];

/**
 * Zod Fail-Fast：在入口 Schema 层直接交叉校验 contentType 与 contentLength 是否命中对应 bizType 策略
 */
export const CreateFileUploadUrlSchema = z.object({
  bizType: z.enum(Object.keys(FILE_BIZ_POLICY_MAP) as [FileBizType, ...FileBizType[]]),
  contentType: z.enum(['image/webp', 'image/png', 'image/jpeg', 'video/mp4', 'application/pdf']),
  contentLength: z.number().int().positive(),
}).superRefine((data, ctx) => {
  const policy = FILE_BIZ_POLICY_MAP[data.bizType];
  if (!(policy.allowedMimes as readonly string[]).includes(data.contentType)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['contentType'],
      message: `Unsupported contentType '${data.contentType}' for bizType '${data.bizType}'`,
    });
  }
  if (data.contentLength > policy.maxBytes) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['contentLength'],
      message: `contentLength exceeds maxBytes (${policy.maxBytes}) for bizType '${data.bizType}'`,
    });
  }
});

export const CreatePrivateReadUrlSchema = z.object({
  key: z.string().min(10).max(255).refine((v) => v.startsWith('private/dream/'), {
    message: 'Only private keys require signed read URLs',
  }),
  resourceType: z.enum(PRIVATE_RESOURCE_TYPES),
  resourceId: z.string().length(12),
});

/**
 * 私有文件读取 IDOR 权限守卫端口（由 dream-backend 组合各业务模块适配器注入）
 */
export interface FileAccessGuardPort {
  canReadPrivateFile(params: {
    accountId: string;
    activeRole: string;
    resourceType: PrivateResourceType;
    resourceId: string;
    key: string;
  }): Promise<boolean>;
}
```

**全站 `bizType` 一致性矩阵（Phase 2 需落地表驱动单测断言全量 1:1 对齐）**：

| `bizType` | `visibility` | 存储前缀 (`prefix`) | `read-url` `resourceType` | 允许 MIME (`allowedMimes`) | 体积上限 |
|---|---|---|---|---|---|
| `account_avatar` / `student_avatar` | `public` | `dream/accounts/avatars` / `dream/students/avatars` | N/A（公开 CDN） | `image/webp` | `2 MB` |
| `teacher_photo` / `courseware_cover` / `courseware_sample` | `public` | `dream/teachers/photos` / `dream/courseware/{covers,samples}` | N/A（公开 CDN） | `image/webp` | `1 MB` |
| `teacher_video` | `public` | `dream/teachers/videos` | N/A（公开 CDN） | `video/mp4` | `50 MB` |
| `teacher_classin_qr` | `private` | `private/dream/teachers/qr` | `teacher_classin_qr`（仅老师本人 / 已购课账号 / 管理员） | `image/png`, `image/jpeg` | `1 MB` |
| `monitor_wechat_qr` | `private` | `private/dream/monitors/qr` | `monitor_wechat_qr`（仅登录用户关联班长/主理人或管理员） | `image/png`, `image/jpeg`, `image/webp` | `1 MB` |
| `order_payment_proof` | `private` | `private/dream/orders/proofs` | `course_order`（购课家长 / 全部在职班长 / 管理员） | `image/webp`, `application/pdf` | `10 MB` |
| `refund_proof` | `private` | `private/dream/refunds/proofs` | `credit_deduction`（涉事家长 / 全部在职班长 / 原经办与持有人 / 管理员） | `image/webp`, `application/pdf` | `10 MB` |
| `transfer_proof` | `private` | `private/dream/transfers/proofs` | `transfer_order`（打款班长 / 管理员） | `image/webp`, `application/pdf` | `10 MB` |
| `salary_payout_proof` | `private` | `private/dream/salaries/proofs` | `salary_report`（收款老师本人 / 管理员） | `image/webp`, `application/pdf` | `10 MB` |

#### 4.3.2 Pattern D Keyset 游标分页统一 Zod 契约

```typescript
// dream-core/src/modules/shared/keyset.types.ts
import { z } from 'zod';

export const KeysetSyncQuerySchema = z.object({
  cursorTs: z.string().datetime({ offset: true }).optional(),
  cursorId: z.string().length(12).optional(),
  limit: z.coerce.number().int().min(10).max(500).default(200),
}).refine(
  (data) => (data.cursorTs === undefined) === (data.cursorId === undefined),
  { message: 'cursorTs and cursorId must be provided together' }
);

export const KeysetCursorSchema = z.object({
  ts: z.string().datetime({ offset: true }),
  id: z.string().length(12),
});

export function buildKeysetSyncResponseSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: KeysetCursorSchema.nullable(),
    hasMore: z.boolean(),
    serverTime: z.string().datetime({ offset: true }),
  });
}
```

**D1 / D2 下游真实消费者对接样板（封板前必验）**：
- **D1 追加流水样板（如 M2B 课次清退 `credit_deductions`）**：
  - 游标与索引：`ORDER BY created_at ASC, id ASC`，联合索引 `(student_id, created_at ASC, id ASC)`（或全量管理视角 `(created_at ASC, id ASC)`）；
  - `scope_filter`：家长端在 SQL `WHERE` 强制注入 `parent_account_id = $authAccountId`（或归属 `student_id = ANY($ownedStudentIds)`）；班长端仅限名下班组；
  - DTO 脱敏：家长端隐藏内部操作员备注与平台抽成明细，仅保留脱敏展示字段与 `refundProofKey`（经 `/files/read-url` 鉴权读取）。
- **D2 状态同步样板（如 M3B 出勤异常 `attendance_anomalies`）**：
  - 游标与索引：`ORDER BY updated_at ASC, id ASC`，联合索引 `(updated_at ASC, id ASC)`；
  - `scope_filter`：老师端强制 `teacher_id = $authTeacherId`，班长端限定本班组；
  - DTO 脱敏：隐藏老师真实手机号/邮箱与内部课酬结算单价，仅下发状态、课节时间、异常原因与脱敏姓名。

#### 4.3.3 动态运营配置（`system_configs` P0 Top 5 + 不可变轮次锚点）Zod 契约

```typescript
// dream-core/src/modules/shared/config.types.ts
import { z } from 'zod';

export const P0_MUTABLE_CONFIG_SCHEMAS = {
  temp_booking_window_days: z.object({
    minDays: z.number().int().min(0).max(7),
    maxDays: z.number().int().min(1).max(14),
  }).refine((v) => v.minDays <= v.maxDays, { message: 'minDays must <= maxDays' }),

  parent_leave_cutoff_hours: z.number().int().min(6).max(48),
  parent_reschedule_cutoff_hours: z.number().int().min(1).max(12),
  auto_renewal_overdue_cancel_hours: z.number().int().min(12).max(48),
  teacher_anomaly_alert_threshold: z.object({
    rollingDays: z.literal(30),
    ratioLimit: z.number().min(0.05).max(0.5),
    countLimit: z.number().int().min(1).max(20),
  }),
} as const;

export const UpdateSystemConfigSchema = z.object({
  value: z.unknown(),
  reason: z.string().trim().min(1).max(200),
});
```

---

### 4.4 数据库存储与模型设计 (Database Modeling)

#### 4.4.1 `dream.system_configs`（动态运营参数与锁定基准锚点表）
```sql
-- Migration: db-schema/migration_v006_infra_system_configs.sql
CREATE TABLE IF NOT EXISTS dream.system_configs (
    id VARCHAR(12) PRIMARY KEY,
    config_key VARCHAR(64) NOT NULL,
    value_json JSONB NOT NULL,
    description VARCHAR(255) NOT NULL DEFAULT '',
    is_editable BOOLEAN NOT NULL DEFAULT FALSE,
    is_locked_immutable BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_global_4week_anchor_monday CHECK (
        config_key <> 'global_4week_anchor_monday'
        OR (
            jsonb_typeof(value_json) = 'string'
            AND (value_json #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$'
            AND EXTRACT(ISODOW FROM ((value_json #>> '{}')::date)) = 1
        )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_system_configs_key
ON dream.system_configs (config_key)
WHERE deleted_at IS NULL;

-- 种子示例（冷启动基准周一锚点：一旦落盘 is_locked_immutable = TRUE，任何管理接口禁止 UPDATE）
-- INSERT INTO dream.system_configs (id, config_key, value_json, description, is_editable, is_locked_immutable)
-- VALUES ('cfg_anchor_01', 'global_4week_anchor_monday', '"2026-01-05"'::jsonb, 'Global 4-week cycle anchor Monday (UTC+8, immutable)', FALSE, TRUE);
```

- **复用已有表**：`dream.audit_logs` 已在 [schema.sql](../../db-schema/schema.sql#L134-L151) 定义并建有 `idx_audit_logs_module_created (module, created_at DESC, id DESC)`；为支持模式 D 升序 Keyset 增量检索，补充正序部分索引：
```sql
CREATE INDEX IF NOT EXISTS idx_audit_logs_keyset_asc
ON dream.audit_logs (created_at ASC, id ASC);
```

---

### 4.5 核心基础设施引擎细化设计

#### 1. `MinuteBucketCache<T>`（整点分钟级内存缓存）
提取自 `IdentityContextService` 的成熟模式：
- **核心算法**：`bucket = Math.floor(now() / 60_000)`；同一分钟内命中直接返回；跨 `:00` 秒自然过期；并发未命中共享同一个 `refreshPromise`（single-flight），写操作调用 `invalidate()` 递增 `cacheEpoch` 并清空缓存（若正在刷新旧 epoch 数据，回写前比对 `epochAtStart === this.cacheEpoch` 防止脏回写）。
- **Serverless 安全**：零 `setInterval` / `setTimeout`，实例休眠唤醒零泄漏。

#### 2. `CycleAnchorCalculator`（全局 4 周轮次锚点引擎 · UTC+8）
严格对齐 [BUSINESS_RULES.md §4.0](../BUSINESS_RULES.md#40-全局-4-周轮次锚点与时间基准-global-4-week-cycle-anchor--ssot)：
- **唯一锚点**：读取 `global_4week_anchor_monday`（如 `'2026-01-05'`），`CycleAnchorCalculator` 初始化及配置加载时强校验 `YYYY-MM-DD` 格式且对应 `UTC+8` 自然周一（非周一或格式非法立即抛出 `INVALID_CYCLE_ANCHOR_DATE` 阻断启动/计算），同时受数据库 `chk_global_4week_anchor_monday` 与 `is_locked_immutable = TRUE` 三层保护；
- **UTC+8 日历日纯数学运算**（严禁受服务器本地时区或夏令时影响）：
  - 将任意时间戳转换为 `UTC+8` 自然日序号 `dayIndex = Math.floor((utcMs + 8 * 3600_000) / 86_400_000)`；
  - 令锚点周一的 `dayIndex` 为 $E$，则任意日期 $d$ 距 $E$ 的偏移天数 $\Delta = d - E$：
    - 轮次序号：$k = \lfloor \Delta / 28 \rfloor$；
    - 本轮首日（周一）：$E + 28k$；本轮末日（第 4 周周日）：$E + 28k + 27$；
    - 轮内周序（1–4）：$\lfloor (\Delta - 28k) / 7 \rfloor + 1$；
    - **下一轮首日（固定只读，供 M1B 预约调价与 M2A 自动续费使用）**：$E + 28(k + 1)$。
- 全系统（M0 展示、M1A 老师端本轮统计、M1B 预约调价截点校验、M1C 4 周代课统计、M2A 固定位续费、M3A 4 周导航条、M3D 批量排课）**100% 强制调用本计算器**。
- **黄金测试向量 (Golden Test Vectors · 锚点 `E = 2026-01-05`，Phase 2 强制固化入单测与属性测试)**：

| 输入日期 (`UTC+8`) | $\Delta$ | 轮次序号 $k$ | 轮内周序 | 本轮首日 | 本轮末日 | 下一轮首日 | 验证场景 |
|---|---|---|---|---|---|---|---|
| `2026-01-05` (`00:00+08:00`) | `0` | `0` | `1` | `2026-01-05` | `2026-02-01` | `2026-02-02` | 锚点首日边界 |
| `2026-01-06` (`23:59+08:00`) | `1` | `0` | `1` | `2026-01-05` | `2026-02-01` | `2026-02-02` | 第 1 周周二日末 |
| `2026-02-01` (`23:59+08:00`) | `27` | `0` | `4` | `2026-01-05` | `2026-02-01` | `2026-02-02` | 第 4 周周日轮末 |
| `2026-02-02` (`00:00+08:00`) | `28` | `1` | `1` | `2026-02-02` | `2026-03-01` | `2026-03-02` | 跨 28 天切轮首日 |
| `2026-12-28` (`12:00+08:00`) | `357` | `12` | `4` | `2026-12-07` | `2027-01-03` | `2027-01-04` | 跨年 53 周边界 |
| `2028-02-29` (`12:00+08:00`) | `785` | `28` | `1` | `2028-02-28` | `2028-03-26` | `2028-03-27` | 闰年 2 月 29 日 |

#### 3. 浏览器端媒体压缩与 S3 预签名直传协作规范
- **完全保留并扩展 [avatarCrop.ts](../../dream-frontend/src/utils/avatarCrop.ts) 与 `AvatarCropperModal.vue`**：
  - 选图阶段**不对原始图片体积做大小拦截**，统一用 `URL.createObjectURL(file)` 加载并在 `finally` 中 `URL.revokeObjectURL`；
  - 头像类（`account_avatar` / `student_avatar` / 老师主头像）：`vue-cropper` 1:1 交互裁切 → Canvas 缩放 `256×256` WebP（质量阶梯 `0.88 → 0.72 → 0.56`）；
  - 非 1:1 图片类：`teacher_photo` / `courseware_sample` 等比最大宽 `768px` WebP；`order_payment_proof` / `refund_proof` / `transfer_proof` / `salary_payout_proof` 等比最大宽 `1024px` WebP；
  - **豁免项**：`teacher_classin_qr` 跳过 WebP 有损压缩与裁切，原图 PNG/JPG 直传（仅校验 `<= 1MB`）；
  - **非图片限制**：`application/pdf`（$\le 10\text{MB}$）与 `video/mp4`（$\le 50\text{MB}$）在选档阶段与后端 `/files/upload-url` 接口双端强拦截。
- **私有资源读取鉴权 (`FileAccessGuardPort`) & 跨地域双桶 `S3Client` 配置**：`POST /api/dream/v1/files/read-url` 由 `FileStorageService.createPrivateReadUrl` 统一触发一次 `FileAccessGuardPort.assertCanRead` 核验当前账号对 `resourceType + resourceId + key` 的归属/角色权限（配置了 Guard 但缺省归属参数时 Fail-Closed 抛 `403 FORBIDDEN`），校验通过后签发 `60–300s` `GetObjectCommand` 预签名链接；`FileStorageService` 内部按 **`public` (`S3_PUB_*`)** 与 **`private` (`S3_PRI_*`)** 维护两个独立的懒加载 `S3Client` 实例，分别独立配置 `bucket / region / endpoint / forcePathStyle / credentials`（支撑腾讯云 COS 跨地域如北京公开桶 + 广州私有桶），并通过 `normalizeS3Endpoint` 自动剥离 Virtual-Hosted 模式下误填在 `endpoint` 中的 `${bucket}.` 前缀，**严禁在任何公开 CDN 域名下存放或拼出 `private/` 对象 URL**。

#### 4. PWA Pattern D IndexedDB 引擎 (`dream_pwa_l3_db` v2)
升级 [l3Cache.ts](../../dream-frontend/src/utils/l3Cache.ts)（向后兼容现有 `snapshots` store）：
- **Object Stores 设计**：
  1. `snapshots`（已有，存 Mode A/B 页面轻量脱敏快照）；
  2. `sync_cursors`（主键 `[accountId, roleScope, storeKey]`，记录 `{ cursorTs, cursorId, lastSyncAt }`）；
  3. `ledger_records`（主键 `[accountId, roleScope, storeKey, id]`，建立索引 `by_partition_ts` `[accountId, roleScope, storeKey, evictTs]` 以便同一事务内快速查询与超出 `90 天 / 2,000 条` 的最旧记录滑动删除）。
- **游标键 (`sortTs`)、淘汰键 (`evictTs`) 与并发安全循环保护**：
  - `sortTs` 用于服务端增量游标（D1=`created_at`，D2=`updated_at`）；全站 D1/D2 统一采用 `evictTs = sortTs`；
  - 客户端 `l3SyncEngine` 增量循环必须绑定 `AbortController`（切页/切账号/登出立即中止在途追平），并设置单次同步最大翻页上限 `MAX_SYNC_PAGES = 15`（$15 \times 200 = 3000 > 2000$），防服务端游标异常导致浏览器死循环。
- **清理隔离语义（覆盖全部 3 张 Object Store）**：
  - **【退出登录】 / `401` / `403 ACCOUNT_BANNED`**：`clearAccountL3Data(accountId)` 必须在同一事务遍历 **`snapshots`、`sync_cursors`、`ledger_records`** 三张 Store，清空当前账号全部记录并清空 L2 令牌（仅保留 `dream_locale`）。
  - **个人中心【清理缓存】**：`clearAllL3Data()` 清空 `dream_pwa_l3_db` 全部三张 Store，**绝对保留 L2 令牌与 `dream_locale`**。

#### 5. TaskRelay 协议与幂等守卫 (`TaskRelayDispatcher`)
对齐 `TDD_STANDARDS.md §2.2`（基于 `@topeetop/task-relay-client@^0.9.112`）：
- **发信/异步任务与周期 Cron 调度标准载荷**：
  - 单次任务 `createTask` 的 `httpRequest.body` 直接传原始 JSON（V2 约定），Payload 总体积校验 $\le 200\text{ KB}$（超出直接抛 `TASK_PAYLOAD_TOO_LARGE`）；
  - 单次任务必传唯一 `idempotencyKey`（如 `dream:renewal-remind:{orderId}:{stage}`）与 `httpRequest.headers['x-trace-id']`；周期任务静态登记于 `deploy/cron-scheduler/cron-jobs.json` 的标准 **5 位分钟级 Cron + `timezone: 'Asia/Shanghai'`**，由调度器派生 `cron:{name}:{slotIsoUtc}` 幂等键并透传 **`x-relay-cron-name`、`x-relay-scheduled-time`、`x-relay-task-id`、`x-idempotency-key`**；
  - 调度队列 `dream-cron-jobs` 的 `allowed_domains`（SSRF 白名单）与重试策略在 `cron-jobs.json` / 调度器侧配置；业务进程不在启动期动态注册 cron 规则；
  - 内部回调与 Worker Job Endpoint 必须挂载 `verifyTaskRelaySignature` 守卫（采用 `crypto.timingSafeEqual` 常量时间比对 `x-task-relay-token` 与共享密钥），Cron 逻辑日期统一优先以 `x-relay-scheduled-time` 为准，避免退避重试跨日漂移；短耗时同步返回 `200 OK`，长任务返回 `202 Accepted` 并保证 30 分钟内调用 `completeTask`（终态 `SUCCESS` / `EXHAUSTED`）。

---

## 5. 风险评估与规避措施 (Risks & Mitigation)

| 风险描述 | 影响级别 | 发生概率 | 规避与缓解手段 |
|---|---|---|---|
| **私有凭证 Key 被拼接至 `S3_PUB_PUBLIC_DOMAIN` 或跨地域 COS 签名/双前缀错乱** | 高 | 低 | `FileStorageService` 将 `public` (`S3_PUB_*`) 与 `private` (`S3_PRI_*`) 物理拆分为双独立 `S3Client`（`ap-beijing` vs `ap-guangzhou` 各走其端）、`publicUrl` 恒为 `null`、生产强制 `S3_PUB_BUCKET !== S3_PRI_BUCKET` 且 `normalizeS3Endpoint` 防双桶域名前缀 |
| **Pattern D `cursorTs` 使用客户端本地时钟导致漏同步或重复** | 高 | 中 | 全链路游标只信任数据库 `created_at` / `updated_at` 与 `serverTime`（`NOW()`），严禁前端用 `Date.now()` 推进游标；采用 `(ts, id)` 元组比较并建联合索引 |
| **IndexedDB 滑动淘汰未与写入处于同一事务导致存储超配额** | 中 | 中 | 在 `l3SyncEngine` 的单次 `readwrite` IDB 事务内执行 `put` + `cutoff(90d)` + `count > 2000` 裁剪，单事务原子完成 |
| **`global_4week_anchor_monday` 被误改导致全校排课/续费错位** | 高 | 低 | 表列 `is_locked_immutable = TRUE` 在 SQL 与 Service 双层拒绝 `UPDATE`，且管理后台 UI 完全不渲染该配置项 |
| **S3 CORS 或 `Content-Type` 头不一致导致浏览器 `PUT` 403** | 中 | 高 | 预签名 `PutObjectCommand` 严格锁定 `ContentType` 与 `uploadFileToPresignedUrl` 所传头完全一致，禁止附加未签名自定义头 |
| **动态参数变更追溯影响历史已生成单据或已排课格** | 高 | 低 | 明确配置读点仅在“新创建/新校验”时读取 `SystemConfigService`；购课单价位/续费截点/截止时间均在生成时快照落盘 |

---

## 6. 实施与交付计划 (Implementation Plan)

| 阶段 | 目标包 | 交付成果与内容简述 | 预计工时 |
|---|---|---|---|
| **Phase 1: 数据库与基础设施配置** | `db-schema` | 新增 `migration_v006_infra_system_configs.sql`（`system_configs` 表 + 种子 + `audit_logs` 升序 Keyset 索引） | 0.5 天 |
| **Phase 2: `dream-core/src/modules/shared/`** | `dream-core` | 落地 `MinuteBucketCache`、`CycleAnchorCalculator`（含 6 条黄金向量单测与启动校验）、`SystemConfigMapper` + `SystemConfigService`、`FileStorageService`（含 `S3_PRI_BUCKET` 物理隔离、表驱动 `bizType` 一致性单测与 DI）、`KeysetSyncHelper`、`AuditHelper`（`computeFieldDiff`）、`TaskRelayDispatcher` 及全套 DI 白盒单测 | 2 天 |
| **Phase 3: `dream-backend` 接入层** | `dream-backend` | 新增 `files.routes.ts` / `FileController`（含 `read-url` 权限接口框架）、升级 `admin.routes.ts` 接入 `GET/PUT /admin/configs`（`requirePermanentMasterAdmin` + `verifyActiveAccount`）、重构 `AvatarUploadService` 复用 `FileStorageService` | 1 天 |
| **Phase 4: `dream-frontend` 端侧底座** | `dream-frontend` | 升级 `l3Cache.ts` 至 `dream_pwa_l3_db` v2 并新增 `utils/l3Sync/`（游标同步 + 90d/2000 淘汰 + 离线横幅组件）；扩展 `api/file.ts` 与 `utils/avatarCrop.ts` 支持全 `bizType`（含私有凭证 `read-url` 与 PDF/MP4 校验） | 1.5 天 |

---

## 7. 生产防线：安全、监控与回滚预案 (Production Readiness)

### 7.1 安全与合规设计
1. **IDOR 物理隔离**：`POST /files/read-url` 严禁仅凭 `key` 放行，必须按 `resourceType + resourceId` 校验当前账号归属或角色权限；Pattern D 增量接口从 JWT 提取 `request.user.id` 在 SQL 层过滤可见范围。
2. **高危操作二次验活**：修改 P0 `system_configs` 必须同时过 `requirePermanentMasterAdmin`（直查 DB）与 `verifyActiveAccount`（策略 B 实时核验未被封禁），并写入 `dream.audit_logs`。
3. **敏感信息脱敏**：Pattern D 服务端返回前必须在 DTO 层脱敏 PII 及内部字段，严禁未脱敏明文落盘至 IndexedDB；`@topeetop/telemetry-core` 日志禁止打印 S3 `uploadUrl`/`readUrl` 的完整签名 Query 参数及密钥。
4. **SSRF 与载荷安全**：TaskRelay 队列启用 `allowed_domains` 白名单，单任务 Payload $\le 200\text{KB}$ 且强制校验签名/PSK。

### 7.2 监控、告警与可观测性
- **黄金指标**：
  - `/files/upload-url` 与 `/files/read-url` 4xx/5xx 比例（$> 1\%$ 告警，排查 S3 凭证或越权探测）；
  - `system_configs` 缓存命中率与 DB 回源耗时；
  - TaskRelay 队列 `EXHAUSTED` / 投递失败率（$> 1\%$ 告警）；
  - 全链路 `x-trace-id` 贯穿 HTTP → `dream.audit_logs.trace_id` → TaskRelay Header。

### 7.3 回滚与应急预案
- **触发红线**：S3 预签名大面积失败、IndexedDB 迁移导致旧浏览器白屏、或动态配置错误引起业务异常。
- **回滚步骤**：
  1. `system_configs` 写入异常时，永久主管理员可立即在 `/admin/settings` 回改 P0 参数（0–60 秒自动生效），或直接重启回滚前序镜像；
  2. **`global_4week_anchor_monday` 锚点写错纠错 SOP**（严禁线上无评估热改）：
     - **上线前（尚无真实排课/购课/续费单据依赖）**：由 DBA 与 Tech Lead 双人复核后，通过受控运维 SQL 临时解除只读锁（`UPDATE dream.system_configs SET is_locked_immutable = FALSE WHERE config_key = 'global_4week_anchor_monday'`），写入经 `chk_global_4week_anchor_monday` 校验的合法周一日期并立即恢复 `is_locked_immutable = TRUE`，随后重启后端与 Worker 实例清空内存缓存；
     - **上线后（已有业务单据/课次依赖）**：严禁直接修改锚点，必须先暂停自动续费与排课任务，评估受影响轮次边界并出具专项数据迁移脚本（重算受影响未来轮次/续费日期）后统一切换。
  3. `dream_pwa_l3_db` 升级异常时，前端 `openDatabase()` 保留 `try/catch` 优雅降级为内存/在线读取，不会阻断主流程；
  4. 回滚后端代码时不执行 `DROP TABLE dream.system_configs`，确保已有参数与 `audit_logs` 完整保留。

---

## 8. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 本地规范领域 | 审计红线与标准（`TDD_STANDARDS.md` & `CODING_STANDARDS.md`） | 本方案对位情况 | 判定 |
|---|---|---|---|
| **分层架构与 Mapper 隔离** | 严格 C-S-M，SQL 仅写于 `dream-core/src/db/*Mapper.ts`，DI 注入 `DatabaseService` | 新增 `SystemConfigMapper`、扩展 `AuditLogMapper`，全部支持 `DatabaseService` DI 与白盒测试 | **通过** |
| **实体 ID 与 Schema 规约** | 统一 `VARCHAR(12)` 短 ID + `generateShortUuid()` + 显式 `dream.` 前缀 | `dream.system_configs` 主键 `VARCHAR(12)`，所有 SQL 显式声明 `dream.` | **通过** |
| **服务端缓存选型** | 无定时器整点分钟缓存（`Math.floor(now() / 60_000)` + single-flight） | 抽象 `MinuteBucketCache<T>`，彻底无 `setInterval`/`setTimeout`，Serverless 安全 | **通过** |
| **端侧 PWA 四级缓存** | L1/L2/L3/L4 严格隔离；Pattern D 满足 6 项规范（D1/D2 游标、90d/2000条、分区、脱敏、离线横幅） | `dream_pwa_l3_db` v2 落盘 6 项规范；L4 写操作断网禁用；清理缓存留登录态 | **通过** |
| **异步任务与实时推送** | 优先 TaskRelay（原始 JSON、200KB、幂等键、`trace_id`、SSRF 白名单）；SSE 复用既有 `m0_m4` | `TaskRelayDispatcher` 严格对齐协议；SSE 不重复建设，直接引用 `m0_m4` | **通过** |
| **文件与媒体直传** | S3 预签名直传、选图不限原图、头像 `256×256` WebP、相册 `768px`、凭证 `1024px`、QR 豁免、敏感文件私有访问 | `FILE_BIZ_POLICY_MAP` 物理分流公开/私有前缀，私有资源仅鉴权签发短时效 `readUrl` | **通过** |
| **动态运营配置边界** | 仅收录 P0 高频参数，变更不追溯已生成单据或已排课格 | P0 Top 5 写入 `system_configs` + 审计；`global_4week_anchor_monday` 数据库级不可变锁定 | **通过** |
| **安全与 IDOR 检查** | `account_id` 取自 JWT、`verifyActiveAccount` 策略 B、PII API 层脱敏 | `/files/read-url` 与 `/admin/configs` 全部实现权限/归属闭环与策略 B 验活 | **通过** |
| **语言中立与 UI/样式** | `dream-core` 零硬编码中文、全英文 `ApiError` + 大写 `errorCode`、100% Tailwind CSS | 所有 Schema 与 `ApiError` 统一英文，`l3Sync` 离线提示条使用 `vue-i18n` 与 Tailwind | **通过** |

---

## 9. 待定事项与假设清单 (Open Questions & Assumptions)

1. **生产环境 `global_4week_anchor_monday` 初始化值（已拍板默认基准）**：统一采用 `'2026-01-05'`（已验证为自然周一，`UTC+8`）作为 `seed` 初始化基准值并锁定 `is_locked_immutable = TRUE`（正式上线库初始化前如需调整，仅允许按 §7.3 上线前 SOP 变更一次）。
2. **S3/COS/R2 跨地域公私双桶物理隔离方案（已拍板 · 升级定稿）**：`env.config.ts` 采用 **`S3_PUB_*`（公开桶：`BUCKET / REGION / ENDPOINT / PUBLIC_DOMAIN / FORCE_PATH_STYLE \| FORCEPATHSTYLE / ACCESS_KEY_ID(_CIPHER) / SECRET_ACCESS_KEY(_CIPHER)`）** 与 **`S3_PRI_*`（私有桶：`BUCKET / REGION / ENDPOINT / FORCE_PATH_STYLE \| FORCEPATHSTYLE / ACCESS_KEY_ID(_CIPHER) / SECRET_ACCESS_KEY(_CIPHER)`）** 双套独立环境变量（兼容旧 `S3_*` / `R2_*` 回退），并在生产环境禁止公私同桶及明文密钥；`FileStorageService` 持有双独立 `S3Client` 与 `normalizeS3Endpoint` 防双前缀。
3. **`AvatarUploadService` 共享复用与字段兼容桥接**：M0A 现有 `POST /api/dream/v1/me/avatar/upload-url`（[identity.types.ts](../../dream-core/src/modules/identity/identity.types.ts) 入参为 `fileSizeBytes`）保留路径与入参向后兼容；`AvatarUploadService` 优先注入 Composition Root 共享的 `FileStorageService`（仅构造旧测试入参时按 `public` 单桶安全回退，彻底去除 `privateBucket = publicBucket` 的错位配置与重复实例）；`authCore.plugin.ts` 的 `StorageService` 消费 `S3_PUB_*`。
4. **D2 同步表 90 天滑动淘汰窗口口径（已拍板）**：全站 D2 表统一按 `updated_at`（即 `evictTs = sortTs`）执行 90 天 / 2,000 条滑动淘汰，与增量游标共用同一索引，保持端侧底座极简一致。
