/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M0：工作台外壳、四角色首页聚合与导航拓扑 (Workspace Shell & Home Aggregation)

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / PRD** | [m0_workspace_and_home.md](../prd/m0_workspace_and_home.md) / [PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md](../PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md) / [Prd-v5.md](../Prd-v5.md) |
| **关联底座 / 规范 TDD** | [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) / [m0a_auth_and_roles.md](./m0a_auth_and_roles.md) / [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md) / [infra_shared_foundations.md](./infra_shared_foundations.md) |
| **文档状态** | 已评审定稿 (Approved) |
| **适用工程规范** | [GEMINI.md](../../GEMINI.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [BUSINESS_RULES.md](../BUSINESS_RULES.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2026-12-01 (创建并完成红队评审定稿：补齐单孩筛选 `notificationCard` 与 `m0_m4` 协同口径、`opsBadges` 金刚位 1:1 映射表、核心 Response DTO 契约、`PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY` 全量 Tab 3/4 路由表、`monitor_wechat_qr` 私有鉴权及动态 `backTo` 回退规则) |

---

## 1. 背景与上下文 (Context)

M0（`m0_workspace_shell`）是 Dream 全站统一 Web/PWA 应用的**顶层横向基座（App Shell）与只读聚合 BFF 层**。根据 [m0_workspace_and_home.md](../prd/m0_workspace_and_home.md) 与 [PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md](../PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md)，全平台严格收敛为 **4 种固定业务角色形态**：
1. **纯家长 (`parent`)**
2. **纯老师 (`teacher`)**（不兼任班长、管理员或家长）
3. **班长兼家长 (`monitor` + `parent`)**
4. **三合一管理员 (`admin` + `monitor` + `parent`)**

M0 严格遵守 **“外壳零独立业务实体 (`Zero Business Entity SSOT`)”** 铁律：自身不拥有、不持久化任何可写业务表，所有认证/安全/角色目录缓存由 [m0a_auth_and_roles.md](./m0a_auth_and_roles.md) 承载，所有未读 🔔 与金刚位 `7px` 小红点准实时信令由 [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md) 承载，所有轮次锚点计算与私有资源鉴权签名由 [infra_shared_foundations.md](./infra_shared_foundations.md) 承载。

当前仓库中 [router/index.ts](../../dream-frontend/src/router/index.ts)、[HomeView.vue](../../dream-frontend/src/views/HomeView.vue)、[WorkspaceHeader.vue](../../dream-frontend/src/components/WorkspaceHeader.vue) 与 [BottomTabBar.vue](../../dream-frontend/src/components/BottomTabBar.vue) 仅落地了 V0 占位骨架（例如 Tab 2/Tab 3 仍全部指向 `/`、首页仍为旧单孩大卡而非【自家信息流】、铃铛仅弹 `comingSoon`、穿透二级页缺少底栏锁定）。本方案旨在把 M0 从 V0 占位外壳完整升级为符合全部 `AC-M0-*` 的生产级 App Shell 与 BFF 聚合体系。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 正在解决的核心痛点
1. **多角色公私混杂与误操作风险**：现有 `HomeView.vue` 与 `BottomTabBar.vue` 未实现“首页垂直分区聚合（上方教务微胶囊 + 下方自家信息流）”、“班长/管理员无孩保位空态”以及“Tab 3 教务运营态 vs Tab 4 主数据治理态”的同组件双场域隔离。
2. **前端多接口瀑布流导致首屏渲染慢与数据口径分裂**：首页（家长 5 卡代表卡、老师 6+6 合并连课、班长/管理员 36px 概览微胶囊）及 Tab 3 全局待办流（含 `<3h` 跨组驰援、4 段排序）若由前端直调 5–6 个业务接口拼装，不仅首屏延迟高，还会导致“首页代表卡”与“Tab 3 红点/计数”口径漂移。
3. **穿透二级页底栏高亮错乱与返回栈断层**：班长从 Tab 3 穿透查看学员课表（`/calendar?studentProfileId=<id>&from=students`）或打开老师列表时，现有 `BottomTabBar.vue` 在 `meta.backTo` 存在时直接整栏隐藏，违背 `AC-M0-05(4)` / `AC-M0-08b`「保持底栏锁定来源 Tab + 左上角 `< 返回`」要求。
4. **ClassIn 二维码未购课越权与研发黑话漏出风险**：未购课家长不得查看老师 ClassIn 二维码，且私有二维码不得通过公开域名透出；终端文案需彻底清除 `M0–M5`、`SSE`、`task-relay` 等工程词汇。

### 2.2 为什么必须现在解决？
- **外壳定型先行**：M1B、M1C/M1E、M2、M3、M4、M5 的页面全部作为二级/Tab 内页面挂载在 M0 App Shell 之上；先锁定路由拓扑、双场域注入契约（`opsMode`）、底栏锁定规则与 BFF 聚合 Port，后续各业务模块才能实现 100% 物理复用而无须返工。

### 2.3 不解决的代价 (Impact of NOT Solving)
- 下游 M1B 老师列表、M1C 小班列表、M3A 课表、M3B 经办记录各自自建导航与简化版卡片，导致同组件出现多套分裂 UI；
- 班长或管理员在无孩状态下 Tab 布局坍塌，或公私课表/资金入口错位；
- `<3h` 跨组驰援紧急待办未在 Tab 3 原子核销与并发拦截，导致多班长重复派代课。

---

## 3. 范围边界 (Scope)

### ✅ 本期必须交付 (In Scope - V1)
1. **双轨制路由、根路径分流与底栏锁定引擎 (`dream-frontend/src/router/`)**：
   - `/` 按 `primaryRole` 智能重定向至 `/parent/home` | `/teacher/home` | `/monitor/home` | `/admin/home`；
   - 落地 4 种角色形态的严格 4-Tab 骨架与**穿透底栏锁定机制**（区分“锁定当前 Tab 并保留底栏 + `< 返回`”与“全屏二级页隐藏底栏 + `< 返回`”）；
   - 落地 Tab 3 (`opsMode: 'operations'`) vs Tab 4 (`opsMode: 'governance'`) 同组件双场域上下文注入规范；
   - 学员列表卡片 `[ 📅 查看课表 ]` 穿透：班长/管理员统一 `/calendar?studentProfileId=<id>&from=students` 锁定来源 Tab 3，家长 `/parent/schedule?studentProfileId=<id>` 锁定 Tab 2。
2. **M0 只读聚合 BFF 层 (`dream-core` `WorkspaceHomeService` + `dream-backend` `WorkspaceController`)**：
   - `GET /api/dream/v1/me/teaching-cycle`：全角色 Tab 4「当前教学轮次」同源展示（含 `admin` 专属锁定基准周一辅助行）；
   - `GET /api/dream/v1/parent/home-feed`：家长/兼职【自家信息流】4 卡聚合（课程/提醒/资产/课件，通知卡直连 `home-badges`）；
   - `GET /api/dream/v1/parent/assets-and-bills`：家长【课次资产与账单】聚合视图（可用待排分布 + 已约 TS + 续费置顶订单 + 变动明细）；
   - `GET /api/dream/v1/teacher/home-dashboard`：老师周授课战报胶囊 + 未来/过去 7 天 6+6 连课合并卡片流（最多加载 5 次，含 4 级主课件优先级与禁止个人 QR/学生课表链接裁剪）；
   - `GET /api/dream/v1/monitor/home-capsule` & `GET /api/dream/v1/admin/home-capsule`：36px 教务/全校概览微胶囊 3 项指标；
   - `GET /api/dream/v1/monitor/ops-todos` & `GET /api/dream/v1/admin/ops-todos`：Tab 3【教务中心】全局待办流（含 `<3h` 跨组驰援融合、`[全部 | 我负责]` / `[全部班长 | 我亲自管的 | 指定班长]` 切片、4 段轻重排序与类别统计）。
3. **ClassIn 二维码已购课门禁与私有灯箱、个人中心整合与法律合规中心**：
   - 接入 [infra_shared_foundations.md](./infra_shared_foundations.md) `POST /api/dream/v1/files/read-url` 获取老师 ClassIn 二维码短时效私密签名图（含未购课家长拦截）；
   - 老师个人中心【我的名片】直达 `/teacher/card` 只读履历预览 + 【我的负责班长】（复用 `GET /api/dream/v1/teacher/me/profile`：已绑定展示姓名与微信二维码灯箱按钮，未绑定提示`未绑定班长，请联系管理员绑定`）；班长/管理员【我的微信二维码】维护；
   - 【关于我们 / 用户服务协议 / 隐私保护政策】合规入口与版本展示（登录页、个人中心、购课关键节点通用）。
4. **终端去研发黑话与卡片防冗余规范 (`AC-M0-20` & `AC-M0-04`)**：
   - i18n 文案与 UI 组件强制遵循 `120px` 固定卡高、`7px` 圆点、最小 `12px` 字号、无阴影、浅红卡左侧粗红强调条及 0 工程代号规范。

### ❌ 本期明确不做 (Out of Scope - V1)
- 不新建任何可写业务表（不建独立首页配置表或待办冗余表）；
- 不重复定义 `GET /me/home-badges` 与 `SseHub` 信令逻辑（直接复用 [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md)）；
- 不重复实现 M1A/M1B/M1C/M1E/M2/M3/M5 的写操作接口与完整子页面内部逻辑（M0 仅负责路由挂载、场域注入与只读聚合）；
- 不开放用户历史协议同意版本记录表（V1 协议页仅展示版本号、生效日期与协议正文）。

### 🔮 未来规划与演进 (Future Considerations - V2+)
- 若协议发生重大合规升级，在 `auth-core` / `dream.user_preferences` 扩展 `accepted_policy_version` 落盘重签弹窗；
- 若单账号待办量进一步增长，对 `ops-todos` 增量引入游标分页或轻量内存索引。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 架构全景与分层职责（严格遵循零实体与 Port 反转）

```mermaid
flowchart TB
    subgraph FE["dream-frontend (App Shell & 4-Tab 工作台)"]
        Shell["AppShell (WorkspaceHeader + RouterView + BottomTabBar锁定引擎)"]
        Home["四角色首页 Views (ParentHome / TeacherHome / MonitorHome / AdminHome)"]
        Ops["Tab 3 教务中心 (MonitorOpsView / AdminOpsView · 复用 M1/M2/M3/M5组件)"]
        Me["Tab 4 个人与设置 (纯私域 MeView vs AdminSettingsView)"]
        Legal["LegalPages & ClassInQrLightbox"]
    end

    subgraph BE["dream-backend (镜像路由 & 薄控制器)"]
        R_Me["me.routes.ts (/me/teaching-cycle, /policies/current)"]
        R_Parent["parent.routes.ts (/parent/home-feed, /parent/assets-and-bills)"]
        R_Teacher["teacher.routes.ts (/teacher/home-dashboard)"]
        R_Monitor["monitor.routes.ts (/monitor/home-capsule, /monitor/ops-todos)"]
        R_Admin["admin.routes.ts (/admin/home-capsule, /admin/ops-todos)"]
        Ctrl["WorkspaceController (Zod 校验 + JWT IDOR + 委托 Core)"]
    end

    subgraph Core["dream-core (WorkspaceHomeService + 只读聚合 Ports)"]
        Svc["WorkspaceHomeService"]
        Cycle["CycleAnchorCalculator (来自 L1 shared/)"]
        Ports["只读聚合 Port 接口:<br/>ParentHomeFeedPort / TeacherDashboardPort / OpsCapsulePort / OpsTodoAggregatePort"]
    end

    subgraph Adapters["下游模块 Mapper 适配器 (随 M1–M5 落地渐进注入)"]
        A_M1["StudentProfile / TeacherProfile / Class / Courseware Mappers"]
        A_M2M3M5["CourseOrder / Timeslot / TransferOrder Mappers"]
    end

    Shell --> Home & Ops & Me & Legal
    Home & Ops & Me -. "HTTP (L4 NetworkOnly)" .-> R_Me & R_Parent & R_Teacher & R_Monitor & R_Admin
    R_Me & R_Parent & R_Teacher & R_Monitor & R_Admin --> Ctrl --> Svc
    Svc --> Cycle
    Svc --> Ports
    Ports -. "DIP 注入" .-> A_M1 & A_M2M3M5
```

---

### 4.2 核心架构时序流向图 (Mermaid Sequence Diagrams)

#### 4.2.1 首页聚合加载与多角色并行聚合时序
```mermaid
sequenceDiagram
    autonumber
    actor User as 班长兼家长 / 家长 / 老师 / 管理员
    participant Shell as App Shell (authStore + badgeStore)
    participant API as dream-backend WorkspaceController
    participant Svc as WorkspaceHomeService (dream-core)
    participant Ports as 下游只读 Ports (M1/M2/M3/M5)

    User->>Shell: 登录完成 / 打开首页
    Shell->>Shell: 检查 /me/context 确立 primaryRole -> 重定向至 /{role}/home
    par 并行加载红点信令与首页卡片数据
        Shell->>API: GET /api/dream/v1/me/home-badges?scope=all
        Note right of Shell: 负责顶栏 🔔 + 通知卡 + 金刚位 7px 红点 (见 m0_m4)
    and 若具备家长视角 (parent/monitor/admin)
        Shell->>API: GET /api/dream/v1/parent/home-feed?studentProfileId=all
        API->>Svc: getParentHomeFeed(accountId, filterProfileId)
        Svc->>Ports: 并发查询未上最近1节(1v1∪已绑小班) / 临期续费 / 1v1余课 / 在学课件
        Ports-->>Svc: 返回原始只读聚合切片
        Svc->>Svc: 同孩子1v1覆盖[G]冲突退让 + 多孩代表卡裁决 + 进度摘要截断(<=40字符)
        Svc-->>API: ParentHomeFeedDto
    and 若为班长/管理员角色
        Shell->>API: GET /api/dream/v1/{monitor|admin}/home-capsule
        API->>Svc: getOpsCapsule(identity)
        Svc->>Ports: 查询学员/老师/小班3项计数 (含班长动态关联)
        Svc-->>API: OpsCapsuleDto
    end
    Shell-->>User: 渲染 390×812 首屏 (零阴影 120px 卡片 + 7px 红点同步)
```

#### 4.2.2 班长 Tab 3 跨组 `<3h` 紧急驰援点击与并发消卡闭环
```mermaid
sequenceDiagram
    autonumber
    actor MonitorB as 班长 B (驰援方)
    actor MonitorA as 班长 A (原负责方 / 并发)
    participant OpsUI as Tab 3 教务中心 (/monitor/ops)
    participant API as /monitor/ops-todos & M3A/M3B写接口
    participant SSE as SseHub (m0_m4)

    OpsUI->>API: GET /api/dream/v1/monitor/ops-todos?ownership=all
    API-->>OpsUI: 返回 4 段排序列表 (含他组 <3h 浅红卡，标「协助 · 负责班长: A」)
    MonitorB->>OpsUI: 点击该卡 [ 指派代课 ]
    OpsUI->>OpsUI: 跳转 /monitor/ops/teachers/:teacherId/calendar?date=...&slot=...&rescue=1 (底栏锁定 Tab 3)
    MonitorB->>API: 提交 <3h 紧急代课指派 (携带原 TS 版本/状态原子更新)
    API->>SSE: 提交成功 -> 下游 TS 状态改变 (待办可见性谓词自动归 FALSE) & 广播 BADGE_SYNC (ops_badges)
    Note over OpsUI,SSE: 待办可见性单源谓词 (M3B/M3A): status='SCHEDULED' 且存在未处理请假/异常且未指派代课 -> 核销后下次 GET 即刻消失
    opt 若班长 A 同毫秒并发提交同一节代课
        MonitorA->>API: 提交代课指派
        API-->>MonitorA: 409 CONFLICT (TODO_ALREADY_HANDLED, handledByName: "班长 B")
        MonitorA->>OpsUI: 提示「该紧急事项刚刚已由 班长 B 处理完毕」并移除该卡
    end
```

---

### 4.3 核心 API 契约设计 (API Contracts & Zod Schemas)

| 接口端点 (Endpoint) | HTTP | 权限守卫 | 功能描述 | 请求 Query Schema | 响应 DTO |
|---|---|---|---|---|---|
| `/api/dream/v1/me/teaching-cycle` | `GET` | `authenticateAndResolveProfile` | 基于全局 4 周锚点计算本轮与下轮起止日期（`admin` 附带基准日） | - | `TeachingCycleDto` |
| `/api/dream/v1/policies/current` | `GET` | 公开 (`public`) | 返回关于我们 / 用户协议 / 隐私保护版本号、生效日与文本链接 | - | `PolicySummaryDto` |
| `/api/dream/v1/parent/home-feed` | `GET` | `requireRole(['parent'])` | 家长/兼职【自家信息流】4 卡聚合（课程/提醒/资产/课件 + 孩子范围筛选） | `ParentHomeFeedQuerySchema` | `ParentHomeFeedDto` |
| `/api/dream/v1/parent/assets-and-bills` | `GET` | `requireRole(['parent'])` | 家长【课次资产与账单】聚合（待排按价位分布 + 已约 TS + 续费置顶订单 + 变动明细） | `ParentAssetsQuerySchema` | `ParentAssetsAndBillsDto` |
| `/api/dream/v1/teacher/home-dashboard` | `GET` | `requireRole(['teacher'])` | 老师周战报胶囊 + 前后 7 天待上/刚结课连课合并卡片（每批 6 条，最多 5 批） | `TeacherDashboardQuerySchema` | `TeacherHomeDashboardDto` |
| `/api/dream/v1/monitor/home-capsule` | `GET` | `requireRole(['monitor'])` | 班长首页 36px 概览微胶囊 3 项指标 | - | `MonitorHomeCapsuleDto` |
| `/api/dream/v1/admin/home-capsule` | `GET` | `requireRole(['admin'])` | 管理员首页 36px 全校概览微胶囊 3 项指标 | - | `AdminHomeCapsuleDto` |
| `/api/dream/v1/monitor/ops-todos` | `GET` | `requireRole(['monitor'])` | 班长 Tab 3 全局待办（本人全部 ∪ 他组 `<3h` 浅红，`[全部\|我负责]`，4 段排序） | `MonitorOpsTodosQuerySchema` | `OpsTodosResponseDto` |
| `/api/dream/v1/admin/ops-todos` | `GET` | `requireRole(['admin'])` | 管理员 Tab 3 全校待办（`[全部\|我直管\|指定班长]` + 搜索 + 6 类胶囊计数） | `AdminOpsTodosQuerySchema` | `OpsTodosResponseDto` |

```typescript
// dream-core/src/modules/workspace/workspace.types.ts
import { z } from 'zod';

export const ParentHomeFeedQuerySchema = z.object({
  studentProfileId: z.string().length(12).optional(), // 不传则聚合全家庭（按大宝->十宝选代表卡）
});

export const ParentAssetsQuerySchema = z.object({
  studentProfileId: z.string().length(12).optional(),
  tab: z.enum(['orders', 'movements']).optional().default('orders'),
  cursorTs: z.string().datetime({ offset: true }).optional(),
  cursorId: z.string().length(12).optional(),
  limit: z.coerce.number().int().min(10).max(50).default(20),
});

export const TeacherDashboardQuerySchema = z.object({
  upcomingOffset: z.coerce.number().int().min(0).max(30).default(0), // 最多5次翻页 (0,6,12,18,24)
  completedOffset: z.coerce.number().int().min(0).max(30).default(0),
  limit: z.coerce.number().int().min(1).max(6).default(6),
});

export const OpsTodoKeysetCursorSchema = z.object({
  tierRank: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), // 1=己方浅红, 2=他组<3h浅红, 3=己方浅黄排课, 4=己方浅黄审单
  sortTs: z.string().datetime({ offset: true }),
  itemId: z.string().length(12),
});

export const MonitorOpsTodosQuerySchema = z.object({
  ownership: z.enum(['all', 'mine']).default('all'),
  category: z.enum(['ALL', 'SCHEDULING', 'RENEWAL', 'REFUND', 'TRANSFER']).default('ALL'),
  keyword: z.string().trim().max(64).optional(),
  cursorTier: z.coerce.number().int().min(1).max(4).optional(),
  cursorTs: z.string().datetime({ offset: true }).optional(),
  cursorId: z.string().length(12).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).refine(
  (v) => (v.cursorTier === undefined) === (v.cursorTs === undefined) && (v.cursorTs === undefined) === (v.cursorId === undefined),
  { message: 'cursorTier, cursorTs and cursorId must be provided together' }
);

export const AdminOpsTodosQuerySchema = z.object({
  monitorScope: z.enum(['ALL', 'MINE', 'SPECIFIC']).default('ALL'),
  monitorProfileId: z.string().length(12).optional(),
  category: z.enum(['ALL', 'SCHEDULING', 'RENEWAL', 'REFUND', 'TRANSFER', 'SALARY']).default('ALL'),
  keyword: z.string().trim().max(64).optional(),
  cursorTier: z.coerce.number().int().min(1).max(4).optional(),
  cursorTs: z.string().datetime({ offset: true }).optional(),
  cursorId: z.string().length(12).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).refine(
  (v) => v.monitorScope !== 'SPECIFIC' || Boolean(v.monitorProfileId),
  { message: 'monitorProfileId is required when monitorScope is SPECIFIC' }
).refine(
  (v) => (v.cursorTier === undefined) === (v.cursorTs === undefined) && (v.cursorTs === undefined) === (v.cursorId === undefined),
  { message: 'cursorTier, cursorTs and cursorId must be provided together' }
);
```

#### 核心 Response DTO 契约与脱敏边界（`dream-core` 直接编码基准）

```typescript
export interface TeachingCycleDto {
  timezone: 'Asia/Shanghai';
  currentCycle: { startDate: string; endDate: string; weekIndex: 1 | 2 | 3 | 4 };
  nextCycle: { startDate: string; endDate: string };
  anchorMonday?: string; // 仅当 primaryRole === 'admin' 时返回 (AC-M0-10a)
}

export interface ParentHomeFeedDto {
  filterStudentProfileId: string | null;
  // 仅当 filterStudentProfileId 指定单孩时按该孩重算（对齐 m0_m4 §4.3.1 多孩筛选防错覆）；全家庭态为 null 并直接复用 badgeStore.homeNotices.parentUrgentCard
  notificationCard: {
    id: string;
    studentProfileId: string;
    tagCode: string;
    titleZh: string;
    titleEn: string;
    summaryZh: string;
    summaryEn: string;
    severity: 'urgent' | 'warning' | 'normal';
    urgentCount: number;
    createdAt: string;
  } | null;
  courseCard: {
    kind: '1v1' | 'group_class';
    studentProfileId: string;
    studentNickname: string;
    lessonDate: string;
    startTime: string;
    endTime: string;
    teacherDisplayName: string;
    countdownSeconds: number;
    accountHasPaidOrder: boolean;
    teacherClassinQrKey: string | null; // 私有 Key，经 /files/read-url 鉴权
    monitorWechatQrKey: string | null;  // 私有 Key，[G]小班联系主理班长或空态引导联系班长
    monitorProfileId: string | null;    // 班长二维码 read-url 的 resourceId
  } | null;
  reminderCard: {
    studentProfileId: string;
    studentNickname: string;
    remainingCount: number;
    deadlineAt: string | null;
    monitorWechatQrKey: string | null;
    monitorProfileId: string | null;
  } | null;
  assetCard: {
    totalAvailableCount: number; // 绝对不含小班，0 资产也返回
    tierBreakdown: Array<{ priceTierPoints: number; count: number }>;
  };
  coursewareCard: {
    totalActiveCourses: number;
    isGroupReadOnly: boolean;
    primaryTitle: string;
    summaryPreview: string; // 换行收为空格，<= 40 字符
    updatedAt: string | null;
  } | null;
}

export interface OpsTodosResponseDto {
  counts: Record<string, number>; // 顶部筛选胶囊统计 (ALL / SCHEDULING / RENEWAL / REFUND / TRANSFER / SALARY)
  items: Array<{
    todoId: string;
    tsId?: string;
    tierRank: 1 | 2 | 3 | 4;
    severity: 'urgent' | 'warning';
    todoType: string;
    isCrossGroupRescue: boolean;
    ownerMonitorName: string | null; // 他组 <3h 必显「协助 · 负责班长: X」
    studentNickname?: string;        // 他组 <3h 白名单：绝不含 realName/手机号/trialContact
    teacherDisplayName?: string;
    lessonDate?: string;
    startTime?: string;
    endTime?: string;
    rescueAllowed: boolean;
  }>;
  nextCursor: { tierRank: 1 | 2 | 3 | 4; sortTs: string; itemId: string } | null;
  hasMore: boolean;
}
```

#### 核心 DTO 脱敏、红点同步映射与下游表字段契约（在 `WorkspaceHomeService` 强制执行）
1. **家长课程卡 (`courseCard`) 与多孩筛选同步**：
   - 当家长处于全家庭视图时，通知卡直接消费 `m0_m4` 的 `badgeStore.homeNotices.parentUrgentCard`；当家长在 2 孩分段 Tab 或 3–10 孩抽屉选中**单个孩子**（`?studentProfileId=xxx`）时，若 `parentUrgentCard.studentProfileId !== xxx`，前端自动采用 `/parent/home-feed?studentProfileId=xxx` 返回的单孩专属 `notificationCard`，彻底杜绝全家庭代表卡错覆单孩视图；
   - 若同一孩子在同一时段同时存在 `1v1` 与已绑定 `M1C` 小班 `[G]` 课次（由小班叠排产生），`WorkspaceHomeService` 在展示层优先选出 `1v1` 作为代表课程；
   - 若代表课为 `[G]` 小班，DTO 中强制置 `canLeave = false`、`canReschedule = false`、`classMemberCount = undefined`、`classmateNames = undefined`（严禁透出同班人数或同学），并仅下发主理班长的微信二维码 `monitorWechatQrKey` 供通过 `/files/read-url` 鉴权查看；
   - **1v1 时间门槛（服务端派生，禁止前端自算）**：`canLeave = countdownSeconds >= 24h`、`canReschedule = countdownSeconds >= 3h`；任一为 `false` 时仍下发 `monitorWechatQrKey + monitorProfileId`，前端展示“联系负责班长”二维码入口；家长超窗口仍强行调用接口时由后端 `PARENT_LEAVE_UNDER_24H` / `PARENT_MOVE_UNDER_3H` 兜底；
   - **ClassIn 二维码账号级门禁 (`accountHasPaidOrder`)**：为避免被误解为“单老师已购课”，Parent DTO 字段显式命名为 **`accountHasPaidOrder: boolean`**（严格对齐 `PRD §6.2.9` 与 `M1B AC-1B-08`：当该家长账号名下全平台存在 `>= 1` 笔已付款购课单时为 `true`，方可经 `/files/read-url` 签名查看老师私有 `teacherClassinQrKey`；否则下发 `accountHasPaidOrder: false, teacherClassinQrKey: null`）；班长联系微信二维码（`monitorWechatQrKey`）无须购课门禁，仅校验登录态与业务关联即可鉴权读取。
2. **老师首页卡片 (`upcomingClasses` / `completedClasses`) & 课表变动条**：
   - 老师首页顶部【近期课表变动通知条】直接绑定 `m0_m4` 的 `badgeStore.homeNotices.teacherScheduleNotice`；点击查看或标已读调用 M4 已读接口并触发 `badgeStore.refresh()`；
   - 同天相邻连课（`studentProfileId` 或 `classId` 相同且时间紧邻 `<= 30` 分钟间隔）在 `WorkspaceHomeService` 内原子合并为单张卡片（返回 `slotCount`, `totalMinutes`, `startTime`, `endTime`）；
   - 仅返回 `studentNickname`（规范英文名），物理剔除 `studentRealName`（中文小名）、`teacherOwnClassinQrKey` 与任何“跳转学生课表”字段；
   - **主课件 4 级确定性优先级（对齐 `PRD AC-M0-03`）**：当学员或小班绑定多门在学课件时，按以下严格顺序选出 1 门主课件并附 `+N门` 徽标：① `primaryUpdateTeacherId === currentTeacherId`（主力更新老师为当前登录老师本人）→ ② 若为 `🟣 代课 (Sub)`，优先取原任老师的主力更新课件 → ③ 最近更新进度时间（`progressUpdatedAt DESC`）最新的一门 → ④ 绑定顺序第一门（`sortOrder ASC`）；同时将换行收敛为空格截取前 40 字符作为 `summaryPreview`，完整 2000 字存入 `fullNote` 供点击展开。
3. **首页与 Tab 3 `7px` 红点 1:1 映射表（严格对齐 `m0_m4` `HomeBadgesDto.opsBadges`）**：

| `HomeBadgesDto.opsBadges` 字段 | 班长首页 / Tab 3 对应金刚位 | 管理员首页 / Tab 3 对应金刚位 | 权限隔离规则 |
|---|---|---|---|
| `dailyDispatch` | `📅 今日调度` | `📅 今日调度` | 含全校 `<3h` 紧急驰援；任一人核销后同步熄灭 |
| `courseOrders` | `📋 购课续费` | `📋 购课续费` | 班长仅本人待确认/冲突单；管理员覆盖全校 |
| `refundOrders` | `↩️ 退款管理`（Tab 3） | `↩️ 退款管理`（Tab 3） | 仅存在待核销清退记录时点亮 |
| `monitorTransferSubmit` | `💰 周转账单`（Tab 3） | *N/A (`false`)* | 三合一管理员 Tab 3 不因兼任班长点亮此项 |
| `adminTransferAudit` | *N/A (`false`)* | `💸 审核转账` / `💸 周转审核` | **仅唯一「永久主管理员」点亮**，普通管理员恒 `false` |
| `weeklySettlements` | *N/A (`false`)* | `💰 课酬发薪` | **仅唯一「永久主管理员」点亮**，普通管理员恒 `false` |
| `abnormalRollback` | *N/A (`false`)* | `⚠️ 异常回退` | 存在旷课/异常标记未结 TS 时全管理员亮起 |
3. **`<3h` 跨班长可见阈值与待办单源谓词 (`OpsTodoAggregatePort`)**：
   - **精确 `<3h` 时钟与边界口径**：统一以服务端/PostgreSQL 当前时刻 `serverNowMs`（`UTC+8` 业务窗口）对比排课开课时间 `lessonStartAtMs`，**严格 `<` 判定**：`(lessonStartAtMs - serverNowMs) < 3 * 3600_000` 且课次处于未结课待处置状态（含刚过开课未结课但未逾结课窗口的异常待处理单据；`2h59m59s` 可见、`3h00m00s` 对非本组班长不可见）；
   - **他组 `<3h` 卡片字段白名单与搜索隔离**：非本人负责（跨班长）的 `<3h` 紧急待办在 BFF DTO 强制裁为最小白名单：`todoId`, `tsId`, `todoType`, `studentNickname`（仅规范英文名，禁返 `realName` / 家长手机号 / `trialContact`）、`teacherDisplayName`, `lessonDate`, `startTime`, `endTime`, `ownerMonitorName`, `rescueAllowed: true`；`/monitor/ops-todos` `keyword` 搜索命中他组时**严禁按家长电话/联系方式反向匹配他组 `<3h` 学员**（消除侧信道套取手机号风险）；
   - **待办可见性单源谓词 (No Shadow Table)**：M0 不维护独立待办表，完全由下游源实体实时谓词驱动——紧急代课/异常待办可见 $\iff$ `timeslots.status = 'SCHEDULED'` 且存在未处置请假/异常且未指派代课；一旦 M3B/M3A `SELECT ... FOR UPDATE` 事务提交，源行谓词即失效，配合优先元组 Keyset 游标翻页彻底消除 `offset` 漂移与幽灵卡片。

**待办聚合实现契约（P2.4a · 2026-12-10 决议）**：
- **数据源**：`SUB_REQUIRED`（`substitution_tickets.status='PENDING_ASSIGN'` + `timeslots`）、`DAILY_DISPATCH`（`attendance_anomalies.status='ACTIVE'` + `timeslots`）、`COURSE_ORDER`/`RENEWAL`（`course_orders.status='PENDING_CONFIRM'`，含 `AUTO_RENEWAL` 通用单）、`TRANSFER_SUBMIT`/`TRANSFER_AUDIT`（`transfer_orders` 待提交/待审核）、`WEEKLY_SETTLEMENT`（`teacher_salary_reports` `DRAFT_REVIEW`/`READY_TO_PAY`）。
- **明确降级**：`REFUND` 计数恒 0、不产 item、红点恒 false（M2B 无退款审批流，禁用废弃 `dispute_status`）；`RENEWAL_HOLD` 可依赖通用 `PENDING_CONFIRM` 单，自动续费出单链属 A 类，未实现前允许为空；`PENDING_SCHEDULING`（UNSCHEDULED 待排池）本轮不纳入。
- **异常回退**：`ABNORMAL_ROLLBACK` 仅驱动管理员金刚位红点，不进入待办列表；「已传凭证待核」保持 tier 4 浅黄 warning + `badgeCode`，不升级浅红。
- **DTO 导航与待代连续段聚合（2026-12-30 V1.6 增补 · 对齐 `AC-M0-07(2a)`）**：
  - `OpsTodoItemDto` 在既有导航字段基础上向后兼容扩展：`timeslotIds?: string[]`、`ticketIds?: string[]`、`lessonCount?: number`、`slots?: Array<{ tsId: string; ticketId: string; startTime: string; endTime: string }>`、`isGroup?: boolean`、`className?: string`；`todoId` 沿用连续段首张 `SubstitutionTicket` 12 位主键、`tsId` 沿用首节 `timeslot` 主键、`startTime` / `endTime` 为整段起止时刻，保持 Keyset 游标 `(tierRank ASC, sortTs ASC, itemId ASC)` 稳定不变。
  - **连续段聚合算法（`OpsTodoAggregateAdapter.collectSubRequired`）**：对有效 `SCHEDULED + PENDING_REASSIGN` 工单按 `(teacherId, lessonDate, slotKind, studentProfileId ?? classId, lessonStartAtMs)` 分组排序，仅将同组内首尾紧邻（`prev.endTime === next.startTime`）的课次归并为 1 条 `SUB_REQUIRED` 候选（同师同日不同学员、不同小班或非连续时段分别拆为独立卡片）；聚合后的 `counts.SCHEDULING` 与合并后的待办卡片数严格一致，并与 `OpsBadgeProbePorts` 红点同源。
  - **教务中心就地弹窗与按需跳周课表**：点击 `SUB_REQUIRED` 卡片不再默认路由跳转周课表，而是在【教务中心】页内复用 `DreamBottomSheet` 就地挂载 M3B「🔴 待代」专属精简处置抽屉（详见 [m3b_attendance_and_substitution.md §4.3.6](./m3b_attendance_and_substitution.md)），处置成功后关闭抽屉并原地刷新待办列表消卡；抽屉内保留轻量 `查看周课表 ›` 跳转入口，携带 `teacherId` 与 `lessonDate`（目标自然周）精准落位对应周课表。
  - **他组 `<3h` 跨组白名单约束不变**：跨组 `<3h` 连续待代段严格逐节校验 `(lessonStartAtMs - serverNowMs) < 3 * 3600_000`（不把 `>= 3h` 后续课次混入跨组驰援卡片），且继续遵守最小脱敏字段白名单（禁返 `realName` / 联系方式）。
- **计数与分页**：`counts` 受 scope + keyword 影响、不受 category 影响；keyset 统一 `(tierRank ASC, sortTs ASC, itemId ASC)`，`limit` 默认 20；tier 1/2 为 urgent，tier 3/4 为 warning。
- **红点同源**：`OpsBadgeProbePorts` 与待办列表复用同一查询；`refundOrders` 恒 false；`weeklySettlements/adminTransferAudit` 仅永久主管理员；`monitorTransferSubmit` 按资金持有人。
- **归属**：1v1 按原任老师 `monitor_profile_id`，小班按 `classes.monitor_profile_id`；订单/转账按 `holder_account_id`；他组 `<3h` 白名单字段与 `rescueAllowed` 不变。

**BFF 核心能力 × 下游真表字段映射核对表（各业务 TDD 落地必对位）**：

| M0 BFF 计算逻辑 | 依赖下游模块 | 必须落盘的源字段约束 | 若缺失的回退影响 |
|---|---|---|---|
| **30 分钟连课合并** | M3A (`timeslots`) | `student_profile_id` / `group_class_id`、`lesson_date`、`slot_start_at`、`slot_end_at` | 连课无法原子合卡 |
| **4 级主课件优选** | M1E (`student_courseware` / `class_courseware`) | `primary_teacher_id`、`progress_updated_at`、`sort_order` | 仅能退化为绑定序首门 |
| **`<3h` 紧急驰援与核销** | M3A/M3B (`timeslots` + 异常/请假) | `lesson_start_at`、`status`、`current_teacher_id`、`monitor_owner_id`、`leave_state` | 无法判定跨组 `<3h` 可见性 |
| **ClassIn 账号门禁** | M2A (`course_orders`) | `parent_account_id`、`payment_status IN ('PAID', ...)` | `accountHasPaidOrder` 默认 `false`（安全拒看） |

---

### 4.4 数据存储与模型设计（零新建业务表）

M0 严格遵循 `Zero Business Entity SSOT` 原则，**不新建任何数据库迁移脚本或表**：
- 语言/时区偏好复用 `dream.user_preferences`（[m0a_auth_and_roles.md](./m0a_auth_and_roles.md)）；
- 全局教学轮次读取 `dream.system_configs` 的 `global_4week_anchor_monday`（[infra_shared_foundations.md](./infra_shared_foundations.md)）；
- 班长/管理员【我的微信二维码】字段归口于 M1B `dream.monitor_profiles`（补充 `wechat_qr_key` 私有前缀 Key，由 M1B DDL 承载并在 M0 Tab 4 个人中心编辑）；
- 端侧展示记忆（多孩当前选中档案 `dream_active_profile_id`、筛选胶囊状态、滚动锚点）仅存 L2 `LocalStorage`（清理缓存/退出登录按 `infra_shared_foundations.md` 规则安全清理）。

---

### 4.5 前端外壳、双轨制路由、底栏锁定与高保真实现 (`dream-frontend`)

#### 1. 完整路由表与底栏锁定策略（对齐 `PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md`）

修改 [router/index.ts](../../dream-frontend/src/router/index.ts)、[router/guard.ts](../../dream-frontend/src/router/guard.ts) 与 [BottomTabBar.vue](../../dream-frontend/src/components/BottomTabBar.vue)，在 `RouteMeta` 显式引入 **`lockBottomNav?: boolean`** 与 **`opsMode?: 'operations' | 'governance'`**（彻底修复当前 `BottomTabBar.vue` 只要有 `backTo` 就隐藏底栏的缺陷）：

| 路由路径 (`path`) | 归属角色 (`allowedRoles`) | `activeTab` | `lockBottomNav` | `opsMode` | 说明 |
|---|---|---|---|---|---|
| `/` | 全部已登录 | - | - | - | 根据 `primaryRole` 重定向至 `/{primaryRole}/home` |
| `/parent/home` / `/teacher/home` / `/monitor/home` / `/admin/home` | 对应角色 | `home` | `true` | - | Tab 1 各角色专属首页（不显示 `< 返回`） |
| `/parent/schedule` / `/monitor/schedule` / `/admin/schedule` / `/teacher/schedule` | 对应角色 | `schedule` / `ops` | `true` | - | Tab 2 挂载 `CalendarView.vue`（家长/班长/管理员锁定 `STUDENT` 自家孩子课表，单孩隐藏切换条、无多余筛选与空卡片；老师锁定本人课表）；首页「教务排课」统一指向 `/scheduling/availability`，师/生/班教务周课表走 `/calendar?...` |
| `/calendar?studentProfileId=<id>&from=students` | `monitor` / `admin` | `workbench`（旧称 `catalog`） | **`true`** | `'operations'` | 学员卡片课表穿透：标题 `[规范英文名] 的课表` + `< 返回`，底栏锁定来源 Tab 3；`from=students` 决定返回 `/monitor/students` 或 `/admin/students` |
| `/parent/services` | `parent` | `catalog` | `true` | - | Tab 3 直接嵌入 M1B 选老师大厅（禁套中转卡） |
| `/teacher/resources` | `teacher` | `catalog` | `true` | - | Tab 3 直接嵌入 M1A 老师端【我的学员】 |
| `/monitor/ops` / `/admin/ops` | `monitor` / `admin` | `catalog` | `true` | `'operations'` | Tab 3【教务中心】（顶部金刚位 + 待办流） |
| `/parent/me` / `/monitor/me` / `/teacher/me` | 对应角色 | `profile` | `true` | - | Tab 4 纯私域个人中心（兼容保留 `/profile` 重定向） |
| `/admin/settings` | `admin` | `profile` | `true` | `'governance'` | Tab 4【管理与设置】（主数据治理 + 字典 + 底部个人安全） |
| `/monitor/ops/teachers/:teacherId/calendar`<br>`/monitor/ops/daily-dispatch` / `/admin/ops/daily-dispatch`<br>`/monitor/ops/classes` / `/monitor/ops/teachers`<br>`/monitor/ops/orders` / `/monitor/ops/refunds`<br>`/monitor/ops/attendance/records`<br>`/finance/transfers` / `/finance/transfers/rollback`<br>`/finance/settlements/weekly` | `monitor` / `admin` | `catalog` | **`true`** | `'operations'` | **穿透底栏锁定 Tab 3**：顶部显示 `< 返回`，底部导航常驻并高亮 Tab 3，注入运营态上下文（禁显示价位改写与人事划拨） |
| `/admin/teachers` / `/admin/monitors`<br>`/admin/trial-students` / `/admin/classes`<br>`/admin/price-tiers` / `/admin/admins`<br>`/account/change-password` / `/account/change-email`<br>`/account/security` | 对应角色 | `profile` | **`true`** | `'governance'` | **穿透底栏锁定 Tab 4**：顶部显示 `< 返回`（`/account/*` 动态回退至 `/${primaryRole === 'admin' ? 'admin/settings' : `${primaryRole}/me`}`），底部导航常驻并高亮 Tab 4，管理员页注入治理态上下文 |
| `/notifications`<br>`/parent/assets`<br>`/monitor/schedule/availability`<br>`/orders/:orderId` / `/refunds/:refundId`<br>`/students/:studentId` / `/finance/settlements/:id`<br>`/legal/:docType` | 全角色 / 对应角色 | `none` | **`false`** | - | **全屏二级页**：隐藏底部导航，顶部显示 `< 返回` 与页面真实标题 |

#### 2. `BottomTabBar.vue` 与 `WorkspaceHeader.vue` 修正规则
- **`BottomTabBar.vue` 显示判定**：改为 `v-if="authStore.isLoggedIn && !route.meta.public && route.meta.lockBottomNav !== false && route.meta.activeTab !== 'none'"`；激活态严格匹配 `route.meta.activeTab`（不再用脆弱的 `path.startsWith` 猜测）；
- **学员列表卡片课表来源锁定**：`/calendar` 携带 `from=students` 时，`CalendarView.vue` 注入 `pageHeaderStore` override `activeTab: 'workbench'`、`showBack`、标题 `[规范英文名] 的课表`，返回 `/monitor/students` 或 `/admin/students`；家长入口走 `/parent/schedule`，由路由 `activeTab: 'schedule'` 高亮 Tab 2。
- **`WorkspaceHeader.vue` 标题与铃铛修复**：
  - 首页（4 个 `/*/home`）显示角色工作台标题，其余子页面通过 `route.meta.titleKey` 动态切换为真实业务标题（如 `自家课表`、`购课与账单`、`消息中心`）；
  - `@bell-click` 立即执行 `router.push('/notifications')`；
  - 铃铛角标实时绑定 `badgeStore.totalUnread`（`1~99`、`>99` 显 `99+`、`0` 隐藏）。
- **无孩兼职空态保位**：当 `primaryRole` 为 `monitor` 或 `admin` 且 `profileStore.profileCount === 0` 时，底部 Tab 2 仍保持渲染「自家课表」，Tab 2 页面与首页【自家信息流】区展示中性空态卡「暂无自家孩子信息（无信息）」并附按钮直达 Tab 4 添加孩子档案。

#### 3. 首页视觉与文案防线（100% Tailwind CSS）
- **家长【自家信息流】卡片规范**：严格使用 `DreamCard`（`h-[120px] rounded-2xl shadow-none`），卡片间距 `space-y-3`（12px），浅红紧急卡（通知卡）附加 `border-l-4 border-l-rose-500` 且外框等宽；所有文字不低于 `text-[12px]`；右侧动作采用低饱和紧凑胶囊按钮；
- **去研发黑话校验 (`AC-M0-20`)**：所有 `vue-i18n`（`zh-CN` / `en-US`）词条严禁出现 `M0`~`M5`、`SSE`、`task-relay`、`JSON`、`Token`、`TTL` 等词；所有通知标签仅引用 `GLOSSARY §4.1` 受控中文/英文业务标签（绝不出现“一级/二级/三级”或 `Level 1/2/3`）。

---

## 5. 风险评估与规避措施 (Risks & Mitigation)

| 风险描述 | 影响级别 | 发生概率 | 规避与缓解手段 |
|---|---|---|---|
| **Tab 3 与 Tab 4 复用 M1B/M1C 组件时越权修改价位或划拨班长** | 高 | 中 | 前端通过 `route.meta.opsMode` 显式区分 `operations` vs `governance` 裁切 UI 按钮；**后端写接口物理拆分为独立治理端点并强制检验 `admin`/`permanentMasterAdmin` 权限**，绝不依赖前端隐藏 |
| **兼职管理员因兼任班长导致 Tab 3 误亮「周转审核」红点或混乱待办** | 高 | 中 | `HomeBadgeService` 与 `AdminOpsTodos` 严格按 `isPermanentPrimary` 判定审单红点，且普通管理员与三合一管理员分别按指定口径筛选 |
| **首页【自家信息流】卡片超出 `120px` 高度导致 390×812 首屏无法完整展示 4 张** | 中 | 高 | 服务端聚合 DTO 对 `Process Note` 摘要截断至 `≤40` 字符且移除换行，前端卡片样式锁定 `h-[120px] overflow-hidden` 与单行 `truncate` |
| **班长跨组点击 `<3h` 紧急待办发生并发抢单重复派代课** | 高 | 低 | 下游 M3B/M3A 在 `SELECT ... FOR UPDATE` 事务内原子抢占核销，已被他人处理直接返回 `409 TODO_ALREADY_HANDLED`；同时 `ops-todos` 采用单源谓词 + `(tierRank, sortTs, itemId)` 优先元组 Keyset 游标彻底消除 `offset` 漂移 |
| **未购课家长通过拼凑路径直接读取老师私有 ClassIn 二维码** | 高 | 低 | ClassIn 二维码统一存入 `private/dream/teachers/qr/`；`POST /files/read-url` 校验账号级 `accountHasPaidOrder`（全平台 `>= 1` 笔已付款购课单），否则返回 `403 CLASSIN_QR_REQUIRES_PAID_ORDER` |

---

## 6. 实施与交付计划 (Implementation Plan)

| 阶段 | 目标包 | 交付成果与内容简述 | 预计工时 |
|---|---|---|---|
| **Phase 1: Core BFF 聚合层与 Ports** | `dream-core` | 新增 `src/modules/workspace/`（`workspace.types.ts`、`WorkspaceHomeService` 及 `ParentHomeFeedPort` / `TeacherDashboardPort` / `OpsCapsulePort` / `OpsTodoAggregatePort` 接口，含 4 级主课件优选与连课合并算法）+ DI 单元测试（覆盖 `<3h` `2h59m59s` vs `3h00m00s` 边界、`他组搜索禁匹配手机号`、`核销谓词变化即移出` 与 `4 级课件优选`） | 2 天 |
| **Phase 2: Backend 镜像路由与控制器** | `dream-backend` | 新增 `WorkspaceController` 与对应 `me`/`parent`/`teacher`/`monitor`/`admin` BFF 路由（含未建表模块的空态桩适配器注册），对接 `files/read-url` 老师 QR 鉴权守卫 + 集成测试 | 1.5 天 |
| **Phase 3: Frontend 外壳与四角色首页** | `dream-frontend` | 重构 `router/index.ts`、`router/guard.ts`、`WorkspaceHeader.vue`、`BottomTabBar.vue`（修复 `lockBottomNav` 与 `opsMode`）；开发四角色首页 Views（5 卡自家信息流、老师 6+6、班长/管理员微胶囊与多行金刚位）；新增学员卡片 `[ 📅 查看课表 ]` 入口与 `/calendar?studentProfileId&from=students` 来源 Tab 锁定 | 3.5 天 |
| **Phase 4: Tab 3 待办聚合、账单与合规页** | `dream-frontend` | 开发 `MonitorOpsView` / `AdminOpsView`（`<3h` 驰援卡片与 4 段排序）、`ParentAssetsAndBillsView`、ClassIn QR 灯箱与 `LegalPolicyView` + 全端 `vue-i18n` 词条去技术词审计 | 2.5 天 |

---

## 7. 生产防线：安全、监控与回滚预案 (Production Readiness)

### 7.1 安全与合规设计（对齐 `TDD_STANDARDS.md §3`）
1. **IDOR 物理隔离**：`/parent/home-feed` 与 `/parent/assets-and-bills` 强制核验 `studentProfileId` 归属于 JWT `request.user.id`；`/monitor/ops-todos` 中他组任务严格以 `(lessonStartAtMs - serverNowMs) < 3 * 3600_000`（`UTC+8`）裁定，且仅暴露最小白名单字段（`todoId`, `tsId`, `todoType`, `studentNickname`, `teacherDisplayName`, `lessonDate`, `startTime`, `endTime`, `ownerMonitorName`, `rescueAllowed`），严禁泄露他组 `>= 3h` 待办、金额、退款明细或联系方式；**`/calendar/student-week` 对 `MONITOR` 强制 `trial_owner_monitor_id` / `hasMonitorDynamicAccess`，禁止仅凭学员 ID 跨关系读取，`ADMIN` 全域、`PARENT` 仅本人 `ACTIVE`**。
2. **敏感信息双端脱敏与搜索隔离**：老师首页卡片 DTO 物理不包含学生中文小名 `realName`；家长首页 `[G]` 小班课程卡物理不包含同班人数与同学名单；`/monitor/ops-todos` 仅限按**本组/已授权学员**支持联系方式搜索，对**他组 `<3h` 待办严禁按手机号/联系方式反查命中**，且所有待办卡片正文物理不返回非授权手机号。
3. **私有文件权限隔离**：老师 ClassIn 二维码与班长联系微信二维码统一走私有前缀 + `POST /api/dream/v1/files/read-url` 鉴权签发 `60–300s` 短时效 `readUrl`。
4. **PWA 缓存分级**：所有 BFF 首页接口与 `/ops-todos` 严格走 **L4 `NetworkOnly`**（仅在 `l3Cache` 保留非敏感 UI 展示记忆与模式 D 流水）；清理缓存保留 L2 登录态。

### 7.2 监控、告警与可观测性
- **核心指标**：
  - `GET /parent/home-feed`、`GET /teacher/home-dashboard`、`GET /monitor/ops-todos` P99 延迟 `> 400ms` 告警；
  - `403 CLASSIN_QR_REQUIRES_PAID_ORDER` / `403 FORBIDDEN_ROLE` 越权探测告警，以及单家长账号短时高频调 `/files/read-url`（`teacher_classin_qr`）拉取多位非授教老师二维码的风控告警；
  - 全链路 `x-trace-id` 注入结构化 `stdout` JSON 日志。

### 7.3 回滚与应急预案
- **触发红线**：根路由分流死循环、四工作台任一首页白屏或 P99 超 `2s`。
- **回滚步骤**：
  1. 因 M0 不涉及任何数据库 DDL 变更（Zero Schema Impact），回滚 `dream-frontend` 与 `dream-backend` 容器镜像即可毫秒级无损恢复；
  2. 若单个下游聚合 Port 慢查询拖垮首页，可在 `WorkspaceHomeService` 通过熔断降级开关临时降级该卡片为空态兜底，不影响其他卡片与导航。

---

## 8. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 本地规范领域 | 审计红线与标准（`TDD_STANDARDS.md` & `CODING_STANDARDS.md`） | 本方案对位情况 | 判定 |
|---|---|---|---|
| **分层架构与零循环依赖** | C-S-M 三层，SQL 仅写于 Mapper，禁止循环依赖 | `WorkspaceHomeService` 零 SQL，仅通过只读 Port（DIP）聚合下游 Mapper | **通过** |
| **零实体 SSOT 边界** | M0 不新建、不持久化可写业务实体表 | 无新 DDL，偏好复用 `user_preferences`，轮次复用 `system_configs` | **通过** |
| **角色物理隔离与双轨路由** | 四工作台物理隔离，镜像路由 + 通用共享路由并存 | 全面对齐 `PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md`，并修复 `lockBottomNav` 与 `opsMode` | **通过** |
| **服务端与端侧缓存选型** | 轮次读整点分钟缓存；首页 BFF 与待办走 L4 `NetworkOnly` | 轮次由 `CycleAnchorCalculator` 读分钟缓存；BFF 禁离线写入与脏缓存 | **通过** |
| **红点与实时推送协同** | 不自建 SSE/轮询，复用 `m0_m4_realtime_badges_and_sse.md` | 顶栏铃铛、`parentUrgentCard`、金刚位红点 100% 绑定 `badgeStore` | **通过** |
| **ClassIn 与媒体安全** | 敏感二维码禁走公开域名，需已购课门禁 + 短效预签名 | 通过 `/files/read-url` 校验购课状态后签发短效 `GetObject` URL | **通过** |
| **UI 样式与去技术词** | 100% Tailwind CSS、零 `<style>`、零研发代号与数字等级 | 全部基于 `Dream*` 哑组件 + Tailwind，`vue-i18n` 严控零工程黑话 | **通过** |
| **学员卡片课表穿透与来源 Tab** | `AC-1A-29`：`/calendar?studentProfileId&from=students` 锁定 Tab 3，家长 `/parent/schedule` 锁定 Tab 2，MONITOR `student-week` 动态关联校验 | `CalendarView.vue` pageHeader override + M3A `getStudentWeekGrid` 守卫 | **通过** |
| **待指派代课连续段聚合与就地抽屉（2026-12-30）** | 零新 DDL、L4 `NetworkOnly`、`<3h` 跨组白名单隔离、胶囊计数与合卡一致 | `OpsTodoAggregateAdapter` 内存同生/同班连续段归并 + 保持 Keyset 稳定；他组 `<3h` 逐节过窗不越界；【教务中心】就地 `DreamBottomSheet` 闭环不强制跳周课表 | **通过** |

---

## 9. 待定事项与假设清单 (Open Questions & Assumptions)

1. **「外壳先行、契约后验」与下游适配策略（已拍板 · 方案 A）**：在 `M1B` / `M1C` / `M1E` / `M2A` / `M3A` / `M3B` / `M5A` / `M5B` 表尚未全部落盘前，`WorkspaceHomeService` 依赖的 4 个只读 Port 默认注入安全空态实现（返回 `null` / `[]` / `0`）。先以当前**「草案契约」**按 `Phase 1–3` 落地 App Shell、路由与安全空态 BFF 骨架，待 `M1–M3` 真实表（尤其 `timeslots` / `student_courseware` / `course_orders`）落地并逐字段回验上述「BFF×下游字段核对表」及 `P99 <= 400ms` 性能实测后再正式封板（若某聚合查询达不到性能红线再评估轻量物化视图）。
2. **协议正文托管来源**：【关于我们】【用户服务协议】【隐私保护政策】V1 版本若暂未接入外部 CMS，可在 `dream-frontend` 内置静态双语合规 Markdown/组件配合后端版本号配置下发，确保登录页、个人中心与购课页一致展示。
3. **班长/管理员个人微信二维码字段归口**：班长/管理员在 Tab 4 个人中心维护【我的微信二维码】时，底层持久化字段 `wechat_qr_key` 统一归口于下一篇 `m1b_teacher_and_monitor.md` 的 `dream.monitor_profiles` DDL 中落盘。
4. **ClassIn 二维码门禁粒度（已拍板 · 方案 A）**：维持现行 `PRD §6.2.9` 约定的 **`accountHasPaidOrder`** 账号级 `>= 1` 笔已付款门禁口径，并在 `/files/read-url`（`resourceType === 'teacher_classin_qr'`）叠加单家长账号短时高频拉取多位非授教老师二维码的风控告警与审计追踪。
