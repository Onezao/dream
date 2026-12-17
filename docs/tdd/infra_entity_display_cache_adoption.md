/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 全站业务模块接入 `EntityDisplayCacheService` 与去连表改造（Phase 1 – Phase 3）

| 文档属性 | 内容 |
|---|---|
| **模块代号** | `infra_entity_display_cache_adoption` |
| **Tech Lead / Owner** | @Dream-Backend-Team |
| **前置基线** | [infra_entity_display_cache.md](./infra_entity_display_cache.md)（30s 刻度 `EntityDisplayCacheService` 底座，含 6 类实体投影） |
| **适用范围** | `dream-core`（M1/M2/M3/M5 Service 与 Mapper）· `dream-backend` / `dream-worker`（Composition Root 依赖注入） |
| **技术基线** | 严格遵循 [TDD_STANDARDS.md](../TDD_STANDARDS.md) §2–§3 与 [CODING_STANDARDS.md](../CODING_STANDARDS.md) §2–§4 |
| **数据库迁移** | **零 DB 迁移**（仅精简 Mapper 只读 SQL `LEFT JOIN` 及在 `CoursewareMapper` 补齐只读 `findByIds`，不改动表结构与索引） |
| **状态** | Active（Phase 1 & Phase 2 已实施；新增 Phase 3 课件/级别缓存接入待实施） |

---

## 1. 上下文与背景 (Context)

`EntityDisplayCacheService` 已作为全站基础设施落地于 `dream-core/src/modules/shared/`，并在 M4B 通知模板引擎及部分通知生产者中稳定运行。其核心机制为**无定时器 30s 刻度内存分桶（`:00` / `:30` 同步换桶） + Single-Flight 请求合并 + 隐私分级投影**（严格区分脱敏展示名与 1v1 家长私域小名）。

然而，除 M4B 通知链路外，系统核心读路径（M3 排课日历、M2/M3 待办聚合、M5 教师周薪结算、M1 家长资产与订单聚合、M2 转课与扣课流水）仍广泛存在两类低效模式：
1. **Service 层直接批量回源**：绕过缓存直接调用 `studentProfileMapper.findNamesByIds`、`findMinimalByIds`、`teacherProfileMapper.findDisplayNamesByIds`、`classMapper.findByIds`、`monitorProfileMapper.findByIds`；
2. **Mapper 层纯展示字段 SQL `LEFT JOIN`**：主查询为了补齐 `student_nickname`、`teacher_display_name`、`class_name`、`monitor_display_name` 等静态展示名，额外挂载多张关联表 `LEFT JOIN`。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 当前痛点
1. **高频读接口数据库负载过高**：`CalendarGridService`（日历/今日课程）与 `WorkspaceAggregationAdapters`（家长/教师工作台首页聚合）属于系统最高频读路径，30s 内相同教师、学员、小班名称被重复查询或跨表 `JOIN`。
2. **课件字典存在明显的 N+1 与高频全表拉取**：课件（`dream.coursewares`）与课件级别（`dream.courseware_levels`）属于全站静态字典数据、无隐私隔离要求，但 `CalendarGridService` 渲染日历时对 `coursewareIds` 与 `levelIds` 逐个执行 `Promise.all(...findById(id))` 造成 N+1 点查；`WorkspaceAggregationAdapters` 在家长端与教师端首页聚合时每次请求都执行 `coursewareMapper.listAll()` 拉取全表（含长文本简介字段），仅为了取几个已绑定课件的标题。
3. **SQL 复杂度与耦合度高**：`TimeslotMapper`、`CourseOrderMapper`、`TransferOrderItemMapper`、`CreditDeductionMapper` 等单表 Mapper 承担了跨 2–4 张表的展示名拼接职责，既违背职责单一原则，也增加索引与执行计划退化风险。
4. **跨模块隐私脱敏口径不统一**：各 Service 直接取 `nickname` / `realName` 时缺乏统一的投影约束，而 `EntityDisplayCacheService` 已在接口层物理隔离 `getStudentDisplayByIds`（零 `petName`）与 `getStudentParentDisplayByIds`（仅 1v1 家长视角）。

