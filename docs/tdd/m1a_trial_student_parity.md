/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 试课学员能力对齐与跨班长协同 (Trial Student Parity & Collaboration)

| 元数据项 | 内容 |
| --- | --- |
| **模块代号** | `m1a_trial_student_parity`（跨域联动：`M1A` / `M1C` / `M1E` / `M2A` / `M3A` / `M3D` / `M4B` / `Reports`） |
| **文档状态** | 已批准 (Approved · 红队评审收口) |
| **创建与更新日期** | 2026-12-29 |
| **对应封板 PRD** | [m1a_student_profile.md](../prd/m1a_student_profile.md) ｜ [m1c_classes.md](../prd/m1c_classes.md) ｜ [m1e_courseware.md](../prd/m1e_courseware.md) ｜ [m2a_course_orders.md](../prd/m2a_course_orders.md) ｜ [m0b_trial_order_limit_config.md](../prd/m0b_trial_order_limit_config.md) ｜ [m3a_calendar_grid.md](../prd/m3a_calendar_grid.md) ｜ [m3d_course_scheduling.md](../prd/m3d_course_scheduling.md) ｜ [m4b_notification_templates.md](../prd/m4b_notification_templates.md) ｜ [operations_reports.md](../prd/operations_reports.md) |
| **关联基线规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](../CODING_STANDARDS.md) ｜ [BUSINESS_RULES.md](../BUSINESS_RULES.md) ｜ [DESIGN.md](../../DESIGN.md) ｜ [GLOSSARY.md](../GLOSSARY.md) |
| **关联存量 TDD** | [m1a_student_profile.md](./m1a_student_profile.md) ｜ [m1c_m1e_classes_and_courseware.md](./m1c_m1e_classes_and_courseware.md) ｜ [m2_orders_and_deductions.md](./m2_orders_and_deductions.md) ｜ [m2_auto_renewal_chain.md](./m2_auto_renewal_chain.md) ｜ [m2a_m3d_pre_schedule_hold.md](./m2a_m3d_pre_schedule_hold.md) ｜ [m4b_notification_templates.md](./m4b_notification_templates.md) ｜ [operations_reports.md](./operations_reports.md) |

---

## 1. 背景与上下文 (Context)

Dream 系统中「正式在读」（`ACTIVE`）与「待认领试课」（`UNBOUND`）学员共用单表 `dream.student_profiles`，以 `status` 与 `account_id IS NULL` 区分生命周期状态，认领转正时原行原地更新 `status: 'UNBOUND' -> 'ACTIVE'` 并写入 `account_id`。

此前系统在 Service / Auth Adapter / 前端页面中对 `UNBOUND` 施加了多项显式拦截（禁止配置 1v1 课件、禁止绑定 1vN 小班、禁止 1v1 购课强提改价、跳过 1v1 固定位自动续费、禁止非建档班长通过动态关联维护档案）。经 9 份 PRD 修订与策略红队收口（`R1A` / `R2A` / `R3A` / `R4` / `R5B`），现需在**零 DB DDL 变更**前提下，将试课学员的教学、排课、小班与计价能力安全对齐至正式学员标准，同时守住隐私隔离、高危动作防错绑与财务审计防黑箱三条底线。

---

## 2. 问题定义与目标 (Problem Statement & Goals)

### 2.1 当前核心技术痛点
1. **教学协同断层**：试听课老师在 `LearningProgressService` 与 `LearningProgressAuthAdapter` 被 `LEARNING_PROGRESS_READ_ONLY` 拦截，无法为 `UNBOUND` 学员添加教材与记录 `Process Note`，导致试听学习记录流失。
2. **小班试听受阻**：`ClassStudentService` 对 `UNBOUND` 抛出 `CLASS_BIND_UNBOUND_STUDENT_FORBIDDEN`，无法实现“先入小班试听、满意后家长认领无缝继承”的转化路径。
3. **试听特价与固定位续费割裂**：`CourseOrderService` 拦截试课单强提改价（`TRIAL_ORDER_FORCE_SUBMIT_FORBIDDEN`）；`AutoRenewalBatchWorkflow` 在 `student.status !== 'ACTIVE'` 时直接跳过，导致已排 4 周固定位的试课生无法获得自动续费 `HOLD` 保护。
4. **跨班长动态协作与防抢客失衡**：`StudentProfileMapper.buildMonitorDynamicAccessPredicate()` 仅对 `ACTIVE` 学员开放 1v1 动态关联，导致其他班长在为试课生收款开单或安排本组老师上课后，仍无法在 M1A 维护其联系方式、备注或课件。

### 2.2 本期架构目标
- **零 DDL 迁移**：复用既有 `dream.student_profiles`、`dream.class_students`（`unbound_at` 已在移出与随班归档时自动落时间戳）、`dream.learning_progress`、`dream.course_orders` 与 `dream.notifications`，不新增表或列。
- **防权限倒挂（R1A / R2A）**：保持「不平铺全校无关联试课列表」，跨班长首次协作统一经 M2A/M3A/M3D/M1C 按 `≥ 3` 字符规范英文名检索；通道一 Email 绑定、软删除、手工归档与再激活严格限定建档班长本人或管理员。
- **防财务黑箱（R3A）**：班长发起试课单强提改价时，主事务提交后异步向全部在任平台管理员派发 M4 中性审计站内卡（不发 Email）。
- **静默跳过家长端（R5B）**：所有针对 `UNBOUND`（`account_id IS NULL`）的通知、邮件、自动续费与小班冲突知会均安全跳过家长投递，严禁空账号报错或向错误账号发信。

---

## 3. 范围定义 (Scope)

### 3.1 In Scope（本期交付）
1. **M1A 动态关联扩权、30 天归档时钟升级与试课池分组**：
   - `buildMonitorDynamicAccessPredicate` 覆盖 `UNBOUND` 1v1 动态关联；
   - `StudentProfileService.updateProfileByStaff` 对建档班长与动态关联班长放开 `UNBOUND` 资料维护；
   - `StudentLifecycleService.runDailyTrialExpiryBatch` 增加活跃小班暂停守卫与 `max(..., latestClassExitAt)` 基准日重算；
   - `listAdminTrialSegments` 将 `inTrial` 扩展为「未结课 1v1 TS 或 活跃正式开课小班成员」。
