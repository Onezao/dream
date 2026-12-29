# TDD — 试课学员单次购课节数上限动态配置 (`trial_order_max_lessons`)

| 字段 | 内容 |
| --- | --- |
| **文档代号** | `TDD-M0B-TrialLimit` |
| **关联 PRD** | [m0b_trial_order_limit_config.md](../prd/m0b_trial_order_limit_config.md) |
| **关联基线文档** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](../CODING_STANDARDS.md) ｜ [BUSINESS_RULES.md](../BUSINESS_RULES.md) ｜ [infra_shared_foundations.md](./infra_shared_foundations.md) ｜ [m2_orders_and_deductions.md](./m2_orders_and_deductions.md) ｜ [m2a_m3d_pre_schedule_hold.md](./m2a_m3d_pre_schedule_hold.md) |
| **项目规模** | 小型增量迭代（< 1 周） |
| **状态** | Approved（已批准实施） |
| **创建日期** | 2026-12-29 |
| **最近更新** | 2026-12-29 |

---

## 1. 背景与上下文 (Context)

Dream 平台已建有基于 `dream.system_configs` 的动态运营参数基础设施（详见 [infra_shared_foundations.md](./infra_shared_foundations.md)），采用**无定时器整点分钟内存缓存**、**Zod 强校验白名单**、**唯一永久主管理员写鉴权**与**同事务审计日志**四层治理架构，并在管理员工作台 Tab 4（`/admin/settings`）提供「系统运营参数配置」只读展示页。

当前，「待认领试课学员（`UNBOUND`）」单次 1v1 购课与排课预占节数上限仍以代码常量硬编码于订单服务与前端表单中，导致每次运营活动临时放宽或回调该阈值均需修改源码并重新发布。本次技术方案将该规则接入现有动态运营配置体系，实现免发版动态调控、多端口径统一及历史在途单据无感兼容。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 待解决的问题
1. **阈值变更强耦合发版**：临时活动放宽至 50 节、活动结束后改回 20 节，都需要前后端改动代码并走全量构建发布，运维成本高且存在回滚延迟。
2. **前后端与文档口径容易漂移**：前端提示文案、前端截断逻辑、后端 4 个下单/改单入口校验、超限报错文案分散在多处，手动改常量容易漏改。
3. **跨角色读取权限断层**：现有管理员配置列表接口仅对平台管理员开放，而一线开单与排课主力为**班长**；需要一条最小权限只读通道让班长侧表单实时感知当前生效上限，同时严禁暴露其他后台系统配置。

### 2.2 为什么现在解决
近期试课活动需要即时启用 `50` 节上限并在数日后无缝切回 `20` 节；利用平台现成的 `dream.system_configs` 基础设施接入该参数，改动小、风险可控，且一次投入即可永久免除同类发版运维负担。

---

## 3. 范围界定 (Scope)

### ✅ 本期范围内 (In Scope)
- 在 `dream.system_configs` 新增可编辑配置键 `trial_order_max_lessons`（初始种子值 `50`，校验区间 `1～100` 整数，缺失或损坏时兜底回落 `50`）。
- 后端订单领域 4 个试课入口统一动态读取该参数并执行单次节数上限校验；超限时在标准化错误响应中携带当前上限元数据。
- 后端新增最小权限只读接口 `GET /api/dream/v1/orders/operational-limits`，供 `admin` 与 `monitor` 前端表单获取当前生效上限。
- 管理员「系统运营参数配置」页（`/admin/settings`）在「排课与续费运营参数」区块新增该参数的只读展示卡片（中英双语）。
- 购课单新建表单、待付款预排单编辑抽屉及通用错误码翻译层全面升级为动态参数插值，消除固定数值硬编码。
- 保障不追溯历史：调低上限后，存量「待付款确认」试课单确认收款不受阻断。

### ❌ 本期范围外 (Out of Scope)
- 「系统运营参数配置」页面暂不新增前端在线编辑按钮或编辑弹窗（维持只读展示，写操作走既有 `PUT /api/dream/v1/admin/configs/:key` 或受控运维通道）。
- 不改为试课学员生命周期累计节数上限，仍保持单笔订单校验。
- 不放开试课单强制提交改价，不改动价位字典（`1～200`）、小班容量（`2～20`）或备注字数（`1～200`）上限。
- 不暴露此前已在 `/admin/settings` 隐藏的未接线系统参数。

