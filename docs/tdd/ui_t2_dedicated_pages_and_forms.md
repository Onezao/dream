/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — 单据详情页去弹窗化与重度表单独立页改造 (UI-T2)

| 文档属性 | 内容 |
| :--- | :--- |
| **文档编号** | `TDD-UI-T2` |
| **对应 PRD** | [ui_t2_dedicated_pages_and_forms.md](../prd/ui_t2_dedicated_pages_and_forms.md)（`PRD-UI-T2`） |
| **关联模块** | `dream-core` / `dream-backend` / `dream-frontend`（M1A、M1B、M1C、M1E、M2A、M2B） |
| **文档状态** | **V2 已封板（经 Strategy Red-Team 审校定稿，待实施）** |
| **创建与更新日期** | 2027-01-02 |
| **数据库迁移** | **无（Zero DB Migration）**——纯前端页面架构升级 + 少量只读单条详情 API 补齐 |

---

## 1. 背景与上下文 (Context)

Dream 平台在 [DESIGN.md](../../DESIGN.md) §8.2 中确立了 **独立全屏页 (Dedicated Page) / 底部滑出抽屉 (Bottom Sheet) / 居中轻量弹窗 (Modal)** 三分法容器边界。目前 M2A 购课单详情、M5A 班长周转账单详情与 M5B 老师课酬单详情均已独立页化，但剩余 **2 个重度详情/台账**（M2B 退款单详情、M1C 小班运营台账）与 **6 组重度多字段表单/子台账**（F1–F6）仍承载在列表页的 `DreamBottomSheet` 抽屉中。

本 TDD 为 `PRD-UI-T2` 提供全栈技术架构方案，重点解决：
1. 新增独立页面的**双轨制路由拓扑、角色隔离与异步分包**；
2. 新建提交后直达详情页的**防循环历史栈替换与唯一顶栏返回兜底**；
3. 重度表单页的**统一未保存变更离开拦截（含顶栏返回与浏览器物理后退）**；
4. 支撑独立详情页与编辑页直链访问所需的**4 个只读单条详情 API 补齐**（杜绝前端拉全表过滤与 403/404 语义失真）。

---

## 2. 问题定义与改造动机 (Problem Statement & Motivation)

1. **交互容器越界与巨石视图膨胀**：
   - 现有列表视图（如购课单列表、老师名录、学员列表、小班管理、课件库）同时内嵌完整列表检索与多套重度新增/编辑/子台账抽屉，单文件高达 1,500–2,700 行，不仅违反 `CODING_STANDARDS.md §8.3` 零巨石组件规范，还在 390px 移动端形成“底部抽屉内再弹 `DreamDrawerSelect` 选人抽屉”的深层叠加与误滑关闭丢数据风险。
2. **直链不可达与单条查询契约缺失**：
   - M2B 退款单虽已有 `GET /orders/deductions/:id` 自包含详情接口，但前端尚未分配独立路由；
   - M1C 小班、M1B 老师档案（编辑态）与 M1E 课件（编辑态/级别管理页）目前仅有全量列表接口，缺乏按 `id` 读取单条记录的后端端点，导致深链刷新无法高效加载，也无法精准返回 `403 FORBIDDEN` 或 `404 NOT_FOUND`。
3. **返回栈闭环缺失**：
   - 若新建表单提交成功后仅做普通 `push` 跳转详情页，用户点击顶栏 `< 返回` 或浏览器后退会退回刚提交过的新建表单页，易引发重复提交或迷失感。

---

## 3. 范围界定 (Scope)

### 3.1 本期范围内 (In Scope)
- **后端（`dream-core` + `dream-backend`）**：
  - 补齐 4 个只读单条详情查询能力（复用现有 Mapper 与权限守卫，零新增表/字段/索引）：
    1. `GET /api/dream/v1/classes/:id`（小班单条详情，管理员/班长）
    2. `GET /api/dream/v1/coursewares/:id`（课件单条详情，管理员）
    3. `GET /api/dream/v1/admin/teachers/:id`（管理员视角单条老师档案）
    4. `GET /api/dream/v1/monitor/teachers/:id`（班长视角单条老师档案，含归属校验）
  - 校验既有 `GET /api/dream/v1/orders/deductions/:id` 权限守卫与返回字段完备性（无需改动契约）。
