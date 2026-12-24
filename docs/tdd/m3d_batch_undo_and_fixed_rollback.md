/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 排课批受控撤回：30 秒原地撤销浮条与 24 小时最近固定课撤回（M3D-Phase2）

| 字段 | 内容 |
|---|---|
| 文档状态 | Approved（PRD 与红队 5 项裁决已收口，待实施落地） |
| 关联阶段 | 教务排课体验优化 · Phase 2 |
| 关联 PRD | [m3d_course_scheduling.md §4.7 & AC-3D-25](../prd/m3d_course_scheduling.md)、[m3a_calendar_grid.md §4.7 & AC-3A-32](../prd/m3a_calendar_grid.md)、[m4b_notification_templates.md §4.6](../prd/m4b_notification_templates.md) |
| 涉及包 | `dream-core`、`dream-backend`、`dream-frontend`（**零数据库迁移**） |
| 创建日期 | 2026-12-24 |
| 最后更新 | 2026-12-24 |

---

## 1. 上下文 (Context)

教务排课体验优化已按「分两步走」规划推进：
- **Phase 1（已落地）**：完成 Step 1 默认晚 18-24、老师卡片「去排课 / 去课表」双按钮、Step 2 提交前精简核对弹窗、学员冲突格短文案（`有课` / `Busy`）与临时课模式正名。
- **Phase 2（本 TDD 范围）**：补齐排课落盘后的**受控整批撤回能力**，包含两个互补入口：
  1. **30 秒原地撤销浮条**：排课提交成功后在老师周课表原地提供 30 秒即时撤销条，支持「撤销并重选」（撤回后自动恢复草稿态并回填原选格）。
  2. **老师课表 & 管理端学员课表 24 小时最近一次固定位撤回入口**：针对撤排成本最高的最近一次 `FIXED_4W` 排课批次，在 24 小时内同时在老师周课表与管理端学员周课表提供轻量撤回入口。

现有数据库 `dream.schedule_batch_tasks` 与 `dream.timeslots.schedule_batch_id` 已在 `migration_v011` 完整持久化批次快照与归属关联，因此本方案**零数据库结构变更**。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

1. **批量误排后补救成本极高**：即使增加了提交前核对弹窗，若班长仍手滑确认落盘了 4 周固定位（4～8 节）或连约临时课，目前只能切 4 周逐格打开抽屉逐节点击【撤排退回课次】，操作极其繁琐。
2. **前端循环调单节撤排存在严重缺陷**：
   - 逐节调单节 `unschedule` 接口会触发 **N 条**撤排通知（4 节课发 4 条通知刷屏）；
   - 非单事务原子操作，中途失败会产生半撤回脏态；
   - 跨组代约班长因按师归属校验会被单节接口 `403` 拦截，无法撤销 1 分钟前自己刚手滑排错的跨组临时课。
3. **跨视角回溯诉求**：班长在 24 小时内排查课表时，既可能从**老师课表**也可能从**学员课表**发现刚排的 4 周固定位选错时段，需要双视角一致触达「最近一次固定课」的整批撤回入口。

---

## 3. 范围 (Scope)

### ✅ 本期范围内 (In Scope)

- **后端原子撤回接口 (`dream-core` + `dream-backend`)**：
  - 新增 `POST /api/dream/v1/scheduling/batches/:batchId/undo`；
  - 显式限定可撤回批次类型白名单：`batchMode IN ('TEMP_1V1', 'FIXED_4W', 'GROUP_4W', 'GROUP_MAKEUP')`；**`QUICK_BOOK_ORDER`（2 合 1 快速录单代约）因同事务已确认收款建单，严格拒绝返回 `409 BATCH_MODE_NOT_UNDOABLE`**；
  - 事务内对批次关联课次加行级排他锁（`FOR UPDATE`），逐节过滤可撤资格（`SCHEDULED`、尚未到达开课时间、无有效代课单、未被挪位且**实际上课学员 `actualStudentProfileId ?? studentProfileId` 未发生更换**）；
  - 分级权限与时间窗守卫：管理员 / 老师所属负责班长 / 小班主理人支持 **24 小时**；跨组代约原操作人班长仅限 **15 分钟**；家长与老师 `403` 拒绝；
  - 临期 `<3h` 与曾释放作废续费单（`replacedRenewalOrderId != null`）的显式二次确认护栏；
  - 写入 1 条汇总 `operation_records` + 逐节 `entity_state_logs`；原 `schedule_batch_tasks` 记录永久只读不改写；
  - 新增 `SchedulingNotificationPort.notifyBatchUnscheduled`，对齐 [M4B](./../prd/m4b_notification_templates.md) 新增受控模板 `BATCH_UNSCHEDULED`（`zh-CN.json` / `en-US.json`），合并发送 **1 条** `[课程变动]` 批量撤排站内通知 + **1 封**汇总撤排邮件给授课老师（正文标明属排课调整撤回），并向受影响家长发 1 条合并站内通知（零刷屏）。
