/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Dream 技术设计文档 (TDD) — 全站站内通知与 Email 模板引擎及字段增强 (M4B)

| 文档属性 | 内容 |
|---|---|
| **模块代号** | `m4b_notification_templates` |
| **对应 PRD** | [M4B 全站站内通知与 Email 模板及字段规范](../prd/m4b_notification_templates.md) · [M4 消息提醒与关键邮件通知](../prd/m4_notification.md) |
| **前置 TDD** | [M4 消息通知中心 TDD](./m4_notification_center.md) · [实体展示名 30s 缓存 TDD](./infra_entity_display_cache.md) |
| **适用范围** | `dream-core` · `dream-backend` · `dream-worker` · `dream-frontend` |
| **技术基线** | 严格遵循 [TDD_STANDARDS.md](../TDD_STANDARDS.md) 与 [CODING_STANDARDS.md](../CODING_STANDARDS.md) |
| **数据库迁移** | **零 DB 迁移**（复用 `dream.notifications` 既有表结构，向下兼容历史纯文本快照） |

---

## 1. 上下文与业务背景 (Context)
[M4 消息通知中心](./m4_notification_center.md) 已完成站内消息同事务落盘（`NotificationCenterService.enqueueInTx`）、事务后 SSE 推送及 `@topeetop/delivery-client` 邮件直发底座建设。然而，全站 8 大业务模块（约 35+ 通知场景）的文案目前分散硬编码在 `dream-core`、`dream-backend` 与 `dream-worker` 的 10 个源文件中，导致关键业务上下文缺失、透出内部批次/课次 ID 与英文枚举、部分模块中英双语断裂、Email 缺乏加粗要点排版及团队落款。

本 TDD 基于已封板的 [M4B PRD](../prd/m4b_notification_templates.md)，设计**集中式强类型通知模板引擎 + 独立双语 JSON 词典**，统一接管全站 8 大模块的通知组装、视角脱敏裁剪、轻量化要点渲染及 Email 同源排版。

---

## 2. 问题定义与架构目标 (Problem Statement & Goals)
1. **解决 `dream-core` 零中文红线与双语模板的冲突**：将中英双语文案从 `.ts` 源码抽离至独立 JSON 词典文件（`locales/zh-CN.json`、`locales/en-US.json`），保持 `dream-core` 全部 `.ts` 源码 100% 零中文，同时由 `dream-core` 统一导出强类型模板渲染器供 `dream-core` / `dream-backend` / `dream-worker` 共享。
2. **补齐 8 大模块缺失上下文**：在业务适配器/Service 组装通知前，优先通过全站共享的 30s 刻度只读缓存服务 `EntityDisplayCacheService`（详见 [infra_entity_display_cache.md](./infra_entity_display_cache.md)）批量获取老师显示名、学员 `canonicalEnglishName`（仅 1v1 家长视角调用 `getStudentParentDisplayByIds` 获取小名）、小班名称与班长显示名，并结合既有课次/订单记录补全时间段与价位/总积分。
3. **强制视角脱敏守卫**：在模板渲染管线内内置按 `(businessView, isGroupClass)` 的运行时字段白名单/裁剪守卫，物理杜绝老师视角透出金额或小名、班长/管理员日常流水透出小名、小班家长透出金额或同班隐私。
4. **零 DB 迁移实现站内/Email 同源结构化排版**：复用 `dream.notifications.body_zh` / `body_en` 文本列存储极简安全标记子集（首行结论 + `- ` 要点行 + `**加粗**`），前端使用纯函数 AST 解析渲染（禁 `v-html`，零 XSS），Email 使用同源解析器输出内联样式 HTML + 应用打开指引 + `Dream 团队` / `The Dream Team` 落款。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- `dream-core/src/modules/notification/templates/`：集中式强类型模板注册表、Zod 字段契约、双语 JSON 词典（`zh-CN.json` / `en-US.json`）、格式化工具、视角脱敏守卫与渲染函数 `renderNotificationTemplate`。
- `dream-core/src/modules/notification/parseNotificationBody.ts` & `buildNotificationEmailContent.ts`：轻量化标记纯函数解析器，升级 Email HTML/Text 渲染（支持加粗、要点列表、应用打开指引、无页面链接、Dream 团队双语落款）。
- 全站 8 大业务模块通知生产者改造（10 个文件）：迁移至 `renderNotificationTemplate`，补全缺失业务上下文并清除硬编码英文/技术 ID。
- `dream-frontend/src/views/shared/NotificationsView.vue`：接入轻量化标记纯函数渲染（100% Tailwind CSS，禁 `v-html`），历史纯文本平滑向下兼容。