- **前端（`dream-frontend`）**：
  - 沉淀 2 项公共基础设施：① 统一表单未保存拦截机制（`useUnsavedChangesGuard`）；② 统一独立详情/编辑页空态与无权限错误兜底卡片组件（`DreamEntityErrorState`）。
  - 落地 8 项独立全屏页改造与对应动态分包路由：
    - 独立详情/台账页：M2B 退款单详情页、M1C 小班详情页、M1E 课件级别管理页；
    - 独立重度表单页：F1 新增购课单、F2 新增/编辑老师档案、F3 新增正式/试课学员、F4 新建/编辑小班、F5 课次划转、F6 新增/编辑课件。
  - 清理原列表页中下线的重度 `DreamBottomSheet` 抽屉及冗余表单状态，列表页仅保留列表检索与路由跳转入口（保留合规的轻量二次确认弹窗与 1–4 字段单步抽屉）。

### 3.2 本期范围外 (Out of Scope)
- 不涉及任何数据库表结构变更或迁移脚本；
- 不改变任何业务状态机、计价公式、核销算法、分账逻辑或角色权限矩阵；
- 不改造 `UI-T1`（全站按钮/筛选胶囊视觉统一）；
- 不改造 M3A 日历单元格抽屉、预排确认弹窗及全站 1–4 字段轻量操作抽屉；
- 不实现表单本地草稿持久化（刷新或关闭标签页后不恢复）；
- 不扩展 M2B 退款单写操作，不新增 M1C 小班详情页的老师端/家长端视图。

---

## 4. 技术架构与详细方案 (Technical Solution)

### 4.1 整体架构与数据流

```mermaid
flowchart LR
    subgraph Frontend["dream-frontend (Vue 3 + Vue Router + Tailwind)"]
        ListView["原列表页<br/>(仅检索 + 路由入口)"]
        DetailView["独立详情 / 子台账页<br/>(三段式骨架 + 唯一顶栏返回)"]
        FormView["独立分组白卡表单页<br/>(F1-F6 + 未保存拦截)"]
        Header["WorkspaceHeader<br/>(统一 onBack / history / backTo 兜底)"]
        Guard["useUnsavedChangesGuard<br/>(路由守卫 + 顶栏拦截)"]
    end

    subgraph Backend["dream-backend (Fastify + Zod)"]
        ExistingAPI["既有创建 / 更新 / 详情 / S3 预签名 API"]
        NewReadAPI["新增 4 个只读单条详情 API<br/>(classes/:id, coursewares/:id,<br/>admin|monitor/teachers/:id)"]
    end

    subgraph Core["dream-core"]
        Services["GroupClassService / CoursewareService / TeacherService"]
        Mappers["GroupClassMapper / CoursewareMapper / TeacherMapper"]
    end

    ListView -- "router.push" --> DetailView
    ListView -- "router.push" --> FormView
    FormView -- "新建成功 router.replace" --> DetailView
    FormView -- "编辑/流转成功 router.back" --> ListView
    FormView <--> Guard
    Header <--> Guard
    DetailView --> NewReadAPI
    DetailView --> ExistingAPI
    FormView --> NewReadAPI
    FormView --> ExistingAPI
    NewReadAPI --> Services --> Mappers
```

---

### 4.2 双轨制路由拓扑设计（对齐 `CODING_STANDARDS.md §8`）

严格遵循**角色前缀隔离 + 通用资产路由**双轨策略，全部新路由采用异步懒加载分包，并统一通过 `meta.allowedRoles`、`meta.activeTab` 与 `meta.backTo` 锁定权限、底栏隐藏（`showBottomTabs` 在存在 `meta.backTo` 时自动隐藏）与兜底返回地址：

