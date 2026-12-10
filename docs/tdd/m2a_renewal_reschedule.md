# 技术设计文档 (TDD) — M2A 续费单改期（AC-3D-19）

| 字段 | 值 |
|---|---|
| Tech Lead | Lyon |
| 关联 PRD | `docs/prd/m2a_course_orders.md` §4.1a / AC-2A-11b / AC-2A-28；`docs/prd/m3d_course_scheduling.md` AC-3D-19 / AC-3D-22；`docs/prd/m3a_calendar_grid.md` §4.10 |
| 关联 TDD | `docs/tdd/m2_auto_renewal_chain.md`；`docs/tdd/m2_orders_and_deductions.md`；`docs/tdd/m3a_m3d_calendar_and_scheduling.md` |
| 状态 | Approved（2026-12-10 实施） |
| 日期 | 2026-12-10 |

---

## 1. 上下文 (Context)

自动续费生成、HOLD/G-HOLD 预占、逾期释放、T-24h 催办与通知主链已上线。当前缺失的是**待付款自动续费单的人工改期闭环**：

- 家长不能在购课单上提交“改时间/换老师/暂停续费/改课次”的文字诉求。
- 班长/管理员没有 `[修改]` 抽屉，也无法从 M3D/M3A 课表带回落期草稿。
- 后端 `updateAutoRenewalOrder` 虽能改节数、实收和 1v1 老师，但 `holdSlots` 只做端口就绪检查，**不释放旧 HOLD、不锁新格**；保存后也不更新协商状态、不发更正通知。
- 老师当前负责班长无法查看订单或调整排期，与 PRD AC-2A-28 / AC-3D-22 的权限矩阵不一致。
- 自动续费选位只保留覆盖周数最高的时段，导致同一老师的 4/4 与 3/4 两个常规时段中，3/4 时段被丢弃。

本 TDD 定义 AC-3D-19 的绑定设计：M2A 修改抽屉 → M3D/M3A 续费预排调课模式 → 草稿回传 → 保存时单事务原子复核与切换。

## 2. 范围 (Scope)

### 2.1 范围内

- 家长 1v1 待付款自动续费单的文字诉求、暂不续费、上传付款凭证入口。
- M2A 修改抽屉：节数、实收、特批原因、4 周排期摘要、调时段/换老师入口、保存。
- M3D/M3A 续费预排调课模式：锁定 4 周批量、原 HOLD 标记、模板穿透、逐周微调、两道节数校验、草稿回传不写库。
- 保存时单事务全量复核：订单状态/编辑基线、原 HOLD 未释放、`X <= N_新`、新时段并发独占；通过后释放旧 HOLD、锁新格、更新订单/明细/截点、协商置已处理、发更正通知。
- 权限矩阵与老师负责班长的订单可见性。
- 自动续费选位规则改为「全部覆盖 ≥2 周的常规时段都续」。
- 跨持有人规则的回归锁定（不同老师分别出单；同一老师取最早 FIXED 课次持有人）。

### 2.2 范围外

- 不新增数据库列或迁移；不持久化“原意向时段”，以实际 `RENEWAL_HOLD` 为原排期依据。
- 不改变周一 08:30 出单、逾期释放、T-24h、周一 01:00 清场的主链。
- 不改变家长凭证审核流与 M4 完整通知矩阵。
- 不实现自动续费出单时机/截点/催办规则变更。
- 不做小班连续 2 轮逾期后的归档/解散。

## 3. 已确认业务口径

1. **家长文字诉求 → 班长改单**：家长提交诉求后，资金持有人/管理员可改节数、实收；老师当前负责班长可调排期/换师；管理员全权。
2. **同一学员多位固定老师**：不同老师分别出单；同一老师出现多个资金持有人时，归本轮最早一节 FIXED 课次的资金持有人。老师负责班长只拿协同通知与调课权，不拿收款权。
3. **同一老师多个常规时段**：覆盖 ≥2 周的时段全部续费；仅当所有常规组都恰好 2 周时，按 2v2 平票取较晚两周的一组。
4. **保存权限**：保留 PRD 原权限（AC-2A-28 / AC-3D-22），不改 PRD。

## 4. 组件与职责

