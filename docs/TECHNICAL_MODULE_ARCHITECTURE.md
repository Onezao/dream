/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Dream 技术模块划分与 PRD-to-TDD 映射架构基准 (Technical Module Architecture)

| 元数据项 | 说明 / 内容 |
|---|---|
| **文档定位** | 全栈技术模块边界、PRD-to-TDD 映射矩阵、`dream-core` 无环分层 DAG 与四端物理映射基准 |
| **文档状态** | 已定稿 (Approved Baseline) |
| **关联核心规范** | [BUSINESS_RULES.md](./BUSINESS_RULES.md) ｜ [system_modules_overview.md](./system_modules_overview.md) ｜ [TDD_STANDARDS.md](./TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](./CODING_STANDARDS.md) ｜ [PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md](./PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md) |
| **创建与更新日期** | 2026-12-01 (经架构评审与 PRD 对齐定稿) |

---

## 1. 设计哲学：为什么 TDD 不与 PRD 机械 1:1 对应？

PRD（`docs/prd/*.md`）与 TDD（`docs/tdd/*.md`）服务的视角不同，因此**不应机械地 1:1 死板对应**，而应采用 **「业务域主干对齐 + 强耦合状态机合并（N:1）+ 横切底座独立成篇」** 的混合映射策略：

| **对比维度** | **PRD (`docs/prd/*.md` · 14 份)** | **TDD (`docs/tdd/*.md` · 12 份 = 10 业务 + 2 横切)** |
|---|---|---|
| **拆分轴心** | 按**用户角色、页面入口、业务菜单**拆分（服务产品评审与交互原型对齐） | 按**核心数据库表、事务/行锁边界、领域服务内聚与基础设施复用**拆分（服务工程落地与单测） |
| **合并典型** | `m3a`（网格视图）与 `m3d`（排课工作台）按“看课 vs 排课”拆成 2 份 PRD；`m2a` 与 `m2b` 按正/逆向拆成 2 份 PRD；`m5a` 与 `m5b` 按班长/管理员看板拆成 2 份 PRD | `m3a + m3d` 共享 `dream.timeslots` 核心表、7 色 DTO、4 周锚点与 `SELECT ... FOR UPDATE` 并发锁；`m2a + m2b` 共享购课与清退切片账本；`m5a + m5b` 共享周一串联跑批与双重财务冻结守卫 |
| **独立横切典型** | S3 上传分散在 M0A/M1A/M1B/M1E/M2A/M2B/M5A；Pattern D 离线游标同步分散在 M2B/M3B；SSE 红点分散在 M0/M4 | 技术上属于同一套基础设施能力（如已落地的 [m0_m4_realtime_badges_and_sse.md](./tdd/m0_m4_realtime_badges_and_sse.md) 与公共底座 `infra_shared_foundations.md`），必须统一契约避免重复设计 |

---

## 2. 14 份 PRD → 12 份 TDD 映射全景矩阵

全系统现存 **14 份业务 PRD** 收敛为 **12 份可执行 TDD 文档**（10 份业务主干 TDD + 2 份横切底座/专项 TDD；当前 2 份已落地 + 5 份方案已定稿 + 5 份待编写）：