| 业务模块 | 页面职责 | 路由路径设计 | 允许角色 (`allowedRoles`) | 兜底 `backTo` | 新建/提交后导航策略 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M2B 退款单** | 退款单只读详情页 | `/deductions/:id`（通用单据路由，与 `/orders/:id` 对齐） | `admin`, `monitor` | 按当前工作台动态解析 `/admin/deductions` 或 `/monitor/deductions` | 纯只读；切片条目可 `push` 至 `/orders/:orderId` |
| **M1C 小班** | 小班独立详情页 | `/admin/classes/:id`<br>`/monitor/classes/:id` | 各自对应角色 | `/admin/classes`<br>`/monitor/classes` | 成员/进度/归档/解散均原地刷新 |
| **F4 小班表单** | 新建 / 编辑小班 | `/admin/classes/new`、`/admin/classes/:id/edit`<br>`/monitor/classes/new`、`/monitor/classes/:id/edit` | 各自对应角色 | 列表页（新建）<br>详情页（编辑） | 新建：`replace` 至小班详情页<br>编辑：`back` 回详情页并刷新 |
| **F1 购课单** | 新增 / 编辑待确认购课单 | `/admin/orders/new`、`/admin/orders/:id/edit`<br>`/monitor/orders/new`、`/monitor/orders/:id/edit`（支持 `kind`/`classId`/`studentProfileId` 预填） | 各自对应角色 | `/admin/orders`<br>`/monitor/orders` | 新建：`replace` 至 `/orders/:newId`<br>编辑：`back` 回上一页并刷新 |
| **F5 课次划转** | 同账号课次划转 | `/admin/orders/transfer`<br>`/monitor/orders/transfer`（支持 `fromStudentId`/`toStudentId`/`sourceOrderId` 预填） | 各自对应角色 | `/admin/orders`<br>`/monitor/orders` | 提交：`back` 回上一页并刷新 |
| **F2 老师档案** | 新增 / 编辑老师档案 | `/admin/teachers/new`、`/admin/teachers/:id/edit`<br>`/monitor/teachers/new`、`/monitor/teachers/:id/edit` | 各自对应角色 | `/admin/teachers`<br>`/monitor/teachers` | 新建/编辑：`back` 回老师列表并刷新 |
| **F3 学员档案** | 新增正式学员（家长）<br>新增试课学员（管理/班长） | `/parent/students/new`（正式学员专属）<br>`/admin/students/new`、`/monitor/students/new`（试课学员专属） | 严格分角色隔离 | `/parent/students`<br>`/admin/students`<br>`/monitor/students` | 新建：`replace` 至 `/:role/students/:newId` |
| **F6 课件与级别** | 新增 / 编辑课件<br>课件级别管理页 | `/admin/coursewares/new`、`/admin/coursewares/:id/edit`<br>`/admin/coursewares/:id/levels` | `admin` | `/admin/coursewares` | 新建课件：`replace` 至 `/admin/coursewares/:newId/levels`<br>编辑课件：`back` 回课件列表 |

> **路由注册顺序与历史深链兼容约束**：
> 1. 同一前缀下静态段（`/new`、`/transfer`）必须声明在动态参数段（`/:id`）之前，避免 `new` 或 `transfer` 被误匹配为实体 ID；
> 2. 既有站内调用点须同步切换至新路由（首页快捷入口 `quickTiles` `/admin/orders?create=1` → `/admin/orders/new`；`OrderDeductionSheet` `openTransfer=1` → `/:role/orders/transfer`；`CalendarView` `editOrderId` → `/:role/orders/:id/edit`）；同时 `OrdersView` 保留对历史 query（`create=1` / `openTransfer=1` / `editOrderId`）的一次性 `router.replace` 兼容转发，防止旧书签或缓存断链。

---

### 4.3 导航流向与防循环返回机制

1. **新建直达详情不循环（History Replace）**：
   - 当 F1/F3/F4/F6 新建表单提交成功并拿到新实体 ID 后，先置表单 `isDirty = false`（解除未保存拦截），再调用 `router.replace(detailPath)` 替换历史栈中的新建表单页记录。
   - 结果：浏览器历史栈从 `[列表页, 新建页]` 变为 `[列表页, 详情页]`。用户在详情页点击唯一顶栏 `< 返回` 或物理后退键时，直接回到**列表页**，绝不退回空表单。
