/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 临时课时间窗对齐与同师批量挪位（M3A-T3 / M3B-T3）

| 字段 | 内容 |
|---|---|
| 文档状态 | Approved（PRD 已定稿，待实施落地） |
| 关联 TODO | `M3A-T3`、`M3B-T3` |
| 关联 PRD | [m3a_calendar_grid.md §4.8.2](../prd/m3a_calendar_grid.md)、[m3d_course_scheduling.md §4.2](../prd/m3d_course_scheduling.md)、[m3b_attendance_substitution.md §4.2](../prd/m3b_attendance_substitution.md) |
| 涉及包 | `dream-core`、`dream-frontend`（零数据库迁移） |
| 创建日期 | 2026-12-21 |
| 最后更新 | 2026-12-21 |

---

## 1. 上下文 (Context)

`M3A-T3` 与 `M3B-T3` 均已完成产品口径拍板（2026-12-21），属于存量课表调度与考勤挪位链路的**小范围增量收口**：

- **`M3A-T3`**：统一老师课表空闲格代约抽屉与 M3D 临时课时间窗规则，消除家长端与班长/管理员端在“当天与 7 天外是否可约”上的口径差异。
- **`M3B-T3`**：把【同师挪位】统一定向到原任老师课表进行网格点选，并补齐班长 / 管理员连选 `1–4` 节批量挪位的严格守卫与防撞课校验。

本变更**不涉及数据库结构变更、不新增 API 端点、不改变现有财务/结算状态机**。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

1. **临时约课时间窗不一致（`M3A-T3`）**
   - 现状：家长端自助临约已限定为 `1–7` 天，但班长 / 管理员的临时课代约与快速录单代约上限仍停留在 `0–7` 天，无法覆盖“本周 + 下周（最多 14 天）”的常见临时代约场景。
   - 影响：班长需要替学员约下周稍晚的临时课时被系统拦截，被迫改走人工沟通或误用 4 周固定位。
2. **批量同师挪位守卫缺失与入口体验割裂（`M3B-T3`）**
   - 现状：后端同师挪位接口已支持传入 `1–4` 个课次 ID 并在单事务内平移，但缺少：
     - 家长端禁止多节批量挪位守卫；
     - 多节必须「同日、同学生、同老师、连续 30 分钟时段」的强校验；
     - 目标时段与学员已绑定小班 `[G]` 的重叠拦截校验。
   - 现状：前端在非老师课表视角（如学员课表 / 小班课表）点击【同师挪位】时，会退回到手输日期/时段的表单面板，而非跳转到原任老师课表选格。

---

## 3. 范围 (Scope)

### ✅ 本期范围内 (In Scope)

- **`M3A-T3` 后端时间窗**：
  - 家长端自助临时课维持 `1–7` 天（`UTC+8` 自然日差值 `1 <= diff <= 7`），严禁当天及 7 天外。
  - 班长 / 管理员临时课代约与快速录单代约调整为 `0–14` 天（当天仍须满足未过期校验，沿用 `M3A-T2` 的 `SLOT_EXPIRED` 错误码）。
- **`M3A-T3` 前端对齐**：
  - 核对老师课表代约入口文案/可选范围与上述分角色规则一致（`0–14` 天对班长/管理员开放，`1–7` 天对家长开放）。
- **`M3B-T3` 后端批量守卫**：
  - 家长端传 `timeslotIds.length > 1` 时直接拒绝（`403` `PARENT_BATCH_MOVE_FORBIDDEN`）。
  - 班长 / 管理员传 `timeslotIds.length > 1` 时强制校验：同一 `lessonDate`、同一 `originalTeacherId`、同一实际学员、且按 `slotStartAt` 排序后相邻恰好间隔 `30` 分钟（否则 `400` `INVALID_BATCH_MOVE_SELECTION`）。
  - 目标时段防撞课除现有 1v1 冲突外，补充检查学员已绑定小班 `[G]` 的未取消排课重叠（命中返回 `409` `STUDENT_SLOT_CONFLICT`）。
  - 维持现有单事务全成或全败、自动解除原代课工单、合并通知/邮件及单批经办记录（底账逐节留痕）。
