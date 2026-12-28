/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TypeScript Monorepo 全栈工程目录、命名与测试规范 (Engineering Playbook)

本文档沉淀自生产级 TypeScript Monorepo 实践，是一份**零业务耦合、可跨项目直接复用**的工程架构手册。涵盖 Monorepo 顶层结构、Core / Backend / Worker / Frontend 四端内部目录职责、Controller / Service / Workflow / Adapter / Mapper 分层边界、全栈命名规约、四层测试金字塔以及 CI 静态门禁标准。

> **跨项目复用方式**：全文使用 `<app>`（如 `dream`）和 `@<scope>/`（如 `@topeetop/`）作为占位符。新项目启动时可直接复制本文档至 `docs/ENGINEERING_PLAYBOOK.md`，并在项目专属的 `docs/CODING_STANDARDS.md` 中补充业务专属约束（如 Schema 名、端口、领域错误码）。

---

## 1. Monorepo 顶层目录与依赖方向 (Repository Layout & Dependency Flow)

```text
<project>/
├── <app>-core/           # 领域与数据访问共享核心库 (@<scope>/<app>-core)
├── <app>-backend/        # 主业务 HTTP API 服务 (Fastify)
├── <app>-worker/         # 独立无状态批处理与异步任务执行器 (Fastify 内部路由)
├── <app>-frontend/       # Web / PWA 前端应用 (Vue 3 + Vite + Pinia + Tailwind)
├── db-schema/            # 数据库基线 DDL、测试种子与版本化迁移脚本
│   ├── schema.sql
│   ├── seed_dev.sql
│   └── migration_vNNN_<module>_<topic>.sql
├── deploy/               # Dockerfile、CI/CD 构建配置、静态 Cron 清单、规范审计脚本
├── scripts/              # 仓库级工程治理脚本（版本同步、文档校验、DB 迁移/不变量校验）
├── e2e-live/             # Playwright 全链路端到端活体测试（独立于包内单测）
└── docs/                 # PRD、TDD、工程规范、业务规则与用户手册
```

### 1.1 四端定位与单向依赖铁律
1. **单向依赖方向**：
   - `<app>-backend` / `<app>-worker` $\longrightarrow$ `@<scope>/<app>-core` $\longrightarrow$ 底层基础库（`@<scope>/shared-core` 等）。
   - `<app>-core` **严禁**反向依赖 `<app>-backend`、`<app>-worker` 或 `<app>-frontend`。
   - `<app>-frontend` **严禁**依赖任何后端/数据库包，仅通过 HTTP/SSE 契约与后端交互。
2. **禁止跨包相对路径**：跨 Workspace 引用必须使用包名（如 `@<scope>/<app>-core`），严禁 `../../<app>-core/...`。
3. **禁止循环依赖**：包与包之间、`<app>-core/src/modules/` 各分层之间严禁形成循环依赖。
4. **核心库纯净度铁律**：`<app>-core` 不依赖 Fastify 等 HTTP 框架，不启动定时器，不直接读取 `process.env`，不硬编码中文或特定自然语言文案（错误诊断与校验消息统一英文 + 大写错误码）。

---

## 2. 各应用内部目录规范与职责说明 (Package Directory Standards)

### 2.1 `<app>-core`（领域核心与数据共享库）

