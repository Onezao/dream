/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M2A / M3D / M3A 1v1 先排课预占（确认收款生效）与同价位课次复用

| 字段 | 值 |
|---|---|
| Tech Lead | Lyon |
| 关联 PRD | [BUSINESS_RULES.md](../BUSINESS_RULES.md) §1.3 / §3.1 / §3.2 / §4.2 / §5；[m2a_course_orders.md](../prd/m2a_course_orders.md) §4.1c / §4.5 / AC-2A-35～39；[m3d_course_scheduling.md](../prd/m3d_course_scheduling.md) §3.2 / §4.2～4.4 / §4.7 / AC-3D-27～30；[m3a_calendar_grid.md](../prd/m3a_calendar_grid.md) §4.1 / §4.8.2 / §4.10 / AC-3A-34～36；[m4b_notification_templates.md](../prd/m4b_notification_templates.md) §4.3；[operations_reports.md](../prd/operations_reports.md) §4.5.3 / §4.5.5 |
| 关联 TDD | [m2_orders_and_deductions.md](./m2_orders_and_deductions.md)；[m2_auto_renewal_chain.md](./m2_auto_renewal_chain.md)；[m2a_renewal_reschedule.md](./m2a_renewal_reschedule.md)；[m3a_m3d_calendar_and_scheduling.md](./m3a_m3d_calendar_and_scheduling.md)；[m3d_batch_undo_and_fixed_rollback.md](./m3d_batch_undo_and_fixed_rollback.md)；[m4_notification_center.md](./m4_notification_center.md)；[operations_reports.md](./operations_reports.md) |
| 数据库迁移版本 | `db-schema/migration_v021_m2a_m3d_pre_schedule_hold.sql` |
| 状态 | Ready for Approval（已完成 Red-Team 全量收口） |
| 创建 / 更新日期 | 2026-12-25 |

---

## 1. 上下文与问题定义 (Context & Problem Statement)

### 1.1 现状与痛点
当前 Dream 平台的 1v1 排课体系要求必须「先在 M2A 录入购课单并确认收款裂变待排课次 → 再到 M3D/M3A 选格排课」（或经 M3A 空闲格抽屉在已确认收款前提下执行「2 步合 1 步」直约临时课）；仅有周一 08:30 自动续费具备「先挂日历预占 `RENEWAL_HOLD` + 生成待付款确认单 → 确认收款转正式排课」能力。

实际教务场景中存在两个高频阻塞痛点：
1. **难先锁老师档期、难先算实排节数**：班长与家长商定新固定位或临时课时，需要先把老师实际可用时段占住并精确跳过冲突周算出总节数（如 4 周实通 7 节）后再报价收款，现行「先收费再排课」导致频繁多收少排或协商期间档期被抢。
2. **已有同价位残余课次割裂**：学员手里还剩 $K$ 节同价位待排课次、本次需排 $M$ 节（$M > K$）时，现有校验直接阻断选格，班长被迫手工算缺口、另开一单、等收款后再重进课表重选。

### 1.2 架构设计目标
本方案严格沿用现有 **TS 恒 4 态中枢**、**资金持有人锁定铁律**、**`dream.teacher_slot_occupancies` 30 分钟独占锁底盘**与 **TaskRelay V2 + `cron-scheduler-server` 异步调度基线**，以最小 schema 增量实现：
- **1v1 人工先排课预占（固定位 + 临时课）**：仅限目标授课老师所属负责班长与平台管理员发起，支持纯预占（$K=0$）与**方案 A + 方式 1 混合排课**（默认优先消耗最早 $K$ 节同价位待排 TS 正式落位，并支持提交时关闭该选项改为全部 $M$ 节纯预占）；统一取**首节预占日期的老师生效价位**计价且**严禁单次横跨老师待生效调价日**。
- **唯一确认收款生效、老师端虚线透视与 `<3h` 缓冲防突袭**：预占期绝不提前生成 TS、绝不发老师通知；老师端周课表统一呈虚线微卡片显示**学员规范英文名 + 【预】**（物理隐藏订单/积分/家长信息、只读禁加开与禁请假，避免老师误判外出空堂）；仅当资金持有人班长或管理员点击【确认收款】时转为正式排课并合并通知老师（确认时距开课 `< 3h` 的临近格默认转入待排池，仅勾选“已与老师确认可按时上课”后转正）。
- **差异化逾期自动作废与 `已传凭证待核` 豁免急核**：复用现有 `dream:poll-leave-and-hold`（10 分钟）与 `dream:renewal-t24h-reminder`（30 分钟）周期任务 + TaskRelay 单次延迟任务（催办与通知去重键彻底脱钩 `renewal_target_key`/`renewal_cycle_start`，改由 `order.id` 独立路由），实现固定位 `min(created_at + 48h, T - 24h)` 与临时课 `T - 3h` 精准释放。

---

## 2. 范围界定 (Scope)

### 2.1 本期范围内 (In Scope)
1. **数据库迁移 (`migration_v021`)**：扩展 `dream.course_orders`（新增 `source = 'PRE_SCHEDULED'`、`pre_schedule_kind` 及纯预占幂等键 `idempotency_key` 局部唯一索引）、扩展 `dream.teacher_slot_occupancies`（新增 `occupancy_kind = 'PRE_SCHEDULE_HOLD'` 及局部索引）、扩展 `dream.schedule_batch_tasks`（新增 `pre_scheduled_order_id`）。
2. **排课与混合提交引擎 (`dream-core` / `dream-backend`)**：扩展 `POST /api/dream/v1/scheduling/batches` 支持 1v1 固定位与临时课的纯预占及方式 1 混合提交（含可选关闭开关、首节生效价位取价、禁跨调价日与同师防重提醒，供 M3D Step 2 与 M3A 空闲格代约抽屉统一复用）。
3. **预排订单全生命周期 (`CourseOrderService` / `ScheduleHoldService`)**：确认收款转正式排课（区分 `FIXED`/`TEMP` + `<3h` 临近格防突袭缓冲 + 确认后合并通知老师 + 过点入待排池）、确认前改单穿透课表（保留原 48h 上限）、家长上传打款凭证与取消预占（混合单二次确认显性提醒前 $K$ 节仍在课表）、作废与逾期释放。
4. **日历多端渲染与守卫 (`CalendarGridService` / `SlotOverrideService`)**：老师端统一返回虚线微卡片 DTO（仅含学员规范英文名 + 预占课型，物理剥离单号/积分/家长信息，且 `SlotOverrideService` 同步拦截老师加开/请假）；班长/管理员/家长端呈现虚线预占与抽屉跳转；学员自身冲突检测与离职/交接/删档守卫统一覆盖 `PRE_SCHEDULE_HOLD`。
5. **定时扫描、延迟任务与通知模板 (`dream-worker` / `M4B`)**：扩展逾期释放、临期催办与 5 类 M4B 人工预排模板。
6. **运营报表与前端工作台**：`ReportSourceMapper` / `ReportCalculators` 口径对齐；前端 M3D/M3A 排课与日历、M2A 购课单列表/修改抽屉、家长端账单/课表联动。

