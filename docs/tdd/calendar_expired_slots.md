# 技术设计文档 (TDD) — 课表已过期时段「过」态与开课后操作强提醒

> **文档状态**: 草稿 (Draft)
> **创建日期**: 2026-12-19
> **覆盖范围**:
> - [M3A 课表网格](../prd/m3a_calendar_grid.md) §4.1、§4.8.1～§4.8.3、§4.11、`AC-3A-30`、`AC-3A-31`
> - [M3B 考勤与代课](../prd/m3b_attendance_substitution.md) §4.12、`AC-3B-23`
> - [M3D 排课](../prd/m3d_course_scheduling.md) §3.2
> - [DESIGN.md](../../DESIGN.md) §3.2、[GLOSSARY.md](../GLOSSARY.md) §4
> **关联基线规范**:
> - [工程与编码规范 (CODING_STANDARDS.md)](../CODING_STANDARDS.md)
> - [核心业务规则与财务分账规约 (BUSINESS_RULES.md)](../BUSINESS_RULES.md)
> - [TDD 编写与技术选型规范 (TDD_STANDARDS.md)](../TDD_STANDARDS.md)
> - [UI 视觉与设计系统 (DESIGN.md)](../../DESIGN.md)
> - [全局统一术语表 (GLOSSARY.md)](../GLOSSARY.md)
> - 前序依赖 TDD：[M3A / M3D 日历与排课](./m3a_m3d_calendar_and_scheduling.md)、[M3B 考勤与代课](./m3b_attendance_and_substitution.md)、[课表载荷压缩](./m3a_calendar_payload_compaction.md)
> **对应待办**: `docs/TODO.md` → `M3A-T2`

> 本改动横跨 M3A / M3B / M3D 三个模块，按业务名归口 `calendar_expired_slots`。本文只做技术设计，不改业务代码；预期不新增数据库迁移（见 §4.7）。实施由 `subagent-driven-development` 按文推进。

---

## 1. 上下文与业务背景 (Context)

Dream 的课表网格（老师周课表、学员周课表、单师可约课表、小班周课表、今日调度）目前把所有「无课次的格子」一律按可约 / 休息 / 请假渲染，不区分该时段是否已经过去。结果是昨天及更早的格子、今天已经开始的时段仍然显示「可约」，并且在部分入口仍可点开执行约课、请假、加开、锁格、销假。

**服务端现状（已核对的代码事实）**：

| 写路径 | 现状 |
|---|---|
| 排课 · 临时 1v1（`/scheduling/batches`） | 家长提前 1～7 天、班长 / 管理员 0～7 天；今天首格 `开始时间 ≤ 当前时间` 时拒绝，错误码 `OUTSIDE_BOOKING_WINDOW` |
| 排课 · 固定 4 周 | 拒绝今天及过去日期 |
| 排课 · 小班 4 周 / 小班补课 | 仅拒绝过去日期，**今天已开始的时段未拦截** |
| 快速预约并下单（`/scheduling/quick-book-and-order`） | 0～7 天；今天首格已开始时拒绝，错误码同上 |
| 可用性覆盖（`/calendar/overrides`） | 仅拒绝过去日期，**今天已开始的时段未拦截** |
| 考勤与代课（请假 / 挪位 / 换学员 / 代课 / 暂停待排 / 撤排） | 开课后不设拦截，符合 `BUSINESS_RULES.md` §4.1「任何时候班长与管理员均可协助执行」 |

**PRD 已定案**：

- **已过期时段**：以北京时间为准，`当前时间 ≥ 格子开始时间` 即为已过期；仅作用于无课次的格子，渲染为灰色「过」，全端只读，不可约课、请假、加开或锁定。
- **开课后操作强提醒**：班长 / 主理人 / 管理员在已过开课时间且未结课的课次上执行请假、挪位、代课、换学员、暂停待排、撤排时，提交前弹阻断式强提醒并留痕；**权限不变**，不与「班长不锁」「`<3h` 跨班长驰援」冲突。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 要解决的问题

- **P1 过期格误导且可写**：昨天的格子显示「可约」并可进入约课 / 请假 / 加开 / 锁格 / 销假入口，用户以为可以补约或补请假，实际是无效操作或产生脏数据。
- **P2 过期判定分散**：排课引擎、覆盖服务各自用不同条件判断「过去」，没有单一事实源；新增入口容易漏判。
- **P3 判定依赖设备时钟与缓存**：前端如果自行用设备时间判断，会因时钟偏移、时区设置、PWA 缓存的陈旧网格而误判。
- **P4 开课后操作无感知**：班长在课次已开课时执行请假 / 挪位 / 代课，界面没有任何提示，操作者不知道这属于课后补操作。
- **P5 留痕缺失**：开课后操作与开课前操作在经办记录与状态日志中无法区分，管理员无法审计。