```text
<app>-core/
├── src/
│   ├── index.ts                      # 包唯一公共导出入口（集中 re-export）
│   ├── db/                           # [L0] 数据访问层：全仓唯一允许写 SQL 的目录
│   │   ├── BaseMapper.ts             # 封装 DatabaseService / PoolClient 事务分流
│   │   ├── *Mapper.ts                # 一表一 Mapper（含少量只读分析 Mapper）
│   │   └── index.ts
│   ├── types/                        # [L0 叶子类型] 供 db/ Mapper 直接依赖的底层类型
│   │   ├── index.ts
│   │   └── <entity>.types.ts         # DB Row(snake_case) / Domain Record(camelCase) / 基础枚举
│   └── modules/                      # [L1-L5] 严格无环分层 DAG 领域模块
│       ├── shared/                   # [L1] 横切基础设施（缓存、S3、Keyset、审计、配置、TaskRelay）
│       ├── <cross-cutting>/          # [L1] 横切业务域（如 identity/、notification/）
│       ├── <domain>/                 # [L2-L4] 按业务语义内聚的领域模块（禁止用 m0/m1 编号命名）
│       │   ├── index.ts              # 模块桶文件（barrel export）
│       │   ├── <domain>.types.ts     # 领域 Zod Schema、Input/Output DTO、Port 接口、Fail-Closed Stub
│       │   ├── *Service.ts           # 领域服务（单域状态机、业务规则、事务编排、IDOR 校验）
│       │   ├── *Port.ts              # 独立大型端口反转接口（小接口可放在 <domain>.types.ts）
│       │   └── *Helper.ts / *.utils.ts / *Calculator.ts  # 无状态纯计算/工具
│       └── workflows/                # [L5] 跨多领域原子事务编排与跨模块 Port 适配
│           ├── index.ts
│           ├── *Workflow.ts          # 跨多模块单事务写编排
│           └── *Adapter.ts           # core 内部实现的跨模块 Port 适配器
└── tests/
    ├── unit/                         # 纯内存白盒单测（DI mockDb / mockPort）
    └── integration/                  # 真实 PostgreSQL 集成测试（NN-*.int.test.ts + helpers/）
```

> **架构要点：`src/types/` 与 `src/modules/<domain>/<domain>.types.ts` 的边界**
> - **`src/types/`** 只放置被 `src/db/*Mapper.ts` 直接引用的**底层叶子类型**（数据库 `Row`、领域 `Record`、通用基础枚举）。这样可保证 `L0 db/` 绝不反向 `import` `L2+ modules/`，从根源杜绝循环依赖。
> - **`src/modules/<domain>/<domain>.types.ts`** 放置该领域专属的 **Zod 校验 Schema、Service 入参/出参 DTO、依赖反转 `*Port` 接口与 `FailClosed*Stub`**。

### 2.2 `<app>-backend`（主业务 HTTP API 服务）

```text
<app>-backend/
├── src/
│   ├── app.ts                        # Composition Root：导出 buildApp(deps) 与启动入口分离
│   ├── config/
│   │   └── env.config.ts             # 唯一允许读 process.env、密钥解密与 Zod 配置校验的位置
│   ├── composition/
│   │   └── <subsystem>.composition.ts# 复杂子域的依赖装配子工厂（避免 app.ts 膨胀）
│   ├── plugins/                      # Fastify 启动期插件与第三方框架/SDK 集成扩展
│   │   ├── <feature>.plugin.ts       # Fastify 插件注册（如 authCore.plugin.ts、JWKS、SSE 生产者）
│   │   └── <policy/template>.ts      # 依附插件的扩展策略（校验策略重写、邮件模板渲染器等）
│   ├── middlewares/
│   │   └── <concern>.middleware.ts   # 请求级 preHandler（JWT 验签、角色解析、requireRole、账号/上下文守卫）
│   ├── adapters/
│   │   └── <capability>.adapter.ts   # 实现 core 定义的 *Port 接口（纯委托桥接外部 SDK 或跨模块服务）
│   ├── routes/
│   │   └── <domain>.routes.ts        # Fastify 路由插件：声明路径、Zod Schema、中间件并转发 Controller
│   ├── controllers/
│   │   └── <Domain>Controller.ts     # HTTP 适配层：解析请求上下文、调用 Service、包装标准响应
│   └── types/
│       └── <package>.d.ts            # 第三方/私有包缺失或扩展的环境声明（declare module）
├── scripts/                          # 一次性运维/引导脚本（如 bootstrap-master-admin.ts）
└── tests/
    ├── unit/                         # adapter / composition / config / plugin 纯单测
    ├── routes/                       # Fastify app.inject() HTTP 路由契约与权限测试
    └── mocks/                        # Jest moduleNameMapper 所需的极简桩模块
```