### 3.2 范围外 (Out of Scope)
- 不新增数据库迁移脚本（`db-schema` 零改动），不回溯改写历史已落盘通知记录。
- 不开发后台在线编辑模板 UI；不新增新触发事件或 SMS/微信渠道；不为尚无触发源的 `[上课提醒]` / `[账号安全]` 编写模板。
- 不在 Email 中放置页面跳转按钮或 URL，不新增 `APP_PUBLIC_URL` 环境变量。

---

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 集中式模板架构与选型决策
| 决策项 | 选定方案 | 放弃方案及原因 |
|---|---|---|
| **模板资产形式** | `dream-core` 强类型 TypeScript 契约 + 独立 JSON 双语词典（`zh-CN.json` / `en-US.json`） | 放弃运行时解析 `.md`（易产生格式歧义、难以强类型校验占位符）；放弃独立子包（增加发版与 `core:sync` 联动复杂度）；放弃 `.ts` 内写中文（违背 `dream-core` 零中文规范） |
| **JSON 打包兼容** | 开启 `tsconfig.json` `resolveJsonModule: true`，静态 `import zhCatalog from './locales/zh-CN.json'`，由 `tsc` 与 `esbuild --bundle` 直接内联打包 | 放弃运行时 `fs.readFileSync` 读盘（避免 SCF Zero-Install 镜像或混淆构建路径漂移） |
| **结构化正文存储** | **零 DB 迁移**：复用 `body_zh` / `body_en` 存极简标记子集（首行结论 + `\n- ` 要点 + `**加粗**`） | 放弃新增 `body_structured_json` JSONB 列（零迁移风险、天然兼容历史纯文本、减少 DTO 膨胀） |
| **Email 行动入口** | **无页面链接**：正文下方固定附双语应用打开指引 + `Dream 团队` / `The Dream Team` 落款 | 放弃深链/按钮（iOS 主屏 PWA 与 Safari 存储/登录态隔离，邮件跳 Safari 体验割裂） |

### 4.2 C-S-M 分层职责与目录设计
本改造不新增 HTTP API 路由，严格遵守 `dream-core` 单向依赖边界：

```text
dream-core/src/modules/notification/
├── notification.types.ts                # 既有：M4NotificationPort / NotificationDispatchItem
├── NotificationCenterService.ts         # 既有：enqueueInTx / flushPostCommit / 防重
├── parseNotificationBody.ts             # [NEW] 纯函数解析：极简标记 -> { lead, bullets }
├── buildNotificationEmailContent.ts     # [MODIFY] 接入 parseNotificationBody + 应用指引 + Dream 团队落款
└── templates/                           # [NEW] 集中式模板引擎目录
    ├── index.ts                         # 统一导出 renderNotificationTemplate 及格式化工具
    ├── template.types.ts                # NotificationTemplateKey 联合类型 + 各模板强类型 Payload
    ├── template.formatters.ts           # 时间段/价位/人物称谓格式化（纯英文源码，查表输出双语）
    ├── template.privacy.ts              # 按 (businessView, isGroupClass) 强制脱敏裁剪守卫
    ├── template.renderer.ts             # 模板插值、空要点静默省略、摘要截断、去技术化断言
    └── locales/
        ├── zh-CN.json                   # 全站中文模板词典（~35 场景 + 通用字段标签/指引/落款）
        └── en-US.json                   # 全站英文模板词典（与 zh-CN.json 100% Key 对齐）
```

- **Controller 层 (`dream-backend`)**：无变更，继续返回既有 `NotificationInboxItem`（含 `orderedParagraphs: [string, string]`）。
- **Service / Adapter 层 (`dream-core`, `dream-backend/src/adapters`, `dream-worker/src/jobs`)**：负责在调用 `enqueueInTx` 前收集业务事实（展示名统一优先经可选 DI 注入的 `EntityDisplayCacheService` 批量读取；时间段/价位从既有课次/订单获取），调用 `renderNotificationTemplate({ templateKey, businessView, isGroupClass, payload })` 产出标准双语字段后传入 `NotificationDispatchItem`。
- **Mapper 层 (`dream-core/src/db`)**：仅复用既有 `findById` / `findByIds` 只读查询，不新增表、不修改 `NotificationMapper` SQL。
- **Frontend 层 (`dream-frontend`)**：`NotificationsView.vue` 调用本地纯函数 `parseNotificationBody` 将 `orderedParagraphs` 渲染为语义化段落与 Tailwind 要点列表（零 `v-html`）。

### 4.3 核心渲染、视角脱敏与格式化管线