### 2.2 不解决的影响
- 高并发时段（如每周一结算/续费高峰、每日开课前集中查看日历）DB 连接池与只读查询压力持续放大；
- 后续若需统一调整实体展示名兜底或脱敏策略，仍需散落修改多处 SQL 与 Service。

---

## 3. 改造范围 (Scope)

### 3.1 范围内 (In Scope) — 第一批、第二批与第三批统一改造

#### 第一批：纯展示查询替换与零风险去 `LEFT JOIN`
1. **M3 排课日历 (`CalendarGridService`)**：
   - 将每日/周日历构建中的 `studentProfileMapper.findMinimalByIds`、`classMapper.findByIds`、`monitorProfileMapper.findByIds` 替换为 `EntityDisplayCacheService`（优先走缓存，保留原 Mapper 作为未注入缓存时的回退）。
   - 明确 `loadStudentDisplayNotes` 边界：由于其同时读取实时 `studentNote` 与 `status`，仅在仅需姓名兜底或拆分展示名时使用缓存，不缓存 `studentNote` 与 `status`。
2. **M2/M3 待办聚合 (`OpsTodoAggregateAdapter`)**：
   - 将代课、异常、续费待办文案组装中的 `classMapper.findByIds` 与 `studentProfileMapper.findNamesByIds` 替换为 `EntityDisplayCacheService`（`getClassDisplayByIds` / `getStudentDisplayByIds`）。
3. **M5 教师周薪结算 (`TeacherSalaryService`)**：
   - 周薪报表生成（批处理）与周薪明细查询中，将 `studentProfileMapper.findNamesByIds`、`classMapper.findByIds` 与 `teacherProfileMapper.findDisplayNamesByIds` 替换为 `EntityDisplayCacheService`。
4. **M1 扣课阻断说明 (`TimeslotMapper.listFutureScheduledByStudent` + `CreditDeductionService`)**：
   - 移除 `TimeslotMapper.listFutureScheduledByStudent` 中纯用于取 `teacher_name` 与 `teacher_monitor_name` 的 `LEFT JOIN dream.teacher_profiles` 与 `LEFT JOIN dream.monitor_profiles`；
   - 由 `CreditDeductionService` 通过 `EntityDisplayCacheService` 批量补齐展示名（Mapper 保留返回 `teacherId` 以供反查，若未提供 `monitorProfileId` 可从 `TeacherProfile` 或教师展示缓存联动/保留精简字段）。
5. **M1/M3 家长与教师工作台聚合 (`WorkspaceAggregationAdapters` + 三个 Mapper)**：
   - `TimeslotMapper.findBookedTimeslotsByStudents`：移除纯取展示名的 `LEFT JOIN dream.student_profiles` 与 `LEFT JOIN dream.teacher_profiles`（**保留**用于确定小组课成员归属与 `GROUP` 过滤的 `LEFT JOIN dream.class_students cs`）。
   - `TimeslotMapper.findUpcomingLessonsForStudents`：移除纯取 `student_nickname` 的 `LEFT JOIN dream.student_profiles sp`（**保留** `cs`、`c`、`tp`、`mp`，因依赖 `tp.classin_qr_key`、`mp.wechat_qr_key` 等实时字段）。
   - `TimeslotMapper.findTeacherDashboardSlots`：移除纯取 `class_name` 的 `LEFT JOIN dream.classes c`（**保留** `LEFT JOIN dream.student_profiles sp`，因依赖实时 `sp.student_note`）。
   - `CourseOrderMapper.listParentOrdersKeyset`：移除 `LEFT JOIN dream.student_profiles` 与 `LEFT JOIN dream.classes`（返回 `classId` 由上层补齐 `packageName`）。
   - `CourseOrderMapper.findPendingRenewalByStudents`：移除纯取 `student_nickname` 的 `LEFT JOIN dream.student_profiles sp`（**保留** `c`、`mp`、`mp_class`，因依赖 `mp.wechat_qr_key` 与 `monitor_profile_id`）。
   - `CreditDeductionMapper.listParentMovementsKeyset`：移除 `LEFT JOIN dream.student_profiles`。
   - 以上在 `WorkspaceAggregationAdapters`（`ProductionParentHomeFeedAdapter` 与 `ProductionTeacherDashboardAdapter`）统一汇合，使用 `EntityDisplayCacheService` 批量补齐 `studentNickname`、`teacherDisplayName`、`className` 与 `packageName`。

