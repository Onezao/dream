/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 教师周课表全天展开（06:00–24:00）、最少 6 小时智能折叠与跨周临时加开

| 字段 | 内容 |
|---|---|
| **文档状态** | Red-Team Finalized（`D1-A / D2-A / D3-A / D4-A` 已收口，待实施） |
| **Tech Lead / Owner** | Dream Engineering Team |
| **关联 PRD** | [m3a_calendar_grid.md](../prd/m3a_calendar_grid.md) §4.3、§4.8.2、`AC-3A-33` |
| **前序依赖 TDD** | [M3A / M3D 日历与排课](./m3a_m3d_calendar_and_scheduling.md) §4.3.3 / §4.4 / §4.6、[日历载荷压缩](./m3a_calendar_payload_compaction.md)、[已过期时段「过」态](./calendar_expired_slots.md) |
| **涉及包** | `dream-core`、`dream-frontend`（零数据库迁移、零新增 API 端点） |
| **创建日期** | 2026-12-25 |
| **最后更新** | 2026-12-25 |

---

## 1. 上下文 (Context)

目前 Dream 课表已为**自家课表与管理端学员周课表**实现 `06:00–24:00` 全天展开与智能折叠；但**教师周课表**仍停留在旧版「严格外接时间窗 $[T_{\min}, T_{\max}]$ 物理裁剪」模式——如果老师常规模板仅开放晚间 `19:00–21:00`，课表网格只会返回 `19:00–21:00` 共 4 行，早间 `06:00–19:00` 与深夜 `21:00–24:00` 在界面上完全不可见。

本次需求在 `docs/prd/m3a_calendar_grid.md` §4.3、§4.8.2 与 `AC-3A-33` 封板，要求**教师周课表**面向老师本人、班长与平台管理员统一支持展开至 `06:00–24:00`，默认保持至少 6 小时（12 个半小时行）的智能折叠视图，以便老师或所属负责班长/管理员在任意未来周次临时加开早/晚时段。

本变更**不涉及数据库 Schema 变更、不新增 HTTP 路由、不触碰财务/结算状态机、不改动通知投递链路**。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

通过对现网代码的盘点，发现 4 处与新 PRD 的差距：

1. **教师周课表缺少全天折叠轨道**：`CalendarGridService.getTeacherWeekGrid` 未启用 `fullDayFold`，非营业早/晚时段被物理裁掉，老师和班长无法在周课表直接触达早/晚休息格并临时加开；且空周只返回 `10:00–16:00` 12 行（无早/晚折叠条，无法展开 `06:00–24:00`）。
2. **既有全天折叠算法在低课量周存在「补齐行被二次折回」缺陷**：现有 `applyStudentFullDayFold` 在先将窗口扩足至 12 行（6 小时）后，对整段 `[windowStart, windowEnd]` 再次执行连续 $\ge 4$ 格折叠并合并相邻段，导致仅 1–2 节课时实际可见行不足 6 小时。教师视角需严格保证默认直接可见行 $\ge 12$ 行（6 小时），且空周默认窗口为 `10:00–16:00`（区别于学员空周 `16:00–22:00`）。
3. **前端展开控制范围与状态重置缺失**：
   - `CalendarView` 顶部「展开全天 06-24 / 收起空闲时段」按钮目前仅对学员视角（`STUDENT`）展示，未对普通教师周课表放开；
   - 局部展开态 `expandedGaps` 仅在页面初始化时清空，**切换周次或切换老师时未自动重置**，不符合 PRD 自动恢复默认智能折叠的要求。
4. **教师状态与跨组班长对休息格的防御缺口**：
   - `SlotOverrideService.applyAction` 已校验过期（`SLOT_EXPIRED`）、离职日（`TEACHER_RESIGNATION_BLOCKED`）与非负责班长（`FORBIDDEN_CROSS_MONITOR_ACTION`），但**尚未阻断 `PENDING_BIND`（待绑定账号）与无离职日或已终态 `RESIGNED`（已离职）老师**的时段覆盖写入；
   - `getTeacherWeekGrid` 仅对家长端给 `GRAY_OFF` 标 `isReadOnly: true`，非负责班长或非在职老师的 `GRAY_OFF` 格在前端仍可点击弹抽屉，需在网格、抽屉、服务三层形成闭环。