**易混淆目录快速对照：**
| 目录对 | 职责区别 |
|---|---|
| **`plugins/` vs `middlewares/`** | `plugins/` 负责**应用启动期**向 Fastify 注册子系统、外部鉴权/SDK 插件及全局钩子；`middlewares/` 负责**每次 HTTP 请求**的 `preHandler` 鉴权、角色拦截与 `request` 上下文挂载。 |
| **`adapters/` vs `composition/`** | `adapters/` 是单个 `*Port` 接口的**纯委托适配类**（零业务逻辑、不吞异常、不改写语义）；`composition/` 是把多个 Mapper、Service、Adapter **拼装接线成子系统**的工厂函数，同时方便测试局部注入 mock。 |
| **`routes/` vs `controllers/`** | `routes/` 只管**声明式 HTTP 契约**（Method、URL、Zod `params/query/body` Schema、角色中间件、`RouteOptions` DI）；`controllers/` 管**HTTP 请求与领域 Service 的翻译**（提取 `actor`/`traceId`/Header 上下文、调用 Service、包装响应信封）。 |
| **`backend/src/types/` vs `core/src/types/`** | `backend/src/types/` 仅放 `.d.ts` 环境模块声明（`declare module`）；业务实体与 DTO 一律归属 `<app>-core`。 |

### 2.3 `<app>-worker`（独立无状态批处理与异步任务执行器）

```text
<app>-worker/
├── src/
│   ├── index.ts                      # 进程启动入口（加载配置、初始化 DB、组装运行态、监听内部端口）
│   ├── app.ts                        # createWorkerApp(deps) 工厂（零 DB/零监听，专供 app.inject() 测试）
│   ├── scheduler.ts                  # JobRegistry 任务注册中心（登记 jobKey/cron/timezone/mode）
│   ├── config/
│   │   └── env.config.ts             # 同 backend，唯一允许读 process.env
│   ├── composition/
│   │   └── <pipeline>.composition.ts # 批处理链路依赖装配（如 autoRenewal.composition.ts）
│   ├── adapters/
│   │   └── <capability>.adapter.ts   # Worker 侧外部端口实现（Auth / TaskRelay 延迟调度等）
│   ├── jobs/
│   │   ├── types.ts                  # JobExecutionContext / JobHandler 通用任务签名
│   │   └── <taskName>.job.ts         # 单个任务薄包装：最小 Port + 常量导出 + createXxxHandler 工厂
│   ├── routes/
│   │   └── internalJobs.routes.ts    # 仅暴露 /health 与验签 /internal/jobs/*、异步任务回调路由
│   └── types/
│       └── <package>.d.ts            # 环境声明
└── tests/
    ├── unit/                         # adapter / composition / job handler 单测
    └── *.test.ts                     # 内部路由验签、TaskRelay 回调、Cron 静态清单一致性测试
```

**Worker 设计铁律：**
1. **薄 Job、厚 Core**：`jobs/*.job.ts` 只声明最小 `*Port` 接口、`*_JOB_KEY` / `*_CRON` / `*_TIMEZONE` 常量与 `createXxxHandler(port, now)` 工厂，将 `scheduledAt` 透传给 `<app>-core` 的 Service/Workflow；严禁在 Worker 内直接写 SQL 或业务状态机。
2. **零进程内定时器**：严禁使用 `node-cron` / `setInterval`；所有周期任务由外部调度器（如 `deploy/cron-scheduler/cron-jobs.json`）通过验签 HTTP 请求触发，且区分 `sync`（同步执行返回）与 `async_callback`（执行后向 TaskRelay 回传 `SUCCESS` / `EXHAUSTED`）两种模式。
3. **仅限内部路由**：严禁暴露公网业务接口，所有执行路由必须强制校验内部签名头（如 `x-task-relay-token`）。

### 2.4 `<app>-frontend`（Web / PWA 前端应用）

```text
<app>-frontend/src/
├── main.ts / App.vue / style.css     # 应用入口、根组件、Tailwind 指令与 Design Token 变量
├── api/                              # 按业务域拆分的 HTTP 客户端（与 backend/src/routes 镜像对应）
│   └── <domain>.ts
├── layouts/                          # 场域级外壳布局（*Layout.vue）
├── views/                            # 页面级组件（按角色/业务域物理隔离，路由全部懒加载）
│   └── <roleOrDomain>/*View.vue
├── components/
│   ├── ui/                           # 跨页面设计系统基础原语（统一前缀如 Dream*.vue）
│   └── <domain>/*.vue                # 特定业务域拆分的复用子组件
├── composables/                      # 可复用 Vue 组合式逻辑（use*.ts）
├── stores/                           # Pinia 状态仓库（<domain>.ts）
├── router/                           # 路由表（index.ts）与全局角色/登录守卫（guard.ts）
├── i18n/                             # 多语言词典与后端 ErrorCode 映射
├── pwa/                              # Service Worker 注册、离线缓存与版本更新控制
├── types/                            # 前端视图专用类型声明（*.ts）
├── utils/                            # 脱离 Vue 实例的纯函数工具（可直接用 Jest 单测）
└── content/                          # 静态内嵌内容（帮助文档、合规协议等）
```

