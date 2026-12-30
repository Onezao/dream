# 技术设计文档 (TDD) — 运营报表（日报 / 周报 / 轮报）

> **文档状态**: 已定稿（2026-12-21 红队二轮收口，PRD 与技术方案全量对齐）
> **创建日期**: 2026-12-19 · **更新日期**: 2026-12-21
> **覆盖范围**: [运营报表 PRD](../prd/operations_reports.md)（日报 / 周报 / 轮报，四指标域，三角色）
> **关联原型**: [prototype/operations_reports.html](../../prototype/operations_reports.html)
> **关联基线规范**:
> - [工程与编码规范 (CODING_STANDARDS.md)](../CODING_STANDARDS.md)
> - [核心业务规则与财务分账规约 (BUSINESS_RULES.md)](../BUSINESS_RULES.md)
> - [TDD 编写与技术选型规范 (TDD_STANDARDS.md)](../TDD_STANDARDS.md)
> - [UI 视觉与设计系统 (DESIGN.md)](../../DESIGN.md)
> - [全局统一术语表 (GLOSSARY.md)](../GLOSSARY.md)
> - [页面路由与导航拓扑 (PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md)](../PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md)
> - 前序依赖 TDD：[M1A 学员档案](./m1a_student_profile.md)、[M1B 老师与班长](./m1b_teacher_and_monitor.md)、[M1C / M1E 小班与课件](./m1c_m1e_classes_and_courseware.md)、[M2 购课与清退](./m2_orders_and_deductions.md)、[M3A / M3D 日历与排课](./m3a_m3d_calendar_and_scheduling.md)、[M3B 考勤与代课](./m3b_attendance_and_substitution.md)、[M5 结课跑批与结算](./m5_settlement_and_reconciliation.md)

> 本模块无模块代号，按业务名归口 `operations_reports`。本文只做技术设计，不改业务代码；实施由 `subagent-driven-development` 按文推进。

---

## 1. 上下文与业务背景 (Context)

运营报表是 Dream 的跨模块只读分析层，为管理员、班长、老师按日报、ISO 自然周周报、全局 4 周轮次轮报三个周期，汇总课次、学员、老师产能与考勤、小班与收支四个指标域。口径唯一归口在 PRD §4.5；本文只解决「怎么算、怎么存、什么时候算、算到一半断了怎么办」。

**部署现实**：

- 单 PostgreSQL 实例，约 1G 内存，无读写分离，没有独立分析库。
- 营业期 `06:00–24:00`（北京时间），夜间 `00:00–06:00` 无业务流量，是唯一可以跑重查询的窗口。
- 夜间已有 12 项周期任务（`00:05` 离职调价、`02:00` 结课、`02:30` 试课归档、周一 `03:00` 课酬、`03:30` 转账、`03:45` 清理等），报表必须排在它们之后，且不能与它们抢资源。
- `dream-worker` 部署在腾讯云 SCF Web Function，所有周期任务以 `async_callback` 模式运行，必须在 30 分钟内显式 `completeTask`。

**干系人**：唯一永久主管理员（可见课酬成本与参考毛利）、普通管理员（只读）、班长（仅所辖）、老师（仅本人）。家长端物理不可见。

---

## 2. 问题定义 (Problem Statement)

1. **页面请求不能扫业务表**：`timeslots`、`entity_state_logs`、`attendance_anomalies` 是持续增长的业务表，在 1G 内存、无读写分离的实例上，页面请求里做跨周期聚合会与白天业务争抢缓存与 IO，PRD 的 3 秒渲染时限也难以保证。
2. **夜间批处理必须短、可续跑**：单次任务上限 30 分钟；进程崩溃、实例回收、SQL 超时、重复投递都可能发生，重跑不能产生重复或半成品数据。
3. **报表只读，但需要落盘**：PRD 规定报表不写任何业务数据。要让页面不扫业务表，就必须在报表模块内部落一层自有派生数据；这层数据不能被业务模块引用，也不能参与任何状态机。
4. **口径可实现性有缺口**：PRD 的部分指标在现有表结构里没有直接字段（购课确认收款时刻、试课识别、临期变动事件源等）；口径已定案，实施前需逐条核对实现细节（见 §4.3.4）。
5. **权限裁剪必须发生在服务端**：老师端零积分、零学员名，普通管理员不可见课酬成本与参考毛利，班长仅所辖；不能依赖前端隐藏。
6. **迟到事件与时点不可回溯**：异常回退、销假撤销、课酬单价补录、转账入账都会晚于周期结束发生；而时点类指标（待排池、开放格子、沉睡名单）一旦错过时刻就无法重建。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)

- **数据库迁移 `db-schema/migration_v020_operations_reports.sql`**：3 张报表自有派生表 + 4 个业务表索引（已裁剪死索引 `idx_entity_state_logs_timeslot_created`）+ `report_capacity_enabled_from` 初始配置 seed。
- **`dream-core` 报表模块 `modules/reports/`**：4 个 Mapper（1 个只读取数 + 3 个报表表）、指标目录、周期解析、时点快照服务、汇总服务、断点编排器、读路径查询服务。
- **`dream-worker`**：1 个统一夜间周期任务（`report-rollup`，`04:00` 统一执行当日快照 + 汇总发布，支持可选 `backfillStartDate` / `backfillEndDate` 手动月度回填）；`deploy/cron-scheduler/cron-jobs.json` 增加 1 条（任务数 12 → 13）。
- **`dream-backend`**：`reports.routes.ts` 2 个只读端点（周期列表、周期报表），Zod 校验，服务端权限裁剪。
- **`dream-frontend`**：管理员 / 班长「运营报表」页、老师「我的数据」页，按原型与 `DESIGN.md` 落地。
- **一次性历史回填的设计**（PRD `RPT-Q1` 已确认：回溯上限 12 个月，按月分片执行）。

### 3.2 范围外 (Out of Scope)

- 导出、推送、订阅、阈值标红、告警（PRD §7）。
- 家长端任何入口与数据。
- 报表数字参与结算、发薪、对账、审计（PRD §11 绝对禁止）。
- 业务表结构变更：除 4 个索引外，不给 `course_orders` 等业务表加列。
- 读写分离、缓存中间件、独立分析库等基础设施变更。
- 实时或当日未结课数据。

### 3.3 未来考虑

- 脏数据检测与按域 JSONB 聚合（每周期由 ~800 行 EAV 收拢为 5 行 JSONB，进一步降低夜间写入量与表膨胀）。
- 报表页 PWA 端侧只读缓存（离线浏览）。
- 名单超过阈值后拆分明细表（见 §4.8）。

---

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 分层职责与依赖方向 (C-S-M)

| 层 | 位置 | 职责 | 禁止 |
|---|---|---|---|
| Controller | `dream-backend/src/routes/reports.routes.ts` | 解析参数、Zod 校验、挂载鉴权、结果包装 | 业务逻辑、直接调 Mapper |
| Service | `dream-core/src/modules/reports/` | 周期解析、指标计算、跑批编排、读路径组装、权限裁剪 | 出现任何 SQL 片段 |
| Mapper | `dream-core/src/db/Report*.ts` | 全部 SQL；只读取数与报表表读写 | 跨表写入业务表 |

**核心组件**：

- `ReportMetricCatalog`：指标键、所属域、可用周期、可见角色的常量目录，镜像 PRD §4.5.6 与 §4.6.1。
- `ReportPeriodResolver`：周期键与起止日期解析。日 = 自然日；周 = ISO 周（复用 `settlement.utils` 的 `getIsoWeekBoundsForDate`）；轮 = 全局 4 周轮次（复用 `CycleAnchorCalculator` 与 `global_4week_anchor_monday` 锚点）。
- `ReportSnapshotService`：`04:00` 统一夜间时点快照（在离职/结课/归档/结算完成后执行）。
- `ReportRollupService`：`04:00` 发生额与周期汇总。
- `ReportOrchestrator`：run / step 台账、租约、软预算、续跑、发布。
- `ReportQueryService`：读路径，按角色解析范围、取事实、算比率与环比、裁剪 DTO。
- 端口：`ReportScopePort`（所辖学员 / 负责老师 / 主理小班 id 解析，复用 M1A / M1B / M1C 现有查询）、`ReportAvailabilityPort`（开放格规则，复用 `AvailabilityBoardService`）、`TaskDelaySchedulerPort`（续跑任务）。

