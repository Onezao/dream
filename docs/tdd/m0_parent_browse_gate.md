/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — 家长浏览老师与小班前置资格门禁 (M0-T7)

| 字段 | 内容 |
| :--- | :--- |
| **文档编号** | `TDD-M0-T7` |
| **关联封板 PRD** | [m0_parent_browse_gate.md](../prd/m0_parent_browse_gate.md)（`AC-01`–`AC-16`，含 `AC-04a`） |
| **关联既有 TDD** | [m0a_auth_and_roles.md](./m0a_auth_and_roles.md)、[m0_workspace_shell.md](./m0_workspace_shell.md)、[m1b_teacher_and_monitor.md](./m1b_teacher_and_monitor.md)、[m1c_m1e_classes_and_courseware.md](./m1c_m1e_classes_and_courseware.md) |
| **涉及包 / 模块** | `db-schema`、`@topeetop/dream-core`、`@topeetop/dream-backend`、`@topeetop/dream-frontend` |
| **文档状态** | **已封板 / 可实施（V1.2：升级为持久化解锁标记 + 懒回填架构）** |
| **创建与更新日期** | 2026-12-29（V1.1 Red-Team 5 项修补；V1.2 新增 `dream.user_preferences.parent_browse_unlocked_at` 快路径与懒回填简化架构） |

---

## 1. 上下文 (Context)

Dream 采用「`auth-core` 仅做自然人认证、Dream 本地解析业务四角色（`admin > monitor > teacher > parent`）」的架构。任何通过邮箱自助注册的新账号均天然默认具备 `parent` 基础身份，以便立即创建自家孩子档案、自助认领班长预建的试课学员档案或接收通知。

随着平台运营推进，业务在 [PRD-M0-T7](../prd/m0_parent_browse_gate.md) 确立了**家长浏览老师与公开小班的前置资格门禁**：
- **在任管理员与在职班长**天然豁免（保障教务运营及家长端展示巡检；撤销或离职后随角色缓存失效即时取消豁免）；
- **非教务管理账号（纯家长、纯老师）**必须满足以下三项条件之一，方予**按家长账号整户不可逆解锁**：
  1. 历史累计存在 ≥ 1 笔「已确认收款」的 **1v1 购课单**；
  2. 历史累计存在 ≥ 1 条「已排课 / 已结课」课次记录，或存在 ≥ 1 条历史有效排课落位记录（防止试课请假退回待排后倒锁）；
  3. 账号名下任一关联学员曾被主理人/管理员正式绑定入班（覆盖纯小班线下缴费后尚未排课的家庭）。
- **前端体验与防旁路**：未解锁家长保留底部 4-Tab 稳定结构，Tab 3【约课大厅】展示锁定标识；点击底栏 Tab 3、首页快捷入口、首页空课程卡、资产页链接及课表约课引导均**不跳转**，就地弹出轻量引导弹窗；直链访问物理拦截且零数据闪现；后端全量封堵含纯老师直调公开名录在内的所有接口旁路。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 当前系统存在的具体缺陷
1. **公开老师名录零门禁且存在纯老师旁路**：`GET /api/dream/v1/teachers/public` 当前仅挂载 `authenticateAndResolveProfile`，既未拦截零购课新注册家长，也未拦截纯老师账号，导致任意登录态均可直接拉取全校老师的头像、相册、试讲视频、双语简介与价位信息。
2. **公开小班门禁过于薄弱**：`GET /api/dream/v1/parent/open-classes` 与 `/contact` 仅校验名下存在 ≥ 1 个 `ACTIVE` 学员档案（`FORMAL_STUDENT_REQUIRED`），任意新注册账号自助新建一个空孩子档案即可扫描全平台未报满小班及全部主理人微信二维码。
3. **老师空档与空闲大盘缺少前置首购拦截**：`GET /api/dream/v1/calendar/teacher-week`、`GET /api/dream/v1/scheduling/availability-board` 与 `GET /api/dream/v1/scheduling/availability-contexts` 放行了 `parent` 角色，未解锁家长若绕过前端直接调用仍可探查老师可约时段与师资规模。
4. **前端分散跳转且缺少统一锁定拦截点**：家长端存在 5 处跳转 `/parent/teachers` 的入口（底栏 Tab 3、首页金刚位、首页空课程卡、资产页链接、课表空态引导），目前均直接执行路由跳转，缺乏统一前置门禁状态与全局引导弹窗。

### 2.2 不解决的影响
- **商业与隐私风险**：同业或爬虫只需注册一个免费邮箱即可抓取全校外籍老师视频/简介及班长私域微信二维码。
- **权限一致性风险**：纯老师账号可越权查看同行老师列表，破坏老师工作台 L0 绝对隔离红线。

---

## 3. 范围界定 (Scope)

### 3.1 ✅ 本期范围 (In Scope)
- **核心域 (`dream-core`)**：
  - 新增单一权威门禁服务 `ParentBrowseGateService`（在任管理员/在职班长短路豁免 + **`dream.user_preferences.parent_browse_unlocked_at` 持久化快路径** + 首次命中懒回填 + 未解锁态条件关联班长联系方式解析）；
  - 遵循「一表一 Mapper」原则，扩展 `UserPreferenceMapper`（读/幂等写入 `parent_browse_unlocked_at`），并在 `StudentProfileMapper`、`TimeslotMapper`、`ClassStudentMapper`、`EntityStateLogMapper`、`CourseOrderMapper` 补齐或复用首次判定用的单表探针方法；
  - 扩展 `IdentityContextService.resolveContext` 与 `MeContextDto`，将已查出的 `userPreference` 直接透传给 `ParentBrowseGateService`（已解锁老家长在 `/me/context` **0 次额外 SQL**），随 `/me/context` 下发 `parentBrowseAccess` 快照。
- **后端 API (`dream-backend`)**：
  - 在 `app.ts` 顶层装配唯一共享实例 `sharedParentBrowseGateService`，透传至所有受保护路由 options 与 `createDreamFileAccessGuard`（杜绝单例漂移）；
  - 新增可复用 Fastify 路由守卫中间件 `requireParentBrowseUnlocked`（接收外部注入的 `ParentBrowseGateService`）；
  - 对 **8 类受保护接口**（含 `/teachers/public`、`/teachers/:id/classin-qr-key`、`/parent/open-classes*`、`/scheduling/availability-*`、`/calendar/teacher-week`、`/substitution/candidates`）实施统一拦截（含封堵纯老师访问 `/teachers/public` 与家长侧接口旁路），未解锁统一返回 `403 PARENT_BROWSE_LOCKED`；
  - 同步收紧 `FileAccessGuardPort` (`assertMonitorQrAccess`)：未解锁非教务账号仅允许读取本人关联的负责班长微信二维码，彻底封堵现行“任意 `parent` 可读全校在职班长二维码”的存量越权漏洞；
  - 保持 `/parent/open-classes*` 第二重 `FORMAL_STUDENT_REQUIRED` 叠加校验与 `GET /calendar/teacher-week` 老师仅查本人课表 L0 隔离不受破坏。