2. **M1C 试课学员绑定小班与名额/隐私/课表闭环**：
   - `ClassStudentService.bindStudent` 允许绑定 `ACTIVE | UNBOUND`；
   - 成员绑定候选搜索开放全校激活态 `UNBOUND`；
   - `ParentOpenClassService` 与单测核验 `countActiveByClassId(s)` 全量涵盖 `ACTIVE + UNBOUND`（R4）；
   - 小班通知与 M3A 冲突通知静默跳过 `accountId === null`；
   - M3A 学员周课表 `[G]` 投影与 1v1 冲突拦截覆盖 `UNBOUND`。
3. **M1E 试课学员 1v1 课件配置与进度备注**：
   - `LearningProgressService` 与 `LearningProgressAuthAdapter` 对 `STUDENT` 放行 `ACTIVE | UNBOUND`（仅拦截 `ARCHIVED`）；
   - 授权授课老师权限（新增、切级、写 `Process Note`，不可移除）与正式学员 100% 对齐。
4. **M2A / M3D / M4B 试课强提改价、管理员审计提醒与固定位自动续费**：
   - `CourseOrderService`（新建 1v1 / 人工预排 / 编辑人工预排）放开 `UNBOUND` 强提改价（必填 1–200 字原因）；
   - 新增 M4B 双语模板 `M2A_TRIAL_FORCE_SUBMIT_AUDIT`（班长提交试课强提单时发管理员站内中性卡，不发 Email）；
   - `AutoRenewalBatchWorkflow` 允许 `UNBOUND` 1v1 固定位生成自动续费单（受 `trial_order_max_lessons` 单次上限约束，超限跳过并通知资金持有人 `M2A_SKIPPED_TRIAL_LIMIT`）；
   - `AutoRenewalNotificationAdapter` 对 `parentAccountId === null` 跳过家长通道并确保向资金持有人班长/管理员派发站内待办与提醒。
5. **运营报表（`ReportSourceMapper` / 报表计算）**：
   - 试课未认领 `<= 5 天` 预警名单与 M1A 新 30 天口径完全对齐（排除活跃小班 + 纳入 `latestClassExitAt`）。
6. **前端 UI 与双语适配（`dream-frontend`）**：
   - `StudentDetailView.vue`、`ClassDetailView.vue`（小班绑定成员抽屉）、`OrdersView.vue`、`CalendarView.vue`、`RenewalOrderEditSheet.vue`、老师首页进度抽屉及 `i18n/index.ts`。

### 3.2 Out of Scope（本期不做）
- **不做任何 DB DDL 迁移**（零新增表、零新增列、零新索引）。
- **不开放「全校试课」列表平铺给非建档/无关联班长**（严格遵循 R1A）。
- **不放开通道一 Email 绑定、空档软删除、手工归档、试课再激活给非建档班长**（严格遵循 R2A）。
- **不放开 M3A 2 合 1 快速录单改价**（正式与试课统一按当前老师价位计价）。
- **不放开同家庭 1v1 待排课次划转给 `UNBOUND`**（无 `account_id` 无法判定同家庭）。
- **不改动 M0-T7 家长浏览门禁逻辑**（`ParentBrowseGateService` 已凭 `ClassStudentMapper.hasAnyBindingByStudentIds` 原生兼容纯小班试课认领解锁）。

---

## 4. 技术方案设计 (Technical Solution)

### 4.1 架构与 C-S-M 分层职责总览

严格遵循 `dream-core`（Mapper / Service / Workflow）→ `dream-backend`（Routes / Controllers / Adapters）& `dream-worker`（HTTP Job Executor）→ `dream-frontend`（Vue 3 / Pinia / Tailwind）分层契约，不破坏任何现有 DI 与 Port 边界：

```mermaid
flowchart LR
    subgraph Frontend["dream-frontend (Vue 3 / Pinia / Tailwind)"]
        FE_STU["StudentDetailView<br/>开放试课 1v1 课件区块"]
        FE_CLS["ClassDetailView<br/>候选搜索含 UNBOUND"]
        FE_ORD["OrdersView / CalendarView /<br/>RenewalOrderEditSheet<br/>放开试课强提改价"]
        FE_TCH["TeacherHome ProgressDrawer<br/>解除 UNBOUND 阻断"]
    end

    subgraph Backend["dream-backend (Fastify + Zod)"]
        AD_LP["LearningProgressAuthAdapter<br/>放行 ACTIVE/UNBOUND"]
        CTRL["Student / Class / Order /<br/>Courseware Controllers"]
    end

    subgraph Worker["dream-worker (Stateless Cron Executor)"]
        JOB_EXP["dailyTrialExpiry Job"]
        JOB_REN["weeklyMondayPipeline Job"]
    end

    subgraph Core["dream-core (Domain Services & Mappers)"]
        S_STU["StudentProfileService &<br/>StudentLifecycleService"]
        S_CLS["ClassStudentService &<br/>ParentOpenClassService"]
        S_LP["LearningProgressService"]
        S_ORD["CourseOrderService &<br/>AutoRenewalBatchWorkflow"]
        S_NOTIF["AutoRenewalNotificationAdapter &<br/>NotificationCenterService (M4)"]
        MAPPERS["StudentProfileMapper / ClassStudentMapper /<br/>ReportSourceMapper"]
    end

    DB[("PostgreSQL<br/>schema: dream.*<br/>(零 DDL 变更)")]

    Frontend --> Backend --> Core --> MAPPERS --> DB
    Worker --> Core
    S_ORD -. "Post-Commit 异步 M4" .-> S_NOTIF --> DB
```

---

### 4.2 模块级详细设计与核心契约

#### 4.2.1 M1A：跨班长动态关联扩权、试课分组与 30 天自动归档时钟