```mermaid
flowchart LR
    subgraph Cron["cron-scheduler-server（外部）"]
        C2["report-rollup 04:00（快照 + 汇总）"]
    end
    subgraph Worker["dream-worker（SCF · async_callback）"]
        J2["reportRollup.job"]
    end
    subgraph Core["dream-core · modules/reports"]
        ORCH["ReportOrchestrator"]
        SNAP["ReportSnapshotService"]
        ROLL["ReportRollupService"]
        CALC["指标计算器（课次 / 学员 / 老师 / 小班 / 收支）"]
        QUERY["ReportQueryService"]
    end
    subgraph DB["PostgreSQL（单实例 1G）"]
        BIZ[("业务表（只读）")]
        RM[("report_periods / report_metric_facts / report_job_steps")]
    end
    subgraph Backend["dream-backend"]
        API["reports.routes.ts（2 个只读端点）"]
    end
    subgraph FE["dream-frontend"]
        UI["运营报表 / 我的数据"]
    end
    C2 --> J2 --> ORCH
    ORCH --> SNAP --> RM
    ORCH --> ROLL --> CALC --> RM
    CALC -.只读聚合.-> BIZ
    SNAP -.只读.-> BIZ
    UI --> API --> QUERY --> RM
    QUERY -.范围解析.-> BIZ
```

### 4.2 读模型与版本化发布

#### 4.2.1 周期与事实的组织

三张表均为报表自有派生表：不参与业务状态机、不被业务模块引用、可整体清空重建。

- **`dream.report_periods`**：每个周期一行，是发布闸门。`period_type` 取 `DAY` / `WEEK` / `CYCLE` / `SNAPSHOT`；`SNAPSHOT` 是 `04:00` 夜间批处理完成后的时点快照，API 不直接暴露。
- **`dream.report_metric_facts`**：指标事实。唯一键 `(period_type, period_key, run_id, domain, scope_type, scope_id, metric_key)`，同时作为读路径的周期前缀索引。`value_num BIGINT` 放计数与积分，`value_json JSONB` 放名单 id 数组与覆盖率；比率不落库。
- **`dream.report_job_steps`**：跑批断点台账。

周期键格式：日 `2026-12-18`；周 `2026-W51`；轮 `C12`；快照 `2026-12-18`。

**范围维度**（`scope_type`）：

| scope_type | scope_id | 用途 |
|---|---|---|
| `PLATFORM` | 空串 | 管理员全平台 |
| `HOLDER` | 资金持有人账号 id | 班长范围、管理员按班长筛选、班长运营对比、平台托管 |
| `TEACHER_CURRENT` | 老师档案 id | 实际授课老师口径、按老师明细、老师端 |
| `TEACHER_ORIGINAL` | 老师档案 id | 原任老师口径（被代课、请假、非常规直接代课） |
| `CLASS` | 小班 id | 小班域逐班指标 |

学员域只存 id 数组，不按学员逐行落库。班长「仅所辖」与管理员按班长筛选在读时解析 id 集合后与名单取交集，因此所辖关系变化不影响历史事实。

**时点指标的存放**：`04:00` 任务在离职/结课/归档/结算全部完成后，把当日营业期前（`04:00`）的干净盘面写成 `SNAPSHOT` 周期。已结束周 / 轮次的时点值取「周期结束次日」的快照；本期至今取最新快照。时点不可回溯，快照只算一次。

#### 4.2.2 发布闸门

一个周期的一次重算写新的 `run_id`。只有该周期全部 step 完成后，才用一条 `UPDATE` 把 `report_periods.published_run_id` 切到新 run，并在同一事务内删除旧版本事实。读路径永远只读 `published_run_id` 指向的那一版，因此中断时页面看到的仍是上一版完整快照，不会半新半旧。

发布带单调条件：`published_run_started_at` 为空或不晚于本次 run 的开始时间才允许切换，防止迟到的旧 run 覆盖新 run。

```mermaid
sequenceDiagram
    autonumber
    participant CS as cron-scheduler
    participant WK as dream-worker
    participant OR as ReportOrchestrator
    participant SRC as ReportSourceMapper
    participant FACT as ReportMetricFactMapper
    participant PER as ReportPeriodMapper
    CS->>WK: POST /internal/jobs/report-rollup（x-relay-scheduled-time）
    WK->>OR: run(jobKey, logicalDate = 调度时刻的 UTC+8 日期)
    OR->>OR: 推导重算集合，幂等登记 step（PENDING）
    OR->>OR: CAS 抢占租约；抢不到则直接成功退出
    OR->>SRC: 前置校验（D-1 结课是否完成）
    alt 结课未完成
        OR->>OR: 标记 DEFERRED，createTask 延迟续跑（上限 N 次）
    else 结课已完成
        loop 每个周期 × 每个域
            OR->>SRC: 聚合查询（日期区间参数化）
            SRC-->>OR: 聚合结果
            OR->>FACT: 单事务：删除本域旧事实 + 批量写入（run_id）
            OR->>OR: step 置 DONE，续租，检查软预算
        end
        OR->>PER: 发布（单调 CAS）+ 清理旧版本
        OR-->>WK: 结果（周期数、事实行数、耗时）
    end
    WK->>CS: completeTask(SUCCESS | EXHAUSTED)
```

#### 4.2.3 周期状态

| 当前状态 | 事件 | 下一状态 | 页面表现 |
|---|---|---|---|
| 无记录 | 首次进入重算集合 | `PENDING` | 周期不可选或显示「生成中」 |
| `PENDING` | 全部 step 完成并发布 | `PUBLISHED` | 正常展示 |
| `PENDING` | 续跑链耗尽仍失败 | `FAILED` | 显示错误态与重试时间 |
| `PUBLISHED` | 重算发布新 run | `PUBLISHED` | 切换到新版，数据截至时刻更新 |
| `PUBLISHED` | 重算失败 | `PUBLISHED` | 保持上一版，不回退 |

### 4.3 指标口径算法与可实现性对照

#### 4.3.1 通用算法约束

- **时区**：全部日期按北京时间 `UTC+8` 归属；SQL 中用 `lesson_date`（`DATE`）或 `created_at AT TIME ZONE 'Asia/Shanghai'` 取日。
- **每条聚合 SQL 只扫一天或一个周期**：日期区间必传，区间长度 ≤ 28 天；不跨周期全表聚合，不 `SELECT *`。
- **写入粒度**：每个 step 先删除该 `(period_type, period_key, run_id, domain)` 的旧事实，再批量写入，保证重跑结果与单次运行完全一致。
- **比率不落库**：只存分子与分母，读时相除；分母为 `0` 时接口返回 `null`，前端显示「—」。
- **名单只存 id**：显示名在读时通过现有展示缓存解析，报表表不落学员姓名。
- **口径版本**：`report_periods.dict_version` 记录产出该周期时使用的指标目录版本；口径变更后旧周期可按版本识别并重算。

#### 4.3.2 指标对照表

「周期」列的「时点」表示取快照，不随发生额重算。

**课次域（`LESSON`）**