### 不解决的后果

- 课表可信度下降：用户无法从颜色判断一个格子还能不能约。
- 脏数据风险：过期格上的覆盖 / 锁格 / 销假写入没有业务意义，却会进入后续排课与结算判断。
- 课后补操作无法审计，与「任何时候可协助」的权限承诺之间缺少可见性。

---

## 3. 设计范围 (Scope)

### ✅ 范围内 (In Scope)

1. **过期判定单一事实源**：`dream-core` 内提供唯一判定函数，所有服务端门禁与课表组装共用。
2. **课表 DTO 扩展**：四个课表只读接口为无课次且已过期的格子输出新色值 `GRAY_EXPIRED`，并统一返回服务端时间。
3. **服务端写门禁**：可用性覆盖 6 个动作、排课 4 种模式与快速预约，对已过期时段统一拒绝并返回专用错误码。
4. **开课后操作强提醒**：9 个写端点增加知情确认契约与留痕标记（见 §4.4）。
5. **前端**：「过」态渲染、只读抽屉、入口禁用、按服务端时间本地重算、强提醒弹窗、中英文文案。
6. **测试与文档同步**：单测 / 集成 / E2E、`docs/CONTEXT_MAP.md` 与 `docs/TODO.md` 同步。

### ❌ 范围外 (Out of Scope)

- **不改任何权限矩阵**：「班长不锁」「任何时候班长与管理员均可协助」「`<3h` 跨班长驰援」「家长 24h / 3h 门槛」全部保持原样。
- **不新增开课后的禁止规则**：已结课课次仍按既有第 2 层置灰与既有拒绝逻辑处理。
- **不纳入强提醒**：老师端开课后自请假、家长端退回待排期、考勤 / 旷课标记、误标恢复、异常未上课回退补生。
- **不做课次补录**。
- **不改排课时间窗**（当天 / 7 天 / 4 周）；老师课表代约抽屉与 M3D 时间窗是否对齐由 `M3A-T3` 单独处理。
- **不改续费预占（HOLD）格的语义**：HOLD 格有占位记录，不属于「无课次」。
- **不加数据库迁移、索引、定时任务、新路由**。

### 🔮 后续考虑

- 开课后操作的管理员审计视图（按经办人 / 动作类型聚合）。
- 过期格上的历史操作回溯（只读查看该格当天的覆盖与课次变更）。

---

## 4. 系统架构与核心技术设计 (Technical Solution)

### 4.1 分层职责与改动点总览

| 层 | 组件 | 改动 | 说明 |
|---|---|---|---|
| `dream-core` | 时段时钟（排课模块既有时间换算工具） | 新增过期判定纯函数 | 唯一事实源：`serverNow ≥ slotStartAt` |
| `dream-core` | 课表网格服务 / 今日调度组装 | 色值映射 + 服务端时间 | 无课次且过期 → `GRAY_EXPIRED` |
| `dream-core` | 可用性覆盖服务 | 新增过期门禁 | 今天已开始的时段由放行改为拒绝 |
| `dream-core` | 排课引擎 | 小班模式新增逐格过期门禁；临时 1v1 与快速预约的错误码统一 | 判定逻辑不变，仅补齐与对齐 |
| `dream-core` | 考勤 / 请假挪位 / 代课服务 | 强提醒前置校验 + 留痕标记 | 9 个动作，权限不变 |
| `dream-backend` | 课表、覆盖、排课、考勤、代课路由 | Zod 增加可选 `confirmPostStart`；错误码映射 | 无新路由 |
| `dream-frontend` | 课表 store、单元格、抽屉、弹窗、i18n | 渲染、禁用、重算、确认 | 复用 `components/ui/` |
| `dream-worker` | — | 无改动 | 不涉及批处理 |
| `db-schema` | — | 无迁移 | 标记写入既有 JSONB 字段 |