- **日历只读 DTO 与压缩管线透传 (`CalendarGridService` + `CalendarPayloadCompactor` + 前端 Hydrator)**：
  - 在 `CalendarWeekGridDto` 与 `CompactCalendarWeekGridDto` 中同步新增可选字段 `latestUndoableFixedBatch`，并在前端 `hydrateWeekGrid` 完整还原（严防压缩白名单静默丢弃）；
  - 仅在 `TEACHER` 与管理端 `STUDENT` 视角，且当前登录人为 `ADMIN` 或该批次授课老师所属负责 `MONITOR` 时计算并下发（按 `created_at DESC` 扫描 24 小时内最近 10 条 `FIXED_4W` 批次，跳过剩余可撤为 0 的空批，返回最近 1 批仍有可撤课次的固定位批次）；家长端（含自家课表）、老师端与无权跨组班长严格返回 `null`（服务端 DTO 层裁剪，防 IDOR）。
- **前端双入口交互 (`dream-frontend`)**：
  - `/calendar` 普通排课落盘成功后（不含 `QUICK_BOOK_ORDER`，且 `replacedRenewalOrderId === null`），在清空草稿前保存**完整草稿快照**（含模式、周期偏移、第 1 周模板、第 2~4 周手工调整 `adjustedWeeks`、单节补排列表与目标对象），原地弹出 30 秒倒计时撤销浮条，点击 `[ 撤销并重选 ]` 撤回后**无损还原原草稿态**；
  - 老师周课表与管理端学员周课表读取 `latestUndoableFixedBatch` 并结合端侧 `serverNowMs < expiresAt` 实时判过期，展示轻量入口 `[ 撤回最近固定课 (余 N 节) ]`，点击先弹 `DreamModal` 逐节清单确认（含跳过的已变更节数、`<3h` 临期或原续费单不恢复提示），确认后整批退回待排并刷新课表与待排汇总。

### ❌ 本期范围外 (Out of Scope)

- 任何数据库 Schema 变更或新建 `migration_vxxx.sql`。
- `QUICK_BOOK_ORDER`（2 合 1 快速录单代约）批次的批量撤回（此类课次如需调整须走 M3A 单节挪位/撤排，原已付款购课单保持不变）。
- 小班整班（`GROUP_4W`）在小班专属周课表的 24 小时撤回入口（小班整班本期仅提供排课后 30 秒原地撤销浮条）。
- 撤销已开课、已结课或已进入结算/课酬单的课次。
- 自动恢复因 `replacedRenewalOrderId` 已被作废的未付款续费单与 `HOLD` 预占。
- 家长端、老师端自助批量撤回。
- 针对历史非最近一次固定课批次的列表管理页。

---

## 4. 技术方案 (Technical Solution)

### 4.1 架构与数据流

