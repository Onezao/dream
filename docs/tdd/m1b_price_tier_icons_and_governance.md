# TDD — 价位图标化展示与永久主管理员治理权限收口

| 元数据项 | 内容 |
| --- | --- |
| **模块代号** | `M1B-PriceTierIcons`（增量技术设计） |
| **对应 PRD** | [m1b_price_tier_icons_and_governance.md](../prd/m1b_price_tier_icons_and_governance.md)（已封板） |
| **文档状态** | 待评审 / 可实施 (Ready for Implementation) |
| **创建与更新日期** | 2026-12-29 |
| **涉及工作区** | `db-schema` · `@topeetop/dream-core` · `@topeetop/dream-backend` · `@topeetop/dream-worker` · `@topeetop/dream-frontend` |
| **关联规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](../CODING_STANDARDS.md) ｜ [m1b_teacher_and_monitor.md](./m1b_teacher_and_monitor.md) ｜ [m0a_auth_and_roles.md](./m0a_auth_and_roles.md) |

---

## 1. 背景与上下文 (Context)

Dream 当前的 1v1 老师价位字典（`dream.price_tiers`）仅存储 `points`、`label_zh`（如 `16积分`）与 `label_en`（如 `16 Pts`），默认初始化 3 档（`16 / 18 / 21`），全端所有页面均直接展示积分数文本，且价位字典管理接口（`/admin/price-tiers`）与在职老师单师调价接口（`/admin/teachers/:id/price/*`）向**全体在任管理员**开放。

基于已封板 PRD [m1b_price_tier_icons_and_governance.md](../prd/m1b_price_tier_icons_and_governance.md)，本次增量改造需在不触碰底层计费、扣课、分账、尾差与退款计算口径的前提下，完成两项横切能力：
1. **价位图标化与四级展示隔离（L0～L3）**：将默认价位扩充并配置为 7 档标准 Emoji（`16 → 🍬`、`18 → 🍭`、`21 → 🍫`、`26 → 🍰`、`31 → 🧃`、`39 → 🍸`、`45 → 🍹`），日常选师/排课/调度/首页信息流/课次划转等界面改为纯图标展示且绝不泄露数字，涉款单据/家长资产/永久主管理员治理弹窗/1v1 通知按双显或财务对账规则保留积分数，老师端与小班家长端维持严格零透出；
2. **定价治理权限收归唯一永久主管理员**：全局价位字典 CRUD 及管理查询、已绑定账号正式上架在职老师的单师调价（立即改价 / 预约下轮调价 / 撤销预约调价）、以及已离职老师二次入职改价统一收归唯一永久主管理员（`is_permanent_primary = TRUE`）；同时允许创建人（非冻结负责班长）与普通管理员在老师尚处于「未绑定登录账号（`PENDING_BIND`）」草稿期修正初始价位。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 待解决的技术与架构问题
1. **价位字典缺少图标主数据与唯一性约束**：`dream.price_tiers` 无 `icon` 字段，若仅在前端硬编码 `points -> emoji` 映射表，一旦永久主管理员在线新增第 7 档价位或修改环境数据，前端将立刻脱节且无法保障图标全局唯一与审计留痕。
2. **多模块分散展示 `priceTierPoints` 容易造成 L1 数字泄漏**：目前超过 20 个前端视图/组件各自拼接 `${points} 积分` / `${points} Pts` / `${points}×${count}`，缺乏统一的展示级别封装，极易在边角页面（如错误提示、负荷抽屉、调度表头、课次划转）漏改导致数字裸露。
3. **权限门禁与草稿期纠错边界尚无服务端闭环**：
   - `staff.routes.ts` 中 4 个价位字典路由与 3 个单师调价路由目前使用 `requireRole('admin')`，未接入 `requirePermanentMasterAdmin`；
   - `UpdateTeacherProfileSchema` 目前不允许修改 `currentPriceTierId`，无法满足“未绑定账号草稿期允许创建人/普通管理员纠错、绑定上架后物理锁死”的新规则。

### 2.2 为什么现在解决
在运营扩充至 7 档价位前同步完成数据库字段、唯一约束、服务端权限门禁与前端统一渲染器收敛，可一次性消除多处分散硬编码与历史档位回填碰撞风险，避免先上新档位后再大规模返工。

---

## 3. 范围界定 (Scope)

### ✅ 本期范围内 (In Scope)
- **`db-schema`**：新增幂等迁移脚本 `migration_v023_price_tier_icons.sql`（及同步 `schema.sql` / `seed_dev.sql`），为 `dream.price_tiers` 增加 `icon VARCHAR(16) NOT NULL` 字段与部分唯一索引，补齐存量 `16/18/21` 图标并幂等预置 `26/31/39/45` 四档图标。
- **`@topeetop/dream-core` & `@topeetop/dream-worker`**：
  - 扩展 `PriceTierMapper`、`PriceTierService`（图标单 Emoji 字素校验 + `\uFE0F` 规范化防重、唯一性检查、无定时器整点分钟读缓存 + 写操作本实例主动失效、审计快照补录 `icon`；管理页列表直查 DB 不走缓存）；
  - 扩展 `TeacherProfileMapper` / `TeacherService`（DTO 补充 `priceTierIcon` / `toPriceTierIcon`；允许 `PENDING_BIND && accountId === null` 未上架草稿期经 `updateProfile` / `updateMonitorTeacher` 修正初始价位，已绑定上架老师强制 `403` 拦截；明确管理员建师强制绑号即上架、无草稿态，草稿纠错主要覆盖班长建档待绑号阶段）；
  - 扩展 M4B 通知渲染器与全部 1v1 涉价发射点（`NotificationTemplateFacts` / `PriceDisplayInput` 透传可选 `priceTierIcon`，`template.privacy.ts` 将 `priceTierIcon` 纳入 `FINANCE_FIELD_KEYS` 对 `TEACHER` 与 `GROUP_PARENT` 强制剥离，`template.formatters.ts` 组合输出图标 + 单节/总积分；并显式打通 `TeacherService`、`AutoRenewalNotificationAdapter` / `dream-worker` `AutoRenewalBatchWorkflow` 与 `schedulingNotification.adapter` 的 `priceTierIcon` 注入）。
