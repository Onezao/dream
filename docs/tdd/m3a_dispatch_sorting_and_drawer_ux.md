/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M3A：今日调度空列隐藏排序 & 已排课抽屉双端交互重构

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联封板 PRD** | [m3a_calendar_grid.md](../prd/m3a_calendar_grid.md)（`§4.8.2(2)`、`§4.11(7)`、`AC-3A-39`、`AC-3A-40`，已完成 Red-Team 收口） |
| **关联存量 TDD** | [m3a_m3d_calendar_and_scheduling.md](./m3a_m3d_calendar_and_scheduling.md) ｜ [m3b_attendance_and_substitution.md](./m3b_attendance_and_substitution.md) |
| **适用工程规范** | [GEMINI.md](../../GEMINI.md) ｜ [TDD_STANDARDS.md](../TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](../CODING_STANDARDS.md) ｜ [DESIGN.md](../../DESIGN.md) ｜ [GLOSSARY.md](../GLOSSARY.md) |
| **变更范围** | 纯前端视图层与纯函数工具改造（`dream-frontend`）；**零 DB 迁移（Zero DDL）、零后端接口破坏性变更** |
| **文档状态** | 已定稿待实施 (Ready for SDD Implementation) |
| **创建与更新日期** | 2026-12-31 |

---

## 1. 上下文 (Context)

本方案统一承接 M3A 模块两项已封板且经 Red-Team 审定的一线教务交互优化需求：
1. **今日调度空列隐藏与双视角多级智能排序（`AC-3A-39`）**：面向班长与平台管理员在「今日调度」中快速锁定当日异常与高负荷老师/学员/小班；
2. **班长/管理员已排课抽屉精简分级与子面板聚焦重构（`AC-3A-40`）**：面向班长与平台管理员在**周课表抽屉**与**今日调度抽屉**双端处理正常已排课次与已代课课次（家长端、老师端及已收口的 `🔴 待代` 专属 3-Tab 弹窗保持既定交互不变）。

经全栈数据流核查，后端既有 `GET /api/dream/v1/calendar/today-dispatch` 响应中的 `TodayDispatchCellDto` 与各列 DTO 已完整包含 `color`、`timeslotId`、`coveredByPrevSlot`、`leaveState`、`anomalyType`、`isNearUnder3h`、`attendanceMark`、`isManagedByActor`、`isOwnClass` 与 `monitorProfileId` 字段；周课表 `CalendarGridCellDto` 已完整包含 `studentProfileId`、`studentNickname`、`status`、`leaveState`、`ticketId`、`isReadOnly`、`canAnomalyRefund` 等字段。因此两项需求均可**100% 在前端视图层与纯工具层闭环落地**，不引入任何后端接口或数据库表变更。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 当前核心痛点
1. **今日调度无课空列霸屏与排序失序**：
   - `buildDispatchColumns` 在 `全部` 视图下直接按数据库返回顺序渲染所有老师列，导致当日 0 节无空闲的休息老师排在首屏最左侧，真正有 `🔴 待代` 异常或 `7 节` 满课的老师被挤出视口；
   - `按学员与小班` 视角按内部 ID 排序，缺乏异常等级、管辖归属与课量优先级；
   - 仅在开启 `今日异常` 过滤时按笼统 `earliestAbnormalSlot` 排序，未区分 `待代 > <3h 临期 > 考勤异常` 等级。
2. **已排课抽屉视觉噪音重、语义撞车与双端漂移**：
   - 周课表抽屉顶部为所有正常已排课格渲染了仅服务于无课格覆写的外层 `备注原因（选填）`（`overrideReason`），填了不提交却占 80px 高度；
   - 7 个动作按钮等权平铺，包含未开课时不可点的置灰按钮「未开课禁考勤」以及技术腔且与底部「撤排退回课次」语义撞车的「1v1 请假退期待排」；
   - 2 节连堂占高 ~170px，点开任一操作表单后上面仍压着整面按钮墙，手机端被迫大幅滚屏；
   - 周课表抽屉（`M3bActionDrawerContent.vue`）与今日调度抽屉（`TodayDispatchCellSheet.vue`）两套实现容易产生文案与交互漂移。

