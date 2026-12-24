/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 放开「当天未过期格」排课：固定位 / 小班起点边界、`<3h` 温和确认与大盘同步

| 字段 | 内容 |
|---|---|
| 文档状态 | Draft（PRD 已封板，待实施） |
| 关联 TODO | 暂无（由 PRD 变更直接驱动） |
| 关联 PRD | [m3d_course_scheduling.md](../prd/m3d_course_scheduling.md) §3.1、§3.2、§4.3、§4.6、§5 `AC-3D-05` / `AC-3D-26`、§7；[m3a_calendar_grid.md](../prd/m3a_calendar_grid.md) §4.8.2 |
| 涉及包 | `dream-core`、`dream-frontend`（零数据库迁移、无新增端点） |
| 前序依赖 TDD | [M3A / M3D 日历与排课](./m3a_m3d_calendar_and_scheduling.md)、[课表已过期时段「过」态](./calendar_expired_slots.md)、[临时课时间窗对齐](./m3a_t3_m3b_t3_booking_window_and_batch_move.md) |
| 创建日期 | 2026-12-24 |
| 最后更新 | 2026-12-24 |

---

## 1. 上下文 (Context)

2026-12-24 PRD 变更把 1v1 固定位（含续费预排调课）、小班 4 周批量与小班单节补排的起点边界，从「最早明日 `00:00 (UTC+8)`」放宽为「当天尚未开始的时段」，并要求空闲大盘同步展示当天尚未开始的空闲格、提交前对距开课 `<3h` 的格子做温和确认。

现状与新口径的差距：

- **后端**：临时课与小班已按「过去日期拒绝 + 逐格过期拒绝」门禁（`SLOT_EXPIRED`），固定位仍按日期一刀切拒绝当天（`OUTSIDE_BOOKING_WINDOW`）。
- **前端**：可排判定对非临时课模式按「`lessonDate <= today`」拦截，导致当天未过期空闲格显示「限」；判定使用设备时钟推导的「今天」，与服务端时间可能不一致。
- **空闲大盘**：当天整列置空，不区分角色。
- **`<3h` 温和确认**：PRD 对班长 / 管理员代约当天临时课早已要求，但前端尚未实现。

本变更**不涉及数据库结构变更、不新增 API 端点、不改变财务/结算状态机、不改变批量模式的轮次入口**。实施由 `subagent-driven-development` 按文推进。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

1. **固定位当天一刀切拦截**：班长在当天为学员补排固定位（例如学员临时决定从今天开始每周固定上课）时，即便目标格尚未开始也被前后端同时拒绝，只能改约临时课再手动逐周处理，或等到次日再排。
2. **小班前后端口径不一致**：后端允许当天未过期双格，前端却按「当天不可排」拦截并显示「双格缺」，同一操作在不同入口结果不同。
3. **空闲大盘看不到今天**：大盘的「零空闲过滤」按当周可排量筛老师，当天整列置空使得只有今天有空档的老师被隐藏，班长无法从大盘找到当天可排的老师。
4. **临期排课缺少提示**：距开课不足 3 小时的排课会立即触发老师与家长通知，PRD 要求的温和确认未落地，存在「临开课空降」而操作人未察觉的风险。
5. **时间源不统一**：前端可排判定用设备时钟推导「今天」，服务端用权威时间；设备日期偏差时会出现「前端可点、后端拒绝」或反之。

---

## 3. 范围 (Scope)

### ✅ 本期范围内 (In Scope)