- **数据库 (`db-schema`)**：
  - 扩展 `dream.user_preferences` 增加可空时间戳列 `parent_browse_unlocked_at TIMESTAMPTZ DEFAULT NULL`（持久化整户不可逆解锁标记，无需自建 `accounts` 表），并执行一次性存量幂等回填；**不给 `dream.timeslots` 新增任何索引**（该表已有 12 个二级索引，且接入持久化标记快路径后 99% 请求不再触达 `dream.timeslots`，避免无谓写放大）。
- **前端 (`dream-frontend`)**：
  - `authStore` 接入 `parentBrowseAccess` 水合、`dreamContextStatus`（`idle | loading | ready | error`）状态机与刷新机制（认领试课即时刷新、锁定态切回前台静默刷新；网络 `error` 态走“网络异常，请稍后重试”，严禁误弹“请先首购”）；
  - 新增全局唯一 `useParentBrowseGateStore` 与 `ParentBrowseLockedModal.vue`（复用 `DreamModal` / `DreamButton`，100% Tailwind CSS，含冷启动无班长兜底文案与负责班长微信二维码二级衔接）；
  - 改造底部导航 `WorkspaceBottomNav`（Tab 3 锁定图标 + 拦截不跳转）及全部 **6 处前端入口**（新增拦截家长自家课表触发 `ParentTempBookingSheet` 临时约课抽屉）；
  - 在 `router/guard.ts` 增加 `requiresParentBrowseUnlocked` 路由守卫实现直链零渲染退回并弹窗；
  - 完整补充 `zh-CN` / `en-US` 双语文案与 `errors.PARENT_BROWSE_LOCKED` 映射。

### 3.2 ❌ 本期范围外 (Out of Scope)
- 不建设家长自助线上购课下单、线上支付或后台人工白名单/手动解锁开关；
- 不重构新注册账号默认 `parent` 角色模型；
- 不限制未解锁家长使用首页基础信息、自家孩子建档/试课认领、购课单与打款凭证上传、资产页查看、自家课表、通知中心及个人中心；
- **与 `M1B-PriceTierIcons` 的协同边界**：`GET /api/dream/v1/price-tiers/catalog` 为纯通用价位图标字典（不含任何老师或小班实体信息），未解锁家长在查看待确认购课单与资产页时仍需使用，**不纳入本门禁拦截范围**。

---

## 4. 技术方案 (Technical Solution)

### 4.1 整体架构与 C-S-M 分层职责

```mermaid
flowchart LR
    subgraph Frontend["dream-frontend (Vue 3 + Pinia + Router)"]
        Nav["底栏 Tab 3 (加锁) / 首页 / 资产页 / 课表入口"]
        Guard["router/guard.ts\n(requiresParentBrowseUnlocked)"]
        GateStore["useParentBrowseGateStore\n+ ParentBrowseLockedModal"]
        AuthStore["useAuthStore\n(dreamContext.parentBrowseAccess)"]
    end

    subgraph Backend["dream-backend (Fastify + Zod)"]
        MeRoute["GET /me/context"]
        GateMW["requireParentBrowseUnlocked\n(Fastify preHandler)"]
        ProtectedRoutes["/teachers/public\n/teachers/:id/classin-qr-key\n/parent/open-classes*\n/scheduling/availability-*\n/calendar/teacher-week"]
    end

    subgraph Core["dream-core (Service + Single-Table Mappers)"]
        IdentitySvc["IdentityContextService\n(分钟级角色目录缓存)"]
        GateSvc["ParentBrowseGateService\n(快路径标记 + 懒回填裁决器)"]
        Mappers["UserPreferenceMapper (快路径标记)\nStudentProfileMapper / CourseOrderMapper\nClassStudentMapper / TimeslotMapper\nEntityStateLogMapper / MonitorProfileMapper"]
    end

    DB[("PostgreSQL (dream.*)")]

    Nav --> GateStore
    Guard --> AuthStore
    Guard --> GateStore
    AuthStore -->|GET| MeRoute
    MeRoute --> IdentitySvc
    IdentitySvc --> GateSvc
    ProtectedRoutes --> GateMW
    GateMW --> IdentitySvc
    GateMW --> GateSvc
    GateSvc --> Mappers
    Mappers --> DB
```

#### 分层职责契约（严守 `CODING_STANDARDS.md` §2）
| 层级 | 组件 | 职责边界 |
| :--- | :--- | :--- |
| **Route / Middleware** | `createRequireParentBrowseUnlocked(gateService)` | 位于 `authenticateAndResolveProfile` 之后执行；读取 `request.identity` 已解析的 `{ accountId, effectiveRoles }`，调用 `app.ts` 注入的唯一共享 `ParentBrowseGateService.assertCanBrowse(...)`，失败抛 `ApiError(403, 'PARENT_BROWSE_LOCKED')`；严禁自建模块级隐藏单例或写任何 SQL |
| **Adapter** | `createDreamFileAccessGuard` (`assertMonitorQrAccess`) | 注入同一共享 `ParentBrowseGateService`；对非 `admin`/`monitor` 且非目标班长直属老师的调用方，若未解锁则仅放行 `monitor.id === monitorContact.monitorProfileId`，其余返回 `403 FORBIDDEN_FILE_ACCESS` |
| **Controller** | `MeController`、`CalendarController`、`StaffController`、`ClassCoursewareController`、`SchedulingController`、`SubstitutionController` | 仅做参数提取、调用 Service/守卫与响应包装；`CalendarController.getTeacherWeek` 维持 `teacher` 仅查本人课表的 L0 严格隔离（不放宽）并对未解锁家长拦 `403 PARENT_BROWSE_LOCKED` |
| **Service (`dream-core`)** | `ParentBrowseGateService` | 唯一资格判定逻辑归口（SSOT）且**强制单向无循环依赖（严禁依赖 `IdentityContextService`）**，方法纯接收 `{ accountId, effectiveRoles, includeMonitorContact?, prefetchedUnlockedAt? }`：① 在任 `admin` / 在职 `monitor` 零 SQL 短路豁免；② `dream.user_preferences.parent_browse_unlocked_at` 非空快路径直通；③ 仅为空时执行三合一兜底探针，首次命中后懒回填持久化标记（不侵入 5 处业务写入链路）；④ 未解锁态下最小化解析关联负责班长联系方式（`monitorContact`） |
| **Service (`dream-core`)** | `IdentityContextService` | 仅单向依赖 `ParentBrowseGateService`；在 `resolveContext` 中将已查出的 `roleSnapshot` 与 `userPreference.parentBrowseUnlockedAt` 一并透传给 `ParentBrowseGateService` 汇总 `parentBrowseAccess` 到 `MeContextDto`（已解锁账号零额外 SQL）；保持角色目录整点分钟缓存机制与 DI 构造注入 |
| **Mapper (`dream-core`)** | 7 个单表 `*Mapper` | 100% 一表一 Mapper + 显式 `dream.` 前缀 + 参数化查询 + 支持 `constructor(db?: DatabaseService)` 以便单测 DI `mockDb` |

---

### 4.2 持久化标记快路径 + 懒回填判定算法与单表 Mapper 契约