```mermaid
sequenceDiagram
    autonumber
    participant UI as CalendarView (Frontend)
    participant API as Fastify Route (/scheduling/batches/:batchId/undo)
    participant SVC as SchedulingEngineService (dream-core)
    participant DB as PostgreSQL (dream.*)
    participant M4 as M4 Notification Adapter

    Note over UI,DB: 入口 A：30 秒原地撤销并重选（落盘后会话内存持有 batchId + 原选格快照）
    Note over UI,DB: 入口 B：24 小时内老师/学员周课表读取 grid.latestUndoableFixedBatch
    UI->>API: POST /api/dream/v1/scheduling/batches/:batchId/undo
    API->>API: requireRole(['monitor','admin']) + verifyActiveAccount + Zod
    API->>SVC: undoSchedulingBatch(batchId, input, actor)
    SVC->>DB: BEGIN TX
    SVC->>DB: 查询 schedule_batch_tasks (by batchId)
    SVC->>SVC: 校验角色/归属/分级窗口 (24h vs 跨组15m) & HOLD确认
    SVC->>DB: SELECT * FROM dream.timeslots WHERE schedule_batch_id = $1 FOR UPDATE
    SVC->>SVC: 逐节资格过滤 (SCHEDULED & 未开课 & 无代课单 & 未挪位 & 未换人)
    SVC->>DB: 批量删除 occupancy + 课次退回 UNSCHEDULED + 同步小班首课时间
    SVC->>DB: 追加 1 条 operation_records + N 条 entity_state_logs
    SVC->>DB: COMMIT TX
    SVC-->>M4: notifyBatchUnscheduled（合并 1 条站内 + 1 封老师汇总邮件）
    SVC-->>API: UndoSchedulingBatchResult
    API-->>UI: 200 OK { undoneCount, skippedCount, undoneSlots, ... }
    UI->>UI: 刷新课表；若为 30 秒浮条触发则重入草稿态并回填原选格
```

### 4.2 REST API 契约与错误码 (`dream-backend`)

#### 1. 新增写接口：`POST /api/dream/v1/scheduling/batches/:batchId/undo`
- **鉴权与验活**：`requireRole(['monitor', 'admin'])` + `verifyActiveAccount`（`accountId` / `role` 严格取自 JWT 载荷，严禁信任请求体）。
- **Path Params**：`batchId`（`VARCHAR(12)` 非空字符串）。
- **Request Body (Zod)**：
  ```json
  {
    "confirmUnder3h": false,
    "confirmHoldNotRestored": false
  }
  ```
- **Response `200 OK`**：
  ```json
  {
    "batchId": "bch_12345678",
    "batchMode": "FIXED_4W",
    "undoneCount": 4,
    "skippedCount": 0,
    "undoneSlotIds": ["ts_00000001", "ts_00000002", "ts_00000003", "ts_00000004"],
    "undoneSlots": [
      { "timeslotId": "ts_00000001", "lessonDate": "2026-12-28", "slotStartAt": "19:00", "slotEndAt": "19:30" }
    ],
    "skippedReasons": [],
    "hadUnder3h": false
  }
  ```

#### 2. 扩展读接口：`GET /api/dream/v1/calendar/grid`
在现有 `CalendarWeekGridDto` 中新增可选字段 `latestUndoableFixedBatch: LatestUndoableFixedBatchDto | null`：
```json
{
  "batchId": "bch_12345678",
  "teacherId": "tch_00000001",
  "teacherDisplayName": "David",
  "studentProfileId": "stu_00000001",
  "studentNickname": "AliceZ12",
  "createdAt": "2026-12-24T11:00:00.000Z",
  "expiresAt": "2026-12-25T11:00:00.000Z",
  "originalScheduledCount": 4,
  "undoableCount": 3,
  "skippedCount": 1,
  "hasUnder3h": false,
  "replacedRenewalOrderId": null,
  "undoableSlots": [
    { "timeslotId": "ts_00000002", "lessonDate": "2027-01-04", "slotStartAt": "19:00", "slotEndAt": "19:30" }
  ]
}
```
- **服务端可见性裁切与压缩透传规则**：
  - 仅在 `viewKind === 'TEACHER'` 或管理端 `viewKind === 'STUDENT'`（非家长自家课表）且登录角色为 `ADMIN` / `MONITOR` 时查询；
  - 查询目标老师或目标学员在 `now - 24h` 之内按 `created_at DESC` 排序的最近最多 `10` 条 `batch_mode = 'FIXED_4W'` 记录；
  - 依次核验：① 若 `actor.role === 'MONITOR'`，该批次 `teacher_id` 的归属班长须等于 `actor.monitorProfileId`（否则跳过，绝不泄露他组批次）；② 实时过滤该批次仍符合撤回资格的 `undoableSlots`；返回**第 1 条 `undoableSlots.length > 0` 的批次**（跳过已全部撤空或已全部变更的空批，避免遮蔽前序 24h 内仍可撤的固定课批次）；若全部为 0 则返回 `null`；
  - **压缩管线同步**：`CalendarPayloadCompactor`（`CompactCalendarWeekGridDto`）显式透传 `latestUndoableFixedBatch`（仅非空时输出以省流量），前端 `hydrateWeekGrid` 同步还原；端侧渲染入口前实时校验 `serverNowMs < Date.parse(expiresAt)`，超过 24h 立即隐藏。

