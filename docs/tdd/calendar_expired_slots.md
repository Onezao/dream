# 技术设计文档 (TDD) — 课表已过期时段「过」态与开课后操作强提醒

> **文档状态**: 红队收口定稿待实施 (Red-Team Finalized — 2026-12-24 收紧「过 / Past」渲染边界)
> **创建日期**: 2026-12-19（2026-12-24 修订并完成红队收口 `D1–D3`：确立全端仅 `GREEN_OPEN` 过期转 `GRAY_EXPIRED` 唯一极简规则，实现「视觉色值映射」与「过期只读门禁」双层解耦，补齐 4 处前端旁路与轻度只读视觉衰减）
> **覆盖范围**:
> - [M3A 课表网格](../prd/m3a_calendar_grid.md) §4.1、§4.8.1～§4.8.3、§4.11、`AC-3A-12`、`AC-3A-13`、`AC-3A-30`、`AC-3A-31`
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

**PRD 已定案（含 2026-12-24 精准边界修订）**：

- **已过期时段判定**：以北京时间为准，`当前时间 ≥ 格子开始时间` 即为已过期，全端无课次过期时段一律只读且服务端拒绝写入（不可约课、请假、加开、锁格、解锁、恢复休息或销假）。
- **视觉渲染与只读解耦（2026-12-24 红队收口）**：首版将全部无课次过期格（含 `GRAY_OFF`、`RED_LEAVE`、`GRAY_LOCKED`）一律覆盖为 `GRAY_EXPIRED`（「过 / Past」），导致两个体验与运维问题——① 老师/班长/管理员回看历史周课表或今日调度「昨天」时丢失老师请假与锁格记录；② 老师非开放时段、家长单师脱敏时段及学员课表（`06:00–24:00` 展开后）满屏刷「过 / Past」造成严重视觉噪音。红队收口后确立全端**唯一极简规则**：**仅原本 `GREEN_OPEN`（空闲可约）格过期后转为 `GRAY_EXPIRED`（「过 / Past」）**；全部已排/已结课课次、老师/管理端请假空闲格、休息/学员无课空白/家长单师脱敏格、今日调度锁格、`HOLD` / `G-HOLD` 与「不可约(小班占)」半格均**保留原色值**，其中无课次过期格叠加轻度视觉弱化并统一进入只读态。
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
2. **课表 DTO 精准色值映射（2026-12-24 红队收口）**：四个课表只读接口统一必返 `serverNowMs`，全端统一仅将原本 `GREEN_OPEN` 格在过期后转为 `GRAY_EXPIRED`（零角色特判）；`GRAY_OFF`（含家长单师脱敏格）/ `RED_LEAVE` / `GRAY_LOCKED` / `RENEWAL_HOLD` / `GRAY_GROUP_OCCUPIED` 及全部已排/已结课课次均保留原色值。
3. **服务端写门禁（零放宽）**：可用性覆盖 6 个动作、排课 4 种模式与快速预约，对所有已过期无课次时段（无论前端视觉保留「休 / 请假 / 锁」还是显示「过 / Past」）统一拒绝并返回 `SLOT_EXPIRED`。
4. **开课后操作强提醒**：9 个写端点增加知情确认契约与留痕标记（见 §4.4，2026-12-24 修订不改动）。
5. **前端双层解耦（展示态 vs 只读门禁）**：「过 / Past」精准渲染、按类型区分的过期只读抽屉（过期空闲/休格、过期请假格、过期锁格）、统一基于时间判定的入口禁用、按服务端时间本地重算、强提醒弹窗、中英文文案。
6. **测试与文档同步**：单测 / 集成 / E2E、`docs/CONTEXT_MAP.md` 与 `docs/TODO.md` 同步。

### ❌ 范围外 (Out of Scope)

