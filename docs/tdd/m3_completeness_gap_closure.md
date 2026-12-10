# 技术设计文档 (TDD) — M3 排课 / 请假考勤 / 代课 完整性缺口修复 (Gap Closure)

| 字段 | 值 |
|---|---|
| Tech Lead | Lyon |
| Team | Lyon |
| 关联 PRD | `docs/prd/m3d_course_scheduling.md`、`docs/prd/m3b_attendance_substitution.md`、`docs/prd/m3a_calendar_grid.md` |
| 关联 TDD | `docs/tdd/m3a_m3d_calendar_and_scheduling.md`、`docs/tdd/m3b_attendance_and_substitution.md` |
| 状态 | Draft |
| Created / Updated | 2026-12-10 |

---

## 1. 上下文与业务背景 (Context)

M3（排课 M3D、日历 M3A、考勤/请假/代课 M3B）的 PRD 与 TDD 已封板，核心 Service/Mapper/迁移/前端骨架均已落地，相关单测全绿（dream-core 61、backend 12、worker 5、frontend 23）。但一次代码级审计（PRD AC 逐条对照 + 源码追踪）发现：**骨架齐、装配缺、生命周期边断裂、部分前端契约错位**，导致多条 AC 无法端到端验收。本 TDD 只规划「缺口修复」，不复述既有 M3 架构（见上方关联 TDD）。

## 2. 问题定义 (Problem Statement)

### 审计结论（三子域）

| 子域 | 端到端可用度 | 根因 |
|---|---|---|
| M3D 排课 | ~50% | HOLD 全链路运行时断开、小班冲突语义反了、Step2 不做学员侧冲突、超节数不即时拦截 |
| M3B 请假考勤 | ~35–40% | 归属/通知端口零注入、老师旷课不退池、授课历史契约断裂 |
| M3B 代课 | ~40–50% | 候选池端口零实现（筛师生产必 503）、工单生命周期断裂、M4 通知全缺 |

### 四类共同根因

1. **组合根可选端口未装配**：`dream-backend/src/app.ts` 只注入结算/排课 Hold 端口，M3B/M3D 的 `orderDeductionPort`、`candidateTeacherPoolPort`、`teacherOwnershipPort`、`notificationPort`、`teacherNotesPort` 等全部缺失；控制器回退 `new Service()` 后端口为 `undefined`。
2. **worker 自动续费/HOLD 三任务空跑**：`dream-worker/src/index.ts` 未注入 `pollLeaveAndHoldPort`/`renewalReminderPort`/`weeklyMondayPipelinePort`（出单算法本身按 TODO「A 类」独立立项，本 TDD 只接线）。
3. **通知/归属/候选池/备注四类 Port 零实现**：全仓无 `implements M4AttendanceNotificationPort / CandidateTeacherPoolPort / TeacherOwnershipQueryPort / TeacherNotesPort` 的产物（仅测试 mock）。
4. **测试过度 mock**：后端路由测试整体 mock service，掩盖装配缺失。

### 原审计之外，本次复核补充的缺口（子代理未覆盖）