---

## 3. 设计范围 (Scope)

### ✅ 本期范围内 (In Scope)

- **`dream-core`（网格裁剪、载荷与时段覆盖服务）**：
  - 泛化 `CalendarGridService` 全天智能折叠算法：对 `getTeacherWeekGrid` 的非家长角色（`TEACHER` / `MONITOR` / `ADMIN`）启用 `06:00–24:00` 全天折叠；空周（含全周仅剩 `GRAY_EXPIRED` 过期空闲格的周，明确为有意行为）兜底 `10:00–16:00`；非空周严格保底 $\ge 6$ 小时（12 行）直接可见，仅对有效跨度内部 $\ge 2\text{h}$ 空档与首尾区间折叠。
  - `getTeacherWeekGrid` 的 `teacherMeta` 兼容增补可选 `status` 字段，并对非负责班长、`PENDING_BIND` / `RESIGNED` / `>= resignationDate`，以及**教师本人视角下的 `LOCKED_UNAVAILABLE` 锁格**精确标注无课格 `isReadOnly: true`。
  - `SlotOverrideService.applyAction` 增补 `PENDING_BIND`（`409 TEACHER_PENDING_BIND_READONLY`）、`RESIGNED`（`409 TEACHER_RESIGNED_READONLY`）写门禁，并**在 `OPEN` 分支阻断 `TEACHER` 覆盖 `existing.overrideType === 'LOCKED_UNAVAILABLE'`（`403 FORBIDDEN`）**，确保跨周与当日 `<3h` 未过期临时加开权限与边界完全闭合。
- **`dream-frontend`（教师周课表交互与 i18n）**：
  - 教师周课表（排除排课 Step 2 与家长单师可约视图）展示顶部「展开全天 06-24 / 收起空闲时段」按钮并支持逐段点击折叠条展开/收起；沿用现有**单格**动作抽屉提交 `OPEN`（实证既有实现未含同日多选，不新增多选接口）。
  - 引入独立 `isFullDayExpanded` 与单段展开区间 `[startAt, endAt]` 继承机制：同周同师临时加开导致折叠段分裂刷新后，原已展开的全天态或对应区间自动保持展开不回折；切换周次（`cycleOffset` / `weekIndex`）或切换老师/视角目标（`targetId` / `viewKind`）时统一清空恢复默认智能折叠。
  - 未来只读 `GRAY_OFF` 格保持无交互轻度弱化只读态（不弹多余弹窗）；抽屉无课动作区补充角色与教师在职态守卫；新增 `errors.TEACHER_PENDING_BIND_READONLY` 中英文文案。

### ❌ 本期范围外 (Out of Scope)

- **排课复选态 Step 2 选格视图**：继续由前端独立行裁剪器（`computeStep2VisibleRows`）控制，不受本次改动影响。
- **M1B 家长单师可约课表（`PARENT` 角色调用教师周课表）**：继续沿用原外接裁剪行为，不展示全天展开按钮。
- **小班专属周课表（`getGroupClassWeekGrid`）**：保持原主讲底盘裁剪与双格折叠不变。
- **学员/自家周课表既有空周兜底**：继续保持原有 `16:00–22:00` 与既有单测契约，不改变家长/学员端行为。
- **长期常规开放模板编辑、同日/跨日多选批量加开（既有抽屉仅支持单格提交，本期不新增批量多选 UI/接口）、自动作息推荐加开、临时加开后向班长发站内通知**。

---

## 4. 系统架构与核心技术设计 (Technical Solution)

### 4.1 架构分层与 C-S-M 职责

延续 Dream 既有无环 Monorepo 分层（`dream-frontend` → `dream-backend` → `dream-core` → PostgreSQL），零新增数据库表与端口：

