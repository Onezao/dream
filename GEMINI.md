# Dream (教务排班与分账管理系统) Project Guidelines (Local)

> **[MANDATORY] 强制合规指令**:
>
> 1. 开工前先查 **[docs/CONTEXT_MAP.md](./docs/CONTEXT_MAP.md)**，按任务类型只读命中章节；**严禁整份加载** `DESIGN.md`、`docs/BUSINESS_RULES.md`、`docs/CODING_STANDARDS.md`、`docs/prd/m*.md`。需要抽取章节时用 `./scripts/doc-section.sh <file> <heading>`，或按 `rg` 命中行用 offset/limit 读取；仅当任务跨域时才扩展相邻章节。
> 2. 完成后必须执行**举证式自检**：逐条核对 §1 红线与 CONTEXT_MAP 指定章节；前端附 `npm run audit:ui --workspace=@topeetop/dream-frontend`，后端附 `npm test --workspace=...` / `npm run build --workspace=...` 结果。未自检不得声称完成。

---

## 1. 核心红线与自动路由 (Red Lines & Asset Routing)

- **数据访问红线**：SQL 仅可写在 `dream-core/src/db/*Mapper.ts`；一表一 Mapper；Mapper 继承 `BaseMapper` 且支持 `constructor(db?: DatabaseService)`；单测必须 DI `mockDb`，严禁模块级劫持连接。零自建连接池；单 Schema `dream.`（SQL 显式前缀）；12 位短 ID (`generateShortUuid`, `VARCHAR(12)`)，严禁 `SERIAL` / 36 位 UUID；`dream-core` 零中文，统一英文 `ApiError` + 大写错误码。详见 `docs/CODING_STANDARDS.md` §2–§4。
- **隔离 / 资金 / 财课红线**：四大工作台物理隔离；家长端常驻多孩档案切换器；TS 资金持有人永久锁定最初收款班长或平台，不随排课、代课、转让转移；财课分离，转让不改原购课单与费用归属，仅变更实际排课学生档案。详见 `docs/BUSINESS_RULES.md` §1.1–1.3 与 `DESIGN.md` §1。
- **样式红线**：前端 100% Tailwind CSS，严禁手写 CSS、`<style>` 块或独立 `.css` 文件。详见 `DESIGN.md` §4.2。
- **实体生命周期 SSOT**：全实体状态机、字段锁定、留痕与留存唯一归口 `docs/prd/m*.md`；跨实体操作由触发方列【跨实体同事务联动清单】，宿主方只加入边指针，禁止复述。TS 全局状态机见 `docs/BUSINESS_RULES.md` §3.2。`docs/ENTITY_STATE_MACHINES.md` 仅为客户汇报快照，不是开发/审计基准。
- **资产与 Skill 物理强绑定（零手动声明，按路径自动分流）**：

| 目标路径 | 执行方式 | 强制规范 / 技能 |
|---|---|---|
| `docs/prd/**.md` | 主会话内联 | 必须声明【已激活 write-prd 规范】；AC 可量化、禁技术/SQL/代码、业务闭环 |
| `prototype/**.html` | `invoke_subagent` 派发 `Prototype-Designer` | 高质感、100% Tailwind、真实 Mock、390×812、`DESIGN.md`；完成后 Node.js VM 语法校验并交付 |
| `docs/guides/**` | 自动 | `docs/USER_GUIDE_STANDARDS.md` + `writing-documentation-with-diataxis` (`write-guide`)；`.html` 同步 `frontend-design`，单文件零服务器 |
| `docs/tdd/**/*.md` | 自动 | `docs/TDD_STANDARDS.md` + `technical-design-doc-creator`；禁止私自替换选型；文末附自检表 |
| 业务源码 / 迁移脚本（`.ts` / `.vue` / `.sql`，不论改动行数） | 自动（严禁主会话内联直改） | `subagent-driven-development`（先读 `SKILL.md`、实施子代理 + 独立 Reviewer 复核、补/改单测、`npm test` + `npm run build`、架构自检）；仍受 §3 Git 门禁约束 |
| PRD + 原型同一需求 | 两阶段 | **Docs First**：主会话先 PRD 封板，再派发 Prototype；禁止原型发明业务逻辑 |

---

## 2. 架构与本地端口

- **Monorepo**：`dream-frontend`（Vue 3 / Pinia / TDesign / Tailwind PWA）、`dream-backend`（Fastify）、`dream-worker`（后台批处理）、`dream-core`（Mapper / Service / 状态机 / 分账公式）、`db-schema`（`migration_vxxx.sql`）。跨包必须用 `@topeetop/*`，禁止 `../../packages/...`。详见 `docs/CODING_STANDARDS.md` §1。
- **端口**：`5173` frontend · `8070` backend · `8072` worker。
- **资源释放**：本地验证完成后必须立即 `lsof -ti :PORT | xargs kill -9` 释放端口，严禁在会话退出/收尾时仍占用。

---

## 3. 开发工作流与门禁