- **后端固定位门禁**：`FIXED_4W` 提交时，过去日期仍返回 `OUTSIDE_BOOKING_WINDOW`；当天改为仅拒绝已开始 / 已过期的格，返回 `SLOT_EXPIRED`（`details` 带首个过期格）。
- **空闲大盘按角色展示当天**：`AvailabilityBoardService` 过去日期保持置空；当天对家长保持置空，对班长 / 管理员计入尚未开始的空闲格（已过期格、已占格不计）。
- **前端可排判定**：`checkCellBookable` 非临时课分支改为「过去日期不可排 + 当天逐格未过期」，小班双格要求两格均未开始；入参统一改为服务端时间，`computeStep2VisibleRows`、`computeFourWeekPlans` 与模板穿透复用同一判定。
- **`<3h` 温和确认**：共享谓词 + 共享确认弹窗，接入 5 个员工端入口（见 §4.6）；不阻断、不加后端强门禁。
- **文档同步**：既有 TDD 中与新口径冲突的表述就地修正（`calendar_expired_slots.md`、`m3a_m3d_calendar_and_scheduling.md`）；帮助中心与用户手册中「本周起最早自明日开始」的表述同步更新。

### ❌ 本期范围外 (Out of Scope)

- 批量模式轮次入口（仍以本轮第 1 周为模板周，第 1 周已结束即从下一轮起排）。
- 家长端临时课时间窗（仍为明日 `00:00 (UTC+8)` 起 1–7 天）与家长大盘的当天展示。
- 任何已过期时段的放开；过期格的「过」态渲染与只读门禁保持不变。
- 自动续费预占（`HOLD` / `G-HOLD`）生成与逾期释放规则。
- 排课批撤回（30 秒浮条 / 24 小时固定位撤回）的既有 `<3h` 警示与后端 `confirmUnder3h` 门禁。
- 新增数据库迁移、异步任务、通知模板或新接口路径。

---

## 4. 技术方案 (Technical Solution)

### 4.1 分层职责与改动点总览（C-S-M）

| 层 | 组件 | 职责与改动 |
|---|---|---|
| Service（`dream-core`） | `SchedulingEngineService.submitBatch` | 固定位时间窗门禁拆成「过去日期」与「当天已过期」两段；沿用既有单事务与并发独占基线，不改落盘流程 |
| Service（`dream-core`） | `AvailabilityBoardService` | 当天可用格按角色与过期状态计算；`openSlotCount` / `availableByDate` 随之变化；周容量口径不变 |
| Controller / Route（`dream-backend`） | `/scheduling/batches`、`/scheduling/availability-board` | **无改动**：Zod 入参、鉴权与角色校验不变 |
| Mapper（`dream-core`） | 现有排课与占用相关 Mapper | **无改动**，无新 SQL |
| 前端工具（`dream-frontend`） | `utils/schedulingStep2.ts`、`utils/slotExpiry.ts` | 可排判定入参改为服务端时间；新增「距开课 `<3h`」纯谓词 |
| 前端视图 / 组件 | `CalendarView.vue`、`TodayDispatchFreeSheet.vue`、`GroupMakeupQuickSheet.vue`、新增共享确认弹窗 | 接入温和确认；「限」仅保留给过去日期、离职日熔断、跨调价生效日与家长临时课时间窗 |

### 4.2 单一时间事实源与「未过期」判定

- **后端**：`TimeSlotClock.getTodayDateUtc8` 推导「今天」，`TimeSlotClock.isSlotExpired(lessonDate, slotStartAt, nowMs)` 判定过期（`serverNowMs >= 格子开始时间`）。本变更不新增判定口径。
- **前端**：复用 `slotExpiry.ts` 的 `parseSlotStartMsUtc8` / `isSlotExpiredUtc8`，时间取 `serverNowTickMs`（由网格下发的 `serverNowMs` 校准的偏移估计）。
- **统一**：`checkCellBookable` 及其上层（`step2CellBookable`、`computeStep2VisibleRows`、`computeFourWeekPlans`、store 的草稿派生状态）不再各自用设备时钟推导「今天」，一律由服务端时间推导，消除前后端日期口径漂移。

### 4.3 后端写门禁（固定位）