| 层级 / 组件 | 职责 | 本次变更点 |
|---|---|---|
| **Core · `CalendarGridService`** | 多视角周课表投影、外接时间窗与折叠计算、只读标记 | 泛化全天折叠算法；对教师周课表（`actor.role !== 'PARENT'`）开启全天智能折叠；补充 `teacherMeta.status` 与非负责班长/非在职教师无课格 `isReadOnly` |
| **Core · `CalendarPayloadCompactor`** | `compactVersion: 1` 载荷压缩与还原 | 保持零破坏兼容：透传 `teacherMeta.status`，自动利用 `defaultEmptyCellReadOnly` 省略纯 `GRAY_OFF` 重复键，36 行全天载荷增量极小 |
| **Core · `SlotOverrideService`** | `dream.slot_overrides` 3 态覆盖事务与权限/时间守卫 | 新增 `PENDING_BIND` / `RESIGNED` 老师状态前置拒写；维持跨周任意未来未过期时段（含 `<3h`）开放、非负责班长拒写、零通知 |
| **Backend · `CalendarController` / `calendar.routes`** | JWT 鉴权、Zod 校验、透传调用 Core | **零逻辑改动**（现有 `GET /api/calendar/teacher-week` 与 `POST /api/calendar/slot-overrides` 契约完全覆盖） |
| **Frontend · `CalendarView` + `i18n`** | 网格渲染、折叠条交互、全天切换按钮、无课动作抽屉 | 放开教师周课表全天切换按钮；切换周次/老师自动重置 `expandedGaps`；抽屉层纵深权限/状态守卫；补全 `TEACHER_PENDING_BIND_READONLY` 双语提示 |

### 4.2 全天智能折叠算法（保底 6 小时 + 视角差异化空周）

将 `CalendarGridService` 现有 `applyStudentFullDayFold` 泛化为 `applyFullDayFold(nonGrayBySlotIndex, minIdx, maxIdx, config)`，配置项包含：

- `emptyMinIndex` / `emptyMaxIndex`：空周默认直接可见区间：
  - **学员视角**：`16:00–22:00`（索引 `32..43`，12 格，兼容既有契约）；
  - **教师视角**：`10:00–16:00`（索引 `20..31`，12 格，对齐 PRD `§4.3`）。
- `minVisibleSlots`：固定 `12`（6 小时）。
- `foldPaddingSlots`：
  - **学员视角**：保持既有行为（兼容既有单测）；
  - **教师视角**：设为 `false`——**仅在真实有效跨度 `[minIdx, maxIdx]` 内部扫描连续 $\ge 4$ 格（$\ge 2\text{h}$）全休空档**，不对为满足 6 小时保底而外扩的补齐空白行做二次折叠。

**教师视角典型边界推演**：

| 场景 | 有效数据 `[minIdx, maxIdx]` | 保底外扩后窗口 `[windowStart, windowEnd]` | 默认直接可见行 | 生成折叠条 `foldedGaps` |
|---|---|---|---|---|
| 整周无课无开放 | 空 | `10:00–16:00` | `10:00–16:00`（12 行 = 6h） | `06:00–10:00`（8 格）、`16:00–24:00`（16 格） |
| 仅 2 节晚间课 `19:00–20:00` | `19:00–20:00`（2 格） | 先向下补至 `24:00`（8 格），再向上补 2 格 → `18:00–24:00` | `18:00–24:00`（12 行 = 6h） | `06:00–18:00`（24 格） |
| 仅 1 节早课 `07:30–08:00` | `07:30–08:00`（1 格） | 向下补 11 格 → `07:30–13:30` | `07:30–13:30`（12 行 = 6h） | `06:00–07:30`（3 格）、`13:30–24:00`（21 格） |
| 宽跨度 `07:00–21:00` 且 `11:00–15:00` 全休 | `07:00–21:00`（28 格 $\ge 12$） | `07:00–21:00`（无需补齐） | `07:00–11:00` + `15:00–21:00`（20 行） | `06:00–07:00`（2 格）、`11:00–15:00`（8 格）、`21:00–24:00`（6 格） |
| 全天均有课/开放 `06:00–24:00` | `06:00–24:00`（36 格） | `06:00–24:00` | 全部 36 行 | `[]`（自动隐藏「展开全天」按钮） |