- **`M3B-T3` 前端跳转选格**：
  - 当在非老师课表视角点击【同师挪位】时，路由跳转至原任老师周课表并自动进入网格挪位选格态（携带已选 `timeslotIds`、目标日期范围与班型标识）。
  - 老师课表网格选格态复用现有 `findWeekGridMoveTargets`，支持 `1–4` 节连续目标绿格高亮与一键提交；家长端保持单节 `>=3h`。

### ❌ 本期范围外 (Out of Scope)

- 跨周固定位连续批量挪位（仍逐周处理）。
- 允许部分成功的批量挪位。
- 家长端开放多节连选挪位。
- 任何数据库迁移、异步队列变更或新接口路径。
- 顺带清理 `teacher_anomaly_alert_threshold`（留待 `SYS-T1` 处理）。

---

## 4. 技术方案 (Technical Solution)

### 4.1 架构与数据流

```mermaid
flowchart LR
    UI["CalendarView / TodayDispatch / StudentCalendar"] -->|临时约课 / 快速录单| S1["SchedulingEngineService"]
    UI -->|同师挪位跳转| TCal["原任老师周课表 (网格选格态)"]
    TCal -->|POST move same-teacher| S2["LeaveAndRescheduleService"]
    S1 -->|时间窗守卫 + 并发独占| DB[("dream.*")]
    S2 -->|单事务: 守卫 + 撞课 + 解绑代课 + 经办| DB
    S2 -->|合并站内通知 / Email| Notify["M4 通知适配"]
```

### 4.2 关键契约与错误码

| 场景 | 角色 | 规则 | 错误码 / HTTP |
|---|---|---|---|
| 临时课预约 | 家长 | `1 <= diffDays <= 7` | `OUTSIDE_BOOKING_WINDOW` (`400`) |
| 临时课代约 / 快速录单 | 班长 / 管理员 | `0 <= diffDays <= 14`；当天已开始格禁止 | `OUTSIDE_BOOKING_WINDOW` (`400`) / `SLOT_EXPIRED` (`400`) |
| 同师批量挪位（`>1` 节） | 家长 | 禁止多节连选 | `PARENT_BATCH_MOVE_FORBIDDEN` (`403`) |
| 同师批量挪位（`>1` 节） | 班长 / 管理员 | 须同日、同师、同生、连续 30 分钟时段 | `INVALID_BATCH_MOVE_SELECTION` (`400`) |
| 同师挪位目标撞课 | 全部 | 不得与学员已有 1v1 或已绑定小班 `[G]` 重叠 | `STUDENT_SLOT_CONFLICT` (`409`) |

> 说明：所有错误文案均保持全英文 `ApiError`，前端通过统一错误码映射中英文 i18n。

### 4.3 数据库变更

- **无数据库变更**，无需新建 `migration_vxxx.sql`。复用现有 `dream.timeslots`、`dream.teacher_slot_occupancies`、`dream.operation_records`、`dream.entity_state_logs`。

### 4.4 前端跳转协议（`M3B-T3`）

- 非老师课表视角触发【同师挪位】时，携带路由查询参数跳转至目标老师周课表页：
  - `teacherId`（路径或查询）：原任授课老师 ID
  - `moveTimeslotIds`：逗号分隔的 `1–4` 个课次 ID（仅当班长/管理员可多选）
  - `moveCount` / `moveIsGroup` / `lessonDate`：定位初始展示周次与目标连选长度
- 目标页加载完成后，若参数有效且当前角色具备权限，自动激活网格挪位选格态；若用户取消或提交完成，立即清理这些查询参数，避免刷新重复进入选格态。

---

## 5. 风险与缓解 (Risks)

| 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| 14 天上限放开后，班长误以为可直接排 4 周固定位 | 低 | 中 | 抽屉提示仅限临时课（最多 14 天），固定位引导至 M3D 批量排课 |
| 学员已有小班 `[G]` 退让隐藏半格未纳入挪位撞课校验 | 高 | 中 | 复用现有学员小班重叠校验能力，在单事务提交前强制拦截 |
| 跳转原任老师课表后，跨周查询参数导致刷新卡在选格态 | 低 | 中 | 提交成功或取消选格时同步移除查询参数，且仅在初始加载匹配时进入 |
| 家长绕过前端直接调接口传多节 `timeslotIds` | 中 | 低 | 后端显式增加 `PARENT_BATCH_MOVE_FORBIDDEN` (`403`) 硬拦截 |

