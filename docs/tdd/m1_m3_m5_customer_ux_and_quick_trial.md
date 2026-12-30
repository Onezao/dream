/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 客户体验升级与三合一快捷试课综合技术方案 (Customer UX Polish, Operation Readability & Atomic 3-in-1 Quick Trial)

| 元数据项 | 内容 |
| :--- | :--- |
| **模块代号** | `M1/M3/M5-UX-20261230`（跨模块增量技术设计） |
| **文档状态** | 已封板 (Approved · 已通过 `strategy-red-team` 架构复核并收口) |
| **创建与更新日期** | 2026-12-30（初稿完成；同日完成独立 `strategy-red-team` 审查并收口 T-R1/T-R2 及 Top 5 承重墙漏洞） |
| **对应封板 PRD** | [m1a_student_profile.md](../prd/m1a_student_profile.md) · [m1b_teacher_profile.md](../prd/m1b_teacher_profile.md) · [m1c_classes.md](../prd/m1c_classes.md) · [m1e_courseware.md](../prd/m1e_courseware.md) · [m2a_course_orders.md](../prd/m2a_course_orders.md) · [m3a_calendar_grid.md](../prd/m3a_calendar_grid.md) · [m3b_attendance_substitution.md](../prd/m3b_attendance_substitution.md) · [m3d_course_scheduling.md](../prd/m3d_course_scheduling.md) · [m5b_weekly_settlement.md](../prd/m5b_weekly_settlement.md) |
| **关联基线规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) · [BUSINESS_RULES.md](../BUSINESS_RULES.md) · [DESIGN.md](../../DESIGN.md) · [GLOSSARY.md](../GLOSSARY.md) |
| **关联存量 TDD** | [infra_entity_display_cache.md](./infra_entity_display_cache.md) · [m1a_trial_student_parity.md](./m1a_trial_student_parity.md) · [m2a_m3d_pre_schedule_hold.md](./m2a_m3d_pre_schedule_hold.md) · [m3a_calendar_payload_compaction.md](./m3a_calendar_payload_compaction.md) · [m3a_m3d_calendar_and_scheduling.md](./m3a_m3d_calendar_and_scheduling.md) · [m3b_attendance_and_substitution.md](./m3b_attendance_and_substitution.md) · [m0b_trial_order_limit_config.md](./m0b_trial_order_limit_config.md) |

---

## 1. 背景与上下文 (Context)

本技术方案面向 2026-12-30 客户反馈的 **10 项全栈产品优化与体验升级**，涵盖主数据治理（M1A 学员年龄保密、M1B 每周可约时段独立页、M1C 移出二次确认、M1E 课件简介 3000 字）、教务调度与经办审计（M3A/M3D 三合一原子快捷试课、全站课表 5 字/小班 ≥10 字显示与弹窗全名、M3B 经办记录可读性重构与抽屉按钮精简）、周课酬安全防误触（M5B 放行与 0 节归档确认弹窗）及家长帮助文档校准。

上述 10 项需求的全部 PRD 修订与 `strategy-red-team` 压力审查均已收口落盘，且第 8 项（家长首页与自家课表帮助 Markdown）已完成静态文档交付。本 TDD 负责将剩余 9 项工程改造沉淀为**可执行、零二义性、符合 C-S-M 与 L5 Workflow 分层红线**的全栈技术契约，作为下游 `subagent-driven-development` 拆单实施与独立复核的唯一技术蓝本。

---

## 2. 问题定义与目标 (Problem Statement & Goals)

### 2.1 当前核心技术痛点

| 编号 | 对应需求 | 现状技术根因 | 业务影响 |
| :--- | :--- | :--- | :--- |
| **P1** | 需求 9（三合一快捷试课） | `TrialStudentService.createTrialProfile` 独占独立事务且无 `WithClient` 组合口；`TodayDispatchFreeSheet` 无建试课档、无收款勾选、无既有待排课次优先扣减且前端阻断跨组无提示；`Step2TempDurationSheet` 在 0 余额时禁用全部时长；无家长账号试课 `HOLD` 在 `RenewalReminderService` 中被直接短路跳过，T-4h 零催办 | 两段 HTTP 调用失败残留孤儿试课档；今日调度易误开不可逆已付款新单；试课 `HOLD` 静默逾期作废 |
| **P2** | 需求 2（经办记录可读性） | `dream-core` 17 处写入点仅落盘含 12 位内部 ID 的英文拼接串；`AttendanceController` 违背 C-S-M 红线直调 Mapper 且剥离了 `contextJson` 导致 `isPostStart` 恒为 `false`；`ASSIGN_SUB` 漏存 `subTeacherId`、`orig_owner_name` 全库零写入；4 类动作未归类；前端 i18n 5 处键名错配、12 处缺失 | 列表裸露 `Timeslot xxx` / `STUDENT_ABSENT` / `原负责: —`；切换分类漏单；开课后徽标失效 |
| **P3** | 需求 4（课表显示与弹窗全名） | `CalendarGridCellDto` 仅下发 `studentEnglishName`（裸英文名）与 `classShortName`（无 `studentNickname` 与 `className`）；`CalendarView` 弹窗未展示完整姓名；`TodayDispatchGrid` 3 类课格漏显学员名且小班双格单行拼接老师名、`TodayDispatchCellSheet` 弹窗仍截断老师名 | 周课表与今日调度口径割裂；手机端常见名与小班名被过度截断；弹窗无法核对完整身份 |
| **P4** | 需求 5（学员年龄选填默认 `0`） | DB `chk_student_age` 硬锁 `1..99`；`CANONICAL_NICKNAME_REGEX` 允许前导零 `\d{1,2}` 但 `parseCanonicalNickname` 拒绝 `< 1`；全前端 7 处渲染直接拼 `{age} 岁` | 成年学员被迫填假年龄；若简单放开 `< 1` 会产生 `0 岁` 展示及 `AliceZ05` 绕过唯一约束漏洞 |
| **P5** | 需求 7（每周可约时段独立页） | 班长/管理员编辑模板内嵌在 2,990 行 `TeacherDirectoryView` 列表顶部；绿格内渲染长文案 `可约时段`/`Available` 撑爆 390px 屏幕；无初始快照、无重置与未保存返回保护 | 移动端体验割裂且需横向拖拽；误点后难以还原或手滑返回丢失草稿 |
| **P6** | 需求 1/3/6/10 | 6 类一键状态变更缺失 `DreamModal` 二次确认；课件 `introZh`/`introEn` Zod 上限卡在 `2000`；`Teacher Batch Leave (1-12 slots)` 撑爆 2 列按钮格；认领试课第 5 条文案露出「对家长隐藏」 | 存在误移成员/误撤排/误放行发薪风险；移动端按钮溢出；家长端文案体验不佳 |

### 2.2 本期架构目标