**视角隔离不变量**：
- `getTeacherWeekGrid` 调用 `applyBoundingBoxAndFold(days, !isParent ? { fullDayFold: true, emptyMinIndex: 20, emptyMaxIndex: 31, foldPaddingSlots: false } : undefined)`。
- 家长访问 M1B 单师可约课表时 `isParent === true`，不走全天折叠。
- 排课 Step 2 选格模式在前端优先采用 `step2VisibleRowsResult`（基于 `computeStep2VisibleRows`），且 `canToggleFullDay` 显式排除 `isStep2Draft`，与普通教师周课表完全解耦。

### 4.3 交互与数据流时序图

```mermaid
sequenceDiagram
    actor User as 老师 / 负责班长 / 管理员
    participant UI as CalendarView (Frontend)
    participant API as CalendarController (Backend)
    participant Grid as CalendarGridService (Core)
    participant Override as SlotOverrideService (Core)
    participant DB as PostgreSQL (dream.*)

    User->>UI: 进入「老师周课表」（当前周或任意未来周）
    UI->>API: GET /api/calendar/teacher-week?teacherId&cycleOffset&weekIndex
    API->>Grid: getTeacherWeekGrid(params, actor)
    Grid->>DB: 并发查询 timeslots / occupancies / slot_overrides / teacherCtx
    Grid-->>API: 36 刻度 + foldedGaps（保底>=6h）+ isReadOnly + teacherMeta.status
    API-->>UI: CompactCalendarWeekGridDto (compactVersion=1)
    UI-->>User: 渲染默认智能折叠网格 + 顶部「展开全天 06-24」按钮

    User->>UI: 点击早间折叠条或「展开全天 06-24」
    UI-->>User: 原地展开 06:00–24:00 休息格（零网络请求）

    User->>UI: 点击未来未过期「休 / Off」格 → 点击「加开时段」
    UI->>API: POST /api/calendar/slot-overrides { teacherId, lessonDate, slotStartAt, action: "OPEN" }
    API->>Override: applyAction(input, actor)
    Override->>Override: 校验角色/归属/未过期/在职态/未达离职日
    Override->>DB: executeTx + SELECT FOR UPDATE + upsert TEMP_OPEN
    Override-->>API: SlotOverrideRecord（零通知投递）
    API-->>UI: 200 OK
    UI->>API: 刷新当前周网格（保留当前 expandedGaps 展开态）
    API-->>UI: 最新网格（目标格变为 GREEN_OPEN / isTempOpen=true）

    User->>UI: 切换周次或切换另一位老师
    UI->>UI: 自动重置 expandedGaps = {}
    UI->>API: GET /api/calendar/teacher-week（目标周/老师）
    API-->>UI: 恢复默认智能折叠态渲染
```

### 4.4 API 契约、Zod 校验与错误码

不新增任何 HTTP 端点，复用现有接口并做最小向后兼容扩展：