### 2.2 不解决的代价
- 高峰期值班班长需反复横划寻找待代老师，漏处理 `<3h` 临期异常风险增加；
- 班长误把「1v1 请假退期待排」与「撤排退回课次」点混，造成学员请假频次错记或漏发通知；
- 两套抽屉持续分化将反复诱发文案错键与漏改缺陷。

---

## 3. 范围定义 (Scope)

### ✅ 本期范围内 (In Scope)
1. **今日调度筛选与排序引擎（`dream-frontend`）**：
   - `按老师` 常规浏览态自动隐藏无异常、无课、无预占、无未过期空闲绿格且无红色请假空闲格的老师列（**保留含红色请假空闲格的老师**；搜索词非空时不隐藏；`昨天` 视角因绿格全过期自然仅保留有异常/有课/有预占/有请假红格者）；
   - 双视角 5 级默认排序（最高异常等级分档 + 仅取该最高等级最早异常时间升序 → 班长视角管辖优先、管理员全域不插队 → 有课优先 → 今日课节数降序 → 姓名/规范英文名/小班名 `A→Z`）；
   - 空列过滤后无列时展示友好空态提示；
   - 同屏对照找代课态维持既有排序不变。
2. **周课表 + 今日调度已排课抽屉双端同步重构（`dream-frontend`）**：
   - 周课表对任意已排课/已结课格物理隐藏外层 `overrideReason`（仅无课格覆写时保留）；
   - 摘要卡不显示易错课次积分；1v1 学员名旁受权渲染轻量 `看档案 ›` / `课表 ›`（仅管理员及本人负责老师非只读/非跨组课格；学员周课表视角隐藏 `课表 ›`）；
   - 抽取共享「自适应连选条」与纯分级辅助逻辑：2 节连堂单行分段胶囊、3～4 节展开逐节复选，且**切入表单子面板后仍常驻子面板顶部可随时改选不丢草稿**；
   - 初始入口态收口为 3 层（主区最多 3 按钮，已代课态第 3 按钮切换为 `撤销代课指派`；次区 1 行轻按钮且未开课物理隐藏考勤按钮；页底细分隔线 + 轻量红字 `排错了？撤排退回课次`）；
   - 表单/选师型操作点击后收起按钮区切入全幅子面板（顶栏 `‹ 返回全部操作` + 标题 + 常驻连选条，唯一 1 处原因框，不可选老师默认折叠）；**`同师挪位` 在老师/小班周课表及今日调度 `按老师` 视角保持一键收起抽屉直接网格选绿格**（无老师网格的学员视角才切入子面板选格）；
   - 同步收口今日调度抽屉（`TodayDispatchCellSheet.vue`）正常已排课/已代课态与周课表一致。

### ❌ 本期范围外 (Out of Scope)
- 不改动数据库表结构与后端 API 契约（零 DDL、零 `dream-core` / `dream-backend` 变更）；
- 不新增今日调度自定义排序下拉选择器；
- 不改动家长端抽屉、老师端抽屉、以及已收口的 `🔴 待代` 专属 3-Tab 弹窗；
- 不修改周课表网格内的姓名截断显示规则（`resolveWeekCellLabel` 保持现状）。

---

## 4. 技术方案设计 (Technical Solution)

### 4.1 架构与组件职责划分（100% `dream-frontend` · Tailwind CSS）

```mermaid
flowchart LR
    subgraph TodayDispatch["需求一：今日调度筛选与排序 (AC-3A-39)"]
        TDV["TodayDispatchView.vue<br/>透传 isAdmin / myMonitorProfileId / serverNowMs"] --> TDU["utils/todayDispatch.ts<br/>buildDispatchColumns()"]
        TDU --> Filter["1. 常规浏览空列隐藏<br/>(保留异常/课/预占/未过期绿格/请假红格;<br/>搜索态跳过隐藏)"]
        Filter --> Rank["2. 双视角 5 级稳定排序<br/>最高异常档+该档最早时间 → 班长管辖 → 有课 → 课量降序 → A→Z"]
        Rank --> TDG["TodayDispatchGrid.vue<br/>渲染列与友好空态"]
    end

    subgraph ScheduledDrawer["需求二：已排课抽屉双端同步重构 (AC-3A-40)"]
        CV["CalendarView.vue<br/>隐藏已排课外层 overrideReason<br/>受权摘要卡看档案/课表穿透"] --> M3B["M3bActionDrawerContent.vue<br/>周课表抽屉"]
        TDV --> TDCS["TodayDispatchCellSheet.vue<br/>今日调度抽屉"]
        M3B & TDCS --> SharedSel["共享：自适应连选条<br/>(2节单行胶囊 / 3-4节复选 · 子面板顶部常驻)"]
        M3B & TDCS --> StateFlow["两段式状态机<br/>3层入口态 ⇄ 聚焦子面板态 (‹ 返回全部操作)"]
    end
```