#### 第二批：局部去 `LEFT JOIN`（剥离非展示字段依赖）
6. **M2 转课单明细 (`TransferOrderItemMapper.listDetailedByOrderId` + `TransferCollectionService`)**：
   - `TransferOrderItemMapper.listDetailedByOrderId` 移除纯用于展示名的 `sp_orig`、`sp_act`（两次 `LEFT JOIN dream.student_profiles`）以及 `tp_orig`（`LEFT JOIN dream.teacher_profiles`）；
   - **保留** `LEFT JOIN dream.timeslots`、`LEFT JOIN dream.course_orders` 与 `LEFT JOIN dream.classes c`（因 `c.status = 'DISSOLVED_EARLY'` 属于实时业务状态判定，不可走 30s 缓存）；
   - Mapper 返回原始 `originalStudentProfileId`、`actualStudentProfileId`、`originalTeacherId`，由 `TransferCollectionService`（已注入 `EntityDisplayCacheService`）在组装 DTO 时统一补齐 `studentCanonicalName`、`actualStudentCanonicalName`、`originalTeacherName`。

#### 第三批：课件与课件级别字典接入（消除日历 N+1 与首页全表 `listAll()`）
7. **底座扩展 (`CoursewareMapper.findByIds` + `EntityDisplayCacheService`)**：
   - 在 `CoursewareMapper` 补齐只读 `findByIds(ids, client?)` 批量查询（复用既有的 `CoursewareLevelMapper.findByIds`）；
   - 在 `EntityDisplayCacheService` 新增 `getCoursewareDisplayByIds`（投影 `{ id, nameZh, nameEn, coverKey }`）与 `getCoursewareLevelDisplayByIds`（投影 `{ id, coursewareId, nameEn, sampleImageKeys }`），同步扩展 `invalidate('courseware' | 'coursewareLevel', ids?)` 与 Composition Root DI（透传 `coursewareMapper` / `coursewareLevelMapper`）。
8. **M3 排课日历课件与级别去 N+1 (`CalendarGridService`)**：
   - 将 `loadCellMaterials` 中对 `coursewareIds` 与 `levelIds` 的逐条 `Promise.all(...findById(id))` 替换为 `entityDisplayCacheService.getCoursewareDisplayByIds([...coursewareIds])` 与 `entityDisplayCacheService.getCoursewareLevelDisplayByIds([...levelIds])`；
   - 保留原 Mapper 作为未注入缓存时的回退路径（优先走 `findByIds`，兼容旧单测 mock）。
9. **M1/M3 家长与教师首页聚合去全表 `listAll()` (`WorkspaceAggregationAdapters`)**：
   - 移除 `ProductionParentHomeFeedAdapter` 与 `ProductionTeacherDashboardAdapter` 并发查询中的 `coursewareMapper.listAll()` 全表拉取；
   - 改为在拿到 `collected` / `studentProgressEntries` + `classProgressEntries` 的学习进度记录后，汇总去重 `coursewareIds`，调用 `entityDisplayCacheService.getCoursewareDisplayByIds(coursewareIds)` 批量补齐课件标题（`nameEn || nameZh || coursewareId`）；
   - 当无任何活跃课件绑定（`coursewareIds.length === 0`）时直接跳过查询（0 次回源）；未注入缓存时优雅回退至 `coursewareMapper.findByIds` / `listAll()`。

### 3.2 范围外 (Out of Scope)
- **保留的带附加非缓存字段或强状态依赖的查询**：
  - `TimeslotMapper.findUpcomingLessonsForStudents` 中的 `tp`/`mp` JOIN（依赖 `tp.classin_qr_key`、`mp.wechat_qr_key`）与 `CourseOrderMapper.findPendingRenewalByStudents` 中的 `c`/`mp`/`mp_class` JOIN（依赖 `mp.wechat_qr_key`）；
  - `ClassStudentService` 成员列表（同时依赖学生实时 `age` 字段）；
  - `CreditDeductionMapper.findDetailById` / `listByDeductionIdDetailed` 与 `CreditDeductionOrderSliceMapper.listDetailedByOrderId`（按 `account_id` 联合 `monitor_profiles` 与 `admin_accounts` 展示操作人，暂不扩展缓存索引维度）；
  - `TeacherProfileMapper.findById` / `findByAccountId`（主键单行查询同时关联 `monitor_profiles` 与 `price_tiers` 档位金额，低频且依赖实时档位字段）；
  - `LearningProgressService`（写路径强校验 `courseware.status === 'ACTIVE'`，读路径 `hydrateViews` 需返回实时 `coursewareStatus` 与 `currentLevelStatus`）、`CoursewareService` 管理端 CRUD 与 `teacherNotes.adapter` 写操作前校验均保持直查 DB。
