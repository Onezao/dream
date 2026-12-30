# 技术设计文档 (TDD) — M3B：考勤、弹性挪位与代课调度

> **文档状态**: ✅ 已评审定稿 (Approved - 完成红队审查与全部跨模块决策闭环，2026-12-01)
> **创建日期**: 2026-12-01（依据红队评审修复：删除 `entity_state_logs` 重复建表并对齐 M2 v010 列名 `from_status/to_status/actor_account_id/context_json/trace_id`；`slot_kind` 全篇统一为 `'GROUP'`；补全 `SettlementFreezeCheckStub` Fail-Closed `503 SETTLEMENT_GUARD_NOT_READY` 与 M5 共享序列化锁；工单表统一为 `dream.substitution_tickets`，修复 `attribution` 可空、`SUBSTITUTE_ABSENT` `cancel_code` 与 `uq_sub_tickets_timeslot_active` 活跃态唯一索引；补全 `teacher_leave_slots` 防并发重单、`attendance_anomalies` 一致性 CHECK、`dream-core/src/db/` Mapper 归位、M3A `teacher_slot_occupancies`/`SlotOverridePort` 对接、真实 `schema.sql` 列名、UTC+8 口径及 `3000` 字符 `Process Note`）
> **所属架构文档**: [docs/TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 第 10 项（`1 : 1` 独立 TDD）
> **覆盖范围**: [M3B 考勤、弹性挪位与代课调度](../prd/m3b_attendance_substitution.md)
> **关联基线规范**:
> - [工程与编码规范 (CODING_STANDARDS.md)](../CODING_STANDARDS.md)
> - [核心业务规则与财务分账规约 (BUSINESS_RULES.md)](../BUSINESS_RULES.md)
> - [TDD 编写与技术选型规范 (TDD_STANDARDS.md)](../TDD_STANDARDS.md)
> - [UI 视觉与设计系统 (DESIGN.md)](../../DESIGN.md)
> - [全局统一术语表 (GLOSSARY.md)](../GLOSSARY.md)
> - 前序依赖 TDD：[M0 工作台壳层](./m0_workspace_shell.md)、[M1A 学员档案](./m1a_student_profile.md)、[M1C&M1E 小班与课件](./m1c_m1e_classes_and_courseware.md)、[M2 购课与清退](./m2_orders_and_deductions.md)、[M3A&M3D 日历与排课](./m3a_m3d_calendar_and_scheduling.md)

---

## 1. 上下文与业务背景 (Context)

M3B 是 Dream 教务系统围绕“已排期 TS 课中与课前履约变动”的唯一规则与状态机引擎，承接从 M3A 日历单元格抽屉、Tab 3 应急待办与老师工作台发起的全部履约调度动作：

1. **1v1 弹性请假、同师挪位与直接更换实际上课学员（财课分离）**：
   - 彻底废除 `12.5%` 学员请假次数硬拦截与急病通道 B；保留家长端自助门槛（请假 `<24h` 禁用、同师挪位 `<3h` 禁用），**班长与管理员不设时间硬锁**（`<3h` 弹出温和确认弹窗，并支持对学员临期请假二选一：`通融退回` 或 `按学员旷课整节扣课`）。
   - 确立 **`<3h` 跨班长紧急驰援豁免**（严格限定 9 项急救动作集，全量记入操作人【经办记录】并向原负责班长/主理人发 M4 中性知会；`>=3h` 及跨家庭换人/异常补生严格按师归属隔离）。
   - **直接更换实际上课学员**替代原独立转让模块：保持原购课单与资金持有人绝对不变，跨家庭换人强制填写 `1–200 字` 协调备注并通知双方家长（严禁向新家长透出财务信息）。
2. **老师 1～12 格批量请假、一步代课双出口与智能筛师**：
   - 支持同日连续或跳格勾选 `1～12` 格请假并顺带补录 `Process Note` / `Student Note` 交接快照；
   - **【请假 / 指派代课】一步代课兼支持双出口**（`1～4` 节合并提交，`<24h` 默认计原师非常规，`>=24h` 强制单选 `老师原因` vs `教务/学员主动调剂`），按最终态严格合并发送唯一 `1` 条通知；
   - 智能筛师按 `熟客优先 -> 同价位/±1档/其他档位 -> 当周负荷较少` 排序，命中 `>= +2 档` 触发浅黄成本预警并打标 `[跨高档代课]`；
   - 严守**撤销代课防空堂分流**与**原师销假不自动解绑已指派代课**防线。
3. **考勤门禁、代课态归属与三大只读流水（`《出勤异常记录》` / `【经办记录】` / `【授课历史】`）**：
   - 全端强制 `当前时间 >= 开课时间` 考勤门禁（老师仅可标正常或学员旷课，不可自标老师旷课/迟到/早退）；
   - 已结课但实际未上的 TS 支持互斥操作【异常未上课回退补生】（未入已完成转账且未入已打款课酬单前可作废原 TS 并补生 1 节新待排 TS，同步取消已履约代课工单）。

---

## 2. 问题定义 (Problem Statement)

在架构与并发实现层面，M3B 需攻克以下 6 个核心技术挑战：

1. **一步代课与多节合并提交的原子性及“零二次轰炸”通知边界**：班长在同日连选 `1～4` 节执行一步代课或代请假时，必须在单个数据库事务内原子更新 TS 状态、生成或收敛 `TeacherLeaveRequest`、`SubstitutionTicket`、逐节写入 `AttendanceAnomaly`、汇总写入 `1` 条 `OperationRecord` 与 `EntityStateLog`，并在**事务提交后**按最终态向各相关方严格只发 `1` 条合并通知（豁免操作人本人）。
2. **`<3h` 多班长并发抢单驰援的幂等防重与清晰反馈**：全平台班长均可在 `<3h` 窗口抢单处理同一 `PENDING_REASSIGN` 待办。必须通过 `SubstitutionTicket` / `Timeslot` 行级 `FOR UPDATE` 状态复核，确保先提交者胜出、后提交者精确返回先处理人姓名（`HANDLED_BY_OTHER_MONITOR`）。
3. **撤销代课“防空堂分流”的状态溯源**：当撤销一节处于 `已指派` 的代课工单时，系统必须精准判定原课次是否仍存在未解除的老师请假锁定（包含两步请假尚未销假、以及“一步代课”选 `老师原因` 或 `<24h` 记入的已收敛请假归档），从而决定退回 `待指派 (🔴 待代)` 还是归还原任老师，绝不能把课还给无法上课的原任老师。
4. **跨表并发锁序与 M3A/M1C/M5 无死锁协作**：同师挪位涉及释放旧格与抢占新格（同 M3D 并发独占基线），异常未上课回退补生涉及锁定 TS、代课工单及未打款/未完成入账周单校验。必须延续 M3A/M1C 统一的锁序规范。
5. **只读流水与审计表分离**：`《出勤异常记录》`（按节记账、支持销假/纠偏流转 `REVOKED`）、`【经办记录】`（人工动作按次汇总、纯追加不可改）、`EntityStateLog`（实体状态机跃迁轨迹）三者职责严格正交，且面向老师【授课历史】需在 SQL 层直接做连堂合并分页与 `Process Note`/`Student Note` 课后补录财务零干扰隔离。
6. **超时未重排自动释放（每 10 分钟扫描）与跨天边界**：`dream-worker` 每 10 分钟扫描已过 `lesson_end_at` 仍处于 `PENDING_REASSIGN` 的 1v1 TS，自动退池并收敛 `SubstitutionTicket` 与 `TeacherLeaveRequest`，且绝不能误触已进入 `COMPLETED` 的课次。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- **数据库迁移 (`db-schema/migrations/migration_v012_m3b_attendance_and_substitution.sql`)**：
  - 新建 4 张主表 + 1 张活跃请假槽位互斥表：`dream.teacher_leave_requests`、`dream.teacher_leave_slots`、`dream.substitution_tickets`、`dream.attendance_anomalies`、`dream.operation_records`；**直接复用** M2 (`migration_v010`) 已建的 `dream.entity_state_logs`（严禁重复 `CREATE TABLE`）。
- **数据访问层（统一归位 `dream-core/src/db/`）**：
  - 全部 `BaseMapper` + DI Mapper 收敛至 `dream-core/src/db/`：`TeacherLeaveRequestMapper`、`TeacherLeaveSlotMapper`、`SubstitutionTicketMapper`、`AttendanceAnomalyMapper`、`OperationRecordMapper`，直接复用已存在的 `EntityStateLogMapper`、`TimeslotMapper`、`TeacherSlotOccupancyMapper`、`SlotOverrideMapper`。
- **领域服务层 (`dream-core/src/modules/attendance/`)**：
  - `LeaveAndRescheduleService`（1v1 学员请假、同师挪位、跨家庭换人、老师 1～12 格请假/销假；空闲格覆盖通过 M3A `SlotOverridePort` 同事务协同）、`SubstitutionService`（智能筛师、一步代课/两步指派/撤销防空堂、`<3h` 跨班长驰援、10 分钟超时自动释放）、`AttendanceService`（考勤门禁、代课态归属、恢复正常出勤含 Fail-Closed `SettlementFreezeCheckStub`；已结课【异常未上课回退补生】写入口按 [M5 TDD §9 #3](./m5_settlement_and_reconciliation.md) 唯一收敛至 M5A）、`TeacherHistoryService`（老师授课历史连堂聚合、分月/学员筛选与课后备注补录）。
- **`dream-backend` API 路由与控制器 (`attendance.routes.ts` / `substitution.routes.ts`)**：
  - 覆盖 1v1 请假/挪位/换人、老师批量请假/销假、智能筛师候选列表、一步/两步代课指派与撤销、考勤标记/恢复正常出勤、经办记录与异常记录查询、老师授课历史及课后补录接口（异常未上课回退补生统一调用 [M5 TDD §4.4](./m5_settlement_and_reconciliation.md) `POST /api/dream/v1/finance/anomaly-refund`）。
- **`dream-worker` 定时任务**：
  - 补全 `pollLeaveAndHold.job.ts` 中“老师请假超时未重排 1v1 TS 自动释放”分支（每 10 分钟 `*/10 * * * *`）。
- **`dream-frontend` UI 页面与组件**：
  - M3A 课格抽屉第 2/3 层全量 M3B 动作面板（含连选 `1～4` 节合并、`<3h` 确认与临期扣课二选一、智能筛师列表与跨高档浅黄预警、交接备注折叠面板）、Tab 3【经办记录】完整列表页、老师端【授课历史】列表页及规则说明弹窗。

### 3.2 范围外 (Out of Scope)
- 日历 7 色网格渲染、外接时间窗裁剪与 4 周批量排课引擎（已归口 [M3A&M3D TDD](./m3a_m3d_calendar_and_scheduling.md)）。
- 周度课酬单（M5B）与周转账单（M5A）的周一跑批归集与打款核销（归口 `m5_settlement_and_reconciliation.md`，本模块仅提供异常与代课归属数据及未结算状态前置校验 Port）。
- 站内消息中心与邮件模板渲染底层实现（归口 `m4_notification_center.md`，本模块通过 `M4NotificationPort` 投递）。

---

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 无环依赖架构与跨模块 Port 契约 (Acyclic Architecture & Ports)

M3B 领域服务收敛于 `dream-core/src/modules/attendance/`，所有 `*Mapper` 统一收敛于 `dream-core/src/db/`，严格遵守无环依赖边界：复用 `TimeslotMapper` / `TeacherSlotOccupancyMapper` / `EntityStateLogMapper`、通过 `SlotOverridePort`（由 M3A `SlotOverrideService` 实现）操作空闲格请假、复用 M1A/M1B/M1C/M1E 的档案/师资/小班/课件 Port，以及依赖 M5 `SettlementFreezeCheckPort`（未就绪时强制注入 Fail-Closed 桩）：

```mermaid
flowchart LR
    subgraph App["dream-backend / dream-worker"]
        AttCtrl["AttendanceController"]
        SubCtrl["SubstitutionController"]
        PollJob["pollLeaveAndHold.job.ts (10m)"]
    end

    subgraph CoreM3B["dream-core/src/modules/attendance (M3B)"]
        LeaveSvc["LeaveAndRescheduleService"]
        SubSvc["SubstitutionService"]
        AttSvc["AttendanceService"]
        HistSvc["TeacherHistoryService"]
    end

    subgraph CoreDb["dream-core/src/db (L1 一表一 Mapper)"]
        Mappers["TeacherLeaveRequestMapper / TeacherLeaveSlotMapper / SubstitutionTicketMapper<br/>AttendanceAnomalyMapper / OperationRecordMapper / EntityStateLogMapper<br/>TimeslotMapper / TeacherSlotOccupancyMapper"]
    end

    subgraph SharedPorts["外部与跨模块 Ports"]
        M3AOverride["SlotOverridePort (scheduling/)"]
        M1Port["Student / TeacherScheduleQuery / Class / Courseware Ports"]
        M5Port["SettlementFreezeCheckPort (M5 结算锁与冻结门卫 · Fail-Closed)"]
        M4Port["M4NotificationPort (事务后合并通知)"]
    end

    AttCtrl --> LeaveSvc
    AttCtrl --> AttSvc
    AttCtrl --> HistSvc
    SubCtrl --> SubSvc
    PollJob --> SubSvc

    LeaveSvc --> Mappers
    LeaveSvc --> M3AOverride
    LeaveSvc --> M1Port
    LeaveSvc --> M4Port
    SubSvc --> Mappers
    SubSvc --> M1Port
    SubSvc --> M4Port
    AttSvc --> Mappers
    AttSvc --> M5Port
    AttSvc --> M4Port
    HistSvc --> Mappers
```

**关键跨模块 Port 接口契约**：
1. **`SettlementFreezeCheckPort` & `FailClosedSettlementFreezeStub`（M5A / M5B 提供给 M3B `AttendanceService`）**：
   ```typescript
   export interface SettlementFreezeCheckResult {
     isFrozen: boolean;
     draftTransferOrderId?: string;
     draftSalaryReportId?: string;
   }

   export interface SettlementFreezeCheckPort {
     isReady(): boolean;
     /**
      * Must share the same transaction serialization primitive with M5 settlement jobs:
      * 1) pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || timeslotId))
      * 2) SELECT ... FROM dream.timeslots WHERE id = $1 FOR UPDATE
      * Prevents TOCTOU between M3B anomaly refund and M5 draft batch collection.
      */
     checkAndLockUnfrozenForAnomalyRefund(
       client: PoolClient,
       timeslotId: string
     ): Promise<SettlementFreezeCheckResult>;
   }

   export class FailClosedSettlementFreezeStub implements SettlementFreezeCheckPort {
     isReady(): boolean {
       return false;
     }
     async checkAndLockUnfrozenForAnomalyRefund(): Promise<SettlementFreezeCheckResult> {
       throw new ApiError(
         'Settlement freeze guard is not ready',
         503,
         'SETTLEMENT_GUARD_NOT_READY'
       );
     }
   }
   ```
   **强制红线**：在 M5 真实表落地并注入真实适配器前，`AttendanceService`（已结课 `RESTORE_NORMAL_ATTENDANCE`）必须先校验 `settlementFreezePort.isReady()`——默认注入 `FailClosedSettlementFreezeStub`，直接阻断并抛 `503 SETTLEMENT_GUARD_NOT_READY`，**严禁注入返回 `isFrozen: false` 的静默放行桩**；M5 落地后，M5A 唯一【异常未上课回退补生】写服务 `AnomalyRefundService` 与 M5 周结跑批共用 `pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || timeslotId))` 与 `timeslots FOR UPDATE`，M3B 仅向 M5A 暴露异常记录/代课工单撤销/经办日志协同写入。
2. **`SlotOverridePort`（由 M3A `SlotOverrideService` 实现，同事务共享 `client`）**：
   - `applyTeacherLeaveOverrides(client, teacherId, lessonDate, slotStarts, reason, actor)` / `restoreTeacherLeaveOverrides(client, teacherId, lessonDate, slotStarts, actor)`：保证 `dream.slot_overrides` 的 `source_before` 推导与 3 态机由 M3A 单模块维护（待 §9 #2 确认）。
3. **向 M0 / M3A / M5 暴露的内部查询 Port**：
   - `AttendanceAnomalyMapper.findWeeklyAnomaliesForSalary(teacherIds, weekStart, weekEnd)`：供 M5B 周一 `03:00` 课酬跑批挂载只读异常明细；
   - `SubstitutionTicketMapper.findActivePendingTicketsForTab3(actorRole, monitorId?)`：供 M0 Tab 3 应急待办流读取实时待指派工单。

---

### 4.2 核心状态机与关键时序图 (State Machines & Sequence Diagrams)

#### 4.2.1 `SubstitutionTicket`（`dream.substitution_tickets` 代课调度工单）4 态状态机

```mermaid
stateDiagram-v2
    [*] --> PENDING_ASSIGN: 老师请假或仅请假不找代课命中已排课次 (attribution=NULL)
    [*] --> ASSIGNED: 一步代课未先请假直派 (attribution必填)

    PENDING_ASSIGN --> ASSIGNED: 班长主理人指派 / 家长3小时及以上自助换同价位老师
    PENDING_ASSIGN --> CANCELLED: 销假 / 退回待排期 / 小班暂停 / 超时释放 / 小班解散

    ASSIGNED --> PENDING_ASSIGN: 撤销代课指派(原课次仍存在有效老师请假锁定; attribution置NULL)
    ASSIGNED --> CANCELLED: 撤销代课(原师已销假或原为调剂) / 退回挪位 / 代课老师旷课(cancel_code=SUBSTITUTE_ABSENT) / 小班解散
    ASSIGNED --> FULFILLED: 次日02点00分自动结课(课酬归属代课老师)

    FULFILLED --> CANCELLED: 异常未上课回退补生(未入已完成转账且未入已打款课酬单; cancel_code=ANOMALY_REFUND)
    FULFILLED --> [*]
    CANCELLED --> [*]
```

#### 4.2.2 `TeacherLeaveRequest`（老师请假申请单）3 态收敛状态机

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: 老师或班长提交含已排课次的请假(写入 teacher_leave_slots 互斥防重叠)
    [*] --> CLOSED: 一步代课触发原师请假归因(直落已关闭归档，不锁当日余下绿格)

    ACTIVE --> REVOKED_BY_RESUME: 名下100%受影响已排课次均未代课且全部销假恢复 (释放 teacher_leave_slots)
    ACTIVE --> CLOSED: 名下最后一节脱离挂起态(至少1节发生非销假处置，混态收敛)

    REVOKED_BY_RESUME --> [*]
    CLOSED --> [*]
```

**生命周期联动（实现约束）**：
- **02:00 结课联动**：`DailyCloseLessonService` 在结课同事务内把对应 `ASSIGNED` 工单批量置 `FULFILLED`；详见 M5 TDD §4.3.1。
- **派单关闭请假锁**：`assignTicket` 与一步代课 `ASSIGN` 成功后，同事务 `deactivate` 该课次对应的 `teacher_leave_slots`；当该请假单活跃槽位归零时，将 `TeacherLeaveRequest` 置 `CLOSED`（派单属于非销假处置，不走 `REVOKED_BY_RESUME`）。
- **仅请假建单**：一步代课 `LEAVE_ONLY` 必须按受影响课次（按老师 + `lesson_date` 分组）创建 `ACTIVE` 的 `TeacherLeaveRequest`（`source_type = 'MONITOR_PROXY'`）并批量写入 `teacher_leave_slots`；已存在活跃请假槽的课次不得重复建单。
- **撤销回退**：撤销代课时若原师仍在请假，工单回 `PENDING_ASSIGN` 且保留活跃请假槽；若原师已销假或原为调剂，工单置 `CANCELLED` 并释放请假锁。

#### 4.2.3 时序图一：一步代课合并提交与 `<3h` 跨班长并发抢单

```mermaid
sequenceDiagram
    autonumber
    actor Monitor as 操作班长 / 主理人 / 管理员
    participant API as SubstitutionController
    participant Svc as SubstitutionService
    participant DB as PostgreSQL (executeTx)
    participant M4 as M4NotificationPort

    Monitor->>API: POST /api/dream/v1/substitution/one-step (slotIds[1..4], subTeacherId?, mode='ASSIGN'|'LEAVE_ONLY', attribution?, reason)
    API->>Svc: executeOneStep(dto, actor)
    Svc->>DB: executeTx(client)
    Note over DB: 1. 按 id 升序 FOR UPDATE 锁定目标 timeslots 与已有 substitution_tickets
    alt 存在任意一节已被他人处理(leave_state!='PENDING_REASSIGN' 且非当前预期状态)
        DB-->>Svc: Rollback
        Svc-->>API: throw ApiError(409, 'HANDLED_BY_OTHER_MONITOR', { handledByName })
    end
    Note over DB: 2. 权限与时间窗校验：>=3h 禁跨班长；<3h 跨班长必须逐节 <3h 且记录 crossGroupRescue=true
    alt mode == 'ASSIGN'
        Note over DB: 3a. 向 dream.teacher_slot_occupancies 插入代课老师 'LESSON_SUB_COVER' (UNIQUE 防并发撞课, 保留原师 LESSON_PRIMARY)
        Svc->>DB: UPDATE dream.timeslots SET current_teacher_id = subTeacherId, leave_state = 'NONE'
        Svc->>DB: INSERT/UPDATE dream.substitution_tickets (status='ASSIGNED', attribution 必填)
        opt >=24h选老师原因 OR <24h
            Svc->>DB: INSERT INTO dream.teacher_leave_requests (status='CLOSED', source_type='ONE_STEP_ARCHIVE')
        end
    else mode == 'LEAVE_ONLY'
        Note over DB: 3b. 仅挂起不指派：attribution = NULL, substitute_teacher_id = NULL, status='PENDING_ASSIGN' (受 uq_sub_tickets_timeslot_active 保护)
        Svc->>DB: UPDATE dream.timeslots SET leave_state = 'PENDING_REASSIGN'
        Svc->>DB: INSERT INTO dream.substitution_tickets (status='PENDING_ASSIGN', attribution=NULL, substitute_teacher_id=NULL)
    end
    Note over DB: 4. 逐节写入 attendance_anomalies + 汇总 1 条 operation_records + 写 M2 已建 dream.entity_state_logs (from_status/to_status/actor_account_id/context_json/trace_id)
    DB-->>Svc: Commit
    Svc-)M4: 事务提交后按最终态向各相关方各发唯一 1 条合并通知(豁免操作人本人)
    Svc-->>API: 200 OK { ticketIds, operationRecordId, crossTierMarked }
```

#### 4.2.4 时序图二：撤销代课“防空堂分流”与异常未上课回退补生

```mermaid
sequenceDiagram
    autonumber
    actor Monitor as 原负责班长 / 主理人 / 管理员
    participant Svc as SubstitutionService / AttendanceService
    participant DB as PostgreSQL (executeTx)
    participant M5 as SettlementFreezeCheckPort
    participant M4 as M4NotificationPort

    Note over Monitor,M4: 场景 A：撤销代课指派防空堂分流
    Monitor->>Svc: revokeSubstitution(ticketId, reason, actor)
    Svc->>DB: executeTx(client)
    Svc->>DB: SELECT ... FROM dream.substitution_tickets / timeslots FOR UPDATE
    Svc->>DB: DELETE FROM dream.teacher_slot_occupancies WHERE timeslot_id = $tsId AND occupancy_kind = 'LESSON_SUB_COVER'
    Note over DB: 查询原课次是否关联有效/未销假老师请假锁定(含一步代课老师原因归档且原师未销假)
    alt 存在未销假老师请假锁定
        Svc->>DB: UPDATE dream.substitution_tickets SET status = 'PENDING_ASSIGN', substitute_teacher_id = NULL, attribution = NULL
        Svc->>DB: UPDATE dream.timeslots SET current_teacher_id = original_teacher_id, leave_state = 'PENDING_REASSIGN'
    else 原师已销假 OR 原一步代课归因为教务/学员调剂
        Svc->>DB: UPDATE dream.substitution_tickets SET status = 'CANCELLED', cancel_code = 'ADMIN_ADJUST_REVOKE' (或 'TEACHER_RESUMED')
        Svc->>DB: UPDATE dream.timeslots SET current_teacher_id = original_teacher_id, leave_state = 'NONE'
    end
    DB-->>Svc: Commit
    Svc-)M4: 异步发站内提醒 + 撤销代课 Email 给原代课老师

    Note over Monitor,M4: 场景 B：已结课【异常未上课回退补生】唯一 SSOT 入口说明<br/>（写路径统一收口于 M5 TDD POST /api/dream/v1/finance/anomaly-refund + AnomalyRefundService；<br/>M3A 课格抽屉直接调用该 M5A 接口，M5A 在同事务内回调 M3B 撤销 FULFILLED 工单、写异常与经办日志）