### 4.2 需求一详细设计：今日调度空列隐藏与双视角 5 级排序

#### 4.2.1 `buildDispatchColumns` 扩展入参（向后兼容）
在 `dream-frontend/src/utils/todayDispatch.ts` 中为 `buildDispatchColumns` 增加 3 个可选参数（默认值确保既有单测零破坏）：
- `isAdmin?: boolean`（默认 `false`）：控制第 ② 级管辖优先开关（`isAdmin === true` 时跳过管辖优先，管理员按全域统一排序）；
- `myMonitorProfileId?: string | null`（默认 `null`）：用于在 `STUDENT_CLASS` 视角下判定 1v1 学员列是否与当前班长关联；
- `serverNowMs?: number`（默认 `dispatch.serverNowMs`）：配合 `isExpiredNoLessonSlot` 精准判断 `GREEN_OPEN` 格是否仍未过期。

#### 4.2.2 空列隐藏判定逻辑（仅常规浏览态执行）
仅当 `viewMode === 'TEACHER' && !query && !onlyAnomaly && !compareState` 时对老师列执行 `shouldDisplayTeacherInNormalBrowse(teacher, dayOffset, serverNowMs)`：
- 满足以下**任意一条**即保留展示，全部不满足则隐藏：
  1. `teacher.abnormalCount > 0`
  2. `countColumnLessons(teacher.cells) > 0`（`!cell.coveredByPrevSlot && Boolean(cell.timeslotId)`，小班双格计 `1` 节）
  3. 存在任一预占格：`color ∈ {'RENEWAL_HOLD', 'PRE_SCHEDULE_FIXED_HOLD', 'PRE_SCHEDULE_TEMP_HOLD'}`
  4. 存在任一**未过期**空闲绿格：`dayOffset >= 0 && cell.color === 'GREEN_OPEN' && !isExpiredNoLessonSlot(cell, serverNowMs)`
  5. 存在任一红色请假空闲格：`cell.color === 'RED_LEAVE'`
- **搜索兜底**：只要 `keyword.trim()` 非空，**跳过**空列隐藏直接对全量 `dispatch.teachers` 执行关键字过滤，保证休息/锁定老师 100% 可被搜出查看。
- **零列空态（3 级互斥优先级）**：`TodayDispatchView.vue` / `TodayDispatchGrid.vue` 在 `visibleColumns.length === 0` 时严格按以下优先级分流，避免误盖搜索/异常空态：
  1. `keyword.trim()` 非空：展示“未找到匹配的老师、学员或小班”并提供一键清空搜索按钮；
  2. `onlyAnomaly` 开启：展示“今日暂无待处理调度异常”并提供一键切回 `全部` 按钮；
  3. 常规浏览过滤后全空：展示“当日暂无有课、有异常、请假或可约空闲的老师”。

#### 4.2.3 异常最高等级与同档最早时间算法（解决叠加覆盖陷阱）
为任意列计算 `ColumnAnomalyRank = { tier: 1 | 2 | 3 | 4; earliestSlot: string }`：
- 遍历 `Object.values(col.cells)`（忽略 `coveredByPrevSlot === true` 的小班下半格）：
  - 若 `cell.leaveState === 'PENDING_REASSIGN' || cell.color === 'RED_LEAVE_PENDING' || cell.anomalyType === 'PENDING_REASSIGN'` → `cellTier = 1`（待代）
  - 否则若 `cell.anomalyType === 'EMERGENCY_RESCUE' || Boolean(cell.isNearUnder3h)` → `cellTier = 2`（`<3h` 临期）
  - 否则若 `cell.anomalyType === 'ATTENDANCE_ANOMALY' || Boolean(cell.attendanceMark)` → `cellTier = 3`（考勤异常）
  - 否则跳过（无异常）
  - 比较更新：`if (cellTier < bestTier) { bestTier = cellTier; earliestSlot = cell.slotStartAt; } else if (cellTier === bestTier && cell.slotStartAt < earliestSlot) { earliestSlot = cell.slotStartAt; }`