1. **`StudentProfileMapper`（SQL 契约 · 显式 `dream.` 前缀）**：
   - **`buildMonitorDynamicAccessPredicate()`**：
     - 维持条件 ①：`(sp.status = 'UNBOUND' AND sp.trial_owner_monitor_id = $1)`；
     - 扩展条件 ②/③：将原 `sp.status = 'ACTIVE'` 放宽为 **`sp.status IN ('ACTIVE', 'UNBOUND')`**，使非建档班长在「本组老师对该试课生存在近 90 天或未结 1v1 课次」或「持有该试课生已付款未结 1v1 课次」时，自动获得该试课生的动态关联权；
     - 保持条件 ④：`sp.status = 'ACTIVE' AND $2 IS NOT NULL AND sp.account_id = $2`（本人自家正式学员）。
   - **`listMonitorAssociationsByStudentIds()`（红队补齐 · 与动态关联 1:1 镜像）**：
     - 同步将 `TEACHER` 与 `HOLDER` 两个 `UNION ALL` 分支的 `AND sp.status = 'ACTIVE'` 放宽为 **`AND sp.status IN ('ACTIVE', 'UNBOUND')`**，保证管理员端 `[ 全部班长 ▾ ]` 筛选与学员卡片关联班长徽章与 `buildMonitorDynamicAccessPredicate()` 100% 一致，不遗漏动态关联试课生。
   - **`listAdminTrialSegments()`**：
     - `inTrial` 判定条件由 `EXISTS(未结课 1v1 TS)` 升级为：
       `EXISTS(未结课 1v1 TS) OR EXISTS(SELECT 1 FROM dream.class_students cs JOIN dream.classes c ON c.id = cs.class_id WHERE cs.student_profile_id = sp.id AND cs.status = 'ACTIVE' AND c.status = 'ACTIVE' AND c.deleted_at IS NULL)`；
     - `pendingClaim` 取上述复合条件的严格逻辑非（`NOT EXISTS(...) AND NOT EXISTS(...)`），保证 4 个分段（`inTrial` / `pendingClaim` / `converted` / `archived`）继续保持全局互斥无重叠。

2. **`ClassStudentMapper`（新增 2 个轻量只读查询，复用既有索引 `idx_class_students_student`）**：
   - `hasActiveGroupClassMembership(studentProfileId, client?) -> Promise<boolean>`：
     校验 `dream.class_students cs JOIN dream.classes c ON c.id = cs.class_id WHERE cs.student_profile_id = $1 AND cs.status = 'ACTIVE' AND c.status = 'ACTIVE' AND c.deleted_at IS NULL LIMIT 1`；
   - `findLatestClassExitAtByStudentIds(studentProfileIds[], client?) -> Promise<Map<string, Date>>`：
     批量聚合 `SELECT student_profile_id, MAX(unbound_at) AS latest_exit_at FROM dream.class_students WHERE student_profile_id = ANY($1::varchar[]) AND status IN ('REMOVED', 'CLASS_ARCHIVED_READONLY') AND unbound_at IS NOT NULL GROUP BY student_profile_id`。
   - **索引核查**：既有索引 `idx_class_students_student ON dream.class_students (student_profile_id, status, class_id)` 已在 `migration_v009` 落库，单表扫描完全命中索引，无需新建索引。

3. **`StudentLifecycleService`（30 天自动归档批处理、依赖隔离红线与高危权限守卫）**：
   - **架构红线（严禁污染 `StudentAssetCheckPort`）**：`hasActiveGroupClassMembership` 与 `findLatestClassExitAtByStudentIds` **必须**通过独立的 `classStudentMapper`（`StudentLifecycleServiceDeps` 新增可选注入，默认 `new ClassStudentMapper(deps.db)`）**仅在 `runDailyTrialExpiryBatch` 内调用，严禁写入 `StudentAssetCheckPort.getBlockingAssetCounts()`**——确保手工归档不被小班绑定阻断，而是在归档事务内经 `StudentArchiveClassCleanupAdapter` 自动解绑释放 `Max`；
   - **自动归档时序（`runDailyTrialExpiryBatch`）**：
     1. 批量拉取全部 `UNBOUND` 候选档案，并一次性批量查询 `latestClassExitMap = findLatestClassExitAtByStudentIds(candidateIds)`（避免 N+1）；
     2. 计算基准日：`baseline = max(createdAt, reactivatedAt, lastTrialTsSettledAt, latestClassExitAt)`；若 `todayShanghaiDayIndex - getShanghaiDayIndex(baseline) <= archiveDays` 则跳过；
     3. 进入 `executeTx` 事务锁行 `findByIdForUpdate(candidate.id, client)` 后，除既有 `hasBlockingAssets(assetCounts)` 外，**原子追加校验 `hasActiveGroupClassMembership(locked.id, client)`**；若为 `true`，立即返回 `'blocked'`（计入 `skippedActiveAssetsCount`，暂停归档）；
     4. 全部放行后置为 `ARCHIVED (TRIAL_EXPIRED)`，并照常调用 `studentArchivePropagationPort.onStudentArchivedOrDeleted`。
   - **高危操作权限不变（R2A）**：
     - `archiveStudentProfile`、`reactivateStudentProfile`、`softDeleteEmptyProfile` 与 `TrialStudentService.claimByEmail`（通道一）继续严格校验 `actor.role === 'admin' || existing.trialOwnerMonitorId === actor.monitorProfileId`，动态关联班长无权操作；
     - 手工归档与空档软删除 `UNBOUND` 时，确认同事务调用 `studentArchivePropagationPort.onStudentArchivedOrDeleted`（`dream-backend` `StudentController` 与 `dream-worker` `index.ts` 已装配 `StudentArchiveClassCleanupAdapter`）解除全部活跃小班绑定并记入小班操作日志。

4. **`StudentProfileService`（资料读写与明文脱敏边界 · R1A）**：
   - `updateProfileByStaff`：当 `existing.status === 'UNBOUND'` 且 `actor.role === 'monitor'` 时，校验由 `existing.trialOwnerMonitorId !== actor.monitorProfileId` 升级为 `!(await this.hasMonitorStudentAccess(actor.monitorProfileId, profileId, client))`（覆盖建档班长与已建立动态关联的班长），允许编辑基础资料、联系方式、二维码与 `Student Note` 并全量写入档案变动日志；
   - 未建立动态关联的非建档班长在 M1A 查询/详情接口继续返回 `403 PROFILE_ACCESS_DENIED`，彻底杜绝绕过搜索越权拉取完整联系方式明文与变动日志。

---

#### 4.2.2 M1C & M3A：放开试课学员绑定小班、名额统计与课表投影

1. **`ClassStudentService.bindStudent()`**：
   - 移除 `CLASS_BIND_UNBOUND_STUDENT_FORBIDDEN` 分支；
   - 改为仅拦截非激活态：`if (student.status !== 'ACTIVE' && student.status !== 'UNBOUND')` 抛出 `400 STUDENT_NOT_ACTIVE_FOR_CLASS`（拦截 `ARCHIVED`）；
   - 既有行锁 `classMapper.findByIdForUpdate(classId, client)`、防重校验 `STUDENT_ALREADY_IN_CLASS`、容量原子校验 `activeCount >= groupClass.maxStudents`、`CLASS_STUDENT_BOUND` 操作日志全部保持不变。

