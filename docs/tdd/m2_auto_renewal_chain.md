# 技术设计文档 (TDD) — M2A 自动续费全链路 (A 类)

| 字段 | 值 |
|---|---|
| Tech Lead | Lyon |
| 关联 PRD | `docs/prd/m2a_course_orders.md` §4.1a / §4.5；`docs/prd/m1c_classes.md` AC-1C-03/06；`docs/prd/m4_notification.md` |
| 关联 TDD | `docs/tdd/m2_orders_and_deductions.md`；`docs/tdd/m3a_m3d_calendar_and_scheduling.md` §4.3.4 |
| 状态 | Draft（待确认后实施） |
| 日期 | 2026-12-10 |

---

## 1. 上下文 (Context)

当前 `poll-leave-and-hold`、`renewal-t24h-reminder`、`weekly-monday-pipeline` 三个 cron 只有任务外壳：worker 未注入 `PollLeaveAndHoldPort` / `RenewalReminderPort` / `WeeklyMondayPipelinePort`，全仓库没有 `releaseOverdueHolds`、`sendT24hRenewalReminders`、`runMondayAutoRenewalScan` 的实现。结果是 1v1 固定位与小班到期后不会自动出续费单、不会预占、不会催办、不会逾期释放，资金与档期链路断裂。

本 TDD 只覆盖 **自动续费链路**；M2A 续费单改期 UI（AC-3D-19）仍独立立项。

## 2. 范围 (Scope)

### 2.1 范围内

- 周一 08:30 自动续费候选扫描、4 周多数决选位、出单、HOLD/G-HOLD 预占。
- 逾期作废截点计算与每 10 分钟释放（含周一 01:00 清场、已传凭证豁免）。
- T-24h / T-48h 催办与 M4 通知/Email。
- worker 三个端口真实接线。
- `auto_renewal_urgent_remind_hours` 参数（migration + seed）。
- 1v1 老师生效价位查询（`getEffectiveTierOnDate`）。

### 2.2 范围外

- M2A 续费单改期 UI / 跨老师换师草稿回传（AC-3D-19）。
- M3D 待排池新排固定位替代 HOLD（已由 M3D 实现，本链路只保证释放/幂等）。
- 家长端自助“暂不续费/申请调整”UI（已有服务能力，不在本链路改造）。
- 小班连续 2 轮逾期后的归档/解散流程（只发提醒，不自动归档）。

## 3. 组件与职责

| 组件 | 位置 | 职责 |
|---|---|---|
| `AutoRenewalService` | `dream-core/src/modules/orders/` | 纯函数：`extractNextCycleSlots`、`computeOverdueCancelAt`、`computeRenewalPricing`、`isWeek4ScanWindow` |
| `AutoRenewalBatchWorkflow` | `dream-core/src/modules/workflows/` | 周一 08:30 扫描 → 幂等出单 → 预占 → 回写截点 |
| `AutoRenewalReleaseService` | `dream-core/src/modules/orders/` | 逾期释放、凭证豁免、周一清场、通知 |
| `RenewalReminderService` | `dream-core/src/modules/orders/` | 1v1 T-24h / 小班 T-48h 催办、凭证待核急核 |
| `TeacherPricingQueryPort.getEffectiveTierOnDate` | `dream-core/src/modules/teacher/` | 新轮首日生效价位（当前价 + pending 生效日） |
| Worker adapters | `dream-worker/src/adapters/` | 注入三个端口，复用 core services |
| M4 | `NotificationCenterService` | 受控标签 `RENEWAL_REMINDER`，站内卡 + 指定 Email |

## 4. 数据与既有字段

复用 `dream.course_orders` 既有列（`migration_v010`）：
- `source='AUTO_RENEWAL'`、`status='PENDING_CONFIRM'`；
- `renewal_cycle_start DATE`、`renewal_target_key VARCHAR(32)`（`1v1:${studentId}:${teacherId}` / `grp:${classId}`）；
- `overdue_cancel_at TIMESTAMPTZ NOT NULL`（`chk_auto_renewal_overdue`）；
- `hold_skip_reason`（`HOLD_PORT_NOT_READY` / `ZERO_FREE_WEEKS` / `NO_EFFECTIVE_TIER`）；
- 唯一索引 `uq_course_orders_auto_renewal (renewal_target_key, renewal_cycle_start) WHERE source='AUTO_RENEWAL' AND status <> 'CANCELLED'`；
- 扫描索引 `idx_course_orders_pending (source, overdue_cancel_at) WHERE status='PENDING_CONFIRM'`。