---

## 6. 实施计划 (Implementation Plan)

| 阶段 | 任务 | 交付物 | 预计耗时 |
|---|---|---|---|
| **P1 - Core** | `M3A-T3` 时间窗调整（`0–14` 天 vs 家长 `1–7` 天）与 `M3B-T3` 批量守卫（家长禁批量、同日同师同生连续、小班撞课） | `dream-core` 源码改动 + 对应单测 | 0.5 天 |
| **P2 - Frontend** | 非老师课表点击【同师挪位】跳转原任老师课表自动进入选格态；校对代约时间窗提示与 i18n 错误码映射 | `dream-frontend` 源码改动 + `audit:ui` | 0.5 天 |
| **P3 - Verify** | `dream-core` 单测、`dream-backend` 构建、`dream-frontend` 构建与 `audit:ui`、`docs:check` | 全量自检通过报告 | 0.25 天 |

---

## 7. 安全考量 (Security Considerations)

- **越权防护**：家长禁止多节挪位与 `<3h` 挪位均在后端 Service 层硬校验，不依赖前端置灰。
- **跨组隔离**：班长跨组操作继续复用现有 `CrossMonitorRescueGuard`（仅 `<3h` 紧急驰援放行且逐节校验），不因时间窗或批量挪位扩大权限面。
- **日志脱敏**：不涉及敏感凭证/PII 新增字段。

---

## 8. 测试策略 (Testing Strategy)

- **单元测试（`dream-core`）**：
  - `SchedulingEngineService`：验证家长 `0/8` 天拦截、`1/7` 天放行；班长/管理员 `0`（未过期）/`14` 天放行、`0`（已过期）报 `SLOT_EXPIRED`、`15` 天报 `OUTSIDE_BOOKING_WINDOW`；`quickBook` 同理。
  - `LeaveAndRescheduleService.moveSameTeacher`：验证家长传 2 节报 `PARENT_BATCH_MOVE_FORBIDDEN`；班长传跨日/不同学生/不同老师/非连续 2 节报 `INVALID_BATCH_MOVE_SELECTION`；目标时段撞已绑小班报 `STUDENT_SLOT_CONFLICT`；合法连续 2 节原子成功且生成 1 条经办记录与 2 条状态日志。
- **构建与静态审计**：
  - `npm test --workspace=@topeetop/dream-core`
  - `npm run build --workspace=@topeetop/dream-backend`
  - `npm run audit:ui --workspace=@topeetop/dream-frontend`
  - `npm run build --workspace=@topeetop/dream-frontend`

---

## 9. 监控与回滚 (Monitoring & Rollback)

- **监控指标**：关注 `OUTSIDE_BOOKING_WINDOW`、`SLOT_EXPIRED`、`PARENT_BATCH_MOVE_FORBIDDEN`、`INVALID_BATCH_MOVE_SELECTION`、`STUDENT_SLOT_CONFLICT` 的 4xx 比例。
- **回滚方案**：本变更无数据库迁移，若上线后出现异常，直接回滚对应版本镜像即可瞬时恢复。

---

## 10. TDD_STANDARDS 自检表

| 检查项 | 结论 |
|---|---|
| DB / 连接池选型未私自替换（零新连接池、无跨 Schema、无迁移） | ✅ 无数据库变更 |
| 仅复用现有 API 契约与 `ApiError` 大写英文错误码 | ✅ `dream-core` 零中文 |
| Mapper / Service DI 规范与单测 `mockDb` 隔离 | ✅ 遵循现有模式 |
| 安全防线在 Service 层闭环（家长禁批量、跨组 `<3h` 逐节守卫） | ✅ 已覆盖 |
| 前端 100% Tailwind + 复用 `components/ui/` 组件 | ✅ 不新增手写 CSS / 原生弹层 |
| 文档与代码同步（PRD / TDD / TODO 一致） | ✅ 已对齐 |