2. **直链进入详情页的返回列表兜底**：
   - `WorkspaceHeader.handleBack()` 现有优先级为：`pageHeaderStore.override.onBack` → 有效站内 `window.history.state.back` → `route.meta.backTo`。
   - 对通用单据路由 `/deductions/:id`（无固定角色前缀），在页面挂载时通过 `pageHeaderStore` 注入角色感知的兜底返回路径（`admin` → `/admin/deductions`，`monitor` → `/monitor/deductions`），同时复用既有历史栈逻辑；其余角色前缀路由直接由 `meta.backTo` 精准兜底。
   - 严禁在任何页面正文区域新增第二条返回按钮或面包屑（严格遵守 `DESIGN.md §8.3`）。

---

### 4.4 统一未保存变更拦截架构 (`useUnsavedChangesGuard`)

为避免 6 组独立表单各自手写重复且易漏的离开确认逻辑，抽象统一 Composable：

- **职责边界（基线快照对比模式，杜绝异步回填误判）**：
  1. 维护基于序列化基线的响应式脏状态（`isDirty = computed(() => !bypassed && serializeCurrent() !== baseline)`）：新建态在初始化完成时建立基线；编辑态（F1 编辑购课单、F2 编辑老师、F4 编辑小班、F6 编辑课件）在**服务端数据异步回填完毕后**显式调用 `resetBaseline()` 建立基线，确保“未人工改动或改完再改回原值”均不误弹提示；
  2. 注册 Vue Router `onBeforeRouteLeave` 守卫：当 `isDirty === true` 时挂起导航（返回 `Promise<boolean>`），唤起页内轻量居中 `DreamModal`（「当前内容尚未保存，离开将丢失已填信息」+【继续填写】/【确认离开】）；
  3. 用户点击【继续填写】→ resolve `false` 并关闭弹窗，所有已填数据原样保留；点击【确认离开】→ 解除标记并 resolve `true` 放行目标导航；
  4. 提交成功跳转前必须先调用 `markClean()` 同步置净，再执行 `router.replace` 或 `router.back()`，杜绝守卫与跳转竞态；
  5. 与 `WorkspaceHeader` 天然协同：顶栏 `< 返回`、浏览器物理返回或误点右上角通知铃铛均统一触发 `onBeforeRouteLeave`，无需维护两套状态机。
- **不绑定 `beforeunload` 持久化草稿**：遵循 PRD 范围外约定，不向 `localStorage`/`IndexedDB` 写入表单草稿，避免学员/老师敏感资料残留在端侧存储中。

---

### 4.5 后端只读单条详情 API 契约（零 DB 迁移）

所有新增端点均遵循 `CODING_STANDARDS.md §2–§4`（Fastify + Zod Fail-Fast 校验、Controller → Service → Mapper 分层、显式 `dream.` 前缀、英文 `ApiError` + 大写错误码、强制 IDOR 鉴权）：

| 接口路径 | 角色门禁 | 响应契约 | 错误码规范 |
| :--- | :--- | :--- | :--- |
| `GET /api/dream/v1/classes/:id` | `requireAnyRole(['admin', 'monitor'])` | 返回单个 `GroupClassListItemRecord`（与 `GET /classes` 单项聚合结构 100% 一致，含在班人数、进度、课次汇总与课件名） | 不存在或已软删：`404 CLASS_NOT_FOUND`；权限口径与 `GET /classes` 保持 100% 同源 |
| `GET /api/dream/v1/coursewares/:id` | `requireRole('admin')` | 返回单个 `CoursewareDto`（与 `GET /coursewares` 单项字段 100% 一致） | 不存在或已软删：`404 COURSEWARE_NOT_FOUND` |
| `GET /api/dream/v1/admin/teachers/:id` | `requireRole('admin')` | 返回单个 `TeacherProfileDto`（与 `GET /admin/teachers` 单项字段 100% 一致） | 不存在或已软删：`404 TEACHER_NOT_FOUND` |
| `GET /api/dream/v1/monitor/teachers/:id` | `requireRole('monitor')` | 返回单个 `TeacherProfileDto`（仅限当前班长名下老师） | 不存在：`404 TEACHER_NOT_FOUND`；非本人管辖老师：`403 FORBIDDEN` |