#### 4.3.1 通知模板渲染与双通道投递时序图
```mermaid
sequenceDiagram
    autonumber
    participant Biz as 业务 Service / Adapter / Job
    participant Cache as EntityDisplayCacheService (30s 刻度)
    participant Renderer as renderNotificationTemplate (dream-core)
    participant Privacy as PrivacyGuard (template.privacy.ts)
    participant M4 as NotificationCenterService (enqueueInTx)
    participant Email as DeliveryNotificationEmailSender

    Biz->>Cache: 批量获取老师/学员/小班/班长展示名（非 1v1 家长调脱敏接口）
    Biz->>Renderer: renderNotificationTemplate(key, view, isGroupClass, payload)
    Renderer->>Privacy: sanitizePayloadForView(view, isGroupClass, payload)
    Note over Privacy: TEACHER 强制抹除金额/单价/小名<br/>MONITOR/ADMIN 强制抹除小名<br/>PARENT(小班) 强制抹除金额/同班人数/同学名
    Privacy-->>Renderer: sanitizedPayload
    Renderer->>Renderer: 加载 zh-CN.json & en-US.json，插值并静默移除空要点
    Renderer-->>Biz: { titleZh, titleEn, summaryZh, summaryEn, bodyZh, bodyEn, emailSubjectZh, emailSubjectEn, actionLabelZh, actionLabelEn }
    Biz->>M4: enqueueInTx(client, items) （同事务原子落盘）
    Note over Biz,M4: 主业务事务 COMMIT
    Biz->>M4: flushPostCommit(handle)
    M4->>Email: sendNotificationEmail(id, accountId) （fire-and-forget）
    Email->>Email: buildNotificationEmailContent(record) （解析加粗/要点 + 应用指引 + Dream 团队落款）
```

#### 4.3.2 强类型模板契约与脱敏守卫定义
```ts
// dream-core/src/modules/notification/templates/template.types.ts
export interface ScheduleDisplayInput {
  mode: 'SINGLE_OR_FEW' | 'WEEKLY_RECURRING' | 'IRREGULAR_MULTI';
  /** e.g. [{ lessonDate: '2026-12-20', startAt: '10:00', endAt: '10:30' }] */
  slots?: Array<{ lessonDate: string; startAt: string; endAt?: string }>;
  /** 0 (Sun) - 6 (Sat) for weekly recurring */
  weekday?: number;
  slotStartAt?: string;
  slotEndAt?: string;
  firstLessonDate?: string;
  lastLessonDate?: string;
  totalLessons?: number;
}

export interface PriceDisplayInput {
  tierPoints?: number | null;
  totalLessons?: number | null;
  totalPoints?: number | null;
  cashDuePoints?: number | null;
  isFullyPrePooled?: boolean;
}

export interface StudentDisplayInput {
  canonicalEnglishName: string;
  /** Optional pet name; physically stripped unless businessView === 'PARENT' && !isGroupClass */
  petName?: string | null;
}

export interface RenderNotificationInput<K extends NotificationTemplateKey = NotificationTemplateKey> {
  templateKey: K;
  businessView: BusinessView;
  isGroupClass?: boolean;
  payload: NotificationTemplatePayloadMap[K];
}
```

**视角脱敏守卫规则 (`sanitizePayloadForView`)**：
1. `businessView === 'TEACHER'`：
   - 物理置空 `price`、`tierPoints`、`totalPoints`、`cashDuePoints`、`unitPrice` 等全部财务字段；
   - 将所有 `StudentDisplayInput.petName` 强制置为 `undefined`，仅保留 `canonicalEnglishName`。
2. `businessView ∈ {'MONITOR', 'GROUP_MASTER', 'ADMIN'}`：
   - 将所有 `StudentDisplayInput.petName` 强制置为 `undefined`，仅保留 `canonicalEnglishName`。
3. `businessView === 'PARENT' && isGroupClass === true`：
   - 物理置空全部财务字段（`price` / `tierPoints` / `totalPoints`）；
   - 物理置空 `classSize` / `remainingSeats` / `otherStudents`（若存在多学员数组，仅保留当条接收家长名下自家孩子）。

**格式化规则 (`template.formatters.ts`)**：
- `formatLessonSchedule(input, locale)`：
  - `WEEKLY_RECURRING`：`每周六 10:00-10:30（首节 12/20，共 4 节）` / `Every Sat 10:00-10:30 (First lesson 12/20, 4 lessons total)`
  - `SINGLE_OR_FEW`（1–3 节）：`2026-12-20 周六 10:00-10:30` / `Sat 2026-12-20 10:00-10:30`（多节以 `、` / `, ` 连接）
  - `IRREGULAR_MULTI`（>3 节）：`2026-12-20 10:00-10:30 等（末节 01/15，共 6 节）` / `2026-12-20 10:00-10:30 etc. (Last 01/15, 6 lessons total)`
