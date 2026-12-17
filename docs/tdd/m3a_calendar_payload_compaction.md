/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 课表 API 紧凑响应协议 (`compact=1` 稀疏矩阵与去冗余)

| 文档属性 | 内容 |
|---|---|
| **模块代号** | `m3a_calendar_payload_compaction` |
| **关联模块** | M3A 七色周课表与当日调度看板（延伸自 [m3a_m3d_calendar_and_scheduling.md](./m3a_m3d_calendar_and_scheduling.md)） |
| **适用范围** | `dream-core` · `dream-backend` · `dream-frontend` |
| **技术基线** | 严格遵循 [TDD_STANDARDS.md](../TDD_STANDARDS.md) §2–§3 与 [CODING_STANDARDS.md](../CODING_STANDARDS.md) |
| **数据库迁移** | **零 DB 迁移**（纯 API 传输层序列化/反序列化优化，不涉及表结构与查询 SQL 变更） |
| **规模评估** | Small（< 1 周，预计 1.5–2 人日） |
| **状态** | Approved（方案已确认，待实施） |
| **创建日期** | 2026-12-17 |
| **最后更新** | 2026-12-17 |

---

## 1. 上下文与业务背景 (Context)

Dream 教务系统的排课与调度核心由四大工作台（管理员、班长、老师、家长）高频调用的 4 个课表查询接口支撑：
- `GET /api/dream/v1/calendar/teacher-week`（老师周课表，含家长选师预约视角 `PARENT_TEACHER_PICK`）
- `GET /api/dream/v1/calendar/student-week`（学员周课表）
- `GET /api/dream/v1/calendar/group-class-week`（小班周课表）
- `GET /api/dream/v1/calendar/today-dispatch`（当日调度看板：按老师/学员/小班多列展示）

这 4 个接口目前均返回**全量稠密时间网格**：每天/每列固定展开 `06:00`–`23:30` 共 **36 个半小时时段**（周课表固定 `7 × 36 = 252` 个 cell 对象；当日调度看板按列数 `N × 36` 线性膨胀），且每个 cell 携带完整的定位字段和默认空值字段。后端部署于腾讯云 SCF 等 Serverless 环境，前端为支持多级离线缓存的 PWA 应用。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 当前核心痛点
1. **无效空格占比极高（85%–95%）**：以一周仅有 5 节课的 `student-week` 为例，实际响应 JSON 约 **25 KB**，其中 247 个对象是毫无业务信息的 `GRAY_OFF` 空格（甚至包含 `visibleTimeSlots` 折叠区间以外的时段）。
2. **多列调度看板存在触碰网关与日志上限风险**：`today-dispatch` 在班长/管理员查看 `ALL` 范围时，若当日活跃 50 名老师或 150 名学员，将生成 `1,800–5,400` 个 cell 对象，未压缩 JSON 体积可达数百 KB 至数 MB，既容易触发 Serverless 网关响应限制，又显著推高云函数日志（`RetMsg` 打印未压缩原始 JSON）的存储与检索成本。
3. **冗余字段与空值噪音**：每个 cell 重复输出外层或 Map Key 已包含的 `lessonDate`、`slotStartAt`、`slotEndAt` 以及默认值 `spanRows: 1`、`null`、`false`、`[]`、`"NONE"`，进一步放大序列化与反序列化耗时。
4. **仅靠 HTTP 压缩无法根治**：后端虽已启用 gzip/brotli（`configureCompression`），但云函数日志记录与进程内 JSON 序列化发生在压缩之前，且前端 `JSON.parse()` 仍需解析完整对象树。

### 2.2 为什么现在解决
- 随着班级、老师与学员规模增长，课表查询已成为全站 QPS 最高且单次响应最重的读接口。
- 采用“可选查询参数 `compact=1` + 前端 API 层透明还原”的方案，无需改造任何业务视图组件，投入产出比极高，且支持 PWA 旧缓存平滑过渡。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- **后端 4 个课表 GET 接口支持可选 `compact` 查询参数**（`compact=1` / `compact=true` 启用紧凑格式，默认关闭以 100% 兼容旧客户端与既有测试）。
- **统一紧凑编码/解码协议**：
  - 稀疏化 `cells`：省略纯默认空白 `GRAY_OFF` 格子（兼容家长只读/归档只读的 `defaultEmptyCellReadOnly` 场景）。
  - 省略可推导字段（`lessonDate`、`slotStartAt`、`slotEndAt`）及默认标量值（`spanRows === 1`、`null`、`undefined`、`[]`、指定默认 `false` 与 `"NONE"`）。