```mermaid
flowchart LR
    subgraph FE["dream-frontend"]
        Grid["课表网格"] --> Cell["单元格渲染<br/>「过」/ 只读抽屉"]
        Grid --> Tick["本地过期重算<br/>服务端时间偏移"]
        Modal["开课后强提醒弹窗"]
    end

    subgraph BE["dream-backend"]
        R1["课表只读路由"]
        R2["覆盖 / 排课 / 考勤 / 代课路由"]
    end

    subgraph CORE["dream-core"]
        Clock["时段时钟<br/>isSlotExpired"]
        GridSvc["课表网格服务<br/>GRAY_EXPIRED"]
        Guard["过期写门禁<br/>SLOT_EXPIRED"]
        Confirm["开课后确认门禁<br/>POST_START_CONFIRM_REQUIRED<br/>+ 留痕标记"]
    end

    DB[("dream.*")]

    Grid -->|GET| R1 --> GridSvc --> Clock
    GridSvc --> DB
    Cell -->|写操作| R2 --> Guard --> Clock
    R2 --> Confirm --> DB
    Modal -->|confirmPostStart| R2
```

### 4.2 已过期时段判定（单一事实源）

#### 4.2.1 定义与边界

- **判定式**：`expired ⇔ serverNow ≥ slotStartAt`。`slotStartAt` 由既有时段时钟按 `lessonDate + slotStartAt`（UTC+8）换算，不重复实现时间换算。
- **边界**：等于开始时间即过期（`14:00:00.000` 的 `14:00` 格已过期）。
- **适用对象**：**无课次**的格子。有课次（含已排、待代、已结课）与续费预占（HOLD）格不适用。
- **权威方**：服务端。所有写门禁以服务端时间判定；前端只用服务端时间做展示重算，不作权威判定（符合 `TDD_STANDARDS.md` §2.1a「禁客户端时钟」）。

#### 4.2.2 服务端时间下发

| 接口 | 现状 | 目标 |
|---|---|---|
| `GET /calendar/teacher-week` | `serverNowMs?` 可选 | 必返 |
| `GET /calendar/student-week` | `serverNowMs?` 可选 | 必返 |
| `GET /calendar/group-class-week` | `serverNowMs?` 可选 | 必返 |
| `GET /calendar/today-dispatch` | 返回 `serverNowUtc8`、`serverNowHm` | 增返 `serverNowMs`，字段名与周课表统一 |

前端在每次课表数据到达时记录 `offsetMs = serverNowMs − 设备时间`，之后的过期展示一律用 `设备时间 + offsetMs` 计算，不直接信任设备时钟。

#### 4.2.3 DTO 扩展与色值映射

周课表色值枚举 `CalendarCellColor` 与今日调度色值枚举 `TodayDispatchCellColor` 各新增 `GRAY_EXPIRED`，其余字段不变。

| 原色值 | 过期且无课次 | 说明 |
|---|---|---|
| `GREEN_OPEN`（可约） | → `GRAY_EXPIRED` | 昨天及更早、今天已开始的空闲格 |
| `GRAY_OFF`（休息 / 不可约） | → `GRAY_EXPIRED` | 休息格在过期后统一显示「过」 |
| `RED_LEAVE`（请假空闲格） | → `GRAY_EXPIRED` | 见待确认问题 Q1，建议统一 |
| `GRAY_LOCKED`（今日调度锁休） | → `GRAY_EXPIRED` | 同上 |
| `RENEWAL_HOLD` | 不变 | 有占位记录，非「无课次」 |
| 有课次的各色值 | 不变 | 课次格不受影响 |

- 单元格仍保留 `lessonDate`、`slotStartAt` 等原有字段，只读抽屉据此展示说明；家长单师视图的脱敏规则不变。
- **载荷压缩器必须透传**新色值与 `serverNowMs`，并补契约测试（见 §6.2）。
- **向前兼容**：前端遇到未知色值按「不可约」兜底，不崩溃；旧版前端收到 `GRAY_EXPIRED` 同样按不可约处理。

### 4.3 服务端写门禁

#### 4.3.1 门禁清单