### 🔮 后续演进预留 (Future V2+)
- 未来若需在前端页面直接编辑运营参数，仅需在 `/admin/settings` 按永久主管理员身份条件挂载编辑抽屉并调用既有 `PUT /api/dream/v1/admin/configs/:key` 即可，后端契约与审计无需二次改造。
- 若未来新增更多面向班长/家长表单的动态阈值，可直接扩展 `GET /api/dream/v1/orders/operational-limits` 响应字段，无需再建新端点。

---

## 4. 技术方案 (Technical Solution)

### 4.1 总体架构与数据流

系统严格沿用官方全栈选型基线（Fastify + Zod + PostgreSQL `dream.` Schema + `SystemConfigService` 整点分钟缓存 + Vue 3 + vue-i18n + Tailwind CSS），不引入任何新增中间件或第三方依赖。

```mermaid
flowchart LR
    subgraph DB["PostgreSQL (dream Schema)"]
        CFG[("dream.system_configs<br/>key: trial_order_max_lessons")]
        AUD[("dream.audit_logs<br/>SYSTEM_CONFIG_UPDATED")]
    end

    subgraph Core["dream-core 共享领域层"]
        SCS["SystemConfigService<br/>整点分钟内存缓存 (<=60s)<br/>getTrialOrderMaxLessons()"]
        COS["CourseOrderService<br/>4 大试课入口动态校验"]
    end

    subgraph Backend["dream-backend API 层"]
        ADM_API["GET /admin/configs (admin)<br/>PUT /admin/configs/:key (主管理员)"]
        ORD_API["GET /orders/operational-limits (admin/monitor)<br/>POST/PATCH /orders/* & 排课写接口"]
    end

    subgraph Frontend["dream-frontend PWA"]
        SET_VIEW["/admin/settings<br/>只读展示卡片"]
        ORD_VIEW["新建购课单 / 编辑预排单<br/>动态提示 + 自动收敛 + 错误插值"]
    end

    ADM_API -->|读/写 + 审计| SCS
    SCS <-->|缓存未命中加载 / 事务写入| CFG
    SCS -->|同事务写审计| AUD
    ORD_API -->|查限额| SCS
    ORD_API -->|下单/预排/改单| COS
    COS -->|UNBOUND 时读取| SCS

    SET_VIEW -->|GET /admin/configs| ADM_API
    ORD_VIEW -->|GET /orders/operational-limits| ORD_API
    ORD_VIEW -->|提交订单 / 400 details.maxLessons| ORD_API
```

### 4.2 核心架构决策：前端如何获取该变量（双通道 + 终极兜底）

前端按**使用场景与角色权限边界**分为两条清晰、最小权限的读取通道，外加一层服务端报错动态回传兜底：

| 场景 | 目标页面 / 组件 | 调用接口 | 允许角色 | 读取方式与缓存策略 |
| --- | --- | --- | --- | --- |
| **通道 1：后台治理只读展示** | 管理员 Tab 4「系统运营参数配置」页（`/admin/settings`） | `GET /api/dream/v1/admin/configs`（复用现有接口） | `admin`（主管理员 & 普通管理员） | 进入页面时实时请求（`NetworkFirst`）；从返回列表中按 `configKey === 'trial_order_max_lessons'` 取值，渲染当前生效值（`N 节`）、范围（`1–100 节`）与 `updatedAt`。 |
| **通道 2：开单 / 改单表单动态约束** | 购课单列表新建抽屉、订单详情/列表打开的「编辑预排单」抽屉 | `GET /api/dream/v1/orders/operational-limits`（本次新增轻量接口） | `admin`、`monitor` | 页面初始化或打开表单抽屉时按需拉取（内存态响应式变量，初始默认值 `50`；**禁止写入 LocalStorage 长期持久化**，防止后台改值后前端长期滞留旧值）；接口异常时静默保留兜底值 `50`，不阻断表单打开。 |
| **通道 3：提交期服务端终极兜底** | 全部 4 个下单/预排/改单/快速录单提交入口（含日历 M3D 预排弹窗） | 任意写接口返回 `400` 错误载荷 | `admin`、`monitor` | 即使用户页面停留很久未刷新、期间管理员刚将上限由 `50` 改回 `20`，提交时后端仍按实时配置拒绝并在响应 `details.maxLessons` 中返回最新生效值 `20`，前端统一错误翻译器自动插值展示「`试课购课单总节数需在 1 至 20 节之间`」。 |