- `formatPricePoints(input, locale)`：
  - 1v1 续费/订单：`18 积分/节 × 4 节，共 72 积分` / `18 pts/lesson × 4 lessons, 72 pts total`（缺单价时自动降级为 `共 72 积分` / `72 pts total`）
  - 周转账单：待上交 `总计 360 积分，待上交 180 积分` / 全额预入池 `总计 360 积分，待上交 0 积分（已全额预入池）`
- **静默省略空要点**：每个模板在 JSON 中声明 `lead`（1 句结论）与 `bullets: Array<{ key, label, expr }>`；渲染器逐条求值，若表达式引用变量为空/undefined/被脱敏裁剪，**整条要点静默跳过**，绝不输出 `-`、`null` 或 `待定`。
- **折叠态摘要截断**：`summaryZh` ≤ 60 字符、`summaryEn` ≤ 140 字符（超长安全截断加 `…`，仍严格满足 `NotificationDispatchItemSchema` `max(200)` 校验）。

---

### 4.4 8 大业务模块全量模板 Key 清单与上下文补齐方案

以下列出全站 10 个现有通知生产文件的改造清单、对应 `NotificationTemplateKey` 及需通过既有只读 Mapper 补齐的缺失字段（不新增 SQL 表，仅复用现有 Mapper 方法）：