| 场景 | 角色 | 规则 | 错误码 / HTTP |
|---|---|---|---|
| 固定位 · 过去日期 | 班长 / 管理员 | `lessonDate < todayUtc8` | `OUTSIDE_BOOKING_WINDOW` (`400`) |
| 固定位 · 当天已开始 / 已过期 | 班长 / 管理员 | `isSlotExpired(lessonDate, slotStartAt, nowMs)` | `SLOT_EXPIRED` (`400`)，`details: { lessonDate, slotStartAt }` |
| 固定位 · 当天尚未开始 | 班长 / 管理员 | 放行，进入既有业务校验与事务 | — |
| 临时课 / 小班 4 周 / 小班补排 | 班长 / 管理员 | 不变（过去日期 + 逐格过期） | `OUTSIDE_BOOKING_WINDOW` / `SLOT_EXPIRED` |
| 临时课 | 家长 | 不变（`1 <= diffDays <= 7`） | `OUTSIDE_BOOKING_WINDOW` (`400`) |

- 校验顺序保持 `鉴权 → 资源归属（IDOR）→ 时间窗 → 过期门禁 → 业务校验 → 事务`。
- 批量请求中任一格违规即**整批拒绝、零写入**；`details` 带第一个过期格，便于前端定位。
- `OUTSIDE_BOOKING_WINDOW` 的语义收窄为「过去日期 / 家长约当天 / 超出 1–7 或 0–14 天」，不再包含「固定位选今天」。

### 4.4 空闲大盘（按角色）

| 日期 | 家长 | 班长 / 管理员 |
|---|---|---|
| 过去日期 | 置空 | 置空 |
| 今天 | 置空（当天不可约） | 计入**尚未开始**的空闲格；已过期格与已占格不计 |
| 未来日期 | 不变 | 不变 |

- 「零空闲过滤」与 `openSlotCount` 按上述口径计算；老师卡片今天列的已过期时段按不可排（`▫`）渲染。
- 周容量（`weeklyCapacity`）仍按开放规则统计，不因过期状态变化，避免负荷口径波动。
- 离职日熔断、待生效调价、价位不匹配等既有置空条件不变。

### 4.5 前端可排判定与「限」收敛

- **非临时课分支**：`lessonDate < today` 不可排；`lessonDate == today` 时逐格要求未过期。
- **小班双格**：起始格与下一格均须为可约且未开始，任一格已开始即整组不可选。
- **模板穿透**：第 1 周选今天某格后，第 2~4 周同星期同时段照常逐周校验（可用周 `跟随模板`、冲突周 `冲突待补`），穿透逻辑不变。
- **「限」保留场景**：过去日期、老师预约离职日及之后、跨调价生效日及之后、家长临时课时间窗之外。当天已过期格仍显示「过」只读。
- **「仅看可约」折叠**：按新判定实时重算。

### 4.6 `<3h` 温和确认

- **共享谓词**（`utils/slotExpiry.ts`）：`0 < 格子开始时间 − 服务端当前时间 < 3 小时`，不区分是否当天；已开始格不可选，不在谓词范围内。
- **共享确认弹窗**（`components/calendar/`）：展示近开课格的日期时段与节数，提供「确认继续」与「取消」；取消则回到原表单，不发出任何请求。复用 `DreamModal`，错误信息走弹窗内 `modalError`，不与表单级错误混用。
- **接入点**：

| # | 入口 | 接入方式 |
|---|---|---|
| 1 | Step 2 批量确认弹窗（固定位 4 周 / 小班 4 周 / 小班补排） | 在既有确认弹窗内追加警示块（与 `HOLD` 警示块并列），既有提交按钮即确认 |
| 2 | Step 2 临时课预约单 | 提交前命中谓词则先弹确认 |
| 3 | M3A 老师课表空闲格代约抽屉（使用已有待排课次 / 快速录单两条分支） | 同上 |
| 4 | 今日调度自由格抽屉（快速录单代约） | 同上 |
| 5 | 小班补排快捷弹窗 | 同上 |