1. **前端错误码映射缺 2 个 503 码**：`CANDIDATE_POOL_NOT_READY`（`SubstitutionService.ts:234`）、`GUARD_NOT_READY`（`ScheduleHoldPort.ts:55`）未在 `dream-frontend/src/utils/apiError.ts` 映射（对照 `SETTLEMENT_GUARD_NOT_READY` 已在 `:86`）。筛师 503 时用户见原始英文码而非 i18n 文案。
2. **通知受控标签须复用既有字典、零新增**：`CONTROLLED_NOTIFICATION_TAGS` 已有 `LESSON_CHANGE / SCHEDULE_CONFLICT / ATTENDANCE_ALERT / RENEWAL_REMINDER`（`ControlledTagRegistry.ts:9-20`）。通知适配器必须走 `assertControlledTag` 复用，代课/请假/考勤 → `ATTENDANCE_ALERT` 或 `LESSON_CHANGE`，冲突告警 → `SCHEDULE_CONFLICT`，严禁自造自由标签。
3. **归属端口缺失导致权限判定失真（非单纯 fail-closed）**：`ownerMonitorId=null` 时 `CrossMonitorRescueGuard` 的「本人归属」快路径永不命中 → `>=3h` 本人正常操作（请假/挪位/换人）被误判跨组而拒（fail-closed）；`<3h` 救援动作一律标 `isCrossGroupRescue=true` → 经办记录与 M4 知会错发原负责方（标注/通知层 fail-open）。接线后须加正反双向权限测试。
4. **`>=24h` 归因未强制单选（schema 层）**：`OneStepSubstitutionSchema` / `AssignSubstitutionSchema` 的 `attribution` 为 optional（`attendance.types.ts:78,86`），`SubstitutionService.ts:490` 缺省静默 `TEACHER_REASON`，违反 AC-3B-06「必填单选」。
5. **cron 部署配置已就绪，缺口仅在 worker bootstrap 注入**：`deploy/cron-scheduler/cron-jobs.json` 已登记 3 个任务（`:64,79,154`），`JobRegistry` 也已注册；唯一缺口是 `index.ts` 未注入 port 实现。
6. **通知合并/幂等 dedupKey**：AC-3B-06「同事务只写 1 条汇总、各受影响方各 1 条合并通知」需显式 dedupKey 防重放，接线时须一并落地。
7. **授课历史结算徽标缺后端字段**：AC-3B-20 需要 `status`（结算归属）+ `completedAt` + M5B 周单 id 穿透，后端 `TeacherHistoryService` 当前无这些字段。
8. **治理与版本联动门禁**：全程 SDD 台账（风险档位/实施复核次数）；dream-core 改动后 `core:check`/`core:sync`；新建 `refactor/m3-port-wiring` 分支，禁止直接大规模提交 `main`。
9. **测试后门与脱敏红线**：新适配器若透出 Email/微信二维码，须按 `TDD_STANDARDS §3` 第 5/6 项脱敏与私有桶；任何 mock Header 仅 `NODE_ENV=test`。

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)

**P0（先做）**：组合根接线 + 集成回归。
**P1**：老师旷课退池、代课工单生命周期、小班冲突语义、授课历史 DTO 对齐、家长端门槛与 3h 自助。
**P2**：请假交接落库、经办记录筛选、入口矩阵、检索长度、测试补齐。

### 3.2 范围外 (Out of Scope)

- 自动续费出单算法本身（多数决/逾期截点/`computeOverdueCancelAt`）——保持 TODO「A 类」独立立项，本 TDD 只接 worker 端口并复用 `ScheduleHoldService`。
- 不新增业务规则、不改变 PRD 口径；小班冲突按 PRD AC-3D-23 现文（放行 + 告警）修复。

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 跨模块 Port 契约与新增适配器清单

全部归位 `dream-backend/src/adapters/`，遵循「业务源码走 `subagent-driven-development`」路由；复用既有 Mapper（`dream-core/src/db/*`），适配器零 SQL。

| 新增适配器 | 实现的 Port | 依赖 Mapper / Service | 说明 |
|---|---|---|---|
| `CandidateTeacherPoolAdapter` | `CandidateTeacherPoolPort` | `TeacherProfileMapper` + `PriceTierMapper` / `TeacherPriceScheduleMapper` | `listActiveTeachers` / `listActivePriceTiers` |
| `AttendanceOwnershipAdapter` | `TeacherOwnershipQueryPort` / `ClassOwnershipQueryPort` / `StudentOwnershipQueryPort` | `TeacherProfileMapper` / `ClassMapper` / `StudentProfileMapper` | 归属判定（修复根因 3） |
| `M4AttendanceNotificationAdapter` | `M4AttendanceNotificationPort` | 已装配 `NotificationCenterService` | 复用受控标签 + dedupKey（补充 2/6） |
| `SchedulingNotificationAdapter` | `SchedulingNotificationPort` | `NotificationCenterService` | 小班冲突告警 / 跨组临时代约知会 |
| `TeacherNotesAdapter` | `TeacherNotesPort` | `LearningProgressService` + `StudentProfileMapper` | 进度/学生备注落库 + 变动日志 |
| `OrderDeductionAdapter` | `OrderDeductionPort` | `CourseOrderService`（事务方法） | `checkActiveAutoRenewalOrders` / `cancelOrderWithClient` |
| `ClassScheduleAdapter` | `ClassSchedulePort` | `ClassMapper` | `syncFirstScheduledAt` |