2. **小班绑定候选人检索接口与成员列表 DTO（`GET /api/dream/v1/classes/student-candidates?q=...`）**：
   - 复用既有无 `:id` 路由 `/api/dream/v1/classes/student-candidates` → `ClassStudentService.searchBindableStudents(q)` → `StudentProfileMapper.searchClassBindingCandidatesByNickname(q, 10)`；
   - 查询条件由 `status = 'ACTIVE'` 放宽为 `status IN ('ACTIVE', 'UNBOUND') AND deleted_at IS NULL`；
   - **安全防线（R1A）**：严格要求 `q.trim().length >= 3` 按规范英文名（`nickname`）检索，单次上限 `10` 条，DTO `ClassStudentCandidateDto` 仅返回 `{ id, nickname, age, status }`，**严禁返回中文小名、完整联系方式明文或家长账号信息**；
   - **成员列表 DTO 补齐**：`ClassStudentService.listMembers()` 返回的 `ClassStudentMemberRecord` 同步增补 `studentStatus: profile?.status ?? null`，支撑前端成员行对 `UNBOUND` 渲染轻量 `[待认领]` 状态标签。

3. **家长【约课大厅】小班余位与 `Process Note` 隐私扫描（R4）**：
   - `ParentOpenClassService` 调用的 `ClassStudentMapper.countActiveByClassId(s)` 已直接统计 `WHERE status = 'ACTIVE'`（不区分学生是 `ACTIVE` 还是 `UNBOUND`），天然按「正式 + 试课」全量在读人数扣减余位并过滤满员班；需在 `parentOpenClassService.test.ts` 与 `ClassStudentService.test.ts` 补齐混绑试课生用例验证；
   - `ClassProcessNotePrivacyGuard`（或 `LearningProgressService` 隐私扫描数据加载器）查询 `dream.class_students` 全部历史关联学员（`ACTIVE` / `REMOVED` / `CLASS_ARCHIVED_READONLY`）的 `nickname`、`english_name`、`real_name` 时，需确保不额外过滤 `sp.status = 'ACTIVE'`，使绑入的试课生姓名与规范英文名自动纳入隐私扫描词库；
   - 小班归档/提前解散时，`ClassStudentMapper.archiveActiveMembersByClass` 将所有 `ACTIVE` 成员（含 `UNBOUND`）转为 `CLASS_ARCHIVED_READONLY` 并写入 `unbound_at = NOW()`；后续该试课生认领转正（`account_id` 写入、`status = 'ACTIVE'`）后，`hasReadableMemberForParentAccount` 通过 `JOIN dream.student_profiles sp ON sp.id = cs.student_profile_id WHERE cs.status IN ('ACTIVE', 'CLASS_ARCHIVED_READONLY') AND sp.account_id = $2` 天然即刻授予新家长只读回看权，无需任何迁移脚本。

4. **小班通知静默与 M3A 课表投影**：
   - 核查小班解散、停课、暂停、代课、以及 M3A/M3D 排课撞车通知的家长接收人解析函数：所有派发给家长的接收人列表统一过滤 `student.accountId !== null && student.status === 'ACTIVE'`，静默跳过 `UNBOUND` 学员（零异常、零空信）；
   - 核查 `CalendarGridService`（管理端学员周课表 `[G]` 投影）与 `SchedulingEngineService`（1v1 约课/挪位/批量排课小班时段冲突校验）：确保均通过 `ClassStudentMapper.listStudentGroupMemberships(studentId)` 查询而不限定 `student.status === 'ACTIVE'`，使绑入小班的 `UNBOUND` 试课生在管理端周课表正确投影 `[G]` 双格并拦截 1v1 冲突。

---

#### 4.2.3 M1E：放开试课学员 1v1 课件配置与进度备注

1. **`LearningProgressService.assertTargetWritable()`**：
   - 将 `if (student && student.status !== 'ACTIVE')` 修改为：
     `if (student && student.status !== 'ACTIVE' && student.status !== 'UNBOUND')`（仅 `ARCHIVED` 抛出 `403 LEARNING_PROGRESS_READ_ONLY`）。

2. **`LearningProgressAuthAdapter`（权限完全对齐正式学员）**：
   - `canManageStudentBindings()`：放宽 `student.status !== 'ACTIVE'` 为 `student.status !== 'ACTIVE' && student.status !== 'UNBOUND'`；对 `monitor` 角色，建档班长（`trialOwnerMonitorId === monitor.id`）、1v1 动态关联班长（`hasMonitorDynamicAccess`）及该生所在活跃小班主理班长均放行增删改；
   - `canBindStudentCourseware()` 与 `canUpdateStudentProgress()`：放宽对 `teacher` 角色的学员状态守卫为 `ACTIVE | UNBOUND`；老师 1v1 时间窗（待上/未结 1v1 课次，或近 7 天内实际授课 1v1 已结课课次，严禁仅凭小班同班关系获权）与不可移除约束保持 100% 不变；
   - **家长端通知天然静默**：仅 `actor.role === 'parent'` 触发家长修改课件提醒，试课生无家长账号，不会产生误触发。

---

#### 4.2.4 M2A / M3D / M4B：试课 1v1 强提改价、管理员审计提醒与固定位自动续费

```mermaid
sequenceDiagram
    participant M as 班长 (Monitor)
    participant API as dream-backend (OrdersController)
    participant SVC as CourseOrderService (dream-core)
    participant DB as PostgreSQL (dream.*)
    participant M4 as NotificationCenterService (M4)
    participant ADM as 全部在任平台管理员

    M->>API: POST /orders (UNBOUND, receivedPoints ≠ expectedPoints, forceSubmit=true, forceReason)
    API->>SVC: createOneOnOneOrder(actor, input)
    SVC->>DB: BEGIN TX & 校验 trial_order_max_lessons
    SVC->>SVC: 校验 forceSubmit && 1<=forceReason.length<=200
    SVC->>DB: INSERT course_orders + course_order_items + audit_logs
    SVC->>DB: COMMIT TX
    alt actor.role === 'MONITOR' && student.status === 'UNBOUND' && forceSubmit
        SVC-->>M4: Post-Commit 异步派发 M2A_TRIAL_FORCE_SUBMIT_AUDIT (NEUTRAL, 无 Email)
        M4->>DB: enqueueInTx + flushPostCommit (SSE)
        M4-->>ADM: 站内中性审计卡（单号/学员/经办班长/期望与实收差额/强提原因）
    end
    SVC-->>API: 201 Created
    API-->>M: 返回已创建待付款购课单
```