### 2.2 本期范围外 (Out of Scope)
- **1vN 小班课人工先排课预占**：小班仍维持先购课确认收款再排课及自动续费。
- **跨价位剩余课次自动反算积分抵扣（方案 B/C）**：本期仅支持同`原价位档位`待排课次直接复用，其他价位仅在前端只读参考展示。
- **跨组班长未付款预占**：非目标老师所属负责班长不可发起任何未付款预占。
- **家长端对人工预排单的【申请调整】协商流**：人工预排单家长端仅提供【上传打款凭证】与【取消预占】两项操作（协商由微信沟通后班长直接改单）。
- **改动既有自动续费预占在老师端的视觉呈现**：既有 `RENEWAL_HOLD` 维持原 `🟠虚线【预】` 展示不变。

---

## 3. 技术架构与核心决策 (Architecture & Decisions)

### 3.1 关键架构决策记录 (ADR)

| 编号 | 决策项 | 选定方案 | 备选方案及弃用原因 |
|---|---|---|---|
| **ADR-1** | 人工预排占格存储建模 | 在 `dream.teacher_slot_occupancies` 复用 `renewal_order_id`（关联 `course_orders.id`），新增 `occupancy_kind = 'PRE_SCHEDULE_HOLD'`；具体课型由 `course_orders.pre_schedule_kind`（`'FIXED' \| 'TEMP'`）表征 | ① 复用 `'RENEWAL_HOLD'`：老师端日历与统计必须每格额外 JOIN `course_orders.source` 才能脱敏隔离，易漏判导致老师端泄漏；② 重命名 `renewal_order_id` 列：破坏现网滚动升级兼容性与回滚安全 |
| **ADR-2** | 排课预占与混合提交入口 | 统一扩展 `POST /api/dream/v1/scheduling/batches`（新增可选 `preSchedule` 对象），同时承接 M3D Step 2（4 周固定位 / 临时课）与 M3A 空闲格代约抽屉（1～4 节临时课） | 另建独立 `/scheduling/pre-schedule` 接口：会复制一套学生锁、老师冲突锁、调价/离职校验、跨模式独占与幂等逻辑，长期极易漂移 |
| **ADR-3** | 方式 1 混合排课的批次撤回隔离 | 在 `dream.schedule_batch_tasks` 新增 `pre_scheduled_order_id`；`batchUndoHelper` 检测到非空时直接禁弹 30 秒原地无感撤回浮条；24h 固定位撤回仅作用于绑定该 `schedule_batch_id` 的 $K$ 节正式 TS，绝不触碰独立在途的 `PRE_SCHEDULED` 购课单 | 联动取消购课单：会造成已发家长账单邮件与已线下付款状态撕裂，引发资金争议 |
| **ADR-4** | 确认收款前改单的时段传参协议 | `PATCH /api/dream/v1/orders/:id` 为 `PRE_SCHEDULED` 订单新增显式日期时段字段 `preScheduleSlots: [{ lessonDate, slotStartAt }]`，保留既有 `holdSlots`（`weekIndex/weekday/startSlot`）仅供 `AUTO_RENEWAL` 使用 | 强制 `PRE_SCHEDULED` 也拼装 `renewal_cycle_start + weekIndex`：临时课与跨轮次人工固定位没有固定 `renewal_cycle_start` 锚点，易产生跨轮日期偏移 Bug |
| **ADR-5** | 延迟提醒与逾期释放双保险机制 | 复用既有 10m（`dream:poll-leave-and-hold`）与 30m（`dream:renewal-t24h-reminder`）`cron-scheduler` 周期扫描作为兜底，同时在建单/改单时对距触发时刻 `≤ 7 天` 的节点经 `TaskDelaySchedulerPort`（TaskRelay V2 `createTask`）预埋单次精准延迟任务，并在确认/取消/改单时撤销重建 | ① 新增独立 Cron Job：违背最小运维面原则且与现有扫描逻辑重复；② 仅靠延迟任务：临时课后台可约 14 天内，超过 TaskRelay V2 7 天延迟上限时会丢失触发 |

### 3.2 核心时序图

#### 场景 A：方案 A + 方式 1 混合排课与人工预排建单（单事务原子落盘）

```mermaid
sequenceDiagram
    actor Monitor as 负责班长 / 管理员
    participant FE as 前端 (M3D Step 2 / M3A 抽屉)
    participant API as dream-backend (SchedulingController)
    participant Eng as SchedulingEngineService
    participant Ord as CourseOrderService (tx helper)
    participant Hold as ScheduleHoldService
    participant DB as PostgreSQL (dream.*)
    participant M4 as NotificationCenter + Delivery
    participant Relay as TaskRelay V2

    Monitor->>FE: 选定 M 个空闲格（同价位余额 K < M，可选备课费/改价）
    FE->>API: POST /api/dream/v1/scheduling/batches (mode, slots[M], preSchedule)
    API->>API: JwtAuthHook + requireRole(admin/monitor) + verifyActiveAccount + Zod校验
    API->>Eng: submitBatch(actor, input)
    Eng->>DB: BEGIN executeTx
    Eng->>DB: 校验幂等键 & 按师归口硬校验(必须为老师负责班长或管理员)
    Eng->>DB: 按固定锁序加锁: student_profile -> teacher_profile -> overrides -> unscheduled TS (FIFO)
    Eng->>Eng: 按 lessonStartAt ASC 拆分: 前 K 节正式落位 / 后 M-K 节缺口预占
    Eng->>Eng: 校验预占格时间底线(FIXED>=24h / TEMP>=3h)、调价/离职熔断、学员冲突、试课动态上限(1..N)禁改价
    alt 固定位且存在同轮在途 AUTO_RENEWAL
        Eng->>Ord: 校验非 has_proof（有凭证抛 409 拦截），否则同事务作废旧续费单并释放旧 HOLD
    end
    alt K > 0（方式 1 混合）
        Eng->>DB: 分配前 K 节同价位 FIFO TS -> SCHEDULED + 插入 LESSON_PRIMARY 占格
        Eng->>DB: 写入 schedule_batch_tasks (含 pre_scheduled_order_id)
    end
    Eng->>Ord: createPreScheduledOrderWithClient(client, gapCount=M-K, overdueCancelAt)
    Ord->>DB: INSERT course_orders(source='PRE_SCHEDULED', status='PENDING_CONFIRM') + items + entity_state_logs
    Eng->>Hold: reserveExplicitHolds(client, occupancyKind='PRE_SCHEDULE_HOLD', gapSlots)
    Hold->>DB: INSERT teacher_slot_occupancies(occupancy_kind='PRE_SCHEDULE_HOLD')
    Eng->>DB: COMMIT
    par 事务提交后异步投递（不回滚主事务）
        alt K > 0
            Eng->>M4: 仅对前 K 节正式课向授课老师发 1 条合并 [课程变动] + Email
        end
        alt 正式在读学员 (parent_account_id != NULL)
            Ord->>M4: 向家长发首封人工预排待付款账单 [续费提醒] + Email（严禁发老师）
        end
        Ord->>Relay: 若延迟 <= 7d，预埋临期催办与逾期释放延迟任务
    end
    API-->>FE: 201 { batch?, preScheduledOrder, scheduledCount: K, heldCount: M-K }
```