- 家长端预约单不接入（家长最早只能约明日）。
- **仅前端提示，不加后端强门禁**：PRD 定义为温和提示、不阻断；避免前端时间偏差导致合法排课被服务端拒绝。后端 `SLOT_EXPIRED` 仍是过期格的唯一硬门禁。
- 文案走 i18n 中英双语。

### 4.7 API 契约、Zod 与 ErrorCode

- **无新增端点**；`POST /scheduling/batches` 与 `GET /scheduling/availability-board` 的 Zod 入参、响应结构、鉴权与角色校验不变。
- 错误码沿用既有 `OUTSIDE_BOOKING_WINDOW` 与 `SLOT_EXPIRED`（均为 `400`，`dream-core` 全英文 `ApiError`），前端已有 i18n 映射。

### 4.8 数据库与迁移

- **零迁移**，无需新建 `migration_vxxx.sql`；不新增表、字段、索引或约束。

### 4.9 时序图：班长在当天为学员排固定位

```mermaid
sequenceDiagram
    autonumber
    actor M as 班长 / 管理员
    participant UI as CalendarView（排课复选态）
    participant S as SchedulingEngineService
    participant DB as dream.*（单事务）

    M->>UI: 打开老师周课表（网格下发 serverNowMs）
    UI->>UI: checkCellBookable(serverNowMs)：当天未过期 → 可约
    M->>UI: 勾选今天 16:00（第 1 周模板）
    UI->>UI: 模板穿透第 2~4 周并逐周校验
    M->>UI: 点击确认
    UI->>UI: 命中 <3h → 确认弹窗警示块
    M->>UI: 确认继续
    UI->>S: POST /scheduling/batches（FIXED_4W）
    S->>S: 时间窗（过去日期）→ 过期门禁（逐格）→ 业务校验
    alt 任一格已开始
        S-->>UI: 400 SLOT_EXPIRED { lessonDate, slotStartAt }
    else 全部通过
        S->>DB: 并发独占复核 + 原子锁定 + 实扣 + 调度批流水
        DB-->>S: 成功
        S-->>UI: 200（batchId, scheduledCount）
        UI->>UI: 退出复选态、成功闪烁、30 秒撤销浮条
    end
```

---

## 5. 风险矩阵 (Risks)

| # | 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|---|
| R1 | 前端仍用设备时钟推导「今天」，与服务端不一致，出现「前端可点、后端拒绝」或反之 | 中 | 中 | 可排判定与谓词统一改用服务端时间；单测覆盖设备时间偏移场景 |
| R2 | 过期边界在跨日 / 跨月 / 整点切换时判定漂移 | 高 | 低 | 前后端各自复用既有单一判定（`isSlotExpired` / `isSlotExpiredUtc8`），不新增口径；单测覆盖开始前一毫秒 / 等于 / 之后 |
| R3 | 第 1 周选今天某格后，模板穿透把第 2~4 周同星期同时段一并排入，操作人未察觉 | 中 | 中 | 吸底核对清单逐周列明已选格；确认弹窗列明全部时段；`<3h` 警示块提示当天格 |
| R4 | `<3h` 确认只在前端，可被直接调接口绕过 | 低 | 中 | 接受：定位为温和提示而非权限门禁；如需强约束，另行评审后端 `confirmUnder3h` 方案 |
| R5 | 大盘当天列放开后，老师可排量与「零空闲过滤」结果变化，班长误以为可排量增加 | 低 | 中 | 今天列仅计尚未开始的格；已过期按 `▫` 渲染；大盘口径与 Step 2 判定同源 |
| R6 | 家长在大盘看到今天可约但实际不可约 | 中 | 低 | 大盘按角色区分，家长当天保持置空 |
| R7 | 固定位错误码由 `OUTSIDE_BOOKING_WINDOW` 变为 `SLOT_EXPIRED`，前端文案或监控口径未同步 | 低 | 中 | 前端已兼容两错误码；更新既有 TDD 与回归用例；监控按错误码 × 模式分桶 |
| R8 | 当天临开课排入固定位后，老师 / 家长收到临近开课通知 | 低 | 中 | 复用既有排课通知模板，不新增模板；`<3h` 确认提示操作人 |
| R9 | 改动跨 `dream-core` 公共判定，影响临时课 / 小班既有行为 | 高 | 低 | 临时课与小班分支逻辑不变，仅固定位与大盘分支调整；全量单测回归 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Testing)