1. **`CourseOrderService`（4 大写入口放开试课强提改价 + 1 入口保持原价）**：
   - **放开入口（全部 4 处）**：① `createOneOnOneOrder`（新建 1v1 购课单）；② `createPreScheduledOrder`（M3D 人工预排，由外层 `SchedulingEngineService` 传入 `client`）；③ `updatePreScheduledOrderTx`（编辑待付款人工预排单）；④ `updateAutoRenewalOrder`（编辑待付款自动续费单）；
   - **统一校验规则**：
     1. 4 处入口均保留 `UNBOUND` 的 `1 <= totalLessons <= trialMaxLessons` 校验（抛出 `TRIAL_ORDER_LESSON_LIMIT`，含 `updateAutoRenewalOrder`）；
     2. 移除 `TRIAL_ORDER_FORCE_SUBMIT_FORBIDDEN` 及 `UNBOUND` 禁止 `receivedPoints !== expectedPoints` 的特殊分支；
     3. 统一校验：当 `receivedPoints !== expectedPoints` 时，必须 `forceSubmit === true`（否则抛 `400 PRICE_CALCULATION_MISMATCH`）且 `forceReason` 为 1–200 字非空文本（否则抛 `400 FORCE_REASON_REQUIRED`）；
     4. **`createQuickOneOnOneOrder`（M3A 2 合 1 快速录单）保持原价防呆不变**（正式与试课均不可改价）。
   - **R3A 管理员审计提醒（严格遵循事务原子边界，杜绝回滚幽灵通知）**：
     - 触发条件：`actor.role === 'MONITOR' && student.status === 'UNBOUND' && receivedPoints !== expectedPoints && forceSubmit === true`（管理员本人提交不触发）；
     - 接收人：由 `AdminAccountMapper.listActiveAccountIds()` 获取全平台所有 `ACTIVE` 管理员账号，派发 M4 站内中性卡（`cardSurface: 'NEUTRAL'`，`controlledTag: 'RENEWAL_REMINDER'`，`sendEmail: false`，模板 Key `M2A_TRIAL_FORCE_SUBMIT_AUDIT`）；
     - **两类事务边界分流**：
       - **自持 `executeTx` 入口**（`createOneOnOneOrder`、`updatePreScheduledOrderTx`、`updateAutoRenewalOrder`）：在 `executeTx` 成功提交之后，调用注入的 `trialForceSubmitAuditPort.notifyAfterCommit(payload)` 独立入队并 flush（失败仅记告警日志，绝不回滚已落盘订单）；
       - **外层持事务入口**（`createPreScheduledOrder(client, params)` 被 `SchedulingEngineService` 调用）：**严禁在 `createPreScheduledOrder` 内部提前触发通知**；改为由 `SchedulingEngineService` 在外层 `executeTx` **提交成功后**检测 `createdOrder.forceSubmitReason && student.status === 'UNBOUND' && actor.role === 'MONITOR'` 再统一调用 `trialForceSubmitAuditPort.notifyAfterCommit(...)`，从物理上根除排课冲突回滚产生幽灵审计卡的风险。

2. **新增 M4B 双语模板契约（`dream-core/src/modules/notification/templates/`）**：
   - **`M2A_TRIAL_FORCE_SUBMIT_AUDIT`**：
     - Payload：`{ orderId, studentCanonicalName, monitorName, totalLessons, expectedPoints, receivedPoints, pointsDelta, forceReason }`；
     - 禁显红线：严禁含学员中文小名；不发 Email。
   - **`M2A_SKIPPED_TRIAL_LIMIT`**（R5B 自动续费单轮超试课上限时通知持有人班长）：
     - Payload：`{ studentCanonicalName, teacherName, scheduleSummary, lessonCount, maxLessons }`；
     - 接收人：仅资金持有人班长（或平台直收管理员），`AMBER` 站内卡，不发 Email。

3. **`AutoRenewalBatchWorkflow` + `AutoRenewalReleaseService` + `AutoRenewalNotificationAdapter`（R5B 试课 1v1 固定位自动续费）**：
   - **扫描放行**：`AutoRenewalBatchWorkflow.processCandidate()` 中将 `if (!student || student.status !== 'ACTIVE')` 放宽为 `if (!student || (student.status !== 'ACTIVE' && student.status !== 'UNBOUND'))`；
   - **试课单次上限守卫**：当 `student.status === 'UNBOUND'` 时，读取 `maxLessons = await this.systemConfigService.getTrialOrderMaxLessons()`；若 `pattern.lessonCount > maxLessons`，记录 `this.recordSkip(summary, 'TRIAL_ORDER_LESSON_LIMIT')` 并通过 `notifyAfterCommit` 发送 `SKIPPED_TRIAL_LIMIT` 站内提醒给 `holderAccountId`（`parentAccountId: null`）；
   - **正常生成**：放行后照常创建 `AUTO_RENEWAL` 待付款单（`parentAccountId: null`）与 4 周 `HOLD` 预占；
   - **通知路由闭环（对齐真实 `AutoRenewalNotificationEvent['type']` 枚举）**：
     - `FIRST_BILL` / `OVERDUE_RELEASED` / `RENEWAL_UPDATED` / `ZERO_FREE_WEEKS` / `PARTIAL_WEEKS_SKIPPED`：现有 `buildRecipients()` 已同时向 `parentAccountId`（为空自动跳过）与 `holderAccountId (MONITOR)` 投递；
     - **`T24H_REMINDER` 关键修补（红队发现）**：当前源码仅调用 `add(parentAccountId, 'PARENT', true)`，导致 `parentAccountId === null` 时返回空数组 `[]`；必须修改为：
       - 若 `parentAccountId` 非空（正式学员）：维持 `add(parentAccountId, 'PARENT', true)` 不变；
       - 若 `parentAccountId === null`（待认领试课学员）：**显式调用 `add(holderAccountId, 'MONITOR', false)`**，确保班长在释放前 24h 收到站内临期催办卡（不发 Email）；
     - 新增 `case 'SKIPPED_TRIAL_LIMIT'`：调用 `add(holderAccountId, 'MONITOR', false)`，映射模板 `M2A_SKIPPED_TRIAL_LIMIT`；
     - 核查 `AutoRenewalReleaseService`（每 10 分钟扫描 `T24H_REMINDER` 与 `OVERDUE_RELEASED`）对 `order.parentAccountId === null` 正常传递 `holderAccountId` 不短路跳过。

