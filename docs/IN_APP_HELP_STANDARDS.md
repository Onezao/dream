/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Dream 端内嵌入式帮助系统规范 (In-App Help Standards)

> **适用范围**：`dream-frontend` 顶部栏嵌入式角色帮助系统的架构维护、路由接入，以及后续所有业务模块 `.md` 帮助文档的撰写与自动化生成。

---

## 1. 总体架构与前端渲染方案

### 1.1 核心设计原则
1. **角色隔离与场景精准**：帮助入口统一嵌入全局顶部栏（`WorkspaceTopBar.vue` / `WorkspaceHeader.vue`）右侧 `?` 按钮，根据当前路由 `meta.helpKey`（或动态 `pageHeaderStore.override.helpKey`）与当前活跃工作台角色（`admin` / `monitor` / `teacher` / `parent`）精准加载对应 `.md` 文档。
2. **零 `v-html`、零自定义 CSS**：遵循 `DESIGN.md` §4.2 与 `ui-audit.mjs` 红线，采用 **「`.md` 源文件 → 纯 TS AST 解析器 → 原生 Vue + Tailwind 组件」** 渲染，严禁使用 `marked`/`markdown-it` + `v-html` 或引入外部 CSS。
3. **一镜到底平滑阅读（禁用内部 Tab 跳跃）**：复用 `DreamBottomSheet`（`body-tone="white"`），顶部提供轻量平滑滚动锚点，正文按 `## ` 二级标题顺次铺开，仅「常见问题」默认折叠，保证 390×812 手机端单手连续浏览体验。
4. **按需懒加载、PWA 缓存与语言回退**：通过 `import.meta.glob('../content/help/**/*.md', { query: '?raw', import: 'default' })` 将每份 `.md` 编译为独立带哈希的 chunk（由 Vite/Workbox `CacheFirst` 离线缓存并随发版自动更新），并在 `helpLoader.ts` 中使用会话级内存 `Map` 缓存已解析 AST；`localStorage` 仅存 1 字节的首次已读标记（`dream_help_seen_*`），严禁将 `.md` 或渲染 HTML 持久化到 `localStorage` 以防版本过期。英文缺失时自动回退中文并展示温和提示。

### 1.2 核心代码文件索引
- 类型定义：`dream-frontend/src/types/help.ts`
- Markdown AST 解析：`dream-frontend/src/utils/helpMarkdownParser.ts`
- Flowchart 子集解析：`dream-frontend/src/utils/helpFlowchartParser.ts`
- 懒加载与已读状态：`dream-frontend/src/utils/helpLoader.ts`
- 渲染组件：`dream-frontend/src/components/help/{PageHelpSheet,HelpBlockItem,HelpFlowchart,HelpInlineSpans}.vue`
- 顶部栏接入：`dream-frontend/src/components/WorkspaceHeader.vue`、`WorkspaceTopBar.vue`、`dream-frontend/src/stores/pageHeader.ts`

---

## 2. 页面覆盖范围与模块清单

### 2.1 不配置帮助的简单/基础页面
以下页面界面自解释性强，**不配置 `helpKey`**（顶部栏不显示 `?`）：
- 公开认证页：`/login`、`/register`、`/signup`、`/forgot-password`
- 账号与协议页：`/account/change-password`、`/account/change-email`、`/account/security`、`/policies`
- 通用导航/收件箱：`/profile`、`/notifications`

### 2.2 全站核心业务模块清单（按角色拆分）