**为什么不把参数塞进 JWT、LocalStorage 或现有 `/admin/configs`？**
- **不复用 `/admin/configs` 给班长**：该接口包含全局治理配置，权限锁定 `requireRole('admin')`，放开给班长违反最小权限原则。
- **不塞进 JWT / 身份接口长期缓存**：JWT 与本地登录态有效期长，后台调参后无法在 60 秒内让已登录班长端实时刷新提示文案。
- **不入前端 L2/L3 持久化缓存**：动态运营参数属于轻量实时规则读，请求体积不足 100 字节且后端直出内存缓存，按页面/抽屉生命周期实时获取最简洁、零脏缓存风险。

### 4.3 关键业务时序图

```mermaid
sequenceDiagram
    actor MasterAdmin as 永久主管理员
    actor Monitor as 班长 (前端表单)
    participant API as dream-backend
    participant ConfigSvc as SystemConfigService (分钟桶缓存)
    participant OrderSvc as CourseOrderService
    participant DB as PostgreSQL (dream)

    Note over MasterAdmin,DB: 场景 A：动态调整上限（例如活动结束后 50 -> 20）
    MasterAdmin->>API: PUT /api/dream/v1/admin/configs/trial_order_max_lessons { valueJson: 20, reason }
    API->>API: 校验 requirePermanentMasterAdmin + verifyActiveAccount + Zod(1..100)
    API->>ConfigSvc: updateMutableConfig(...)
    ConfigSvc->>DB: 事务更新 system_configs + 写入 audit_logs
    ConfigSvc->>ConfigSvc: 立即失效本实例分钟桶缓存 (多实例 <=60s 自然过期)
    API-->>MasterAdmin: 200 OK (返回最新配置记录)

    Note over Monitor,DB: 场景 B：班长打开开单表单并提交试课单
    Monitor->>API: GET /api/dream/v1/orders/operational-limits
    API->>ConfigSvc: getTrialOrderMaxLessons()
    ConfigSvc-->>API: 20 (命中内存缓存 / 首次加载)
    API-->>Monitor: 200 OK { data: { trialOrderMaxLessons: 20 } }
    Monitor->>Monitor: 表单提示渲染 "1–20 节" & 切换试课学员自动收敛至 <=20

    Monitor->>API: POST /api/dream/v1/orders (试课学员, 21 节)
    API->>OrderSvc: createOneOnOneOrder(...)
    OrderSvc->>ConfigSvc: resolveTrialMaxLessons() -> 20
    OrderSvc-->>API: 400 TRIAL_ORDER_LESSON_LIMIT { details: { maxLessons: 20 } }
    API-->>Monitor: 前端解析 details.maxLessons 并展示 "1 至 20 节"
```

### 4.4 API 契约设计

#### 4.4.1 新增：获取订单运营限额（面向班长与管理员）

| 项目 | 规格 |
| --- | --- |
| **路径与方法** | `GET /api/dream/v1/orders/operational-limits`（路由注册顺序置于 `/orders/:id` 参数路由之前） |
| **认证与权限** | `authenticateAndResolveProfile` + `requireRole(['admin', 'monitor'])`（`teacher` / `parent` 返回 `403`） |
| **查询参数** | 无 |

**成功响应 (`200 OK`)**：
```json
{
  "data": {
    "trialOrderMaxLessons": 50
  }
}
```

#### 4.4.2 复用：管理员查看与更新系统运营配置

| 端点 | 方法 | 权限 | 说明 |
| --- | --- | --- | --- |
| `/api/dream/v1/admin/configs` | `GET` | `requireRole('admin')` | 自动包含 `configKey = "trial_order_max_lessons"` 记录，供 `/admin/settings` 只读展示 |
| `/api/dream/v1/admin/configs/:key` | `PUT` | `requirePermanentMasterAdmin` + `verifyActiveAccount` | 接受 `key = "trial_order_max_lessons"`，`valueJson` 经白名单强校验为 `1..100` 整数，`reason` 选填（1–200 字，后端兼容原上限） |

**更新请求示例 (`PUT /api/dream/v1/admin/configs/trial_order_max_lessons`)**：
```json
{
  "valueJson": 20,
  "reason": "试课大促结束，恢复默认 20 节单次上限"
}
```