| 指标 | metric_key | 来源与过滤 | 主体归属 | 周期 | 状态 |
|---|---|---|---|---|---|
| 结课节数 | `completed_total` | `timeslots` `status='COMPLETED'` | 实际授课老师 / 资金持有人 | 日 / 周 / 轮 | 可实现 |
| 结课分类 | `completed_1v1_fixed` / `completed_1v1_temp` / `completed_1v1_trial` / `completed_group` | `slot_kind` + `schedule_kind` | 同上 | 日 / 周 / 轮 | 已定案（§4.3.4 第 3 条） |
| 代上课节数 | `sub_covered_count` | `COMPLETED` 且 `current_teacher_id <> original_teacher_id` | 实际授课老师 | 日 / 周 / 轮 | 可实现 |
| 被代课节数 | `sub_received_count` | 同上 | 原任老师 | 周 / 轮 | 可实现 |
| 异常回退节数 | `rollback_teacher_count` / `rollback_platform_count` | `status='CANCELLED'` 且 `cancelled_reason='ABNORMAL_ROLLBACK'`；有 `ANOMALY_REFUND_TEACHER` 有效记录归老师责任，否则平台故障 | 老师责任归 `current_teacher_id`；平台故障不归属 | 日 / 周 / 轮 | 可实现 |
| 临期变动次数 | `late_change_under_3h` / `late_change_3h_24h` | `attendance_anomalies` 有效记录（`<3h` / `3~24h`，不含 `>=24h` 与占比） | 原任老师 + 资金持有人 | 日 / 周 / 轮 | 已定案（2026-12-21） |

**学员域（`STUDENT`）**

| 指标 | metric_key | 来源与过滤 | 主体归属 | 周期 | 状态 |
|---|---|---|---|---|---|
| 上课学员数 | `attended_student_ids` | 期内有 ≥1 节 `COMPLETED` 的学员：1v1 取 `actual_student_profile_id`；小班按 `class_students` 绑定时段还原 | 学员 | 日 / 周 / 轮 | 已定案（§4.3.4 第 5 条） |
| 新学员数 | `new_student_ids` | 全历史首次 `COMPLETED` 落在期内 | 学员 | 日 / 周 / 轮 | 同上 |
| 试课学员数 | `trial_student_ids` | 期内有 ≥1 节已结课试课课次 | 学员 | 周 / 轮 | 已定案（§4.3.4 第 3 条） |
| 新转正学员数 | `converted_student_ids` | `student_profiles.claimed_at` 落在期内 | 学员 | 周 / 轮 | 可实现 |
| 试课转化率（分子） | `trial_converted_ids` | 期内试课学员中 `claimed_at` 不晚于周期结束时刻（仅轮报展示） | 学员 | 轮 | 已定案（2026-12-21） |
| 固定位续费付款率 | `renewal_paid_count` / `renewal_generated_count` / `renewal_pending_count` | `course_orders` `source='AUTO_RENEWAL'`，按 `created_at` 归属；旁标在途未终态单数 | 学员 / 资金持有人 | 周 / 轮 | 已定案（2026-12-21） |
| 沉睡学员名单 | `sleeping_student_ids` | 时点：待排期 1v1 ≥2 节，且最近一次排课距快照日 ≥7 天 | 学员 | 周 / 轮（时点） | 可实现 |
| 试课未认领名单 | `unclaimed_trial_ids` / `unclaimed_trial_expiring_ids` | 时点：`status='UNBOUND'`；临期档复用试课归档规则 | 学员 | 周 / 轮（时点） | 归档规则需对齐 |
| 待排课次池 | `unscheduled_1v1_count` / `unscheduled_group_count` | 时点：`UNSCHEDULED` 计数 | 资金持有人 | 周 / 轮（时点） | 可实现 |
| 预占课次节数 | `hold_count` | 时点：`teacher_slot_occupancies` `occupancy_kind='RENEWAL_HOLD'` | 资金持有人 | 周 / 轮（时点） | 可实现 |
| 未耗尽资产池 | `unconsumed_lessons` / `unconsumed_points` | 时点：`UNSCHEDULED` + `SCHEDULED` 的节数与 `total_points` 之和 | 资金持有人 | 周 / 轮（时点） | 可实现 |

**老师产能与考勤域（`TEACHER`）**

| 指标 | metric_key | 来源与过滤 | 主体归属 | 周期 | 状态 |
|---|---|---|---|---|---|
| 授课老师数 | `teaching_teacher_count` | 期内有 ≥1 节 `COMPLETED` 的 `current_teacher_id` 去重 | 实际授课老师 | 日 / 周 / 轮 | 可实现 |
| 结课节数（四维） | `salary_1v1_regular` / `salary_sub_cover` / `salary_group_regular` / `salary_prep_fee_count` | 与老师周课酬单同口径：1v1 正课、1v1 代上课、小班正课三类互斥；备课费标记为 `extra_prep_fee_points=10` | 实际授课老师 | 日 / 周 / 轮 | 需与 M5B 对齐 |
| 原定课次节数 | `original_lessons` | 本人正课结课 + 被代课 + 请假退回待排 + 老师责任异常回退 | 原任老师 | 周 / 轮 | 可实现 |
| 请假节数 | `leave_under_3h` / `leave_3h_24h` / `leave_over_24h` / `leave_irregular_count` | `attendance_anomalies` `TEACHER_LEAVE` 且 `ACTIVE`，按 `time_window_bucket` 分档；非常规档为 `is_irregular_counted` | 原任老师 | 日 / 周 / 轮 | 可实现 |
| 非常规直接代课节数 | `irregular_direct_sub_count` | `IRREGULAR_DIRECT_SUB` 且 `ACTIVE` | 原任老师 | 周 / 轮 | 可实现 |
| 老师旷课 / 迟到 / 早退 | `teacher_absent_count` / `teacher_late_count` / `teacher_early_leave_count` | 对应类型且 `ACTIVE` | 实际授课老师（代课态记代课老师） | 日 / 周 / 轮 | 可实现 |
| 正常出勤率（分子） | `normal_attendance_count` | `COMPLETED` 且无上述三类有效记录 | 实际授课老师 | 周 / 轮 | 可实现 |
| 学员侧异常备查 | `student_under_3h_change_count` / `student_same_day_leave_count` / `student_absent_count` | `record_domain='STUDENT'` 且 `ACTIVE` | 学员 / 老师（本人授课课次） | 周 / 轮 | 可实现 |
| 当前开放格子数 | `open_slots_band_1` / `open_slots_band_2` / `open_slots_band_3` | 时点：未来 7 天可约空闲格，按三个时段分列 | 老师 | 周 / 轮（时点） | 规则需与 M3A 对齐 |
| 产能利用率 | `capacity_used_slots` / `capacity_open_slots` | 分子：期内 `COMPLETED` 占格（1v1 计 1、小班计 2）；分母：期内各日 `04:00` 快照开放格之和，自启用日起 | 老师 | 周 / 轮 | 已定案（2026-12-21） |

**小班与收支域（`CLASS` / `FINANCE`）**