| 序号 | TDD 文件 (`docs/tdd/`) | 关联 PRD (`docs/prd/`) | 映射模式 | 核心技术管辖边界与 DDL 主表 | 当前状态 |
|---:|---|---|---|---|---|
| 1 | [m0a_auth_and_roles.md](./tdd/m0a_auth_and_roles.md) | [m0a_auth_and_account.md](./prd/m0a_auth_and_account.md) | `1 : 1` | `@topeetop/auth-core` 挂载、JWKS 验签、`IdentityContextService`（整点分钟角色缓存）、唯一「永久主管理员」治理、账号注销防线；主表：`admin_accounts`、`user_preferences`、`audit_logs` | ✅ 代码与单测已落地 |
| 2 | [m0_m4_realtime_badges_and_sse.md](./tdd/m0_m4_realtime_badges_and_sse.md) | [m0_workspace_and_home.md](./prd/m0_workspace_and_home.md) + [m4_notification.md](./prd/m4_notification.md) | `N : 1` (横切) | `@topeetop/sse-core` (`SseHub` + `DbPollerManager`) 60s 轻量变更信令总线、`GET /api/dream/v1/me/home-badges` 聚合接口、`<3h` TaskRelay 跨阈唤醒 | ✅ 基线已定稿 |
| 3 | [infra_shared_foundations.md](./tdd/infra_shared_foundations.md) | *横跨 M0–M5 公共能力* | `横切底座` | S3 预签名 PUT/GET 私有鉴权与 WebP 压缩管道、PWA Pattern D `(created_at, id)`/`(updated_at, id)` Keyset 增量同步引擎、`system_configs` 整点分钟缓存、全局 4 周轮次锚点计算器、`audit_logs` 写入器 | ✅ 方案已定稿 |
| 4 | [m0_workspace_shell.md](./tdd/m0_workspace_shell.md) | [m0_workspace_and_home.md](./prd/m0_workspace_and_home.md) | `1 : 1` | 四角色工作台路由物理隔离与 4-Tab 骨架、首页聚合 BFF（家长信息流 / 班长紧急待办 / 老师 6+6 / 管理员总览）、ClassIn 二维码扫码灯箱、法律合规占位页 | ✅ 方案已定稿 |
| 5 | [m1a_student_profile.md](./tdd/m1a_student_profile.md) | [m1a_student_profile.md](./prd/m1a_student_profile.md) | `1 : 1` | 多孩档案解耦与 10 上限、`NicknameHelper`（`AliceZ12` 锁定与反解析）、待认领试课双通道认领与 30 天归档、`Student Note` 乐观锁、`StudentAssetCheckPort`；表：`student_profiles`、`student_profile_status_logs`、`student_claim_guards` | ✅ 方案已定稿（含 V0 骨架） |
| 6 | [m1b_teacher_and_monitor.md](./tdd/m1b_teacher_and_monitor.md) | [m1b_teacher_profile.md](./prd/m1b_teacher_profile.md) | `1 : 1` | 班长委任/1:1 强绑定/改绑与离职双防线、老师多媒体履历、**全局老师价位字典与预约定时调价（锁定下轮首日）**、**2 色常规可约时段模板**、老师离职四防线；表：`monitor_profiles`、`teacher_profiles`、`price_tiers`、`teacher_price_schedules`、`teacher_weekly_templates`、`staff_status_logs` | ✅ 方案已定稿（含 V0 骨架） |
| 7 | [m1c_m1e_classes_and_courseware.md](./tdd/m1c_m1e_classes_and_courseware.md) | [m1c_classes.md](./prd/m1c_classes.md) + [m1e_courseware.md](./prd/m1e_courseware.md) | `2 : 1` | **M1C**：1vN 小班实体、建班双轨锁定（待委任开单放行/排课阻断）、正式学员轻量绑定与 `Process Note` 隐私扫描、提前解散跨实体编排接口；**M1E**：课件库与分级样图、1v1/小班在学课件与进度更新；表：`classes`、`class_students`、`coursewares`、`courseware_levels`、`learning_progress` | ✅ 方案已定稿 |
| 8 | [m2_orders_and_deductions.md](./tdd/m2_orders_and_deductions.md) | [m2a_course_orders.md](./prd/m2a_course_orders.md) + [m2b_refund_orders.md](./prd/m2b_refund_orders.md) | `2 : 1` | **M2A**：1v1 多价位防呆校验、尾差吸收算法、TS 原子裂变、同家庭课次划转、固定位/小班周一 `08:30` 自动续费与 `已传凭证待核` 豁免、保留 `0.125` 软参考额度（零硬拦截）；**M2B**：1v1 课次清退双要素盲输、兜底 `72h` 异议复核、小班解散伴生清退；表：`course_orders`、`course_order_items`、`credit_deductions`、`credit_deduction_order_slices` | ✅ 方案已定稿 |
| 9 | [`m3a_m3d_calendar_and_scheduling.md`](./tdd/m3a_m3d_calendar_and_scheduling.md) | [m3a_calendar_grid.md](./prd/m3a_calendar_grid.md) + [m3d_course_scheduling.md](./prd/m3d_course_scheduling.md) | `2 : 1` | `dream.timeslots` 核心状态机与 `slot_overrides`、`schedule_batch_tasks` DDL；动态时间窗裁剪、7 色 DTO 计算、小班专属周课表与今日调度双视角、M3D 空闲大盘与 4 周批量排课（模板+逐周调整）、`SELECT ... FOR UPDATE` 并发防超卖锁与 `HOLD`/`G-HOLD` 释放（含周一 `01:00 UTC+8` 清场） | ✅ 方案已定稿 |
| 10 | [`m3b_attendance_and_substitution.md`](./tdd/m3b_attendance_and_substitution.md) | [m3b_attendance_substitution.md](./prd/m3b_attendance_substitution.md) | `1 : 1` | 家长 `24h/3h` 门槛与班长不锁、`<3h` 跨班长急救驰援、直接【更换实际上课学员】（财课分离）、一步代课/仅请假与老师请假单、考勤门禁与双视角渲染、授课历史补录；表：`teacher_leave_requests`、`substitution_tickets`、`attendance_anomalies`、`operation_records`、`entity_state_logs` | ✅ 方案已定稿 |
| 11 | [`m4_notification_center.md`](./tdd/m4_notification_center.md) | [m4_notification.md](./prd/m4_notification.md) | `1 : 1` | `dream.notifications` 主表（90/180 天清理）、视角隔离与三种卡面（浅红/浅黄/中性）、受控标签、60s 防重与已读/未读交互、关键触发即时邮件（`DeliveryClient` fire-and-forget 直发，无 30min 未读补发）；表：`notifications` | ✅ 方案已定稿 |
| 12 | [`m5_settlement_and_reconciliation.md`](./tdd/m5_settlement_and_reconciliation.md) | [m5a_transfer_collection.md](./prd/m5a_transfer_collection.md) + [m5b_weekly_settlement.md](./prd/m5b_weekly_settlement.md) | `2 : 1` | **M5A**：02:00 结课跑批、双重冻结保护与异常未上课回退补生（区分老师责任/平台故障）、离职一键移交、周一 `03:30`/`08:00` 周转账单归集（永久主管理员终审）；**M5B**：周一 `03:00` 老师周课酬单（只出节数，永久主管理员双轨手工单价试算 + 差额调整项，无平台工具费单）；表：`transfer_orders`、`transfer_order_items`、`teacher_salary_reports`、`teacher_salary_items`、`salary_adjustments` | ✅ 方案已定稿 |