- 兜底兼容：若遍历完 `bestTier === 4` 但 `col.abnormalCount > 0`（兼容极简 Mock 数据），则取 `{ tier: 3, earliestSlot: col.earliestAbnormalSlot ?? '99:99' }`。
- `昨天`（`dayOffset === -1`）：服务端已释放待代，天然仅落入 Tier 2 / 3 / 4。

#### 4.2.4 双视角 5 级稳定比较器
所有非同屏对照态（无论 `全部` 还是 `今日异常` 过滤）统一应用同一比较器 `compareDispatchColumns(a, b, { isAdmin })`：
1. **异常最高等级升序**：`aRank.tier - bRank.tier`（`1 < 2 < 3 < 4`）
2. **同异常档位内该最高等级最早开课时间升序**（当 `tier < 4`）：`aRank.earliestSlot.localeCompare(bRank.earliestSlot)`
3. **管辖归属优先（仅 `!isAdmin` 时生效）**：`(b.isManagedByActor ? 1 : 0) - (a.isManagedByActor ? 1 : 0)`
   - `TEACHER` 列：直接取 `t.isManagedByActor`；
   - `CLASS` 列：直接取 `c.isOwnClass`；
   - `STUDENT` 列：若 `myMonitorProfileId && s.monitorProfileId === myMonitorProfileId`，或该生任一课格的 `originalTeacherId`/`currentTeacherId` 在 `managedTeacherIdSet`（由 `dispatch.teachers.filter(t => t.isManagedByActor)` 构建）中，则为 `true`。
4. **今日有课优先**：`(b.lessonCount > 0 ? 1 : 0) - (a.lessonCount > 0 ? 1 : 0)`
5. **今日课量降序**：`b.lessonCount - a.lessonCount`
6. **兜底稳定序**：`a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })`（其次按 `a.key.localeCompare(b.key)` 保证全序稳定）。

---

### 4.3 需求二详细设计：已排课抽屉双端同步重构（`AC-3A-40`）

#### 4.3.1 状态机流转图（班长/管理员正常已排课 & 已代课态）

```mermaid
stateDiagram-v2
    [*] --> EntryView: 点击已排课/已代课格\n(隐藏外层 overrideReason)
    EntryView --> GridMoveMode: 点「同师挪位 / 同师双格挪位」\n(老师/小班周课表 & 今日调度按老师)
    GridMoveMode --> [*]: 关闭抽屉并高亮网格绿格

    EntryView --> FocusedSubPanel: 点任意表单/选师型操作\n(代学员请假 / 指派代课·老师请假 / 撤销代课 /\n换学员 / 老师批量请假 / 考勤 / 异常回退 /\n学员视角同师挪位)
    FocusedSubPanel --> FocusedSubPanel: 顶部常驻连选条改选节数\n(即时重筛候选项 · 保留草稿)
    FocusedSubPanel --> EntryView: 点「‹ 返回全部操作」\n(无损回到 3 层入口)

    EntryView --> ConfirmUnschedule: 点页底红字「排错了？撤排退回课次」
    ConfirmUnschedule --> [*]: 二次确认(或已开课强提醒)后提交成功
    FocusedSubPanel --> [*]: 提交成功并刷新视图
```

#### 4.3.2 关键边界与组件拆分设计

1. **零幽灵原因框（`CalendarView.vue`）**：
   - 将外层 `overrideReason` 输入框的渲染条件由 `!isSelectedCellStaffPendingReassign` 收紧为 **`!selectedCell.timeslotId`**（仅对无课空闲/休息/请假格覆写操作渲染，对全部已排课与已结课格物理隐藏）。