| 指标 | metric_key | 来源与过滤 | 主体归属 | 周期 | 状态 |
|---|---|---|---|---|---|
| 在营小班数 | `class_active_count` | 时点：`classes` `status='ACTIVE'` 且未软删 | 小班主理人 | 周 / 轮（时点） | 可实现 |
| 满班率 | `class_bound_count` / `class_capacity` | 时点：`class_students` `ACTIVE` 计数 ÷ `max_students` | 小班 | 周 / 轮（时点） | 可实现 |
| 小班结课节数 | `class_completed_count` | 期内 `COMPLETED` 且 `slot_kind='GROUP'` | 实际授课老师 | 日 / 周 / 轮 | 可实现 |
| 小班待排池节数 | `class_unscheduled_count` | 时点：`UNSCHEDULED` 且 `GROUP` | 小班 | 周 / 轮（时点） | 可实现 |
| 三类小班名单 | `class_ending_cycle_ids` / `class_pool_empty_ids` / `class_sub_pause_threshold_ids` | 时点 / 当轮 | 小班 | 周 / 轮 | 已定案（§4.3.4 第 8 条） |
| 课消积分 | `consumed_points` | 期内 `COMPLETED` 的 `total_points` 之和 | 资金持有人 | 日 / 周 / 轮 | 可实现 |
| 新增购课积分 | `purchase_points_manual` / `purchase_points_trial` / `purchase_points_auto_renewal` / `purchase_points_group` | 期内确认收款的 `course_orders.received_points`，按来源与类型分列 | 资金持有人 | 周 / 轮 | 已定案（§4.3.4 第 3 条） |
| 课次清退 | `deduction_lessons` / `deduction_points` | `credit_deductions` 按 `created_at` 归属 | 资金持有人 | 周 / 轮 | 可实现 |
| 应交 / 已入账周转积分 | `transfer_due_points` / `transfer_deposited_points` | `transfer_orders` 非作废，按 `week_start_date` 归属 | 资金持有人 | 周 / 轮 | 已定案（§4.3.4 第 2 条） |
| 逾期未结周转总积分 | `transfer_overdue_points` | 时点：非作废、未入账、`due_at` 已过 | 资金持有人 | 周 / 轮（时点） | 可实现 |
| 课酬成本 | `salary_cost_points` | 期内各周 `teacher_salary_reports.trial_total_points` 之和，不重算公式 | 实际授课老师 | 周 / 轮 | 可实现 |
| 覆盖率与已覆盖课消 | `salary_covered_lessons` / `salary_covered_consumed_points` | 已录入当期内部单价的课酬单所覆盖的已结课课次节数及对应实付积分之和 | 平台 | 周 / 轮 | 已定案（2026-12-21） |
| 参考毛利 | 读时计算 | `salary_covered_consumed_points` − `salary_cost_points`（同口径已覆盖毛利） | 平台 | 周 / 轮 | 已定案（2026-12-21） |
| 班长运营对比 | `sections.finance.monitorComparison[]`（按 `HOLDER` 组合；无匹配班长档案或命中 `is_platform_direct = TRUE` 受保护槽位的平台直收/直管/移交资产统一归「平台托管」，`resolveMonitorDisplayByAccountIds` 对 `isPlatformDirect === true` 返回 `isMonitor: false`） | 资金持有人 | 资金持有人 | 周 / 轮 | 已定案（2026-12-30 V1.6 同步） |
| 结算就绪标记 | `settlement_ready` | `1` 表示结算类单据已生成；`0` 表示「待结算」 | 平台 | 周 / 轮 | 可实现 |

#### 4.3.3 比率、环比与「待结算」

| 比率 | 分子 | 分母 |
|---|---|---|
| 代课率 | `sub_covered_count` | `completed_total` |
| 异常回退率 | `rollback_teacher_count` + `rollback_platform_count` | `completed_total` + 两类回退 |
| 临期变动占比 | `late_change_under_3h` | 三档临期变动之和 |
| 试课转化率 | `trial_converted_ids` 人数 | `trial_student_ids` 人数 |
| 固定位续费付款率 | `renewal_paid_count` | `renewal_generated_count` |
| 请假率 | 三档请假之和 | `original_lessons` |
| 被代课率 | `sub_received_count` | `original_lessons` |
| 正常出勤率 | `normal_attendance_count` | `completed_total` + `rollback_teacher_count` |
| 满班率 | `class_bound_count` | `class_capacity` |
| 产能利用率 | `capacity_used_slots` | `capacity_open_slots` |

- 百分比保留 `1` 位小数，由服务端计算后返回，分母为 `0` 返回 `null`。
- 环比取上一同长度周期（日报对前一自然日、周报对上一 ISO 周、轮报对上一轮）；上期未发布或分母为 `0` 时返回 `null`。名单类与时点类不返回环比。
- 结算类指标在 `settlement_ready = 0` 时返回 `state: 'PENDING_SETTLEMENT'`，前端显示「待结算」，不得显示 `0`。
- 参考毛利附带覆盖率与「未覆盖 N 节」；覆盖率为 `0` 时显示「待录入单价」。不推断未录入的内部课酬单价。

#### 4.3.4 口径定案与实现要求

口径已于 2026-12-19 全部定案并同步 PRD。「实现要求」是实施前必须核对的代码细节；核对未通过的指标先不落库，页面显示「—」。

| # | 事项 | 定案 | 实现要求（实施前核对） |
|---|---|---|---|
| 1 | 购课「确认收款时刻」 | 取 `entity_state_logs` 中 `COURSE_ORDER → PAID` 的最早 `created_at`，不动 M2A 表 | 先按 `created_at` 窗口过滤候选 `entity_id` 再取 `MIN(created_at)`，避免全表 `GROUP BY` 绕过部分索引 |
| 2 | 周转类时间归属 | 按 `transfer_orders.week_start_date` 归属 | 与 M5A 核对「应交」取 `total_points` |
| 3 | 试课判定 | 统一为「学员处于待认领试课」；课次按结课时点固化，购课单按确认收款时点固化 | 核对结课跑批的试课判定实现；重算时用可回溯的结课时点状态（学员状态流转日志与 `claimed_at`），不得因学员后续转正改写历史分类 |
| 4 | 临期变动事件源 | 以 `operation_records` 的动作类型为唯一事件源；状态流转历史只取课次与原定开课时间 | 核对经办记录是否覆盖全部家长自助变动动作；核对每条记录能定位课次与操作时刻，否则回退到状态流转历史 |
| 5 | 小班上课学员 | 按绑定时段还原：绑定时刻 ≤ 下课时刻，且未解绑或解绑时刻 ≥ 上课时刻 | 与 M1C 核对绑定 / 解绑留痕 |
| 6 | 所辖学员解析 | 按报表计算时刻解析；关系变化不回溯改写已冻结周期 | 复用 M1A 所辖学员查询，不在报表侧重写规则 |
| 7 | 课酬覆盖率 | 覆盖节数按 `teacher_salary_items` 明细条数计 | 与 M5B 核对明细与已结课课次一一对应 |
| 8 | 小班代课 / 暂停达标 | 代课按代课工单、暂停按小班暂停的经办记录 | 与 M1C 提前结课解散触发口径逐条对齐 |
| 9 | 结算重算上限 | 未终态周期最多重算 84 天 | — |
| 10 | 历史回溯 | 12 个月；一次性回填按月分片执行 | 回填前确认留存策略 |
| 11 | 产能利用率 | 自启用日起累计，启用日之前显示「—」 | 启用日写入 `system_configs` 后锁定 |
| 12 | 试课转化率 | 不固定观察窗口，沿用同期群口径 | — |

### 4.4 夜间调度、断点续跑与幂等

#### 4.4.1 时间线

| 时间（北京时间） | 任务 | 归属 | 与报表的关系 |
|---|---|---|---|
| `00:05` | `staff-resignation-and-price-batch` | 现有 | 离职调价先完成，避免离职老师污染当日开放格 |
| `02:00` | `daily-close-lessons` | 现有 | 昨日结课先完成，避免未耗尽资产池多算昨日已上课次 |
| `02:30` | `trial-student-expiry` | 现有 | 试课归档先完成，保证未认领名单干净 |
| 周一 `03:00` | `weekly-monday-salary-generation` | 现有 | 课酬成本与参考毛利的前置 |
| 周一 `03:30` | `weekly-monday-transfer-generation` | 现有 | 周转类指标的前置 |
| `03:45` | `daily-maintenance-cleanup` | 现有 | 仅清理 90 天前过期时段覆盖记录，不影响今日与未来 7 天开放格 |
| `04:00` | `report-rollup` | 新增 | **统一执行当日时点快照 + 发生额汇总并发布**（全业务批处理结束后、06:00 营业期前） |

**为什么合并为单一 `04:00` 任务（2026-12-21 红队决议 T1）**：

- 原 `00:02` 方案抢在 `00:05` 离职与 `02:00` 结课前拍快照，会导致「未耗尽资产池」天天多算一整天已上课次、且把当日离职老师算进开放格。
- 合并至 `04:00` 后，快照与汇总全部基于离职/结课/归档/结算完毕后的干净盘面，且只需 1 个 cron（任务数 `12 → 13` 项），彻底消除 `00:02` 失败后的跨口径补跑问题。
- 与现有任务全部错开，夜间只有一次重查询窗口，对 1G 内存实例最友好。