---

## 3. 后端分层职责划分与硬边界 (Layered Responsibilities & Boundaries)

### 3.1 六层职责矩阵

严格执行单向调用链路：**`Route (+ Middleware) -> Controller -> Service / Workflow -> Mapper`**（跨模块/外部基础设施经由 **`Port <- Adapter`** 反转接入）：

| 层级 | 所在位置 | 必须承担的职责（应该做） | 明确红线（严禁做） |
|---|---|---|---|
| **Route** | `backend/src/routes/*.routes.ts` | 声明 Method/Path、绑定 `ZodTypeProvider` 的 `params/querystring/body` Schema、挂载鉴权与角色 `preHandler`、接收 `RouteOptions` DI 并转发给 Controller | 写业务分支、手写 `if (!body.x)` 替代 Zod、直接调用 Service 或 Mapper |
| **Middleware** | `backend/src/middlewares/*.middleware.ts` | 验签 JWT、解析业务角色快照、校验账号活跃态、校验并绑定上下文 Header（如 `X-Profile-Id`）、拦截无权限角色（401/403） | 承载业务写操作、吞掉鉴权错误 |
| **Controller** | `backend/src/controllers/*Controller.ts` | 提取 `request.user` / `identity` / `currentProfileId` / `traceId` 组装 `ActorContext`、调用对应 Service/Workflow、转换 HTTP 状态码与 `{ success: true, data }` 信封 | **写 SQL**、**直接注入或调用 `*Mapper`**、控制数据库事务、编写状态机或跨表业务规则 |
| **Service** | `core/src/modules/<domain>/*Service.ts` | 单领域核心业务逻辑、状态机流转、IDOR 资源归属防越权、`executeTx` 编排单域跨表事务、通过 `Port` 请求外部/跨模块能力 | 依赖 Fastify `request/reply`、直接写 SQL、在事务回调内调用外部 HTTP/发信、硬编码中文、循环依赖其他领域 |
| **Workflow** | `core/src/modules/workflows/*Workflow.ts` | 编排**跨多个领域模块**的原子写事务，调用多域 Service/Mapper 与通知端口，确保 L2–L4 领域层彼此零反向耦合 | 替代简单单域 Service、直接写 SQL |
| **Adapter** | `backend/src/adapters/*.adapter.ts` / `worker/src/adapters/*.adapter.ts` / `core/src/modules/workflows/*Adapter.ts` | 实现领域层定义的 `*Port` 接口，纯委托桥接外部 SDK（Auth/SSE/TaskRelay/S3）或跨模块查询/动作 | 夹带业务规则、静默吞异常、擅自改写入参语义 |
| **Mapper** | `core/src/db/*Mapper.ts` | **全仓唯一 SQL 书写层**；一表一 Mapper；继承 `BaseMapper` 支持 DI `DatabaseService`；支持可选 `client: PoolClient` 事务透传；完成 `Row ↔ Record` 映射 | 写业务状态机/权限判断、跨表写入（只读 `JOIN` 允许）、自建 `new Pool()` |

### 3.2 Controller 与 Service 的核心界线
1. **Controller 严禁直接依赖 Mapper（含只读查询）**：
   - 哪怕是列表筛选、详情页聚合读，也必须下沉到 `<app>-core` 的 `<Domain>Service` 或专门的 `<Domain>QueryService` 中完成，由 Controller 单一调用。
   - 原因：保持 `Controller -> Service -> Mapper` 无例外；让所有数据查询权限（IDOR）与聚合逻辑都能在 `<app>-core` 层被纯单测与集成测试直接覆盖，并能被 `backend` 与 `worker` 共享复用。
2. **两道防线入参校验**：
   - 第一道防线在 `routes/*.routes.ts` 通过 `fastify-type-provider-zod` 拦截非法 HTTP 请求；
   - 第二道防线在 `core` Service 方法入口用同一份 `<domain>.types.ts` 导出的 Zod Schema 执行 `safeParse`，防止 Worker 或内部调用绕过 HTTP 层传入脏数据。
