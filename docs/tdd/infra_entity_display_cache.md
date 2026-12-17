/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 全站实体展示名 30s 刻度只读缓存服务 (`EntityDisplayCacheService`)

| 文档属性 | 内容 |
|---|---|
| **模块代号** | `infra_entity_display_cache` |
| **定位层级** | `dream-core/src/modules/shared/` 全站基础设施 |
| **适用范围** | `dream-core` · `dream-backend` · `dream-worker`（M4B 通知模板、排课看板、订单/转账/课酬展示及操作日志等） |
| **技术基线** | 严格遵循 [TDD_STANDARDS.md](../TDD_STANDARDS.md) §2（无定时器时间刻度缓存）与 [CODING_STANDARDS.md](../CODING_STANDARDS.md) |
| **数据库迁移** | **零 DB 迁移**（纯只读查询复用既有表，仅在 `TeacherProfileMapper` 与 `CoursewareMapper` 补齐 `findByIds`） |
| **状态** | Active（底座 4 类实体已上线；本次迭代扩展课件 `coursewares` 与课件级别 `courseware_levels`） |

---

## 1. 上下文与业务背景 (Context)
Dream 平台各业务模块（通知模板组装、周/日调度看板、家长/教师首页聚合、购课/续费/转账/课酬列表及审计日志等）存在大量高频的“按 12 位短 ID 反查实体展示信息”需求，涉及 6 类核心实体：
- **老师**（`dream.teacher_profiles` → `displayName` / `accountId` / `monitorProfileId`）
- **学员与试课学员**（同归口 `dream.student_profiles` → `canonicalEnglishName` / 1v1 家长私域 `petName` / `isTrial`）
- **小班**（`dream.classes` → `className`）
- **班长**（`dream.monitor_profiles` → `displayName`）
- **课件**（`dream.coursewares` → `nameZh` / `nameEn` / `coverKey`，全站静态字典数据，无隐私隔离要求）
- **课件级别**（`dream.courseware_levels` → `coursewareId` / `nameEn` / `sampleImageKeys`，全站静态字典数据，无隐私隔离要求）

目前各模块各自直接调用对应 Mapper 执行 `findById` / `findByIds` / `listAll` 或 SQL `JOIN`，缺乏全站统一的短周期展示信息缓存层，导致同一时间窗口内对相同老师/学员/小班名称以及静态课件字典重复回源数据库（例如日历渲染对课件与级别逐条 N+1 `findById`、首页聚合每次全表拉取 `coursewareMapper.listAll()`）。同时，项目既有 `MinuteBucketCache` 仅支持单值全量 60s 整点缓存，尚未支持“按 ID 懒加载批量回源 + 自定义 30s 刻度清桶”的 Keyed 缓存模式。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)
1. **重复连表与高频点查开销**：通知组装（尤其是批量排课、自动续费批处理、考勤/代课协同）以及列表接口频繁按 ID 反查同一批老师、学员与小班名称，增加数据库连接与查询压力。
2. **多模块各自实现反查，易出现 N+1 与隐私漏脱敏**：不同 Adapter/Service 各自查 `student_profiles` 时容易误把 `real_name`（学员中文小名）带入非 1v1 家长视角（违背 `GLOSSARY.md` 与 `M4` 脱敏红线）。
3. **Serverless 环境严禁后台定时器**：依据 [TDD_STANDARDS.md §2](../TDD_STANDARDS.md)，生产运行于腾讯云 SCF 等 Serverless 环境，严禁使用 `setInterval`/`setTimeout` 或 `node-cron` 维护 TTL 淘汰，必须采用**无定时器时间刻度（Clock Bucket）**自然换桶过期机制。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- **泛化无定时器刻度缓存原语 (`ClockBucketCache` / `KeyedClockBucketCache`)**：
  - 保留既有 `MinuteBucketCache<T>` 向后兼容（等价于 `bucketMs = 60_000`）；
  - 新增支持自定义刻度（默认 `30_000ms`，即每分钟 `:00` / `:30` 换桶）的按 Key 批量懒加载缓存原语 `KeyedClockBucketCache<K, V>`（无定时器、按缺失 Key 批量回源、单桶容量硬上限防 OOM、支持按 Key 或全桶 `invalidate`）。