### 4.2 组合根装配（`dream-backend/src/app.ts` + `dream-worker/src/index.ts`）

- `app.ts` 显式构造并注入 `SchedulingEngineService`（补 `orderDeductionPort`、`classSchedulePort`、`notificationPort`）、`AttendanceService`、`LeaveAndRescheduleService`、`TeacherHistoryService`、`SubstitutionService` 的全部端口；删除控制器内 `new Service()` 静默回退无端口实例的路径，改为构造即断言。
- `dream-worker/src/index.ts` 保持 `substitutionService` 注入（超时释放可用）；`pollLeaveAndHoldPort` / `renewalReminderPort` / `weeklyMondayPipelinePort` 的真实实现随 TODO「A 类」独立立项，Phase 0 不伪造空实现。
- 新增集成回归：`buildApp()` 后断言关键端口 `isReady()`；`GET /substitution/candidates` 不再 503；班长 `>=3h` 请假成功且 `isCrossGroupRescue=false`。

### 4.3 关键业务缺陷修复方案

1. **老师旷课退池（`AttendanceService.ts:257-328`）**：`TEACHER_ABSENT` 分支补 `unscheduleToPool` + 排除次日 02:00 自动结课；M5 不计薪（复用 `TimeslotMapper` 退池方法 + `DailyCloseLessonService` 守卫）。
2. **代课工单生命周期**：`SubstitutionTicketMapper` 新增 `markFulfilled`；`DailyCloseLessonService` 结课联动置 `FULFILLED`；指派后关闭请假单 / deactivate 请假槽；`LEAVE_ONLY` 分支创建 `TeacherLeaveRequest`（`SubstitutionService.ts:591-645`），使 AC-3B-13 混态收敛可达。
3. **小班冲突语义（`SchedulingEngineService.ts:558`）**：小班成员冲突仅「记录 + 经 `SchedulingNotificationPort` 告警」，不阻断整班（对齐 AC-3D-23）；1v1 侧对已绑小班仍禁选。
4. **Step2 学员冲突投影**：`computeFourWeekPlans` 增加学员已排 1v1 / 已绑小班 / HOLD 的周冲突输入，冲突周标 `冲突待补` 而非整批失败；选格时即时校验剩余节数（`CalendarView.vue:583-599`）。

### 4.4 授课历史 DTO 契约对齐（后端补齐，前端不动）

后端 `TeacherHistoryService` 的 `TeachingHistoryCard` 补齐前端期望字段：`groupKey / startSlot / endSlot / slotCount / timeslotIds / primaryTimeslotId / studentProfileId / status / isEditable / completedAt / studentNote / processNote`（对齐 `dream-frontend/src/api/attendance.ts:144-161`）；新增结算归属徽标字段（`settlementWeek` / `settlementStatus`）与 M5B 周单穿透，用于 AC-3B-20。备注保存经 `TeacherNotesPort` 落库；归档/解散 `isEditable=false`。

### 4.5 通知受控标签复用（零新增）与错误码补齐