#### 架构权衡：为什么采用「持久化标记 + 首次命中懒回填」而非全量实时探表或写入点打标？
- **不采用「每次请求实时查多表」**：PRD 确立解锁是**整户不可逆**的，95%+ 存量与已首购老家长每次打开约课大厅、看公开小班或查空档都重复扫 4–5 张表属于无效开销。
- **不采用「仅在写入点打标」**：解锁来源分散在 5 处业务流（1v1 确认收款、试课认领、排课落位、更换实际上课学员、小班绑定入班），若仅依赖写入点打标，任意一处漏写或历史数据导入都会把真付费家长锁死。
- **最终选型「`dream.user_preferences.parent_browse_unlocked_at` + 首次命中懒回填 + 迁移存量回填」**：
  - 复用 `dream.user_preferences`（以 `account_id` 为唯一键，严守禁止自建本地 `accounts` 表红线），`/me/context` 本来就查该表；
  - 存量老家长在迁移脚本一次性打标完毕，新首购/试课认领家长在首次校验命中三合一条件时**自动懒回填 `parent_browse_unlocked_at = NOW()`**；
  - 每个已解锁家长**终身最多执行 1 次多表探针**，后续所有受保护接口仅需 1 次 `uq_user_preferences_account` 唯一索引点查（`/me/context` 复用已查结果更是 **0 次额外 SQL**），同时彻底杜绝漏写链路锁死风险。

#### 判定优先级与短路策略

1. **Step 0 — 教务身份零开销短路（AC-15）**：
   - 检查 `effectiveRoles`（来自 `IdentityContextService.resolveRolesFromCache`，覆盖全量 `status = 'ACTIVE'` 管理员与非离职在职班长；管理员撤销/班长离职调用 `invalidateRoleDirectoryCache()` 实时失效）：
   - 若包含 `'admin'` 或 `'monitor'` → 直接返回 `{ canBrowse: true, unlockSource: 'STAFF_EXEMPT', monitorContact: null }`（**0 次 SQL**）。
2. **Step 1 — 持久化标记快路径（99% 已解锁老家长直通）**：
   - 检查 `prefetchedUnlockedAt`（当调用方如 `IdentityContextService.resolveContext` 已查过 `user_preferences` 时直接传入，跳过重复查询）；若未传入（undefined），调用 `UserPreferenceMapper.findByAccountId(accountId)` 单表点查（命中 `uq_user_preferences_account` 唯一索引）。
   - 若 `parentBrowseUnlockedAt !== null` → 立即短路返回 `{ canBrowse: true, unlockSource: 'PERSISTED_UNLOCK', monitorContact: null }`（**零跨表查询**）。
3. **Step 2 — 仅对 `parent_browse_unlocked_at IS NULL` 执行三合一兜底探针（每账号终身最多命中一次）**：
   - **条件一（1v1 已确认收款购课单，AC-03）**：复用 `CourseOrderMapper.hasPaidOneOnOneOrderByParentAccount(accountId)` → 命中则记 `unlockSource = 'PAID_ONE_ON_ONE_ORDER'`。
   - **拉取非软删学员 ID（含 `ACTIVE` 与 `ARCHIVED`）**：若条件一未命中，调用 `StudentProfileMapper.findAllNonDeletedIdsByAccountId(accountId)`；若为空直接进入 Step 4 判定 `LOCKED`（新注册零孩账号跳过后续表探针）。
   - **条件三 & 条件二当前态并行探测（AC-04 / AC-04a）**：
     - `ClassStudentMapper.hasAnyBindingByStudentIds(studentIds)`（单表 `dream.class_students`，不筛 `status`，涵盖 `ACTIVE`、`CLASS_ARCHIVED_READONLY`、`REMOVED`）→ 命中记 `GROUP_CLASS_BINDING`；
     - `TimeslotMapper.hasScheduledOrCompletedByStudentIds(studentIds)`（单表 `dream.timeslots`，`status IN ('SCHEDULED', 'COMPLETED')` 且匹配 `student_profile_id` 或 `actual_student_profile_id`）→ 命中记 `SCHEDULED_OR_COMPLETED_TIMESLOT`。
   - **条件二兜底态（试课请假退回待排防倒锁，AC-04 / AC-06）**：仅当以上均未命中时，调用 `TimeslotMapper.findIdsByStudentIds(studentIds, 500)`（按 `ORDER BY updated_at DESC, id DESC LIMIT 500`）+ `EntityStateLogMapper.hasAnyTransitionToStatus('TIMESLOT', timeslotIds, 'SCHEDULED')` → 命中记 `HISTORICAL_SCHEDULE_LOG`。
4. **Step 3 — 首次命中懒回填持久化（幂等 + Best-Effort）**：
   - 只要 Step 2 命中任意一条条件，立即调用 `UserPreferenceMapper.markParentBrowseUnlocked(accountId, defaultLocale)`：
     - 使用 `INSERT ... ON CONFLICT (account_id) DO UPDATE SET parent_browse_unlocked_at = COALESCE(dream.user_preferences.parent_browse_unlocked_at, NOW()), updated_at = NOW()`；
     - 新建行时 `defaultLocale` 按 `effectiveRoles` 保持既有规则（纯/主角色为 `teacher` 填 `'en-US'`，其余填 `'zh-CN'`）；
     - 既有 `upsertPreference(locale/timezone)` 绝不覆盖 `parent_browse_unlocked_at`；
     - **容错保护**：懒回填写入若偶发瞬态异常，仅记录结构化告警日志而**不阻断本次已核验通过的放行**，下次请求自动重试落盘。
5. **Step 4 — 判定锁定与最小化关联班长解析（精确列名与 ID 域映射）**：
   - 当全部条件均未命中，判定为 `LOCKED`。
   - **仅当 `includeMonitorContact = true` 时**（`/me/context` 及 `assertMonitorQrAccess` 校验时传 `true`；其余 API 拦截守卫 `assertCanBrowse` 传 `false`，免除多余查询）：
     - **优先级 1（待确认购课单资金持有人）**：调用 `CourseOrderMapper.findLatestPendingHolderAccountIdByStudentIds(studentIds)` 读取 `dream.course_orders.holder_account_id`（注意该列是 **`account_id`**）；经 `MonitorProfileMapper.findByAccountId(holderAccountId)` 校验存在在职班长（`status !== 'RESIGNED'`）且 `wechatQrKey != null`。*（V1.6 方案 B 同步：平台直收订单的 `holder_account_id` 对应唯一永久主管理员受保护班长档案 `is_platform_direct = TRUE`——若其已上传官方微信二维码则直接返回展示；若未上传二维码，则 `toContactDto` 返回 `null` 并自动回退至优先级 2！）*
     - **优先级 2（已认领试课档案归属班长）**：若优先级 1 未命中，调用 `StudentProfileMapper.findLatestTrialOwnerMonitorIdByAccountId(accountId)` 读取 `dream.student_profiles.trial_owner_monitor_id`（注意该列是 **`monitor_profiles.id`**）；经 `MonitorProfileMapper.findById(trialOwnerMonitorId)` 校验 `status !== 'RESIGNED'` 且 `wechatQrKey != null`。
     - 任一优先级命中则投影 `{ monitorProfileId, monitorDisplayName, monitorWechatQrKey }`，均未命中返回 `null`（严禁扩散查询全校班长）。