新增参数（`migration_v018`）：
- `auto_renewal_urgent_remind_hours`：`value_json = 48`，范围 `24~72`，可编辑；用于小班 T-48h 与凭证待核急核提前量。

## 5. 核心算法

### 5.1 周期锚点与扫描窗口

- 复用 `CycleAnchorCalculator` / `global_4week_anchor_monday`。
- 当前轮 `cycleStart` 为最近一个已开始的周一；扫描仅在当前轮第 4 周（`cycleStart + 21d <= today < cycleStart + 28d`）的周一 08:30 触发。
- 下一轮 `nextCycleStart = cycleStart + 28d`（UTC+8 周一 00:00）。

### 5.2 候选对象

- 1v1：当前轮内存在 `status IN ('SCHEDULED','COMPLETED')`、`schedule_kind='FIXED'`、`slot_kind='ONE_ON_ONE'` 的 TS；按 `(student_profile_id, original_teacher_id)` 聚合。
- 小班：当前轮内存在 `slot_kind='GROUP'`、`status IN ('SCHEDULED','COMPLETED')` 的小班课次；按 `class_id` 聚合。
- 排除：临时课（`schedule_kind='TEMP'`）、已取消、无未来轮次、已存在同 `(renewal_target_key, nextCycleStart)` 的非取消自动续费单。
- 老师预约离职日 `D`：下一轮任一预占日期 `>= D` → 跳过出单并通知负责班长/主理人。
- 班长/主理人交接冻结：跳过出单与 HOLD，发 M4 浅黄卡（小班不发家长）。
- 模板休息全冲突：仍出单，`hold_skip_reason='ZERO_FREE_WEEKS'`。

### 5.3 `extractNextCycleSlots`（4 周多数决）

输入：当前轮 4 周内的固定/小班课次（代课课次按 `original_teacher_id` 还原原老师；小班双格按 `slot_start_at` 起算一次）。
1. 以 `(weekday, slotStartAt)` 分组，统计覆盖的不同周数（含已上/当周待上）。
2. 覆盖 `>= 2` 周的组为常规位。
3. 若存在多组且出现 2v2（两组各 2 周），取**较晚两周**的组（最大周次更大者；再按周次集合字典序、slotStartAt 升序决胜）。
4. 若无任何组 `>= 2` 周：按 **第 4 周 → 第 3 周 → 第 2 周 → 第 1 周** 回退，取最近一个存在固定/小班课次的周，该周全部固定/小班时段作为基准。
5. 若仍无课次 → 停止出单（`stopSequence`）。
6. 输出 `{ weeklySlots, weeklySlotCount, lessonCount = weeklySlotCount * 4, basisWeek }`。

### 5.4 `computeOverdueCancelAt`

- 1v1：`min(最早预占课次开课时刻 - 24h, nextCycleStart 周一 01:00 UTC+8)`。
- 小班：`最早预占双格开课时刻 - 24h`。
- `reservedSlots` 为空（`0/4`）：`nextCycleStart 前一日（周日）00:00 UTC+8`。
- 永不为 `NULL`；所有时间用 `Asia/Shanghai` 计算。

### 5.5 定价

- 1v1：`getEffectiveTierOnDate(teacherId, nextCycleStart)` 取新轮首日生效价位；`expectedPoints = points * lessonCount`。
- 小班：`class.feePointsPerLesson * lessonCount`（开单锁定价，不受老师调价影响）。
- 无生效价位 → 跳过并记录 `NO_EFFECTIVE_TIER`，通知负责班长/主理人。
- 订单 `received_points = expected_points`（自动账单），明细一项：`{ lessonCount, tierPoints, extraPrepFee:0 }`。

### 5.6 资金持有人

- 1v1：取当前轮固定位最早课次所在订单的 `holder_account_id`（同一目标跨多个持有人时按最早课次持有人；见 §12 待确认）。
- 小班：`classes.monitor_profile_id → monitor_profiles.account_id`。
- `parent_account_id` 取学员档案 `account_id`（小班为空）。

## 6. 出单与预占（`AutoRenewalBatchWorkflow`）