#### 场景 B：资金持有人班长 / 管理员确认收款生效

```mermaid
sequenceDiagram
    actor Monitor as 资金持有人班长 / 管理员
    participant API as dream-backend (OrdersController)
    participant Ord as CourseOrderService
    participant Hold as ScheduleHoldService
    participant DB as PostgreSQL (dream.*)
    participant M4 as NotificationCenter + Delivery
    participant Relay as TaskRelay V2

    Monitor->>API: POST /api/dream/v1/orders/:id/confirm-payment
    API->>Ord: confirmPayment(actor, orderId, expectedEditVersion)
    Ord->>DB: BEGIN executeTx
    Ord->>DB: SELECT ... FROM dream.course_orders FOR UPDATE
    Ord->>Ord: 校验权限(holder/admin)、状态 PENDING_CONFIRM、editVersion
    Ord->>DB: UPDATE course_orders SET status='PAID' + 裂变 N 节 UNSCHEDULED timeslots
    Ord->>Hold: convertHoldsToScheduled(client, { orderId, scheduleKind: order.preScheduleKind, nowUtc8 })
    Hold->>DB: LOCK PRE_SCHEDULE_HOLD occupancies (ASC) & UNSCHEDULED timeslots
    Hold->>DB: 未来格(>nowUtc8): TS -> SCHEDULED(FIXED/TEMP), occupancy -> LESSON_PRIMARY
    Hold->>DB: 已过点格(<=nowUtc8): DELETE occupancy, 对应 TS 保留 UNSCHEDULED 入待排池
    Ord->>DB: INSERT entity_state_logs (PENDING_CONFIRM -> PAID)
    Ord->>DB: COMMIT
    par 事务提交后异步投递
        Ord->>Relay: deleteTask 撤销已预埋的催办与逾期任务
        alt source == 'PRE_SCHEDULED' 且 convertedSlots.length > 0
            Ord->>M4: 按单次操作合并向授课老师发 1 条 [课程变动] + 1 封新排课 Email（英文在前、零积分）
        end
    end
    API-->>Monitor: 200 { order, mintedCount, convertedCount, unscheduledFallbackCount }
```

---

## 4. 数据库变更设计 (Database Changes · `migration_v021`)

### 4.1 迁移文件：`db-schema/migration_v021_m2a_m3d_pre_schedule_hold.sql`

严格遵守单 Schema `dream.`、12 位短 ID、幂等可执行（支持 `--strict-idempotent` 与冷启动基线同步更新 `db-schema/schema.sql`）：

```sql
-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v021: M2A / M3D / M3A - 1v1 Manual Pre-Schedule Hold & Same-Tier Credit Reuse

BEGIN;

-- 1. Extend dream.course_orders for PRE_SCHEDULED source, pre_schedule_kind & idempotency_key
ALTER TABLE dream.course_orders
  ADD COLUMN IF NOT EXISTS pre_schedule_kind VARCHAR(8) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(64) DEFAULT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_course_orders_idempotency
  ON dream.course_orders (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE dream.course_orders
  DROP CONSTRAINT IF EXISTS chk_course_orders_source;
ALTER TABLE dream.course_orders
  ADD CONSTRAINT chk_course_orders_source
  CHECK (source IN ('MANUAL', 'AUTO_RENEWAL', 'QUICK_BOOKING', 'PRE_SCHEDULED'));

ALTER TABLE dream.course_orders
  DROP CONSTRAINT IF EXISTS chk_course_orders_pre_schedule_kind;
ALTER TABLE dream.course_orders
  ADD CONSTRAINT chk_course_orders_pre_schedule_kind
  CHECK (
    (source = 'PRE_SCHEDULED'
      AND order_kind = 'ONE_ON_ONE'
      AND pre_schedule_kind IN ('FIXED', 'TEMP')
      AND intended_teacher_profile_id IS NOT NULL
      AND overdue_cancel_at IS NOT NULL)
    OR (source <> 'PRE_SCHEDULED' AND pre_schedule_kind IS NULL)
  );

ALTER TABLE dream.course_orders
  DROP CONSTRAINT IF EXISTS chk_auto_renewal_overdue;
ALTER TABLE dream.course_orders
  ADD CONSTRAINT chk_auto_renewal_overdue
  CHECK (source NOT IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') OR overdue_cancel_at IS NOT NULL);

COMMENT ON COLUMN dream.course_orders.pre_schedule_kind IS
  '1v1 manual pre-schedule kind when source=PRE_SCHEDULED: FIXED | TEMP; NULL otherwise';

-- 2. Extend dream.teacher_slot_occupancies for PRE_SCHEDULE_HOLD
ALTER TABLE dream.teacher_slot_occupancies
  DROP CONSTRAINT IF EXISTS teacher_slot_occupancies_occupancy_kind_check;
ALTER TABLE dream.teacher_slot_occupancies
  DROP CONSTRAINT IF EXISTS chk_occupancy_kind;
ALTER TABLE dream.teacher_slot_occupancies
  ADD CONSTRAINT chk_occupancy_kind
  CHECK (occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER', 'RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD'));

ALTER TABLE dream.teacher_slot_occupancies
  DROP CONSTRAINT IF EXISTS chk_occupancy_ref;
ALTER TABLE dream.teacher_slot_occupancies
  ADD CONSTRAINT chk_occupancy_ref CHECK (
    (occupancy_kind = 'RENEWAL_HOLD'
      AND renewal_order_id IS NOT NULL
      AND timeslot_id IS NULL
      AND ((hold_student_profile_id IS NOT NULL)::int + (hold_class_id IS NOT NULL)::int) = 1)
    OR (occupancy_kind = 'PRE_SCHEDULE_HOLD'
      AND renewal_order_id IS NOT NULL
      AND timeslot_id IS NULL
      AND hold_student_profile_id IS NOT NULL
      AND hold_class_id IS NULL)
    OR (occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER')
      AND timeslot_id IS NOT NULL
      AND renewal_order_id IS NULL
      AND hold_student_profile_id IS NULL
      AND hold_class_id IS NULL)
  );

COMMENT ON COLUMN dream.teacher_slot_occupancies.renewal_order_id IS
  'Owning PENDING_CONFIRM course_orders.id for RENEWAL_HOLD or PRE_SCHEDULE_HOLD occupancies';

DROP INDEX IF EXISTS dream.idx_occupancies_renewal_order;
CREATE INDEX idx_occupancies_renewal_order
  ON dream.teacher_slot_occupancies (renewal_order_id)
  WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');

DROP INDEX IF EXISTS dream.idx_occupancies_hold_student;
CREATE INDEX idx_occupancies_hold_student
  ON dream.teacher_slot_occupancies (hold_student_profile_id, lesson_date)
  WHERE occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD');

-- 3. Link hybrid Mode-1 batches to companion PRE_SCHEDULED order
ALTER TABLE dream.schedule_batch_tasks
  ADD COLUMN IF NOT EXISTS pre_scheduled_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id);

CREATE INDEX IF NOT EXISTS idx_schedule_batch_pre_order
  ON dream.schedule_batch_tasks (pre_scheduled_order_id)
  WHERE pre_scheduled_order_id IS NOT NULL;

COMMIT;
```