| `helpKey` | 对应页面路由 | 需生成角色 | 溯源 PRD (`docs/prd/`) |
| :--- | :--- | :--- | :--- |
| `workspace-home` | `/{admin,monitor,teacher,parent}/home` | `admin`, `monitor`, `teacher`, `parent` | `m0_workspace_and_home.md` |
| `students` | `/{admin,monitor,teacher,parent}/students` | `admin`, `monitor`, `teacher`, `parent` | `m1a_student_profile.md` |
| `teachers` | `/{admin,monitor,parent}/teachers`、`/teacher/card`、`/admin/price-tiers` | `admin`, `monitor`, `teacher`, `parent` | `m1b_teacher_profile.md` |
| `monitors` | `/admin/monitors` | `admin` | `m0a_auth_and_account.md` |
| `classes` | `/{admin,monitor,teacher}/classes` | `admin`, `monitor`, `teacher` | `m1c_classes.md` |
| `coursewares` | `/{admin,teacher}/coursewares` | `admin`, `teacher` | `m1e_courseware.md` |
| `orders` | `/{admin,monitor,parent}/orders`、`/orders/:id`、`/{admin,monitor}/deductions`、`/parent/assets` *(可通过 `override.helpKey` 区分退款 Tab)* | `admin`, `monitor`, `parent` | `m2a_course_orders.md`、`m2b_refund_orders.md` |
| `calendar` | `/{admin,monitor,teacher,parent}/schedule`、`/calendar` | `admin`, `monitor`, `teacher`, `parent` | `m3a_calendar_grid.md` |
| `scheduling-availability` | `/scheduling/availability`、`/teacher/availability` | `admin`, `monitor`, `teacher`, `parent` | `m3d_course_scheduling.md` |
| `ops-todos` | `/{admin,monitor}/ops-todos` | `admin`, `monitor` | `m0_workspace_and_home.md` |
| `attendance-dispatch` *(已试点)* | `/dispatch/today`、`/{admin,monitor}/operation-records`、`/teacher/teaching-history` | `admin`, `monitor`, `teacher`, `parent` | `m3b_attendance_substitution.md` |
| `transfer-orders` | `/finance/transfer-orders*` | `admin`, `monitor` | `m5a_transfer_collection.md` |
| `salary-reports` | `/finance/salary-reports*` | `admin`, `teacher` | `m5b_weekly_settlement.md` |

---

## 3. `.md` 文件目录、语法与生成规范

### 3.1 目录与文件命名
固定存放路径：`dream-frontend/src/content/help/<locale>/<helpKey>/<role>.md`
- `<locale>`：`zh-CN`（必选）、`en-US`（按需补齐）
- `<role>`：`admin` | `monitor` | `teacher` | `parent`

### 3.2 Frontmatter 必填字段
每份 `.md` 顶部必须包含标准 YAML Frontmatter（`sourcePrd` 必须指向真实存在的 PRD 文件）：
```yaml
---
title: 模块名称指南
subtitle: 一句话概括当前角色在本页能做什么
role: monitor
sourcePrd: docs/prd/m3b_attendance_substitution.md
sourceSections: ["4.1", "4.5"]
---
```

### 3.3 四段式标准结构与零重复原则
正文统一使用以下 `## ` 二级标题分区（按实际需要裁剪，**各章节内容严禁重复**）：
1. **`## 业务流程`**：仅展示宏观流转与条件分流（使用受控 Mermaid `flowchart TD`）。
2. **`## 操作步骤`**：只写“点哪里、填什么、提交后怎样”，使用有序列表 `1. 2. 3.`，不堆砌规则解释。
3. **`## 业务规则`**：按具体业务场景分组（`### 1. ...`），遵循**表格与列表合理分工**：
   - 多维对比规则（时间窗权限矩阵、考勤/资金影响对照、状态颜色说明）→ **用紧凑 Markdown 表格**；
   - 单点边界与注意事项 → **用简洁无序列表**；
   - **明确协作出口（针对家长/老师端）**：凡当前角色无法自助完成的操作（如家长端 1v1 固定位排课/不足 24h 请假/划转，老师端排课/撤销代课/异常考勤纠偏等），必须明确列出**「哪些操作需要联系负责班长（或管理员）处理」**，让用户清楚知道找谁办；
   - **明确实体状态变化后的功能影响**：当核心实体发生状态流转（如学员归档、老师停用/预约离职、班长交接冻结、小班解散/归档、课件下架）时，必须在业务规则中注明**哪些功能会被禁用/拦截**以及**对存量排课/续费/绑定的联动影响**。