- **Docs First**：改核心逻辑/状态机/数据结构前，先更新设计文档与规范，获批后再写代码。
- **Vue 页面门禁**：改 `dream-frontend/src/views/**/*.vue` 前必须读 `DESIGN.md` §7/§8、`docs/GLOSSARY.md` 与对应 `prototype/*.html`；弹窗/抽屉/表单必须复用 `components/ui/` 的 `DreamBottomSheet` / `DreamModal` / `DreamDrawerSelect` / `DreamFormInput` / `DreamButton`；收尾必须通过 `npm run audit:ui --workspace=@topeetop/dream-frontend`（含禁用视图内手写 `fixed inset-0`）。
- **DB 迁移同步**：改 `db-schema/` 后、启动本地服务或联调前，必须确认本地库已执行最新 `migration_vxxx.sql`（详见 `docs/CODING_STANDARDS.md` §3.5）。
- **Git 门禁**：重大重构/中大型功能必须提醒用户建 `feat/*` 或 `refactor/*` 分支，禁止直接大规模提交 `main`；使用 Conventional Commits（`feat:` / `fix:` / `refactor:` / `chore:` / `docs:`）；**未经用户确认严禁执行 `git add` / `commit` / `push` / `tag`**。
- **Core 版本联动门禁**：调用通用 `git-master`（或准备提交/打 Tag）前，必须先执行 `npm run core:check`；若 `dream-core/src/**/*.ts`、构建配置或 `dream-core/package.json` 元数据自上次升版以来有变动，或下游依赖不一致，必须先执行 `npm run core:sync` 递增 `dream-core` 版本并同步更新 `dream-backend`、`dream-worker` 与根 `package-lock.json`。
- **依赖同步**：修改 `package.json` 后必须调用 `dependency-sync`。
- **规范文档同步门禁**：修改 `DESIGN.md`、`docs/BUSINESS_RULES.md`、`docs/CODING_STANDARDS.md`、`docs/TDD_STANDARDS.md`、`docs/GLOSSARY.md`、`docs/USER_GUIDE_STANDARDS.md`、`docs/prd/*.md`、`docs/tdd/*.md` 的章节标题或编号后，必须同步更新 `docs/CONTEXT_MAP.md`，并在收尾前运行 `npm run docs:check`；未通过不得声称完成。
- **构建/测试命令顺序**：必须 `npm run build --workspace=...` / `npm test --workspace=...`，禁止 `npm --workspace=... run build`。

### Token 成本与上下文治理 (Token Budget & Context Governance)

- 开工前冻结 scope / AC / 非目标；中途变更先更新 brief/PRD/TDD 再继续。
- 执行强度：**凡涉及 `.ts` / `.vue` / `.sql` 业务源码与迁移脚本，不论改动行数多少，一律走 `subagent-driven-development`（实施子代理 + 独立 Reviewer 复核），严禁主会话内联直改**；仅纯文档 / 配置的机械改动（≤3 文件、无风险域）可主会话内联并做一次复核。中型 2–3 个任务，每任务最多 1 实施 + 1 复核；高风险/跨域执行完整 `subagent-driven-development`。
- 风险域优先：资金、权限、状态机、DB 迁移、缓存边界、跨包契约一律按高风险。
- 未获用户明确授权不得降档；档位与授权记入 SDD 台账。
- 子代理/输出/台账/会话细则见 [`docs/SDD_GOVERNANCE.md`](./docs/SDD_GOVERNANCE.md)。
- **构建安全**：后端生产构建必须经 `esbuild --minify` + `javascript-obfuscator`；镜像采用 `node:20-alpine` Zero-Install（容器内禁止 `npm install`）；构建第一步 `npx google-artifactregistry-auth`。所有 `.ts/.js/.vue` 顶部固定版权头：`/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */`（详见 `docs/CODING_STANDARDS.md` §7.2）。

---

## 4. 本地 Skills & 快捷指令

- **db / psql** → `database-ops`（从 `tmp/local_env.dev` 取 `DB_URL`）
- **deploy** → `deployment-ops`（本地组装、容器验证、云端部署）
- **auth** → `npm-auth-handler`（刷新 GCP 私有仓库认证）
- **copyright** → `copyright-guard`（版权头审计与补全）
- **prd / write-prd** → `write-prd`（强制管辖 `docs/prd/`）

---

## 5. 全局 Skills 映射

- **design / tdd** → `technical-design-doc-creator`
- **prototype** → `prototype`（强制管辖 `prototype/`）
- **implement** → `subagent-driven-development`（多子代理 TDD、单测与复核；受 §1 源码路由约束）
- **write-guide** → `writing-documentation-with-diataxis`

---

## 6. 权威规范索引

按 **[docs/CONTEXT_MAP.md](./docs/CONTEXT_MAP.md)** 精确取章节，**严禁整份加载**。

| 领域 | 文档 | 用途 |
|---|---|---|
| 术语 | `docs/GLOSSARY.md` | 标准中文词、英文 UI 对照、禁用词 |
| 视觉交互 | `DESIGN.md` | 工作台隔离、7 色日历、组件/页面骨架、Tailwind、PWA、i18n |
| 架构编码 | `docs/CODING_STANDARDS.md` | Monorepo、C/S/M、DI、Schema/短 ID、Zod、ApiError、S3、Telemetry、构建 |
| TDD 选型 | `docs/TDD_STANDARDS.md` | DB、缓存、PWA、配置、异步/定时、i18n、安全设计 |
| 业务财务 | `docs/BUSINESS_RULES.md` | 资金持有人、财课分离、TS 状态机、五大单据、尾差、批处理边界 |
| 用户手册 | `docs/USER_GUIDE_STANDARDS.md` | 读者视角、零技术词、流程图、单文件 HTML |

> `docs/Prd-v5.md` 已归档（HISTORICAL），仅历史追溯；现行业务基准 = `docs/BUSINESS_RULES.md` + `docs/prd/m*.md`。