#### 3. 标准错误码字典（`dream-core` 全英文 `ApiError`）

| 场景 | HTTP | `errorCode` | 触发条件 |
|---|---|---|---|
| 角色无权 | `403` | `FORBIDDEN` | 非 `MONITOR`/`ADMIN` 角色调用 |
| 批次不存在 | `404` | `SCHEDULE_BATCH_NOT_FOUND` | `batchId` 不存在 |
| 批次类型不支持撤回 | `409` | `BATCH_MODE_NOT_UNDOABLE` | `batchMode` 不在允许白名单内（例如 `QUICK_BOOK_ORDER` 2 合 1 快速录单代约） |
| 跨组班长越权 | `403` | `FORBIDDEN_CROSS_MONITOR_ACTION` | 非本组负责班长 / 非小班主理人且非该跨组临时代约原操作人 |
| 超出撤回窗口 | `409` | `BATCH_UNDO_WINDOW_EXPIRED` | 本组/管理员超过 `24h`，或跨组代约原操作人超过 `15min` |
| 批次无剩余可撤课次 | `409` | `BATCH_NO_UNDOABLE_SLOTS` | 全部课次均已开课、已结课、已撤排、已挪位、已换学员或已有代课单 |
| 含临期 `<3h` 未二次确认 | `409` | `BATCH_UNDO_UNDER_3H_CONFIRM_REQUIRED` | 待撤课次存在距开课 `<3h` 且 `confirmUnder3h !== true` |
| 曾作废续费单未二次确认 | `409` | `BATCH_UNDO_HOLD_REPLACEMENT_CONFIRM_REQUIRED` | `replacedRenewalOrderId != null` 且 `confirmHoldNotRestored !== true` |

### 4.3 核心校验与逐节漂移判定规则

为防止 24 小时内其他操作被静默覆盖，服务层先校验 `batch.batchMode` 在允许白名单内，再以 `schedule_batch_tasks.slot_snapshots_json` 为基准对每节 `timeslot` 做精确漂移判定：
1. **状态守卫**：`ts.status === 'SCHEDULED'`（排除已退回、已取消、已结课）。
2. **未开课守卫**：`ts.lessonStartAt > now`（已到达或超过开课时间的课次跳过，不可经批次撤回）。
3. **无代课单守卫**：`substitutionTicketMapper` 不存在该课次的活动代课单，且 `ts.currentTeacherId === ts.originalTeacherId`。
4. **未挪位守卫**：`ts.lessonDate` 与 `ts.slotStartAt` 与 `slot_snapshots_json` 中对应 `timeslotId` 的落盘快照完全一致（说明未被同师挪位）。
5. **未换学员守卫（1v1 · 对齐财课分离）**：`(ts.actualStudentProfileId ?? ts.studentProfileId) === batch.studentProfileId` 且 `ts.transferNote == null`（因更换实际上课学员只更新 `actual_student_profile_id` 不改出资学员 `student_profile_id`，严禁仅比对 `ts.studentProfileId`）。
6. **单事务一致性**：对所有满足 1–5 条件的 `timeslotIds` 在同一数据库事务内批量删除 `dream.teacher_slot_occupancies`、将 `dream.timeslots` 退回 `UNSCHEDULED`（清空 `schedule_batch_id` / 日期 / 老师占位），小班批次额外调用 `classSchedulePort.syncFirstScheduledAt`。