- **`@topeetop/dream-backend`**：
  - 在 `app.ts` 提升单一共享 `PriceTierService` 实例，确保写操作失效缓存与读目录同实例一致；
  - 将 `/admin/price-tiers*`（4 个端点）与 `/admin/teachers/:id/price/*`（3 个端点）全部收紧为 `requirePermanentMasterAdmin`（写操作叠加 `verifyActiveAccount`）；
  - 新增最小权限只读目录端点 `GET /api/dream/v1/price-tiers/catalog`（`requireRole(['admin', 'monitor', 'parent'])`，纯 `teacher` 账号返回 `403`；多角色兼职账号的老师视角隔离由前端激活工作台门禁与服务端老师专属接口物理裁剪双保险兜底）；保持 `GET /api/dream/v1/monitor/price-tiers` 向后兼容并补充 `icon` 字段。
- **`@topeetop/dream-frontend`**：
  - 新增全局价位图标 Store（`usePriceTierStore`）与纯函数展示工具（`priceTierDisplay.ts`，区分 L1 纯图标与 L2 图标+积分数双显，统一按 `points ASC` 排序与 `🏷️` 兜底）；Store 加载与清空严格绑定**当前激活工作台（`activeWorkspace !== 'teacher'`）**；
  - **强制全量迁出 `listAdminPriceTiers()` 非管理页调用**：将 `api/staff.ts`（`listPriceTiersForRole`）、`AvailabilityBoardView.vue`、`TeacherDirectoryView.vue`、`OrdersView.vue` 全部迁移至 `usePriceTierStore`（`/price-tiers/catalog`），仅保留 `PriceTierSettingsView.vue` 调用 `listAdminPriceTiers()`；
  - 按 L0～L3 矩阵改造全端 20+ 页面/组件（含**代课候选老师抽屉**）、路由守卫（`router.beforeEach` 在**等待 `authStore` 身份水合完成后**校验 `meta.requiresPermanentPrimary`，防止永久主管理员冷刷 F5 误拦）、3 处导航入口隐藏、在职调价入口收口、未绑定草稿初始价位可编辑、永久主管理员调价弹窗 L2 双显、课次划转改为图标下拉及中英文 i18n 错误码/文案；`PriceTierSettingsView.vue` 维持现有「启用中 / 已停用」双段列表布局（不新建前端审计日志 Tab，审计快照照常落入 `dream.audit_logs`）；
  - 同步受影响的存量 PRD、`GLOSSARY.md`、帮助文案与原型。

### ❌ 本期范围外 (Out of Scope)
- 不改动任何计费、续费、扣课、分账、尾差、退款与课酬试算算法及表结构（`time_slots.price_tier_points`、`course_order_items` 等数值字段保持原样）；
- 不支持自定义图片/SVG 图标上传或已创建档位事后改图标；
- `PriceTierSettingsView` 不新增前端配置审计日志 Tab（维持现有「启用中 / 已停用」双段展示，后端审计快照照常写入 `dream.audit_logs`）；
- 不修改 `CreateTeacherSchema`（管理员新建老师仍强制绑定账号立即上架；草稿纠错仅针对 `PENDING_BIND && accountId === null` 的未绑定老师，如班长建档待绑号阶段）；
- 不新增独立“老师二次入职复职”前端页面/路由（本 TDD 仅在服务层与契约层固化“二次入职改价归永久主管理员”的防御规范，若后续实现复职接口须强制遵守）；
- 不改变老师端零价位零积分隔离与小班（1vN）单节学费机制。

### 🔮 后续演进预留 (Future V2+)
- 若后续实现独立的老师二次入职复职接口（`POST /admin/teachers/:id/reactivate`），直接复用本文 §4.4 约定的权限守卫（普通管理员仅可沿用原 `currentPriceTierId` 且原档位须 `ACTIVE`，变更档位须 `isPermanentMasterAdmin === true`）。

---

## 4. 技术方案 (Technical Solution)

### 4.1 总体架构与分层职责 (C-S-M)

```mermaid
graph LR
    subgraph Frontend["dream-frontend (Vue 3 + Pinia + Tailwind)"]
        Store["usePriceTierStore<br/>(内存整点分钟刷新 · teacher 不加载)"]
        Helper["priceTierDisplay.ts<br/>L1 formatIconOnly / L2 formatWithPoints"]
        Views["L1 日常视图 (13+)<br/>L2 购课/资产/调价/字典<br/>L3 退款/转账/报表/课酬"]
        Guard["Router Guard + 按钮显隐<br/>(authStore.isPermanentPrimary)"]
    end

    subgraph Backend["dream-backend (Fastify + Zod)"]
        AdminTierRoutes["/admin/price-tiers*<br/>/admin/teachers/:id/price/*<br/>[requirePermanentMasterAdmin]"]
        CatalogRoute["GET /price-tiers/catalog<br/>[requireRole(admin|monitor|parent)]"]
        StaffCtrl["StaffController"]
    end

    subgraph Core["dream-core"]
        TierSvc["PriceTierService<br/>(Emoji 校验 + 唯一校验 + MinuteBucketCache)"]
        TeacherSvc["TeacherService<br/>(草稿期纠错守卫 + DTO icon 注入)"]
        NotifFmt["M4B template.privacy +<br/>template.formatters"]
        Mapper["PriceTierMapper / TeacherProfileMapper"]
    end

    DB[("PostgreSQL<br/>dream.price_tiers (icon)")]

    Views --> Helper --> Store
    Store -->|GET /price-tiers/catalog| CatalogRoute --> StaffCtrl --> TierSvc
    Guard -->|CRUD / 调价| AdminTierRoutes --> StaffCtrl
    StaffCtrl --> TeacherSvc
    TierSvc --> Mapper --> DB
    TeacherSvc --> Mapper
    TeacherSvc --> NotifFmt
```

#### 核心分层职责
1. **Mapper 层（`dream-core/src/db/`）**：
   - `PriceTierMapper`：读写 `dream.price_tiers.icon`；新增 `existsByIcon(icon, client?)`（校验 `deleted_at IS NULL`）；所有列表查询维持 `ORDER BY points ASC`；
   - `TeacherProfileMapper` / `TeacherPriceScheduleMapper`：JOIN `dream.price_tiers` 时同步投影 `pt.icon AS price_tier_icon` / `to_pt.icon AS to_price_tier_icon`。
