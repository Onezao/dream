# Dream 任务→规范精确取用地图 (Context Map)

> **用法**：先按任务类型定位下表，只读“精确章节”，再按需扩展相邻小节。抽取单个章节：`./scripts/doc-section.sh <file> <heading>`。
> **铁律**：本表是路由，不是阅读清单。**严禁整份加载** `DESIGN.md`、`docs/BUSINESS_RULES.md`、`docs/CODING_STANDARDS.md`、`docs/prd/m*.md` 或 `docs/tdd/*.md`；单次只取命中章节。
> `docs/Prd-v5.md` 已归档（HISTORICAL），禁止作为实现依据。

| 任务类型 | 必读精确章节 | 按需扩展 / 门禁 |
|---|---|---|
| **UI / 前端页面** | `DESIGN.md` §2（Design Tokens）、§3（7 色日历）、§4（Tailwind/组件）、§6（i18n）、§7（文案）、§8（容器/页面骨架）；`docs/GLOSSARY.md` §1–§5；对应 `prototype/*.html`；对应模块 PRD 的页面/交互章节 | `DESIGN.md` §1（工作台隔离）、§5（PWA）；`docs/CODING_STANDARDS.md` §8（路由）；复用 `components/ui/*`；`npm run audit:ui --workspace=@topeetop/dream-frontend` |
| **后端 API / Service** | `docs/CODING_STANDARDS.md` §2（C/S/M、Mapper、DI、Port/Workflow）、§3（DB/Schema/ID）、§4（REST/Zod/ApiError/IDOR）；对应模块 PRD §4 + §6（AC）；对应 `docs/tdd/*.md` 的接口/DB 小节 | `docs/ENGINEERING_PLAYBOOK.md` §2–§5（目录/边界/命名/测试）；`docs/CODING_STANDARDS.md` §5（文件）、§6（Telemetry/TaskRelay）、§7.1（端口）、§9（测试门禁）；`subagent-driven-development`；`npm test` / `npm run build --workspace=...` |
| **财务 / TS / 分账** | `docs/BUSINESS_RULES.md` §1.2–§1.5（资金持有人/财课分离/SSOT）、§3.1–§3.5（五大单据）、§4.0–§4.3（轮次/门槛/HOLD/请假代课）、§5（批处理边界）；`docs/prd/m2a_course_orders.md` / `docs/prd/m2b_refund_orders.md` / `docs/prd/m5a_transfer_collection.md` / `docs/prd/m5b_weekly_settlement.md` 的 §4 与 §6；对应 TDD | `docs/CODING_STANDARDS.md` §2（事务）、§3.2（12 位 ID）；`docs/tdd/m2_orders_and_deductions.md`、`docs/tdd/m5_settlement_and_reconciliation.md`；金额/尾差/配额必须引用原文 |
| **DB / Migration** | `docs/CODING_STANDARDS.md` §3.1–§3.5；`db-schema/migration_vxxx.sql`；对应模块 TDD §4.4；`docs/BUSINESS_RULES.md` §1.5 | `docs/CODING_STANDARDS.md` §2.1（一表一 Mapper）；启动服务前确认迁移已执行 |
| **Auth / 账号 / 权限** | `docs/BUSINESS_RULES.md` §1.4（IDOR）、§2.1–§2.2（账号/档案）；`docs/CODING_STANDARDS.md` §3.3、§4.4；`docs/prd/m0a_auth_and_account.md` §4 + §6；`docs/tdd/m0a_auth_and_roles.md` | `DESIGN.md` §1；`docs/GLOSSARY.md` §1；反查接口必须 `requireRole('admin')`；禁止自建 accounts/密码表 |
| **Bug-fix / Debug** | **先读失败测试/堆栈与相关源码**；`docs/CODING_STANDARDS.md` §2、§4、§6；仅当规则不清时查对应 `docs/BUSINESS_RULES.md` / `docs/tdd/*.md` 小节 | `docs/ENGINEERING_PLAYBOOK.md` §5（四层测试规范）；`bug-hunter` / `test-fixer`；必须补/改测试并跑 `npm test --workspace=...`；改源码走 `subagent-driven-development` |
| **Docs / PRD** | `write-prd` 规范；对应 `docs/prd/m*.md` §4（流程）、§5（用户故事）、§6（AC）；`docs/GLOSSARY.md` §1–§5 | 财务相关加 `docs/BUSINESS_RULES.md` §1.2–§1.5/§3；通知文案/字段相关查 `docs/prd/m4b_notification_templates.md` §4；修改 `docs/prd/` 必须声明【已激活 write-prd 规范】 |
| **Prototype** | `prototype` 技能；`DESIGN.md` §4/§7/§8；对应模块 PRD 的页面章节；现有 `prototype/*.html` 模式 | 必须 `invoke_subagent` 派发 `Prototype-Designer`；100% Tailwind、390×812、Node.js VM 语法校验 |
| **TDD 文档** | `docs/TDD_STANDARDS.md` §2（技术选型）、§3（安全清单）、§4（关联文档）；对应模块 PRD §4 + §6；对应 `docs/CODING_STANDARDS.md` 章节 | `technical-design-doc-creator`；禁止私自替换选型；文末附本地架构自检表 |
| **用户手册** | `docs/USER_GUIDE_STANDARDS.md` §1–§4；`docs/GLOSSARY.md` §1–§5；对应模块 PRD §4 + §6 | `write-guide`（`writing-documentation-with-diataxis`）；生成 `.html` 时同步 `frontend-design` |
| **运营报表** | `docs/prd/operations_reports.md` §4.5（指标口径字典）、§4.6（权限与可见范围）、§4.7（数据时点与回溯）、§6（AC）；`docs/GLOSSARY.md` §4（报表术语） | `docs/BUSINESS_RULES.md` §3.2、§4.0；`docs/PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md` §3（报表路由）；各实体归口 PRD 见 `docs/prd/operations_reports.md` §4.8；`docs/tdd/operations_reports.md` §4（读模型、指标可实现性、调度与续跑、API 契约） |
| **目录 / 命名 / 测试规范** | `docs/ENGINEERING_PLAYBOOK.md` §1–§6（通用 Monorepo 目录、分层边界、全栈命名、四层测试、静态门禁）；`docs/CODING_STANDARDS.md` §1、§2、§9（Dream 落地约束与命令） | 新项目复用可直接复制 `docs/ENGINEERING_PLAYBOOK.md`；提交前按需执行 `./deploy/scripts/audit-conventions.sh` 与 `npm run docs:check` |
| **任何任务（执行策略）** | `GEMINI.md` §3「Token 成本与上下文治理」 | 按风险档位选择内联 / SDD；子代理 brief/report、台账与会话阈值见 `docs/SDD_GOVERNANCE.md` |

**维护**：章节号以标题文字为准；修改被引用文档的章节标题或编号后，必须同步更新本表，并在收尾前运行 `npm run docs:check`；未通过不得声称完成。禁止在本表复制规范正文。