| 阶段 | 任务 | 交付物 | 预计耗时 |
|---|---|---|---|
| **P1 - Core** | 固定位门禁拆分（过去日期 / 当天已过期）；大盘当天按角色与过期计算 | `dream-core` 源码改动 + 单测 | 0.5 天 |
| **P2 - Frontend** | 可排判定改服务端时间并放开当天未过期格；`<3h` 谓词与共享确认弹窗接入 5 个入口；i18n 中英文案 | `dream-frontend` 源码改动 + 单测 + `audit:ui` | 1 天 |
| **P3 - Docs & Verify** | 帮助中心与用户手册文案同步；既有 TDD 表述核对；全量测试、构建与门禁 | 自检报告 | 0.5 天 |

**测试策略**

- **单元（`dream-core`）**
  - `SchedulingEngineService.submitBatch` · `FIXED_4W`：过去日期 → `OUTSIDE_BOOKING_WINDOW`；当天已开始 / 已过期 → `SLOT_EXPIRED` 且零写入；当天尚未开始 → 放行；批量中任一格过期整批拒绝。
  - `AvailabilityBoardService`：家长当天 `openSlotCount = 0` 且 `availableByDate[today] = []`；班长 / 管理员当天仅计未过期空闲格；过去日期不变；周容量口径不变。
  - 回归：临时课（家长 `1–7` 天、员工 `0–14` 天）、小班 4 周 / 补排、`<3h` 跨班长驰援、家长 24h / 3h 门槛均不变。
- **前端单元**
  - `checkCellBookable`：固定位当天未过期可排、已过期不可排、过去日期不可排；小班双格两格均未开始才可排；设备时间偏移不影响结果。
  - `computeStep2VisibleRows` / `computeFourWeekPlans`：当天格参与折叠与模板穿透判定。
  - `<3h` 谓词边界：距开课恰好 3 小时不提示、不足 3 小时提示、已开始格不在范围。
- **E2E（可选）**：排课复选态下固定位模式当天未过期格显示「约」、已过期格显示「过」、过去日期显示「限」。
- **门禁命令**
  - `npm test --workspace=@topeetop/dream-core`
  - `npm test --workspace=@topeetop/dream-backend`
  - `npm run build --workspace=@topeetop/dream-backend`
  - `npm test --workspace=@topeetop/dream-frontend`
  - `npm run audit:ui --workspace=@topeetop/dream-frontend`
  - `npm run build --workspace=@topeetop/dream-frontend`
  - `npm run docs:check`
  - `npm run core:check`（`dream-core` 有改动；不一致时先 `npm run core:sync`）

---

## 7. 安全设计强制检查清单 (Security Checklist)

| # | 防线 | 结论 |
|---|---|---|
| 1 | IDOR：`account_id` 取自 JWT 载荷，Header `X-Profile-Id` 经归属核验 | 不变，本变更不引入新的资源读取或归属判断 |
| 2 | 高危操作二次验活 | 不适用（排课不在高危清单） |
| 3 | 并发与防重放：排课使用 `executeTx` 事务 + 行级排他锁 | 不变；当天格与未来格走同一并发独占基线 |
| 4 | 测试后门仅 `NODE_ENV === 'test'` | 不变 |
| 5 | 敏感信息响应与端侧脱敏 | 不变；确认弹窗只展示日期时段与规范英文名 / 小班简称 |
| 6 | 敏感文件鉴权访问 | 不涉及 |
| 7 | 账号反查接口管理员独占 | 不涉及 |
| 8 | DB 迁移版本与联调门禁 | 零迁移 |
| 9 | 前端弹窗报错隔离与选人契约 | 确认弹窗错误走 `modalError`，与 `draftSubmitError` / `tempSheetError` 隔离；不新增选人入口 |