单事务步骤：
1. 幂等检查：按 `(renewal_target_key, nextCycleStart)` 查非取消单；存在则跳过。
2. 插入 `course_orders`：`source='AUTO_RENEWAL'`、`status='PENDING_CONFIRM'`、`overdue_cancel_at = 周日 00:00` 占位（满足 FK/CHECK），`renewal_cycle_start=nextCycleStart`、`renewal_target_key`、`hold_skip_reason=NULL`。
3. `ScheduleHoldPort.isReady()===false`：不预占，`hold_skip_reason='HOLD_PORT_NOT_READY'`，按 0/4 截点。
4. `reserveHolds({ orderId, slotKind, teacherId/classId, studentProfileId, nextCycleStart, slots: weeklySlots×4 })`：
   - 返回 `reservedSlots` / `skippedWeeks`；
   - 为空 → `ZERO_FREE_WEEKS`；
   - 否则按 §5.4 计算真实 `overdue_cancel_at`。
5. 更新订单截点与 `hold_skip_reason`；写 `entity_state_logs` 与审计。
6. 事务后 M4：首封账单提醒（1v1 家长 Email + 站内；小班仅主理人站内，严禁家长）。
7. 唯一索引冲突（并发/重试）→ 捕获 `23505` 并静默跳过。

## 7. 逾期释放（`AutoRenewalReleaseService`）

每 10 分钟：
1. 查询 `source='AUTO_RENEWAL' AND status='PENDING_CONFIRM' AND overdue_cancel_at <= now`。
2. 逐单 `FOR UPDATE` 复核状态仍为 `PENDING_CONFIRM`；已 PAID/CANCELLED 静默跳过。
3. `has_proof=true`（已传凭证待核）：
   - **不改状态、不释放未来 HOLD**；
   - 打标 `逾期未核·已传凭证待急核`；
   - M4 浅红 `URGENT_RED` + Email 给资金持有人与永久主管理员（同一人去重）；
   - 计入 `exemptedProofPendingCount`。
4. 无凭证：
   - 作废订单；原因：周一 01:00 清场窗口（`now` 周一 01:00–01:59 UTC+8 且 `isMondaySweep=true`）记 `新轮开启逾期未付自动作废`，其余记 `已逾期自动作废`；
   - `releaseHolds(orderId)`；
   - M4 浅黄通知 1v1 家长与资金持有人；小班仅主理人。
5. 并发：先提交者胜出；后到者复核失败回滚。
6. 小班连续 2 轮逾期且无未来排课：`classes.auto_renewal_paused=true`，通知主理人归档/解散（不自动归档）。

## 8. 催办（`RenewalReminderService`）

- 1v1：`overdue_cancel_at - 24h <= now < overdue_cancel_at` 且未发送 → 站内浅黄 + Email 给资金持有人；dedupKey `RENEWAL_T24H:{orderId}:{cycleAnchor}`。
- 小班：`最早预占开课 - auto_renewal_urgent_remind_hours（默认 48h） <= now < overdue_cancel_at` → 仅站内浅黄给主理人，**严禁家长 Email/站内**。
- `has_proof=true`：`overdue_cancel_at - auto_renewal_urgent_remind_hours <= now < overdue_cancel_at` → `URGENT_RED` 急核卡 + Email 给持有人与永久主管理员（去重）；过点后由释放服务继续急核。
- 扫描范围：`overdue_cancel_at > now AND overdue_cancel_at <= now + 72h`，避免过期凭证待核单占满页导致新提醒饥饿。
- 已 PAID/CANCELLED 跳过。

## 9. 通知与受控标签

- 标签只用 `RENEWAL_REMINDER`；卡面 `WARNING_YELLOW`（普通催办）/`URGENT_RED`（凭证待核）。
- `0/4` 全冲突单额外派发 `ZERO_FREE_WEEKS`：1v1 持有人站内+Email、家长仅站内；小班主理人站内+Email，严禁家长；dedup `RENEWAL_ZERO_FREE:{orderId}:{cycleStart}`。
- Email 仅：1v1 首封账单、1v1 T-24h、凭证待核急核（持有人+永久管理员）。小班一律不发家长 Email。
- 通知在事务提交后发送，失败只记日志，不回滚业务。

## 10. Worker 接线

- `dream-worker/src/index.ts` 构造并注入：
  - `pollLeaveAndHoldPort` = `AutoRenewalReleaseService`（含 `releaseExpiredPendingSubstitutions` 委托给 `SubstitutionService`）；
  - `renewalReminderPort` = `RenewalReminderService`；
  - `weeklyMondayPipelinePort` = `AutoRenewalBatchWorkflow`。