### 4.2 迁移校验与基线同步门禁
- 同步更新 `db-schema/schema.sql` 保持冷启动建库基线与 `v001..v021` 增量完全等价。
- 实施与联调前必跑：
  - `npm run db:check-migrations`（校验冷启动基线与幂等重复执行无漂移）；
  - `npm run db:audit`（校验全库 `VARCHAR(12)` 主键、约束与索引红线）。

---

## 5. C-S-M 分层职责与端口契约 (Components & Contracts)

### 5.1 Mapper 层（`dream-core/src/db/` · 严禁 Service 写 SQL）

| Mapper | 新增 / 变更方法 | 核心 SQL 与索引要点 |
|---|---|---|
| `CourseOrderMapper` | `insertOneOnOneOrder` / `findByIdempotencyKey` / `findActivePreScheduledByStudentTeacher` / `updatePreScheduledOrder` / `listOverdueHoldOrdersPending` / `listPendingHoldOrdersBetween` | ① 读写新增 `pre_schedule_kind` 与 `idempotency_key`（兜底 $K=0$ 纯预占幂等防重）；② `findActivePreScheduledByStudentTeacher` 支持提交前同师同课型防重提醒；③ `listOverdueHoldOrdersPending` 与 `listPendingHoldOrdersBetween` 扫描 `source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED') AND status = 'PENDING_CONFIRM'`，命中 `idx_course_orders_pending`；④ 列表可见性支持持有人、管理员与「`PRE_SCHEDULED` 且为关联老师负责班长」 |
| `TeacherSlotOccupancyMapper` | `tryInsertHoldOccupancies` / `listActiveHoldsByOrderId` / `lockHoldsByOrderId` / `deleteByOrderId` / `hasActiveHoldsByOrderId` / `findStudentHoldOverlaps` / 各类 `count*Hold*` 守卫 | 全部既有 `occupancy_kind = 'RENEWAL_HOLD'` 改为支持 `occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')`（保留按 `occupancyKind` 精准写入与过滤参数），确保学员防撞课、老师离职守卫、学员归档守卫、班长交接守卫与释放/转正全量闭环 |
| `ScheduleBatchTaskMapper` | `insert` / `findById` / `findLatestUndoableFixedBatch` | 读写 `pre_scheduled_order_id`；`batchUndoHelper` 判定存在 `preScheduledOrderId` 时禁弹 30 秒即时浮条 |
| `ReportSourceMapper` | `listPaidOrderMetricRows` / `countActiveHoldOccupancies` | ① `source` 类型扩展加入 `'PRE_SCHEDULED'`；② `countActiveHoldOccupancies` 改为 `IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')`；③ `固定位续费付款率` 保持 `WHERE co.source = 'AUTO_RENEWAL'` 不变 |

### 5.2 Service & Port 层（`dream-core/src/modules/`）