- **前端 API 适配层无损还原（Hydration）**：在前端课表 API 客户端统一追加 `compact=1`，并在返回给 Pinia Store 与 Vue 页面前，还原为既有 `CalendarWeekGridDto` / `TodayDispatchDto` 结构（其中 `today-dispatch` 的未消费字段 `items` 在 `compact=1` 下省略传输并在前端还原为空数组 `[]`）。
- **PWA 小版本升级**：同步递增 `@topeetop/dream-frontend` 版本号（`0.1.0` → `0.1.1`），联动刷新 Workbox `cacheId`（`dream-${appEnv}-${appVersion}`）以主动清理旧版静态缓存并触发客户端平滑更新。
- **完备的 Round-Trip 单元测试与体积缩减基线校验**。

### 3.2 范围外 (Out of Scope)
- **不修改任何 Vue 页面组件、Store 逻辑或工具函数**：`CalendarView.vue`、`TodayDispatchGrid.vue`、`schedulingStep2.ts`、`todayDispatch.ts` 等消费层保持零改动。
- **不做顶层实体字典归一化（Entity Normalization）**：不在本期引入 `entities.teachers` / `entities.students` 映射表（留作 V2 按需评估）。
- **不做抽屉详情字段懒加载**：`coursewares`、`studentNote`、`processNote`、`teacherClassinQrKey` 等仍随有课 cell 一起返回（仅剔除其为 `null` 或 `[]` 的空值）。
- **不涉及数据库表结构、SQL 查询或业务逻辑变更**。

### 3.3 远期演进 (Future V2+)
- 若后续满课或超大规模 `today-dispatch` 仍需进一步瘦身，可叠加：
  1. 顶层实体字典去重（teacher/student/class 名称与二维码 Key 仅出现一次）；
  2. 抽屉级详情字段（课件列表、备注）改为点击格子时按 `timeslotId` 懒加载；
  3. 前端 Pinia Store 中 `grid` / `cycleGridsByWeek` 切换为 `shallowRef` 降低响应式 Proxy 开销；
  4. 待旧版 PWA 缓存全部自然淘汰后，评估将 `compact=1` 升级为默认行为。

---

## 4. 技术方案设计 (Technical Solution)

### 4.1 架构与分层职责 (C-S-M)

本方案严格遵循 Dream Monorepo 分层与解耦原则：**核心业务服务 `CalendarGridService` 保持输出标准完整 DTO，紧凑编码作为独立的纯函数编解码器位于共享领域层，由 Controller 在响应出口按 `compact` 标志触发**。

- **Domain / Codec 层 (`dream-core`)**：
  - 新增纯函数编解码模块 `CalendarPayloadCompactor`（无状态、零 I/O、零副作用）：
    - `compactCalendarWeekGrid(grid)`：将完整周课表 DTO 编码为紧凑 DTO。
    - `compactTodayDispatch(dispatch)`：将完整当日调度 DTO 编码为紧凑 DTO。
    - 同时导出紧凑协议类型（`CompactCalendarWeekGridDto`、`CompactTodayDispatchDto`）及配套的校验/常量（如全量 36 个标准时段与可省略默认字段清单），便于前后端共享协议基准与单测验证往返一致性。
- **Controller & Route 层 (`dream-backend`)**：
  - 4 个课表路由的 Zod Querystring Schema 统一新增可选 `compact` 参数（兼容 `1` / `true` / `0` / `false`，默认 `false`）。
  - `CalendarController` 先完成既有业务逻辑（包括 `getTodayDispatch` 中基于完整 `cells` 的 `keyword` 关键词过滤），**仅在最终 `reply.send(...)` 前**，若 `query.compact === true` 则调用对应 `compact*` 方法输出紧凑 JSON。