> [!NOTE]
> 注：全架构总计 **12 份文档**（10 份业务 TDD + 2 份横切专项 `m0_m4_realtime_badges_and_sse.md` 与 `infra_shared_foundations.md`）已全部评审定稿，可按 §6 实施计划推进编码与迁移落地。

---

## 3. 已淘汰规则清洗声明（严禁进入后续 TDD）

以下规则在早期文档中存在过，但在最新 [BUSINESS_RULES.md](./BUSINESS_RULES.md) 与各子 PRD 中**已被明确废止**，编写任何 TDD 与代码时**严禁复现**：
1. ❌ **12.5% 请假次数硬拦截与急病特批通道 B**：已取消硬拦截（M2A 仅保留 `0.125` 非阻断软参考提示）。
2. ❌ **平台周工具费单、小班固定工具费 (`Max×6`) 与小班分成/盈余计算器**：小班按主理人录入单节待上交积分全额上交；建班与 TS 快照移除老师课酬单价字段，统一归口 M5B 永久主管理员当期手工双轨试算。
3. ❌ **M4 一二三级数字分级、30 分钟未读自动补发 Email 与防刷合并队列**：已收敛为“端内小红点列表（三种语义卡面）+ 关键触发即时邮件”能力底座。
4. ❌ **独立 M1D 留言板（公开/内部双权限表）与独立 M3C 课程转让审批单**：已收敛为纯文本 `Student Note` / `Process Note` 字段，以及【更换实际上课学员】与【同家庭课次划转】。

---

## 4. `dream-core` 无环分层架构 (DAG · 杜绝循环依赖)