3. **事务与副作用分离**：
   - 事务边界归 Service / Workflow（统一 `DatabaseService.executeTx(client => ...)`，并透传同一 `PoolClient` 给所有相关 Mapper）；
   - 外部 IO（发邮件、推 SSE、投递 TaskRelay）必须在事务提交后（post-commit）触发，严禁阻塞数据库长事务。

### 3.3 跨领域协作模式：Port 端口反转 vs L5 Workflow
- **场景 1：下层/同层模块需要只读核验或轻量动作**（例如归档学员前检查是否存在未结订单）：
  - 在调用方领域内定义 `<Capability>Port` 接口（配套一个默认拒止的 `FailClosed*Stub` 防止漏注入导致放行）；
  - 由上层 `core/src/modules/workflows/*Adapter.ts` 或 `backend/src/adapters/*.adapter.ts` 实现，在 Composition Root 注入。
- **场景 2：单个操作需要跨多个领域做原子写事务**（例如解散班级同时联动班级状态 + 伴生清退单 + 课表释放 + 通知落盘）：
  - 在 `core/src/modules/workflows/` 中新建 `<Action>Workflow.ts`，作为 L5 编排层向下依赖各领域 Service 与 Mapper，保持下层领域间 DAG 绝对无环。

---

## 4. 全栈命名规范速查表 (Naming Conventions)

### 4.1 目录与文件命名

| 目标类别 | 命名风格 | 标准模式 | 正例 | 禁止模式 |
|---|---|---|---|---|
| **Workspace 包目录** | `kebab-case` | `<app>-<role>` | `dream-core`, `dream-backend`, `dream-worker`, `dream-frontend` | `Backend`, `core_pkg` |
| **Core 领域模块目录** | 全小写语义单词（多词 `camelCase`） | `src/modules/<domain>/` | `modules/orders/`, `modules/scheduling/`, `modules/workflows/` | `modules/m0/`, `modules/m1a/`（禁止用文档章节号命名源码目录） |
| **Mapper 文件** | `PascalCase` | `<Entity>Mapper.ts` | `StudentProfileMapper.ts`, `CourseOrderMapper.ts` | `student.mapper.ts`, `StudentRepo.ts` |
| **Service / Workflow / Controller** | `PascalCase` | `<Domain>Service.ts` / `<Action>Workflow.ts` / `<Domain>Controller.ts` | `CourseOrderService.ts`, `ClassDissolveWorkflow.ts`, `StudentController.ts` | `orderService.ts`, `student.controller.ts` |
| **独立 Port 文件** | `PascalCase` | `<Capability>Port.ts` | `ScheduleHoldPort.ts`, `TaskDelaySchedulerPort.ts` | `scheduleHold.interface.ts` |
| **Helper / Calculator / 工具文件** | 类用 `PascalCase`，纯函数集合用 `camelCase` | `<Topic>Helper.ts` / `<Topic>Calculator.ts` / `<domain>.utils.ts` | `AuditHelper.ts`, `CycleAnchorCalculator.ts`, `settlement.utils.ts` | 同目录下混用无后缀杂项名 |
| **Route / Middleware / Adapter / Plugin / Composition / Job / Config** | `camelCase.<role>.ts` | 强制点分角色后缀 | `orders.routes.ts`, `auth.middleware.ts`, `orderDeduction.adapter.ts`, `authCore.plugin.ts`, `autoRenewal.composition.ts`, `dailyCloseLessons.job.ts`, `env.config.ts` | 省略角色后缀（如 `weeklyTransferRemind.ts`、`roleInvalidation.notifier.ts`） |
| **领域类型 / 环境声明** | `camelCase.types.ts` / `kebab-case.d.ts` | `<domain>.types.ts` / `<pkg>.d.ts` | `orders.types.ts`, `studentProfile.types.ts`, `auth-core.d.ts` | `types.ts` 泛滥导致导入歧义（仅顶层桶或 `jobs/types.ts` 允许） |
| **DB 迁移脚本** | `snake_case` + 3 位递增号 | `migration_vNNN_<module>_<topic>.sql` | `migration_v020_operations_reports.sql` | 无版本号或跳号无序命名 |
| **前端页面 / 布局 / 组件** | `PascalCase.vue` | `<Name>View.vue` / `<Name>Layout.vue` / `<Prefix><Name>.vue` | `StudentDetailView.vue`, `RoleWorkspaceLayout.vue`, `DreamBottomSheet.vue` | `student-detail.vue` |
| **前端 API / Store / Util / Composable** | `camelCase.ts` | `api/<domain>.ts`, `stores/<domain>.ts`, `composables/use<Topic>.ts` | `api/orders.ts`, `stores/auth.ts`, `composables/useUnder3hConfirm.ts` | `api/OrdersApi.ts` |
| **单元测试文件** | 与被测文件同名 + `.test.ts` | `tests/unit/<Target>.test.ts` | `CourseOrderService.test.ts`, `orderDeduction.adapter.test.ts` | 散落在 `src/__tests__/` 下 |
| **HTTP 路由测试文件** | `camelCase.routes.test.ts` | `tests/routes/<domain>.routes.test.ts` | `orders.routes.test.ts`, `students.routes.test.ts` | 与单测混放在 `tests/` 根目录 |
| **真实 DB 集成测试** | 两位序号 + `kebab-case.int.test.ts` | `tests/integration/NN-<topic>.int.test.ts` | `01-scheduling-concurrency.int.test.ts`, `06-core-mappers-sql.int.test.ts` | 与纯内存单测共用 `.test.ts` 后缀导致误跑 |
| **E2E 测试文件** | `kebab-case.spec.ts` | `e2e-live/<layer>/<id>-<topic>.spec.ts` | `00-auth.setup.ts`, `01-rbac-idor.spec.ts`, `j1-order-schedule.spec.ts` | — |