2. **摘要卡权限穿透与现网跨组传参修正（`CalendarView.vue` & `TodayDispatchCellSheet.vue`）**：
   - 摘要卡不显示老师现价冒充课次积分；
   - **禁止复用槽位写权限 `canManageSelectedTeacherSlot`**（该属性在 `STUDENT` 视角及离职老师历史课表恒为 `false`）；改用纯**读归属判定** `canNavigateStudentQuickLinks`：
     - `isStaff && !isFamilyTabMode && !isGroup && Boolean(studentProfileId)`
     - **且** `isAdmin || calendarStore.viewKind === 'STUDENT' || (Boolean(myMonitorProfileId) && selectedCell.monitorProfileId === myMonitorProfileId && !selectedCell.isReadOnly)`；
   - **顺带修正 `CalendarView.vue` 跨组驰援传参缺陷**：将传给 `M3bActionDrawerContent` 的 `:is-cross-group-rescue` 由误判本人 `<3h` 的 `Boolean(selectedCell.isNearUnder3h)` 修正为 `Boolean(isStaff && !isAdmin && selectedCell.monitorProfileId !== myMonitorProfileId && selectedCell.isNearUnder3h)`，避免负责班长本人在 `<3h` 内被误藏「更换上课学员」；
   - 渲染位置：学员规范英文名右侧轻量链接 **`看档案 ›`**（跳 `/{admin|monitor}/students/${studentProfileId}`）与 **`课表 ›`**（跳 `/calendar?studentProfileId=${studentProfileId}&from=students`，**在 `calendarStore.viewKind === 'STUDENT'` 视角下物理隐藏 `课表 ›`**）。
3. **共享自适应连选组件 `ConsecutiveLessonsBar.vue`（100% Tailwind CSS）**：
   - 抽离为轻量子组件，同时被 `M3bActionDrawerContent.vue` 与 `TodayDispatchCellSheet.vue` 复用，消除双端重复代码：
     - `cells.length <= 1`：不渲染；
     - `cells.length === 2`：**单行紧凑分段胶囊**（`连堂 2 节` + `[ 仅本节 HH:mm ]` + `[ 连选 2 节 HH:mm–HH:mm ]`），单行高度 ≤ 40px；
     - `cells.length >= 3`（3～4 节）：快捷连选胶囊 + 逐节轻量复选行；
   - **子面板顶部常驻**：在聚焦子面板内，若当前子面板支持多节连选（`LEAVE_1V1`、`ONE_STEP_SUB`、`REVOKE_SUB`、`MOVE`、`GROUP_PAUSE`、`TEACHER_LEAVE` 等），`ConsecutiveLessonsBar` 固定渲染在 `‹ 返回全部操作` 标题栏正下方，切换选中节数时保持子面板打开、自动重算候选代课老师与提示，**不清空用户输入的原因草稿**。