| 模块 / 服务 | 职责变更要点 |
|---|---|
| **`ScheduleHoldPort` & `ScheduleHoldService`** | ① 新增 `reserveExplicitHolds(client, { orderId, occupancyKind: 'PRE_SCHEDULE_HOLD', teacherId, studentProfileId, slots: [{ lessonDate, slotStartAt }] })` 与 `swapExplicitHolds(...)`（严格按 `student -> release -> conflictCheck -> reserve` 锁序执行，任一冲突整单回滚抛 `SLOT_CONFLICT_DETECTED`）；② 扩展 `convertHoldsToScheduled(client, { orderId, scheduleKind: 'FIXED' \| 'TEMP', nowUtc8, allowUnder3h?: boolean })`：对已过点格（`<= nowUtc8`）以及当 `allowUnder3h !== true` 时距开课不足 `3h` 的临近格（`0 < start - nowUtc8 < 3h`）一律清除预占并将对应 TS 留作 `UNSCHEDULED` 入待排池，返回 `{ convertedSlots, expiredFallbackCount, under3hFallbackCount }`，供 `CourseOrderService` 确认后按实转正格汇总通知老师 |
| **`SchedulingEngineService.submitBatch`** | ① 当传入 `preSchedule.enabled === true` 时：先在事务内按 `courseOrderMapper.findByIdempotencyKey` 校验纯预占幂等；强制校验 `mode IN ('FIXED_4W', 'TEMP_1V1')`、`actor.role === 'ADMIN'` 或为目标老师所属负责班长（否则抛 `403 FORBIDDEN_PRE_SCHEDULE_TEACHER`）；② **首节生效价位取价与禁跨调价日**：逐格调用 `resolveEffectivePriceTier(teacherCtx, s.lessonDate)`，确认全部拟预占格生效价位完全一致（横跨待生效调价日则抛 `400 PRE_SCHEDULE_CROSS_PRICE_CHANGE`），并以首节预占日期生效价位作为唯一计价与同价位待排匹配基准；③ **同师同课型防重提醒**：若 `findActivePreScheduledByStudentTeacher` 存在在途 `PRE_SCHEDULED` 单且未传 `confirmDuplicatePreSchedule = true`，抛 `409 DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED`（附在途单号与节数摘要供前端弹窗确认）；④ 沿用既有单事务锁序（学生 → 老师 → 时段覆盖 → 待排 TS），若 `useExistingSameTierCredits !== false`（默认 `true`），按 `lessonStartAt ASC` 将前 $K$ 节分配给现有同`原价位档位`待排 TS（FIFO，跨持有人兼容）并立即落盘为 `SCHEDULED`；若关闭开关则全部 $M$ 节走纯预占；对拟预占格逐格校验时间底线（`FIXED_4W >= 24h` 抛 `PRE_SCHEDULE_TOO_CLOSE_FIXED`；`TEMP_1V1 >= 3h` 抛 `PRE_SCHEDULE_TOO_CLOSE_TEMP`）、不跨离职日、学员不撞课；⑤ 若为 `FIXED_4W` 且同轮存在在途 `AUTO_RENEWAL`，若 `hasProof=true` 抛 `409 AUTO_RENEWAL_PROOF_PENDING`，否则同事务作废旧续费单并释放旧 HOLD；⑥ 计算 `overdueCancelAt`（`FIXED`: `min(now + 48h, earliestHoldStart - 24h)`；`TEMP`: `earliestHoldStart - 3h`），同事务调用 `CourseOrderService.createPreScheduledOrderWithClient` 与 `ScheduleHoldService.reserveExplicitHolds`；⑦ 提交后：若 $K > 0$，仅对前 $K$ 节正式课发老师合并新排课通知；缺口单仅由 M2A 向正式在读家长发首封预排账单 Email 与浅黄卡，**严禁对预占格发老师通知** |
| **`CourseOrderService`** | ① 新增事务内助手 `createPreScheduledOrderWithClient`（持久化 `idempotency_key`，复用 1v1 期望积分算式、备课费 `+10`、正式在读强提改价 `1–200 字`、待认领试课动态单次上限（`trial_order_max_lessons`，默认 `50`、可配 `1～100 节`）禁改价约束）；② `confirmPayment`：入参新增 `confirmUnder3hSlots?: boolean`（默认 `false`），对 `PRE_SCHEDULED` 传入 `scheduleKind = order.preScheduleKind` 与 `allowUnder3h = confirmUnder3hSlots` 转正预占，若 `convertedSlots.length > 0` 则在事务提交后经 `SchedulingNotificationPort` 向授课老师发 1 条合并 `[课程变动]` + 1 封汇总新排课 Email；撤销已预埋延迟任务；③ `updateHoldOrder`（原 `updateAutoRenewalOrder` 扩展）：放开 `source === 'PRE_SCHEDULED'`，支持调整 `lessonCount`（正整数，试课按 `trial_order_max_lessons` 动态校验）、`hasExtraPrepFee`、`receivedPoints`、`forceReason`、换本人负责在职老师（管理员全校）及 `preScheduleSlots`；保存时重新校验时间底线、禁跨调价日、首节生效价位与并发独占，且 **`PRE_SCHEDULED + FIXED` 的 `overdueCancelAt` 严格取 `min(order.createdAt + 48h, newEarliestHoldStart - 24h)`（0 格按 `order.createdAt + 48h`），绝不重置 48h 上限**；重埋延迟任务并向正式在读家长发更正 Email（零老师通知）；④ `handleParentRenewalAction`：对 `PRE_SCHEDULED` 放开 `ATTACH_PROOF` 与 `DECLINE_RENEWAL`（作废原因 `家长主动取消预排预占`），拒绝 `REQUEST_ADJUST`（`400 ACTION_NOT_ALLOWED_FOR_ORDER_SOURCE`）；订单详情同步返回 `linkedHybridScheduledCount`（来自 `schedule_batch_tasks.pre_scheduled_order_id`）供家长取消弹窗显性提醒；⑤ `cancelOrder`：支持对 `PRE_SCHEDULED` 驳回无效凭证（`hasProof=true` 时必填 `1–200 字` 原因）并释放 `PRE_SCHEDULE_HOLD` |
| **`CalendarGridService` & `SlotOverrideService`** | ① 查询范围包含 `PRE_SCHEDULE_HOLD` 并关联 `course_orders`（取 `pre_schedule_kind`、`overdue_cancel_at`、`has_proof`、`holder_account_id`）；② **老师端 DTO 视觉统一 + 财务脱敏**：当 `viewerRole === 'TEACHER'` 时，对 `PRE_SCHEDULE_HOLD` 返回 `color: 'PRE_SCHEDULE_FIXED_HOLD' \| 'PRE_SCHEDULE_TEMP_HOLD'`、`studentNickname`（仅规范英文名）与 `readOnly: true`，**服务端物理剥离 `orderId`、`receivedPoints`、`hasProof`、`parentAccountId` 与中文小名**；③ **`SlotOverrideService` 物理拦截补齐**：在 `OPEN`（加开）与 `LEAVE`（请假）中统一检查 `occupancy_kind IN ('RENEWAL_HOLD', 'PRE_SCHEDULE_HOLD')`，严禁老师直接覆盖或请假预占格（抛 `409 SLOT_CONFLICT_DETECTED`）；④ **跨组非负责班长**：映射为只读脱敏占位；⑤ **负责班长 / 管理员 / 家长【自家课表】**：返回预占色标与单据跳转摘要；⑥ `CalendarPayloadCompactor` 同步纳入新色值映射与过期不翻「过 / Past」白名单 |
| **`AutoRenewalReleaseService` & `RenewalReminderService`** | ① `AutoRenewalReleaseService` 扫描 `source IN ('AUTO_RENEWAL', 'PRE_SCHEDULED')` 的到期未确认单；`hasProof=true` 一律豁免作废、保留未过点预占并幂等派发 `PROOF_PENDING_URGENT`（浅红紧急卡 + Email 至资金持有人与永久主管理员）；`hasProof=false` 原子置 `CANCELLED` + `releaseHolds` + 记录流转日志；`PRE_SCHEDULED` 逾期作废释放后向正式在读家长与资金持有人班长各发 1 条站内浅黄提醒（不发邮件，不发老师）；② **`RenewalReminderService` 彻底脱钩 `renewalTargetKey`**：仅对 `source === 'AUTO_RENEWAL'` 校验 `renewalTargetKey`；对 `source === 'PRE_SCHEDULED'` 直接按 `order.id` 与 `preScheduleKind` 判定提醒窗口（`FIXED`: 截点前 `12h`，建单距截点 `< 12h` 跳过；`TEMP`: 截点前 `1h`，建单距截点 `< 2h` 跳过；`parentAccountId IS NULL` 试课单跳过家长通知） |
| **`AutoRenewalNotificationAdapter` & M4B 模板** | 新增 5 个模板事件 Key：`PRE_SCHEDULE_CREATED`、`PRE_SCHEDULE_REMINDER`、`PRE_SCHEDULE_UPDATED`、`PRE_SCHEDULE_PARENT_CANCELLED`、`PRE_SCHEDULE_OVERDUE_RELEASED`，复用既有 `PROOF_PENDING_URGENT`、`PROOF_ATTACHED`、`PROOF_REJECTED`（受控标签 `[续费提醒]`，确认收款后老师通知复用 `[课程变动]` 常规排课落位模板；双语 `zh-CN.json` / `en-US.json` 同步补齐）。**独立去重键路由**：凡 `source === 'PRE_SCHEDULED'`（含共用事件 `PROOF_PENDING_URGENT`），去重键统一锚定 `orderId`（如 `PRE_SCHED_CREATED:{orderId}`、`PRE_SCHED_REMIND:{orderId}`、`PRE_SCHED_UPDATED:{orderId}:{editVersion}`、`PRE_SCHED_PROOF_URGENT:{orderId}`、`PRE_SCHED_OVERDUE:{orderId}`），彻底解除对 `renewal_cycle_start` 的依赖 |
| **`OpsTodoAggregateAdapter` & `HomeBadgeService`** | 班长/管理员 Tab 3 待办流与【购课续费】7px 红点、家长首页待办卡与【购课与续费单】置顶列表同步聚合 `source = 'PRE_SCHEDULED' AND status = 'PENDING_CONFIRM'`（`hasProof=true` 标 `已传凭证待核`；逾期未核标浅红急核） |

---

## 6. REST API 与 Zod 契约 (API Contracts)

### 6.1 扩展接口清单

