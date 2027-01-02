/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M2A-T2：管理员/班长购课单列表月份时间筛选与 20 条分页加载

| 元数据项 | 说明 / 内容 |
|---|---|
| **模块 / 事项代号** | `M2A-T2`（`m2a_orders_month_filter_and_pagination`） |
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / PRD** | [m2a_course_orders.md](../prd/m2a_course_orders.md)（`US-2A-17`、`AC-2A-28b`、§7、§8.2、§9.1） / [TODO.md](../TODO.md) (`M2A-T2`) |
| **关联 TDD** | [m2_orders_and_deductions.md](./m2_orders_and_deductions.md) |
| **数据库迁移** | `db-schema/migration_v028_course_orders_created_at_index.sql`（1 条纯增量 `CONCURRENTLY` 索引，零表结构改动） |
| **文档状态** | V2 修订稿（已完成 Strategy Red-Team 审校，可封板进入 SDD 实施） |
| **适用工程规范** | [AGENTS.md](../../AGENTS.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2027-01-02 |

---

## 1. 背景与上下文 (Context)

管理员与班长工作台的「购课单列表」是 M2A 模块的核心日常操作界面，承载新单录入、自动续费/人工预排待确认核收、历史购课单核对与课次清退入口。随着学期推进，全校及各班长名下的历史购课单持续累计，当前前端固定以 `limit=100, offset=0` 一次性全量拉取并在客户端做来源过滤、关键词搜索与排序的方案已暴露出明显瓶颈：
- 单据超过 100 条后，早期记录无法在列表中加载；
- 无月份时间收窄能力，首屏一次性渲染多达 100 张卡片，浏览冗长；
- `source`（来源筛选）、`keyword`（学员规范英文名/小班名/单号搜索）与优先级排序均停留在客户端内存，无法与真正的服务端分页协同；
- 列表首行「待确认收款 X 单」目前由已拉取数组在前端统计，引入月份筛选与 20 条分页后若不下沉至服务端独立统计，将出现跨月漏计或截断失真。

本 TDD 基于已定稿的 [m2a_course_orders.md](../prd/m2a_course_orders.md) `AC-2A-28b` 与 §9.1，设计向后兼容的后端分页/筛选/跨页排序接口、数据库索引补齐与前端交互改造方案。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 当前架构缺陷
1. **伪分页与硬截断**：`GET /api/dream/v1/orders` 仅返回 `{ items, limit, offset }`，缺少 `total`、`hasMore` 及全时间 `pendingCount`，前端被迫一次性拉 100 条。
2. **过滤与排序分裂**：后端 `CourseOrderMapper` 仅支持 `status` / `orderKind` / `studentProfileId` / `hasRefundableUnscheduled`，且仅按 `created_at DESC, id DESC` 排序；而 `source` 筛选、`keyword` 搜索与「待付款确认置顶（急核/临期优先）→ 已付款 → 已作废」排序均在前端内存完成。一旦切为每页 `20` 条服务端分页，客户端过滤会导致“每页不足 20 条、搜不到第 21 条之后的单据、跨页顺序跳变”。
3. **Controller 直接调用 Mapper（历史技术债）**：`OrdersController.listOrders` 当前直接编排 `CourseOrderMapper` 与 `MonitorProfileMapper`，违背 [CODING_STANDARDS.md §2.4](../CODING_STANDARDS.md)「只读聚合查询须下沉至 `dream-core` 的 Domain Service 或 `*QueryService`」规范，本次正好借增量迭代将其收敛下沉。
4. **缺少 `created_at` 前导索引**：`dream.course_orders` 现有索引以 `(status, created_at DESC, id DESC)` 或 `(holder_account_id, status, created_at DESC)` 为前导，管理员在 `status = ALL` 下按月份过滤 `created_at` 范围时缺乏匹配索引。

### 2.2 为什么必须现在解决？
- 购课单是系统增长最快的单据之一，越早完成服务端分页与月份收窄，越能避免 100 条硬上限导致的线上“查不到单”问题。

---

## 3. 范围边界 (Scope)

### ✅ 本期范围 (In Scope)
1. **后端接口向后兼容扩展 (`GET /api/dream/v1/orders`)**：
   - 新增可选查询参数：`month`（`YYYY-MM`，UTC+8 自然月）、`source`（来源枚举）、`keyword`（单号 / 学员规范英文名 / 小班名模糊匹配）、`includePendingCount`（布尔，控制是否返回全时间 `pendingCount`）；
   - 新增响应字段：`total`、`hasMore`，以及管理端/班长端按需返回的 `pendingCount`（当前角色权限范围内全时间 `PENDING_CONFIRM` 总单数）；
   - 将跨页业务排序下沉至 SQL（与现有前端排序规则 100% 等价，并以 `created_at DESC, id DESC` 确定性收尾）。
2. **分层重构下沉 (`CourseOrderQueryService`)**：
   - 在 `dream-core/src/modules/orders/` 新增只读 `CourseOrderQueryService`，统一承接 `PARENT` / `MONITOR` / `ADMIN` 三角色权限裁剪、UTC+8 月份边界换算与并发分页/计数编排，`OrdersController.listOrders` 仅做参数与响应透传。
3. **数据库增量索引 (`migration_v028_course_orders_created_at_index.sql`)**：
   - 仅新增 1 条 `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_course_orders_created_at ON dream.course_orders (created_at DESC, id DESC)`。
4. **管理员与班长前端改造 (`OrdersView.vue`)**：
   - 顶部新增月份筛选栏：常显「本月」「上月」胶囊（`DreamFilterPills` 开启 `wrap`）+「更多月份」入口唤起 `DreamDrawerSelect`（倒序近 12 个自然月 + 底部「全部时间」），默认选中「本月」；
   - 切至「待确认」或开启「仅看含可退待排」（含 URL 参数直达）时自动不限月份并展示清晰提示，退出后恢复原选月份；
   - 首屏与每次筛选/搜索变更重置拉取 `limit=20, offset=0`（搜索框防抖 `300ms`），底部提供「加载更多（已显示 X / 共 Y 单）」与终态「已显示全部（共 Y 单）」，追加失败保留已展示列表并支持底部重试；
   - 中英双语 `i18n` 文案补齐，且通过 `npm run audit:ui --workspace=@topeetop/dream-frontend`。

### ❌ 本期明确不做 (Out of Scope)
- **家长端「我的购课单」不接入月份筛选与 20 条分页**（保持按孩子筛选的既有行为与调用兼容）；
- **不支持自定义任意起止日期区间筛选**（仅支持本月、上月、近 12 个自然月及全部时间）；
- **不改变既有单据详情页、新建/修改/确认收款/作废/划转业务流程**；
- **不引入 Keyset 游标分页**：单据列表具备“动态急核置顶优先级”多维排序，标准 `limit/offset` 配合月份收窄（单月几十至数百条）在简单性（KISS）与正确性上显著优于复杂多列游标，且与既有接口参数无缝兼容。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 总体分层与数据流 (C-S-M)

```mermaid
flowchart LR
    UI["OrdersView.vue\n(Admin/Monitor 月份栏 + 20条分页)"] -->|"GET /api/dream/v1/orders\n?month&status&source&keyword&limit=20&offset"| Route["orders.routes.ts\n(Zod ListOrdersQuerySchema)"]
    Route --> Ctrl["OrdersController.listOrders\n(解析 ActorContext)"]
    Ctrl --> QrySvc["CourseOrderQueryService\n(dream-core 只读查询服务)"]
    QrySvc -->|"角色权限隔离 + UTC+8 月份换算"| Mapper["CourseOrderMapper\n(分页列表 + 总数 + 全时间待确认数)"]
    Mapper --> DB[("PostgreSQL\ndream.course_orders")]
```

**前后端交互时序（月份筛选 + 防漏联动 + 分页追加）**：

```mermaid
sequenceDiagram
    participant U as 管理员 / 班长
    participant V as OrdersView.vue
    participant API as GET /api/dream/v1/orders
    participant DB as PostgreSQL

    U->>V: 进入购课单页（默认 本月 + 全部状态）
    V->>API: month=2027-01&limit=20&offset=0&includePendingCount=true
    API->>DB: 并发执行：分页SQL(20条) + 当前条件COUNT + 全时间PENDING COUNT
    DB-->>API: items(20), total(48), pendingCount(5)
    API-->>V: { items, total: 48, hasMore: true, pendingCount: 5, limit: 20, offset: 0 }
    V-->>U: 首行显示「待确认收款 5 单」；底部显示「加载更多（已显示 20 / 共 48 单）」

    U->>V: 点击「加载更多」
    V->>API: month=2027-01&limit=20&offset=20
    API-->>V: items(20), total: 48, hasMore: true
    V-->>U: 追加渲染（去重合并），底部更新为「已显示 40 / 共 48 单」

    U->>V: 切换至「待确认」页签
    V->>API: status=PENDING_CONFIRM&limit=20&offset=0&includePendingCount=true（自动省略 month）
    API-->>V: 返回全时间待确认单据（跨月不遗漏）
```

---

### 4.2 API 契约设计（100% 向后兼容）

- **端点**：`GET /api/dream/v1/orders`
- **鉴权守卫**：`authenticateAndResolveProfile` + `requireRole(['admin', 'monitor', 'parent'])`（不变）

#### 请求查询参数 (`ListOrdersQuerySchema`)

| 参数 | 类型 / 校验 | 必填 | 说明 |
|---|---|---|---|
| `status` | `'PENDING_CONFIRM' \| 'PAID' \| 'CANCELLED'` | 否 | 原有参数 |
| `orderKind` | `'ONE_ON_ONE' \| 'GROUP'` | 否 | 原有参数 |
| `source` | `'MANUAL' \| 'AUTO_RENEWAL' \| 'QUICK_BOOKING' \| 'PRE_SCHEDULED'` | 否 | **新增**：单据来源服务端精确过滤 |
| `month` | `string`（正则 `/^\d{4}-(0[1-9]\|1[0-2])$/`） | 否 | **新增**：机构 `UTC+8` 自然月；省略表示「全部时间」 |
| `keyword` | `string`（trim 后最长 `64` 字符） | 否 | **新增**：匹配订单 `id`、学员规范英文名（`student_profiles.nickname` / `english_name`）、小班名与简称（`classes.name` / `short_name`），**严格排除中文小名（`real_name`）** |
| `studentProfileId` | `12` 位短 ID | 否 | 原有参数 |
| `holderAccountId` | `12` 位短 ID | 否 | 原有参数（仅 `ADMIN` 生效，防越权） |
| `hasRefundableUnscheduled` | `boolean` | 否 | 原有参数 |
| `includePendingCount` | `boolean`（默认 `false`） | 否 | **新增**：为 `true` 且角色为 `ADMIN`/`MONITOR` 时额外返回全时间 `pendingCount`（分页追加 `offset > 0` 时前端传 `false` 省去重复计数） |
| `limit` | `int` (`1..200`，默认 `50`，前端管理/班长列表传 `20`) | 否 | 原有参数 |
| `offset` | `int` (`>= 0`，默认 `0`) | 否 | 原有参数 |

#### 响应结构 (`200 OK`)

```json
{
  "data": {
    "items": [ { "...CourseOrderDto..." } ],
    "limit": 20,
    "offset": 0,
    "total": 48,
    "hasMore": true,
    "pendingCount": 5
  }
}
```
- `total`：当前生效过滤条件下的总匹配单据数；
- `hasMore`：`offset + items.length < total`；
- `pendingCount`：仅当 `includePendingCount=true` 且调用方为 `ADMIN`/`MONITOR` 时返回（当前操作人权限可见范围内的**全时间** `status = 'PENDING_CONFIRM'` 总单数，不受 `month` / `status` / `source` / `keyword` 影响）；其余场景可省略或为 `undefined`。

---

### 4.3 核心业务逻辑与 SQL 设计

#### 1. UTC+8 自然月时间边界换算（`CourseOrderQueryService`）
- 给定 `month = "YYYY-MM"`，解析为半开区间 `[createdFrom, createdTo)`（UTC `Date`）：
  - `createdFrom = Date.UTC(year, monthIndex, 1, -8, 0, 0, 0)`（即 `YYYY-MM-01 00:00:00+08:00`）
  - `createdTo = Date.UTC(year, monthIndex + 1, 1, -8, 0, 0, 0)`（即次月 `01 00:00:00+08:00`）
- SQL 使用 `o.created_at >= $from AND o.created_at < $to`，确保索引可走范围扫描且月末跨零点无边界遗漏或重复。

#### 2. 跨页确定性排序规则（下沉至 `CourseOrderMapper`）
为与现有单据列表优先级 100% 一致且跨页无跳变，在 `CourseOrderMapper` 的列表查询中统一使用如下 `ORDER BY` 表达式：
1. **状态优先级**：`PENDING_CONFIRM` (`0`) → `PAID` (`1`) → `CANCELLED` (`2`)；
2. **急核/临期优先级**（仅 `PENDING_CONFIRM`）：
   - `source = 'PRE_SCHEDULED'` 且 `has_proof = TRUE AND overdue_cancel_at IS NOT NULL AND overdue_cancel_at <= NOW()` → `0`；
   - `source <> 'PRE_SCHEDULED'` 且 `(overdue_cancel_at IS NOT NULL OR hold_skip_reason IS NOT NULL OR negotiation_status = 'PENDING_MONITOR')` → `0`；
   - 其余 → `1`；
3. **预排置顶优先级**：`status = 'PENDING_CONFIRM' AND source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')` → `0`，其余 → `1`；
4. **稳定时间与主键兜底**：`o.created_at DESC, o.id DESC`。

#### 3. 关键词安全检索（防隐私泄露与 SQL 注入）
- 当 `keyword` 非空时，先转义 `%` / `_` / `\` 通配符并包裹 `%escaped%` 以参数化 `ILIKE` 绑定；
- 联查既有 `LEFT JOIN dream.student_profiles orig_sp ON orig_sp.id = o.student_profile_id` 与新增 `LEFT JOIN dream.classes grp_cls ON grp_cls.id = o.class_id`，仅匹配：
  - `o.id ILIKE $kw`
  - `OR orig_sp.nickname ILIKE $kw`
  - `OR orig_sp.english_name ILIKE $kw`
  - `OR grp_cls.name ILIKE $kw`
  - `OR grp_cls.short_name ILIKE $kw`
- **严禁匹配 `orig_sp.real_name`（中文小名）或家长联系方式**，严守 `AC-2A-28a` 与 `M1A` 脱敏边界。

#### 4. 高效分页计数与全时间待确认计数（严禁 `COUNT(*) OVER()` 放大相关子查询）
- **复用条件构造器**：在 `CourseOrderMapper` 内部抽出共享 `WHERE` 构造辅助函数，**明令禁止使用 `COUNT(*) OVER()`**（避免 PostgreSQL 在 `LIMIT 20` 之前对全部匹配行重复计算 `has_deduction` 与 `refundable_unscheduled_count` 两个相关子查询），强制拆分为两段轻量查询并发执行：
  - **分页查询 (`pageSql`)**：先在子查询/CTE 中完成 `WHERE + 4 级 ORDER BY + LIMIT $limit OFFSET $offset` 精准锁定当前页（最多 20 行）订单，再在外层**仅对这最多 20 行**计算 `has_deduction` 与 `refundable_unscheduled_count`；
  - **当前条件总数 (`countSql`)**：纯 `SELECT COUNT(*)::int`（零相关子查询、零 `ORDER BY`；仅在 `keyword` 非空时才关联 `dream.classes`，仅在 `hasRefundableUnscheduled` 或 `keyword` 非空时关联 `dream.student_profiles`）；
  - **全时间待确认计数 (`pendingCountSql`)**：仅在 `includePendingCount === true` 时触发，固定条件 `status = 'PENDING_CONFIRM'`，复用角色可见范围条件，零 `month`/`source`/`keyword` 约束。
- **零破坏既有调用方**：保留 `CourseOrderMapper.listByFilter` 与 `listByHolderOrTeacherMonitor` 原有签名与返回 `CourseOrderRecord[]` 不变（供 `TeacherService`、`OpsTodoAggregateAdapter`、`fileAccessGuard.adapter` 等继续无缝使用），新增 `listPageByFilter` / `listPageByHolderOrTeacherMonitor` 供 `CourseOrderQueryService` 调用。

---

### 4.4 数据库增量索引 (`migration_v028_course_orders_created_at_index.sql`)

- 仅包含 1 条非事务 `CONCURRENTLY` 索引（零锁表、幂等可重入）：
  - `CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_course_orders_created_at ON dream.course_orders (created_at DESC, id DESC);`
- **作用**：加速管理员在 `status = ALL` 下的月份范围检索与倒序扫描（班长侧已有 `idx_course_orders_holder`，状态筛选已有 `idx_course_orders_list` 与 `idx_course_orders_pending`）。
- **落库校验**：通过 `pg_index.indisvalid = true` 确认索引有效。

---

### 4.5 前端交互与状态机设计 (`OrdersView.vue`)

1. **状态字段**（仅 `isStaff` 生效，家长端保持原有逻辑）：
   - `selectedMonth`：默认当前 `UTC+8` 月份字符串（如 `'2027-01'`），可选 `'ALL'` 表示全部时间；
   - `monthDrawerVisible`：控制 `DreamDrawerSelect` 抽屉（选项为近 12 个 `UTC+8` 自然月倒序 + 底部 `{ value: 'ALL', label: '全部时间' }`）；
   - `isMonthBypassed`（computed）：`statusFilter === 'PENDING_CONFIRM' || hasRefundableUnscheduled === true || Boolean(studentProfileIdFilter)`；当为 `true` 时请求自动省略 `month`，月份栏置灰/附带轻量提示「当前自动展示全部时间，不遗漏跨月单据」，退出后自动恢复 `selectedMonth`；
   - **跨月搜索兜底入口**：当 `!isMonthBypassed && selectedMonth !== 'ALL' && searchKeyword.trim().length > 0` 时，在列表上方/空态提供一键 **`[ 在全部时间中搜索 ]`** 按钮（点击将 `selectedMonth` 切换为 `'ALL'` 并立即重查），避免用户误判跨月单号或老学员不存在；
   - **关闭管理/班长端客户端二次过滤与重排**：当 `isStaff === true` 时，`displayedOrders` 直接输出服务端返回的有序 `orders.value`（不再经过前端 `filteredOrders` 的二次 `.filter()` / `.sort()`，彻底杜绝因浏览器与 DB `NOW()` 时钟微差导致的翻页卡片跳回上一页）；原 `filteredOrders` 客户端筛选排序逻辑仅保留给家长端分支；
   - `offset`、`total`、`hasMore`、`loadingMore`、`loadMoreError`、`serverPendingCount`（优先使用后端返回的 `pendingCount` 驱动首行「待确认收款 X 单」）；
   - `requestSeq` 单调请求序号：防止快速连续切换月份/搜索词时慢响应覆盖新筛选结果。
2. **组件复用与响应式规范**：
   - 月份快捷胶囊「本月」「上月」复用 `DreamFilterPills`（开启 `wrap` 防 390px 窄屏裁切）+ 右侧紧凑「更多月份」触发按钮（选中历史月或「全部时间」时高亮并直接显示选中项，如 `2026-10` / `全部时间`）接入 `DreamDrawerSelect`；
   - 列表底部：
     - `hasMore === true`：主/次按钮「加载更多」+ 灰字 `已显示 X / 共 Y 单`；加载中显示加载态禁连点；追加失败时保留已展示卡片并在底部展示红色错误提示与「重试」按钮；
     - `hasMore === false && orders.length > 0`：静态灰字 `已显示全部（共 Y 单）`；
   - **去重合并**：追加第 2 页及以后时按 `order.id` 去重合并，防止翻页间隙新插入单据导致页面出现重复卡片；
   - **搜索防抖**：关键词输入防抖 `300ms` 后重置 `offset = 0` 重新请求；新建/确认收款/改单/作废成功后重置从 `offset = 0`（并带 `includePendingCount=true`）刷新当前筛选列表。

---

## 5. 替代方案对比 (Alternatives Considered)

| 方案 | 优点 | 缺点 | 结论 |
|---|---|---|---|
| **A. 服务端 `limit=20 / offset` + SQL 业务排序 + `total/hasMore/pendingCount`** | 跨页排序 100% 连续、搜索/来源全量覆盖、向后兼容既有 `limit/offset` 契约、实现简洁（KISS） | 极端情况下翻页间隙新增 1 条单据可能导致下一页首条与上一页末条重复（前端按 `id` 去重即可零感化解） | **✅ 采纳** |
| **B. 复杂多列 Keyset 游标分页** | 深分页绝对稳定 | 本列表包含 4 级动态业务表达式排序（含 `NOW()` 实时判断逾期急核），Keyset 游标构造与维护成本极高，且月份收窄后单月通常仅几十至几百条无深分页瓶颈 | ❌ 拒绝 |
| **C. 前端继续一次性拉 100 条本地分页** | 后端零改动 | 超过 100 条直接截断丢失历史单据，且违背 `M2A-T2` 需求初衷 | ❌ 拒绝 |

---

## 6. 风险评估与规避措施 (Risks & Mitigation)

| 风险项 | 影响 | 概率 | 规避措施 |
|---|---|---|---|
| **R1. 翻页间隙有新单写入导致下一页出现重复条目** | 低 | 中 | SQL 以 `created_at DESC, id DESC` 稳定排序，前端追加分页时按 `order.id` 去重合并 |
| **R2. 班长协同查询 (`listByHolderOrTeacherMonitor`) 加 `COUNT` 与 `LEFT JOIN classes` 后性能退化** | 中 | 低 | `classes` 仅按主键 `o.class_id` 关联（PK 定位，不放大行数）；仅在 `includePendingCount=true`（首屏/筛选切换/操作刷新）时查 `pendingCount`，点击「加载更多」时跳过 `pendingCount` 查询 |
| **R3. 快速切换月份或输入搜索词引发异步竞态覆盖** | 中 | 中 | 前端使用单调递增 `requestSeq`，丢弃早于最新序号的过期响应；搜索输入防抖 `300ms` |
| **R4. 家长端或 `CalendarView.vue` 等既有调用方被破坏** | 高 | 低 | 所有新增请求参数与响应字段均向后兼容；家长端视图不开启月份栏与 20 条改造；回归全量后端与前端测试 |
| **R5. 搜索词误命中中文小名或引入 `ILIKE` 通配符注入** | 高 | 低 | SQL 仅匹配 `o.id` / `orig_sp.nickname` / `grp_cls.name`（物理排除 `real_name`），并对 `%`/`_`/`\` 转义后参数化绑定 |

---

## 7. 生产防线：安全、测试、监控与回滚预案 (Production Readiness)

### 7.1 安全考量 (Security Considerations · 对齐 `TDD_STANDARDS.md §3`)
1. **IDOR 物理隔离**：`actor.accountId` 与角色严格来自验签 JWT + `IdentityContextService`；`PARENT` 强制锁定 `parentAccountId = actor.accountId` 且 `orderKind = 'ONE_ON_ONE'` 并经 `sanitizeOrderForParent` 脱敏；`MONITOR` 仅限持有人或所辖老师协同单据（不可伪造 `holderAccountId`）；仅 `ADMIN` 可传 `holderAccountId`。
2. **脱敏与搜索安全**：`keyword` 禁止匹配 `student_profiles.real_name`（中文小名）与联系方式；参数化防注入并限制最大长度 `64` 字符。
3. **前端合规**：弹窗/抽屉严格复用 `DreamDrawerSelect`、`DreamFilterPills`、`DreamButton`，100% Tailwind CSS，禁止视图内 `fixed inset-0`。

### 7.2 测试策略 (Testing Strategy)
- **`dream-core` 单元测试**：
  - `CourseOrderQueryService`：验证 `UTC+8` 月份边界换算（含跨年 `12月 -> 次年1月`、闰年 `2月`）、三角色权限裁剪、`hasMore` 边界、`includePendingCount` 开关；
  - `CourseOrderMapper`：验证 `month` / `source` / `keyword`（含通配符转义与排除 `real_name`）动态 `WHERE` 拼装及 4 级 `ORDER BY` 表达式。
- **`dream-backend` 路由测试**：
  - 验证 `GET /api/dream/v1/orders` 新参数校验（非法 `month` 返回 `400`）、`total` / `hasMore` / `pendingCount` 返回结构、以及向后兼容旧调用方式。
- **`dream-frontend` 构建与审计**：
  - `npm run build --workspace=@topeetop/dream-frontend` + `npm run audit:ui --workspace=@topeetop/dream-frontend` + 月份工具函数单测（UTC+8 近 12 个月生成、跨月防漏 bypass 逻辑）。

### 7.3 监控与回滚预案
- **观测**：复用既有 Fastify 请求日志监控 `GET /api/dream/v1/orders` 延迟与 `400/500` 比例。
- **回滚**：所有接口变更均为纯增量向后兼容，`migration_v028` 为单条无锁索引；异常时可直接回滚前后端版本，索引无需删除（或 `DROP INDEX CONCURRENTLY` 清理）。

---

## 8. 实施与交付计划 (Implementation Plan)

按 Dream 强制门禁，全部 `.sql` / `.ts` / `.vue` 改动经 `subagent-driven-development`（实施子代理 + 独立 Reviewer 复核）分阶段交付：

| 阶段 | 任务内容 | 涉及包 / 目录 | 验收门禁 | 预估工作量 |
|---|---|---|---|---|
| **Phase 1 · DB 增量索引** | 编写 `migration_v028_course_orders_created_at_index.sql` | `db-schema` | 幂等 `CONCURRENTLY`、零事务块 | 0.1d |
| **Phase 2 · Core 查询层与 Mapper** | 扩展 `ListOrdersQuerySchema`；在 `CourseOrderMapper` 新增分页/计数/跨页排序与 `source`/`month`/`keyword` 过滤；新增 `CourseOrderQueryService` 及单测 | `dream-core` | `npm test --workspace=@topeetop/dream-core` + `build` 全绿 | 0.5d |
| **Phase 3 · Backend 控制器收敛** | `OrdersController.listOrders` 改为委托 `CourseOrderQueryService` 透传响应，补齐后端路由测试 | `dream-backend` | `npm test --workspace=@topeetop/dream-backend` + `build` 全绿 | 0.25d |
| **Phase 4 · Frontend 月份筛选与分页** | 更新 `api/orders.ts`、`OrdersView.vue`（月份胶囊 + `DreamDrawerSelect` 近 12 月/全部时间 + 防漏联动 + 20 条分页 + 加载更多/重试）与中英 `i18n` | `dream-frontend` | `npm run build` + `npm run audit:ui --workspace=@topeetop/dream-frontend` 全绿 | 0.5d |
| **Phase 5 · Reviewer 复核与收尾** | 独立 Reviewer 复核、`npm run core:check` / `core:sync`、更新 `docs/TODO.md` 与 `npm run docs:check` | 全仓库 | Reviewer `APPROVED` + `docs:check` 通过 | 0.15d |

**总预估工期**：约 **1.5 人日**。

---

## 9. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 规范维度 | 强制要求（`AGENTS.md` / `TDD_STANDARDS.md` / `CODING_STANDARDS.md` / `DESIGN.md`） | 本 TDD 对齐情况 | 状态 |
|---|---|---|---|
| **C-S-M 分层与 Mapper 隔离** | Controller 严禁直接调用 `*Mapper`，SQL 仅可写在 `dream-core/src/db/*Mapper.ts`，支持 DI `DatabaseService` | 新增 `CourseOrderQueryService` 承接列表编排，消除 `OrdersController` 直调 Mapper；SQL 全收敛于 `CourseOrderMapper` 并带 `dream.` 前缀 | **通过** |
| **API 校验与向后兼容** | Fastify + Zod Fail-Fast 校验，不破坏既有调用方 | `ListOrdersQuerySchema` 严格校验 `month` 正则与 `keyword` 长度；新参数与返回字段均纯增量兼容 | **通过** |
| **安全与脱敏边界** | IDOR 物理隔离、搜索禁止命中中文小名 `real_name`、日志零 PII | 三角色严格按 JWT `accountId` 裁剪；`keyword` 仅查 `id`/`nickname`/`classes.name` 并转义通配符 | **通过** |
| **前端组件与样式红线** | 100% Tailwind CSS，复用 `DreamFilterPills` / `DreamDrawerSelect` / `DreamButton`，过 `audit:ui` | 月份栏复用 `DreamFilterPills(wrap)` + `DreamDrawerSelect`，零手写 CSS、零视图内 `fixed inset-0`，中英双语 i18n | **通过** |
| **DB 迁移门禁** | 明确迁移版本号、幂等性与落库校验 | 明确 `migration_v028_course_orders_created_at_index.sql`，非事务 `CONCURRENTLY` + `indisvalid` 校验 | **通过** |
