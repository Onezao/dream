/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M2A & M2B：购课录单、TS 裂变、自动续费、课次划转与课次清退 (Course Orders, TS Fission, Auto-Renewal, Reallocation & Credit Deductions)

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / PRD** | [m2a_course_orders.md](../prd/m2a_course_orders.md) / [m2b_refund_orders.md](../prd/m2b_refund_orders.md) / [Prd-v5.md](../Prd-v5.md) |
| **关联底座 / 规范 TDD** | [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) / [infra_shared_foundations.md](./infra_shared_foundations.md) / [m1a_student_profile.md](./m1a_student_profile.md) / [m1b_teacher_and_monitor.md](./m1b_teacher_and_monitor.md) / [m1c_m1e_classes_and_courseware.md](./m1c_m1e_classes_and_courseware.md) / [m2a_orders_month_filter_and_pagination.md](./m2a_orders_month_filter_and_pagination.md)（`M2A-T2` 月份筛选与 20 条分页） |
| **文档状态** | 已评审定稿 (Approved - 完成两轮红队审查与全部跨模块决策闭环，2026-12-01；2026-12-07 增量同步 M2A 1v1 学员受控检索与核验方案) |
| **适用工程规范** | [GEMINI.md](../../GEMINI.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [BUSINESS_RULES.md](../BUSINESS_RULES.md) / [GLOSSARY.md](../GLOSSARY.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2026-12-01 (Round-2 红队修复：修正 `TrialStudentService` 事务接线、锁定 `QUICK_BOOKING` 服务端派价/持有人派生、`reserveHolds` 与 `computeOverdueCancelAt` 两步倒置、消除 `holdSkipReason` 与 `timeslots.is_hold` 多真相源、修复改老师同步重算 `renewal_target_key` 与 `29` 位长度、对齐 `ClassOrderLockPort` `FOR UPDATE`、取价入参闭区间及续费/M3D 并发序列化) / 2026-12-07 (增量更新：对齐 [m2a §4.1 / AC-2A-28a](../prd/m2a_course_orders.md)，新增 1v1 购课单学员受控检索 `GET /orders/student-candidates`〔≥3 字符、上限 10 条、含他人激活试课、不含归档/软删〕与单学员选中核验 `GET /orders/students/:studentId/verification-summary`〔服务端脱敏联系方式后四位/≤4 位全显 + 最近一笔 `PAID` 1v1 单持有人 + 跨班长提醒判定〕、增量索引迁移 `migration_v017` 及 `DreamDrawerSelect` 异步检索交互) / 2026-12-09 (能力下线修订：M2B 清退异议复核整体下线，删除异议 schema/API/错误码/权限与指标；`dispute_*` 历史列与约束保留不迁移，代码不再读写) |

---

## 1. 背景与上下文 (Context)

M2 是 Dream 的**资金入口与课次资产生成层**：M2A 负责把线下收款事实固化为「购课单」，并在确认收款时原子裂变出带不可变财务快照的 TS（TimeSlot）；M2B 负责在线下退费后把待排 TS 永久作废并留痕。二者与 M1A（学员）、M1B（老师价位 / 班长）、M1C（小班）、M3A/M3D（日历预占与排课）、M4（通知）、M5A/M5B（周结）形成上下游。生命周期 SSOT 分别唯一归口 [m2a §4.5](../prd/m2a_course_orders.md#45-购课单唯一归口四支柱生命周期字段锁定留痕与跨实体联动-entity--log-ssot) 与 [m2b §4.3](../prd/m2b_refund_orders.md)；TS 全局状态机归口 [BUSINESS_RULES.md §3.2](../BUSINESS_RULES.md)。

**当前代码现状**：
- [schema.sql](../../db-schema/schema.sql) 已有 `classes`、`class_students`、`student_profiles`、`teacher_profiles`、`price_tiers`、`audit_logs`、`system_configs`，最新迁移为 `migration_v009`；**尚无** `course_orders`、`timeslots` 等 M2/M3 表，`dream-core/src/db/` 亦无对应 Mapper。
- Wave A 已预留 Fail-Closed Port：`StudentAssetCheckPort`、`ClassLifecycleGuardPort`、`PriceTierUsageCheckPort`、`StaffLifecycleGuardPort`，以及 L5 `ClassDissolveWorkflow` 骨架；`shared.types.ts` 已含 `order_payment_proof` / `refund_proof` 私有凭证策略（`private/dream/orders/proofs`、`private/dream/refunds/proofs`，`<=10MB`）。
- 已有基础设施可直接复用：`FileStorageService`、`CycleAnchorCalculator`、`KeysetSyncHelper`、`AuditHelper`、`TaskRelayDispatcher`、`SystemConfigService`。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 正在解决的核心痛点
1. **资金快照一致性**：多价位明细、整单备课费、强提改价与小班整班录入都要裂变成 N 节 TS，且 `Σ TS 快照 == 订单实收` 必须严格成立；任何浮点或重复裂变都会直接污染周转账单与退款核算。
2. **并发与幂等**：确认收款、作废、改单、家长暂不续费、逾期自动作废、M3D 替代作废同时竞争同一张「待付款确认」单；FIFO 划转与清退同时竞争同一批待排 TS。必须以行锁 + 状态条件更新保证“先提交者生效、其余整体回滚”。
3. **自动续费链路长且跨模块**：周一 `08:30` 4 周多数决提取、`HOLD/G-HOLD` 预占、`min(T-24h, 周一 01:00)` 差异化逾期释放、`已传凭证待核` 豁免，涉及 M2A/M3A/M3D/M4，需要无环的 L5 编排。
4. **清退不可逆且涉及越权风险**：清退一经确认永久不可撤销；必须以资金持有人为边界，管理员兜底必须留凭证、双通知并保留审计留痕，且严禁回改财务数值；异议争议转线下处理，系统不提供异议发起/核验。

### 2.2 为什么必须现在解决？
- **业务驱动**：M2 是 Phase 2 的资金与时间中枢入口（[TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 阶段 2 首位），M3/M5 均依赖其 TS 快照字段。
- **技术驱动**：Wave A 的多处 Fail-Closed 守卫（学员归档、小班解散、价位删除、员工离职）均等待 M2 真实表接线才能放行。

---

## 3. 范围边界 (Scope)

### ✅ 本期必须交付 (In Scope - V1)
1. **数据库迁移** `db-schema/migration_v010_m2_orders_and_deductions.sql` 及增量索引迁移 **`db-schema/migration_v017_m2a_student_search_verification.sql`**：见 §4.5。
2. **`dream-core`**：`L1` Mapper（一表一 Mapper，继承 `BaseMapper` + DI，扩展 `StudentProfileMapper.searchOrderCandidatesByNickname` 与 `CourseOrderMapper.findLatestPaidOneOnOneByStudent`）、`L2 orders/` 服务（`CourseOrderService` 含学员受控检索与单学员选中核验、`AutoRenewalService`、`CreditReallocationService`、`CreditDeductionService`）、`L5` 工作流扩展（`AutoRenewalBatchWorkflow`、`ClassDissolveWorkflow` 接线）与适配器。
3. **`dream-backend`**：`/api/dream/v1/orders/*`（含 `/orders/student-candidates` 与 `/orders/students/:studentId/verification-summary`）、`/api/dream/v1/deductions/*` 路由；**`dream-worker`**：周期任务静态声明于 `deploy/cron-scheduler/cron-jobs.json`（由 `cron-scheduler-server` 驱动），仅承载 `/internal/jobs/*` HTTP 执行端点并对返回 `202` 的异步任务调用 `completeTask`。
4. **`dream-frontend`**：班长/管理员购课单列表与新建/改单/收款/划转/清退弹窗（含 1v1 学员选择器默认无兜底、≥3 字符规范英文名检索与选中核对区），家长「我的购课单」，均对位 `prototype/m2a_course_orders.html`、`prototype/m2b_refund_orders.html`。

### ❌ 本期明确不做 (Out of Scope - V1)
- M3A/M3D 日历网格渲染、约课与换师内部算法（仅定义 `ScheduleHoldPort` 契约）。
- M5A/M5B 周转账单与老师周课酬单的内部核算（仅保证 TS 快照与 `holder_id` 语义交接）。
- 线上支付网关、清退撤销/冲正、多级退款审批、12.5% 请假硬拦截（仅保留 `0.125` 非阻断软参考）。
- `timeslots` 的排课态扩展字段与调课逻辑（归 M3 TDD；M2 仅建表并写入待排 TS）。
- 按手机号/微信号后四位反搜学员、按中文小名搜索学员、在候选下拉行批量透出联系方式或超 4 位完整明文。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 架构全景与无环依赖设计

```mermaid
flowchart TD
    subgraph L5["L5 workflows/ (跨域编排)"]
        ARB["AutoRenewalBatchWorkflow"]
        CDW["ClassDissolveWorkflow (扩展)"]
        TCA["TrialClaimOrderAdapter"]
        SAC["StudentAssetCheckAdapter / ClassLifecycleGuardAdapter / PriceTierUsageCheckAdapter / StaffLifecycleGuardAdapter"]
    end
    subgraph L3["L3 orders/"]
        COS["CourseOrderService"]
        ARS["AutoRenewalService"]
        CRS["CreditReallocationService"]
        CDS["CreditDeductionService"]
    end
    subgraph L1["L1 db/ (一表一 Mapper)"]
        M1["CourseOrderMapper / CourseOrderItemMapper / CourseOrderProofMapper"]
        M2["CourseOrderReallocationLogMapper / TimeslotMapper"]
        M3["CreditDeductionMapper / CreditDeductionOrderSliceMapper / CreditDeductionProofMapper"]
        M4["EntityStateLogMapper / AuditLogMapper"]
    end
    subgraph Ports["跨模块 Port (由 Composition Root 注入)"]
        COLP["ClassOrderLockPort (M1C 新增可写 Port)"]
        SHP["ScheduleHoldPort (M3A/M3D)"]
        NDP["M4NotificationPort (M4)"]
        TRP["TaskRelayPort"]
        TPQ["TeacherPricingQueryPort (M1B 扩展日期取价)"]
    end
    ARB --> ARS
    ARB --> COS
    CDW --> COS
    CDW --> CDS
    TCA --> COS
    SAC --> M1
    COS --> M1
    COS --> M2
    ARS --> M1
    CRS --> M2
    CDS --> M3
    COS -. 依赖倒置 .-> COLP
    COS -. 依赖倒置 .-> SHP
    COS -. 依赖倒置 .-> NDP
    ARS -. 依赖倒置 .-> SHP
    ARS -. 依赖倒置 .-> TPQ
    CDS -. 依赖倒置 .-> NDP
```

**无环约束与跨模块真实契约对齐**：
- `L3 orders/` 严格禁止 `import` `L3 scheduling/`、`L2 classes/` 与 `L2 teacher/`：
  - **小班首单锁定 & 阶段 ②→① 回退（修复原虚构回调）**：仓库真实类名为 [ClassService](../../dream-core/src/modules/classes/ClassService.ts)（不存在 `GroupClassService` 与 `reconcilePhase1OnOrderCancelled`），既有 `ClassMapper` 已支持 `findByIdForShare(id, client)` 与 `has_ever_ordered`。为在不破坏无环禁令的前提下完成原子写锁，规划在 `dream-core/src/modules/classes/` 新增可写 **`ClassOrderLockPort`**（`lockForOrder(classId, client): Promise<{ feePointsPerLesson: number }>` 在调用方共享事务 `client` 上执行 `SELECT ... FROM dream.classes WHERE id = $1 FOR UPDATE` 锁定整班行直至事务提交、校验 `status = 'ACTIVE'` 并原子置 `has_ever_ordered = TRUE`；`reconcilePhase1IfNoOrders(classId, client): Promise<boolean>` 内部 `FOR UPDATE` 锁 `classes` 并通过 `ClassLifecycleGuardPort` 独立复核有效单数/TS 全 0 后重置 `has_ever_ordered = FALSE`）及对应 `ClassOrderLockAdapter` 注入 `CourseOrderService`。小班建单与作废前 M2 同步对 `dream.classes` 持有事务内 `FOR UPDATE` 行锁，与 M1C `updateClass` / `dissolveEarly` 严格互斥。
  - **老师取价（修复现存 `TeacherPricingQueryPort` 缺口）**：现有 [teacher.types.ts](../../dream-core/src/modules/teacher/teacher.types.ts#L215-L221) 仅提供无日期、无 `tierId` 的 `getCurrentPricePoints`（读取 `teacher_profiles.current_price_tier_id`）。规划在 M2 前置扩展 `TeacherPricingQueryPort.getEffectiveTierOnDate(teacherId: string, targetDateUtc8: string, client?: PoolClient): Promise<{ tierId: string; points: number } | null>`（`targetDateUtc8` 严格为 `Asia/Shanghai` `YYYY-MM-DD` 字符串，**闭区间**命中 `effective_date <= targetDateUtc8` 最新一条 `PENDING` 调价计划或回退当前档位），消除 `00:05` Worker 滞后导致的续费错价，并为 `course_order_items.price_tier_id` 提供权威 ID。
  - **试课认领 `parent_account_id` 归集接线**：M1A 真实试课认领服务为 [TrialStudentService](../../dream-core/src/modules/student/TrialStudentService.ts)（`claimByEmail` / `selfClaim*`，当前在内部自开 `runTx` 事务，**无** `StudentLifecycleService`）。M2 Task 3 将在保持 M1A 前置单测兼容的前提下改造 `TrialStudentService` 构造函数以注入可选 **`TrialClaimOrderPort`**，在其 `runTx` 事务内传入同一 `client` 调用 `backfillParentOnTrialClaim(client, studentProfileId, parentAccountId)`（待 `v010` 上线且 M2 Adapter 注入后为 Fail-Closed 强一致执行，原 `holder_account_id` 永久不变；详见 §9 #10）。
  - **面向 M3 的可写事务端口 `OrderDeductionPort`（对齐 [M3 TDD §4.1](./m3a_m3d_calendar_and_scheduling.md)）**：`dream-core/src/modules/orders/` 对外导出 **`OrderDeductionPort`**（支持由调用方传入同一 `client: PoolClient`，不在 Port 内部另开独立事务）：
    - `checkActiveAutoRenewalOrders(client, studentProfileId)` $\rightarrow$ `{ pendingOrderIds, hasProofPendingOrder }`；
    - `cancelOrderWithClient(client, orderId, actorAccountId, reason)`（M3D 固定位替代未传凭证续费单时先对 `dream.course_orders` 执行 `FOR UPDATE`、二次核验 `status === 'PENDING_CONFIRM' && has_proof === false` 后同事务作废并写 `dream.entity_state_logs`，与 10 分钟逾期批处理严格互斥）；
    - `createPaidTempOrderAndMintTimeslots(client, params)`（M3A「2 步合 1 步快速录单」：入参**严格限定**为 `{ studentProfileId, teacherProfileId, slotCount, lessonDateUtc8, actorAccountId, actorRole, proofKeys?, traceId? }`，**严禁**传入 `priceTierPoints` / `receivedPoints` / `holderAccountId`；服务端经 `TeacherPricingQueryPort.getEffectiveTierOnDate` 派生权威价位与 `expectedPoints = receivedPoints = slotCount * points`，按 `actorRole === 'MONITOR' ? actorAccountId : permanentMasterAdminAccountId` 锁定 `holderAccountId`（见 §9 #11），同事务写入 `source='QUICK_BOOKING', status='PAID'` 订单、明细、凭证、`entity_state_logs` 并原子裂变返回 `{ orderId, timeslotIds, priceTierPoints }`）。
  - 对 M3A/M3D 仅依赖 `ScheduleHoldPort`（签名按 `(client, params)` 与 M3 TDD 严丝合缝，人工预占/日历操作过渡期 `isReady() === false` → `503 GUARD_NOT_READY`，自动续费「出单与预占」按 §4.2.3/§4.7 解耦）；对 M4 统一依赖 **`M4NotificationPort`**（对齐 [M4 TDD §4.1 / §9 #3](./m4_notification_center.md)，M4 上线前 `isReady() === false` 时记录结构化 `warn` 安全跳过发信，不阻断购课/续费主事务；上线后 `enqueueInTx` 同事务落盘并在 `COMMIT` 后幂等调用 `flushPostCommit`）。
- **1v1 学员受控检索与单学员选中核验解耦**：`CourseOrderService` 直接复用 `L1` `StudentProfileMapper`（仅按规范英文名前缀检索全校激活态 `ACTIVE` / `UNBOUND`，严禁返回完整 `contact_info`）与 `CourseOrderMapper`（查最近一笔 `status = 'PAID' AND order_kind = 'ONE_ON_ONE'` 订单）+ `MonitorProfileMapper` / `AdminAccountPort` 解析上次资金持有人显示名，**绝不跨入 `L3 scheduling/`**；M3A 快速录单选中具体学员后复用同一 `GET /orders/students/:studentId/verification-summary` 端点获取核验信息（见 [M3 TDD §4.4](./m3a_m3d_calendar_and_scheduling.md)）。
- 全部 SQL 仅出现在 `*Mapper`；Service / Workflow 只编排并通过 `executeTx` 共享同一 `client`。

### 4.2 核心状态机与关键业务时序

#### 4.2.1 购课单状态机（3 态，SSOT 见 [m2a §4.5.1](../prd/m2a_course_orders.md)）

```mermaid
stateDiagram-v2
    [*] --> PENDING_CONFIRM: 人工录入 / 周一 08:30 自动续费
    [*] --> PAID: M3A 2步合1步快速录单
    PENDING_CONFIRM --> PAID: 确认收款 (原子裂变 TS)
    PENDING_CONFIRM --> CANCELLED: 作废 / 家长暂不续费 / 逾期释放 / M1C解散 / M3D替代
    PAID --> PAID: 清退挂载 / 划转追溯 / 试课认领归集
    CANCELLED --> [*]
```

DB 枚举 `PENDING_CONFIRM | PAID | CANCELLED`，中文展示「待付款确认 / 已付款 / 已作废」由前端 `vue-i18n` 映射，`dream-core` 不含中文。

#### 4.2.2 确认收款：原子裂变 TS 与尾差吸收

```mermaid
sequenceDiagram
    participant C as Controller
    participant S as CourseOrderService
    participant OM as CourseOrderMapper
    participant IM as CourseOrderItemMapper
    participant TM as TimeslotMapper
    participant H as ScheduleHoldPort
    participant LM as EntityStateLogMapper
    C->>S: confirmPayment(actor, orderId, traceId)
    S->>S: executeTx(client)
    S->>OM: findByIdForUpdate(orderId, client)
    alt 已是 PAID
        S-->>C: 幂等返回当前状态 (不重复裂变)
    else 非 PENDING_CONFIRM
        S-->>C: 409 ORDER_STATE_CHANGED
    else 持有人/管理员校验失败
        S-->>C: 403 FORBIDDEN_NOT_HOLDER
    end
    S->>IM: listByOrderId(orderId, client)
    S->>S: 计算每行 TS 快照序列 (见 §4.3.2)
    S->>TM: bulkInsertUnscheduled(snapshots, client)
    S->>OM: markPaid(orderId, expectedVersion, client)
    opt 来源=AUTO_RENEWAL 且 ScheduleHoldPort.isReady()
        S->>H: convertHoldsToScheduled(client, { orderId, nowUtc8 }) (幂等, 0行HOLD安全返回0)
        H-->>S: 已过点 HOLD 周次 -> 保持待排
    end
    S->>LM: append(PENDING_CONFIRM->PAID, actor, reason)
    S-->>C: 提交; 提交后异步 M4 通知
```

要点：`SELECT ... FOR UPDATE` 锁订单行 + `UPDATE ... WHERE status='PENDING_CONFIRM' AND edit_version=$n` 双重条件；裂变任一步失败整体回滚，单据保持 `PENDING_CONFIRM`。对 `AUTO_RENEWAL` 单据：严禁以 `holdSkipReason IS NULL` 推断是否存在未释放 HOLD（M3D 固定位替代、部分释放等都会改写占格表），而是**始终以 `dream.teacher_slot_occupancies` 为唯一真相源**：当 `ScheduleHoldPort.isReady() === true` 时，通过 `hasActiveHolds(client, orderId)` 或直接执行幂等的 `convertHoldsToScheduled` / `releaseHolds`（无占格时安全返回 `0`）；仅当 `ScheduleHoldPort.isReady() === false`（M3A 尚未部署过渡期）时才跳过，绝不因预占 Port 未就绪而 `503` 回滚收款确认、作废或 `DECLINE_RENEWAL`。

#### 4.2.3 自动续费周一 08:30 与逾期释放（TaskRelay 驱动 · 出单与预占解耦）

```mermaid
sequenceDiagram
    participant TR as TaskRelay Cron (30 8 * * 1)
    participant W as dream-worker /internal/jobs/auto-renewal
    participant WF as AutoRenewalBatchWorkflow
    participant ARS as AutoRenewalService
    participant H as ScheduleHoldPort
    participant N as M4NotificationPort
    TR->>W: POST (x-task-relay-token, x-relay-scheduled-time)
    W->>W: verifyTaskRelaySignature + 以 scheduled-time 为逻辑日期
    W->>WF: run(logicalDate)
    WF->>ARS: listRenewalCandidates(logicalDate) (CycleAnchorCalculator 判第4周)
    loop 每个候选 (单候选独立事务 executeTx)
        WF->>ARS: extractNextCycleSlots + getEffectiveTierOnDate(teacherId, nextCycleStartUtc8, client)
        WF->>ARS: INSERT course_orders(暂置周日00:00兜底截止) ON CONFLICT DO NOTHING RETURNING id
        alt 幂等命中(0行返回, 同周期已有非作废单)
            WF-->>WF: 查询既有订单并跳过后续预占与发信 (COMMIT)
        else 新建订单且 H.isReady() 且 candidateSlots > 0
            WF->>H: reserveHolds(client, { orderId, slotKind, teacherId, ... }) (返回 { reservedSlots, skippedWeeks })
            WF->>ARS: 按实际 reservedSlots 重算最终 overdueCancelAt & holdSkipReason 后 UPDATE 同事务落盘
        else Port 未就绪 或 candidateSlots == 0
            WF->>ARS: 保持周日00:00截止 + 写 hold_skip_reason='HOLD_PORT_NOT_READY' 后 COMMIT
        end
        WF->>N: dispatch(首封账单/补约提醒) (仅新创建订单在提交后异步投递)
    end
    Note over TR,W: 每 10 分钟另一 Cron (*/10 * * * *) 扫描逾期:<br/>行锁 FOR UPDATE 复核 PENDING_CONFIRM:<br/>无凭证→CANCELLED + H.isReady()时 releaseHolds(幂等);<br/>已传凭证→豁免+急核标记+浅红卡
```

**出单与预占解耦与两步定界协议**：
1. `ScheduleHoldPort.isReady() === false`（M3A 尚未落地期间）时，人工改单带 `holdSlots` / 直接涉及日历格操作按 Fail-Closed 返回 `503 GUARD_NOT_READY`；但 `AutoRenewalBatchWorkflow` **必须跳过 `reserveHolds` 并写入 `hold_skip_reason = 'HOLD_PORT_NOT_READY'` 后正常提交 `PENDING_CONFIRM` 自动续费单**（保证候选取价、多数决与出单幂等在 M2 阶段真实可运行、可单测）。
2. **`reserveHolds` 与 `computeOverdueCancelAt` 严格顺序（修复周1冲突提前作废缺口）**：`teacher_slot_occupancies.renewal_order_id` 外键引用 `course_orders(id)`，且逾期截点必须基于**实际锁定成功的 `reservedSlots`**（例如第 1 周冲突跳过仅锁第 2 周时，应以第 2 周首节计算 `T-24h`，不能按候选第 1 周提前作废）。故单候选事务内先以 `0/4` 周日 `00:00:00 UTC+8` 作为初始 `overdue_cancel_at` 插入 `course_orders`（满足 `chk_auto_renewal_overdue` 与外键），紧接着调用 `reserveHolds`，再按真实返回值 `{ reservedSlots, skippedWeeks }` 执行 `computeOverdueCancelAt(reservedSlots, nextCycleMonday)`（若 `reservedSlots.length === 0` 则保留周日 `00:00` 且置 `hold_skip_reason = 'ZERO_FREE_WEEKS'`）并 `UPDATE dream.course_orders` 后一并 `COMMIT`。
3. **幂等 SQL 语义与并发布防**：续费单通过 `INSERT ... ON CONFLICT (renewal_target_key, renewal_cycle_start) WHERE source = 'AUTO_RENEWAL' AND status <> 'CANCELLED' DO NOTHING RETURNING id` 防重；若返回 0 行（Cron 重试或退避重跑命中），执行 `SELECT id FROM dream.course_orders WHERE renewal_target_key = $1 AND renewal_cycle_start = $2 AND source = 'AUTO_RENEWAL' AND status <> 'CANCELLED'` 幂等返回并**跳过**二次预占与二次发信。**避让**：离职日 `D`、班长交接冻结、老师模板休息的跳过规则全部在 `AutoRenewalService` 内以确定性函数实现并有单测覆盖。
4. **逾期 Cron 与 M3D 替代并发串行化**：10 分钟逾期扫描与 M3D `OrderDeductionPort.cancelOrderWithClient` 均强制先对订单执行 `SELECT ... FROM dream.course_orders WHERE id = $1 FOR UPDATE` 并校验 `status === 'PENDING_CONFIRM'`（且 `cancelOrderWithClient` 复核 `has_proof === false`），先提交者胜出并释放 HOLD/写流转日志，后提交者因状态已为 `CANCELLED` 静默跳过或抛出 `ORDER_STATE_CHANGED`，杜绝双重释放或重复日志。

#### 4.2.4 同家庭 FIFO 划转与 1v1 清退（共享 FIFO 锁序）

两者都对「同一学员、同价位档位 + 备课费标记 + 持有人」的待排 TS 取 `SELECT ... FOR UPDATE ... ORDER BY created_at ASC, id ASC`。**锁序协议**：先锁 `student_profiles` 行（升序按 id，划转时双方学员按 id 升序加锁防死锁），再锁 TS 行；订单行仅在需要写切片时按 `order_id` 升序加锁。可用节数不足则整事务回滚并返回 `409 INSUFFICIENT_UNSCHEDULED_LESSONS`。
- **跨持有人划转留痕**：划转日志 `detail_json` 逐切片强制记录 `{ orderId, holderAccountId, priceTierPoints, extraPrepFeePoints, count }`；主表仅存可空 `primary_holder_account_id`（跨多个资金持有人划转时置 `NULL`）。
- **划转后清退挂载展示**：A 单划出 2 节至同家庭 B 后，TS 的 `order_id` 仍指向 A 原单（[m2a §4.1b.4](../prd/m2a_course_orders.md)）；后续对 B 发起清退时，`credit_deduction_order_slices.order_id` 仍关联 A 原单，且 A 的 `GET /orders/:id` 切片视图附带展示该切片所属当前学员规范英文名（`deductedStudentNickname`）以保持资金闭环可追溯。

#### 4.2.5 1v1 购课录单学员受控搜索与选中核验时序（拆分防批量枚举）

```mermaid
sequenceDiagram
    autonumber
    actor Op as 班长 / 管理员
    participant UI as DreamDrawerSelect (M2A / M3A)
    participant API as OrdersController
    participant Svc as CourseOrderService
    participant SPM as StudentProfileMapper
    participant COM as CourseOrderMapper
    participant MPM as MonitorProfileMapper

    Note over UI: 默认列表仅加载操作人既有动态关联学员（无兜底）
    Op->>UI: 输入 >= 3 个字符规范英文名 (300ms 防抖)
    UI->>API: GET /api/dream/v1/orders/student-candidates?q={nickname}
    API->>Svc: searchStudentCandidates(q, actor)
    Svc->>SPM: searchOrderCandidatesByNickname(prefix, 10)
    Note over SPM: WHERE deleted_at IS NULL AND status IN ('ACTIVE','UNBOUND')<br/>AND LOWER(nickname) LIKE prefix||'%' LIMIT 10 (无 contact/holder)
    SPM-->>Svc: 最多 10 条 { id, nickname, status }
    Svc-->>UI: 200 OK { items } (候选行仅显规范英文名与状态)
    Op->>UI: 点击选中具体学员 studentId
    UI->>API: GET /api/dream/v1/orders/students/:studentId/verification-summary
    API->>Svc: getStudentVerificationSummary(studentId, actor)
    Svc->>SPM: findById(studentId) (校验未删除且非 ARCHIVED)
    Svc->>COM: findLatestPaidOneOnOneByStudent(studentId)
    Note over Svc: 仅取最近一笔 status='PAID' AND order_kind='ONE_ON_ONE'<br/>contact_info >4位脱敏为 '****'+末4位，<=4位全显
    opt 存在 PAID 记录且持有人非平台直收
        Svc->>MPM: findByAccountId(holderAccountId)
    end
    Svc-->>UI: 200 OK { studentProfileId, nickname, status, contactMask,<br/>lastPaidHolderType, lastPaidHolderName, isCrossMonitor }
    Note over UI: 表单核对区展示脱敏联系方式与上次持有人；<br/>若 isCrossMonitor=true 展示浅黄温和非阻断提醒（待收款确认后方解锁 M1A 明文）
```

---

### 4.3 核心算法与计算规约

#### 4.3.1 期望积分与强提校验（纯整数，零浮点）
```typescript
// expected = Σ lessonCount_i × (tierPoints_i + (hasExtraPrepFee ? 10 : 0))
function computeExpectedPoints(items: OrderItemInput[], hasExtraPrepFee: boolean): number
```
- 实收 `receivedPoints` 必须为正整数；「正式在读」1v1 实收 ≠ 期望需 `forceSubmit=true` 且 `forceReason` 1–200 字；「待认领试课」总节数受系统运营参数 `trial_order_max_lessons`（默认 `50`，可配 `1–100`）约束且禁止 `forceSubmit`；小班不计算期望、不校验改价。
- 价位 `tierPoints` 由服务端从 `price_tiers` 读取（客户端只传 `priceTierId`），严禁信任客户端传入积分数。

#### 4.3.2 TS 快照裂变与尾差吸收（纯函数 `fissionSnapshots`，可独立单测）
1. **无强提（实收 == 期望）**：每行每节 `total_points = tierPoints + prep`，`price_tier_points = tierPoints`，无尾差。
2. **强提改价**：单明细行 → `base = ⌊received ÷ N⌋`；多明细行 → 先按各行期望占比 `⌊received × rowExpected ÷ totalExpected⌋` 分配，余数并入**最后一行**；每行内前 `n-1` 节取 `⌊rowAlloc ÷ n⌋`，**末节吸收余数**。`price_tier_points` 与 `extra_prep_fee_points` 仍保持下单档位不变。
3. **小班**：`⌊总待上交 ÷ N⌋`，余数入末节；不写 `price_tier_points`。
4. **不变量（单测必断言）**：`Σ total_points == receivedPoints`；每节 `total_points >= 1`；若分摊结果出现 `0` 则拒绝提交（`ORDER_POINTS_TOO_LOW_FOR_LESSONS`）。

#### 4.3.3 请假软参考额度与划转后按单双过滤口径
`referenceLeaveQuota = ⌊effectiveLessonCount × 0.125⌋`（`effectiveLessonCount` = 仍归属该学员且非 `CANCELLED`、未划出的 TS 数）；**仅展示，不拦截任何请假**。聚合由以下双签名提供，不落库缓存：
- `TimeslotMapper.countEffectiveByOrder(orderId: string, studentProfileId: string, client?: PoolClient)`：**必须**同时过滤 `WHERE order_id = $1 AND student_profile_id = $2 AND status <> 'CANCELLED'`，防止同家庭 A→B 划转保留 `order_id` 后，原单仍将已转出给 B 的课次错误计入 A 的剩余有效节数或参考请假额度；
- `TimeslotMapper.countEffectiveByStudent(studentProfileId: string, client?: PoolClient)`：按 `WHERE student_profile_id = $1 AND status <> 'CANCELLED'` 聚合该学员全部有效课次（天然包含 B 从 A 单划入的 TS）。

#### 4.3.4 4 周多数决常规时段提取（`AutoRenewalService.extractNextCycleSlots`，纯函数）
输入：本轮第 1–4 周 `{teacher, weekday, startSlot, weekIndex, kind}` 记录（已剔除 `TEMP`，代课还原回原任老师）。
规则按序：① 覆盖周数 `>= 2` 保留；② `2 vs 2` 平票取后半轮（第 3–4 周）；③ 全不足 2 周按 4→3→2→1 回退最近活跃周；④ 第 3、4 周均无排期且此前已停止固定则返回空（不出单）。取价强制调用扩展后的 **`TeacherPricingQueryPort.getEffectiveTierOnDate(teacherId, nextCycleStartUtc8, client)`**（`nextCycleStartUtc8: string` 为 `YYYY-MM-DD`，按 `effective_date <= targetDateUtc8` 闭区间直接融合 `PENDING` 调价计划，不依赖 `dream-worker` `00:05` 物化进度），并补充「`effective_date` 当日且 Worker 尚未跑批」分歧单测。

#### 4.3.4a 自动续费逾期释放截点公式（含 `0/4` 全冲突分支）
- 存在至少 1 周可用预占（`freeWeeks.length > 0`）：
  - **1v1 固定位**：`overdueCancelAt = min(earliestReservedHoldStartAt - 24h, nextCycleMonday0100Utc8)`
  - **1vN 小班**：`overdueCancelAt = earliestReservedHoldStartAt - 24h`
- **`0/4` 全冲突无预占（`freeWeeks.length === 0`，对齐 PRD `§4.1a.5` & `AC-2A-11c`）**：
  - 1v1 与小班**均锁定 0 格预占并正常创建自动续费单**；
  - **`overdueCancelAt` 强制固定为「新轮首日前一日周日 `00:00:00 Asia/Shanghai`」**（临期二次催办为前一日周六 `00:00:00 Asia/Shanghai`），严禁为 `NULL`；建单逻辑与 DB `CHECK` 约束双层保证自动续费单 `overdue_cancel_at IS NOT NULL`。

#### 4.3.5 清退分组、FIFO 与退款积分求和
分组键 `(priceTierPoints, extraPrepFeePoints, holderId)`；组内按 `created_at ASC, id ASC` 取前 `n_i` 节；`refundPoints = Σ 被作废 TS.total_points`（逐节快照求和，天然吸收尾差与备课费）；`Σ n_i >= 1`；小班解散 `groupWriteOffPoints = Σ 被作废 TS 单节待上交快照`，并按原 `holder_id` 拆列。

### 4.4 核心 API 契约设计 (API Contracts & Zod Schemas)

统一前缀 `/api/dream/v1`；入参 Zod 在 Fastify 层 Fail-Fast，Service 层二次 `safeParse`（两道防线）；失败统一 `ApiError(英文消息, status, 'UPPER_CODE', fieldErrors?)`。

```typescript
// dream-core/src/modules/orders/orders.types.ts
export const OrderItemInputSchema = z.object({
  priceTierId: ShortIdSchema,                 // 12 位短 ID
  lessonCount: z.number().int().min(1).max(200),
});

export const CreateOneOnOneOrderSchema = z.object({
  studentProfileId: ShortIdSchema,
  intendedTeacherProfileId: ShortIdSchema.optional(),
  hasExtraPrepFee: z.boolean().default(false),
  items: z.array(OrderItemInputSchema).min(1).max(10),
  receivedPoints: z.number().int().positive(),
  forceSubmit: z.boolean().default(false),
  forceReason: z.string().trim().min(1).max(200).optional(),
  proofKeys: z.array(z.string().max(512)).max(5).default([]),
}).superRefine(/* forceSubmit 与 forceReason 成对；其余业务校验在 Service */);

export const CreateGroupOrderSchema = z.object({
  classId: ShortIdSchema,
  lessonCount: z
    .number()
    .int()
    .min(4)
    .max(200)
    .refine((n) => n % 4 === 0, 'Group order lessonCount must be a multiple of 4'),
  receivedPoints: z.number().int().positive(),
  linkedDissolvedClassId: ShortIdSchema.optional(),
  businessRemark: z.string().trim().max(200).optional(),
  proofKeys: z.array(z.string().max(512)).max(5).default([]),
});

export const CancelOrderSchema = z.object({
  reason: z.string().trim().min(1).max(200),
  expectedEditVersion: z.number().int().nonnegative(),
});

export const UpdateAutoRenewalOrderSchema = z.object({
  expectedEditVersion: z.number().int().nonnegative(),
  lessonCount: z.number().int().min(4).refine((n) => n % 4 === 0),
  receivedPoints: z.number().int().positive(),
  teacherProfileId: ShortIdSchema.optional(),          // 仅 1v1
  holdSlots: z.array(HoldSlotDraftSchema).max(40),     // M3D/M3A 草稿带回
  forceReason: z.string().trim().min(1).max(200).optional(),
});

export const ParentRenewalActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ATTACH_PROOF'), proofKeys: z.array(z.string()).min(1).max(5) }),
  z.object({ action: z.literal('REQUEST_ADJUST'), tags: z.array(AdjustTagEnum).min(1), note: z.string().trim().max(200) }),
  z.object({ action: z.literal('DECLINE_RENEWAL') }),
]);

export const ReallocateCreditsSchema = z.object({
  fromStudentProfileId: ShortIdSchema,
  toStudentProfileId: ShortIdSchema,
  groups: z.array(z.object({
    priceTierPoints: z.number().int().positive(),
    extraPrepFeePoints: z.union([z.literal(0), z.literal(10)]),
    lessonCount: z.number().int().min(0),
  })).min(1),                                           // 0 节行在 Service 中忽略；合计 >= 1
  remark: z.string().trim().min(1).max(200),
});

export const CreateCreditDeductionSchema = z.object({
  studentProfileId: ShortIdSchema,
  groups: z.array(DeductionGroupInputSchema).min(1),   // (tier, prep, holderId, lessonCount)
  financeRemark: z.string().trim().min(1).max(200),
  confirmNickname: z.string().trim().min(1),           // 双要素盲输
  confirmTotalLessons: z.number().int().positive(),
  proofKeys: z.array(z.string().max(512)).max(5).default([]),  // 管理员兜底必须 1–5
});

// 1v1 学员受控检索（≥3 字符触发，硬限 10 条，禁止反搜联系方式）
export const SearchOrderStudentCandidatesQuerySchema = z.object({
  q: z.string().trim().min(3).max(30),
});

export const StudentVerificationSummaryParamsSchema = z.object({
  studentId: ShortIdSchema,
});
```

| 方法 & 路径 | 角色 | 说明 |
|---|---|---|
| `GET /orders/student-candidates` | monitor/admin | Query `q`（`3–30` 字符）；按规范英文名前缀（忽略大小写）匹配全校 `ACTIVE` 与 `UNBOUND` 学员（含他人试课，排除 `ARCHIVED` 与软删除），**硬上限 10 条**；响应仅含 `{ items: [{ id, nickname, status }] }`，严禁返回 `contactInfo` / `realName` / `lastPaidHolder` |
| `GET /orders/students/:studentId/verification-summary` | monitor/admin | 仅在选中具体学员后请求（L4 `NetworkOnly`）；校验 `student_profiles` 未删除且 `status IN ('ACTIVE','UNBOUND')`（否则 `404 STUDENT_NOT_FOUND`）；返回 `{ studentProfileId, nickname, status, contactMask, lastPaidHolderType: 'MONITOR' \| 'PLATFORM' \| 'NONE', lastPaidHolderName, isCrossMonitor }`。**服务端脱敏**：`contactMask` 对 `>4` 位仅吐出 `'****' + last4`，`<=4` 位全部吐出；`lastPaidHolder` 仅取最近一笔 `status = 'PAID' AND order_kind = 'ONE_ON_ONE'`；`isCrossMonitor` 在 `actor.role === 'MONITOR'` 且存在历史持有人（`PLATFORM` 或其他 `MONITOR`）时为 `true` |
| `POST /orders/one-on-one`、`POST /orders/group` | monitor/admin | 建单（持有人 = 当前收款人；小班仅主理人/管理员；创建 `PENDING_CONFIRM` 不提前解锁 M1A 完整明文） |
| `GET /orders` | monitor/admin/parent | **Pattern C** 服务端分页（`status` 分段、`LIMIT/OFFSET`、300ms 防抖搜索）；家长端 `WHERE parent_account_id = request.user.id` 且小班单物理排除 |
| `GET /orders/:id` | 同上 | 详情（家长 DTO 脱敏：不含 `forceReason`、小班单 404） |
| `POST /orders/:id/confirm-payment`、`/cancel`、`/proofs` | 持有人/管理员 | 幂等确认；作废需 `expectedEditVersion` |
| `PUT /orders/:id/auto-renewal` | 持有人/主理人/管理员 | 改单 + 并发基线复核；若 `AUTO_RENEWAL` 1v1 改单切换 `teacherProfileId`，同一 `FOR UPDATE` 事务内**强制同步重算 `renewal_target_key = 1v1:${studentId}:${newTeacherId}`（29位）**及按新老师当日价位重算 `expected_points`，若命中 `uq_course_orders_auto_renewal` 唯一约束冲突（同周期同目标老师已有未作废自动续费单）则整体回滚并返回 `409 RENEWAL_TARGET_CONFLICT` |
| `POST /parent/orders/:id/renewal-action` | parent | 仅本人名下 1v1 自动续费待付款单 |
| `POST /orders/reallocations` | monitor/admin | 同家庭划转 |
| `GET /deductions/preview`、`POST /deductions` | monitor/admin | 清退预览 / 提交（双要素） |
| `GET /deductions/sync` | monitor/admin/parent | **Pattern D1** `(created_at, id)` Keyset 增量，返回 `{ items, nextCursor, hasMore, serverTime }`，冷启动 `90 天 / 2000 条` |
| `POST /files/upload-url`（复用） | — | `bizType = order_payment_proof / refund_proof`，PDF/图片 `<=10MB` |

#### 核心大写错误码字典（`dream-core` 英文 `ApiError` → 前端 `errors.<CODE>`）
`VALIDATION_FAILED`、`STUDENT_NOT_FOUND`、`ORDER_NOT_FOUND`、`ORDER_STATE_CHANGED`、`RENEWAL_TARGET_CONFLICT`、`FORBIDDEN_NOT_HOLDER`、`PRICE_CALCULATION_MISMATCH`、`FORCE_REASON_REQUIRED`、`TRIAL_ORDER_FORCE_SUBMIT_FORBIDDEN`、`TRIAL_ORDER_LESSON_LIMIT`、`ORDER_POINTS_TOO_LOW_FOR_LESSONS`、`CLASS_NOT_ORDERABLE`、`TEACHER_RESIGN_DATE_CONFLICT`、`PROOF_LIMIT_EXCEEDED`、`PROOF_DUPLICATE_KEY`、`INSUFFICIENT_UNSCHEDULED_LESSONS`、`REALLOCATION_TARGET_INVALID`、`DEDUCTION_FUTURE_SLOTS_BLOCKING`、`DEDUCTION_CONFIRM_MISMATCH`、`DEDUCTION_PROOF_REQUIRED`、`DEDUCTION_HOLDER_FORBIDDEN`、`HOLD_STATE_CHANGED`、`GUARD_NOT_READY`。

### 4.5 数据库存储与模型设计 (Database Modeling)

迁移脚本 `db-schema/migration_v010_m2_orders_and_deductions.sql`（同步合并入 `schema.sql`）。全部 `dream.` 前缀、`VARCHAR(12)` 短 ID、`TIMESTAMPTZ`、财务相关表**禁止物理删除**。

> **`dream.timeslots` 归属说明**：[TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 将 `timeslots` 划归 M3A。但 M2 确认收款即需写入待排 TS，故约定：**v010 先建 `timeslots` 的“资产与财务快照最小列集”（排课态列允许为 NULL）**，M3 TDD 以 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` 扩展排课列，不得改动快照列语义。该约定列入 §9 待确认事项。

```sql
-- 1. 购课单主表
CREATE TABLE IF NOT EXISTS dream.course_orders (
    id VARCHAR(12) PRIMARY KEY,
    order_kind VARCHAR(16) NOT NULL,                       -- ONE_ON_ONE | GROUP
    source VARCHAR(16) NOT NULL DEFAULT 'MANUAL',          -- MANUAL | AUTO_RENEWAL | QUICK_BOOKING
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING_CONFIRM', -- PENDING_CONFIRM | PAID | CANCELLED
    student_profile_id VARCHAR(12) REFERENCES dream.student_profiles(id),   -- 小班单为 NULL
    parent_account_id VARCHAR(12) DEFAULT NULL,            -- 试课认领前为 NULL；认领后归集
    class_id VARCHAR(12) REFERENCES dream.classes(id),     -- 仅小班单
    holder_account_id VARCHAR(12) NOT NULL,                -- 资金持有人（收款班长/平台），永久锁定
    intended_teacher_profile_id VARCHAR(12) REFERENCES dream.teacher_profiles(id),
    has_extra_prep_fee BOOLEAN NOT NULL DEFAULT FALSE,
    total_lessons INTEGER NOT NULL CHECK (total_lessons >= 1),
    expected_points INTEGER DEFAULT NULL,                  -- 小班为 NULL
    received_points INTEGER NOT NULL CHECK (received_points > 0),
    force_submit_reason VARCHAR(200) DEFAULT NULL,
    cancel_reason VARCHAR(200) DEFAULT NULL,
    negotiation_status VARCHAR(16) DEFAULT NULL,           -- PENDING_MONITOR | HANDLED
    negotiation_tags JSONB DEFAULT NULL,
    negotiation_note VARCHAR(200) DEFAULT NULL,
    has_proof BOOLEAN NOT NULL DEFAULT FALSE,
    renewal_cycle_start DATE DEFAULT NULL,
    renewal_target_key VARCHAR(32) DEFAULT NULL,           -- 固定规范: 1v1:${studentId}:${teacherId}(29位) / grp:${classId}(16位)
    overdue_cancel_at TIMESTAMPTZ DEFAULT NULL,
    hold_skip_reason VARCHAR(64) DEFAULT NULL,             -- HOLD_PORT_NOT_READY | ZERO_FREE_WEEKS（与备注字段隔离）
    linked_dissolved_class_id VARCHAR(12) DEFAULT NULL REFERENCES dream.classes(id),
    business_remark VARCHAR(200) DEFAULT NULL,
    edit_version INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_course_orders_kind CHECK (order_kind IN ('ONE_ON_ONE','GROUP')),
    CONSTRAINT chk_course_orders_source CHECK (source IN ('MANUAL','AUTO_RENEWAL','QUICK_BOOKING')),
    CONSTRAINT chk_course_orders_status CHECK (status IN ('PENDING_CONFIRM','PAID','CANCELLED')),
    CONSTRAINT chk_auto_renewal_overdue CHECK (source <> 'AUTO_RENEWAL' OR overdue_cancel_at IS NOT NULL),
    CONSTRAINT chk_course_orders_target CHECK (
      (order_kind = 'GROUP' AND class_id IS NOT NULL AND student_profile_id IS NULL)
      OR (order_kind = 'ONE_ON_ONE' AND student_profile_id IS NOT NULL AND class_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_course_orders_list ON dream.course_orders (status, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_course_orders_holder ON dream.course_orders (holder_account_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_course_orders_student ON dream.course_orders (student_profile_id, status);
CREATE INDEX IF NOT EXISTS idx_course_orders_parent ON dream.course_orders (parent_account_id, status, created_at DESC) WHERE parent_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_course_orders_pending ON dream.course_orders (source, overdue_cancel_at) WHERE status = 'PENDING_CONFIRM';
CREATE UNIQUE INDEX IF NOT EXISTS uq_course_orders_auto_renewal
ON dream.course_orders (renewal_target_key, renewal_cycle_start)
WHERE source = 'AUTO_RENEWAL' AND status <> 'CANCELLED';

-- 2. 1v1 价位明细行
CREATE TABLE IF NOT EXISTS dream.course_order_items (
    id VARCHAR(12) PRIMARY KEY,
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    line_no SMALLINT NOT NULL,
    price_tier_id VARCHAR(12) NOT NULL REFERENCES dream.price_tiers(id),
    price_tier_points INTEGER NOT NULL CHECK (price_tier_points > 0),
    lesson_count INTEGER NOT NULL CHECK (lesson_count >= 1),
    allocated_points INTEGER NOT NULL CHECK (allocated_points > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (order_id, line_no)
);

-- 3. 凭证附件（仅存私有 key）
CREATE TABLE IF NOT EXISTS dream.course_order_proofs (
    id VARCHAR(12) PRIMARY KEY,
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    object_key VARCHAR(512) NOT NULL CHECK (object_key LIKE 'private/dream/orders/proofs/%'),
    uploaded_by VARCHAR(12) NOT NULL,
    uploader_role VARCHAR(16) NOT NULL CHECK (uploader_role IN ('MONITOR','ADMIN','PARENT')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_course_order_proofs_key UNIQUE (order_id, object_key)
);
CREATE INDEX IF NOT EXISTS idx_course_order_proofs_order ON dream.course_order_proofs (order_id);

-- 4. 同家庭划转追溯
CREATE TABLE IF NOT EXISTS dream.course_order_reallocation_logs (
    id VARCHAR(12) PRIMARY KEY,
    from_student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    to_student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    primary_holder_account_id VARCHAR(12) DEFAULT NULL,    -- 单持有人划转冗余；跨多持有人置 NULL，逐切片 holder 存于 detail_json
    total_lessons INTEGER NOT NULL CHECK (total_lessons >= 1),
    detail_json JSONB NOT NULL,                            -- [{orderId, holderAccountId, priceTierPoints, extraPrepFeePoints, count}]
    remark VARCHAR(200) NOT NULL,
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_realloc_distinct CHECK (from_student_profile_id <> to_student_profile_id)
);

-- 5. TS 资产与财务快照最小列集（M3 以 ALTER 扩展排课列）
CREATE TABLE IF NOT EXISTS dream.timeslots (
    id VARCHAR(12) PRIMARY KEY,
    slot_kind VARCHAR(12) NOT NULL,                        -- ONE_ON_ONE | GROUP
    status VARCHAR(16) NOT NULL DEFAULT 'UNSCHEDULED',     -- UNSCHEDULED | SCHEDULED | COMPLETED | CANCELLED
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    student_profile_id VARCHAR(12) REFERENCES dream.student_profiles(id),
    class_id VARCHAR(12) REFERENCES dream.classes(id),
    holder_account_id VARCHAR(12) NOT NULL,                -- 永久锁定，不随排课/代课/划转变更
    price_tier_points INTEGER DEFAULT NULL,                -- 1v1 原价位档位（不可变）
    extra_prep_fee_points INTEGER NOT NULL DEFAULT 0,      -- 0 | 10（不可变）
    total_points INTEGER NOT NULL CHECK (total_points > 0),-- 单节实付/待上交快照（不可变）
    schedule_kind VARCHAR(8) DEFAULT NULL,                 -- FIXED | TEMP | NULL
    -- [注] is_hold 已按 §9 #12 方案 A 移除：未付款续费预占 HOLD 唯一真相源为 M3A dream.teacher_slot_occupancies(occupancy_kind='RENEWAL_HOLD')
    cancelled_reason VARCHAR(32) DEFAULT NULL,             -- DEDUCTION | CLASS_DISSOLVE | ABNORMAL_ROLLBACK
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_timeslots_kind CHECK (slot_kind IN ('ONE_ON_ONE','GROUP')),
    CONSTRAINT chk_timeslots_status CHECK (status IN ('UNSCHEDULED','SCHEDULED','COMPLETED','CANCELLED')),
    CONSTRAINT chk_timeslots_prep CHECK (extra_prep_fee_points IN (0,10)),
    CONSTRAINT chk_timeslots_target CHECK (
      (slot_kind = 'GROUP' AND class_id IS NOT NULL AND student_profile_id IS NULL)
      OR (slot_kind = 'ONE_ON_ONE' AND student_profile_id IS NOT NULL AND class_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_timeslots_fifo
ON dream.timeslots (student_profile_id, price_tier_points, extra_prep_fee_points, holder_account_id, created_at ASC, id ASC)
WHERE status = 'UNSCHEDULED' AND slot_kind = 'ONE_ON_ONE';
CREATE INDEX IF NOT EXISTS idx_timeslots_order ON dream.timeslots (order_id, status);
CREATE INDEX IF NOT EXISTS idx_timeslots_class ON dream.timeslots (class_id, status) WHERE class_id IS NOT NULL;

-- 6. 课次清退主台账（唯一终态 EFFECTIVE，只读）
-- 2026-12-09 异议功能下线：以下 dispute_* 列与 chk_deduction_dispute 为 migration_v010 历史保留列/约束；
-- 代码不再读写，INSERT 不显式写 dispute_status（依赖 DEFAULT 'NONE'）；不新增迁移、不 DROP、不回填。
CREATE TABLE IF NOT EXISTS dream.credit_deductions (
    id VARCHAR(12) PRIMARY KEY,
    deduction_kind VARCHAR(24) NOT NULL,                   -- ONE_ON_ONE_MANUAL | GROUP_CLASS_DISSOLVE
    student_profile_id VARCHAR(12) REFERENCES dream.student_profiles(id),
    class_id VARCHAR(12) REFERENCES dream.classes(id),
    source_tag VARCHAR(32) DEFAULT NULL,                   -- DISSOLVE_REFUND | DISSOLVE_CARRYOVER
    total_lessons INTEGER NOT NULL CHECK (total_lessons >= 1),
    total_points INTEGER NOT NULL CHECK (total_points >= 0),
    finance_remark VARCHAR(200) NOT NULL,
    detail_json JSONB NOT NULL,                            -- 逐节被作废 TS 与按 holder 拆列
    operator_account_id VARCHAR(12) NOT NULL,
    is_admin_fallback BOOLEAN NOT NULL DEFAULT FALSE,
    dispute_status VARCHAR(24) NOT NULL DEFAULT 'NONE',    -- 历史保留列（已废弃，代码不读写）
    dispute_note VARCHAR(200) DEFAULT NULL,                 -- 历史保留列（已废弃）
    dispute_raised_at TIMESTAMPTZ DEFAULT NULL,             -- 历史保留列（已废弃）
    dispute_resolved_by VARCHAR(12) DEFAULT NULL,           -- 历史保留列（已废弃）
    dispute_resolved_at TIMESTAMPTZ DEFAULT NULL,           -- 历史保留列（已废弃）
    dispute_deadline_at TIMESTAMPTZ DEFAULT NULL,           -- 历史保留列（已废弃）
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_deduction_kind CHECK (deduction_kind IN ('ONE_ON_ONE_MANUAL','GROUP_CLASS_DISSOLVE')),
    CONSTRAINT chk_deduction_dispute CHECK (dispute_status IN ('NONE','PENDING_MASTER_REVIEW','RESOLVED'))  -- 历史保留约束（已废弃）
);
CREATE INDEX IF NOT EXISTS idx_credit_deductions_keyset ON dream.credit_deductions (created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_credit_deductions_student ON dream.credit_deductions (student_profile_id, created_at ASC, id ASC);

-- 7. 1 主清退 ↔ 1..N 原购课单切片
CREATE TABLE IF NOT EXISTS dream.credit_deduction_order_slices (
    id VARCHAR(12) PRIMARY KEY,
    deduction_id VARCHAR(12) NOT NULL REFERENCES dream.credit_deductions(id),
    order_id VARCHAR(12) NOT NULL REFERENCES dream.course_orders(id),
    holder_account_id VARCHAR(12) NOT NULL,
    lesson_count INTEGER NOT NULL CHECK (lesson_count >= 1),
    points INTEGER NOT NULL CHECK (points >= 0),
    UNIQUE (deduction_id, order_id, holder_account_id)
);
CREATE INDEX IF NOT EXISTS idx_deduction_slices_order ON dream.credit_deduction_order_slices (order_id);

-- 8. 管理员兜底凭证
CREATE TABLE IF NOT EXISTS dream.credit_deduction_proofs (
    id VARCHAR(12) PRIMARY KEY,
    deduction_id VARCHAR(12) NOT NULL REFERENCES dream.credit_deductions(id),
    object_key VARCHAR(512) NOT NULL CHECK (object_key LIKE 'private/dream/refunds/proofs/%'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_credit_deduction_proofs_key UNIQUE (deduction_id, object_key)
);

-- 9. 状态流转只读时间轴（对齐 TECHNICAL_MODULE_ARCHITECTURE.md 统表名，M3 直接复用）
CREATE TABLE IF NOT EXISTS dream.entity_state_logs (
    id VARCHAR(12) PRIMARY KEY,
    entity_type VARCHAR(24) NOT NULL,
    entity_id VARCHAR(12) NOT NULL,
    from_status VARCHAR(24) DEFAULT NULL,
    to_status VARCHAR(24) NOT NULL,
    actor_account_id VARCHAR(12) DEFAULT NULL,             -- NULL 表示系统/定时任务
    reason VARCHAR(200) DEFAULT NULL,
    context_json JSONB DEFAULT NULL,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_entity_state_logs_entity ON dream.entity_state_logs (entity_type, entity_id, created_at ASC, id ASC);
```

**自动续费改单留痕**复用 `dream.audit_logs`（`module='M2A'`，`before_state/after_state` 存字段快照），不另建表。

```sql
-- 10. 增量索引迁移 migration_v017_m2a_student_search_verification.sql
-- 支撑 1v1 购课单 & M3A 快速录单 >=3 字符规范英文名前缀检索与上次已付款持有人 O(1) 回查
CREATE INDEX IF NOT EXISTS idx_student_profiles_nickname_prefix
ON dream.student_profiles (LOWER(nickname) text_pattern_ops)
WHERE deleted_at IS NULL AND status IN ('ACTIVE', 'UNBOUND');

CREATE INDEX IF NOT EXISTS idx_course_orders_student_paid_latest
ON dream.course_orders (student_profile_id, updated_at DESC, id DESC)
WHERE order_kind = 'ONE_ON_ONE' AND status = 'PAID';
```

- **Mapper 查询契约（SQL 严格收敛于 `*Mapper`）**：
  - `StudentProfileMapper.searchOrderCandidatesByNickname(prefix: string, limit = 10)`：转义 `%` / `_` / `\` 后执行 `LOWER(nickname) LIKE LOWER($1) || '%' ESCAPE '\'`，`WHERE deleted_at IS NULL AND status IN ('ACTIVE', 'UNBOUND')`，`ORDER BY LOWER(nickname) ASC, id ASC LIMIT LEAST($2, 10)`，仅投影 `id, nickname, status`；
  - `CourseOrderMapper.findLatestPaidOneOnOneByStudent(studentProfileId: string)`：`WHERE student_profile_id = $1 AND order_kind = 'ONE_ON_ONE' AND status = 'PAID' ORDER BY updated_at DESC, id DESC LIMIT 1`，仅返回 `{ id, holderAccountId }`。

**迁移验证 SQL（`TDD_STANDARDS.md §3` 第 8 项）**：
```sql
SELECT to_regclass('dream.course_orders'), to_regclass('dream.course_order_items'),
       to_regclass('dream.course_order_proofs'), to_regclass('dream.course_order_reallocation_logs'),
       to_regclass('dream.timeslots'), to_regclass('dream.credit_deductions'),
       to_regclass('dream.credit_deduction_order_slices'), to_regclass('dream.credit_deduction_proofs'),
       to_regclass('dream.entity_state_logs');                        -- 9 列均非 NULL
SELECT indexname FROM pg_indexes WHERE schemaname='dream' AND indexname IN
  ('uq_course_orders_auto_renewal','idx_timeslots_fifo','idx_credit_deductions_keyset',
   'idx_student_profiles_nickname_prefix','idx_course_orders_student_paid_latest'); -- 5 行
```
执行顺序：本地 `psql` 应用 `migration_v010` + `migration_v017` → 跑验证 SQL → 再启动 `dream-backend` / `dream-worker` 联调（Migration Sync Gate）。

### 4.6 前端、PWA 缓存与 UI 合规 (`dream-frontend`)

- **页面与原型对位**：`views/monitor/orders/*`、`views/parent/orders/*`、`views/admin/orders/*` 严格对位 `prototype/m2a_course_orders.html` 与 `prototype/m2b_refund_orders.html`；编码前先读 [DESIGN.md](../../DESIGN.md) §7–§8 与 [GLOSSARY.md](../GLOSSARY.md)。
- **组件**：建单/改单/收款/划转/清退一律使用 `DreamBottomSheet` / `DreamModal` / `DreamDrawerSelect` / `DreamFormInput` / `DreamButton`；视图内禁止手写 `fixed inset-0`；100% Tailwind；收尾前跑 `npm run audit:ui --workspace=@topeetop/dream-frontend`。
- **表单错误隔离与 1v1 学员受控检索核验**：提交失败用 `parseApiFormError` 拆分 `modalError`（弹窗内顶部）与 `fieldErrors`（字段下方），不得使用页面级 Toast 代替；学员/老师/班级选择使用 `DreamDrawerSelect`（显示规范英文名等，不暴露 12 位 ID）。1v1 学员选择器默认列表仅展示当前操作人的动态关联学员（`GET /monitor/students` 或 `GET /admin/students`），**不做全校兜底**，无关联学员时展示空态引导；搜索框支持输入规范英文名异步检索（扩展 `DreamDrawerSelect` 异步搜索槽/事件，本地校验 `< 3` 字符不发请求并显示字数提示，$\ge 3$ 字符经 `300ms` 防抖请求 `GET /orders/student-candidates?q=...`，最多渲染 `10` 条，候选行仅显规范英文名与在读/试课徽标）；**选中具体学员后**，**L4 `NetworkOnly`** 立即请求 `GET /orders/students/:studentId/verification-summary` 并在选择器下方展示只读核对信息卡（脱敏联系方式后四位 + 上次已付款资金持有人），当 `isCrossMonitor === true` 时渲染浅黄温和非阻断提醒（不禁用提交按钮）。
- **纯积分文案**：全界面仅「积分」，禁止「元 / 人民币 / ¥」；错误码走 `errors.<CODE>`。
- **缓存分档**：
  - 购课单列表 → **Pattern C**（服务端分页，300ms 防抖搜索），在途单据 **L4 `NetworkOnly`**；
  - 课次清退记录 → **Pattern D1** `(created_at, id)`，L3 IndexedDB 分区 `[accountId, roleScope, storeKey]`，`90 天 / 2000 条`，离线只读并显示“离线只读 · 已同步至 …”状态条；
  - 确认收款、作废、划转、清退提交、凭证上传 → **L4 `NetworkOnly`**，离线置灰并 Toast 提示；
  - 价位字典 → L2 + 服务端整点分钟缓存（`minuteBucket` + single-flight，禁止 `setInterval`）。
- **凭证**：浏览器 Canvas 等比缩放至最大宽 `1024px` 导出 WebP（PDF 限 `<=10MB` 且校验 MIME），经 S3 预签名 `PUT` 直传；读取凭证走 `/files/read-url` 并校验归属（60–300s 短时效），**严禁公开域名**。

### 4.7 异步任务、定时与通知

| 任务 | 机制 | 规格 |
|---|---|---|
| 周一自动续费出单 | `cron-jobs.json`（`cron-scheduler-server`），`30 8 * * 1` | `timezone: 'Asia/Shanghai'`；`dream-worker` 经 `verifyTaskRelaySignature` 验签，以 `x-relay-scheduled-time` 为逻辑日期；单候选独立事务，失败不影响其余 |
| 临期催办 / 逾期作废 / 豁免急核 | `cron-jobs.json`（`cron-scheduler-server`），`*/10 * * * *` | 逾期截点详见 §4.3.4a：基于 `reserveHolds` **实际返回 `reservedSlots`** 计算（有预占时 1v1 取 `min(earliestHoldStart-24h, 新轮周一 01:00 UTC+8)`、小班 `T-24h`；`reservedSlots` 为空即 `0/4` 全冲突或 Port 未就绪时均取「新轮首日前一日周日 `00:00:00 UTC+8`」，临期催办为周六 `00:00 UTC+8`）；事务内先 `FOR UPDATE` 锁单复核仍 `PENDING_CONFIRM` 且无凭证才作废，当 `ScheduleHoldPort.isReady()` 时幂等调用 `releaseHolds` |
| 通知与 Email | `M4NotificationPort`（`enqueueInTx` + `flushPostCommit`，`DeliveryClient` fire-and-forget） | M4 站内卡与主事务同事务落盘（`PENDING_DISPATCH`）；SSE 与 Email 在**事务提交成功后**经 `flushPostCommit` 异步投递（SSE 走 `SseHub`，Email 经 `DeliveryClient` 直发 delivery-server；及 5m 对账扫描兜底；M4 落地前过渡期桩记录 warn 跳过）；小班单严禁向任何家长发送 |

严禁 `node-cron`、`setInterval`、裸定时器。

---

## 5. 风险评估与规避措施 (Risks & Mitigation)

| 风险 | 影响 | 概率 | 规避措施 |
|---|---|---|---|
| 确认收款 / 作废 / 改单 / 逾期释放并发竞争同一订单 | 高 | 高 | `FOR UPDATE` + `WHERE status AND edit_version` 条件更新；失败整体回滚返回 `ORDER_STATE_CHANGED`；逾期批处理静默跳过已流转单 |
| 尾差/强提分摊导致 `Σ TS ≠ 实收` 或出现 0 积分节次 | 高 | 中 | `fissionSnapshots` 纯函数 + 属性测试（随机节数/价位断言恒等式）；0 值拒绝落盘 |
| 划转与清退并发争抢同批待排 TS、双学员加锁死锁 | 高 | 中 | 统一锁序（学员按 id 升序 → TS FIFO → 订单按 id 升序）；不足则整事务回滚 |
| 自动续费重复出单（Cron 重试 / 退避重跑） | 中 | 中 | `uq_course_orders_auto_renewal` 部分唯一索引 + `ON CONFLICT DO NOTHING RETURNING id`（返回 0 行即查询已有单并跳过预占/发信）；单候选独立事务 |
| M1C 小班建单 / 解散 / 回退 TOCTOU | 高 | 中 | 建单前经 `ClassOrderLockPort.lockForOrder` 持 `FOR UPDATE` 行锁校验并置 `has_ever_ordered=TRUE`；回退经 `reconcilePhase1IfNoOrders` 持 `FOR UPDATE` 自行复核订单数/TS 全 0；`dissolveEarly` 互斥锁 |
| 逾期 Cron 与 M3D 替代并发释放同一续费单 | 中 | 中 | 两者均先执行 `SELECT ... FROM dream.course_orders WHERE id = $1 FOR UPDATE` 并校验 `status='PENDING_CONFIRM'`，先提交者释放 HOLD 并记日志，后者互斥跳过/409 |
| 下游 M3A/M4 未就绪时误放行守卫或误卡死出单 | 高 | 中 | 人工直接操作日历/预占时 `ScheduleHoldPort.isReady()===false` → `503 GUARD_NOT_READY`；自动续费依 §4.2.3 解耦跳过预占仍落单并记 `hold_skip_reason`；`M4NotificationPort.isReady()===false` 时记 `warn` 跳过通知不阻断主事务；Wave A 4 项守卫待真实表适配器接入后置 `true` |
| 非关联班长借 1v1 搜人枚举全校联系方式后四位或提前解锁 M1A 明文 | 高 | 中 | 强制 `>= 3` 字符触发 + `LIMIT 10`；拆分 `/student-candidates`（零 PII）与 `/students/:id/verification-summary`（单学员实时脱敏 `****`+末4位，禁入 L3 缓存）；修正 M1A `hasMonitorDynamicAccess` 禁止 `PENDING_CONFIRM` 单提前解锁明文 |
| 家长端泄露强提原因 / 小班单 / 他人凭证 | 高 | 低 | 服务端 DTO 裁剪；家长 SQL 强制 `parent_account_id = request.user.id` 且 `order_kind='ONE_ON_ONE'`；私有凭证读取经归属校验 |
| 管理员兜底清退被滥用 | 中 | 低 | 强制 1–5 个凭证 + 双要素盲输 + 原持有人及永久主管理员双通知 + 审计留痕；异议争议转线下 |

---

## 6. 实施与交付计划 (Implementation Plan)

建议分 5 个可独立评审、可独立回滚的任务（对应 `subagent-driven-development`，每任务含实施 + Reviewer 复核）：

1. **Task 1 · DB + 跨模块前置 Port + Mapper**：`migration_v010`（含移除死字段 `timeslots.is_hold` 按 §9 #12 确认）、`schema.sql` 同步、9 张表的 Mapper（DI + 白盒单测 + `TimeslotMapper.countEffectiveByOrder(orderId, studentId)` 双过滤单测）、M1C 新增 `ClassOrderLockPort`/`Adapter`（`FOR UPDATE` 锁协议）、M1B 扩展 `TeacherPricingQueryPort.getEffectiveTierOnDate(teacherId, targetDateUtc8: string, client?)`（闭区间 `effective_date <= targetDateUtc8` + `effective_date` 当日 Worker 未跑分歧单测）、验证 SQL。
2. **Task 2 · 订单核心**：`orders.types.ts`（含小班 `lessonCount % 4`）、`fissionSnapshots` / `computeExpectedPoints` 纯函数与属性测试、`CourseOrderService`（建单与 `ClassOrderLockPort`、改单切老师重算 `renewal_target_key`（29位）与 `409 RENEWAL_TARGET_CONFLICT`、确认收款、作废与回退、凭证去重、`OrderDeductionPort.createPaidTempOrderAndMintTimeslots` 服务端派价与持有人派生）。
3. **Task 3 · 划转与清退**：`CreditReallocationService`（跨持有人 slice 记录）、`CreditDeductionService`（预览、双要素、兜底）、`ClassDissolveWorkflow` 伴生清退接线、**M1A [TrialStudentService](../../dream-core/src/modules/student/TrialStudentService.ts) 改造注入 `TrialClaimOrderPort` 在 `runTx` 内传递 `client` 回填 `parent_account_id`（同步更新 M1A TDD）**与 Wave A 4 个守卫的真实适配器。
4. **Task 4 · 自动续费**：`AutoRenewalService`（多数决纯函数 + 基于 `reservedSlots` 的 `computeOverdueCancelAt` 与 `0/4` 周日 `00:00` 截点 + `getEffectiveTierOnDate`）、`AutoRenewalBatchWorkflow`（两步定界 + `ON CONFLICT DO NOTHING RETURNING id` 幂等跳过 + `FailClosedScheduleHoldStub` 下解耦出单验证）、`dream-worker` 两个 Cron（与 M3D 并发 `FOR UPDATE` 序列化）及内部任务路由；*注：真实日历 `HOLD` 预占与释放在 M3A TDD 落地接线后验收端到端*。
5. **Task 5 · 路由与前端**：`orders.routes.ts`（含 A→B 划转后清退切片详情展示）、`dream-frontend` 页面与 i18n、Pattern D1 同步、`audit:ui`。
6. **Task 6（增量）· 1v1 学员受控检索与选中核验闭环**：`migration_v017` 增量索引、`StudentProfileMapper.searchOrderCandidatesByNickname` 与 `CourseOrderMapper.findLatestPaidOneOnOneByStudent`、`CourseOrderService` 脱敏与上次持有人解析（含 DI 白盒单测覆盖 `<=4` 位全显、`>4` 位 `****` 脱敏、`PLATFORM` / `MONITOR` / `NONE` 三态）、`GET /orders/student-candidates` & `GET /orders/students/:studentId/verification-summary`、`DreamDrawerSelect` 异步搜索与 `OrdersView.vue` 核对区 + 跨班长温和提醒。

每个任务完成门槛：对应包 `npm test`、`npm run build` 通过，并完成 §8 自检。**分支建议**：属中大型功能，请先建 `feat/m2-orders-and-deductions` 分支再编码。

---

## 7. 生产防线：安全、监控与回滚预案 (Production Readiness)

### 7.1 安全与合规设计（对齐 `TDD_STANDARDS.md §3` 九项）
1. **IDOR**：所有读写以 `request.user.id` 解析的角色 + 资源归属过滤：持有人/管理员才能收款、作废、改单、划转、清退；只读面向持有人、管理员及学员关联老师的负责班长；家长仅本人名下 1v1 单；小班单仅主理人/管理员。
2. **高危操作二次验活**：建单、确认收款、作废、划转、清退全部叠加 `verifyActiveAccount`；永久主管理员专属动作使用 `requirePermanentMasterAdmin`。
3. **事务与锁**：资金/资产写入统一 `executeTx` + `SELECT ... FOR UPDATE`，状态条件更新，幂等重复确认。
4. **无测试后门**：不提供跳过校验的 header / env 开关。
5. **PII 与日志**：DTO 与日志仅出现规范英文名，不含手机号/邮箱明文；`GET /orders/student-candidates` 零联系方式/持有人字段；`GET /orders/students/:studentId/verification-summary` 服务端按 `>4` 位脱敏为 `'****'+last4`、`<=4` 位全显（禁止 API 下发完整 `contact_info`），且 `PENDING_CONFIRM` 单据不提前解锁 M1A 完整明文；日志按敏感字段清单深拷贝脱敏；`trace_id` 透传至流转日志与 `audit_logs`。
6. **私有凭证**：`private/dream/orders/proofs`、`private/dream/refunds/proofs` 仅存相对 key；读取经 `FileAccessGuardPort` 校验资源归属，短时效预签名。
7. **账号查找**：本模块不新增邮箱或手机号反查接口；选择学员/老师/班级一律用档案级 `DreamDrawerSelect`（1v1 学员仅支持 `>=3` 字符规范英文名前缀搜索）。
8. **迁移版本**：`migration_v010` + `migration_v017` 与验证 SQL（见 §4.5）。
9. **前端错误隔离**：`modalError` + `fieldErrors` + `parseApiFormError`，见 §4.6。

### 7.2 监控、告警与回滚预案
- **黄金指标**：确认收款耗时与失败率、`ORDER_STATE_CHANGED` / `INSUFFICIENT_UNSCHEDULED_LESSONS` 突增、自动续费 Job 候选数/出单数/跳过数/失败数、逾期扫描作废数与豁免急核数、清退 `isAdminFallback` 占比、`GUARD_NOT_READY` 频次、Σ 快照恒等式校验失败（应恒为 0）。
- **告警**：Σ 恒等式失败或自动续费 Job 连续两次失败即时告警。
- **回滚预案**：保留 `migration_v010` 表与流转日志（财务凭据，严禁 `DROP TABLE`）；故障时回滚 `dream-backend` / `dream-worker` / `dream-frontend` 镜像，并在 `cron-scheduler-server` 暂停两个 Cron；已落盘订单与 TS 只读保留，由人工经 M2B 流程处理。

---

## 8. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 本地规范领域 | 审计红线与标准 | 本方案对位情况 | 判定 |
|---|---|---|---|
| **分层与 Mapper 隔离** | C-S-M；一表一 Mapper；DI；跨模块写收敛 L5 | 9 张表各有 Mapper；解散/续费/认领收敛 L5；对 M3/M4 仅依赖 Port | 通过 |
| **ID 与 Schema** | `dream.` 前缀；`VARCHAR(12)` 短 ID；财务表不物理删 | 全部 DDL 满足；`generateShortUuid()`；无 `deleted_at` 软删（财务只读留存） | 通过 |
| **缓存选型** | 列表 C/D 分档；写操作 L4；整点分钟缓存 | 订单 Pattern C；清退 Pattern D1；写全 L4；价位字典整点分钟缓存 | 通过 |
| **异步与定时** | 统一 TaskRelay V2 + `cron-scheduler-server`；禁 `node-cron`/`setInterval` | 两个 Cron 静态登记于 `cron-jobs.json`；Email 提交后经 `DeliveryClient` 直发 | 通过 |
| **文件与媒体** | S3 预签名 PUT；私有凭证不走公开域名 | 复用 `order_payment_proof` / `refund_proof`；key 前缀 CHECK 约束 | 通过 |
| **安全与语言中立** | IDOR、验活、`dream-core` 零中文 | 英文 `ApiError` + 大写错误码；家长 DTO 裁剪 | 通过 |
| **前端规范** | 100% Tailwind；复用 `components/ui`；`audit:ui` | 见 §4.6 | 通过（待编码后以 `audit:ui` 实测） |
| **业务红线** | 资金持有人永久锁定；财课分离；纯积分 | TS `holder_account_id` 不随划转/排课变更；清退/划转保持五项快照 | 通过 |

---

## 9. 待定事项、假设与待拍板决策 (Open Questions & Decisions)

### 已确认假设 (1–5)
1. **`timeslots` 建表归属（已确认）**：v010 建“快照最小列集”，M3 TDD 再 `ALTER` 扩展排课列，且本次状态流转表同步采用架构名 `dream.entity_state_logs`。
2. **命名对齐（已确认）**：本文采用 `PENDING_CONFIRM / PAID / CANCELLED`；既有 [m1a](./m1a_student_profile.md) / [m0_m4](./m0_m4_realtime_badges_and_sse.md) TDD 中的旧列名/枚举字样在下游接线时同步统一。
3. **M3A `ScheduleHoldPort` 契约（已与 M3 TDD 对齐）**：提供 `isReady / hasActiveHolds(client, orderId) / reserveHolds(client, params) -> { reservedSlots: ReservedHoldSlot[], skippedWeeks: number[] } / releaseHolds(client, orderId, reason) / convertHoldsToScheduled(client, { orderId, nowUtc8 })`，签名完全以 [M3 TDD §4.1](./m3a_m3d_calendar_and_scheduling.md) 为准；`releaseHolds` / `convertHoldsToScheduled` 均以 `dream.teacher_slot_occupancies (occupancy_kind = 'RENEWAL_HOLD')` 为唯一真相源且保持 0 行安全幂等。
4. **请假软参考额度**：仅展示不拦截，由 `TimeslotMapper.countEffectiveByOrder(orderId, studentProfileId)` 与 `countEffectiveByStudent(studentProfileId)` 实时聚合不落库。
5. **家长 `parent_account_id` 归集（已对齐）**：M1A 真实试课认领服务 [TrialStudentService](../../dream-core/src/modules/student/TrialStudentService.ts) 注入 `TrialClaimOrderPort`，在试课转正 `runTx` 事务内传入 `client` 同事务回填 `parent_account_id`，原 `holder_account_id` 不变（详见决策 #10）。

### 已拍板跨模块决策 (6–12 · 两轮红队已全部按方案 A 定稿)
6. **[红队 R1 ①] 小班首单原子锁定 `has_ever_ordered` 与阶段 ②→① 回退架构（已拍板 · 方案 A）**：在 `classes/` 新增可写 **`ClassOrderLockPort`**（`lockForOrder` 在调用方共享事务上 `FOR UPDATE` 锁 `classes` 行直至提交，`reconcilePhase1IfNoOrders` 同样 `FOR UPDATE` 复核全 0）+ `ClassOrderLockAdapter`，由 `CourseOrderService` 依赖倒置调用，彻底不破坏 `L3 orders/` 禁 `import L2 classes/` 的无环红线。
7. **[红队 R1 ②] 自动续费新轮首日取价 `TeacherPricingQueryPort` 扩展（已拍板 · 方案 A）**：在 M2 Task 1 前置扩展 M1B 的 `TeacherPricingQueryPort`，新增 `getEffectiveTierOnDate(teacherId, targetDateUtc8: string, client?): Promise<{ tierId, points } | null>`（闭区间 `effective_date <= targetDateUtc8` 合并 `PENDING` 调价计划），从根上避免 `00:05` Worker 滞后错价且直出 `price_tier_id`。
8. **[红队 R1 ③] M3A 未落地前 `ScheduleHoldPort` 未就绪时的自动续费语义（已拍板 · 方案 A）**：确立「出单与预占解耦」——M3A 未上线期间允许自动续费跳过 `reserveHolds`（记录 `hold_skip_reason = 'HOLD_PORT_NOT_READY'`）照常提交待付款订单与通知，且确认收款/暂不续费对无 HOLD 单据放行不 503；Phase 2 实测验收纯函数与出单闭环，M3A 上线后再验收真实 `HOLD` 端到端。
9. **[红队 R1 §二.3] 状态流转表命名对齐（已拍板 · 方案 A）**：采用 [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md#L119) 既有规范表名 `dream.entity_state_logs`（`EntityStateLogMapper`），在 `migration_v010` 建表并由 M3 复用。
10. **[红队 R2 ①] M1A `TrialStudentService` 试课认领跨模块原子回填接线模式（已拍板 · 方案 A）**：在 M2 Task 3 改造现有 [TrialStudentService](../../dream-core/src/modules/student/TrialStudentService.ts) 构造函数注入可选 `TrialClaimOrderPort`；其 `claimByEmail` / `selfClaim*` 在既有的 `runTx(async client => ...)` 事务末尾判断 `if (this.trialClaimOrderPort?.isReady())` 后传入同一 `client` 回填 `course_orders.parent_account_id`（M2 上线前 `isReady()` 为 `false` 保持 Wave A 既有单测与认领 100% 兼容，接线后 Fail-Closed），零破坏既有调用入口。
11. **[红队 R2 ②] M3A「2 步合 1 步快速录单」`holder_account_id` 与派价服务端派生规则（已拍板 · 方案 A）**：`price_tier_id` 与 `received_points = slotCount × effectiveTierPoints` 严格由服务端经 `TeacherPricingQueryPort.getEffectiveTierOnDate` 派生；`actorRole === 'MONITOR'` 时 `holderAccountId = actorAccountId`，**`actorRole === 'ADMIN'` 时通过 `AdminAccountPort` 统一锁定为平台唯一「永久主管理员」`account_id`**，平台直收不分散至普通管理员账号。
12. **[红队 R2 ④] `dream.timeslots.is_hold` 冗余列移除（已拍板 · 方案 A）**：直接在 `migration_v010` DDL 中移除 `timeslots.is_hold` 列，100% 收敛至 `dream.teacher_slot_occupancies(occupancy_kind='RENEWAL_HOLD')` 单一真相源（已同步对齐 [M3 TDD §4.2.2 / §9 #3](./m3a_m3d_calendar_and_scheduling.md)）。