- **严禁改造的红线 JOIN**：涉及 IDOR 鉴权、`WHERE` 过滤、`ACTIVE`/`deleted_at` 实时状态检查的 JOIN（如 `ClassStudentMapper`、`StudentProfileMapper` 归属过滤、`TeacherProfileMapper.findById`）一律保持 SQL 原样。
- **写路径失效钩子**：本次不强改所有写接口引入 `invalidate`，仍依赖 30s 刻度自然过期（既有已接失效钩子保持不变）。

---

## 4. 技术方案设计 (Technical Solution)

### 4.1 总体架构与数据流

```mermaid
flowchart LR
    subgraph ReadServices["Service / Adapter 层 (dream-core)"]
        CGS["CalendarGridService"]
        OTA["OpsTodoAggregateAdapter"]
        TSS["TeacherSalaryService"]
        CDS["CreditDeductionService"]
        WAA["WorkspaceAggregationAdapters"]
        TCS["TransferCollectionService"]
    end

    subgraph Cache["共享只读缓存 (30s Clock Bucket)"]
        EDC["EntityDisplayCacheService"]
    end

    subgraph Mappers["Mapper 层 (纯核心表 + 权限/状态过滤)"]
        TM["TimeslotMapper"]
        COM["CourseOrderMapper"]
        CDM["CreditDeductionMapper"]
        TOIM["TransferOrderItemMapper"]
    end

    ReadServices -->|"1. 查询核心业务数据 (无展示名 JOIN)"| Mappers
    ReadServices -->|"2. 收集 ID 批量补齐展示名"| EDC
    EDC -->|"30s 桶未命中时批量回源"| DB[(PostgreSQL dream.*)]
```

### 4.2 C-S-M 分层职责与关键改造契约

| 模块 | Mapper 层变更（SQL 精简） | Service / Adapter 层职责（缓存补齐与兼容） | 缓存调用与隐私分级 |
|---|---|---|---|
| **M3 排课日历** | 无 SQL 变更（底座 `CoursewareMapper` 补齐 `findByIds`） | `CalendarGridService` 构造函数可选注入 `entityDisplayCacheService`；优先调用缓存取学员名、小班名、班长名，并消除 `loadCellMaterials` 中对课件/级别的逐条 N+1 `findById` | `getStudentDisplayByIds`（零 `petName`）、`getClassDisplayByIds`、`getMonitorDisplayByIds`、`getCoursewareDisplayByIds`、`getCoursewareLevelDisplayByIds` |
| **M2/M3 待办** | 无 SQL 变更 | `OpsTodoAggregateAdapter` 构造函数可选注入 `entityDisplayCacheService`；替换原 `classMapper.findByIds` 与 `studentProfileMapper.findNamesByIds` | `getClassDisplayByIds`、`getStudentDisplayByIds` |
| **M5 周薪结算** | 无 SQL 变更 | `TeacherSalaryService` 构造函数可选注入 `entityDisplayCacheService`；在报表生成与明细查看中替换 3 处批量名查询 | `getStudentDisplayByIds`、`getClassDisplayByIds`、`getTeacherDisplayByIds` |
| **M1 扣课阻断** | `TimeslotMapper.listFutureScheduledByStudent` 去掉 `teacher_profiles` 与 `monitor_profiles` JOIN，改返回 `teacherId` | `CreditDeductionService` 拿到未来课格后，用 `teacherId` 调缓存获取 `teacherName`（及关联 `monitorProfileId` 时再查班长名，注：若 `EntityDisplayCacheService` 教师投影不含 `monitorProfileId`，需评估保留 `monitorProfileId` 于 `TeacherDisplayRecord` 或在 `CreditDeductionService` 保留精简回源） | `getTeacherDisplayByIds`、`getMonitorDisplayByIds` |
| **M1/M3 工作台聚合** | `TimeslotMapper`（`findBookedTimeslotsByStudents`、`findUpcomingLessonsForStudents`、`findTeacherDashboardSlots`）、`CourseOrderMapper`（`listParentOrdersKeyset`、`findPendingRenewalByStudents`）、`CreditDeductionMapper`（`listParentMovementsKeyset`）去掉纯展示名 JOIN，保留 `class_students` / `student_note` / QR Key 所需 JOIN | `WorkspaceAggregationAdapters`（`ProductionParentHomeFeedAdapter` & `ProductionTeacherDashboardAdapter`）可选注入 `entityDisplayCacheService`，并发拉取核心数据后批量补齐展示名；`packageName` 找不到小班名时按原逻辑兜底 `'Group Package'` / `'1v1 Package'`；移除首页聚合中重复的 `coursewareMapper.listAll()` 全表拉取，改为按已绑定 `coursewareIds` 批量走缓存 | `getStudentDisplayByIds` / `getTeacherDisplayByIds` / `getClassDisplayByIds` / `getCoursewareDisplayByIds` |
| **M2 转课明细** | `TransferOrderItemMapper.listDetailedByOrderId` 去掉 `sp_orig`、`sp_act`、`tp_orig` 三个 JOIN；保留 `timeslots`、`course_orders` 与 `classes`（读取 `c.status = 'DISSOLVED_EARLY'`） | `TransferCollectionService` 提取 `originalStudentProfileId`、`actualStudentProfileId`、`originalTeacherId`，调缓存补齐 `studentCanonicalName`、`actualStudentCanonicalName`、`originalTeacherName` | `getStudentDisplayByIds`（零 `petName`）、`getTeacherDisplayByIds` |