| 写路径 | 现状 | 本次改动 | 错误码 |
|---|---|---|---|
| `/calendar/overrides` · `OPEN`（加开） | 仅拒绝过去日期 | 增加 `slotStartAt ≤ serverNow` 拒绝 | `SLOT_EXPIRED` |
| `/calendar/overrides` · `RESTORE_OFF`（恢复为休息） | 同上 | 同上 | `SLOT_EXPIRED` |
| `/calendar/overrides` · `LOCK` / `UNLOCK`（锁格 / 解锁） | 同上 | 同上 | `SLOT_EXPIRED` |
| `/calendar/overrides` · `LEAVE` / `CANCEL_LEAVE`（请假 / 销假） | 同上 | 同上 | `SLOT_EXPIRED` |
| `/scheduling/batches` · 临时 1v1 | 今天首格已开始已拒绝 | 判定不变，错误码改为 `SLOT_EXPIRED` | `SLOT_EXPIRED` |
| `/scheduling/batches` · 小班 4 周 / 小班补课 | 仅拒绝过去日期 | 增加逐格 `slotStartAt ≤ serverNow` 拒绝 | `SLOT_EXPIRED` |
| `/scheduling/batches` · 固定 4 周 | 拒绝今天及过去 | 不变（已覆盖） | `OUTSIDE_BOOKING_WINDOW` |
| `/scheduling/quick-book-and-order` | 今天首格已开始已拒绝 | 判定不变，错误码改为 `SLOT_EXPIRED` | `SLOT_EXPIRED` |

- 错误响应 `details` 带上第一个过期格的 `{ lessonDate, slotStartAt }`，便于前端定位。
- 批量请求中任一格过期即**整批拒绝**，不部分写入。
- 老师端对过期空闲格 / 休息格的请假经同一条覆盖写入路径，被同一门禁拒绝；含已排课次的混合请求由前端禁用过期格 + 服务端整批拒绝共同保证。

#### 4.3.2 校验顺序

`鉴权 → 资源归属（IDOR）→ 时间窗 → 过期门禁 → 业务校验 → 事务`

过期门禁在任何写入之前执行；时间窗违规仍返回 `OUTSIDE_BOOKING_WINDOW`（家长约当天、超出 7 天、固定位选今天），过期返回 `SLOT_EXPIRED`。

### 4.4 开课后操作强提醒

#### 4.4.1 判定

- `postStart ⇔ serverNow ≥ lessonStartAt ∧ 课次未结课`。
- 已结课课次不进入强提醒，按既有规则处理。
- 课次缺少开始时间（异常数据）不触发强提醒，按既有逻辑执行。

#### 4.4.2 适用端点

| # | 端点 | 动作 | 触发角色 | 归属服务 |
|---|---|---|---|---|
| 1 | `/attendance/1v1-leave` | 代学员请假 | 班长 / 主理人 / 管理员 | 请假挪位 |
| 2 | `/attendance/same-teacher-move` | 同师挪位 | 班长 / 主理人 / 管理员 | 请假挪位 |
| 3 | `/attendance/change-student` | 更换实际上课学员 | 班长 / 主理人 / 管理员 | 请假挪位 |
| 4 | `/attendance/teacher-leave` | 代老师请假 | 班长 / 主理人 / 管理员（老师本人不适用） | 请假挪位 |
| 5 | `/substitution/one-step` | 一步代课（指派 / 仅请假） | 班长 / 主理人 / 管理员 | 代课 |
| 6 | `/substitution/tickets/:id/assign` | 指派代课 | 班长 / 主理人 / 管理员 | 代课 |
| 7 | `/substitution/tickets/:id/revoke` | 撤销代课 | 班长 / 主理人 / 管理员 | 代课 |
| 8 | `/substitution/group-pause` | 小班暂停待排 | 班长 / 主理人 / 管理员 | 代课 |
| 9 | `/scheduling/timeslots/:id/unschedule` | 撤排退回课次 | 班长 / 主理人 / 管理员 | 排课引擎 |

#### 4.4.3 知情确认契约

- 上述端点的请求体新增**可选布尔** `confirmPostStart`（默认 `false`）。
- `postStart ∧ ¬confirmPostStart` → 拒绝并返回 `409 POST_START_CONFIRM_REQUIRED`，`details: { minutesSinceStart, timeslotIds }`；多课次时 `minutesSinceStart` 取最大值。
- 带 flag：正常执行。flag 只表示「已知情」，**不绕过**任何权限、状态或时间窗校验。
- 不提供「不再提示」：重复提交仍需带 flag。

#### 4.4.4 留痕

- `operation_records.context_json` 追加 `{ "postStart": true, "minutesSinceStart": n }`。
- 课次状态流转的 `entity_state_logs.context_json` 写入同样标记。
- 动作类型枚举不变，不新增列、不新增索引。
- 现有经办记录写入点（排课引擎、覆盖服务、考勤服务、请假挪位服务、代课服务）在强提醒路径上逐个补标记；家长自助与老师自助路径不写。
- 【经办记录】与状态日志展示「开课后操作」标记（读 `context_json`）。