### 4.4 数据层设计（零迁移）

- **不新增表、不修改字段、不创建迁移脚本**。
- 严格遵循一表一 Mapper（`BaseMapper` + DI `constructor(db?: DatabaseService)` + 显式 `dream.` 前缀）：
  - `ScheduleBatchTaskMapper` 新增只读查询：`findById`、`listRecentFixedByTeacherIdSince(teacherId, since, limit = 10)`、`listRecentFixedByStudentProfileIdSince(studentProfileId, since, limit = 10)`。
  - `TimeslotMapper` 新增：`findByScheduleBatchIdForUpdate`、`findByScheduleBatchId`。
  - 性能评估：`dream.schedule_batch_tasks` 仅记录写操作批次（日均量级低），结合 `created_at >= $since` 与 `LIMIT 10` 扫描 24h 内固定课批次开销极小；如后续规模增长可按需加组合索引。

### 4.5 通知合并契约 (`M4` / `M4B`)

在 [m4b_notification_templates.md](../prd/m4b_notification_templates.md) 登记「排课批次批量撤回」受控模板，并在 `dream-core` 双语模板字典（`zh-CN.json` / `en-US.json`）注册 `BATCH_UNSCHEDULED` 模板键，在 `SchedulingNotificationPort` 新增 `notifyBatchUnscheduled`：
- **授课老师**：合并发送 **1 条** `[课程变动]` 站内提醒（时间窗分级：含 `<3h` 浅红 / `3~24h` 浅黄 / `>=24h` 中性）+ **1 封**汇总撤排 Email（英文在前、正文标明属排课调整撤回、列明所有被撤日期与时段、零积分金额与内部批次号）。
- **受影响家长**：1v1 学员家长（或小班已绑定正式学员家长，同家庭去重）合并发送 **1 条**站内提醒（不发 Email，严禁含同学/人数/积分）。
- **负责班长知会**：若撤回的是跨组临时代约批次，向目标老师所属负责班长合并发送 **1 条**站内中性知会卡（不发 Email，禁露小名与内部批次号）。

### 4.6 前端交互协议 (`dream-frontend`)

1. **30 秒原地撤销浮条（会话内存态，完整草稿快照无损还原）**：
   - 仅当 `submitSchedulingBatch` 成功且 `mode !== 'QUICK_BOOK_ORDER'` 且 `result.replacedRenewalOrderId === null` 且当前为班长/管理员角色时激活；
   - 在调用 `calendarStore.clearDraft()` **之前**，内存深拷贝完整草稿快照 `{ batchId, mode, teacherId, studentProfileId, classId, fromAvailability, cycleOffset, weekIndex, week1Template, adjustedWeeks, selectedMakeupSlots, scheduledCount, expiresAt: Date.now() + 30_000 }`；
   - 在课表上方渲染紧凑提示条（带实时倒计时秒数、`[ 撤销并重选 ]` 与关闭 `×`），切换老师/离开页面或 30 秒倒计时归零立即清空；
   - 点击 `[ 撤销并重选 ]` 调用撤回接口，成功后刷新课表并直接恢复上述完整草稿快照（含第 1 周模板与第 2~4 周手工调整 `adjustedWeeks`，零数据丢失），便于立即改错重提。
2. **24 小时最近一次固定课撤回入口（老师课表 & 管理端学员课表）**：
   - 当 `calendarStore.grid?.latestUndoableFixedBatch` 非空、不处于草稿态/自家课表态、且端侧实时校验 `serverNowMs < Date.parse(expiresAt)` 时，在课表顶栏下方展示一行轻量可关闭提示条：`最近固定课排课（Alice · 余 4 节） [ 撤回 ]`；
   - 点击 `[ 撤回 ]` 打开 `DreamModal`（复用 `components/ui/DreamModal`），列出可撤回逐节清单、`skippedCount > 0` 跳过说明、`<3h` 临期或 `replacedRenewalOrderId != null` 醒目橙色警告条，确认后提交并在弹窗内通过 `modalError` 隔离展示任何接口错误。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| 24 小时内批次中部分课次已被请假/代课/挪位/换人，强撤覆盖他人成果 | 高 | 中 | 事务内与 `slot_snapshots_json` 逐节比对 + 校验无活动代课单与未开课，仅撤回未变更课次并在确认弹窗透明告知跳过节数 |