- 保持 `substitutionService` 现有注入。
- `ScheduleHoldService` 注入真实 `ClassScheduleService`（小班续费转正后同步 `classes.first_scheduled_at`）；backend 组合根同样注入 `ClassScheduleAdapter`。
- 新增启动断言测试：三个端口非空，且 hold 服务持有 class schedule port。

## 11. 测试策略

- 纯函数：多数决/2v2/4→1 回退、临时课排除、代课还原、`computeOverdueCancelAt` 分支、定价。
- Workflow：幂等冲突、HOLD_PORT_NOT_READY、ZERO_FREE_WEEKS、部分冲突、0/4、老师离职/交接冻结跳过。
- Release：无凭证作废、凭证豁免、周一原因、PAID/CANCELLED 跳过、并发复核。
- Reminder：1v1 T-24h、小班 T-48h、凭证急核、dedupKey、Email 收件人/禁止家长。
- Mapper：按 overdue 扫描、按 target+cycle 查重、批量 holder/name。
- Worker：handler 调用真实端口、启动断言。
- 集成：mock DB 全链路（出单→预占→确认收款转正/逾期释放）。

## 12. 待确认决策

1. **1v1 跨持有人（已确认 2026-12-10）**：不同老师分别出单；同一 `(student, teacher)` 的固定位跨多个资金持有人订单时，归本轮最早 FIXED 课次的持有人出单（其余持有人不重复出单）。老师当前负责班长只拿协同通知与调课权，不拿收款权。详见 `docs/tdd/m2a_renewal_reschedule.md`。
2. **1v1 每周多节**：`lessonCount = 每周节数 × 4`；若每周节数在 4 周内不一致，按多数决组的每周节数；2v2 时按较晚组。
3. **`auto_renewal_urgent_remind_hours`**：默认 48，范围 24–72，是否允许管理员在线修改（建议允许，非锁定）。
4. **小班连续 2 轮逾期**：本轮只暂停自动续费并提醒，不自动归档/解散（建议）。
5. **0/4 的截点**：严格按周日 00:00 UTC+8，不随周一 01:00 清场变化（建议）。
6. **多时段覆盖周数不一致（已确认 2026-12-10）**：同一轮内一个时段覆盖 4 周、另一个覆盖 3 周（各为常规位）时，**全部覆盖 ≥2 周的常规时段都续费**，`lessonCount = 组数 × 4`；仅当所有常规组都恰好 2 周时，仍按 2v2 平票取较晚两周的一组。详见 `docs/tdd/m2a_renewal_reschedule.md`。

## 13. 任务拆分（实施阶段）

1. 纯函数 + 单测（AutoRenewalService）。
2. `getEffectiveTierOnDate` + 候选/查重/扫描 Mapper + 配置 migration。
3. `AutoRenewalBatchWorkflow` + 出单/预占/幂等测试。
4. `AutoRenewalReleaseService` + 逾期/豁免/清场测试。
5. `RenewalReminderService` + M4/Email/dedup 测试。
6. Worker 接线 + 全链路集成测试 + 回归。

## 14. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 多数决错误导致排错档期 | 纯函数表驱动测试；上线前用历史轮次回放 |
| 幽灵续费单/漏单 | 唯一索引 + ON CONFLICT + 幂等测试 |
| 误杀已付款 HOLD | `has_proof` 豁免严格；只释放未传凭证单 |
| Cron 与 M3D 替代竞争 | 行锁 + 条件状态更新；M3D 已拦截凭证待核 |
| 通知误发家长（小班） | 收件人白名单测试；小班仅主理人 |
| 参数/迁移失败 | 迁移可回滚；seed `ON CONFLICT DO NOTHING` |

回滚：停用 worker 三个 job（`enabled=false`）并保留已出单/已预占数据；已生成订单可人工作废，HOLD 由 `releaseHolds` 释放。

## 15. 本地合规自检

- [ ] SQL 仅在 Mapper；Service 零 SQL。
- [ ] 单 Schema `dream.`、12 位短 ID。
- [ ] 事务 + 行锁 + 条件更新；幂等索引。
- [ ] 通知受控标签 `RENEWAL_REMINDER`；小班不发家长。
- [ ] 迁移版本 `migration_v018` 并更新 seed。
- [ ] 单测 DI `mockDb`；不连真实 DB。