> **安全闭环（收紧 `assertMonitorQrAccess` 存量漏洞）**：现行 `dream-backend/src/adapters/fileAccessGuard.adapter.ts` 的 `assertMonitorQrAccess` 存在对任意 `effectiveRoles.includes('parent')` 放行全部在职班长微信二维码的过宽逻辑。本次 Phase 3 同步收紧：对非 `admin`、非本人 `monitor`、非该班长直属 `teacher` 的调用方，必须注入共享 `ParentBrowseGateService` 校验——已解锁（`canBrowse === true`）放行在职班长二维码；未解锁（`canBrowse === false`）**仅放行 `monitor.id === monitorContact.monitorProfileId`**，其余一律抛 `403 FORBIDDEN_FILE_ACCESS`。

---

### 4.3 核心业务时序图

#### 场景 A：未解锁家长点击锁定 Tab 3 / 直链访问 / 试课认领后即时解锁

```mermaid
sequenceDiagram
    actor Parent as 未解锁新家长
    participant UI as 前端壳层 & 路由守卫
    participant Auth as authStore / GateStore
    participant API as dream-backend
    participant Gate as ParentBrowseGateService

    Note over Parent,Gate: 1. 登录后水合上下文
    UI->>API: GET /api/dream/v1/me/context
    API->>Gate: resolveBrowseAccess(identity, includeMonitorContact=true)
    Gate-->>API: { canBrowse: false, unlockSource: "LOCKED", monitorContact }
    API-->>Auth: MeContextDto (Tab 3 渲染锁定图标)

    Note over Parent,Gate: 2. 点击锁定 Tab 3 / 首页入口 / 资产页链接
    Parent->>UI: 点击【约课大厅】
    UI->>Auth: tryEnterParentBrowse('/parent/teachers')
    Auth-->>UI: canBrowse === false → 阻止导航，就地弹出 ParentBrowseLockedModal

    Note over Parent,Gate: 3. 直接输入网址 /parent/teachers 或绕过界面调 API
    Parent->>UI: 地址栏直达 /parent/teachers
    UI->>Auth: authBeforeEach 检查 meta.requiresParentBrowseUnlocked
    Auth-->>UI: replace('/') + 自动弹出 ParentBrowseLockedModal（零组件挂载/零数据闪现）
    Parent->>API: 直接请求 GET /api/dream/v1/teachers/public
    API->>Gate: requireParentBrowseUnlocked → assertCanBrowse
    Gate-->>API: throw ApiError(403, 'PARENT_BROWSE_LOCKED')
    API-->>Parent: 403 { errorCode: "PARENT_BROWSE_LOCKED" }

    Note over Parent,Gate: 4. 认领带试课排课记录的档案 → 首次命中并懒回填持久化
    Parent->>API: POST /api/dream/v1/parent/student-profiles/claim
    API-->>UI: 200 认领成功
    UI->>API: GET /api/dream/v1/me/context (立即刷新上下文)
    API->>Gate: resolveBrowseAccess(...) → 命中条件一/二/三 → 懒回填 user_preferences.parent_browse_unlocked_at
    Gate-->>API: { canBrowse: true, unlockSource: "SCHEDULED_OR_COMPLETED_TIMESLOT" }
    API-->>Auth: 更新 canBrowse = true（Tab 3 锁图标即刻消失；后续终身走 1 字段快路径）
```

---

### 4.4 API 契约与 Zod Schema

#### 1. `GET /api/dream/v1/me/context` 响应增量字段
在既有 `MeContextDto` 中新增必选对象 `parentBrowseAccess`（向后兼容旧前端，仅新增字段不删改原有字段）：

```json
{
  "accountId": "acc000000001",
  "primaryRole": "parent",
  "effectiveRoles": ["parent"],
  "studentProfiles": [],
  "parentBrowseAccess": {
    "canBrowse": false,
    "unlockSource": "LOCKED",
    "monitorContact": {
      "monitorProfileId": "mon000000001",
      "monitorDisplayName": "Lisa",
      "monitorWechatQrKey": "private/monitors/mon000000001/wechat.webp"
    }
  }
}
```

- `unlockSource` 受控枚举：`STAFF_EXEMPT | PERSISTED_UNLOCK | PAID_ONE_ON_ONE_ORDER | SCHEDULED_OR_COMPLETED_TIMESLOT | HISTORICAL_SCHEDULE_LOG | GROUP_CLASS_BINDING | LOCKED`。
- `monitorContact`：仅当 `canBrowse === false` 且存在已关联在职负责班长（含二维码）时返回，否则为 `null`。

#### 2. 受门禁保护的后端接口全量矩阵（8 类端点 + 私有文件守卫，防旁路零遗漏）

| 接口 | 方法 | 既有权限 | 本期增量门禁 | 放行与拦截口径 |
| :--- | :---: | :--- | :--- | :--- |
| `/api/dream/v1/teachers/public` | `GET` | 仅登录态（漏洞） | `requireParentBrowseUnlocked` | 在任 `admin`/`monitor` 豁免；非教务（含纯 `teacher` 与 `parent`）未解锁一律 `403 PARENT_BROWSE_LOCKED` |
| `/api/dream/v1/teachers/:id/classin-qr-key` | `GET` | 仅登录态 + 课次归属 | `requireParentBrowseUnlocked` | 先过门禁，再过既有归属校验；未解锁 `403 PARENT_BROWSE_LOCKED` |
| `/api/dream/v1/parent/open-classes` | `GET` | 仅登录态 + 在读孩子 | `requireParentBrowseUnlocked` | 第一重门禁先拦未解锁（`403 PARENT_BROWSE_LOCKED`）；通过后继续校验第二重 `FORMAL_STUDENT_REQUIRED` |
| `/api/dream/v1/parent/open-classes/:id/contact` | `GET` | 仅登录态 + 在读孩子 | `requireParentBrowseUnlocked` | 同上，双重拦截，杜绝未解锁账号套取主理人微信二维码 |
| `/api/dream/v1/scheduling/availability-board` | `GET` | `parent/monitor/admin` | `requireParentBrowseUnlocked` | `admin`/`monitor` 豁免；未解锁家长 `403 PARENT_BROWSE_LOCKED` |
| `/api/dream/v1/scheduling/availability-contexts` | `GET` | `parent/monitor/admin` | `requireParentBrowseUnlocked` | `admin`/`monitor` 豁免；未解锁家长 `403 PARENT_BROWSE_LOCKED` |
| `/api/dream/v1/substitution/candidates` | `GET` | `parent/monitor/admin` | `requireParentBrowseUnlocked` | 纵深防御：`admin`/`monitor` 豁免；未解锁家长 `403 PARENT_BROWSE_LOCKED`（叠加既有 `timeslotId` 归属防线） |
| `/api/dream/v1/calendar/teacher-week` | `GET` | `parent/teacher/monitor/admin` | Controller/Service 精准守卫 | ① `admin`/`monitor` 放行；② `teacher` 查**本人**课表 (`teacherId === self`) 放行；③ `teacher`（含 `teacher` 主角色兼家长，因 M0 无角色切换器，严格维持 L0 隔离）查**他人**课表保持 `403 FORBIDDEN`；④ `parent` 未解锁查任何老师课表返回 `403 PARENT_BROWSE_LOCKED` |
| `/api/dream/v1/files/read-url` (`monitor_wechat_qr`) | `POST` | 任意 `parent` 可读全部在职班长（漏洞） | `assertMonitorQrAccess` 联动门禁 | `admin`/本人 `monitor`/直属 `teacher` 放行；已解锁家长放行在职班长码；未解锁账号**仅放行本人 `monitorContact.monitorProfileId`**，其余 `403 FORBIDDEN_FILE_ACCESS` |