| 模块 | 现有生产文件 | 新增模板 Key (`NotificationTemplateKey`) | 需补齐的业务上下文与数据来源（既有 Mapper） | 脱敏与去技术化改造点 |
|---|---|---|---|---|
| **M1B 老师档期/调价** | `dream-core/src/modules/teacher/TeacherService.ts` | `M1B_WEEKLY_TEMPLATE_CONFLICT`<br>`M1B_PRICE_CHANGE_SCHEDULED`<br>`M1B_PRICE_CHANGE_APPLIED` | 补齐：受影响固定周几时段摘要（从 `matchingOccupancies` 聚合）、家长侧自家孩子 `canonicalEnglishName`（`studentProfileMapper.findByIds`） | 替换当前 `titleZh === titleEn` 纯英文硬编码为双语 JSON 模板；老师视角禁财务/小名 |
| **M1C 小班解散** | `dream-core/src/modules/workflows/ClassDissolveWorkflow.ts` | `M1C_CLASS_DISSOLVED_ADMIN`<br>`M1C_CLASS_DISSOLVED_TEACHER`<br>`M1C_CLASS_DISSOLVED_SUB`<br>`M1C_CLASS_DISSOLVED_PARENT` | 补齐：原固定上课时间段（从 `scheduledBefore` 首节推导 `WEEKLY_RECURRING`）、释放/取消节数 | 替换纯英文硬编码；移除正文内 `(ID: ${classId})`；小班家长视角严格零金额/零同班人数与姓名 |
| **M2A 自动续费** | `dream-core/src/modules/orders/AutoRenewalNotificationAdapter.ts` | `M2A_RENEWAL_FIRST_BILL`、`ZERO_FREE_WEEKS`、`T24H_REMINDER`、`GROUP_T48H_REMINDER`、`PROOF_PENDING_URGENT`、`OVERDUE_RELEASED`、`SKIPPED_RESIGNATION`、`SKIPPED_HANDOVER_FROZEN`、`SKIPPED_NO_EFFECTIVE_TIER`、`GROUP_RENEWAL_PAUSED`、`RENEWAL_UPDATED`、`PARENT_REQUEST`、`PARTIAL_WEEKS_SKIPPED`、`PARENT_PROOF_UPLOADED`、`PARENT_DECLINED`、`PROOF_REJECTED` | 补齐：通过注入的 `courseOrderMapper` + `studentProfileMapper` + `teacherProfileMapper`（新增 DI 选填依赖）+ `classMapper` + `timeslotMapper`（查订单下 `HOLD`/固定位课次）一次性加载：学员 `canonicalEnglishName`（1v1 家长附 `petName`）、老师 `displayName`、时间段（周几时段+首节+总节数）、`unitPricePoints`/`totalLessons`/`totalPoints`、截止时间与驳回原因 | 消除 `AutoRenewalNotificationAdapter.ts` 中所有硬编码中文及 `PARTIAL_WEEKS_SKIPPED` 英文填中文字段问题 |
| **M2A 代清退** | `dream-core/src/modules/orders/CreditDeductionService.ts` | `M2A_ADMIN_FALLBACK_DEDUCTION_ADMIN`<br>`M2A_ADMIN_FALLBACK_DEDUCTION_MONITOR` | 已有 `studentNickname`、`holderDisplayName`、`totalLessons`、`totalPoints`、`financeRemark`；补齐单节价位（`totalPoints / totalLessons` 可整除时展示） | 替换纯英文硬编码；去除 `deduction.id` 裸露，改为标准单号展示 |
| **M2B/M5A 异常退款协同** | `dream-core/src/modules/settlement/AnomalyRefundService.ts` | `M2B_ANOMALY_REFUND_COLLAB` | 补齐：通过既有 `studentProfileMapper` / `teacherProfileMapper` 反查学员 `canonicalEnglishName`、老师 `displayName` 及原课次 `lessonDate`/`slotStartAt`-`slotEndAt`；将 `data.responsibility` 枚举映射为双语字典词 | 彻底移除 `ts.id`、`replacementId` 与原始英文枚举 |
| **M3B 考勤/请假/代课/换人** | `dream-backend/src/adapters/m4AttendanceNotification.adapter.ts` | `M3B_ATTENDANCE_EXCEPTION`、`ANOMALY_REFUND_UNATTENDED`、`ONE_STEP_SUBSTITUTION`、`ONE_STEP_LEAVE_ONLY`、`ASSIGN_SUBSTITUTION`、`REVOKE_SUBSTITUTION`、`TIMEOUT_RELEASE`、`PARENT_PENDING_RELEASE`、`ONE_ON_ONE_LEAVE`、`SAME_TEACHER_MOVE`、`CHANGE_STUDENT`、`TEACHER_LEAVE`、`TEACHER_LEAVE_RESUME`、`GROUP_PAUSE` | 补齐：在 `buildDispatchItems` 前批量反查 `studentProfileMapper.findByIds`、`teacherProfileMapper.findByIds`（原老师 + 代课老师）、`classMapper.findById`；挪位事件读取 `payload.oldSlot` / `newSlot`；换人事件读取原/新学员 `canonicalEnglishName` | **彻底移除 `（${event.eventType}）` 英文枚举透出**；保留既有 `sanitizeNoteExcerpt` 脱敏摘要；严格按接收视角裁剪金额与小名 |
| **M3D 排课/冲突/撤排** | `dream-backend/src/adapters/schedulingNotification.adapter.ts` | `M3D_SCHEDULE_COMPLETED`、`M3D_CROSS_GROUP_NOTICE`、`M3D_GROUP_MAKEUP_PARENT`、`M3D_RENEWAL_REPLACED`、`M3D_SCHEDULE_CONFLICT_MONITOR`、`M3D_SCHEDULE_CONFLICT_PARENT`、`M3D_TIMESLOT_UNSCHEDULED` | 补齐：反查 `classMapper.findById` 取 `className`（替代 `params.classId`）、`studentProfileMapper.findById` 取 `canonicalEnglishName`、`teacherProfileMapper.findById` 取 `displayName`；将 `params.mode` 映射为双语课型词（固定位/临时课/试课/小班补课）；透传时间段摘要与总节数 | **彻底移除 `params.batchId`、`params.classId`、`params.timeslotId`、`params.mode` 英文枚举**；小班冲突家长视角仅展示自家孩子冲突项 |
| **M5A 周转账归集** | `dream-worker/src/jobs/weeklyTransferRemind.ts`<br>`dream-core/src/modules/settlement/TransferCollectionService.ts` | `M5A_WEEKLY_TRANSFER_REMIND`、`M5A_WEEKLY_TRANSFER_PREPOOLED`、`M5A_TRANSFER_PROXY_SUBMITTED`、`M5A_TRANSFER_REJECTED` | 补齐：从 `TransferOrderRecord` 直接读取 `isoWeekCode`（转周次日期区间）、`orderNo`、`totalPoints`、`cashDuePoints`；代交场景补查持有人与代交管理员显示名；驳回场景带入 `data.reason` | 替换 `TransferCollectionService` 纯英文硬编码为双语 JSON 模板；统一术语为`打款凭证` |
| **M5B 周结课酬** | `dream-core/src/modules/settlement/TeacherSalaryService.ts` | `M5B_SALARY_DRAFT_READY`、`M5B_SALARY_DRAFT_ZERO_ANOMALY`、`M5B_SALARY_PAID`、`M5B_SALARY_PAYOUT_WARNING` | 已有 `isoWeekCode`、`reportNo`、`actualAttendanceTotalCount`、`payoutSettlementTotalCount`、`adjustments`、`warningMessage`；补齐周次起止日期区间 | 替换纯英文硬编码为双语模板（**老师视角英文在前、中文在后**）；物理禁止透出任何内部单价/金额 |