| 组件 | 职责 |
|---|---|
| `CourseOrderService.updateAutoRenewalOrder` | 解析字段级权限；单事务复核并更新订单；调用 HOLD 切换；协商置已处理；提交后派发通知 |
| `ScheduleHoldPort.swapHolds` | 在调用方事务内释放旧 HOLD、校验学生冲突、锁定新 HOLD；返回新预占格 |
| `StudentScheduleConflictChecker`（新，共享） | 1v1 与学生已排 1v1/其他 HOLD/已绑小班冲突阻断；小班 group-vs-group 阻断，1v1/HOLD 允许 |
| `AutoRenewalService.extractNextCycleSlots` | 4 周多数决；保留全部覆盖 ≥2 周的常规组；2v2 平票规则不变 |
| `AutoRenewalNotificationAdapter` | 新增 `RENEWAL_UPDATED`、`PARENT_REQUEST`；小班永不通知家长 |
| `OrdersController` | 订单详情返回 `renewalHolds` 与 `permissions`；列表/详情放开老师负责班长可见性 |
| M2A 修改抽屉 | 展示当前/草稿排期；字段级编辑；保存与并发错误提示 |
| 续费预排调课模式 | 复用 M3A 4 周课表；本单 HOLD 视为可编辑自由格；只回传草稿 |

## 5. 数据与接口

### 5.1 数据读取

- 原排期以 `dream.teacher_slot_occupancies` 中 `occupancy_kind='RENEWAL_HOLD' AND renewal_order_id=?` 为准。
- `OrderDetailDto` 增加：
  - `renewalHolds`: `lessonDate / slotStartAt / slotEndAt / weekIndex / weekday / startSlot / isGroupHold`。
  - `permissions`: `canEditBilling / canEditSchedule / canChangeTeacher`。
- 列表/详情可见性：`holder_account_id = actor` **或**（订单为 `AUTO_RENEWAL` + `PENDING_CONFIRM` 且 `intended_teacher_profile_id` 当前负责班长 = actor）；普通人工单仍仅持有人/管理员可见；管理员全量；家长仅本人 1v1 单。
- 不新增数据库列/迁移。

### 5.2 改单接口

`PATCH /api/dream/v1/orders/:id`

请求体沿用 `UpdateAutoRenewalOrderSchema`：

| 字段 | 说明 |
|---|---|
| `expectedEditVersion` | 编辑基线；并发冲突返回 `ORDER_STATE_CHANGED` |
| `lessonCount` | 购买节数，4 的倍数；`holdSlots.length <= lessonCount` |
| `receivedPoints` | 实收积分 |
| `teacherProfileId?` | 仅 1v1；换师时必填 |
| `holdSlots` | 4 周新排期；空数组表示只改账单、不动 HOLD |
| `forceReason?` | 实收 ≠ 期望时必填 |

错误码：`ORDER_STATE_CHANGED`、`FORBIDDEN_NOT_HOLDER`、`SCHEDULE_SLOTS_REQUIRED`、`LESSON_COUNT_TOO_LOW`、`SLOT_CONFLICT_DETECTED`、`TEACHER_NOT_MANAGED`、`TEACHER_UNAVAILABLE`、`NO_EFFECTIVE_TIER`、`RENEWAL_TARGET_CONFLICT`、`GUARD_NOT_READY`。

### 5.3 家长接口

`POST /api/dream/v1/orders/:id/renewal-action` 保持：

- `REQUEST_ADJUST`：`tags`（改时间/换老师/暂停续费/改课次/其他）+ `note`（≤200 字）。
- `DECLINE_RENEWAL`：二次确认后作废并释放 HOLD。
- `ATTACH_PROOF`：复用预签名上传，最多 5 个凭证。

## 6. 权限矩阵

| 操作 | 资金持有人 | 老师当前负责班长 | 管理员 |
|---|---|---|---|
| 改节数/实收/特批原因 | ✅ | ❌ | ✅ |
| 调原老师排期（`holdSlots`） | 仅当同时是该老师负责班长 | ✅ | ✅ |
| 换 1v1 老师并选新时段 | 仅能换到自己负责的在职老师 | 仅能换到自己负责的在职老师 | ✅ 全校 |
| 确认收款/作废/驳回凭证 | ✅ | ❌ | ✅ |
| 查看订单 | ✅ | ✅（协同） | ✅ |

- 小班：`holder` 即主理人，排期与账单均可；管理员全权；家长不可见。
- 非持有人老师班长的可见范围仅限「待付款自动续费单」；卡片显示 `协同` 标识，只给 `[调整排期]`，不显示 `[确认收款]/[作废]/上传凭证`；持有人给 `[修改]`。
- 前端按 `permissions` 隐藏/禁用字段；服务端仍做最终校验（IDOR 防线）。

## 7. 保存事务