- **不改任何权限矩阵**：「班长不锁」「任何时候班长与管理员均可协助」「`<3h` 跨班长驰援」「家长 24h / 3h 门槛」全部保持原样。
- **不新增开课后的禁止规则**：已结课课次仍按既有第 2 层置灰与既有拒绝逻辑处理。
- **不纳入强提醒**：老师端开课后自请假、家长端退回待排期、考勤 / 旷课标记、误标恢复、异常未上课回退补生。
- **不做课次补录**。
- **不改排课时间窗**（当天 / 7 天 / 4 周）；老师课表代约抽屉与 M3D 时间窗是否对齐由 `M3A-T3` 单独处理。
- **不改续费预占（HOLD）格的语义**：HOLD 格有占位记录，不属于「无课次」。
- **不新增老师周课表独立「锁」色值**：老师周课表中班长锁格（`LOCKED_UNAVAILABLE`）沿用既有 `GRAY_OFF` 映射，仅今日调度独立呈现 `GRAY_LOCKED`。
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
| `dream-core` | 课表网格服务 / 今日调度组装 | 精准色值映射 + 服务端时间 | 全端仅 `GREEN_OPEN` 过期 → `GRAY_EXPIRED`；其余无课格与课次格保留原色 |
| `dream-core` | 可用性覆盖服务 | 过期门禁（零放宽） | 今天已开始的时段拒绝全部 6 个覆盖动作 |
| `dream-core` | 排课引擎 | 小班模式新增逐格过期门禁；临时 1v1 与快速预约的错误码统一 | 判定逻辑不变，仅补齐与对齐 |
| `dream-core` | 考勤 / 请假挪位 / 代课服务 | 强提醒前置校验 + 留痕标记 | 9 个动作，权限不变 |
| `dream-backend` | 课表、覆盖、排课、考勤、代课路由 | Zod 增加可选 `confirmPostStart`；错误码映射 | 无新路由 |
| `dream-frontend` | 课表 store、单元格、抽屉、弹窗、i18n | 展示态与过期只读判定解耦、按类型只读抽屉、入口禁用、本地重算、强提醒 | 复用 `components/ui/` |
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

#### 4.2.3 DTO 扩展与精准色值映射（2026-12-24 红队收口 · 唯一极简规则）

周课表色值枚举 `CalendarCellColor` 与今日调度色值枚举 `TodayDispatchCellColor` 均包含 `GRAY_EXPIRED`，**不新增额外色值枚举**，且**消除所有角色色值特判**——全端遵循唯一色值映射规则「仅 `GREEN_OPEN` 过期 → `GRAY_EXPIRED`」，通过「色值保留原语义 + 前端基于 `serverNowMs` 的只读判定与轻度视觉弱化」实现清晰的历史回溯与无噪音展示：

| 原色值 / 业务类型 | 适用视角 | 过期后 DTO 色值 | 过期后交互状态与视觉 | 说明 |
|---|---|---|---|---|
| `GREEN_OPEN`（周模板可约 / 临时加开 / 小班连续可约双格） | 全视角 | **→ `GRAY_EXPIRED`** | 只读（显示「过 / Past」，弹「已过期时段」抽屉） | 全端**唯一**变为 `GRAY_EXPIRED` 的格子类型 |
| `GRAY_OFF` / `CHILD_CONFLICT`（日常休息、不可约、学员课表无课空白格、小班不可约单格、**家长单师可约视图脱敏格**） | 全视角（含家长单师视图） | **保持 `GRAY_OFF`** | 轻度视觉弱化只读（不可加开、解锁或约课；点击弹「已过期时段」只读抽屉） | 消除过去日期满屏「过 / Past」噪音；家长单师视图本身过去日期无 `GREEN_OPEN`，全脱敏为统一 `GRAY_OFF` 零隐私泄露且与【自家课表】语义一致，同时提升稀疏载荷压缩率 |
| `RED_LEAVE`（老师请假空闲格） | 老师周课表（师/班/管）、今日调度（含「昨天」复盘） | **保持 `RED_LEAVE`** | 轻度视觉弱化（`opacity-60`、无 hover）只读（不可销假；点击弹「请假记录（已过期）」只读抽屉） | 一眼区分“历史只读请假”与“未来可销假”；在周课表智能裁剪外接窗（Bounding Box）中仍作为非灰行保留可见（中间长空档正常折叠），属预期行为 |
| `GRAY_LOCKED`（今日调度锁定时段） | 今日调度（含「昨天」复盘） | **保持 `GRAY_LOCKED`** | 轻度视觉弱化（`opacity-60`、无 hover）只读（不可解锁；点击弹「锁格记录（已过期）」只读抽屉） | 便于班长/管理员复盘昨日锁格操作（注：老师周课表 `LOCKED_UNAVAILABLE` 沿用既有 `GRAY_OFF` 映射） |
| `RENEWAL_HOLD`（续费预占 `HOLD` / `G-HOLD`） | 非家长视角 | **保持 `RENEWAL_HOLD`** | 沿用既有规则 | 有占位记录，防止逾期未核验预占被掩盖（家长单师视角已脱敏为 `GRAY_OFF`） |
| `GRAY_GROUP_OCCUPIED`（学员课表·小班冲突退让半格） | 学员周课表 | **保持 `GRAY_GROUP_OCCUPIED`** | 只读 | 保留历史小班与 1v1 冲突解释 |
| 有课次的全部 6 类色值（`ORANGE_FIXED` / `YELLOW_TEMP` / `BLUE_SUBBED` / `PURPLE_SUB_COVER` / `TEAL_GROUP` / `RED_LEAVE_PENDING`，含已排与**已结课 `COMPLETED`**） | 全视角 | **绝不变为 `GRAY_EXPIRED`** | 保留原课型渲染与既有权限（未结课受 §4.4 强提醒约束） | 课次格（无论已排或已结课）永不被过期空位逻辑覆盖 |

