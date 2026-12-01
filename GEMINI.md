# Dream (教务排班与分账管理系统) Project Guidelines (Local)

> **[MANDATORY] 强制合规指令**:
>
> 1. 在执行任何代码实现、数据库变更、视觉调整或架构重构前，**必须**阅读并严格遵循项目核心规范文档：
>    - **[UI 视觉与设计系统 (DESIGN.md)](./DESIGN.md)**
>    - **[工程与编码规范 (docs/CODING_STANDARDS.md)](./docs/CODING_STANDARDS.md)**
>    - **[核心业务规则与财务分账规约 (docs/BUSINESS_RULES.md)](./docs/BUSINESS_RULES.md)**
>    - **[业务规格基准 (docs/Prd-v5.md)](./docs/Prd-v5.md)**
> 2. 任务完成后，**必须**主动对照规范文档进行“架构审计自检”，确保 100% 符合工程标准、财务合规与架构红线。

---

## 1. 核心工程哲学与绝对红线 (Non-negotiable Rules)

- **物理隔离优先 (Workspace & Profile Isolation)**：
  - 管理员后台、班长工作台、家长工作台、教师课表四大角色工作台在导航、主题与功能上实施物理隔离，杜绝跨角色兼职误操作。
  - 家长端常驻多孩“全局档案切换器 (Profile Switcher)”，数据按学生档案联动下钻隔离。
- **Mapper 绝对隔离模型 (Data Access Isolation)**：
  - **所有 SQL 查询（SELECT/INSERT/UPDATE/DELETE）必须且只能写在 `dream-core` 的 `*Mapper` 文件中**。严禁在 Service 或 Controller 中编写任何 SQL。
  - **一表一 Mapper**：单表的写操作（Create, Update, Delete）必须且只能归属于对应的表 Mapper。
  - **BaseMapper 与依赖注入 (DI)**：所有 Mapper 必须继承 `BaseMapper`，构造函数统一支持注入 `DatabaseService` (`constructor(db?: DatabaseService)`)。单测必须使用 DI 传入 `mockDb` 进行白盒测试，严禁模块级劫持连接。
- **底层基建复用与零自建连接池**：
  - 严禁在各应用中手写 `new Pool(...)`、连接监听或自建连接池。必须且只能通过 `@topeetop/shared-core` 的 `DatabaseService` 接入数据库与管理事务 (`executeTx`)。
- **单 Schema 与 12 位短 ID 规范**：
  - 核心教务实体与业务单据统一收敛于 PostgreSQL 单 Schema `dream`（所有 SQL 必须显式声明 `dream.` 前缀）。
  - 主键必须使用 `@topeetop/shared-core` 的 `generateShortUuid()` 生成 **12 位短 ID** (`VARCHAR(12)`)，严禁使用自增 ID (`SERIAL`) 或 36 位 UUID。
- **资金持有人锁定与财课分离铁律**：
  - TS 课次资金持有方永久锁定最初收款的班长或平台，直至周度转账单归集，不随排课、代课或转让转移。
  - 发生课程转让时，原购课单与费用归属方保持原家长不变，仅变更实际排课学生档案。
- **严禁手写 CSS**：
  - 前端 100% 由 **Tailwind CSS** 处理样式，严禁在前端代码中编写任何手写 CSS（包括 `<style>` 块或外部 `.css` 文件）。
- **`dream-core` 语言中立铁律**：
  - 严禁在 `dream-core` 中硬编码中文字符串。入参校验 Schema 与业务异常 `ApiError` 统一使用标准英文信息与大写错误码（如 `PRICE_CALCULATION_MISMATCH`），由前端结合 `vue-i18n` 统一拦截翻译。
