/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M1C & M1E：小班管控、课件库与在学进度引擎 (Group Classes, Courseware Catalog & Learning Progress)

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / PRD** | [m1c_classes.md](../prd/m1c_classes.md) / [m1e_courseware.md](../prd/m1e_courseware.md) / [Prd-v5.md](../Prd-v5.md) |
| **关联底座 / 规范 TDD** | [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) / [infra_shared_foundations.md](./infra_shared_foundations.md) / [m0_workspace_shell.md](./m0_workspace_shell.md) / [m1a_student_profile.md](./m1a_student_profile.md) / [m1b_teacher_and_monitor.md](./m1b_teacher_and_monitor.md) |
| **文档状态** | 已评审定稿 (Approved - 完成红队审查与决策闭环) |
| **适用工程规范** | [GEMINI.md](../../GEMINI.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [BUSINESS_RULES.md](../BUSINESS_RULES.md) / [GLOSSARY.md](../GLOSSARY.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2026-12-01 (初稿定稿后依据红队评审加固：阶段 ②→① 同事务复核不依赖调用方结论、`FOR SHARE` 跨表锁消除解散 TOCTOU 孤儿、`courseware_levels(id, courseware_id)` 复合外键防跨课件挂级、`L5 ClassDissolveWorkflow` 如实拆分为 Phase 2 骨架+下游接线波次；同步已拍板确认 `short_name` 仅校验 `2–12` 字及全平台大小写不敏感唯一性、不做学员隐私扫描) ｜ 2026-12-24 (**老师端 1v1 课件新增权限闭环与首页就地新增，零 DB 迁移**：① 拆分 `LearningProgressAuthPort.assertCanBindCourseware?` 与 `assertCanManageBindings`，`bindCourseware` 走 `'bind'`、`removeCourseware` 维持 `'manage'` 对 `teacher` 恒返 `403`；② `TimeslotMapper` 新增 `hasRecentCompletedOneOnOneForTeacher(..., days = 7)`，`assertCanBindCourseware` 与 `canUpdateStudentProgress` 对 1v1 `ACTIVE` 学员放宽至待上 1v1 或近 7 天已结课 1v1 实际授课老师且严禁走小班同班回退；③ 维持 `assertWritableTarget` 拦截 `UNBOUND` 试课生；④ 同步 `TeacherNoteEditorSheet` 1v1 就地 `+ 添加课件` 与 `StudentDetailView` 老师端隐藏移除按钮) |

---

## 1. 背景与上下文 (Context)

`m1c`（统一小班与小班课管控）与 `m1e`（课件库与学员/小班在学课件管理）共同构成 Dream 教务主数据的**班型容器与教学内容协同层**（生命周期、字段锁定与留痕 SSOT 分别唯一归口 [m1c_classes.md §4.2](../prd/m1c_classes.md#42-小班与小班成员绑定唯一归口四支柱生命周期字段锁定留痕与跨实体联动-entity--log-ssot) 与 [m1e_courseware.md §4.3](../prd/m1e_courseware.md#43-课件与在学绑定唯一归口四支柱生命周期字段锁定留痕与跨实体联动-entity--log-ssot)）：

1. **M1C 纯净 `1vN` 小班引擎（彻底废除 1v1 虚拟班级）**：1v1 课程直接基于学员档案 + 购课单 + TS 流转；`m1c` 专职管理小班主理人（在职班长）自负盈亏开办的多人小班。支持「先建班收款（`[待委任老师]`）后定师排课」的双轨锁定模型、轻量绑定最多 `Max` 名 M1A「正式在读」学员用于课表投影与只读课件查看、五项资产清零归档，以及换师方案 2【提前结课解散】。
2. **M1E 统一课件库与 `1v1` / `1vN` 在学进度底座**：提供平台分级课件目录（新建强制默认停用、`0~30` 显式排序级别、每级 `0~9` 张样图、已绑定禁删），并为 1v1 学员档案与 1vN 小班统一提供 `0~6` 门不重复的在学课件绑定、升阶调级与 `Process Note` 多行纯文本协同（含乐观锁、老师有效更新统计及 1vN 他生隐私分级扫描拦截）。

**当前代码现状与口径对齐说明**：
- [schema.sql](../../db-schema/schema.sql) 尚未建置 `classes`、`class_students`、`coursewares`、`courseware_levels` 与 `learning_progress` 表，`dream-core` 亦无对应 Mapper 或 Service；
- **PRD 口径统一**：[m1e_courseware.md](../prd/m1e_courseware.md#L12) 与 [m1c_classes.md](../prd/m1c_classes.md) 正文已全面统一为 `Process Note` **`3000` 字符**上限（`m1c_classes.md` 仅 2026-11-23 历史变更摘要留存旧版记录）。本 TDD 严格以 **`3000` 字符** 为全端统一校验与 DB `CHECK` 上限。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 正在解决的核心痛点
1. **「先收款后定师」与「首次排课锁死」的双轨状态容易写乱**：小班允许在无老师（`[待委任老师]`）时先在 M2A 开单收款（锁定容量 `Max` 与单节待上交积分，且若唯一在途单作废可回退解锁），直到 M3D/M3A 首次正式排课落盘才永久锁定授课老师；必须在数据层与 Service 层严格隔离两阶段状态机，杜绝越权改费或换师绕过。
2. **小班解散与归档涉及多域原子清算**：【提前结课解散】同时横跨 TS 作废、日历/代课释放、M2A 在途单作废与已付单挂载、唯一 M2B 清退单生成、成员转`随班归档只读留存`及异步 M4/Email 通知；若分散在 Controller 或 `L2` 相互引用，将破坏 `L2 -> L5` 无环架构或产生半截脏数据。
3. **多端共管 `Process Note` 存在并发覆盖与跨家庭隐私泄露风险**：1v1 四方、1vN 多方同时改级别或备注易发生静默覆盖；1vN 小班 `Process Note` 对已绑定/随班留存正式学员家长只读开放，若写入他生姓名或手机号/邮箱将造成严重隐私事故。
4. **下游 M0 BFF 首页卡与 M1A 归档解绑高度依赖 M1C/M1E 真表结构**：[m0_workspace_shell.md](./m0_workspace_shell.md#L366-L369) 明确依赖 `learning_progress` 的 `primary_teacher_profile_id`、`last_teacher_updated_at`、`sort_order` 实现 4 级主课件优选，[m1a_student_profile.md](./m1a_student_profile.md#L111) 依赖 `StudentArchivePropagationPort` 在学员归档/删档时同事务解除小班绑定。

---

## 3. 范围边界 (Scope)

### ✅ 本期必须交付 (In Scope - V1)
1. **数据库迁移 (`db-schema/migration_v009_m1c_m1e_classes_courseware.sql`)**：
   - 新建 `dream.classes`、`dream.class_students`、`dream.coursewares`、`dream.courseware_levels`、`dream.learning_progress` 5 张核心表及相关部分唯一索引与外键约束；状态流转与字段变更审计复用 `dream.audit_logs`。
2. **`dream-core` (`L0` 5 个 Mapper + `L2 classes/` & `L2 courseware/` + `L5 ClassDissolveWorkflow`)**：
   - 新增 `ClassMapper`、`ClassStudentMapper`、`CoursewareMapper`、`CoursewareLevelMapper`、`LearningProgressMapper`（100% 继承 `BaseMapper` + DI）；
   - 实现 `GroupClassService`、`ClassStudentService`（含实现 M1A `StudentArchivePropagationPort`）、`CoursewareCatalogService`、`LearningProgressService`（含 `ProcessNotePrivacyScanner` 与老师有效更新聚合）；
   - 实现 `L5 ClassDissolveWorkflow`（单事务编排解散清算 + 提交后异步 M4/Email 投递）与 Fail-Closed `ClassLifecycleGuardPort` 过渡桩（`503 GUARD_NOT_READY`）。
3. **`dream-backend` 路由与控制器**：
   - 按 `PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md` 挂载：`/monitor/classes*`、`/admin/classes*`、`/admin/coursewares*`、`/courseware*`（共享图谱/样图预览），以及 `/parent|monitor|teacher|admin/students/:id/learning-progress*`、`/monitor|admin/classes/:id/learning-progress*`、`/parent/classes/:id/learning-progress`。
4. **`dream-worker` 定时任务 (`Asia/Shanghai`)**：
   - 2026-12-09 起不再有每日无师小班滞留提醒任务（原 `dailyUnassignedClassRemind.job.ts` 已下线）。
5. **`dream-frontend` 端侧交互与缓存**：
   - 小班看板（Mode A + 单级分段器 + 老师胶囊筛选 + 成员绑定弹窗 + **小班归档二次确认弹窗** + 提前解散残值弹窗）、平台课件库管理（**封面与级别抽屉样图缩略图及 `DreamImagePreviewModal` 放大灯箱**）、`[ 配置课件 ]` 与 `[ 更新进度 ]` 独立双抽屉（3000 字多行输入 + 追加式英文胶囊 + 样图灯箱 + 1vN 隐私拦截提示）；全部写操作归 L4 `NetworkOnly`。

### ❌ 本期明确不做 (Out of Scope - V1)
- 严禁创建任何 1v1 虚拟班级或后台隐式个人班；
- 不支持小班家长线上购课、线上个人请假/考勤、固定工具费 (`Max×6`) 或建班录入老师课酬单价；
- 不支持课件 PDF/PPT/Word 源文件上传、在线白板翻页或音频点读播放器；
- 不支持按结课次数自动推进课件级别，不在约课流程强阻断未配课件。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 架构全景与无环依赖设计

```mermaid
flowchart TB
    subgraph BE["dream-backend (双轨制路由 & 守卫)"]
        R_M["monitor.routes.ts (/monitor/classes*, /monitor/*/learning-progress*)"]
        R_A["admin.routes.ts (/admin/classes*, /admin/coursewares*, /admin/*/learning-progress*)"]
        R_P["parent.routes.ts (/parent/students/:id/learning-progress*, /parent/classes/:id/learning-progress)"]
        R_T["teacher.routes.ts (/teacher/students/:id/learning-progress*, /teacher/classes/:id/learning-progress*)"]
        R_CW["courseware.routes.ts (/courseware* 公共图谱与样图)"]
    end

    subgraph Core_L5["dream-core L5 workflows/ (跨模块原子编排)"]
        WF_Dissolve["ClassDissolveWorkflow (M1C + M2A + M2B + M3A/B + M4)"]
    end

    subgraph Core_L2["dream-core L2 (独立领域服务 & Port 反转)"]
        S_Cls["classes/: GroupClassService, ClassStudentService"]
        S_CW["courseware/: CoursewareCatalogService, LearningProgressService, ProcessNotePrivacyScanner"]
        Ports["L2 Ports (DIP): ClassLifecycleGuardPort / ClassTeacherQueryPort /<br/>StudentLookupPort / ClassOrderCarryOverPort / LearningProgressAuthPort"]
    end

    subgraph Core_L1_L0["L1 shared/notification & L0 db/ (一表一 Mapper)"]
        L1["L1: FileStorageService, AuditHelper, NotificationPort, TaskRelayDispatcher"]
        M_All["L0: ClassMapper / ClassStudentMapper / CoursewareMapper /<br/>CoursewareLevelMapper / LearningProgressMapper / AuditLogMapper"]
    end

    R_M & R_A --> WF_Dissolve & S_Cls & S_CW
    R_P & R_T & R_CW --> S_CW
    WF_Dissolve --> S_Cls & L1
    S_Cls & S_CW --> Ports & L1 & M_All
```

---

### 4.2 核心状态机与关键业务时序

#### 4.2.1 小班双轨锁定与 `L5 ClassDissolveWorkflow` 提前结课解散时序

- **双轨状态与阶段判定（不冗余存 stage 字段，由核心字段原子推导）**：
  - `PHASE_1_UNORDERED`：`status = 'ACTIVE' AND has_ever_ordered = FALSE`（允许改 `max_students`、`fee_points_per_lesson`、`teacher_profile_id`）；
  - `PHASE_2_ORDERED_UNSCHEDULED`：`status = 'ACTIVE' AND has_ever_ordered = TRUE AND first_scheduled_at IS NULL`（锁 `max_students` 与 `fee_points_per_lesson`；允许委任/改选 `teacher_profile_id`；**同事务锁定与回退协议**：在 `classes/` 模块声明可写 **`ClassOrderLockPort`**〔`lockForOrder(classId, client)` 与 `reconcilePhase1IfNoOrders(classId, client)`，由 `ClassOrderLockAdapter` 协同 `ClassMapper` + `ClassLifecycleGuardPort` 实现〕，供 M2A `CourseOrderService` 依赖倒置调用——建单加锁校验 `ACTIVE` 并置 `has_ever_ordered = TRUE`，作废末单同事务先 `SELECT ... FROM dream.classes WHERE id=$1 FOR UPDATE`，再独立复核 `course_orders` 有效单数 `== 0` 且 `timeslots` 总数 `== 0`〔绝不盲信 M2A 传入结论〕后重置 `has_ever_ordered = FALSE` 回退阶段 ①；同步要求下游 M2A 新建订单与 M3D/M3A 新建 TS 在插入前必须与 `dream.classes` 持有事务内锁互斥）；
  - `PHASE_3_SCHEDULED_LOCKED`：`status = 'ACTIVE' AND first_scheduled_at IS NOT NULL`（永久锁定 `teacher_profile_id`；暂停退回待排池不清空 `first_scheduled_at`）；
  - `PHASE_4_TERMINAL`：`status IN ('ARCHIVED', 'DISSOLVED_EARLY')`（全字段永久只读）。

```mermaid
sequenceDiagram
    autonumber
    actor Owner as 小班主理人 / 管理员
    participant Ctrl as GroupClassController
    participant WF as ClassDissolveWorkflow (L5)
    participant Guard as ClassLifecycleGuardPort
    participant DB as PostgreSQL (dream.*)
    participant Async as M4 Notification + TaskRelay

    Owner->>Ctrl: POST /classes/:id/dissolve { reasonCode, disposition, remark, confirmLiability: true }
    Ctrl->>WF: dissolveEarly(classId, actor, input, traceId)
    WF->>Guard: 校验 guard.isReady()
    alt !guard.isReady() (M2/M3/M5A 未接线)
        WF-->>Ctrl: 503 SERVICE_UNAVAILABLE (GUARD_NOT_READY)
    end
    WF->>DB: BEGIN TX + SELECT ... FROM dream.classes WHERE id=$1 FOR UPDATE
    Note over WF,DB: 下游 M2A 建单 / M3D·M3A 建 TS 写前须先取 dream.classes FOR SHARE，与本 FOR UPDATE 严格互斥防 TOCTOU 孤儿
    WF->>DB: 校验操作权 (主理人本人或 admin) & status === 'ACTIVE'
    WF->>Guard: 校验无开课时间 <= NOW()(UTC+8) 且未结课/待考勤的已排 TS
    alt 存在未结课已开课 TS
        WF->>DB: ROLLBACK
        WF-->>Ctrl: 409 CLASS_DISSOLVE_BLOCKED_UNCOMPLETED_TS
    else 守卫通过
        WF->>DB: UPDATE dream.classes SET status='DISSOLVED_EARLY', dissolved_at=NOW(), dissolve_reason=..., dissolve_disposition=..., dissolve_remark=...
        WF->>Guard: 批量作废未来已排与待排 TS -> CANCELLED; 有师且有未来排期时释放日历双格(保老师🔴请假)并取消挂起代课工单
        WF->>Guard: 批量作废 PENDING_PAYMENT 小班单并清 G-HOLD; 已付款单保留 PAID 态挂载零剩余快照
        WF->>Guard: 若被作废的已付款未上 TS >= 1 节，同事务唯一创建 1 笔 M2B 小班解散清退单 (不进 M5A)
        WF->>DB: UPDATE dream.class_students SET status='CLASS_ARCHIVED_READONLY', unbound_at=NOW() WHERE class_id=$1 AND status='ACTIVE'
        WF->>DB: INSERT dream.audit_logs (含状态流转 + 4 项解散结案残值快照 dissolveSnapshot)
        WF->>DB: COMMIT TX
        WF-)Async: 异步投递：管理员中性卡(无Email)；有师发授课/代课老师通知+Email；有未来排期释放且有原在读生发家长通知+Email(去重零费用)
        WF-->>Ctrl: 200 OK (返回解散结案残值卡 DTO)
    end
```

#### 4.2.2 `learning_progress` 并发乐观锁、老师有效更新统计与 `1vN` 分级隐私扫描时序

```mermaid
sequenceDiagram
    autonumber
    actor Editor as 1v1 四方 / 1vN 授权操作人
    participant Svc as LearningProgressService
    participant Scanner as ProcessNotePrivacyScanner
    participant DB as PostgreSQL (dream.*)
    participant M4 as M4 Notification (异步)

    Editor->>Svc: PATCH /learning-progress/:bindingId { currentLevelId, processNote, version, confirmMatchedWords? }
    Svc->>DB: 校验对象状态 (1v1 非 ARCHIVED/已删; 1vN 属阶段 ①②③ 且操作人在授权时间窗内)
    alt targetType === 'CLASS' 且 processNote 非空
        Svc->>Scanner: 查本班当前+历史(ACTIVE/REMOVED/CLASS_ARCHIVED_READONLY)学员姓名/规范英文名/小名
        Scanner->>Scanner: 正则拦截手机号/邮箱(硬阻断) + 英文>=2全词边界(忽略大小写)/中文>=2字匹配
        alt 命中手机号或邮箱
            Svc-->>Editor: 400 PROCESS_NOTE_CONTACT_BLOCKED
        else 命中学员词面且未全部在 confirmMatchedWords 确认
            Svc-->>Editor: 409 PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED { matchedWords }
        end
    end
    Svc->>DB: BEGIN TX -> 读取当前 learning_progress 行 (校验是否实质变更)
    opt 若无实质变更 (levelId & processNote 完全相同)
        Svc-->>Editor: 200 OK (幂等返回，不增 version、不写日志、不计老师更新次数)
    end
    Svc->>DB: 若操作人为老师角色 (含主讲/代课): 累加 teacher_update_stats[teacherId], 更新 primary_teacher_profile_id & last_teacher_updated_at=NOW()
    Svc->>DB: UPDATE dream.learning_progress SET current_level_id=$1, process_note=$2, version=version+1, ... WHERE id=$3 AND version=$4 AND status='ACTIVE' RETURNING *
    alt 影响行数 === 0 (并发版本冲突)
        Svc->>DB: ROLLBACK
        Svc-->>Editor: 409 STALE_DATA_CONFLICT { latestUpdatedByName }
    end
    Svc->>DB: INSERT dream.audit_logs (1v1写 target_type='STUDENT_PROFILE' / 1vN写 target_type='GROUP_CLASS'，含 learningProgressId/LEVEL_UPGRADED/敏感词放行标记)
    Svc->>DB: COMMIT TX
    opt 若为 1v1 且操作人为家长
        Svc-)M4: 合并去重推送站内中性卡至 (待上TS授课老师+负责班长 ∪ 待排TS资金持有人)
    end
    Svc-->>Editor: 200 OK
```

---

### 4.3 核心 API 契约设计 (API Contracts & Zod Schemas)

| 接口端点 (Endpoint) | HTTP | 权限守卫 | 功能描述 | 请求 Schema / 参数 |
|---|---|---|---|---|
| `/api/dream/v1/{monitor\|admin}/classes` | `GET` / `POST` | `monitor` / `admin` (+ 验活) | Mode A 全量小班列表（班长仅本人主理；管理员含全校及 `⭐ 我亲自管的`）/ 新建小班（支持关联已解散原班带入课件与待复核 `Process Note`） | `CreateGroupClassSchema` |
| `/api/dream/v1/{monitor\|admin}/classes/:id` | `GET` / `PATCH` | 主理人本人 / `admin` (+ 验活) | 小班详情（含残值卡与只读日志入口） / 按阶段 ①②③④ 校验并修改小班参数 | `UpdateGroupClassSchema` |
| `/api/dream/v1/{monitor\|admin}/classes/:id/assign-teacher` | `POST` | 主理人本人 / `admin` (+ 验活) | 阶段 ①/② 委任或改选全平台无离职预约在职老师（阶段 ③/④ 返回 `409`） | `{ teacherProfileId: string \| null }` |
| `/api/dream/v1/{monitor\|admin}/classes/:id/archive` | `POST` | 主理人本人 / `admin` (+ 验活) | 五项资产全清零归档（`Fail-Closed 503`；若仅余在途单返回待作废单据明细） | - |
| `/api/dream/v1/{monitor\|admin}/classes/:id/dissolve` | `POST` | 主理人本人 / `admin` (+ 验活) | 【提前结课解散】（调用 `L5 ClassDissolveWorkflow`，`Fail-Closed 503`） | `DissolveGroupClassSchema` |
| `/api/dream/v1/{monitor\|admin}/classes/:id/students` | `GET` / `POST` | 主理人本人 / `admin` (+ 验活) | 查看已绑在读学员（仅规范英文名+年龄）/ 绑定 M1A `ACTIVE` 学员（并发互斥校验 `<= Max`） | `BindClassStudentSchema` |
| `/api/dream/v1/{monitor\|admin}/classes/:id/students/:studentId` | `DELETE` | 主理人本人 / `admin` (+ 验活) | 手工移出在读绑定（置 `REMOVED`，保留历史记录） | - |
| `/api/dream/v1/{monitor\|admin}/classes/:id/logs` | `GET` | 主理人本人 / `admin` | 小班状态流转与操作修改日志（Mode C 分页 / Pattern D1 游标） | `KeysetSyncQuerySchema` |
| `/api/dream/v1/admin/coursewares` | `GET` / `POST` | `requireRole(['admin'])` (+ 验活) | 管理员课件库列表 / 新建课件（初始强制 `DISABLED`，中英文全库唯一） | `CreateCoursewareSchema` |
| `/api/dream/v1/admin/coursewares/:id` | `PATCH` / `DELETE` | `requireRole(['admin'])` (+ 验活) | 编辑基础信息 / 删除零绑定空白课件（产生过绑定返回 `409`） | `UpdateCoursewareSchema` |
| `/api/dream/v1/admin/coursewares/:id/status` | `PATCH` | `requireRole(['admin'])` (+ 验活) | 切换课件 `ACTIVE` / `DISABLED`（写 `audit_logs`） | `{ status: 'ACTIVE' \| 'DISABLED' }` |
| `/api/dream/v1/admin/coursewares/:id/levels` | `POST` / `PUT` | `requireRole(['admin'])` (+ 验活) | 新增分级或保存全量显式排序与级别启停/删未绑定级别（`0~30` 级） | `SaveCoursewareLevelsSchema` |
| `/api/dream/v1/courseware` & `/courseware/:id/preview` | `GET` | `authenticateAndResolveProfile` | 公共启用课件库（含已绑只读回看）与分级样图详情预览 | - |
| `/api/dream/v1/{parent\|monitor\|teacher\|admin}/students/:studentId/learning-progress` | `GET` / `PUT` | 1v1 四方动态鉴权（含授权老师校验） | 查询学员在学课件 / `[ 配置课件 ]` 增删保存（`0~6` 门） | `SaveLearningProgressConfigSchema` |
| `/api/dream/v1/{monitor\|admin}/classes/:classId/learning-progress` | `GET` / `PUT` | 主理人本人 / `admin` | 查询小班在学课件 / `[ 配置课件 ]` 增删保存（`0~6` 门） | `SaveLearningProgressConfigSchema` |
| `/api/dream/v1/parent/classes/:classId/learning-progress`<br>`/api/dream/v1/teacher/classes/:classId/learning-progress` | `GET` | 绑定家长(`ACTIVE`/`CLASS_ARCHIVED_READONLY`) / 执教及代课老师 | 小班在学课件与 `Process Note` 只读查看（家长隐藏一切操作按钮及他生信息） | - |
| `/api/dream/v1/{parent\|monitor\|teacher\|admin}/learning-progress/:bindingId` | `PATCH` | 1v1 四方 / 1vN 主理人·管理员·主讲·当节代课 | `[ 更新进度 ]` 唯一入口：改级 + `3000` 字 `Process Note` + 乐观锁 + 1vN 隐私扫描 | `UpdateLearningProgressNoteSchema` |

```typescript
// dream-core/src/modules/classes/classes.types.ts
import { z } from 'zod';

export const CreateGroupClassSchema = z.object({
  name: z.string().trim().min(1).max(64),
  shortName: z.string().trim().min(2).max(12),
  monitorProfileId: z.string().length(12).optional(), // admin 可指定任一 ACTIVE 班长；monitor 默认锁定本人
  teacherProfileId: z.string().length(12).nullable().optional(),
  maxStudents: z.number().int().min(2).max(20).default(3),
  feePointsPerLesson: z.number().int().positive().max(10000),
  carryOverFromClassId: z.string().length(12).nullable().optional(), // Service校验同主理人且 status === 'DISSOLVED_EARLY'
  carryOverLearningProgress: z.array(z.object({
    coursewareId: z.string().length(12),
    currentLevelId: z.string().length(12).nullable().optional(),
    processNote: z.string().max(3000).default(''),
  })).max(6).optional(),
  confirmMatchedWords: z.array(z.string()).optional(),
  confirmPrivacyDisclaimer: z.boolean().optional(),
}).superRefine((data, ctx) => {
  const hasNonEmptyCarryNote = (data.carryOverLearningProgress ?? []).some((i) => i.processNote.trim().length > 0);
  if (hasNonEmptyCarryNote && data.confirmPrivacyDisclaimer !== true) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['confirmPrivacyDisclaimer'],
      message: 'Privacy disclaimer confirmation is required when carrying over non-empty processNote',
    });
  }
});

export const UpdateGroupClassSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  shortName: z.string().trim().min(2).max(12).optional(),
  maxStudents: z.number().int().min(2).max(20).optional(),
  feePointsPerLesson: z.number().int().positive().max(10000).optional(),
});

export const DissolveGroupClassSchema = z.object({
  reasonCode: z.enum([
    'TEACHER_RESIGN_OR_ABSENT',
    'SCHEDULE_CONFLICT',
    'PARENTS_REQUEST_SWITCH',
    'TEACHER_UNASSIGNED_CANCEL',
    'OTHER_OBJECTIVE_REASON',
  ]),
  disposition: z.enum(['TRANSFER_NEW_CLASS', 'REFUND_CLOSE']),
  remark: z.string().trim().min(1).max(200),
  confirmLiability: z.literal(true),
});

export const BindClassStudentSchema = z.object({
  studentProfileId: z.string().length(12),
});

// dream-core/src/modules/courseware/courseware.types.ts
export const CreateCoursewareSchema = z.object({
  nameZh: z.string().trim().min(1).max(64),
  nameEn: z.string().trim().min(1).max(64),
  introZh: z.string().trim().max(2000).default(''),
  introEn: z.string().trim().max(2000).default(''),
  coverKey: z.string().min(10).max(255).nullable().optional(),
});

export const SaveCoursewareLevelsSchema = z.object({
  levels: z.array(z.object({
    id: z.string().length(12).optional(),
    nameEn: z.string().trim().min(1).max(32),
    status: z.enum(['ACTIVE', 'DISABLED']).default('ACTIVE'),
    sampleImageKeys: z.array(z.string().min(10).max(255)).max(9).default([]),
  })).max(30),
});

export const SaveLearningProgressConfigSchema = z.object({
  // [配置课件] 仅负责增删集合：initialLevelId 仅对本次新增绑定生效；既有保留项忽略级别变动（改级唯一走 PATCH）
  items: z.array(z.object({
    coursewareId: z.string().length(12),
    initialLevelId: z.string().length(12).nullable().optional(),
  })).max(6).refine(
    (items) => new Set(items.map((i) => i.coursewareId)).size === items.length,
    { message: 'Duplicate coursewareId is not allowed' }
  ),
  expectedCoursewareIds: z.array(z.string().length(12)).max(6).optional(), // 并发集合校验防静默覆盖
  confirmParentAction: z.boolean().optional().default(false),
});
// 移出(REMOVED)后重新绑定同一课件：新增一条 ACTIVE 记录（不覆写旧 REMOVED 行），重置 bound_at=NOW()、last_teacher_updated_at=NULL、teacher_update_stats='{}'

export const UpdateLearningProgressNoteSchema = z.object({
  currentLevelId: z.string().length(12).nullable().optional(),
  processNote: z.string().max(3000),
  version: z.number().int().positive(),
  confirmParentLevelChange: z.boolean().optional().default(false),
  confirmMatchedWords: z.array(z.string()).optional().default([]),
  confirmPrivacyDisclaimer: z.boolean().optional().default(false),
});
```

#### 核心大写错误码字典（`dream-core` 英文 `ApiError` $\rightarrow$ 前端 `vue-i18n`）

| HTTP | 大写错误码 (`code`) | 触发条件 |
|---|---|---|
| `503` | `GUARD_NOT_READY` | `ClassLifecycleGuardPort` / `CoursewareUsagePort` 未接入真实下游适配器时触发 Fail-Closed 阻断 |
| `400` | `PROCESS_NOTE_CONTACT_BLOCKED` | `1vN` `Process Note` 命中手机/邮箱/微信号特征硬阻断 |
| `409` | `CLASS_SHORT_NAME_TAKEN` / `COURSEWARE_NAME_DUPLICATE` | 小班简称全平台大小写不敏感重名；或课件中/英文名全库重名 |
| `409` | `CLASS_PHASE_FIELD_LOCKED` / `CLASS_CAPACITY_EXCEEDED` | 阶段 ② 改容量/费用、阶段 ③ 改老师、终态 ④ 编辑；或绑定人数突破 `Max` / 缩容 `< 当前已绑数` |
| `409` | `CLASS_ARCHIVE_BLOCKED` / `CLASS_DISSOLVE_BLOCKED_UNCOMPLETED_TS` | 5 项归档资产未清零（含可跳转作废在途单详情）；或存在已开课未结课 TS 拦截解散 |
| `409` | `COURSEWARE_IN_USE_CANNOT_DELETE` / `COURSEWARE_LIMIT_EXCEEDED` | 已被绑定过的课件/级别禁止物理删除；或已绑满 `6` 门在学课件 |
| `409` | `STALE_DATA_CONFLICT` / `PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED` | 多方并发改级别/进度备注版本冲突；或 `1vN` `Process Note` 命中学员词面待二次确认 |
| `400` | `CLASS_BIND_UNBOUND_STUDENT_FORBIDDEN` / `TEACHER_HAS_RESIGNATION_DATE` | 尝试向小班绑定 `UNBOUND` 试课生或已归档学员；或委任已设离职日 `D` 的老师 |
| `400` | `INVALID_COURSEWARE_LEVEL_MISMATCH` | `initialLevelId` / `currentLevelId` 不属于目标 `coursewareId`（Service + DB 复合外键双拦） |

---

### 4.4 数据库存储与模型设计 (Database Modeling)

全部表归属单 Schema `dream.`，主键为 `VARCHAR(12)`（`generateShortUuid()`），迁移脚本 `db-schema/migration_v009_m1c_m1e_classes_courseware.sql`：

```sql
-- 1. 1vN 小班主表 (严格纯化为 1vN，零 1v1 虚拟班级)
CREATE TABLE IF NOT EXISTS dream.classes (
    id VARCHAR(12) PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    short_name VARCHAR(12) NOT NULL,
    monitor_profile_id VARCHAR(12) NOT NULL REFERENCES dream.monitor_profiles(id),
    teacher_profile_id VARCHAR(12) DEFAULT NULL REFERENCES dream.teacher_profiles(id),
    max_students SMALLINT NOT NULL DEFAULT 3 CHECK (max_students >= 2 AND max_students <= 20),
    fee_points_per_lesson INTEGER NOT NULL CHECK (fee_points_per_lesson > 0),
    status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
    has_ever_ordered BOOLEAN NOT NULL DEFAULT FALSE,
    first_scheduled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    auto_renewal_paused BOOLEAN NOT NULL DEFAULT FALSE,
    dissolve_reason VARCHAR(40) DEFAULT NULL,
    dissolve_disposition VARCHAR(32) DEFAULT NULL,
    dissolve_remark VARCHAR(200) DEFAULT NULL,
    dissolved_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    archived_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_classes_status CHECK (status IN ('ACTIVE', 'ARCHIVED', 'DISSOLVED_EARLY')),
    CONSTRAINT chk_classes_dissolve_fields CHECK (
        status <> 'DISSOLVED_EARLY'
        OR (dissolve_reason IS NOT NULL AND dissolve_disposition IS NOT NULL AND dissolve_remark IS NOT NULL)
    )
);

-- 全平台在营与已归档/已解散小班范围内小班简称大小写不敏感唯一
CREATE UNIQUE INDEX IF NOT EXISTS uq_classes_short_name_lower
ON dream.classes (LOWER(short_name))
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_classes_monitor_status
ON dream.classes (monitor_profile_id, status)
WHERE deleted_at IS NULL;

-- 2. 小班正式学员轻量绑定表 (保留历史 REMOVED 记录，重绑按新行截断)
CREATE TABLE IF NOT EXISTS dream.class_students (
    id VARCHAR(12) PRIMARY KEY,
    class_id VARCHAR(12) NOT NULL REFERENCES dream.classes(id),
    student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
    bound_by VARCHAR(12) NOT NULL,
    bound_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    unbound_by VARCHAR(12) DEFAULT NULL,
    unbound_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_class_student_status CHECK (status IN ('ACTIVE', 'REMOVED', 'CLASS_ARCHIVED_READONLY'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_class_students_active_member
ON dream.class_students (class_id, student_profile_id)
WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_class_students_student
ON dream.class_students (student_profile_id, status, class_id);

-- 3. 平台课件主表 (新建强制默认 DISABLED)
CREATE TABLE IF NOT EXISTS dream.coursewares (
    id VARCHAR(12) PRIMARY KEY,
    name_zh VARCHAR(64) NOT NULL,
    name_en VARCHAR(64) NOT NULL,
    intro_zh TEXT NOT NULL DEFAULT '',
    intro_en TEXT NOT NULL DEFAULT '',
    cover_key VARCHAR(255) DEFAULT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'DISABLED',
    created_by VARCHAR(12) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_courseware_status CHECK (status IN ('DISABLED', 'ACTIVE'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_coursewares_name_zh_lower
ON dream.coursewares (LOWER(BTRIM(name_zh)))
WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_coursewares_name_en_lower
ON dream.coursewares (LOWER(BTRIM(name_en)))
WHERE deleted_at IS NULL;

-- 4. 课件分级级别表 (0~30 级，显式 sort_order + 0~9 张样图)
CREATE TABLE IF NOT EXISTS dream.courseware_levels (
    id VARCHAR(12) PRIMARY KEY,
    courseware_id VARCHAR(12) NOT NULL REFERENCES dream.coursewares(id),
    name_en VARCHAR(32) NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    sample_image_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_courseware_level_status CHECK (status IN ('ACTIVE', 'DISABLED')),
    CONSTRAINT uq_courseware_levels_id_cw UNIQUE (id, courseware_id)
);

CREATE INDEX IF NOT EXISTS idx_courseware_levels_cw_sort
ON dream.courseware_levels (courseware_id, sort_order ASC, id ASC)
WHERE deleted_at IS NULL;

-- 5. 统一在学课件与进度备注表 (1v1 学员 & 1vN 小班统一复用)
CREATE TABLE IF NOT EXISTS dream.learning_progress (
    id VARCHAR(12) PRIMARY KEY,
    target_type VARCHAR(16) NOT NULL, -- 'STUDENT' | 'CLASS'
    target_id VARCHAR(12) NOT NULL,
    courseware_id VARCHAR(12) NOT NULL REFERENCES dream.coursewares(id),
    current_level_id VARCHAR(12) DEFAULT NULL,
    process_note TEXT NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    sort_order INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    last_updated_by_account_id VARCHAR(12) DEFAULT NULL,
    last_updated_by_role VARCHAR(16) DEFAULT NULL,
    last_updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    last_teacher_updated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    primary_teacher_profile_id VARCHAR(12) DEFAULT NULL,
    teacher_update_stats JSONB NOT NULL DEFAULT '{}'::jsonb,
    bound_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    removed_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_lp_target_type CHECK (target_type IN ('STUDENT', 'CLASS')),
    CONSTRAINT chk_lp_status CHECK (status IN ('ACTIVE', 'REMOVED')),
    CONSTRAINT chk_lp_note_length CHECK (char_length(process_note) <= 3000),
    CONSTRAINT fk_lp_level_same_courseware FOREIGN KEY (current_level_id, courseware_id)
        REFERENCES dream.courseware_levels(id, courseware_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_learning_progress_active_binding
ON dream.learning_progress (target_type, target_id, courseware_id)
WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_learning_progress_target
ON dream.learning_progress (target_type, target_id, status, sort_order ASC);
```

---

### 4.5 核心工程细节与定时批处理

1. **分级隐私扫描器 (`ProcessNotePrivacyScanner`) 与 `short_name` / 跨课件级别校验规则**：
   - **小班 `Process Note`（及换师承接复制）**：
     - **联络特征硬阻断**：匹配中国大陆手机号正则、`@` 邮箱正则或 `>= 7` 位连续数字/微信号特征，命中直接抛 `400 PROCESS_NOTE_CONTACT_BLOCKED`；
     - **他生词面扫描**：聚合 `dream.class_students` 下全部 `ACTIVE` / `REMOVED` / `CLASS_ARCHIVED_READONLY` 学员（承接新班时取`原班 ∪ 新班`并集，且非空承接须保留原 `last_teacher_updated_at`）的 `real_name`（中文 $\ge 2$ 字连续子串）、`english_name` / `nickname`（长度 $\ge 2$ 字符、忽略大小写按 `\b...\b` 英文全词边界匹配，排除单字母）；若命中且未全部包含于入参 `confirmMatchedWords` 中，返回 `409 PROCESS_NOTE_PRIVACY_CONFIRM_REQUIRED { matchedWords }`；确认放行后在 `dream.audit_logs` 写入 `privacyConfirmOverride: true` 与 `matchedWords`；
   - **小班简称 `short_name` 仅校唯一性 + 跨课件级别归属校验**：按产品已拍板规则，`short_name` **不做脱敏或学员隐私词面拦截**，`GroupClassService.create()/update()` 仅校验 `2–12` 字符与全平台大小写不敏感唯一性（`uq_classes_short_name_lower`，重名抛 `409 CLASS_SHORT_NAME_TAKEN`），`ClassStudentService.bindStudent()` 不扫描 `short_name`（彻底消除同名绑定冲突）；另外 `SaveLearningProgressConfigSchema`、`UpdateLearningProgressNoteSchema` 与 `CreateGroupClassSchema(carryOverLearningProgress)` 在 Service 层统一强校验 `level.coursewareId === binding.coursewareId`（并由 `fk_lp_level_same_courseware` 数据库复合外键兜底），不匹配即抛 `400 INVALID_COURSEWARE_LEVEL_MISMATCH`。
2. **老师有效更新统计、`180 天` 未更新时钟与 1vN 老师读写边界 (`LearningProgressAuthPort`)**：
   - 仅当角色为 `teacher`（含主讲与已接单代课老师）且 `current_level_id` 或 `process_note` 发生**实质变更**时，更新 `teacher_update_stats[teacherProfileId]`（`{ count + 1, lastAt }`），按最高 `count`（同次数取最新 `lastAt`）刷新 `primary_teacher_profile_id`，并推进 `last_teacher_updated_at = NOW()`；
   - `180 天` 未更新标签判定（读取 `SystemConfigService.get('courseware_stale_warning_days', 180)`）：`now - COALESCE(last_teacher_updated_at, bound_at) > 180 days`（1v1 试课认领与 M1C 承接复制未清空备注时继承原 `last_teacher_updated_at`）；
   - **1v1 老师新增 vs 移除权限拆分与 7 天时间窗 (`LearningProgressAuthPort` · 零 DB 迁移)**：
     - `LearningProgressAuthPort` 新增可选方法 `assertCanBindCourseware?(actor, targetType, targetId, client): Promise<boolean>`（缺省回退 `assertCanManageBindings`，兼容存量单测 mock）；`LearningProgressService.bindCourseware` 调用 `assertTargetAccess(..., 'bind')`，`removeCourseware` 维持调用 `assertTargetAccess(..., 'manage')`；
     - `LearningProgressService.assertWritableTarget` 维持 `student.status !== 'ACTIVE' → 403 LEARNING_PROGRESS_READ_ONLY`（`UNBOUND` 试课生与 `ARCHIVED` 归档生均不可配置课件）；
     - `TimeslotMapper` 新增 `hasRecentCompletedOneOnOneForTeacher(studentProfileId, teacherProfileId, days = 7, client?)`（显式 `dream.timeslots`，匹配 `slot_kind = 'ONE_ON_ONE' AND status = 'COMPLETED' AND (student_profile_id = $1 OR actual_student_profile_id = $1) AND COALESCE(current_teacher_id, original_teacher_id) = $2 AND lesson_date >= CURRENT_DATE - ($3 * INTERVAL '1 day')`）；
     - `learningProgressAuth.adapter.ts` 实现 `assertCanBindCourseware`：对 `targetType === 'CLASS'` 直接委托 `canManageClassBindings`（`teacher` 恒 `false`）；对 `targetType === 'STUDENT'` 先判 `canManageStudentBindings`，若 `actor.role === 'teacher'` 则校验学员 `status === 'ACTIVE'` 且满足 `hasScheduledOneOnOneForTeacher` **或** `hasRecentCompletedOneOnOneForTeacher(..., 7)`（**严禁因小班同班关系放行 1v1 绑定**）；`canUpdateStudentProgress` 同步叠加 `hasRecentCompletedOneOnOneForTeacher(..., 7)`，确保首页「近期已完成（近 7 天）」新增课件后可立即保存进度备注；`canManageStudentBindings` 对 `teacher` 恒返 `false`（`DELETE /api/dream/v1/learning-progress/:id` 恒拒 `403 FORBIDDEN`）；
   - **1vN 老师读写权限拆解**：`canEditClassProgress` 仅放行阶段 ①②③ 的主理人/管理员/现任主讲老师及当前存在待上或次日 `02:00 UTC+8` 结课前未结课次的已接单代课老师（阶段 ④ 禁写）；`canReadClassProgress` 在阶段 ④ 对本班曾执教/实际代课过的老师保留只读回看，明确排除阶段 ② 未排课即被改选替换且从未授课的老师；
   - **M0 BFF 对接**：直接为 [m0_workspace_shell.md](./m0_workspace_shell.md#L347) 提供 `primary_teacher_profile_id`、`last_teacher_updated_at` 与 `sort_order` 支撑 4 级主课件优选；`audit_logs` 按 `target_type = 'STUDENT_PROFILE'`（1v1）或 `'GROUP_CLASS'`（1vN）单轴写入，使 M1A 与 M1C 日志查询自然聚合。
3. **多媒体上传与复用 `FILE_BIZ_POLICY_MAP`（免限原图 · 768px WebP）**：
   - 选图阶段**不限制原始图片大小**；课件封面（`courseware_cover`）与分级样图（`courseware_sample`）在前端浏览器统一按与 `teacher_photo` 相同的管道等比例缩放至最大宽 **`768px`** 并导出 `image/webp`（`<= 1MB`），复用 [infra_shared_foundations.md](./infra_shared_foundations.md#L219-L220) 公开前缀预签名直传，数据库仅存相对 `key`。
4. **Fail-Closed 守卫**：
   - 在 `M2A`/`M3A`/`M5A` 真实适配器上线前，`ClassLifecycleGuardPort.isReady()` 与 `CoursewareUsagePort.isReady()` 默认注入 `FailClosedGuardStub`：触发小班归档、提前结课解散或删除课件/级别均返回 `503 GUARD_NOT_READY`；
   - 2026-12-09 起不再有每日 `09:00 UTC+8` 无师小班滞留提醒任务（原 `dream:daily-unassigned-class-remind` 已从 cron 清单移除）。
5. **前端列表、归档确认、灯箱与离线策略**：
   - 小班列表、绑定成员检索与课件库全部采用 **Mode A（端侧全量 + Pinia `computed` 0ms 筛选排序）**；全部写操作严格归 **L4 `NetworkOnly`**；日志查询（`/classes/:id/logs`）支持模式 C 分页及对接 Pattern D1 `(created_at, id)` 游标。
   - **小班归档二次确认弹窗**：点击【归档小班】先打开 `DreamModal` 二次确认，取消不发请求，确认后调用 `POST /{monitor|admin}/classes/:id/archive`；若后端返回 `409 CLASS_ARCHIVE_BLOCKED` 或 `503 GUARD_NOT_READY`，错误提示隔离在模态框内部 `:error-message`。
   - **课件封面与级别抽屉样图放大**：课件库列表卡片封面、编辑抽屉封面，以及级别抽屉中每个级别的 `0–9` 张样图缩略图条与编辑区样图预览，均接入 `DreamImagePreviewModal`（多图时支持上一张 / 下一张切换）。
   - **老师首页 1v1 就地新增课件与详情页移除按钮隔离**：`TeacherNoteEditorSheet.vue` 仅在 `props.mode === 'progress' && props.kind === '1v1' && Boolean(props.studentProfileId) && progressItems.length < 6` 时展示 `+ 添加课件`（0 门空态及 1～5 门胶囊末尾），复用 `DreamDrawerSelect` 选未绑启用课件及可选级别，绑定成功后立即 `emit('saved')` 刷新 `TeacherHomeView` 并自动选中新课件（严禁展示移除按钮、`group_class` 隐藏入口）；`StudentDetailView.vue` 配置课件抽屉对 `props.role === 'teacher'` 物理隐藏移除按钮。

---

## 5. 风险评估与规避措施 (Risks & Mitigation)

| 风险描述 | 影响级别 | 发生概率 | 规避与缓解手段 |
|---|---|---|---|
| **多端并发改小班容量或绑定学员突破 `Max` 上限** | 高 | 中 | `BindClassStudent` 与 `UpdateGroupClass(maxStudents)` 均在 `executeTx` 内先 `SELECT ... FROM dream.classes WHERE id=$1 FOR UPDATE` 锁行后原子复核当前 `ACTIVE` 成员数 `<= max_students` |
| **多方并发修改 `Process Note` 或级别造成静默覆盖** | 中 | 中 | `dream.learning_progress` 内建 `version` 乐观锁条件更新（`WHERE id=$1 AND version=$2`），冲突即抛 `409 STALE_DATA_CONFLICT` |
| **`1vN` 小班 `Process Note` 漏出他生姓名或家长手机号** | 高 | 中 | 双层防线：`ProcessNotePrivacyScanner` 对联络特征硬阻断 + 已绑历史/当前学员词面拦截二次确认 + 必勾隐私确认框 + 归档三方只读强制隐藏编辑入口 |
| **过渡期空桩误放行小班解散/归档或误删在用课件** | 高 | 高 | `ClassLifecycleGuardPort` 与 `CoursewareUsagePort` 默认注入 `FailClosedGuardStub` 返回 `503 GUARD_NOT_READY`，禁止静默返回 `0` 放行 |
| **阶段 ②→① 回调或小班解散遭遇跨表并发 TOCTOU** | 高 | 中 | `ClassOrderLockPort.reconcilePhase1IfNoOrders` 与 `dissolveEarly` 均对 `dream.classes` 取 `FOR UPDATE` 且由 M1C 自己复检 `course_orders`/`timeslots`；要求 M2A 建单经 `lockForOrder` 与 M3D/M3A 建 TS 写前必取 `dream.classes FOR SHARE` 严格互斥；`dissolveEarly` 先落终态 `DISSOLVED_EARLY` 再清退下游 |
| **在学课件绑定误挂其他课件的分级 ID** | 中 | 中 | `courseware_levels` 增加 `(id, courseware_id)` 唯一约束并在 `learning_progress` 建立复合外键 `fk_lp_level_same_courseware`，Service 层同步校验匹配（否则 `400 INVALID_COURSEWARE_LEVEL_MISMATCH`） |
| **小班解散主事务成功后发信失败导致业务回滚** | 中 | 中 | `L5 ClassDissolveWorkflow` 严格执行“核心资产清算先 `COMMIT TX`，M4 与 TaskRelay Email 在提交后异步投递”，发信失败仅异步重试 |

---

## 6. 实施与交付计划 (Implementation Plan)

| 阶段 | 目标包 | 交付成果与内容简述 | 预计工时 |
|---|---|---|---|
| **Phase 1: Schema 与迁移** | `db-schema` | 编写 `migration_v009_m1c_m1e_classes_courseware.sql` 并同步 `schema.sql`（5 张表、约束与索引） | 0.5 天 |
| **Phase 2: L0/L2 服务与 L5 编排骨架** | `dream-core` | 落地 5 个 Mapper + `ClassService`（及 `ClassOrderLockPort` / `ClassOrderLockAdapter` 支持 `lockForOrder`、`reconcilePhase1IfNoOrders` 独立复检 + `作废末单 ∥ 并发新单` 竞态单测 + `short_name` 大小写不敏感重名 `409` 单测，注：完整 `ClassOrderLockPort` 在 M2 Task 1 随 `course_orders` 接线落地）、`ClassStudentService`（对接 M1A `StudentArchivePropagationPort` + 验证同名学员如 `Alice` 可无阻断绑入 `'Alice班'`）、`CoursewareCatalogService`、`LearningProgressService`（含跨课件 `levelId` `400` 单测）、`ProcessNotePrivacyScanner`；**交付 `L5 ClassDissolveWorkflow` 编排骨架 + `FailClosedGuardStub` (`503`) / Mock 并发解散 (`解散 ∥ 新建TS`) 单测** *(注：真实 M2A/M2B/M3A 清算适配器待下游建表波次接线与端到端实测)* | 3 天 |
| **Phase 3: Backend、Worker 与下游真接线** | `dream-backend` + `dream-worker` | 挂载双轨路由、Zod 校验、Fail-Closed 组合根断言（验证未接线必 `503`）及每日 `09:00 UTC+8` 无师滞留 14 天提醒 Job；随 `M2A/M2B/M3A` 建表落地真实 `ClassLifecycleGuardPort` 适配器（含 `FOR SHARE` 跨表锁）并启用解散/归档正式链路 | 2 天 (+下游联调 1 天) |
| **Phase 4: Frontend 页面与抽屉** | `dream-frontend` | 落地小班看板/详情/解散弹窗、成员绑定、课件库管理、`[ 配置课件 ]` 与 `[ 更新进度 ]` 双抽屉及样图灯箱 | 3.5 天 |

---

## 7. 生产防线：安全、监控与回滚预案 (Production Readiness)

### 7.1 安全与合规设计（对齐 `TDD_STANDARDS.md §3`）
1. **IDOR 物理隔离**：班长仅能读写 `monitor_profile_id === callerMonitorId` 的小班；家长端查看小班课件必须实时校验存在 `class_students.status IN ('ACTIVE', 'CLASS_ARCHIVED_READONLY')` 且对应 `student_profiles` 归属 `request.user.id`（`deleted_at IS NULL`）；家长端 DTO 物理剔除同班同学名单、总人数、待上交积分与小班操作日志。
2. **高危操作二次验活**：建班、修改参数、委任老师、解散、归档、绑/移学员、课件启停删改全部强制叠加 `verifyActiveAccount`。
3. **隐私脱敏**：`class_students` 列表仅返回 `studentNickname`（规范英文名）与 `age`，严禁平铺他组学员中文小名 `real_name` 或家长联系方式。

### 7.2 监控、告警与回滚预案
- **黄金指标**：`ClassDissolveWorkflow` 执行耗时与失败告警、`409 STALE_DATA_CONFLICT` 突增、`400 PROCESS_NOTE_CONTACT_BLOCKED` 拦截频次、`09:00 UTC+8` 无师提醒 Job 执行结果、`x-trace-id` 透传至 `audit_logs`。
- **回滚预案**：保留 `migration_v009` 五张业务表与 `audit_logs` 不可变审计日志，遇故障仅回滚 `dream-backend`/`dream-worker`/`dream-frontend` 镜像并关闭 `09:00` 定时提醒 Job，严禁 `DROP TABLE`。

---

## 8. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 本地规范领域 | 审计红线与标准（`TDD_STANDARDS.md` & `CODING_STANDARDS.md`） | 本方案对位情况 | 判定 |
|---|---|---|---|
| **分层架构与 Mapper 隔离** | C-S-M 三层，5 张表一表一 Mapper，DI 注入 `DatabaseService`；跨模块写收敛 `L5` | 5 个 Mapper 独占 SQL；解散编排收敛 `L5 ClassDissolveWorkflow`；守卫用 L2 Port | **通过** |
| **实体 ID 与 Schema 规约** | 单 Schema `dream.` + `VARCHAR(12)` 短 ID + `deleted_at` | 全部表显式带 `dream.` 前缀、12 位短 ID；小班/历史成员绑定/已绑课件严禁物理删 | **通过** |
| **服务端与端侧缓存选型** | 列表采用 Mode A；所有写操作走 L4 `NetworkOnly`；日志兼容 Pattern D1 | 小班与课件列表 Mode A；写接口全 L4；操作日志兼容 `(created_at, id)` 游标 | **通过** |
| **异步与定时调度** | 全校周期性扫表归口 `dream-worker`，异步发信走 TaskRelay | 每日 `09:00 UTC+8` 扫描归口 `dream-worker`；解散邮件在提交后异步投递 | **通过** |
| **文件与媒体直传** | S3 预签名 `PUT` + WebP 压缩，DB 仅存相对 `key` | 复用 `infra_shared_foundations` 的 `courseware_cover` 与 `courseware_sample` | **通过** |
| **安全与语言中立** | IDOR 隔离、策略 B 验活、`dream-core` 零中文、100% Tailwind | 家长 DTO 物理隔离同班成员与费用；`ApiError` 全英文大写错误码 | **通过** |

---

## 9. 待定事项与假设清单 (Open Questions & Assumptions)

1. **`Process Note` 字符上限统一（已确认）**：`m1e_courseware.md` 与 `m1c_classes.md` 正文均已统一为 **`3000` 字符**，本 TDD 严格按 `3000` 字符建模与校验。
2. **课件样图压缩上限口径（已确认）**：选图不限制原图大小，前端浏览器统一等比例缩放至最大宽 **`768px`** 导出 `image/webp`（`<= 1MB`）后直传，与 `teacher_photo` 及 [infra_shared_foundations.md](./infra_shared_foundations.md#L219-L220) `FILE_BIZ_POLICY_MAP` 保持 100% 一致。
3. **Fail-Closed 过渡期与 `ClassDissolveWorkflow` 分波次交付（已固化）**：在 `M2A`（`course_orders`）、`M3A`（`timeslots`）与 `M5A` 真实表与适配器落地前，`ClassDissolveWorkflow` 仅作为骨架 + `FailClosedGuardStub` (`503 GUARD_NOT_READY`) 交付；真实 TS 作废、M2A 清理与 M2B 清退单生成适配器在下游建表时接线并遵循 `SELECT ... FROM dream.classes WHERE id=$1 FOR SHARE` 跨表互斥协议。
4. **`short_name` 校验口径（已拍板）**：小班简称不做脱敏或学员隐私词面拦截，仅校验 `2–12` 字符且与其他小班简称全平台大小写不敏感不重复（`uq_classes_short_name_lower`）；已同步更新 [m1c_classes.md](../prd/m1c_classes.md)，彻底消除绑定同名学员的冲突。