| 接口 | 方法 | 允许角色 | 契约变更说明 |
|---|---|---|---|
| `/api/calendar/teacher-week` | `GET` | `PARENT` / `TEACHER` / `MONITOR` / `ADMIN` | 1. 非 `PARENT` 角色返回全天 36 刻度 `visibleTimeSlots` 与 `foldedGaps`（`minTimeSlot: "06:00"`, `maxTimeSlot: "24:00"`）；<br>2. `teacherMeta` 增加可选只读字段 `status?: string`（`ACTIVE` / `RESIGNING` / `RESIGNED` / `PENDING_BIND`）；<br>3. `GRAY_OFF` 在 `isParent \|\| isNonResponsibleMonitor \|\| isTeacherInactive \|\| isResignedDate` 时显式带 `isReadOnly: true`，且 `LOCKED_UNAVAILABLE` 锁格对 `TEACHER` 角色额外带 `isReadOnly: true`（`isTeacherInactive` 时 `GREEN_OPEN`/`RED_LEAVE` 亦带 `isReadOnly: true`） |
| `/api/calendar/slot-overrides` | `POST` | `TEACHER` / `MONITOR` / `ADMIN` | 请求体 Zod Schema 保持不变（单格 `teacherId`, `lessonDate`, `slotStartAt`, `action`, `reason?`）；跨周任意未来未过期时段与 `<3h` 临近未过期时段均允许 `OPEN`；新增服务端教师状态与防覆写班长锁格守卫错误码 |

**`SlotOverrideService.applyAction` 权限与错误码矩阵**：

| 场景 | HTTP 状态 | ErrorCode | 说明 |
|---|---|---|---|
| 家长尝试调用 | `403` | `FORBIDDEN` | 既有守卫 |
| 老师修改他人时段，或执行 `LOCK`/`UNLOCK` | `403` | `FORBIDDEN` | 既有守卫 |
| **老师对 `LOCKED_UNAVAILABLE` 格调用 `OPEN`** | `403` | `FORBIDDEN` | **本次新增（D2-A）**，防老师借加开覆写班长/管理员锁格 |
| 非负责班长执行 `OPEN` / `RESTORE_OFF` / `LOCK` / `UNLOCK` / `CANCEL_LEAVE` | `403` | `FORBIDDEN_CROSS_MONITOR_ACTION` | 既有守卫 |
| 已过期时段（`nowMs >= slotStartAt`） | `400` | `SLOT_EXPIRED` | 既有守卫（权威时间基准 UTC+8） |
| **老师为 `RESIGNED`（已离职）** | `409` | `TEACHER_RESIGNED_READONLY` | **本次新增**（已有前端双语翻译） |
| **老师为 `PENDING_BIND`（待绑定账号）** | `409` | `TEACHER_PENDING_BIND_READONLY` | **本次新增**（同步补齐前端双语翻译） |
| 预约离职日当天及之后（`lessonDate >= resignationDate`） | `409` | `TEACHER_RESIGNATION_BLOCKED` | 既有守卫 |

### 4.5 数据库变更 (Database Changes)

**零 Schema 变更 / 零迁移脚本**。

- 既有 `dream.slot_overrides` 表已使用 `UNIQUE (teacher_id, lesson_date, slot_start_at)` 与 `override_type = 'TEMP_OPEN'`，支持 `06:00–24:00` 全天 36 刻度与任意未来日期，无周范围限制；
- 既有 `AvailabilityBoardService` 与 `CalendarGridService.getTodayDispatch` 均已联合读取 `dream.slot_overrides (TEMP_OPEN)`，因此加开后立即在老师周课表、空闲大盘与今日调度三处实时生效为「可约」。

### 4.6 前端交互与状态管理设计 (`dream-frontend`)

1. **全天展开/收起切换按钮**：
   - `canToggleFullDay` 条件更新为：`(viewKind === 'STUDENT' || (viewKind === 'TEACHER' && !isParentTeacherPickMode)) && !isStep2Draft && activeFoldedGapAtSlot.size > 0`。
   - 复用既有 `data-testid="calendar-expand-full-day-btn"` 与 i18n 文案 `calendar.expandFullDay` / `calendar.collapseIdleSlots`（100% Tailwind CSS，无手写样式）。