> **关键设计细节（向后兼容与单测安全）**：
> 1. **可选 DI + 优雅回退**：所有新增 `entityDisplayCacheService?: EntityDisplayCacheService` 的 Service/Adapter 均设为可选依赖；若未注入（如存量隔离单测直接 `new Service(...)`），自动回退到原 Mapper 批量查询或空值兜底，确保不破坏既有单测契约。
> 2. **Teacher 关联班长 ID 投影扩展**：`TimeslotMapper.listFutureScheduledByStudent` 需要同时展示 `teacherName` 与 `teacherMonitorName`。当前 `EntityDisplayCacheService` 的 `TeacherDisplayRecord` 仅含 `{ id, displayName, accountId }`。为彻底消除 `TimeslotMapper` 中的双重 JOIN，可在 `TeacherDisplayRecord` 中安全补充只读字段 `monitorProfileId: string | null`（来自同表 `teacher_profiles.monitor_profile_id`，零额外 SQL 开销），从而使 `CreditDeductionService` 串联 `getTeacherDisplayByIds` → `getMonitorDisplayByIds` 即可完整还原原输出。
> 3. **Composition Root 统一装配**：在 `dream-backend/src/app.ts`、`dream-backend/src/routes/workspace.routes.ts`、`dream-backend/src/controllers/WorkspaceController.ts` 以及 `dream-worker/src/index.ts` 将单例 `entityDisplayCacheService` 注入上述所有目标 Service/Adapter。

### 4.3 去连表改造时序示例（以 `WorkspaceAggregationAdapters` 为例）

```mermaid
sequenceDiagram
    participant API as Controller
    participant WAA as WorkspaceAggregationAdapters
    participant Mappers as Timeslot/Order/Deduction Mappers
    participant Cache as EntityDisplayCacheService
    participant DB as PostgreSQL

    API->>WAA: getParentAssetsSummary(parentAccountId, studentIds)
    par 核心业务数据查询（无展示名 JOIN）
        WAA->>Mappers: findBookedTimeslotsByStudents(...)
        WAA->>Mappers: listParentOrdersKeyset(...)
        WAA->>Mappers: listParentMovementsKeyset(...)
        Mappers->>DB: 单表/必要归属过滤查询
        DB-->>Mappers: 返回含 ID 的精简记录
    end
    WAA->>WAA: 汇总去重 studentIds / teacherIds / classIds / coursewareIds
    par 批量读取 30s 缓存
        WAA->>Cache: getStudentDisplayByIds(studentIds)
        WAA->>Cache: getTeacherDisplayByIds(teacherIds)
        WAA->>Cache: getClassDisplayByIds(classIds)
        WAA->>Cache: getCoursewareDisplayByIds(coursewareIds)
        Note over Cache: 命中 30s 桶直接返回；<br/>仅缺失 Key 批量回源 DB（零全表 listAll）
    end
    WAA-->>API: 组装完整 DTO 返回前端
```