任务数由 12 项增至 13 项，`deploy/cron-scheduler/cron-jobs.json` 与 `TDD_STANDARDS.md` §2.2 的任务清单同步。

#### 4.4.2 重算集合

`04:00` 任务每晚重算的周期由两条规则决定：

1. **固定窗口**：与最近 **7 天**（2026-12-21 红队决议 T3：由 14 天收紧为 7 天，减半夜间写放大与 autovacuum 压力）有交集的所有周期（日报 7 个、周报 1–2 个、轮报 1–2 个），用于吸收常见迟到事件。
2. **未终态单据**：存在未终态单据的已结束周期，每晚重算直到全部终态或超出结算窗口上限（84 天，已确认，可调）。未终态指：转账单未入账且未作废、课酬单未打款、自动续费单未终态。

其余已结束周期冻结，页面显示各自的「数据截至」。典型每晚 10–15 个周期。

**前置守卫**：汇总前检查 D-1 结课是否完成，判据与结课跑批一致（`lesson_date = D-1 AND status = 'SCHEDULED' AND leave_state = 'NONE'` 为空）。未完成则整轮延迟续跑，不做部分发布。

**历史回填（2026-12-21 红队决议 T5）**：`report-rollup` 支持可选参数 `backfillStartDate` / `backfillEndDate`，上线后按月手动分片触发历史回填（上限 12 个月），复用同一套 step 机制，中断后从断点继续；回填不产出历史时点快照与产能利用率（不可回溯）。

#### 4.4.3 run / step、租约与幂等

- **run**：一次调度对应唯一 `(job_key, logical_date)`，`logical_date` 取 `x-relay-scheduled-time` 的北京时间日期。`run_id` 在首次登记 step 时生成并落库，续跑时从台账读回同一个 `run_id`。
- **step**：一个周期 × 一个域为一个 step，`step_key` 形如 `WEEK:2026-W51:TEACHER`。每个 step 单事务：删除本域旧事实 + 批量写入 + 置 `DONE`。失败即回滚，重跑无副作用。
- **租约**：登记 step 时写入 `lease_until`；抢占用一条带条件的 `UPDATE`，只有租约为空或已过期才成功。抢不到租约的实例不做任何写入，直接以成功状态退出。每个 step 完成后续租。
- **步骤顺序**：前置校验 → 各周期 × 各域 → 发布 → 清理旧版本 → 回收孤儿事实。
- **旧 run 守卫**：同一 `job_key` 下已存在更大 `logical_date` 的 run 时，旧 run 的未完成 step 标记为 `SKIPPED`。
- **会话护栏**：作业事务内设置 `statement_timeout`（默认 10 秒）与 `lock_timeout`，通过 Mapper 方法执行，不在 Service 里写 SQL。

#### 4.4.4 软预算与续跑

- 编排器在每个 step 完成后检查已用时间；超过软预算（默认 20 分钟）即停止，剩余 step 保持 `PENDING`。
- 停止前若已配置续跑队列则通过 TaskRelay `createTask` 派发一个续跑任务（延迟 2 分钟，幂等键含 `logical_date` 与续跑序号），当前任务以成功状态结案；若 `relayClient` 未配置或续跑队列尚未启用（红队决议 T4），安全降级记录结构化告警日志并正常结案不崩溃，待压测需要时再开通 `queues.json` 续跑队列。
- 续跑链上限 6 次；超过上限以 `EXHAUSTED` 结案并告警。
- 前置守卫未通过时同样走续跑，延迟 10 分钟。

#### 4.4.5 中断场景与恢复

| 场景 | 发生什么 | 恢复方式 | 页面可见性 |
|---|---|---|---|
| 进程崩溃或实例回收（未 `completeTask`） | TaskRelay 按队列策略重试 | 复用同一 run，从首个非 `DONE` step 继续 | 已发布周期仍显示上一版 |
| 单 step SQL 失败或超时 | 事务回滚，step 记 `FAILED` 与错误码 | 重试时重跑该 step | 不变 |
| 运行超过 30 分钟上限 | 20 分钟软预算主动暂停 | 续跑任务接续，超 6 次告警 | 不变 |
| 重复投递或两个实例并发 | 租约抢占失败 | 后到者直接成功退出，零写入 | 不变 |
| `02:00` 结课未完成 | 前置守卫不通过 | 整轮延迟 10 分钟续跑 | 昨日报表显示「生成中」 |
| 发布前崩溃 | 新 run 事实残留、未发布 | 续跑完成发布；超过 7 天由回收步骤清理 | 旧版 |
| 旧 run 跨日迟到 | 可能覆盖新 run | 旧 run 标记 `SKIPPED`；发布单调条件兜底 | 新版 |
| 迁移未执行 | 启动自检失败 | 明确错误码，零写入 | 报表入口显示「未生成」 |

### 4.5 API 契约、Zod 校验与标准 ErrorCode (`dream-backend`)

#### 4.5.1 端点

前端路由与后端 API 按 `PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md` §3 的报表路由 1:1 镜像，`{workspace}` 取 `admin` / `monitor` / `teacher`；家长工作台不挂载。

| 端点 | 方法 | 说明 | 查询参数 |
|---|---|---|---|
| `/api/dream/v1/{workspace}/reports/periods` | GET | 可选周期列表（含状态与数据截至） | `period` |
| `/api/dream/v1/{workspace}/reports` | GET | 单个周期的完整报表 | `period`、`date?` / `week?` / `cycle?`、`monitorId?`、`listKey?`、`listOffset?`、`listLimit?` |

`{workspace}` 分别挂载 `requireRole('admin')` / `requireRole('monitor')` / `requireRole('teacher')`。查询参数命名与前端路由一致（`?period=weekly&week=2026-W50`）；`cycle` 传轮次编号（如 `12`），内部周期键记为 `C12`。

全部为只读端点，不提供任何写接口。外层响应外壳沿用 `CODING_STANDARDS.md` §4.1 的统一格式。

#### 4.5.2 Zod 入参契约

```ts
const periodSchema = z.enum(['daily', 'weekly', 'cycle']);

const reportQuerySchema = z
  .object({
    period: periodSchema,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    week: z.string().regex(/^\d{4}-W\d{2}$/).optional(),
    cycle: z.coerce.number().int().min(1).optional(),
    monitorId: shortIdSchema.optional(), // 复用仓库既有 12 位短 ID 校验器
    listKey: z.enum([
      'sleeping_students',
      'unclaimed_trials',
      'classes_ending_cycle',
      'classes_pool_empty',
      'classes_sub_pause_threshold',
    ]).optional(),
    listOffset: z.coerce.number().int().min(0).default(0),
    listLimit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .superRefine((value, ctx) => {
    // period 与 date / week / cycle 必须一一对应；monitorId 仅管理员可传
  });
```

#### 4.5.3 响应 DTO 与权限裁剪

```json
{
  "period": {
    "type": "weekly",
    "key": "2026-W51",
    "label": "2026-W51（12-14 ~ 12-20）",
    "start": "2026-12-14",
    "end": "2026-12-20",
    "isCurrent": false,
    "status": "PUBLISHED",
    "dictVersion": 1,
    "asOf": {
      "occurrence": "2026-12-21T04:03:00+08:00",
      "settlement": "2026-12-21T04:03:00+08:00",
      "snapshot": "2026-12-21T04:00:30+08:00"
    }
  },
  "scope": { "role": "MONITOR", "holderAccountId": "a1b2c3d4e5f6" },
  "sections": {
    "lesson": { "metrics": {}, "ratios": {}, "previous": {} },
    "student": { "metrics": {}, "ratios": {}, "previous": {} },
    "teacher": { "metrics": {}, "ratios": {}, "previous": {}, "teachers": [] },
    "class": { "metrics": {}, "ratios": {}, "classes": [] },
    "finance": { "metrics": {}, "state": "READY" }
  },
  "lists": {
    "sleeping_students": { "total": 37, "items": [], "hasMore": true }
  },
  "notes": ["报表为参考汇总，与业务单据不一致时以单据为准"]
}
```