2. **折叠态保持（防分裂弹回 · D1-A）与自动重置策略**：
   - **全局全天标志 + 单段区间继承**：
     - 点击顶部「展开全天 06-24」切换 `isFullDayExpanded = true`；当 `isFullDayExpanded === true` 时，视图将当前及刷新后所有 `activeFoldedGapAtSlot` 均视为已展开（即使临时加开导致单个早间折叠段分裂成两段新 key，也绝不回折）；点击顶部「收起空闲时段」则重置 `isFullDayExpanded = false` 并清空单段展开记录；
     - 点击单个折叠条展开时，除记录 `expandedGaps[startAt] = true` 外，同步记录该段起止区间 `expandedGapRanges.push({ startAt, endAt })`；当同周同师 `fetchGrid()` 返回分裂后的新 `foldedGaps` 时，凡起止落在任一已记录区间内的新段自动保持展开态（点击该段收起条则从对应区间剥离/移除）；
   - **自动重置边界**：监听 `cycleOffset`、`weekIndex`、`targetId`、`viewKind` 任意变化时，立即清空 `isFullDayExpanded = false`、`expandedGaps = {}`、`expandedGapRanges = []`，自动恢复默认智能折叠；同周同师提交 `OPEN` / `RESTORE_OFF` 等刷新网格时不触发重置。
3. **休息格点击与抽屉纵深防御（D2-A / D4-A）**：
   - 网格层：`GRAY_OFF` 携带 `isReadOnly: true`（非负责班长、非在职老师、已达离职日、或教师视角下的 `LOCKED_UNAVAILABLE` 锁格）时，点击直接阻断不弹写抽屉（零多余弹窗）并渲染轻度弱化只读样式（已过期 `GRAY_OFF` 仍沿用既有只读过期提示抽屉）；
   - 抽屉层：新增计算属性 `canManageSelectedTeacherSlot`，仅当「（老师本人 ∨ 管理员 ∨ 所属负责班长）∧ 教师状态非 `PENDING_BIND`/`RESIGNED` ∧ 目标日未达离职日」时渲染 `[ 加开时段 ]`、`[ 恢复为休息 ]`、`[ 锁时段 ]`、`[ 解锁 ]`；非负责班长在 `<3h` `GREEN_OPEN` 格仍保留既有 `[ 紧急代约 ]` / `[ 请假 ]` 能力不受影响。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| **教师周课表返回 36 行导致网络载荷变大或移动端列表卡顿** | 中 | 低 | ① `CalendarPayloadCompactor` 默认省略纯 `GRAY_OFF` 单元格（仅传非空槽），网络载荷增幅可忽略；② 默认智能折叠仅渲染 $\ge 6\text{h}$ 活跃行 + 1–2 个折叠条，首屏 DOM 节点少。 |
| **排课 Step 2、M1B 单师可约或小班课表被连带改变** | 高 | 低 | ① 后端仅在 `getTeacherWeekGrid` 且 `!isParent` 时开启 `fullDayFold`，`getGroupClassWeekGrid` 不变；② 前端 Step 2 走独立 `step2VisibleRowsResult` 且 `canToggleFullDay` 显式排除 `isStep2Draft` 与 `isParentTeacherPickMode`；③ 单测显式断言 3 个范围外视图行为不变。 |
| **低课量周补齐行被内部空档扫描再次折回，导致默认可见不足 6 小时** | 中 | 中 | 教师视角显式传 `foldPaddingSlots: false`，内部 $\ge 2\text{h}$ 空档扫描严格限定在 `[minIdx, maxIdx]` 之内，单测逐一覆盖空周、单早课、单晚课、宽跨度 4 类边界并断言展开行数 $\ge 12$。 |
| **非负责班长或 `PENDING_BIND` / `RESIGNED` 老师误触发加开时段** | 高 | 低 | 网格 `isReadOnly` + 抽屉 `canManageSelectedTeacherSlot` + 后端 `SlotOverrideService` 三层纵深校验，并补充权限拒写单测。 |
| **切换周次或老师后忘记重置折叠态，用户被迫手动收起** | 低 | 中 | 统一在 `watch([cycleOffset, weekIndex, targetId, viewKind])` 中清空 `expandedGaps`，并补前端单测验证切换周次/老师自动恢复折叠、同周加开后保持展开。 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

按 `GEMINI.md` 强制门禁，全部业务源码改动走 **`subagent-driven-development`**（实施子代理 + 独立 Reviewer 复核）：