#### 3. 明确不受本门禁拦截的放行接口（保障 AC-09 & 跨需求兼容）
- `/api/dream/v1/me/*`（上下文、红点、偏好、头像、注销）
- `/api/dream/v1/parent/student-profiles*`（自家孩子建档、编辑、归档、试课认领预览与提交）
- `/api/dream/v1/parent/home-feed`、`/api/dream/v1/parent/assets-and-bills`
- `/api/dream/v1/orders*`（家长本人购课单列表/详情/上传打款凭证）
- `/api/dream/v1/calendar/student-week`（自家课表）
- `/api/dream/v1/notifications*`（消息中心）
- `/api/dream/v1/price-tiers/catalog`（与 `M1B-PriceTierIcons` 协同，纯价位图标字典，不含任何师资信息）

#### 4. 统一错误码契约
- HTTP Status：`403`
- `errorCode`：`PARENT_BROWSE_LOCKED`
- 英文 `message`（`dream-core` 零中文红线）：`Parent browse access requires a completed first purchase, historical lesson schedule, or group class enrollment`
- 前端 `vue-i18n` 映射：
  - `zh-CN`：`完成首次购课后即可浏览老师与小班`
  - `en-US`：`Complete your first purchase to browse teachers and group classes`

---

### 4.5 数据库与索引设计 (Database & Indexes)

- **零新建业务表，仅在既有 `dream.user_preferences` 增补 1 个可空时间戳列**：
  - `parent_browse_unlocked_at TIMESTAMPTZ DEFAULT NULL`：按 `account_id` 唯一索引持久化不可逆解锁状态，避免已解锁老家长重复跨表探查，同时严守禁止自建本地 `accounts` 表红线。
- **一次性存量幂等回填**：
  - 迁移脚本自动汇总当前库中已满足「1v1 `PAID` 购课单 OR `SCHEDULED`/`COMPLETED` 课次 OR 小班入班绑定 OR 历史 `SCHEDULED` 状态日志」的全部存量家长 `account_id`，幂等 `UPSERT` 写入 `dream.user_preferences.parent_browse_unlocked_at = NOW()`（新插行使用 12 位短 ID `substr(md5('up_' || account_id), 1, 12)`，保留既有行 `locale` / `timezone` 与已有 `parent_browse_unlocked_at` 不覆盖）。
- **不给 `dream.timeslots` 新增二级索引（避免写放大）**：
  - `dream.timeslots` 现有 12 个二级索引 + 2 个触发器，是全库写放大最重的表；升级为持久化标记 + 一次性回填后，99%+ 已解锁家长全部走 `dream.user_preferences` 唯一索引点查，新首购家长先走 `dream.course_orders` 短路，仅极低频未打标用户触发首次兜底查询，因此无需在 `dream.timeslots` 上追加新索引。
- **迁移脚本**：`db-schema/migration_v024_parent_browse_gate_unlock.sql`（同步更新 `db-schema/schema.sql`）：

```sql
-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- M0-T7: Persisted parent browse unlock marker on dream.user_preferences
--        and one-time idempotent backfill for legacy unlocked parents.

-- 1. Persisted irreversible unlock timestamp (NULL = not yet unlocked)
ALTER TABLE dream.user_preferences
  ADD COLUMN IF NOT EXISTS parent_browse_unlocked_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Idempotent one-time backfill for existing qualified parent accounts
WITH qualified_accounts AS (
  -- Condition 1: Paid 1v1 course order (by parent_account_id or non-deleted student)
  SELECT DISTINCT co.parent_account_id AS account_id
  FROM dream.course_orders co
  WHERE co.status = 'PAID'
    AND co.order_kind = 'ONE_ON_ONE'
    AND co.parent_account_id IS NOT NULL

  UNION

  SELECT DISTINCT sp.account_id
  FROM dream.course_orders co
  INNER JOIN dream.student_profiles sp ON sp.id = co.student_profile_id
  WHERE co.status = 'PAID'
    AND co.order_kind = 'ONE_ON_ONE'
    AND sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL

  UNION

  -- Condition 2a: Scheduled or completed timeslot (original or actual student)
  SELECT DISTINCT sp.account_id
  FROM dream.timeslots ts
  INNER JOIN dream.student_profiles sp
    ON sp.id = ts.student_profile_id OR sp.id = ts.actual_student_profile_id
  WHERE ts.status IN ('SCHEDULED', 'COMPLETED')
    AND sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL

  UNION

  -- Condition 2b: Historical SCHEDULED transition in entity_state_logs
  SELECT DISTINCT sp.account_id
  FROM dream.entity_state_logs esl
  INNER JOIN dream.timeslots ts ON ts.id = esl.entity_id
  INNER JOIN dream.student_profiles sp
    ON sp.id = ts.student_profile_id OR sp.id = ts.actual_student_profile_id
  WHERE esl.entity_type = 'TIMESLOT'
    AND esl.to_status = 'SCHEDULED'
    AND sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL

  UNION

  -- Condition 3: Any group class student binding (ACTIVE / CLASS_ARCHIVED_READONLY / REMOVED)
  SELECT DISTINCT sp.account_id
  FROM dream.class_students cs
  INNER JOIN dream.student_profiles sp ON sp.id = cs.student_profile_id
  WHERE sp.account_id IS NOT NULL
    AND sp.deleted_at IS NULL
)
INSERT INTO dream.user_preferences (
  id,
  account_id,
  locale,
  timezone,
  parent_browse_unlocked_at,
  created_at,
  updated_at
)
SELECT
  substr(md5('up_' || qa.account_id), 1, 12),
  qa.account_id,
  CASE
    WHEN EXISTS (
      SELECT 1 FROM dream.teacher_profiles tp
      WHERE tp.account_id = qa.account_id AND tp.deleted_at IS NULL AND tp.status <> 'RESIGNED'
    ) THEN 'en-US'
    ELSE 'zh-CN'
  END,
  'Asia/Shanghai',
  NOW(),
  NOW(),
  NOW()
FROM qualified_accounts qa
ON CONFLICT (account_id) DO UPDATE SET
  parent_browse_unlocked_at = COALESCE(dream.user_preferences.parent_browse_unlocked_at, NOW()),
  updated_at = NOW();
```

- **落库验证 SQL**：
  1. `SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'dream' AND table_name = 'user_preferences' AND column_name = 'parent_browse_unlocked_at';`
  2. `SELECT COUNT(*) AS unlocked_accounts FROM dream.user_preferences WHERE parent_browse_unlocked_at IS NOT NULL;`

---

### 4.6 前端架构、路由守卫与全入口拦截