### 4.2 代码符号、Schema、数据模型与契约命名

| 元素 | 规范 | 示例 |
|---|---|---|
| **DB 表名与列名** | `snake_case`，表名复数，SQL 显式带 Schema 前缀 | `<schema>.student_profiles`、`created_at`、`deleted_at` |
| **DB 行类型 vs 领域记录** | `<Entity>Row`（`snake_case` 字段，extends `QueryResultRow`）vs `<Entity>Record`（`camelCase` 字段） | `StudentProfileRow` → `StudentProfileRecord` |
| **Zod Schema 与推导类型** | `<Action><Entity>Schema` 与 `<Action><Entity>Input`（`z.infer` / `z.input`）成对导出 | `CreateOneOnOneOrderSchema` + `CreateOneOnOneOrderInput` |
| **依赖注入构造参数接口** | `<ClassName>Deps`（所有可选依赖带 `?`，方便单测仅传关注项） | `export interface OrdersControllerDeps { ... }` |
| **Port 与安全兜底桩** | `<Capability>Port` + `FailClosed<Capability>Stub` | `StudentAssetCheckPort` + `FailClosedStudentAssetCheckStub` |
| **错误码与系统常量** | `UPPER_SNAKE_CASE` 语义英文 | `UNAUTHORIZED`, `INVALID_NICKNAME`, `DAILY_CLOSE_LESSONS_JOB_KEY` |
| **API 路由路径** | 小写 `kebab-case` 复数资源名，带版本前缀与场域前缀 | `/api/<app>/v1/<role>/<resources>/:id` |
| **布尔变量与函数** | `is` / `has` / `can` / `should` 前缀 | `isPermanentPrimary`, `hasExtraPrepFee`, `canReschedule` |
| **文件顶部版权头** | 所有 `.ts` / `.js` / `.vue` 源码文件首行统一固定版权头 | `/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */` |

---

## 5. 四层测试金字塔与测试用例规范 (Testing Standards)

### 5.1 测试分层全景