#### 4.4.3 增强：超限错误响应契约（前后端统一动态插值）

当待认领试课学员（`UNBOUND`）在任一入口超出当前生效上限 `N` 时，返回 HTTP `400`：
```json
{
  "error": "Trial student orders must contain between 1 and 20 lessons",
  "errorCode": "TRIAL_ORDER_LESSON_LIMIT",
  "details": {
    "maxLessons": 20
  }
}
```
- 涉及错误码：`TRIAL_ORDER_LESSON_LIMIT`（新建 1v1 购课单、人工预排建单、编辑人工预排单）与 `TRIAL_LESSON_LIMIT_EXCEEDED`（2 步合 1 步快速录单）。
- 前端统一错误翻译层检测 `details.maxLessons`：存在时按中英文模板动态渲染上限数值；缺失时回退至无数字占位符的兜底错误提示，防止字面量 `{maxLessons}` 泄漏到界面。

### 4.5 数据库与迁移设计

- **表结构变更**：**零 DDL 变更**，完全复用既有 `dream.system_configs` 与 `dream.audit_logs`。
- **新增数据迁移脚本**：`migration_v022_system_config_trial_order_max_lessons.sql`（同步更新开发种子文件），在 `dream.system_configs` 幂等插入一条记录：
  - `id`: `cfg_tril_001`（符合 12 位短 ID 规范）
  - `config_key`: `trial_order_max_lessons`
  - `value_json`: `50`（JSON 数字）
  - `description`: `Max lessons per single 1v1 order/pre-schedule for UNBOUND trial student (1-100)`
  - `is_editable`: `TRUE`
  - `is_locked_immutable`: `FALSE`
- **迁移幂等性**：使用 `WHERE NOT EXISTS (SELECT 1 FROM dream.system_configs WHERE config_key = 'trial_order_max_lessons' AND deleted_at IS NULL)`，重复执行安全无副作用。
- **不追溯历史保证**：不添加数据库层面对历史订单表 `total_lessons` 的 `CHECK` 约束；确认收款路径不读取也不校验此参数。

### 4.6 缓存与装配一致性设计

- **单一缓存实例共享**：在后端应用组合根中，将 `SystemConfigService` 实例化顺序提升至 `CourseOrderService` 之前，并向 `AdminConfigController`、`OrdersController`、`CourseOrderService` 注入**同一个** `SystemConfigService` 实例。
  - 好处：当永久主管理员调用 `PUT /admin/configs/trial_order_max_lessons` 成功后，本实例调用 `invalidateCache()`，同进程内的下单校验与 `/orders/operational-limits` 查询**0 毫秒立即感知新值**。
  - 多实例场景：各实例按整点分钟桶缓存自然过期，最长 60 秒内完成全局一致（符合 `TDD_STANDARDS.md` §2 无定时器 Serverless 约束）。
- **读容错边界**：`getTrialOrderMaxLessons()` 仅在配置键缺失（`CONFIG_NOT_FOUND`）或值非 `1..100` 整数时回落默认值 `50`；数据库连接超时等基础设施异常正常向上抛出，不掩盖系统故障。
- **零额外查询开销**：订单服务仅在目标学员处于 `UNBOUND`（待认领试课）状态时才读取该配置，对正式在读学员与小班课路径零性能影响。

---

## 5. 风险评估与缓解 (Risks)

| 风险项 | 影响 | 概率 | 缓解措施 |
| --- | :---: | :---: | --- |
| **多实例缓存窗口期不一致（≤60s）** | 低 | 中 | 属 `MinuteBucketCache` 既定设计；用户在窗口期提交越界单据时，命中已更新节点会以 `details.maxLessons` 明确提示重填，不会产生脏账或超卖。 |
| **前端页面停留过久导致显示旧上限** | 低 | 中 | 不将配置持久化到 LocalStorage，在打开页面/抽屉时重新拉取；即便停留期间后台改值，提交时后端真实校验并返回 `details.maxLessons` 实时纠正提示。 |
| **新环境忘跑 `migration_v022` 导致配置缺失** | 中 | 低 | `getTrialOrderMaxLessons()` 捕获 `CONFIG_NOT_FOUND` 后安全回落默认值 `50`，不阻断业务开单；`/admin/settings` 对未配置项显示「未配置」，便于验收时一眼发现并补跑迁移。 |
| **单测 Mock 未装配 `SystemConfigService` 引发大面积回归** | 中 | 低 | `CourseOrderService` 保持 `systemConfigService` 依赖可选（未注入时回落默认 `50`），后端生产组合根强制注入真实共享实例；新单测显式注入 mock 覆盖动态读取与边界值。 |
| **班长侧接口误暴露管理员敏感配置** | 高 | 低 | 独立专用端点 `GET /orders/operational-limits` 仅白名单返回 `trialOrderMaxLessons` 单字段，绝不透传 `system_configs` 原始行或其他配置键。 |

