/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M0-T6：首页红点聚合接口 (`home-badges?scope=all`) 单往返只读聚合与索引优化方案

| 元数据项 | 说明 / 内容 |
|---|---|
| **模块 / 事项代号** | `M0-T6`（`m0_home_badges_query_optimization`） |
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / TODO** | [TODO.md](../TODO.md) (`M0-T6`) / [m0_workspace_and_home.md](../prd/m0_workspace_and_home.md) (`AC-M0-02` / `AC-M0-07` / `AC-M0-08d`) |
| **关联 TDD** | [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md)（准实时触达基线） / [m0_workspace_shell.md](./m0_workspace_shell.md) |
| **数据库迁移** | `db-schema/migration_v027_home_badges_partial_indexes.sql`（2 个纯增量 `CONCURRENTLY` 部分索引，零表结构改动） |
| **文档状态** | V2 修订稿（已完成 Strategy Red-Team 审校，待封板后进入 SDD 实施） |
| **适用工程规范** | [AGENTS.md](../../AGENTS.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2027-01-02 |

---

## 1. 背景与上下文 (Context)

`GET /api/dream/v1/me/home-badges` 是 Dream 全站工作台的统一红点与未读提醒聚合只读接口，负责为以下三类端内视觉指示提供单一事实源（SSOT）：

1. **顶栏 🔔 未读计数与首页代表通知卡**（`notificationBell` + `homeNotices`）：面向全角色按登录账号实时查询 `dream.notifications` 未读列表；
2. **管理员工作台 Tab 3 / 首页金刚位 `7px` 待办红点**（`opsBadges`）：聚合今日调度（`dailyDispatch`）、购课续费待确认（`courseOrders`）、异常回退（`abnormalRollback`），以及仅对唯一「永久主管理员」点亮的周转审核（`adminTransferAudit`）与周课酬发薪（`weeklySettlements`）；
3. **班长工作台 Tab 3 / 首页金刚位 `7px` 待办红点**（`opsBadges`）：聚合名下待指派代课与今日调度异常（`dailyDispatch`）、名下收款待核购课单（`courseOrders`）与名下待提交/待审核周转账单（`monitorTransferSubmit`）。

在 [m0_m4_realtime_badges_and_sse.md](./m0_m4_realtime_badges_and_sse.md) 架构下，前端每当收到 SSE `BADGE_SYNC` 信令、50–60 秒短连接重连自愈、App 切回前台或本端操作完成后，都会主动触发 `GET /api/dream/v1/me/home-badges?scope=all`。因此该接口是管理端与班长端最高频的读入口之一，其延迟、内存分配与数据库连接占用直接决定 256MB 云函数（Serverless）在高峰期的稳定性。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 线上根因诊断（6 类性能瓶颈）

2026-12-16 线上日志排查记录显示，在 256MB 云函数环境下，Admin 请求 `GET /api/dream/v1/me/home-badges?scope=all` 响应耗时已达 **`385ms–406ms`**。逐层剖析当前 `HomeBadgeService`、`OpsTodoAggregateAdapter`、对应表 Mapper 与数据库索引后，定位到以下 6 个直接根因：

| 编号 | 根因位置 | 现状问题 | 性能与资源影响 |
|---|---|---|---|
| **P1** | `attendance_anomalies` 重复全表扫描 | Admin 一次请求中，`hasPendingDispatchBadge` 与 `hasAbnormalRollbackBadge` **各自执行一次**全量 `list({ status: 'ACTIVE' })`（`SELECT * ORDER BY created_at DESC, id DESC`），且该表无 `status` 前导部分索引；随后前者还将全部历史活跃异常对应的 `timeslot_id` 拿去执行 `timeslotMapper.findByIds` 全量加载 | 随历史活跃异常累计呈 **$O(N)$ 线性恶化**；单次请求拉取大量完整行对象进入 256MB 堆内存，引发 GC 抖动 |
| **P2** | 财务/发薪布尔探针误用全量 `list()` | `hasPendingAdminTransferAuditBadge` 全量查 `transfer_orders` 再判 `length > 0`；`hasPendingSalaryPayoutBadge` 并发发起**两次**全量 `list()`（`DRAFT_REVIEW` 与 `READY_TO_PAY`），均带多列 `CASE` 排序；且两张表均无 `status` 前导部分索引；班长侧 `hasPendingMonitorTransferBadge` 更是拉取该班长**全部历史转账单**（含 `COMPLETED_DEPOSITED` / `VOIDED`）后在内存 `.some()` | 无 `LIMIT 1` / `EXISTS` 短路、无状态部分索引，历史单据越多越慢，且浪费数据库连接池并发槽位 |
| **P3** | 购课单探针复用重型列表查询 | `hasPendingCourseOrderBadge` 虽传入 `limit: 1`，但复用 `courseOrderMapper.listByFilter`，SQL 仍执行 `LEFT JOIN dream.student_profiles`、相关子查询 `EXISTS (SELECT 1 FROM dream.credit_deduction_order_slices ...)` 及 `ORDER BY created_at DESC, id DESC` | 为判断 1 位布尔值执行不必要的连表、子查询与排序 |
| **P4** | 班长路径隐藏 N+1 与重复查表 | 班长调用 `hasPendingDispatchBadge(monitorProfileId)` 时，在工单与异常循环内**逐条 `await`** 调用 `classMapper.findById` / `teacherProfileMapper.findById`；同时 `courseOrders` 与 `transfers` 探针各自独立调用 `monitorProfileMapper.findById(monitorProfileId)` 反查 `accountId`，而 `identity.accountId` 已存在于当前请求上下文 | 出现典型 **N+1 SQL 风暴**与无意义的 `monitor_profiles` 重复点查 |
| **P5** | 代课工单未在 SQL 侧裁剪关联状态 | `substitution_tickets` 探针先全列拉回全部 `PENDING_ASSIGN` 工单，再在应用层关联 `timeslots` 过滤 `SCHEDULED + PENDING_REASSIGN + lesson_start_at >= graceCutoff` | 历史遗留未清理工单会持续拖慢内存组装与 `timeslots` 回查 |
| **P6** | 高并发多条独立 SQL 往返放大低配 SCF 延迟 | 256MB 腾讯云 SCF 仅配约 `0.125–0.2 vCPU`，一次请求并发发出 `10+` 条独立 SQL，在网络 RTT、连接池借还与 TLS/协议序列化上产生显著叠加开销 | 即使每条单查改轻，若仍发 6 条独立并发 SQL，在低 vCPU + 网络 RTT 下仍难稳压进目标耗时 |

### 2.2 为什么必须现在解决？
- 当前业务数据尚处早期就已触及 `~400ms`，随学期推进（课次、异常记录、周转账单、周薪资单持续增长），全表扫描与全量加载将很快引发接口超时与云函数 OOM；
- 优化完全属于读路径底层收口，**不改动任何对外 HTTP 契约、业务状态机或前端代码**，ROI 极高且风险可控。

### 2.3 不解决的代价 (Impact of NOT Solving)
- **稳定性风险**：256MB 云函数在周一结算或排课高峰期易出现 DB 连接池耗尽、P99 延迟飙升至秒级甚至内存溢出；
- **体验退化**：管理员与班长每次切回 App 或切换工作台都要等待接近半秒红点才能同步完成。

---

## 3. 范围边界 (Scope)

### ✅ 本期范围 (In Scope)
1. **单往返只读聚合 Mapper（`HomeBadgeReadMapper`）**：依据 [CODING_STANDARDS.md §2.1](../CODING_STANDARDS.md)「只读分析/聚合 Mapper 例外」，新增纯只读 `HomeBadgeReadMapper`，将 Admin / Monitor 的全部 `opsBadges` 布尔探针合并为**单条多列 `SELECT EXISTS(...)` SQL 往返**，彻底消灭全量 `list()`、重型 `listByFilter`、应用层过滤与循环 N+1；
2. **反转今日调度异常连接方向**：今日调度异常探针改由 `dream.timeslots (lesson_date = $today)` 反向驱动 `EXISTS` 查 `dream.attendance_anomalies`（复用既有 `idx_timeslots_report_date_status` 与 `idx_attendance_anomalies_timeslot`），避免因 `attendance_anomalies.status = 'ACTIVE'` 永久不结清而退化为遍历全部历史异常；
3. **班长路径透传 `accountId` 去重**：通过 `OpsBadgeProbePorts.resolveOpsBadges` 快路径直接透传已解析的 `identity.accountId`，消除 `monitor_profiles` 重复点查；
4. **新增 2 个精简部分索引迁移**：产出 `db-schema/migration_v027_home_badges_partial_indexes.sql`，使用 `CREATE INDEX CONCURRENTLY IF NOT EXISTS` 仅为 `dream.transfer_orders` 与 `dream.teacher_salary_reports` 补齐小体积部分索引（**零新增 `dream.timeslots` 索引、零新增 `dream.attendance_anomalies` 冗余索引**）；
5. **观测指标与完整测试回归**：补充结构化分项耗时日志（`auth`/`notifications`/`opsBadges`/`total`）、Mapper 单元与真实 PG 集成测试（含 `EXPLAIN (ANALYZE, BUFFERS)` 验证）。

### ❌ 本期明确不做 (Out of Scope)
- **不引入进程内 15s 短缓存与 `onSend` 失效钩子**（经 Strategy Red-Team 审校决策：Dream 前端为 SSE 事件驱动而非轮询，跨实例/`dream-worker` 写入发出的 `BADGE_SYNC` 一旦撞上 15s 旧桶会被吞掉，放大成 50–60s 幽灵红点；且校级 `< 1 QPS` + 按班长分 Key + 写清桶下净命中率极低。改为单往返只读 SQL 后既零复杂度又 100% 跨实例强实时）；
- **不改变任何红点业务判定口径**：包括但不限于 `abnormalRollback` 保持判定 `attendance_anomalies.status = 'ACTIVE'`（注：该口径本身存在历史异常永不关闭导致常亮的疑点，列为后续独立产品核实项，不在本次性能优化中私改）、班长 `dailyDispatch` 保持原有本组归属口径、`refundOrders` 保持硬编码 `false`、永久主管理员权限边界不变；
- **不缓存个人通知域**：`notificationBell` 与 `homeNotices`（`dream.notifications`）保持每次直查，确保已读/未读个人通知 0 秒强实时；
- **不修改对外 API 路径、入参 Schema 与响应 DTO 结构**，**不修改前端代码**（PWA 仍严格维持 L4 `NetworkOnly`）；
- **不引入 Redis 等外部分布式缓存**，**不引入 `setInterval`/`setTimeout` 等后台定时器**；
- **不改造 Tab 3 待办列表接口 `getOpsTodos`**（待办列表按需点开才触发，与 `home-badges` 高频红点探针解耦演进）。

### 🔮 后续演进考量 (Future Considerations)
- 若上线后实测 SCF 单次 DB RTT 仍受 `256MB` 低 vCPU 制约，可按 [DEPLOY-README.md](../../deploy/dream-backend/DEPLOY-README.md) 建议将 `dream-backend` SCF 内存规格提升至 `512MB`；
- 独立排期核实 `abnormalRollback` 红点是否应从“任意历史 `ACTIVE` 异常”收窄为“待处理异常回退”，避免常亮死红点。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 总体架构与请求数据流

优化后的 `GET /api/dream/v1/me/home-badges?scope=all` 采用 **「通知域直查 + 运营红点域单次 SQL 多列 `EXISTS` 聚合 + 2 个小体积财务部分索引」** 极简高实时架构，全请求并发仅需 **2 条 SQL（1 轮 DB 往返）**，零缓存一致性隐患：

```mermaid
flowchart LR
    Client["Admin / Monitor 前端\n(L4 NetworkOnly · SSE 驱动)"] -->|"GET /me/home-badges?scope=all"| Auth["authenticateAndResolveProfile\n(60s 角色目录缓存)"]
    Auth --> HBS["HomeBadgeService"]
    HBS -->|"SQL #1 (并发)"| Notif["NotificationBadgePort\n(idx_notifications_unread_by_view)"]
    HBS -->|"SQL #2 (并发 · 仅 ops & scope=all)"| Probes["OpsBadgeProbePorts.resolveOpsBadges\n(OpsTodoAggregateAdapter)"]
    Probes --> ReadMapper["HomeBadgeReadMapper\n(只读聚合 Mapper · 1 次 DB 往返\n多列 SELECT EXISTS)"]
    ReadMapper --> DB[("PostgreSQL (dream.*)\n部分索引 + timeslots 日期索引")]
```

**核心数据流（含 `dream-worker` 或任意 SCF 实例写入后的跨实例强实时闭环）**：

```mermaid
sequenceDiagram
    participant Writer as 任意 SCF 实例 / dream-worker
    participant SSE as sse-server (BADGE_SYNC)
    participant UI as Admin / Monitor 前端
    participant API as dream-backend (任意 SCF 实例)
    participant DB as PostgreSQL (dream.*)

    Writer->>DB: executeTx COMMIT (审批/发薪/请假/续费)
    Writer--)SSE: 事务后异步推送 BADGE_SYNC
    SSE-->>UI: 推送变更信令
    UI->>API: GET /api/dream/v1/me/home-badges?scope=all
    par SQL #1: 通知域
        API->>DB: NotificationMapper.listUnreadForHomeBadges
    and SQL #2: 运营红点域 (单次多列 EXISTS)
        API->>DB: HomeBadgeReadMapper.queryAdminOpsBadges / queryMonitorOpsBadges
    end
    DB-->>API: 2 条轻量索引查询并行返回 (1 轮 RTT)
    API-->>UI: 200 OK (100% 跨实例即时同步，零幽灵红点)
```

---

### 4.2 单往返只读聚合 Mapper 设计 (`HomeBadgeReadMapper`)

依据 [CODING_STANDARDS.md §2.1](../CODING_STANDARDS.md)「只读分析/聚合 Mapper 例外」：
- 文件位于 `dream-core/src/db/HomeBadgeReadMapper.ts`，继承 `BaseMapper` 并支持 `constructor(db?: DatabaseService)` DI；
- **严禁包含任何写操作**，所有表名显式带 `dream.` 前缀，**不得被写路径业务 Service 复用**（仅由 `OpsTodoAggregateAdapter` 红点探针调用）。

`HomeBadgeReadMapper` 提供 2 个按角色物理裁剪的单次往返只读方法，返回严格布尔结构：

#### 1. `queryAdminOpsBadges(params)`（Admin 路径：1 次 SQL 替代原 9+ 次）
入参：`{ isMasterAdmin: boolean; minLessonStartAt: Date; todayUtc8: string; dispatchAnomalyTypes: readonly AnomalyType[] }`

单条 SQL 返回 5 个布尔列（若 `isMasterAdmin === false`，`has_pending_admin_transfer_audit` 与 `has_pending_salary_payout` 直接用 SQL 常量 `FALSE` 物理短路，不触碰财务/薪资表）：

| 返回布尔列 | SQL `EXISTS` 判定逻辑 | 驱动方向与命中索引 |
|---|---|---|
| `has_pending_dispatch_ticket` | `EXISTS (SELECT 1 FROM dream.substitution_tickets st INNER JOIN dream.timeslots ts ON ts.id = st.timeslot_id WHERE st.status = 'PENDING_ASSIGN' AND ts.status = 'SCHEDULED' AND ts.leave_state = 'PENDING_REASSIGN' AND ts.lesson_start_at >= $minLessonStartAt)` | 既有 `idx_sub_tickets_pending` → `timeslots` PK |
| `has_today_dispatch_anomaly` | `EXISTS (SELECT 1 FROM dream.timeslots ts WHERE ts.lesson_date = $todayUtc8::date AND EXISTS (SELECT 1 FROM dream.attendance_anomalies a WHERE a.timeslot_id = ts.id AND a.status = 'ACTIVE' AND a.anomaly_type = ANY($dispatchAnomalyTypes::text[])))` | **反转由 `timeslots(lesson_date)` 驱动**：既有 `idx_timeslots_report_date_status`（当日几十条）→ 既有 `idx_attendance_anomalies_timeslot`；严格 $O(\text{当日课次})$，绝不扫历史异常 |
| `has_pending_course_order` | `EXISTS (SELECT 1 FROM dream.course_orders WHERE status = 'PENDING_CONFIRM')` | 既有 `idx_course_orders_pending`（纯单表，零 JOIN、零子查询、零排序） |
| `has_pending_admin_transfer_audit` | 仅 `isMasterAdmin`：`EXISTS (SELECT 1 FROM dream.transfer_orders WHERE status = 'PENDING_CONFIRM')`；否则 `FALSE` | 新增 `idx_transfer_orders_pending_confirm` |
| `has_pending_salary_payout` | 仅 `isMasterAdmin`：`EXISTS (SELECT 1 FROM dream.teacher_salary_reports WHERE status IN ('DRAFT_REVIEW', 'READY_TO_PAY'))`；否则 `FALSE` | 新增 `idx_teacher_salary_reports_pending_payout` |
| `has_abnormal_rollback` | `EXISTS (SELECT 1 FROM dream.attendance_anomalies WHERE status = 'ACTIVE')` | `EXISTS` 命中首条即停（`< 0.1ms`，因 `ACTIVE` 占比极高无需额外大索引） |

服务层将 `dailyDispatch = has_pending_dispatch_ticket || has_today_dispatch_anomaly`，`refundOrders = false`，`monitorTransferSubmit = false`。

#### 2. `queryMonitorOpsBadges(params)`（Monitor 路径：1 次 SQL 替代原 `7 + N` 次）
入参：`{ monitorProfileId: string; holderAccountId: string; minLessonStartAt: Date; todayUtc8: string; dispatchAnomalyTypes: readonly AnomalyType[] }`

单条 SQL 返回 4 个布尔列（管理员专属红点在服务层恒为 `false`）：

| 返回布尔列 | SQL `EXISTS` 判定逻辑 | 驱动方向与命中索引 |
|---|---|---|
| `has_pending_dispatch_ticket` | 与 Admin 相同，追加 SQL 归属下推：`((ts.slot_kind = 'GROUP' AND EXISTS (SELECT 1 FROM dream.classes c WHERE c.id = ts.class_id AND c.monitor_profile_id = $monitorProfileId)) OR (ts.slot_kind <> 'GROUP' AND EXISTS (SELECT 1 FROM dream.teacher_profiles tp WHERE tp.id = COALESCE(ts.current_teacher_id, ts.original_teacher_id) AND tp.monitor_profile_id = $monitorProfileId)))` | 既有 `idx_sub_tickets_pending` → `timeslots` PK → `classes`/`teacher_profiles` PK，**彻底消灭循环 N+1** |
| `has_today_dispatch_anomaly` | 从 `dream.timeslots ts`（`ts.lesson_date = $todayUtc8::date`）驱动，先/并验证上述同一班长归属条件，再 `EXISTS` 查 `dream.attendance_anomalies`（`a.timeslot_id = ts.id AND a.status = 'ACTIVE' AND a.anomaly_type = ANY(...)`） | 既有 `idx_timeslots_report_date_status` → 既有 `idx_attendance_anomalies_timeslot`，**零历史扫描、零 N+1** |
| `has_pending_course_order` | `EXISTS (SELECT 1 FROM dream.course_orders WHERE status = 'PENDING_CONFIRM' AND holder_account_id = $holderAccountId)` | 既有 `idx_course_orders_holder`，直接透传 `identity.accountId`，**零 `monitor_profiles` 点查** |
| `has_pending_monitor_transfer` | `EXISTS (SELECT 1 FROM dream.transfer_orders WHERE holder_account_id = $holderAccountId AND status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM'))` | 既有 `idx_transfer_orders_holder_status`，彻底消灭全量历史转账单拉取 |

---

### 4.3 端口契约演进与向后兼容

为了在不破坏既有单测兼容性的前提下，启用单往返快路径并透传 `identity.accountId`，对 `OpsBadgeProbePorts` 做**向后兼容的可选扩展**：

1. **新增可选聚合探针端口 `resolveOpsBadges(scope)`（生产快路径）**：
   - `OpsBadgeProbePorts` 新增可选方法 `resolveOpsBadges?(input: OpsBadgeScopeInput): Promise<OpsBadgesDto>`；
   - `OpsBadgeScopeInput` 为判别联合类型：
     - `{ kind: 'admin'; isMasterAdmin: boolean }`
     - `{ kind: 'monitor'; monitorProfileId: string; accountId: string }`
   - `HomeBadgeService.getHomeBadges(identity, 'all')` 优先调用 `opsBadgeProbes.resolveOpsBadges(...)`（仅发 1 条 SQL，与 `notificationBadgePort` 并行）；
2. **完全向后兼容**：若既有单元测试仅注入旧版分散字段探针（未提供 `resolveOpsBadges`），`HomeBadgeService` 自动回退走原有逐项字段探针逻辑，确保零既有单测破坏；同时 `OpsTodoAggregateAdapter` 的旧版私有单项探针也一并委托 `HomeBadgeReadMapper`，杜绝维护两套逻辑。

---

### 4.4 数据库部分索引变更 (`migration_v027_home_badges_partial_indexes.sql`)

本次迁移**仅包含 2 条 `CREATE INDEX CONCURRENTLY IF NOT EXISTS`**（位于事务块之外，零锁表、零写阻塞、幂等可重入），**零新增 `dream.timeslots` 索引**，**零新增 `dream.attendance_anomalies` 索引**（已由 Red-Team 证伪：该表 `ACTIVE` 为永久态，反转由 `timeslots(lesson_date)` 驱动可完全复用既有索引）：

| 索引名 | 目标表 | 定义列与条件 | 服务的探针分支 |
|---|---|---|---|
| `idx_transfer_orders_pending_confirm` | `dream.transfer_orders` | `(id) WHERE status = 'PENDING_CONFIRM'` | Admin `has_pending_admin_transfer_audit`（仅覆盖极少量在途待审转账单） |
| `idx_teacher_salary_reports_pending_payout` | `dream.teacher_salary_reports` | `(id) WHERE status IN ('DRAFT_REVIEW', 'READY_TO_PAY')` | Admin `has_pending_salary_payout`（仅覆盖当周未结薪资单） |

**复用既有索引（无需新建）**：
- `dream.timeslots` → 复用 `idx_timeslots_report_date_status (lesson_date, status)`；
- `dream.attendance_anomalies` → 复用 `idx_attendance_anomalies_timeslot (timeslot_id, status)`；
- `dream.substitution_tickets` → 复用 `idx_sub_tickets_pending (status, created_at DESC) WHERE status = 'PENDING_ASSIGN'`；
- `dream.course_orders` → 复用 `idx_course_orders_pending` 与 `idx_course_orders_holder`；
- `dream.transfer_orders`（班长侧）→ 复用 `idx_transfer_orders_holder_status (holder_account_id, status, created_at DESC)`；
- `dream.notifications` → 复用 `idx_notifications_unread_by_view`。

**落库与校验门禁**：
- 执行顺序：先在本地 / 测试 / 生产库以非事务模式执行 `db-schema/migration_v027_home_badges_partial_indexes.sql`，再上线新版本代码（即便代码先于索引上线也可正常工作）；
- 落库校验：通过 `pg_indexes` + `pg_index.indisvalid = true` 核验 2 个索引均处于 `VALID` 状态，并对 `queryAdminOpsBadges` 与 `queryMonitorOpsBadges` 执行 `EXPLAIN (ANALYZE, BUFFERS)` 核验当日无异常时 `timeslots -> attendance_anomalies` 走 Index Scan 且总 `Buffers` 受当日课次规模有界约束。

---

### 4.5 API 契约兼容性

- **端点**：`GET /api/dream/v1/me/home-badges?scope=notifications|all`（**100% 保持不变**）
- **响应信封与字段**：`{ data: HomeBadgesDto }`（字段名、类型、空值语义、错误码 **100% 保持不变**）
- **端侧缓存**：维持 PWA L4 `NetworkOnly`（严禁 Service Worker 缓存）。

---

## 5. 替代方案对比 (Alternatives Considered)

### 5.1 缓存与查询架构对比（含 Strategy Red-Team 决策记录）

| 方案 | 优点 | 缺点 / 取舍 | 结论 |
|---|---|---|---|
| **A. 纯 SQL 单往返聚合（`HomeBadgeReadMapper`）+ 2 个精简部分索引** | **100% 跨实例（含 `dream-worker`）强实时**，零吞 SSE 信令风险；将 `10+` 条 SQL 压缩为 **2 条并发 SQL（1 轮 RTT）**，极大幅度降低 256MB 低 vCPU 云函数的网络往返与序列化开销；零缓存失效复杂度（KISS） | 每次 `scope=all` 仍发 2 条极轻索引 SQL（全校高峰 `< 1 QPS`，DB 压力可忽略） | **✅ 采纳** |
| **B. 5 个表 Mapper 分别改 `EXISTS` + 15s 内存时钟桶缓存 + `onSend` 失效** | 理论热命中可省去 `opsBadges` SQL | ① Dream 前端为 SSE 单次触发而非 15s 轮询，跨实例/`dream-worker` 写入发出的 `BADGE_SYNC` 一旦撞上 15s 旧桶会被吞掉，放大成 **50–60s 幽灵红点**；② 班长端 60s 重连 > 15s 桶长 + 全局写清桶导致真实净命中率极低；③ 冷路径仍需 6 条并发 SQL | ❌ 经 Red-Team 驳回 |
| **C. 引入 Redis 分布式缓存** | 多实例毫秒级一致 | 违背 `TDD_STANDARDS.md §2` 官方技术选型基线，增加运维成本与网络 RTT | ❌ 拒绝 |
| **D. 维护物化红点快照表** | 读路径仅 1 条单表查询 | 所有写路径强耦合重算、易发锁争用、时间跨阈（1h 宽限/跨日 UTC+8）需额外定时任务 | ❌ 拒绝 |

### 5.2 今日调度异常驱动方向对比

| 方案 | 行为分析 | 结论 |
|---|---|---|
| **A. `dream.timeslots (lesson_date = today)` 驱动 → `dream.attendance_anomalies`** | 当日课次恒定有界（~20–100 条），复用既有 `idx_timeslots_report_date_status` + `idx_attendance_anomalies_timeslot`，即使今日无异常也严格 $O(\text{当日课次})$，零新索引 | **✅ 采纳** |
| **B. `dream.attendance_anomalies (status = 'ACTIVE')` 驱动 → `dream.timeslots`** | `attendance_anomalies` 无自动结清流转，`ACTIVE` 占全表 95%+；今日无异常时需遍历全部历史异常再逐条查 `timeslots`，随历史数据 $O(N)$ 退化 | ❌ 经 Red-Team 驳回 |

---

## 6. 性能目标与验收基准 (Performance Requirements & Success Metrics)

| 指标 | 优化前（现状基线） | 优化后目标（全路径统一，无冷热抖动） |
|---|---|---|
| **Master Admin 单次 SQL 数** | `10+` 次（2 轮串行 + 2× 全表扫 + 全量 `timeslots`） | **`2` 次**（1 次通知 + 1 次多列 `EXISTS` 聚合，**1 轮并发 RTT**） |
| **普通 Admin 单次 SQL 数** | `7+` 次（2 轮串行 + 2× 全表扫 + 全量 `timeslots`） | **`2` 次**（1 次通知 + 1 次多列 `EXISTS`，财务列 SQL 常量短路） |
| **Monitor 单次 SQL 数** | `7 + N` 次（含 N+1 与重复查 `monitor_profiles`） | **`2` 次**（1 次通知 + 1 次多列 `EXISTS`，零 N+1、零 `monitor_profiles`） |
| **单请求全表扫描表数** | `3` 张（`attendance_anomalies` / `transfer_orders` / `teacher_salary_reports`） | **`0` 张**（全部走既有索引或 2 个新增部分索引；`has_abnormal_rollback` 首行短路） |
| **单请求堆内存对象分配** | 数百/数千条完整业务 Record 对象 | 仅 1 行 4–6 列布尔值（几十字节） + 个人未读通知（≤50 条） |
| **256MB 云函数 P95 响应耗时** | `385ms–406ms`（随历史数据线性恶化） | **`< 60ms`**（受单轮 DB RTT + 低 vCPU 决定，与历史总量 $O(1)$ 无关） |
| **跨实例 / `dream-worker` 消红延迟** | 依赖 SSE / 60s 重连 | **0 秒缓存滞留**（收到 SSE `BADGE_SYNC` 立即拿到权威最新状态，严守 `≤ 5s`） |

---

## 7. 风险评估与规避措施 (Risks & Mitigation)

| 风险项 | 影响 | 概率 | 规避与应对措施 |
|---|---|---|---|
| **R1. SQL 侧多列 `EXISTS` 改写与原 JS 过滤逻辑出现细微语义漂移** | 高 | 低 | 重点核对 3 处边界：① `substitution_tickets` 的 1 小时历史宽限（`nowMs - 3_600_000`）与 `COALESCE(current_teacher_id, original_teacher_id)`；② `attendance_anomalies` 的 UTC+8 当日日期（`toUtc8Date(nowMs)`）与 4 类调度异常白名单；③ 小班 `GROUP` vs `ONE_ON_ONE` 归属分支。在真实 PG 集成测试中构造完整正反用例对照验证 |
| **R2. 线上 385ms 瓶颈中网络 RTT 或 256MB 极低 CPU 占主导** | 中 | 中 | **实施前先做分项计时基线**（Phase 1 实测 `auth` / `notifications` / `opsBadges` 各自耗时）；单往返聚合已把 `opsBadges` 压到理论下限（1 轮 RTT）；若仍因 256MB CPU 受限，直接按运维手册将 SCF 内存调升至 `512MB` |
| **R3. `CREATE INDEX CONCURRENTLY` 中断导致 `INVALID` 索引** | 中 | 低 | 仅建 2 个极小部分索引，耗时毫秒至秒级；脚本不包事务块；落库必查 `pg_index.indisvalid = true`，异常则 `DROP INDEX CONCURRENTLY` 重建 |
| **R4. `HomeBadgeReadMapper` 被误复用到写路径或其他业务模块** | 低 | 低 | 在文件头、类型注释与独立 Reviewer 复核清单中明确其为 `home-badges` 专属只读聚合 Mapper（遵循 `CODING_STANDARDS.md §2.1`），严禁写入或跨模块复用 |
| **R5. `abnormalRollback` 原业务口径（永久 `ACTIVE`）导致红点常亮** | 低 | 中 | 本次保持口径不动以免混入产品变更；Phase 1 顺手盘点生产 `attendance_anomalies` 分布并反馈产品，如需收窄另立小需求 |

---

## 8. 生产防线：安全、测试、监控与回滚预案 (Production Readiness)

### 8.1 安全考量 (Security Considerations · 对齐 `TDD_STANDARDS.md §3`)
1. **IDOR 与权限边界物理隔离**：
   - `identity` 严格来自已验签 JWT + `IdentityContextService`（绝不信任客户端传参）；
   - 普通管理员（`!isMasterAdmin`）在 `queryAdminOpsBadges` SQL 中物理短路 `adminTransferAudit` 与 `weeklySettlements` 为 `FALSE`，绝不触碰对应敏感财务表；
   - 班长路径严格绑定服务端解析的 `monitorProfileId` 与 `accountId`。
2. **零 PII 泄露**：`HomeBadgeReadMapper` 仅返回 4–6 个布尔值，不查询、不返回任何姓名、邮箱、单号或金额；结构化日志零 PII。
3. **只读强约束**：`HomeBadgeReadMapper` 物理不含任何 `INSERT/UPDATE/DELETE`。

### 8.2 测试策略 (Testing Strategy)
- **Unit Tests (`dream-core`)**：
  - `HomeBadgeReadMapper` 通过 DI 注入 `mockDb`，验证 `queryAdminOpsBadges`（`isMasterAdmin = true/false`）与 `queryMonitorOpsBadges` 的参数化 SQL 绑定、布尔行映射与空行兜底；
  - `OpsTodoAggregateAdapter.resolveOpsBadges` 覆盖 Master Admin / Regular Admin / Monitor 分支，验证 `dailyDispatch = ticket || anomaly` 组合及单次调用计数；
  - `HomeBadgeService` 覆盖快路径 `resolveOpsBadges` 调用、旧版分散探针向后兼容回退、以及 `scope=notifications` / 非运维角色跳过 `opsBadges`。
- **Integration Tests (`dream-core` 真实 PostgreSQL)**：
  - 验证 `migration_v027` 2 个部分索引处于 `VALID` 状态，并执行 `EXPLAIN (ANALYZE, BUFFERS)` 确认 `timeslots -> attendance_anomalies` 反向驱动与 2 个财务部分索引均按预期命中；
  - 针对 `substitution_tickets`（1h 宽限边界、`GROUP` vs `ONE_ON_ONE`、`current_teacher_id` 代课接管）、`attendance_anomalies`（UTC+8 跨日边界、4 类异常 vs 非调度异常、`ACTIVE` vs `REVOKED`）、`course_orders`、`transfer_orders`、`teacher_salary_reports` 执行真实 SQL 正反语义等价性回归测试。
- **Backend Route Tests (`dream-backend`)**：
  - 回归验证 `GET /api/dream/v1/me/home-badges?scope=all` 与 `?scope=notifications` 在各角色下的响应契约与权限隔离保持 100% 一致。

### 8.3 监控与可观测性 (Monitoring & Observability)
- 在 `MeController.getHomeBadges`（或 `HomeBadgeService`）通过 `@topeetop/telemetry-core` 输出结构化分项耗时日志（零 PII）：
  ```json
  {
    "event": "home_badges_fetched",
    "trace_id": "...",
    "scope": "all",
    "roleTier": "admin:master",
    "notificationsMs": 12,
    "opsBadgesMs": 15,
    "totalMs": 19
  }
  ```
- **观测验收线**：上线后对比同一 256MB 云函数环境下 `GET /api/dream/v1/me/home-badges?scope=all` 的 P50 / P95 延迟（目标由 `~390ms` 降至 `< 60ms`），通过 `notificationsMs` 与 `opsBadgesMs` 精确区分后续是否需要升级 SCF 内存规格。

### 8.4 回滚预案 (Rollback Plan)
1. **代码整包回滚**：对外 HTTP 契约与业务表结构零变更，直接回滚 `dream-backend` 至上一版本镜像即可秒级恢复；
2. **数据库索引回滚**：`migration_v027` 仅为 2 个纯增量部分索引，回滚代码时无需删除（旧版无副作用）；如需清理，在非事务模式执行 `DROP INDEX CONCURRENTLY IF EXISTS` 即可无阻塞移除。

---

## 9. 实施与交付计划 (Implementation Plan)

按 Dream 强制门禁，所有 `.ts` / `.sql` 改动均通过 `subagent-driven-development`（实施子代理 + 独立 Reviewer 复核）分阶段交付：

| 阶段 | 任务内容 | 涉及包 / 目录 | 验收门禁 | 预估工作量 |
|---|---|---|---|---|
| **Phase 1 · 基线诊断与 DB 部分索引** | 编写并落库 `migration_v027_home_badges_partial_indexes.sql`（2 个部分索引）；核验 `indisvalid = true`、盘点 `attendance_anomalies` 分布并用 `EXPLAIN (ANALYZE, BUFFERS)` 验证新 SQL 计划 | `db-schema` | 幂等执行通过、零 `timeslots`/`attendance_anomalies` 新索引、`EXPLAIN` 确认无历史全表扫描 | 0.25d |
| **Phase 2 · 只读聚合 Mapper** | 新增 `HomeBadgeReadMapper`（`queryAdminOpsBadges` + `queryMonitorOpsBadges`），补齐 `mockDb` 单测与真实 PG 集成测试 | `dream-core` | `npm test --workspace=@topeetop/dream-core` + PG 集成测试全绿 | 0.5d |
| **Phase 3 · Adapter 与 Service 快路径** | 扩展 `OpsBadgeProbePorts.resolveOpsBadges` 可选快路径；重构 `OpsTodoAggregateAdapter` 委托 `HomeBadgeReadMapper`；更新 `HomeBadgeService` 与单测（保持旧分散探针兼容） | `dream-core` | `dream-core` 单测与 `build` 全绿 | 0.4d |
| **Phase 4 · Backend 观测埋点与回归** | 在 `MeController.getHomeBadges` / `HomeBadgeService` 补充 `notificationsMs` / `opsBadgesMs` / `totalMs` 结构化分项耗时日志并回归路由测试 | `dream-backend` | `npm test --workspace=@topeetop/dream-backend` + `build` 全绿 | 0.25d |
| **Phase 5 · Core 版本同步与收尾** | 执行 `npm run core:check` / `core:sync` 同步版本号，更新 `docs/TODO.md` 中 `M0-T6` 状态并运行 `npm run docs:check` | 全仓库 | 独立 Reviewer `APPROVED` + `docs:check` 通过 | 0.1d |

**总预估工期**：约 **1.5 人日**（较原含缓存方案减少复杂度与测试成本，且零跨实例一致性风险）。

---

## 10. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 规范维度 | 强制要求（`AGENTS.md` / `TDD_STANDARDS.md` / `CODING_STANDARDS.md`） | 本 TDD 对齐情况 | 状态 |
|---|---|---|---|
| **Mapper 隔离与只读聚合例外** | SQL 严禁出现在 Service/Controller；跨表只读聚合可使用不拥有任何表的只读 `*Mapper.ts`，继承 `BaseMapper`、支持 DI、严禁写操作、严禁被业务写 Service 复用 | `HomeBadgeReadMapper` 位于 `dream-core/src/db/`，纯只读、DI `DatabaseService`、显式 `dream.` 前缀，仅服务 `home-badges` 红点探针 | **通过** |
| **零自建连接池 & 单 Schema** | 复用 `@topeetop/shared-core` `DatabaseService`；所有表显式 `dream.` 前缀 | 无自建连接池；所有 SQL 显式 `dream.` 前缀 | **通过** |
| **服务端缓存与定时红线** | 严禁 `setInterval`/`setTimeout`、严禁私自引入 Redis | 无新增服务端缓存、零定时器、零外部依赖，彻底规避 SSE 吞信令问题 | **通过** |
| **PWA 端侧缓存边界** | `home-badges` 强实时接口归属 L4 `NetworkOnly` | 前端与接口契约零变更，维持 L4 `NetworkOnly` | **通过** |
| **安全与 IDOR 隔离** | `accountId`/角色严格取自验签 JWT，权限层级物理隔离，日志零 PII | 普通管理员在 SQL 中短路财务列；班长严格按服务端 `monitorProfileId` + `accountId` 过滤；日志仅含非敏感耗时统计 | **通过** |
| **DB 迁移与零停机门禁** | 明确迁移版本号、幂等性与落库校验 SQL | 明确 `migration_v027_home_badges_partial_indexes.sql`，2 条 `CREATE INDEX CONCURRENTLY IF NOT EXISTS`，零 `timeslots`/`attendance_anomalies` 新增索引，含 `indisvalid` 与 `EXPLAIN` 校验 | **通过** |
| **核心红线与范围克制** | 严禁在性能优化中擅自改变红点业务口径、资金/财课规则或 `dream-core` 零中文规范 | 100% 保持原红点业务语义；零中文字符串；无前端与非目标模块蔓延 | **通过** |