| 层级 | 目录位置 | 运行命令 | 目标与耗时特征 |
|---|---|---|---|
| **L1 单元测试** | `<pkg>/tests/unit/*.test.ts`、`frontend/tests/*.test.ts` | `npm test --workspace=<pkg>` | 纯内存、毫秒级；验证业务规则、状态机、纯计算器、复杂 Mapper SQL 拼装、Adapter 委托、前端纯函数/Store |
| **L2 HTTP / Worker 契约测试** | `backend/tests/routes/*.routes.test.ts`、`worker/tests/*.test.ts` | `npm test --workspace=<pkg>` | `app.inject()` 零端口监听；验证 Zod 入参拦截、401/403 角色隔离、IDOR 防线、错误码信封、Worker 验签与 Cron 一致性 |
| **L3 真实 DB 集成测试** | `core/tests/integration/NN-*.int.test.ts` | `npm run test:integration` | 真实 PostgreSQL 临时库/Schema；验证 SQL 语法与类型强转、触发器、事务回滚、`SELECT ... FOR UPDATE` 并发竞态、批处理幂等 |
| **L4 端到端活体测试** | `e2e-live/{setup,smoke,security,journeys}/*.spec.ts` | `npm run test:e2e:live*` | Playwright 真实浏览器 + 真实全栈服务；验证跨角色核心旅程、工作台物理隔离、RBAC/IDOR 攻防 |

### 5.2 L1 单元测试规范
1. **统一归口 `tests/`**：严禁在 `src/__tests__/` 下创建测试文件；源码目录只保留生产代码。
2. **构造函数 DI，严禁 Monkey Patching**：
   - Mapper 单测通过 `new XxxMapper(mockDb)` 注入 `jest.Mocked<DatabaseService>`，事务场景传入 `createMockClient()` 验证 `client.query` 调用；
   - Service / Workflow 单测通过 `new XxxService({ db, xxxMapper, xxxPort })` 注入依赖，严禁 `jest.mock` 劫持底层数据库连接单例。
3. **Mapper 覆盖分级原则（防虚假覆盖率）**：
   - **免机械覆盖**：简单单表 `findById`、`insert` 等直白 CRUD 不强制补写 `mockDb` 单测；
   - **强制覆盖**：凡涉及**动态 `WHERE` 拼接、Keyset 游标分页、`UNNEST` 批量绑定、多表 `JOIN` 聚合、条件乐观锁 `UPDATE`** 的 Mapper 方法，必须在 `tests/unit/` 验证参数拼装与行映射，并优先补齐 L3 真实 PostgreSQL 验证。
4. **单测隔离原则**：
   - 每个 `beforeEach` 重置所有 mock 与全局缓存单例（如配置缓存、身份上下文缓存）；
   - 时间敏感逻辑通过注入 `now: () => number` 时钟函数测试，严禁在单测中 `sleep` 等待真实时间流逝。
5. **Bug 修复回归铁律**：每一个 Bug 修复必须附带至少一个可复现该缺陷的回归用例。

### 5.3 L2 HTTP / Worker 路由契约测试规范
1. **可测试应用工厂**：`backend/src/app.ts` 导出 `buildApp(deps)`，`worker/src/app.ts` 导出 `createWorkerApp(deps)`——均**不初始化数据库连接池、不绑定监听端口**，全部通过 Fastify `app.inject()` 执行。
2. **后端路由必测五件套**：
   - **认证防线**：缺 Token / 非法格式 → `401 UNAUTHORIZED` / `INVALID_TOKEN`；
   - **角色与 IDOR 防线**：非目标角色访问 → `403`；跨用户资源或篡改 `X-Profile-Id` → `403`；
   - **Zod 入参校验**：缺必填字段、越界值、非法短 ID → `400`；
   - **正常路径契约**：验证响应结构 `{ success: true, data }` 与 Service 调用参数透传；
   - **错误映射**：Service 抛出 `ApiError(msg, status, code)` 时正确返回对应 HTTP 状态码与 `errorCode`。
3. **Worker 必测三件套**：
   - **内部路由验签**：缺失或错误的 `x-task-relay-token` → `401/403`；
   - **异步回调闭环**：执行成功回传 `completeTask(taskId, 'SUCCESS', result)`，异常回传 `EXHAUSTED`；
   - **静态 Cron 清单对齐**：自动比对 `deploy/cron-scheduler/cron-jobs.json` 与 `scheduler.ts` 注册表，确保零孤儿任务或拼写漂移。

### 5.4 L3 真实数据库集成测试规范
1. **与日常单测隔离**：`core/jest.config.js` 的 `testPathIgnorePatterns` 必须排除 `/tests/integration/`，通过专用 `jest.integration.config.js` + `npm run test:integration` 运行。
2. **临时环境与夹具分层**：
   - `tests/integration/helpers/pgTestHarness.ts`：为每个测试文件创建独立临时库或独立 Schema（`createEphemeralPgContext(prefix)`），自动执行完整 DDL/迁移；
   - `tests/integration/helpers/seedFactory.ts`：提供语义化测试数据构造工厂（`seedBaseEntities` 等），避免各用例重复写原始 `INSERT`；
   - `afterAll` 必须先执行数据库不变量断言（`pg.assertInvariantsClean()`）再销毁临时库/Schema，确保零脏数据残留。
