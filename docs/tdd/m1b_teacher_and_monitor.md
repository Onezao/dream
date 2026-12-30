/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M1B：老师与班长档案、价位字典与离职交接 (Teacher, Monitor & Price Tier Governance)

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / PRD** | [m1b_teacher_profile.md](../prd/m1b_teacher_profile.md) / [Prd-v5.md](../Prd-v5.md) / [m0a_auth_and_account.md](../prd/m0a_auth_and_account.md) |
| **关联底座 / 规范 TDD** | [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) / [infra_shared_foundations.md](./infra_shared_foundations.md) / [m0a_auth_and_roles.md](./m0a_auth_and_roles.md) / [m0_workspace_shell.md](./m0_workspace_shell.md) / [m1a_student_profile.md](./m1a_student_profile.md) |
| **文档状态** | 已评审定稿 (Approved - 含 V1.6 方案 B「平台直管」受保护槽位与强制 `NOT NULL` 修订) |
| **适用工程规范** | [GEMINI.md](../../GEMINI.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [BUSINESS_RULES.md](../BUSINESS_RULES.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2026-12-01 (红队修复并确认决策 A/B/C 默认方案定稿：落实 Fail-Closed `503 GUARD_NOT_READY` 装配断言、确立 `TeacherPricingQueryPort` 唯一有效价位真相源与 `00:00:05` 延迟容忍说明、`DELETE /price-schedule` 对齐 `08:30` 截点、`dismiss` 硬前置 `HANDOVER_FROZEN`、明确 `price_tiers` 标签派生契约、服务端主图裁切不变量校验及修正 `MonitorProfileMapper` 诊断表述) / 2026-12-02 (V1.2 补齐老师/班长管理卡片 `emailMasked` 列表契约、批量聚合与降级口径) / 2026-12-03 (V1.3 补充管理员编辑班长档案设计：`PATCH /admin/monitors/:id` 支持 `displayName` / `phone` / `wechatQrKey` 修改与私有二维码代传、字段级审计留痕) / 2026-12-07 (V1.5 权限收口与班长全流程对齐：明确老师 M0A 账号绑定/换绑仅限 `admin`；新增班长录入新老师草稿、读取启用价位及读写所辖老师每周常规可约模板契约；补齐 `HANDOVER_FROZEN` 班长写拦截 `403 MONITOR_HANDOVER_FROZEN` 与 `RESIGNED` 老师只读拦截 `409 TEACHER_RESIGNED_READONLY`；周模板强制 `06:00–23:30` 36 格校验、关闭未来占用时段 `409 WEEKLY_TEMPLATE_CONFLICTS` 二次确认及 `M4NotificationPort` 同步提醒老师本人与相关方) / 2026-12-30 (V1.6 方案 B 与 Red-Team 收口：`dream.monitor_profiles` 新增显式 `is_platform_direct` 受保护标记列与唯一部分索引，由唯一永久主管理员持有；`dream.teacher_profiles.monitor_profile_id` 经 `migration_v026` 恢复 `NOT NULL` 并回填存量空值，取消「平台未划拨」游离态；显式收口 M0A 角色隔离、M2B 兜底清退凭证、运营报表「平台托管」归类与班长冻结/离职守卫) |

---

## 1. 背景与上下文 (Context)

老师与班长档案管理（`m1b`）是 Dream 系统的**教学供给侧与教务经纪人主数据中枢**（实体生命周期、字段可编/锁定与留痕 SSOT 唯一归口于 [m1b_teacher_profile.md §4.7](../prd/m1b_teacher_profile.md#47-老师班长与价位字典唯一归口四支柱生命周期字段锁定留痕与跨实体联动-entity--log-ssot)）。本模块涵盖四大核心域：
1. **班长职务档案 (`MonitorProfile`)**：基于 M0A 账号委任（支持兼任家长/老师/管理员，不写入认证中心角色）、`wechat_qr_key` 私有二维码维护（班长本人自助 + 管理员在 `/admin/monitors` 代传/更换/清除）、委任后仍可由管理员编辑 `display_name` / `phone` / `wechat_qr_key`（账号归属不可编辑，改绑仍走既有 `rebind` 流程）、交接冻结期（上限 7 天）与「资金清算 + 教务交接」双防线解除职务（含账号封禁兜底）；
2. **老师档案与多媒体履历 (`TeacherProfile`)**：遵循 V1.6 方案 B 强制 `1:1 归属班长`（`monitor_profile_id NOT NULL`，与 `dream.classes` 对齐；仅归属唯一永久主管理员受保护班长档案 `is_platform_direct = TRUE` 的老师定义为「平台直管」，取消「平台未划拨」空值态）、先建档后补绑 M0A 账号的 `待绑定账号` 内部草稿门禁、1~6 张风采相册 + 独立 1:1 裁切主头像（删主头像自动顺延居中裁切）、MP4 试讲视频、私有 ClassIn 二维码，以及「公开下架 + 未来日期 `D` 四防线清零 + 历史课酬正常周结 + 二次入职复用」；
3. **老师价位字典与预约定时调价 (`PriceTier` & `TeacherPriceSchedule`)**：管理员维护 `1–200` 正整数积分数价位字典（创建即锁定积分数，未用错档可软删留痕、已用仅可三防线停用与重新启用）；单师支持「立即改价（自动作废待生效计划）」与「预约下轮首日定时调价（基于 `CycleAnchorCalculator` 自动锁定下一轮首日且受本轮第 4 周周一 `08:30 UTC+8` 截点管控）」；
4. **老师常规可约时段独立模板 (`TeacherWeeklyTemplate`)**：`周一~周日 × 06:00–24:00`（`UTC+8`）纯 2 色（`🟢 开放可约 / ⚪ 休息`）独立设置页，零学员名字、禁预约交互，支持连续 `>= 2h` 全休折叠及关闭已排固定位时的无姓名冲突提醒。

**当前代码现状与缺陷盘点**：
- [schema.sql](../../db-schema/schema.sql#L88-L129) 已建立 `dream.monitor_profiles` 与 `dream.teacher_profiles` 基础表；
- 但既有的 [TeacherProfileMapper.ts](../../dream-core/src/db/TeacherProfileMapper.ts)、[MonitorProfileMapper.ts](../../dream-core/src/db/MonitorProfileMapper.ts) 与 [teacherProfile.types.ts](../../dream-core/src/types/teacherProfile.types.ts) 仍存在以下 V0 遗留问题：① `TeacherProfileMapper.ts` 引用了**已从 `schema.sql` 移除的旧字段**（`level_id`、`skill_course_type_ids`、`CourseTypeRow`、`TeacherLevelRow`），且 `findPublicList()` / `findPublicById()` 仅检查 `resigned_at IS NULL`、缺失 `status = 'ACTIVE' AND account_id IS NOT NULL` 及 `resignation_date > today` 门禁；② `MonitorProfileMapper.ts` 虽已在 `findActiveByAccountId` / `findAllActiveMinimal` 中具备 `status` 过滤与最小投影，但 `MonitorProfileRow/Record` 与 `TeacherProfileRow/Record` 完整领域类型及 `create()` 仍缺 `status` / `resigned_at` 映射；③ `teacher_profiles.monitor_profile_id` 当前建表为 `NOT NULL`，尚未支持 `平台未划拨 / 平台直管`、相册多图、价位字典、调价计划、周模板与状态流转日志。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 正在解决的核心痛点
1. **V0 Mapper 与现行 Schema 撕裂无法运行**：`TeacherProfileMapper` 仍在 `INSERT/SELECT` 中引用已被废弃的 `level_id` 与 `skill_course_type_ids`，必须彻底清理并对齐现行价位字典模型。
2. **班长与老师退场无原子防线导致资金与课表断崖**：缺少班长交接冻结期、封禁班长代清算与双防线事务复检，缺少老师离职日期 `D`（`>= D 00:00:00 UTC+8`）日历熔断与四防线清零拦截，直接引发孤儿试课生、未归集托管款与学员进教室空堂事故。
3. **价位语义混乱与调价跨周期错位**：需在数据层将 `price_tiers` 永久绑定为“家长单节付费积分”（严禁写入老师课酬单价），并通过 `CycleAnchorCalculator` 将预约调价精确锁定下一轮首日与周一 `08:30` 自动续费截点。
4. **Tab 3 与 Tab 4 复用组件权限边界模糊**：必须落实 `AC-M0-08b` 与 `AC-1B-31`，让班长与管理员复用同一套 3 段式老师列表，同时在后端严控调价、跨班长改绑、办理离职与字典维护仅对管理员开放。

### 2.2 为什么必须现在解决？
- **下游全部强依赖**：M1C（委任小班主讲老师与防改绑在途小班单）、M2A（取老师当前生效价位与下轮首日调价算自动续费价）、M3A/M3D（取老师常规可约周模板、待离职日 `D` 熔断、已绑定账号上架门禁）与 M5A/M5B（离职班长移交、离职老师发薪）均以 M1B 主数据为前置基座。

---

## 3. 范围边界 (Scope)

### ✅ 本期必须交付 (In Scope - V1)
1. **数据库 Schema 升级与新表 (`db-schema`)**：
   - 升级 `dream.monitor_profiles`（补齐 `wechat_qr_key`、`appointed_by`、`appointed_at`、`handover_frozen_at`、`handover_expires_at`、`resigned_by`）；
   - 升级 `dream.teacher_profiles`（将 `monitor_profile_id` 放开为可空以支撑 `平台直管/未划拨`，新增 `nationality_timezone`、`current_price_tier_id`、`avatar_crop_key`、`gallery_photos`、`resignation_date`、`resignation_set_by`、`resignation_set_at`、`reactivated_at`、`reactivate_count`）；
   - 新增 `dream.price_tiers`、`dream.teacher_price_schedules`、`dream.teacher_weekly_templates`、`dream.staff_status_logs`；字段级变更复用 `dream.audit_logs`。
2. **`dream-core` (`L0` Mapper + `L2 teacher/` 领域服务 + `L5` 跨模块编排配合)**：
   - 重构 `MonitorProfileMapper`、`TeacherProfileMapper`（清理 `level_id`/`skill_course_type_ids`）；新增 `PriceTierMapper`、`TeacherPriceScheduleMapper`、`TeacherWeeklyTemplateMapper`、`StaffStatusLogMapper`；
   - 实现 `MonitorGovernanceService`（委任、改绑、交接冻结/取消/解除双防线）、`TeacherProfileService`（录入、相册/1:1 主头像、账号绑定门禁、编辑与脱敏列表）、`PriceTierService`（字典增停删启与立即/预约调价）、`TeacherTemplateService`（2 色周模板与无姓名冲突提醒）、`TeacherResignationService`（`D` 日历熔断、四防线检验、二次入职复用）；
   - 全部通过 Port 接口（DIP）对接 M0A（`AuthAccountPort`）、M1A（`TrialStudentHandoverPort`）、M1C/M2/M3/M5A（`StaffLifecycleGuardPort`、`PriceTierUsageCheckPort`）及 M4（`NotificationPort`），严守 `L2 -> L5` 无环架构。
3. **`dream-backend` 镜像路由与控制器**：
   - 家长选课大厅（`/parent/teachers`）、班长工作台（`/monitor/teachers`）、老师本人只读名片与周模板（`/teacher/me/profile`、`/teacher/weekly-template`）、管理员工作台（`/admin/monitors`、`/admin/teachers`、`/admin/price-tiers`）。
   - **V1.3 班长档案编辑**：新增管理员专属的班长档案更新端点（仅 `admin` + 策略 B 验活），仅允许修改显示名称、联系电话与微信二维码；账号归属改绑仍走既有 `rebind` 端点，职务状态与状态流转日志不受本能力影响。
   - **V1.5 班长管理负责老师与周模板权责对齐**：
     - 新增 `GET /monitor/price-tiers`（只读启用价位列表）、`POST /monitor/teachers`（班长录入归属本人且不含账号绑定的 `待绑定账号` 内部草稿）及 `GET/PUT /monitor/teachers/:id/weekly-template`（负责班长读取/编辑所辖在职老师 36 格 `06:00–24:00` 模板）；
     - 账号绑定/换绑权限收紧为**仅 `admin` 可操作**，班长端禁止传入 `accountId` / `accountEmail`；
     - 补齐 `HANDOVER_FROZEN` 班长对老师的新增/编辑/模板写拦截（`403 MONITOR_HANDOVER_FROZEN`）与 `RESIGNED` 老师只读拦截（`409 TEACHER_RESIGNED_READONLY`）；
     - 周模板保存时检测关闭的未来已占用时段（`409 WEEKLY_TEMPLATE_CONFLICTS` + `confirmConflicts` 二次确认），并在落盘同事务通过 `M4NotificationPort` 向老师本人（非本人修改时）、负责班长、关联小班主理人及受影响 1v1 家长派发 `[CLASS_COLLABORATION]` 浅黄站内提醒（不发 Email、零姓名泄露）。
   - **V1.2 管理列表 Email 展示**：`/admin/teachers`、`/monitor/teachers`（老师管理列表）与 `/admin/monitors`（班长管理列表）的每个列表项统一补充 **`emailMasked`**（服务端经 `maskEmailAddress` 脱敏，如 `ab***@example.com`）；家长公开列表 `/parent/teachers` 物理不含 Email 字段，杜绝管理员邮箱向家长端外泄。
4. **`dream-worker` TaskRelay 周期调度任务 (`Asia/Shanghai` · 5 位分钟级 Cron)**：
   - 每日 `00:05` (`5 0 * * *`) 执行「到达离职日 `D` 老师自动转为 `RESIGNED`」与「到达下轮首日预约调价计划生效切换」（优先以 `x-relay-scheduled-time` 转 UTC+8 日期为基准）；
   - 每日 `01:00` (`0 1 * * *`) 扫描超 7 天未完结的班长 `HANDOVER_FROZEN` 自动解冻并提醒管理员。
5. **`dream-frontend` 统一组件与端侧降级**：
   - 家长端选师列表（Mode A + L3 `snapshots` 弱网降级、1:1 主头像 + 2x2/3x3 相册灯箱 + 视频就地播放 + 已购课门禁 ClassIn 二维码）；
   - 班长/管理员共用同一 M1B 3 段式老师列表组件（支持 `opsMode` 区分运营态 vs 治理态、单级分段器计数）；
   - 独立 2 色【老师常规可约时段】页（`UTC+8`、连续 `>= 2h` 全休折叠、零学员名与禁预约交互）；
   - 独立【老师价位字典与审计】二级页（增停删启 + 预约下轮调价双态弹窗）；
   - **V1.3 班长管理卡片「编辑」入口**：提供三段式表单（姓名 / 电话 / 微信二维码），支持二维码代传、清除与鉴权短时预览（`POST /files/read-url`，有效期 180s），保存后原地刷新列表卡片。

### ❌ 本期明确不做 (Out of Scope - V1)
- 不提供课程类型字典与老师技能标签（已全面取消）；
- 不在老师档案持久化任何老师内部课酬单价（统一收口 M5B 永久主管理员当期保密试算）；
- 不支持老师长期休假态（`ON_LEAVE` 保留 schema CHECK 枚举兼容但不开放 UI 流转，短期停课走周模板关闭或 M3B 请假）；
- 不提供服务端视频转码或相册图片 AI 鉴黄流水线。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 架构全景与无环依赖设计

```mermaid
flowchart TB
    subgraph BE["dream-backend (双场域镜像路由 & 守卫)"]
        R_P["parent.routes.ts (/parent/teachers*)"]
        R_T["teacher.routes.ts (/teacher/me/profile, /teacher/weekly-template)"]
        R_M["monitor.routes.ts (/monitor/teachers*)"]
        R_A["admin.routes.ts (/admin/monitors*, /admin/teachers*, /admin/price-tiers*)"]
    end

    subgraph Core_L2["dream-core L2 teacher/ (核心服务)"]
        S_Mon["MonitorGovernanceService"]
        S_Tea["TeacherProfileService"]
        S_Price["PriceTierService (字典 + 立即/预约调价)"]
        S_Tpl["TeacherTemplateService (2色周模板)"]
        S_Res["TeacherResignationService (D日历熔断 + 四防线 + 再入职)"]
    end

    subgraph Ports["L2 反转端口 & L1 底座"]
        L1["L1 shared/: CycleAnchorCalculator, FileStorageService, AuditHelper<br/>L1 identity/: IdentityContextService (失效缓存+SSE)<br/>L1 notification/: NotificationPort"]
        P_Ext["L2 Ports (由 L5 workflows/ 或 Adapter 实现):<br/>AuthAccountPort (M0A) / StaffLifecycleGuardPort (M1C/M2/M3/M5A)<br/>PriceTierUsageCheckPort (M2/M3) / TrialStudentHandoverPort (M1A)"]
    end

    subgraph Core_L0["L0 db/ (一表一 Mapper)"]
        M_All["MonitorProfileMapper / TeacherProfileMapper / PriceTierMapper<br/>TeacherPriceScheduleMapper / TeacherWeeklyTemplateMapper / StaffStatusLogMapper / AuditLogMapper"]
    end

    R_P & R_T & R_M & R_A --> S_Mon & S_Tea & S_Price & S_Tpl & S_Res
    S_Mon & S_Tea & S_Price & S_Tpl & S_Res --> L1 & P_Ext & M_All
```

---

### 4.2 核心业务状态机与关键时序

#### 4.2.1 班长交接冻结、双防线复检与封禁兜底时序
```mermaid
sequenceDiagram
    autonumber
    actor Admin as 非本人平台管理员
    participant Ctrl as AdminMonitorController
    participant Svc as MonitorGovernanceService
    participant Guard as StaffLifecycleGuardPort (M5A/M2A/M1C/M1A)
    participant DB as PostgreSQL (dream.*)

    Admin->>Ctrl: POST /admin/monitors/:id/handover/start (启动解除冻结)
    Ctrl->>Svc: startHandoverFreeze(monitorId, adminAccountId)
    Svc->>DB: 校验非本人且 status='ACTIVE' -> UPDATE status='HANDOVER_FROZEN', handover_expires_at = NOW() + 7 days
    Note over Svc,Guard: 冻结期间 M2A 周一 08:30 自动续费自动跳过该班长名下固定位与小班

    Admin->>Ctrl: POST /admin/monitors/:id/dismiss { confirmDisplayName }
    Ctrl->>Svc: dismissMonitor(monitorId, confirmDisplayName, adminAccountId)
    Svc->>Guard: Fail-Closed 校验：若未注入真实 Guard 适配器 -> 立即抛出 503 GUARD_NOT_READY
    Svc->>DB: BEGIN TX + SELECT ... FOR UPDATE 锁定 monitor_profiles 行
    Svc->>DB: 硬前置校验：status === 'HANDOVER_FROZEN'（非冻结态直接 409 MONITOR_MUST_FREEZE_FIRST 引导先冻结）
    Svc->>Guard: 原子复检防线一 (待排/未结/待归集已结课 TS == 0 AND 在途待付/HOLD == 0)
    Svc->>Guard: 原子复检防线二 (在职老师 == 0 AND 正式开课小班 == 0 AND UNBOUND 试课生 == 0)
    alt 任一防线 > 0
        Svc->>DB: ROLLBACK
        Svc-->>Ctrl: 409 MONITOR_DISMISS_BLOCKED (details 含防线一/二各分类明细)
    else 双防线全清零
        Svc->>DB: UPDATE status='RESIGNED', resigned_at=NOW(), resigned_by=$admin
        Svc->>DB: INSERT dream.staff_status_logs + dream.audit_logs
        Svc->>DB: COMMIT TX
        Svc->>Svc: 失效 IdentityContextService 缓存 + 推送 SSE ROLE_CONTEXT_INVALIDATED
        Svc-->>Ctrl: 200 OK
    end
```

#### 4.2.2 预约定时调价（设置/覆盖与撤销）截点校验与立即改价自动作废时序
```mermaid
sequenceDiagram
    autonumber
    actor Admin as 平台管理员
    participant Svc as PriceTierService
    participant Cycle as CycleAnchorCalculator (UTC+8)
    participant DB as PostgreSQL (dream.*)

    Admin->>Svc: POST /price-schedule (设置/覆盖) OR DELETE /price-schedule (撤销)
    Svc->>Cycle: getCycleSnapshot(now()) -> 计算 nextCycleStartDate & 第4周周一 08:30 UTC+8 截点
    alt now >= fourthWeekMonday0830Utc8
        Svc-->>Admin: 400 PRICE_SCHEDULE_CUTOFF_PASSED (过 08:30 续费出单截点，禁止新增、覆盖或撤销)
    else 未过截点
        Svc->>DB: BEGIN TX (SELECT ... FOR UPDATE 锁 teacher_profiles)
        alt 设置 / 覆盖
            Svc->>DB: 校验目标档位 ACTIVE 且 != current_price_tier_id
            Svc->>DB: 若存在旧 PENDING 且未传 confirmOverwrite=true -> 返回 409 PENDING_PRICE_SCHEDULE_EXISTS
            Svc->>DB: 若传 confirmOverwrite=true 则将旧 PENDING 置为 CANCELLED_MANUAL，插入新 PENDING (effective_date = nextCycleStartDate)
            Svc->>DB: 写 dream.audit_logs + 同事务落盘 M4 中性站内卡通知受影响固定位/续费家长
        else 手动撤销
            Svc->>DB: 将 PENDING 置为 CANCELLED_MANUAL + 写 dream.audit_logs + 按需通知受影响家长
        end
        Svc->>DB: COMMIT TX
    end
```

---

### 4.3 核心 API 契约设计 (API Contracts & Zod Schemas)

| 接口端点 (Endpoint) | HTTP | 权限守卫 | 功能描述 | 请求 Schema / 参数 |
|---|---|---|---|---|
| `/api/dream/v1/parent/teachers` | `GET` | `requireRole(['parent'])` | 家长端选课大厅公开老师列表（已绑定正常账号且未离职，Mode A 全量 + 熟客优先排序，严禁返回邮箱/私密字段） | - |
| `/api/dream/v1/parent/teachers/:id` | `GET` | `requireRole(['parent'])` | 老师公开详情（`accountHasPaidOrder` 为 `true` 时下发私有 `classinQrKey` 供调 `/files/read-url`） | - |
| `/api/dream/v1/teacher/me/profile` | `GET` | `requireRole(['teacher'])` | 老师【我的名片】只读预览 DTO + 我的负责班长及微信二维码 Key | - |
| `/api/dream/v1/teacher/weekly-template` / `/api/dream/v1/teacher/me/weekly-template`<br>`/api/dream/v1/{monitor\|admin}/teachers/:id/weekly-template` | `GET` / `PUT` | 老师本人 / 非冻结负责班长 / `admin` (+ `PUT` 验活) | 读取/保存纯 2 色 36 格常规可约周模板（`06:00–23:30`）；`PUT` 校验乐观锁版本（`409 STALE_DATA_CONFLICT`）、拦截 `RESIGNED` 老师与 `HANDOVER_FROZEN` 班长，并在关闭未来已占用时段时触发 `409 WEEKLY_TEMPLATE_CONFLICTS`（带 `confirmConflicts: true` 落盘并同事务派发 M4 浅黄提醒给老师本人及相关方） | `UpdateTeacherWeeklyTemplateSchema` |
| `/api/dream/v1/monitor/price-tiers` | `GET` | `requireRole(['monitor'])` | 班长读取当前「启用中」(`ACTIVE`) 价位档位升序列表，供录入新老师草稿单选初始价位（严禁增停删启） | - |
| `/api/dream/v1/{monitor\|admin}/teachers` | `GET` / `POST` | `monitor` / `admin` (+ `POST` 验活) | 班长/管理员共用统一老师列表（`GET` 列表项回填服务端脱敏 `emailMasked`）；录入新老师：`admin` 可传 `monitorProfileId` 与 `accountEmail` 精准解析绑定；**`monitor` 强制锁定 `monitorProfileId` 为本人、拦截 `HANDOVER_FROZEN`、且物理禁止传 `accountEmail`/`accountId`（强制存为 `待绑定账号` 草稿）** | `CreateTeacherSchema` |
| `/api/dream/v1/admin/teachers/lookup` | `POST` | `requireRole(['admin'])` + 验活 | **仅限管理员**按邮箱检索 M0A 正常生效账号（防枚举脱敏返回 + 状态 `ELIGIBLE` \| `ALREADY_BOUND_TEACHER` \| `ELIGIBLE_REHIRE` \| `ACCOUNT_BANNED` \| `NOT_FOUND`；班长与普通角色禁止调用账号检索） | `LookupStaffAccountByEmailSchema` (`{ email }`) |
| `/api/dream/v1/{monitor\|admin}/teachers/:id` | `GET` / `PATCH` | 非冻结负责班长 / `admin` (+ `PATCH` 验活) | 综合档案详情（`admin` 含只读变动日志）与编辑；拦截 `RESIGNED` 老师返回 `409 TEACHER_RESIGNED_READONLY`；**班长 `PATCH` 拦截 `HANDOVER_FROZEN`（`403 MONITOR_HANDOVER_FROZEN`）并物理拒绝 `currentPriceTierId` / `monitorProfileId` / `accountId` 变更**；管理员触发立即改价且存在固定位/排期/`PENDING` 调价时须带 `confirmAffectedImpacts: true`（否则 `409` 返回影响数） | `UpdateTeacherProfileSchema` |
| `/api/dream/v1/admin/teachers/:id/logs` | `GET` | `requireRole(['admin'])` | 管理员在老师档案详情展开只读【档案变动日志】与状态流转轴（Mode C 分页） | Query `limit, offset` |
| `/api/dream/v1/admin/teachers/:id/bind-account` | `POST` | `requireRole(['admin'])` + 验活 | **仅限管理员**检索绑定/换绑老师 M0A 正常生效账号（拦截已绑定非离职老师或已离职历史档案提示复用恢复；班长无权调用） | `BindTeacherAccountSchema` |
| `/api/dream/v1/admin/teachers/:id/price/schedule`<br>`/api/dream/v1/admin/teachers/:id/price-schedule` | `POST` / `DELETE` | `requireRole(['admin'])` + 验活 | 设置/覆盖或**撤销**下一轮首日预约调价计划（可选 `confirmOverwrite: true` 覆盖已有 `PENDING` 计划，未传时返回 `409 PENDING_PRICE_SCHEDULE_EXISTS`） | `{ priceTierId, reason?, confirmOverwrite? }` |
| `/api/dream/v1/admin/teachers/:id/resignation` | `POST` / `PATCH` / `DELETE` | `requireRole(['admin'])` + 验活 | 设置/变更/撤销老师离职日 `D`（`>= D` 四防线阻塞返回明细 + 一键催办小班主理人；**安全防线未接入时 Fail-Closed `503`**） | `TeacherResignationSchema` |
| `/api/dream/v1/admin/teachers/:id/rehire` | `POST` | `requireRole(['admin'])` + 验活 | 已离职老师二次入职复用恢复（`RESIGNED -> ACTIVE`） | `RehireTeacherSchema` |
| `/api/dream/v1/admin/teachers/:id/remind-group-dissolve` | `POST` | `requireRole(['admin'])` + 验活 | 针对阻断防线 C 的下级班长小班发送 M4 浅黄催办解散提醒 | `{ classId }` |
| `/api/dream/v1/admin/monitors` | `GET` / `POST` | `requireRole(['admin'])` (+ 验活) | 全量班长列表（**列表项回填服务端脱敏 `emailMasked`**、`isAccountBanned`、3 项负荷 + 待归集已结课下钻）与邮箱检索委任/复用恢复（`accountEmail` 由服务端解析为 `accountId`，前端表单**严禁**手动输入 `accountId`） | `AppointMonitorSchema` |
| `/api/dream/v1/admin/monitors/:id` | `PATCH` | `requireRole(['admin'])` + 验活 | **V1.3 编辑已委任班长档案**：仅允许修改 `displayName` / `phone` / `wechatQrKey`（含代传私有微信二维码、传 `null` 清除）；账号归属不可改（改绑走 `rebind`）；`RESIGNED` 档案拒绝编辑返回 `409 MONITOR_EDIT_FORBIDDEN`；字段级 diff 写 `dream.audit_logs`（`MONITOR_PROFILE_UPDATED`），不写 `staff_status_logs` | `UpdateMonitorProfileSchema` |
| `/api/dream/v1/admin/monitors/lookup` | `POST` | `requireRole(['admin'])` + 验活 | 按邮箱检索 M0A 正常生效账号（防枚举脱敏返回 + 状态 `ELIGIBLE` \| `ALREADY_ACTIVE_MONITOR` \| `HANDOVER_FROZEN` \| `ELIGIBLE_REHIRE` \| `ACCOUNT_BANNED` \| `NOT_FOUND`） | `LookupStaffAccountByEmailSchema` (`{ email }`) |
| `/api/dream/v1/admin/monitors/:id/rebind` | `POST` | `requireRole(['admin'])` + 验活 | 单人/批量改绑在职老师、小班（前置拦截在途待付款单）及封禁班长试课档案 | `BulkRebindMonitorSchema` |
| `/api/dream/v1/admin/monitors/:id/handover/start` & `cancel` | `POST` | `requireRole(['admin'])` + 验活 | 开启（非本人）/ 取消交接冻结 | - |
| `/api/dream/v1/admin/monitors/:id/dismiss` | `POST` | `requireRole(['admin'])` + 验活 | **硬前置 `status === 'HANDOVER_FROZEN'`** + 双防线原子复检后解除班长职务（禁解除本人；**安全防线未接入时 Fail-Closed `503`**） | `{ confirmDisplayName }` |
| `/api/dream/v1/admin/price-tiers` | `GET` / `POST` | `requireRole(['admin'])` (+ 验活) | 全局价位字典列表（按积分升序） / 新增 `1–200` 档位（**Service 自动派生 `labelZh = "${points}积分"`, `labelEn = "${points} Pts"`**） | `CreatePriceTierSchema` |
| `/api/dream/v1/admin/price-tiers/audit-logs` | `GET` | `requireRole(['admin'])` | 全局价位字典【只读配置审计日志】分页（含 `[删除]` 记录，永不可删） | Query `limit, offset` |
| `/api/dream/v1/admin/price-tiers/:id/disable`<br>`/enable` / `DELETE` | `POST` / `DELETE` | `requireRole(['admin'])` + 验活 | 停用（三防线 + 存量待排 TS 影响确认 `confirmAffectedTs`）/ 重新启用 / 四零使用错档移除（**未接入用量校验适配器时 Fail-Closed `503`**） | `{ confirmAffectedTs? }` |
| `/api/dream/v1/{monitor\|admin}/me/wechat-qr` | `PUT` | `monitor` / `admin` + 验活 | 班长/管理员在 Tab 4 个人中心维护本人 `wechat_qr_key` | `{ wechatQrKey: string \| null }` |

```typescript
// dream-core/src/modules/teacher/teacher.types.ts
import { z } from 'zod';

export const GalleryPhotoItemSchema = z.object({
  key: z.string().min(10).max(255),
  sortOrder: z.number().int().min(0).max(5),
  isPrimary: z.boolean(),
});

export const CreateTeacherSchema = z.object({
  displayName: z.string().trim().min(1).max(64),
  nationalityTimezone: z.string().trim().min(1).max(64),
  currentPriceTierId: z.string().length(12),
  monitorProfileId: z.string().length(12).optional(), // V1.6 方案 B：禁止传 null；admin 缺省时由服务端解析为唯一 is_platform_direct = TRUE 受保护班长档案 ID
  accountEmail: z.string().trim().email().transform((v) => v.toLowerCase()).optional(),
  introZh: z.string().trim().min(1).max(2000),
  introEn: z.string().trim().min(1).max(2000),
  galleryPhotos: z.array(GalleryPhotoItemSchema).max(6).optional().default([]), // 0–6 张风采照
  avatarCropKey: z.string().min(10).max(255), // 256x256 WebP
  videoKey: z.string().min(10).max(255).nullable().optional(),
  classinQrKey: z.string().min(10).max(255).nullable().optional(),
});

export const CreatePriceTierSchema = z.object({
  points: z.number().int().min(1).max(200),
});
// PriceTierService 派生规则（对齐 AC-1B-09b #2）：
// labelZh = `${points}积分`, labelEn = `${points} Pts`（写入 dream.price_tiers NOT NULL 列）

export const UpdateTeacherWeeklyTemplateSchema = z.object({
  expectedVersion: z.number().int().min(0),
  confirmConflicts: z.boolean().optional().default(false),
  // key: "1".."7" (Mon..Sun), value: "HH:MM" (06:00..23:30 step 30m, 36 slots total)
  slotsByDay: z.object({
    '1': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
    '2': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
    '3': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
    '4': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
    '5': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
    '6': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
    '7': z.array(z.string().trim().regex(/^(0[6-9]|1[0-9]|2[0-3]):(00|30)$/)).max(36),
  }),
});

export const TeacherResignationSchema = z.object({
  resignationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // 北京时间 YYYY-MM-DD (UTC+8)
  reason: z.string().trim().max(200).optional(),
});
```

**V1.3 班长档案编辑请求契约**（字段约束与委任端点同口径，账号归属不可写入）：

| 字段 | 必填 | 约束 | 说明 |
|---|---|---|---|
| `displayName` | 是 | `trim` 后 1–64 字符 | 班长显示名称 |
| `phone` | 否 | `trim` 后最长 32 字符 | `null` 表示清除 |
| `wechatQrKey` | 否 | `trim` 后最长 255 字符 | 私有二维码对象 Key，`null` 表示清除 |

**V1.2 管理列表统一投影契约（服务端脱敏，仅管理视图）**：

```typescript
// dream-core/src/modules/teacher/teacher.types.ts
export interface PendingTeacherPriceScheduleSummary {
  id: string;
  toPriceTierId: string;
  toPriceTierPoints: number | null;
  toPriceTierLabelZh: string | null;
  toPriceTierLabelEn: string | null;
  effectiveDate: string;
}

export interface StaffTeacherListItemDto extends TeacherProfileWithDetailsRecord {
  // 由 AuthAccountPort.findByIds(accountIds) 批量聚合；无绑定账号/查询降级时为 null。
  // 必须是 maskEmailAddress(account.email) 的结果，严禁返回完整明文 Email。
  emailMasked: string | null;
  pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;
  photoUrl?: string | null;
}

export interface MonitorTeacherListItemDto extends TeacherProfileRecord {
  // 班长视图使用 findByMonitorProfileId 定向查询后附加脱敏邮箱，不展开 admin 专属明细。
  emailMasked: string | null;
  photoUrl?: string | null;
}

export interface MonitorListItemDto extends MonitorProfileRecord {
  // 同上；家长端公开老师列表不包含该字段。
  emailMasked: string | null;
}

export interface TeacherSelfMonitorInfo {
  id: string;
  displayName: string;
  wechatQrKey: string | null; // 班长未上传或已离职时为 null
}

export interface TeacherSelfProfileDto extends TeacherProfileWithDetailsRecord {
  photoUrl?: string | null;
  videoUrl?: string | null;
  pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;
  monitor: TeacherSelfMonitorInfo | null; // 未绑定班长时为 null
}
```

**V1.4 老师本人名片与私有二维码鉴权契约**：
- `GET /api/dream/v1/teacher/me/profile`（`requireRole(['teacher'])`）：按 `request.identity.teacherProfile.id` 查询非 `RESIGNED` 老师档案及所属未离职班长，并通过 `hydrateTeacherMediaUrls` 解析公开媒体域名（`photoUrl`、`galleryPhotos[].url`、`videoUrl`）；私有 `classinQrKey` 与 `monitor.wechatQrKey` 不拼公开域名，由前端调用 `POST /api/dream/v1/files/read-url`（`resourceType: 'teacher_classin_qr'` / `'monitor_wechat_qr'`）获取短时效签名读链。
- 前端只读预览路由 `/teacher/card`（`allowedRoles: ['teacher']`，`backTo: '/teacher/home'` 隐藏底栏），展示头像、英文名、价位、负责班长（未绑定显示 `暂未绑定班长`）、风采相册灯箱、中英双语简介、MP4 试讲视频与 ClassIn 二维码。

---

### 4.4 数据库存储与模型设计 (Database Modeling)

全部表归属单 Schema `dream.`，主键为 `VARCHAR(12)`（`generateShortUuid()`），迁移脚本 `db-schema/migration_v008_m1b_teacher_monitor_pricing.sql`：

```sql
-- 1. 升级 dream.monitor_profiles（补齐微信二维码、委任与交接冻结期字段）
ALTER TABLE dream.monitor_profiles
    ADD COLUMN IF NOT EXISTS wechat_qr_key VARCHAR(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS appointed_by VARCHAR(12) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS appointed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS handover_frozen_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS handover_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS resigned_by VARCHAR(12) DEFAULT NULL;

-- 2. 新建 dream.price_tiers（全局老师价位字典：创建后 points 不可改，未用可软删，已用仅停用/启用）
CREATE TABLE IF NOT EXISTS dream.price_tiers (
    id VARCHAR(12) PRIMARY KEY,
    points INTEGER NOT NULL CHECK (points >= 1 AND points <= 200),
    label_zh VARCHAR(32) NOT NULL,
    label_en VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    created_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_price_tier_status CHECK (status IN ('ACTIVE', 'DISABLED'))
);

-- 允许未用错档软删除后重新新增同积分；禁止与启用中或已停用档位重复
CREATE UNIQUE INDEX IF NOT EXISTS uq_price_tiers_points_active
ON dream.price_tiers (points)
WHERE deleted_at IS NULL;

-- 3. 升级 dream.teacher_profiles（历史 migration_v008 曾放开为可空；V1.6 方案 B 已由 migration_v026 回填并恢复 NOT NULL，详见下方增量迁移）
ALTER TABLE dream.teacher_profiles
    ALTER COLUMN monitor_profile_id DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS nationality_timezone VARCHAR(64) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS current_price_tier_id VARCHAR(12) DEFAULT NULL REFERENCES dream.price_tiers(id),
    ADD COLUMN IF NOT EXISTS avatar_crop_key VARCHAR(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS avatar_crop_source_key VARCHAR(255) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS gallery_photos JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS resignation_date DATE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS resignation_set_by VARCHAR(12) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS resignation_set_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivate_count INTEGER NOT NULL DEFAULT 0;

-- 保证每个 M0A account_id 全生命周期最多绑定 1 个未删除老师档案（已离职须走再入职复用，严禁建重号）
CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_profiles_account_unique
ON dream.teacher_profiles (account_id)
WHERE account_id IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_price_tier
ON dream.teacher_profiles (current_price_tier_id)
WHERE deleted_at IS NULL AND status <> 'RESIGNED';

CREATE INDEX IF NOT EXISTS idx_teacher_profiles_resignation_scan
ON dream.teacher_profiles (resignation_date)
WHERE deleted_at IS NULL AND status <> 'RESIGNED' AND resignation_date IS NOT NULL;

-- 4. 新建 dream.teacher_price_schedules（单师预约定时调价计划：最多 1 条 PENDING）
CREATE TABLE IF NOT EXISTS dream.teacher_price_schedules (
    id VARCHAR(12) PRIMARY KEY,
    teacher_profile_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
    from_price_tier_id VARCHAR(12) NOT NULL REFERENCES dream.price_tiers(id),
    to_price_tier_id VARCHAR(12) NOT NULL REFERENCES dream.price_tiers(id),
    effective_date DATE NOT NULL, -- 固定为下一轮首日 (周一 UTC+8)
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    created_by VARCHAR(12) NOT NULL,
    applied_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    cancelled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    cancelled_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_price_schedule_status CHECK (
        status IN ('PENDING', 'APPLIED', 'CANCELLED_MANUAL', 'CANCELLED_BY_IMMEDIATE', 'CANCELLED_BY_RESIGN')
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_pending_price_schedule
ON dream.teacher_price_schedules (teacher_profile_id)
WHERE status = 'PENDING' AND deleted_at IS NULL;

-- 5. 新建 dream.teacher_weekly_templates（2色常规可约时段模板：UTC+8 单师单行 + 乐观锁）
CREATE TABLE IF NOT EXISTS dream.teacher_weekly_templates (
    id VARCHAR(12) PRIMARY KEY,
    teacher_profile_id VARCHAR(12) NOT NULL REFERENCES dream.teacher_profiles(id),
    slots_by_day JSONB NOT NULL DEFAULT '{"1":[],"2":[],"3":[],"4":[],"5":[],"6":[],"7":[]}'::jsonb,
    version INTEGER NOT NULL DEFAULT 1,
    updated_by VARCHAR(12) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_weekly_template_teacher
ON dream.teacher_weekly_templates (teacher_profile_id);

-- 6. 新建 dream.staff_status_logs（老师/班长状态流转时间轴 Append-Only，家长/老师端隐藏）
CREATE TABLE IF NOT EXISTS dream.staff_status_logs (
    id VARCHAR(12) PRIMARY KEY,
    entity_type VARCHAR(16) NOT NULL, -- 'TEACHER' | 'MONITOR'
    entity_id VARCHAR(12) NOT NULL,
    from_status VARCHAR(24) DEFAULT NULL,
    to_status VARCHAR(24) NOT NULL,
    trigger_source VARCHAR(40) NOT NULL,
    actor_account_id VARCHAR(12) DEFAULT NULL,
    reason VARCHAR(200) DEFAULT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_staff_status_log_type CHECK (entity_type IN ('TEACHER', 'MONITOR'))
);

CREATE INDEX IF NOT EXISTS idx_staff_status_logs_entity
ON dream.staff_status_logs (entity_type, entity_id, created_at DESC, id DESC);
```

---

### 4.5 核心工程细节与定时批处理

1. **相册顺序（0–6 张）、公开链接补全与私有 QR 处理**：
   - `gallery_photos` 支持 **0–6 张**，经浏览器等比压缩至最大宽 `768px` WebP (`<= 1MB`, `bizType: 'teacher_photo'`)；第 1 张同步回写 `photo_key`（0 张时 `photo_key = null`）；
   - `StaffController` 读取 `S3_PUB_PUBLIC_DOMAIN` 将非 `http(s)` 的相对 `photoKey` 与 `galleryPhotos[].key` 补全为完整公开访问 URL（`photoUrl` / `galleryPhotos[].url`），确保重新编辑老师档案与列表卡片均能稳定回显；
   - `classin_qr_key` (`teacher_classin_qr`) 与 `wechat_qr_key` (`monitor_wechat_qr`) 均走 [infra_shared_foundations.md](./infra_shared_foundations.md) 私有桶 + `POST /api/dream/v1/files/read-url` 鉴权签发，绝不落盘至公开 CDN；编辑表单打开时同步签发私有读 URL 回显。
2. **既有 V0 Mapper 清理与 `status` / 账号封禁门禁补齐**：
   - 彻底从 [TeacherProfileMapper.ts](../../dream-core/src/db/TeacherProfileMapper.ts) 和 [teacherProfile.types.ts](../../dream-core/src/types/teacherProfile.types.ts) 删除废止的 `level_id`、`skill_course_type_ids`、`CourseTypeRow`、`TeacherLevelRow` 等残留代码，确保 `create()` / `update()` / `find*()` 与 `schema.sql + migration_v008` 100% 匹配；
   - 保留 [MonitorProfileMapper.ts](../../dream-core/src/db/MonitorProfileMapper.ts) 既有的 `status` 过滤与最小投影，补齐 `MonitorProfileRow/Record`、`TeacherProfileRow/Record` 完整领域模型的 `status` / `resigned_at` 字段映射与 `create()` 写入；`TeacherProfileMapper.findPublicList()` / `findPublicById()` 必须同时校验 `tp.status = 'ACTIVE' AND tp.account_id IS NOT NULL AND (tp.resignation_date IS NULL OR tp.resignation_date > CURRENT_DATE_UTC8)` 并排除 M0A 已封禁/未激活账号；
   - 在 `TeacherProfileService` 与 `MonitorGovernanceService` 管理视图中调用 `AuthAccountPort` 批量聚合 `emailMasked` 与 `isAccountBanned` 状态徽章（支撑 `账号已封禁` 标红展示）。
3. **「有效价位」单一真相源 & 对外只读契约（消除物化列双源分歧）**：
   - **单一取价铁律**：全系统**所有业务算价与排课价位校验（`M2A` 录单/自动续费、`M3A`/`M3D` 约排校验）严禁直接读取 `teacher_profiles.current_price_tier_id`**，必须 100% 统一调用 **`TeacherPricingQueryPort.getEffectiveTierOnDate(teacherId, targetDateUtc8)`**（纯函数 Read-Through 现算：若存在 `status = 'PENDING'` 且 `targetDateUtc8 >= effectiveDate` 返回 `toPriceTier`，否则返回 `currentPriceTier`）；`M1B` 详情/列表展示「当前生效价位」亦复用 `getEffectiveTierOnDate(teacherId, todayUtc8)`。
   - **物化列与 `00:05` 延迟容忍说明**：`teacher_profiles.current_price_tier_id` 仅作为基础槽位与列表索引冗余，由 TaskRelay 每日 `00:05` (`5 0 * * *`) 触发的 Worker 将 `effective_date <= today_utc8` 的 `PENDING` 落盘为 `APPLIED` 并补写【档案变动日志】。因全量取价与可约性已做 Read-Through 现算，**即使 `00:05` 定时任务因重启/积压延迟数小时，业务算价（续费/约课）与 `>= D` 离职日熔断的准确度容忍误差为 0**（仅老师工作台 SSE 强制下线与审计日志落盘延后至 Worker 追平）。
   - `TeacherAvailabilityQueryPort.isBookableOnDate(teacherId, dateUtc8)`：校验 `status = 'ACTIVE' && accountId !== null && !isAccountBanned && (resignationDate === null || dateUtc8 < resignationDate)`，并透出 `teacher_weekly_templates`。
4. **Fail-Closed 装配守卫（杜绝空桩放行不可逆操作）**：
   - `StaffLifecycleGuardPort`（用于 `dismissMonitor` / `resignTeacher`）与 `PriceTierUsageCheckPort`（用于 `disablePriceTier` / `deletePriceTier`）**严禁注入“返回 0 引用/待交接”的静默放行桩**。
   - 在下游 `M1C`/`M2A`/`M3`/`M5A` 表尚未落地并装配真实适配器前，默认注入 **`FailClosedGuardStub`**：凡触发 `dismissMonitor`、`setTeacherResignation`、`disablePriceTier`、`deletePriceTier` 时，必须立即抛出 **`503 SERVICE_UNAVAILABLE (GUARD_NOT_READY)`** 物理拒绝对未就绪的高危操作放行；并在 `dream-backend` 组合根加装启动/单测断言验证。
5. **`dream-worker` TaskRelay 周期批处理 (`Asia/Shanghai` · 幂等补漏)**：
   - **`00:05 UTC+8` (`5 0 * * *`) 每日任务**（使用 `<= scheduledDateUtc8`，优先读取 `x-relay-scheduled-time` 保证服务重启与重试自动补漏且不跨日漂移，单师事务幂等）：
     1. 将到达 `resignation_date <= CURRENT_DATE_UTC8` 的老师单事务流转为 `RESIGNED`、作废 `PENDING` 调价计划、写 `staff_status_logs` + `audit_logs`，并调 `IdentityContextService.invalidateRoleDirectoryCache()` + SSE 收回老师工作台；
     2. 将 `effective_date <= CURRENT_DATE_UTC8` 的 `PENDING` 调价计划切换 `teacher_profiles.current_price_tier_id`、更新计划为 `APPLIED` 并写 `audit_logs`。
   - **每日 `01:00 UTC+8` 超时解冻任务**：扫描 `monitor_profiles.status = 'HANDOVER_FROZEN' AND handover_expires_at <= NOW()` 的班长，自动恢复 `ACTIVE`、写日志并向平台管理员发 M4 站内中性卡提醒。
6. **前端列表缓存选型与去技术自白 (`AC-1B-10a` / `AC-1B-11` / `AC-1B-30`)**：
   - 家长端选课大厅与班长/管理员老师列表采用 **Mode A（端侧全量 + Pinia 0ms 排序筛选）**，配合 **L3 `snapshots`** 仅缓存脱敏公开老师列表快照以支撑弱网/断网只读浏览；
   - 班长管理列表与价位字典全部写操作严格归 **L4 `NetworkOnly`**；
   - 家长端 UI 严禁出现“公开履历已脱敏”、“离线快照”、“不展示课酬”等研发自白文案。
7. **管理列表脱敏 Email 批量聚合（V1.2）**：
   - `TeacherService.listAdminTeachers()`、`TeacherService.listMonitorTeachers()` 与 `MonitorService.listMonitors()` 在返回前收集当前列表全部 `accountId`，**一次**调用 `AuthAccountPort.findByIds(accountIds)` 批量聚合账号邮箱，并对每项调用 `maskEmailAddress()` 生成 `emailMasked`；严禁逐条串行查询或在 Mapper 中跨库 JOIN auth-core 表；
   - `listAdminTeachers()` 沿用 `findAllWithDetails()`；**`listMonitorTeachers()` 必须沿用 `findByMonitorProfileId()` 定向查询**，严禁先全表加载再内存过滤（避免随全校老师规模放大每次班长列表的查询成本）；
   - `accountId` 为空（平台直管/未划拨老师）或账号查询失败时，`emailMasked` 降级为 `null`，**列表请求不得因此返回 500**；`findByIds` 必须按账号隔离失败（`Promise.allSettled` 或逐账号捕获），单个账号异常不得阻断整批；
   - 完整明文 Email **只允许存在于后端适配器内存**，不得进入任何 DTO、日志、SSE 事件或端侧 IndexedDB；家长公开老师列表（`findPublicList`/`findPublicById`）的投影与缓存继续保持零 Email；
   - 前端老师管理卡片在姓名/归属班长信息下方新增 `emailMasked` 展示行（`v-if` 非空，`truncate` 单行）；班长管理卡片沿用既有 `emailMasked` 展示位，仅需后端回填即可生效。不得在前端做截断式脱敏，也不得展示完整 Email。
8. **管理员编辑班长档案（V1.3）**：
   - **无 DDL 变更**：复用 `dream.monitor_profiles` 既有的「显示名称 / 电话 / 微信二维码」列及其更新能力，本能力只新增校验规则、领域行为与对外契约；
   - **领域行为契约**：更新在事务内锁定目标档案（不存在 → `404 MONITOR_NOT_FOUND`）；仅 `ACTIVE` / `HANDOVER_FROZEN` 可编辑（`RESIGNED` → `409 MONITOR_EDIT_FORBIDDEN`）；只对请求中**显式提供**的字段落库，未提供的保留原值，`null` 表示清除；仅对实际发生变化的字段写字段级审计（`MONITOR_PROFILE_UPDATED`），无变化不写；职务状态不变，因此不产生状态流转记录；
   - **与既有写入端点并存**：班长本人自助 `PATCH /monitor/me/qr` 与个人中心自助维护端点 `PUT /{monitor|admin}/me/wechat-qr`（见本章 §4.3 API 表）保持独立；管理员对他人班长使用新增端点；三者共用同一 `monitor_wechat_qr` 私有文件策略，不产生重复写入路径；
   - **私有二维码上传/预览**：二维码按平台统一私有文件策略处理（私有桶、专用前缀、允许的图片类型、≤1MB、无公开 URL），仅保存对象 Key；预览通过 `POST /files/read-url` 鉴权签发短时 URL（180s），请求中的 `resourceType` 必须与策略声明的 `monitor_wechat_qr` 一致、`resourceId` 为班长档案 ID；严禁将私有 Key 拼接至公开 CDN 域名；
   - **管理端交互与文案**：管理端新增「编辑班长」入口与表单，字段与校验同委任流程；表单不提供账号 ID 手写项；保存后原地刷新列表；新增文案须双语齐备；
   - **越权与审计防线**：仅管理员且强制验活；二维码预览受 Fail-Closed 文件访问守卫约束（守卫未就绪时拒绝签发，不得降级为公开直链）；字段级审计使「谁在何时改了班长姓名/电话/二维码」可回溯，与班长自助维护形成互补。
9. **V1.4 调价弹窗、离职抽屉、模板文案与全站图片放大**：
   - `TeacherService.listAdminTeachers()` 通过 `TeacherPriceScheduleMapper.findAllPending()` 聚合待生效计划 (`pendingPriceSchedule`)，前端调价弹窗顶部只读展示**当前价位**与**待调价位**，底部默认主按钮命名为 **`下轮生效调价`**，已有待生效计划时点提交触发强提示二次确认并传 `confirmOverwrite: true` 覆盖更新；
   - 老师离职日期录入采用 `DreamBottomSheet` 抽屉紧凑网格，支持选择今天（`UTC+8`）起未来 60 天（后端不做范围拦截）；
   - 老师管理卡片模板按钮文案为 **`每周可约模板`**，模板编辑面板内部标题为 **`每周常规可约模板`**；
   - 新增通用简洁全屏灯箱组件 `DreamImagePreviewModal`（支持单图及多图上一张 / 下一张切换），覆盖老师风采相册、ClassIn 二维码、班长微信二维码、用户/学员头像与课件封面。
10. **V1.5 班长录入草稿、周模板协同、冻结拦截与 36 格全时段**：
    - **班长录入与编辑权限收口**：`POST /monitor/teachers` 强制设置 `accountId = null`、`monitorProfileId = callerMonitorId`，校验 `monitorProfile.status === 'ACTIVE'`（否则 `403 MONITOR_HANDOVER_FROZEN`）及 `currentPriceTierId` 属于 `ACTIVE` 价位字典；`PATCH /monitor/teachers/:id` 与 `PUT /monitor/teachers/:id/weekly-template` 同口径校验班长非 `HANDOVER_FROZEN`、归属权匹配，且拒绝操作 `RESIGNED` 老师（`409 TEACHER_RESIGNED_READONLY`）；
    - **周模板关闭时段冲突检测与 M4 通知闭环**：`TeacherService.updateWeeklyTemplate` 对比旧模板与新模板，计算被关闭的 `(weekday, slot)` 集合，并在事务内查询 `TeacherSlotOccupancyMapper` 自 `todayUtc8` 起的未来占用记录（`LESSON_PRIMARY` / `LESSON_SUB_COVER` / `RENEWAL_HOLD`）。命中占用且 `confirmConflicts !== true` 时抛出 `409 WEEKLY_TEMPLATE_CONFLICTS`（`details` 仅返回 `{ conflictCount, closedSlotCount }`，**严禁含任何学员姓名**）；传 `confirmConflicts: true` 后落盘并通过 `M4NotificationPort`（`controlledTag: 'CLASS_COLLABORATION'`、`cardSurface: 'WARNING_YELLOW'`、`sendEmail: false`）同事务入队、提交后 `flushPostCommit`：① 当操作人非老师本人且 `teacher.accountId` 存在时，向老师本人（`TEACHER` 视角）发送 1 条站内提醒；② 若老师归属班长非操作人，向负责班长（`MONITOR` 视角）发送 1 条；③ 对受影响的小班主理人（`GROUP_MASTER` 视角）与 1v1 固定位家长（`PARENT` 视角）去重发送站内提醒；
    - **前端统一**：`TeacherDirectoryView.vue` 对 `monitor` 开放 `[ + 录入新老师 ]`（隐藏邮箱查验/绑定与调价）、开放 `[ 每周可约模板 ]`（并在 `monitorProfile.status === 'HANDOVER_FROZEN'` 时禁用写操作并提示冻结原因），模板网格统一引用 `ALL_36_SLOTS`（`06:00–23:30` 36 格），处理 `409 WEEKLY_TEMPLATE_CONFLICTS` 二次确认与 `409 STALE_DATA_CONFLICT` 刷新提示。

---

## 5. 风险评估与规避措施 (Risks & Mitigation)

| 风险描述 | 影响级别 | 发生概率 | 规避与缓解手段 |
|---|---|---|---|
| **安全防线未接入真实适配器时高危端点误放行** | 高 | 高 | 严禁注入返回 0 的静默放行桩；默认注入 `FailClosedGuardStub`，在真实 `StaffLifecycleGuardPort` / `PriceTierUsageCheckPort` 就绪前调用 `dismiss`/`resign`/`disable`/`delete` 直接 `503 GUARD_NOT_READY` |
| **取价消费方直读 `current_price_tier_id` 导致新轮 `00:05` 前算错价** | 高 | 中 | 订死 `TeacherPricingQueryPort.getEffectiveTierOnDate`（Read-Through 现算）为全站唯一取价真相源，加装「`effective_date` 当日 `worker` 未跑前」分歧单测断言 M2A 仍取 `to-tier` |
| **多管理员并发新增相同积分价位或并发停用仅剩最后 1 档** | 高 | 低 | `PriceTierService` 写操作在 `executeTx` 内获取 `pg_advisory_xact_lock('dream:price_tiers')` 串行校验三防线/四零门槛，且 DB `uq_price_tiers_points_active` 兜底唯一 |
| **未冻结班长直接调用解除导致复检与提交之间漏入新单/新 TS** | 高 | 中 | **`dismissMonitor` 事务内硬前置校验 `status === 'HANDOVER_FROZEN'`（否则 `409 MONITOR_MUST_FREEZE_FIRST`）**；冻结期让 M2A 跳过续费并阻断新收款，锁行后再次原子复检防线一、防线二 |
| **老师离职日 `D` 变更后未按新日期重过四防线导致漏交接** | 高 | 中 | `PATCH /admin/teachers/:id/resignation` 修改 `D` 时无条件按新 `D` 重新执行完整四防线校验，不缓存旧校验结果 |
| **预约调价（设置或撤销）错过第 4 周周一 `08:30` 自动续费截点** | 高 | 中 | `POST` 与 `DELETE /price-schedule` 同口径校验 `now < fourthWeekMonday0830Utc8`，过截点一律返回 `400 PRICE_SCHEDULE_CUTOFF_PASSED` |
| **跳过前端直接 PATCH 删除主图导致无主图或头像失配** | 中 | 中 | 服务端强制不变量校验：必须恰好 1 张 `isPrimary: true` 且主图变化时必须提供新 `avatarCropKey` 并同步 `avatar_crop_source_key`，否则 `400 PRIMARY_AVATAR_CROP_REQUIRED` |
| **管理列表邮箱批量聚合失败拖垮列表或完整 Email 外泄** | 中 | 低 | 列表返回前仅一次 `AuthAccountPort.findByIds` 批量查询；单账号缺失/异常降级 `emailMasked: null` 不阻断整批；DTO 只输出 `maskEmailAddress()` 结果；家长公开列表与 L3 快照零 Email；日志与 SSE 严禁打印完整邮箱 |
| **班长处于冻结态期间修改名下老师或跨组越权改绑/绑号** | 高 | 中 | 班长端写接口（`POST /monitor/teachers`、`PATCH /monitor/teachers/:id`、`PUT /monitor/teachers/:id/weekly-template`）双层校验 `monitor.status === 'ACTIVE'`，冻结态拦截 `403 MONITOR_HANDOVER_FROZEN`；账号绑定/换绑仅对 `admin` 开放 |
| **管理员编辑班长姓名/电话/二维码未留痕或私有 QR 误走公开 CDN** | 中 | 中 | `PATCH /admin/monitors/:id` 强制验活 + `admin` 角色；仅对实际变化字段写 `MONITOR_PROFILE_UPDATED` 字段级审计；二维码仅接受 `monitor_wechat_qr` 私有 Key，预览走 Fail-Closed `/files/read-url` 且 `resourceType` 必须与策略一致，禁止拼接公开域名 |

---

## 6. 实施与交付计划 (Implementation Plan)

| 阶段 | 目标包 | 交付成果与内容简述 | 预计工时 |
|---|---|---|---|
| **Phase 1: Schema 与 V0 清理** | `db-schema` + `dream-core` | 编写 `migration_v008_m1b_teacher_monitor_pricing.sql` 并同步 `schema.sql`；清理 `TeacherProfileMapper.ts` / `teacherProfile.types.ts` V0 残留列，补齐 `MonitorProfileRecord`/`TeacherProfileRecord` `status` 映射及 `findPublicList` 门禁 | 1 天 |
| **Phase 2: L0/L2 Mapper 与核心 Services** | `dream-core` | 新增 4 个 Mapper 与 5 个领域 Service + 反转端口接口（含 `MonitorHandoverWorkflow` L5 配合、`FailClosedGuardStub`、主图不变量、分歧窗口单测与 `08:30` `POST`/`DELETE` 截点单测）+ DI 白盒单测 | 3.5 天 |
| **Phase 3: Backend 接口与 Worker 批处理** | `dream-backend` + `dream-worker` | 挂载 parent/teacher/monitor/admin 路由与控制器（含 `FileAccessGuardPort` 与组合根 Fail-Closed `503 GUARD_NOT_READY` 装配断言）+ `00:05`/`01:00` TaskRelay 周期 Job | 2 天 |
| **Phase 4: Frontend 列表、模板与字典页面** | `dream-frontend` | 落地家长选师与相册灯箱、双端共用 3 段式老师列表、综合档案抽屉（拖拽排序+1:1裁切）、2 色常规可约时段页、班长管理台与价位字典页 | 4 天 |
| **Phase 5 (V1.3): 班长档案编辑补齐** | `dream-core` + `dream-backend` + `dream-frontend` | `PATCH /admin/monitors/:id` 请求契约与领域编辑能力（字段级审计）+ 班长管理端「编辑」入口（姓名/电话/二维码代传与私有预览）+ 双语文案 + 各层单测；无 DDL 变更 | 0.5 天 |
| **Phase 6 (V1.5): 班长权限收口与周模板协同** | `dream-core` + `dream-backend` + `dream-frontend` | 补齐 `POST /monitor/teachers`、`GET /monitor/price-tiers`、`GET/PUT /monitor/teachers/:id/weekly-template`、冻结班长拦截、离职老师只读守卫、周模板冲突二次确认与 M4 通知老师本人及全栈单测 | 1 天 |

---

## 7. 生产防线：安全、监控与回滚预案 (Production Readiness)

### 7.1 安全与合规设计（对齐 `TDD_STANDARDS.md §3`）
1. **IDOR 物理隔离**：班长写老师仅允许 `teacher.monitorProfileId === callerMonitorId` 且班长状态非 `HANDOVER_FROZEN`（否则 `403 MONITOR_HANDOVER_FROZEN`）；老师 M0A 账号绑定与换绑仅限 `admin`；家长公开 DTO 物理剔除 `accountId`、真实邮箱、离职/内部审计日志；管理员/班长变动日志对家长/老师完全不可见。
2. **高危操作二次验活**：班长委任/改绑/解除、老师账号绑定/改价/离职/再入职、价位字典增停删启均强制叠加 `verifyActiveAccount`（策略 B）。
3. **私有文件权限隔离**：`teacher_classin_qr` 与 `monitor_wechat_qr` 均通过 `S3_PRI_BUCKET` + `POST /api/dream/v1/files/read-url` 鉴权读取（`teacher_classin_qr` 允许老师本人、`admin`、负责班长及已购课家长；`monitor_wechat_qr` 允许班长本人、`admin`、归属该班长的老师及关联家长）。
4. **管理列表 PII 脱敏（V1.2）**：老师/班长管理列表的 `emailMasked` 必须在服务端 DTO 层由 `maskEmailAddress()` 生成后返回，完整明文 Email 不出后端；家长端公开老师列表与 L3 `snapshots` 物理不含 Email 字段；前端仅做纯文本展示，严禁自行拼接或反推完整邮箱。
5. **V1.3 班长档案编辑防线**：`PATCH /admin/monitors/:id` 仅限 `admin` 且叠加策略 B 验活；账号 ID 与职务状态不在可写字段内；姓名/电话/二维码变更以字段级差异审计写入审计日志；代传二维码的预览须以 `resourceType: 'monitor_wechat_qr'` + 班长档案 ID 走鉴权签发的短时 URL，Fail-Closed 守卫未就绪时拒绝签发而非降级为公开直链。

### 7.2 监控、告警与回滚预案
- **黄金指标**：`00:05` 离职/调价切轮批处理成功状态、`409 MONITOR_DISMISS_BLOCKED` / `409 TEACHER_RESIGN_BLOCKED` 明细告警、`403` 越权改价探测告警。
- **回滚预案**：若新表发布需代码回滚，保留 `migration_v008` 表结构与 `staff_status_logs`/`audit_logs` 留痕，仅回滚容器镜像并停用新 Cron 任务。

---

## 8. 测试策略 (Testing Strategy)

V1.3 班长档案编辑新增用例并入各包既有的 M1B 测试套件，不引入新测试框架。

| 测试类型 | 覆盖范围 | 关键场景 |
|---|---|---|
| **领域规则单元测试** | 编辑字段的校验与领域行为 | 三字段分别/组合更新；未提供字段保留原值、`null` 清除；`RESIGNED` 返回 `409 MONITOR_EDIT_FORBIDDEN`；目标不存在返回 `404 MONITOR_NOT_FOUND`；字段无变化不写审计、有变化写 `MONITOR_PROFILE_UPDATED` |
| **API 集成测试** | `PATCH /admin/monitors/:id` | `admin` + 验活通过并返回更新后的班长档案 DTO；非 `admin` 返回 `403`；字段超长/空姓名返回 `400`；审计记录落库且含 before/after 差异 |
| **管理端单元测试** | 编辑表单与提交交互 | 表单回填既有姓名/电话/二维码 Key；二维码按 `monitor_wechat_qr` 私有策略上传；清除传 `null`；预览的 `resourceType` 合法；保存后列表原地刷新；双语文案齐备且无账号 ID 手写项 |
| **回归与契约** | 既有班长写入路径与私有文件读取 | `PATCH /monitor/me/qr`、`POST /admin/monitors/appoint`、`POST /admin/monitors/:id/rebind`、交接/解除行为不回退；`/files/read-url` 在 Fail-Closed 守卫未注入时拒绝签发，且不产生公开 CDN 链接 |

**通过标准**：新增路径覆盖上述全部成功与失败分支；前端、后端、领域层三套测试全量回归无失败；全量类型检查通过。

---

## 9. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 本地规范领域 | 审计红线与标准（`TDD_STANDARDS.md` & `CODING_STANDARDS.md`） | 本方案对位情况 | 判定 |
|---|---|---|---|
| **分层架构与 Mapper 隔离** | C-S-M，一表一 Mapper，DI 注入 `DatabaseService`，无循环依赖 | 6 张表严格一表一 Mapper；跨模块防线/交接经 L2 Port + L5 Workflow 解耦 | **通过** |
| **实体 ID 与 Schema 规约** | 单 Schema `dream.` + `VARCHAR(12)` 短 ID + `deleted_at` 软删除 | 全部新表显式 `dream.` 前缀，价位删除走 `deleted_at` + 部分唯一索引保留审计 | **通过** |
| **服务端缓存与时间基准** | 禁用裸定时器；周期计算统一 UTC+8 `CycleAnchorCalculator` | 调价生效与截点全走 `CycleAnchorCalculator`；到期切换归口 `dream-worker` | **通过** |
| **端侧缓存与列表选型** | 老师/班长/字典列表采用 Mode A，公开列表支持 L3 离线只读，写走 L4 | 家长/教务老师列表 Mode A + 公开快照 L3 降级；管理写操作严守 L4 | **通过** |
| **媒体直传与私有隔离** | 选图不限原图、相册 `768px` WebP、头像 `256×256`、QR 免压缩私有读取 | 完全对接 `infra_shared_foundations.md` `FILE_BIZ_POLICY_MAP` | **通过** |
| **安全与语言中立** | IDOR、策略 B 验活、`dream-core` 零中文、家长端零技术自白 | `teacher.types.ts` 与 `ApiError` 全英文，家长端严格按 `AC-1B-10a` 去自白 | **通过** |
| **PII 脱敏与列表投影** | Email 必须在服务端 DTO 层脱敏；管理列表展示 `emailMasked`，家长公开列表零 Email | 老师/班长管理列表经 `AuthAccountPort.findByIds` 批量聚合后 `maskEmailAddress()`；公开列表与 L3 快照物理不含 Email 字段 | **通过** |
| **V1.3 班长档案编辑可审计与私有隔离** | 写操作须验活 + 角色门禁 + 字段级审计；私有 QR 不得经公开域名读取 | `PATCH /admin/monitors/:id` 仅 `admin` + 策略 B，字段级差异审计写 `MONITOR_PROFILE_UPDATED`；二维码复用 `monitor_wechat_qr` 私有策略并以合法 `resourceType` 走 `/files/read-url` | **通过** |
| **V1.5 班长老师管理与周模板协同** | 角色隔离 + 冻结拦截 + 冲突确认 + M4 通知 | `POST /monitor/teachers` 禁绑账号锁 `monitorProfileId`；`HANDOVER_FROZEN` 拦截 `403`；`RESIGNED` 拦截 `409`；`06:00–23:30` 36 格；关闭未来占用时段 `409 WEEKLY_TEMPLATE_CONFLICTS` 零姓名二次确认 + `M4NotificationPort` 通知老师本人及相关方 | **通过** |
| **V1.6 方案 B「平台直管」受保护槽位与跨模块契约收口** | `is_platform_direct` 显式标记 + `monitor_profile_id NOT NULL` + 跨模块防误判 | `dream.monitor_profiles` 新增 `is_platform_direct` 唯一部分索引（`migration_v026` 幂等回填存量空值后恢复 `NOT NULL`）；`MonitorService` / `MonitorHandoverWorkflow` 阻断冻结/离职该槽位（`409 MONITOR_PLATFORM_DIRECT_PROTECTED`）；`IdentityContextService` 不为其自动追加 `'monitor'` 角色；`CreditDeductionService` 不误触发兜底清退凭证；`ReportsController` 将其归入 `PLATFORM_CUSTODY` | **通过** |

### V1.6 增量架构与数据契约补充（方案 B · 2026-12-30）

1. **DDL 增量契约（`migration_v026_teacher_monitor_not_null.sql`）**：
   - `dream.monitor_profiles` 新增列 `is_platform_direct BOOLEAN NOT NULL DEFAULT FALSE`，并建立唯一部分索引 `uq_monitor_profiles_platform_direct ON dream.monitor_profiles (is_platform_direct) WHERE is_platform_direct = TRUE AND deleted_at IS NULL`。
   - 迁移脚本针对已上线存量库幂等保证唯一永久主管理员（`dream.admin_accounts WHERE is_permanent_primary = TRUE AND status = 'ACTIVE' AND deleted_at IS NULL`）拥有 1 条 `ACTIVE` 且 `is_platform_direct = TRUE` 的班长档案，将所有 `dream.teacher_profiles WHERE monitor_profile_id IS NULL` 回填至该档案 ID 后，执行 `ALTER TABLE dream.teacher_profiles ALTER COLUMN monitor_profile_id SET NOT NULL`。
2. **领域服务与写校验契约**：
   - **老师创建与改绑**：`CreateTeacherSchema` / `UpdateTeacherProfileSchema` 禁用 `monitorProfileId: null`；管理员创建未显式传 `monitorProfileId` 时，服务端通过 `MonitorProfileMapper.findPlatformDirect()` 解析并绑定平台直管槽位（缺失时 Fail-Closed 返回 `500 PLATFORM_DIRECT_MONITOR_MISSING`）；显式传值或改绑时校验目标班长存在且为 `ACTIVE`。
   - **受保护槽位守卫**：`MonitorService.startOrCompleteResignation` 与 `MonitorHandoverWorkflow.executeHandover`（作为转出方 `fromMonitorId`）前置拦截 `isPlatformDirect === true` 并返回 `409 MONITOR_PLATFORM_DIRECT_PROTECTED`；允许作为转入方 `toMonitorId` 接手离职班长资产；允许管理员经既有 `PATCH /admin/monitors/:id` 维护其显示名、电话与官方微信二维码（不可篡改 `is_platform_direct`）。
   - **班长列表排序与 DTO**：`MonitorProfileMapper.listAll` 按 `is_platform_direct DESC, created_at ASC` 排序使「平台直管」置顶，DTO 透出 `isPlatformDirect: boolean`。
3. **跨模块隐式契约显式收口（Red-Team 防回退）**：
   - **M0A 身份与工作台隔离**：`IdentityContextService.resolveRolesFromCache` 对 `monitor.isPlatformDirect === true` **不**自动追加 `'monitor'` 至 `effectiveRoles`（维持永久主管理员工作台物理隔离），同时保留 `monitorProfile`（含 `isPlatformDirect: true`）供前端识别 `ownMonitorProfileId` 与「⭐ 我亲自管的」。
   - **M2B 课次清退凭证判定**：`CreditDeductionService.resolveHolderInfo` 仅当 `monitorProfile && !monitorProfile.isPlatformDirect` 时返回 `hasMonitorProfile: true`，避免普通管理员清退平台直收订单时误触发兜底凭证拦截。
   - **运营报表「平台托管」口径**：同步见 [operations_reports.md](./operations_reports.md#L273)，`resolveMonitorDisplayByAccountIds` 排除 `isPlatformDirect === true`，保证永久主管理员资产统一归入 `PLATFORM_CUSTODY`。
   - **M0 家长浏览门禁二维码**：同步见 [m0_parent_browse_gate.md](./m0_parent_browse_gate.md#L160)，永久主管理员已上传微信二维码时优先展示，未上传时按既有空值守卫自动回退优先级 2（试课班长二维码）。
4. **回滚与验证策略**：
   - 若上线后需回滚，可在保留 `is_platform_direct` 列与已回填数据的前提下仅回滚应用镜像（向后兼容非空 `monitor_profile_id`）；仅在确需允许空值写入时再执行 `ALTER COLUMN monitor_profile_id DROP NOT NULL`。
   - 测试覆盖：`dream-core` 单测（老师缺省归平台直管、改绑拒 `null`、受保护槽位拒冻结/离职、`IdentityContextService` 角色隔离、`CreditDeductionService` 凭证判定）、`dream-backend` 单测（运营报表排除 `isPlatformDirect`）及 `dream-frontend` UI 审计与构建。

---

## 10. 待定事项与假设清单 (Open Questions & Assumptions)

1. **既有 V0 `TeacherProfileMapper` 清理影响面**：清理 `level_id` / `skill_course_type_ids` 时，需同步检查 `dream-core/tests/` 中是否有针对旧 V0 字段的遗留单测一并重构（已在 Phase 1 纳入）。
2. **默认初始价位种子数据**：`migration_v008`（或 `seed_dev.sql`）需预置 `16积分` / `18积分` / `21积分` 三档初始启用价位，确保满足「全平台至少保留 1 个启用档位」底线。
3. **跨模块守护适配器过渡策略（Fail-Closed 铁律）**：在 `M1C`/`M2A`/`M3`/`M5A` 表未全量建表前，**严禁**对 `StaffLifecycleGuardPort` 与 `PriceTierUsageCheckPort` 注入“返回 0 引用/待交接”的静默放行桩；组合根默认注入 `FailClosedGuardStub`（触发 `dismiss`/`resign`/`disable`/`delete` 直接返回 `503 GUARD_NOT_READY`），直至上游真表与适配器上线后替换并解除阻断。
4. **已确认的 3 项策略决策（2026-12-01 按默认方案定稿）**：
   - **决策 A（`DELETE /price-schedule` 过 `08:30` 截点口径）**：**已确认**同 `POST` 一并受第 4 周周一 `08:30 UTC+8` 截点阻断（返回 `400 PRICE_SCHEDULE_CUTOFF_PASSED`），防止撤销后已出自动续费单与老师价位错配。
   - **决策 B（`dismissMonitor` 必须先冻结 `HANDOVER_FROZEN`）**：**已确认**硬前置校验 `status === 'HANDOVER_FROZEN'`（否则 `409 MONITOR_MUST_FREEZE_FIRST`），与 M1B PRD `§4.4` 流程图一致，彻底封堵 `ACTIVE` 期防线复检后并发插单漏洞。
    - **决策 C（主头像降级裁切责任归属）**：**已确认**由前端在删主图时自动居中裁切新第 1 张并上传，服务端强制执行 `avatarCropKey` 必填与 `avatar_crop_source_key` 一致性硬校验（否则 `400 PRIMARY_AVATAR_CROP_REQUIRED`），保持服务端零原生图像处理二进制依赖。
5. **V1.3 新增决策 D（班长档案可编辑范围与状态门禁，默认方案待确认）**：**默认按** `PATCH /admin/monitors/:id` 仅允许编辑 `displayName` / `phone` / `wechatQrKey` 三字段；`ACTIVE` 与 `HANDOVER_FROZEN` 状态均可编辑（冻结期允许管理员修正联系方式/二维码以保证交接可达），`RESIGNED` 档案返回 `409 MONITOR_EDIT_FORBIDDEN`，如需恢复走既有复用委任流程；账号归属 (`accountId`) 与职务状态**物理不可**经本端点变更，仍走 `rebind` / `handover` / `resign` 专属流程。
6. **V1.3 私有二维码预览 `resourceType` 口径统一**：现有管理端与个人中心在预览班长二维码时传入的 `resourceType` 与平台私有资源类型清单不一致（使用了 `monitor_profile`），按策略应统一为 `monitor_wechat_qr`；实现阶段须同步修正所有预览调用并补测试，避免 Fail-Closed 守卫下预览失败或后续接入真实守卫时越权。