| 端点 | 方法 | 权限与前置中间件 | 列表/缓存模式 | 变更摘要 |
|---|---|---|---|---|
| `/api/dream/v1/scheduling/batches` | `POST` | `requireRole(['parent','monitor','admin'])` + `verifyActiveAccount`（`preSchedule.enabled` 仅限 `admin` 或老师负责班长） | L4 `NetworkOnly` | 入参新增可选 `preSchedule` 配置；响应新增 `preScheduledOrder`、`scheduledCount`、`heldCount` |
| `/api/dream/v1/orders/:id` | `GET` | `requireRole(['admin','monitor','parent'])` | 模式 C（实时） | 详情 DTO 新增 `preScheduleKind`、`preScheduleHolds`（含 `lessonDate`/`slotStartAt`/`slotEndAt`/`lessonStartAt`）、`linkedHybridScheduledCount`、`permissions` |
| `/api/dream/v1/orders/:id` | `PATCH` | `requireRole(['admin','monitor'])` + `verifyActiveAccount` | L4 `NetworkOnly` | 放开 `source = 'PRE_SCHEDULED'` 改单；新增 `hasExtraPrepFee?` 与 `preScheduleSlots?` |
| `/api/dream/v1/orders/:id/confirm-payment` | `POST` | `requireRole(['admin','monitor'])` + `verifyActiveAccount` | L4 `NetworkOnly` | 入参新增 `confirmUnder3hSlots?`；响应补充 `convertedCount`、`under3hFallbackCount` 与 `unscheduledFallbackCount`；提交后对 `PRE_SCHEDULED` 合并发老师新排课通知 |
| `/api/dream/v1/orders/:id/renewal-action` | `POST` | `requireRole('parent')` + `verifyActiveAccount` | L4 `NetworkOnly` | 放开 `PRE_SCHEDULED` 执行 `ATTACH_PROOF` 与 `DECLINE_RENEWAL`（取消预占），拒绝 `REQUEST_ADJUST` |
| `/api/dream/v1/calendar/teacher/:teacherId` & `/student/:studentId` | `GET` | `requireRole(['admin','monitor','parent','teacher'])` | 实时 / L3 脱敏 | 老师端对 `PRE_SCHEDULE_HOLD` 返回虚线微卡片（仅规范英文名 + 课型，零单号/积分）；班长/管理员/家长端返回预占色标与单据摘要 |

### 6.2 关键 Zod 入参/响应结构与错误码

#### `POST /api/dream/v1/scheduling/batches` 新增字段
```json
{
  "mode": "FIXED_4W",
  "teacherId": "tch_01abc9de",
  "studentProfileId": "stu_02xyz8fg",
  "slots": [
    { "lessonDate": "2027-01-05", "slotStartAt": "19:00" }
  ],
  "idempotencyKey": "pre_sched_1766640000_ab12",
  "preSchedule": {
    "enabled": true,
    "useExistingSameTierCredits": true,
    "confirmDuplicatePreSchedule": false,
    "hasExtraPrepFee": false,
    "receivedPoints": 90,
    "forceSubmit": false,
    "forceReason": null
  }
}
```
- **成功响应 (`201 Created`)**：
```json
{
  "data": {
    "batchId": "sbt_01k9x2m3",
    "scheduledCount": 3,
    "heldCount": 5,
    "preScheduledOrder": {
      "id": "ord_98q7w6e5",
      "source": "PRE_SCHEDULED",
      "preScheduleKind": "FIXED",
      "status": "PENDING_CONFIRM",
      "totalLessons": 5,
      "expectedPoints": 90,
      "receivedPoints": 90,
      "overdueCancelAt": "2026-12-27T11:30:00.000Z"
    }
  }
}
```
*(纯预占 $K = 0$ 时，`batchId` 为 `null`，`scheduledCount` 为 `0`)*

#### `PATCH /api/dream/v1/orders/:id`（人工预排单改单扩展）
```json
{
  "expectedEditVersion": 0,
  "lessonCount": 6,
  "hasExtraPrepFee": false,
  "receivedPoints": 108,
  "teacherProfileId": "tch_01abc9de",
  "preScheduleSlots": [
    { "lessonDate": "2027-01-05", "slotStartAt": "19:00" }
  ],
  "forceReason": null
}
```

#### 新增全栈大写英文错误码（后端 `dream-core` 零中文，前端 `vue-i18n` 按 `errors.<CODE>` 翻译）

| ErrorCode | HTTP | 触发场景 |
|---|---|---|
| `FORBIDDEN_PRE_SCHEDULE_TEACHER` | 403 | 非目标老师所属负责班长（或家长/老师）发起 1v1 人工未付款预占 |
| `PRE_SCHEDULE_MODE_UNSUPPORTED` | 400 | 对小班（`GROUP_4W`/`GROUP_MAKEUP`）启用 `preSchedule.enabled` |
| `PRE_SCHEDULE_TOO_CLOSE_FIXED` | 400 | 拟挂预占的 1v1 固定位格距开课 `< 24h` |
| `PRE_SCHEDULE_TOO_CLOSE_TEMP` | 400 | 拟挂预占的 1v1 临时课格距开课 `< 3h` |
| `PRE_SCHEDULE_CROSS_PRICE_CHANGE` | 400 | 单次 1v1 人工预排（固定位或临时课）选格横跨老师待生效调价日 |
| `PRE_SCHEDULE_DEADLINE_EXPIRED` | 400 | 改单时固定位原 `created_at + 48h` 或新格底线已过期 |
| `DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED` | 409 | 同学员同老师同课型已存在在途人工预排单且未传 `confirmDuplicatePreSchedule=true` |
| `AUTO_RENEWAL_PROOF_PENDING` | 409 | 发起固定位人工预占时存在同轮 `已传凭证待核` 自动续费单 |
| `ACTION_NOT_ALLOWED_FOR_ORDER_SOURCE` | 400 | 家长对 `PRE_SCHEDULED` 单发起 `REQUEST_ADJUST` |

---

## 7. 前端工程与状态流设计 (Frontend Architecture)

严格遵守 100% Tailwind CSS、复用 `components/ui/*`（`DreamBottomSheet` / `DreamModal` / `DreamDrawerSelect` / `DreamFormInput` / `DreamButton`）与 L4 `NetworkOnly` 写入隔离：

1. **M3D Step 2 排课复选态 & M3A 空闲格代约抽屉**：
   - 仅当当前操作人为 `admin` 或目标老师负责班长且面向 1v1 学员时，余额不足（$M > K$）不再禁用选格/提交；顶部或底部提示条以只读方式展示其他价位待排课次参考（如 `另有 16积分 × 2 节，不参与自动抵扣`）。
   - 实时按 `lessonStartAt ASC` 标注每格归属（前 $K$ 节「已有课次立即生效」、后 $M - K$ 节「缺口预占待收款」）；对落入预占区且不满足 `>= 24h`（固定位）或 `>= 3h`（临时课）的格子即时标红拦截。
   - M3A 空闲格代约抽屉在余额不足时，面向负责班长/管理员并列提供「2 步合 1 步确认收款并约课」与「先预占档期并生成待付款购课单」双切换卡（跨组班长隐藏后者）。
   - 预占确认弹窗（复用 `DreamModal` + `parseApiFormError` 隔离 `modalError` / `fieldErrors`）：当 $0 < K < M$ 时提供默认勾选且可关闭的 **`[☑] 优先用已有 K 节同价位课次立即排入最早时段`** 开关（关闭则全部 $M$ 节纯预占）；展示立即生效节数、缺口预占节数、首节生效价位算价、整单 `+10` 备课费勾选、实收积分（正式在读支持强提原因，试课锁死不可改价）与自动作废截止时间；遇同师在途预排单时展示防重确认提示；离线态置灰禁止提交。
   - 混合提交返回 `preScheduledOrder != null` 时，**不渲染 30 秒原地撤销浮条**。