#### 4.4.5 校验顺序

`鉴权 → 资源归属 → 业务前置（含 <3h 跨班长驰援、家长时限）→ 强提醒确认 → 事务`

保证「无权限」与「未确认」不会互相掩盖。

#### 4.4.6 时序

```mermaid
sequenceDiagram
    autonumber
    actor M as 班长 / 管理员
    participant FE as dream-frontend
    participant BE as dream-backend
    participant C as dream-core 服务
    participant DB as dream.*

    M->>FE: 对已开课课次点「代学员请假」
    FE->>FE: 按服务端时间判断已开课 → 弹强提醒<br/>「该课次已开课 X 分钟」
    M->>FE: 确认
    FE->>BE: 提交（confirmPostStart = true）
    BE->>C: 校验 + 执行
    C->>DB: 同一事务：课次变更 + 状态日志 + 经办记录<br/>（context_json.postStart = true）
    C-->>BE: 成功
    BE-->>FE: 成功
    FE-->>M: 刷新课表，经办记录显示「开课后操作」

    Note over FE,BE: 页面数据陈旧、未弹窗直接提交时
    FE->>BE: 提交（无 confirmPostStart）
    BE->>C: 校验
    C-->>BE: 409 POST_START_CONFIRM_REQUIRED + minutesSinceStart
    BE-->>FE: 409
    FE-->>M: 弹强提醒，确认后带 flag 重提
```

### 4.5 API 契约、Zod 与 ErrorCode

#### 4.5.1 请求契约

| 端点 | 新增字段 | 类型 | 必填 |
|---|---|---|---|
| §4.4.2 的 9 个端点 | `confirmPostStart` | `boolean` | 否（默认 `false`） |

```ts
// 追加到 9 个写端点请求体 Schema 的共享字段（契约示意）
const PostStartConfirmFields = {
  confirmPostStart: z.boolean().optional(),
};
```

#### 4.5.2 错误码

| 错误码 | HTTP | 含义 | `details` | 前端文案（zh） |
|---|---|---|---|---|
| `SLOT_EXPIRED` | 400 | 目标时段已过期，不可约课 / 请假 / 加开 / 锁格 / 销假 | `{ lessonDate, slotStartAt }` | 该时段已过，不可约课、请假或加开 |
| `POST_START_CONFIRM_REQUIRED` | 409 | 课次已开课，需确认知情后再操作 | `{ minutesSinceStart, timeslotIds }` | 该课次已开课，请确认后再操作 |
| `OUTSIDE_BOOKING_WINDOW` | 400 | 时间窗违规（家长约当天、超出 7 天、固定位选今天） | 既有 | 既有 |

#### 4.5.3 响应契约

课表 DTO 只有两处变化：色值枚举新增 `GRAY_EXPIRED`；`serverNowMs` 由可选改为必返。

```json
{
  "lessonDate": "2026-12-18",
  "slotStartAt": "14:00",
  "color": "GRAY_EXPIRED",
  "serverNowMs": 1795048800000
}
```

#### 4.5.4 兼容性

- 新增可选请求字段、新增枚举值、新增错误码：向后兼容。
- 唯一破坏点：临时 1v1 与快速预约的「今天首格已开始」由 `OUTSIDE_BOOKING_WINDOW` 改为 `SLOT_EXPIRED`（见待确认问题 Q2）。前端对两个错误码都映射为「该时段已过」文案后再切换。

### 4.6 前端设计

#### 4.6.1 渲染

- `GRAY_EXPIRED` 单元格：灰色，与「休」同色同层级，格内单字「过」，无 hover / active 态。
- 今日调度中现有的「已过去时段轻度置灰」统一为 `GRAY_EXPIRED`，不保留两套样式。
- 色值 → 样式映射集中在既有色值工具中，新增一项。

#### 4.6.2 只读抽屉

点击「过」格弹出只读抽屉：标题「已过期时段」，正文「该时段已过，不可约课、请假或加开」，不含任何操作按钮。桌面端 hover 只读，移动端点击弹出。

#### 4.6.3 入口禁用清单