---

## 6. 实施计划 (Implementation Plan)

| 阶段 | 任务内容 | 责任包 / 层级 | 预估 |
| --- | --- | --- | :---: |
| **Phase 1 · 数据库迁移** | 新增 `migration_v022` 幂等种子脚本并同步开发种子文件；对本地开发库执行迁移校验 | `db-schema` | 0.2d |
| **Phase 2 · Core 领域与单测** | 注册 `trial_order_max_lessons` Zod 白名单、实现 `getTrialOrderMaxLessons()`、将 `CourseOrderService` 4 入口改为动态读取并透出 `details.maxLessons`、补全单元测试 | `dream-core` | 0.5d |
| **Phase 3 · Backend 路由与装配** | 组合根共享 `SystemConfigService` 单例、新增 `GET /orders/operational-limits` 端点与权限集成测试 | `dream-backend` | 0.3d |
| **Phase 4 · Frontend 展示与表单联动** | `/admin/settings` 新增只读参数卡片；订单新建/编辑预排单表单接入 `fetchOrderOperationalLimits` 动态提示与收敛；错误翻译层支持 `details.maxLessons` 动态插值；补全中英双语 i18n | `dream-frontend` | 0.5d |
| **Phase 5 · 规范与帮助文档同步** | 同步 `BUSINESS_RULES`、`m2a`/`m3d` 主 PRD 与 TDD、帮助文档、原型提示文案，执行全量构建、测试、UI 审计与 `docs:check` | `docs` / `prototype` | 0.2d |

---

## 7. 安全设计考虑 (Security Considerations)