2. **M3A 日历渲染与预占抽屉**：
   - **老师端**：与自动续费预占统一渲染为虚线微卡片（固定位 `🟠虚线【预】` / 临时课 `🟡虚线【预】` + 学员规范英文名），点击仅弹只读说明（“待付款确认预占位，暂无需备课；若无法授课请联系负责班长”），禁用加开与请假；
   - 班长/管理员点击预占格弹出 `DreamBottomSheet` 展示单号、课型、学员规范英文名、截止时间及 `[ 前往购课单确认收款 / 修改 / 作废 ]` 穿透按钮；
   - 家长在 Tab 2【自家课表】点击预占格直达对应待付款购课单详情执行上传打款凭证或取消预占。
3. **M2A 购课单列表、修改抽屉与家长端账单**：
   - 列表筛选与卡片对 `source === 'PRE_SCHEDULED'` 展示 `固定位预排` / `临时课预排` 中性微标签与浅黄提醒卡（逾期未核 `已传凭证待核` 标浅红告警）；待付款态展示 `[ 修改 ]`、`[ 作废 ]`、`[ 确认收款 ]`（点击确认收款时若存在距开课 `< 3h` 的临近预占格，弹窗提醒默认转入待排池，提供“已与老师确认可按时上课”勾选框）；
   - 修改抽屉复用现有草稿 store（扩展支持 `PRE_SCHEDULED` 固定位 4 周 / 临时课单周两种课表穿透模式，使用 `preScheduleSlots` 回传并展示最新截止时间）；
   - 家长端【购课与续费单】将待付款 `PRE_SCHEDULED` 与 `AUTO_RENEWAL` 一同置顶；`PRE_SCHEDULED` 仅展示 `[ 上传打款凭证 ]` 与 `[ 取消预占 ]`（不显示 `[ 申请调整 ]`）；若 `linkedHybridScheduledCount > 0`，取消二次确认弹窗显性提醒前 $K$ 节正式课仍在课表。

---

## 8. 风险矩阵与防线 (Risks & Mitigations)

| 风险 | 影响 | 概率 | 缓解与兜底方案 |
|---|---|---|---|
| **并发死锁环**：混合提交与改单同时锁 `student`、`timeslots`、`occupancies`、`course_orders` | 高 | 中 | 严格固化全站统一加锁顺序：`course_orders (如有) → student_profiles (ID 升序) → teacher_profiles → slot_overrides → timeslots (FIFO) → teacher_slot_occupancies (date+slot 升序)`，在单测与集成测试中覆盖并发回归 |
| **老师端未确认预占误操作或临期突袭** | 中 | 中 | 老师端统一呈虚线【预】+ 学员规范英文名（让老师心中有底不误判外出），`SlotOverrideService` 物理禁止加开/请假预占格；确认收款时对 `<3h` 临近格默认转入待排池（仅勾选已与老师确认才转正） |
| **混合排课后误触撤回导致账课撕裂** | 高 | 低 | `schedule_batch_tasks.pre_scheduled_order_id` 物理打标：禁弹 30s 浮条，24h 撤回仅按 `schedule_batch_id` 退回 $K$ 节正式 TS，绝不级联取消独立购课单 |
| **改单反复刷新的 48h 永动锁位漏洞** | 中 | 中 | 固定位 `overdue_cancel_at` 强制锚定 `min(order.created_at + 48h, newEarliestHoldStart - 24h)`，服务端不可重置 `created_at` |
| **漏更新生命周期守卫导致离职/归档产生孤儿预占** | 高 | 低 | 统一改造 `TeacherSlotOccupancyMapper` 全部 `count*Hold*` 与 `has*Hold*` 方法纳入 `PRE_SCHEDULE_HOLD`，并用迁移约束 + 单元测试锁定 |
| **确认收款后老师通知失败导致回滚已收款交易** | 高 | 低 | 延续既有铁律：所有 M4 通知、Email（`DeliveryClient`）与 TaskRelay 调度一律在 `executeTx` COMMIT 之后异步派发，失败仅写结构化告警日志不回滚主事务 |

---

## 9. 安全设计强制检查 (Security Considerations)

1. **IDOR 与按师归口硬隔离**：`actorAccountId` 与 `effectiveRoles` 仅取自 `JwtAuthHook` 验签结果；`preSchedule.enabled` 权限由服务端实时查询 `teacher_profiles.monitor_profile_id` 校验，绝不信任前端传入的 `holderAccountId` 或角色标记；家长访问订单及操作 `renewal-action` 物理强制校验 `parent_account_id = request.user.id`。
2. **高危操作二次验活（策略 B）**：`POST /scheduling/batches`、`PATCH /orders/:id`、`POST /orders/:id/confirm-payment`、`POST /orders/:id/cancel`、`POST /orders/:id/renewal-action` 全部强制挂载 `verifyActiveAccount`。
3. **强一致性与幂等**：`executeTx` + 行级排他锁（`FOR UPDATE`）+ `edit_version` 乐观锁 + `idempotency_key` 唯一索引 + `uq_teacher_slot_occupancy` 物理唯一索引四重防线。
4. **服务端 DTO 响应脱敏**：老师视角对 `PRE_SCHEDULE_HOLD` 仅返回规范英文名与课型，物理剥离单号/积分/家长信息；家长端隐藏 `force_submit_reason` 原文；待认领试课单对所有家长账号物理不可见（`parent_account_id IS NULL`）。
5. **敏感文件私有访问**：打款凭证沿用私有 S3 桶 `private/dream/orders/proofs/*` + 短时效预签名 URL，严禁公开域名直出。
6. **前端表单错误隔离与选人契约**：预占确认弹窗与改单抽屉强制使用 `parseApiFormError` 隔离 `modalError`/`fieldErrors`，老师/学员选择统一复用 `DreamDrawerSelect` 或规范英文名搜索，严禁手填 12 位内部 ID。

---

## 10. 测试策略 (Testing Strategy)