- **双层契约边界（关键架构决策）**：
  - **展示层（色值）**：服务端 `resolveExpiredEmptyColor` 与前端 `resolveEffectiveEmptyColor` 均严格收口为单一条件——仅 `color === 'GREEN_OPEN' ∧ (serverNow ≥ slotStartAt)` 时映射为 `GRAY_EXPIRED`；`GRAY_OFF` / `RED_LEAVE` / `GRAY_LOCKED` 一律保留原色值，无需任何 `expireGrayOff` 角色特判。
  - **门禁层（只读 / 禁写）**：前端与服务端均**不以 `color === 'GRAY_EXPIRED'` 作为唯一过期判断条件**，而以 `isExpiredNoLessonSlot = ¬hasLesson ∧ (serverNow ≥ slotStartAt)` 作为无课次格子是否只读的唯一判定依据。
- **载荷压缩器与边界兼容性**：
  - 载荷压缩器继续透传 `GRAY_EXPIRED` 与 `serverNowMs`；由于全视角过期 `GRAY_OFF` 不再改写为 `GRAY_EXPIRED`，压缩器可将其作为默认空单元格省略，周课表与今日调度的载荷体积进一步下降。
  - 向前兼容：前端遇到未知色值仍按不可约兜底，无破坏性 DTO 字段变更。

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
| `/scheduling/batches` · 固定 4 周 | 拒绝今天及过去 | 过去日期不变；当天改为仅拒绝已开始 / 已过期格（2026-12-24 PRD 放开当天未过期格，见 [m3d_same_day_unexpired_slots.md](./m3d_same_day_unexpired_slots.md)） | `OUTSIDE_BOOKING_WINDOW`（过去）/ `SLOT_EXPIRED`（当天已过期） |
| `/scheduling/quick-book-and-order` | 今天首格已开始已拒绝 | 判定不变，错误码改为 `SLOT_EXPIRED` | `SLOT_EXPIRED` |

- 错误响应 `details` 带上第一个过期格的 `{ lessonDate, slotStartAt }`，便于前端定位。
- 批量请求中任一格过期即**整批拒绝**，不部分写入。
- 老师端对过期空闲格 / 休息格的请假经同一条覆盖写入路径，被同一门禁拒绝；含已排课次的混合请求由前端禁用过期格 + 服务端整批拒绝共同保证。

#### 4.3.2 校验顺序

`鉴权 → 资源归属（IDOR）→ 时间窗 → 过期门禁 → 业务校验 → 事务`