1. **单事务原子三合一**：建立 L5 Workflow `QuickTrialBookingWorkflow`，在单一 `db.executeTx` 事务内原子闭环「建试课档案 + 建购课单/预排单 + 约课落位」，消除两步调用脏数据，并补齐无家长试课 `HOLD` 的 T-4h 资金持有人班长站内催办。
2. **审计级经办记录可读性**：将经办查询下沉至 `dream-core` `OperationRecordQueryService`，复用现有无定时器 `EntityDisplayCacheService` 补齐展示名，同时在**写入端**固化 `subTeacherId`、`origOwnerName` 与 `isPostStart` 不可变快照，严防读时反查最新表态篡改历史审计事实。
3. **零破坏跨包 DTO 扩展**：在保持 `CalendarPayloadCompactor` `compactVersion: 1` 向后兼容的前提下，扩展 `studentNickname` 与 `className`，统一全站课表 5 字 / 小班 ≥10 字换行及弹窗完整名规范。
4. **最小入侵式数据迁移与前端解耦**：仅 1 份轻量 DDL 迁移脚本（`migration_v025`），将 `TeacherWeeklyAvailabilityView` 从巨型名录页解耦为独立路由二级页，并按 [DESIGN.md §8.2](../../DESIGN.md#82-页面容器与承载形式决策矩阵弹窗-modal-与独立详情页-dedicated-page-权能边界) 全站补齐 6 类 `DreamModal` 确认守卫。

---

## 3. 范围定义 (Scope)

### 3.1 ✅ 本期包含 (In Scope)

1. **DB 迁移 (`db-schema`)**：`migration_v025_student_age_optional_secret.sql` 放宽 `dream.student_profiles.age` 约束至 `0..99` 且默认 `0`，同步更新 `schema.sql`。
2. **核心领域与工作流 (`dream-core`)**：
   - `EntityDisplayCacheService` 扩展 `ClassDisplayProjection.shortName`；
   - 新增 `OperationRecordQueryService`（服务端批量补全名称、暴露 `isPostStart` / 导航字段 / 补齐 4 大分类 20 个动作码映射）；写端固化不可变事发快照（`ONE_ON_ONE_LEAVE` / `UNSCHEDULE_*` / `SAME_TEACHER_MOVE` / `CHANGE_STUDENT` / `ASSIGN_SUB`）并扩展 `TeacherOwnershipInfo` / `ClassOwnershipInfo.monitorDisplayName`（经 `AttendanceOwnershipAdapter` 一处注入 `EntityDisplayCacheService` 覆盖全部 5 服务 + `SlotOverrideService` 写入 `orig_owner_name`）；
   - `TeacherService.getWeeklyTemplateRecord` 增量返回可选元数据 `{ teacherDisplayName, teacherStatus, resignationDate }` 以支撑独立二级页刷新与离职只读守卫；
   - `student.types.ts` / `StudentProfileService` / `TrialStudentService`：年龄 `0..99` 可选默认 `0`，收紧正则 `(0|[1-9]\d?)` 禁前导零，抽出 `createTrialProfileWithClient(client, ...)`；
   - `courseware.types.ts`：`introZh` / `introEn` 上限放宽至 `3000`；
   - `CalendarGridCellDto` / `CompactCalendarGridCellDto` / `CalendarGridService`：补齐 `studentNickname` 与 `className`；
   - 新增 L5 Workflow `QuickTrialBookingWorkflow` + `SchedulingEngineService` 抽出 `quickBookWithTempOrderWithClient` / `submitPreScheduleBatchWithClient`（支持纯 `HOLD` 幂等落盘、`EXISTING + PAID` 部分余额混合扣减与管理员默认归属规则）；
   - `RenewalReminderService` & `AutoRenewalNotificationAdapter`：补齐无家长账号试课 `HOLD` 的 T-4h（`minCreateLeadHours = 1h`）/ 固定位截点前 `12h` 催办，新增专用班长/管理员模板 `M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER` 并动态分流 `businessView: 'ADMIN' | 'MONITOR'`。
3. **后端路由与控制器 (`dream-backend`)**：
   - 新增 `POST /api/dream/v1/scheduling/quick-trial-book`；
   - `AttendanceController.listOperationRecords` 改为委托 `OperationRecordQueryService`（移除 Controller 直调 Mapper）；
   - `app.ts` / `scheduling.composition.ts` 装配 `QuickTrialBookingWorkflow` 与 `OperationRecordQueryService`。
4. **前端界面与交互 (`dream-frontend`)**：
   - 补齐 6 类 `DreamModal` 二次确认（小班移出、未开课撤排、课酬单放行/列表 0 节归档、清除班长微信二维码、30 秒浮条撤销）；
   - 升级 `OperationRecordsView.vue` 双语字典与 24 种卡片呈现、3 级警示边框、单格时段跳课表；
   - `CoursewareLibraryView.vue` 简介 3000 字计数与校验；
   - 全站课表统一 5 字截断、右上角角标、小班双格 56px 锁高 `≥10` 字换行与弹窗完整名；
   - 全站 7 处年龄展示位适配 `0 → 保密 / Private`、新建/编辑表单支持选填年龄；
   - 精简 `m3b.drawer.teacherBatchLeave` 及同排过长英文按钮；
   - 抽离独立页 `TeacherWeeklyAvailabilityView.vue`（老师/班长/管理员 3 路由、绿格白对勾 `✓`、`[ 重置 ]` 未保存、`< 返回` 放弃确认）；
   - 新建共用 `QuickTrialBookSheet.vue` 统一接入老师课表、Step2 临时课与今日调度（今日调度跨组只读明确提示），并在 `AvailabilityContextSheet.vue` 补齐 Step2 固定位 `+ 新建试课学员`；
   - 更新家长端「认领试课」第 5 条中英文文案。
5. **帮助文档（已完成）**：`workspace-home/parent.md` 与 `calendar/parent.md` 已修订并校验通过。

### 3.2 ❌ 本期不包含 (Out of Scope)

- 不新增「批量排课 (`SCHEDULE_BATCH`)」与「课次划转」写入 `dream.operation_records`（严格聚焦现行已落库 20 个动作码 / 24 种卡片形态）；
- 不开放三合一快捷试课（新建试课档模式 A/B 及全部模式 A）的改价或 `+10` 备课费（保留已有正式学员模式 B 既有能力）；
- 不放开今日调度空闲绿格的跨组班长代约；
- 不对历史 `operation_records` 执行回填脚本（缺失 `subTeacherId` / `origOwnerName` 的早期记录走只读安全兜底，绝不以当前表状态冒充历史事实）；
- 不新增英文版家长帮助文档（`en-US/.../parent.md`）；
- 不对高频单格开关（关闭时段/恢复可约/销假）与抽屉内已展开二级原因表单的提交叠二次确认弹窗。

---

## 4. 技术方案设计 (Technical Solution)

### 4.1 总体分层与跨模块依赖拓扑

严格遵守 [CODING_STANDARDS.md §2](../CODING_STANDARDS.md#2-后端分层与-mapper-绝对隔离模型-backend-architecture)：L5 Workflow 编排跨领域单事务，Controller 仅做鉴权与委派，SQL 100% 收敛于 `dream-core/src/db/*Mapper.ts`，服务端名称补全复用 `EntityDisplayCacheService`（无定时器时钟桶缓存）。

```mermaid
flowchart TB
    subgraph FE["dream-frontend (Vue 3 + Pinia + 100% Tailwind)"]
        FE_QT["QuickTrialBookSheet.vue<br/>(老师课表 / Step2 临时课 / 今日调度)"]
        FE_CAL["CalendarView / TodayDispatchGrid<br/>(5字截断 · 小班56px≥10字 · 弹窗全名)"]
        FE_OPS["OperationRecordsView.vue<br/>(双语受控字典 · 24种卡片)"]
        FE_AVL["TeacherWeeklyAvailabilityView.vue<br/>(独立二级页 · ✓图标 · 重置 · 返回守卫)"]
    end

    subgraph BE["dream-backend (Fastify + Zod Fail-Fast)"]
        R_SCH["POST /scheduling/quick-trial-book<br/>GET /calendar/*"]
        R_ATT["GET /attendance/operation-records"]
        C_SCH["SchedulingController"]
        C_ATT["AttendanceController"]
    end

    subgraph CORE["dream-core (Domain Services, L5 Workflow & Mappers)"]
        WF["L5: QuickTrialBookingWorkflow<br/>(单事务 executeTx)"]
        S_TRIAL["TrialStudentService<br/>(createTrialProfileWithClient)"]
        S_ORD["CourseOrderService<br/>(createPaidTempOrder / createPreScheduledOrder)"]
        S_SCH["SchedulingEngineService<br/>(quickBookWithClient / submitPreScheduleWithClient)"]
        S_OPS["OperationRecordQueryService<br/>(分页 · 名称补全 · 导航构造)"]
        S_CACHE["EntityDisplayCacheService<br/>(30s 无定时器时钟桶缓存)"]
        S_REM["RenewalReminderService<br/>(无家长试课 HOLD T-4h 班长催办)"]
        M_DB["*Mapper (显式 dream. 前缀)"]
    end

    FE_QT -->|HTTP JSON| R_SCH --> C_SCH --> WF
    WF --> S_TRIAL & S_ORD & S_SCH
    FE_OPS -->|HTTP JSON| R_ATT --> C_ATT --> S_OPS
    S_OPS --> S_CACHE & M_DB
    S_TRIAL & S_ORD & S_SCH & S_CACHE & S_REM --> M_DB
```

---

### 4.2 数据库迁移设计 (`db-schema`)

本次仅需 **1 份向后兼容 DDL 迁移脚本**，其余 9 项均复用既有表结构（`dream.coursewares.intro_zh/intro_en` 已为 `TEXT`；`dream.operation_records` 已有 `orig_owner_name VARCHAR(64)` 与 `context_json JSONB`）。

- **迁移版本号**：`db-schema/migration_v025_student_age_optional_secret.sql`（同步更新 `db-schema/schema.sql`）。
- **核心 DDL 变更（显式 `dream.` 前缀）**：
  - 删除旧约束 `chk_student_age`（原 `age >= 1 AND age <= 99`）；
  - 新增约束 `chk_student_age CHECK (age >= 0 AND age <= 99)`；
  - 设置列默认值 `ALTER TABLE dream.student_profiles ALTER COLUMN age SET DEFAULT 0;`。
- **索引与锁影响**：该 `ALTER TABLE ... DROP/ADD CONSTRAINT` 在 PostgreSQL 上仅校验元数据与新约束（对已有 `1..99` 存量行 100% 合法，毫秒级完成，无表数据重写，零停机风险）。
- **联调验证 SQL**：查询 `pg_constraint` 确认 `chk_student_age` 定义为 `((age >= 0) AND (age <= 99))`，并验证插入 `age = 0` 成功、插入 `age = -1` / `100` 报错。

---

### 4.3 专题一：三合一原子快捷试课与试课 `HOLD` 催办闭环（需求 9）

#### 4.3.1 核心时序图（单事务原子性 + Post-Commit 通知）

```mermaid
sequenceDiagram
    actor Staff as 班长 / 管理员
    participant UI as QuickTrialBookSheet
    participant API as POST /scheduling/quick-trial-book
    participant WF as QuickTrialBookingWorkflow
    participant TX as PostgreSQL (executeTx)
    participant NTF as NotificationPort (Post-Commit)

    Staff->>UI: 选择已有学员 或 填写新试课档 + 1~4节 + 模式A(已收款)/模式B(HOLD)
    UI->>API: 提交请求 (含 idempotencyKey & entrySource)
    API->>API: requireRole(monitor/admin) + verifyActiveAccount + Zod Fail-Fast
    API->>WF: execute(actor, input)
    WF->>WF: 权限门禁(今日调度禁跨组 / HOLD 禁跨组) + 读取 m0b 试课单次上限
    WF->>TX: BEGIN executeTx
    TX->>TX: 1. 幂等键双查重 (schedule_batch_tasks + course_orders 预排单)
    alt studentMode === 'NEW_TRIAL'
        TX->>TX: 2. TrialStudentService.createTrialProfileWithClient (规范名唯一校验 + 建档 + 日志)
    else studentMode === 'EXISTING'
        TX->>TX: 2. FOR UPDATE 锁学员档案 + 校验 ACTIVE/UNBOUND
    end
    TX->>TX: 3. 锁老师时段覆盖 + 校验连续格空闲/未过期/无撞课
    alt 已有同价位待排课次 K >= count 且 useExistingSameTierCredits=true
        TX->>TX: 4a. 优先全量扣减已有同价位 TS 直接落位 (不新开购课单)
    else paymentMode === 'PAID' (模式 A · 支持 0 < K < count 混合扣减)
        TX->>TX: 4b. 若 0<K<count 且优先复用则先扣 K 节旧 TS，仅对缺口 count-K 节新建已付单(原价禁改价 + 锁 holder) 并落位
    else paymentMode === 'HOLD' (模式 B)
        TX->>TX: 4c. 校验 >=3h & 不跨调价日 + 混合拆分(前K节已有课次 + 缺口建待付款预排单 + 挂 HOLD)
    end
    TX->>TX: 5. 统一写入 schedule_batch_tasks (含纯 HOLD scheduled_count=0 + 幂等元数据快照) & 状态日志
    alt 任一步校验失败或并发冲突
        TX-->>WF: ROLLBACK (新建试课档/订单/占位全部回滚，零孤儿档案)
        WF-->>API: 抛出英文 ApiError (如 NICKNAME_ALREADY_EXISTS / SLOT_CONFLICT_DETECTED)
    else 事务成功
        TX-->>WF: COMMIT
        WF->>NTF: Post-Commit 派发通知 (PAID发师/跨组知会；HOLD零师通知、正式发家长账单)
        WF-->>API: 201 Created (studentProfileId, orderId?, batchId, slotIds, createdTrialProfile)
    end
```

#### 4.3.2 新增 API 与 Zod 契约

- **端点**：`POST /api/dream/v1/scheduling/quick-trial-book`
- **鉴权中间件**：`[requireRole(['monitor', 'admin']), verifyActiveAccount]`
- **入参 Zod 契约 (`QuickTrialBookBodySchema`)**：

| 字段 | 类型与约束 | 业务守卫说明 |
| :--- | :--- | :--- |
| `entrySource` | `'TEACHER_CALENDAR' \| 'STEP2_TEMP' \| 'TODAY_DISPATCH'` | 当为 `'TODAY_DISPATCH'` 时，服务端强制校验 `actor.role === 'ADMIN' \|\| isTeacherResponsibleMonitor`，否则抛 `403 FORBIDDEN_CROSS_GROUP_DISPATCH` |
| `studentMode` | `'EXISTING' \| 'NEW_TRIAL'` | 决定复用已有档案还是同事务新建试课档案 |
| `studentProfileId` | `ShortIdSchema`（`EXISTING` 时必填） | 与 `trialProfile` 互斥 |
| `trialProfile` | `{ englishName (1..24 字母), surnameInitial (1 字母), age? (0..99, default 0), suffix? (0..2 小写), contactInfo (3..64), trialOwnerMonitorId? (ShortIdSchema) }`（`NEW_TRIAL` 时必填） | 由 `StudentProfileService.generateCanonicalNickname` 组装并通过 `(0\|[1-9]\d?)` 正则校验；归属班长规则：`MONITOR` 固定锁本人；`ADMIN` 按「显式 `trialOwnerMonitorId` → 目标老师所属 `teacherCtx.monitorProfileId` → `adminAccount.id`」顺序确定 |
| `teacherId` | `ShortIdSchema` | 目标在职授课老师 |
| `lessonDate` | `YYYY-MM-DD` (UTC+8) | 当天未过期至未来 14 天内 |
| `slotStartAt` | `HH:00 \| HH:30` | 连续 `count` 格不得跨午夜且均未过期 |
| `count` | `int 1..4` | 当目标为待认领试课学员（含 `NEW_TRIAL`）且需新开订单时，动态校验 `newlyOrderedCount <= Math.min(4, trialOrderMaxLessons)`（读取 M0B `SystemConfigService`），超限抛 `400 TRIAL_LESSON_LIMIT_EXCEEDED` |
| `paymentMode` | `'PAID' \| 'HOLD'` | `'HOLD'` 仅限 `ADMIN` 或该老师负责 `MONITOR`（跨组抛 `403 FORBIDDEN_PRE_SCHEDULE_TEACHER`），且拟预占格距开课必须 `>= 3h`（否则抛 `400 PRE_SCHEDULE_LEAD_TIME_TOO_SHORT`） |
| `paymentConfirmed` | `boolean`（`PAID` 且缺口 `newlyOrderedCount > 0` 时必须为 `true`） | Fail-Fast 防呆：需新开单但未传 `true` 时抛 `400 PAYMENT_CONFIRMATION_REQUIRED` |
| `useExistingSameTierCredits` | `boolean`（默认 `true`） | `EXISTING` 时默认优先扣减同价位已有待排 TS（与 `HOLD` 对称）：① `K >= count` 全量扣旧 TS 不开新单；② **`0 < K < count` 且 `paymentMode === 'PAID'` 时执行混合拆分——先扣 `K` 节旧 TS 排入最早时段，仅对缺口 `count - K` 节新建已付款临时单（前端确认框明确展示“扣减已有 K 节 + 新购 count-K 节实收 Y 积分”）**；③ `useExistingSameTierCredits === false` 时全部 `count` 节新购 |
| `proofKeys` | `string[]`（可选，最多 5 个私有 S3 key） | 仅 `PAID` 新开单时附加 |
| `hasExtraPrepFee` / `receivedPoints` / `forceSubmit` / `forceReason` | 可选（严格受控） | **`studentMode === 'NEW_TRIAL'` 或 `paymentMode === 'PAID'` 一律物理禁止传改价或 `+10` 备课费**（传入即抛 `400 QUICK_TRIAL_PRICE_OVERRIDE_FORBIDDEN`）；仅 `studentMode === 'EXISTING'` 且对象为「正式在读」且 `paymentMode === 'HOLD'` 时放行（继承 M2A §4.1c） |
| `confirmDuplicatePreSchedule` | `boolean`（可选，默认 `false`） | `HOLD` 同生同师防重确认标记 |
| `idempotencyKey` | `string (6..64)` | 必传；防止弱网双击产生重复试课档案或重复订单 |

- **响应结构 (`201 Created`)**：
  ```json
  {
    "code": 0,
    "data": {
      "studentProfileId": "stu_xxx12345",
      "studentNickname": "MarkL0",
      "createdTrialProfile": true,
      "paymentMode": "PAID",
      "orderId": "ord_xxx12345",
      "batchId": "bat_xxx12345",
      "slotIds": ["ts_xxx000001"],
      "consumedExistingCount": 0,
      "newlyOrderedCount": 1,
      "priceTierPoints": 18,
      "crossGroup": false,
      "idempotent": false
    }
  }
  ```

#### 4.3.3 幂等与并发锁序防死锁（含纯 `HOLD` 幂等闭环）

为防止与 `SchedulingEngineService` / `CourseOrderService` 并发锁死锁及纯 `HOLD` 弱网重试撞出 `409 NICKNAME_ALREADY_EXISTS`，事务内严格遵守以下幂等与锁序契约：
1. **双源幂等查重 + 纯 `HOLD` 统一落账**：
   - `QuickTrialBookingWorkflow` 在事务首步依次查询 `scheduleBatchTaskMapper.findByIdempotencyKey(client, idempotencyKey)` 与 `orderDeductionPort.findPreScheduledByIdempotencyKey(client, idempotencyKey)`；
   - 无论 `formalCount > 0` 还是纯 `HOLD`（`formalCount === 0`，如 `NEW_TRIAL + HOLD`），`QuickTrialBookingWorkflow` **均写入 1 条 `dream.schedule_batch_tasks` 记录**（纯 `HOLD` 场景 `scheduled_count = 0` 并绑定 `pre_scheduled_order_id`，`batch_mode` 沿用 `'QUICK_BOOK_ORDER'` / `'TEMP_1V1'`，同时在 `slot_snapshots_json` 内嵌入轻量元数据 `{ quickTrialMeta: { createdTrialProfile, paymentMode, consumedExistingCount, newlyOrderedCount, crossGroup, studentNickname } }`），使弱网幂等重试无需新增 DB 列即可 100% 无损重建 `201 { ..., idempotent: true }` 响应（且不触发 `createTrialProfileWithClient` 409 重名错误）；
2. 若 `NEW_TRIAL`：校验 `existsByNicknameCaseInsensitive` 并插入 `student_profiles` + 状态日志 + 审计日志；若 `EXISTING`：`studentProfileMapper.findByIdForUpdate(client, studentProfileId)`；
3. `slotOverrideMapper.lockByTeacherSlots(client, teacherId, slots)`；
4. 若需消耗已有课次：`timeslotMapper.lockUnscheduled1v1ForScheduling(client, ...)`；
5. `conflictChecker.assertNoOverlap(client, ...)` → 建单 / 挂 HOLD / 落位排课 → 写入 `schedule_batch_tasks`。

#### 4.3.4 无家长账号试课 `HOLD` 的班长/管理员催办闭环（含专用模板与动态视角路由）

- **`RenewalReminderService.evaluateAndDispatchPreScheduledOrder`**（`dream-core`）：
  - 移除原先第 196 行对 `!order.parentAccountId` 的一刀切短路跳过；
  - 当 `!order.parentAccountId`（待认领试课预排单）时：
    - **1v1 临时课预排**（`overdueCancelAt = earliestStart - 3h`）：沿用 `PRE_SCHEDULE_TEMP_REMIND_LEAD_HOURS = 1`（即距开课 **4 小时 / T-4h**），并将无家长试课单的 `minCreateLeadHours` 放宽至 **`1h`**（即只要在**开课前 `>= 4h`** 创建的试课 `HOLD` 均在 T-4h 发出催办；`< 4h` 创建距作废不足 1h 不重复催；受 `cron-jobs.json` 每 30 分钟扫表节拍约束）；
    - **1v1 固定位预排**：与现网 `PRE_SCHEDULE_FIXED_REMIND_LEAD_HOURS = 12`（截点前 **12 小时**）及 `PRE_SCHEDULE_FIXED_MIN_CREATE_LEAD_HOURS = 12` 保持一致；
    - 载荷附加 `isTrialNoParent: true`。
- **专用模板与 `AutoRenewalNotificationAdapter` 动态路由**（`dream-core` / `dream-backend` / `dream-worker`）：
  - **禁止复用家长催付模板**：新增专用模板键 **`M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER`**（中文标题/正文：“待认领试课学员 `{{studentName}}` 的预占档期将于 `{{deadlineAt}}` 自动释放，请及时跟进收款并确认订单”，按钮「去跟进确认」；同步补齐英文 `en-US` 文案），严禁向班长/管理员发送“请尽快完成付款并上传凭证”等家长视角文案；
  - **动态判定 `businessView: 'ADMIN' | 'MONITOR'`**：在 `AutoRenewalNotificationAdapter.buildDispatchItems` 中，对 `PRE_SCHEDULE_REMINDER` 且 `!event.parentAccountId` 场景显式查询 `adminAccountMapper.findPermanentPrimaryActive()`——若 `event.holderAccountId === primaryAdmin.accountId` 则路由至 `businessView: 'ADMIN'`，否则路由至 `businessView: 'MONITOR'`，统一发送 **站内浅黄临期催办卡**（`severity: 'WARNING'`，`email: false`，去重键 `PRE_SCHED_REMIND:${orderAnchor}:HOLDER`）；
  - 若仍逾期至 `overdueCancelAt` 自动作废释放预占格，已落库的试课档案保留在待认领池（符合 M1A 0 课次空档可删 / 30 天自动归档规则）。

#### 4.3.5 `QuickTrialBookSheet.vue` 三入口共享组件 Props / State 契约

- **Props**：`visible`, `entrySource ('TEACHER_CALENDAR' | 'STEP2_TEMP' | 'TODAY_DISPATCH')`, `teacherId`, `teacherDisplayName`, `effectivePriceTierPoints`, `lessonDate`, `slotStartAt`, `maxConsecutiveOpenSlots (1..4)`, `canPreScheduleHold (boolean)`, `isCrossGroupBlocked (boolean)`, `preselectedStudent?`, `trialOrderMaxLessons (number)`；
- **内部状态机与草稿保留**：
  - `studentMode: 'EXISTING' | 'NEW_TRIAL'` 与 `paymentMode: 'PAID' | 'HOLD'` 相互独立，切换时**保留已填草稿**（避免切回丢失已输入的规范名或联系方式）；
  - `isCrossGroupBlocked === true`（今日调度跨组班长）时直接渲染只读提示态 **`仅限负责班长或管理员操作，跨组不可代约`**，物理隐藏表单与提交按钮；
  - 每次打开抽屉生成新的客户端 `idempotencyKey`（提交失败为可重试校验错误且修改字段后刷新 key，网络超时重试复用原 key）；
  - 选定 `EXISTING` 学员后即时拉取其同价位可用待排余量 `K`：动态计算 `consumedExistingCount = useExisting ? Math.min(K, count) : 0`、`newlyOrderedCount = count - consumedExistingCount`，当 `newlyOrderedCount === 0` 时自动隐藏收款勾选与模式切换，直接呈现「消耗已有课次立即约课」；当 `0 < K < count` 且 `PAID` 时明确展示混合拆分明细（“消耗已有 K 节 + 本次新购 count-K 节实收 Y 积分”）；
  - 提交返回 `DUPLICATE_PRE_SCHEDULE_CONFIRM_REQUIRED` 时，在**当前抽屉内**切换防重确认卡片（展示在途单号与节数），点击「仍要继续预排」后带 `confirmDuplicatePreSchedule: true` 重提，不叠第二层弹窗。

---

### 4.4 专题二：经办记录可读性重构与审计快照防篡改（需求 2）

#### 4.4.1 架构下沉与写入端快照补齐

1. **严格纠正 C-S-M 分层**：新增 `dream-core/src/modules/attendance/OperationRecordQueryService.ts`，注入 `OperationRecordMapper`、`TimeslotMapper` 与 `EntityDisplayCacheService`。`AttendanceController.listOperationRecords` 不再直接调用任何 Mapper，改为单行委派 `operationRecordQueryService.listOperationRecords(actor, query)`。
2. **扩展 `EntityDisplayCacheService`**：在 `ClassDisplayProjection` 中补充 `shortName: string`（底层 `ClassMapper.findByIds()` 已查出 `short_name`，零新增 SQL 开销）；复用既有 30 秒无定时器时钟桶缓存（且底层 `findByIds` 均包含 `ARCHIVED` 与 `RESIGNED` 记录，自动兼容历史归档/离职与跨组驰援他组档案，且 `StudentDisplayProjection` 物理不含 `petName` 严守隐私红线）。
3. **写端固化全量不可变事发快照（彻底防退池清空 `NULL` 与原地覆写篡改审计事实）**：
   - 因 `TimeslotMapper.unscheduleToPool` 会将 `lesson_date / slot_start_at / slot_end_at / original_teacher_id / current_teacher_id / actual_student_profile_id` 全部置空，`SAME_TEACHER_MOVE` 会原地覆写日期时段、`CHANGE_STUDENT` 会原地覆写学员 ID，**写端必须在动作提交前于 `context_json` 固化不可变事发快照**：
     - `ONE_ON_ONE_LEAVE` / `STUDENT_ABSENT_DEDUCT` / `UNSCHEDULE_TO_POOL` / `UNSCHEDULE_BATCH`：固化 `{ lessonDate, slotStartAt, slotEndAt, slotCount, slotKind, studentProfileId, classId, teacherId }`（多节连选记录首节日期时段及总节数 `slotCount`）；
     - `SAME_TEACHER_MOVE`（1v1 与小班）：固化 `{ origLessonDate, origSlotStartAt, targetLessonDate, targetSlotStartAt, slotCount, studentProfileId?, classId?, teacherId }`；
     - `CHANGE_STUDENT`：补写 `{ fromStudentProfileId, toStudentProfileId, lessonDate, slotStartAt, teacherId, isCrossFamily }`；
     - `ASSIGN_SUB` / `ONE_STEP_SUB_ASSIGN` / `REVOKE_SUB`：补写 `{ subTeacherId, origTeacherId, lessonDate, slotStartAt, studentProfileId?, classId? }`；
   - **跨组原负责班长 DI 零侵入收口**：扩展 `TeacherOwnershipInfo` / `ClassOwnershipInfo`（`attendance.types.ts`）增加可选字段 `monitorDisplayName?: string | null`，在 `dream-backend/src/adapters/attendanceOwnership.adapter.ts` 一处注入 `EntityDisplayCacheService` 补齐班长姓名——`LeaveAndRescheduleService`、`SubstitutionService`、`AttendanceService`、`SchedulingEngineService` 与 **`SlotOverrideService`（全覆盖 5 个服务 + 单格时段覆盖）**在 `isCrossGroupRescue === true` 时直接从归属查询结果写入 `orig_owner_name`，无需在各 Core Service 破坏性注入 `MonitorProfileMapper`；
   - 所有支持开课后操作的写点：`context_json.postStart` 维持落盘，且查询层将其映射为顶层布尔字段 `isPostStart: boolean`。
4. **修复 4 大筛选分类无遗漏（20 个动作码 / 24 种卡片形态）**：
   - `LEAVE_RESCHEDULE`：`ONE_ON_ONE_LEAVE`, `STUDENT_ABSENT_DEDUCT`, `SAME_TEACHER_MOVE`, `CHANGE_STUDENT`, `TEACHER_LEAVE`, `TEACHER_LEAVE_RESUME`, `TEACHER_LEAVE_PROXY`；
   - `SUBSTITUTION`：`ONE_STEP_SUB_ASSIGN`, `ONE_STEP_LEAVE_ONLY`, `ASSIGN_SUB`, `REVOKE_SUB`, `GROUP_PAUSE`, `PARENT_PENDING_RELEASE`；
   - `ANOMALY`：`STUDENT_ABSENT`, `TEACHER_ABSENT`, `TEACHER_LATE`, `TEACHER_EARLY_LEAVE`, `RESTORE_NORMAL`, `ANOMALY_REFUND`, `ANOMALY_REFUND_UNATTENDED`；
   - `SCHEDULING`：`UNSCHEDULE_TO_POOL`, `UNSCHEDULE_BATCH`, `SLOT_LOCK`, `SLOT_UNLOCK`。
   *(移除从未写入的死枚举 `SCHEDULE_BATCH`，4 大分类精确并集覆盖全部 20 个写库动作码。)*

#### 4.4.2 读时结构化补全与历史旧记录安全兜底契约

`OperationRecordQueryService` 对当前页最多 50 条记录，收集所有 `timeslotIds`（补齐 `affectedTimeslotIds`、`resumedTimeslotIds`、`undoneSlotIds` 提取）、`teacherIds`、`studentProfileIds`、`classIds`，执行**至多 1 轮 `TimeslotMapper.findByIds` + 4 组 `EntityDisplayCacheService` 内存/批量查询**，输出如下结构化增强字段（同时继续剥离原始 `contextJson` 防内部调试字段泄露）：

```json
{
  "id": "opr_12345678",
  "actionType": "ASSIGN_SUB",
  "cardVariant": "ASSIGN_SUB",
  "operatorName": "李班长",
  "operatorRole": "MONITOR",
  "isUnder3h": true,
  "isPostStart": false,
  "isCrossGroupRescue": true,
  "isCrossHighTier": false,
  "origOwnerName": "张班长",
  "reason": "原老师临时断网",
  "createdAt": "2026-12-30T10:15:00.000Z",
  "display": {
    "lessonDate": "2026-12-30",
    "slotStartAt": "19:00",
    "slotEndAt": "19:30",
    "slotCount": 1,
    "slotKind": "ONE_ON_ONE",
    "studentNickname": "AliceZ12",
    "teacherName": "David",
    "subTeacherName": "Emma",
    "className": null,
    "classShortName": null,
    "responsibility": null,
    "targetDate": null,
    "targetSlotStartAt": null,
    "targetStudentNickname": null,
    "isCrossFamily": false,
    "returnedToPool": false,
    "counts": null,
    "legacyFallbackText": null
  },
  "navigation": {
    "timeslotId": "ts_123456789",
    "studentProfileId": "stu_12345678",
    "teacherId": "tch_12345678",
    "classId": null,
    "lessonDate": "2026-12-30"
  }
}
```

- **历史旧记录防篡改红线**：
  - 优先读取 `context_json` 写时固化快照（新记录 100% 命中，不受后续退池/改期/换人影响）；
  - 对缺失写时快照的历史旧记录：**严禁**对 `ONE_ON_ONE_LEAVE` / `UNSCHEDULE_*` / `SAME_TEACHER_MOVE` / `CHANGE_STUDENT` 回退读取已被清空或原地覆写的 `timeslots` 可变列（仅对 `UNSCHEDULE_TO_POOL` 可按严格正则从 `detailSummary` 提取日期时段，对 `ASSIGN_SUB` 可按 `/Assigned substitute ([A-Za-z0-9_-]{8,12})/` 提取 `subTeacherId` 反查老师名；凡无法无歧义还原的字段一律留 `null` 并返回 `legacyFallbackText`）；
  - 对缺失 `origOwnerName` 的历史跨组记录：`origOwnerName` 返回 `null`（前端隐去 `· 原负责: —` 尾缀，仅显示 `跨组紧急驰援`），**严禁**反查老师当前的 `monitorProfileId` 冒充历史原负责班长；
  - **单格时段类导航补全**：`SLOT_LOCK` / `SLOT_UNLOCK` / `TEACHER_LEAVE_PROXY` / `TEACHER_LEAVE` / `TEACHER_LEAVE_RESUME` 从 `contextJson` 提取 `teacherId + lessonDate` 填入 `navigation`，使前端 `[ 查看课表 ]` 按钮可精准跳转至对应老师该自然周课表。
- **前端双语渲染**：`OperationRecordsView.vue` 按 `locale`（`zh-CN` / `en-US`）通过受控卡片模板生成器 `formatOperationRecordCard(rec, t)` 渲染全部 24 种卡片形态，彻底消除 `Timeslot xxx` / `ONE_ON_ONE` / `STUDENT_ABSENT` / `UNSCHEDULE_TO_POOL` 裸露；3 级边框按 `isUnder3h || isPostStart`（红卡）→ `isCrossGroupRescue || isCrossHighTier`（琥珀卡）→ 默认（中性卡）优先级渲染。

---

### 4.5 专题三：全站课表显示规则与跨包 DTO 兼容扩展（需求 4）

1. **跨包 DTO 扩展（零破坏 `compactVersion: 1`）**：
   - 在 `CalendarGridCellDto`（`dream-core` 与 `dream-frontend`）与 `CompactCalendarGridCellDto` 新增两个可选字段：
     - `studentNickname?: string | null`（规范英文名，如 `BobL8`、`ChristopherW10`）；
     - `className?: string | null`（小班全称，如 `Super Reading Club`）。
   - `CalendarGridService` 改造：
     - `loadStudentsMetaMap` 同步投影 `nickname: rec.nickname`；
     - `classMap` 同步投影 `name: cls.name`；
     - 在老师周课表、学员周课表、小班周课表及 `buildPreScheduleHoldCell` 中填充 `studentNickname` 与 `className`；
     - **隐私脱敏守卫**：对家长单师脱敏格、跨组非主理人半脱敏他组 `[G]` 格继续保持既有脱敏逻辑（非主理人半脱敏格仅传 `classShortName`，不透出他组完整隐私信息）。
   - `CalendarPayloadCompactor` & `calendarHydration.ts`：由于压缩器动态保留全部非空字符串键，新增两个可选字段自动完成压缩与水合，无需升 `compactVersion`，旧缓存可平滑兼容（缺失时降级读 `studentEnglishName` / `classShortName`）。
2. **前端统一裁剪与排版规则**：
   - 新增纯工具函数 `dream-frontend/src/utils/scheduleNameDisplay.ts`：
     - `formatGridShortName(raw: string | null | undefined, maxChars = 5)`: 按 Unicode 码点（`Array.from(str.trim()).slice(0, 5).join('')`）截取前 5 字符；
     - 1v1 格：周课表与今日调度统一对学员使用 `studentNickname`（fallback `studentEnglishName`）、对老师使用老师展示名调用 `formatGridShortName(..., 5)`；`预` / `代` / `换` 徽标统一采用右上角绝对定位微角标（`absolute top-0 right-0 text-[8px] leading-none`）不挤占水平主文案；中文老师名（含 CJK 字符）启用紧凑字号 `text-[9px] leading-[10px] line-clamp-2` 最多 2 行折行不撑高；
     - 今日调度 `TodayDispatchGrid.vue`：修复 `PURPLE_SUB_COVER`、`BLUE_SUBBED`、`RENEWAL_HOLD` 三类格，统一显示 `formatGridShortName(cell.studentNickname, 5)` + 右上角微角标；
     - 小班双格（周课表 `h-[54px]` & 今日调度 `h-14` / `56px`）：严格锁定双格绝对高度 + `overflow-hidden`，采用 `flex flex-col justify-start` 两层结构——顶行 `[G]` 徽标（代课并排小标 `代`），下方文本区 `text-[9.5px] leading-[11px] break-all line-clamp-3`（稳定容纳 ≥10 英文字符且英文长单词自动换行；今日调度小班双格移除行内拼接老师名，老师完整名收敛至点击弹窗）；
     - **弹窗完整名零截断**：
       - `CalendarView.vue` 课格抽屉顶部摘要卡新增完整展示区：学员完整 `studentNickname`、原任/代课老师完整 `originalTeacherName` → `currentTeacherName`、小班完整 `className`（附 `classShortName`）；
       - `TodayDispatchCellSheet.vue` 移除弹窗内部对老师名的 `shortName(...)` 12 字符截断调用，统一展示完整老师姓名、完整 `studentNickname` 与完整 `className`。

---

### 4.6 专题四：学员年龄选填默认 `0` 保密与规范英文名正则收紧（需求 5 & 需求 10）

1. **核心校验契约（`dream-core`）**：
   - `CANONICAL_NICKNAME_REGEX` 收紧为：`/^[A-Za-z]{1,24}[A-Z][a-z]{0,2}(0|[1-9]\d?)$/`（物理禁止 `00`、`01`、`05` 等前导零绕过大小写不敏感唯一索引）；
   - `CreateOfficialStudentSchema` / `TrialFullStudentSchema`：`age: z.number().int().min(0).max(99).optional().default(0)`；
   - `UpdateOfficialStudentSchema` / `UpdateStaffStudentProfileSchema`：`age: z.number().int().min(0).max(99).optional()`；
   - `StudentProfileService.parseCanonicalNickname`：放宽整数区间为 `0 <= age <= 99`（配合新正则天然禁前导零）。
2. **前端编辑与展示统一契约（`dream-frontend`）**：
   - 新增纯格式化函数 `formatStudentAge(age: number | null | undefined, t)`: 当 `age === 0` 时返回 `t('students.agePrivate')`（`'保密'` / `'Private'`），否则返回 `t('students.ageYears', { age })`；全量替换以下 7 处展示位：`StudentListView`（卡片 + 自认领预览）、`StudentDetailView`（顶栏 + 基础资料 `<dd>`）、`ClassManagementView`（搜索下拉 + 成员行，注意该页读取 **`m.studentAge`** 并使用 **`classes.studentAgeLabel`**）、`HomeView`（切换条）；
   - **前端 4 处表单硬校验与预览点全量同步**：
     - `StudentListView.vue`（正式建档校验、试课完整建档校验与两处规范名实时预览）：移除 `age === '' || ageNum < 1` 拦截，留空或 `'0'` 视为 `age = 0` 且实时预览末尾 `0`（如 `AliceZ0`）；
     - `StudentDetailView.vue`（`handleSaveBasic`）：初始化 `basicDraft.age = profile.age === 0 ? '' : String(profile.age)`；提交时区分空串/`'0'` → 显式提交 `age: 0`（允许老学员从实岁切为保密，不重算规范名），非整数或超出 `0..99` 时拦截提示；
     - 清理或同步未引用遗留组件 `StudentCreateModal.vue` 中的假值陷阱（`age: form.age || 1`、`form.age > 0`），防后续误复用；
   - 自认领弹窗（`StudentListView`）：输入占位补充末尾 `0` 示例；`students.selfClaimInherit5` 更新为推荐版双语文案（需求 10）。

---

### 4.7 专题五：老师每周可约时段独立页重构与 UI 规范落地（需求 1 / 3 / 6 / 7）

1. **每周可约时段独立页（需求 7）**：
   - 从 `TeacherDirectoryView.vue` 剥离全部周模板编辑逻辑，新建独立视图 `dream-frontend/src/views/staff/TeacherWeeklyAvailabilityView.vue`；
   - 新增/更新 3 条对称路由（`dream-frontend/src/router/index.ts`）：
     | 路由路径 | 路由名 | 允许角色 | `activeTab` | `backTo` | 调用接口 |
     | :--- | :--- | :--- | :--- | :--- | :--- |
     | `/teacher/availability` | `teacher-availability` | `['teacher']` | `'workbench'` | `'/teacher/home'` | `GET/PUT /teacher/me/weekly-template` |
     | `/monitor/teachers/:teacherId/availability` | `monitor-teacher-availability` | `['monitor']` | `'workbench'` | `'/monitor/teachers'` | `GET/PUT /monitor/teachers/:id/weekly-template` |
     | `/admin/teachers/:teacherId/availability` | `admin-teacher-availability` | `['admin']` | `'workbench'` | `'/admin/teachers'` | `GET/PUT /admin/teachers/:id/weekly-template` |
   - **后端响应轻量补齐（防独立页刷新丢标题与离职态）**：`TeacherService.getWeeklyTemplateRecord(teacherProfileId)` 在 `TeacherWeeklyTemplateDto` 中向后兼容补充可选字段 `teacherDisplayName?: string`、`teacherStatus?: TeacherProfileStatus`、`resignationDate?: string | null`（由 `teacherProfileMapper.findById` / `EntityDisplayCacheService` 一次带出），保证班长/管理员在独立路由刷新页面或深链直达时 1 次 HTTP 请求即可完整渲染顶栏「`{teacherDisplayName} · 每周可约时段`」与 `RESIGNED` 离职只读守卫；
   - **视觉与交互**：
     - 绿格保持 `bg-emerald-500 text-white hover:bg-emerald-600`，格内文字 `可约时段`/`Available` 替换为居中白色 SVG 对勾图标 `✓`（`aria-label` 保留无障碍语义），未选格保持 `bg-slate-100 text-slate-400` 居中 `—`；
     - 状态快照：`originalSlotsByDay` 记录加载/最近一次保存成功时的深拷贝快照，`isDirty` 为计算属性；
     - `[ 重置 ]` 按钮：`!isDirty` 时禁用，点击将 `slotsByDay` 深拷贝还原为 `originalSlotsByDay`；
     - **未保存返回保护**：点击顶栏 `< 返回` 或触发 `onBeforeRouteLeave` 且 `isDirty === true` 时，弹出 `DreamModal` 二次确认（“有尚未保存的时段修改，确认放弃并返回吗？”），取消留在本页、确认后放行。
2. **全站 6 类重要操作 `DreamModal` 二次确认补齐（需求 1 · 对齐 `DESIGN.md §8.2.3`）**：
   - `ClassManagementView.vue`：移出小班学员前弹 `DreamModal`（展示学员规范英文名与收回投影/课件权限后果）；
   - `M3bActionDrawerContent.vue` & `TodayDispatchCellSheet.vue`：未过开课时间点击「撤排退回课次 / 撤排退池」前弹 `DreamModal`（已过开课时间直接走既有 `PostStartConfirmModal`，不叠双层弹窗）；
   - `SalaryReportsView.vue` & `SalaryReportDetailView.vue`：「批量放行待发薪」「单笔放行」「详情页放行待发薪」「列表 0 节归档」统一弹出 `DreamModal`（展示单向流转后果与老师名/单数）；
   - `ProfileView.vue` & `MonitorManagementView.vue`：清除班长微信二维码前弹 `DreamModal`；
   - `CalendarView.vue`：30 秒原地撤销浮条 `[ 撤销并重选 ]` 统一先弹 `DreamModal`——**打开弹窗瞬间立即冻结当前 `banner` 快照并暂停 `recentUndoTimer` 倒计时**（防止用户阅读确认期间定时器归零清空浮条导致确认失效；点取消关闭弹窗后再按剩余时间恢复或收起），并基于 `banner.snapshot.slots` + `calendarStore.grid?.serverNowMs` 前端预计算 `hasUnder3h` 在同一弹窗内合并高亮警示、确认时携带 `confirmUnder3h: hasUnder3h` 提交；若提交瞬间恰好跨过 3h 临界收到 `BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED`，在**当前弹窗内**原地切换高亮警示并允许二次点击确认，严禁叠加第二层弹窗。
3. **课件简介 3000 字（需求 3）**：
   - `dream-core/src/modules/courseware/courseware.types.ts`：`CreateCoursewareSchema` 与 `UpdateCoursewareSchema` 中 `introZh`、`introEn` 的 `.max(2000)` 调整为 `.max(3000)`；
   - `CoursewareLibraryView.vue`：两处 `<textarea>` 补齐 `maxlength="3000"` 及实时 `{{ cwForm.introZh.length }}/3000` / `{{ cwForm.introEn.length }}/3000` 计数器与超限前端拦截提示。
4. **抽屉按钮文案精简（需求 6）**：
   - `dream-frontend/src/i18n/index.ts`：`m3b.drawer.teacherBatchLeave` 改为 `'老师批量请假'` / `'Batch Leave'`；同步精简同排 2 列网格过长英文按钮：`m3b.drawer.leave1v1` → `'1v1 Leave'`、`m3b.drawer.sameTeacherMove` → `'Reschedule'`、`m3b.drawer.oneStepSub` → `'Sub / Leave'`，彻底消除 390px 移动端按钮溢出。

---

## 5. 安全设计核查 (Security Considerations)

1. **IDOR 与权限纵深防御**：
   - `POST /scheduling/quick-trial-book` 严格从 JWT 提取 `actor.accountId` 与本地职务表校验角色，拒绝信任前端传入的 `monitorId` / `holderAccountId`；
   - `entrySource === 'TODAY_DISPATCH'` 在后端强制复核 `isAdmin || isTeacherResponsibleMonitor`，防止绕过前端只读态直调接口跨组代约；
   - `paymentMode === 'HOLD'` 在后端强制复核 `isAdmin || isTeacherResponsibleMonitor` 且 `leadTime >= 3h`；
   - `OperationRecordQueryService` 对班长物理限定 `WHERE operator_id = actor.accountId`，服务端仅补全本页已授权记录涉及的最小展示字段（学员严格只返 `canonicalEnglishName`，物理隔离 `petName` / `contactInfo`）。
2. **高危操作二次验活（策略 B）**：`POST /scheduling/quick-trial-book` 挂载 `verifyActiveAccount` 守卫，被封禁或已离职班长实时拒绝。
3. **财务防呆与资金持有人铁律**：
   - `paymentMode === 'PAID'` 强制校验 `paymentConfirmed === true`，严禁无确认勾选静默创建已付款订单；
   - 资金持有人永久锁定为收款班长或唯一永久主管理员，三合一 `NEW_TRIAL` 与 `PAID` 模式在后端 Zod 层硬拦截任何改价或 `+10` 备课费字段；
   - 并发抢格通过 `executeTx` + `SELECT ... FOR UPDATE` 行锁 + `idempotencyKey` 杜绝双单双占与孤儿试课档案。
4. **正则防绕过与 PII 隔离**：
   - `(0|[1-9]\d?)` 彻底阻断 `AliceZ05` 绕过 `uq_student_profiles_nickname_lower`；
   - 周课表 `CalendarGridCellDto` 扩展 `studentNickname` / `className` 时保持家长单师脱敏格与跨组他班半脱敏格的物理裁剪，零隐私泄露。
5. **前端弹窗报错隔离**：新建 `QuickTrialBookSheet.vue` 与独立页 `TeacherWeeklyAvailabilityView.vue` 统一接入 `parseApiFormError`，隔离弹窗顶栏 `modalError` 与字段级 `fieldErrors`，且全部弹窗复用 `DreamModal` / `DreamBottomSheet`，确保通过 `npm run audit:ui --workspace=@topeetop/dream-frontend`。

---

## 6. 风险与缓解矩阵 (Risks & Mitigations)

| 风险项 | 严重度 | 概率 | 缓解措施 |
| :--- | :---: | :---: | :--- |
| 三合一 `QuickTrialBookingWorkflow` 事务锁序与现有排课服务不一致引发死锁 | 高 | 低 | 严格复用全站唯一锁序：`idempotencyKey → studentProfile → slotOverrides → unscheduledTS → occupancy`，并在集成测试中覆盖并发抢格回滚验证 |
| 历史经办记录缺失 `subTeacherId` / `origOwnerName` 导致界面报错或错显 | 中 | 中 | 严禁反查最新表态冒充历史；仅对格式确定的历史英文串做无歧义正则提取，否则降级展示 `legacyFallbackText` 并省略 `原负责` 尾缀 |
| `CalendarGridCellDto` 增字段破坏前端水合或跨组脱敏 | 高 | 低 | `CalendarPayloadCompactor` 动态透传兼容 `compactVersion: 1`；单测显式断言家长脱敏格与跨组小班格 `studentNickname`/`className` 保持 `undefined` |
| 390px 窄屏 1v1 格 5 字符 + 角标 / 小班 56px 双格 ≥10 字符换行撑破行高 | 中 | 中 | 右上角绝对定位微角标不占水平流；小班双格强锁 `h-[54px]` / `h-14` + `overflow-hidden` + `break-all line-clamp-3`，并在 Playwright/视口实测极端样本 `WWWWW`、`SuperReadingClub` |
| 已有实岁老学员编辑页误清空年龄变成保密 `0` | 中 | 低 | 编辑页仅当用户显式清空并点击保存才传 `age: 0`，输入框下方显示辅助提示「留空或填 0 将设为保密」；不触碰规范英文名 |
| `dream-core` 改动后未同步版本导致 `dream-backend`/`dream-worker` 构建漂移 | 中 | 中 | 按工作流门禁在提交前执行 `npm run core:check` / `npm run core:sync` 并全量跑通 `build` + `test` |

---

## 7. 测试策略 (Testing Strategy)

| 测试层级 | 目标包 | 必测核心场景 |
| :--- | :--- | :--- |
| **L1 单元测试（DI `mockDb`）** | `dream-core` | ① `CANONICAL_NICKNAME_REGEX` 与 `parseCanonicalNickname`：`AliceZ0` / `AliceZa0` 合法，`AliceZ05` / `AliceZ00` 拒绝，`age: undefined → 0`；<br>② `CreateCoursewareSchema` / `UpdateCoursewareSchema`：`3000` 字通过、`3001` 字拒绝；<br>③ `OperationRecordQueryService` + 写端快照：20 动作码 4 分类零遗漏、退池/改期/换人后按写时 `context_json` 正确还原不被 `timeslots` 清空污染、`SlotOverrideService` 写入 `orig_owner_name`、跨组/归档名称补全、`isPostStart` 透出、历史缺快照防篡改兜底、单格时段 `teacherId + lessonDate` 导航；<br>④ `QuickTrialBookingWorkflow`：新建试课 + PAID / HOLD 原子提交、纯 `HOLD` 弱网幂等重放不撞 `409`、排课失败整单回滚零孤儿档、`TODAY_DISPATCH` 跨组拒接、`paymentConfirmed: false` 拒接、新建试课改价拒接、`m0b` 上限 `<4` 动态截断、`EXISTING + PAID` 部分余额 `0 < K < count` 混合扣减、管理员 `NEW_TRIAL` 归属默认解析；<br>⑤ `RenewalReminderService` + `AutoRenewalNotificationAdapter`：无家长试课 `HOLD`（`>= 4h` 创建）在 T-4h 发出专用模板 `M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER`，且按 `holderAccountId` 动态路由 `ADMIN` / `MONITOR` 视图；<br>⑥ `CalendarGridService` + `CalendarPayloadCompactor` + `TeacherService.getWeeklyTemplateRecord`：`studentNickname`/`className` 压缩水合与脱敏隔离、周模板返回 `teacherDisplayName`/`teacherStatus` |
| **L2 集成测试（真实 PG）** | `dream-core` / `dream-backend` | ① 执行 `migration_v025` 后验证 `student_profiles.age = 0` 插入/更新成功、`-1`/`100` 触发 `chk_student_age`；<br>② `POST /scheduling/quick-trial-book` 并发抢同格验证失败方整事务回滚且 `student_profiles` 无残留记录；<br>③ `GET /attendance/operation-records` 验证班长 IDOR 隔离与管理员 `monitorFacets` 过滤 |
| **L3 前端单测与静态审计** | `dream-frontend` | ① `scheduleNameDisplay.ts`（5 字符截取、中文名、小班长单词）与 `formatStudentAge`（`0 → 保密/Private`）；<br>② `formatOperationRecordCard` 24 种卡片中英双语渲染零裸 ID / 零裸枚举；<br>③ `TeacherWeeklyAvailabilityView` 重置未保存与 `< 返回` 放弃确认；<br>④ `npm run audit:ui --workspace=@topeetop/dream-frontend` 与 `npm run build --workspace=@topeetop/dream-frontend` 全绿 |
| **L4 端到端 / 视口验收** | 全栈本地联调 | 390×812 视口核验：6 类确认弹窗、经办记录中英双语卡片、课件 3000 字计数、课表 5 字/小班 ≥10 字换行与弹窗全名、独立周模板页 ✓ 图标与重置、三大入口三合一快捷试课 |

---

## 8. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 8.1 结构化日志与关键指标（`@topeetop/telemetry-core`）

- 统一携带 `trace_id`、`actorAccountId`、`actorRole`，严禁输出 `contactInfo` 明文、凭证链接或 Token；
- 核心可观测事件：
  - `quick_trial_book.submitted`（字段：`entrySource`, `studentMode`, `paymentMode`, `newlyOrderedCount`, `consumedExistingCount`, `durationMs`）
  - `quick_trial_book.rolled_back`（字段：`errorCode`, `entrySource`, `studentMode`）— 监控冲突率与回滚健康度；
  - `pre_schedule_reminder.trial_holder_dispatched`（字段：`orderId`, `holderAccountId`, `kind`）— 确认无家长试课 `HOLD` 班长催办送达；
  - `operation_records.query_enriched`（字段：`count`, `cacheHitRatio`, `legacyFallbackCount`, `durationMs`）— 监控服务端补全耗时（P95 目标 `< 120ms`）。

### 8.2 回滚预案

1. **应用层回滚**：本轮后端接口（`POST /scheduling/quick-trial-book`）与 DTO 字段（`studentNickname`、`className`、`display`、`isPostStart`）均为**纯向后兼容增量**；若上线异常，直接回滚 `dream-frontend`、`dream-backend`、`dream-worker` 至上一发布镜像即可立即恢复旧行为，旧接口 `POST /scheduling/quick-book-and-order` 与 `POST /*/students/trial` 保持可用。
2. **数据库回滚策略**：`migration_v025` 将 `age` 约束由 `1..99` 放宽为 `0..99` 属于纯放宽变更，**应用回滚时无需急于收缩回滚 DB 约束**（避免线上已新建 `age = 0` 学员记录阻塞回滚）；仅当确认无 `age = 0` 数据且需彻底撤销时，才执行逆向约束恢复脚本。

---

## 9. 实施计划 (Implementation Plan · 适配 SDD 拆单)

严格遵循 `GEMINI.md` §1/§3，后续实施全部走 `subagent-driven-development`（每个任务由实施子代理 + 独立 Reviewer 双阶段复核），按依赖拆分为 **6 个高内聚任务批次**：

| 批次 | 目标包与职责范围 | 关键交付与验证门禁 |
| :--- | :--- | :--- |
| **T1（DB + 主数据基座）** | `db-schema` + `dream-core`（需求 3 / 5 / 7 后端） | `migration_v025` + `schema.sql`；`CANONICAL_NICKNAME_REGEX` 收紧与 `age 0..99`；课件简介 `3000` 字；`EntityDisplayCacheService` 补 `shortName`；`TeacherService.getWeeklyTemplateRecord` 补返回 `teacherDisplayName`/`teacherStatus`/`resignationDate`；`npm test` + `npm run build` |
| **T2（经办记录重构）** | `dream-core` + `dream-backend`（需求 2） | 新建 `OperationRecordQueryService` 替换 Controller 直调 Mapper；写端补全 `ONE_ON_ONE_LEAVE`/`UNSCHEDULE_*`/`SAME_TEACHER_MOVE`/`CHANGE_STUDENT`/`ASSIGN_SUB` 不可变 `context_json` 快照，扩展 `TeacherOwnershipInfo`/`ClassOwnershipInfo.monitorDisplayName`（`AttendanceOwnershipAdapter` 一处注入缓存覆盖 5 服务 + `SlotOverrideService` 写 `orig_owner_name`）；4 分类 20 动作码对齐与 `isPostStart`/导航透出；单测 + 集成测试（含 `EXPLAIN ANALYZE` 基线） |
| **T3（三合一原子工作流 + 试课催办）** | `dream-core` + `dream-backend` + `dream-worker`（需求 9） | 抽出 `createTrialProfileWithClient` / `quickBookWithTempOrderWithClient` / `submitPreScheduleBatchWithClient`；新建 `QuickTrialBookingWorkflow` + `POST /scheduling/quick-trial-book`（纯 `HOLD` 幂等落盘、`EXISTING + PAID` 部分余额混合扣减、管理员默认归属）；`RenewalReminderService`（无家长试课 `minCreateLeadHours=1h`、固定位 `12h`）+ `AutoRenewalNotificationAdapter`（专用模板 `M4B_PRE_SCHEDULE_TRIAL_HOLDER_REMINDER` + 动态 `ADMIN/MONITOR` 路由）；并发回滚与幂等重放集成测试 |
| **T4（课表 DTO 跨包扩展 + Core 同步）** | `dream-core` + `dream-backend` + `dream-worker`（需求 4） | `CalendarGridCellDto` / `CalendarPayloadCompactor` / `CalendarGridService` 补齐 `studentNickname` & `className`；执行 `npm run core:sync` 对齐跨包版本 |
| **T5（前端高复用组件与独立页）** | `dream-frontend`（需求 2 / 4 / 7 / 9） | 独立页 `TeacherWeeklyAvailabilityView.vue`（3 路由 + ✓ + 重置 + 返回守卫）；共用 `QuickTrialBookSheet.vue` 接入老师课表/Step2/今日调度 + `AvailabilityContextSheet` 建试课档；`OperationRecordsView.vue` 24 种双语卡片；全站课表 5 字/小班 56px ≥10 字换行与弹窗完整名 |
| **T6（前端确认弹窗、年龄展示、文案收尾）** | `dream-frontend`（需求 1 / 3 / 5 / 6 / 10） | 补齐 6 类 `DreamModal` 二次确认；7 处年龄 `0 → 保密/Private` 与选填表单；课件 3000 字计数；精简 `Batch Leave` 及同排英文按钮；更新认领试课第 5 条文案；`npm run audit:ui` + `npm run build` + 全量回归 |

---

## 10. 本地架构与选型自检表 (TDD Standards Self-Check)

| 检查项 | 合规状态 | 举证说明 |
| :--- | :---: | :--- |
| **1. 前置 PRD 与 TDD 已双轮红队封板** | ✅ 通过 | 9 份关联 PRD、2 份帮助文档、`DESIGN.md` 与 `GLOSSARY.md` 已完成 PRD 红队收口，本 TDD 亦完成独立 `strategy-red-team` 源码级核验并收口 T-R1/T-R2 及 Top 5 漏洞，`npm run docs:check` 全绿 |
| **2. 官方技术选型无私自替换** | ✅ 通过 | 坚持 Fastify + Zod、PostgreSQL + `DatabaseService`、`EntityDisplayCacheService` 30s 无定时器时钟桶缓存、Vue 3 + Pinia + TDesign + 100% Tailwind、M4/Delivery 通知管线，未引入任何非官方依赖或 `setInterval` |
| **3. SQL 100% 收敛于 `dream-core` `*Mapper` + 显式 `dream.` 前缀** | ✅ 通过 | 将存量 `AttendanceController` 违规直调 Mapper 顺势下沉至 `dream-core` `OperationRecordQueryService`；全部新/改 SQL 严格收敛于 `*Mapper` 且带 `dream.` 前缀与 DI 构造函数 |
| **4. 数据库迁移与索引核查** | ✅ 通过 | 仅新增 `migration_v025_student_age_optional_secret.sql` 放宽 `chk_student_age` 至 `0..99` 并设默认 `0`，同步 `schema.sql`；`coursewares.intro_zh/en` 已为 `TEXT`、`operation_records` 已有 `orig_owner_name` 与 `context_json`，无需额外 DDL |
| **5. 异步与通知遵循 Post-Commit + M4/Delivery 边界** | ✅ 通过 | `QuickTrialBookingWorkflow` 所有通知严格在 `executeTx` COMMIT 后派发；无家长试课 `HOLD` T-4h 班长催办复用既有 `RenewalReminderService` + `AutoRenewalNotificationAdapter`（站内浅黄卡，`email: false`） |
| **6. 安全防线（IDOR / PII 脱敏 / 防黑箱 / 并发锁）完备** | ✅ 通过 | `POST /scheduling/quick-trial-book` 强制 JWT 角色 + `verifyActiveAccount` + `TODAY_DISPATCH` 跨组硬拦截 + `paymentConfirmed` 强校验 + 统一行锁序防死锁 + 幂等键；经办记录仅返 `canonicalEnglishName` 且禁止用当前表态篡改历史快照 |
| **7. 无英文以外硬编码进入 `dream-core`** | ✅ 通过 | `dream-core` 全量错误码（如 `FORBIDDEN_CROSS_GROUP_DISPATCH`、`PAYMENT_CONFIRMATION_REQUIRED`、`QUICK_TRIAL_PRICE_OVERRIDE_FORBIDDEN`）与日志均为纯英文，中文/英文 UI 文案 100% 归口 `dream-frontend/src/i18n/` |
| **8. 回滚预案与 SDD 拆单可执行** | ✅ 通过 | 接口与 DTO 扩展 100% 向后兼容支持无损回滚应用镜像，DB 为纯放宽约束；实施计划清晰拆为 T1–T6 六个低耦合 SDD 批次，每批均带量化测试与门禁 |