```

---

### 4.3 核心业务算法与合规防线 (Core Algorithms & Guards)

#### 4.3.1 `<3h` 跨班长紧急驰援豁免穷举守卫 (`CrossMonitorRescueGuard`)
- **常规态（`>= 3h`）与禁区动作**：严格校验 `actor.role === 'ADMIN' || teacher.monitorProfileId === currentMonitorProfileId`（读取真实列 `teacher_profiles.monitor_profile_id`；小班限 `class.monitorProfileId === currentMonitorProfileId`，读取真实列 `classes.monitor_profile_id`）。以下动作**全时段绝对禁止跨组**：`更换实际上课学员`、任何 `>= 3h` 课次操作、以及已结课课次的 `异常未上课回退补生`（后者仅对原负责班长/主理人、原资金持有人班长、管理员三方开放）。
- **紧急态（`< 3h` 未结课）穷举允许动作集（9 项）**：
  `['ASSIGN_SUB', 'REVOKE_SUB', 'RETURN_UNSCHEDULED_UNDER_3H', 'GROUP_PAUSE', 'TEACHER_LEAVE_PROXY', 'SAME_TEACHER_MOVE', 'MARK_TEACHER_ABSENT', 'MARK_TEACHER_LATE_EARLY', 'RESTORE_NORMAL_ATTENDANCE']`
  - 若连选多节（`1～4` 节）且非原负责班长操作，**必须逐节满足 `lesson_start_at - now < 3h`**，严禁连带跨越 `>= 3h` 的后序节次；
  - 放行后，系统强制在 `dream.operation_records` 写入 `is_cross_group_rescue = true` 与 `orig_owner_id`，并向原负责班长/主理人投递 M4 站内中性知会。

#### 4.3.2 智能筛师与 `>= +2 档` 跨高档预警算法 (`SubstitutionService.findCandidateTeachers`)
1. **全时段空闲过滤**：筛选全平台 `status = 'ACTIVE'` 且尚未到达 `teacher_profiles.resignation_date`（`D`）的老师，校验其在连选全部 $K$ 个连续时段（1v1 为 $K$ 个单格，小班为 $K$ 组连续双格）均 100% 处于 🟢 空闲可约（无 `teacher_slot_occupancies` 占用，无请假/锁格覆盖），**不按历史已废除的课程标签过滤**（对齐 `m3b PRD AC-3B-07/10/11` 与 `M1B` schema：全平台在职老师满足“空闲时段资质”即可代课）；家长 `>= 3h` 自助换师额外强校验 `candidate.effectivePriceTierPoints === ts.priceTierPoints`（基于 `TeacherPricingQueryPort.getEffectiveTierOnDate`）。
2. **三阶确定性排序**：
   - **Tier 1（熟客优先）**：曾为该 `actual_student_profile_id`（或 `class_id`）正常结课过的老师优先（`hasTaughtBefore DESC`）；
   - **Tier 2（价位档位差优先级）**：以 M1B 当期「启用中」价位字典升序索引为基准计算档位差 $\Delta = \text{idx}(\text{candidate}) - \text{idx}(\text{ts.priceTier})$，按 **`0（同价位） -> -1（低一档） -> +1（高一档） -> 其他档位`** 排序；
   - **Tier 3（当周负荷）**：按老师当周已排总节数升序（`weeklyBookedCount ASC`）。
3. **跨高档成本预警**：若连选 $K$ 节中任意一节满足 $\Delta \ge +2$，返回 `requiresHighTierWarning = true`，前端弹出浅黄确认框并在落盘时在对应节次打标 `is_cross_high_tier = true`（`[跨高档代课]`）。

#### 4.3.3 《出勤异常记录》7 处埋点与 `>=24h` 统一口径
- **UTC+8 时间与周归属基准**：`hours_before_start`、`time_window_bucket`（`<3h / 3~24h / >=24h`）与 `week_start_date` 严格按 **`Asia/Shanghai (UTC+8)`** 结合 `CycleAnchorCalculator`（或自然周一 `UTC+8` 口径）由后端统一计算派生，绝不依赖宿主机/容器默认时区。
- **责任归属铁律**：
  - 老师请假 / 非常规直接代课 $\rightarrow$ 归属 `original_teacher_id`；
  - 🟣 代课态下的 `TEACHER_ABSENT` / `TEACHER_LATE` / `TEACHER_EARLY_LEAVE` / `ANOMALY_REFUND_TEACHER` $\rightarrow$ 归属 `current_teacher_id`（即实际代课老师 B，且若跨组代课同步知会 B 所属负责班长）；代课老师旷课同时将代课工单置 `CANCELLED` 并写入 `cancel_code = 'SUBSTITUTE_ABSENT'`；
  - 平台故障回退（`ANOMALY_REFUND_PLATFORM`）$\rightarrow$ **不写任何老师或学员异常记录**；
  - 学员侧 `<3h` 变动 / `3~24h` 代请假 / 学员旷课 $\rightarrow$ 写入 `record_domain = 'STUDENT'`（DB `CHECK` 强制 `is_irregular_counted = FALSE`），物理隔离不计入老师非常规频次。
- **`is_irregular_counted`（是否计入非常规）判定**：
  - `< 24h` 老师请假 / 非常规直接代课、老师旷课 / 迟到 / 早退 / 老师责任异常回退 $\rightarrow$ `true`；
  - `>= 24h` 老师请假（含一步代课勾选「老师原因」）$\rightarrow$ `false`（仅计请假频次，不标红）；
  - 「教务/学员主动调剂」及全部 `STUDENT` 域记录 $\rightarrow$ `false`。
- **自动撤销闭环**：老师销假恢复（且未代课/退排）或班长执行【恢复为正常出勤】时，同事务将对应 `dream.attendance_anomalies.status` 置为 `'REVOKED'`。
- **老师旷课原子处置与退池（AC-3B-08）**：`TEACHER_ABSENT` 在常规态与 🟣 代课态共用同一原子事务——校验 `now >= lesson_start_at` 且 TS 未结课；按归属铁律写《出勤异常记录》；取消关联代课工单（代课态写 `cancel_code = 'SUBSTITUTE_ABSENT'`）；删除 `teacher_slot_occupancies` 对应占格，将原 TS 置回 `status = 'UNSCHEDULED'`、`leave_state = 'NONE'` 并清空排期字段，**保留** `price_tier_points`、`holder_account_id` 与原单实付快照；事务提交后向受影响方发 M4 中性卡（代课态同步知会 B 所属负责班长，不发 Email）。退池后的 TS 不参与次日 `02:00` 结课，也不进入 M5A 周转账或 M5B 课酬归集；若该 TS 已处于 `COMPLETED_DEPOSITED` 转账单或 `PAID` 课酬单，则禁止直接标记老师旷课，必须改走 M5A【异常未上课回退补生】。重复提交须防重：TS 已退池时以 `409 INVALID_TIMESLOT_STATE` 拒绝，不得重复退池或重复通知；前端刷新后展示既有异常记录。

#### 4.3.4 老师端【授课历史】SQL 连堂聚合与分页 (`TeacherHistoryService`)
1. 仅查询 `lesson_start_at < NOW()`（`TIMESTAMPTZ` 瞬时对比；日期范围筛选如 `THIS_WEEK` / `THIS_MONTH` / `YYYY-MM` 统一按 `NOW() AT TIME ZONE 'Asia/Shanghai'` 边界换算）且 `(current_teacher_id = :teacherId OR original_teacher_id = :teacherId)` 的历史课次（`已离职` 老师无权访问工作台；`在职` 恢复后自动恢复全部只读查阅）；
2. 在应用层/SQL 窗口按 `lesson_date + (actual_student_profile_id | class_id) + 履约态` 对时间连续的 30 分钟格进行**连堂聚合**（如 `19:00-19:50 · 连上 2 节`），按最新开课时间倒序；
3. 游标/偏移分页每次固定返回 **20 条合并后卡片**（支持无限 `[ 查看更多 ]` 追加，不设“全部时间”选项）；
4. **课后补录财务隔离**：仅当本人为 `current_teacher_id` 且 `status = 'COMPLETED'`（含正常正课与 🟣 代上课，不含被代课与异常取消）时开放编辑 `Student Note` / `Process Note`（其中在营小班保存须调用 M1E 隐私检测），落盘绝不修改 `timeslots` 任何结算或状态字段。
5. **响应 DTO 契约（前端唯一消费格式）**：`items[]` 每张卡返回
   `groupKey`、`lessonDate`、`startSlot`、`endSlot`、`slotCount`、`timeslotIds`、`primaryTimeslotId`、`slotKind`、`studentProfileId`、`classId`、`fulfillmentType`、`status`（卡片代表课次状态）、`isEditable`、`completedAt`、`studentNote`、`processNote`、`settlement { state, isoWeekCode, salaryReportId }`。
   - **备注读取**：1v1 `studentNote` 取学员档案；`processNote` 取目标唯一 `ACTIVE` 课件绑定的进度备注（多档时取排序第一档，作为摘要展示）。小班只返回 `processNote`，不返回 `studentNote`。
   - **结算徽标映射**：`SUBBED` 或 `CANCELLED` → `NOT_PAYABLE`；无 M5B 课酬明细 → `PENDING_REPORT`；有明细且周单 `DRAFT_REVIEW` → `REPORT_DRAFT`；`READY_TO_PAY` → `REPORT_READY`；`PAID` → `PAID`。`isoWeekCode` / `salaryReportId` 随徽标返回，供前端穿透周单详情。
   - **归档只读**：目标学员已归档/删除或小班已解散/归档时 `isEditable=false`，仍允许只读回看备注；`PATCH notes` 必须服务端再次拒绝写入（`409 INVALID_TIMESLOT_STATE`）。

#### 4.3.4a 老师请假交接备注落库（AC-3B-16）
- `handoffNotes[]` 每项：`targetType: 'STUDENT' | 'CLASS'`、`targetKey`（学员档案 id 或小班 id）、`processNote?`、`studentNote?`，两者各 **≤3000 字符**；小班只接受 `processNote`，`studentNote` 被忽略（不写入）。
- 老师请假提交时在**同一事务**内：
  - 1v1：`StudentProfileMapper.updateNoteOptimistic` 更新学生备注并写 `entity_state_logs`（`reason='HANDOFF_NOTE_UPDATED'`）；
  - 进度备注：目标存在**唯一** `ACTIVE` 课件绑定时 `LearningProgressMapper.updateProgressOptimistic`，多档/无档则跳过并记录，不阻断请假；
  - 小班：仅更新进度备注；
  - `handoff_snapshot_json` 仍保存原始入参作为归档快照。
- 只接受本次请假受影响的目标（其已排课次与 `lessonDate + slotStartAts` 有交集）；无关 targetKey 返回 `400 INVALID_HANDOFF_TARGET`。
- 归档/解散/不存在目标只读：仍可写快照但不更新档案；服务端写 `entity_state_logs`（`reason='HANDOFF_NOTE_SKIPPED'`，`contextJson.skipReason='ARCHIVED'|'DISSOLVED'|'NOT_FOUND'`）记录跳过原因，不阻断请假；两项备注均为空的 item 直接忽略，不写日志。
- 前端按受影响学员/小班分组展示：优先【进度备注】，折叠【学生备注】（仅 1v1）；3000 字上限与英文提示；未填写可直接提交。

#### 4.3.4b 经办记录查询契约（AC-3B-09）
- `GET /attendance/operation-records` 服务端过滤：`from?`、`to?`（UTC+8 自然日，含端点）、`category?`、`monitorId?`、`sort?`（`newest` 默认 / `oldest`）、`page`、`pageSize`；未传 `from/to` 时默认最近 **7 天**。
- `category` 四类映射：
  - `SUBSTITUTION`：`ASSIGN_SUB`、`ONE_STEP_SUB_ASSIGN`、`REVOKE_SUB`；
  - `LEAVE_RESCHEDULE`：`ONE_ON_ONE_LEAVE`、`STUDENT_ABSENT_DEDUCT`、`SAME_TEACHER_MOVE`、`CHANGE_STUDENT`、`TEACHER_LEAVE`、`TEACHER_LEAVE_RESUME`、`ONE_STEP_LEAVE_ONLY`、`PARENT_PENDING_RELEASE`；
  - `ANOMALY`：`STUDENT_ABSENT`、`TEACHER_ABSENT`、`TEACHER_LATE`、`TEACHER_EARLY_LEAVE`、`RESTORE_NORMAL`、`ANOMALY_REFUND`、`ANOMALY_REFUND_UNATTENDED`；
  - `SCHEDULING`：预留 `SCHEDULE_BATCH`/`UNSCHEDULE_TO_POOL`（M3D 接入前可能为空）。
- 响应：`{ items, total, page, pageSize, monitorFacets }`；`items[]` 追加只读导航指针 `navigation: { studentProfileId?, classId?, timeslotId?, lessonDate? }`（从 `context_json` 提取，严禁由前端猜测）与非敏感标记 `isCrossHighTier`；原始 `contextJson` 不得下发。
- `monitorFacets`: 管理员返回 `[{ operatorId, operatorName, count }]`，按当前 `from/to/category` 窗口聚合 `operator_role='MONITOR'` 且有数据的班长，按记录数降序、名称升序；**不应用** `monitorId` 过滤，供前端“前 3 位 + 展开更多”使用。班长返回空数组。
- 管理员可传 `monitorId` 过滤；班长强制仅本人 `operatorId`；记录只追加，不提供编辑/删除。

#### 4.3.5 家长端时间门槛、班长二维码与老师请假后自助处置
1. **时间门槛（前后端双保险）**：家长距开课 `<24h` 禁用【请假退回待排期】、`<3h` 禁用【同师挪位】；后端仍以 `PARENT_LEAVE_UNDER_24H` / `PARENT_MOVE_UNDER_3H` 兜底。被禁用时前端展示“联系该课授课老师所属负责班长”按钮，经 `/files/read-url`（`resourceType='monitor_wechat_qr'` + `resourceId=monitorProfileId`）鉴权读取并展示二维码；二维码 key 随日历 cell / 首页 courseCard 下发，禁止前端自算门槛。
2. **老师请假后的 1v1 家长自助（`leave_state='PENDING_REASSIGN'`）**：
   - 距开课 `>=3h`：开放【换同价位老师】（`/substitution/candidates` 仅返回在职、目标时段全空闲、且 `effectivePriceTierPoints === ts.priceTierPoints` 的老师）与【退回待排期】；换师走 `POST /substitution/tickets/:id/assign`，成功后原代课工单 ASSIGNED、TS 保持 SCHEDULED。
   - 距开课 `<3h`：禁用换师，仅保留【退回待排期】+【联系班长】二维码。
   - 退回待排期走新增 `POST /attendance/pending-release`：校验家长归属 + `PENDING_REASSIGN` + 活跃 `PENDING_ASSIGN` 工单；同事务删除占格、TS 置 `UNSCHEDULED`、工单置 `CANCELLED`（复用 `RETURNED_OR_MOVED`，不新增 DB CHECK 枚举）、释放请假槽并收敛请假单，事务后发 M4 中性卡；若直至下课仍无人处理，由 worker 超时释放兜底。
3. **候选接口 IDOR**：`PARENT` 调用 `/substitution/candidates` 时，必须逐节校验 `student_profiles.account_id === currentUser.id`，非本人学员直接 `403`；同价位校验继续由 `assignTicket` 服务端强制。

#### 4.3.6 班长/管理员「🔴 待代」专属精简处置、14 天内嵌同师挪位与多节退池（2026-12-30 增补 · 对齐 `AC-3B-17a`）

1. **交互架构与数据流（零新 DDL、零新增查询接口）**：
   - 当 `actor` 为 `MONITOR` / `ADMIN`（非跨组只读态）且目标课次满足 `status = 'SCHEDULED' AND leave_state = 'PENDING_REASSIGN'` 且未开课时，抽屉（无论挂载于 M3A 周课表或 M0【教务中心】就地 `DreamBottomSheet`）统一进入**形态 A「🔴 待代」专属精简态**；正常已排课 / 已结课维持既有形态 B。
   - **同日连堂严格过滤**：仅展示与主课次属于同一 `originalTeacherId`、同一 `lessonDate`、同一 `studentProfileId`（或 `classId`）且 `leaveState === 'PENDING_REASSIGN'` 的首尾连续课次（默认全选，允许取消勾选逐节分拆）；严禁混入同日 `leaveState === 'NONE'` 正常已排课或其他学员课次。
   - **3 项一级分段切换与降噪**：顶部分段条仅提供 **`指派代课`**（默认激活，自动调 `GET /substitution/candidates`；隐藏「仅请假」「责任归属」切换；`unavailableCandidates` 默认折叠，点击展开；`candidates.length === 0` 时给出快捷切至「同师挪位」/「退回待排期」引导）、**`同师挪位`**、**`退回待排期`**（小班文案 `暂停待排`）。外层与内层去重为**全局唯一 1 个选填原因框**，物理隐藏 `老师批量请假`、`更换上课学员`、`1v1 请假退期待排` 与 `未开课禁考勤`。

```mermaid
sequenceDiagram
    actor Staff as 班长 / 管理员
    participant Ops as 教务中心 / 周课表抽屉
    participant Cal as GET /calendar/grid (复用)
    participant Svc as M3B 既有写端点
    Staff->>Ops: 点击「待指派代课」卡片（就地弹出）
    Ops->>Svc: 自动拉取 GET /substitution/candidates
    alt 切至「同师挪位」
        Ops->>Cal: 并行拉取原老师未来 14 天周课表 (1v1 附带 studentProfileId 避撞)
        Cal-->>Ops: 返回各格 color + studentConflict 标记
        Ops-->>Staff: 按日期分组渲染满足当前连续 N 节的可用绿格胶囊
        Staff->>Ops: 点选空档 + 提交
        Ops->>Svc: POST /attendance/same-teacher-move (原子挪位并取消待代工单)
    else 选代课老师提交
        Ops->>Svc: POST /substitution/one-step (mode='ASSIGN', timeslotIds[1..4])
    else 切至「退回待排期 / 暂停待排」
        Ops->>Svc: 1v1 调 POST /attendance/pending-release / 小班调 POST /substitution/group-pause
    end
    Svc-->>Ops: 事务提交 + 合并经办记录 + 核销待办谓词
    Ops-->>Staff: 关闭抽屉、原地消卡留在教务中心