#### 1. 状态与水合（`useAuthStore` 三态防误判 + `useParentBrowseGateStore`）
- `useAuthStore` 新增状态与计算属性：
  - `dreamContextStatus: 'idle' | 'loading' | 'ready' | 'error'`：严格区分**「明确未解锁 (`ready && canBrowse === false`)」**与**「网络抖动加载失败 (`error`)」**，杜绝已首购老家长因弱网刷新被误弹「完成首购后解锁约课大厅」弹窗；
  - `parentBrowseAccess`：读取 `dreamContext?.parentBrowseAccess ?? null`；
  - `canBrowseParentHall`：Fail-Closed 保守语义——仅当 `dreamContextStatus === 'ready' && parentBrowseAccess?.canBrowse === true` 时为 `true`，其余一律 `false`；
  - 退出登录 / 401 清理时将 `dreamContext = null` 且 `dreamContextStatus = 'idle'` 同步重置。
- 新增 `useParentBrowseGateStore`（Pinia）：
  - 状态：`modalOpen: boolean`、`checking: boolean`、`qrModalOpen: boolean`、`activeMonitorContact`；
  - 统一方法 `requestBrowseAction(onAllowed: () => void | Promise<void>)` 与便捷包装 `requestBrowseNavigation(targetPath: string)`：
    1. 若 `authStore.canBrowseParentHall === true` → 直接执行 `onAllowed()`（如 `router.push(targetPath)` 或打开临时约课抽屉）；
    2. 若 `authStore.dreamContextStatus !== 'ready'` 或当前处于锁定态需确认最新状态 → 执行静默 `await authStore.fetchDreamContext()`（加并发防重入锁 `checking`）：
       - 刷新失败（`dreamContextStatus === 'error'`）→ 弹出错误提示「网络异常，请稍后重试」，**严禁放行，也严禁弹出首购引导弹窗**（Fail-Closed）；
       - 刷新成功且 `canBrowse === true` → 立即放行执行 `onAllowed()`（解决班长刚确认收款、家长点一下 Tab 3 直接解锁无感进入的体验！）；
       - 刷新成功且 `canBrowse === false` → 保持停留在当前页面，置 `modalOpen = true` 弹出轻量引导弹窗。
  - **实时刷新时机（AC-07）**：
    - `StudentListView` / 试课认领成功后立即 `await authStore.fetchDreamContext()`；
    - `App.vue` 监听 `document.visibilitychange`：当页面切回 `visible` 且 `authStore.isLoggedIn && authStore.dreamContextStatus === 'ready' && !authStore.canBrowseParentHall` 时，静默刷新一次 `fetchDreamContext()`（已解锁用户零请求开销）。

#### 2. 路由守卫防直链闪现（`router/guard.ts`）
- 为以下受限路由新增 `meta.requiresParentBrowseUnlocked = true`：
  - `/parent/teachers`（家长约课大厅：老师名录 + 公开小班）；
  - `/scheduling/availability`（当访问者非 `admin`/`monitor` 时受该规则保护；`admin`/`monitor` 本身 `canBrowseParentHall === true`，天然放行）；
- 同时拦截家长直链访问单师可约课表（`/calendar?teacherId=...&bookingMode=PARENT_TEACHER_PICK` 或纯家长带 `teacherId` 参数访问 `/calendar`）：
- `authBeforeEach` 流程（**禁止 `.catch(() => {})` 吞错后误弹首购弹窗**）：
  1. 若 `authStore.isLoggedIn && !authStore.dreamContext`，等待 `fetchDreamContext()` 并依据 `dreamContextStatus` 判定；
  2. 若命中受保护路由且 `authStore.dreamContextStatus === 'error'` → 不进入目标页，退回首页并弹出「网络异常，请稍后重试」Toast（**不弹首购弹窗**）；
  3. 若命中受保护路由且 `authStore.dreamContextStatus === 'ready' && !authStore.canBrowseParentHall` → 调用 `parentBrowseGateStore.openLockedModal()`，并执行 `next({ path: resolveRoleHomePath(authStore.primaryRole), replace: true })`；目标页面组件全程不挂载，确保 **0 数据闪现**。

#### 3. 前端全 6 处入口统一收口（AC-11 / AC-12）
| 入口位置 | 改造要点 |
| :--- | :--- |
| 1. 底部导航 `WorkspaceBottomNav.vue` | 纯家长且 `!canBrowseParentHall` 时，Tab 3（`id: 'assets'`）图标切换为锁定图标 `lock-on`（附 `data-testid="nav-tab-assets-locked"`）；点击由 `<button>` 拦截调用 `requestBrowseNavigation('/parent/teachers')`，不触发路由跳转 |
| 2. 家长首页快捷入口 `ParentHomeView.vue` | 点击 `item.to === '/parent/teachers'` 时改走 `requestBrowseNavigation(item.to)`；未解锁时瓷砖角标展示轻量锁标识 |
| 3. 首页空课程卡 `FamilyHomeFeedSection.vue` | 【立即约课】按钮改走 `requestBrowseNavigation('/parent/teachers')` |
| 4. 家长资产页 `ParentAssetsView.vue` | 前往 `/parent/teachers` 链接改为按钮调用 `requestBrowseNavigation('/parent/teachers')`（杜绝跳转回弹闪烁） |
| 5. 课表页约课链接 `CalendarView.vue` | 前往 `/parent/teachers` 按钮改走 `requestBrowseNavigation('/parent/teachers')` |
| 6. 自家课表临时约课抽屉入口 (`CalendarView.vue` → `ParentTempBookingSheet.vue`) | 打开 `ParentTempBookingSheet`（其内部直接请求 `getAvailabilityBoard`）前先经 `requestBrowseAction(...)` 校验；未解锁家长直接弹出轻量引导弹窗，杜绝抽屉打开后撞 `403 PARENT_BROWSE_LOCKED` 报硬错 |

#### 4. 全局弹窗组件 `ParentBrowseLockedModal.vue`（100% 复用 `components/ui/`）
- 挂载于 `App.vue` 全局壳层，遵循 `DESIGN.md` §4/§8 规范：
  - 必须复用 `DreamModal` + `DreamButton`（**严禁手写 `fixed inset-0` 或 `<style>` 块**，确保 `npm run audit:ui` 零告警）；
  - 行动按钮组：
    1. `管理 / 认领自家孩子` → 关闭弹窗并 `router.push('/parent/students')`；
    2. `查看我的购课单` → 关闭弹窗并 `router.push('/parent/orders')`；
    3. 条件按钮 `联系班长`（仅当 `parentBrowseAccess.monitorContact?.monitorWechatQrKey` 非空时展示）→ 关闭引导弹窗并拉取私有预签名链接打开班长微信二维码预览弹窗；
  - 冷启动兜底文案（当不展示【联系班长】按钮时显示）：固定提示 `如需咨询试课或首购，请联系邀请您的班长或平台客服。`（英文同步双语）。

#### 5. PWA 缓存边界（对齐 `DESIGN.md` §5 & `TDD_STANDARDS.md` §2）
- `parentBrowseAccess` 属于登录态实时策略属性，**严禁长期持久化至 L3 IndexedDB**；仅存内存 Pinia `authStore` 并在每次 `/me/context` 实时刷新；
- 未解锁账号不触发 `/teachers/public`、`/parent/open-classes` 与 `/scheduling/availability-board` 请求，故端侧缓存不会残留任何受限老师或小班数据；退出登录时随 `authStore.logout()` 一并清空。