2. **Service 层（`dream-core/src/modules/teacher/`、`notification/`、`orders/` 及 `dream-worker`）**：
   - `PriceTierService`：
     - 统一校验与规范化 `icon`：先 `trim()`，使用 Node 20 原生 `Intl.Segmenter(undefined, { granularity: 'grapheme' })` 校验恰好 `1` 个字素，匹配 `/\p{Extended_Pictographic}/u` 且拒绝数字/键帽符（`/[0-9#*]/`），同时在**唯一性比对前剥离变体选择符 `\uFE0F` 做规范化比对**（防止 `❤` 与 `❤️` 绕过唯一约束），零三方依赖；
     - 事务内校验 `points` 唯一与归一化 `icon` 唯一（叠加 DB 唯一索引兜底捕获 `23505`，分别映射 `PRICE_TIER_POINTS_EXISTS` 与 `PRICE_TIER_ICON_EXISTS`）；
     - 读写分流：**管理页 `listAll()` 直查 DB 不走缓存**（确保永久主管理员写后立即可见）；目录读接口 `listCatalog()` 内置**无定时器整点分钟内存缓存**（`minuteBucket = Math.floor(Date.now() / 60_000)` + single-flight 并发防击穿，遵循 `TDD_STANDARDS.md §2`），在 `createTier` / `toggleStatus` / `softDeleteUnusedTier` 成功后主动清空本实例缓存（多实例 Serverless 环境下跨副本最长 `≤ 60s` 对齐同步）；
     - 审计日志 `beforeState` / `afterState` 同步记录 `icon`。
   - `TeacherService`：
     - `updateProfile` / `updateMonitorTeacher`：接受可选 `currentPriceTierId`；当传入值与当前 `existing.currentPriceTierId` 不同时，在事务 `findByIdForUpdate` 锁内强制校验 `existing.status === 'PENDING_BIND' && existing.accountId === null` 且目标档位 `status === 'ACTIVE'`；若老师已绑定登录账号或已正式上架（`status !== 'PENDING_BIND' || accountId !== null`），直接抛出 `403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN`（永久主管理员亦须走专用调价接口以触发二次确认、轮次校验、作废旧计划与家长通知；注：管理员新建老师 `CreateTeacherSchema` 仍强制同步绑号即 `ACTIVE`，故草稿纠错主要服务于班长建档后的未绑号阶段）；
     - `getMyProfile`（老师视角）继续物理裁剪所有 `priceTier*` 字段（零 `icon`、零 `points`）。
   - `M4B Notification Templates & 全量 1v1 发射点接线`：
     - `PriceDisplayInput` / `NotificationTemplateFacts` 新增可选 `priceTierIcon?: string | null`；
     - `template.privacy.ts` 将 `'priceTierIcon'` 加入 `FINANCE_FIELD_KEYS`，对 `TEACHER` 和 `GROUP_PARENT` 自动物理剥离；
     - `template.formatters.ts` 在 `formatPricePoints` 输出 `priceText` 时若存在 `priceTierIcon`，自动前置图标（如 `🍭（18 积分/节）`、`🍭（18 积分/节）× 4 节，共 72 积分`）；
     - **显式打通所有 1v1 涉价通知发射点**（杜绝渲染器空转）：① `TeacherService`（立即改价/预约调价通知）直接传 `tier.icon`；② `AutoRenewalNotificationAdapter` 与 `dream-worker` `AutoRenewalBatchWorkflow`（自动续费生成/催办/冲突/价格变动通知）复用已注入的 `priceTierMapper` / `PriceTierService` 解析 `priceTierIcon` 传入；③ `dream-backend/src/adapters/schedulingNotification.adapter.ts` 对涉及 1v1 价位的通知注入共享 `PriceTierService` 按积分查图标透传。
3. **Controller / Route 层（`dream-backend`）**：
   - 在 `app.ts` 统一实例化单一 `PriceTierService` 并注入 `staffRoutes`、`StaffController` 及通知适配层，保证管理端写操作立即刷新本实例目录缓存；
   - 权限收紧：全部价位字典与在职单师调价端点直挂 `requirePermanentMasterAdmin`（绕过 0–60s 身份缓存直查 `dream.admin_accounts.is_permanent_primary = TRUE AND status = 'ACTIVE'`）；
   - 新增 `GET /api/dream/v1/price-tiers/catalog`，挂载 `requireRole(['admin', 'monitor', 'parent'])`，纯老师账号直接 `403`（对于兼任家长的老师账号，该接口为其家长工作台服务，老师工作台视角由前端 `activeWorkspace` 隔离与老师专属 API 零输出双重保障）。
4. **Frontend 展示与状态层（`dream-frontend`）**：
   - `usePriceTierStore`：缓存 `PriceTierDto[]`（含 `id / points / icon / labelZh / labelEn / status`），提供 `byPoints` 与 `byId` 索引及 `activeTiers`（已按 `points ASC` 排序）；采用内存分钟桶防抖（60s 内复用，永久主管理员变更字典后立即 `forceRefresh()`），**加载与清空严格绑定当前激活工作台（`activeWorkspace !== 'teacher'`）**——切换至老师工作台或登出时立即重置清空，杜绝兼职账号串视角；
   - `priceTierDisplay.ts`：全端唯一格式化入口，物理隔离 L1 与 L2：
     - `formatPriceTierIconOnly(pointsOrId, directIcon?)` → 仅返回 `icon` 或兜底 `'🏷️'`（**函数签名与实现物理禁止拼接任何数字**）；
     - `formatPriceTierWithPoints(points, locale, directIcon?)` → 返回 `${icon} ${points}积分`（`zh-CN`）或 `${icon} ${points} Pts`（`en-US`）；
     - `PRICE_TIER_FALLBACK_ICON = '🏷️'`。

---

### 4.2 关键业务时序图

#### 4.2.1 永久主管理员新增价位与全端目录缓存同步