| 撤回曾替代作废续费单的批次，导致班长误以为续费单会复原 | 中 | 低 | 30 秒即时浮条直接隐藏；24 小时固定位撤回弹窗展示橙色警示并要求显式 `confirmHoldNotRestored: true` |
| 跨组班长借批量撤回突破跨组只读隔离 | 高 | 低 | 跨组仅允许**原操作人本人**在提交后 **15 分钟内**撤回自己刚排的临时代约批次，且 `latestUndoableFixedBatch` 服务端严格按归属班长裁剪 |
| 并发撤回同一批次（如双击或双端同时点击） | 中 | 低 | `SELECT ... FOR UPDATE` 锁定批次下全部 `timeslots` 行；二次请求发现 0 节可撤返回 `409 BATCH_NO_UNDOABLE_SLOTS`，零重复扣退 |
| 通知投递异常导致已提交撤回事务报错 | 中 | 低 | 严格沿用现有 Post-Commit 异步通知模式，通知异常 `try/catch` 降级不回滚已提交事务 |

---

## 6. 实施计划 (Implementation Plan)

| 阶段 | 任务 | 涉及包 | 预计工作量 |
|---|---|---|---|
| **P1 - Core 数据与引擎** | `ScheduleBatchTaskMapper` / `TimeslotMapper` 新增查询方法；`SchedulingEngineService.undoSchedulingBatch` 事务与守卫实现；`CalendarGridService` 注入 `latestUndoableFixedBatch`；补齐单测 | `dream-core` | 1 天 |
| **P2 - Backend 路由与通知** | 新增 `POST /scheduling/batches/:batchId/undo` 路由、Controller 与 Zod 校验；对接 `M4` `notifyBatchUnscheduled` 合并通知适配器；构建与单测 | `dream-backend` | 0.5 天 |
| **P3 - Frontend 双入口** | 封装 `undoSchedulingBatch` API；实现 `/calendar` 30 秒原地撤销并重选浮条与草稿回填；实现老师/学员课表 24 小时最近固定课撤回入口与 `DreamModal` 确认弹窗；中英文 i18n 与单元测试 | `dream-frontend` | 1 天 |
| **P4 - 全栈验证** | `docs:check`、`core:check`、`dream-core` / `dream-backend` / `dream-frontend` 全量单测、构建与 `audit:ui` | 全仓库 | 0.5 天 |

---

## 7. 安全设计强制检查清单 (Security Checklist)

1. **IDOR 物理隔离**：操作人 `accountId`、`role`、`monitorProfileId` 100% 取自 JWT 验签载荷；`latestUndoableFixedBatch` 在后端 DTO 装配阶段按角色与老师归属班长裁剪，前端绝不接收他组批次数据。
2. **高危操作二次验活（策略 B）**：`POST /scheduling/batches/:batchId/undo` 强制挂载 `verifyActiveAccount` 守卫，实时核验账号未被封禁。
3. **并发与防重放**：单事务 `executeTx` + `SELECT ... FOR UPDATE` 锁定批次课次行，杜绝并发双退或半撤回。
4. **敏感信息脱敏**：DTO 与通知仅包含学员规范英文名、老师显示名与日期时段，零中文小名、零手机号、零积分金额。
5. **前端弹窗报错隔离**：确认弹窗统一使用 `DreamModal` 与局部 `modalError`（经 `parseApiFormError` 映射），不混用全局页面错误条。
6. **无测试后门与无 DB 迁移风险**：零新增迁移脚本，零绕过鉴权开关。

---

## 8. 测试策略 (Testing Strategy)