| 阶段 | 负责范围 | 交付内容 | 验收命令与覆盖用例 |
|---|---|---|---|
| **P1 · `dream-core`** | 网格折叠 + 覆盖守卫 | ① 泛化 `applyFullDayFold` 并在 `getTeacherWeekGrid`（`!isParent`）启用（空周 `10:00–16:00`，`foldPaddingSlots: false`）；<br>② `teacherMeta.status` 透传与无课格 `isReadOnly` 精准标注（含 `TEACHER` 视角 `LOCKED_UNAVAILABLE`）；<br>③ `SlotOverrideService.applyAction` 增加 `PENDING_BIND` / `RESIGNED` 与 `TEACHER` 禁 `OPEN` 覆写 `LOCKED_UNAVAILABLE` 校验；<br>④ 全面盘点并更新既有 `getTeacherWeekGrid` 单测（`StudentFullDayFold.test.ts`、`CalendarExpiredSlots.test.ts`、`M3CalendarAndScheduling.test.ts`）并新增教师全天折叠与覆盖守卫用例 | `npm run build --workspace=@topeetop/dream-core`<br>`npm test --workspace=@topeetop/dream-core` |
| **P2 · `dream-frontend`** | 教师周课表 UI + i18n | ① `canToggleFullDay` 开放给普通教师周课表（排除 Step 2 与家长单师视图）；<br>② 引入 `isFullDayExpanded` + 单段展开区间继承防分裂回折，并在切换周次/老师/视角时自动清空恢复折叠；<br>③ 未来只读 `GRAY_OFF` 轻度弱化样式 + `canManageSelectedTeacherSlot` 抽屉守卫 + `TeacherMeta.status` 类型同步；<br>④ 新增 `TEACHER_PENDING_BIND_READONLY` 中英文报错文案；<br>⑤ 补充前端单测覆盖展开/收起、分裂不回折、切换重置、范围外隔离与权限按钮显隐 | `npm run audit:ui --workspace=@topeetop/dream-frontend`<br>`npm test --workspace=@topeetop/dream-frontend`<br>`APP_ENV=test npm run build --workspace=@topeetop/dream-frontend` |
| **P3 · Reviewer 复核** | 独立只读审查 | 逐条对照 PRD `AC-3A-33` 与本 TDD §4/§5/§7 审查 diff、零回归验证 | 产出 `PASS` 审查结论后交付 |

**测试场景对照 `AC-3A-33`**：
1. 老师本人 / 负责班长 / 非负责班长 / 管理员调用 `getTeacherWeekGrid`：空周返回 36 刻度 + `foldedGaps = [06:00–10:00, 16:00–24:00]`（默认可见 12 行）；单早课/单晚课默认可见严格 $\ge 12$ 行；宽跨度保留日间 $\ge 2\text{h}$ 折叠。
2. 家长调用 `getTeacherWeekGrid`（M1B 单师可约）与管理端调用 `getGroupClassWeekGrid`：保持原有裁剪行为不变。
3. `SlotOverrideService.applyAction`：老师本人、负责班长、管理员可在当前周及任意未来周（含 `<3h` 当日未过期）成功 `OPEN` 且零通知；非负责班长（`403`）、已过期格（`400 SLOT_EXPIRED`）、`PENDING_BIND`（`409 TEACHER_PENDING_BIND_READONLY`）、`RESIGNED`（`409 TEACHER_RESIGNED_READONLY`）全部拒绝。
4. 前端 `CalendarView`：普通教师周课表显示「展开全天 06-24」；Step 2 / M1B 单师 / 小班隐藏；切换周次或切换老师清空 `expandedGaps`；非负责班长或非在职老师隐藏加开按钮。

---

## 7. 生产就绪性 (Production Readiness)

### 7.1 安全与权限合规自检（对齐 `docs/TDD_STANDARDS.md` §3）