> **性能约束**：通知组装中的实体展示名反查统一优先经 `EntityDisplayCacheService`（30s 刻度按缺失 Key 批量回源，避免重复连表与 N+1 查询）；事务内课次/订单明细查询继续复用主事务 `PoolClient`；非事务异步适配器保持既有 `try/catch` 隔离。

---

### 4.5 轻量化标记子集存储与双端渲染设计

#### 4.5.1 极简安全标记子集约定与纯函数解析器 (`parseNotificationBody.ts`)
在 `body_zh` / `body_en` 中采用极简纯文本标记，兼顾人类可读性、历史兼容与零 XSS：
- 第 1 行：核心结论（支持 `**加粗**`）。
- 后续以 `- ` 开头的行：轻量化要点列表项（每行支持 `**加粗**`）。
- 历史纯文本（不含 `- ` 行或不含 `**`）：解析为纯 `lead` 段落数组，与现网展示 100% 一致。

```ts
// dream-core/src/modules/notification/parseNotificationBody.ts
export interface NotificationTextSpan {
  text: string;
  bold: boolean;
}

export interface ParsedNotificationBody {
  paragraphs: NotificationTextSpan[][];
  bullets: NotificationTextSpan[][];
}

export function parseInlineBold(line: string): NotificationTextSpan[] {
  // Splits on **...** without regex catastrophic backtracking; unmatched ** stays literal text.
  const segments = line.split(/\*\*([^*]+)\*\*/g);
  const spans: NotificationTextSpan[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (!segments[i]) continue;
    spans.push({ text: segments[i], bold: i % 2 === 1 });
  }
  return spans;
}

export function parseNotificationBody(raw: string): ParsedNotificationBody {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const paragraphs: NotificationTextSpan[][] = [];
  const bullets: NotificationTextSpan[][] = [];
  for (const line of lines) {
    if (line.startsWith('- ')) {
      bullets.push(parseInlineBold(line.slice(2).trim()));
    } else {
      paragraphs.push(parseInlineBold(line));
    }
  }
  return { paragraphs, bullets };
}
```

#### 4.5.2 前端渲染 (`dream-frontend/src/views/shared/NotificationsView.vue`)
- **严格零 `v-html`、100% Tailwind CSS**：前端复用同等纯函数（由 `@topeetop/dream-core` 导出或前端轻量工具函数对齐），将 `item.orderedParagraphs[0]` 与 `item.orderedParagraphs[1]` 分别渲染为：
  - 结论段落：`<p class="text-[14px] font-medium leading-relaxed text-slate-700">`，其中 `span.bold === true` 渲染为 `<strong class="font-bold text-slate-900">`；
  - 要点列表：`<ul class="mt-2 space-y-1.5 pl-4 list-disc text-[13px] leading-relaxed text-slate-700">`，每项 `<li>` 内按 `spans` 渲染加粗关键值。
- 折叠态继续展示 `primarySummary(item)` 单行截断文本（现已包含人物 + 时间段/金额高密度信息）。

#### 4.5.3 Email 同源渲染与 Dream 团队落款 (`buildNotificationEmailContent.ts`)
- 保持 `buildNotificationEmailContent(record: NotificationRecord)` 函数签名完全向后兼容，返回 `{ subject, html, text }`；**不引入 `APP_PUBLIC_URL`，不生成任何网页链接或按钮**。
- **HTML 结构**：
  1. 顶部标签微徽标（取 `CONTROLLED_TAG_REGISTRY[record.controlledTag]` 对应主语言标签）；
  2. 主语言区（`TEACHER` 英文在前，其余中文在前）：结论 `<p>` + 要点 `<ul><li>`（先 `escapeHtml` 再对 `bold` 片段包 `<strong style="color:#0f172a;">`）；
  3. 细分隔线 `<hr>` + 第二语言等价区；
  4. **应用打开指引区**（浅灰圆角提示块，无链接）：
     - 中文优先：`请打开 Dream 应用查看并处理。` / `Please open the Dream app to view and handle this.`
     - 英文优先：`Please open the Dream app to view and handle this.` / `请打开 Dream 应用查看并处理。`
  5. **Dream 团队双语落款区**：
     - 中文优先：`Dream 团队` / `The Dream Team`
     - 英文优先：`The Dream Team` / `Dream 团队`
