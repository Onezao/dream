# TODO

## A 类：自动续费全链路补全（未实施 · 资金核心 · 高风险）

> 状态：待立项。当前 `poll-leave-and-hold`（HOLD 逾期作废 + 周一 01:00 清场）、`renewal-t24h-reminder`（临期催办）、`weekly-monday-pipeline`（周一 08:30 自动续费出单）三个 cron 任务均为空跑。

### 背景

- `dream-worker` 只注册了任务外壳，`pollLeaveAndHoldPort` / `renewalReminderPort` / `weeklyMondayPipelinePort` 均未注入。
- `releaseOverdueHolds`、`sendT24hRenewalReminders`、`runMondayAutoRenewalScan` 全仓库只有接口定义，无实现。
- `AutoRenewalService`、`AutoRenewalBatchWorkflow`、`computeOverdueCancelAt`、`extractNextCycleSlots`、`getEffectiveTierOnDate` 均不存在。
- `CourseOrderMapper` 缺少按 `overdue_cancel_at` 扫描 `PENDING_CONFIRM` 单的方法（DB 已有索引 `idx_course_orders_pending`）。
- `auto_renewal_urgent_remind_hours` 只存在于候选文档，未进 `system_configs`。

### 要做的事

1. **`AutoRenewalService`**（`dream-core/src/modules/orders/`，纯函数层）
   - `extractNextCycleSlots`：4 周多数决（≥2 周为常规位；2v2 取后两周；4→3→2→1 最近活跃周回退；排除 🟡 临时课；代课还原原老师）。
   - `computeOverdueCancelAt`：基于 `reserveHolds` **实际返回的 `reservedSlots`** 计算——1v1 `min(最早预占开课前 24h, 新轮周一 01:00 UTC+8)`；小班 `T-24h`；`0/4` 全冲突固定新轮前一日周日 `00:00:00 UTC+8`，永不为 NULL。
   - 出单候选扫描：第 4 周、跳过老师离职日 `D`、班长 `交接冻结中`、模板休息全冲突。
2. **`AutoRenewalBatchWorkflow`**（`dream-core/src/modules/workflows/`）
   - 两步定界：先以周日 `00:00` 占位 `overdue_cancel_at` 插单（满足 FK + `chk_auto_renewal_overdue`）→ `reserveHolds` → 按真实 `reservedSlots` 重算 → UPDATE。
   - 幂等：`INSERT ... ON CONFLICT (renewal_target_key, renewal_cycle_start) WHERE source='AUTO_RENEWAL' AND status <> 'CANCELLED' DO NOTHING RETURNING id`。
   - `ScheduleHoldPort.isReady()===false` 时跳过预占、记 `hold_skip_reason='HOLD_PORT_NOT_READY'` 仍出单；`reservedSlots` 为空记 `ZERO_FREE_WEEKS`。
3. **`releaseOverdueHolds`**（供 `poll-leave-and-hold`）
   - 扫描 `overdue_cancel_at <= now` 的 `PENDING_CONFIRM` 自动续费单 → `FOR UPDATE` 复核仍 `PENDING_CONFIRM` 且无凭证 → 作废 + `releaseHolds`。
   - `已传凭证待核`（`has_proof = TRUE`）一律豁免并保留未来 HOLD，转浅红紧急卡 + Email 督办。
   - 周一 01:00 清场作废原因记 `新轮开启逾期未付自动作废`，其余记 `已逾期自动作废`。
4. **`sendT24hRenewalReminders`**（供 `renewal-t24h-reminder`）
   - 1v1：作废截点前 24h 推浅黄卡 + Email；小班：最早预占开课前 48h 仅端内浅黄通知主理人，严禁家长 Email。
   - dedupKey `RENEWAL_T24H:{orderId}:{cycleAnchor}`。
5. **Mapper 补齐**
   - `CourseOrderMapper`：按 `(source='AUTO_RENEWAL', status='PENDING_CONFIRM', overdue_cancel_at)` 扫描；续费候选查询。
   - 可能新增 `TeacherSlotOccupancyMapper` / `TimeslotMapper` 聚合方法。
6. **`getEffectiveTierOnDate`** 落地到 `TeacherService` / `TeacherPricingQueryPort`（M1B 扩展，当前缺失；`CourseOrderService` 只有局部接口）。
7. **M4 通知**：首账单 Email、T-24h、`0/4` 补约、凭证待核 `URGENT_RED`；受控标签 `RENEWAL_REMINDER`。
8. **可能新增 DB 参数** `auto_renewal_urgent_remind_hours`（migration + seed，默认 `48`，范围 `24~72`），并接入 `SystemConfigService`。

### 风险