- **M2B 退款单详情复用核验**：现有 `GET /api/dream/v1/orders/deductions/:id` 已返回 `{ deduction, operatorName, studentNickname, className, slices, proofs }` 且内置管理员/班长归属鉴权，直接复用，**无后端改动**。
- **PWA 缓存层级约束**：所有新增单条详情与表单提交接口均归属 **L4 `NetworkOnly`**（不入 IndexedDB 离线写缓存），确保编辑表单始终基于服务端最新快照。

---

### 4.6 前端页面与组件分层方案

- **页面目录与代码瘦身**：
  - **独立详情/子台账页**：`DeductionDetailView`、`ClassDetailView`（**必须完整迁移进度备注的 `extractPrivacyConfirmWords` 隐私敏感词二次确认弹窗与 `confirmMatchedWords` 重试闭环**）、`CoursewareLevelsView`；
  - **独立表单页**：`OrderCreateView`（F1，兼容新建+预填+编辑待确认购课单）、`OrderTransferView`（F5，兼容预填）、`TeacherFormView`（F2，复用新增/编辑模式）、`StudentCreateView`（F3，严格按家长正式建档 vs 管理/班长试课建档隔离）、`ClassFormView`（F4，复用新增/编辑模式）、`CoursewareFormView`（F6，复用新增/编辑模式）。
  - 统一复用 `components/ui/` 组件（`DreamCard`、`DreamFormInput`、`DreamFormTextarea`、`DreamDrawerSelect`、`DreamButton`、`DreamModal`、`DreamImagePreviewModal`），严禁手写遮罩或 `<style>` 块。
  - **表单分组白卡骨架（`DESIGN.md §8.4`）**：浅灰画布 `bg-slate-50` + 分组白卡 + 序号圆标 + `16px` 防缩放输入框 + 吸底主 CTA 栏；F1 与 F5 附实时试算摘要卡。
  - **报错隔离**：字段级校验失败定位至首个错误字段下方内联显示；接口错误渲染在表单页顶部/对应区，不清空已填状态。
- **统一空态 / 无权限兜底组件 (`DreamEntityErrorState`)**：
  - 将接口返回的 `403 FORBIDDEN`、`404 *_NOT_FOUND` 或网络异常映射为统一的正文空/错误态卡片（图标 + 清晰中文/英文双语文案 + 主动作按钮【返回列表】），取代原列表页无意义的空白或静默跳走。
- **媒体上传与 S3 预签名复用**：
  - F1（凭证）、F2（老师头像/风采图/视频）、F3（学员头像/ClassIn 二维码）、F6（课件封面/级别样页）100% 复用现有 `api/staff.ts`、`api/classesCourseware.ts`、`api/file.ts` 的浏览器直传与压缩规则（头像 1:1 `256×256` WebP、风采图最大宽 `768px` WebP、凭证最大宽 `1024px` WebP、ClassIn 二维码豁免有损压缩）。

---

## 5. 风险识别与缓解措施 (Risks & Mitigations)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :--- | :---: | :--- |
| **R1：从原巨石列表页拆出重度表单时遗漏隐式联动逻辑**（如 F1 购课单学生验证摘要、F2 老师邮箱查验清空旧结果、F3 规范英文名查重与首字母拼接） | 高 | 中 | 拆迁前逐字段建立迁移核对表；将纯计算/校验逻辑抽离至可单测的 `utils/` 辅助模块，确保表单行为与既有测试 100% 等价 |
| **R2：新建提交后 `router.replace` 与未保存拦截守卫竞态** | 中 | 中 | 提交成功回调中先执行 `markClean()` 同步解除拦截，再触发 `router.replace`，并编写路由守卫单元测试覆盖“提交放行”与“脏态拦截”双路径 |
| **R3：班长角色通过直链拼接 URL 越权读取他方小班或老师详情** | 高 | 低 | 前后端双保险：前端路由守卫按 `allowedRoles` 拦截，后端 4 个新增只读接口在 Service 层严格复用 `monitorProfileId` 归属断言，越权必返 `403 FORBIDDEN` |
| **R4：既有列表页/其他模块对原抽屉的深度入口或单测断言失效** | 中 | 中 | 扫描全仓库对原抽屉入口或 query 参数的引用（如从学员详情跳去录单、从列表点编辑），统一切换为路由跳转并更新对应前端单测 |
| **R5：一次改动 8 个页面跨度较大，引发回归与审阅疲劳** | 中 | 高 | 严格按 4 个独立可验证的批次拆分 SDD 任务（详见 §6），每批次独立跑通单测、构建与 `audit:ui` |