过期门禁在任何写入之前执行；时间窗违规仍返回 `OUTSIDE_BOOKING_WINDOW`（家长约当天、超出 7 天、固定位选过去日期），过期返回 `SLOT_EXPIRED`。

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
| `OUTSIDE_BOOKING_WINDOW` | 400 | 时间窗违规（家长约当天、超出 7 天、固定位选过去日期） | 既有 | 既有 |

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

#### 4.6.1 展示态渲染与过期只读解耦（2026-12-24 红队收口）

前端显式拆分为两个纯函数职责，避免将「视觉是否显示过」与「是否允许写操作」耦合在同一枚举判断上：

1. **展示色值重算（`resolveEffectiveEmptyColor`）**：
   - 有课次（`hasLesson = true`）与 `RENEWAL_HOLD` / `GRAY_GROUP_OCCUPIED` 永远原样返回；
   - **唯一翻转规则**：仅当 `color === 'GREEN_OPEN'` 且 `serverNow ≥ slotStartAt` 时翻转为 `GRAY_EXPIRED`（无任何角色特判参数）；
   - 全视角下的 `GRAY_OFF`（含家长单师脱敏格）、`RED_LEAVE`、`GRAY_LOCKED` **永不翻转为 `GRAY_EXPIRED`**。
2. **过期只读判定（`isExpiredNoLessonSlot`）**：
   - 统一公式：`¬hasLesson ∧ isSlotExpiredUtc8(lessonDate, slotStartAt, estimatedServerNowMs)`；
   - 覆盖昨日及更早、今日已开始的全部无课次时段（包含 `GRAY_EXPIRED` 以及保留原色的过期 `GRAY_OFF` / `RED_LEAVE` / `GRAY_LOCKED`）；
   - 所有入口禁用、抽屉只读分支、今日调度「昨天/今天已过」判定均改读 `isExpiredNoLessonSlot`，彻底消除漏拦风险。
3. **视觉样式与轻量只读衰减（D2）**：
   - `GRAY_EXPIRED` 单元格：灰色，与「休」同色同层级，格内显示「过」/ `Past`，无 hover / active 态；
   - 过期 `GRAY_OFF`：保持「休」/ `Off`（学员课表为低对比空白/休态，家长单师视图为「不可约」），叠加轻量弱化（`opacity-60`、无 hover 态）；
   - 过期 `RED_LEAVE`：保持红底「请假」/ `Leave` 样式并叠加轻量弱化（`opacity-60`、无 hover 态），在周课表与今日调度「昨天」一眼区分“历史只读记录”与“未来可销假格”；
   - 过期 `GRAY_LOCKED`（今日调度）：保持灰底「锁」/ `Locked` 样式并叠加轻量弱化（`opacity-60`、无 hover 态）；
   - 已结课课次格：保持原课型色块与格内学员/老师/小班名不变（不在 48px 窄格叠加多余角标）。
4. **必须封堵的 4 处前端隐蔽旁路（红队审计清单 D3）**：
   - **旁路 1（今日调度自由格抽屉 · 覆盖昨天与今天已过）**：自由格抽屉的 `isExpired` 必须改用 `isSlotExpiredUtc8(lessonDate, slotStartAt, serverNowMs)`（覆盖 `dayOffset === -1` 与 `dayOffset === 0`），并在 `isExpired === true` 时彻底隐藏「销假恢复可约」「解锁」「锁定时段」「紧急代约」按钮，切换为对应类型只读说明卡（禁止仅置灰或遗漏昨天）；
   - **旁路 2（学员课表与单师视图点击过期 `GRAY_OFF`）**：周课表主点击入口必须优先按 `isExpiredNoLessonSlot(cell)` 拦截（除 `RENEWAL_HOLD` 与 `GRAY_GROUP_OCCUPIED` 外），统一弹出对应只读抽屉，杜绝学员课表点过去空白格穿透弹出空详情抽屉或静默无响应；
   - **旁路 3（已打开抽屉跨整点/半点自动收起写区）**：周课表单元格抽屉内的写操作区域条件由 `effectiveCellColor(selectedCell) !== 'GRAY_EXPIRED'` 改为 `!isExpiredNoLessonSlot(selectedCell)`，并在跨点变成过期时原地切换为只读提示；
   - **旁路 4（家长自家课表临时约课窗口动态时钟）**：自家课表可约判断统一读取动态刷新的 `serverNowTickMs`（而非请求返回时的静态 `serverNowMs`），避免跨午夜停留页面产生陈旧可约态。