4. **`## 常见问题`**：使用 `### Q: 问题？` 编写（自动渲染为默认折叠手风琴），只写高频疑问或边界兜底，不复述上文已写明的规则。

### 3.4 受控扩展语法速查
1. **流程图（` ```mermaid `）**：
   - 使用 `flowchart TD`；
   - 节点标题与副说明用 `｜` 分隔：`A["主标题｜简短副说明"]`；
   - 条件判断节点用花括号：`B{"条件判断？"}`；
   - 分支连线用 `B -->|分支标签| C["..."]`（连线标签内**严禁出现 `[` 或 `]`**，需改用 `「G」` 等中文引号，确保原生 Mermaid 预览不报错；渲染器会自动将互斥分支渲染为缩进分组树，**严禁把互斥分支连成假顺序**）；
   - 回环连线（指向前序节点）自动识别为 `↺ 返回：[目标节点]`。
   - **禁止**在节点中使用冗余前缀（如 `[我]` / `[你来操作]`），因为抽屉顶部已有角色视角胶囊。
2. **管理员权限条件块**（仅 `admin.md` 按需使用）：
   - `:::master-admin` ... `:::`：仅永久主管理员可见；
   - `:::regular-admin` ... `:::`：仅普通管理员可见。
3. **语义提醒块**：支持 `> [!IMPORTANT]`、`> [!WARNING]`、`> [!TIP]`，全篇最多 1～2 条，避免视觉疲劳。

---

## 4. 从 PRD 提取业务规则与去技术化指南

生成新模块 `.md` 时，按以下步骤从 `docs/prd/m*.md` 与 `docs/BUSINESS_RULES.md` 提纯内容：

1. **精准抽取源**：
   - 从 PRD **§4（核心业务流程）** 抽取时间窗（如 `≥ 24 小时`、`< 3 小时`、`次日 02:00`）、数量限制与联动防呆；
   - 从 PRD **§6（验收标准 AC）** 与 **§8（约束条件）** 抽取按钮置灰条件、权限边界与状态锁定红线；
   - 将 PRD 中的状态转移矩阵/归属表转译为面向用户的「动作 → 影响」对照表。
2. **严格去技术化（对照 `docs/GLOSSARY.md` 与 `docs/USER_GUIDE_STANDARDS.md`）**：
   - **严禁出现**：`M0`–`M5E` 模块代号、裸露的 `TS`（必须写为**课次 / 节**）、内部状态枚举（如 `PENDING_PAYMENT`、`AUTO_RENEWAL`、`HOLD` 写为**预占**）、`stateDiagram-v2`、数据库表/字段名、`PRD`、`dream-worker` 等研发词汇。
   - **严格按角色裁剪（含兼任原则）**：只写当前角色直接操作或直接受影响的规则，不混入无关角色的后台逻辑；**特别注意：`admin.md` 必须包含对应模块的班长（`monitor`）日常经办职责与规则**（因平台管理员通常兼任班长职责），再叠加管理员专属的全平台统筹与审核/兜底权限。

---

## 5. 接入与验收检查清单

为新模块生成 `.md` 文档并接入路由后，必须执行以下校验：
1. 在 `dream-frontend/src/router/index.ts` 对应业务路由的 `meta` 中添加 `helpKey: '<module-key>'`（多 Tab 聚合页可通过 `pageHeaderStore.setOverride({ helpKey })` 动态覆盖）。
2. 运行内容与语法审计单测（校验 `sourcePrd` 存在性、流程图语法、禁用术语拦截）：
   ```bash
   npx --workspace=@topeetop/dream-frontend jest src/utils/__tests__/helpDocsAudit.test.ts
   ```
3. 运行前端构建与 UI 红线审计：
   ```bash
   APP_ENV=test npm run build --workspace=@topeetop/dream-frontend
   npm run audit:ui --workspace=@topeetop/dream-frontend
   ```