- **全站统一只读展示信息服务 (`EntityDisplayCacheService`)**：
  - 覆盖 6 类实体：老师、学员（含试课学员）、小班、班长、课件、课件级别；
  - 提供批量查询接口，并**在类型与接口层面物理分离“脱敏展示名”与“含家长私域小名”**；
  - 在 `TeacherProfileMapper` 与 `CoursewareMapper` 补齐缺失的只读 `findByIds` 批量查询（其余 4 个 Mapper：`StudentProfileMapper`、`ClassMapper`、`MonitorProfileMapper`、`CoursewareLevelMapper` 均已具备 `findByIds`）。
- **接入 Composition Root 与写路径主动失效钩子（可选平滑演进）**：在 `dream-backend` 与 `dream-worker` 启动装配时注入单例 `EntityDisplayCacheService` 供各模块 DI 复用。

### 3.2 范围外 (Out of Scope)
- **严禁缓存业务状态、权限归属或财务数据**：不缓存 `accountStatus`、余额、课次状态、`monitor_id` 归属权或 IDOR 校验依据。
- **不引入 Redis 等外部分布式缓存**：当前单实例 30s 刻度内存缓存已满足多节点 ≤30s 最终一致与零运维成本目标。
- **不在本阶段改造所有存量列表接口**：本阶段先交付基础设施与完备单测，首个消费方为紧随其后的 **M4B 通知模板引擎**，其余业务模块按需渐进接入。

---

## 4. 技术方案设计 (Technical Solution)

### 4.1 核心架构与分层职责 (C-S-M)
- **Shared Cache Primitive (`dream-core/src/modules/shared/`)**：
  - `KeyedClockBucketCache<K, V>`：维护当前刻度号 `bucket = Math.floor(now() / bucketMs)`、桶内 `Map<K, V | null>`（含空值负缓存防穿透）、进行中的按 Key 请求合并（single-flight）以及 `cacheEpoch` 版本戳。当读取发生跨刻度时，原地丢弃旧 `Map` 创建新桶（零定时器、零内存泄漏）。
  - 单桶设置容量软上限（默认 `maxEntries = 2000`），超限时新回源结果直接返回调用方而不无限膨胀内存。
- **Domain Facade (`EntityDisplayCacheService`)**：
  - 通过构造函数 DI 接收 `TeacherProfileMapper`、`StudentProfileMapper`、`ClassMapper`、`MonitorProfileMapper`、`CoursewareMapper`、`CoursewareLevelMapper` 及可选 `bucketMs`（默认 `30_000`）与 `now` 时钟注入（便于单测确定性推进时间刻度）。
  - 业务层严禁直接操作底层缓存桶，统一通过语义化只读方法读取。
- **Mapper Layer (`dream-core/src/db/`)**：
  - 复用 `StudentProfileMapper.findByIds`、`ClassMapper.findByIds`、`MonitorProfileMapper.findByIds`、`CoursewareLevelMapper.findByIds`；
  - 在 `TeacherProfileMapper` 与 `CoursewareMapper` 新增只读 `findByIds(ids, client?)`（显式 `dream.teacher_profiles` / `dream.coursewares` 前缀，`WHERE id = ANY($1::text[]) AND deleted_at IS NULL`）。

### 4.2 接口契约与隐私分级投影 (Contracts)

| 方法签名 | 返回数据结构 | 隐私与使用边界 |
|---|---|---|
| `getTeacherDisplayByIds(ids: string[])` | `Map<string, { id, displayName, accountId, monitorProfileId }>` | 仅展示名、通知收件路由与关联班长展示辅助，**不用于封禁/在职强校验或权限判定** |
| `getStudentDisplayByIds(ids: string[])` | `Map<string, { id, canonicalEnglishName, isTrial }>` | **零 `petName`（物理不含中文小名）**，全站老师/班长/管理员/小班家长默认安全调用 |
| `getStudentParentDisplayByIds(ids: string[])` | `Map<string, { id, canonicalEnglishName, petName, isTrial }>` | **仅限 1v1 家长本人视角**（如家长工作台与 1v1 家长通知）调用；调用前须已通过归属鉴权 |
| `getClassDisplayByIds(ids: string[])` | `Map<string, { id, className }>` | 仅小班名称，不含人数/价格/成员名单/解散状态 |
| `getMonitorDisplayByIds(ids: string[])` | `Map<string, { id, displayName }>` | 仅班长显示名 |
| `getCoursewareDisplayByIds(ids: string[])` | `Map<string, { id, nameZh, nameEn, coverKey }>` | 全站静态课件字典展示投影（名称与公开封面 Key），**物理剔除 `status` 与长文本 `introZh`/`introEn`**，不用于绑定前的 `ACTIVE` 状态校验 |
| `getCoursewareLevelDisplayByIds(ids: string[])` | `Map<string, { id, coursewareId, nameEn, sampleImageKeys }>` | 全站静态课件级别展示投影（名称与公开样例图 Key 列表），**物理剔除 `status`**，不用于写路径状态校验 |
| `invalidate(entityType, ids?)` | `void` | 写路径改名/改图后可选调用：`entityType` 支持 `'teacher' \| 'student' \| 'class' \| 'monitor' \| 'courseware' \| 'coursewareLevel'`，按类型清除指定 ID 或整桶（递增 `cacheEpoch` 防在途旧数据回填） |

