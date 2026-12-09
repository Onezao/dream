# 技术设计文档 (TDD) — M5：结课跑批、资金归集与周度课酬结算

> **文档状态**: ✅ 已评审定稿 (Approved - 完成红队审查与全部跨模块决策闭环，2026-12-01)
> **创建日期**: 2026-12-01（红队修复：纠正 M5B `GROUP_CLASS -> 'GROUP'` 防止小班课酬漏计；M5A 积分列转回 `INT` 零浮点；5 张财务表补全防孤儿外键 + `slot_kind` CHECK；`transfer_order_items` 改用 `is_active_binding = FALSE` 软解绑保不可篡改审计；移除虚构 `MonitorResignReleasePort` 对齐 M1B `StaffLifecycleGuardPort` 并与 `03:30`/`03:00` 共享 `pg_advisory_xact_lock`；厘清 `adjustment_net_count` 与 `trialTotalPoints` 映射及 M5A/M5B 对账透视）
> **所属架构文档**: [docs/TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 第 12 项（`2 : 1` 合并 TDD）
> **覆盖范围**: [M5A 结课跑批、异常回退与转账单归集](../prd/m5a_transfer_collection.md) + [M5B 老师周课酬单与周度发薪结算](../prd/m5b_weekly_settlement.md)
> **关联基线规范**:
> - [工程与编码规范 (CODING_STANDARDS.md)](../CODING_STANDARDS.md)
> - [核心业务规则与财务分账规约 (BUSINESS_RULES.md)](../BUSINESS_RULES.md)
> - [TDD 编写与技术选型规范 (TDD_STANDARDS.md)](../TDD_STANDARDS.md)
> - [UI 视觉与设计系统 (DESIGN.md)](../../DESIGN.md)
> - [全局统一术语表 (GLOSSARY.md)](../GLOSSARY.md)
> - 前序依赖 TDD：[M0A 认证与账号](./m0a_auth_and_roles.md)、[M1B 老师与班长](./m1b_teacher_and_monitor.md)、[M2 购课与清退](./m2_orders_and_deductions.md)、[M3B 考勤与代课](./m3b_attendance_and_substitution.md)、[M4 消息中心](./m4_notification_center.md)

---

## 1. 上下文与业务背景 (Context)

M5 是 Dream 教务排班与分账系统的**财务闭环与周度结算中枢**，由紧密耦合的 M5A（资金归集与异常纠偏）与 M5B（老师周课酬发薪）两大子模块构成：

1. **M5A（结课跑批、异常回退与周转账单归集）**：
   - **每日 `02:00 (UTC+8)` 自动结课跑批**：批量扫描前日 `06:00–24:00` 营业期内处于 `SCHEDULED` 且非 `PENDING_REASSIGN` 挂起态的 TS，原子置为终态 `COMPLETED`（统称为「待归集已结课」资产）。
   - **异常未上课回退补生**：仅对尚未纳入 `COMPLETED_DEPOSITED`（已完成入账）周转账单 **且** 尚未纳入 `PAID`（已打款）老师周课酬单的 `COMPLETED` TS 开放；以 `COMPLETED -> CANCELLED` 原子条件跃迁作废原 TS 并原单补生 `1` 节新 `UNSCHEDULED` TS，区分 `TEACHER`（记异常）与 `PLATFORM`（限管理员、不记异常不发薪）双分支。
   - **每周一 `03:30` 周转账草稿生成 & `08:00` 催办**：按资金持有人归集上周 `已结课` TS（跳过交接冻结中且存在有效离职移交草稿单的班长），支持在途「前期已入平台池·本周核销」免重复传证直核，**全平台仅唯一「永久主管理员」拥有【确认收款】与【驳回转账单】终审权**。
   - **班长离职全量待归集资产移交**：打包名下全部 `UNSCHEDULED` + `SCHEDULED` + 待归集 `COMPLETED` TS；Maker-Checker 制衡后确认入账并批量将未结 TS 资金持有人改绑为唯一「永久主管理员」，放行 M1B 离职防线一。
2. **M5B（老师周课酬单与周度发薪结算）**：
   - **每周一 `03:00` 周课酬单跑批**：按实际授课老师（`current_teacher_id`）归集上周 `已结课` 课次（或存在老师责任非常规异常时的 `0 节` 兜底单），彻底解绑班长、**无平台工具费单**。
   - **对老师只出节数，对唯一「永久主管理员」独占双轨手工试算**：老师端仅见 4 项纯节数与差额调整说明；后台仅唯一「永久主管理员」可见并手工选填当期 `1v1 内部课酬单价` 与 `小班内部课酬单价`（默认留空不继承、旁显最近一期参考值）以及添加正负【差额调整项】。
   - **周二 `20:00` 自动放行与周三发薪冻结**：由 `待核对草稿` 自动（或永久主管理员手动）单向放行至 `待打款发薪`，周三标记 `已打款` 后为关联 TS 叠加不可逆财务只读冻结。

---

## 2. 问题定义 (Problem Statement)

在设计与落地 M5 时，必须解决以下 6 个高风险财务与并发一致性问题：

1. **“已结课 $\rightarrow$ 已取消”异常回退的并发防双补生与跨表联动**：若两人在同一时刻对同一节 TS 点击【异常未上课回退补生】，必须通过数据库行级条件更新确保**只有首次跃迁成功者**才能补生 1 节 `UNSCHEDULED` TS、从 M5A 草稿剔除重算（归零自动作废）、从 M5B 未打款单剔除并撤销已履约代课工单。
2. **双重财务冻结与在途审核快照锁定**：M2B 清退、M3B 挪位/换人、M5A 异常回退均依赖权威的“是否已入已完成入账转账单 / 已打款课酬单”防线；此外，当 TS 处于 `待平台确认（审核中）` 的转账单内时，必须锁定禁止直接回退，提示先由唯一永久主管理员驳回退回草稿。
3. **唯一「永久主管理员」终审权与普通管理员物理隔离**：普通管理员在 M5A 仅可只读查验与在原班长封禁时代发起移交（Maker），在 M5B 严禁查看内部课酬单价、历史参考、试算总积分或执行任何放行/调账/打款操作。必须在 Service 鉴权层与 DTO 序列化层双重物理裁剪。
4. **周度跑批时区边界与依赖容错**：周日 `23:30–24:00` 授课的课次在周一 `02:00` 才完成结课，必须严格按 `lesson_date`（`UTC+8`）归属于上一 ISO 自然周；周一 `03:00`（M5B）与 `03:30`（M5A）并行依赖 `02:00` 结课批完成，互不阻塞且具备唯一打包防重约束（禁止同一 TS 被两张有效周转账单或周课酬单重复打包）。
5. **离职移交与周结归集的无缝衔接**：离职移交单确认收款时将未结 TS 资金持有人改绑为唯一永久主管理员；后续该批 TS 陆续结课时，周一 `03:30` 必须打标 `[前期已入平台池·本周核销]`（关联原移交单号），使永久主管理员在 `0` 待补打款时可免传凭证一步核销入账。
6. **财务单据永久只读留存**：所有周转账单、离职移交单、老师周课酬单、打款凭证 S3 键、差额调整与状态流转日志均属财务审计凭证，全生命周期严禁物理删除。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- **数据库迁移 (`db-schema/migrations/migration_v014_m5_settlement_and_reconciliation.sql`)**：
  - 新建 5 张核心财务表：`dream.transfer_orders`、`dream.transfer_order_items`、`dream.teacher_salary_reports`、`dream.teacher_salary_items`、`dream.salary_adjustments`（含防重复打包部分唯一索引）。
- **`dream-core` 领域层与数据层 (`dream-core/src/modules/settlement/`)**：
  - 5 个 `BaseMapper` + DI Mapper：`TransferOrderMapper`、`TransferOrderItemMapper`、`TeacherSalaryReportMapper`、`TeacherSalaryItemMapper`、`SalaryAdjustmentMapper`；
  - 领域服务：`DailyCloseLessonService`（02:00 结课）、`AnomalyRefundService`（异常未上课回退补生 + 实现 M3B 的 `SettlementFreezeCheckPort`）、`TransferCollectionService`（周一 03:30 归集、传证提交、永久主管理员审核/驳回、离职移交 Maker-Checker 改绑）、`TeacherSalaryService`（周一 03:00 跑批、周二 20:00 放行、永久主管理员双轨手工单价试算与差额调整、周三标记已打款）。
- **`dream-backend` API 路由与控制器 (`finance.routes.ts`)**：
  - 周转账单列表/双视角详情/上传凭证提交/永久主管理员审核驳回与免传证核销/作废草稿/离职移交发起、老师周课酬单列表/详情（DTO 权限裁剪）/录入单价/差额调整/批量放行/标记已打款、以及异常回退大盘接口。
- **`dream-worker` TaskRelay 调度任务**：
  - `dailyCloseLessons.job.ts`（`0 2 * * *`）；
  - `weeklyMondayPipeline.job.ts`（`0 3 * * 1` M5B、`30 3 * * 1` M5A、`0 8 * * 1` 周一催办）；
  - `weeklyTuesdayRelease.job.ts`（`0 20 * * 2` 周二 20:00 自动放行周课酬单）。
- **`dream-frontend` UI 页面**：
  - 班长工作台转账交割看板、全视角转账单详情页（按学员/按老师分组 + 小班明细）、永久主管理员资金归集审核看板、离职移交专窗、老师端【我的课酬对账】及管理员发薪看板（普通管理员字段物理隐身）。

### 3.2 范围外 (Out of Scope)
- 线上支付网关对接、银行自动对账流水抓取、自动发薪 API（所有资金划转均为线下银行/PayPal 转账 + 线上凭证/状态核销闭环）。
- 平台周工具费单、小班固定工具费及分成计算器（已明确废止）。
- 老师常规课酬单价持久化配置页（已废止，改为当期在 M5B 后台手工选填）。

---

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 无环依赖架构与跨模块 Port 契约 (Acyclic Architecture & Ports)

M5 领域服务收敛于 `dream-core/src/modules/settlement/`，向上承接 `finance.routes.ts` 与 `dream-worker` 批处理 Job，向下复用 M3A `TimeslotMapper`、M3B `AttendanceAnomalyMapper` / `SubstitutionTicketMapper` / `OperationRecordMapper` / `EntityStateLogMapper`、M1B `MonitorProfile` 交接状态与 `dream.admin_accounts` 唯一永久主管理员解析，实现 M1B `StaffLifecycleGuardPort`（`hasBlockingAssetsForMonitorResign`），以及依赖 M4 `M4NotificationPort`：

```mermaid
flowchart LR
    subgraph App["dream-backend / dream-worker"]
        FinCtrl["FinanceController"]
        DailyJob["dailyCloseLessons (02:00)"]
        MonJob["weeklyMondayPipeline (03:00/03:30/08:00 · M5 唯一归属)"]
        TueJob["weeklyTuesdayRelease (20:00)"]
    end

    subgraph CoreM5["dream-core/src/modules/settlement (M5A & M5B)"]
        CloseSvc["DailyCloseLessonService"]
        RefundSvc["AnomalyRefundService (implements SettlementFreezeCheckPort)"]
        TransSvc["TransferCollectionService"]
        SalarySvc["TeacherSalaryService"]
        Mappers["TransferOrder* / TeacherSalary* / SalaryAdjustment Mappers"]
    end

    subgraph External["M1B / M3A / M3B / M4 Ports"]
        M3AMapper["TimeslotMapper (scheduling/)"]
        M3BPort["Anomaly / SubTicket / OpRecord / StateLog (attendance/)"]
        M1BGuard["implements StaffLifecycleGuardPort (M1B 离职防线一实时核验)"]
        M4Port["M4NotificationPort (notification/)"]
    end

    FinCtrl --> RefundSvc
    FinCtrl --> TransSvc
    FinCtrl --> SalarySvc
    DailyJob --> CloseSvc
    MonJob --> TransSvc
    MonJob --> SalarySvc
    TueJob --> SalarySvc

    CloseSvc --> M3AMapper
    RefundSvc --> Mappers
    RefundSvc --> M3AMapper
    RefundSvc --> M3BPort
    TransSvc --> Mappers
    TransSvc --> M3AMapper
    TransSvc -. 提供数据支持 .-> M1BGuard
    TransSvc --> M4Port
    SalarySvc --> Mappers
    SalarySvc --> M3AMapper
    SalarySvc --> M3BPort
    SalarySvc --> M4Port
```

**关键跨模块 Port 与共享锁契约**：
1. **实现 M3B 定义的 `SettlementFreezeCheckPort` & 全局共享事务锁（消除 TOCTOU）**：
   - `AnomalyRefundService` 查询目标 TS 是否已关联 `dream.transfer_orders.status IN ('COMPLETED_DEPOSITED', 'PENDING_CONFIRM')` 或 `dream.teacher_salary_reports.status = 'PAID'`；命中即阻断并返回具体原因码；
   - **共享锁原语**：`AnomalyRefundService`、周结 `TransferCollectionService`（`03:30` / `createResignationHandover`）与 `TeacherSalaryService`（`03:00`）**必须共用 `pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || timeslotId))` + `SELECT ... FROM dream.timeslots WHERE id = $1 FOR UPDATE`**，防止异常回退与周结归集竞态双写。
2. **满足 M1B 离职防线一（消除虚构的 `MonitorResignReleasePort`）**：
   - [M1B TDD §4.2.1](./m1b_teacher_and_monitor.md) 的 `dismissMonitor` 在单事务内通过只读探针 **`StaffLifecycleGuardPort`** 实时复核「待排 / 未结 / 待归集已结课 TS == 0 AND 在途待付 / HOLD == 0」（M1B 自身不存独立清零标记位，无 `MonitorResignReleasePort`）。当 M5A 离职移交单跃迁为 `COMPLETED_DEPOSITED` 并把未结与待归集 TS 改绑 `holder_account_id = permanentPrimaryAdminAccountId`（同时已结课 TS 记入已核销 `transfer_order_items`）后，`StaffLifecycleGuardPort` 查询自然归零并放行 M1B 解除流程。

---

### 4.2 核心状态机与关键时序图 (State Machines & Sequence Diagrams)

#### 4.2.1 `TransferOrder`（周转账单 & 离职移交单）4 态状态机

```mermaid
stateDiagram-v2
    [*] --> DRAFT_PENDING_PAY: 周一03点30分自动跑批 / 发起离职移交
    DRAFT_PENDING_PAY --> PENDING_CONFIRM: 班长或封禁代交管理员传凭证确认已转账
    DRAFT_PENDING_PAY --> COMPLETED_DEPOSITED: 永久主管理员100%前期已入池免传证直核入账
    DRAFT_PENDING_PAY --> VOIDED: 主动作废草稿 / 异常剔除致明细归零释放绑定

    PENDING_CONFIRM --> COMPLETED_DEPOSITED: 唯一永久主管理员核验到账放行(离职单改绑持有人)
    PENDING_CONFIRM --> DRAFT_PENDING_PAY: 唯一永久主管理员审核驳回(保留明细与驳回原因)

    COMPLETED_DEPOSITED --> [*]
    VOIDED --> [*]
```

#### 4.2.2 `TeacherSalaryReport`（老师周课酬单）3 态单向状态机

```mermaid
stateDiagram-v2
    [*] --> DRAFT_REVIEW: 周一03点00分周结跑批生成(含0节非常规异常兜底单)
    DRAFT_REVIEW --> DRAFT_REVIEW: 未打款期间M5A异常回退剔除重算
    DRAFT_REVIEW --> READY_TO_PAY: 周二20点00分定时自动放行 / 唯一永久主管理员手动批量放行
    READY_TO_PAY --> READY_TO_PAY: 未打款期间M5A异常回退剔除重算
    READY_TO_PAY --> PAID: 唯一永久主管理员线下发薪并标记已打款(终态·冻结TS)
    PAID --> [*]
```

#### 4.2.3 时序图一：异常未上课回退补生（双重冻结 + `COMPLETED -> CANCELLED` 唯一幂等闸门）

```mermaid
sequenceDiagram
    autonumber
    actor Operator as 资金持有人班长 / 老师负责班长 / 管理员
    participant API as FinanceController
    participant Svc as AnomalyRefundService
    participant DB as PostgreSQL (executeTx)
    participant M3B as M3B Logs & SubTicket
    participant M4 as M4NotificationPort

    Operator->>API: POST /api/dream/v1/finance/anomaly-refund (timeslotId, responsibility, reason)
    API->>Svc: executeAnomalyRefund(dto, actor)
    Svc->>DB: executeTx(client)
    Note over DB: 1. 权限校验：PLATFORM限ADMIN；TEACHER限持有人班长/老师负责班长/ADMIN(禁第三方跨组)<br/>全局共享锁：SELECT pg_advisory_xact_lock(hashtext('dream:settlement:ts:' || $1))
    Svc->>DB: SELECT * FROM dream.timeslots WHERE id = $1 FOR UPDATE
    alt status != 'COMPLETED'
        DB-->>Svc: Rollback (唯一幂等闸门拦截重复回退)
        Svc-->>API: throw ApiError(409, 'TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED')
    end
    Note over DB: 2. 校验关联 M5A 转账单(禁 COMPLETED_DEPOSITED / PENDING_CONFIRM) 与 M5B 课酬单(禁 PAID)
    Svc->>DB: UPDATE dream.timeslots SET status = 'CANCELLED', cancelled_reason = 'ABNORMAL_ROLLBACK' WHERE id = $1 AND status = 'COMPLETED'
    Svc->>DB: INSERT INTO dream.timeslots (...) -- 同原单免费补生 1 节全新 UNSCHEDULED TS (100%继承时长/持有人/五项财务快照)
    opt 存在关联 M5A DRAFT_PENDING_PAY 草稿单
        Svc->>DB: UPDATE dream.transfer_order_items SET is_active_binding = FALSE, released_at = NOW(), released_reason = 'ANOMALY_REFUND' WHERE timeslot_id = $1 AND is_active_binding = TRUE & 重算总积分(归零则置 VOIDED)
    end
    opt 存在关联 M5B 未打款周课酬单
        Svc->>DB: DELETE FROM dream.teacher_salary_items WHERE timeslot_id = $1 & 重算实际出勤总节数(保留0节单)
    end
    Svc->>M3B: 若原为代课态取消 FULFILLED 工单(ANOMALY_REFUND)；仅当 responsibility=='TEACHER' 时记《出勤异常记录》(PLATFORM不记任何异常)；写【经办记录】与 entity_state_logs
    DB-->>Svc: Commit
    opt 资金持有人班长 != 老师负责班长
        Svc-)M4: 异步向另一方班长发 1 条 M4 中性协同知会
    end
    Svc-->>API: 200 OK { cancelledTimeslotId, replacementTimeslotId }
```

#### 4.2.4 时序图二：离职移交 Maker-Checker 与未结 TS 持有人改绑

```mermaid
sequenceDiagram
    autonumber
    actor Maker as 离职班长 / 代办普通管理员
    actor Checker as 唯一永久主管理员
    participant Svc as TransferCollectionService
    participant DB as PostgreSQL (executeTx)
    participant M4 as M4NotificationPort

    Maker->>Svc: createResignationHandover(monitorId)
    Svc->>DB: 校验无审核中转账单；作废未提交草稿回流；打包名下全部 UNSCHEDULED + SCHEDULED + 待归集 COMPLETED TS
    Svc-->>Maker: 生成离职移交草稿单 TR-xxx
    Maker->>Svc: submitTransferProof(TR-xxx, proofKeys[], proxyNote?)
    Svc->>DB: 置为 PENDING_CONFIRM，锁定明细与凭证快照
    opt 普通管理员代交 (原班长已封禁)
        Svc-)M4: 向唯一永久主管理员发送 M4 浅黄待核提醒卡
    end
    Checker->>Svc: approveTransferOrder(TR-xxx)
    Svc->>DB: executeTx(client)
    Note over DB: 校验 actor.isPermanentSuperAdmin === true (普通管理员 403)
    Svc->>DB: UPDATE dream.transfer_orders SET status = 'COMPLETED_DEPOSITED'
    Svc->>DB: UPDATE dream.timeslots SET holder_account_id = permanentAdminId, handover_transfer_order_id = TR-xxx WHERE id IN (未结TS)
    DB-->>Svc: Commit
    Svc-->>Checker: 200 OK (放行 M1B 离职防线一)
```

---

### 4.3 核心业务算法与权限隔离设计 (Core Algorithms & Permission Isolation)

#### 4.3.1 每日 `02:00` 自动结课算法 (`DailyCloseLessonService`)
- 以 `x-relay-scheduled-time`（北京时间 `UTC+8`）推算昨日自然日 `targetDate = scheduledDate - 1 day`；
- 在单一事务内执行条件批量更新：
  ```sql
  UPDATE dream.timeslots
  SET status = 'COMPLETED', completed_at = NOW(), updated_at = NOW()
  WHERE lesson_date = $1
    AND status = 'SCHEDULED'
    AND leave_state = 'NONE'
  RETURNING id
  ```
- **严格排除**：`leave_state = 'PENDING_REASSIGN'`（老师已请假·待重排挂起态）与 `CANCELLED`；
- **代课工单履约联动**：同一事务内，将本次结课 TS 对应的 `dream.substitution_tickets` 中 `status = 'ASSIGNED'` 的工单批量置为 `FULFILLED`（仅限已结课 TS，幂等；写 `entity_state_logs`）。任一更新失败则整批回滚，绝不允许“课次已结课但工单仍挂 ASSIGNED”的分裂状态；
- 记录当次结课批处理总数与时间戳日志，供 `03:00` / `03:30` 周跑批校验前置完成态。

#### 4.3.2 周一 `03:30` 周转账草稿归集与「前期已入平台池」免传证算法 (`TransferCollectionService`)
1. **周期口径**：按 `lesson_date`（`UTC+8`）归属于上一 ISO 自然周 `[weekStart, weekEnd]`（周日 `23:30–24:00` 课次虽于周一 `02:00` 结课，仍 100% 归入上周）；打包前按 `timeslot_id` 升序加 `pg_advisory_xact_lock` + `FOR UPDATE` 与异常回退互斥串行。
2. **待打包 TS 筛选**：`status = 'COMPLETED' AND lesson_date BETWEEN weekStart AND weekEnd`，且 `NOT EXISTS (SELECT 1 FROM dream.transfer_order_items toi JOIN dream.transfer_orders t ON t.id = toi.transfer_order_id WHERE toi.timeslot_id = ts.id AND toi.is_active_binding = TRUE AND t.status != 'VOIDED')`；
3. **离职跳过规则**：若 `holder_account_id` 对应班长处于 `HANDOVER_FROZEN` 且名下存在有效（`!= 'VOIDED'`）的 `order_type = 'RESIGNATION_HANDOVER'` 草稿/待审单，自动跳过不切出零散周草稿；
4. **前期已入平台池判定 (`pool_source_tag`)**（详见 §9 #5）：
   - 先从 `dream.admin_accounts WHERE is_permanent_primary = TRUE AND status = 'ACTIVE' AND deleted_at IS NULL` 解析平台唯一永久主管理员 `account_id`；
   - 若 TS 带有 `handover_transfer_order_id`（离职移交改绑转入）**或** `ts.holder_account_id === permanentPrimaryAdminAccountId`（平台固定直收资产），打标 `PRE_POOLED_RECONCILE`（`[前期已入平台池·本周核销]`），计入 `pre_pooled_points`；
   - 否则打标 `MONITOR_COLLECTED_DUE`（`[个人代收·待补转上交]`），计入 `cash_due_points`；
   - 当 `cash_due_points === 0` 且持有人为唯一「永久主管理员」时，开放免传打款截图直核入账（`DRAFT_PENDING_PAY -> COMPLETED_DEPOSITED`）；当 `total_points <= 0`（无待归集 TS）时跳过不生成空单。

#### 4.3.3 周一 `03:00` 老师周课酬单跑批、纯整数双轨试算与跨模块对账口径 (`TeacherSalaryService`)
1. **兜底生成条件（彻底解绑班长）**：
   - 集合 $T_1$：上周 `[weekStart, weekEnd]` 内有 `status = 'COMPLETED'` 课次的实际授课老师（`current_teacher_id`）；
   - 集合 $T_2$：上周存在 `record_domain = 'TEACHER' AND status = 'ACTIVE'` 且 `anomaly_type IN ('TEACHER_LEAVE', 'IRREGULAR_DIRECT_SUB', 'TEACHER_ABSENT', 'ANOMALY_REFUND_TEACHER')`（且 `is_irregular_counted = true` 或含老师责任异常）的老师；
   - 对 $T_1 \cup T_2$ 每位老师生成 1 张 `DRAFT_REVIEW` 周课酬单（已存在该周单据则幂等跳过；`T_2 \ T_1` 生成 `0 节` 兜底单）。
   - **老师旷课退池课次**：`TEACHER_ABSENT` 原子处置会将原 TS 置 `UNSCHEDULED`，因此不会进入 $T_1$；原任老师仅通过 $T_2$ 生成 `0 节` 兜底单，M5A 不生成该课次周转明细。若该 TS 已入 `COMPLETED_DEPOSITED` 转账单或 `PAID` 课酬单，则禁止标记老师旷课，必须改走 M5A【异常未上课回退补生】。
2. **4 维纯节数统计（每节 `COMPLETED` TS 严格只计 1 次，统一对齐 `slot_kind IN ('ONE_ON_ONE', 'GROUP')`）**：
   - `one_on_one_regular_count`：`slot_kind = 'ONE_ON_ONE' AND original_teacher_id = current_teacher_id`；
   - `sub_cover_count`：`original_teacher_id != current_teacher_id`（汇总 1v1 代课与小班代课；后台管理员明细区按 `slot_kind` 拆标 `sub_1v1_count` 与 `sub_group_count`）；
   - `group_regular_count`：`slot_kind = 'GROUP' AND original_teacher_id = current_teacher_id`（**严禁写成 `'GROUP_CLASS'`**）；
   - `extra_prep_fee_count`：`extra_prep_fee_points > 0` 的附加计数（不计入 `actual_attendance_total_count`）；
   - `actual_attendance_total_count = one_on_one_regular_count + sub_cover_count + group_regular_count`；
   - `adj_1v1 = SUM(delta_count) WHERE adjustment_category = '1V1'`，`adj_group = SUM(delta_count) WHERE adjustment_category = 'GROUP'`，`adjustment_net_count = adj_1v1 + adj_group`；
   - `payout_settlement_total_count = actual_attendance_total_count + adjustment_net_count = (one_on_one_regular_count + sub_1v1_count + adj_1v1) + (group_regular_count + sub_group_count + adj_group)`（与下方试算公式分类合计严格一致）。
3. **唯一「永久主管理员」独占纯整数试算公式与跨模块对账（M5A 积分 vs M5B 节数）**：
   - 仅当 `actor.isPermanentSuperAdmin === true` 时返回并允许录入正整数单价 `manual_1v1_rate_points`、`manual_group_rate_points`（详见 §9 #4）及计算：
     $$\text{trialTotalPoints} = \text{rate}_{1v1} \times (\text{oneOnOneRegular} + \text{sub1v1} + \text{adj}_{1v1}) + 10 \times \text{extraPrepCount} + \text{rate}_{group} \times (\text{groupRegular} + \text{subGroup} + \text{adj}_{group})$$
   - 仅累加对应净节数 `> 0` 且已录入对应单价的部分（任一有节数类目未填单价时 `trial_total_points` 提示缺项不强凑）；新单默认两项单价均为 `NULL`（不跨周自动继承），旁显该老师最近一期非空已录入参考值；
   - **M5A 与 M5B 交叉对账口径**：`dream.teacher_salary_items` 按「财课分离」刻意不存任何家长学费积分，两账跨对统一经 `timeslot_id` 关联查询（管理员详情穿透返回关联的前置 `transfer_orders.order_no` 与 `points_snapshot`），跨高档代课的实收与课酬差额由平台盈余池吸收，互不篡改；
   - **普通管理员 & 老师端 DTO 物理裁剪**：序列化层强制剔除 `manual_1v1_rate_points`、`manual_group_rate_points`、`last_ref_rates`、`trial_total_points`（老师端同步剔除管理员内部惩罚备注）。

---

### 4.4 API 契约、Zod 校验与标准 ErrorCode (`dream-backend`)

| 路由 (`Prefix: /api/dream/v1/finance`) | 方法 | 权限角色 | 核心入参 (Zod) & 业务行为 |
| :--- | :---: | :--- | :--- |
| `/anomaly-refund` | `POST` | `MONITOR` / `ADMIN` | `{ timeslotId, responsibility: 'TEACHER'\|'PLATFORM', reason }`；**全平台唯一异常未上课回退写入口（SSOT，见 §9 #3）**，`PLATFORM` 限 `ADMIN` 且不记任何异常不发薪；原子 `COMPLETED -> CANCELLED` 防双补生并 100% 继承原单快照/时长/持有人 |
| `/transfer-orders` | `GET` | `MONITOR` / `ADMIN` | `?type(WEEKLY\|RESIGNATION)?&status?&overdueOnly?`；班长仅看本人，管理员看全校并标红逾期未结原单 |
| `/transfer-orders/:id` | `GET` | `MONITOR` / `ADMIN` | 返回双视角分组明细（按学员 / 按老师 / 小班核算）、凭证预览签名 URL 与状态流转时间轴 |
| `/transfer-orders/:id/submit-proof` | `POST` | `MONITOR` / `ADMIN` | `{ proofFileKeys[1..5]?, proxyNote? }`；仅限持有人（或原持有人封禁时代办管理员）提交为 `PENDING_CONFIRM` |
| `/transfer-orders/:id/direct-reconcile` | `POST` | **仅永久主管理员** | 100% `PRE_POOLED_RECONCILE` 免传凭证一步核销入账 `COMPLETED_DEPOSITED` |
| `/transfer-orders/:id/approve` | `POST` | **仅永久主管理员** | 校验 `isPermanentSuperAdmin`（普通管理员 `403`）；核验到账置 `COMPLETED_DEPOSITED`（离职单改绑未结 TS 持有人） |
| `/transfer-orders/:id/reject` | `POST` | **仅永久主管理员** | `{ reason(1..200) }`；驳回退回 `DRAFT_PENDING_PAY` 并向持有人发 M4 浅黄卡 |
| `/transfer-orders/:id/void` | `POST` | `MONITOR` / `ADMIN` | `{ reason(1..200) }`；仅 `DRAFT_PENDING_PAY` 可作废并将明细 `is_active_binding` 软置 `FALSE` 释放 TS 打包绑定（保留审计记录） |
| `/transfer-orders/resignation-handover` | `POST` | `MONITOR` / `ADMIN` | `{ monitorId }`；打包全部未结 + 待归集 TS 生成离职移交草稿单 |
| `/salary-reports` | `GET` | `TEACHER` / `ADMIN` | `?weekStart?&onlyIrregular?`；老师仅看本人纯节数；普通管理员裁剪单价与试算字段；永久主管理员完整可见 |
| `/salary-reports/:id` | `GET` | `TEACHER` / `ADMIN` | 返回 4 维节数、差额调整、授课明细、关联 M5A 转账单号穿透、近 30 天异常快照；按角色严格裁剪敏感字段 |
| `/salary-reports/:id/rates` | `PATCH` | **仅永久主管理员** | `{ manual1v1RatePoints?, manualGroupRatePoints? }`；未打款前可随时选填更新并实时试算 |
| `/salary-reports/:id/adjustments` | `POST` | **仅永久主管理员** | `{ adjustmentCategory: '1V1'\|'GROUP', deltaCount, reason(1..200), approvalRef? }`；更新 `adjustment_net_count` |
| `/salary-reports/batch-release` | `POST` | **仅永久主管理员** | `{ reportIds[] }`；将 `DRAFT_REVIEW` 手动批量放行至 `READY_TO_PAY` |
| `/salary-reports/:id/mark-paid` | `POST` | **仅永久主管理员** | `{ proofFileKey?, payoutNote?, warningMessage?, sendWarningNotification? }`；置终态 `PAID`、冻结关联 TS 并按规则发薪通知 |

**标准大写 `ErrorCode` 清单**：
- `PERMANENT_SUPER_ADMIN_ONLY`（普通管理员尝试审核/驳回转账单、录入课酬单价、调账、放行或标记打款）
- `TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED`（并发异常回退幂等闸门拦截）
- `SETTLEMENT_ALREADY_FROZEN`（已入 `COMPLETED_DEPOSITED` 转账单或 `PAID` 课酬单）
- `TRANSFER_ORDER_PENDING_CONFIRM_LOCKED`（TS 在途待审，须先由永久主管理员驳回退回草稿）
- `PLATFORM_FAULT_ADMIN_ONLY`（班长尝试选择 `PLATFORM` 故障分支）
- `TRANSFER_PROOF_REQUIRED`（存在 `cash_due_points > 0` 但未上传 1~5 张打款凭证）
- `RESIGNATION_PENDING_ORDER_EXISTS`（发起离职移交前存在未审结的 `PENDING_CONFIRM` 转账单）

---

### 4.5 数据库 Schema 与迁移脚本 (`db-schema/migrations/migration_v014_m5_settlement_and_reconciliation.sql`)

严格遵循 **单 Schema `dream.`、`VARCHAR(12)` 短 ID、永久只读留存、部分唯一索引防重复打包**：

```sql
-- ============================================================
-- migration_v014_m5_settlement_and_reconciliation.sql
-- 硬红线：纯积分零浮点(INT)、完整防孤儿外键(REFERENCES)、财务记录零物理DELETE(transfer_order_items 软解绑)
-- ============================================================

-- ============================================================
-- 1. 周转账单 & 离职移交单主表 (dream.transfer_orders)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.transfer_orders (
  id VARCHAR(12) PRIMARY KEY,
  order_no VARCHAR(24) NOT NULL UNIQUE,
  order_type VARCHAR(24) NOT NULL CHECK (order_type IN ('WEEKLY', 'RESIGNATION_HANDOVER')),
  holder_account_id VARCHAR(12) NOT NULL,
  week_start_date DATE NULL,
  week_end_date DATE NULL,
  status VARCHAR(24) NOT NULL CHECK (
    status IN ('DRAFT_PENDING_PAY', 'PENDING_CONFIRM', 'COMPLETED_DEPOSITED', 'VOIDED')
  ),
  total_points INT NOT NULL DEFAULT 0 CHECK (total_points >= 0),
  pre_pooled_points INT NOT NULL DEFAULT 0 CHECK (pre_pooled_points >= 0),
  cash_due_points INT NOT NULL DEFAULT 0 CHECK (cash_due_points >= 0),
  total_slot_count INT NOT NULL DEFAULT 0,
  proof_file_keys_json JSONB NULL,
  proxy_submitted_by VARCHAR(12) NULL,
  proxy_note VARCHAR(200) NULL,
  reject_reason VARCHAR(200) NULL,
  void_reason VARCHAR(200) NULL,
  approved_by VARCHAR(12) NULL,
  approved_at TIMESTAMPTZ NULL,
  due_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 补充 dream.timeslots 离职移交溯源指针（置于 transfer_orders 建表后以挂载外键）
ALTER TABLE dream.timeslots
  ADD COLUMN IF NOT EXISTS handover_transfer_order_id VARCHAR(12) NULL REFERENCES dream.transfer_orders(id);

CREATE INDEX IF NOT EXISTS idx_transfer_orders_holder_status
  ON dream.transfer_orders (holder_account_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transfer_orders_week
  ON dream.transfer_orders (week_start_date, order_type, status);

-- ============================================================
-- 2. 周转账单打包明细表 (dream.transfer_order_items · 软解绑保不可篡改留存)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.transfer_order_items (
  id VARCHAR(12) PRIMARY KEY,
  transfer_order_id VARCHAR(12) NOT NULL REFERENCES dream.transfer_orders(id),
  timeslot_id VARCHAR(12) NOT NULL REFERENCES dream.timeslots(id),
  is_active_binding BOOLEAN NOT NULL DEFAULT TRUE,
  released_reason VARCHAR(32) NULL, -- ANOMALY_REFUND | DRAFT_VOIDED | RESIGNATION_REPACK
  released_at TIMESTAMPTZ NULL,
  pool_source_tag VARCHAR(24) NOT NULL CHECK (
    pool_source_tag IN ('MONITOR_COLLECTED_DUE', 'PRE_POOLED_RECONCILE')
  ),
  source_ref_no VARCHAR(32) NULL,
  slot_kind VARCHAR(16) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  student_profile_id VARCHAR(12) NULL REFERENCES dream.student_profiles(id),
  class_id VARCHAR(12) NULL REFERENCES dream.classes(id),
  teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  lesson_date DATE NULL,
  points_snapshot INT NOT NULL CHECK (points_snapshot > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 唯一打包防重约束：同一 TS 同一时刻仅允许归属 1 条有效绑定的转账明细
CREATE UNIQUE INDEX IF NOT EXISTS uq_transfer_order_items_active_ts
  ON dream.transfer_order_items (timeslot_id)
  WHERE is_active_binding = TRUE;

CREATE INDEX IF NOT EXISTS idx_transfer_order_items_order
  ON dream.transfer_order_items (transfer_order_id, is_active_binding);

-- ============================================================
-- 3. 老师周课酬单主表 (dream.teacher_salary_reports)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_salary_reports (
  id VARCHAR(12) PRIMARY KEY,
  report_no VARCHAR(24) NOT NULL UNIQUE,
  teacher_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
  iso_week_code VARCHAR(16) NOT NULL,
  week_start_date DATE NOT NULL,
  week_end_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('DRAFT_REVIEW', 'READY_TO_PAY', 'PAID')),
  one_on_one_regular_count INT NOT NULL DEFAULT 0,
  sub_cover_count INT NOT NULL DEFAULT 0,
  sub_1v1_count INT NOT NULL DEFAULT 0,
  sub_group_count INT NOT NULL DEFAULT 0,
  group_regular_count INT NOT NULL DEFAULT 0,
  extra_prep_fee_count INT NOT NULL DEFAULT 0,
  actual_attendance_total_count INT NOT NULL DEFAULT 0,
  adjustment_net_count INT NOT NULL DEFAULT 0,
  payout_settlement_total_count INT NOT NULL DEFAULT 0,
  has_irregular_warning BOOLEAN NOT NULL DEFAULT FALSE,
  -- 以下 3 项仅唯一「永久主管理员」可见可编（按 §9 #4 默认 INT 纯整数）
  manual_1v1_rate_points INT NULL CHECK (manual_1v1_rate_points IS NULL OR manual_1v1_rate_points > 0),
  manual_group_rate_points INT NULL CHECK (manual_group_rate_points IS NULL OR manual_group_rate_points > 0),
  trial_total_points INT NULL,
  proof_file_key VARCHAR(256) NULL,
  payout_note VARCHAR(300) NULL,
  warning_message VARCHAR(300) NULL,
  paid_by VARCHAR(12) NULL,
  paid_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (teacher_id, week_start_date)
);

CREATE INDEX IF NOT EXISTS idx_teacher_salary_reports_week_status
  ON dream.teacher_salary_reports (week_start_date, status);

-- ============================================================
-- 4. 老师周课酬单课次明细表 (dream.teacher_salary_items)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.teacher_salary_items (
  id VARCHAR(12) PRIMARY KEY,
  salary_report_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_salary_reports(id),
  timeslot_id VARCHAR(12) NOT NULL UNIQUE REFERENCES dream.timeslots(id),
  slot_kind VARCHAR(16) NOT NULL CHECK (slot_kind IN ('ONE_ON_ONE', 'GROUP')),
  is_substitute BOOLEAN NOT NULL DEFAULT FALSE,
  original_teacher_id VARCHAR(12) NULL REFERENCES dream.teacher_profiles(id),
  has_extra_prep_fee BOOLEAN NOT NULL DEFAULT FALSE,
  student_english_name VARCHAR(64) NULL,
  class_name VARCHAR(64) NULL,
  lesson_date DATE NOT NULL,
  slot_start_at TIME NOT NULL,
  slot_end_at TIME NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_salary_items_report
  ON dream.teacher_salary_items (salary_report_id);

-- ============================================================
-- 5. 老师周课酬差额调整项表 (dream.salary_adjustments)
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.salary_adjustments (
  id VARCHAR(12) PRIMARY KEY,
  salary_report_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_salary_reports(id),
  adjustment_category VARCHAR(12) NOT NULL CHECK (adjustment_category IN ('1V1', 'GROUP')),
  delta_count INT NOT NULL CHECK (delta_count != 0),
  reason VARCHAR(200) NOT NULL,
  approval_ref VARCHAR(64) NULL,
  created_by VARCHAR(12) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_salary_adjustments_report
  ON dream.salary_adjustments (salary_report_id, created_at ASC);
```

**迁移后验证 SQL**：
```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'dream'
  AND table_name IN (
    'transfer_orders', 'transfer_order_items',
    'teacher_salary_reports', 'teacher_salary_items', 'salary_adjustments'
  );
```

---

### 4.6 前端工作台与双视角财务交互 (`dream-frontend`)

1. **100% Tailwind CSS + `components/ui/` 复用**：
   - 周转账单详情页支持双视角分组切换（`按学员分组 | 按老师分组` + 小班核算明细），凭证上传采用 S3 预签名 PUT 直传（客户端等比例图片压缩，PDF ≤ 10MB）+ 私有凭证 GetObject 签名预览；
   - 管理员 M5A 看板自动**标红逾期未结周转账单**并汇总展示「当前逾期未结周转总积分」；
   - 仅当 `authStore.isPermanentSuperAdmin === true` 时渲染 M5A【确认收款】/【驳回】/【直核入账】按钮，以及 M5B 内部课酬单价输入框、历史参考值、试算参考总积分、差额调整与【标记为已打款】按钮（普通管理员与老师端物理不渲染）。
2. **三种语义卡面与老师端纯节数对齐**：
   - 老师端【我的课酬对账】严格只出节数，存在差额调整时分列展示 `当周实际出勤总节数` / `差额调整` / `本期发薪结算总节数`，底部折叠展示被代课与异常明细（无单价/积分/惩罚内部备注）。
3. **PWA 缓存策略**：
   - 所有财务单据列表、详情、发薪看板与异常回退大盘均走 **Pattern B（实时网络优先，严禁 L3 IndexedDB 缓存财务金额与审核状态）**。

---

### 4.7 异步与定时批处理调度 (`dream-worker` + `TaskRelay`)

| Job 文件 (`dream-worker/src/jobs/`) | TaskRelay Cron (`Asia/Shanghai`) | 核心职责与依赖容错 |
| :--- | :--- | :--- |
| `dailyCloseLessons.job.ts` | `0 2 * * *` | 每日 `02:00` 批量将前日 `06:00–24:00` 处于 `SCHEDULED` 且 `leave_state = 'NONE'` 的 TS 置为 `COMPLETED`。 |
| `weeklyMondayPipeline.job.ts`（**M5 唯一归属**） | `0 3 * * 1` / `30 3 * * 1` / `0 8 * * 1` | 1. `03:00`（前置校验 `02:00` 结课已完结）：生成 M5B 老师周课酬单草稿并向老师发 M4 中性卡（不发邮件）；<br>2. `30 3 * * 1`（仅硬依赖 `02:00` 结课，不阻塞于 M5B，对 TS 加 `pg_advisory_xact_lock`）：生成 M5A 周转账草稿（跳过交接冻结离职单、0 节跳过）；<br>3. `0 8 * * 1`：向存在常规 `WEEKLY` 草稿单的持有人发 M4 浅黄卡 + 催办 Email（不扫离职单）；长耗时走 `202 + completeTask`。（注：周一 `08:30` 自动续费由 M2 独立任务负责，M3A 已不声明本文件） |
| `weeklyTuesdayRelease.job.ts` | `0 20 * * 2` | 每周二 `20:00` 自动将仍处于 `DRAFT_REVIEW` 的老师周课酬单单向放行至 `READY_TO_PAY`（不阻塞发薪）。 |

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响等级 | 发生概率 | 缓解措施与兜底机制 |
| :--- | :---: | :---: | :--- |
| **并发重复点击【异常未上课回退补生】导致同一 TS 派生双倍待排课次** | 高 | 中 | 在 `executeTx` 内以 `SELECT ... FOR UPDATE` + `UPDATE dream.timeslots SET status='CANCELLED' WHERE id=$1 AND status='COMPLETED'` 作为唯一原子幂等闸门，仅首次跃迁成功者执行补生与草稿重算。 |
| **普通管理员或老师通过 API 绕过前端隐藏读取内部课酬单价/试算总积分或执行审核/打款** | 高 | 低 | Service 层与 Controller 层双重强校验 `actor.isPermanentSuperAdmin === true`，普通管理员与老师 DTO 在服务端序列化前物理剔除 `manual_1v1_rate_points`、`manual_group_rate_points` 与 `trial_total_points`。 |
| **同一已结课 TS 被两张有效周转账单或周课酬单重复打包** | 高 | 低 | 数据库层通过 `uq_transfer_order_items_active_ts`（`WHERE is_active_binding = TRUE`）与 `teacher_salary_items.timeslot_id UNIQUE` 物理兜底，确保 100% 不可重复入账或重复发薪。 |
| **周一 `02:00` 结课批异常延迟导致 `03:00` / `03:30` 周跑批漏统计周日课次** | 中 | 低 | `weeklyMondayPipeline.job.ts` 在 `03:00` / `03:30` 启动时先检查 `02:00` 结课批次状态（必要时主动补跑或短间隔重试），确保 `08:00` 催办前 100% 完结并覆盖周日营业期全部课次。 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

1. **Phase 1（DB 迁移与 5 个 Mapper 层）**：执行 `migration_v014_m5_settlement_and_reconciliation.sql`；实现 `TransferOrderMapper`、`TransferOrderItemMapper`、`TeacherSalaryReportMapper`、`TeacherSalaryItemMapper`、`SalaryAdjustmentMapper` 及 DI 单元测试（验证唯一打包防重约束）。
2. **Phase 2（核心领域服务）**：实现 `DailyCloseLessonService`、`AnomalyRefundService`、`TransferCollectionService`、`TeacherSalaryService`；重点单测覆盖：**小班 `'GROUP'` TS 正确计入 `group_regular_count` 与 `sub_group_count`（禁止为 0）**、并发异常回退与 `03:30` 打包 `pg_advisory_xact_lock` 互斥防双补生、`PRE_POOLED_RECONCILE` 免传证直核、`transfer_order_items` 软解绑留痕、离职移交 Maker-Checker 与持有人改绑 + `StaffLifecycleGuardPort` 归零验证、`isPermanentSuperAdmin` 权限与 DTO 裁剪、0 节异常兜底单与双重冻结阻断。
3. **Phase 3（Backend HTTP API & TaskRelay Jobs）**：挂载 `finance.routes.ts` 及 `dailyCloseLessons` / `weeklyMondayPipeline` / `weeklyTuesdayRelease` 调度任务。
4. **Phase 4（Frontend 财务看板与对账页面）**：完成班长/管理员 M5A 看板、双视角转账详情页、离职移交专窗、老师端【我的课酬对账】及管理员发薪看板，通过 `npm run audit:ui --workspace=@topeetop/dream-frontend` 与 Playwright 财务闭环 E2E。

---

## 7. 生产就绪性 (Production Readiness · 安全 / 监控 / 回滚)

### 7.1 安全与权限合规自检（9 项强制基线）
1. **认证**：`/api/dream/v1/finance/*` 强制校验 JWT；`dream-worker` 全部批处理接口验签 `x-task-relay-token`。
2. **授权与唯一永久主管理员防线**：M5A【确认收款/驳回/免传证直核】与 M5B【录入单价/调账/批量放行/标记已打款】服务端强制校验 `isPermanentSuperAdmin`；普通管理员越权返回 `403 PERMANENT_SUPER_ADMIN_ONLY`。
3. **敏感信息脱敏**：打款凭证仅存 S3 `objectKey`，预览必须通过后端鉴权签发短效 `GetObject` 预签名 URL；老师端与普通管理员端物理隔离内部单价与试算字段。
4. **输入校验与防注入**：Controller 层严格 Zod 校验金额/节数/原因（`1..200` 字符）；Mapper 100% 参数化 SQL。
5. **不可篡改与防重**：`COMPLETED_DEPOSITED`、`VOIDED`、`PAID` 终态禁止任何更新；`uq_transfer_order_items_active_ts` 防重复打包。
6. **并发幂等**：`COMPLETED -> CANCELLED` 条件跃迁防双补生；周批按 `(teacher_id, week_start_date)` 与 `(holder_account_id, week_start_date)` 幂等生成。
7. **隐私最小化**：老师课酬流水仅展示学员规范英文名（严禁中文小名）与纯节数。
8. **CORS 与传输安全**：遵循 `dream-backend` 统一 HTTPS 与受控源配置。
9. **依赖与构建安全**：零新增三方计算/调度库，后端构建经 `esbuild --minify` + `javascript-obfuscator` 处理。

### 7.2 可观测性与回滚预案
- **关键监控指标**：`02:00` 每日结课耗时与结课数、`03:00`/`03:30` 周跑批生成单据数、`TIMESLOT_ALREADY_REFUNDED_OR_NOT_COMPLETED` 拦截次数、`PERMANENT_SUPER_ADMIN_ONLY` 越权告警。
- **回滚策略**：`migration_v014` 为 5 张独立新表 + 1 个可空溯源列；若跑批逻辑需回滚，可在未标记 `PAID` / `COMPLETED_DEPOSITED` 前通过【作废草稿】或版本回滚处理，绝不影响上游课表与购课单主数据。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

- [x] **SQL 隔离与 BaseMapper DI**：5 个 Mapper 全部继承 `BaseMapper` 并支持注入 `DatabaseService`；Service/Controller 零 SQL。
- [x] **单 Schema 与 12 位短 ID**：全表显式使用 `dream.` 前缀，主键统一 `VARCHAR(12)` + `generateShortUuid()`。
- [x] **零自建连接池与统一事务**：全量通过 `DatabaseService.executeTx` 编排跨表原子事务。
- [x] **`dream-core` 语言中立**：全部 `ApiError` 使用标准英文诊断与大写 `ErrorCode`，前端 `vue-i18n` 映射翻译。
- [x] **100% Tailwind CSS 与 S3 直传**：凭证上传走 S3 预签名 PUT + GetObject 鉴权签发；前端复用 `components/ui/`。
- [x] **异步批处理边界**：`02:00` / `03:00` / `03:30` / `08:00` / 周二 `20:00` 全部走 `dream-worker` + `TaskRelay` 5 位 Cron (`Asia/Shanghai`)，长耗时走 `202 + completeTask`。

---

## 9. 待确认问题与假设 (Open Questions & Assumptions)

### 已确认前提与语义澄清 (1–2)
1. **澄清 1（`teacher_salary_items` 仅未打款单可移除明细）**：`teacher_salary_items.timeslot_id UNIQUE` 表示“每节已结课 TS 至多归属 1 张老师周课酬单”，且进入 **`PAID` 终态后关联明细永久冻结严禁任何删除或修改**（由 `SettlementFreezeCheckPort` 强拦截）；仅未打款单在 M5A 异常回退时允许删除该条待结明细（满足 `AC-5B-03`），同步写入 `entity_state_logs` 与 `attendance_anomalies` 留痕追溯。
2. **已确认 2（周二 `20:00` 自动放行与人工提前放行幂等）**：周二 `20:00` TaskRelay 任务仅扫描 `status = 'DRAFT_REVIEW'` 的当周课酬单流转为 `READY_TO_PAY`，若唯一「永久主管理员」已提前手动批量放行，则自动跳过无副作用。

### 已拍板跨模块与财务决策 (3–5 · 已全部按推荐方案 A 定稿)
3. **[红队 ①] 【异常未上课回退补生】全局唯一写入口收口方案（已拍板 · 方案 A）**：全平台唯一写入口收口至 M5A **`POST /api/dream/v1/finance/anomaly-refund`** + `AnomalyRefundService`；已同步移除 [M3B TDD](./m3b_attendance_and_substitution.md) 中重复定义的 `/attendance/anomaly-refund` 与 `AttendanceService.refundAnomalyUnattended`（M3B 保留 `RESTORE_NORMAL` 所用的 `SettlementFreezeCheckPort` 并向 M5A 暴露异常/工单/经办回滚协同）；M3A 课格抽屉与 M5A 看板统一调用 `/finance/anomaly-refund`。
4. **[红队 ③] M5 财务表全链积分与内部课酬单价列精度（已拍板 · 方案 A）**：全表（含 M5A 周转账单积分及 M5B `manual_1v1_rate_points` / `manual_group_rate_points` / `trial_total_points`）统一锁定为 **`INT` 纯整数**（Zod `.int().positive()`），严守「纯积分、零浮点」红线。
5. **[红队 ④] `PRE_POOLED_RECONCILE` 中「平台直收」的权威判定判据（已拍板 · 方案 A）**：零改动 M2 DDL，依据 `dream.admin_accounts WHERE is_permanent_primary = TRUE` 解析唯一永久主管理员 `account_id`——当 `ts.handover_transfer_order_id IS NOT NULL` **或** `ts.holder_account_id === permanentPrimaryAdminAccountId` 时权威打标 `PRE_POOLED_RECONCILE`（对齐 [BUSINESS_RULES.md §4](../BUSINESS_RULES.md#L205)）。