- 通知适配器只使用 `CONTROLLED_TAG_REGISTRY` 既有标签；前端 `apiError.ts` 补 `CANDIDATE_POOL_NOT_READY`、`GUARD_NOT_READY` 两个 503 码映射 + i18n 文案。

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险 | 影响 | 概率 | 缓解 |
|---|---|---|---|
| 归属端口接线后权限语义反转 | 越权操作或误拒 | 中 | 接线同步加正反双向权限测试（补充 3） |
| 老师旷课退池破坏 M5 结算冻结 | 已入账课次被误退 | 中 | 复用 `SettlementFreezeCheckPort` 共享锁，冻结课次拒绝退池 |
| 工单 FULFILLED 与 02:00 结课竞态 | 已履约工单误取消 | 中 | 同一 `executeTx` + `FOR UPDATE`，幂等重入 |
| 小班冲突改为放行后漏告警 | 家长/班长不知情冲突 | 中 | `SchedulingNotificationAdapter` 落盘后同事务/afterCommit 派发 |
| 通知合并去重缺失 | 重复骚扰 | 高 | dedupKey + 单次操作单条汇总 |
| 后端 DTO 补齐破坏既有前端类型 | 编译失败 | 低 | 前端 `api/attendance.ts` 类型同步更新，`vue-tsc --noEmit` 门禁 |

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

> 每任务按 GEMINI.md §3 记 SDD 台账；「调起 skill」列遵循 CLAUDE.md §1/§5 路由。

| # | 任务 | 调起 skill / 门禁 | 风险档 |
|---|---|---|---|
| 0.1 | 新增 7 个适配器 + 单测（`mockDb` DI，零 SQL 在适配器） | `subagent-driven-development`（实施 + Reviewer + 补单测 + `npm test`/`npm run build --workspace=@topeetop/dream-core` 与 `dream-backend`） | 高（跨包契约） |
| 0.2 | `app.ts` / `worker index.ts` 装配全端口；删控制器静默回退；集成回归（`buildApp` 端口 `isReady` + `candidates` 非 503） | `subagent-driven-development`；worker 需 `npm test --workspace=@topeetop/dream-worker` | 高（权限/资金） |
| 0.3 | 前端 `apiError.ts` + i18n 补 `CANDIDATE_POOL_NOT_READY`/`GUARD_NOT_READY` | `subagent-driven-development`；改 Vue/i18n 前读 `DESIGN.md` §7/§8 + `GLOSSARY.md`；收尾 `npm run audit:ui --workspace=@topeetop/dream-frontend` | 低 |
| 0.4 | dream-core 改动后版本联动；新 `.ts` 版权头 | `npm run core:check` →（有变）`npm run core:sync`；`copyright-guard` | — |
| 1.1 | 老师旷课退池 + 排除 02:00 结课 + M5 不计薪 | `subagent-driven-development` | 高（状态机/资金） |
| 1.2 | 代课工单 `markFulfilled` + 02:00 联动 + 派单关请假单 + `LEAVE_ONLY` 建请假单 | `subagent-driven-development` | 高（状态机） |
| 1.3 | 小班冲突语义 + Step2 学员冲突投影 + 选格上限 | `subagent-driven-development`；前端改 `CalendarView` 等前读 `prototype/*.html` 对应页 | 高（资金/交互） |
| 1.4 | 授课历史后端 DTO 补齐 + 结算徽标 + 备注端口 + 归档只读 | `subagent-driven-development` | 高（跨模块契约） |
| 2.1 | 家长端 `<24h/<3h` 置灰 + 班长二维码 + 老师请假后 3h 分窗自助 | `subagent-driven-development`（Vue 门禁同上） | 中 |
| 2.2 | 请假交接落库（M1A/M1E 同事务 + 2000 上限） | `subagent-driven-development` | 中 |
| 2.3 | 经办记录服务端筛选/分页/穿透 | `subagent-driven-development` | 中 |
| 2.4 | 入口矩阵（待办卡跳排课 / 立即排课 / M2A 改期） | `subagent-driven-development`；交互变化先 `prototype` 派发 `Prototype-Designer` | 中 |
| 2.5 | 检索最小长度 1–2 + A–Z 联动 | `subagent-driven-development` | 低 |
| 3.1 | 补 AC 覆盖；后端路由去整体 mock；`buildApp` 真实装配断言 | `subagent-driven-development`；`npm test --workspace=@topeetop/dream-backend` | 高 |
| 3.2 | 分支 + 提交（Conventional Commits）+ 收尾 | 建 `refactor/m3-port-wiring`；`git-master`（先 `core:check`）；`npm run docs:check` | — |