> **空值负缓存（Negative Caching）**：若某 ID 在数据库不存在或已软删，在当前 30s 桶内缓存 `null` 哨兵（对外返回的 `Map` 不包含该 Key），避免无效/已删 ID 在 30s 内反复击穿回源 DB。

### 4.3 懒加载与 30s 刻度换桶时序图
```mermaid
sequenceDiagram
    autonumber
    participant Caller as 业务 Service / Adapter (如 M4B)
    participant Cache as EntityDisplayCacheService
    participant Bucket as KeyedClockBucketCache (30s)
    participant Mapper as 既有只读 Mapper (dream-core)

    Caller->>Cache: getStudentDisplayByIds([s1, s2, s3])
    Cache->>Bucket: getMany([s1, s2, s3])
    Bucket->>Bucket: 计算 bucket = floor(now / 30_000)<br/>若跨刻度则清空旧桶并重建 Map
    Note over Bucket: 假设 s1 命中缓存，s2/s3 未命中
    Bucket->>Mapper: findByIds([s2, s3]) （仅对缺失 ID 批量回源）
    Mapper-->>Bucket: Map { s2 -> rec2, s3 -> rec3 }
    Bucket->>Bucket: 校验 epoch 未变更 & 未超容量上限<br/>写入 s2/s3 至当前 30s 桶
    Bucket-->>Cache: 合并命中与回源结果
    Cache-->>Caller: 返回脱敏投影 Map（不含 petName）
```

### 4.4 数据库变更
- **零 DDL / 零迁移脚本**：不新增表、不新增索引（6 张主表均按 `PRIMARY KEY (id)` 走索引 `ANY($1)` 扫描，毫秒级返回）。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| **1. 改名后短时间读到旧名字** | 低（仅展示名滞后 ≤ 30s，不影响业务正确性） | 中 | 30s 整点自然刷新；关键改名入口（档案更新/小班改名）可在同节点顺手调用 `invalidate()` 实现本节点 0ms 生效 |
| **2. 误将缓存用于权限/状态强一致校验** | 高（潜在越权或已封禁账号放行） | 低 | 缓存投影类型**刻意剔除** `status`、`deletedAt`、`parentAccountId`、`monitorProfileId` 等鉴权与状态字段，从 TypeScript 类型层面阻断误用 |
| **3. 高并发下同批缺失 ID 重复穿透回源** | 中（突发流量放大 DB 读） | 低 | `KeyedClockBucketCache` 对同一桶内相同缺失 Key 复用在途 Promise（single-flight），并发请求合并为单次查询 |
| **4. 超大实例突发大量不同 ID 导致内存增长** | 中（Serverless 内存波动） | 低 | 30s 跨桶整桶丢弃 + 单桶 `maxEntries = 2000` 硬上限保护 |

---

## 6. 实施计划 (Implementation Plan)

| 阶段 | 任务 | 说明 |
|---|---|---|
| **Phase 1 — 缓存原语** | 实现 `KeyedClockBucketCache<K, V>` | 无定时器 30s 默认刻度、缺失 Key 批量回源、single-flight、空值负缓存、epoch 失效防竞态、容量上限 |
| **Phase 2 — Mapper 补齐** | `TeacherProfileMapper.findByIds` & `CoursewareMapper.findByIds` | 补齐老师档案与课件目录按 ID 数组批量只读查询（`dream.teacher_profiles` / `dream.coursewares`） |
| **Phase 3 — 统一门面** | 实现 `EntityDisplayCacheService` | 封装 6 类实体展示信息批量查询与分级隐私投影，从 `dream-core` 统一导出 |
| **Phase 4 — 测试与版本同步** | 单元测试 + 构建 + `core:sync` | 覆盖刻度换桶、缺失回源、并发合并、负缓存、容量上限、隐私投影隔离、课件/级别批量缓存；同步下游包依赖 |