#### 4.6.2 分类型只读抽屉

所有满足 `isExpiredNoLessonSlot` 的无课次格点击后均禁止展示任何写操作按钮，按原类型弹出对应只读抽屉：

| 过期无课格类型 | 抽屉标题（zh / en） | 正文说明（zh / en） | 操作按钮 |
|---|---|---|---|
| `GRAY_EXPIRED` 或过期 `GRAY_OFF` | 已过期时段 / This slot has passed | 该时段已过，不可约课、请假或加开 / This slot has passed. Booking, leave and extra slots are unavailable. | 无（纯只读） |
| 过期 `RED_LEAVE`（老师/班长/管理端周课表 & 今日调度） | 请假记录（已过期） / Past Leave Slot | 该时段已过，仅作请假记录查看，不可销假或修改 / This slot has passed and is kept as a read-only leave record. | 无（纯只读） |
| 过期 `GRAY_LOCKED`（今日调度） | 锁格记录（已过期） / Past Locked Slot | 该时段已过，仅作锁格记录查看，不可解锁或修改 / This slot has passed and is kept as a read-only lock record. | 无（纯只读） |

#### 4.6.3 入口禁用清单

| 入口 | 位置 | 行为（统一按 `isExpiredNoLessonSlot` 拦截） |
|---|---|---|
| 约课（代约抽屉 / 学员课表点格） | 老师课表、学员课表、单师可约课表 | 过期格不可选，约课抽屉与表单不出现 |
| 请假 / 设为不可约 / 恢复为休息 / 加开 / 解锁 / 销假 | 老师课表抽屉、老师端复选卡片、空闲格、休息格、请假格 | 过期格不可勾选、抽屉内零写按钮 |
| 关闭时段 / 恢复可约 / 销假 / 紧急代约 | 今日调度（含「昨天」与「今天已过」） | 过期格仅弹对应只读抽屉，不展示「销假恢复可约」「恢复可约」「关闭时段」「紧急代约」按钮 |
| 排课复选选格（两种模式） | M3D 排课 | 原本可约格显「过 / Past」，休息/请假/已结课格保留原标识；上述全部过期格不可复选、不可作为连约或小班双格磁吸起始格；「仅看可约」折叠按不可约处理 |
| 同师挪位目标格 | M3B 挪位选格 | 仅未过期绿色可约格可选（过期后已变为 `GRAY_EXPIRED`，自然排除） |
| 撤排（第 3 层） | 老师课表 / 学员课表 / 小班课表 | 过期无课次格无撤排入口；已排/已结课课次沿用既有第 3 层规则 |

#### 4.6.4 本地重算与缓存

- 课表 store 保存服务端时间偏移；渲染时按 `lessonDate + slotStartAt` 与服务端时间比较同时驱动：
  - `resolveEffectiveEmptyColor`（原本 `GREEN_OPEN` 跨点自动翻转为「过 / Past」）；
  - `isExpiredNoLessonSlot`（休息格、请假格、锁格跨点自动切换为轻度弱化只读态，若抽屉正打开则同步隐藏写操作并切为只读提示）。