---

## 5. 安全考量与强制检查清单 (Security Considerations)

对照 `docs/TDD_STANDARDS.md` §3 逐条闭环：

1. **IDOR 物理防线**：`ParentBrowseGateService` 所有查询的 `accountId` 100% 取自 JWT 验签后的 `request.user.id` / `request.identity.accountId`，严禁读取前端请求体、Query 或自定义 Header 传入的任何 `accountId`、`roles` 或 `canBrowse` 标志。
2. **Fail-Closed 默认阻断**：前端上下文未水合或网络异常时默认 `canBrowse = false` 并提示重试；后端任意数据库异常向上抛出 5xx 阻断响应，绝不捕获吞错降级放行。
3. **零信息泄露**：`403 PARENT_BROWSE_LOCKED` 响应仅返回固定英文提示与错误码，严禁夹带老师总数、公开小班数、或任何未关联班长的微信二维码。
4. **纯老师旁路根治**：为 `GET /api/dream/v1/teachers/public` 强制挂载 `requireParentBrowseUnlocked`，同时在 `GET /api/dream/v1/calendar/teacher-week` 严格保留纯老师仅可查本人课表、查他人课表一律拦截的防线。
5. **私有文件权限最小化**：引导弹窗中的负责班长微信二维码继续存放于私有 S3 桶并通过 `FileAccessGuardPort` 校验归属后动态签发短时效预签名 URL，严禁走公开域名。
6. **测试后门隔离**：`LEGACY_TEST_MOCK_TOKENS` 仍严格仅在 `NODE_ENV === 'test'` 下启用；当测试显式注入 `ParentBrowseGateService` 时按真实契约校验，生产与测试环境完全隔离。

---

## 6. 风险矩阵与缓解方案 (Risks)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| **存量后端集成测试大面积报 403**（现有 `m1bStaff.test.ts`、`classesCourseware.test.ts`、`scheduling` 测试使用默认无订单 mock parent 调 `/teachers/public`、`/parent/open-classes` 或 `/scheduling/availability-board`） | 高 | 高 | 在 `app.ts` 支持 `ParentBrowseGateService` DI 注入；逐一审计受影响的集成测试用例，为合法测试场景构造已付订单/入班/排课数据或注入测试门禁 stub，并新增专门的 4-角色门禁正反集成测试套 |
| **`/me/context` 与高频浏览接口查询开销** | 低 | 低 | ① 管理员/班长 `0ms` 内存短路；② 已解锁家长走 `dream.user_preferences.parent_browse_unlocked_at` 快路径（`/me/context` 复用已查记录 **0 次额外 SQL**，其余受保护端点仅 1 次唯一索引点查 `< 1ms`）；③ 仅未打标账号执行首次三合一兜底并懒回填，全链路走索引 |
| **懒回填写入偶发异常或并发冲突** | 低 | 低 | `markParentBrowseUnlocked` 采用 `ON CONFLICT (account_id) DO UPDATE SET parent_browse_unlocked_at = COALESCE(..., NOW())` 天然并发幂等；写入异常捕获记日志而不阻断当次已核验通过的请求，下次自动补写 |
| **管理员被撤销 / 班长离职后 0–60s 角色缓存窗口** | 低 | 低 | 既有 `AdminAccountService` 与 `MonitorService` 在撤销/离职提交后均已同步调用 `identityContextService.invalidateRoleDirectoryCache()`，同节点即时失效；多实例最长 60s 整点分钟桶自然过期，符合全平台缓存契约 |
| **前端路由守卫与页面组件双重触发导致弹窗闪两次** | 低 | 中 | 统一收敛到 `useParentBrowseGateStore` 单例状态；5 处界面入口点击时在导航前直接拦截弹窗，不触发路由跳转；路由守卫仅承接地址栏/收藏夹直链，且 `openLockedModal()` 幂等去重 |
| **与 `M1B-PriceTierIcons` 迁移编号竞争** | 低 | 中 | 暂定编号 `migration_v024_parent_browse_gate_unlock.sql`；若实施顺序先于 `v023`，以实际 `db-schema/` 最大版本号递增并同步更新 `schema.sql` |

---

## 7. 测试策略 (Testing Strategy)

| 层级 | 测试对象 | 必须覆盖的关键场景 |
| :--- | :--- | :--- |
| **Core 单元测试 (`dream-core`, Jest + DI `mockDb`)** | `ParentBrowseGateService`、`UserPreferenceMapper` 及新增单表 Mapper 方法、`IdentityContextService` | ① `parent_browse_unlocked_at` 非空（或由 `resolveContext` 预取透传）→ 直接返回 `PERSISTED_UNLOCK` 且**零调用下游业务表 Mapper**；② 首次命中 `PAID` 订单 / `SCHEDULED`/`COMPLETED` 课次 / 历史 `SCHEDULED` 日志 / 小班绑定 → 返回对应 `unlockSource` 并调用 `markParentBrowseUnlocked` 懒回填持久化（写失败不影响放行）；③ 新注册 0 档案 / 仅空档案 / 仅 `PENDING_CONFIRM` 或 `CANCELLED` 购课单 / 纯 `UNSCHEDULED` 无排课日志 → `LOCKED` 且不写入标记 (`AC-01`/`AC-02`/`AC-05`)；④ 在任 `admin`/`monitor` 零 SQL 短路 `STAFF_EXEMPT` (`AC-15`)；⑤ `teacher` 不豁免且走家长条件 (`AC-16`)；⑥ `monitorContact` 仅在锁定态且有在职关联班长+二维码时返回；⑦ `UserPreferenceMapper.upsertPreference` 更新语言/时区不覆盖既有 `parent_browse_unlocked_at` |
| **Backend 集成测试 (`dream-backend`, Fastify `inject`)** | `me.routes`、`staff.routes`、`classesCourseware.routes`、`scheduling.routes`、`substitution.routes`、`calendar.routes`、`files.routes` | ① `/me/context` 返回准确 `parentBrowseAccess`；② 未解锁家长调全部 8 个受保护端点均返回 `403 PARENT_BROWSE_LOCKED` 且无数据泄漏 (`AC-08`)；③ 未解锁家长调 `/files/read-url` 读无关班长微信二维码返回 `403 FORBIDDEN_FILE_ACCESS`，读本人关联班长码放行 `200`；④ 未解锁家长调放行端点（建档/认领/订单/自家课表/通知）全部正常 `200` (`AC-09`)；⑤ 已解锁但 0 在读孩子家长调 `/parent/open-classes` 过第一重门禁并命中第二重 `403 FORMAL_STUDENT_REQUIRED` (`AC-10`)；⑥ 在任 `admin`/`monitor` 放行 (`AC-15`)；⑦ 纯 `teacher` 调 `/teachers/public` 被拦 `403 PARENT_BROWSE_LOCKED`，调本人 `/calendar/teacher-week` 正常 `200` (`AC-16`) |
| **Frontend 单元测试 (`dream-frontend`, Jest)** | `useParentBrowseGateStore`、`authBeforeEach`、`WorkspaceBottomNav`、`ParentBrowseLockedModal` | ① 未解锁时 Tab 3 显示锁图标、点击不跳转仅弹弹窗 (`AC-11`/`AC-12`)；② 弹窗在有/无关联班长时分别渲染【联系班长】按钮 vs 固定客服兜底文案 (`AC-12`)；③ 路由守卫拦截直链 `/parent/teachers`、`/scheduling/availability` 返回首页并自动弹弹窗 (`AC-13`)；④ 自家课表触发 `ParentTempBookingSheet` 在未解锁态改弹引导弹窗而非发 403 请求；⑤ 认领试课后刷新 `dreamContext` 即时解除锁定态 (`AC-07`)；⑥ 中英文双语切换与零禁用词校验 (`AC-14`)；⑦ 网络 `error` 态 Fail-Closed 提示重试且**绝不误弹首购引导弹窗** |