裁剪在 Service 的 DTO 组装层完成，前端拿不到被裁掉的字段：

| 角色 | 范围解析 | 服务端裁剪 |
|---|---|---|
| 永久主管理员 | `PLATFORM`；传 `monitorId` 时按该班长口径 | 无 |
| 普通管理员 | 同上 | 移除 `salary_cost_points`、覆盖率、参考毛利 |
| 班长 | `HOLDER` = 本人账号；老师 = 本人负责；学员 = 所辖；小班 = 本人主理 | 移除班长运营对比 |
| 老师 | `TEACHER_CURRENT` / `TEACHER_ORIGINAL` = 本人档案 | 移除全部积分、学员名单、学员侧姓名、财务与小班资产 |
| 家长 | 无路由 | 不适用 |

`monitorId` 只允许管理员传；其他角色传入返回 `403`。范围 id 一律来自 JWT 解析出的账号，不接受前端传入的账号或角色。

#### 4.5.4 ErrorCode

| ErrorCode | HTTP | 场景 |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Zod 校验失败 |
| `REPORT_PERIOD_OUT_OF_RANGE` | 400 | 未来周期或超出 12 个月回溯上限 |
| `REPORT_SCOPE_FORBIDDEN` | 403 | 非管理员传 `monitorId`，或范围解析越权 |
| `REPORT_PERIOD_NOT_FOUND` | 404 | 周期不存在 |
| `REPORT_NOT_READY` | 503 | 报表表未就绪（迁移未执行） |

周期已登记但未发布时返回 `200`，`period.status` 为 `PENDING` 或 `FAILED`，`sections` 为空，前端据此显示「生成中」或错误态。

### 4.6 数据库 Schema 与迁移脚本

迁移文件：`db-schema/migration_v020_operations_reports.sql`。业务表索引用 `CREATE INDEX CONCURRENTLY`，必须放在事务块之外；报表表在单个事务内创建。

```sql
-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
-- Migration v020: Operations Reports read model (derived, report-owned)

-- 1. 业务表索引（报表只读聚合用；CONCURRENTLY 不可在事务块内执行）
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_timeslots_report_date_status
  ON dream.timeslots (lesson_date, status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_timeslots_report_asset_pool
  ON dream.timeslots (status, slot_kind)
  INCLUDE (holder_account_id, student_profile_id, class_id, total_points)
  WHERE status IN ('UNSCHEDULED', 'SCHEDULED');

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attendance_anomalies_timeslot
  ON dream.attendance_anomalies (timeslot_id, status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_entity_state_logs_order_paid_created
  ON dream.entity_state_logs (created_at, id)
  WHERE entity_type = 'COURSE_ORDER' AND to_status = 'PAID';

BEGIN;

-- 2. 周期发布闸门
CREATE TABLE IF NOT EXISTS dream.report_periods (
  id VARCHAR(12) PRIMARY KEY,
  period_type VARCHAR(10) NOT NULL CHECK (period_type IN ('DAY', 'WEEK', 'CYCLE', 'SNAPSHOT')),
  period_key VARCHAR(16) NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PUBLISHED', 'FAILED')),
  published_run_id VARCHAR(12) NULL,
  published_run_started_at TIMESTAMPTZ NULL,
  dict_version SMALLINT NOT NULL DEFAULT 1,
  as_of_occurrence_at TIMESTAMPTZ NULL,
  as_of_settlement_at TIMESTAMPTZ NULL,
  as_of_snapshot_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_report_periods_key UNIQUE (period_type, period_key),
  CONSTRAINT chk_report_periods_bounds CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS idx_report_periods_type_start
  ON dream.report_periods (period_type, period_start DESC);

-- 3. 指标事实（唯一键同时作为读路径的周期前缀索引）
CREATE TABLE IF NOT EXISTS dream.report_metric_facts (
  id VARCHAR(12) PRIMARY KEY,
  period_type VARCHAR(10) NOT NULL,
  period_key VARCHAR(16) NOT NULL,
  run_id VARCHAR(12) NOT NULL,
  domain VARCHAR(12) NOT NULL CHECK (domain IN ('LESSON', 'STUDENT', 'TEACHER', 'CLASS', 'FINANCE')),
  scope_type VARCHAR(16) NOT NULL CHECK (scope_type IN ('PLATFORM', 'HOLDER', 'TEACHER_CURRENT', 'TEACHER_ORIGINAL', 'CLASS')),
  scope_id VARCHAR(12) NOT NULL DEFAULT '',
  metric_key VARCHAR(48) NOT NULL,
  value_num BIGINT NULL,
  value_json JSONB NULL,
  as_of_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_report_metric_facts_key UNIQUE (period_type, period_key, run_id, domain, scope_type, scope_id, metric_key),
  CONSTRAINT chk_report_metric_facts_value CHECK (value_num IS NOT NULL OR value_json IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_report_metric_facts_run
  ON dream.report_metric_facts (run_id);

-- 4. 跑批断点台账
CREATE TABLE IF NOT EXISTS dream.report_job_steps (
  id VARCHAR(12) PRIMARY KEY,
  job_key VARCHAR(48) NOT NULL,
  logical_date DATE NOT NULL,
  run_id VARCHAR(12) NOT NULL,
  run_started_at TIMESTAMPTZ NOT NULL,
  step_key VARCHAR(96) NOT NULL,
  step_order INTEGER NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'DEFERRED', 'SKIPPED')),
  attempt SMALLINT NOT NULL DEFAULT 0,
  lease_until TIMESTAMPTZ NULL,
  started_at TIMESTAMPTZ NULL,
  finished_at TIMESTAMPTZ NULL,
  rows_written INTEGER NULL,
  error_code VARCHAR(64) NULL,
  error_message VARCHAR(300) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_report_job_steps_run_step UNIQUE (run_id, step_key),
  CONSTRAINT uq_report_job_steps_job_step UNIQUE (job_key, logical_date, step_key)
);

CREATE INDEX IF NOT EXISTS idx_report_job_steps_job_date
  ON dream.report_job_steps (job_key, logical_date, step_order);

COMMIT;
```

**迁移注意**：

- `CONCURRENTLY` 失败会留下 `INVALID` 索引，必须先 `DROP INDEX CONCURRENTLY` 再重建；落库后用 `pg_index.indisvalid` 校验。
- 4 个业务表索引中 2 个落在 `timeslots`（热表），已移除死索引 `idx_entity_state_logs_timeslot_created`（红队决议 T2）；上线后按 `pg_stat_user_indexes.idx_scan` 观察，长期为 `0` 的索引在后续版本移除。
- 落库校验：`\dt dream.report_*` 应有 3 张表；`report_metric_facts` 的唯一索引列顺序与读路径前缀一致；同步在 `dream.system_configs` 以 `ON CONFLICT DO NOTHING` 初始化 `report_capacity_enabled_from`（默认迁移执行当日 UTC+8，红队决议 T5）。
- 回滚：先停 cron 条目，再 `DROP TABLE dream.report_job_steps, dream.report_metric_facts, dream.report_periods`，最后 `DROP INDEX CONCURRENTLY` 4 个业务表索引；不涉及任何业务数据。

### 4.7 前端页面与交互 (`dream-frontend`)

| 页面 | 路由 | 角色 | 入口 |
|---|---|---|---|
| 运营报表（管理员） | `/admin/reports` | 管理员 | Tab 3【教务中心】金刚位上方常驻入口条右侧 `运营报表 >` |
| 运营报表（班长） | `/monitor/reports` | 班长 | Tab 3【教务中心】金刚位上方常驻入口条右侧 `运营报表 >` |
| 我的数据（老师） | `/teacher/reports` | 老师 | Tab 4【我的】（`ProfileView`）菜单入口 |