```mermaid
sequenceDiagram
    autonumber
    participant Admin as 永久主管理员前端
    participant Auth as requirePermanentMasterAdmin + verifyActiveAccount
    participant Ctrl as StaffController
    participant Svc as PriceTierService (Shared Instance)
    participant DB as PostgreSQL (dream.price_tiers & audit_logs)

    Admin->>Auth: POST /api/dream/v1/admin/price-tiers { points, icon }
    Auth->>DB: 直查 admin_accounts 验 is_permanent_primary=TRUE 且未封禁
    alt 非永久主管理员或账号异常
        Auth-->>Admin: 403 PERMANENT_MASTER_ADMIN_REQUIRED
    else 校验通过
        Auth->>Ctrl: 放行请求（Zod 校验 points 1..200 + icon 非空）
        Ctrl->>Svc: createTier(actorAccountId, input, traceId)
        Svc->>Svc: 单 Emoji 字素合法性校验（禁数字/多字素/纯文本）
        Svc->>DB: BEGIN TX · 校验 points 唯一 & icon 唯一 (deleted_at IS NULL)
        alt 积分或图标重复
            Svc-->>Admin: 409 PRICE_TIER_POINTS_EXISTS / PRICE_TIER_ICON_EXISTS
        else 唯一性通过
            Svc->>DB: INSERT dream.price_tiers (含 icon) + INSERT dream.audit_logs
            Svc->>DB: COMMIT
            Svc->>Svc: invalidateCatalogCache()
            Svc-->>Admin: 201 Created (PriceTierDto)
            Admin->>Admin: usePriceTierStore.forceRefresh()
        end
    end
```

#### 4.2.2 老师编辑时的「草稿纠错 vs 上架锁定」权限判定

```mermaid
sequenceDiagram
    autonumber
    participant Actor as 班长 / 普通管理员
    participant Route as PATCH /monitor|admin/teachers/:id
    participant Svc as TeacherService
    participant DB as PostgreSQL (dream.teacher_profiles)

    Actor->>Route: 提交更新（含 currentPriceTierId）
    Route->>Svc: updateProfile / updateMonitorTeacher
    Svc->>DB: SELECT ... FOR UPDATE (teacher_profiles)
    alt currentPriceTierId 未变化
        Svc->>DB: 正常更新其他档案字段并写 diff 审计
        Svc-->>Actor: 200 OK
    else currentPriceTierId 发生变化
        alt status === 'PENDING_BIND' 且 account_id IS NULL（未上架草稿）
            Svc->>DB: 校验目标价位存在且 status === 'ACTIVE'
            Svc->>DB: UPDATE current_price_tier_id + 写 audit_logs
            Svc-->>Actor: 200 OK
        else 已绑定账号正式上架（ACTIVE / RESIGNING）
            Svc-->>Actor: 403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN
        end
    end
```

---

### 4.3 API 契约与权限矩阵设计

#### 4.3.1 接口权限变更与新增清单

| 端点 | 方法 | 鉴权与权限门禁 | 变更说明 |
| --- | :---: | --- | --- |
| `/api/dream/v1/price-tiers/catalog` | `GET` | `requireRole(['admin', 'monitor', 'parent'])` | **新增**：返回全量未删除价位目录（按 `points ASC`，含 `id/points/icon/labelZh/labelEn/status`），供非老师角色全端渲染图标、过滤启用档位及历史订单/资产回查；`teacher` 调用返回 `403` |
| `/api/dream/v1/monitor/price-tiers` | `GET` | `requireRole('monitor')` | **兼容保留**：返回启用中价位列表，每项新增 `icon` 字段 |
| `/api/dream/v1/admin/price-tiers` | `GET` | **`requirePermanentMasterAdmin`** | **收紧**：原 `requireRole('admin')` 改为仅永久主管理员；返回项新增 `icon` 字段 |
| `/api/dream/v1/admin/price-tiers` | `POST` | **`[requirePermanentMasterAdmin, verifyActiveAccount]`** | **收紧 + 扩展**：Body 新增必填 `icon`（单 Emoji）；`labelZh`/`labelEn` 可由服务端按 `points` 自动生成（兼容前端传参） |
| `/api/dream/v1/admin/price-tiers/:id/status` | `PATCH` | **`[requirePermanentMasterAdmin, verifyActiveAccount]`** | **收紧**：仅永久主管理员可停用/重新启用 |
| `/api/dream/v1/admin/price-tiers/:id` | `DELETE` | **`[requirePermanentMasterAdmin, verifyActiveAccount]`** | **收紧**：仅永久主管理员可删除未使用错档 |
| `/api/dream/v1/admin/teachers/:id/price/immediate` | `PUT` | **`[requirePermanentMasterAdmin, verifyActiveAccount]`** | **收紧**：已上架在职老师立即改价收归永久主管理员 |
| `/api/dream/v1/admin/teachers/:id/price/schedule` | `POST` | **`[requirePermanentMasterAdmin, verifyActiveAccount]`** | **收紧**：已上架在职老师预约下轮调价收归永久主管理员 |
| `/api/dream/v1/admin/teachers/:id/price/schedule` | `DELETE` | **`[requirePermanentMasterAdmin, verifyActiveAccount]`** | **收紧**：撤销待生效预约调价收归永久主管理员 |
| `/api/dream/v1/admin/teachers/:id` | `PATCH` | `[requireRole('admin'), verifyActiveAccount]` | **扩展守卫**：支持可选 `currentPriceTierId`，仅当 `PENDING_BIND && accountId === null` 允许变更；否则 `403` |
| `/api/dream/v1/monitor/teachers/:id` | `PATCH` | `[requireRole('monitor'), verifyActiveAccount]` | **扩展守卫**：支持可选 `currentPriceTierId`，仅当本人所辖、班长未冻结且 `PENDING_BIND && accountId === null` 允许变更；否则 `403` |

#### 4.3.2 核心请求/响应 Schema 与错误码契约

**`PriceTierDto` 统一响应结构（JSON）**：
```json
{
  "id": "prtDev000016",
  "points": 16,
  "icon": "🍬",
  "labelZh": "16积分",
  "labelEn": "16 Pts",
  "status": "ACTIVE",
  "createdBy": null,
  "createdAt": "2026-12-29T00:00:00.000Z",
  "updatedAt": "2026-12-29T00:00:00.000Z"
}
```

**`POST /api/dream/v1/admin/price-tiers` 请求体**：
```json
{
  "points": 30,
  "icon": "🍮",
  "labelZh": "30积分",
  "labelEn": "30 Pts"
}
```