- 低频刷新：整分钟对齐的轻量定时器 + 页面重新可见时重算。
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
| `calendar.expired.leaveTitle` | 请假记录（已过期） | Past Leave Slot |
| `calendar.expired.leaveBody` | 该时段已过，仅作请假记录查看，不可销假或修改 | This slot has passed and is kept as a read-only leave record. |
| `calendar.expired.lockedTitle` | 临时关闭记录（已过期） | Past Closed Slot |
| `calendar.expired.lockedBody` | 该时段已过，仅作临时关闭记录查看，不可恢复或修改 | This slot has passed and is kept as a read-only closed record. |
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
| R11 | 色值与只读解耦后，前端若仍仅凭 `color === 'GRAY_EXPIRED'` 或 `dayOffset === 0` 拦截，过期 `GRAY_OFF` / `RED_LEAVE` / `GRAY_LOCKED` 会漏出加开/销假/解锁按钮或弹出空抽屉 | 过期格出现无效写入口，体验割裂 | 中 | 前端全部无课次只读拦截统一走 `isExpiredNoLessonSlot`，逐一封堵 §4.6.1 所列 4 处旁路（含今日调度昨天、学员课表点过期格、跨整点已打开抽屉、动态 `serverNowTickMs`）；服务端 `SLOT_EXPIRED` 终极兜底；补齐回归单测 |
| R12 | 过期 `RED_LEAVE` / `GRAY_LOCKED` 保留原色后与未来可操格视觉撞脸，产生“假可点”误解 | 用户误点历史请假/锁格 | 低 | 统一为过期无课次格叠加轻度弱化样式（`opacity-60` + 无 hover），一眼区分历史只读与未来可操作 |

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
| **P6（2026-12-24 红队收口增补）** | **精准过期渲染边界改造**：`dream-core` 收紧 `resolveExpiredEmptyColor`（全端仅 `GREEN_OPEN` → `GRAY_EXPIRED`，保留 `GRAY_OFF`/`RED_LEAVE`/`GRAY_LOCKED`）+ `dream-frontend` 引入 `isExpiredNoLessonSlot` 封堵 4 处旁路、过期请假/锁/休格叠加 `opacity-60` 轻量弱化、补齐分类型只读抽屉与 i18n、补单测与 `audit:ui` | `dream-core` 与 `dream-frontend` 单测、构建、`audit:ui` 全通过 | 0.5 人日 |

合计约 6.5 人日（P1～P5 已落地；P6 增补迭代约 0.5 人日，零 DB 迁移，无需改动 `dream-backend` 写门禁路由）。实施按 `subagent-driven-development` 执行：P6 按 `dream-core` + `dream-frontend` 实施子代理 + 独立 Reviewer 复核。

### 6.2 测试策略

| 层级 | 覆盖 |
|---|---|
| 单元（`dream-core`） | 过期边界（开始时间前一毫秒 / 等于 / 之后；跨日、跨月）；**全枚举 × 全视角色值映射**（验证老师/学员/小班/家长单师/今日调度下仅 `GREEN_OPEN → GRAY_EXPIRED`，而 `GRAY_OFF` / `RED_LEAVE` / `GRAY_LOCKED` / `RENEWAL_HOLD` / `GRAY_GROUP_OCCUPIED` / 全部 6 类含 `COMPLETED` 课次均保留原色）；过期 `RED_LEAVE` 保留在周课表可见窗且中间空档正常折叠；压缩器往返契约；强提醒判定 |
| 集成 | 每个写端点过期拒绝且零写入（含在保留原色的过期 `GRAY_OFF` / `RED_LEAVE` / `GRAY_LOCKED` 上提交 `OPEN` / `CANCEL_LEAVE` / `UNLOCK` 仍返回 `SLOT_EXPIRED`）；两段式确认流程；留痕标记落库；错误码与 `details` 断言 |
| 回归 | 既有时间窗用例不变：家长约当天、超出 7 天、固定位选过去日期、班长不锁、`<3h` 跨班长驰援、家长 24h / 3h 门槛；固定位选今天已过期格自 2026-12-24 起报 `SLOT_EXPIRED` |
| 前端 | 工具与组件单测：`resolveEffectiveEmptyColor`（全端仅翻 `GREEN_OPEN`）、`isExpiredNoLessonSlot`（覆盖昨天与今天已过）、**4 处旁路回归**（① 今日调度 `dayOffset = -1` 点击 `RED_LEAVE`/`GRAY_LOCKED` 弹出只读抽屉且零写按钮；② 学员课表点击昨天 `GRAY_OFF` 弹「已过期时段」只读抽屉而非空详情抽屉；③ 周课表已打开抽屉推进 `serverNowTickMs` 跨整点后写操作区隐藏；④ `isParentStudentTempBookable` 随 `serverNowTickMs` 动态更新）、过期无课格轻度弱化样式、已结课课次绝不显示「过 / Past」、强提醒弹窗 |
| E2E | ① 昨天与今天已开始的原本可约格显示「过 / Past」，休息/学员空白/家长单师脱敏格保持「休 / 不可约」弱化只读，老师/管理端请假格保持「请假 / Leave」弱化只读，今日调度锁格保持「锁」弱化只读，已结课课格保持原课型色块；② 过期格写操作被拒并提示；③ 开课后操作弹强提醒并留痕；④ 页面跨过整点后格子与已打开抽屉自动刷新 |