---

## 7. 安全设计、测试策略、可观测性与回滚 (Production Readiness)

### 7.1 安全设计强制检查清单（9 项基线）
| 序号 | 安全基线 | 落实情况 |
|---|---|---|
| 1 | IDOR 物理隔离 | 缓存不承载归属/鉴权逻辑，投影中剔除所有权限与归属字段 |
| 2 | 高危操作二次验活 | 不涉及写操作；高危验活始终直查 DB |
| 3 | 并发与防重放 | single-flight + `cacheEpoch` 防失效后旧回源覆盖新状态 |
| 4 | 测试后门严控 | 仅通过构造函数 DI `now` 与 `mockMapper` 测试，无任何测试后门 |
| 5 | 敏感信息双端脱敏 | 物理拆分为 `getStudentDisplayByIds`（无小名）与 `getStudentParentDisplayByIds`（显式仅限 1v1 家长视角） |
| 6 | 敏感文件鉴权 | 课件封面 `coverKey` 与级别样例图 `sampleImageKeys` 按 `TDD_STANDARDS.md §2.4` 属于公开宣传素材，非敏感私有凭证 |
| 7 | 账号反查独占 | 不涉及账号反查 |
| 8 | DB 迁移门禁 | 零 DB 迁移 |
| 9 | 前端弹窗与选人契约 | 不涉及前端 |

### 7.2 测试策略
- **确定性时钟单测**（注入伪时钟 `now`）：
  1. 同一 30s 刻度内重复查相同 ID，Mapper 仅被调用 1 次；
  2. 混合查 `[已命中, 未命中]` 时，Mapper 仅收到 `[未命中]`；
  3. 推进时钟跨越 30s 边界（如 `29_999ms → 30_000ms`），自动换桶并重新回源；
  4. 调用 `invalidate()` 后本桶立即失效，且并发在途旧回源不会污染新桶；
  5. 不存在的 ID 触发负缓存，30s 内不再重复穿透 DB；
  6. 超出 `maxEntries` 上限时仍正确返回数据且桶内条目不超限；
  7. `getStudentDisplayByIds` 返回对象物理不包含 `petName` / `realName` 属性。

### 7.3 可观测性与回滚预案
- **可观测性**：缓存层保持纯轻量无噪声日志；回源查询异常直接向上抛出（由调用方如通知适配器按既有 `try/catch` 兜底），不吞掉数据库错误也不缓存异常结果。
- **零风险回滚**：纯增量只读基础设施，无数据库变更；若需回退，只需将调用方切回直调 Mapper 或回滚应用镜像即可。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

| 检查项 | 规范依据 | 合规状态 | 说明 |
|---|---|---|---|
| 无定时器 Serverless 安全 | `TDD_STANDARDS.md §2` | ✅ 通过 | 纯 `Math.floor(now() / 30_000)` 刻度判断，零 `setInterval`/`setTimeout` |
| SQL 仅在 `dream-core` `*Mapper`、显式 `dream.` 前缀 | `GEMINI.md §1` | ✅ 通过 | `TeacherProfileMapper.findByIds` 与 `CoursewareMapper.findByIds` 均为只读 SQL，显式 `dream.` 前缀 |
| 支持 DI 注入 `mockDb` / `mockMapper` | `CODING_STANDARDS.md §2` | ✅ 通过 | 构造函数全量支持可选依赖注入，单测零模块劫持 |
| `dream-core` 零中文 | `GEMINI.md §1` | ✅ 通过 | 纯英文类型、注释与错误码 |
| 禁止缓存权限/状态/财务字段 | `TDD_STANDARDS.md §3` | ✅ 通过 | 仅投影展示名与试课标识，隐私投影物理隔离 |
| 跨包版本同步门禁 | `GEMINI.md §3` | ✅ 通过 | 实施完成后执行 `npm run core:check` / `npm run core:sync` |