4. **3 层入口态结构规范（周课表 & 今日调度双端 1:1 对齐）**：
   - **严格作用域守卫**：`isStreamlinedStaffDrawer = isStaff && !isCrossReadonly && !isStaffPendingReassign && !isParentOnly && !isTeacherOnly`（保持家长端、老师端及 `🔴 待代` 专属 3-Tab 弹窗零回归）。
   - **统一 `status === 'SCHEDULED'`（未结课）vs `started` 双端门禁（消除现网 `M3bActionDrawerContent` `!started` 误藏缺陷）**：
     - **所有未结课排课处置与撤排**（`同师挪位`、`代学员请假`、`指派代课 / 老师请假`、`撤销代课指派`、`更换上课学员`、`老师批量请假`、底部 `排错了？撤排退回课次`）统一以 **`status === 'SCHEDULED'`** 为显现条件（**不再用 `!started` 隐藏**），开课后提交统一触发既有 `postStartVisible` 阻断式强提醒（对齐 `AC-3A-31`）；
     - **`考勤 / 旷课标记`**：统一以 **`started`** 控制显现（未开课物理不渲染，彻底移除置灰 `btnAttendanceDisabled`）；
     - **`异常未上课回退补生`**：统一以 **`status === 'COMPLETED' && canAnomalyRefund`** 控制显现（已结课态主区排课动作隐藏，仅保留 `考勤 / 旷课标记` 纠偏与 `异常未上课回退补生`）。
   - **主区（常用调度 · 最多 3 个主按钮）**：
     - 1v1 未结课（`status === 'SCHEDULED'`）：
       - 行 1（2 列）：`同师挪位`（在老师/小班网格一键收起抽屉进入网格选绿格；在学员视角或今日调度当天无空档时切入 `MOVE` 子面板） + **`代 {studentNickname} 请假`**（`t('dispatch.sheet.btnProxyStudentLeave', { name })`）；
       - 行 2（通栏）：常规态为 **`指派代课 / 老师请假`**；**已代课态（`isSubbed && ticketId`）自动替换为危险高亮按钮 `撤销代课指派`**。
     - `[G]` 小班未结课（`status === 'SCHEDULED'`）：
       - `同师双格挪位` + `请假 / 代课 / 暂停待排`（已代课态切换为 `撤销代课指派`），物理隐藏「代学员请假」与「更换上课学员」。
   - **次区（其他操作 · 轻量次级行）**：
     - 1v1：`更换上课学员`（非跨组驰援且 `status === 'SCHEDULED'`）｜ `老师批量请假`（有 `teacherId` 且 `status === 'SCHEDULED'`）｜ **`考勤 / 旷课标记`（严格 `v-if="started"`）**；
     - 已结课态（`status === 'COMPLETED'`）：主区隐藏，仅展示 `考勤 / 旷课标记`（原负责方/管理员）与 `异常未上课回退补生`（`canAnomalyRefund`）。
   - **底区（纠错收口 · 细分隔线 + 居中轻量红字链接）**：
     - 未结课态（`status === 'SCHEDULED'`）：`border-t border-slate-200 pt-2.5 text-center` 渲染红色文字按钮 **`排错了？撤排退回课次`**（小班为 `排错了？撤排退回待排池`），点击未开课走二次确认弹窗、已开课走既有 `postStartVisible` 强提醒。
5. **聚焦子面板模式（`activePanel !== 'NONE'`）**：
   - 当 `isStreamlinedStaffDrawer && activePanel !== 'NONE'` 时：
     - 隐藏初始 3 层入口按钮区（今日调度同步隐藏底部课表/小班导航链接区）；
     - 顶部渲染统一子面板导航条：`‹ 返回全部操作` 按钮（点击将 `activePanel = 'NONE'`，保留外层摘要态）+ 当前操作标题；
     - 紧随其下按需挂载 `ConsecutiveLessonsBar`；
     - 下方渲染当前子面板表单（推荐代课老师自动加载、不可选老师默认折叠 `不可选老师 (N) ▾`、唯一 1 处原因输入框）。
   - **今日调度抽屉（`TodayDispatchCellSheet.vue`）特有区块收口规则**：
     - **移除初始入口态顶部的绿色 `sameDayFreeSlots` 大卡片**：
       - `按老师` 视角点击主区 `同师挪位`：若当天存在可用空闲绿格，一键收起抽屉直接进入网格选绿格；若当天无可用空闲绿格，切入 `MOVE` 子面板提示「原任老师今日暂无其他空闲时段」并提供「跨天去周课表」直达链接；
       - `按学员与小班` 视角点击主区 `同师挪位`：切入 `MOVE` 子面板展示原任老师当天可用空闲胶囊（小班为连续双格）+「跨天去周课表」直达链接；
     - **底部导航链接（`老师课表` / `小班课表` / `小班详情`）**：收敛于初始入口态底部紧凑展示，**切入任意子面板后立即隐藏**，避免表单底部堆积；
     - **`昨天`（`isYesterday`）只读复盘态与今日调度内 `🔴 待代` 格**：`isYesterday` 分支维持既有只读复盘（仅保留考勤纠偏、异常回退与课表链接）；今日调度内点击 `🔴 待代` 格沿用同一 3 层精简入口（隐藏多余的「代老师请假」，主区突出 `指派代课`、`同师挪位` 与底部撤排）并完整保留 `[ 🔍 同屏对照空闲老师 ]`。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| **重构 `M3bActionDrawerContent.vue` 误伤家长端、老师端或「待代 3-Tab」弹窗** | 高 | 中 | 用独立条件 `isStreamlinedStaffDrawer` 严格隔离新布局；家长端、老师端、`isStaffPendingReassign` 分支代码路径完全不动，并复跑全部既有 `pendingReassignUx.test.ts` 与相关单测 |