---

## 6. 分阶段实施计划 (Implementation Plan)

采用**后端先行 → 公共底座 → 分批页面迁移与旧抽屉清理**的 4 阶段渐进交付策略（全部代码变更严格走 `subagent-driven-development` 实施 + 独立 Reviewer 复核）：

1. **阶段 1 · 后端只读单条详情 API 补齐（`dream-core` + `dream-backend`）**
   - 新增小班、课件、管理员老师、班长老师 4 个单条详情查询 Service 方法、Controller、Route 与前端 API 封装；
   - 补齐 `dream-core` 单元测试（含 IDOR 越权与不存在用例）与 `dream-backend` 路由集成测试。
2. **阶段 2 · 前端公共底座与详情页落地（M2B + M1C + F4）**
   - 实现 `useUnsavedChangesGuard` 与 `DreamEntityErrorState` 及对应单元测试；
   - 落地 **M2B 退款单详情页**（移除 `CreditDeductionsView` 详情抽屉）；
   - 落地 **M1C 小班独立详情页 + F4 新建/编辑小班页**（移除 `ClassManagementView` 3 个重度抽屉，保留轻量确认弹窗）。
3. **阶段 3 · 核心高频教务表单迁移（F1 + F5 + F3）**
   - 落地 **F1 新增购课单页 + F5 课次划转页**（移除 `OrdersView` 2 个重度抽屉，更新所有录单入口）；
   - 落地 **F3 新增正式/试课学员页**（移除 `StudentListView` 2 个新建抽屉）。
4. **阶段 4 · 师资与课件表单/台账迁移 + 全站收口（F2 + F6）**
   - 落地 **F2 新增/编辑老师档案页**（移除 `TeacherDirectoryView` 492 行表单抽屉）；
   - 落地 **F6 课件新建/编辑页 + 课件级别管理独立页**（移除 `CoursewareLibraryView` 2 个重度抽屉）；
   - 全量中英文 `vue-i18n` 文案对齐、390px 窄屏与 `audit:ui` 全检、全栈测试与构建收口。

---

## 7. 安全考量 (Security Considerations)

- **IDOR 与权限闭环**：所有新增后端单条详情端点均在 Service 层校验调用方角色与归属权（如班长仅能读取自己管辖的老师档案；M2B 退款单详情沿用既有归属校验），严禁仅靠前端路由隐藏做权限控制。
- **隐私脱敏一致**：小班详情页成员列表、M2B 退款单切片、F1/F5 表单涉及跨角色流水时，严格主显学员「规范英文名」，不暴露且不按「学员小名」检索。
- **零端侧敏感残留**：表单页不做 `localStorage` / `IndexedDB` 草稿缓存，防止共享设备残留邮箱、二维码或财务备注。
- **脱敏日志与参数校验**：新增路由参数 `:id` 经 Zod 严格校验长度与格式，日志不记录明文敏感凭证。

---

## 8. 测试与验收策略 (Testing Strategy)

- **后端单元测试（`dream-core`）**：采用 DI `mockDb` 覆盖 4 个新增单条查询方法的正常返回、不存在 `404`、软删除过滤及班长越权 `403` 分支。
- **后端集成测试（`dream-backend`）**：验证 4 个新增端点的角色门禁（家长/老师访问管理端点必返 `403`）、参数校验与响应结构。
- **前端单元测试（`dream-frontend`）**：
  - 覆盖 `useUnsavedChangesGuard`（编辑态异步回填 `resetBaseline` 不误判、脏态拦截、改回原值不拦截、继续填写保留、确认离开放行、提交成功 `markClean` 后 `replace` 无拦截）；
  - 覆盖 `ClassDetailView` 隐私敏感词二次确认重试闭环（`confirmMatchedWords`）、`OrdersView` 历史 query 兼容重定向与 `DreamEntityErrorState`（`403/404` 返回列表）。