- **Plain-Text (`text`) 版本**：同步输出去除 `**` 后的可读纯文本结论、`- ` 要点、应用打开指引与 Dream 团队落款，确保纯文本邮件客户端阅读体验一致。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响面 | 缓解措施 |
|---|---|---|
| **1. `zh-CN.json` 与 `en-US.json` 键名或占位符漂移** | 运行期某语言缺失文案或渲染出未替换占位符 `{{var}}` | 在 `dream-core` 增加强制单测：扫描全部 `NotificationTemplateKey`，断言 `zh-CN.json` 与 `en-US.json` Key 100% 双向一致、所有占位符均属于对应 Payload 类型、渲染结果绝不含 `{{` / `}}` 或 `undefined` |
| **2. 新增 Mapper 反查引入 N+1 或拖慢主事务** | 批量排课、小班解散或周结算事务耗时上升 | 所有上下文补全统一使用 `findByIds` 批量查询并做本地 `Map` 缓存；复用主事务 `PoolClient`；对非事务内异步适配器（`schedulingNotification.adapter.ts`、`m4AttendanceNotification.adapter.ts`）保持既有 `try/catch` 隔离，不反向阻断主业务 |
| **3. 敏感字段误传入老师/小班家长视角** | 违背财务/隐私红线（PRD AC-05/06/07） | 在 `template.privacy.ts` 实现强制拦截守卫（无论调用方是否误传金额或 `petName`，渲染前物理置空），并编写针对全量模板 × 5 种视角的脱敏回归矩阵单测 |
| **4. 混淆/构建产物找不到 JSON 词典** | 生产 `esbuild` + `javascript-obfuscator` 构建后运行时报模块缺失 | 采用静态 ES `import` 导入 JSON（`resolveJsonModule: true`），由 `tsc` 与 `esbuild --bundle` 内联进构建产物，构建后跑 `npm run build` 冒烟验证；严禁运行时 `fs.readFileSync` |
| **5. `dream-core` 修改后下游依赖未同步** | `dream-backend` / `dream-worker` 消费旧版 `@topeetop/dream-core` | 交付前强制执行 `npm run core:check` 与 `npm run core:sync` 同步版本号与 `package-lock.json` |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

### 6.1 分阶段实施拆解（建议走 `subagent-driven-development`）
1. **Task 1 — `dream-core` 模板底座与 Email 渲染器**：
   - 新增 `templates/`（类型契约、格式化工具、脱敏守卫、渲染器、`zh-CN.json`、`en-US.json`）与 `parseNotificationBody.ts`；
   - 升级 `buildNotificationEmailContent.ts`（加粗/要点 HTML、应用打开指引、Dream 团队双语落款、无链接）；
   - 补齐模板引擎与脱敏守卫单元测试。
2. **Task 2 — `dream-core` 内部 6 个生产者迁移**：
   - 改造 `AutoRenewalNotificationAdapter.ts`、`CreditDeductionService.ts`、`ClassDissolveWorkflow.ts`、`TeacherService.ts`、`AnomalyRefundService.ts`、`TransferCollectionService.ts`、`TeacherSalaryService.ts`；
   - 更新对应既有单测断言，验证字段补齐与中英双语完整性。
3. **Task 3 — `dream-backend` 与 `dream-worker` 生产者迁移**：
   - 改造 `schedulingNotification.adapter.ts`、`m4AttendanceNotification.adapter.ts`、`weeklyTransferRemind.ts`；
   - 补全只读 Mapper 批量反查与单测回归；执行 `npm run core:sync`。
4. **Task 4 — `dream-frontend` 站内渲染升级与全链路验证**：
   - 改造 `NotificationsView.vue` 接入 `parseNotificationBody`（100% Tailwind、零 `v-html`），验证历史纯文本与新要点列表均清晰呈现；
   - 执行全量测试、构建与 UI 审计门禁。

### 6.2 自动化验证命令与测试矩阵
- **单测与构建**：
  ```bash
  npm test --workspace=@topeetop/dream-core
  npm test --workspace=@topeetop/dream-backend
  npm test --workspace=@topeetop/dream-worker
  npm run build --workspace=@topeetop/dream-core
  npm run build --workspace=@topeetop/dream-backend
  npm run build --workspace=@topeetop/dream-worker
  npm run build --workspace=@topeetop/dream-frontend
  npm run audit:ui --workspace=@topeetop/dream-frontend
  ```
- **核心必测断言清单**：
  1. **字典完整性测试**：`zh-CN.json` 与 `en-US.json` Key 集合完全一致；中文模板无纯英文兜底；无任何 `GLOSSARY §5` 禁用词。
  2. **隐私红线测试**：对 `TEACHER` 视角传入 `price`/`petName` 时输出严格不含金额与小名；对 `PARENT` (`isGroupClass=true`) 传入金额/同学名时严格拦截；对 `MONITOR`/`ADMIN` 传入 `petName` 时严格剥离。
  3. **去技术化与空值省略测试**：全量模板渲染输出不含 `undefined`、`null`、`{{`、`}}`、原始英文枚举或 `-` 空要点行。
  4. **XSS 与历史兼容测试**：`parseNotificationBody` 与 `buildNotificationEmailContent` 面对 `<script>`、`<table>`、未闭合 `**`、历史纯文本均安全转义且正常渲染；Email 输出不含 `<a href` 页面链接，必含应用打开指引与 `Dream 团队` / `The Dream Team` 落款。