严格遵循 [TDD_STANDARDS.md](../TDD_STANDARDS.md#3-安全设计强制检查清单-security-checklist)：

1. **RBAC 与最小权限隔离**：
   - `GET /api/dream/v1/admin/configs`：`requireRole('admin')`。
   - `PUT /api/dream/v1/admin/configs/:key`：`requirePermanentMasterAdmin` + `verifyActiveAccount`（策略 B 二次验活，封禁账号物理拦截）。
   - `GET /api/dream/v1/orders/operational-limits`：`requireRole(['admin', 'monitor'])`，仅返回单一数值字段，拒绝 `teacher` 与 `parent`。
2. **身份来源可信**：操作人 `actorAccountId` 严格取自 JWT 验签上下文，严禁信任前端传入的身份字段。
3. **参数防篡改与注入**：`valueJson` 在写入口经 Zod 强校验为 `1..100` 正整数；SQL 100% 经 `SystemConfigMapper` 参数化查询；`config_key` 不可删除或重命名。
4. **不可篡改审计留痕**：每次成功更新在同数据库事务内写入 `dream.audit_logs`（`module: 'M0A'`, `action: 'SYSTEM_CONFIG_UPDATED'`），记录 `beforeState`、`afterState`、`actorAccountId`、`reason` 与 `traceId`。
5. **无敏感信息泄露**：本参数为纯业务数值阈值，不含任何 PII 或密钥，日志输出零敏感字段风险。

---

## 8. 测试策略 (Testing Strategy)

1. **Core 单元测试（DI `mockDb`）**：
   - `SystemConfigService`：`1`/`20`/`50`/`100` 更新成功与审计记录；`0`/`-1`/`20.5`/`101`/字符串拦截 `400 VALIDATION_FAILED`；`getTrialOrderMaxLessons()` 正常读取、键缺失回落 `50`、脏值回落 `50`、DB 异常透传。
   - `CourseOrderService`：注入返回 `20` 与 `35` 的 mock 配置服务，验证 4 个入口均动态按配置放行/拦截并在 `ApiError.details` 返回 `{ maxLessons }`；验证上限调低后 `confirmPayment` 不阻断既有 `30` 节待付款试课单。
   - 迁移脚本内容断言：校验 `migration_v022` 幂等语句与键名/默认值。
2. **Backend 路由集成测试**：
   - `GET /orders/operational-limits`：`admin`/`monitor` 返回 `200`，`parent`/`teacher` 返回 `403`。
   - `PUT /admin/configs/trial_order_max_lessons`：永久主管理员成功并即时影响同实例后续读取，普通管理员返回 `403`，越界值返回 `400`。
3. **Frontend 验证与门禁**：
   - UI 静态审计（Tailwind 红线、复用组件库、无手写弹层遮罩）与 TypeScript 类型检查 + 生产构建。
   - 错误翻译单测：验证携带与不携带 `details.maxLessons` 时中英文错误文案均无原始占位符残留。
4. **手工联调闭环**：
   - 本地库执行 `migration_v022` → 验证 `/admin/settings` 只读卡片显示 `50 节` → 班长端开单提示 `1–50 节` → 调接口改为 `20` → 刷新 `/admin/settings` 显示 `20 节` → 新建 `21` 节被拦截且提示 `1 至 20 节` → 存量 `30` 节待付款单确认收款成功。

---

## 9. 监控与可观测性 (Monitoring & Observability)

- **结构化日志与追踪**：参数更新请求通过 `@topeetop/telemetry-core` 输出标准 JSON 日志并关联 `trace_id`，同时落盘至 `dream.audit_logs` 支持事后合规审计。
- **关键观测点**：
  - 统计 `TRIAL_ORDER_LESSON_LIMIT` / `TRIAL_LESSON_LIMIT_EXCEEDED` `400` 响应频次，在活动切换调低上限后的首日关注是否出现异常集中拦截。
  - 若 `dream.system_configs` 查询异常，保持标准错误日志告警，不静默吞掉基础设施故障。

---

## 10. 回滚方案 (Rollback Plan)

- **热回滚配置值（零停机、秒级生效）**：若需紧急将阈值调回 `20` 或其他值，唯一永久主管理员直接通过受控接口更新 `trial_order_max_lessons` 为目标整数（或运维直接更新 `dream.system_configs` 对应行），最长 60 秒全集群生效，无需回滚代码或重启服务。
- **代码回滚**：由于本次零表结构变更、仅幂等插入 1 行配置数据，应用镜像可直接回滚至上一版本而不会与数据库产生任何 schema 冲突。

---

## 11. 本地架构自检表 (Architecture Self-Check)

| 自检项 | 合规结论 | 说明 |
| --- | :---: | --- |
| **官方技术选型基线（零私自替换）** | ✅ 通过 | 严格沿用 Fastify + Zod + PostgreSQL `dream.` + `MinuteBucketCache` + Vue 3 + Tailwind CSS + `vue-i18n` |
| **SQL 与短 ID / 单 Schema 规约** | ✅ 通过 | 显式 `dream.system_configs` 前缀，种子主键 `cfg_tril_001`（12 位 `VARCHAR(12)`），零 `SERIAL` / 36 位 UUID |
| **服务端无定时器约束（Serverless 安全）** | ✅ 通过 | 复用 `SystemConfigService` 整点分钟内存缓存，零 `setInterval` / `setTimeout` |
| **RBAC / IDOR / 策略 B 验活** | ✅ 通过 | 写操作限定 `requirePermanentMasterAdmin` + `verifyActiveAccount`；班长读端点独立最小权限仅返回单一数值 |
| **历史不追溯与资金/财课红线** | ✅ 通过 | 不触碰已生成 TS、财务快照与资金持有人；调低上限不拦截存量待付款单确认收款 |
| **`dream-core` 零中文与双语错误码** | ✅ 通过 | 后端仅抛出英文 `ApiError` + 大写 `errorCode` + `details.maxLessons`；中英文翻译收敛于前端 `vue-i18n` |
| **前端 100% Tailwind 与组件复用** | ✅ 通过 | `/admin/settings` 与订单表单继续复用 `DreamCard` / `DreamFormInput`，零手写 CSS |
| **DB 迁移版本号与落库校验** | ✅ 通过 | 明确规划 `migration_v022_system_config_trial_order_max_lessons.sql`（幂等插入）及上线前落库校验 |