依据 [CODING_STANDARDS.md §1.2](./CODING_STANDARDS.md#12-跨包引用准则与依赖红线)“禁止循环依赖”与“SQL 仅限 `src/db/*Mapper.ts`”红线，`@topeetop/dream-core` 采用 **6 层严格单向依赖架构**：

```mermaid
flowchart TB
    subgraph L0["L0 · 数据访问层 dream-core/src/db/ (一表一 Mapper · 唯一 SQL 层)"]
        DB["BaseMapper + 全库单表 Mapper (28 张表严格一一对应)"]
    end

    subgraph L1["L1 · 基础设施与横切底座"]
        S["shared/ (整点分钟缓存, 4周轮次锚点, S3预签名, Keyset游标, 审计写入)"]
        ID["identity/ (已有: 角色上下文, 永久主管理员, 账号注销)"]
        NF["notification/ (站内提醒落盘, DeliveryClient发信, SSE信令触发)"]
    end

    subgraph L2["L2 · 教学主数据域 (含 Port 端口反转接口)"]
        ST["student/ (M1A: 档案, 试课认领, Note, StudentAssetCheckPort)"]
        TE["teacher/ (M1B: 师资, 班长, 价位字典, 调价, 常规模板)"]
        CL["classes/ (M1C: 小班实体, 成员绑定, 隐私拦截)"]
        CW["courseware/ (M1E: 课件库, 分级样图, 在学进度)"]
    end

    subgraph L3["L3 · 订单与调度核心域"]
        OR["orders/ (M2A+M2B: 购课裂变, 尾差, 划转, 清退, 异议复核)"]
        SC["scheduling/ (M3A+M3B+M3D: TS状态机, 7色DTO, 并发排课, HOLD, 请假代课考勤)"]
    end

    subgraph L4["L4 · 周度财务结算域"]
        SE["settlement/ (M5A+M5B: 结课核销, 周转账归集, 周课酬只出节数, 永久主管理员试算)"]
    end

    subgraph L5["L5 · 跨领域原子工作流编排 (dream-core/src/workflows/)"]
        WF["CrossDomainWorkflows:<br/>1. ClassDissolveWorkflow (M1C+M2B+M3+M4)<br/>2. AbnormalRollbackWorkflow (M5A+M3B+M5B+M4)<br/>3. MonitorHandoverWorkflow (M1B+M5A+M2A)<br/>4. AutoRenewalBatchWorkflow (M2A+M3D+M4)<br/>5. StudentAssetCheckAdapter (实现 L2 StudentAssetCheckPort)"]
    end

    L5 --> L4 --> L3 --> L2 --> L1 --> L0
```

### 4.1 关键解耦机制（解决跨模块写与跨模块校验）
1. **跨模块只读核验 → Port 端口反转**（已在 [m1a_student_profile.md](./tdd/m1a_student_profile.md) 落地范式）：
   - `L2 student/` 在归档/注销前置校验时不能直接 `import` `L3 orders/` 或 `L3 scheduling/`，而是在 `student/` 内定义 `StudentAssetCheckPort` 接口，由上层 `L5 workflows/` 或 `dream-backend` Composition Root 注入实现。
2. **跨模块原子写事务 → 收敛于 `src/workflows/` (L5)**：
   - **小班提前结课解散**：单事务内需改小班状态（M1C）+ 伴生清退单（M2B）+ 作废未来/待排 TS 与释放双格及代课工单（M3A/B）+ 站内提醒（M4），全部编排于 `L5 ClassDissolveWorkflow`，使 `L2 classes/` 与 `L3 orders/scheduling` 零反向耦合。
   - **异常未上课回退补生**：单事务原子完成 `已结课 → 已取消` + 补生新 TS（M5A）+ 扣减未打款课酬单/记录《出勤异常记录》/取消代课工单（M3B/M5B）+ 关联草稿转账单重算，编排于 `L5 AbnormalRollbackWorkflow`。

---

## 5. Monorepo 四端物理目录与模块映射

### 5.1 `db-schema/` 与 `dream-core/src/db/`（一表一 Mapper 清单）

| 归属领域 | 已有表 (`schema.sql`) | 规划新增表 (`migration_v006+`) | 对应 `*Mapper.ts`（`dream-core/src/db/`） |
|---|---|---|---|
| **底座 / M0A** | `admin_accounts`, `user_preferences`, `audit_logs` | `system_configs` | `BaseMapper`, `AdminAccountMapper`, `UserPreferenceMapper`, `AuditLogMapper`, `SystemConfigMapper` |
| **M1A** | `student_profiles` | `student_profile_status_logs`, `student_claim_guards` | `StudentProfileMapper`, `StudentProfileStatusLogMapper`, `StudentClaimGuardMapper` |
| **M1B** | `monitor_profiles`, `teacher_profiles` | `price_tiers`, `teacher_price_schedules`, `teacher_weekly_templates`, `staff_status_logs` | `MonitorProfileMapper`, `TeacherProfileMapper`, `PriceTierMapper`, `TeacherPriceScheduleMapper`, `TeacherWeeklyTemplateMapper`, `StaffStatusLogMapper` |
| **M1C + M1E** | — | `classes`, `class_students`, `coursewares`, `courseware_levels`, `learning_progress` | `ClassMapper`, `ClassStudentMapper`, `CoursewareMapper`, `CoursewareLevelMapper`, `LearningProgressMapper` |
| **M2A + M2B** | — | `course_orders`, `course_order_items`, `credit_deductions`, `credit_deduction_order_slices` | `CourseOrderMapper`, `CourseOrderItemMapper`, `CreditDeductionMapper`, `CreditDeductionOrderSliceMapper` |
| **M3A + M3B + M3D** | — | `timeslots`, `slot_overrides`, `schedule_batch_tasks`, `teacher_leave_requests`, `substitution_tickets`, `attendance_anomalies`, `operation_records`, `entity_state_logs` | `TimeslotMapper`, `SlotOverrideMapper`, `ScheduleBatchTaskMapper`, `TeacherLeaveRequestMapper`, `SubstitutionTicketMapper`, `AttendanceAnomalyMapper`, `OperationRecordMapper`, `EntityStateLogMapper` |
| **M4** | — | `notifications` | `NotificationMapper` |
| **M5A + M5B** | — | `transfer_orders`, `transfer_order_items`, `teacher_salary_reports`, `teacher_salary_items`, `salary_adjustments` | `TransferOrderMapper`, `TransferOrderItemMapper`, `TeacherSalaryReportMapper`, `TeacherSalaryItemMapper`, `SalaryAdjustmentMapper` |

### 5.2 `dream-backend/src/`（对齐双轨制镜像路由规范）

严格对齐 [PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md](./PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md) 的「双轨制路由策略」，分为**角色隔离路由**与**通用共享资产路由**：

```text
dream-backend/src/
├── routes/
│   ├── admin.routes.ts          # /api/dream/v1/admin/*       (requireRole('admin') / requirePermanentMasterAdmin)
│   ├── monitor.routes.ts        # /api/dream/v1/monitor/*     (requireRole('monitor', 'admin'))
│   ├── teacher.routes.ts        # /api/dream/v1/teacher/*     (requireRole('teacher'))
│   ├── parent.routes.ts         # /api/dream/v1/parent/*      (requireRole('parent'))
│   ├── me.routes.ts             # /api/dream/v1/me/*          (全角色个人上下文、偏好、红点聚合、注销)
│   ├── calendar.routes.ts       # /api/dream/v1/calendar/*    (7色日历看板与动作抽屉、空闲大盘)
│   ├── orders.routes.ts         # /api/dream/v1/orders/*      (购课单 & 课次清退通用详情与流水)
│   ├── courseware.routes.ts     # /api/dream/v1/courseware/*  (公共课件库与样图预览)
│   ├── notifications.routes.ts  # /api/dream/v1/notifications/* & /api/notification/v1 (消息中心 + SSE)
│   ├── finance.routes.ts        # /api/dream/v1/finance/*     (周转账单与周课酬单详情穿透)
│   └── files.routes.ts          # /api/dream/v1/files/*       (S3 预签名 PUT 与私有凭证 GetObject 鉴权签发)
└── controllers/                 # 按资源域拆分的薄控制器（Zod Fail-Fast + 鉴权，零 SQL 零业务逻辑）
```

### 5.3 `dream-worker/src/`（无状态 TaskRelay HTTP 执行器 · 严格对应 `BUSINESS_RULES.md §5`）

`dream-worker` 禁绝进程内 `node-cron` 与 `setTimeout` 轮询；周期任务静态登记于 `deploy/cron-scheduler/cron-jobs.json`（**标准 5 位分钟级表达式 + `Asia/Shanghai`**），由外部 `cron-scheduler-server` 驱动；Worker 挂载鉴权 HTTP 路由 `POST /internal/jobs/:jobKey` 接收派发（验签 `x-task-relay-token`，以 `x-relay-scheduled-time` 作为逻辑日期基准）；单次延迟任务经 `TaskRelayClient.createTask` 派发，延迟上限 `<= 7 天`。

| Job 文件 (`dream-worker/src/jobs/`) | TaskRelay Cron (`Asia/Shanghai`) | 调用 `dream-core` 模块 / 工作流 |
|---|---|---|
| `staffLifecycle.job.ts` | 每日 `00:05` (`5 0 * * *`) | `teacher/`：到期离职转 `RESIGNED` 与到期预约调价计划落盘（Read-Through 优先，0 误差容忍） |
| `dailyCloseLessons.job.ts` | 每日 `02:00` (`0 2 * * *`) | `settlement/`：前日营业期完结已排 TS 批量流转为 `已结课` |
| `trialExpiry.job.ts` (`dailyTrialArchive`) | 每日 `02:30` (`30 2 * * *`) | `student/` + `StudentAssetCheckPort`：超 30 天未认领且 5 项清零试课档自动归档 |
| `notificationCleanup.job.ts` (`notification-signal-cleanup`) | 每日 `03:00` (`0 3 * * *`) | 清理 7 天 `notification.messages` 旧信令（`SseManager.cleanup(7)`） |
| `dailyMaintenanceCleanup.job.ts` (`daily-maintenance-cleanup`) | 每日 `03:45` (`45 3 * * *`) | M3A 清理 >90 天 `slot_overrides`；M4 通过 `purgeExpiredNotifications` 清理 `dream.notifications` 已读满 90 天与全部满 180 天记录 |
| `dailyUnassignedClassRemind.job.ts` | 每日 `09:00` (`0 9 * * *`) | `classes/` + `notification/`：待委任老师小班待排滞留满 14 天提醒主理人 |
| `pollLeaveAndHold.job.ts` | 每 `10m` (`*/10 * * * *`) | `workflows/`：扫描老师请假过点退回待排 + `HOLD` 逾期作废（含周一 `01:00` 清场，豁免 `已传凭证待核`） |
| `pollLeaveAndHold.job.ts`（续费提醒） | 每 `30m` (`*/30 * * * *`) | `workflows/`：扫描续费临期二次提醒 |
| `weeklyMondayPipeline.job.ts`（薪资生成） | 周一 `03:00` (`0 3 * * 1`) | `settlement/`：生成老师周课酬单草稿 |
| `weeklyMondayPipeline.job.ts`（周转账生成） | 周一 `03:30` (`30 3 * * 1`) | `settlement/`：生成班长周转账草稿 |
| `weeklyMondayPipeline.job.ts`（转账催办） | 周一 `08:00` (`0 8 * * 1`) | `settlement/`：催办常规周转账持有人 |
| `weeklyMondayPipeline.job.ts`（结算流水线） | 周一 `08:30` (`30 8 * * 1`) | `workflows/`：M2 自动续费扫描并调用 M3 `ScheduleHoldPort`；长耗时走 `202 + completeTask` |
| `weeklyTuesdayRelease.job.ts` | 周二 `20:00` (`0 20 * * 2`) | `settlement/`：`DRAFT_REVIEW -> READY_TO_PAY` 薪资单自动放行 |

> 邮件外发统一由 `NotificationCenterService.flushPostCommit` 经 `DeliveryClient` fire-and-forget 直发，**不存在邮件重发 sweep Job**；M4 `dream.notifications` 的 90/180 天清理并入 `daily-maintenance-cleanup` 的 `purgeExpiredNotifications`。

### 5.4 `dream-frontend/src/`（工作台物理隔离 + PWA 四级缓存）

```text
dream-frontend/src/
├── router/                  # 双轨制路由：/admin/*, /monitor/*, /teacher/*, /parent/*, /account/* + 通用页 (/calendar, /notifications, /orders/:id...)
├── stores/                  # auth, context (多孩 Profile Switcher), badge (SSE同步), calendar, l3Sync (Pattern D)
├── utils/
│   ├── l3Cache.ts           # 通用 L3 IndexedDB 隔离层
│   ├── l3Sync/              # Pattern D Keyset (created_at, id)/(updated_at, id) 增量同步引擎（90天/2000条）
│   └── apiError.ts          # ErrorCode -> vue-i18n 自然文案映射
├── components/
│   ├── ui/                  # Dream* 共享哑组件 (100% Tailwind CSS)
│   ├── media/               # AvatarCropperModal (vue-cropper 256×256 WebP) + S3 预签名直传组件
│   └── calendar/            # 7色日历网格、4周极速导航、单元格 Bottom Sheet 抽屉
└── views/                   # 按工作台物理隔离目录：admin/, monitor/, teacher/, parent/, account/, shared/
```

---

## 6. 推荐 TDD 编写与研发落地顺序

严格遵循 **“基础设施优先 → 主数据补齐 → 资金与排班中枢 → 通知与结算闭环”** 的依赖次序推进：

1. **Phase 0（横切底座）**：`infra_shared_foundations.md` → 评审 [m1a_student_profile.md](./tdd/m1a_student_profile.md)
2. **Phase 1（工作台与主数据）**：`m0_workspace_shell.md` → `m1b_teacher_and_monitor.md` → `m1c_m1e_classes_and_courseware.md`
3. **Phase 2（资金与时间中枢）**：`m2_orders_and_deductions.md` → `m3a_m3d_calendar_and_scheduling.md` → `m3b_attendance_and_substitution.md`
4. **Phase 3（消息与财务终局）**：`m4_notification_center.md` → `m5_settlement_and_reconciliation.md`