1. `findByIdForUpdate` 锁订单；校验 `source='AUTO_RENEWAL'`、`status='PENDING_CONFIRM'`、`editVersion`。
2. 按字段变化解析权限（账单/排期/换师）。
3. 排期变化：
   - `holdSlots` 为空 → `SCHEDULE_SLOTS_REQUIRED`。
   - `X > lessonCount` → `LESSON_COUNT_TOO_LOW`。
   - 原 HOLD 基线：`holdSkipReason=NULL` 且无活跃 HOLD → `ORDER_STATE_CHANGED`。
   - 新老师在职、未过预约离职日、monitor 只能选自己负责老师。
   - 小班排期变更先 `classMapper.findByIdForShare` 锁班级；非 `ACTIVE` → `CLASS_NOT_ACTIVE`，班级未委任授课老师 → `GROUP_TEACHER_UNASSIGNED`，防止并发绑定/解散绕过学员冲突快照。
   - 小班订单的 `intended_teacher_profile_id` 始终为 `NULL`；班级授课老师只用于 `swapHolds` 的 teacherId，不写回订单。
   - `swapHolds`：先锁学员档案（升序，避免与 `submitBatch` 形成死锁环）→ 释放旧格 → 学生冲突校验 → 锁新格；任一冲突抛错并回滚。
   - 用新 `reservedSlots` 重算 `overdueCancelAt`；`holdSkipReason=NULL`。
4. 账单（仅当账单字段或换师变化时重算/重建明细；纯排期改动保持原期望积分/明细）：
   - 1v1 取新老师在新轮首日生效价位，重算期望积分；实收偏差需特批原因；重建订单明细。
   - 小班 `expectedPoints` 保持 `NULL`；按班级单节费用找到价位档，重建明细。
5. 更新订单与截点；协商状态 `PENDING_MONITOR → HANDLED`（只改状态，保留 tags/note）。
6. 写审计日志；事务提交后派发 `RENEWAL_UPDATED`。

**原子性**：旧 HOLD 释放、新 HOLD 锁定、订单/明细/截点更新、协商状态全部在同一事务；任一失败整单回滚，原 HOLD 与订单不变。

## 8. 自动续费选位规则

- 分组键 `(weekday, slotStartAt)`；1v1 仅 `FIXED`，小班排除 `TEMP`；代课按 `original_teacher_id` 还原。
- 覆盖 `>= 2` 周为常规位。
- 存在覆盖 `>= 3` 周的组时：保留全部覆盖 `>= 2` 周的组，`lessonCount = 组数 × 4`。
- 所有常规组都恰好 2 周时：按 2v2 平票取较晚两周的一组，避免半途换段翻倍。
- 无任何 `>= 2` 周组时：按第 4→3→2→1 周回退，取最近活跃周。

## 9. 前端流程

### 9.1 M2A 修改抽屉

- 仅 `PENDING_CONFIRM + AUTO_RENEWAL` 显示 `[修改]`/`[调整排期]`。
- 内容：当前老师/价位、4 周预占摘要（缺失周标 `冲突待补`）、购买课次、实收、特批原因、调时段/换老师入口。
- 草稿带回后显示 `待保存新排期`、`已选 X 节 / 订单共 N 节 · 剩余 Y 节待排`。
- 保存成功刷新并清空草稿；409 统一提示“预占或订单状态已变更，请刷新核对”。
- 表单错误使用 `parseApiFormError`，弹窗内 `modalError` + 字段级 `fieldErrors` 隔离。

### 9.2 续费预排调课模式

- 路由只传 `renewalOrderId`；日历加载订单详情与 `renewalHolds`。
- 锁定 `FIXED_4W`/`GROUP_4W`，禁止切单周。
- 用实际 HOLD 预载草稿：第 1 周有 HOLD 作为模板；其余周 HOLD 与模板不同则标 `已调整`；第 1 周无 HOLD 则模板为空。
- 本单 HOLD 标 `📌 本单原预占`，允许取消/改选；**其他订单的 HOLD 在续费模式下禁止选择**。
- 选格上限为订单购买节数 `N`，不再看学员待排积分。
- 底部按钮 `[返回购课单(不保存)]` / `[✓ 确认排期并返回]`；确认只校验 `X <= N`，把草稿写入会话 store 并回 M2A，不调用排课批接口、不写库。
- 中途退出/刷新，草稿清理，原 HOLD 零损。

### 9.3 家长端

- 1v1 待付款自动续费单显示 `[申请调整]`、`[暂不续费]`、`[上传付款凭证]`。
- 提交后订单显示 `待班长处理`。