| 入口 | 位置 | 行为 |
|---|---|---|
| 约课（代约抽屉 / 学员课表点格） | 老师课表、学员课表、单师可约课表 | 过期格不可选，抽屉不出现 |
| 请假 / 设为不可约 / 恢复为休息 / 加开 | 老师端复选卡片、空闲格、休息格 | 过期格不可勾选 |
| 锁格 / 销假 | 今日调度 | 过期格不可点 |
| 排课复选选格（两种模式） | M3D 排课 | 显示「过」，不可复选、不可作为连约或小班双格磁吸的起始格；「仅看可约」折叠按不可约处理 |
| 同师挪位目标格 | M3B 挪位选格 | 仅绿色可约格可选（既有规则，过期格自然排除） |
| 撤排（第 3 层） | 老师课表 | 过期无课次格无撤排入口 |

#### 4.6.4 本地重算与缓存

- 课表 store 保存服务端时间偏移；渲染时按 `lessonDate + slotStartAt` 与服务端时间比较得出展示态，不直接信任设备时钟。
- 低频刷新：整分钟对齐的轻量定时器 + 页面重新可见时重算，保证页面长时间打开后跨过整点 / 半点时格子自动翻转为「过」。
- 离线 / 缓存网格：用缓存数据 + 偏移照常重算；写操作仍走网络，端侧写缓存策略不变。

#### 4.6.5 强提醒弹窗

- 共享 `PostStartConfirmModal`（基于 `DreamModal`），阻断式：标题「该课次已开课 X 分钟」，正文写明本次动作与后果（将记为「开课后操作」并留痕），按钮「取消」「已知情，继续」。
- 无「不再提示」勾选。
- 两条触发路径：提交前按服务端时间预判；或收到 `POST_START_CONFIRM_REQUIRED` 后补弹并带 flag 重提。
- 弹窗内错误用 `modalError` 隔离；确认后提交失败时错误留在弹窗内。

#### 4.6.6 文案（i18n）

| Key | 中文 | 英文 |
|---|---|---|
| `calendar.cell.expired` | 过 | Past |
| `calendar.expired.title` | 已过期时段 | This slot has passed |
| `calendar.expired.body` | 该时段已过，不可约课、请假或加开 | This slot has passed. Booking, leave and extra slots are unavailable. |
| `calendar.postStart.title` | 该课次已开课 {minutes} 分钟 | This lesson started {minutes} minutes ago |
| `calendar.postStart.body` | 本次操作将记为「开课后操作」并留痕，权限与规则不变。 | This action will be recorded as a post-start action. Permissions and rules are unchanged. |
| `calendar.postStart.confirm` | 已知情，继续 | I understand, continue |
| `calendar.postStart.marker` | 开课后操作 | Post-start action |
| `errors.SLOT_EXPIRED` | 该时段已过，不可约课、请假或加开 | This slot has passed and can no longer be changed. |
| `errors.POST_START_CONFIRM_REQUIRED` | 该课次已开课，请确认后再操作 | This lesson has already started. Please confirm before proceeding. |

#### 4.6.7 组件与样式约束

复用 `components/ui/` 的 `DreamModal` / `DreamBottomSheet`；100% Tailwind，不手写 CSS。改 `views/**/*.vue` 前按门禁读 `DESIGN.md` §7 / §8、`docs/GLOSSARY.md` 与对应原型；收尾执行 `npm run audit:ui --workspace=@topeetop/dream-frontend`。

### 4.7 数据库与迁移

- **无新表、无新列、无新索引、无迁移脚本。**
- 留痕标记写入 `operation_records.context_json` 与 `entity_state_logs.context_json`（均为可空 JSONB）。
- 实施前校验两列存在且类型为 JSONB；若任一不满足则升级为新增迁移（预期不会发生）。

### 4.8 定时任务

无。不新增 cron 任务，不改 `cron-jobs.json`，不涉及 `dream-worker`。

## 5. 风险矩阵 (Risks)