---

#### 4.2.5 运营报表口径对齐（`ReportSourceMapper` & `ReportCalculators`）

- 现状核查：`ReportCalculators.ts:767` 当前将 `unclaimed_trial_expiring_ids` 置为空占位 `[]`；
- 在 `ReportSourceMapper.ts`（`unclaimedTrialSql` 同批查询）新增 `unclaimedTrialExpiringIds` 查询并接入 `ReportCalculators.ts`，严格复刻 M1A 30 天归档新口径：
  - 排除存在未结课 1v1 TS（`UNSCHEDULED` / `SCHEDULED`）或绑定在「正式开课」小班（`cs.status = 'ACTIVE' AND c.status = 'ACTIVE' AND c.deleted_at IS NULL`）的 `UNBOUND` 档案；
  - 以 `GREATEST(sp.created_at, COALESCE(sp.reactivated_at, sp.created_at), COALESCE(sp.last_trial_ts_settled_at, sp.created_at), COALESCE(latest_class_exit_at, sp.created_at))` 计算剩余天数，筛选距 `archiveDays`（默认 30 天）`<= 5` 天的档案 ID 填入 `unclaimed_trial_expiring_ids`；
- 班长个人报表口径保持不变（按 `trial_owner_monitor_id` / `holder_account_id` 统计，不调用 `buildMonitorDynamicAccessPredicate`）。

---

#### 4.2.6 API 契约与 Zod Schema 变动汇总

本迭代**不新增破坏性端点**，仅对既有端点放宽状态守卫、收紧脱敏与增补可选强提字段（向后 100% 兼容）：

| 端点 | 方法 | 鉴权 | 变更说明 |
| --- | --- | --- | --- |
| `/api/dream/v1/students/:id` | `GET` / `PATCH` | `requireRole(['admin', 'monitor', 'parent'])` | `UNBOUND` 学员对建档班长 + **动态关联班长**放行查看与资料编辑；无关联班长保持 `403` |
| `/api/dream/v1/students/:id/claim` | `POST` | `requireRole(['admin', 'monitor'])` | 保持仅建档班长本人或管理员可调（R2A） |
| `/api/dream/v1/classes/student-candidates` | `GET` | `requireRole(['admin', 'monitor'])` | 要求 `q.length >= 3`，结果纳入全校激活态 `UNBOUND`，仅返 `{ id, nickname, age, status }`（零 PII 明文） |
| `/api/dream/v1/classes/:id/students` | `GET` / `POST` | `requireRole(['admin', 'monitor'])` | `POST` 放行 `UNBOUND` 学员绑定，仅拦截 `ARCHIVED`；`GET` 成员列表增补 `studentStatus` |
| `/api/dream/v1/learning-progress/STUDENT/:id/**` | `GET`/`POST`/`PATCH`/`DELETE` | `requireRole(['admin', 'monitor', 'teacher', 'parent'])` | 放行 `UNBOUND`（与 `ACTIVE` 规则一致；老师禁 `DELETE`） |
| `/api/dream/v1/orders` | `POST` | `requireRole(['admin', 'monitor'])` | `UNBOUND` 支持 `forceSubmit: true` + `forceReason`（1–200 字）；保留 `trialMaxLessons` 校验；班长提交触发 R3A 管理员审计提醒 |
| `/api/dream/v1/orders/pre-schedule` & `PATCH /orders/:id/auto-renewal` | `POST` / `PATCH` | `requireRole(['admin', 'monitor'])` | 人工预排建单、编辑人工预排单与编辑自动续费单均支持 `UNBOUND` 强提改价 + `trialMaxLessons` 校验 + R3A 审计提醒 |

---

#### 4.2.7 前端适配清单（`dream-frontend` · 100% Tailwind CSS）

1. **`StudentDetailView.vue` & `StudentListView.vue`（红队补齐双页归属门禁）**：
   - `StudentDetailView.vue`：`canEditCourseware` 放宽为 `!isArchived.value && (isActive.value || isUnbound.value) && ...`，开放 `UNBOUND` 学员详情页的「在学课件管理」区块；
   - **高危按钮归属收紧（R2A）**：基于 `isTrialOwnerOrAdmin`（`props.role === 'admin' || profile.trialOwnerMonitorId === authStore.monitorProfileId`）同时收紧 **`StudentDetailView.vue`**（`canClaimByEmail` / `canArchive` / `canDelete` / `canReactivate`）与 **`StudentListView.vue:289`**（列表卡片 `[ 邮箱认领 ]` 按钮），确保动态关联非建档班长可编辑资料与课件，但不可见高危生命周期按钮（同时服务端做强校验）。
2. **`ClassManagementView.vue`（小班详情与绑定成员弹窗）**：
   - 按钮与提示文案更新为「绑定学员」（支持正式在读与待认领试课），候选列表与成员行按 `status` / `studentStatus === 'UNBOUND'` 渲染轻量 `[待认领]` 徽标；搜索框维持 `>= 3` 字符调用 `GET /api/dream/v1/classes/student-candidates`。
3. **`OrdersView.vue` / `CalendarView.vue` / `RenewalOrderEditSheet.vue`**：
   - 移除 `isSelectedTrial` 对强提改价复选框与原因输入框的隐藏/禁用逻辑；
   - 更新表单试课提示文案（删除「且实收积分必须等于应收积分」），仍保留 `1–{maxLessons} 节` 动态上限提示与自动收敛；
   - 2 合 1 快速录单弹窗保持不可改价不变。
4. **`TeacherNoteEditorSheet.vue`（老师首页 `[ 📚 进度备注 ]` 抽屉）**：
   - 核查并解除对 `UNBOUND` 学员的前端阻断提示（后端已放行 `ACTIVE | UNBOUND`），与正式学员一致支持 0 门起配与 1–5 门就地 `[ + 添加课件 ]`（仍物理隐藏 `[ 移除 ]`）。
5. **`i18n/index.ts`**：
   - 同步更新 `zh-CN` 与 `en-US` 文案（小班绑定说明、试课购课提示、新增错误码 `STUDENT_NOT_ACTIVE_FOR_CLASS`），严守 `docs/GLOSSARY.md` v1.5 中性术语规范。

---

## 5. 安全设计强制检查 (Security Considerations)