- **`dream-core` 单元测试（DI `mockDb`，零真库依赖）**：
  - 正常整批撤回 `FIXED_4W` / `TEMP_1V1` / `GROUP_4W` / `GROUP_MAKEUP`（原子退池、删占位、写 1 条经办记录、N 条状态日志、发 1 次合并通知）；
  - `QUICK_BOOK_ORDER` 批次拦截返回 `409 BATCH_MODE_NOT_UNDOABLE`；
  - 逐节漂移过滤：混合「正常 + 已开课 + 有代课单 + 已挪位 + 已换学员（修改 `actualStudentProfileId` 而 `studentProfileId` 保持不变）」的批次，精确仅撤回符合条件的节次并如实返回 `skippedCount`；全不可撤返回 `BATCH_NO_UNDOABLE_SLOTS`；
  - 分级时间窗与越权：家长/老师 `403`；跨组原操作人 14 分钟成功、16 分钟 `409`；非原操作人跨组 `403`；本组负责班长/管理员 23 小时成功、25 小时 `409`；
  - 二次确认护栏：含 `<3h` 未传 `confirmUnder3h` 返回 `409`，传 `true` 放行；含 `replacedRenewalOrderId` 未传 `confirmHoldNotRestored` 返回 `409`，传 `true` 放行；
  - `CalendarGridService` + `CalendarPayloadCompactor`：老师视角、管理端学员视角、家长自家课表视角与跨组班长视角的 `latestUndoableFixedBatch` 裁剪、空批向前顺延及压缩还原断言。
- **`dream-backend` 构建与路由契约验证**：`npm run build --workspace=@topeetop/dream-backend` + `npm test --workspace=@topeetop/dream-backend`。
- **`dream-frontend` 单测与 UI 审计**：验证 30 秒浮条倒计时/消失/完整草稿快照（含第 2~4 周 `adjustedWeeks`）无损回填、`hydrateWeekGrid` 还原、`expiresAt` 实时过期隐藏、24 小时最近固定课入口权限展示与 `DreamModal` 确认交互，运行 `npm run audit:ui` 与 `APP_ENV=test npm run build`。

---

## 9. 监控与回滚 (Monitoring & Rollback)

- **可观测性**：通过结构化日志记录 `UNSCHEDULE_BATCH` 的 `batchId`、`undoneCount`、`skippedCount`、`hadUnder3h` 与 4xx 错误码分布（重点监控 `BATCH_NO_UNDOABLE_SLOTS` 与 `BATCH_UNDO_WINDOW_EXPIRED`）。
- **回滚预案**：本变更**无数据库迁移、不修改原 `schedule_batch_tasks` 表结构**；若上线后发现异常，可直接回滚应用镜像版本，对已落盘或已退池的数据零破坏。

---

## 10. TDD_STANDARDS 本地架构规范自检表

| 检查项 | 结论 |
|---|---|
| DB / 连接池选型未私自替换（零新连接池、单 Schema `dream.`、零 DB 迁移） | ✅ 复用既有 `dream.schedule_batch_tasks` 与 `dream.timeslots` |
| 一表一 Mapper + `BaseMapper` + DI `constructor(db?: DatabaseService)` | ✅ 遵循 `CODING_STANDARDS.md` §2 |
| 12 位短 ID (`VARCHAR(12)`)、`dream-core` 零中文 + 大写英文 `ApiError` | ✅ 全量错误码大写英文 |
| 安全防线在 Service 层闭环（JWT 取身份、`verifyActiveAccount`、IDOR DTO 裁剪、`FOR UPDATE`） | ✅ 已完整覆盖 `TDD_STANDARDS.md` §3 |
| 异步通知严格 Post-Commit 合并投递，避免刷屏且不回滚主事务 | ✅ 对齐 M4 合并通知契约 |
| 前端 100% Tailwind CSS + 复用 `components/ui/DreamModal` + `modalError` 隔离 | ✅ 遵循 `DESIGN.md` §4 / §7 |
| 关联 PRD（`m3d` §4.7 / `AC-3D-25`、`m3a` §4.7 / `AC-3A-32`）已先于代码同步 | ✅ Docs First 闭环 |