3. **聚焦真库独有风险**：并发双抢锁（`Promise.allSettled` 验证 `SELECT ... FOR UPDATE`）、事务异常回滚完整性、DB 触发器与唯一约束、批处理重复触发幂等、核心 Mapper 真实 SQL 语法与列类型匹配。

### 5.5 L4 端到端活体测试规范 (Playwright)
- 目录按职责分层，支持独立按项目标签运行：
  - `e2e-live/setup/`：`00-auth.setup.ts` 预登录各业务角色并将存储态保存至 `e2e-live/.auth/<role>.json`（`.auth/` 加入 `.gitignore`）；
  - `e2e-live/fixtures/`：`roles.ts`（按角色加载 `storageState`）、`dataFactory.ts`（通过 API 造数与回收）；
  - `e2e-live/helpers/`：环境读取、通用等待与断言工具；
  - `e2e-live/smoke/`：各工作台登录态、主导航、场域物理隔离冒烟；
  - `e2e-live/security/`：跨角色 URL 直达拦截与 API RBAC/IDOR 攻防回归；
  - `e2e-live/journeys/`：`jN-<flow>.spec.ts` 跨角色端到端核心业务闭环（如创建订单 → 确认 → 排课 → 考勤 → 结算）。

---

## 6. 自动化静态门禁与新项目复用清单 (CI Guardrails & Bootstrap Checklist)

规范若只停留在文档中必然腐化，所有红线必须配套仓库级自动化脚本接入本地自检与 CI：

### 6.1 必配自动化门禁脚本

| 门禁脚本 | 守护红线 |
|---|---|
| `deploy/scripts/audit-conventions.sh` | ① 非 `db/` 目录零 SQL 关键字泄漏；② 非 `config/` 目录零 `process.env` 直读；③ 全量源码文件版权头校验；④ 零自建 `new Pool(`；⑤ 零跨包相对路径导入；⑥ `core` 变更后版本号与下游依赖同步校验 |
| `scripts/sync-core-version.mjs` | 检测 `<app>-core` 源码或构建配置变更，强制升版并同步下游 `package.json` 与 `package-lock.json` |
| `scripts/check-db-migrations.mjs` | 校验冷启动建库、基线增量迁移与二次执行严格幂等，及与实时库 Schema 漂移比对 |
| `scripts/audit-db-invariants.mjs` | 对真实数据库执行核心业务不变量 SQL 巡检（资金守恒、孤儿引用、非法状态组合） |
| `scripts/check-context-map.mjs` | 校验规范索引表引用的文档与 `§N.M` 章节号真实存在，防止文档改名后链接失效 |
| `<app>-frontend/scripts/ui-audit.mjs` | 校验前端 100% Tailwind（零 `<style>` 块）、禁止视图内手写浮层覆盖、强制复用基础 UI 原语 |

### 6.2 新项目初始化复用 Checklist
- [ ] 创建四端 Workspace：`*-core`、`*-backend`、`*-worker`、`*-frontend`，配置根 `package.json` `workspaces` 与统一命令（`build`、`test`、`test:integration`、`test:e2e:live`、`core:check`、`docs:check`、`db:check-migrations`）。
- [ ] 在 `*-core` 建立 `src/db/BaseMapper.ts`、`src/types/`（叶子类型）与 `src/modules/{shared,workflows}/` DAG 骨架。
- [ ] 在 `*-backend` 与 `*-worker` 分别落地 `app.ts`（`buildApp` / `createWorkerApp` 可测试工厂）与 `config/env.config.ts`（唯一配置入口）。
- [ ] 复制 `deploy/scripts/audit-conventions.sh` 与 `scripts/` 治理脚本，替换包名/Schema 名并接入 CI。
- [ ] 复制本文档至 `docs/ENGINEERING_PLAYBOOK.md`，并在项目 `docs/CODING_STANDARDS.md` 中链接引用，仅在后者补充项目专属业务与技术约束。