---

## 7. 生产就绪性 (Production Readiness · 安全 / 监控 / 回滚)

### 7.1 安全与权限合规自检（9 项强制基线）
| 序号 | 安全基线 | 本模块落实情况 |
|---|---|---|
| 1 | IDOR 物理隔离 | 仅优化通知内容组装与展示，不修改 `NotificationsController` 鉴权与 `account_id = request.user.id` 物理过滤 |
| 2 | 高危操作二次验活 | 不涉及新增高危写接口；上游各业务 Service 既有 `verifyActiveAccount` 保持不变 |
| 3 | 并发与防重放 | 沿用 `NotificationCenterService.enqueueInTx` 同事务落盘与 `dedupKey` / 60s 内容哈希防重 |
| 4 | 测试后门严控 | 不引入任何测试 Header 或后门 |
| 5 | 敏感信息 API 与端侧脱敏 | `template.privacy.ts` 在落库前完成视角脱敏裁剪，绝不将越权金额/小名写入 `dream.notifications` |
| 6 | 敏感文件鉴权访问 | 不涉及文件上传/读取链接 |
| 7 | 账号反查管理员独占 | 不涉及新增账号反查接口 |
| 8 | DB 迁移版本与联调门禁 | **零 DB 迁移**（无 `migration_vxxx.sql` 新增） |
| 9 | 前端弹窗报错隔离与选人契约 | 不涉及表单弹窗或人员选择器 |

### 7.2 可观测性与回滚预案
- **可观测性**：若模板渲染阶段出现非预期入参异常，记录结构化告警日志（含 `templateKey`、`businessView`、`traceId`，脱敏所有 PII）；邮件发送失败继续沿用 `DeliveryNotificationEmailSender` 既有 fire-and-forget 告警，不阻断主业务事务。
- **零风险回滚**：因无任何数据库 Schema 变更且历史消息与新格式双向兼容，若发布后发现文案或样式问题，可直接回滚应用版本镜像，历史及新产生消息均无需数据修复。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

| 检查项 | 规范依据 | 合规状态 | 说明 |
|---|---|---|---|
| 无私自替换官方技术选型 | `TDD_STANDARDS.md §2` | ✅ 通过 | 沿用 Fastify/Zod、PostgreSQL `DatabaseService`、`@topeetop/delivery-client`、Vue 3 + 100% Tailwind |
| `dream-core` `.ts` 源码零中文 | `CODING_STANDARDS.md §4` & `GEMINI.md §1` | ✅ 通过 | 双语模板全部外置至 `locales/zh-CN.json` 与 `locales/en-US.json`，`.ts` 零中文硬编码 |
| SQL 仅在 `dream-core` `*Mapper`、显式 `dream.` 前缀 | `GEMINI.md §1` | ✅ 通过 | 零新增 SQL，仅 DI 复用既有只读 Mapper |
| 零 `v-html`、零手写 CSS / `<style>` | `DESIGN.md §4.2` | ✅ 通过 | 前端纯函数解析 + 100% Tailwind 渲染，收尾执行 `audit:ui` |
| 无进程内定时器 / `node-cron` | `TDD_STANDARDS.md §2.2` | ✅ 通过 | 无定时器，沿用既有同步事务落盘与异步直发 |
| 历史通知不可变、无 DB 迁移风险 | `M4 PRD §4.3` & `M4B PRD §4.4` | ✅ 通过 | 零迁移，仅对上线后新事件生效 |
| 跨包版本联动门禁 | `GEMINI.md §3` | ✅ 通过 | 实施阶段显式纳入 `npm run core:check` / `npm run core:sync` |

---

## 9. 已拍板技术决策记录 (Confirmed Decisions)
1. **集中式模板资产**：采用 `dream-core` 强类型 TypeScript 模板引擎 + 独立双语 JSON 词典（`zh-CN.json` / `en-US.json`），零 `.ts` 中文、编译期强校验。
2. **正文格式与存储**：零 DB 迁移，复用 `body_zh` / `body_en` 存极简安全标记子集（首行结论 + `- ` 要点 + `**加粗**`），前后端纯函数安全渲染，天然向下兼容历史纯文本。
3. **Email 底部指引与落款**：Email **不放置任何页面链接或按钮**（规避 iOS 主屏 PWA 与 Safari 登录态隔离割裂），统一在正文下方附双语应用打开指引 + `Dream 团队` / `The Dream Team` 落款。