- **静态与构建门禁**：
  - `dream-core` / `dream-backend` / `dream-frontend` 全量单测通过；
  - 三端 `build` 通过；
  - `npm run audit:ui --workspace=@topeetop/dream-frontend` 通过（100% Tailwind、零手写 `fixed inset-0`、零原生 `<select>`、零 `<style>` 块）。

---

## 9. 可观测性与监控 (Monitoring & Observability)

- **后端**：4 个新增只读端点自动接入既有 Fastify `@topeetop/telemetry-core` 结构化 JSON 请求日志（含 `trace_id`、状态码、耗时），可通过 `403`/`404` 状态码比率监控异常直链探测或前端参数拼错。
- **前端**：页面初始化拉取失败时通过统一错误态卡片展示明确业务错误码对应文案，并保留原始错误对象供开发调试，不吞没异常。

---

## 10. 回滚方案 (Rollback Plan)

- **无数据库状态耦合**：因本期零 DB 迁移且未变更任何已有写接口契约，前后端完全向后兼容。
- **前端一键回滚**：若某页面上线后发现严重交互问题，可直接回滚前端发布版本（或单路由切回原版本），已产生的业务数据（购课单、学员、老师、小班、课件）100% 兼容无损。
- **后端安全保留**：新增的 4 个只读 GET 端点为纯增量只读接口，即使前端回滚也无需同步回滚后端，零破坏性影响。

---

## 11. 备选方案对比 (Alternatives Considered)

| 备选方案 | 放弃原因 |
| :--- | :--- |
| **方案 B：不新增后端单条 GET，前端在独立页里拉取全量列表再按 `id` 过滤** | 无法区分 `403 无权限` 与 `404 不存在`；每次打开详情/编辑页都要拉整张表，增加 256MB 云函数内存峰值与网络延迟，违背直链语义 |
| **方案 C：仅把抽屉高度调大到 95% 伪装成全屏页，不拆独立路由** | 仍无专属 URL、无法分享直链、无法支持浏览器前进/后退，且无法解决巨石列表组件维护与“抽屉套抽屉”层级问题，直接违背 `DESIGN.md §8.2` |

---

## 12. 本地架构合规自检表 (TDD Standards Self-Check)

| 规范检查项 | 合规状态 | 说明 |
| :--- | :---: | :--- |
| 全栈选型严格遵循 `TDD_STANDARDS.md §2`（零私自替换） | ✅ | Vue 3 / Pinia / Vue Router / Tailwind / Fastify / Zod / DI Mapper / S3 预签名 |
| 严禁自建连接池、严禁跨包相对路径引用 | ✅ | 仅复用 `@topeetop/dream-core` 既有 `BaseMapper` 与 `DatabaseService` DI |
| 单 Schema `dream.` 与 12 位短 ID 规约 | ✅ | 零新表/新列，复用现有 `VARCHAR(12)` 主键与 `deleted_at IS NULL` 过滤 |
| 无定时内存缓存 / 严禁 `setInterval` / 异步遵循 TaskRelay | ✅ | 本期不引入新缓存或定时器 |
| 前端 100% Tailwind、复用 `components/ui/`、零原生 `<select>`、零手写遮罩 | ✅ | 明确约束通过 `audit:ui` 门禁 |
| 唯一顶栏返回位（`DESIGN.md §8.3`）与表单分组白卡（`§8.4`） | ✅ | 顶栏唯一 `< 返回` + `router.replace` 防循环，正文零第二返回栏 |
| 隐私脱敏与 IDOR 权限闭环（`TDD_STANDARDS.md §3`） | ✅ | 4 个只读接口全部 Service 层校验角色与归属，端侧零敏感草稿残留 |
| `dream-core` 零硬编码中文、统一英文 `ApiError` + 大写错误码 | ✅ | 新增错误码沿用 `CLASS_NOT_FOUND` / `COURSEWARE_NOT_FOUND` / `TEACHER_NOT_FOUND` / `FORBIDDEN` |