---

## 5. 安全考量 (Security Considerations)

1. **IDOR 与权限过滤物理隔离**：
   - `TimeslotMapper.findBookedTimeslotsByStudents` 中的 `LEFT JOIN dream.class_students cs` 承担“确认当前家长名下学生仍在小班 `ACTIVE` 成员中”的权限过滤职责，**严禁移除**。
   - 所有家长端、班长端查询均先由既有鉴权/Mapper 过滤出有权的业务 ID，再拿结果中的实体 ID 查展示缓存；绝不将缓存作为权限判断依据。
2. **PII 与小名脱敏防线**：
   - `CalendarGridService`、`OpsTodoAggregateAdapter`、`TeacherSalaryService`、`TransferCollectionService` 均属于非 1v1 家长私域视角，严格使用 `getStudentDisplayByIds`（返回体物理不含 `petName` / `realName`）。
3. **软删实体兜底**：
   - 当原记录关联的老师/学员/小班已被软删（`deleted_at IS NOT NULL`）时，缓存返回空，Service 层统一兜底为 `''` 或 `null`（与原 `COALESCE(..., '')` 语义保持一致，不抛异常）。

---

## 6. 风险评估与缓解 (Risks & Mitigation)

| 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| **展示名变更存在最长 30s 延迟** | 低 | 中 | 纯展示名（昵称/小班名）业务可接受 30s 最终一致；关键改名入口后续可按需调用 `invalidate()` |
| **存量单测 Mock 未注入 `EntityDisplayCacheService` 导致 NPE** | 中 | 高 | 所有 Service 保留 `entityDisplayCacheService?: EntityDisplayCacheService` 可选注入与原 Mapper 回退分支；对修改后的 Mapper 同步更新 Mock 与单测 |
| **Mapper 返回类型调整破坏上游调用方** | 中 | 中 | 先全仓检索目标 Mapper 方法的所有调用方（经审计均仅 1 处核心调用方），同步修改 Mapper 返回 DTO 与 Service 装配，并由 `tsc` / `npm run build` 全量门禁兜底 |
| **`TeacherDisplayRecord` 扩展 `monitorProfileId` 影响既有单测断言** | 低 | 低 | 仅在 `TeacherProfileMapper.findByIds` 映射已有的 `monitorProfileId` 字段，既有使用解构或 `toMatchObject` 的测试无影响，全量跑 `dream-core` 单测确认 |

---

## 7. 测试策略 (Testing Strategy)

1. **Mapper 层单测（DI `mockDb`）**：
   - 验证精简后的 SQL 不再包含被移除的展示名 `LEFT JOIN` 子句，且保留了必要过滤 JOIN（如 `class_students`、`classes.status`）；
   - 验证 Mapper 返回原始实体 ID（如 `teacherId`、`classId`、`originalStudentProfileId`）。
2. **Service / Adapter 层单测**：
   - 验证注入 `EntityDisplayCacheService` 时，连续调用相同实体 ID 仅触发 1 次底层 Mapper `findByIds` 回源；
   - 验证未注入 `EntityDisplayCacheService` 时的回退兼容路径；
   - 验证已软删或缺失 ID 的空值兜底语义（`''` / `null` / `'Group Package'`）与旧逻辑完全一致。
3. **全量回归与构建门禁**：
   - `npm test --workspace=@topeetop/dream-core` 与 `npm run build --workspace=@topeetop/dream-core`
   - `npm test --workspace=@topeetop/dream-backend` 与 `npm run build --workspace=@topeetop/dream-backend`
   - `npm test --workspace=@topeetop/dream-worker` 与 `npm run build --workspace=@topeetop/dream-worker`
   - `npm run core:check` / `npm run core:sync`（确保跨包版本联动一致）。