**新增/涉及大写错误码（`dream-core` 统一英文 `ApiError`，前端 `vue-i18n` 双语翻译）**：

| HTTP 状态 | `errorCode` | 触发条件 |
| :---: | --- | --- |
| `400` | `INVALID_PRICE_TIER_ICON` | `icon` 为空、非单个字素、不包含标准 Emoji 或包含数字/键帽字符（`[0-9#*]`） |
| `409` | `PRICE_TIER_ICON_EXISTS` | 同一 `icon` 已被任一未删除价位（`ACTIVE` 或 `DISABLED`）占用 |
| `409` | `PRICE_TIER_POINTS_EXISTS` | 同一 `points` 已被任一未删除价位占用（既有） |
| `403` | `PERMANENT_MASTER_ADMIN_REQUIRED` | 非永久主管理员调用价位字典管理或已上架单师调价端点（复用既有中间件错误码） |
| `403` | `TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN` | 通过老师编辑接口尝试修改已绑定账号/已上架老师的 `currentPriceTierId`（或未来二次入职接口非永久主管理员尝试改价） |

#### 4.3.3 老师二次入职复职防御契约（前瞻强约束）
若后续版本新增或启用老师复职（`RESIGNED -> ACTIVE`）接口：
- 必须向服务层传入 `isPermanentMasterAdmin: boolean`（源自服务端直查结果，禁止信任前端字段）；
- 当 `!isPermanentMasterAdmin` 时：若传入 `currentPriceTierId !== existing.currentPriceTierId`，直接抛出 `403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN`；若原价位已 `DISABLED`，抛出 `409 PRICE_TIER_DISABLED` 并引导由永久主管理员处理。

---

### 4.4 数据库与迁移设计

#### 4.4.1 迁移脚本：`db-schema/migration_v023_price_tier_icons.sql`
遵循显式 `dream.` 前缀、12 位短 ID（`VARCHAR(12)`）与幂等可重放原则：

1. **DDL 扩展（分阶段安全落库）**：
   - 第一步：`ALTER TABLE dream.price_tiers ADD COLUMN IF NOT EXISTS icon VARCHAR(16);`
   - 第二步：**存量标准 3 档幂等回填**：
     - `points = 16` → `'🍬'`
     - `points = 18` → `'🍭'`
     - `points = 21` → `'🍫'`
     （条件：`WHERE deleted_at IS NULL AND (icon IS NULL OR btrim(icon) = '')`）
   - 第三步：**新增 4 档幂等种子（7 档齐备）**：
     - `('prtDev000026', 26, '26积分', '26 Pts', '🍰', 'ACTIVE', NULL)`
     - `('prtDev000031', 31, '31积分', '31 Pts', '🧃', 'ACTIVE', NULL)`
     - `('prtDev000039', 39, '39积分', '39 Pts', '🍸', 'ACTIVE', NULL)`
     - `('prtDev000045', 45, '45积分', '45 Pts', '🍹', 'ACTIVE', NULL)`
     使用 `ON CONFLICT (points) WHERE deleted_at IS NULL DO UPDATE SET icon = EXCLUDED.icon WHERE dream.price_tiers.icon IS NULL OR btrim(dream.price_tiers.icon) = ''`（确保若某环境提前手工建过 `26/31/39/45` 也能无冲突补齐图标！）。
   - 第四步：**软删除历史行安全回填 + 存量非标档位预检门禁**：
     - 先对已软删除的历史行（`WHERE deleted_at IS NOT NULL AND (icon IS NULL OR btrim(icon) = '')`）统一回填占位 `'🏷️'`（因其 `deleted_at IS NOT NULL`，不进入 `uq_price_tiers_icon_active` 部分唯一索引，彻底消除 `SET NOT NULL` 扫描软删除行崩溃的风险）；
     - 紧接着使用 `DO $$ ... $$` 预检：若仍存在任何未删除（`deleted_at IS NULL`）且 `icon IS NULL OR btrim(icon) = ''` 的存量非标档位（即除 `16/18/21/26/31/39/45` 外的历史档位），立即 `RAISE EXCEPTION` fail-fast 报错提示运维先显式补齐其唯一 Emoji 图标（绝不静默填重复默认值）。
   - 第五步：**强约束与部分唯一索引**：
     - `ALTER TABLE dream.price_tiers ALTER COLUMN icon SET NOT NULL;`
     - `ALTER TABLE dream.price_tiers DROP CONSTRAINT IF EXISTS chk_price_tier_icon_nonempty;`
     - `ALTER TABLE dream.price_tiers ADD CONSTRAINT chk_price_tier_icon_nonempty CHECK (btrim(icon) <> '');`
     - `CREATE UNIQUE INDEX IF NOT EXISTS uq_price_tiers_icon_active ON dream.price_tiers (icon) WHERE deleted_at IS NULL;`

2. **同步基线文件**：
   - 同步更新 `db-schema/schema.sql` 中 `dream.price_tiers` 定义及 `uq_price_tiers_icon_active` 索引；
   - 同步更新 `db-schema/seed_dev.sql` 使其初始化 7 档完整种子（`16/18/21/26/31/39/45` 含对应图标）。

3. **落库校验 SQL（上线联调门禁）**：
   - 校验存在 7 档启用中记录且 `icon` 均非空且两两唯一；
   - 校验唯一索引 `uq_price_tiers_icon_active` 与非空约束 `chk_price_tier_icon_nonempty` 已生效。

---

### 4.5 前端展示矩阵与组件改造清单