| # | 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|---|
| R1 | 只改前端不改后端，API 直调可绕过 | 过期格仍可写入脏数据 | 中 | 后端门禁 + 专用错误码 + API 集成测试 |
| R2 | 设备时钟 / 时区偏差导致误判 | 过期格显示可约，或未过期格显示「过」 | 中 | 前端只用服务端时间偏移；后端权威判定 |
| R3 | 缓存 / 离线网格陈旧 | 展示与实际不一致 | 中 | 本地重算；写操作走网络；后端兜底 |
| R4 | 错误码替换影响现有文案与测试 | 约课失败提示异常 | 低 | 前端同时兼容两个错误码；同步更新测试 |
| R5 | 载荷压缩器漏传新色值或服务端时间 | 线上仍显示「可约」 | 中 | 压缩前后契约测试 |
| R6 | 调用方跳过强提醒直接带 flag 提交 | 开课后操作仍留痕，但缺少人工确认 | 低 | 后端强制 flag + 留痕；监控 409 比例 |
| R7 | 强提醒与 `<3h` 跨班长驰援叠加造成困惑 | 班长误以为驰援被禁 | 中 | 固定校验顺序；文案写明「权限与规则不变」 |
| R8 | 今日调度两套置灰样式并存 | 视觉不一致 | 低 | 统一为 `GRAY_EXPIRED` |
| R9 | 批量请求整批拒绝，用户不知哪一格过期 | 重复尝试 | 中 | `details` 指明过期格；前端已禁用 |
| R10 | 误把 HOLD / 有课次格判为过期 | 课次或预占被隐藏 | 低 | 映射表 + 每种色值单测 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Testing)

### 6.1 分阶段实施

| 阶段 | 内容 | 产出 | 预估 |
|---|---|---|---|
| P1 | `dream-core`：过期判定纯函数、色值映射、服务端时间必返、压缩器透传 | 单测通过 | 1 人日 |
| P2 | `dream-core` + `dream-backend`：写门禁与错误码（含两处错误码替换） | 集成测试通过 | 1 人日 |
| P3 | `dream-core` + `dream-backend`：9 个端点知情确认与留痕标记 | 集成测试通过 | 1.5 人日 |
| P4 | `dream-frontend`：渲染、只读抽屉、入口禁用、本地重算、强提醒弹窗、i18n | `audit:ui` 通过 | 2 人日 |
| P5 | E2E、文档同步（`CONTEXT_MAP.md`、`TODO.md`）、回归 | 全部门禁通过 | 1 人日 |

合计约 6.5 人日。P1～P3 可先行合并，P4 依赖 P1 的 DTO 契约。实施按 `subagent-driven-development` 执行：每阶段 1 实施 + 1 复核。

### 6.2 测试策略

| 层级 | 覆盖 |
|---|---|
| 单元 | 过期边界（开始时间前一毫秒 / 等于 / 之后；跨日、跨月）；色值映射全枚举；强提醒判定（未开课 / 已开课 / 已结课 / 无开始时间）；多课次取最大分钟数 |
| 集成 | 每个写端点过期拒绝且零写入；两段式确认流程；留痕标记落库；错误码与 `details` 断言；压缩器透传 |
| 回归 | 既有时间窗用例不变：家长约当天、超出 7 天、固定位选今天、班长不锁、`<3h` 跨班长驰援、家长 24h / 3h 门槛 |
| 前端 | 组件单测（「过」态渲染、入口禁用、弹窗文案、跨整点自动翻转、错误码兜底） |
| E2E | ① 昨天与今天已开始的格子显示「过」且不可点；② 过期格写操作被拒并提示；③ 开课后操作弹强提醒并留痕；④ 页面跨过整点后格子自动翻转 |

### 6.3 验收对齐

| PRD 验收标准 | 验证层级 |
|---|---|
| M3A `AC-3A-30`（过期格「过」态与全端只读门禁） | 单元 + 集成 + E2E ①② |
| M3A `AC-3A-31`（开课后强提醒、权限不变与留痕） | 集成 + E2E ③ |
| M3B `AC-3B-23`（开课后操作强提醒） | 集成 + E2E ③ |
| M3D §3.2（排课复选态过期格不可选） | 前端组件 + E2E ① |

---

## 7. 生产就绪性 (Production Readiness)

### 7.1 安全检查清单（`TDD_STANDARDS.md` §3）

| # | 防线 | 本方案说明 |
|---|---|---|
| 1 | IDOR 物理隔离 | 不改归属校验；`account_id` 仍取自 JWT 验签载荷；新增字段不含身份信息 |
| 2 | 高危操作二次验活 | 不新增端点，沿用既有策略 |
| 3 | 并发与防重放 | 门禁在事务前执行；既有事务 + 行锁不变；`confirmPostStart` 不是重放令牌，不替代幂等 |
| 4 | 测试后门严控 | 不新增 |
| 5 | 敏感信息双端脱敏 | 新色值与 `minutesSinceStart` 不含 PII；课表脱敏裁剪规则不变 |
| 6 | 敏感文件鉴权 | 不涉及 |
| 7 | 账号反查管理员独占 | 不涉及 |
| 8 | DB 迁移版本与联调门禁 | 无迁移；实施前校验两列 JSONB 存在 |
| 9 | 弹窗报错隔离与选人契约 | 强提醒弹窗错误走 `modalError`；不新增选人控件 |