- 三个视图按 `DESIGN.md` §8 的工作台隔离落位，共享一个报表展示组件，差异只在范围与裁剪。
- 交互以 `prototype/operations_reports.html` 为准：周期分段胶囊、上一期 / 下一期、底部抽屉周期选择器、「本期至今」开关、「数据截至」常驻行、四域卡片、名单「查看更多」、穿透链接。
- **入口落位补充（2026-12-21 拍板）**：原型仅覆盖报表页本身；真实入口为管理员/班长在 `OpsTodosView.vue` 金刚位网格上方新增轻量化常驻入口条（标题「教务中心」+ 右侧 `运营报表 >`），老师在 `ProfileView.vue` 菜单中新增 `我的数据` 入口（不改动 `/teacher/students` 顶栏）。
- 状态：加载态、生成中（`PENDING`）、错误态（`FAILED` 或接口错误）、空态（周期内无数据）。
- 穿透链接按 PRD §9.5 的映射跳到既有业务页面，报表页不复制明细列表。
- 周期选择不使用原生 `<select>`；弹层复用 `components/ui/` 的 `DreamBottomSheet`。
- 双语：管理员 / 班长默认中文，老师默认英文；错误码按 `errors.<CODE>` 翻译。
- 收尾必须通过 `npm run audit:ui --workspace=@topeetop/dream-frontend`。

### 4.8 容量、性能与慢查询防线

**容量估算**（按 20 老师 / 10 班长 / 10 小班 / 200 学员量级）：

| 项 | 估算 |
|---|---|
| 每周期事实行数 | 约 800（平台 ~70、班长 ~200、实际授课老师 ~300、原任老师 ~160、小班 ~80） |
| 12 个月周期数 | 日报 365 + 周报 52 + 轮报 13 + 快照 365 |
| 12 个月总行数 | 约 40 万行 |
| 存储（含索引） | 约 100MB，日报占大头 |

**读路径**：取 `published_run_id` → 按 `(period_type, period_key, run_id, …)` 前缀取事实（≤ 千行）→ 名单显示名走展示缓存 → 组装 DTO。无业务表 JOIN，无请求期聚合；服务端预计 20–60ms，响应 30–100KB，远低于 PRD 的 3 秒渲染时限。

**写路径**：固定窗口缩为 7 天后典型每晚 10–15 个周期、约 1.5–2 万行写入与同等量删除，预计 1 分钟内完成，远低于 30 分钟上限。

**防线**：

- 每条聚合 SQL 只扫一天或一个周期，区间长度 ≤ 28 天；不跨周期全表聚合，不 `SELECT *`，不开长事务。
- 作业事务设 `statement_timeout` 与 `lock_timeout`。
- 名单逐条查最近排课日志等点查走现有 `(entity_type, entity_id, created_at)` 索引，名单规模有界。
- 开放格优先复用 `AvailabilityBoardService`；若成本过高再在只读取数 Mapper 里做 count-only 聚合，规则须与 M3A 逐条对齐并有对照测试。
- 上线前在 1G 内存等效配置（`shared_buffers` 256MB）上用 12 个月合成数据跑 `EXPLAIN (ANALYZE, BUFFERS)`，任何出现 `Seq Scan` 扫大表的语句必须改写或补索引后才能合入。

**扩容阈值**：

| 触发条件 | 处置 |
|---|---|
| 单条名单 > 数千 id | 拆 `report_entity_list_items` 明细表 |
| 老师 > 百人 | 日报只保留平台与班长口径，按老师明细只在周报 / 轮报保留 |
| 报表表 > 200MB | 缩短日报保留期，或按 §3.3 引入脏数据检测降低写入量 |

**运行参数**（`dream-worker` 环境变量，启动时经 Zod 校验）：重算窗口天数（**7**）、结算窗口天数（84）、软预算毫秒（`1200000`）、续跑上限（6）、保留月数（12）。产能利用率启用日存 `dream.system_configs` 的 `report_capacity_enabled_from`（`migration_v020` 初始化 seed，写入后锁定不可改）。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响等级 | 发生概率 | 缓解措施与兜底机制 |
|---|:---:|:---:|---|
| 口径已定案但实现细节核对不足，导致计算器返工 | 中 | 中 | 实施前逐条核对 §4.3.4 的实现要求；核对未通过的指标先不落库，页面显示「—」 |
| 权限裁剪遗漏，老师端透出积分或学员名 | 高 | 低 | 裁剪在 DTO 组装层完成；单测按角色枚举断言响应体不含被裁字段；老师端 E2E 扫描页面文本 |
| 班长范围解析越权 | 高 | 低 | 范围 id 一律来自 JWT 解析出的账号；`monitorId` 仅管理员可传；越权返回 `403` |
| 多实例并发写同一周期 | 高 | 低 | run 租约 CAS + step 幂等写入 + 发布单调条件 |
| `02:00` 结课延迟导致报表等待 | 中 | 低 | 前置守卫 + 延迟续跑（上限 6 次）+ 页面「生成中」态 + 告警 |
| 热表新增索引带来写放大 | 中 | 中 | 只加必要索引；上线后看 `idx_scan`，长期为 `0` 的索引移除 |
| 迟到事件超出重算窗口，报表与单据不一致 | 中 | 低 | 页面常驻「以单据为准」；固定窗口与结算窗口参数可调 |
| 报表表体积增长挤压 1G 内存 | 中 | 中 | 12 个月保留期清理 + 体积监控 + §4.8 扩容阈值 |
| `04:00` 统一任务快照步骤失败导致时点指标空白 | 中 | 低 | 与汇总共享 `report_job_steps` 重试与告警 |
| 续跑链过长（连续多晚失败） | 中 | 低 | 续跑上限 6 次后 `EXHAUSTED` 告警；提供手动回填入口 |
| 回填与日常任务争抢资源 | 中 | 低 | 回填按月分片、只在夜间执行、复用软预算与断点机制 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

| 阶段 | 内容 | 产出 | 估算 |
|---|---|---|---|
| Phase 0 | 口径定案已同步 PRD（2026-12-19）；实施前逐条核对 §4.3.4 的实现要求 | 核对记录 | 0.5 天 |
| Phase 1 | `migration_v020`：3 张报表表 + 4 个索引 + `report_capacity_enabled_from` seed；落库校验 | 迁移脚本 | 0.5 天 |
| Phase 2 | 4 个 Mapper + 指标目录 + 周期解析；`ReportSourceMapper` 零写护栏单测 | `dream-core` 数据层 | 2 天 |
| Phase 3 | 指标计算器、时点快照服务、汇总服务、断点编排器 | `dream-core` 服务层 | 4 天 |
| Phase 4 | 2 个 worker 任务 + 续跑任务键 + `cron-jobs.json` 2 条 | `dream-worker` | 1.5 天 |
| Phase 5 | 2 个只读端点、Zod、权限裁剪 | `dream-backend` | 1.5 天 |
| Phase 6 | 3 个前端视图与共享展示组件 | `dream-frontend` | 3 天 |
| Phase 7 | 监控、告警、12 个月合成数据压测；历史回填（12 个月上限已确认，按月分片执行） | 运维与回填 | 2 天 |

**测试策略**：

| 测试类型 | 范围 | 重点 |
|---|---|---|
| Mapper 单测（`mockDb` 注入） | 4 个 Mapper | 动态 `WHERE` 拼装、`UNNEST` 批量绑定、日期区间参数、行映射；`ReportSourceMapper` 源码零写护栏 |
| 计算器单测 | 各域指标 | 边界：分母为 `0`、无课次、跨周归属、代课与被代课、异常回退、销假撤销 |
| 编排器单测 | 断点续跑 | 每个 step 后模拟中断再续跑；重复投递只执行一次；step 失败重跑结果一致；发布单调条件 |
| 集成测试（真实 PostgreSQL） | 迁移与 SQL | `migration_v020` 可重复执行；索引有效；`EXPLAIN` 无大表全表扫描 |
| API 测试 | 2 个端点 | Zod 校验、角色裁剪、IDOR、周期状态 |
| 压测 | 12 个月合成数据 | 1G 内存等效配置下夜间任务耗时 < 20 分钟；读接口 p95 < 200ms |
| E2E | 三个页面 | 周期切换、本期至今、名单分页、穿透、生成中与错误态 |