#### 4.5.1 全局 Store、路由水合与调用点迁移铁律
- 按 `TDD_STANDARDS.md §2.1` **模式 A（有界字典端侧全量）**：价位字典总条数极小（通常 `7～20` 条，JSON `< 2KB`），由 `usePriceTierStore` 从 `GET /api/dream/v1/price-tiers/catalog` 拉取并保留在 Pinia 内存中（60 秒分钟桶对齐防重复请求，不写入 `IndexedDB`）。
- **多角色工作台隔离**：`usePriceTierStore.ensureLoaded()` 必须校验当前激活工作台 `activeWorkspace !== 'teacher'`，切入老师工作台或登出时自动 `reset()` 清空，避免老师兼家长账号发生视角串扰。
- **路由冷刷水合防误杀**：`dream-frontend/src/router/index.ts` 新增 `meta.requiresPermanentPrimary: true` 守卫分支，且**必须在等待 `authStore` 身份初始化/水合完成之后**再判定 `authStore.isPermanentPrimary`，杜绝永久主管理员直接打开或 F5 刷新 `/admin/price-tiers` 时因水合未完被误拦。
- **强制清除非管理页 `listAdminPriceTiers()` 调用**：全仓库**仅允许 `PriceTierSettingsView.vue` 调用 `listAdminPriceTiers()`**；必须将 `dream-frontend/src/api/staff.ts`（`listPriceTiersForRole`）、`AvailabilityBoardView.vue`、`TeacherDirectoryView.vue` 与 `OrdersView.vue` 全部迁移至 `usePriceTierStore`（`/price-tiers/catalog`），确保普通管理员零 `403` 回归。

#### 4.5.2 全端页面分级落地映射表

| 层级 | 涉及前端文件 / 模块 | 改造要点 |
| :---: | --- | --- |
| **L0 隐藏** | 老师工作台全部页面（`TeacherHomeView`、`CalendarView` 老师视角、`ProfileView` 老师视角、`TeacherCardView` 自查等） | 不调用 `/price-tiers/catalog`，切入老师工作台清空 `priceTierStore`，不渲染任何价位图标与积分数 |
| **L1 纯图标** | `TeacherDirectoryView.vue` | **迁出 `listAdminPriceTiers()` 改用 `priceTierStore`**；老师卡片、待生效调价徽标、新建老师下拉、未绑定草稿编辑下拉全部调用 `formatPriceTierIconOnly`；非永久主管理员隐藏顶部「价位字典」按钮与【调价操作】按钮；已绑定上架老师编辑态价位只读锁定并展示提示；**未绑定草稿老师**（`PENDING_BIND && !accountId`）编辑态放开初始价位下拉可修改 |
| **L1 纯图标** | `TeacherCardView.vue` | 老师名片当前价位与待生效调价提示改纯图标 |
| **L1 纯图标** | `AvailabilityBoardView.vue` + `AvailabilityTeacherCard.vue` | **迁出 `listAdminPriceTiers()` 改用 `priceTierStore`**；顶部价位筛选胶囊与老师卡片徽标改纯图标，维持按底层 `points ASC` 排序 |
| **L1 纯图标** | `CalendarView.vue`（含代课候选老师抽屉） | 老师切换下拉副标题、单师课表顶部价位徽标、快捷约课余额分组（`🍬 × 4`）、待排分组汇总、**代课候选老师列表价位徽标**与跨价位报错提示全改纯图标 |
| **L1 纯图标** | `ParentTempBookingSheet.vue` | 价位切换胶囊、老师徽标、余额不足提示改纯图标 |
| **L1 纯图标** | `MonitorTeachersLoadSheet.vue` | 老师负荷粘性价位徽标改纯图标 |
| **L1 纯图标** | `TodayDispatchView.vue` + `TodayDispatchGrid.vue` + `TodayDispatchFreeSheet.vue` | 对比价位表头、**代课候选老师列表**与空闲时段抽屉老师价位改纯图标 |
| **L1 纯图标** | `FamilyHomeFeedSection.vue` | 家长首页「自家信息流」待排课次分组胶囊改为 `🍬 × 4` |
| **L1 纯图标** | `ClassManagementView.vue` | 新建/编辑小班选主讲老师下拉附注改为老师 1v1 价位图标（小班自身「单节学费积分」保持 L3 不动） |
| **L1 纯图标** | `OrdersView.vue`（仅「课次划转」弹窗） | 原数字输入框 `priceTierPoints` 替换为 `DreamDrawerSelect` 图标单选框（按 `points ASC` 排序，纯图标选项） |
| **L2 双显** | `PriceTierSettingsView.vue` + `router/index.ts` + `ProfileView.vue` + `MonitorManagementView.vue` | 路由加 `requiresPermanentPrimary: true` 守卫（水合后校验，非永久主管理员拦截并提示）；3 处入口仅 `authStore.isPermanentPrimary` 可见；**维持现有「启用中 / 已停用」双段列表布局（不新增前端审计 Tab）**；列表卡片/确认弹窗/新增弹窗增加必填 Emoji 图标选择器（内置推荐常用 Emoji 快捷点选 + 单 Emoji 手输）与双显实时预览；**遵循 `TDD_STANDARDS.md §3.9` 弹窗内 `modalError` + 字段级 `fieldErrors` 隔离** |
| **L2 双显** | `TeacherDirectoryView.vue`（仅永久主管理员【调价操作】弹窗） | 当前生效价位、待调价位与目标价位下拉调用 `formatPriceTierWithPoints` 显示 `🍬 16积分` / `🍬 16 Pts` |
| **L2 双显** | `OrdersView.vue` + `OrderDetailView.vue` + `RenewalOrderEditSheet.vue` + `api/staff.ts` | **`listPriceTiersForRole` 迁出 `listAdminPriceTiers()` 改走 `/price-tiers/catalog`**；1v1 购课单价位下拉、订单明细与续费编辑抽屉采用 `formatPriceTierWithPoints` 双显，应付/实付/差额保持原样 |
| **L2 双显** | `ParentAssetsView.vue` | 待排课次分组显示 `🍬 16积分 × 4节`，购课记录卡片显示 `学员 · 🍬 16积分`，流水明细保留积分 |
| **L3 财务** | `CreditDeductionsView.vue` | 清退分组中 1v1 价位标签改纯图标 `🍬`，核销总积分、单节/备课费合计与各持有人分摊积分保留积分数 |
| **L3 财务** | `SalaryReportsView.vue` / `SalaryReportDetailView.vue` / `TransferOrdersView.vue` / `TransferOrderDetailView.vue` / `OperationsReportPanel.vue` | 保持既有积分展示口径不变 |

---

## 5. 风险评估与缓解 (Risks)