- **资产与 Skill 物理强绑定铁律 (Asset-to-Skill Routing · 零手动声明，自动路径分流)**：
  - **用户指令免显式输入**：用户下达需求时**完全无需手动输入 skill 名字**，Agent 自动根据目标文件路径进行智能拦截与分流；
  - **修改 `docs/prd/` 目录的 `.md` 文件（执行模式 2 · 敏捷内联 + 显式声明）**：在主会话内执行以保障高响应速度，执行时必须显式声明“【已激活 write-prd 规范】”并严格遵循 PRD 编写规范（验收标准 AC 必须量化可测、严禁技术框架/SQL/代码侵入、业务规则闭环）；
  - **修改 `prototype/` 目录的 `.html` 文件（执行模式 1 · 物理子代理派发）**：**必须通过 `invoke_subagent` 派发名为 `Prototype-Designer` 的独立子代理**物理隔离执行。严格遵循高质感原则、100% Tailwind CSS（严禁手写 CSS）、真实逼真业务 Mock 数据、移动端 390×812 适配及 [DESIGN.md](./DESIGN.md) 视觉规范，完成修改后子代理必须通过 Node.js VM 语法校验并向主会话交付；
  - **修改 `docs/guides/` 目录的用户手册（`.md` / `.html`）**：**必须自动读取并严格遵循 [用户手册编写规范 (docs/USER_GUIDE_STANDARDS.md)](./docs/USER_GUIDE_STANDARDS.md)** 与 `writing-documentation-with-diataxis`（`write-guide`）技能（读者视角组织结构、零研发编号/状态机/技术词汇、通俗流程图 + `[角色]处理要点`/`联动影响与协作提示`；生成 `.html` 时**必须同步激活 `frontend-design` 技能**，并保持单文件零服务器 100% Tailwind CSS）；
  - **修改 `docs/tdd/` 目录的技术设计文档（`.md`）**：**必须自动读取并严格遵循 [技术设计文档编写与技术选型规范 (docs/TDD_STANDARDS.md)](./docs/TDD_STANDARDS.md)** 与 `technical-design-doc-creator` 技能（统一 DB/服务端整点分钟缓存/端侧 PWA 缓存/配置/定时与异步任务/i18n/安全设计选型，禁止私自引入替代库，文末附本地架构规范自检表）；
  - **修改业务源码与迁移脚本（`dream-core/`、`dream-backend/`、`dream-worker/`、`dream-frontend/`、`db-schema/` 下的 `.ts`、`.js`、`.vue`、`.sql` 等源码文件，含缺陷修复与重构）**：**必须自动激活并执行 `subagent-driven-development` 技能**（先读 `SKILL.md`，按任务拆解派发隔离实施子代理与 Reviewer 复核子代理，强制补齐/更新对应单元测试并完成相关包的 `npm test`、`npm run build` 及架构合规审计自检；同时仍严格遵守 §3 Git 红线——未经用户确认严禁执行 `git add/commit/push/tag`），**严禁跳过单测、构建验证与复核流程直接随意改动源码**；
  - **双向联动与工作流次序**：若单一需求同时涉及 PRD 规约与原型页面，必须严格遵循 **“Docs First（主会话先 PRD 业务封板，后派发子代理 Prototype 视觉对齐）”** 的两阶段工作流，严禁脱离 PRD 擅自在原型中发明业务逻辑。
- **实体生命周期、数据修改与流转日志唯一归口铁律 (Entity & Log SSOT · 双层归口 + 跨实体联动规范)**：
  - **第 1 层 · 唯一归口定义（状态 + 修改规则 + 留痕 + 留存全归本主 PRD）**：全域所有业务实体（学员/教师/班长档案、班级、课件、留言、购课单、清退记录、排课时段覆盖、代课/请假/异常工单、站内提醒、周转账单、老师周课酬单）的**实体状态机、字段可编/锁定规则、状态流转日志与字段修改留痕触发条件、以及数据留存与清理策略**，100% 统一且唯一由其对应专属模块的子 PRD (`docs/prd/m*.md`) 负责定义与管辖。
  - **第 2 层 · 跨模块触发与多实体联动（动作归主、状态归宿、单向指针）**：
    - 当一次操作同时影响多个实体（如小班【提前结课解散】同步修改 `GroupClass`、`TS`、`M2A 购课单`、`M2B 清退单`、`M3A 日历`、`M3B 代课待办`）：**触发方 PRD**负责写清本操作入口/权限/前置拦截、本模块主实体变更，并以编号清单列出**【跨实体同事务联动清单】**（写明驱动对象 + 结果方向 + 事务原子性 + 单向跳转链接），**严禁在触发方复述对方状态机、字段表或日志定义**；
    - **宿主方 PRD**（被影响实体的唯一归口 PRD）只需在本实体唯一的状态转移矩阵/修改规则中增加一行对应**入边（注明触发源链接）**并定义本实体如何落盘日志，**不复述触发方的 UI 弹窗与前序交互**；其余无关 PRD 严禁二次定义或大段复读，仅允许单向指针引用。
  - **TS 全局中枢与跨端日志底座特例**：TS (TimeSlot) 作为横跨教务、排班、考勤与分账的唯一中枢实体，其全局状态机与四类跨端日志分工口径在 [`docs/BUSINESS_RULES.md Section 3.2`](./docs/BUSINESS_RULES.md) 统领封板；各子模块仅在触发动作中驱动 TS 跃迁并写入对应入边指针，严禁私自篡改全局状态定义。
  - **客户全景汇总快照定位**：[`docs/ENTITY_STATE_MACHINES.md`](./docs/ENTITY_STATE_MACHINES.md) 仅作为面向客户汇报或里程碑总结时使用的**全景汇总展示快照**，平时无需随子 PRD 高频同步更新，严禁替代各子 PRD 作为开发与审计基准。