- **Frontend API Client 层 (`dream-frontend`)**：
  - `api/calendar.ts` 的 4 个请求函数默认携带 `compact=1`。
  - 新增纯函数 `hydrateCalendarWeekGrid(payload)` 与 `hydrateTodayDispatch(payload)`：检测响应是否带有 `compactVersion: 1`，若是则无损还原为完整 DTO；若否（例如回滚或服务端降级）则直接透传原对象。

### 4.2 交互时序图 (Mermaid)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Vue View / Pinia Store
    participant API as Frontend API Client (api/calendar.ts)
    participant Route as Fastify Route (Zod)
    participant Ctrl as CalendarController
    participant Svc as CalendarGridService
    participant Codec as CalendarPayloadCompactor

    UI->>API: getStudentWeekGrid(params)
    API->>Route: GET /calendar/student-week?...&compact=1
    Route->>Route: Zod 校验参数 (含 compact 布尔转换)
    Route->>Ctrl: getStudentWeek(req, reply)
    Ctrl->>Svc: getStudentWeekGrid(params, actor)
    Svc-->>Ctrl: 完整 CalendarWeekGridDto (252 cells)
    alt query.compact === true
        Ctrl->>Codec: compactCalendarWeekGrid(grid)
        Codec-->>Ctrl: CompactCalendarWeekGridDto (稀疏 + 去冗余)
    end
    Ctrl-->>API: HTTP 200 JSON (~1.5-2 KB)
    alt payload.compactVersion === 1
        API->>API: hydrateCalendarWeekGrid(payload)
    end
    API-->>UI: 完整 CalendarWeekGridDto (与既有契约 100% 等价)