**每阶段收尾门禁**：`npm run build --workspace=...` / `npm test --workspace=...`（禁止 `npm --workspace=... run`）；前端 `audit:ui`；本地验证后 `lsof -ti :PORT | xargs kill -9` 释放端口。

## 7. 生产就绪性 (Production Readiness)

### 7.1 安全与权限合规（`TDD_STANDARDS §3` 九项映射）

- IDOR：归属判定一律取 JWT `request.user.id` + 归属 Mapper 核验，禁止信任请求体 `accountId`；接线后补正反双向权限测试（修复根因 3）。
- 高危二次验活：代课指派/撤销/换人保留 `verifyActiveAccount`。
- 并发防重放：排课/HOLD/结课/代课全部 `executeTx` + `FOR UPDATE`；前端 Token 刷新走单通道互斥队列。
- 测试后门：mock Header 仅 `NODE_ENV=test`。
- 脱敏：新适配器透出 Email/二维码按 §3 第 5/6 项脱敏 + 私有桶短时效签名。
- 账号反查：`requireRole('admin')`。
- DB 迁移门禁：本 TDD 若新增 config 参数（如 `auto_renewal_urgent_remind_hours`）需新 `migration_v0xx.sql` + `database-ops` 落库校验。
- 弹窗报错隔离：`modalError` + `parseApiFormError`；选人走 `DreamDrawerSelect`/Email 查验，禁填内部 12 位 ID。

### 7.2 可观测性与回滚

- 新增 `isCrossGroupRescue`、`crossTierMarked`、通知 dedupKey 进入 operation_records 与日志。
- 回滚：以「组合根接线」为最小可回滚单元；若出现权限回归，仅回退 `app.ts` 端口注入，业务代码不回退。

## 8. 本地架构规范自检表 (Local Compliance Checklist)

- [ ] SQL 仅 `dream-core/src/db/*Mapper.ts`；适配器/Service/Controller 零 SQL；Mapper 继承 `BaseMapper` + `constructor(db?)`。
- [ ] 单 Schema `dream.` 显式前缀；12 位短 ID `generateShortUuid`；零 `SERIAL`/36 位 UUID。
- [ ] `dream-core` 零中文；统一英文 `ApiError` + 大写 ErrorCode。
- [ ] 通知只走 `CONTROLLED_TAG_REGISTRY` 既有标签（`assertControlledTag`）。
- [ ] 前端 100% Tailwind；复用 `components/ui/*`；禁用视图内手写 `fixed inset-0`。
- [ ] 异步任务统一 `dream-worker` + TaskRelay，零进程内 `node-cron`。
- [ ] 单测 DI `mockDb`，严禁模块级劫持连接。

## 9. 待确认问题 (Open Questions)

1. **`>=24h` 归因必填的 schema 收紧**：改为必填后，旧前端若未传 `attribution` 会 400，需与前端 `M3bActionDrawerContent` / `TodayDispatchCellSheet` 同步发版（建议同一 SDD 任务内完成）。
2. **授课历史结算徽标字段来源**：`settlementWeek`/`settlementStatus` 由 M5B `TeacherSalaryReport` 派生，需与 M5 TDD 口径对齐（只读穿透，不复制状态机）。
3. **Step2 学员冲突投影的数据来源**：学员已排 1v1/小班/HOLD 需一次性查询接口，是否复用 `CalendarGridService` 已有聚合，避免重复 SQL。