---

## 8. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 8.1 监控与可观测性
- 所有 `403 PARENT_BROWSE_LOCKED` 响应均通过既有 `@topeetop/telemetry-core` 结构化日志输出（含 `trace_id`、`accountId`、`route`、`unlockSource: 'LOCKED'`，严禁记录 Token/Email 明文）。
- 关注两项线上指标：
  1. `/me/context` P95 耗时增幅应 `< 15ms`；
  2. `PARENT_BROWSE_LOCKED` 403 分布（区分正常直链/爬虫拦截与意外的已购课老家长误拦；若已购课账号触发该错误码即为 P0 缺陷）。

### 8.2 回滚预案
1. 本次 DB 变更仅为 `dream.user_preferences` 新增可空列 `parent_browse_unlocked_at`（`DEFAULT NULL`）及一次性幂等存量回填（零新增 `dream.timeslots` 索引）；旧版 `UserPreferenceMapper` 按显式列清单读写，与新列 100% 前向/后向兼容，**回滚应用代码时无需删列**；
2. `/me/context` 仅为新增可选兼容字段 `parentBrowseAccess`，旧前端直接忽略，支持前端/后端独立安全回滚；
3. 若极端线上异常需紧急止血，直接将后端与前端回滚至前一稳定构建版本即可 100% 恢复原状，零数据污染。

---

## 9. 实施计划 (Implementation Plan)

严格按 `GEMINI.md` 执行 `subagent-driven-development`（每个源码阶段由实施子代理 + 独立 Reviewer 复核）：

| 阶段 | 涉及包 | 核心交付物 | 验证门禁 |
| :--- | :--- | :--- | :--- |
| **Phase 1: DB 字段与存量回填** | `db-schema` | 新增 `migration_v024_parent_browse_gate_unlock.sql`（增 `dream.user_preferences.parent_browse_unlocked_at` + 幂等存量回填；不给 `dream.timeslots` 加新索引）并同步 `schema.sql`；本地库落库核验 | `psql` 校验列与回填计数 |
| **Phase 2: 核心门禁快路径与懒回填** | `@topeetop/dream-core` | 扩展 `UserPreferenceMapper`（读 `parentBrowseUnlockedAt` + 幂等 `markParentBrowseUnlocked`）；更新 `ParentBrowseGateService` 优先走持久化标记快路径并在首次命中兜底探针时懒回填；`IdentityContextService.resolveContext` 透传 `prefetchedUnlockedAt` 实现 `/me/context` 0 额外 SQL；补全 Jest 单元测试 | `npm test --workspace=@topeetop/dream-core` & `npm run build --workspace=@topeetop/dream-core` |
| **Phase 3: 后端守卫与旁路封堵** | `@topeetop/dream-backend` | 在 `app.ts` 统一装配唯一共享 `sharedParentBrowseGateService` 透传至全部路由与 `createDreamFileAccessGuard`；新增 `createRequireParentBrowseUnlocked`；加固 8 个受保护端点（含封堵纯老师调 `/teachers/public` 与 `/substitution/candidates`）并收紧 `assertMonitorQrAccess`；更新受影响存量测试并新增门禁集成测试 | `npm test --workspace=@topeetop/dream-backend` & `npm run build --workspace=@topeetop/dream-backend` |
| **Phase 4: 前端锁定态、全局弹窗与直链守卫** | `@topeetop/dream-frontend` | 扩展 `authStore`（含 `dreamContextStatus` 三态防误判）；新增 `useParentBrowseGateStore` 与 `ParentBrowseLockedModal.vue`（挂 `App.vue`）；改造 `WorkspaceBottomNav` + 首页/空课程卡/资产页/课表页/临时约课抽屉全部 6 处入口；加固 `router/guard.ts`；试课认领与前台切回自动刷新；补齐中英 i18n 与 Jest 单测 | `npm test --workspace=@topeetop/dream-frontend`、`npm run audit:ui --workspace=@topeetop/dream-frontend`、`APP_ENV=test npm run build --workspace=@topeetop/dream-frontend` |
| **Phase 5: 全量复核与文档对齐** | 全仓 | 独立 Whole-Diff Reviewer 复核；更新 `docs/TODO.md`；运行 `npm run docs:check` 与 `./deploy/scripts/audit-conventions.sh` | 全部门禁绿灯（提交/升版前按用户指令执行 `npm run core:check`） |

---

## 10. 本地架构规范自检表 (Architecture Self-Check)

| 规范项 | 核验结论 | 依据 / 落点 |
| :--- | :---: | :--- |
| **Docs First（先有封板 PRD 再写 TDD）** | ✅ 通过 | 基于已封板 [m0_parent_browse_gate.md](../prd/m0_parent_browse_gate.md)（经 Red-Team 5 项修订确认） |
| **技术选型零私自替换** | ✅ 通过 | 严格沿用 Fastify + Zod、PostgreSQL + `DatabaseService`、Pinia + Vue Router + Tailwind CSS、`auth-core` 仅认证（严禁自建 `accounts` 表，复用 `dream.user_preferences`） |
| **数据访问红线（一表一 Mapper + DI + `dream.`）** | ✅ 通过 | 持久化快路径与兜底探针拆分为 7 个既有单表 `*Mapper` 方法，显式 `dream.` 前缀，支持 `constructor(db?: DatabaseService)` 供单测 DI `mockDb` |
| **`dream-core` 零中文与大写错误码** | ✅ 通过 | `ParentBrowseGateService` 仅抛英文 `ApiError(403, 'PARENT_BROWSE_LOCKED')`，前端 `vue-i18n` 映射双语文案 |
| **IDOR 与 Fail-Closed 防线** | ✅ 通过 | 全部查询取 JWT 验签 `accountId`；前端上下文未就绪或网络异常默认锁定不放行；私有班长二维码仍经 `FileAccessGuardPort` 鉴权 |
| **前端 100% Tailwind + 复用 `components/ui/`** | ✅ 通过 | `ParentBrowseLockedModal.vue` 复用 `DreamModal` / `DreamButton`，零 `<style>` 块、零手写 `fixed inset-0` |
| **跨包与既有需求兼容性** | ✅ 通过 | 与 `M1C` 二重校验叠加无冲突；与 `M1B-PriceTierIcons` `/price-tiers/catalog` 明确放行边界；无破坏性 DDL |
| **Serverless 安全（零定时器）** | ✅ 通过 | 无 `setInterval`/`setTimeout`；继续复用 `IdentityContextService` 整点分钟无定时器角色缓存 |