**必须覆盖的断点场景**：每个 step 后中断续跑、租约冲突、发布前崩溃、前置守卫延迟、续跑链超限。

---

## 7. 生产就绪性 (Production Readiness · 安全 / 监控 / 回滚)

### 7.1 安全与权限合规自检（9 项强制基线）

1. **认证**：`/api/dream/v1/{workspace}/reports/*` 强制校验 JWT；`dream-worker` 报表端点验签 `x-task-relay-token`。
2. **授权与 IDOR 物理隔离**：范围 id 一律取自 JWT 验签载荷；`monitorId` 仅管理员可传；老师端只解析本人档案；家长工作台不挂载路由。
3. **高危操作二次验活**：报表全链路只读，无高危写操作，不适用。
4. **并发与防重放**：读接口无锁；写路径仅在 worker，租约 + 幂等写入 + 发布单调条件。
5. **敏感信息脱敏**：报表表只存 id，不落学员姓名；页面与响应只出规范英文名；老师端零积分、零单价、零学员名。
6. **敏感文件鉴权**：不涉及文件。
7. **账号反查接口**：不涉及。
8. **DB 迁移版本**：`migration_v020_operations_reports.sql`，落库校验 3 张表、4 个索引与 `report_capacity_enabled_from` 初始行。
9. **前端弹窗与选人契约**：报表无表单录入；周期选择用 `DreamBottomSheet`，不使用原生 `<select>`。

### 7.2 可观测性

| 指标 | 阈值 | 告警级别 |
|---|---|---|
| `04:00` 汇总任务耗时 | > 20 分钟 | P2 |
| `05:00` 前未完成发布 | 任一周期未发布 | P1 |
| step 失败数 | > 0 | P2 |
| 续跑次数 | > 3 次 | P2 |
| `statement_timeout` 次数 | > 0 | P2 |
| `04:00` 当日快照缺失 | 当日无快照 | P2 |
| 报表表体积 | > 200MB | P3 |
| 读接口 p95 | > 500ms | P3 |

**结构化日志字段**：`job_key`、`logical_date`、`run_id`、`step_key`、`period`、`rows_written`、`duration_ms`、`error_code`、`trace_id`。日志不输出单价、试算积分与学员姓名。

### 7.3 回滚预案

| 触发 | 动作 |
|---|---|
| 报表数字异常但业务无损 | 停用 `cron-jobs.json` 中 2 条报表任务；页面保持上一版或显示「生成中」 |
| 接口或页面异常 | 前端隐藏报表入口（路由级开关）；后端端点保留只读 |
| 需要彻底回滚 | 停任务 → `DROP TABLE` 3 张报表表 → `DROP INDEX CONCURRENTLY` 4 个业务表索引 |
| 口径变更 | 递增 `dict_version`，按 §4.4.2 的回填机制重算受影响周期 |

报表表是派生数据，回滚不触碰任何业务数据；重建只需重跑任务或回填。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

- [x] **SQL 隔离与 BaseMapper DI**：全部 SQL 在 `dream-core/src/db/Report*.ts`，继承 `BaseMapper` 并支持注入 `DatabaseService`；Service / Controller 零 SQL。
- [x] **只读分析 Mapper 例外**：`ReportSourceMapper` 不拥有表、零写操作、仅 `modules/reports/` 可引用；`CODING_STANDARDS.md` §2.1 已补例外条款。
- [x] **单 Schema 与 12 位短 ID**：DDL 显式 `dream.` 前缀，主键 `VARCHAR(12)` + `generateShortUuid()`。
- [x] **零自建连接池与统一事务**：通过 `DatabaseService.executeTx` 编排 step 事务。
- [x] **`dream-core` 语言中立**：`ApiError` 英文诊断 + 大写 `ErrorCode`，前端 `vue-i18n` 映射。
- [x] **异步批处理边界**：2 个周期任务走 `dream-worker` + `cron-scheduler`，5 位 Cron + `Asia/Shanghai`，`async_callback` + 30 分钟内 `completeTask`；续跑走 `createTask`；无 `node-cron` / 定时器。
- [x] **技术选型未替换**：无新增三方库；缓存、认证、文件、遥测均沿用基线。
- [x] **100% Tailwind CSS**：前端无手写 CSS；弹层复用 `components/ui/`。
- [x] **安全 9 项**：见 §7.1。
- [x] **风险、监控、回滚**：见 §5、§7.2、§7.3。
- [ ] **实施后验证**：`npm test` / `npm run build --workspace=...`、`npm run audit:ui --workspace=@topeetop/dream-frontend`、`npm run docs:check` 全部通过。

---

## 9. 待确认问题与假设 (Open Questions & Assumptions)

### 已确认前提

1. **夜间时点**：统一 `04:00`（离职/结课/归档/结算完成后、营业期前）执行当日快照 + 汇总发布，任务数 12 → 13（红队决议 T1）。
2. **购课确认收款时刻**：从 `entity_state_logs` 的 `COURSE_ORDER → PAID` 最早 `created_at` 派生，不动 M2A 表。
3. **Mapper 划分**：凌晨跑数 SQL 全部进只读 `ReportSourceMapper`，业务 Mapper 不为报表新增方法。
4. **读模型**：3 张报表自有派生表，版本化发布。

### 2026-12-19 已定案

| # | 事项 | 定案 |
|---|---|---|
| 1 | 周转类时间归属 | 按 `transfer_orders.week_start_date` |
| 2 | 试课判定 | 统一为「学员处于待认领试课」，按结课时点 / 确认收款时点固化 |
| 3 | 临期变动事件源 | 以 `operation_records` 动作类型为唯一事件源 |
| 4 | 小班上课学员 | 按 `class_students` 绑定时段还原 |
| 5 | 所辖学员解析 | 按报表计算时刻解析 |
| 6 | 课酬覆盖率 | 按 `teacher_salary_items` 明细条数 |
| 7 | 小班代课 / 暂停达标 | 代课按代课工单、暂停按小班暂停的经办记录 |
| 8 | 结算重算上限 | 84 天，可调 |
| 9 | 历史回溯与回填 | 12 个月；回填按月分片执行 |
| 10 | 产能利用率 | 自启用日起累计 |
| 11 | 试课转化率 | 不固定观察窗口 |

以上已同步 PRD（§4.5.1、§4.5.2、§4.5.5、§4.6.2、§4.7、§6.1、§12）。实现要求见 §4.3.4。

### 待产品确认（不阻塞实施）

| # | 问题 | 现状 |
|---|---|---|
| 1 | 课酬单模块 §4.1 / §4.3 正文与 `AC-5B-07a` / `AC-5B-07b` 不一致（PRD `RPT-Q3`） | **已修正（2026-12-21）**：已统一以 AC 为准 |
| 2 | 报表入口在 Tab 3 / Tab 4 的具体位置（PRD `RPT-Q5`） | **已确认（2026-12-21）**：管理员/班长在 Tab 3 金刚位上方常驻入口条；老师在 Tab 4【我的】 |

### 假设

- 全部夜间业务批处理（`00:05` 离职、`02:00` 结课、`02:30` 试课归档、周一 `03:30` 结算、`03:45` 清理）在 `04:00` 前完成且营业期 `06:00` 开始，因此 `04:00` 快照代表当日营业期前干净盘面。
- 老师常规模板与时段覆盖记录在快照时刻可读；产能利用率自启用日起累计，启用日之前显示「—」。
- 学员与老师规模在 §4.8 估算量级内；超过扩容阈值时按表内处置。