逐条对照 [TDD_STANDARDS.md §3](../TDD_STANDARDS.md#3-安全设计强制检查清单-security-checklist)：

1. **IDOR 与权限边界（R1A / R2A）**：
   - 所有接口的 `actor.accountId` / `actor.monitorProfileId` / `actor.teacherProfileId` 严格从已验签 JWT + 本地档案表解析，严禁信任请求体传入；
   - 跨班长操作 `UNBOUND` 学员实行三层强隔离：无关联班长仅可经 `>= 3` 字符精准搜索接口拉取最小脱敏字段（M1C 仅 `{ id, nickname, age, status }`；M2A/M3A 仅后四位联系方式），无法访问 M1A 详情/修改/变动日志；仅建档班长与动态关联班长可读写 M1A 资料与 1v1 课件；仅建档班长本人或管理员可执行通道一 Email 绑定、删除、手工归档与再激活。
2. **财务防黑箱审计（R3A）**：
   - 班长发起试课强提改价必经 `1–200 字` 原因校验、写 `dream.audit_logs`、并异步推送 `M2A_TRIAL_FORCE_SUBMIT_AUDIT` 至全体在任管理员，消除无家长监督的改价盲区。
3. **并发与事务原子性**：
   - 小班绑定继续使用 `classMapper.findByIdForUpdate` 互斥锁校验 `activeCount + 1 <= maxStudents`；
   - 30 天自动归档在 `executeTx` 内先 `findByIdForUpdate(studentId)` 再复核 5 项资产与活跃小班绑定，防止刚绑入小班同毫秒被凌晨跑批误归档；
   - 试课认领转正继续原子抢占 `WHERE id = $1 AND status = 'UNBOUND'`，杜绝并发双绑。
4. **零 PII 泄漏**：
   - 班长/管理员日常业务流（M2A/M3A/M4/M1C 成员列表）严禁暴露中文小名；
   - 小班 `Process Note` 隐私扫描自动覆盖已绑定的 `UNBOUND` 试课学员姓名与规范英文名；
   - 所有 `UNBOUND` 通知链路强制校验 `parentAccountId !== null`，杜绝向空值或错绑账号外发邮件。
5. **前端弹窗错误隔离与选人契约**：
   - 强提改价、小班绑定成员、课件配置均沿用 `DreamBottomSheet` / `DreamModal` / `DreamDrawerSelect` 及 `modalError` + `fieldErrors` 隔离，禁止输入 12 位内部 ID。

---

## 6. 风险与缓解措施 (Risks & Mitigations)

| 风险 | 影响 | 概率 | 缓解措施 |
| --- | :---: | :---: | --- |
| **R-01：自动续费为 `UNBOUND` 派发通知时因 `parentAccountId = null` 抛异常或静默丢失班长提醒** | 高 | 中 | 在 `AutoRenewalNotificationAdapter` 对 `parentAccountId === null` 显式分支：跳过家长构造 + 强制向 `holderAccountId` 生成站内卡；补充单测覆盖全部 5 类续费事件 |
| **R-02：试课学员绑入活跃小班后，凌晨自动归档跑批未锁行复核导致并发误归档** | 高 | 低 | `runDailyTrialExpiryBatch` 在 `executeTx` 锁住 `student_profiles` 行后执行 `hasActiveGroupClassMembership` 复核，并将 `findLatestClassExitAtByStudentIds` 纳入基准日 |
| **R-03：动态关联班长在前端 `StudentDetailView` 误看到 `[ 绑定家长 ]` / `[ 归档 ]` 按钮** | 中 | 中 | 后端 `StudentProfileService` 明确返回 `permissions` 能力位（区分 `isTrialOwnerOrAdmin` vs `canEditProfile`），后端与前端双端守卫 |
| **R-04：小班 `Process Note` 隐私扫描遗漏试课学员导致同学姓名外泄** | 高 | 低 | 核实隐私扫描查询 SQL 仅按 `class_students.class_id` 关联 `student_profiles`（不限 `sp.status = 'ACTIVE'`），补充含 `UNBOUND` 成员的隐私拦截单测 |
| **R-05：长期未认领试课生挂靠“待委任空壳小班”无限暂停 30 天归档** | 低 | 中 | 短期按 PRD 执行（任意「正式开课」小班均暂停），借助管理员「待委任小班置顶告警」人工清理空壳班，后续若出现堆积再按需收紧至阶段 ②/③ |

---

## 7. 测试策略 (Testing Strategy)

| 测试层级 | 目标包 | 必测核心场景 |
| --- | --- | --- |
| **单元测试 (DI `mockDb`)** | `dream-core` | ① `StudentProfileMapper` 动态关联包含 `UNBOUND` 1v1 课次/持课且排除无关联；② `StudentLifecycleService` 活跃小班暂停 30 天归档 + 退班/小班归档后以 `latestClassExitAt` 重算 30 天 + 归档/软删自动解绑小班；③ `ClassStudentService` 允许绑定 `UNBOUND`、拒绝 `ARCHIVED`、`ParentOpenClassService` 余位含 `UNBOUND`；④ `LearningProgressService` 放行 `UNBOUND` 1v1 课件、拒绝 `ARCHIVED`；⑤ `CourseOrderService` 3 入口放行 `UNBOUND` 强提改价 + `trialMaxLessons` 校验 + 2 合 1 快速录单仍禁改价 + 班长触发 R3A 管理员审计提醒（管理员不触发）；⑥ `AutoRenewalBatchWorkflow` + `AutoRenewalNotificationAdapter` 放行 `UNBOUND` 固定位自动续费、超上限跳过发 `SKIPPED_TRIAL_LIMIT`、跳过家长通知且必发资金持有人班长 |
| **路由与适配器集成测试** | `dream-backend` | ① `LearningProgressAuthAdapter` 对 `UNBOUND` 的老师新增/更新/禁移除与动态关联班长增删改；② `PATCH /students/:id` 动态关联班长可改、无关联班长 `403`、`POST /students/:id/claim` 动态关联非建档班长 `403`（R2A）；③ `GET /classes/:id/student-candidates` `<3` 字符拒绝、`>=3` 字符含 `UNBOUND` 且零 PII 明文；④ `POST /orders` 试课强提改价 `201` + 管理员 M4 审计通知 |
| **Worker 定时任务单测** | `dream-worker` | ① `weeklyMondayPipeline` 与 `dailyTrialExpiry` 装配正常注入 `ClassStudentMapper` / `SystemConfigService` / `AutoRenewalNotificationAdapter` |
| **前端单测与门禁** | `dream-frontend` | ① Jest 组件/规则测试（试课强提改价放行、试课详情课件区开放与高危按钮权限隐藏、小班绑人含试课生）；② `npm run audit:ui --workspace=@topeetop/dream-frontend`；③ `APP_ENV=test npm run build --workspace=@topeetop/dream-frontend` |

---

## 8. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 8.1 结构化日志与关键指标（`@topeetop/telemetry-core`）
- `TRIAL_ORDER_FORCE_SUBMIT_AUDITED`：记录 `{ orderId, studentProfileId, actorAccountId, expectedPoints, receivedPoints, adminRecipientCount, traceId }`；
- `TRIAL_EXPIRY_SKIPPED_ACTIVE_CLASS`：在 `runDailyTrialExpiryBatch` 汇总日志中输出跳过计数，监控是否存在异常飙升；
- `AUTO_RENEWAL_SKIPPED_TRIAL_LIMIT`：在 `weeklyMondayPipeline` 汇总日志输出超上限跳过的试课固定位数量；
- 所有日志严禁输出联系方式明文、Email 明文、Token 或密钥。

### 8.2 回滚预案（零 DDL · 分钟级无损回滚）
- 由于本期**零数据库结构变更**且所有新数据行均100%符合既有表约束（`dream.class_students`、`dream.learning_progress`、`dream.course_orders`、`dream.notifications`），若线上出现异常：
  1. 直接将 `dream-backend`、`dream-worker`、`dream-frontend` 回滚至上一稳定 Tag 镜像即可立即恢复旧门禁；
  2. 回滚期间已落盘的试课生课件记录、小班绑定记录与已创建强提改价购课单均为合法存量数据，不会导致旧版本服务崩溃或读取失败（旧版本对 `UNBOUND` 课件与小班绑定表现为只读可查，待修复发布后无缝恢复写入）。

---

## 9. 实施计划 (Implementation Plan · 适配 SDD 拆单)

按风险与依赖顺序拆分为 **4 个独立任务**，全部按 `subagent-driven-development` 执行（实施子代理 + 独立 Reviewer 复核）：

| 任务 | 负责范围 | 关键交付与验证 |
| :---: | --- | --- |
| **Task 1（Core · 学员/小班/课件/报表）** | `dream-core`：`StudentProfileMapper`、`ClassStudentMapper`、`StudentProfileService`、`StudentLifecycleService`、`ClassStudentService`、`LearningProgressService`、`ReportSourceMapper` 及单测 | 动态关联扩权、30 天归档暂停与 `latestClassExitAt` 重算、试课池分组、小班绑试课生、1v1 课件放行、报表预警同步；`dream-core` build + unit tests 全绿 |
| **Task 2（Core · 订单强提/审计模板/自动续费）** | `dream-core`：`CourseOrderService`、`AutoRenewalBatchWorkflow`、`AutoRenewalNotificationAdapter`、`M4B` 模板（`M2A_TRIAL_FORCE_SUBMIT_AUDIT`、`M2A_SKIPPED_TRIAL_LIMIT`）及单测 | 3 入口强提改价、R3A 管理员审计提醒、R5B 试课固定位自动续费与静默跳家长；`dream-core` build + unit tests 全绿 |
| **Task 3（Backend & Worker · 适配器/路由/装配）** | `dream-backend`：`LearningProgressAuthAdapter`、相关 Controllers/Routes/Composition Root（含 `trialForceSubmitAuditPort` 与详情 `permissions` 位、候选搜索含 `UNBOUND`）及集成测试；`dream-worker`：`autoRenewal.composition.ts` / `dailyTrialExpiry` 装配与单测 | 后端路由集成测试 + `dream-backend` & `dream-worker` build 全绿 |
| **Task 4（Frontend · 视图/抽屉/文案）** | `dream-frontend`：`StudentDetailView.vue`、`StudentListView.vue`、`ClassManagementView.vue`、`OrdersView.vue`、`CalendarView.vue`、`RenewalOrderEditSheet.vue`、`TeacherNoteEditorSheet.vue`、`i18n/index.ts` 及 Jest 测试 | `audit:ui` 全绿 + Jest 全绿 + `APP_ENV=test` build 全绿；全量收尾 `npm run core:check` 与 `npm run docs:check` |

---

## 10. 本地架构与选型自检表 (TDD Standards Self-Check)

| 检查项 | 合规状态 | 举证说明 |
| --- | :---: | --- |
| 前置 PRD 已封板并完成红队评审 | ✅ | 已完成 9 份 PRD 修订与红队 `R1A/R2A/R3A/R4/R5B` 封板，并通过 `npm run docs:check` |
| 官方技术选型无私自替换 | ✅ | 沿用 Fastify + Zod、PostgreSQL + `DatabaseService`、`cron-scheduler` + `dream-worker`、`NotificationCenterService` + SSE、Vue 3 + Tailwind CSS |
| SQL 100% 收敛于 `dream-core` `*Mapper` + 显式 `dream.` 前缀 | ✅ | 全部 SQL 变动收敛于 `StudentProfileMapper`、`ClassStudentMapper`、`ReportSourceMapper`，无自建连接池、无 `SERIAL`/36 位 UUID |
| 数据库迁移与索引核查 | ✅ | 零 DDL 变更；新增查询复用既有索引 `idx_class_students_student (student_profile_id, status, class_id)` |
| 异步与通知遵循 Post-Commit + M4/Delivery 边界 | ✅ | R3A 审计提醒与 R5B 续费提醒均在事务提交后经 `NotificationCenterService` 派发，无进程内 `node-cron`/`setInterval` |
| 安全防线（IDOR / PII 脱敏 / 防黑箱 / 并发锁）完备 | ✅ | R1A 防权限倒挂、R2A 锁定通道一与高危动作、R3A 强提改价发管理员审计卡、`FOR UPDATE` 防归档/满员并发竞态 |
| 无英文以外硬编码进入 `dream-core` | ✅ | `dream-core` 仅抛出英文 `ApiError` + 大写错误码；双语文案归口 `M4B locales/*.json` 与前端 `i18n/index.ts` |
| 回滚预案与 SDD 拆单可执行 | ✅ | 零 DDL 支持分钟级镜像回滚；4 个独立任务可直接驱动 `subagent-driven-development` |