| 风险 | 影响 | 说明 |
|---|---|---|
| 资金核心 + 跨模块 | 极高 | 涉及 M2A / M3A / M3D / M4 / M1B，必须 Docs First + 完整 TDD |
| 多数决算法错误 | 高 | 出单档期错乱、家长被排错时段 |
| 幂等/并发错误 | 高 | 幽灵续费单或漏单；Cron 重试与 M3D 替代作废竞争 |
| HOLD 逾期误杀 | 高 | 已付款家长丢档期；`已传凭证待核` 豁免必须严格 |
| DB 参数新增 | 中 | 需 `db-schema/` 迁移 + 本地库同步 + `core:sync` |

### 建议

按 `subagent-driven-development` 拆成多个任务：① 纯函数 + 单测 → ② 出单 Workflow → ③ 逾期释放 → ④ 提醒 → ⑤ 通知与参数。每任务实施 + 复核 + 包级 build/test。

---

## C 类守卫遗留小项（非阻塞，可选清理）

- `StudentAssetCheckAdapter` 的 `studentProfileMapper` 依赖未被使用（brief 要求保留），可删除。
- `StaffLifecycleGuardAdapter` 老师防线 ③ 先 `countActiveByTeacher` 再 `listByFilter`，存在一次冗余计数；可合并为单个「exists blocking class」查询。
- 老师防线 ③ 的多班循环测试缺「第一个干净、第二个阻塞」用例。
- 缺一条断言：backend `buildApp()` / worker `bootstrap()` 默认构造真实 adapter（防止未来回归成 stub）。
- `StudentAssetCheckMappers.test.ts` 中 `countActiveHoldsByStudent` / `CourseOrderMapper.countTotalByStudent` 的 client/空行断言可不齐。

---

## B 类：腾讯云 SES 模板化邮件发送迁移（方案 A · 未实施）

> 状态：待立项（2026-12-17 规划）。当前邮件经 `deliveryClient.sendEmail(to, subject, html, text)` 直发完整 HTML；切换至腾讯云 SES 需改为 `TemplateID` + `TemplateData` 模板发送，倾向采用 **方案 A（精细拆分：一场景一模板，预计 17～19 个模板）**，以保障腾讯云模板审核一次性通过。

### 模板清单（预计 17～19 个）

1. **认证与账号安全（`@topeetop/auth-core` · 1 个）**
   - 邮箱验证码（`auth.email.code`）：覆盖注册、找回密码、绑定/换绑邮箱全场景（变量：`code`、`expiration`、`appName`）。
2. **M2A 自动续费（6 个）**
   - 家长端（3 个）：`FIRST_BILL`（续费账单生成）、`T24H_REMINDER`（24h 截止提醒）、`RENEWAL_UPDATED`（续费单调整更新）。
   - 班长/管理员端（3 个）：`ZERO_FREE_WEEKS`（四周全冲突）、`PARTIAL_WEEKS_SKIPPED`（部分周次冲突跳过）、`PROOF_PENDING_URGENT`（凭证待急核）。
3. **M3B 考勤、请假与代课（5 个）**
   - 老师端（2 个）：`ASSIGN_SUBSTITUTION`（指派代课，含交接备忘）、`REVOKE_SUBSTITUTION`（撤销代课）。
   - 班长端（1 个）：`TEACHER_LEAVE`（`<24h` 老师紧急请假）。
   - 家长端（2 个）：`ASSIGN_SUBSTITUTION`（`<3h` 紧急代课通知）、`GROUP_PAUSE`（小班暂停待排）。
4. **M1C 小班提前解散（2～3 个）**
   - 主讲老师停课通知、原代课老师代课取消通知、在读学员家长停课通知（按角色视角与中英顺序/脱敏红线拆分）。
5. **M3A / M3D 排课（1 个）**
   - 老师排课批次完成通知（`SCHEDULING_BATCH`）。
6. **M5A 周转账单（1 个）**
   - 班长/持有人周一 `08:00` 待上交/预入池核销提醒（`M5A_WEEKLY_REMIND`）。
7. **M5B 老师周薪（1 个）**
   - 老师周课酬已发薪通知（`SALARY_PAID`，仅发薪人数 `> 0` 时触发）。
8. **M2B 管理员兜底扣减（1 个）**
   - 管理员兜底扣减积分通知（`DEDUCTION_ADMIN_FALLBACK`，通知资金持有人与管理员）。

### 后续改造要点

- **腾讯云控制台**：按上述清单提交中英双语邮件模板并完成变量审核（获取对应 `TemplateID`）。
- **核心与适配层**：在 `NotificationDispatchItem` / `dream.notifications`（或 `DeliveryNotificationEmailSender`）补充 `templateCode` 与结构化变量载荷；`authCore.plugin.ts` 同步适配验证码模板参数。
- **投递网关**：`delivery-server` 与 `@topeetop/delivery-client` 扩展腾讯云 SES `TemplateID + TemplateData` 发送接口。