### 6.3 验收对齐

| PRD 验收标准 | 验证层级 |
|---|---|
| M3A `AC-3A-12` / `AC-3A-13`（过期休格/请假格保留原标识只读与老师请假复选禁用） | 单元 + 前端组件 |
| M3A `AC-3A-30`（精准过期渲染边界、分类型只读抽屉与全端写门禁） | 单元 + 集成 + 前端 + E2E ①② |
| M3A `AC-3A-31`（开课后强提醒、权限不变与留痕） | 集成 + E2E ③ |
| M3B `AC-3B-23`（开课后操作强提醒） | 集成 + E2E ③ |
| M3D §3.2（排课复选态过期格精准渲染与不可选） | 前端组件 + E2E ① |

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
- [x] **P1～P5 既有实施验证**：`dream-core` `58/58` 单测与构建通过、`dream-backend` 构建与 `postStartConfirm.routes.test.ts` 通过、`dream-frontend` `audit:ui`（7/7）与 `APP_ENV=test` 构建通过、`npm run docs:check` 通过（另有仓库既有的后端 Jest `--experimental-vm-modules` 与前端 4 个硬编码日期用例未改动）。
- [x] **P6（2026-12-24 修订增补）实施验证通过**：`dream-core` 构建成功与 3 套测试 `110/110` 通过；`dream-frontend` `audit:ui`（`7/7`）、`slotExpiry.test.ts`（`9/9`）与 `APP_ENV=test` 构建通过；独立 Reviewer 复核 `PASS WITH NOTES`（零阻断缺陷）。

---

## 9. 待确认问题与假设 (Open Questions & Assumptions)

### 已定案与待确认项

| # | 问题 | 状态 / 结论 |
|---|---|---|
| Q1 | 已过期的请假空闲格、锁格、休息/无课空白格与家长单师脱敏格是否渲染为「过」 | **已定案（2026-12-24 红队收口）**：全端仅原本 `GREEN_OPEN` 格过期转为「过 / Past」；请假格保留红色「请假 / Leave」弱化只读、今日调度锁格保留「锁」弱化只读、休息/学员空白/家长单师脱敏格均保留「休 / 不可约」弱化只读（取消家长单师特判） |
| Q2 | 临时 1v1 与快速预约的「今天首格已开始」是否由 `OUTSIDE_BOOKING_WINDOW` 改为 `SLOT_EXPIRED` | 已落地采用 `SLOT_EXPIRED`，前端兼容两错误码 |
| Q3 | 强提醒的确认方式是否采用请求体布尔 `confirmPostStart` | 已落地采用 |
| Q4 | 家长端「退回待排期」开课后是否也提醒 | 不动（范围外） |
| Q5 | 老师端开课后自请假是否提醒 | 不动（PRD 明确不适用） |
| Q6 | 过期 HOLD 格与「不可约(小班占)」半格是否显示「过」 | **已定案（2026-12-24）**：永不改为「过 / Past」，保持原语义不变 |
| Q7 | 英文界面格内缩写 | **已定案（2026-12-24）**：确定使用 `Past`（中文「过」；`Pass` 记入禁用词） |
| Q8 | 是否需要 `system_configs` 灰度开关 | 不做，直接随版本发布；出现误判时回滚 |

### 假设

- 各服务已注入可替换的「当前时间」来源，单测可固定时间；本方案不引入新的时钟抽象。
- 课次「未结课」以现有状态枚举判定，不新增状态。
- 课表网格在单页内的格子数量在千级以内，前端每分钟重算不构成性能问题。
- `operation_records` 与 `entity_state_logs` 的 `context_json` 为可空 JSONB（实施前校验）。

