# 技术设计文档 (TDD) — M3A & M3D：7 色周度日历看板与全场景排课调度引擎

> **文档状态**: ✅ 已评审定稿 (Approved - 完成两轮红队审查与全部跨模块决策闭环，2026-12-01；2026-12-07 同步复用 M2A 1v1 学员受控检索与核验方案；2026-12-08 增量补充【自家课表】与管理端【学员周课表】底部只读「待排课次」汇总方案及【今日调度】多列日网格与小班双格代课/挪位契约)
> **创建日期**: 2026-12-01（第二轮红队修复：钉死 `teacher_slot_occupancies` 严格 30 分钟一行、小班双格/G-HOLD 拆两行闭合后半格超卖；`quick-book-and-order` `idempotencyKey` 必填 + Step 0 幂等短路 + 先占格后裂变；`timeslots` 与 `slot_overrides` 补齐 `UTC+8` 触发器强校验与权威时间戳；新增代课 `DEFERRABLE` 跨表一致性约束触发器；修复 §1「3 态」文案、`chk_occupancy_ref` HOLD 二选一 XOR、`today-dispatch` `dayOffset=-1` 只读边界及 §5 学员轴措辞；2026-12-07 **增量同步复用 M2A 1v1 学员检索核验契约**：新增 `GET /scheduling/student-candidates`〔≥3 字符规范英文名前缀、上限 10 条、含他人激活试课、不含归档/软删、带 `availableLessonCount` 与 `hasSlotConflict` 且零联系方式〕，选中具体学员后复用 M2A `GET /orders/students/:studentId/verification-summary` 展示脱敏后四位/≤4 位全显与上次已付款持有人及跨班长温和提醒；2026-12-08 **增量补充【待排课次】底部只读汇总契约**：扩展 `GET /calendar/student-week` 响应 `unscheduledSummary` 字段〔零 DDL 变更，复用 `dream.timeslots` 现有部分索引 `idx_timeslots_fifo`〕，在 `CalendarGridService.getStudentWeekGrid` 聚合已付款 1v1 `UNSCHEDULED` 课次并按价位升序 + 含/不含额外备课费分开汇总、剥离 `holderAccountId` 与 `totalPoints`，前端在 Tab 2【自家课表】及管理端【学员周课表】页面最底部〔7 色图例下方〕纯只读展示 `待排课次：...` 或 `待排课次：0 节`，替代原顶栏资产胶囊）；2026-12-08 **增量补充学员列表卡片课表入口与 MONITOR IDOR 守卫**：`GET /calendar/student-week` 明确 PARENT 仅本人 `ACTIVE`、MONITOR 仅本人 `UNBOUND` 试课或 `hasMonitorDynamicAccess` 的 `ACTIVE`、ADMIN 全域、TEACHER `403`；前端统一 `/calendar?studentProfileId=<id>&from=students` 并锁定 `activeTab=workbench`，家长仍走 `/parent/schedule?studentProfileId=<id>`）
> **所属架构文档**: [docs/TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 第 9 项（`2 : 1` 合并 TDD）
> **覆盖范围**: [M3A 7色周度日历看板与全场景动作中枢](../prd/m3a_calendar_grid.md) + [M3D 全场景排课与约课调度引擎](../prd/m3d_course_scheduling.md)
> **关联基线规范**:
> - [工程与编码规范 (CODING_STANDARDS.md)](../CODING_STANDARDS.md)
> - [核心业务规则与财务分账规约 (BUSINESS_RULES.md)](../BUSINESS_RULES.md)
> - [TDD 编写与技术选型规范 (TDD_STANDARDS.md)](../TDD_STANDARDS.md)
> - [UI 视觉与设计系统 (DESIGN.md)](../../DESIGN.md)
> - [全局统一术语表 (GLOSSARY.md)](../GLOSSARY.md)
> - 前序依赖 TDD：[M0 工作台壳层](./m0_workspace_shell.md)、[M1C&M1E 小班与课件](./m1c_m1e_classes_and_courseware.md)、[M2 购课与清退](./m2_orders_and_deductions.md)

---

## 1. 上下文与业务背景 (Context)

Dream 教务排班与分账系统以**最小课次 TS (`dream.timeslots`)** 为横跨排班、考勤、代课与财务分账的唯一中枢实体。本 TDD 合并设计并落地以下两大强耦合核心模块：

1. **M3A（7 色周度日历看板与全场景动作中枢）**：
   - 面向教师、负责班长、管理员、出资家长与小班主理人四大视角，提供单屏 7 列（周一至周日）高密度 Excel 网格、`40px` 冻结时间轴、`28px` 半小时单元格（小班连续双格 `56px`）、智能外接时间窗裁剪 $[T_{\min}, T_{\max}]$ 与日间连续 $\ge 2\text{h}$ 长空档折叠。
   - 统一归口 **【统一时段覆盖记录】(`dream.slot_overrides`)** 的 3 态可用性生命周期（`临时加开态`、`锁定不可约态`、`请假不可约态`）及 90 天过期物理清理；未付款续费预占（`HOLD`/`G-HOLD`）已独立收口至 `dream.teacher_slot_occupancies(occupancy_kind='RENEWAL_HOLD')`。
   - 提供班长/管理员专属的 **日维度应急调度网格（今日调度）**（前 1 后 3 共 5 天快捷键、`按老师 | 按学员/小班` 双视角、3 类当日异常过滤与昨天仅查历史 `<3h` / 考勤异常的只读纠偏边界），以及小班专属周课表（主讲/代课视角与家长 `1v1` 优先退让投影）。
2. **M3D（全场景排课与约课调度引擎）**：
   - 采用“**Step 1 教师空闲大盘** + **Step 2 复用 M3A 老师当周课表排课复选态**”双阶段范式，废除独立冗余排课页。
   - 支持 **1v1 临时课（提前 1-7 天 1~4 节连约）**、**1v1 固定位 4 周一轮多时段批量排课（第 1 周模板穿透 + 后 3 周逐周调整：`模板周` / `跟随模板` / `已调整` / `冲突待补`）**、**1vN 小班整班 4 周连续双格批量排课与单节补排**，以及 **M2A 自动续费改单草稿回传**。
   - 统一落地 **【排课调度批记录】(`dream.schedule_batch_tasks`)** 的不可逆落盘流水，以及固定位续费 `HOLD`/`G-HOLD` 预占、并发防超卖锁与“周一 `01:00 UTC+8` 清场 / `T-24h` 释放（豁免 `已传凭证待核`）”策略。

---

## 2. 问题定义 (Problem Statement)

在落盘架构设计时，M3A 与 M3D 必须协同解决以下 6 个高风险技术难题：

1. **跨模式并发争抢同一老师时段导致超卖或撞课**：家长 1v1 临约、班长 4 周固定位批量排课、小班整班批量/单节补排、同师挪位与续费 `HOLD` 锁定共享同一物理资源池（`老师 + 日期 + 30 分钟格`）与学员/小班防撞约束（`学员 + 日期 + 30 分钟格`）。若无统一行级锁顺序与单事务校验基线，并发下必然出现双排或 `HOLD` 与正式课重叠。
2. **`dream.timeslots` 跨模块分阶段建表衔接**：按已定稿 [M2 TDD §4.5 & §9 #1](./m2_orders_and_deductions.md)，`migration_v010` 已创建 `dream.timeslots` 最小财务快照骨架表，本模块（`migration_v011`）必须通过幂等 `ALTER TABLE dream.timeslots ADD COLUMN IF NOT EXISTS` 扩展排课调度字段与复合索引，同时承接 M0 BFF、M1C `first_scheduled_at` 与 M2 `ScheduleHoldPort` 契约。
3. **三层优先级叠加与 7 色渲染一致性**：单格渲染需按 `正式已排课次 > 统一时段覆盖记录 > 周常规可用模板` 实时计算，并在老师/班长（跨组半脱敏小班主理人）、小班专属、家长（1v1 绝对优先覆盖小班双格且另一半格标 `⚪ 不可约(小班占)`）与代课双视角（🔵 被代课 / 🟣 代上课）之间保持 100% 一致。
4. **4 周批量排课与调价/离职/防误杀硬约束**：需在逐周模板穿透与手工调整过程中严格执行 2-B 禁止跨调价轮次排班、老师预约离职日 `D` 熔断、固定位双向严格等档、以及待排池新排固定位替代未传凭证 `HOLD` 时的 `已传凭证待核` 防误杀拦截。
5. **移动端高密度 7 列性能与离线/弱网体验**：390px 视口下 7 列 × 24~36 个半小时格需维持 `< 200ms` 交互响应，同时兼顾 PWA L1–L4 缓存与 `MinuteBucketCache` 整点分钟短缓存策略。
6. **严禁直接依赖业务闭环循环**：M2 依赖 M3 释放/锁定 `HOLD`，M3 依赖 M2 订单状态与资产池扣减，M1C 依赖 M3 更新首节排课时间 `first_scheduled_at`。必须通过清晰 Port 接口与同事务锁序消除循环依赖与死锁。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- **数据库迁移 (`db-schema/migrations/migration_v011_m3a_m3d_calendar_and_scheduling.sql`)**：
  - 扩展 `dream.timeslots` 排课调度列（`lesson_start_at`、`lesson_end_at` 作为权威时间戳，`lesson_date`、`slot_start_at`、`slot_end_at` 由 `UTC+8` 派生；`original_teacher_id`、`current_teacher_id`、`actual_student_profile_id`、`leave_state` 等）及并发查重/范围查询索引；
  - 新建 **`dream.teacher_slot_occupancies`**（DB 级唯一占用互斥锁表：`LESSON_PRIMARY` / `LESSON_SUB_COVER` / `RENEWAL_HOLD`，物理闭合 `READ COMMITTED` 空网格幻读与双师代课并发超卖）、**`dream.slot_overrides`**（3 态教师可用性覆盖：`TEMP_OPEN` / `LOCKED_UNAVAILABLE` / `LEAVE_UNAVAILABLE`）与 **`dream.schedule_batch_tasks`**（含 `idempotency_key` 唯一防重）。
- **`dream-core` 领域层与数据层**：
  - 数据层（统一放 **`dream-core/src/db/`**）：`TimeslotMapper`、`TeacherSlotOccupancyMapper`、`SlotOverrideMapper`、`ScheduleBatchTaskMapper`（全继承 `BaseMapper`，支持 DI `DatabaseService`）；
  - 领域层（`dream-core/src/modules/scheduling/`）：
    - `CalendarGridService`（外接时间窗裁剪 $[T_{\min}, T_{\max}]$、长空档折叠、7 色 DTO 计算、多视角投影、今日调度日网格，以及 `getStudentWeekGrid` 附带的 1v1 `UNSCHEDULED` 待排课次分档汇总 `unscheduledSummary`）；
    - `SlotOverrideService`（加开/恢复休息/锁格/空闲请假与销假/UTC+8 90 天清理）；
    - `SchedulingEngineService`（1v1 临约 1-7 天连约、1v1 4 周固定位批量与逐周状态级联、小班整班 4 周连续双格与单节补排、2 步合 1 步快速录单代约）；
    - 实现 M2 定义的 `ScheduleHoldPort`（`reserveHolds` / `releaseHolds` / `convertHoldsToScheduled`），供 M2 周一 `08:30` `AutoRenewalBatchWorkflow` 同事务预占及 `pollLeaveAndHold` 逾期释放调用。
- **`dream-backend` API 路由与控制器 (`calendar.routes.ts` & `scheduling.routes.ts`)**：
  - 周课表网格、今日调度日网格、空闲大盘聚合查询、加开/锁格/空闲请假覆盖、1v1/小班排课提交、2 步合 1 步快速录单排课、以及 M3A 抽屉挂载的撤排退池与换人前置查询入口。
- **`dream-worker` 定时任务**：
  - 对接 `TaskRelay` 的 `pollLeaveAndHold.job.ts`（每 `10m` 扫描 `HOLD` 逾期释放与周一 `01:00` 清场，豁免 `已传凭证待核`）与 `dailyMaintenanceCleanup.job.ts`（每日 `03:45 UTC+8` 清理 >90 天 `slot_overrides`）；周一 `08:30` 自动续费批处理由 M2 `AutoRenewalBatchWorkflow` 唯一主控触发并调用本模块 `ScheduleHoldPort`。
- **`dream-frontend` UI 组件与路由**：
  - 通用 `/calendar` 周课表网格与复选态、`/dispatch/today` 今日调度日网格、`/scheduling/availability` M3D 空闲大盘、小班专属周课表、以及 `components/ui/` 标准动作抽屉与微闪烁反馈（含空闲格【代学员约课 / 2 步合 1 步快速录单】抽屉复用 M2A 学员受控检索与选中核验；以及在 Tab 2【自家课表】与管理端【学员周课表】页面最底部展示纯只读【待排课次】汇总区，替代原顶栏资产胶囊）。

### 3.2 范围外 (Out of Scope)
- **请假/挪位/代课/考勤异常/退回补生细则**：由独立 TDD `m3b_attendance_and_substitution.md` 管辖（M3A 仅提供动作抽屉入口及调用其 Service/API，本 TDD 仅定义 M3A 抽屉与 TS 撤排/覆盖的边界接口）。
- **购课单创建、改单定价、确认收款与清退计算**：由已定稿 [M2 TDD](./m2_orders_and_deductions.md) 管辖。
- **周课酬单与周转账单跑批**：由 `m5_finance_and_settlement.md` 管辖。
- **站内信 SSE 推送底座与邮件模板渲染**：由 `m0_m4_realtime_badges_and_sse.md` 管辖（本模块仅在事务提交后通过 `@topeetop/sse-core` / `M4NotificationPort` 投递合并通知）。

---

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 无环依赖架构与跨模块 Port 契约 (Acyclic Architecture & Ports)

为严格遵守 [TECHNICAL_MODULE_ARCHITECTURE.md §2](../TECHNICAL_MODULE_ARCHITECTURE.md) 的无环依赖铁律（`shared -> identity/student/teacher/classes/courseware -> m2/m3 -> workflows`），`dream-core/src/modules/scheduling/`（承载 M3A & M3D 领域服务，全部 `*Mapper` 统一收敛于 `dream-core/src/db/`）通过 Port 接口与 M1C、M2、M3B、M4 解耦，所有跨模块同事务协作统一由外层应用服务或 `workflows/` 编排并在单个 `DatabaseService.executeTx(client => ...)` 中传入同一 `client: PoolClient`：

```mermaid
flowchart LR
    subgraph App["dream-backend / dream-worker"]
        CalCtrl["CalendarController"]
        SchCtrl["SchedulingController"]
        Jobs["TaskRelay Jobs (pollLeaveAndHold / dailyMaintenanceCleanup)"]
        M2Job["M2 AutoRenewalBatchWorkflow (30 8 * * 1)"]
    end

    subgraph CoreSch["dream-core/src/modules/scheduling (M3A & M3D)"]
        CalGridSvc["CalendarGridService"]
        OverrideSvc["SlotOverrideService"]
        SchEngineSvc["SchedulingEngineService"]
        HoldPortImpl["ScheduleHoldService (implements ScheduleHoldPort)"]
    end

    subgraph CoreDb["dream-core/src/db (L1 一表一 Mapper)"]
        Mappers["TimeslotMapper / TeacherSlotOccupancyMapper / SlotOverrideMapper / ScheduleBatchTaskMapper / EntityStateLogMapper"]
    end

    subgraph ExternalPorts["Ports & Shared"]
        CycleCalc["CycleAnchorCalculator (shared/)"]
        M1BPort["TeacherScheduleQueryPort (teacher/)"]
        M1CPort["ClassSchedulePort (classes/)"]
        M2Port["OrderDeductionPort (orders/ · 支持 client 注入)"]
        M4Port["M4NotificationPort (notification/)"]
    end

    CalCtrl --> CalGridSvc
    CalCtrl --> OverrideSvc
    SchCtrl --> SchEngineSvc
    Jobs --> HoldPortImpl
    Jobs --> OverrideSvc
    M2Job -. 调用 .-> HoldPortImpl

    CalGridSvc --> CycleCalc
    CalGridSvc --> M1BPort
    CalGridSvc --> Mappers
    OverrideSvc --> M1BPort
    OverrideSvc --> Mappers
    SchEngineSvc --> Mappers
    SchEngineSvc --> M1BPort
    SchEngineSvc --> M1CPort
    SchEngineSvc --> M2Port
    SchEngineSvc --> M4Port
    HoldPortImpl --> Mappers
```

**核心跨模块 Port 接口契约**：

1. **实现 M2 定义的 `ScheduleHoldPort`（与已定稿 M2 TDD 保持严格签名一致）**：
   ```typescript
   export interface ReservedHoldSlot {
     lessonDate: string;   // YYYY-MM-DD (UTC+8)
     slotStartAt: string;  // HH:mm
     slotEndAt: string;    // HH:mm
     lessonStartAt: string;// ISO TIMESTAMPTZ
   }

   export interface ScheduleHoldPort {
     isReady(): boolean;
     /** 基于 dream.teacher_slot_occupancies SSOT 查询该订单是否仍存在活跃 RENEWAL_HOLD（替代推断 hold_skip_reason） */
     hasActiveHolds(client: PoolClient, orderId: string): Promise<boolean>;
     /** 周一 08:30 扫批或 M2A 改单保存时锁定未来 4 周 HOLD/G-HOLD（向 teacher_slot_occupancies 写入严格 30 分钟粒度独占行，小班双格 G-HOLD 强制拆为连续 2 行，跳过冲突周） */
     reserveHolds(client: PoolClient, params: {
       orderId: string;
       slotKind: 'ONE_ON_ONE' | 'GROUP'; // 与 M2 dream.timeslots.slot_kind CHECK 严格一致
       teacherId: string;
       studentProfileId?: string;
       classId?: string;
       /** 1v1 每节为 1 个 30m 格；GROUP 时每个 1h 课次亦可传 60m 起止由本 Port 拆分为连续 2 个 30m 物理占位行 */
       candidateSlots: Array<{ lessonDate: string; slotStartAt: string; slotEndAt: string }>;
     }): Promise<{ reservedSlots: ReservedHoldSlot[]; skippedWeeks: number[] }>;

     /** 订单作废、暂不续费、改单释旧、或待排池新排固定位替代时原子删除 teacher_slot_occupancies 对应 RENEWAL_HOLD 行（0行安全幂等返回0） */
     releaseHolds(client: PoolClient, orderId: string, reason: string): Promise<number>;

     /** M2A 确认收款时将未过开课时刻的 RENEWAL_HOLD 转为正式已排期 TS + LESSON_PRIMARY 占用，过点格自动释放并返回待排节数（0行安全幂等返回0） */
     convertHoldsToScheduled(client: PoolClient, params: {
       orderId: string;
       nowUtc8: Date;
     }): Promise<{ convertedCount: number; toUnscheduledCount: number }>;
   }
   ```
2. **新增 `TeacherScheduleQueryPort`（由 M1B `TeacherService` / Mappers 实现，供 M3 读模板、离职日 `D` 与待生效调价）**：
   - `getScheduleContext(teacherId: string, client?: PoolClient)` $\rightarrow$ `{ monitorProfileId, status, resignationDate, currentPriceTierId, currentPricePoints, pendingPriceSchedule: { effectiveDate, toPriceTierId, toPricePoints } | null, weeklyTemplate }`（全部使用真实列名 `teacher_profiles.monitor_profile_id`、`resignation_date`、`teacher_price_schedules.effective_date`）。
3. **M2 向 M3 暴露支持外部 `client` 的 `OrderDeductionPort`（同步对齐 [M2 TDD §4.1](./m2_orders_and_deductions.md)）**：
   - `checkActiveAutoRenewalOrders(client: PoolClient, studentProfileId: string)`: 返回 `{ pendingOrderIds: string[]; hasProofPendingOrder: boolean }`；
   - `cancelOrderWithClient(client: PoolClient, orderId: string, actorAccountId: string, reason: string)`: 事务内先对 `dream.course_orders` 加 `FOR UPDATE` 行锁复核 `status === 'PENDING_CONFIRM' && has_proof === false` 后同事务作废未传凭证自动续费单（与 10 分钟逾期扫描互斥串行）；
   - `createPaidTempOrderAndMintTimeslots(client: PoolClient, params: QuickBookOrderInput)`: 入参仅传 `{ studentProfileId, teacherProfileId, slotCount, lessonDateUtc8, actorAccountId, actorRole, proofKeys?, traceId? }`（严禁传入 `priceTierPoints`/`holderAccountId`）；服务端经 `TeacherPricingQueryPort.getEffectiveTierOnDate` 派价并派生 `holderAccountId`，同事务创建 `source='QUICK_BOOKING', status='PAID'` 订单并原子裂变返回 `{ orderId, timeslotIds, priceTierPoints }`。
4. **向 M1C 暴露同事务首课时间回调与加锁顺序**：
   - 当 M3D/M3A 为小班排入或撤排 `[G]` 课次时，**锁序强制为**：① 先锁定 `dream.classes WHERE id = $1 FOR SHARE`（防止同时解散/停课）；② 再向 `dream.teacher_slot_occupancies` 抢占插入并用 `FOR UPDATE` 锁定已有 `timeslots`/`slot_overrides`；③ 最后按 `ClassSchedulePort.syncFirstScheduledAt(client, classId)` 更新 `dream.classes.first_scheduled_at`。
5. **向 M0 BFF 暴露只读查询契约**：
   - `TimeslotMapper.findParentTodayMergeableLessons(...)`（按 `actual_student_profile_id` / 已绑定小班、`lesson_date` 连续 30 分钟格合并输出给 M0 Tab 1 首页提醒）；
   - `TimeslotMapper.findEmergencyRescueLessons(...)`（关联 `teacher_profiles.monitor_profile_id` 与 `classes.monitor_profile_id`，供 M0 `<3h` 紧急驰援弹窗读取 `lesson_start_at`, `status`, `current_teacher_id`, `monitor_profile_id`, `leave_state`）。
6. **向 M3B 暴露 `SlotOverridePort`（已拍板对齐 [M3B TDD §4.1](./m3b_attendance_and_substitution.md)）**：
   - 由 `SlotOverrideService` 实现 `applyTeacherLeaveOverrides` / `restoreTeacherLeaveOverrides`，供 M3B `LeaveAndRescheduleService` 同事务维护 `LEAVE_UNAVAILABLE` 与 `source_before` 还原，保持 `slot_overrides` 状态机唯一收敛。

---

### 4.2 核心状态机与时序图 (State Machines & Sequence Diagrams)

#### 4.2.1 `dream.timeslots` 全局中枢状态机（M3A & M3D 驱动边界）
遵循 `BUSINESS_RULES.md §3.2`，TS 恒定 4 态（`UNSCHEDULED`、`SCHEDULED`、`COMPLETED`、`CANCELLED`），`leave_state`（`'NONE' | 'PENDING_REASSIGN'`）独立标记老师请假挂起态：
- **M3D 排课落盘**：按 FIFO 锁定 `status = 'UNSCHEDULED'` 的 TS 行（`FOR UPDATE`），更新为 `status = 'SCHEDULED'`，写入 `schedule_kind`（`'FIXED'` / `'TEMP'`）、权威时间戳 `lesson_start_at` / `lesson_end_at`（与 `Asia/Shanghai` 派生字段 `lesson_date`、`slot_start_at`、`slot_end_at`）、`original_teacher_id`、`current_teacher_id`、`actual_student_profile_id`（1v1 默认等于 `student_profile_id`），并**同事务向 `dream.teacher_slot_occupancies` 插入 `LESSON_PRIMARY` 独占行**；
- **M3A 撤排退池**：将 `status = 'SCHEDULED'`（且未到开课或班长操作）的 TS 清空排期字段还原为 `UNSCHEDULED`，并**同事务删除 `dream.teacher_slot_occupancies` 中对应 `timeslot_id` 的占用行**。

#### 4.2.2 `dream.slot_overrides`（3 态可用性覆盖）与 `dream.teacher_slot_occupancies`（物理独占占用）
为避免「可用性调整」与「课程/预占互斥锁」混居同一张表导致代课双师占位或覆盖丢失 `source_before`：
- **`dream.slot_overrides`（纯 3 态可用性覆盖 SSOT）**：仅管理 `TEMP_OPEN`（临时加开）、`LOCKED_UNAVAILABLE`（锁定不可约）、`LEAVE_UNAVAILABLE`（请假不可约，保留 `source_before`）；
- **`dream.teacher_slot_occupancies`（物理唯一占用 + 续费 HOLD SSOT）**：承载 `LESSON_PRIMARY`（主讲正式占格）、`LESSON_SUB_COVER`（代课期间原师保留 `LESSON_PRIMARY`、代课师新增 `LESSON_SUB_COVER` 占格）、`RENEWAL_HOLD`（未付款续费预占 HOLD/G-HOLD；确认收款后升级为 `LESSON_PRIMARY` 并清除 HOLD 属性）。`dream.timeslots` 已从 `migration_v010` 移除 `is_hold`（[M2 TDD §9 #12](./m2_orders_and_deductions.md) 已拍板），彻底消除未付款 HOLD 双真相源。

```mermaid
stateDiagram-v2
    [*] --> TEMP_OPEN: 老师/负责班长/管理员点击休息格【加开时段】(仅当格有效)
    [*] --> LOCKED_UNAVAILABLE: 负责班长/管理员点击空闲格【关闭时段】(底层枚举维持 LOCK/LOCKED_UNAVAILABLE)
    [*] --> LEAVE_UNAVAILABLE: 老师/班长空闲格请假 或 老师原因小班暂停

    TEMP_OPEN --> [*]: 老师【恢复为休息】 / 到达离职日D清零
    TEMP_OPEN --> LEAVE_UNAVAILABLE: 对临时加开格发起请假覆盖(source_before='TEMP_OPEN')
    LEAVE_UNAVAILABLE --> [*]: 销假还原周常规模板(source_before='TEMPLATE')
    LEAVE_UNAVAILABLE --> TEMP_OPEN: 销假还原临时加开态(source_before='TEMP_OPEN')
    LOCKED_UNAVAILABLE --> [*]: 点击临时关闭格（「关 / Closed」）【恢复可约】(底层动作 UNLOCK)
```

#### 4.2.3 时序图一：M3D 4 周固定位批量排课与“替代未传凭证 HOLD”并发安全事务

```mermaid
sequenceDiagram
    autonumber
    actor Operator as 负责班长 / 管理员
    participant API as SchedulingController
    participant Svc as SchedulingEngineService
    participant DB as PostgreSQL (executeTx)
    participant M2 as OrderDeductionPort
    participant M4 as M4NotificationPort

    Operator->>API: POST /api/dream/v1/scheduling/batches (mode=FIXED_4W, slots[], idempotencyKey?)
    API->>Svc: submitBatch(dto, actor)
    Svc->>DB: executeTx(client)
    Note over DB: 0. 若带 idempotencyKey 且 schedule_batch_tasks 已存在记录 -> 幂等返回既有批次
    Note over DB: 1. 校验权限(老师所属负责班长/管理员)与学员未传凭证在途续费单
    Svc->>M2: checkActiveAutoRenewalOrders(client, studentProfileId)
    alt hasProofPendingOrder == true
        DB-->>Svc: Rollback
        Svc-->>API: throw ApiError(409, 'RENEWAL_PROOF_PENDING_REVIEW')
    else 存在普通未传凭证 PENDING_CONFIRM 自动续费单
        Svc->>DB: releaseHolds(client, renewalOrderId)
        Svc->>M2: cancelOrderWithClient(client, renewalOrderId, actor.id, 'REPLACED_BY_FIXED_BATCH')
    end
    Note over DB: 2. 校验2-B跨调价(teacher_price_schedules.effective_date) / 离职日(resignation_date) / 双向等原价位档位; 锁 student_profiles FOR UPDATE 与 FIFO 锁 UNSCHEDULED TS (FOR UPDATE)
    Note over DB: 3. 按 (teacher_id, lesson_date, slot_start_at) 升序展开30m格锁 overrides FOR UPDATE，并携带 timeslot_id 插入 dream.teacher_slot_occupancies ('LESSON_PRIMARY')
    Svc->>DB: SELECT ... FROM dream.slot_overrides WHERE ... FOR UPDATE
    Svc->>DB: INSERT INTO dream.teacher_slot_occupancies (..., 'LESSON_PRIMARY', timeslot_id)
    alt 任一格触发 UNIQUE 冲突(已被正式课/代课/HOLD占用) 或 overrides不可约 或 学员撞课
        DB-->>Svc: Rollback
        Svc-->>API: throw ApiError(409, 'SLOT_CONFLICT_DETECTED', { conflicts })
    end
    Note over DB: 4. 更新已锁定 TS 为 SCHEDULED (FIXED) 并写入 schedule_batch_tasks & entity_state_logs
    Svc->>DB: INSERT INTO dream.schedule_batch_tasks (...)
    Svc->>DB: INSERT INTO dream.entity_state_logs (...)
    DB-->>Svc: Commit
    Svc-)M4: 事务提交后异步发送 1 条合并新排课站内信 + 1 封汇总 Email 给授课老师
    Svc-->>API: 201 Created { batchId, scheduledCount, remainingUnscheduledCount }
```

#### 4.2.4 时序图二：M3A 班长空闲格“2 步合 1 步”快速录单并代约

```mermaid
sequenceDiagram
    autonumber
    actor Monitor as 班长 / 管理员
    participant API as SchedulingController
    participant Svc as SchedulingEngineService
    participant M2 as OrderDeductionPort
    participant DB as PostgreSQL (executeTx)
    participant M4 as M4NotificationPort

    Monitor->>API: POST /api/dream/v1/scheduling/quick-book-and-order (studentProfileId, teacherId, slots[1..4], idempotencyKey[必填], paidProof?)
    API->>Svc: quickBookWithTempOrder(dto, actor)
    Svc->>DB: executeTx(client)
    Note over DB: 0. 幂等短路：查 dream.schedule_batch_tasks WHERE idempotency_key=$1，命中则直接返回既有 { orderId, batchId, slotIds }
    Note over DB: 1. 锁学员行(student_profiles FOR UPDATE) + 锁 slot_overrides FOR UPDATE + 校验 1~4 个连续 30m 格(距今 1~7 天内)与无既有占格/撞课
    Note over DB: 2. 跨组检查：若非目标老师所属负责班长，标记 crossGroup = true
    Svc->>M2: createPaidTempOrderAndMintTimeslots(client, { studentProfileId, teacherProfileId, slotCount: slots.length, lessonDateUtc8, actorAccountId: actor.id, actorRole: actor.role, proofKeys })
    M2-->>Svc: 服务端按授课日派价与派生 holderAccountId 后返回 { orderId, timeslotIds, priceTierPoints }
    Note over DB: 3. 同事务置 N 节 TS 为 SCHEDULED (TEMP)、插 teacher_slot_occupancies('LESSON_PRIMARY', timeslot_id) 并写 schedule_batch_tasks；任一唯一键 23505 冲突则整事务回滚含 PAID 单
    DB-->>Svc: Commit
    Svc-)M4: 向授课老师发 1 条合并站内提醒(<3h红/3-24h黄/>=24h中性) + 1 封汇总 Email
    opt crossGroup == true
        Svc-)M4: 向目标老师所属负责班长发 1 条跨组代约站内中性卡(不发Email)
    end
    Svc-->>API: 201 Created { orderId, batchId, slotIds }
```

---

### 4.3 核心业务算法与并发防线 (Core Algorithms & Concurrency Guards)

#### 4.3.1 三层优先级与 7 色 DTO 判定算法 (`CalendarGridService`)
对于老师周课表的任意 `(lesson_date, slot_start_at)` 30 分钟格（`UTC+8`）：
1. **层 1 — 正式已排课次与物理占用 (`dream.timeslots` / `dream.teacher_slot_occupancies`)**：
   - 若存在 `status IN ('SCHEDULED', 'COMPLETED')` 且匹配当前老师（`original_teacher_id = T OR current_teacher_id = T`）：
     - 若 `current_teacher_id = T AND original_teacher_id != T` $\rightarrow$ **🟣 代上课** (`PURPLE_SUB_COVER`, `[代上]` / `[G] 小班简称(代)`);
     - 若 `original_teacher_id = T AND current_teacher_id != T` $\rightarrow$ **🔵 被代课** (`BLUE_SUBBED`, `[SUB]`);
     - 若 `leave_state = 'PENDING_REASSIGN'` $\rightarrow$ **🔴 请假待代** (`RED_LEAVE_PENDING`);
     - 若 `slot_kind = 'GROUP'` $\rightarrow$ **🟩 1vN 小班双格** (`TEAL_GROUP`, `spanRows = 2`, 跨组非主理班长半脱敏隐藏 `monitorDisplayName`，仅管理员/`<3h` 应急驰援展示);
     - 若 `schedule_kind = 'FIXED'` $\rightarrow$ **🟠 1v1 固定位** (`ORANGE_FIXED`);
     - 若 `schedule_kind = 'TEMP'` $\rightarrow$ **🟡 1v1 临时课** (`YELLOW_TEMP`)。
   - 若无正式课次但存在 `dream.teacher_slot_occupancies` `occupancy_kind = 'RENEWAL_HOLD'` $\rightarrow$ **🟠 虚线 (`HOLD`) / 🟩 虚线 (`G-HOLD`)**（`hold_class_id IS NOT NULL` 为 `G-HOLD`）。
2. **层 2 — 教师可用性覆盖记录 (`dream.slot_overrides`)**：
   - 无正式课次与 `RENEWAL_HOLD` 时，检查 `dream.slot_overrides`：
     - `LEAVE_UNAVAILABLE` $\rightarrow$ **🔴 请假 (`RED_LEAVE`)**;
     - `LOCKED_UNAVAILABLE` $\rightarrow$ **⚪ 临时关闭 (`GRAY_OFF` + `isLocked: true`，压缩器无损透传)**；前端周课表格内显示 **`关 / Closed`**，抽屉严格互斥：仅 `isLocked === true` 显示【恢复可约】（`UNLOCK`），普通休息格（`!isLocked`）仅显示【加开时段】（`OPEN`）。
     - `TEMP_OPEN` $\rightarrow$ **🟢 空闲可约 (`GREEN_OPEN`)**。
3. **层 3 — 周常规可用模板 (`M1B teacher_weekly_templates`) + 离职日熔断**：
   - 通过 `TeacherScheduleQueryPort` 读取真实列 `teacher_profiles.resignation_date`：若 `lesson_date >= teacher.resignationDate`，强制返回 **⚪ 不可约 (`GRAY_OFF`)**（阻断加开与约课）；
   - 否则读取老师周模板对应星期几与半小时格：开放则 **🟢 空闲可约 (`GREEN_OPEN`)**，关闭则 **⚪ 不可约 (`GRAY_OFF`)**。

#### 4.3.2 家长个人周课表“1v1 优先覆盖小班 + 另一半格占位防撞”算法
当渲染出资家长 Tab 2 某个孩子 `studentProfileId` 的个人周课表时：
> **入口与底栏锁定**：班长/管理员从学员列表卡片 `[ 📅 查看课表 ]` 进入统一使用 `/calendar?studentProfileId=<id>&from=students`，底栏锁定来源 Tab 3（`activeTab=workbench`），标题 `[规范英文名] 的课表` 并带 `< 返回`；家长仍走 Tab 2 `/parent/schedule?studentProfileId=<id>`，严禁跳入管理端抽屉。
1. 查询该孩子所有 `1v1` 正式课次（`dream.timeslots WHERE actual_student_profile_id = $1 AND slot_kind = 'ONE_ON_ONE' AND status IN ('SCHEDULED','COMPLETED')`）与 1v1 续费预占（`dream.teacher_slot_occupancies WHERE occupancy_kind = 'RENEWAL_HOLD' AND hold_student_profile_id = $1`，记为集合 $S_{1v1}$）；
2. 查询该孩子当前绑定为 `ACTIVE`（正式在读）的小班自绑定生效日起且未作废的正式已排期 `[G]` 双格（不查询 `G-HOLD`、待排池与同班同学；记为集合 $S_{group}$，每节含上下两个 30 分钟格 $g_1, g_2$）；
3. 对每节小班课 $(g_1, g_2) \in S_{group}$：
   - 若 $g_1$ 与 $S_{1v1}$ 重叠，或 $g_2$ 与 $S_{1v1}$ 重叠：
     - **整节 `[G]` 双格退让隐藏**（不渲染半节小班卡片）；
     - 将未与 $S_{1v1}$ 重叠的另一半格标记为 `GRAY_GROUP_OCCUPIED`（`⚪ 不可约(小班占)`），前端置灰不可点击并阻断 1v1 约课、连约或挪位进入该格。
   - 若均不重叠，则正常渲染完整 `56px` `[G]` 双格（若老师被代课则按代课蓝 🔵 `[SUB]` 渲染）。

#### 4.3.2a 学员周课表 1v1 待排课次分布聚合口径（`unscheduledSummary`）
针对 M3A [§4.8.1 第 3 条 & AC-3A-29](../prd/m3a_calendar_grid.md) 新增的页面底部只读【待排课次】汇总展示，采用“**随周课表接口同路返回 · 零额外 HTTP 请求 · 零 DDL 变更**”架构方案：
1. **数据来源与统计隔离**：
   - 在 `CalendarGridService.getStudentWeekGrid` 内并行调用 `TimeslotMapper.listUnscheduledSummaryByStudent(studentProfileId)`，命中 `dream.timeslots` 既有部分索引 `idx_timeslots_fifo`（`WHERE status = 'UNSCHEDULED' AND slot_kind = 'ONE_ON_ONE'`）；
   - 因未付款购课单尚未裂变生成 `dream.timeslots`，续费预占 `HOLD` 存放在 `dream.teacher_slot_occupancies(occupancy_kind = 'RENEWAL_HOLD')`，小班待排池为 `slot_kind = 'GROUP'`，该查询天然实现 100% 物理隔离（仅统计**已付款且当前处于「待排期」状态的 1v1 课次**）。
2. **跨持有人合并、备课费分开标注与升序排序**：
   - `TimeslotMapper.listUnscheduledSummaryByStudent` 因兼顾 M2A/M2B 按持有人清退与划转需求，按 `(price_tier_points, extra_prep_fee_points, holder_account_id)` 分组；
   - 在 `CalendarGridService.getStudentWeekGrid` 内存层按复合键 `(priceTierPoints, extraPrepFeePoints)` 合并累加 `lessonCount`，**仅保留 `lessonCount > 0` 且 `priceTierPoints !== null` 的分组**；
   - 按 **`priceTierPoints` 升序 → `extraPrepFeePoints` 升序（`0` 不含备课费排在 `10` 含备课费之前）** 稳定排序输出 `unscheduledSummary: Array<{ priceTierPoints: number; extraPrepFeePoints: 0 | 10; count: number }>`；当学员无可用待排时返回空数组 `[]`。
3. **隐私与接口边界**：
   - 响应 DTO 严格**剥离 `holderAccountId` 与 `totalPoints`**，不透出资金持有人身份与实付积分金额；
   - `getTeacherWeekGrid`（含家长端 M1B 单师可约视图）与 `getGroupClassWeekGrid` **不查询、不返回** `unscheduledSummary` 字段。

#### 4.3.3 智能外接时间窗裁剪 $[T_{\min}, T_{\max}]$ 与长空档折叠
- 扫描本周（7 天 × `06:00–24:00` 共 36 个半小时刻度）所有非 `GRAY_OFF` 单元格（即包含任意绿/橙/黄/蓝/紫/红/青绿/虚线）：
  - 取最小刻度索引 $i_{\min}$ 与最大刻度索引 $i_{\max}$ 确定 $[T_{\min}, T_{\max}]$；**若整周全休（老师无课且无开放格，或孩子无任何排课），默认固定返回 `10:00–16:00`（`slotIndex` `20..31` 共 12 个半小时行，且 `foldedGaps = []` 不整段折叠）**，确保空周网格直接可见且避免页面过长；
  - 在 $[i_{\min}, i_{\max}]$ 内部，若存在连续 $\ge 4$ 个刻度（$\ge 2\text{h}$）且周一至周日 7 天均全为 `GRAY_OFF`（或仅含不可约状态），自动聚合为 `foldedGap: { startAt, endAt, slotCount }`；同时 **`visibleTimeSlots` 保留折叠锚点（及展开所需的全部刻度），使前端默认渲染 `22px` 折叠条并支持点击就地展开**；
  - 组合根（`dream-backend/src/app.ts`）必须注入 `TeacherScheduleQueryAdapter` 实现 `TeacherScheduleQueryPort`，确保老师周模板开放绿格（`GREEN_OPEN`）、离职日与待调价计划在课表网格中实时生效；
  - **2026-12-25 增量扩展（全天 `06:00–24:00` 智能折叠）**：学员周课表与非家长视角的教师周课表（老师本人 / 班长 / 平台管理员）均升级为全天 36 刻度智能折叠（教师视角默认保底直接可见 $\ge 6$ 小时且空周兜底 `10:00–16:00`，切换周次/老师自动重置折叠态；M1B 家长单师可约视图、Step 2 选格视图与小班专属周课表保持既有裁剪规则），完整设计与守卫契约见 [m3a_teacher_full_day_fold.md](./m3a_teacher_full_day_fold.md)。

#### 4.3.4 统一并发防超卖与跨模式独占锁序（老师轴 DB 物理占位 + 学员轴行锁串行）
所有写排期操作（M3D 临约/固定位/小班批量/小班单节补排、M3A 2 步合 1 步、M3B 同师挪位/代课、M2A `reserveHolds`）在 `executeTx` 内严格执行以下加锁与校验顺序（避免 `READ COMMITTED` 空网格幻读与死锁）：
1. **幂等检查与粒度展开排序**：若携带 `idempotencyKey`（`quick-book-and-order` **强制必填**）先检查 `dream.schedule_batch_tasks`，命中则直接返回既有批次；**占位表行粒度强制为 30 分钟**——小班双格 (`1h`) 与 `G-HOLD` 必须按 `(slot_start_at, slot_start_at + 30m)`、`(slot_start_at + 30m, slot_start_at + 60m)` **展开为连续两行**，并与所有待写入的 `(teacher_id, lesson_date, slot_start_at)` 按字典序升序排列；
2. **小班优先锁班 + 学员升序行锁串行（见 §9 #6）**：若含小班操作，先 `SELECT id, status, monitor_profile_id FROM dream.classes WHERE id = $1 FOR SHARE`（真实列名 `monitor_profile_id`）；随后收集涉及的全部学员 ID（1v1 为单学员，小班为 `class_students` 当前全部 `ACTIVE` 学员），按 **`student_profile_id` 升序执行 `SELECT id FROM dream.student_profiles WHERE id = ANY($1) ORDER BY id ASC FOR UPDATE`** 串行化同生跨模式排课并发（M1C 学员入班绑定同样需在 `student_profiles` 上加 `FOR UPDATE` 与排课互斥）；
3. **老师时段 30 分钟物理独占插入（闭合空网格幻读、双格后半格与代课双师占格）**：按升序向 **`dream.teacher_slot_occupancies`** 插入严格 30 分钟粒度占用行（正式课 `'LESSON_PRIMARY'`，小班双格写 2 行同指同一 `timeslot_id`；代课时原师保留 `'LESSON_PRIMARY'`、代课师插入 `'LESSON_SUB_COVER'`；预占为 `'RENEWAL_HOLD'`，G-HOLD 同样拆 2 行）——依托 `UNIQUE (teacher_id, lesson_date, slot_start_at)` 触发 `23505` 即刻回滚抛 `409 SLOT_CONFLICT_DETECTED`；再对 `dream.slot_overrides FOR UPDATE` 校验目标格可约且无 `LEAVE_UNAVAILABLE` / `LOCKED_UNAVAILABLE`；
4. **学员防撞校验（行锁串行 + DB 1v1 唯一索引双保险）**：在步骤 2 持有 `student_profiles FOR UPDATE` 的前提下，按模式分流：
   - **1v1 临约/固定位**：目标学员同日期半小时格不得存在任何 `SCHEDULED` 1v1 课次（再由 `idx_timeslots_student_1v1_unique` DB 兜底）、不得存在 1v1 `RENEWAL_HOLD`、不得与已绑定小班 `[G]` 正式已排双格重叠；命中任一即整单 `409 SLOT_CONFLICT_DETECTED`。
   - **小班整班/单节补排**：仅当学员存在**其他小班 `[G]` 正式已排双格重叠**时整单阻断（防同一时段双小班）；若仅与学员已有 1v1 课次或 1v1 `RENEWAL_HOLD` 重叠，则**正常落盘不阻断**，在事务内记录冲突学员与课次，提交后向该 1v1 授课老师所属负责班长与小班主理人各发 1 条 M4 `SCHEDULE_CONFLICT` 中性卡（不骚扰家长）。原有 1v1 优先退让投影仍由前端按 §4.3.2 处理。
   - **小班排课权限**：`input.teacherId` 必须等于 `classes.teacher_profile_id`（未委任主讲老师则阻断）；MONITOR 必须是该小班 `monitor_profile_id`，ADMIN 不受限；否则 `403 FORBIDDEN` / `403 FORBIDDEN_CROSS_MONITOR_ACTION`。
5. **代课与小班双格跨表一致性收敛**：一切「代课指派 / 改派 / 撤销」写操作必须统一收敛至 M3B `SubstitutionService` 单一事务方法（`slotKind = 'GROUP'` 时同样按 `slot_start_at` 与 `slot_start_at + 30m` 展开 2 行校验空闲并写入/清理 `LESSON_SUB_COVER`，满足 `chk_occupancy_30m_grain`），同步更新 `dream.timeslots.current_teacher_id` 与 `dream.teacher_slot_occupancies` (`LESSON_SUB_COVER`)，并由 DB `DEFERRABLE INITIALLY DEFERRED` 约束触发器（§9 #8）在提交前强制校验一致，杜绝三表漂移；M3B `moveSameTeacher` 同步支持 `GROUP` 小班双格同师平移（校验目标连续 2 个 30 分钟格与绑定学员 1v1 无撞课）。

#### 4.3.5 4 周轮次导航与 2-B 跨调价/离职熔断
- 直接复用已落盘的 `dream-core/src/modules/shared/CycleAnchorCalculator.ts`（唯一基准周一 $E$，`E + 28 * k` 跨年无断层滚动）；
- 提交或前端渲染 4 周窗口前，经 `TeacherScheduleQueryPort` 查出 `teacher_price_schedules` 中 `status = 'PENDING'` 的 **`effective_date`** 与 `teacher_profiles.resignation_date`（$D$）：
  - 若 `slot_date >= effective_date`（无论涨价或降价），禁止使用当前 `original_price_tier_points` 排入，前端置灰并提示 `MM-DD 起调为 XX 积分，不可跨调价轮次排班`；
  - 若 `slot_date >= resignation_date`，强制置灰阻断。

#### 4.3.6 权威时间基准与 `UTC+8` DB 一致性防漂移
`dream.timeslots`、`dream.teacher_slot_occupancies` 与 **`dream.slot_overrides`** 均以 `lesson_start_at` / `lesson_end_at`（`TIMESTAMPTZ`）为全局唯一权威时刻基准（受 `CHECK (lesson_end_at > lesson_start_at)` 约束，占用/覆盖表更强制 `CHECK (lesson_end_at = lesson_start_at + INTERVAL '30 minutes')`）。`lesson_date`、`slot_start_at`、`slot_end_at` 统一由 `dream-core` `TimeSlotClock` 按 `Asia/Shanghai (UTC+8)` 派生传入，并在 `migration_v011` 通过轻量 DB 校验触发器（§4.5 & §9 #8）强制断言 `(lesson_date + slot_start_at) AT TIME ZONE 'Asia/Shanghai' = lesson_start_at` 与 `(lesson_date + slot_end_at) AT TIME ZONE 'Asia/Shanghai' = lesson_end_at`（完美兼容 `23:30–24:00` 跨零点边界），任何绕过 `TimeSlotClock` 写入错位日期/时刻的操作将被 PostgreSQL 以 `23514` 物理拒绝。

#### 4.3.7 Step2 学员侧冲突投影与选格上限（实现约束）
- **学员冲突投影**：进入 Step2 且已选学员时，前端按当前 4 周轮次逐周调用 `GET /calendar/student-week`（`cycleOffset` + `weekIndex`）。学生周课表的**空闲色为 `GREEN_OPEN` 或 `GRAY_OFF`**；仅课次/预占/小班占用色（`ORANGE_FIXED`、`YELLOW_TEMP`、`BLUE_SUBBED`、`RED_LEAVE_PENDING`、`TEAL_GROUP`、`RENEWAL_HOLD`、`GRAY_GROUP_OCCUPIED`）视为学员已被占用。`computeFourWeekPlans` 的模板周、跟随周与手工调整周均须以该集合判定，冲突周标记 `冲突待补` 并置灰该格（提示「学员该时段已有其他课程」），不阻断整单。小班模式仅阻断其他小班 `[G]` 重叠，1v1/HOLD 冲突按 §4.3.3 #4 放行并由服务端告警；小班成员投影列为 P3 补齐项，当前以服务端最终校验为准。
- **选格即时上限**：批量模式下点击新格前即校验剩余资产——1v1 固定位按老师生效价位 `tiersByPrice[teacherPriceTier]`，小班按 `unscheduledCount`；已达上限时拒绝进入已选并提示“该价位待排课次不足”，不得等到提交时才报错。
- **服务端最终复核**：前端投影仅为体验优化，提交仍以后端单事务 `assertStudentsNoOverlap` / 小班分流校验为准。

---

### 4.4 API 契约、Zod 校验与标准 ErrorCode (`dream-backend`)

所有接口均挂载 JWT 鉴权中间件与两道防线 Zod 校验，`dream-core` 统一抛出英文 `ApiError` + 大写 `ErrorCode`，由前端 `vue-i18n` 映射提示：

| 路由 (`Prefix: /api/dream/v1`) | 方法 | 权限角色 | 核心入参 (Zod) & 业务行为 |
| :--- | :---: | :--- | :--- |
| `/calendar/teacher-week` | `GET` | `PARENT` / `TEACHER` / `MONITOR` / `ADMIN` | `?teacherId&cycleOffset&weekIndex(1..4)`；`TEACHER` 角色严格校验仅能查本人 `teacherProfileId`（否则 `403 FORBIDDEN`）；`PARENT` 仅返回严格脱敏网格（仅本人名下孩子 1v1 课次与 `GREEN_OPEN` 可约格可见，其余学员 1v1、小班双格与 `HOLD` 全部脱敏为只读 `GRAY_OFF` 且剥离学员/小班/班长标识）；返回裁剪网格、7 色 DTO、折叠空档、负荷统计、`pendingPriceSchedule`、`resignationDate` 与 `teacherMeta`（`teacherId`/`displayName`/`priceTierPoints`/`monitorProfileId`） |
| `/calendar/student-week` | `GET` | `PARENT` / `MONITOR` / `ADMIN` | `?studentProfileId&cycleOffset&weekIndex`；**角色可见性**：PARENT 仅本人 `ACTIVE` 孩子（`student_profiles.account_id === currentUser.id`）；MONITOR 仅本人建档 `UNBOUND` 试课（`trial_owner_monitor_id === currentMonitorProfileId`）或通过 `hasMonitorDynamicAccess` 的 `ACTIVE` 学员，且班长档案非 `RESIGNED`；ADMIN 全域；TEACHER `403`；不存在/软删档案 `404 PROFILE_NOT_FOUND`，越权 `403 PROFILE_ACCESS_DENIED`；执行 1v1 优先覆盖小班与半格占格投影；随响应原子返回该学员 1v1 待排分布 `unscheduledSummary`（按价位升序并区分 `extraPrepFeePoints: 0 \| 10`，剥离持有人与实付积分，无待排返回 `[]`） |
| `/calendar/group-class-week` | `GET` | `MONITOR` / `ADMIN` | `?classId&cycleOffset&weekIndex`；非本班主理（`classes.monitor_profile_id`）且非管理员返回 `403 FORBIDDEN`；展示主讲/代课、`[G-HOLD]` 与 `🔴 待代` |
| `/calendar/today-dispatch` | `GET` | `MONITOR` / `ADMIN` | `?dayOffset(-1..3)&viewMode(TEACHER\|STUDENT_CLASS)&scope(MANAGED\|ALL)&keyword?&onlyAnomaly(boolean)`；Pattern B 单日全态网格快照（常数次批量 SQL，零 N+1），返回 `serverNowUtc8`、裁剪时间轴、`teachers[]` / `students[]` / `groupClasses[]` 列网格（含 7 色枚举、空闲 `GREEN_OPEN`、请假空闲 `RED_LEAVE`、锁休 `GRAY_LOCKED`、`HOLD`、`attendanceMark`、`isNearUnder3h`、`ticketId`、`canAnomalyRefund` 与本周已排节数）及向下兼容 `anomalies` / `items`；关键字按老师姓名、学员规范英文名（严禁 `real_name`）、小班名称/简称匹配；班长查看他组 `>=3h` 小班仅半脱敏（隐藏主理人姓名与小班详情且不进 `groupClasses[]`）；**`dayOffset=-1` 昨天视角仅计历史 `<3h` 临期记录与活跃考勤异常并开放考勤纠偏/异常回退补生，严禁常规加/撤排课** |
| `/calendar/overrides` | `PUT` | `TEACHER` / `MONITOR` / `ADMIN` | `{ teacherId, lessonDate, slotStartAt, action: 'OPEN'\|'RESTORE_OFF'\|'LOCK'\|'UNLOCK'\|'LEAVE'\|'CANCEL_LEAVE', reason? }`；严格校验当天及未来且 `< resignation_date`；班长代操作写【经办记录】 |
| `/scheduling/availability-board` | `GET` | `PARENT` / `MONITOR` / `ADMIN` | `?studentProfileId?&classId?&mode(TEMP\|FIXED\|GROUP)&dateFrom&dateTo&priceTier?`；返回符合条件的在职老师空闲分布（`UTC+8` 过去日期置空；当天自 2026-12-24 起对家长置空、对班长 / 管理员仅置空已过期格，见 [m3d_same_day_unexpired_slots.md](./m3d_same_day_unexpired_slots.md)）、周负荷与容量（`weeklyBookedCount` / `weeklyCapacity`）及是否曾教过该学员（`taughtBefore`） |
| `/scheduling/availability-contexts` | `GET` | `PARENT` / `MONITOR` / `ADMIN` | `?q(3..30)?`；按角色隔离返回 M3D 对象选择抽屉所需零 PII 摘要（学员规范英文名、`tiersByPrice` 原价位待排 TS 汇总、`preferredScheduleSlots` 常态作息偏好；管理员加载全校、班长默认加载动态关联并置顶有待排 TS 者且支持 `q>=3` 检索全校正式在读与本人试课、家长仅本人孩子且不返回小班；**已加载列表（班长动态关联/管理员全量）支持 1–2 字母本地筛选，服务端全校检索仍要求 `q>=3`**；含小班可用课次、主讲信息与全平台生效价位档位 `activePriceTiers`） |
| `/scheduling/student-candidates` | `GET` | `MONITOR` / `ADMIN` | `?q(3..30)&lessonDate(YYYY-MM-DD)&slotStartAt(0..47)&count(1..4)`；复用 `StudentProfileMapper.searchOrderCandidatesByNickname`（≥3 字符规范英文名前缀、上限 10 条、覆盖全校激活态 `ACTIVE` + 含他人创建 `UNBOUND` 试课、排除 `ARCHIVED` 与软删），并结合 `TimeslotMapper`/`ClassStudentMapper` 计算 `availableLessonCount` 与 `hasSlotConflict`；**严禁返回 `contactInfo`/`contactMask`/`lastPaidHolder`**，选中具体学员后前端复用 [M2 TDD §4.4](./m2_orders_and_deductions.md) `GET /orders/students/:studentId/verification-summary` |
| `/scheduling/batches` | `POST` | `PARENT` / `MONITOR` / `ADMIN` | `{ mode: 'TEMP_1V1'\|'FIXED_4W'\|'GROUP_4W'\|'GROUP_MAKEUP', teacherId, studentProfileId?, classId?, priceTierPoints?, slots: Array<{lessonDate, slotStartAt}>, idempotencyKey? }`；执行 4.3.4 30m 物理占位独占、学员升序行锁、2-B/离职/防误杀拦截并支持幂等防重放 |
| `/scheduling/quick-book-and-order` | `POST` | `MONITOR` / `ADMIN` | `{ studentProfileId, teacherId, lessonDate, slotStartAt, count(1..4), idempotencyKey(必填,6..64), proofKeys? }`；**禁传 `holderAccountId`/`priceTierPoints`（均由服务端按 §7.1.5 与 M2 §4.1 派生）**，先查 `idempotencyKey` 幂等短路，再同事务建单占格（冲突整体回滚） |
| `/scheduling/timeslots/:id/unschedule` | `POST` | `MONITOR` / `ADMIN` | 撤排退回待排池（小班需校验未开课并更新 `first_scheduled_at`）；按时间窗异步发站内信与变更 Email |

**家长课格附加字段（仅 `PARENT` 视图）**：`CalendarGridCellDto` 增加可选 `monitorProfileId`、`monitorWechatQrKey`、`ticketId`；`/calendar/teacher-week` 与 `/calendar/student-week` 两条家长入口都必须对本人孩子的 1v1 课次下发（小班格仅下发班长二维码，不下发 `ticketId`），用于 `<24h/<3h` 门槛提示与老师请假后的 3h 自助换师/退回；其他角色与脱敏格不得返回。家长在 teacher-week 中本人孩子的 1v1 课格必须 `isReadOnly=false`，以便渲染家长动作区。

**标准大写 `ErrorCode` 清单**：
- `OUTSIDE_BOOKING_WINDOW`（家长临约约当天、超出 1-7 天，或固定位选了过去日期）
- `CROSS_PRICE_CYCLE_FORBIDDEN`（2-B 禁止跨调价轮次排班）
- `TEACHER_RESIGNATION_BLOCKED`（命中预约离职日 `D` 及之后时段）
- `PRICE_TIER_MISMATCH`（固定位或家长临约双向价位不等）
- `RENEWAL_PROOF_PENDING_REVIEW`（在途自动续费单已传凭证待核，拦截覆盖替代）
- `SLOT_CONFLICT_DETECTED`（并发抢占或老师/学员/小班半格撞课，附带冲突清单供前端标红 `冲突待补`）
- `INSUFFICIENT_UNSCHEDULED_TS`（同价位待排期 TS 余额不足）
- `FORBIDDEN_CROSS_MONITOR_FIXED`（普通班长禁止为非本人负责老师排 1v1 固定位）

**`/calendar/student-week` 增量响应字段契约（`CalendarWeekGridDto`）**：

```json
{
  "weekStartDate": "2026-12-07",
  "weekEndDate": "2026-12-13",
  "unscheduledSummary": [
    { "priceTierPoints": 18, "extraPrepFeePoints": 0, "count": 2 },
    { "priceTierPoints": 18, "extraPrepFeePoints": 10, "count": 1 },
    { "priceTierPoints": 21, "extraPrepFeePoints": 0, "count": 6 }
  ]
}
```
- `unscheduledSummary` 仅在 `/calendar/student-week` 响应中存在（数组为空 `[]` 表示该学员当前无可用 1v1 待排课次）；`/calendar/teacher-week` 与 `/calendar/group-class-week` 不返回该字段。

**`/calendar/today-dispatch` 单日网格扩展响应契约（`TodayDispatchDto`）**：
- 保留顶层 `lessonDate`、`dayOffset`、`isReadOnlyHistory`、`viewMode`、`anomalies`、`items` 以维持既有调用方与测试契约；
- 扩展字段：
  - `serverNowUtc8`: 权威 `UTC+8` 当前时间信息（ISO 时间戳及 `HH:mm`）；
  - `visibleTimeSlots`: 当日裁剪后 30 分钟刻度序列（空日默认 `09:00–17:00`）；
  - `teachers`: 老师列数组（含 `teacherId`、`displayName`、`shortName`、`monitorProfileId`、`monitorDisplayName`、`priceTierPoints`、`weeklyBookedCount`、`isManagedByActor`、`abnormalCount`、`earliestAbnormalSlot`、`cells`）；
  - `students`: 学员列数组（仅含规范英文名 `nickname`，严禁 `real_name`）；
  - `groupClasses`: 小班列数组（管理员全校 / 班长仅本人主理且当天有课小班）。
- 单元格与条目安全裁剪：服务端统一注入 `attendanceMark`、`isNearUnder3h`、`ticketId`、`canAnomalyRefund`、`isCrossGroupMasked`、`isCrossGroupRescue`；`canAnomalyRefund` 仅以布尔值表达当前操作人是否具备异常回退补生权限（不透出资金持有人原始 `accountId`）。

---

### 4.5 数据库 Schema 演进与迁移脚本 (`db-schema/migrations/migration_v011_m3a_m3d_calendar_and_scheduling.sql`)

严格遵循 **单 Schema `dream.`、`VARCHAR(12)` 短 ID、外键防孤儿（不启用危险级联删）、与 M2 (`migration_v010`) 无缝衔接**：

```sql
-- ============================================================
-- migration_v011_m3a_m3d_calendar_and_scheduling.sql
-- 1. 扩展 dream.timeslots 排课调度与考勤挂起列（承接 migration_v010 财务骨架）
-- ============================================================
ALTER TABLE dream.timeslots
  ADD COLUMN IF NOT EXISTS lesson_date DATE NULL,
  ADD COLUMN IF NOT EXISTS slot_start_at TIME NULL,
  ADD COLUMN IF NOT EXISTS slot_end_at TIME NULL,
  ADD COLUMN IF NOT EXISTS lesson_start_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS lesson_end_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS original_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  ADD COLUMN IF NOT EXISTS current_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  ADD COLUMN IF NOT EXISTS actual_student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  ADD COLUMN IF NOT EXISTS leave_state VARCHAR(24) NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS schedule_batch_id VARCHAR(12) NULL,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS transfer_note VARCHAR(200) NULL;

ALTER TABLE dream.timeslots
  DROP CONSTRAINT IF EXISTS chk_timeslots_time_order;
ALTER TABLE dream.timeslots
  ADD CONSTRAINT chk_timeslots_time_order
  CHECK (lesson_start_at IS NULL OR (lesson_end_at IS NOT NULL AND lesson_end_at > lesson_start_at));

-- 并发查重与课表网格高频索引（统一使用 slot_kind = 'GROUP' 与 M2 CHECK 一致）
CREATE INDEX IF NOT EXISTS idx_timeslots_teacher_date_active
  ON dream.timeslots (current_teacher_id, lesson_date, slot_start_at)
  WHERE status IN ('SCHEDULED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_timeslots_orig_teacher_date_active
  ON dream.timeslots (original_teacher_id, lesson_date, slot_start_at)
  WHERE status IN ('SCHEDULED', 'COMPLETED');

CREATE UNIQUE INDEX IF NOT EXISTS idx_timeslots_student_1v1_unique
  ON dream.timeslots (actual_student_profile_id, lesson_date, slot_start_at)
  WHERE slot_kind = 'ONE_ON_ONE' AND status = 'SCHEDULED';

CREATE INDEX IF NOT EXISTS idx_timeslots_actual_student_date
  ON dream.timeslots (actual_student_profile_id, lesson_date, slot_start_at)
  WHERE status IN ('SCHEDULED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_timeslots_class_date
  ON dream.timeslots (class_id, lesson_date, slot_start_at)
  WHERE slot_kind = 'GROUP' AND status IN ('SCHEDULED', 'COMPLETED');

CREATE INDEX IF NOT EXISTS idx_timeslots_unscheduled_fifo
  ON dream.timeslots (student_profile_id, price_tier_points, created_at)
  WHERE status = 'UNSCHEDULED' AND slot_kind = 'ONE_ON_ONE';

CREATE INDEX IF NOT EXISTS idx_timeslots_emergency_rescue
  ON dream.timeslots (lesson_start_at, status, leave_state)
  WHERE status = 'SCHEDULED';

-- ============================================================
-- 2. 新建 dream.teacher_slot_occupancies（DB 级 30m 唯一并发占位 + HOLD 唯一真相源）
--    硬规约：严格 30 分钟一行；小班双格(1h)与 G-HOLD 必须拆分为连续两行共指同一 timeslot_id/renewal_order_id
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_slot_occupancies (
  id VARCHAR(12) PRIMARY KEY,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NOT NULL,
  slot_start_at TIME NOT NULL,
  slot_end_at TIME NOT NULL,
  lesson_start_at TIMESTAMPTZ NOT NULL,
  lesson_end_at TIMESTAMPTZ NOT NULL,
  occupancy_kind VARCHAR(24) NOT NULL CHECK (
    occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER', 'RENEWAL_HOLD')
  ),
  timeslot_id VARCHAR(12) NULL REFERENCES dream.timeslots(id),
  renewal_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id),
  hold_student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  hold_class_id VARCHAR(12) NULL REFERENCES dream.classes(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_teacher_slot_occupancy UNIQUE (teacher_id, lesson_date, slot_start_at),
  CONSTRAINT chk_occupancy_30m_grain CHECK (lesson_end_at = lesson_start_at + INTERVAL '30 minutes'),
  CONSTRAINT chk_occupancy_ref CHECK (
    (occupancy_kind = 'RENEWAL_HOLD'
      AND renewal_order_id IS NOT NULL
      AND timeslot_id IS NULL
      AND ((hold_student_profile_id IS NOT NULL)::int + (hold_class_id IS NOT NULL)::int) = 1)
    OR (occupancy_kind IN ('LESSON_PRIMARY', 'LESSON_SUB_COVER')
      AND timeslot_id IS NOT NULL
      AND renewal_order_id IS NULL
      AND hold_student_profile_id IS NULL
      AND hold_class_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_occupancies_renewal_order
  ON dream.teacher_slot_occupancies (renewal_order_id)
  WHERE occupancy_kind = 'RENEWAL_HOLD';

CREATE INDEX IF NOT EXISTS idx_occupancies_hold_student
  ON dream.teacher_slot_occupancies (hold_student_profile_id, lesson_date)
  WHERE occupancy_kind = 'RENEWAL_HOLD';

CREATE INDEX IF NOT EXISTS idx_occupancies_timeslot
  ON dream.teacher_slot_occupancies (timeslot_id)
  WHERE timeslot_id IS NOT NULL;

-- ============================================================
-- 3. 新建 dream.slot_overrides（纯 3 态教师可用性覆盖表 · M3A SSOT · 含权威时刻）
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.slot_overrides (
  id VARCHAR(12) PRIMARY KEY,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NOT NULL,
  slot_start_at TIME NOT NULL,
  slot_end_at TIME NOT NULL,
  lesson_start_at TIMESTAMPTZ NOT NULL,
  lesson_end_at TIMESTAMPTZ NOT NULL,
  override_type VARCHAR(24) NOT NULL CHECK (
    override_type IN ('TEMP_OPEN', 'LOCKED_UNAVAILABLE', 'LEAVE_UNAVAILABLE')
  ),
  source_before VARCHAR(16) NULL CHECK (source_before IN ('TEMPLATE', 'TEMP_OPEN')),
  reason VARCHAR(200) NULL,
  created_by VARCHAR(12) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (teacher_id, lesson_date, slot_start_at),
  CONSTRAINT chk_slot_override_30m_grain CHECK (lesson_end_at = lesson_start_at + INTERVAL '30 minutes')
);

CREATE INDEX IF NOT EXISTS idx_slot_overrides_cleanup_date
  ON dream.slot_overrides (lesson_date);

-- ============================================================
-- 3a. DB 级防漂移触发器：UTC+8 派生时间列强一致校验 & 代课跨表一致性延迟约束
-- ============================================================
CREATE OR REPLACE FUNCTION dream.fn_assert_utc8_slot_columns() RETURNS trigger AS $$
BEGIN
  IF NEW.lesson_start_at IS NOT NULL THEN
    IF NEW.lesson_date IS NULL OR NEW.slot_start_at IS NULL OR NEW.slot_end_at IS NULL
       OR NEW.lesson_end_at IS NULL
       OR ((NEW.lesson_date + NEW.slot_start_at) AT TIME ZONE 'Asia/Shanghai') <> NEW.lesson_start_at
       OR ((NEW.lesson_date + NEW.slot_end_at) AT TIME ZONE 'Asia/Shanghai') <> NEW.lesson_end_at THEN
      RAISE EXCEPTION 'Derived UTC+8 date/time columns mismatch authoritative lesson_start_at/lesson_end_at'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_timeslots_utc8_consistency ON dream.timeslots;
CREATE TRIGGER trg_timeslots_utc8_consistency
  BEFORE INSERT OR UPDATE ON dream.timeslots
  FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_utc8_slot_columns();

DROP TRIGGER IF EXISTS trg_occupancies_utc8_consistency ON dream.teacher_slot_occupancies;
CREATE TRIGGER trg_occupancies_utc8_consistency
  BEFORE INSERT OR UPDATE ON dream.teacher_slot_occupancies
  FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_utc8_slot_columns();

DROP TRIGGER IF EXISTS trg_overrides_utc8_consistency ON dream.slot_overrides;
CREATE TRIGGER trg_overrides_utc8_consistency
  BEFORE INSERT OR UPDATE ON dream.slot_overrides
  FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_utc8_slot_columns();

CREATE OR REPLACE FUNCTION dream.fn_assert_sub_cover_consistency() RETURNS trigger AS $$
DECLARE v_ts_id VARCHAR(12);
DECLARE v_orig VARCHAR(12);
DECLARE v_curr VARCHAR(12);
DECLARE v_status VARCHAR(16);
DECLARE v_sub_count INT;
DECLARE v_match_count INT;
BEGIN
  v_ts_id := COALESCE(NEW.timeslot_id, OLD.timeslot_id, NEW.id, OLD.id);
  SELECT id, original_teacher_id, current_teacher_id, status
    INTO v_ts_id, v_orig, v_curr, v_status
    FROM dream.timeslots WHERE id = v_ts_id;
  IF NOT FOUND OR v_status <> 'SCHEDULED' THEN RETURN NULL; END IF;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE teacher_id = v_curr)
    INTO v_sub_count, v_match_count
    FROM dream.teacher_slot_occupancies
   WHERE timeslot_id = v_ts_id AND occupancy_kind = 'LESSON_SUB_COVER';
  IF v_curr IS DISTINCT FROM v_orig THEN
    IF v_sub_count = 0 OR v_match_count <> v_sub_count THEN
      RAISE EXCEPTION 'LESSON_SUB_COVER teacher mismatch with timeslots.current_teacher_id' USING ERRCODE = '23514';
    END IF;
  ELSIF v_sub_count > 0 THEN
    RAISE EXCEPTION 'Orphan LESSON_SUB_COVER occupancy while current_teacher_id == original_teacher_id' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_ts_sub_cover_consistency ON dream.timeslots;
CREATE CONSTRAINT TRIGGER trg_ts_sub_cover_consistency
  AFTER INSERT OR UPDATE OF current_teacher_id, original_teacher_id, status ON dream.timeslots
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_sub_cover_consistency();

DROP TRIGGER IF EXISTS trg_occ_sub_cover_consistency ON dream.teacher_slot_occupancies;
CREATE CONSTRAINT TRIGGER trg_occ_sub_cover_consistency
  AFTER INSERT OR UPDATE OR DELETE ON dream.teacher_slot_occupancies
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION dream.fn_assert_sub_cover_consistency();

-- ============================================================
-- 4. 新建 dream.schedule_batch_tasks（排课调度批流水 · 含防重幂等键）
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.schedule_batch_tasks (
  id VARCHAR(12) PRIMARY KEY,
  idempotency_key VARCHAR(64) NULL,
  batch_mode VARCHAR(24) NOT NULL CHECK (
    batch_mode IN ('TEMP_1V1', 'FIXED_4W', 'GROUP_4W', 'GROUP_MAKEUP', 'QUICK_BOOK_ORDER')
  ),
  operator_id VARCHAR(12) NOT NULL,
  operator_role VARCHAR(16) NOT NULL,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  class_id VARCHAR(12) NULL REFERENCES dream.classes(id),
  price_tier_points INT NULL,
  scheduled_count INT NOT NULL,
  remaining_unscheduled_count INT NOT NULL DEFAULT 0,
  replaced_renewal_order_id VARCHAR(12) NULL REFERENCES dream.course_orders(id),
  slot_snapshots_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_schedule_batch_idempotency
  ON dream.schedule_batch_tasks (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_schedule_batch_tasks_teacher
  ON dream.schedule_batch_tasks (teacher_id, created_at DESC);
```

**迁移后验证 SQL**：
```sql
SELECT column_name, data_type FROM information_schema.columns
WHERE table_schema = 'dream' AND table_name = 'timeslots'
  AND column_name IN ('lesson_date', 'original_teacher_id', 'current_teacher_id', 'leave_state');
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'dream' AND table_name IN ('teacher_slot_occupancies', 'slot_overrides', 'schedule_batch_tasks');
SELECT indexname FROM pg_indexes WHERE schemaname = 'dream'
  AND indexname IN ('uq_teacher_slot_occupancy', 'idx_timeslots_student_1v1_unique', 'uq_schedule_batch_idempotency');
```

---

### 4.6 前端交互架构、Tailwind 7 色 Token 与 PWA 缓存 (`dream-frontend`)

1. **100% Tailwind CSS 与标准组件复用**：
   - 严禁手写 `<style>` 或 `fixed inset-0` 自制遮罩；全部动作抽屉、老师切换半屏面板、小班只读抽屉统一复用 `components/ui/`（`DreamBottomSheet`、`DreamDrawerSelect`、`DreamModal`、`DreamButton`）；
   - 7 色卡片严格对齐 `DESIGN.md §2.3` 浅底+深字+语义边框规范（如 `bg-orange-50 text-orange-800 border-orange-300`、`border-dashed` 区分 `HOLD`/`G-HOLD`、`bg-teal-50 text-teal-800 border-teal-300 h-[56px]` 表示小班双格）；
   - 弹窗/抽屉内校验错误（如跨价位提示、`<3h` 确认、并发冲突列表）绑定局部 `modalError`，严禁使用全局 Toast 覆盖遮罩，并在每次打开/重开抽屉时清零 `modalError`。
   - **【Step 1 老师空闲大盘 · 紧凑微格与选人抽屉】**：`/scheduling/availability` 采用子页顶栏（`meta.backTo: '/'`，隐藏底部 TabBar）+ `AvailabilityContextSheet`（规范英文名检索、班长 `>=3` 字符受控补选、`>10` 人默认收起 `A–Z` 索引、原价位待排汇总与小班列表）+ 4 固定时段（默认 `中 10-15`）+ 零空闲过滤 + 7 列×10/12 行 `h-1.5 w-4` 半小时微格矩阵与周几/整点双向叠加聚焦高亮 + 5/20 分页上限。
     - **2026-12-25 增量扩展（价位筛选标签简化、默认全部回落与移动端多行换行 · 零后端/DB 变更）**：
       - **标签文案**：筛选栏左侧标签由「原价位档位 / Original Tier」简化为 **`价位` / `Price Tier`**（`scheduling.priceTierFilterLabel`）；Step 2 规则说明与学员上下文条中强调正交口径的业务术语保持不变。
       - **默认选中与回落契约**：`pickDefaultPriceTierForStudent` 对无选定学员或学员无正数可用原价位待排课次（含 0 课次待认领试课学员）一律返回 **`'all'`**（替换原 `'16'` 硬编码兜底）；单一/多价位学员仍保持“选唯一档 / 选节数最多档（并列升序首档）”；1vN 小班维持按 `feePointsPerLesson` 匹配（不在启用字典中时回落 `'all'`）。主动清空对象或切换为 0 待排学员时自动重置为 `'all'`；同一对象下手动切换价位后，切换 `本周/下周` 或 `早/中/下/晚` 时段不重置 `priceFilter`。
       - **移动端自适应换行**：价位胶囊容器移除单行定高与 `overflow-x-auto` 横向滚动裁剪，改为 `flex-wrap` 多行自动折行紧凑布局（`价位` 标签独立对齐首行左侧），确保 `390px` 视口下所有启用价位胶囊（含 `>= 8` 档）全量可见、无横向滚动条与尾部裁切；复用既有 `GET /scheduling/availability` 与客户端筛选契约，零 API/DB 变更。
   - **【Step 2 老师课表 · 排课复选态】**：从大盘点「选取」带 `weekOffset`/`mode`/`studentProfileId`/`classId` 定位至对应周，自动开启 `[ 仅看可约 ✓ ]`（关闭展开 `06:00–24:00` 36 行）、高对比顶部模式切换（普通班长面对非本人负责老师物理禁用 `连续 4 周批量`）、1v1 临时课 1–7 天窗与 1~4 节连约抽屉、4 周并行网格穿透（第 1 周模板同步 `FOLLOW_TEMPLATE` 周，支持逐周 `ADJUSTED` 与 `恢复跟随第 1 周`）、小班 56px 连续双格磁吸、学员作息偏好 `★约` 角标及吸底加粗核对栏。
   - **【代学员约课 / 2 步合 1 步快速录单】学员检索核验复用**：`DreamDrawerSelect` 默认列表仅展示当前操作人动态关联学员（无关联时显空态引导，不兜底全校）；搜索输入 `< 3` 字符不发请求并显示字数引导，$\ge 3$ 字符经 `300ms` 防抖调用 `GET /scheduling/student-candidates` 返回最多 `10` 条候选（仅显规范英文名、可用课次与撞课提醒）；选中具体学员后，**L4 `NetworkOnly`** 调用 `GET /orders/students/:studentId/verification-summary` 展示脱敏联系方式后四位（`<=4` 位全显）与上次「已付款」资金持有人，跨班长时展示浅黄温和非阻断提醒。
2. **单屏 7 列 Excel 网格、Tab 2 自家课表隔离与排课复选态状态机 (`useCalendarStore`)**：
   - 网格采用 CSS Grid：`grid-template-columns: 44px repeat(7, minmax(0, 1fr))`；
   - 移动端 30 分钟格固定 `h-[24px]`/`h-[28px]`，小班双格 `h-[54px]`/`h-[56px]`；
   - **Tab 2【自家课表】物理隔离与底部只读【待排课次】汇总区**：当路由为 `/parent/schedule`、`/monitor/schedule` 或 `/admin/schedule` 时，即使账号具备 `monitor`/`admin` 权限，前端仍锁定为 `STUDENT` 自家孩子视图——隐藏视角切换器、目标下拉、`空闲大盘` 与 `进入排课选格` 按钮及空容器卡片；仅当名下孩子数 $\ge 2$ 时显示多孩切换器（仅有 1 个孩子时隐藏孩子姓名条；0 个孩子时展示引导添加空态）；教务师/生/班排课入口统一走 `/scheduling/availability` 与 `/calendar?...`；
     - **页面最底部只读【待排课次】汇总区（替代原顶栏资产胶囊）**：在 `viewKind === 'STUDENT'`、非无孩空态且非排课复选态时（**同步覆盖 Tab 2【自家课表】与班长/管理员从 Tab 3 穿透进入的管理端【学员周课表】**），于页面最底部（7 色图例卡片下方）渲染纯只读汇总容器（Tailwind 圆角浅灰底卡，禁放交互事件与跳转链接）；`TEACHER`（含单师可约穿透态）与 `GROUP_CLASS` 视图不渲染。
     - 展示规则：当 `grid.unscheduledSummary` 非空时，按后端升序结果逐项格式化并通过 `vue-i18n` 映射（中文：`待排课次：18积分 × 2节；18积分(含备课费) × 1节；21积分 × 6节`；英文：`Unscheduled: 18 Pts × 2; 18 Pts (Prep) × 1; 21 Pts × 6`；严禁出现禁用词“未排课次”），多档位超宽自动换行；当 `unscheduledSummary` 为空数组时展示 `待排课次：0 节`（英文 `Unscheduled: 0`）。切换多孩或完成约课/请假/撤排刷新网格时随 `calendarStore.grid` 同步更新，零额外请求。
   - **排课复选态本地草稿（`选格草稿中` / `草稿回传`）**：仅驻留 Pinia 内存会话，按第 1~4 周分别记录 `weekState: 'TEMPLATE' | 'FOLLOW_TEMPLATE' | 'ADJUSTED' | 'CONFLICT_PENDING'`；切换周次保留各周微调，点击 `[ 恢复跟随第 1 周 ]` 重新按模板穿透并校验；提交成功后触发刚排定单元格 `animate-pulse` 1 秒微闪烁（Success Flash）并局部刷新网格。
3. **PWA 4 级缓存与 `MinuteBucketCache` 对齐**：
   - **L2 Pinia 内存 + L3 IndexedDB**（Pattern C SWR）：仅缓存“家长/老师常用本周课表只读视图”（按 `userId + role + profileId` 隔离键），进入页面先秒出缓存，后台静默拉取最新接口；
   - **排课复选态与今日调度**：严禁使用过时缓存直接提交，进入排课复选态与今日调度强制实时网络请求（Pattern B）；提交变更后立即触发当前用户相关日历与待办角标缓存失效；
   - **服务端整点分钟缓存**：`MinuteBucketCache`（TTL `60s`，仅缓存静态老师字典与价位字典等低频只读数据，日历网格与空闲大盘受高频并发抢占约束直接走 indexed PostgreSQL 查询，确保零脏读）。

---

### 4.7 异步与定时任务设计 (`dream-worker` + `TaskRelay`)

严格遵守 `TDD_STANDARDS.md §2.2` 与 `CODING_STANDARDS.md`，**零 `node-cron` / `setInterval`**。周一 `08:30` 自动续费唯一归属 M2 `AutoRenewalBatchWorkflow` 触发入口（M3 只提供 `ScheduleHoldPort` 被调用，不再声明重复的 `weeklyMondayPipeline` `08:00`/`08:30` 任务）：

| Job 文件 (`dream-worker/src/jobs/`) | TaskRelay Cron (`Asia/Shanghai`) | 核心职责与 M3A/M3D 边界 |
| :--- | :--- | :--- |
| `pollLeaveAndHold.job.ts` | `*/10 * * * *` | 1. 扫描 1v1 `RENEWAL_HOLD` 逾期作废（截点按 M2 `§4.3.4a` 含 `0/4` 周日 `00:00`；**`已传凭证待核` 豁免**）；<br>2. 清理作废单关联的 `dream.teacher_slot_occupancies (occupancy_kind='RENEWAL_HOLD')` 恢复 🟢 空闲。 |
| `dailyMaintenanceCleanup.job.ts` | `45 3 * * *` | 每日 `03:45 Asia/Shanghai` 物理清理 `dream.slot_overrides WHERE lesson_date < ((NOW() AT TIME ZONE 'Asia/Shanghai')::date - INTERVAL '90 days')`（严格用 `UTC+8` 日期而非容器 `CURRENT_DATE`），严禁触碰 `dream.timeslots`、`dream.teacher_slot_occupancies` 与 `dream.schedule_batch_tasks`。 |

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响等级 | 发生概率 | 缓解措施与兜底机制 |
| :--- | :---: | :---: | :--- |
| **空网格幻读或小班双格/双师代课导致的老师轴超卖** | 高 | 中 | 老师轴已实现 DB 物理唯一闭合：`dream.teacher_slot_occupancies` 强制严格 30 分钟一行（小班双格/G-HOLD 展开为连续 2 行）、`UNIQUE(teacher_id, lesson_date, slot_start_at)` 及代课双行 + 跨表延迟约束触发器，按 `classes FOR SHARE -> student_profiles FOR UPDATE -> occupancies/overrides` 升序防死锁，双并发必有一方 `409 SLOT_CONFLICT_DETECTED`。 |
| **学员并发约 1v1 与所属小班双格撞课（学员轴）** | 高 | 中 | **分层闭合边界（已按 §9 #6 方案 A 定稿）**：学员 `1v1 vs 1v1` 由 `idx_timeslots_student_1v1_unique` DB 物理兜底；**学员 `1v1 vs 小班双格` 采用「`student_profiles FOR UPDATE` 升序行锁串行 + M3A 投影退让/写双格整节检测（应用层双检）」**（M1C 学员入班同样锁定 `student_profiles FOR UPDATE` 保证并发互斥）。 |
| **周一 `01:00` 清场误杀 `已传凭证待核` 的 1v1 续费 `HOLD`** | 高 | 低 | `pollLeaveAndHold.job.ts` 与 `ScheduleHoldPort` 在作废释放前必须校验关联订单状态/凭证（`has_proof = FALSE` 且无有效审核中凭证）；M3D 待排池替代新排固定位前同样调用 `OrderDeductionPort.checkActiveAutoRenewalOrders`，命中则抛出 `RENEWAL_PROOF_PENDING_REVIEW` 阻断覆盖。 |
| **390px 移动端渲染高密度 7 列 × 36 行出现滚动卡顿** | 中 | 中 | 默认应用智能外接裁剪 $[T_{\min}, T_{\max}]$ 与连续 $\ge 2\text{h}$ 长空档折叠（纵向高度缩减 35%~50%），网格卡片采用纯 Tailwind CSS 轻量 Flex/Grid，避免深层组件嵌套与动态重排。 |
| **底部「待排课次」汇总与网格时序不同步或泄漏资金持有人/备课费混算** | 中 | 低 | `unscheduledSummary` 与 `student-week` 网格同接口原子查询返回，避免独立请求造成的切换孩子时序错位；复用 `idx_timeslots_fifo` 部分索引并在 Service 层显式剥离 `holderAccountId`/`totalPoints`，按 `(priceTierPoints, extraPrepFeePoints)` 双字段有序输出，确保同价位含/不含备课费严格分开标注。 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

按 [TECHNICAL_MODULE_ARCHITECTURE.md §6](../TECHNICAL_MODULE_ARCHITECTURE.md) 分批有序落地：
1. **Phase 1（DB 迁移与 `dream-core/src/db/` Mapper 层）**：编写并执行 `migration_v011_m3a_m3d_calendar_and_scheduling.sql`（含 `chk_occupancy_30m_grain`、HOLD 二选一 `chk_occupancy_ref`、UTC+8 触发器与代课跨表 `CONSTRAINT TRIGGER`）；在 **`dream-core/src/db/`** 统一落地 `TimeslotMapper`、`TeacherSlotOccupancyMapper`、`SlotOverrideMapper`、`ScheduleBatchTaskMapper` 及 DI 单元测试（覆盖 `dream.` 前缀、12 位短 ID、**小班 18:00–19:00 双格 vs 1v1 18:30 必冲突 409**、双师代课一致触发器拦截、错位 UTC+8 拒绝 `23514`）。
2. **Phase 2（核心领域服务与 Port 实现）**：在 `dream-core/src/modules/scheduling/` 实现 `CalendarGridService`（外接裁剪、7 色 `TEAL_GROUP` 投影、1v1 优先覆盖小班算法）、`SlotOverrideService`、`SchedulingEngineService`（1v1 临约/固定位/小班批量/2 步合 1 步必填 `idempotencyKey` + Step 0 短路 + 同参异 key 双击仅落一笔 PAID 单）、`ScheduleHoldService`（双格拆 2 行、`hasActiveHolds`）；实现 M1B `TeacherScheduleQueryPort` 与 M2 `OrderDeductionPort` 对接，补齐 2-B 跨调价、离职日、防误杀、学员行锁并发与 IDOR 单测。
3. **Phase 3（Backend HTTP API & TaskRelay Jobs）**：实现 `calendar.routes.ts` / `scheduling.routes.ts` 及 `dream-worker` 中 `pollLeaveAndHold.job.ts` / `dailyMaintenanceCleanup.job.ts`（`UTC+8` 90 天清理）对接。
4. **Phase 4（Frontend 视图与 UI 门禁）**：实现 `/calendar`（含复选态与小班专属周课表，以及 Tab 2【自家课表】与管理端【学员周课表】页面最底部只读【待排课次】汇总区）、`/dispatch/today`、`/scheduling/availability` 与 `components/ui/` 抽屉（含空闲格代约/快速录单抽屉接入 `GET /scheduling/student-candidates` 与 M2 `verification-summary` 核验条）；补齐 `CalendarGridService` 单测（覆盖 `unscheduledSummary` 升序、备课费分离、排除 `RENEWAL_HOLD`/`GROUP`、剥离持有人与 `0` 节返回 `[]`）及前端组件/E2E 验证，全量通过 `npm run audit:ui --workspace=@topeetop/dream-frontend` 与 Playwright 核心排课/撞课 E2E。

---

## 7. 生产就绪性 (Production Readiness · 安全 / 监控 / 回滚)

### 7.1 安全与权限合规自检（9 项强制基线）
1. **认证**：全部 `/api/dream/v1/calendar/*` 与 `/api/dream/v1/scheduling/*` 路由强制挂载 JWT 中间件；`dream-worker` 内部任务强制校验 `x-task-relay-token`。
2. **授权与防 IDOR**：家长端 `/calendar/student-week` 与临约提交强制校验 `student_profiles.account_id === currentUser.id`；`TEACHER` 访问 `/calendar/teacher-week` 严格限定只能查本人 `teacherProfileId`；**`MONITOR` 访问 `/calendar/student-week` 必须校验本人 `UNBOUND` 试课归属（`trial_owner_monitor_id`）或 `hasMonitorDynamicAccess`，禁止仅凭学员 ID 跨关系读取，`ADMIN` 全域放行**；普通班长提交 `FIXED_4W` 强制校验 `teacher_profiles.monitor_profile_id === currentMonitorProfileId`（或本人主理 `classes.monitor_profile_id` 且已委任该老师的小班）；跨组半脱敏严格隐藏非主理小班主理人姓名。
3. **敏感信息脱敏**：日志仅输出 `teacherId`、`studentProfileId`、`batchId`、`slotCount`，严禁打印家长手机号/微信/账务凭证或完整请求体。
4. **输入校验与防注入**：Controller 层执行严格 Zod Schema 校验（如 `count: 1..4`、日期格式 `YYYY-MM-DD`、`slotStartAt` 30 分钟整点校验），Mapper 100% 使用参数化 SQL `$1, $2...`。
5. **越权写入防护**：禁止前端传入 `holder_account_id` 或 `price_tier_points` 覆盖已购 TS 财务快照；2 步合 1 步快速录单由服务端校验并派生快照。
6. **并发防重放与幂等**：`TaskRelay` 派发携带 `x-relay-scheduled-time` 与幂等任务键；`POST /scheduling/quick-book-and-order` **强制要求前端传入确定性 `idempotencyKey`**（如基于 `(operatorId, studentId, teacherId, lessonDate, slotStartAt, count)` 动作请求键），事务 Step 0 短路 + `uq_schedule_batch_idempotency` + 同事务 `teacher_slot_occupancies` 物理占格唯一键冲突整体回滚联合防止重复 `PAID` 建单；`POST /scheduling/batches` 支持可选 `idempotencyKey`。
7. **隐私最小化**：老师/班长日历格严禁输出学员中文小名；家长小班投影严禁返回 `G-HOLD`、待排池、在读人数或同学名单；`GET /calendar/student-week` 返回的 `unscheduledSummary` 严禁包含 `holderAccountId`、`orderId` 或实付积分 `totalPoints`；`GET /scheduling/student-candidates` 严禁返回任何联系方式或历史持有人字段，仅支持 `>=3` 字符规范英文名前缀检索且上限 `10` 条（禁止按手机号/微信号后四位或中文小名反搜），选中后由 M2 `verification-summary` 单学员脱敏返回且禁止落入 L3 缓存。
8. **CORS 与传输安全**：遵循 `dream-backend` 统一 HTTPS 与受控源白名单配置。
9. **依赖与构建安全**：不引入额外调度/缓存三方库，后端构建经 `esbuild --minify` + `javascript-obfuscator` 处理。

### 7.2 可观测性与回滚预案
- **关键监控指标**：排课并发冲突率（`SLOT_CONFLICT_DETECTED` 占比）、`GET /calendar/teacher-week` P95 耗时（目标 `< 200ms`）、`pollLeaveAndHold` 每次扫描释放 `HOLD` 数量及 `RENEWAL_PROOF_PENDING_REVIEW` 豁免计数。
- **回滚策略**：`migration_v011` 仅新增可空列与独立新表，不破坏 `migration_v010` 既有列结构；若新排课接口异常，可通过版本回滚关闭路由入口，已落盘 TS 可由班长在 M3A 逐节执行 `[ 撤排退回课次 ]` 退池并同步删除对应 `teacher_slot_occupancies` 占用行，无数据损毁风险。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

- [x] **SQL 隔离与 BaseMapper DI**：全部 SQL 收敛于 `dream-core/src/db/` 的 `TimeslotMapper` / `TeacherSlotOccupancyMapper` / `SlotOverrideMapper` / `ScheduleBatchTaskMapper`，继承 `BaseMapper` 并支持注入 `DatabaseService`；Service/Controller 零 SQL。
- [x] **单 Schema 与 12 位短 ID**：全表显式使用 `dream.` 前缀，新表主键 `VARCHAR(12)` 由 `generateShortUuid()` 生成，并补充完整防孤儿外键引用。
- [x] **跨表加锁顺序与 DB 防超卖**：小班操作先 `dream.classes FOR SHARE`，再写 `teacher_slot_occupancies` 物理独占行并锁定 `slot_overrides FOR UPDATE`。
- [x] **`dream-core` 语言中立**：`ApiError` 仅含标准英文诊断与大写 `ErrorCode`，前端 `vue-i18n` 映射翻译。
- [x] **100% Tailwind CSS 与组件复用**：禁用 `<style>` 与手写 `fixed inset-0`；复用 `components/ui/`；`modalError` 局部分离。
- [x] **异步与定时任务边界**：零 `node-cron`/`setInterval`，全部走 `dream-worker` + `TaskRelay` 5 位 Cron (`Asia/Shanghai`)，单一入口不与 M2 重复。
- [x] **零额外 DB 变更与隐私隔离**：`unscheduledSummary` 复用 `dream.timeslots` 既有部分索引 `idx_timeslots_fifo` 与 `TimeslotMapper.listUnscheduledSummaryByStudent`，Service 层剥离 `holderAccountId`/`totalPoints` 且禁止在 `teacher-week`/`group-class-week` 返回。

---

## 9. 待定事项、假设与待拍板决策 (Open Questions & Decisions)

### 已确认假设与待确认交互细节 (1–2)
1. **与 M2 `migration_v010` 衔接（已对齐）**：`migration_v010` 建立 `dream.timeslots` 财务快照骨架（`slot_kind IN ('ONE_ON_ONE','GROUP')`），`migration_v011` 通过 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` 无损扩展排课字段。
2. **1v1 固定位第 1 周跨调价周的交互细节**：若 4 周窗口中第 1~2 周在调价前、第 3~4 周在调价后，第 1 周模板穿透时第 3~4 周直接标记为 `调价不可跨轮禁用`（不可切换选中，也不计入 `冲突待补`），避免误导操作人尝试手工补格。

### 已拍板跨模块决策 (3–8 · 两轮红队已全部按方案 A 定稿)
3. **[红队 R1 ① & §二.1–2] 空网格并发防超卖 & HOLD 单一真相源方案（已拍板 · 方案 A）**：新增轻量占用锁定表 **`dream.teacher_slot_occupancies`**（`UNIQUE (teacher_id, lesson_date, slot_start_at)`），统一锁住主讲 `LESSON_PRIMARY`、代课 `LESSON_SUB_COVER` 与续费预占 `RENEWAL_HOLD`，同时保持 `slot_overrides` 为纯 3 态教师可用性调整表互不覆盖；`migration_v010` 已移除 `dream.timeslots.is_hold`，全库零双真相源。
4. **[红队 R1 ③ & §二.6] M3 与 M2 跨事务调用 `OrderDeductionPort` 边界（已拍板 · 方案 A）**：已在 [M2 TDD §4.1](./m2_orders_and_deductions.md) 正式补齐 **`OrderDeductionPort`**（支持外部传入 `client: PoolClient` 的 `checkActiveAutoRenewalOrders`、`cancelOrderWithClient` 与 `createPaidTempOrderAndMintTimeslots`）并对齐 `ScheduleHoldPort` `(client, params)` 调用签名，保证「替代未传凭证 HOLD」与「2 步合 1 步快速录单」全流程单事务原子性。
5. **[红队 R1 ④] 周一 `08:30` 自动续费定时任务唯一归属（已拍板 · 方案 A）**：仅保留 M2 的单一 `30 8 * * 1` 任务入口（`AutoRenewalBatchWorkflow` 调 M2 出单 + 调 M3 `ScheduleHoldPort.reserveHolds`），M3 不重复声明 `weeklyMondayPipeline.job.ts`（`0 8 * * 1` 催办归 M5A），物理消除双重触发风险。
6. **[红队 R2 ②] 学员轴（1v1 vs 已绑定小班双格）并发撞课防线方案（已拍板 · 方案 A）**：所有写排课（1v1 临约/固定位/快速录单/挪位及小班整班排课遍历当前全部 `ACTIVE` 学员）与 M1C 学员入班绑定均先按 `student_profile_id` 升序锁定 `dream.student_profiles` 行（`FOR UPDATE`）再复核 `timeslots` 与 `class_students` 零重叠，并在 §5 风险表显式区分「老师轴 DB 物理唯一、学员轴行锁串行 + 应用双检」，无需新增跨模块学员占位同步表。
7. **[红队 R2 ①] `teacher_slot_occupancies` 小班连续双格 / `G-HOLD` 物理占格方式（已拍板 · 方案 A）**：保持严格 30 分钟一行、复用现有 `UNIQUE (teacher_id, lesson_date, slot_start_at)`，所有 1 小时小班与 `G-HOLD` 强制拆分为前后两半格共 2 行（共指同一 `timeslot_id` / `renewal_order_id`，受 `chk_occupancy_30m_grain` 约束），零 PostgreSQL 扩展依赖。
8. **[红队 R2 ④ & ⑤] `UTC+8` 派生列一致与代课三表防漂移的 DB 硬约束机制（已拍板 · 方案 A）**：在 `migration_v011` 通过 `fn_assert_utc8_slot_columns()` `BEFORE INSERT OR UPDATE` 触发器（兼容 `23:30–24:00` 且规避 `AT TIME ZONE` 非 `IMMUTABLE` 限制）强制校验日期/时刻一致，并通过 `fn_assert_sub_cover_consistency()` `DEFERRABLE INITIALLY DEFERRED` 约束触发器在提交前校验 `LESSON_SUB_COVER.teacher_id === timeslots.current_teacher_id`。