| **今日调度隐藏空列导致搜索休息老师搜不到，或误藏「请假红格」老师** | 高 | 低 | 隐藏函数严格限制仅在 `!query && !onlyAnomaly && !compareState` 时触发，且显式保留 `RED_LEAVE`、`HOLD`、未过期 `GREEN_OPEN`、有课与有异常列；补齐 8 组边界单测 |
| **班长在跨组只读/驰援课格误点摘要卡「看档案 / 课表」触发 403，或负责班长 `<3h` 被误藏「更换上课学员」** | 中 | 中 | `canNavigateStudentQuickLinks` 采用纯读归属判定（不再误用 `canManageSelectedTeacherSlot`），`STUDENT` 视角隐藏 `课表 ›`；同步修正 `CalendarView.vue` 的 `:is-cross-group-rescue` 传参仅对非负责班长生效 |
| **切入子面板改选连堂节数后，代课候选列表未同步重筛或原因草稿丢失** | 中 | 中 | 保持 `reasonDraft` 状态不随连选切换清空；复用既有 `watch(effectiveTimeslotIds)` 自动重拉代课候选师并清除失效已选老师 |
| **双端抽屉再次出现缺失 i18n 键名或中英不对等** | 低 | 中 | 新增 i18n 键同步补齐 `zh-CN` / `en-US`，在单测中直接遍历断言全部新键双语解析非空 |

---

## 6. 安全设计强制检查清单 (Security Considerations · 对齐 `TDD_STANDARDS.md §3`)

1. **IDOR 隔离零放松**：
   - 前端仅对有权限角色/归属展示 `看档案 ›` / `课表 ›` 与写按钮，**不作为权限唯一防线**；所有写提交与页面穿透依然由后端 `JwtAuthHook` + `requireRole` + `hasMonitorDynamicAccess` / 模式 Z 强校验闭环。
2. **跨组小班半脱敏零泄露**：
   - 今日调度排序与空列隐藏不暴露他组小班主理人或敏感详情；跨组只读课格抽屉继续隐藏全部写按钮及学生档案穿透入口。
3. **L4 写操作约束与错误隔离**：
   - 所有请假、代课、挪位、撤排、考勤、异常回退继续走 L4 `NetworkOnly` 并经 `parseApiFormError` 弹窗内隔离报错，不缓存离线写操作。
4. **零 PII 扩展**：
   - 摘要卡与今日调度列头继续严格仅展示「规范英文名」，绝不露出中文小名或联系方式明文。

---

## 7. 测试策略 (Testing Strategy)

| 层级 | 范围 | 必测用例 |
|---|---|---|
| **纯函数单测 (`todayDispatchSort`)** | `dream-frontend/tests/todayDispatch.test.ts`（或新增专测） | ① 空列隐藏（隐藏纯休息/已过期绿格/锁定格；保留 `RED_LEAVE` / `HOLD` / 未过期 `GREEN_OPEN` / 有课 / 有异常；搜索词非空时搜出被隐藏老师；`yesterday` 规则）；<br>② 5 级排序（`待代 > <3h > 考勤 > 正常`；同列 `09:00 考勤 + 14:00 待代` 与 `09:00 待代` 比较；班长管辖优先 vs 管理员全域不插队；小班双格计 1 节；课量降序；`A→Z`）；<br>③ `STUDENT_CLASS` 同步排序与同屏对照排序不变 |
| **抽屉交互与契约单测** | `dream-frontend/tests/scheduledDrawerUx.test.ts`（新增） + 回归 `pendingReassignUx.test.ts` | ① `CalendarView.vue` 已排课格隐藏 `overrideReason`、无课格保留；<br>② 摘要卡 `看档案 ›` / `课表 ›` 权限与视角显隐；<br>③ `ConsecutiveLessonsBar.vue` 2 节单行 vs 3–4 节复选；<br>④ 3 层分级 + 已代课切换 `撤销代课指派` + 未开课物理隐藏考勤 + 子面板 `‹ 返回全部操作` 与连选常驻；<br>⑤ `TodayDispatchCellSheet.vue` 同步断言 + 中英 i18n 双语键校验 |
| **UI 与构建门禁** | 全量 `dream-frontend` | `npm run audit:ui --workspace=@topeetop/dream-frontend`（7/7 通过，零 `<style>`、零视图手写 `fixed inset-0`）；`npm test --workspace=@topeetop/dream-frontend` 全绿；`APP_ENV=test npm run build --workspace=@topeetop/dream-frontend` 零报错 |