## 10. 通知

| 事件 | 收件人 | Email | dedup |
|---|---|---|---|
| `RENEWAL_UPDATED` | 1v1 家长 + 持有人；小班仅主理人 | 1v1 家长 true；其余 false | `RENEWAL_UPDATED:{orderId}:{cycleStart}:{editVersion}` |
| `PARENT_REQUEST` | 持有人；老师负责班长若非持有人则抄送 | false | `RENEWAL_REQUEST:{orderId}:{cycleStart}:{updatedAtMs}` |

- 小班永远不解析家长收件人。
- 通知在事务提交后发送，失败只记日志，不回滚业务。

## 11. 安全设计检查

- **IDOR**：订单详情/列表/改单的 actor 身份只取自 JWT；老师负责班长归属由 `teacher_profiles.monitor_profile_id` 校验；家长只能看本人 1v1 单。
- **并发**：`executeTx` + `findByIdForUpdate` + `editVersion` + `hasActiveHolds` 基线 + 条件更新。
- **资金红线**：持有人不因排课/换师转移；小班家长零通知。
- **PII**：列表/详情不新增敏感字段；沿用现有脱敏。
- **文件**：家长凭证沿用私有桶 + 短时效预签名。
- **迁移**：本次无 `db-schema` 变更，无需迁移版本。
- **前端**：弹窗错误隔离；关联老师/学员使用 `DreamDrawerSelect`，禁填内部 ID。

## 12. 测试策略

| 类型 | 覆盖 |
|---|---|
| 纯函数 | 4/4+3/4→8 节；4/4+3/4+2/4→12 节；2v2 仍取一组；临时课排除；代课还原 |
| Core Service | 权限矩阵；账单/排期/换师；X>N；原 HOLD 已释放；新格冲突回滚；截点重算；协商 HANDLED；通知 |
| Mapper | 按订单查活跃 HOLD；老师班长列表可见性；订单/明细更新 |
| Backend | PATCH 成功/409/403；detail `renewalHolds`/`permissions`；老师班长 IDOR；家长 action |
| Frontend | 修改抽屉字段与草稿；续费模式预载/本单 HOLD 放行/其他 HOLD 阻断/N 上限/回传 |
| 回归 | 自动续费出单、HOLD 释放、催办、M3D 排课批不受影响 |

## 13. 监控与回滚

- 监控：`UPDATE_AUTO_RENEWAL_ORDER` 审计日志；HOLD 切换失败日志；409 错误率；通知失败日志。
- 回滚：无 schema 变更，回退代码即可；已生成订单可人工作废，HOLD 由 `releaseHolds` 释放。
- 灰度：上线后先观察一个周一 08:30 出单周期，核对 4/4+3/4 场景的订单节数与 HOLD 数。

## 14. 实施任务

1. 本 TDD + 自动续费 TDD §12 收口。
2. 覆盖规则 + 跨持有人回归测试。
3. `swapHolds` + 共享学生冲突 checker + Mapper。
4. 改单事务 + 权限 + 协商 + 通知。
5. 后端 DTO/可见性/控制器。
6. M2A 修改抽屉 + 家长入口。
7. 续费预排调课模式 + 草稿回传 + 空闲大盘透传。
8. 全量测试/构建/门禁/手动联调。

## 15. 待确认项

| # | 问题 | 状态 |
|---|---|---|
| 1 | 跨持有人：不同老师分别出单；同老师取最早 FIXED 持有人 | ✅ 已确认 |
| 2 | 多时段覆盖：全部 ≥2 周都续；2v2 平票不变 | ✅ 已确认 |
| 3 | 权限：保留 PRD（持有人账单；老师班长排期；管理员全权） | ✅ 已确认 |
| 4 | 0/4 或跳过周是否展示“原意向时段” | ✅ 本次不做，以实际 HOLD 为准 |
| 5 | 家长凭证审核流是否扩展 | ✅ 本次只复用上传入口 |

## 16. 本地合规自检

- [x] SQL 仅在 Mapper；Service/Controller 零 SQL。
- [x] 单 Schema `dream.`、12 位短 ID。
- [x] 事务 + 行锁 + 条件更新；HOLD 切换失败回滚。
- [x] `dream-core` 零中文（用户可见通知文案除外）；错误码大写英文。
- [x] 小班永不通知家长；资金持有人不随排课/换师转移。
- [x] 无迁移；未新增表/列。
- [x] 单测 DI `mockDb`；不连真实 DB。
- [x] 前端 `audit:ui`、`docs:check`、`core:check` 通过。