| 测试层 | 覆盖重点与断言 |
|---|---|
| **Unit Tests (`dream-core`, DI `mockDb`)** | ① `SchedulingEngineService`：纯预占（固定/临时）、方式 1 混合拆分（最早 $K$ 节正式 + 后 $M-K$ 节预占）、跨持有人同价位 FIFO 复用、跨组班长 403、`<24h`/`<3h` 拦截、跨调价/离职日阻断、试课动态上限禁改价、自动续费 `has_proof` 拦截与无凭证替代；② `CourseOrderService`：确认收款按 `preScheduleKind` 转 `FIXED`/`TEMP` + 过点入待排池 + 确认后才通知老师、改单 48h 不延长、家长传凭证/取消/禁调；③ `AutoRenewalReleaseService` & `RenewalReminderService`：48h/T-24h/T-3h 截点、`has_proof` 豁免急核、12h/1h 催办跳过规则；④ `CalendarGridService`：老师端 DTO 零敏感字段脱敏、班长/家长虚线展示；⑤ `ReportCalculators` & `TeacherSlotOccupancyMapper` 守卫 |
| **API Integration Tests (`dream-backend`)** | `POST /scheduling/batches`（混合与纯预占、幂等重放、403/400/409）、`PATCH /orders/:id`（`PRE_SCHEDULED` 改单与 409 版本冲突）、`POST /orders/:id/confirm-payment`、`POST /orders/:id/renewal-action`、老师端 `GET /calendar/teacher/:id` 脱敏断言 |
| **Worker Job Tests (`dream-worker`)** | `pollLeaveAndHold` 与 `renewalT24hReminder` 混合处理 `AUTO_RENEWAL` + `PRE_SCHEDULED` 订单，校验 `async_callback` 正常 `completeTask` 结案 |
| **Frontend Tests & UI Audit (`dream-frontend`)** | 排课复选态混合拆分预览与时间底线提示、M3A 抽屉双选项权限隔离、改单草稿回传、家长账单按钮集；收尾通过 `npm run audit:ui --workspace=@topeetop/dream-frontend` |
| **DB Migration Check** | `npm run db:check-migrations` + `npm run db:audit` |

---

## 11. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 11.1 结构化日志与观测指标（`@topeetop/telemetry-core`）
- 关键业务事件均带 `trace_id` 输出结构化 JSON（零 PII/凭证/密钥明文）：
  - `pre_schedule_order_created`（`orderId`, `preScheduleKind`, `scheduledCount`, `heldCount`, `overdueCancelAt`）
  - `pre_schedule_payment_confirmed`（`orderId`, `convertedCount`, `unscheduledFallbackCount`, `teacherNotified`）
  - `pre_schedule_overdue_released` / `pre_schedule_proof_exempted`（`orderId`, `preScheduleKind`, `releasedHoldCount`）
- 告警观察点：`SLOT_CONFLICT_DETECTED`（409）异常升高、`pre_schedule_proof_exempted` 长期堆积未核、`DeliveryClient` 邮件发送失败率。

### 11.2 回滚预案 (Rollback Plan)
1. **应用层零停机回退**：`migration_v021` 为纯向后兼容增补（新增可空列 + 拓宽 CHECK 枚举），若上线后需紧急止血，可先在前端隐藏预占入口或服务端按功能开关拒绝 `preSchedule.enabled = true`，已有在途 `PRE_SCHEDULED` 单据仍可正常确认收款或由定时任务自动作废释放。
2. **数据层回退**（仅在确认无 `source = 'PRE_SCHEDULED'` 记录或已全部清理归档后执行）：删除新增列与约束回退至 `v020` 定义。

---

## 12. 实施分阶段计划 (Implementation Plan)

按 `subagent-driven-development` 规范分 5 个高内聚批次推进（每批均含实施子代理 + 独立 Reviewer 复核 + 单测 + 构建验证）：

| 阶段 | 涉及包 | 核心任务 | 验收门禁 |
|---|---|---|---|
| **Phase 1 · DB 与 Mapper** | `db-schema`, `dream-core` | 编写 `migration_v021` + 同步 `schema.sql`；更新 `CourseOrderMapper`、`TeacherSlotOccupancyMapper`、`ScheduleBatchTaskMapper`、`ReportSourceMapper` 及全套 Mapper 单测 | `db:check-migrations`、`db:audit`、`dream-core` 单测通过 |
| **Phase 2 · Core 排课与订单事务** | `dream-core` | 实现 `ScheduleHoldService` 显式日期预占/换格/按 `scheduleKind` 转正、`SchedulingEngineService` 方式 1 混合拆分、`CourseOrderService` 人工预排建单/收款转正通知/改单/家长操作、`batchUndoHelper` 隔离与单测 | `npm test --workspace=@topeetop/dream-core` + `build` |
| **Phase 3 · 定时释放、催办、日历脱敏与报表** | `dream-core`, `dream-worker` | 扩展 `AutoRenewalReleaseService`、`RenewalReminderService`、`CalendarGridService` 老师端脱敏、M4B 5 类双语模板、`ReportCalculators`、`OpsTodoAggregateAdapter` 与 Worker 适配单测 | `dream-core` / `dream-worker` 单测 + `build` |
| **Phase 4 · Backend API 契约** | `dream-backend` | 扩展 `scheduling.routes.ts`、`orders.routes.ts`、`OrdersController`、`SchedulingController`、错误码映射及接口集成测试 | `npm test --workspace=@topeetop/dream-backend` + `build` + `core:sync` |
| **Phase 5 · Frontend 交互与联调** | `dream-frontend` | M3D Step 2 混合拆分与预占弹窗、M3A 空闲格抽屉双选项与预占格抽屉、M2A 改单与列表微标签、家长端账单与课表穿透、中英 `vue-i18n` 错误码与文案 | `audit:ui`、`dream-frontend` 单测 + `build`、本地全链路验证并释放端口 |

---

## 13. 本地架构与规范合规自检表 (TDD Standards Self-Check)

- [x] **Docs First 对齐**：全部规则 100% 对齐已封板 PRD（`BUSINESS_RULES`、`M2A §4.1c/§4.5`、`M3D`、`M3A`、`M4B`、`M0`、`operations_reports`），未私自发明业务规则。
- [x] **官方技术选型零替换**：沿用 Fastify + Zod、PostgreSQL + `DatabaseService` (`executeTx`)、`auth-core` 仅认证、TaskRelay V2 + `cron-scheduler-server`、`DeliveryClient` 邮件直发、SSE 推送、私有 S3 预签名与 Tailwind CSS。
- [x] **SQL 与数据红线**：SQL 100% 归口 `dream-core` `*Mapper`；显式 `dream.` 前缀；12 位短 ID；TS 维持恒 4 态；`dream-core` 零中文错误文案（统一大写英文 `errorCode`）。
- [x] **资金与财课隔离**：资金持有人永久锁定；跨持有人同价位旧 TS 复用不改原持有人；未确认预占绝不生成 TS、绝不入周转账/周课酬/新增购课积分报表。
- [x] **安全清单完备**：JWT 取 `accountId` 防 IDOR、高危写接口强制 `verifyActiveAccount`、统一锁序防死锁、老师端服务端 DTO 物理脱敏、私有 S3 凭证、迁移版本 `migration_v021` 明确、`parseApiFormError` 表单错误隔离。
- [x] **高层次设计守则**：聚焦架构决策、表结构 DDL、接口契约、锁序与风险，无冗余实现代码堆砌。