---

## 8. 监控与回滚预案 (Monitoring & Rollback)

- **监控**：复用前端既有异常上报与后端 `@topeetop/telemetry-core` 路由状态监控，重点关注 `/calendar/today-dispatch`、M3B 调度写接口 4xx/5xx 与前端空态率变化。
- **回滚预案（零 DDL · 分钟级无损回滚）**：本次改动 100% 位于 `dream-frontend` 静态构建产物，不涉及任何数据库结构或后端接口变更；若上线后发现交互异常，直接回滚前端镜像/静态包即可 1 分钟无损恢复原界面。

---

## 9. 实施计划 (Implementation Plan · 适配 SDD 拆单)

| 任务 | 负责范围 | 核心交付物 | 预计 |
|---|---|---|---|
| **Task 1：今日调度空列隐藏与双视角 5 级排序** | `dream-frontend` | 升级 `utils/todayDispatch.ts`（隐藏谓词 + 异常等级解析 + 5 级排序器）、更新 `TodayDispatchView.vue` 透传 `isAdmin`/`myMonitorProfileId`/`serverNowMs` 与空态文案、补齐 i18n 与单测 | 0.5 天 |
| **Task 2：共享连选组件 + 周课表已排课抽屉重构** | `dream-frontend` | 新增 `components/calendar/ConsecutiveLessonsBar.vue`；改造 `CalendarView.vue`（去已排课外层 `overrideReason` + 受权摘要卡 `看档案 ›`/`课表 ›` + 传 `studentNickname`）；重构 `M3bActionDrawerContent.vue`（3 层分级 + 已代课分流 + 未开课隐藏考勤 + 切入全幅子面板 + 底部红字撤排）；补齐双语 i18n 与单测 | 0.5 天 |
| **Task 3：今日调度已排课抽屉双端同步对齐** | `dream-frontend` | 改造 `TodayDispatchCellSheet.vue` 复用 `ConsecutiveLessonsBar.vue` 并同步对齐 3 层分级、切入子面板（保留 `按老师` 一键网格挪位与 `按学员` 子面板选格）、隐藏未开课考勤、已代课分流、底部分隔红字撤排与受权摘要卡穿透；全量 `audit:ui` + 单测 + 构建验证 | 0.5 天 |

---

## 10. 本地架构规范对齐自检表 (TDD Standards Self-Check)

| 规范检查项（`TDD_STANDARDS.md` & `CODING_STANDARDS.md`） | 本方案对位情况 | 判定 |
|---|---|---|
| **Docs First（PRD 封板前置）** | 已完成 `m3a_calendar_grid.md` `§4.8.2(2)`、`§4.11(7)`、`AC-3A-39`、`AC-3A-40` Red-Team 收口并通过 `npm run docs:check` | **通过** |
| **官方选型基线（零私自替换）** | Vue 3 + Pinia + 100% Tailwind CSS，复用 `DreamModal` / `DreamBottomSheet` / `DreamFormInput` / `DreamButton`，零手写 CSS | **通过** |
| **列表排序选型（`§2.1 模式 A`）** | 今日调度单日老师/学员/小班列体量有界，采用端侧纯函数 0ms 过滤与 5 级排序，且不裁剪搜索数据源 | **通过** |
| **零 DDL 与零后端破坏性变更** | 复用现有 `TodayDispatchDto` 与 `CalendarGridCellDto` 字段，无 DB 迁移、无 API 契约破坏 | **通过** |
| **安全红线与 IDOR 隔离（`§3`）** | 摘要卡穿透严格校验角色与管辖防 403，后端权限防线保持不变；写操作严守 L4 `NetworkOnly` 与弹窗内错误隔离 | **通过** |
| **双语 i18n 与版权头** | 新增文件与修改文件保留标准版权头，所有界面文案走 `zh-CN` / `en-US` 双语词库，严禁硬编码中文 | **通过** |