---

## 2. 项目架构、技术栈与端口规范

- **Monorepo 结构**：
  - `dream-frontend`：前端统一 Web 应用 (PWA / Vue 3 / Pinia / TDesign / Tailwind CSS)。
  - `dream-backend`：教务排班与分账 HTTP API 服务 (Fastify Node.js)。
  - `dream-worker`：独立后台批处理与异步任务服务 (自动结课、周结单跑批、超时兜底邮件)。
  - `dream-core`：领域与数据共享核心库 (`@topeetop/dream-core`)，收敛全量 Mapper、领域 Services、状态机与分账计算公式。
  - `db-schema`：PostgreSQL 结构定义与版本化迁移脚本 (`migration_vxxx.sql`)。
  - **跨包引用准则**：严禁使用 `../../packages/...` 跨包引用源码。必须统一使用 `@topeetop/` 作用域标准包名。

- **本地开发端口规范 (Local Port Conventions)**:
  - `5173`：`dream-frontend` (Vite 开发服务)。
  - `8070`：`dream-backend` (教务核心后端，分配 8070 避免端口冲突)。
  - `8072`：`dream-worker` (独立后台批处理与调度服务)。
  - **资源释放 (Resource Cleanup)**：本地服务验证完成后，**必须立即主动杀死进程并释放端口**（如 `lsof -ti :PORT | xargs kill -9`），严禁在 turn 结束时保持端口占用。

---

## 3. 开发工作流与构建规范

- **Docs First**：修改核心逻辑、业务状态机或数据结构前，必须先更新设计文档与规范，获批后再动手。
- **Vue 页面开发与门禁铁律**：生成或修改 `dream-frontend/src/views/**/*.vue` 前，**必须先读取 [`DESIGN.md`](./DESIGN.md)（重点 `§7`、`§8`）、[`docs/GLOSSARY.md`](./docs/GLOSSARY.md) 与对应 `prototype/*.html`**；所有弹窗/抽屉/表单控件必须强制复用 `components/ui/`（`DreamBottomSheet` / `DreamModal` / `DreamDrawerSelect` / `DreamFormInput` / `DreamButton`），收尾前必须通过 `npm run audit:ui --workspace=@topeetop/dream-frontend`（含禁用视图内手写 `fixed inset-0` 检查）。
- **DB 迁移同步铁律**：涉及 `db-schema/` 变更的任务，启动本地服务或联调验证前必须确认本地库已执行最新 `migration_vxxx.sql`。
- **Architecture Self-Audit**：完成代码开发后，**必须**主动对照三份核心规范文档进行自检。
- **分支策略**：涉及重大重构或中大型功能开发时，**必须**提醒用户创建新分支（如 `feat/...` 或 `refactor/...`），严禁直接在 `main` 分支进行大规模提交。
- **Git 规范**：使用 Conventional Commits（`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`）。严禁在未经确认的情况下执行 `git add`, `commit`, `push` 或 `tag`。
- **依赖同步**: 修改 `package.json` 后必须调用 `dependency-sync` 技能。
- **构建安全与代码保护**:
  - 后端生产构建必须经过 `esbuild --minify` 和 `javascript-obfuscator` 混淆处理。
  - 生产镜像基于 `node:20-alpine` 实行“CI 侧组装，容器内只读复制”的零安装模式（Zero-Install Pattern），严禁在镜像内执行 `npm install`。
  - 构建第一步必须配置私有库认证：`npx google-artifactregistry-auth`。
  - 所有 `.ts`, `.js`, `.vue` 文件顶部必须包含标准版权声明头：
    `/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */`
- **构建与测试命令格式约定**：执行单包构建或单元测试时，**必须把 `npm run build` 或 `npm test` 放在最前面**（如 `npm run build --workspace=@topeetop/dream-core`、`npm test --workspace=@topeetop/dream-core`），避免写成 `npm --workspace=... run build`，以命中 `npm run build*` / `npm test*` 免确认前缀规则。

---

## 4. 本地 Skills & 快捷指令 (Local Skills & Shortcuts)