```

### 4.3 API 契约与 Zod 入参变更

涉及的 4 个只读端点均仅**向后兼容地新增 1 个可选 Query 参数**：

| 端点 | 方法 | 新增可选 Query 参数 | 鉴权与权限（不变） |
|---|---|---|---|
| `/api/dream/v1/calendar/teacher-week` | `GET` | `compact?: boolean \| '1' \| '0' \| 'true' \| 'false'` | `requireRole(['parent', 'teacher', 'monitor', 'admin'])` |
| `/api/dream/v1/calendar/student-week` | `GET` | 同上 | `requireRole(['parent', 'monitor', 'admin'])` |
| `/api/dream/v1/calendar/group-class-week` | `GET` | 同上 | `requireRole(['teacher', 'monitor', 'admin'])` |
| `/api/dream/v1/calendar/today-dispatch` | `GET` | 同上 | `requireRole(['monitor', 'admin'])` |

- **Zod 解析规则**：仅当入参为 `true`、`'true'` 或 `'1'` 时解析为 `true`，其余（含未传）均为 `false`。
- **协议标识字段**：当响应为紧凑格式时，顶层必含 `"compactVersion": 1`，前端严格依据该版本号而非猜测字段缺失来决定是否执行 `hydrate`。

### 4.4 紧凑 JSON 协议规范与无损编解码规则

#### 规则 1：默认空格（`GRAY_OFF`）稀疏省略与 `defaultEmptyCellReadOnly`
经审计，4 个接口中的 `GRAY_OFF` 格子存在两类关键边界：
1. **全局只读空格**：在家长视角（`actor.role === 'PARENT'` / `PARENT_TEACHER_PICK`）或已归档只读小班（`isArchivedReadOnly === true`）下，绝大部分 `GRAY_OFF` 格带有 `isReadOnly: true`。
2. **特殊语义空格**：家长选师遇到孩子时间冲突时，`GRAY_OFF` 格会携带 `conflictReason: "CHILD_CONFLICT"` 与 `isReadOnly: true`。

因此，紧凑协议采用**顶层默认只读声明 + 精准稀疏判定**：
- **周课表顶层**：统计全周所有“无业务属性（仅含定位字段、`color: 'GRAY_OFF'`、`spanRows: 1` 及可选 `isReadOnly`）”的纯空格：
  - 若其中绝大多数（或全部）具有 `isReadOnly: true`，则顶层写入 `"defaultEmptyCellReadOnly": true`；否则省略（隐含 `undefined`）。
  - 凡是**与顶层默认空格完全一致**的 `GRAY_OFF` 格（无 `conflictReason`、无 `coveredByPrevSlot`、无其他业务字段，且 `isReadOnly` 状态与 `defaultEmptyCellReadOnly` 一致），**从 `day.cells` 中彻底删除**。
  - 若某 `GRAY_OFF` 格带有 `conflictReason` 或其 `isReadOnly` 与顶层默认值不一致，则**保留在 `cells` 中**。
- **当日调度看板（`today-dispatch`）**：
  - 所有纯默认 `GRAY_OFF` 格（无 `coveredByPrevSlot` 及其他业务字段）均从 `teachers[].cells` / `students[].cells` / `groupClasses[].cells` 中省略。
  - **省略顶层 `items` 数组**：经核查前端仅消费 `teachers` / `students` / `groupClasses` / `anomalies`，因此在 `compact=1` 模式下不传输顶层 `items` 数组，前端 `hydrateTodayDispatch` 统一还原为 `items: []`，进一步削减多课场景下的重复载荷。

#### 规则 2：可推导字段省略
对所有保留在 `cells` 中的格子，固定省略以下 3 个可由上下文确定性推导的字段：
- `lessonDate`：周课表取外层 `day.lessonDate`，当日调度取顶层 `lessonDate`。
- `slotStartAt`：直接取 `cells` Map 的 Key（如 `"10:00"`）。
- `slotEndAt`：由 `slotStartAt` + `spanRows`（默认 `1` → `+30m`，`2` → `+60m`；`23:30 + 30m` → `"24:00"`）确定性推算。
- `spanRows`：当且仅当 `spanRows === 2` 时下发；省略时还原为 `1`。

#### 规则 3：默认空值字段裁剪（严格区分三态字段）
为保证**100% 无损往返（Lossless Round-Trip）**，仅对语义明确且无歧义的字段执行省略：
- **可省略的 `null` / `undefined`**：所有值为 `undefined` 或 `null` 的可选字段在传输时省略；还原时仅对既有前端显式依赖特定非 `undefined` 默认值的字段补回（或保持可选类型兼容）。
- **可省略的默认值字段**：
  - `leaveState === "NONE"`：仅对已排课格（含 `timeslotId`）省略，还原时补回 `"NONE"`。
  - 明确单态布尔 `false`：`canAnomalyRefund`、`isNearUnder3h`、`isTempOpen`、`isGroupHold`、`isGroupArchivedReadOnly`、`coveredByPrevSlot`、`isCrossGroupMasked`、`isCrossGroupRescue` 为 `false` 时省略（前端均为真值判断，还原时可省略或按原字段规则恢复）。
  - 空数组：`coursewares` 为 `[]` 时省略，还原时对有 `timeslotId` 的周课表 cell 补回 `[]`。
- **严禁自动省略 `false` 的三态字段**：`isReadOnly` 存在 `true` / `false` / `undefined` 三种业务语义（如家长视角下 `GREEN_OPEN` 显式带 `isReadOnly: false`），因此在保留的 cell 中**原样保留 `isReadOnly`**，绝不按通用 `false` 规则丢弃。

#### 规则 4：前端还原（Hydration）策略
- `hydrateCalendarWeekGrid` 收到 `compactVersion === 1` 时：
  - 遍历 `days`，按标准 36 个时段（`06:00`–`23:30`）重建 `day.cells`：
    - 存在紧凑 cell：补齐 `lessonDate`、`slotStartAt`、`slotEndAt`、`spanRows ?? 1` 及默认空字段；
    - 缺失时段：构造标准 `GRAY_OFF` 空格（若顶层 `defaultEmptyCellReadOnly === true` 则附加 `isReadOnly: true`）。
  - 还原完成后移除顶层 `compactVersion` 与 `defaultEmptyCellReadOnly`，输出对象与未压缩接口结构**完全同构**。
- `hydrateTodayDispatch` 同理，遍历 `teachers` / `students` / `groupClasses` 三类列，按 `lessonDate` 与 36 个标准时段无损还原每一列的 `cells`。

#### 示例对比（以题述 `student-week` 5 节课响应为例）

```json
// GET /api/dream/v1/calendar/student-week?studentProfileId=fwux4o00sfmm&cycleOffset=0&weekIndex=1&compact=1
{
  "compactVersion": 1,
  "weekStartDate": "2026-12-07",
  "weekEndDate": "2026-12-13",
  "cycleIndex": 12,
  "weekInCycle": 1,
  "minTimeSlot": "10:00",
  "maxTimeSlot": "15:00",
  "visibleTimeSlots": ["10:00","10:30","11:00","11:30","12:00","12:30","13:00","13:30","14:00","14:30"],
  "foldedGaps": [{"startAt": "11:00", "endAt": "14:30", "slotCount": 7}],
  "days": [
    { "lessonDate": "2026-12-07", "weekday": 1, "cells": {} },
    { "lessonDate": "2026-12-08", "weekday": 2, "cells": {} },
    {
      "lessonDate": "2026-12-09",
      "weekday": 3,
      "cells": {
        "10:00": {
          "color": "YELLOW_TEMP",
          "timeslotId": "2y53rzkrx7d8",
          "orderId": "wyjyv4cs8wbf",
          "scheduleKind": "TEMP",
          "studentProfileId": "fwux4o00sfmm",
          "studentEnglishName": "Mia",
          "teacherShortName": "Dtwe",
          "originalTeacherId": "e6id3dgarnpl",
          "currentTeacherId": "e6id3dgarnpl",
          "originalTeacherName": "Dtwe",
          "currentTeacherName": "Dtwe",
          "status": "SCHEDULED",
          "lessonStartAt": "2026-12-09T02:00:00.000Z",
          "studentNote": "note st"
        },
        "10:30": {
          "color": "YELLOW_TEMP",
          "timeslotId": "7z58st1gpr0n",
          "orderId": "wyjyv4cs8wbf",
          "scheduleKind": "TEMP",
          "studentProfileId": "fwux4o00sfmm",
          "studentEnglishName": "Mia",
          "teacherShortName": "Dtwe",
          "originalTeacherId": "e6id3dgarnpl",
          "currentTeacherId": "e6id3dgarnpl",
          "originalTeacherName": "Dtwe",
          "currentTeacherName": "Dtwe",
          "status": "SCHEDULED",
          "lessonStartAt": "2026-12-09T02:30:00.000Z",
          "studentNote": "note st"
        }
      }
    },
    { "lessonDate": "2026-12-10", "weekday": 4, "cells": {} },
    {
      "lessonDate": "2026-12-11",
      "weekday": 5,
      "cells": {
        "10:00": { "color": "ORANGE_FIXED", "timeslotId": "bjlb4ipj0mx4", "...": "..." },
        "10:30": { "color": "ORANGE_FIXED", "timeslotId": "at7eo90e9kdy", "...": "..." },
        "14:30": { "color": "ORANGE_FIXED", "timeslotId": "ifqevd6w4pmg", "...": "..." }
      }
    },
    { "lessonDate": "2026-12-12", "weekday": 6, "cells": {} },
    { "lessonDate": "2026-12-13", "weekday": 7, "cells": {} }
  ],
  "unscheduledSummary": [{ "priceTierPoints": 18, "extraPrepFeePoints": 0, "count": 1 }],
  "serverNowMs": 1797521077041,
  "isArchivedReadOnly": false
}
```

- 体积对比（本例）：**~25 KB → ~1.9 KB（缩减约 92%）**。

### 4.5 数据库变更
无数据库 Schema、索引或迁移脚本变更。

---

## 5. 安全设计核对 (Security Considerations)

对照 [TDD_STANDARDS.md §3](../TDD_STANDARDS.md#3-安全设计强制检查清单-security-checklist)：
1. **IDOR 与权限边界零变化**：`compact` 仅为响应序列化格式开关，鉴权（`authenticateAndResolveProfile` / `requireRole`）、家长档案归属校验、班长跨组脱敏（`isCrossGroupMasked`）均在 `CalendarGridService` 与 `CalendarController` 原位执行完毕后才进入压缩编码器。
2. **脱敏信息防泄露**：压缩器仅做字段裁剪与稀疏省略，严禁新增或反推任何 PII 字段；跨组脱敏后的 `null` 字段被省略后，前端还原仍保持脱敏态。
3. **输入防注入**：`compact` 查询参数经 Fastify Zod Schema 严格白名单校验，非法值直接 Fail-Fast 返回 `400`。
4. **敏感文件与二维码**：既有二维码 Key（如 `teacherClassinQrKey`、`monitorWechatQrKey`）仍保持私有存储相对 Key 语义不变。

---

## 6. 风险与缓解矩阵 (Risks)

| 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| **边界字段遗漏导致还原不等价**（如 `conflictReason`、`isReadOnly: false`、`spanRows: 2` + `coveredByPrevSlot: true`、`23:30` 跨午夜 `24:00`） | 高 | 中 | 在 `dream-core` 编写覆盖 4 大接口 × 全部特殊格类型（跨两格小班、家长冲突格、只读窗口外、归档小班、代课/请假）的 **Lossless Round-Trip 单元测试**，强断言 `hydrate(compact(grid))` 与原对象逐字段等价 |
| **PWA 旧缓存前端与新版后端版本错配** | 高 | 低 | 后端默认 `compact=false` 保持 100% 向后兼容；仅新前端显式传 `compact=1`；前端 `hydrate` 严格校验 `compactVersion === 1`，兼容后端回滚 |
| **`today-dispatch` 关键词搜索失效**（若先压缩再过滤可能影响遍历逻辑） | 中 | 低 | 强制要求 `CalendarController.getTodayDispatch` **先执行 `keyword` 过滤，再在响应出口执行 `compactTodayDispatch`**，并用集成测试锁定该顺序 |
| **前端还原逻辑引入额外耗时** | 低 | 低 | 还原仅做一次线性对象构造（252 个轻量对象耗时 < 0.2ms），远小于解析 25 KB 冗余 JSON 的开销 |
| **跨包版本不同步**（`dream-core` 新增导出而 `dream-backend` 未同步） | 中 | 低 | 实施收尾严格执行 `npm run core:check` / `npm run core:sync` 门禁 |

---

## 7. 实施计划 (Implementation Plan)

| 阶段 | 任务 | 产出与验收标准 | 预计工时 |
|---|---|---|---|
| **Phase 1 - Core 编解码器** | 在 `dream-core` 实现 `CalendarPayloadCompactor`（编码 + 紧凑 DTO 类型定义）及单元测试 | 覆盖 4 个接口的全部边界场景，Lossless Round-Trip 100% 通过，体积缩减断言通过 | 0.5d |
| **Phase 2 - Backend 路由与控制器** | 在 `dream-backend` 4 个路由 Zod Schema 新增 `compact` 参数，在 `CalendarController` 响应出口按条件调用压缩器，补充路由/控制器单测 | 不带 `compact` 与旧输出完全一致；带 `compact=1` 返回紧凑结构且 `keyword` 过滤正常 | 0.5d |
| **Phase 3 - Frontend 透明还原与 PWA 升版** | 在 `dream-frontend` `api/calendar.ts` 默认附加 `compact=1` 并接入 `hydrate` 还原函数；递增 `dream-frontend/package.json` 小版本号（`0.1.0` → `0.1.1`）以更新 Workbox `cacheId`；补充 Vitest 单测 | 现有前端页面、Store、排课/调度单测零改动全绿，PWA 缓存标识同步刷新 | 0.5d |
| **Phase 4 - 联调与门禁验证** | 跑通 `dream-core` / `dream-backend` / `dream-frontend` 全量单测与构建，`npm run core:check`，对比真实 API 响应体积 | 所有测试与构建绿灯，端到端实测体积下降 ≥ 80% | 0.5d |

**总计估算**：约 **2 人日**。

---

## 8. 测试策略 (Testing Strategy)

1. **核心编解码单元测试（`dream-core`）**：
   - **Lossless Round-Trip 黄金断言**：对 `teacher-week`（老师/班长/家长选师 3 种视角）、`student-week`、`group-class-week`（在读 + 已归档只读）、`today-dispatch`（老师视图 + 学员/小班视图）构造含所有 7 色状态、`spanRows: 2` + `coveredByPrevSlot: true`、`conflictReason: 'CHILD_CONFLICT'`、`isReadOnly: false/true`、`23:30` 时段的样本，断言还原后与原始完整 DTO 深度一致。
   - **体积基准断言**：断言 5 节课周课表压缩后 JSON 字节数相比原始 JSON 下降 ≥ 85%。
2. **Backend 接口契约测试（`dream-backend`）**：
   - 验证 `compact` 未传 / `0` / `false` 时返回旧版全量 DTO（不带 `compactVersion`）。
   - 验证 `compact=1` / `compact=true` 时返回带 `compactVersion: 1` 的紧凑 DTO。
   - 验证 `today-dispatch` 同时携带 `keyword` 与 `compact=1` 时过滤结果准确。
   - 验证非法 `compact=abc` 触发 Zod 400 校验错误。
3. **Frontend 还原单元测试（`dream-frontend`）**：
   - 验证 `hydrateCalendarWeekGrid` 与 `hydrateTodayDispatch` 对 `compactVersion: 1` 的还原准确性，以及对未压缩响应（无 `compactVersion`）的透传兼容性。
   - 既有前端日历/排课/调度单测保持全量通过。

---

## 9. 监控与可观测性 (Monitoring & Observability)

- **云函数日志观测**：对比上线前后 `/api/dream/v1/calendar/*` 在 SCF 日志中的 `RetMsg` 平均字节数与单次请求 `Duration`。
- **关键验收指标**：
  - `student-week` / `teacher-week` / `group-class-week` 响应体平均体积下降 **≥ 80%**；
  - `today-dispatch` 响应体平均体积下降 **≥ 75%**；
  - 4 个课表接口 `5xx` 与前端日历渲染运行时报错率为 **0**。

---

## 10. 回滚预案 (Rollback Plan)

本方案具备**双端独立即时回滚能力**，零数据副作用：
1. **前端一键回滚**：移除 `api/calendar.ts` 请求中的 `compact=1` 参数并重新发布前端；后端立即退回原全量 JSON 响应，无需动后端。
2. **后端一键回滚**：在 `CalendarController` 中忽略 `compact` 参数直接返回原始完整 DTO；由于前端 `hydrate` 函数检测到响应不含 `compactVersion: 1` 会自动原样透传，新旧前端均可无感正常运行。

---

## 11. 已拍板决策与后续演进 (Decisions & Rollout)

1. **`today-dispatch` 的 `items` 字段（已拍板：选项 B）**：在 `compact=1` 下省略顶层 `items` 传输，前端 `hydrateTodayDispatch` 统一还原为 `[]`；不传 `compact=1` 时仍保留原样输出以兼容旧客户端。
2. **PWA 版本号同步升级（已拍板）**：随本次前端改动将 `dream-frontend/package.json` 的 `version` 更新一个补丁小版本（`0.1.0` → `0.1.1`），驱动 `vite.config.ts` 中的 `workbox.cacheId` 变更并清理旧缓存。
3. **`compact` 默认值切换时机**：V1 保持后端默认 `compact=false`（新前端传 `compact=1`），稳定运行 1–2 个发布周期且旧 PWA 缓存自然过期后，再评估是否切为默认开启。

---

## 12. 本地架构与规范自检表

| 检查项 | 依据规范 | 状态 | 说明 |
|---|---|---|---|
| 技术选型合规（Fastify + Zod + 零新增依赖） | `TDD_STANDARDS.md §2` | ✅ 通过 | 复用既有 Fastify Zod 校验与纯 TS 编解码函数，未引入第三方压缩库或新依赖 |
| 数据库与 Mapper 红线 | `CODING_STANDARDS.md §2–§3` | ✅ 通过 | 零 DB 变更、零 SQL 改动、不破坏一表一 Mapper 与 DI 约束 |
| 安全与 IDOR 检查清单 | `TDD_STANDARDS.md §3` | ✅ 通过 | 鉴权、角色校验与跨组脱敏在原位闭环，压缩仅作用于已脱敏 DTO 出口 |
| 错误码与双语规范 | `CODING_STANDARDS.md §4` | ✅ 通过 | `dream-core` 保持零中文，非法入参走标准 Zod 400 校验 |
| 样式与 UI 红线 | `DESIGN.md §4.2` | ✅ 通过 | 前端改动收敛在 API 适配层，不触碰任何 Vue 视图与样式 |
| 跨包版本联动门禁 | `GEMINI.md §3` | ✅ 已规划 | 实施阶段完成后执行 `npm run core:check` / `npm run core:sync` |
| 回滚与可观测性完备 | `TDD_STANDARDS.md §1` | ✅ 通过 | 支持前后端独立无感回滚，明确体积与错误率监控指标 |