**权限边界**：固定位仍仅限该老师所属负责班长或平台管理员，小班仍仅限主理人或管理员；家长端时间窗不变。放开当天格不扩大任何角色的权限面。

---

## 8. 监控与回滚 (Monitoring & Rollback)

- **监控指标**
  - `/scheduling/batches` 按模式分桶的 `SLOT_EXPIRED` / `OUTSIDE_BOOKING_WINDOW` 4xx 比例；固定位 `SLOT_EXPIRED` 突增提示前端未禁用过期格。
  - 空闲大盘 `openSlotCount` 分布与「零空闲」老师数变化。
  - 当天固定位 / 小班落盘节数（按日）。
- **告警**：`SLOT_EXPIRED` 在固定位模式突增（超过基线 3 倍）提示判定或时间源异常。
- **回滚方案**
  - 零迁移、无数据形态变更，回滚前后端镜像即可恢复旧口径。
  - 回滚前已落盘的当天固定位 / 小班课次保持有效，不做数据清理；如需撤销，走既有撤排与撤回路径。
  - 回滚后前端恢复「限」、大盘恢复当天置空；已排课次不受影响。

---

## 9. 已拍板决策 (Decisions)

| # | 决策 | 结论 | 日期 |
|---|---|---|---|
| D1 | 放开范围 | 1v1 固定位（含续费预排调课）+ 小班 4 周批量 + 小班单节补排；临时课与家长端不变 | 2026-12-24 |
| D2 | 轮次入口 | 不变：仍以本轮第 1 周为模板周，第 1 周已结束即从下一轮起排 | 2026-12-24 |
| D3 | 「未过期」口径 | 服务端当前时间 < 格子开始时间；小班双格两格均须未开始 | 2026-12-24 |
| D4 | `<3h` 温和确认范围 | 固定位 / 小班 + 临时课三个员工端入口一并补齐；仅前端提示，不加后端门禁 | 2026-12-24 |
| D5 | 大盘今天列 | 按角色区分：家长置空，班长 / 管理员计入尚未开始的空闲格 | 2026-12-24 |
| D6 | 固定位过期错误码 | `SLOT_EXPIRED`（与临时课 / 小班一致）；过去日期仍 `OUTSIDE_BOOKING_WINDOW` | 2026-12-24 |

---

## 10. TDD_STANDARDS 自检表

| 检查项 | 结论 |
|---|---|
| Docs First：先有已封板 PRD 再写 TDD | ✅ 依据 M3D 2026-12-24 变更与 `AC-3D-26` |
| 技术选型未私自替换（Fastify + Zod、PostgreSQL + `DatabaseService`、Tailwind、`components/ui/`） | ✅ 仅复用既有选型 |
| DB / 连接池：零新连接池、无跨 Schema、无迁移 | ✅ 零迁移 |
| C-S-M 分层职责明确 | ✅ 见 §4.1 |
| Mermaid 时序图 | ✅ 见 §4.9 |
| Zod 入参契约与显式 `dream.` 前缀 DDL | ✅ 无新增端点、无 DDL；既有契约不变 |
| 错误码为全英文大写 `ApiError`，`dream-core` 零中文 | ✅ 沿用 `OUTSIDE_BOOKING_WINDOW` / `SLOT_EXPIRED` |
| 安全设计 9 项强制清单 | ✅ 见 §7 |
| 风险矩阵、监控与回滚预案 | ✅ 见 §5、§8 |
| 前端 100% Tailwind、复用 `components/ui/`、弹窗报错隔离 | ✅ 见 §4.6、§7 |
| 文档与代码同步（PRD / TDD / 帮助中心 / 用户手册） | ⏳ 实施阶段 P3 完成 |