以下指令已通过标准目录（`.agents/skills/`）安装在 `workspace` 作用域，可自动识别或显式激活：
- **db / psql**：激活 `database-ops`，从 `tmp/local_env.dev` 获取 DB_URL 并执行数据库操作。
- **deploy**：激活 `deployment-ops`，执行本地组装、容器验证或云端部署。
- **auth**：激活 `npm-auth-handler`，自动刷新 GCP 私有仓库认证。
- **copyright**：激活 `copyright-guard`，对全项目源码进行版权头审计与补全。
- **prd / write-prd**：激活 `write-prd`，按照标准化流程撰写功能与产品需求规格说明书，强制管辖 `docs/prd/` 目录下所有 PRD 文件。

---

## 5. 全局 Skills 映射 (Global References)

以下指令跨项目通用：
- **design / tdd**：触发 `technical-design-doc-creator` 技能进行符合工程规范的高合规技术方案设计。
- **prototype**：触发 `prototype` 技能，快速生成与维护高保真单文件 HTML 交互原型，强制管辖 `prototype/` 目录下所有原型文件。
- **implement**：触发 `subagent-driven-development` 进行多子代理隔离 TDD 代码、单测实现与复核验证（同时受 §1「资产与 Skill 物理强绑定铁律」管辖，自动强制覆盖 `.ts`/`.js`/`.vue`/`.sql` 业务源码变更）。
- **fix / debug**：触发 `bug-hunter` 进行侦探式深度排障。
- **test**：触发 `test-fixer` 运行并自动修复单元测试。
- **sync**：触发 `dependency-sync` 同步 package.json 依赖。
- **gitag / commit**：触发 `git-master` 执行规范化提交与自动打标签。
- **write-guide**：触发 `writing-documentation-with-diataxis` 技能，按 Diátaxis 四象限（教程 / 操作指南 / 参考 / 原理）撰写与优化技术及产品文档。

---

## 6. 工程与业务规范权威索引 (Canonical Specifications)

项目所有代码实现、接口契约、日历视觉与财务结算必须严格遵守以下三大权威规范：

| 领域 | 权威规范文档 | 核心关注点与管辖范围 |
| :--- | :--- | :--- |
| **术语基准** | **[全局统一术语表 (docs/GLOSSARY.md)](./docs/GLOSSARY.md)** | 全站唯一标准中文词汇、英文 UI (`vue-i18n`) 对照、底层 DB 只读映射与禁用词约束 |
| **视觉与交互** | **[UI 视觉与设计系统 (DESIGN.md)](./DESIGN.md)** | 工作台物理隔离、7 色日历 Design Tokens（浅底+深字+语义边框，代课双视角）、单屏 7 列 Excel 冻结网格、100% Tailwind CSS、PWA 4 级缓存策略、全站中英双语 (`vue-i18n`) |
| **架构与编码** | **[工程与编码规范 (docs/CODING_STANDARDS.md)](./docs/CODING_STANDARDS.md)** | Monorepo 边界与依赖红线、Controller-Service-Mapper 三层架构与 DI 规范、PostgreSQL 单 Schema `dream` 与 12 位短 ID、REST API 契约与两道防线 Zod 校验、ApiError 英文诊断 + ErrorCode 双语拦截、S3 预签名直传、云原生 stdout 遥测与 TaskRelay 异步任务生命周期、生产构建混淆与 Docker 零安装 |
| **TDD 选型基线** | **[TDD 编写与选型规范 (docs/TDD_STANDARDS.md)](./docs/TDD_STANDARDS.md)** | 管辖 `docs/tdd/*.md` 全量技术设计：DB、服务端整点分钟缓存、端侧 PWA 四级缓存、静态/动态配置、异步与定时任务、`auth-core` 解耦、i18n 与安全设计强制检查清单 |
| **业务与财务** | **[核心业务规则与财务分账规约 (docs/BUSINESS_RULES.md)](./docs/BUSINESS_RULES.md)** | 资金持有人锁定、财课分离与转让、账号与档案解耦、五大核心单据体系、尾差吸收算法、12.5% 请假配额与 3h 阶梯时间熔断矩阵、小班自负盈亏公式与班长预留盈余、固定位到期提前 7 天续费预排与预占 HOLD、异常未上课回退补生、双周结单、`dream-worker` 后台批处理调度边界、关键触发邮件 + 端内小红点与纯文本备忘录 |
| **用户手册** | **[用户手册编写规范 (docs/USER_GUIDE_STANDARDS.md)](./docs/USER_GUIDE_STANDARDS.md)** | 管辖 `docs/guides/` 全量用户手册：读者视角结构、零研发编号与技术词、通俗业务流程图与协作提示规范、单文件离线 HTML 交付标准 |