---

## 8. 监控与回滚预案 (Monitoring & Rollback Plan)

### 8.1 监控与可观测性
- 通过数据库慢查询与连接池指标观察高频接口（日历、家长首页、待办聚合）的 DB QPS 与连表耗时下降情况；
- 关注 `@topeetop/telemetry-core` 结构化日志中各接口的 P95 耗时及异常率。

### 8.2 回滚预案
- 本次改造**零数据库结构变更**、**零外部依赖引入**，完全属于代码层查询重构；
- 若线上出现展示名缺失或异常，可直接通过 Git Revert 对应模块 PR 并重新发布服务，分钟级无损回滚，无数据订正成本。

---

## 9. 实施计划 (Implementation Plan)

建议按独立 Task 拆分，交由 `subagent-driven-development` 逐项实施与 Reviewer 复核：

| 阶段 | 任务内容 | 涉及包/模块 | 预计工作量 |
|---|---|---|---|
| **Task 1** | 扩展 `TeacherDisplayRecord` 补充 `monitorProfileId`（零额外 SQL）+ M1 扣课阻断去 JOIN（`TimeslotMapper.listFutureScheduledByStudent` + `CreditDeductionService`） | `dream-core` | 0.5d |
| **Task 2** | M1 家长资产与账单去 JOIN（`TimeslotMapper` / `CourseOrderMapper` / `CreditDeductionMapper` + `WorkspaceAggregationAdapters`） | `dream-core` | 1d |
| **Task 3** | M2 转课单明细去展示名 JOIN（`TransferOrderItemMapper.listDetailedByOrderId` + `TransferCollectionService`，保留 `classes.status`） | `dream-core` | 0.5d |
| **Task 4** | 纯 Service 层批量查询替换（`CalendarGridService` + `OpsTodoAggregateAdapter` + `TeacherSalaryService`）与 `dream-backend` / `dream-worker` Composition Root 装配注入 | `dream-core`, `dream-backend`, `dream-worker` | 1d |
| **Task 5** | 全量单测回归、`npm run build`、`npm run core:sync` 与文档检查（Phase 1 & 2） | `dream-core`, `dream-backend`, `dream-worker` | 0.5d |
| **Task 6 (Phase 3)** | `CoursewareMapper.findByIds` + `EntityDisplayCacheService` 课件/级别投影扩展 + `CalendarGridService` 课件/级别去 N+1 + `WorkspaceAggregationAdapters` 去 `coursewareMapper.listAll()` + Composition Root 透传与全量回归验证 | `dream-core`, `dream-backend`, `dream-worker` | 0.5d |

---

## 10. 本地架构与规范自检表 (`TDD_STANDARDS.md` 合规校验)

| 检查项 | 规范依据 | 状态 | 说明 |
|---|---|---|---|
| **Docs First** | `TDD_STANDARDS.md §1` | ✅ 通过 | 先产出并评审本 TDD，获批后再进入 `subagent-driven-development` 编码 |
| **技术选型零替换** | `TDD_STANDARDS.md §2` | ✅ 通过 | 严格复用无定时器 30s 刻度 `EntityDisplayCacheService`，零 Redis、零 `setInterval` |
| **单 Schema 与 Mapper 规约** | `CODING_STANDARDS.md §2–§3` | ✅ 通过 | SQL 保留在 `*Mapper.ts`，显式 `dream.` 前缀，DI `mockDb` 单测 |
| **IDOR 与权限边界** | `TDD_STANDARDS.md §3` | ✅ 通过 | 保留 `class_students` 归属过滤与 `classes.status` 实时状态 JOIN，缓存绝不用于鉴权 |
| **隐私脱敏防线** | `GLOSSARY.md` / `infra_entity_display_cache.md` | ✅ 通过 | 非 1v1 家长视角统一使用零 `petName` 的 `getStudentDisplayByIds` |
| **双语与错误码** | `CODING_STANDARDS.md §4` | ✅ 通过 | `dream-core` 零硬编码中文，不新增非标准错误码 |
| **跨包版本同步门禁** | `GEMINI.md §3` | ⏳ 待执行 | 实施完成后执行 `npm run core:check` / `npm run core:sync` |