### 7.2 监控与可观测性

- **服务端计数**：`SLOT_EXPIRED` 与 `POST_START_CONFIRM_REQUIRED` 按端点计数；强提醒确认后的执行数按动作类型 × `postStart` 标记计数。
- **告警**：`POST_START_CONFIRM_REQUIRED` 突增（超过基线 3 倍）提示前端时间或判定异常；`SLOT_EXPIRED` 在排课批量接口突增提示前端未禁用入口。
- **业务审计**：开课后操作占当日操作的比例，供管理员抽查。

### 7.3 回滚

- 无迁移、无新表、无定时任务 → 回滚即回退应用版本，前端可独立回退。
- 唯一破坏点是两处错误码替换：回滚时前端需同时回退，或在回滚前先发布兼容两个错误码的前端版本（见 §4.5.4）。
- 可选灰度开关：用 `system_configs` 控制服务端门禁与前端渲染（需先在候选参数表登记），默认开启。

---

## 8. 自检表 (Self-Check)

- [x] **技术选型未替换**（`TDD_STANDARDS.md` §2）：无新增依赖、无新框架、无定时任务。
- [x] **C-S-M 分层职责**：见 §4.1。
- [x] **架构图与时序图**：见 §4.1、§4.4.6。
- [x] **API 契约与 Zod**：见 §4.5.1、§4.5.3。
- [x] **错误码**：见 §4.5.2。
- [x] **DDL / 迁移**：无，见 §4.7。
- [x] **定时任务**：无，见 §4.8。
- [x] **安全 9 项**：见 §7.1。
- [x] **风险、监控、回滚**：见 §5、§7.2、§7.3。
- [x] **术语一致**：「已过期时段」「开课后操作」与 `GLOSSARY.md` §4 一致。
- [x] **权限不变**：与 `BUSINESS_RULES.md` §4.1「任何时候班长与管理员均可协助执行」不冲突。
- [x] **实施后验证**：`dream-core` `58/58` 单测与构建通过、`dream-backend` 构建与 `postStartConfirm.routes.test.ts` 通过、`dream-frontend` `audit:ui`（7/7）与 `APP_ENV=test` 构建通过、`npm run docs:check` 通过（另有仓库既有的后端 Jest `--experimental-vm-modules` 与前端 4 个硬编码日期用例未改动）。

---

## 9. 待确认问题与假设 (Open Questions & Assumptions)

### 待产品确认（不阻塞 P1～P2）

| # | 问题 | 建议 |
|---|---|---|
| Q1 | 已过期的请假空闲格、锁格是否也渲染为「过」 | 建议统一为「过」；原「请假 / 锁」信息在只读抽屉中保留 |
| Q2 | 临时 1v1 与快速预约的「今天首格已开始」是否由 `OUTSIDE_BOOKING_WINDOW` 改为 `SLOT_EXPIRED` | 建议改，便于前端给出准确文案；前端先兼容两个错误码 |
| Q3 | 强提醒的确认方式是否采用请求体布尔 `confirmPostStart` | 建议采用；不引入额外令牌或弹窗版本号 |
| Q4 | 家长端「退回待排期」开课后是否也提醒 | 建议本期不动（PRD 未列入） |
| Q5 | 老师端开课后自请假是否提醒 | 建议不动（PRD 明确不适用） |
| Q6 | 过期 HOLD 格是否显示「过」 | 建议保持 HOLD 语义不变 |
| Q7 | 英文界面格内缩写 | 建议 `Past`；如需更短可用 `–` 并在抽屉给完整说明 |
| Q8 | 是否需要 `system_configs` 灰度开关 | 建议不做，直接随版本发布；出现误判时回滚 |

### 假设

- 各服务已注入可替换的「当前时间」来源，单测可固定时间；本方案不引入新的时钟抽象。
- 课次「未结课」以现有状态枚举判定，不新增状态。
- 课表网格在单页内的格子数量在千级以内，前端每分钟重算不构成性能问题。
- `operation_records` 与 `entity_state_logs` 的 `context_json` 为可空 JSONB（实施前校验）。