1. **IDOR 物理隔离**：`getTeacherWeekGrid` 与 `SlotOverrideService.applyAction` 全程基于已验签 JWT 派生的 `actor`（`role` / `accountId` / `teacherProfileId` / `monitorProfileId`）校验归属，绝不信任前端传入的身份参数。
2. **高危操作与状态防线**：补齐 `PENDING_BIND` / `RESIGNED` 服务端拒写，叠加既有 `resignationDate` 与 `SLOT_EXPIRED`（权威 UTC+8 时钟）守卫。
3. **并发与原子性**：`SlotOverrideService.applyAction` 在 `executeTx` 内以 `SELECT ... FOR UPDATE` 串行读写 `dream.slot_overrides`，避免并发覆盖竞态。
4. **测试后门隔离**：不引入任何新 mock/bypass。
5. **响应脱敏**：`teacherMeta.status` 仅返回内部状态枚举，不含任何 PII；家长视图继续严格脱敏且不进入全天折叠分支。
6. **文件权限 / 账号反查 / DB 迁移**：本需求均不涉及。
7. **前端弹窗报错隔离**：动作抽屉复用 `modalError` + `parseApiFormError`，展示精准双语错误提示。

### 7.2 可观测性与回滚预案

- **可观测性**：沿用既有 `@topeetop/telemetry-core` 请求日志与 `SlotOverrideService` 错误码统计，关注 `TEACHER_PENDING_BIND_READONLY` / `TEACHER_RESIGNED_READONLY` / `FORBIDDEN_CROSS_MONITOR_ACTION` 异常率。
- **回滚预案**：本变更**零数据库迁移、零破坏性 API 变更**。若线上出现异常渲染，只需回退 `dream-core` 与 `dream-frontend` 单次发布镜像（或仅关闭 `getTeacherWeekGrid` 的 `fullDayFold` 选项），即可在 1 分钟内无损回滚至旧版外接裁剪行为，已写入的 `TEMP_OPEN` 覆盖记录 100% 向前向后兼容。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

| 检查项 | 规范依据 | 状态 | 举证说明 |
|---|---|---|---|
| Docs First（先 PRD 后 TDD） | `GEMINI.md` §3 / `TDD_STANDARDS.md` §1 | ✅ | 已先行修订 `docs/prd/m3a_calendar_grid.md`（§4.3、§4.8.2、`AC-3A-33`）并通过 `npm run docs:check` |
| 官方技术选型零替换 | `TDD_STANDARDS.md` §2 | ✅ | 仅沿用 Fastify + Zod + `dream-core` Service/Mapper + Vue 3 + Pinia + 100% Tailwind CSS |
| 数据访问与 Schema 红线 | `GEMINI.md` §1 / `CODING_STANDARDS.md` §2–§3 | ✅ | 零新 SQL、零新表，复用 `SlotOverrideMapper`（`dream.` 前缀 + DI `mockDb`） |
| `dream-core` 零中文与英文错误码 | `GEMINI.md` §1 / `TDD_STANDARDS.md` §2 | ✅ | 新增 `TEACHER_PENDING_BIND_READONLY` 英文 `ApiError`，中文翻译归前端 `vue-i18n` |
| 角色隔离与 IDOR 闭环 | `TDD_STANDARDS.md` §3 | ✅ | 网格 `isReadOnly` + 前端抽屉守卫 + `SlotOverrideService` 服务端三层权限与状态校验 |
| 范围外视图零污染 | `docs/prd/m3a_calendar_grid.md` `AC-3A-33` | ✅ | 显式隔离 Step 2、M1B 家长单师可约课表、小班专属周课表与学员空周兜底 |
| 零通知与零模板副作用 | `docs/prd/m3a_calendar_grid.md` §4.8.2 | ✅ | 仅写入 `dream.slot_overrides (TEMP_OPEN)`，不改 `weekly_template`，不调用通知服务 |
| 零代码片段侵入 TDD | `technical-design-doc-creator` 规范 | ✅ | 全文仅含架构决策、算法边界、Mermaid 时序、契约表与风险/实施计划 |
