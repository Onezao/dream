/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Dream SDD 执行强度与 Token 治理规范 (SDD Governance)

> **TL;DR**：开工前冻结 scope；按风险选档（小型内联 / 中型 1+1 / 高风险完整 SDD）；风险域优先于文件数；未授权不得降档；子代理不嵌套、只回摘要；上下文按 CONTEXT_MAP 取章节；台账记在 `tmp/sdd/<task-slug>.md`。

## 1. 目的与成本模型

多代理与长会话的主要成本来自：

- **重复上下文（cache read）**：同一大文档或长报告被反复加载；
- **反复派发子代理**：每个子代理都要重建提示词与上下文。

本规范只约束“怎么做”，不替代 GEMINI §1 的架构红线。

## 2. 需求冻结与变更

- 开工前写清 1 段 scope：目标、AC、非目标、涉及文件/包、测试命令。
- 中途变更必须先更新 brief/PRD/TDD 并递增 scope 版本，再继续；禁止口头追加后直接改代码。
- 变更点写入 SDD 台账。

## 3. 执行强度三档

### 3.1 小型（主会话内联）

- **适用**：≤3 个文件、契约明确、无架构决策、不触碰风险域；如文档、文案、i18n、测试、格式化。
- **流程**：主会话直接实现 → 补/改单测 → `npm test` / `npm run build`（按包）→ 一次整支复核（diff + 测试摘要）。
- 不派发逐任务实施/复核子代理。

### 3.2 中型（有限子代理）

- **适用**：4–15 个文件或 2–3 个包，边界清晰，且不触碰风险域。
- **流程**：合并为 2–3 个任务；每任务最多 1 个实施 + 1 个复核；findings 集中为一份列表，由单个修复子代理一次处理，再只做一次 scoped re-review。

### 3.3 高风险 / 跨域（完整 SDD）

- **适用**：命中任一风险域（资金/分账、权限/认证、状态机、DB 迁移、缓存边界、跨包契约），或 >15 个文件 / 跨 4 个以上包。
- **流程**：完整 `subagent-driven-development`；冻结需求、限制任务数与修复轮次；每次降档/升档裁定写入台账。

## 4. 档位判定与授权

- **风险域优先于文件数**：即使只改 1 个文件，命中风险域也按高风险处理。
- 档位由主会话在开工时判定并写入台账；子代理不得自行判定档位或跳过复核。
- 任何低于默认门禁的降档，必须获得用户对**具体任务**的明确授权；未授权时按原强制流程执行。
- 发现实际风险高于初始档位时，立即升档并暂停，向用户说明。

## 5. 子代理治理

- 子代理默认**不得再派发子代理**；确需嵌套时，brief 必须写明理由与数量上限。
- 仅当文件集互不重叠、无共享接口时才并行；否则串行。
- 默认最多 2 个实施子代理 + 1 个复核子代理；同一 finding 最多 2 轮修复，第 3 次失败停止并升级给用户。
- 复核子代理只读 brief + 相关 diff + 测试摘要，不得全仓扫描或重跑全量测试。
- **工程规范强注入（防线 1）**：凡涉及业务源码或测试文件的任务，主会话派发 Implementer（`Context` 段）与 Task Reviewer（`[GLOBAL_CONSTRAINTS]` 段）时，**必须注入下方 §5.1 精简工程约束片段**（严禁整份粘贴文档）；Task Reviewer 发现目录/后缀/分层/测试违规时一律判为 `Important` 阻断通过；Implementer 回报 `DONE` 前及主会话 Final Review 前**必须执行 `npm run audit:conventions`** 并贴出结果。

### 5.1 标准工程约束片段（派发时注入 `[GLOBAL_CONSTRAINTS]`）

```text
Engineering Playbook Constraints (docs/ENGINEERING_PLAYBOOK.md §2–§5; Dream specifics in docs/CODING_STANDARDS.md §1–§2, §9):
- Directory & Naming: routes/*.routes.ts, middlewares/*.middleware.ts, adapters/*.adapter.ts, composition/*.composition.ts, jobs/*.job.ts, controllers/*Controller.ts, db/*Mapper.ts; core leaf DB types in src/types/, domain DTO/Zod/Port in src/modules/<domain>/*.types.ts.
- Layering: SQL ONLY in core/src/db/*Mapper.ts; Controller MUST NOT import/inject *Mapper (read queries go to Service/QueryService); Adapters are pure delegation (no business logic/swallowed errors); cross-domain atomic writes go to core/src/modules/workflows/*Workflow.ts.
- Testing: Place tests ONLY under tests/ (NEVER src/__tests__/); use constructor DI mocks (no monkey patching); HTTP routes use buildApp/createWorkerApp + app.inject() in *.routes.test.ts; real DB tests go to tests/integration/NN-*.int.test.ts.
- Gate: Run `npm run audit:conventions` alongside workspace tests/build before reporting DONE.
```

## 6. 交付格式与上限

- 子代理交付固定为：文件清单 + 测试命令与结果摘要（通过/失败计数 + 关键错误行）+ findings 表。
- 禁止回传完整日志、完整 diff、历史对话；报告建议 ≤200 行。
- diff 包只包含任务相关文件；锁文件只提供 stat / `npm ls` 摘要。

## 7. 上下文与工具纪律

- 文档按 [`docs/CONTEXT_MAP.md`](./CONTEXT_MAP.md) + [`scripts/doc-section.sh`](../scripts/doc-section.sh) / `rg` + `Read offset/limit` 取章节；禁止整份加载 `DESIGN.md`、`BUSINESS_RULES.md`、`CODING_STANDARDS.md`、`docs/prd/m*.md`、`docs/tdd/*.md`。
- 不读 `node_modules/`、`dist/`、`*.d.ts`、`coverage/`；测试/构建日志只保留计数与关键错误行。
- 同一文件修改后不重复整文件 `Read`，用 Edit 结果与 diff 复核。
- 不向子代理传递 `.env`、密钥、完整 PII 或未脱敏日志。

## 8. 会话与上下文阈值

- 无关任务之间 `/clear`；上下文约 60–70% 或每完成 1 个 Task 后 `/compact` 并写台账 checkpoint。
- 超过半天或累计 ≥3 个 Task，基于台账在新会话续跑；主会话只保留目标、决策、未完成项与测试命令。
- 长任务超过半天时，不在原会话继续堆积历史。

## 9. SDD 台账模板

默认位置：`tmp/sdd/<task-slug>.md`（或任务指定路径）。最少字段：

```text
任务 / 风险档位 / scope 版本 / 用户授权原文与时间（如降档） /
涉及文件与包 / 子代理数量与任务 / 复核与修复轮次 /
最终测试命令与结果 / 未完成项与下次会话入口
```

## 10. 开工前检查清单

1. 档位与风险域是否已判定？
2. scope / AC / 非目标是否写清？
3. 需要哪些章节（CONTEXT_MAP）？
4. 测试命令与验收标准是什么？
5. 台账路径是否建立？是否需要用户授权降档？
6. Implementer 与 Task Reviewer 的 `[GLOBAL_CONSTRAINTS]` 是否已注入 §5.1 工程约束片段及 `npm run audit:conventions` 门禁？