```

2. **「同师挪位」14 天内嵌连续可用格推导策略**：
   - 前端复用既有 `GET /api/dream/v1/calendar/grid`（`viewMode = 'teacher'`、`teacherId = originalTeacherId`，1v1 同步携带 `studentProfileId` 触发服务端既有 `loadStudentConflictSlotKeys` 学员防撞计算），按覆盖「今天起连续 14 天」所需的自然周（2～3 周）并行拉取。
   - 纯函数过滤规则：仅纳入日期落于 `[todayUtc8, todayUtc8 + 13d]`、时间晚于 `nowUtc8`、连续 `count`（等于当前勾选节数，小班按每节 2 格 = 60 分钟计）个单元格均满足 `color === 'GREEN_OPEN'` 且无学员撞课冲突的起始时段；切换连选节数时在内存即时重算，无需重发请求；同时保留轻量 `去周课表挑格 ›` 兜底入口（跳转到目标周课表并保持来源 Tab 锁定）。
3. **1v1 多节「🔴 待代」原子退回待排期契约扩展（向后兼容）**：
   - `POST /api/dream/v1/attendance/pending-release` 保持既有单节 `{ timeslotId, reason? }` 兼容，同时扩展支持 `{ timeslotIds?: string[1..4], reason? }`（两者二选一；`PARENT` / `MONITOR` / `ADMIN` 均可用，跨组 `<3h` 逐节过 `CrossMonitorRescueGuard`）。
   - 多节退池在同一数据库事务内按 `timeslot_id` 升序加 `FOR UPDATE` 锁批量执行占格删除、TS 置 `UNSCHEDULED`、工单 `CANCELLED (RETURNED_OR_MOVED)`、请假槽释放与 `TeacherLeaveRequest` 收敛，**合并写入 1 条经办记录并向受影响家长发送 1 条合并站内中性卡**，彻底避免循环调用产生多条碎片流水与重复通知。
   - 1vN 小班直接复用既有原子批量接口 `POST /api/dream/v1/substitution/group-pause`（`{ timeslotIds[1..4], reason }`）。
4. **风险、监控与回滚**：
   - **风险 1（14 天跨 3 周请求延迟）**：仅在用户切换到「同师挪位」Tab 时懒加载并行拉取 2～3 周网格，且按 `(teacherId, studentProfileId)` 做抽屉生命周期内内存缓存，切回 Tab 零重复请求；加载失败提供重试与 `去周课表挑格 ›` 降级入口。
   - **风险 2（并发已被他人抢单或状态变化）**：沿用既有 `FOR UPDATE` 行锁与 `HANDLED_BY_OTHER_MONITOR` / `INVALID_TIMESLOT_STATE` 错误码，前端捕获后提示并自动关闭抽屉刷新待办列表。
   - **回滚策略**：零 DDL 变更；回滚前端/后端容器镜像即可无损恢复旧交互，已落盘的排课/代课/退池单据 100% 兼容。

---

### 4.4 API 契约、Zod 校验与标准 ErrorCode (`dream-backend`)

| 路由 (`Prefix: /api/dream/v1`) | 方法 | 权限角色 | 核心入参 (Zod) & 业务行为 |
| :--- | :---: | :--- | :--- |
| `/attendance/1v1-leave` | `POST` | `PARENT` / `MONITOR` / `ADMIN` | `{ timeslotIds[1..4], under3hDisposition?: 'LENIENT_RETURN'\|'STUDENT_ABSENT_DEDUCT', reason? }`；家长 `<24h` 逐节禁用；班长 `<3h` 支持二选一整节处置 |
| `/attendance/same-teacher-move` | `POST` | `PARENT` / `MONITOR` / `ADMIN` | `{ timeslotIds[1..4], targetLessonDate, targetSlotStartAt }`；家长 `<3h` 禁用；通过 `dream.teacher_slot_occupancies` 释放旧格并抢占新格 `LESSON_PRIMARY`（含学员防撞），解除关联代课 |
| `/attendance/pending-release` | `POST` | `PARENT` / `MONITOR` / `ADMIN` | `{ timeslotId?, timeslotIds?[1..4], reason? }`（单/多节向后兼容）；仅 `ONE_ON_ONE + SCHEDULED + leave_state='PENDING_REASSIGN'` 且活跃 `PENDING_ASSIGN` 工单；PARENT 校验归属、跨组 `<3h` 逐节过驰援守卫；单事务批量退池、工单 `CANCELLED(RETURNED_OR_MOVED)`、释放请假槽并收敛请假单，合并写 1 条经办记录并在事务后发 1 条合并 M4 中性卡 |
| `/attendance/change-student` | `POST` | `MONITOR` / `ADMIN` | `{ timeslotId, targetStudentProfileId, crossFamilyNote? }`；仅限原师负责班长/管理员（禁跨组）；跨家庭必填 `1–200 字` 备注 |
| `/attendance/teacher-leave` | `POST` | `TEACHER` / `MONITOR` / `ADMIN` | `{ teacherId, lessonDate, slotStartAts[1..12], reason, handoffNotes?: Array<{ targetType:'STUDENT'\|'CLASS', targetKey, processNote?, studentNote? }> }`；备注各 ≤3000 且同事务落库；空闲格经 `SlotOverridePort` 写覆盖；已排格建 `TeacherLeaveRequest` + `teacher_leave_slots` + `SubstitutionTicket` |
| `/attendance/teacher-leave/handoff-context` | `GET` | `TEACHER` / `MONITOR` / `ADMIN` | `?teacherId&lessonDate`；返回该老师当日 `current_teacher_id` 已排课次去重后的受影响学员/小班 `[{ targetType, targetId, displayName, slotStarts[] }]`，供请假抽屉分组填写交接备注；前端必须按本次提交的 `slotStartAts` 过滤分组，避免对未勾选课次填写备注导致 `INVALID_HANDOFF_TARGET`；老师仅本人 |
| `/attendance/teacher-leave/resume` | `POST` | `TEACHER` / `MONITOR` / `ADMIN` | `{ teacherId, lessonDate, slotStartAts[] }`；空闲红格恢复绿/原加开态；已排未代课格销假并收敛申请单与撤销异常；**不自动取消已指派代课** |
| `/substitution/candidates` | `GET` | `PARENT` / `MONITOR` / `ADMIN` | `?timeslotIds=...&keyword?`；智能筛师排序与灰显不可选原因；标注熟客、价位差与 `>= +2` 档预警 |
| `/substitution/one-step` | `POST` | `MONITOR` / `ADMIN` | `{ timeslotIds[1..4], mode: 'ASSIGN'\|'LEAVE_ONLY', subTeacherId?, attribution?: 'TEACHER_REASON'\|'ADMIN_ADJUST', reason }`；事务内完成并按最终态各发 1 条合并通知 |
| `/substitution/tickets/:id/assign` | `POST` | `PARENT` / `MONITOR` / `ADMIN` | 家长 `>=3h` 同价位自助换师或班长两步指派代课；并发抢单返回先处理人姓名 |
| `/substitution/tickets/:id/revoke` | `POST` | `MONITOR` / `ADMIN` | 撤销代课防空堂分流（原师请假未销退回 `PENDING_ASSIGN`，否则 `CANCELLED` 归还原师） |
| `/attendance/mark-exception` | `POST` | `TEACHER` / `MONITOR` / `ADMIN` | `{ timeslotId, action: 'STUDENT_ABSENT'\|'TEACHER_ABSENT'\|'TEACHER_LATE'\|'TEACHER_EARLY_LEAVE'\|'RESTORE_NORMAL', reason? }`；强制校验 `now >= lesson_start_at`；老师禁标老师异常（注：异常未上课回退补生统一调用 M5A `POST /api/dream/v1/finance/anomaly-refund`） |
| `/attendance/operation-records` | `GET` | `MONITOR` / `ADMIN` | `?from?&to?&category?&monitorId?&sort?&page&pageSize`；默认最近 7 天；响应 `{items,total,page,pageSize,monitorFacets}`，items 含 `navigation` 与 `isCrossHighTier`；管理员按班长筛选，`monitorFacets` 按时间/分类窗口返回有数据班长（前 3 + 展开），班长仅本人且 facets 为空 |
| `/attendance/anomalies` | `GET` | `MONITOR` / `ADMIN` | `?teacherId?&domain?&weekStart?`；跨周只读检索《出勤异常记录》 |
| `/teacher/teaching-history` | `GET` | `TEACHER` | `?range(THIS_WEEK\|LAST_WEEK\|THIS_MONTH\|LAST_MONTH\|YYYY-MM)&studentProfileId?&fulfillmentType?&offset&limit=20`；连堂合并 20 条分页流水 |
| `/teacher/teaching-history/:timeslotId/notes` | `PATCH` | `TEACHER` | `{ studentNote?, processNote?, coursewareLevelId? }`；校验本人实际授课且 `COMPLETED`，财务零干扰 |

**标准大写 `ErrorCode` 清单**：
- `PARENT_LEAVE_UNDER_24H` / `PARENT_MOVE_UNDER_3H`
- `FORBIDDEN_CROSS_MONITOR_ACTION`（`>=3h` 或非急救 9 项动作越权跨组）
- `HANDLED_BY_OTHER_MONITOR`（`<3h` 抢单并发冲突，附 `handledByName`）
- `CROSS_FAMILY_NOTE_REQUIRED`（跨家庭换人缺 `1–200 字` 备注）
- `ATTENDANCE_BEFORE_LESSON_START`（未到开课时间禁止考勤打卡/标异常）
- `TEACHER_SELF_ANOMALY_FORBIDDEN`（老师不可自标老师旷课/迟到/早退）
- `SETTLEMENT_ALREADY_FROZEN`（已入已完成入账转账单或已打款课酬单，禁止回退补生/纠偏）
- `SETTLEMENT_GUARD_NOT_READY`（`503`：M5 结算守卫未就绪，Fail-Closed 拦截异常回退补生）
- `TEACHER_LEAVE_CONFLICT`（`409`：同一 TS 已存在生效中的老师请假互斥记录）
- `SUBSTITUTE_TEACHER_NOT_AVAILABLE`（代课老师在连选时段非全绿空闲）

---

### 4.5 数据库 Schema 与迁移脚本 (`db-schema/migrations/migration_v012_m3b_attendance_and_substitution.sql`)

严格遵循 **单 Schema `dream.`、`VARCHAR(12)` 短 ID、只读审计长期留存**。本迁移不再新建 `dream.entity_state_logs`，统一复用 M2 (`migration_v010`) 已建表与 `dream-core/src/db/EntityStateLogMapper.ts`（列：`from_status`、`to_status`、`actor_account_id`、`context_json`、`trace_id`）。

```sql
-- ============================================================
-- migration_v012_m3b_attendance_and_substitution.sql
-- 1. 老师请假申请单与活跃 TS 互斥表 (dream.teacher_leave_requests / teacher_leave_slots)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_leave_requests (
  id VARCHAR(12) PRIMARY KEY,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NOT NULL,
  source_type VARCHAR(24) NOT NULL CHECK (source_type IN ('TEACHER_SELF', 'MONITOR_PROXY', 'ONE_STEP_ARCHIVE')),
  status VARCHAR(24) NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED_BY_RESUME', 'CLOSED')),
  reason VARCHAR(200) NOT NULL,
  slot_starts_json JSONB NOT NULL,
  affected_timeslot_ids_json JSONB NOT NULL,
  handoff_snapshot_json JSONB NULL,
  created_by VARCHAR(12) NOT NULL,
  created_role VARCHAR(16) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_leave_req_teacher_date
  ON dream.teacher_leave_requests (teacher_id, lesson_date, status);

-- 防止自请与代请并发对同一 TS 生成两条 ACTIVE 请假单
CREATE TABLE IF NOT EXISTS dream.teacher_leave_slots (
  id VARCHAR(12) PRIMARY KEY,
  leave_request_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_leave_requests(id),
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_leave_slots_active_ts
  ON dream.teacher_leave_slots (timeslot_id)
  WHERE is_active = TRUE;

-- ============================================================
-- 2. 代课调度工单 (dream.substitution_tickets · 对齐架构名与 Mapper)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.substitution_tickets (
  id VARCHAR(12) PRIMARY KEY,
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  leave_request_id VARCHAR(12) NULL REFERENCES dream.teacher_leave_requests(id),
  slot_kind VARCHAR(12) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  original_teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  substitute_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING_ASSIGN', 'ASSIGNED', 'FULFILLED', 'CANCELLED')),
  attribution VARCHAR(24) NULL CHECK (attribution IS NULL OR attribution IN ('TEACHER_REASON', 'ADMIN_ADJUST')),
  cancel_code VARCHAR(32) NULL CHECK (cancel_code IS NULL OR cancel_code IN (
    'TEACHER_RESUMED', 'ADMIN_ADJUST_REVOKE', 'RETURNED_OR_MOVED',
    'SUBSTITUTE_ABSENT', 'TIMEOUT_RELEASE', 'CLASS_DISSOLVED', 'ANOMALY_REFUND'
  )),
  is_under_3h BOOLEAN NOT NULL DEFAULT FALSE,
  is_cross_group_rescue BOOLEAN NOT NULL DEFAULT FALSE,
  is_cross_high_tier BOOLEAN NOT NULL DEFAULT FALSE,
  cancel_reason VARCHAR(200) NULL,
  handled_by VARCHAR(12) NULL,
  handled_by_name VARCHAR(64) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_sub_ticket_assign_attr CHECK (
    (status = 'ASSIGNED' AND substitute_teacher_id IS NOT NULL AND attribution IS NOT NULL)
    OR status <> 'ASSIGNED'
  )
);

-- DB 级确保每节 TS 至多存在 1 张在途工单，彻底防并发双指派
CREATE UNIQUE INDEX IF NOT EXISTS uq_sub_tickets_timeslot_active
  ON dream.substitution_tickets (timeslot_id)
  WHERE status IN ('PENDING_ASSIGN', 'ASSIGNED');

CREATE INDEX IF NOT EXISTS idx_sub_tickets_pending
  ON dream.substitution_tickets (status, created_at DESC)
  WHERE status = 'PENDING_ASSIGN';

-- ============================================================
-- 3. 《出勤异常记录》 (dream.attendance_anomalies)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.attendance_anomalies (
  id VARCHAR(12) PRIMARY KEY,
  record_domain VARCHAR(16) NOT NULL CHECK (record_domain IN ('TEACHER', 'STUDENT')),
  teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  slot_kind VARCHAR(12) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  anomaly_type VARCHAR(32) NOT NULL CHECK (anomaly_type IN (
    'TEACHER_LEAVE', 'IRREGULAR_DIRECT_SUB', 'TEACHER_ABSENT',
    'TEACHER_LATE', 'TEACHER_EARLY_LEAVE', 'ANOMALY_REFUND_TEACHER',
    'STUDENT_UNDER_3H_CHANGE', 'STUDENT_SAME_DAY_LEAVE', 'STUDENT_ABSENT'
  )),
  time_window_bucket VARCHAR(16) NOT NULL CHECK (time_window_bucket IN ('UNDER_3H', 'H3_TO_24H', 'OVER_24H')),
  hours_before_start NUMERIC(8,2) NOT NULL,                  -- 按 Asia/Shanghai (UTC+8) 计算派生
  is_irregular_counted BOOLEAN NOT NULL DEFAULT FALSE,
  week_start_date DATE NOT NULL,                             -- 按 Asia/Shanghai (UTC+8) + CycleAnchorCalculator 派生
  source_role VARCHAR(16) NOT NULL,
  operator_id VARCHAR(12) NOT NULL,
  reason VARCHAR(200) NOT NULL,
  disposition_result VARCHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_anomaly_domain_irregular CHECK (record_domain <> 'STUDENT' OR is_irregular_counted = FALSE),
  CONSTRAINT chk_anomaly_actor CHECK (
    (record_domain = 'TEACHER' AND teacher_id IS NOT NULL)
    OR (record_domain = 'STUDENT' AND student_profile_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_attendance_anomalies_teacher_week
  ON dream.attendance_anomalies (teacher_id, week_start_date, status);

CREATE INDEX IF NOT EXISTS idx_attendance_anomalies_student_recent
  ON dream.attendance_anomalies (student_profile_id, created_at DESC)
  WHERE record_domain = 'STUDENT';

-- ============================================================
-- 4. 【经办记录】 (dream.operation_records · 纯追加只读)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.operation_records (
  id VARCHAR(12) PRIMARY KEY,
  operator_id VARCHAR(12) NOT NULL,
  operator_name VARCHAR(64) NOT NULL,
  operator_role VARCHAR(16) NOT NULL,
  action_type VARCHAR(32) NOT NULL,
  target_summary VARCHAR(200) NOT NULL,
  detail_summary VARCHAR(400) NOT NULL,
  responsible_teacher_id VARCHAR(12) NULL,
  is_under_3h BOOLEAN NOT NULL DEFAULT FALSE,
  is_cross_group_rescue BOOLEAN NOT NULL DEFAULT FALSE,
  orig_owner_name VARCHAR(64) NULL,
  reason VARCHAR(200) NULL,
  context_json JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_operation_records_operator_created
  ON dream.operation_records (operator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_operation_records_created
  ON dream.operation_records (created_at DESC);
```

**迁移后验证 SQL**：
```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'dream'
  AND table_name IN (
    'teacher_leave_requests', 'teacher_leave_slots', 'substitution_tickets',
    'attendance_anomalies', 'operation_records', 'entity_state_logs'
  ); -- 6 张表全部存在（其中 entity_state_logs 来自 v010）
SELECT indexname FROM pg_indexes WHERE schemaname = 'dream'
  AND indexname IN ('uq_sub_tickets_timeslot_active', 'uq_teacher_leave_slots_active_ts');
```

---

### 4.6 前端交互与组件规范 (`dream-frontend`)

1. **100% Tailwind CSS + `components/ui/` 抽屉复用**：
   - M3A 课格抽屉第 2/3 层全量面板（1v1 请假、同师挪位、跨家庭换人、一步代课双出口、考勤/旷课标记、异常未上课回退补生）统一基于 `DreamBottomSheet` 与 `DreamModal` 构建，严禁手写 `fixed inset-0` 或 `<style>`。
   - **局部错误隔离 (`modalError`)**：`<3h` 抢单冲突（`HANDLED_BY_OTHER_MONITOR`）、跨家庭缺备注或结算已冻结（`SETTLEMENT_ALREADY_FROZEN`）统一展示于抽屉内 `modalError` 警示条，并在打开/切换抽屉时清零。
2. **关键交互防呆**：
   - **老师 1～12 格请假交接面板**：当且仅当勾选格包含 `>= 1` 节已排课次时展开，按去重后的 1v1 学员与 `[G]` 小班列出 `Process Note`（2 行/≤64 字符折叠摘要 + **`3000` 字符**纯文本框）与 1v1 专属 `+ 补充学生备注`（`3000` 字符）。
   - **一步代课与智能筛师**：连选跨越 `24h` 临界时，在 `>= 24h` 节次旁展示责任归属单选，`< 24h` 节次旁灰显 `不足24h默认计非常规`；命中 `>= +2` 档位时弹出浅黄成本预警确认。
   - **Tab 3【经办记录】与老师【授课历史】**：经办记录为独立全屏列表页（保持底栏 Tab 3 锁定），管理员顶部默认展开前 3 位有数据班长标签 + `[ 展开更多班长 ]`；授课历史仅展示顶部 3 项纯节数统计（零金额）、`本月` 默认筛选 + 最近 12 个自然月抽屉、当前时段有课学员无搜索框抽屉、`20` 条连堂合并无限 `[ 查看更多 ]`，以及右上角 `ⓘ` 规则弹窗。
3. **PWA 缓存策略**：
   - 经办记录、出勤异常、代课候选老师列表与授课历史均走 **Pattern B（实时网络优先，不缓存脏状态）**；任何 M3B 写操作提交成功后，立即触发 M3A 日历缓存失效与 M0 Tab 3 应急待办红点刷新。

---

### 4.7 异步与定时任务设计 (`dream-worker` + `TaskRelay`)

| Job 文件 | TaskRelay Cron (`Asia/Shanghai`) | M3B 核心职责与边界 |
| :--- | :--- | :--- |
| `pollLeaveAndHold.job.ts` | `*/10 * * * *` | 扫描 `dream.timeslots` 中 `slot_kind = 'ONE_ON_ONE' AND status = 'SCHEDULED' AND leave_state = 'PENDING_REASSIGN' AND lesson_end_at <= NOW()`（`TIMESTAMPTZ` 精确瞬时比较，日期换算严格用 `Asia/Shanghai`）的超时未重排 1v1 课次：<br>1. 单事务删除 `dream.teacher_slot_occupancies` 对应 `LESSON_PRIMARY` 占格，将 TS 置回 `status = 'UNSCHEDULED'`、`leave_state = 'NONE'`、清空排期字段（保留 `price_tier_points` 与 `holder_account_id`）；<br>2. 将关联 `dream.substitution_tickets` 置 `status = 'CANCELLED'`、`cancel_code = 'TIMEOUT_RELEASE'`，释放 `dream.teacher_leave_slots` 并检查是否收敛 `TeacherLeaveRequest` 为 `CLOSED`；<br>3. 事务提交后向受影响 1v1 家长发 1 条 M4 站内**中性卡**提醒再约（**不发 Email；不对原任老师发 Email**）。 |

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响等级 | 发生概率 | 缓解措施与兜底机制 |
| :--- | :---: | :---: | :--- |
| **`<3h` 多班长并发抢单处理同一请假待办导致重复指派与重复通知** | 高 | 中 | 事务首步按 `timeslot_id` 升序 `FOR UPDATE` 锁定 TS 与工单并受 `uq_sub_tickets_timeslot_active` + `uq_teacher_leave_slots_active_ts` 物理兜底；后提交者直接回滚并抛出 `HANDLED_BY_OTHER_MONITOR`（附先处理人姓名），且通知仅在事务 Commit 后投递。 |
| **撤销代课后误将课次还给仍在请假的原任老师导致空堂** | 高 | 中 | `SubstitutionService.revokeSubstitution` 必须检索原课次是否关联未销假的 `TeacherLeaveRequest`（含一步代课勾选「老师原因」或 `<24h` 产生的 `ONE_STEP_ARCHIVE` 归档且原师未销假），命中则强制退回 `PENDING_ASSIGN (🔴 待代)` 挂起，严禁直接归还原任老师。 |
| **已打款/已入账或 M5 未就绪时误执行【异常未上课回退补生】破坏财务对账** | 高 | 低 | 默认注入 `FailClosedSettlementFreezeStub`（`isReady()===false` 必抛 `503 SETTLEMENT_GUARD_NOT_READY`）；M5 就绪后与周结算跑批共用 `pg_advisory_xact_lock(hashtext('dream:settlement:ts:' \|\| timeslotId))` + `timeslots FOR UPDATE` 防 TOCTOU，已冻结即抛 `409 SETTLEMENT_ALREADY_FROZEN`。 |
| **家长端或跨班长越权看到老师异常频次或执行换人/代课** | 高 | 低 | 接口层与 Service 层双重执行角色与归属隔离：`PARENT` 物理不可查询 `attendance_anomalies` 与 `operation_records`；非原负责班长在 `>=3h` 或非急救 9 项动作集直接返回 `403 FORBIDDEN_CROSS_MONITOR_ACTION`。 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

1. **Phase 1（DB 迁移与 `dream-core/src/db/` Mapper 层）**：编写并执行 `migration_v012_m3b_attendance_and_substitution.sql`（4 张新表 + `teacher_leave_slots`，复用 v010 `dream.entity_state_logs`）；在 **`dream-core/src/db/`** 实现 `TeacherLeaveRequestMapper`、`TeacherLeaveSlotMapper`、`SubstitutionTicketMapper`、`AttendanceAnomalyMapper`、`OperationRecordMapper`（复用 `EntityStateLogMapper`）及 DI 单元测试（覆盖 `uq_sub_tickets_timeslot_active`、`uq_teacher_leave_slots_active_ts` 与 `'GROUP'` CHECK）。
2. **Phase 2（核心领域服务）**：实现 `LeaveAndRescheduleService`（对接 `SlotOverridePort`）、`SubstitutionService`（含 `LEAVE_ONLY` `attribution=NULL`、`SUBSTITUTE_ABSENT` `cancel_code`、`LESSON_SUB_COVER` 独占与并发抢单 409）、`AttendanceService`（含 `FailClosedSettlementFreezeStub` `503` 单测）、`TeacherHistoryService`（UTC+8 聚合分页与 3000 字补录）。
3. **Phase 3（Backend HTTP API & TaskRelay 10m 扫批）**：挂载 `attendance.routes.ts` / `substitution.routes.ts` 与 `pollLeaveAndHold.job.ts` 老师请假超时自动释放分支。
4. **Phase 4（Frontend 抽屉与流水页）**：完成 M3A 抽屉第 2/3 层 M3B 动作面板、Tab 3【经办记录】与老师【授课历史】列表页，通过 `npm run audit:ui --workspace=@topeetop/dream-frontend` 与 Playwright 核心 E2E。

---

## 7. 生产就绪性 (Production Readiness · 安全 / 监控 / 回滚)

### 7.1 安全与权限合规自检（9 项强制基线）
1. **认证**：所有 `/api/dream/v1/attendance/*`、`/substitution/*`、`/teacher/teaching-history*` 路由强制校验 JWT；`pollLeaveAndHold` 内部任务验签 `x-task-relay-token`。
2. **授权与防 IDOR**：家长请假/挪位/换师校验 `student_profiles.account_id === currentUser.id`；老师销假/授课历史校验 `teacher_id === currentUser.teacherId` 且处于 `ACTIVE` 在职状态；班长校验 `teacher_profiles.monitor_profile_id` / `classes.monitor_profile_id` 或 `<3h` 9 项急救白名单。
3. **敏感信息脱敏**：跨家庭换人给新家长的 M4 知会严禁透出原购课单实收积分与资金持有人；老师端授课历史严禁露出中文小名；日志仅记录 ID 与状态，不打印原因正文或用户联系方式。
4. **输入校验与防注入**：Controller 层严格 Zod 校验（`timeslotIds` 长度 `1..4`、请假格数 `1..12`、原因 `1..200` 字符）；Mapper 100% 参数化查询 `$1, $2...`。
5. **越权写入防护**：禁止前端直接传入 `is_irregular_counted`、`hours_before_start`、`handled_by`，全部由服务端基于 `Asia/Shanghai (UTC+8)` 与鉴权上下文派生。
6. **并发幂等**：`<3h` 抢单与超时释放均基于 `FOR UPDATE` + `uq_sub_tickets_timeslot_active` / `teacher_slot_occupancies` 保证幂等，绝不重复退池或重复发信。
7. **隐私最小化**：`《出勤异常记录》` 家长端物理不可见；学员侧异常与老师侧异常按 `record_domain` 严格隔离。
8. **CORS 与传输安全**：遵循 `dream-backend` 统一 HTTPS 与受控源配置。
9. **依赖与构建安全**：零新增三方调度/验证库，后端构建经 `esbuild --minify` + `javascript-obfuscator` 处理。

### 7.2 可观测性与回滚预案
- **关键监控指标**：`HANDLED_BY_OTHER_MONITOR` 并发冲突次数、`pollLeaveAndHold` 每 10 分钟超时退池 TS 数量、`ATTENDANCE_BEFORE_LESSON_START` / `SETTLEMENT_GUARD_NOT_READY` 拦截率及 M4 异步通知投递成功率。
- **回滚策略**：`migration_v012` 仅新建独立业务/流水表，对 `dream.timeslots` 零破坏性改动；若上线后需回滚，可停用 M3B 写路由并保留只读流水表，已退池或已指派课次可通过管理端/经办记录人工对账恢复。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

- [x] **SQL 隔离与 BaseMapper DI**：全部 Mapper 归位 `dream-core/src/db/` 并继承 `BaseMapper` + 支持注入 `DatabaseService`；Service/Controller 零 SQL。
- [x] **单 Schema 与 12 位短 ID**：全表显式使用 `dream.` 前缀，主键统一 `VARCHAR(12)` + `generateShortUuid()`；统一复用 M2 v010 `dream.entity_state_logs`。
- [x] **跨表锁序与 Fail-Closed 门卫**：`FailClosedSettlementFreezeStub` 拦截未接线财务补生；异常回退与 M5 共用 TS 级 `pg_advisory_xact_lock`；代课通过 `teacher_slot_occupancies` 双师占位。
- [x] **`dream-core` 语言中立**：全部 `ApiError` 使用标准英文诊断与大写 `ErrorCode`，前端 `vue-i18n` 映射翻译。
- [x] **100% Tailwind CSS 与组件复用**：复用 `components/ui/` 抽屉与弹窗；`modalError` 局部分离；禁用 `<style>` 与 `fixed inset-0`。
- [x] **异步任务边界**：10 分钟超时释放统一走 `dream-worker` + `TaskRelay`（`*/10 * * * *`），零进程内 `node-cron`。
- [x] **「🔴 待代」精简处置与 14 天内嵌挪位（2026-12-30）**：零新 DDL、零新增查询接口（复用 `/calendar/grid` + `studentProfileId` 服务端避撞）；`pending-release` 向后兼容支持 `timeslotIds[1..4]` 单事务原子退池与合并通知；抽屉严格隔离 `PENDING_REASSIGN` 连堂、100% Tailwind + 复用 `DreamBottomSheet` 且无 `fixed inset-0`。

---

## 9. 待确认问题、假设与待拍板决策 (Open Questions & Decisions)

### 已确认假设 (1–2)
1. **`teacher_leave_requests` 与一步代课撤销关联校验**：一步代课选「老师原因」或 `<24h` 生成的 `ONE_STEP_ARCHIVE` 请假归档绑定 `affected_timeslot_ids_json`，确保撤销代课防空堂分流准确且不锁当日其余绿格。
2. **共享审计表 `dream.entity_state_logs`（已对齐）**：删除 M3B 重复建表，统一复用 M2 `migration_v010` 已建表与 `dream-core/src/db/EntityStateLogMapper.ts`。

### 已拍板跨模块/口径决策 (3–5 · 已按推荐方案 A 全部定稿)
3. **[红队 ③] `SettlementFreezeCheckPort` Fail-Closed 语义与 M5 共享锁原语（已拍板 · 方案 A，并与 M5 二轮对齐）**：补充 **`FailClosedSettlementFreezeStub`**（M5 未接线前调用已结课恢复正常必抛 `503 SETTLEMENT_GUARD_NOT_READY`），异常未上课回退补生唯一写入口收口于 [M5 TDD](./m5_settlement_and_reconciliation.md) `/finance/anomaly-refund`，与 M5 周结跑批共用 **`pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || timeslotId))` + `timeslots FOR UPDATE`** 防 TOCTOU。
4. **[红队 §四.2] 老师空闲格请假对 M3A `slot_overrides` 的调用边界（已拍板 · 方案 A）**：M3B `LeaveAndRescheduleService` 通过 **`SlotOverridePort`**（由 M3A `SlotOverrideService` 实现并共享事务 `client`）读写 `LEAVE_UNAVAILABLE`，保持 `slot_overrides` 3 态机与 `source_before` 推导由 M3A 唯一维护。
5. **[红队 §四.3] 智能筛师「取消课程资质过滤」与 `BUSINESS_RULES §3.2`「代课老师有时段资质」口径对齐（已拍板 · 方案 A）**：确认两者一致——现行 M1B `teacher_profiles` 已废除课程标签（`skill_course_type_ids`），所谓“时段资质”指目标老师在职且 `< D` 并在所选时段 100% 绿色空闲（无课程/标签资质过滤），后续顺带对齐 `BUSINESS_RULES.md §3.2` 行文。