| 风险 | 影响 | 概率 | 缓解措施 |
| --- | :---: | :---: | --- |
| **生产/测试库存在软删除历史行或除 16/18/21 之外的存量价位，导致迁移 `NOT NULL` 失败** | 高 | 中 | 迁移脚本先对 `deleted_at IS NOT NULL AND icon IS NULL` 回填 `'🏷️'`（不受部分唯一索引影响），再执行 `DO $$` 预检确保未删除非标档位显式补齐后才执行 `SET NOT NULL` |
| **普通管理员高频页面遗留 `listAdminPriceTiers()` 调用导致收紧接口后报 `403`** | 高 | 高 | 强制迁出 `api/staff.ts`（`listPriceTiersForRole`）、`AvailabilityBoardView`、`TeacherDirectoryView`、`OrdersView` 至 `/price-tiers/catalog`，收尾以 `git grep listAdminPriceTiers` 零残留门禁验收 |
| **前端个别页面漏改或异步加载竞态导致瞬态闪现积分数** | 中 | 中 | 建立唯一纯函数 `formatPriceTierIconOnly`（物理不输出数字、缺失兜底 `🏷️`），覆盖代课候选老师抽屉，并配合单测与 L1 视图巡检 |
| **Emoji 变体选择符（如 `❤` vs `❤️`）绕过唯一约束** | 低 | 中 | 服务端在唯一性比对前统一剥离 `\uFE0F` 规范化比对（同时数据库唯一索引做最终防线），彻底阻止同形异码重复入库 |
| **多实例缓存跨节点延迟（≤ 60s）与多角色兼职视角串扰** | 中 | 低 | `GET /admin/price-tiers` 直查 DB 保证管理页即时一致；`/price-tiers/catalog` 明确 `≤ 60s` 跨实例 SLA；前端 `usePriceTierStore` 严格按 `activeWorkspace !== 'teacher'` 隔离并在切工作台时清空 |

---

## 6. 实施计划 (Implementation Plan)

按 `GEMINI.md` 强制要求，所有 `.sql` / `.ts` / `.vue` 业务源码改动走 **`subagent-driven-development`**（实施子代理 + 独立 Reviewer 复核）：

| 阶段 | 任务包 | 涉及工作区 | 交付物与门禁 |
| --- | --- | --- | --- |
| **Phase 1** | DB 迁移与种子同步 | `db-schema` | `migration_v023_price_tier_icons.sql`、`schema.sql`、`seed_dev.sql` |
| **Phase 2** | Core 价位图标校验、缓存、老师草稿纠错、M4B 通知格式与 Worker 续费接线 | `@topeetop/dream-core` · `@topeetop/dream-worker` | `PriceTierMapper`、`PriceTierService`、`TeacherProfileMapper`、`TeacherService`、`template.privacy.ts`、`template.formatters.ts`、`AutoRenewalNotificationAdapter`、`AutoRenewalBatchWorkflow` + 单元测试、`npm test` + `npm run build` |
| **Phase 3** | Backend 权限收口、目录端点与通知适配接线 | `@topeetop/dream-backend` | `app.ts`、`staff.routes.ts`、`StaffController.ts`、`schedulingNotification.adapter.ts` + 更新 `m1bStaff.test.ts` / `phase0DefaultWiring.test.ts` 并新增四角色权限矩阵集成测试、`npm test` + `npm run build` |
| **Phase 4** | Frontend 图标 Store、L0～L3 全端改造与路由入口收口 | `@topeetop/dream-frontend` | `priceTierStore`、`priceTierDisplay.ts`、`router/index.ts`、20+ 视图组件、`i18n/index.ts` + 单元测试、`npm run audit:ui` + `APP_ENV=test npm run build` |
| **Phase 5** | 存量文档/原型同步与全量独立复核 | `docs/` · `prototype/` | 同步 `m1b_teacher_profile.md`、`GLOSSARY.md`、帮助文档与原型；`npm run docs:check`、`audit-conventions.sh`、独立 Whole-Diff Reviewer 复核 |

---

## 7. 安全设计考虑 (Security Considerations)

严格对照 [TDD_STANDARDS.md §3](../TDD_STANDARDS.md#3-安全设计强制检查清单-security-checklist) 落地以下防线：

1. **IDOR 与角色越权物理隔离**：
   - `GET /api/dream/v1/price-tiers/catalog` 强制 `requireRole(['admin', 'monitor', 'parent'])`，老师角色物理返回 `403`；
   - `GET/POST/PATCH/DELETE /admin/price-tiers*` 与 `PUT/POST/DELETE /admin/teachers/:id/price/*` 全部强制 `requirePermanentMasterAdmin`（直查 `dream.admin_accounts.is_permanent_primary = TRUE AND status = 'ACTIVE'`，绕过内存身份缓存，严禁信赖前端传参）。
2. **高危写操作二次验活（策略 B）**：所有价位字典写操作、单师调价操作与老师档案编辑均叠加 `verifyActiveAccount`，防止已封禁/停用账号在 Token 未过期窗口内操作。
3. **并发与行级锁**：
   - `PriceTierService.createTier` 在 `executeTx` 内结合部分唯一索引防并发重插相同 `points` 或 `icon`；
   - `TeacherService.updateProfile` / `updateMonitorTeacher` 在 `executeTx` 内通过 `findByIdForUpdate` 锁定老师行，防止并发绑定账号瞬间绕过“仅未上架草稿可改初始价位”的守卫。
4. **L0 隐私响应前裁剪**：`TeacherService.getMyProfile`、老师视角日历网格与 `M4B template.privacy.ts` 均在服务端响应生成前物理裁剪 `priceTierIcon` 与 `priceTierPoints`，绝不向老师端吐出价位数据。
5. **前端弹窗报错与选人契约**：`PriceTierSettingsView` 新增弹窗严格使用 `DreamModal` + `modalError` + `fieldErrors`（`parseApiFormError`）；课次划转弹窗使用 `DreamDrawerSelect` 选择价位图标，零手填内部 ID 或数字。

---

## 8. 测试策略 (Testing Strategy)

| 测试层级 | 覆盖重点 | 关键断言用例 |
| --- | --- | --- |
| **Core 单元测试**（Jest + DI `mockDb`） | `PriceTierService`、`TeacherService`、M4B 格式化与隐私守卫 | ① 合法单 Emoji 创建成功并写入审计日志（含 `icon`）；② 空值/纯文字/多 Emoji/数字键帽 `1️⃣` 抛出 `400 INVALID_PRICE_TIER_ICON`；③ 重复图标（含已停用）抛出 `409 PRICE_TIER_ICON_EXISTS`，未用错档删除后可复用；④ `PENDING_BIND && accountId === null` 允许编辑 `currentPriceTierId`，已绑定上架老师抛出 `403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN`；⑤ `template.privacy` 对 `TEACHER` 与 `GROUP_PARENT` 剥离 `priceTierIcon`，对 1v1 家长正确拼接 `🍭（18 积分/节）` |
| **Backend 集成测试**（Fastify `inject`） | `staff.routes.ts` 四角色权限矩阵 | ① 普通管理员访问 `/admin/price-tiers*`（含 `GET`）及 3 个 `/admin/teachers/:id/price/*` 全部 `403`；② 永久主管理员全部放行；③ `GET /price-tiers/catalog` 对 `admin`/`monitor`/`parent` 返回 `200`（按 `points ASC` 含 `icon`），对 `teacher` 返回 `403`；④ 班长/普通管理员编辑未绑定草稿老师改价位 `200`，编辑已绑定老师改价位 `403` |
| **Frontend 单元测试**（Vitest） | `priceTierDisplay.ts`、`usePriceTierStore`、路由守卫与关键视图逻辑 | ① `formatPriceTierIconOnly` 任何输入均绝不输出数字，缺失返回 `🏷️`；② `formatPriceTierWithPoints` 正确输出中英双显格式；③ 非永久主管理员导航至 `/admin/price-tiers` 被路由守卫拦截；④ 7 档按底层 `points ASC` 固定排序 |
| **静态与构建门禁** | 全仓库质量闸门 | `npm run audit:ui --workspace=@topeetop/dream-frontend`、`APP_ENV=test npm run build --workspace=@topeetop/dream-frontend`、`npm run build --workspace=@topeetop/dream-core`、`npm run build --workspace=@topeetop/dream-backend`、`npm run docs:check`、`audit-conventions.sh` |

---

## 9. 监控与可观测性 (Monitoring & Observability)

- **结构化日志与追踪**：所有价位字典变更与单师调价操作均携带 `trace_id` 经 `@topeetop/telemetry-core` 输出标准 JSON 日志，并持久化至 `dream.audit_logs`（`module = 'M1B'`，包含 `icon` 前后快照）。
- **重点观测指标**：
  - 监控 `403 PERMANENT_MASTER_ADMIN_REQUIRED` 与 `403 TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN` 突发增长（可快速识别遗漏隐藏的旧入口按钮或权限误判）；
  - 监控前端 `🏷️` 兜底图标出现率（上线后应为 `0`，一旦出现说明存在未补齐图标的存量或异常档位）。

---

## 10. 回滚方案 (Rollback Plan)

- **数据库向前兼容（零破坏回滚）**：`dream.price_tiers.icon` 为纯新增列，不修改或删除任何既有列（`points` / `label_zh` / `label_en` 原封不动）。若应用需紧急回滚至上一版本镜像：
  - 旧版本后端只查询/使用既有列，读取 `dream.price_tiers` 完全兼容；仅若旧版尝试 `POST /admin/price-tiers` 新增档位会因 `icon NOT NULL` 失败，必要时可执行一条无损 DDL `ALTER TABLE dream.price_tiers ALTER COLUMN icon DROP NOT NULL;` 即刻恢复旧版写入能力，无需删列或丢数据。
- **前端与路由回滚**：应用镜像回滚后自动恢复旧版数字展示与管理员权限，无任何本地持久化脏缓存（`usePriceTierStore` 仅驻留内存）。

---

## 11. 本地架构自检表 (Architecture Self-Check)

| 自检项 | 合规结论 | 说明 |
| --- | :---: | --- |
| **官方技术选型基线（零私自替换）** | ✅ 通过 | 严格沿用 Fastify + Zod + PostgreSQL `dream.` + 整点分钟无定时器缓存 + Vue 3 + Pinia + Tailwind CSS + `vue-i18n`；Emoji 校验用 Node 20 原生 `Intl.Segmenter`，零新增重型三方依赖 |
| **SQL 与短 ID / 单 Schema 规约** | ✅ 通过 | 所有 SQL 收敛于 `dream-core/src/db/*Mapper.ts`，显式 `dream.price_tiers` 前缀；新增 4 档种子主键 `prtDev000026` / `prtDev000031` / `prtDev000039` / `prtDev000045`（12 位 `VARCHAR(12)`），零 `SERIAL` / 36 位 UUID |
| **服务端无定时器约束（Serverless 安全）** | ✅ 通过 | `PriceTierService` 目录缓存采用整点分钟桶 + single-flight，零 `setInterval` / `setTimeout` |
| **RBAC / IDOR / 策略 B 验活** | ✅ 通过 | 价位字典管理与已上架单师调价全部 `requirePermanentMasterAdmin` + `verifyActiveAccount`；`/price-tiers/catalog` 物理拒绝 `teacher`（`403`）；草稿期纠错在事务锁内二次核验 `PENDING_BIND && account_id IS NULL` |
| **L0 隐私响应前裁剪与资金/财课红线** | ✅ 通过 | 老师端与小班家长端在服务端响应与 M4B `template.privacy.ts` 层面物理剔除 `priceTierIcon`；底层计费/分账/尾差/资金持有人逻辑零触碰 |
| **`dream-core` 零中文与双语错误码** | ✅ 通过 | 新增 `INVALID_PRICE_TIER_ICON`、`PRICE_TIER_ICON_EXISTS`、`TEACHER_PRICE_CHANGE_REQUIRES_PERMANENT_ADMIN` 全部英文 `ApiError` + 大写错误码，翻译收口前端 `vue-i18n` |
| **前端 100% Tailwind 与弹窗/组件复用** | ✅ 通过 | 价位管理弹窗与课次划转下拉全部复用 `DreamModal` / `DreamDrawerSelect` / `DreamFormInput` / `DreamButton` + `parseApiFormError`，零手写 CSS |
| **DB 迁移版本号与落库校验** | ✅ 通过 | 明确规划 `migration_v023_price_tier_icons.sql`（含存量非标档位预检、3 档回填、4 档幂等种子、唯一索引）及落库校验 SQL |
