/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 技术设计文档 (TDD) — M1A：学员与多孩档案中心 (Student Profile)

| 元数据项 | 说明 / 内容 |
|---|---|
| **技术负责人 (Tech Lead)** | @Dream-Architecture |
| **关联需求 / PRD** | [m1a_student_profile.md](../prd/m1a_student_profile.md) / [Prd-v5.md](../Prd-v5.md) / [m0a_auth_and_account.md](../prd/m0a_auth_and_account.md) |
| **关联底座 / 规范 TDD** | [TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) / [infra_shared_foundations.md](./infra_shared_foundations.md) |
| **文档状态** | 已评审定稿 (Approved - 完成红队审查与决策闭环) |
| **适用工程规范** | [GEMINI.md](../../GEMINI.md) / [TDD_STANDARDS.md](../TDD_STANDARDS.md) / [CODING_STANDARDS.md](../CODING_STANDARDS.md) / [BUSINESS_RULES.md](../BUSINESS_RULES.md) / [GLOSSARY.md](../GLOSSARY.md) / [DESIGN.md](../../DESIGN.md) |
| **创建与更新日期** | 2026-11-30 (创建) / 2026-12-01 (红队审查修复：`StudentAssetCheckPort.isReady()` Fail-Closed 禁删防呆、V1.1.1 并发锁与邮箱态复核对齐、IP 限频与 `NicknameHelper` 往返单测补全，标明通道 B 与 30 天窗口决策项；同步将 `Student Note` 上限调整为 3000 字符) / 2026-12-06 (需求增量更新：全量学员档案新增必填 `contactInfo`〔支持手机号/微信 ID、允许跨档案重复、试课转正自动带入〕与选填 `classinQrKey`〔客户端不限原图大小等比压缩 WebP + 私有 S3 鉴权直传〕；新增班长/管理员编辑端口 `PATCH /{monitor\|admin}/student-profiles/:id` 与严格角色投影隔离；同步 `migration_v016` DDL) / 2026-12-07 (对齐 M2A 录单核验规则：`StudentProfileMapper.hasMonitorDynamicAccess` 与 `GET /monitor/students` 动态关联移除 `PENDING_CONFIRM` 未确认单据提前解锁完整联系方式明文，须待收款确认裂变 1v1 TS 后生效；声明 [M2 TDD §4.4](./m2_orders_and_deductions.md) 单学员选中脱敏核验例外指针) / 2026-12-08 (修复班长端动态关联与自家课表上下文同步：将班长本人名下 `ACTIVE` 自家孩子 `sp.account_id = :monitorAccountId` 纳入 `hasMonitorDynamicAccess` / `listDynamicForMonitor` / `listDynamicForMonitorAvailability` 四条件，保持 `PENDING_CONFIRM` 不放行；分离 `GET /monitor/students` 动态全量与 `GET /monitor/trial-students` 试课专查，更新 `GET /admin/students` 返回全校非删除档案；规范前端自家孩子写操作及自家课表进入时同步刷新 `GET /api/dream/v1/me/context`) / 2026-12-08 (对齐 PRD `AC-1A-29`：学员列表卡片新增 `[ 📅 查看课表 ]`——家长 `ACTIVE` 孩子跳 `/parent/schedule?studentProfileId=<id>`，班长/管理员 `ACTIVE` 与 `UNBOUND` 试课卡跳 `/calendar?studentProfileId=<id>&from=students` 并锁定 `activeTab=workbench`；老师端与已归档卡不渲染；课表数据复用 M3A `GET /calendar/student-week`，不新增 M1A 接口，并在该接口补 MONITOR 动态关联 IDOR 守卫) / 2026-12-31 (对齐 PRD `AC-1A-09a`：**放开规范英文名受控修改与归档让名**——新增角色隔离写端口 `PATCH /api/dream/v1/{monitor\|admin}/student-profiles/:id/nickname`、扩展 `GET /parent/nicknames/availability` 支持受权限保护的 `excludeProfileId`、`StudentProfileMapper.updateCanonicalNicknameById` 专用窄更新方法〔保持通用 `update/updateById` 零身份字段〕、事务内 `HANDOVER_FREEZE` 拦截 + `FOR UPDATE` + `23505` 并发兜底 + 审计留痕、提交后 `EntityDisplayCacheService.invalidate('student', [id])` 缓存失效及独立详情页单字段修改弹窗；零 DDL 迁移) |

---

## 1. 背景与上下文 (Context)

学员与多孩档案中心（`m1a`）是 Dream 教务排班与分账管理系统的核心教学主数据模块（SSOT 唯一归口于 [m1a_student_profile.md](../prd/m1a_student_profile.md#46-学员档案唯一归口四支柱生命周期字段锁定留痕与跨实体联动-entity--log-ssot)）。系统严格贯彻**自然人账号与上课学员物理级解耦**：
- **出资家长账号 (`account_id`)**：由 `@topeetop/auth-core` 托管，1 个账号可挂载最多 `10` 个「正式在读 (`ACTIVE`)」学员档案，顶部常驻全局档案切换器（`Profile Switcher`）与 `X-Profile-Id` 上下文穿透；
- **待认领试课档案 (`UNBOUND`)**：由班长或平台管理员预先代建，不绑定家长账号（`account_id IS NULL`），配合 1v1 临时课快速完成试听转化，并支持**双通道认领**（管理员/班长按精准 Email 绑定，或家长端凭规范英文名 + 预留联系方式后四位自助认领）；
- **全局唯一规范英文名 (`nickname`)**：按 `英文名 + 大写姓首字母 + [0–2位小写微调字母] + 年龄(0表示保密)`（如 `AliceZ12` / `AliceZb0`）组装并在全平台大小写不敏感全局唯一；**支持由有权限的关联班长（含建档班长）或平台管理员在「正式在读」「待认领试课」「已归档」态下经专用端口受控修改并立即释放原名给新学员使用**（家长、老师、冻结班长及「已删除」档案仍禁止修改）；对老师端与跨端业务流水物理隐藏中文小名（`real_name`）、**联系方式（`contact_info`）**、**ClassIn 二维码（`classin_qr_key`）**、作息偏好及出资家长账号隐私；
- **四方共管纯文本学生备注 (`Student Note`)**：家长/授权授课老师/关联班长/管理员四方按权限共管 3000 字符纯文本备注，采用乐观版本校验防并发静默覆盖，所有字段级变动与状态跃迁在同一事务内落盘审计。

当前仓库已在 [db-schema/schema.sql](../../db-schema/schema.sql)、[StudentProfileMapper.ts](../../dream-core/src/db/StudentProfileMapper.ts)、[studentProfile.types.ts](../../dream-core/src/types/studentProfile.types.ts) 及 [dream-frontend/src/stores/profile.ts](../../dream-frontend/src/stores/profile.ts) 落地了 V0 基础骨架；本方案在此基础上给出覆盖 M1A 完整闭环的可执行技术架构、数据库建模、API 契约、并发防线与跨模块协同设计。

---

## 2. 问题陈述与动因 (Problem Statement & Motivation)

### 2.1 正在解决的核心痛点
- **多孩家庭与试课转化闭环缺失**：现有 `dream.student_profiles` 仅有基础建档字段，尚未落盘 `student_note`、`preferred_schedule_slots`（常态作息偏好）、`nickname_suffix`、`archive_reason_type`、`trial_owner_monitor_id`、`trial_contact`、乐观锁版本号及 `dream.student_profile_status_logs` 状态时间轴表；
- **并发安全与资产守卫缺口**：缺少双通道认领的原子抢占防重与 5 次失败 30 分钟冷却防爆破、归档前置 5 项在途资产全清零校验（`AC-1A-12a`）、四方并发编辑 `Student Note` 与作息偏好的乐观锁版本校验，以及 `30` 天未认领试课自动归档跑批；
- **跨角色权限裁剪与前端三列表隔离**：班长【所辖学员】需按 1v1 三条动态关系聚合，管理员需物理分流【自家孩子 / 试课学员管理 / 全员学员列表】，老师端【我的学员】须物理隐藏中文小名、作息偏好、价位、总余额及内部变更日志，并仅展示本轮本人授课进度（`本轮 已上X次/共Y次`）。

### 2.2 为什么必须现在解决？
- **业务驱动**：`M1C`（小班成员绑定/归档自动解绑）、`M2A`（购课裂变与同家庭课次划转）、`M2B`（课次清退）、`M3A/M3D`（日历与排课工作台、快速建试课档）、`M1E`（在学课件进度）与 `M0A`（账号注销前置清零）均以 M1A 学员档案为核心主键与权限锚点。
- **技术驱动**：先于排课与订单模块固化 `StudentProfile` 数据模型、DTO 角色脱敏投影、5 项资产校验端口与跨实体原子联动边界，可避免下游重复查询或绕过 `StudentProfileMapper` 产生脏写。

### 2.3 不解决的代价 (Impact of NOT Solving)
- 双通道并发认领或同一家长超额建档在并发请求下可能突破 `10` 个上限或重复归集资产；
- 缺少 `archive_reason_type` 双型隔离与 5 项在途资产守卫，会导致有未结课次/HOLD 的学员被误删或试课池与家庭归档混杂；
- 若不在服务端 DTO 层按角色物理裁剪 `real_name`、联系方式与价位，将发生隐私泄露与前端越权展示风险。

---

## 3. 范围边界 (Scope)

### ✅ 本期必须交付 (In Scope - V1)
1. **数据库与迁移 (`db-schema`)**：升级 `dream.student_profiles`（补齐状态机、双归档类型、备注、作息偏好、**全量必填 `contact_info` 与选填 `classin_qr_key`**、试课归属、乐观锁版本号与防重索引），新增 `dream.student_profile_status_logs` 与 `dream.student_claim_guards`，复用 `dream.audit_logs`；
2. **领域层与 Mapper (`dream-core`)**：升级 `StudentProfileMapper`、`StudentProfileStatusLogMapper`、`StudentClaimGuardMapper`，落地 `NicknameHelper`（生成、正则与自右向左无歧义反解析）、`StudentProfileService`、`TrialStudentService`、`StudentClaimService`、`StudentLifecycleService`，定义 `StudentAssetCheckPort` 与跨模块联动端口；扩展 `FILE_BIZ_POLICY_MAP` 新增私有资源类型 `student_classin_qr`；
3. **API 与鉴权层 (`dream-backend`)**：按角色镜像前缀挂载 `/parent/*`、`/monitor/*`、`/teacher/*`、`/admin/*` 接口（含班长/管理员按权限编辑学员档案的 `PATCH /{monitor|admin}/student-profiles/:id`），严格绑定 `JwtAuthHook`、`authenticateAndResolveProfile`、`requireRole` 与高危操作 `verifyActiveAccount`；支持 `student_avatar`（公开）与 `student_classin_qr`（私有鉴权）预签名 `PUT` 直传；
4. **后台批处理 (`dream-worker`)**：每日 `02:30`（`Asia/Shanghai`，在 `02:00` 自动结课后）扫描超 30 个自然日且满足 5 项清零的 `UNBOUND` 试课档案并幂等归档；
5. **前端交互与离线策略 (`dream-frontend`)**：多孩切换器与认领入口、极简/完整建档与 `vue-cropper` `256×256` WebP 头像、**必填联系方式（明文查看与一键复制）及选填 ClassIn 二维码（选图不限原图大小、客户端等比压缩 WebP 直传私有桶与预览/替换/清空）**、三合一三大列表与单级分段器（数字唯一出口）、Mode A 端侧排序/1-2 字母检索/超 10 人首字母索引、综合档案抽屉（`Student Note` 唯一编辑入口与长文本折叠）、**学员卡片 `[ 📅 查看课表 ]` 入口与来源 Tab 锁定（家长 Tab 2 / 班长管理员 Tab 3）**、`L2/L3/L4` 缓存隔离。

### ❌ 本期明确不做 (Out of Scope - V1)
- 不支持双家长账号共同绑定/共管同一位孩子（严格一对多单向归属）；
- 不支持已绑定家长的「正式在读」档案跨家长账号任意迁徙合并；
- 不提供任何前端或后端物理删库接口，「已删除」档案原规范昵称永久占用不释放；不支持家长自助修改规范英文名、批量改名、修改「已删除」档案规范英文名，或放开班长修改「正式在读」学员其他基础资料与「已归档」档案除规范英文名外的任何字段；改名后不推送端内通知或邮件；
- 班长【所辖学员】严格只保留 1v1 三条动态关联，不混入纯本人主理 `M1C` 小班的外组学员；
- 不做联系方式短信/微信实名核验，不做 ClassIn 二维码内容解析/有效性校验或与 ClassIn 平台自动同步，严禁向老师端及非关联班长透出。

### 🔮 未来规划与演进 (Future Considerations - V2+)
- 若全校在读学员突破 `1,000` 人阈值，【全员学员列表】与【所辖学员】可由模式 A（端侧全量）平滑升级为模式 C（服务端 Keyset 分页检索）；
- `dream.student_profile_status_logs` 与 `dream.audit_logs` 留存满 1–2 年后按自然年转入低成本冷存表。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 架构全景与分层职责（严格对齐 C-S-M 与 TDD_STANDARDS）

- **表现层 (`dream-frontend` · Vue 3 + Pinia + TDesign + 100% Tailwind CSS)**：
  - **列表与排序选型（对齐 `TDD_STANDARDS.md §2.1 模式 A`）**：家长名下孩子（$\le 10$）、班长所辖学员、试课学员及全校在读学员（单校 $\le 500$ 条）均采用**端侧全量 + Pinia `computed` 0ms 过滤排序**；搜索按规范英文名（含 `1–2` 字母前缀，大小写不敏感）匹配并自动切为 `A → Z`；超过 `10` 人时在搜索栏下方展示默认收起的 `[ 🔤 首字母索引 ▾ ]`；
  - **长文本折叠与零重复入口**：单学生列表卡内 `Student Note` / `Process Note` 将换行收敛为空格后按 `1 行 / ≤ 36–40 字符` 折叠；综合档案抽屉内按 `2 行 / ≤ 64 字符` 折叠并提供 `[ 展开全文 ▾ ]`；全页严格仅在【学生备注】区块右上角保留唯一 `[ 编辑备注 ]` 入口；
  - **头像裁剪与 ClassIn 二维码直传**：
    - **学员头像**：使用 `AvatarCropperModal.vue`（`vue-cropper` `1:1` 交互裁切 + Canvas 导出 `256×256` `image/webp` Blob）请求 `POST /api/dream/v1/files/upload-url`（`bizType: 'student_avatar'`）直传 S3 公开头像前缀，前端仅提交 `avatarKey`；
    - **ClassIn 二维码（选填）**：不限制用户所选原始图片体积，支持常见图片格式，浏览器端通过 `uploadProportionalWebpAsset` 使用 Canvas 保留原始纵横比等比例压缩为 **`image/webp`（最大宽 `768px`、`<= 1MB`）**，申请 `bizType: 'student_classin_qr'` 预签名 `PUT` URL 直传私有 S3 前缀，前端提交 `classinQrKey`（支持传 `null` 清空）；展示与放大预览时按 `POST /api/dream/v1/files/private-read-url` 获取短时效私有读签名 URL（`60–300s`）；
    - **联系方式（必填）与列表卡片快捷操作**：建档与编辑表单强校验 `contactInfo` 去首尾空格后 `3–64` 字符，支持同一家庭多孩或本人重复填报；班长/管理员在【所辖学员 / 全校学员 / 试课学员】卡片及抽屉中可直接明文查看、一键复制联系方式，以及点击 `[ 📱 ClassIn 二维码 ]` 弹窗放大预览（老师端 UI 与组件状态中 100% 不渲染该两字段）。
  - **学员列表卡片课表穿透（PRD `AC-1A-29`）**：`StudentListView.vue` 卡片动作组按角色提供唯一 `[ 📅 查看课表 ]`——家长仅 `ACTIVE` 孩子跳 `/parent/schedule?studentProfileId=<id>`（Tab 2 自家课表并选中该孩子）；班长/管理员对 `ACTIVE` 与 `UNBOUND` 试课卡跳 `/calendar?studentProfileId=<id>&from=students`，`CalendarView.vue` 以 `from=students` 锁定底栏 `activeTab: 'workbench'`、标题 `[规范英文名] 的课表`、`< 返回` 回 `/monitor/students` 或 `/admin/students`；老师端与已归档卡不渲染该入口。课格权限沿用模式 Z，课表数据仍由 M3A `GET /calendar/student-week` 提供，M1A 不新增接口；
  - **独立详情页规范英文名受控修改弹窗（PRD `AC-1A-09a`）**：在 `StudentDetailView.vue`【基础资料】区块的规范英文名旁按权限渲染独立轻量 `[ 修改 ]` 按钮（仅 `admin` 及非 `HANDOVER_FREEZE` 的 `monitor` 可见，覆盖 `ACTIVE` / `UNBOUND` / `ARCHIVED`；`parent`、`teacher` 与冻结班长隐藏）；点击呼出单字段 `DreamModal`（复用 `DreamFormInput`、`DreamButton` 与 `parseApiFormError`，100% Tailwind CSS），输入停顿防抖调用 `GET /parent/nicknames/availability?nickname=...&excludeProfileId=<id>` 实时校验格式与查重并展示最多 3 个可点选推荐微调胶囊，按状态呈现试课认领/归档让名提示，提交走 L4 `NetworkOnly` `PATCH /{monitor|admin}/student-profiles/:id/nickname`，成功后即时刷新详情数据并在操作班长自家孩子时同步刷新 `authStore.fetchDreamContext()`；
  - **PWA 四级缓存**：`L2` (`LocalStorage + Pinia`) 缓存 `dream_active_profile_id` 与自家孩子精简列表（在 `StudentListView.vue` 完成自家孩子新建、修改、自助认领、归档、再激活、删除后立即调用 `authStore.fetchDreamContext()` 刷新，并在 `CalendarView.vue` 进入自家课表模式初始化时同步刷新，避免 `familyChildren` 读取过期空态缓存）；`L3` (`IndexedDB`) 按 `[accountId, roleScope, storeKey]` 分区缓存脱敏只读档案快照；`L4` (`NetworkOnly`) 严格覆盖建档、改备注、认领、归档、再激活、删除等所有写操作（断网禁用）。
- **控制器与路由层 (`dream-backend` · Fastify + `fastify-type-provider-zod`)**：
  - 按 `PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md` **1:1 角色镜像前缀**挂载：`parentStudentRoutes`（`/api/dream/v1/parent/*`）、`monitorStudentRoutes`（`/api/dream/v1/monitor/*`）、`teacherStudentRoutes`（`/api/dream/v1/teacher/*`）、`adminStudentRoutes`（`/api/dream/v1/admin/*`）；
  - 所有写接口与敏感操作（认领绑定、归档、删除、再激活）强制叠加 `verifyActiveAccount`（策略 B 实时校验未被封禁）；所有参数经过 Zod Fail-Fast 校验，Controller 零 SQL、零业务判断。
- **领域服务层 (`dream-core` · `@topeetop/dream-core`)**：
  - `NicknameHelper`：规范英文名组装、正则校验（`^[A-Za-z]{1,24}[A-Z][a-z]{0,2}\d{1,2}$`）、自右向左无歧义解析（支撑 2 字段极简试课建档）与首字母递增推荐；
  - `StudentProfileService`：家长端/班长端/管理员端档案查询（含多角色 DTO 隐私裁剪：**仅对所属家长、动态关联班长/建档班长、平台管理员下发 `contactInfo` 与 `classinQrKey`，对老师端及非关联班长物理裁剪**）、自家孩子建档（`pg_advisory_xact_lock` 防并发突破 `10` 上限）、多角色基础信息更新（按 `parent`/`monitor`/`admin` 鉴权及 `ACTIVE`/`UNBOUND` 状态裁剪可写字段白名单，并将 `contactInfo`、`classinQrKey` 变更随 `AuditHelper.computeFieldDiff` 写入 `dream.audit_logs`）、**受控规范英文名修改（`updateCanonicalNicknameByStaff`，覆盖 `ACTIVE` / `UNBOUND` / `ARCHIVED`，严格校验 `monitor` 非 `HANDOVER_FREEZE` 与档案关联权限、事务内 `FOR UPDATE` + `excludeId` 查重 + PG `23505` 并发兜底、反解析同步前缀组件而不改 `age`、写入 `audit_logs` 并在提交后调用 `entityDisplayCacheService?.invalidate('student', [profileId])`）**、`Student Note` / 作息偏好乐观锁并发更新（`version` 校验）；
  - `TrialStudentService`：试课档完整/极简建档（统一写入 `contact_info` 与选填 `classin_qr_key`，同步镜像 `trial_contact` 向下兼容）、试课列表 4 互斥子集投影与剩余归档天数计算、`30` 天自动归档批处理逻辑；
  - `StudentClaimService`：双通道原子抢占认领（通道 A 校验目标账号 `ACTIVE` + 非在职/冻结教职及管理员 + 在读 `< 10`；通道 B 连续 5 次失败锁定 30 分钟 + 统一模糊报错，基于 `COALESCE(NULLIF(contact_info, ''), trial_contact)` 末 4 位核验）、认领转正时原预留 `contactInfo` 与 `classinQrKey` 随主档无缝带入正式态、跨实体资产归集；
  - `StudentLifecycleService`：删除（严格 `0` 历史 TS 且 `0` 历史购课单）与归档（5 项资产清零守卫 + `TRIAL_EXPIRED` / `OFFICIAL_PAUSED` 不可变绑定 + 关停自动续费 + 解除 `M1C` 小班活跃成员绑定）及同类型手工再激活。
- **数据访问层 (`dream-core/src/db/*Mapper.ts`)**：
  - 严守一表一 Mapper 与 DI 注入 `DatabaseService`：`StudentProfileMapper`、`StudentProfileStatusLogMapper`、`StudentClaimGuardMapper`、`AuditLogMapper`；所有 SQL 显式声明 `dream.` 前缀，主键统一 `generateShortUuid()`（`VARCHAR(12)`）。

### 4.2 核心规则、状态机与跨实体联动设计

#### 1. 规范英文名自右向左无歧义解析、受控修改与归档让名
- **组装公式**：`englishName + surnameInitial.toUpperCase() + (nicknameSuffix || '') + String(age)`，校验正则 `^[A-Za-z]{1,24}[A-Z][a-z]{0,2}(0|[1-9]\d?)$`（总长 `3–29` 字符，`age` 为 `0–99` 无前导零整数，`0` 表示保密）。
- **无歧义解析算法（极简 2 字段建档 & 规范英文名修改）**：从字符串右侧向左切分：① 末尾 `1–2` 位数字 $\rightarrow$ `age`（`0` 记保密）；② 紧邻其前 `0–2` 位连续小写字母 $\rightarrow$ `nicknameSuffix`；③ 再向前紧邻的 `1` 位大写字母 $\rightarrow$ `surnameInitial`；④ 剩余最左侧 `1–24` 位纯英文字母 $\rightarrow$ `englishName`。注：因 `surnameInitial` 恒为大写 `[A-Z]` 且 `nicknameSuffix` 严格限纯小写 `[a-z]{0,2}`，故即便 `englishName` 以小写结尾（如 `AlicebC12` $\rightarrow$ `englishName='Aliceb', surnameInitial='C', nicknameSuffix='', age=12`），`C` 右侧不含大写字母，自右向左切分仍数学无歧义；Phase 2 强制为 `NicknameHelper` 落地包含 `AlicebC12` / `AliceZb12` / `MaryJoK9` / `AliceZ0` 的 **round-trip 往返单测**。
- **受控修改、前缀同步与归档让名策略（对齐 `PRD AC-1A-09a`）**：
  - **写路径隔离**：通用基础资料更新方法 `StudentProfileMapper.update()` / `updateById()` 及 `PATCH /parent/student-profiles/:id` / `PATCH /{monitor|admin}/student-profiles/:id` **继续物理剔除** `englishName`、`surnameInitial`、`nicknameSuffix`、`nickname` 四字段；规范英文名修改统一经专用窄方法 `StudentProfileMapper.updateCanonicalNicknameById(id, identity, client)` 与专用端口 `PATCH /{monitor|admin}/student-profiles/:id/nickname` 承接，确保家长端与普通资料编辑零越权面，且「已归档」档案其余字段保持 100% 只读锁定；
  - **年龄独立原则**：修改规范英文名时按自右向左反解析同步更新 `english_name`、`surname_initial`、`nickname_suffix`、`nickname`，**明确不修改 `student_profiles.age`**（仅保存规范名后缀数字）；后期单独编辑 `age` 字段仍不自动重算 `nickname`；
  - **全库唯一与旧名即时释放**：数据库唯一索引 `uq_student_profiles_nickname_lower ON dream.student_profiles (LOWER(nickname))` 不加 `WHERE deleted_at IS NULL` 过滤，天然覆盖 `ACTIVE` / `UNBOUND` / `ARCHIVED` / `DELETED` 全量档案；更新目标行 `nickname` 后，PostgreSQL 原子释放旧 `LOWER(nickname)` 槽位并加锁校验新值，并发冲突命中 PG `23505` 时由 Service 捕获转为 `409 NICKNAME_ALREADY_EXISTS`；「已删除」档案（`deleted_at IS NOT NULL`）经 `findByIdForUpdate` 过滤返回 `404 PROFILE_NOT_FOUND` 永不可改、原名永不释放；
  - **幂等与仅改大小写**：新旧值逐字符全等（`next === existing.nickname`）直接空操作返回且不写 `dream.audit_logs`；仅调整大小写（如 `aliceZ12 -> AliceZ12`）因 `existsByNicknameCaseInsensitive(next, profileId)` 排除自身而放行落盘并写审计日志；
  - **下游读缓存一致性**：事务提交后立即执行 `entityDisplayCacheService?.invalidate('student', [profileId])`（DI 注入 `StudentProfileServiceDeps`），同节点 0ms 刷新 `CalendarGridService` / `OperationRecordQueryService` / `TransferCollectionService` / `TeacherSalaryService` / `WorkspaceAggregationAdapters` 展示名，多节点最长于下一整点分钟 `:00` 自动同步。

#### 2. 生命周期状态机与双归档隔离
- `status` 枚举：`ACTIVE`（正式在读）、`UNBOUND`（待认领试课）、`ARCHIVED`（已归档）；软删除使用 `deleted_at IS NOT NULL` 标记。
- `archive_reason_type`（不可变归档类型）：`NULL`（未归档） / `OFFICIAL_PAUSED`（正式暂别归档） / `TRIAL_EXPIRED`（试课失效归档）。
- **手工再激活硬守卫**：`OFFICIAL_PAUSED` 仅可由家长本人或管理员再激活为 `ACTIVE`（且校验在读 `< 10`）；`TRIAL_EXPIRED` 仅可由建档班长或管理员再激活为 `UNBOUND`（重置 `reactivated_at = NOW()`、`reactivate_count += 1`，从次日零点所在自然日起重算 30 天有效期）。

#### 3. 乐观锁防并发覆盖（`Student Note` & 作息偏好）
- 表内独立维护 `note_version INTEGER NOT NULL DEFAULT 1` 与 `schedule_pref_version INTEGER NOT NULL DEFAULT 1`；
- 任一方提交修改时必须携带当前读取到的 `noteVersion` / `schedulePrefVersion`，SQL 执行原子条件更新：
  `UPDATE dream.student_profiles SET student_note = $1, note_version = note_version + 1, updated_at = NOW() WHERE id = $2 AND note_version = $3 AND status IN ('ACTIVE', 'UNBOUND') AND deleted_at IS NULL RETURNING *;`
- 若影响行数为 `0` 且记录存在且未归档，Service 抛出 `409 Conflict (STALE_DATA_CONFLICT)`，前端弹窗提示“内容已被其他老师/家长更新，请刷新核对最新内容后再保存”；若值与库内完全一致则直接幂等返回，不写 `dream.audit_logs`。

#### 4. 第 2 层跨实体同事务联动边界（Ports & Adapters + 跨模块端口）
- 为保持 `dream-core` `L2 -> L5` 无环分层，M1A 通过端口接口与暴露方法在**同一 `PoolClient` 事务内**协同上下游：
  - `StudentAssetCheckPort`（含 **`isReady(): boolean`** 强制防呆契约 + `inspectDeletionAndArchiveGuard(studentProfileId, client)`）：聚合查询 `dream.timeslots`（历史总数、`PENDING_SCHEDULE` 数、未来及当日未结课 `SCHEDULED` 数、`is_hold = TRUE` 数）、`dream.course_orders`（历史总数、`PENDING_PAYMENT` 数）与 `M5A` 待处理异常回退数；**Fail-Closed 红线：在下游 `M2A/M3A/M1C` 真实适配器全部接入前，过渡占位适配器 `isReady()` 必须返回 `false`；`StudentLifecycleService`（`/archive` 与 `DELETE` 接口）及 `dream-worker` 自动归档 Cron 检测到 `!assetCheckPort.isReady()` 时必须直接阻断并抛出 `503 GUARD_NOT_READY` / 跳过跑批，严禁静默返回 0 放行任何归档或删除**；
  - **对齐 M0A `V1.1.1` 注销并发防线**：`StudentProfileService.createOfficial`、`StudentClaimService.executeClaim`、`StudentLifecycleService.reactivateOfficial` 在事务内获取 `BaseMapper.lockAccountScope(targetAccountId, client)` 后，必须同步通过 `AuthAccountPort.findByIds([targetAccountId], client)` 复核目标账号仍处于 `ACTIVE`（严禁并发注销后产生孤儿活跃学员）；
  - `StudentClaimPropagationPort.propagateClaimedAssets(studentProfileId, targetAccountId, channel, client)`：认领转正时同事务更新 `M2A` 试课购课单归属账号（`holder_id` 不变）；当 `channel === 'SELF_CLAIM'`（通道 B 自助认领）且存在原建档班长时，同步触发 **M4 站内知会给原建档班长**（实现“低熵免打扰 + 事后可审计纠偏”闭环）；
  - `StudentArchivePropagationPort.onStudentDeactivatedFromActive(studentProfileId, actorAccountId, mode, client)` (`mode: 'ARCHIVE' | 'DELETE'`)：归档时关停 `M2A` 自动续费配置；**正式学员归档或空档软删除时**，均同事务将 `M1C` `dream.class_students` 活跃小班成员绑定置为 `REMOVED` 并记小班日志；
  - **试课归属批量改绑端口（供 M1B 班长离职 / M0A 账号封禁强绑调用）**：`TrialStudentService.reassignTrialOwner(fromMonitorId, toMonitorId, actorAccountId, traceId, client)`——在同一事务内将该班长名下全部 `status = 'UNBOUND' AND deleted_at IS NULL` 的试课档案 `trial_owner_monitor_id` 更新为新在职班长，并逐条追加写入 `dream.student_profile_status_logs`（`trigger_source = 'MONITOR_HANDOVER_REBIND'`）与 `dream.audit_logs`。

#### 5. 既有源码兼容性修复与字段冻结说明（必改项）
- **修复名额计数口径缺陷**：现有 [StudentProfileMapper.ts](../../dream-core/src/db/StudentProfileMapper.ts) 的 `countActiveByAccountId` 仅过滤 `WHERE account_id = $1 AND deleted_at IS NULL`，**漏判 `status = 'ACTIVE'`**，会导致已归档 (`OFFICIAL_PAUSED`) 孩子继续占用 10 个在读名额。必须重构为显式过滤 `AND status = 'ACTIVE'`（与 `countOfficialActiveByAccountId` 对齐）；
- **不可变字段物理剔除与可空修正**：现有 [studentProfile.types.ts](../../dream-core/src/types/studentProfile.types.ts) 中 `account_id` / `accountId` 需调整为 `string | null`（支撑 `UNBOUND` 试课）；`UpdateStudentProfileDbInput` 与 `StudentProfileMapper.update()` 必须**物理移除 `englishName`、`surnameInitial`、`nickname` 更新分支**，杜绝 Mapper 层意外放开锁定字段；`create()`/`update()` 补充写入 `status`、`nickname_suffix`、`trial_owner_monitor_id`、`contact_info`、`classin_qr_key`、`trial_contact`、`preferred_schedule_slots`；
- **系统尚未正式上线与原 `trial_contact` 兼容演进**：因系统尚未上线，无需编写复杂历史数据清洗脚本，新库/本地开发库通过 `migration_v016` 直接新增 `contact_info` 与 `classin_qr_key` 列并一次性把 `trial_contact` 同步填充至 `contact_info`；`StudentProfileMapper` 读映射采用 `row.contact_info || row.trial_contact || ''` 兼容过渡，`trial_contact` 列随试课写入同步镜像保留而不执行破坏性 `DROP COLUMN`；
- **旧字段 `preferred_course_type_ids` 兼容处置**：[schema.sql](../../db-schema/schema.sql) 既有 `preferred_course_type_ids JSONB` 列保留数据库默认值 `'[]'::jsonb` 向下兼容（不执行破坏性 `DROP COLUMN`），新业务接口与 DTO 一律不再读写该列，作息偏好统一由 `preferred_schedule_slots` 承载。

### 4.3 核心架构时序流向图 (Mermaid Sequence Diagrams)

#### 1. 双通道认领试课档案与原子抢占防重时序

```mermaid
sequenceDiagram
    autonumber
    actor Actor as 家长(自助) / 班长·管理员(后台绑定)
    participant Ctrl as StudentClaimController
    participant Guard as Auth + verifyActiveAccount
    participant Svc as StudentClaimService
    participant DB as PostgreSQL (dream.*)

    Actor->>Ctrl: 提交认领请求 (通道A targetEmail / 通道B nickname + contactLast4)
    Ctrl->>Guard: Zod校验 + JwtAuthHook + 策略B实时验活
    Guard-->>Ctrl: 放行 (actorAccountId, roles)
    Ctrl->>Svc: executeClaim(...)
    Svc->>DB: BEGIN TX
    alt 通道B 家长自助认领
        Svc->>DB: 查询 dream.student_claim_guards (locked_until > NOW() 则拦截 429 CLAIM_RATE_LIMITED)
    else 通道A 后台输入 Email 绑定
        Svc->>Svc: AuthAccountPort 校验目标账号 ACTIVE 且非在职/冻结班长/老师/管理员
    end
    Svc->>DB: pg_advisory_xact_lock(hashtext(targetAccountId))
    Svc->>DB: 校验目标家长 ACTIVE 档案数 < 10
    Svc->>DB: UPDATE dream.student_profiles SET account_id=$1, status='ACTIVE', claimed_at=NOW() WHERE id=$2 AND status='UNBOUND' AND deleted_at IS NULL RETURNING *
    alt 未更新任何行 (已被并发抢占或已归档)
        Svc->>DB: ROLLBACK (通道B在独立短事务累计失败次数，满5次锁30分钟)
        Svc-->>Ctrl: 409 PROFILE_ALREADY_CLAIMED / 404 CLAIM_MATCH_NOT_FOUND
    else 抢占成功
        Svc->>DB: 通道B清零失败计数；调用 StudentClaimPropagationPort 归集 M2A 试课购课单
        Svc->>DB: INSERT dream.student_profile_status_logs (UNBOUND -> ACTIVE)
        Svc->>DB: INSERT dream.audit_logs (CLAIM_BOUND)
        Svc->>DB: COMMIT TX
        Svc-->>Ctrl: 200 OK (返回 StudentProfileDto)
    end
```

#### 2. 档案归档五项清零守卫与 M1C/M2A 同事务联动时序

```mermaid
sequenceDiagram
    autonumber
    actor User as 家长 / 建档班长 / 管理员
    participant Ctrl as StudentLifecycleController
    participant Svc as StudentLifecycleService
    participant DB as PostgreSQL (dream.*)

    User->>Ctrl: POST /archive (或 DELETE 空档)
    Ctrl->>Svc: archiveProfile(profileId, actor, traceId)
    alt !studentAssetCheckPort.isReady() (M2A/M3A/M1C 真实表与适配器未就绪)
        Svc-->>Ctrl: 503 GUARD_NOT_READY (Fail-Closed 阻断，严禁空门卫返回0放行)
    end
    Svc->>DB: BEGIN TX + SELECT ... FOR UPDATE 锁定目标 student_profiles 行
    Svc->>DB: 校验操作权 (正式归属家长/管理员；试课归属建档班长/管理员)
    Svc->>DB: StudentAssetCheckPort 查询 5 项在途资产 & 历史 TS/订单总数
    alt 存在任一在途资产 > 0 (归档阻断)
        Svc->>DB: ROLLBACK
        Svc-->>Ctrl: 409 ARCHIVE_BLOCKED_ACTIVE_ASSETS (details 含 5 项明细计数)
    else 5 项全为 0
        Svc->>DB: UPDATE dream.student_profiles SET status='ARCHIVED', archive_reason_type=..., archived_at=NOW()
        Svc->>DB: 关停 M2A 自动续费配置；解除 M1C 小班活跃成员绑定
        Svc->>DB: INSERT dream.student_profile_status_logs + dream.audit_logs
        Svc->>DB: COMMIT TX
        Svc-->>Ctrl: 200 OK (返回归档结果及下一位激活孩子ID)
    end
```

#### 3. 关联班长 / 管理员修改规范英文名与缓存失效时序

```mermaid
sequenceDiagram
    autonumber
    actor Staff as 关联班长 / 平台管理员
    participant Ctrl as StudentController
    participant Guard as Auth + requireRole + verifyActiveAccount
    participant Svc as StudentProfileService
    participant DB as PostgreSQL (dream.*)
    participant Cache as EntityDisplayCacheService

    Staff->>Ctrl: PATCH /api/dream/v1/{monitor|admin}/student-profiles/:id/nickname
    Ctrl->>Guard: 校验 JWT + 角色(monitor/admin) + 账号验活 + Zod 格式校验
    Ctrl->>Svc: updateCanonicalNicknameByStaff(actor, profileId, body, traceId)
    Svc->>DB: BEGIN TX + SELECT ... FOR UPDATE (deleted_at IS NULL)
    alt 档案不存在或已软删除
        Svc-->>Ctrl: 404 PROFILE_NOT_FOUND
    else 班长角色校验
        Svc->>DB: 查 monitor_profiles 状态与档案关联权 (ACTIVE/UNBOUND/ARCHIVED)
        alt 班长已离职或无该档案访问权
            Svc-->>Ctrl: 403 PROFILE_ACCESS_DENIED
        else 班长处于 HANDOVER_FREEZE
            Svc-->>Ctrl: 403 MONITOR_HANDOVER_FROZEN
        end
    end
    Svc->>Svc: parseCanonicalNickname(nickname) 解析 englishName/surnameInitial/nicknameSuffix (不动 age)
    alt 与当前 nickname 逐字符完全一致
        Svc->>DB: COMMIT (空操作，不写审计日志)
        Svc-->>Ctrl: 200 OK ({ data: projectedDto })
    else 发生实际变更 (含仅改大小写)
        Svc->>DB: existsByNicknameCaseInsensitive(nextNickname, excludeId=profileId)
        alt 已被其他任意档案占用 (含已归档/已删除)
            Svc->>DB: ROLLBACK
            Svc-->>Ctrl: 409 NICKNAME_ALREADY_EXISTS
        else 全局唯一可用
            Svc->>DB: UPDATE dream.student_profiles SET english_name, surname_initial, nickname_suffix, nickname, updated_at=NOW() WHERE id=$1 AND deleted_at IS NULL (捕获 23505 转 409)
            Svc->>DB: INSERT dream.audit_logs (STUDENT_PROFILE_UPDATED 变更前后快照，零通知)
            Svc->>DB: COMMIT TX
            Svc->>Cache: invalidate('student', [profileId])
            Svc-->>Ctrl: 200 OK ({ data: projectedDto })
        end
    end
```

### 4.4 核心 API 契约设计 (API Contracts)

> **路由镜像、DTO 脱敏与核心查询口径铁律**：
> - 全部接口按 `/api/dream/v1/{parent|monitor|teacher|admin}/...` 物理隔离挂载；
> - **课表入口只读指针（不新增 M1A 接口）**：卡片 `[ 📅 查看课表 ]` 仅做前端导航，课表数据读取复用 [M3A TDD §4.4](./m3a_m3d_calendar_and_scheduling.md) 的 `GET /calendar/student-week`；`UNBOUND` 试课仅建档/负责班长与管理员可读，`PARENT` 仅本人 `ACTIVE` 孩子，`TEACHER` 一律 `403`；
> - **服务端投影防越权**：`teacher` 角色接口物理不返回 `realName`（中文小名）、`preferredScheduleSlots`、`contactInfo`、`classinQrKey`、`trialContact`、课次价位/总余额及 `audit_logs`；`parent` 接口不返回内部审计日志，**正常返回本人名下孩子的 `contactInfo` 与 `classinQrKey`**；有权限的 `monitor`（建档试课归属本人或动态关联本人）与 `admin` 接口明文返回 `contactInfo` 与 `classinQrKey`（不掩码），管理员/班长【所辖学员】另返回 `recentLeaveAnomalyCount`（家长端隐藏）；
> - **班长【所辖学员】4 条 1v1 动态关联与自有家庭边界（`GET /monitor/students`、`StudentProfileMapper.hasMonitorDynamicAccess`、`listDynamicForMonitor` 与 `listDynamicForMonitorAvailability`）**：仅聚合满足以下任一条件的学员，**严格禁止混入纯本人主理 `M1C` 小班外组学员，且严禁将「待付款确认 (`PENDING_CONFIRM`)」在途购课单视为动态关联（须待确认收款裂变正式课次后方可关联并解锁 M1A 完整明文）**：① 本人建档未认领试课（`sp.status = 'UNBOUND' AND sp.trial_owner_monitor_id = :monitorId`）；② 本人负责在职/离职期老师（`teacher_profiles.monitor_profile_id = :monitorId`）近 90 天及未来存在 1v1 `timeslots` 课次的 `ACTIVE` 学员；③ 本人作为资金持有人（`holder_account_id = :monitorAccountId`）名下存在未结 1v1 `timeslots`（`status IN ('UNSCHEDULED', 'SCHEDULED')`）的 `ACTIVE` 学员；④ 班长本人名下「正式在读」自家孩子（`sp.status = 'ACTIVE' AND sp.account_id = :monitorAccountId`）。
> - **端点分离与管理员全校列表口径**：`GET /api/dream/v1/monitor/students` 返回上述动态关联全量（`listDynamicForMonitor`），而 `GET /api/dream/v1/monitor/trial-students` 独立透传 `trialOnly: true` 仅返回本人名下试课池（`listTrialByMonitor`）；`GET /api/dream/v1/admin/students` 返回全校非删除档案（`listAllNonDeleted`），覆盖全部家长自主建档正式在读与试课档案。
> - **管理端试课 4 互斥分段投影口径（`GET /admin/trial-students`）**：① `待认领`：`status = 'UNBOUND'` 且未结课 TS $= 0$；② `试课中`：`status = 'UNBOUND'` 且未结课 TS $> 0$；③ `已转正`：`status = 'ACTIVE' AND trial_owner_monitor_id IS NOT NULL`；④ `已归档`：`status = 'ARCHIVED' AND archive_reason_type = 'TRIAL_EXPIRED'`；
> - **抽屉 `/logs` 列表模式说明**：单生抽屉 `/student-profiles/:id/logs` 仅查询单一学员档案的历史日志，默认按模式 C（`limit = 20`，`ORDER BY created_at DESC, id DESC`）服务端分页呈现最新变动；若后续纳入端侧离线审计流水缓存，复用 [infra_shared_foundations.md](./infra_shared_foundations.md) Pattern D1 `(created_at, id)` 升序游标增量协议。

| 接口端点 (Endpoint) | HTTP | 权限守卫 | 功能描述 | 请求 Schema / 参数 | 响应格式 |
|---|---|---|---|---|---|
| `/api/dream/v1/parent/student-profiles` | `GET` | `requireRole('parent')` | 查询名下 `ACTIVE`（及可选 `?includeArchived=true` 仅 `OFFICIAL_PAUSED`）档案 | Query `includeArchived` | `200 OK ({ data })` |
| `/api/dream/v1/parent/student-profiles` | `POST` | `parent` + `verifyActiveAccount` | 家长自主建档（校验 `< 10`、唯一昵称、2 字段/完整） | `CreateOfficialStudentSchema` | `201 Created` |
| `/api/dream/v1/parent/nicknames/availability` | `GET` | `authenticateAndResolveProfile`（带 `excludeProfileId` 时加 `monitor`/`admin` 读权限校验） | 规范英文名实时查重与推荐最多 3 个可用小写微调字母（编辑改名传 `excludeProfileId` 排除自身防 IDOR 探测） | Query `nickname`, `excludeProfileId?` | `200 OK ({ data: { nickname, available, suggestions } })` |
| `/api/dream/v1/parent/student-profiles/claim/preview` | `POST` | `parent` + `verifyActiveAccount` | 自助认领核验匹配（5 次失败锁 30m，统一模糊报错） | `SelfClaimSchema` | `200 OK ({ preview })` |
| `/api/dream/v1/parent/student-profiles/claim` | `POST` | `parent` + `verifyActiveAccount` | 自助认领确认原子绑定（`UNBOUND -> ACTIVE`） | `SelfClaimSchema` | `200 OK ({ data })` |
| `/api/dream/v1/parent/student-profiles/:id` | `PATCH` | `parent`（归属核验）+ 验活 | 更新小名、年龄（不重算昵称）、性别、头像、**`contactInfo`、`classinQrKey`** | `UpdateOfficialStudentSchema` | `200 OK ({ data })` |
| `/api/dream/v1/{monitor\|admin}/student-profiles/:id` | `PATCH` | `monitor`(动态关联/试课归属) / `admin` + 验活 | 更新 `contactInfo`、`classinQrKey`、`preferredScheduleSlots`（`admin` 及 `UNBOUND` 试课所属 `monitor` 含 `realName`/`age`/`gender`） | `UpdateStaffStudentProfileSchema` | `200 OK ({ data })` |
| `/api/dream/v1/{monitor\|admin}/student-profiles/:id/nickname` | `PATCH` | `monitor`(非冻结且具档案读权限) / `admin` + `verifyActiveAccount` | 受控修改规范英文名（覆盖 `ACTIVE`/`UNBOUND`/`ARCHIVED`，反解析同步前缀组件不动 `age`，全局查重释放原名，写审计日志，失效展示缓存） | `UpdateStudentNicknameSchema` | `200 OK ({ data })` |
| `/api/dream/v1/parent/student-profiles/:id/archive` | `POST` | `parent` + `verifyActiveAccount` | 正式档案手工归档（5 项清零守卫 + M1C 解绑） | - | `200 OK ({ data })` |
| `/api/dream/v1/parent/student-profiles/:id/reactivate` | `POST` | `parent` + `verifyActiveAccount` | 仅限 `OFFICIAL_PAUSED` 手工再激活（校验 `< 10`） | - | `200 OK ({ data })` |
| `/api/dream/v1/parent/student-profiles/:id` | `DELETE` | `parent` + `verifyActiveAccount` | 空档软删除（严格 `0` 历史 TS 且 `0` 购课单，同事务解除 `M1C` 小班活跃绑定） | - | `200 OK ({ success: true })` |
| `/api/dream/v1/monitor/students` | `GET` | `requireRole('monitor')` | 班长 Tab 3【所辖学员】/ 购课单默认关联（4 条动态关系全量） | - | `200 OK ({ data })` |
| `/api/dream/v1/monitor/trial-students` | `GET` / `POST` | `monitor` (+ `verifyActiveAccount` 写) | 班长本人试课池列表（`trialOnly: true`） / 完整或 2 字段极简新建试课档 | `CreateTrialStudentSchema` | `200 / 201` |
| `/api/dream/v1/admin/trial-students` | `GET` / `POST` | `requireRole('admin')` (+ 验活) | 全校试课学员管理（4 互斥分段 + 30 天转正） / 新建 | `CreateTrialStudentSchema` | `200 / 201` |
| `/api/dream/v1/admin/students` | `GET` | `requireRole('admin')` | Tab 3【全员学员列表】（全校非删除档案 `listAllNonDeleted`） | Query `monitorProfileId?` | `200 OK ({ data })` |
| `/api/dream/v1/{monitor\|admin}/student-profiles/:id/claim-by-email` | `POST` | `monitor`(本人试课) / `admin` + 验活 | 通道 A 录入家长已注册 Email 原子绑定 | `ClaimByEmailSchema` | `200 OK ({ data })` |
| `/api/dream/v1/{monitor\|admin}/student-profiles/:id/archive` | `POST` | `monitor`(本人试课) / `admin` + 验活 | 试课/正式档案归档（5 项清零守卫） | - | `200 OK ({ data })` |
| `/api/dream/v1/{monitor\|admin}/student-profiles/:id/reactivate` | `POST` | `monitor`(本人试课) / `admin` + 验活 | 按原归档类型再激活（试课重算 30 天） | - | `200 OK ({ data })` |
| `/api/dream/v1/{parent\|monitor\|teacher\|admin}/student-profiles/:id/drawer` | `GET` | 各角色对应动态鉴权 | 学员综合档案抽屉聚合 DTO（按角色物理裁剪敏感字段） | - | `200 OK ({ data })` |
| `/api/dream/v1/{parent\|monitor\|teacher\|admin}/student-profiles/:id/note` | `PATCH` | 四方动态鉴权（含授权老师校验） | 更新 3000 字纯文本 `Student Note`（带 `noteVersion` 乐观锁） | `UpdateStudentNoteSchema` | `200 OK ({ data })` |
| `/api/dream/v1/{monitor\|admin}/student-profiles/:id/logs` | `GET` | `monitor`(动态关联) / `admin` | 抽屉内状态流转与字段变动日志（家长/老师端无此端口） | - | `200 OK ({ data })` |
| `/api/dream/v1/teacher/students` | `GET` | `requireRole('teacher')` | 老师端 Tab 3【我的学员】（隐藏小名/作息/价位，仅含本轮课次进度） | - | `200 OK ({ data })` |

```typescript
// dream-core 入参 Zod 契约 (100% 英文诊断信息，严格遵循 FAIL-FAST 原则)
import { z } from 'zod';

export const CANONICAL_NICKNAME_REGEX = /^[A-Za-z]{1,24}[A-Z][a-z]{0,2}(0|[1-9]\d?)$/;

export const UpdateStudentNicknameSchema = z.object({
  nickname: z
    .string()
    .trim()
    .regex(CANONICAL_NICKNAME_REGEX, 'Invalid canonical nickname format'),
});

export const ScheduleSlotPreferenceSchema = z.object({
  dayOfWeek: z.number().int().min(1).max(7), // 1=Mon ... 7=Sun
  period: z.enum(['MORNING_06_11', 'NOON_10_15', 'AFTERNOON_14_19', 'EVENING_18_24']),
});

export const CreateOfficialStudentSchema = z.object({
  realName: z.string().trim().max(32).default(''),
  englishName: z.string().trim().regex(/^[A-Za-z]{1,24}$/, 'English name must be 1-24 letters'),
  surnameInitial: z.string().trim().regex(/^[A-Za-z]$/, 'Surname initial must be 1 letter').transform((v) => v.toUpperCase()),
  nicknameSuffix: z.string().trim().regex(/^[a-z]{0,2}$/, 'Suffix must be 0-2 lowercase letters').optional().default(''),
  age: z.number().int().min(1).max(99),
  gender: z.enum(['male', 'female', 'undisclosed']).optional().default('undisclosed'),
  contactInfo: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
  avatarKey: z.string().trim().max(255).nullable().optional(),
  preferredScheduleSlots: z.array(ScheduleSlotPreferenceSchema).max(28).optional().default([]),
});

export const UpdateOfficialStudentSchema = z.object({
  realName: z.string().trim().max(32).optional(),
  age: z.number().int().min(1).max(99).optional(),
  gender: z.enum(['male', 'female', 'undisclosed']).optional(),
  contactInfo: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64).optional(),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
  avatarKey: z.string().trim().max(255).nullable().optional(),
});

export const UpdateStaffStudentProfileSchema = z.object({
  contactInfo: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64).optional(),
  classinQrKey: z.string().trim().max(255).nullable().optional(),
  realName: z.string().trim().max(32).optional(),
  age: z.number().int().min(1).max(99).optional(),
  gender: z.enum(['male', 'female', 'undisclosed']).optional(),
  preferredScheduleSlots: z.array(ScheduleSlotPreferenceSchema).max(28).optional(),
  schedulePrefVersion: z.number().int().positive().optional(),
});

// 试课建档统一使用 contactInfo（保留 trialContact 作为过渡输入别名，规范化为 3-64 字符；通道 B 后 4 位核验要求长度 >= 4）
export const CreateTrialStudentSchema = z.union([
  CreateOfficialStudentSchema.omit({ contactInfo: true }).extend({
    contactInfo: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64).optional(),
    trialContact: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64).optional(),
  }).refine((d) => Boolean(d.contactInfo || d.trialContact), {
    message: 'Contact info is required',
    path: ['contactInfo'],
  }),
  z.object({
    mode: z.literal('quick'),
    canonicalNickname: z.string().trim().regex(CANONICAL_NICKNAME_REGEX, 'Invalid canonical nickname format'),
    contactInfo: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64).optional(),
    trialContact: z.string().trim().min(3, 'Contact must be 3-64 characters').max(64).optional(),
    classinQrKey: z.string().trim().max(255).nullable().optional(),
  }).refine((d) => Boolean(d.contactInfo || d.trialContact), {
    message: 'Contact info is required',
    path: ['contactInfo'],
  }),
]);

export const UpdateStudentNoteSchema = z.object({
  studentNote: z.string().max(3000, 'Student note cannot exceed 3000 characters'),
  noteVersion: z.number().int().positive(),
});

export const ClaimByEmailSchema = z.object({
  email: z.string().trim().email('Invalid email format').transform((v) => v.toLowerCase()),
});

export const SelfClaimSchema = z.object({
  nickname: z.string().trim().regex(CANONICAL_NICKNAME_REGEX, 'Invalid canonical nickname format'),
  contactLast4: z.string().trim().length(4, 'Last 4 characters of contact are required'),
});
```

#### 核心大写错误码字典（`dream-core` 英文 `ApiError` $\rightarrow$ 前端 `vue-i18n`）

| HTTP | 大写错误码 (`code`) | 触发条件 |
|---|---|---|
| `403` | `PROFILE_ACCESS_DENIED` / `TEACHER_NOTE_ACCESS_REVOKED` / `MONITOR_HANDOVER_FROZEN` | 非本人孩子、`X-Profile-Id` 越权、代课撤销/结课后老师无未结课次，或交接冻结中班长尝试修改规范英文名 |
| `400` | `INVALID_CANONICAL_NICKNAME` | 提交或查重的规范英文名不符合 `3–29` 字符及无前导零年龄末尾格式规范 |
| `409` | `PROFILE_LIMIT_EXCEEDED` / `NICKNAME_ALREADY_EXISTS` | 家长在读档案达 `10` 个上限；或规范英文名大小写不敏感重名 |
| `409` | `DELETE_BLOCKED_HAS_HISTORY` / `ARCHIVE_BLOCKED_ACTIVE_ASSETS` | 存在历史 TS 或购课单禁止删除；或 5 项在途资产未清零禁止归档 |
| `409` | `STALE_DATA_CONFLICT` / `PROFILE_ALREADY_CLAIMED` | 四方并发更新备注/作息版本过期；或双通道认领被并发抢先绑定 |
| `400` | `CLAIM_TARGET_STAFF_FORBIDDEN` / `ARCHIVE_TYPE_REACTIVATION_MISMATCH` | 通道 A 目标为在职/冻结教职或管理员；或跨归档类型非法再激活 |
| `404` | `CLAIM_MATCH_NOT_FOUND` | 通道 B 认领未匹配（所有未命中/已归档/后四位错统一返回此模糊码） |
| `429` | `CLAIM_RATE_LIMITED` | 通道 B 同一家长账号连续认领匹配失败满 `5` 次触发 `30` 分钟锁定，或单 IP 高频试探限流 |
| `503` | `GUARD_NOT_READY` | 5 项在途资产清零守卫适配器尚未接入真实 `M2A/M3A/M1C` 表（Stub 态强制 Fail-Closed 拒服） |

### 4.5 数据存储与模型设计 (Database Modeling)

全部表统一属于单 Schema `dream.`，主键使用 12 位短 ID (`VARCHAR(12)`)，遵循软删除 `deleted_at` 与不可变审计规则：

```sql
-- 1. 升级 dream.student_profiles 主表（兼容现有字段并补齐 M1A 闭环字段）
ALTER TABLE dream.student_profiles
    ADD COLUMN IF NOT EXISTS nickname_suffix VARCHAR(2) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS archive_reason_type VARCHAR(24) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS preferred_schedule_slots JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS student_note TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS note_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS schedule_pref_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS trial_owner_monitor_id VARCHAR(12) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS trial_contact VARCHAR(64) DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivated_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    ADD COLUMN IF NOT EXISTS reactivate_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_trial_ts_settled_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    CONSTRAINT chk_student_archive_reason_type CHECK (
        (status <> 'ARCHIVED' AND archive_reason_type IS NULL)
        OR (status = 'ARCHIVED' AND archive_reason_type IN ('OFFICIAL_PAUSED', 'TRIAL_EXPIRED'))
    ),
    CONSTRAINT chk_student_note_length CHECK (char_length(student_note) <= 3000);

CREATE INDEX IF NOT EXISTS idx_student_profiles_trial_owner
ON dream.student_profiles (trial_owner_monitor_id, status)
WHERE deleted_at IS NULL AND trial_owner_monitor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_student_profiles_unbound_archive_scan
ON dream.student_profiles (status, created_at, reactivated_at, last_trial_ts_settled_at)
WHERE status = 'UNBOUND' AND deleted_at IS NULL;

-- 2. 学员档案生命周期状态流转时间轴表（Append-Only，家长与老师端不可见）
CREATE TABLE IF NOT EXISTS dream.student_profile_status_logs (
    id VARCHAR(12) PRIMARY KEY,
    student_profile_id VARCHAR(12) NOT NULL REFERENCES dream.student_profiles(id),
    from_status VARCHAR(16) DEFAULT NULL,
    to_status VARCHAR(16) NOT NULL,
    archive_reason_type VARCHAR(24) DEFAULT NULL,
    trigger_source VARCHAR(32) NOT NULL, -- SELF_CREATE / TRIAL_CREATE / CLAIM_EMAIL / CLAIM_SELF / ARCHIVE_MANUAL / ARCHIVE_30D_CRON / REACTIVATE / SOFT_DELETE / MONITOR_HANDOVER_REBIND
    actor_account_id VARCHAR(12) DEFAULT NULL,
    reason VARCHAR(200) DEFAULT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    trace_id VARCHAR(64) DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_student_status_logs_profile_created
ON dream.student_profile_status_logs (student_profile_id, created_at DESC, id DESC);

-- 3. 家长自助认领防暴力枚举计数与冷却锁表（Serverless 多实例共享持久化）
CREATE TABLE IF NOT EXISTS dream.student_claim_guards (
    account_id VARCHAR(12) PRIMARY KEY,
    fail_count INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- 4. 增量迁移 migration_v016_m1a_contact_and_classin_qr.sql（全量学员必填联系方式 + 选填 ClassIn 二维码）
ALTER TABLE dream.student_profiles
    ADD COLUMN IF NOT EXISTS contact_info VARCHAR(64) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS classin_qr_key VARCHAR(255) DEFAULT NULL;

-- 向下兼容：将既有试课联系方式填充至 contact_info；不设 UNIQUE 索引，显式允许跨档案重复
UPDATE dream.student_profiles
SET contact_info = trial_contact
WHERE trial_contact IS NOT NULL AND contact_info = '';
```

> **2026-12-31 规范英文名受控修改（零 DDL 迁移说明）**：本次需求**无需新增或变更任何数据库表结构、列或索引**。完全复用既有 `dream.student_profiles` 的 `english_name`、`surname_initial`、`nickname_suffix`、`nickname` 列与全表大小写不敏感唯一索引 `uq_student_profiles_nickname_lower ON dream.student_profiles (LOWER(nickname))`；更新目标行后 PostgreSQL 自动释放旧值槽位并对并发冲突抛出唯一约束违例（`23505`），审计快照复用既有 `dream.audit_logs`。

### 4.6 后台批处理 (`dream-worker`) 与底座衔接
- **复用基础设施底座（[infra_shared_foundations.md](./infra_shared_foundations.md)）**：
  - 所有档案字段修改审计（如修改小名、年龄、性别、**联系方式**、**ClassIn 二维码**、`Student Note`、作息偏好）统一调用 `AuditHelper.computeFieldDiff(before, after)`，仅在值实际改变时随主事务写入 `dream.audit_logs`；
  - 媒体预签名直传统一委托 `FileStorageService`：学员头像使用公开 `bizType: 'student_avatar'`，**学员 ClassIn 二维码使用私有 `bizType: 'student_classin_qr'`（`private/dream/students/qr`，`allowedMimeTypes: ['image/webp']`，`maxSizeBytes: 1MB`，经 `FileAccessGuardPort` 校验所属家长/动态关联班长/管理员权限后签发短时效私有读 URL）**；
  - 超时归档天数读取 `SystemConfigService.get('trial_profile_archive_days', 30)`（整点分钟缓存）。
- **每日试课超时归档 Cron**：周期任务 `dream:trial-student-expiry`（**`30 2 * * *`**，`timezone: 'Asia/Shanghai'`，每日 `02:30` 紧跟 `02:00` 结课批处理之后）静态声明于 [deploy/cron-scheduler/cron-jobs.json](../../deploy/cron-scheduler/cron-jobs.json)，由 `cron-scheduler-server` 驱动；`dream-worker` 仅承载 `POST /internal/jobs/trial-student-expiry` HTTP 端点，以 `x-relay-scheduled-time` 作为参考时间，异步任务返回 `202` 后调用 `completeTask`：
  0. **Fail-Closed 守卫**：若 `!studentAssetCheckPort.isReady()`（`M2A/M3A/M1C` 真实表尚未全部接入），直接跳过本次跑批并输出警告日志，严禁空门卫放行误归档；
  1. 检索 `status = 'UNBOUND' AND deleted_at IS NULL` 的试课档案；
  2. 以平台运营时区（`Asia/Shanghai`）计算起算基准自然日（**严格对齐 `PRD AC-1A-18` 滑动基准**）：若存在新产生的 `last_trial_ts_settled_at`（且晚于 `reactivated_at`）取其自然日；否则取 `COALESCE(reactivated_at, created_at)` 所在自然日；
  3. 仅当 `(当前自然日 - 起算基准自然日) > trial_profile_archive_days`（默认 `30`）**且**事务内校验 5 项在途资产全部为 `0` 时，执行 `UNBOUND -> ARCHIVED (TRIAL_EXPIRED)` 并写入 `student_profile_status_logs` 与 `dream.audit_logs`。

---

## 5. 风险评估与规避措施 (Risks & Mitigation)

| 风险描述 | 影响级别 | 发生概率 | 规避与缓解手段 |
|---|---|---|---|
| **双通道并发认领或同一家长并发创建突破 10 名额上限** | 高 | 中 | 认领与建档统一在 `executeTx` 内先执行 `pg_advisory_xact_lock(hashtext(accountId))` 串行化家长名额校验；认领更新使用条件 `WHERE id = $1 AND status = 'UNBOUND' AND deleted_at IS NULL` 原子抢占，先到先得 |
| **四方并发编辑 `Student Note` 或作息偏好发生静默覆盖** | 中 | 中 | 强制引入 `note_version` / `schedule_pref_version` 乐观锁更新校验，版本不匹配返回 `409 STALE_DATA_CONFLICT` 引导刷新比对 |
| **自助认领通道 B 遭遇暴力枚举撞库（含多账号并发试探）** | 高 | 中 | 独立持久化表 `dream.student_claim_guards` 记录失败次数，单账号连错 `5` 次硬锁 `30` 分钟；叠加客户端源 IP 频控限流 + 针对同一 `student_profile_id` 的跨账号连续 `CLAIM_MATCH_NOT_FOUND` 安全告警；未锁定前统一模糊提示 `CLAIM_MATCH_NOT_FOUND` |
| **过渡期间 `StudentAssetCheckPort` Stub 静默放行误删/误归档** | 高 | 中 | 为 `StudentAssetCheckPort` 强制引入 `isReady(): boolean` 守卫：Stub 态 `isReady()` 恒返回 `false`，`/archive`、`DELETE` 与 `02:30` 自动归档统一 Fail-Closed 返回 `503 GUARD_NOT_READY` / 跳过跑批 |
| **老师端/跨角色接口误吐中文小名、联系方式、ClassIn 二维码或课次价位** | 高 | 低 | 严格在 `dream-core` DTO 投影层按角色裁剪字段（禁止查出全量行直接返回前端隐藏），`FileAccessGuardPort` 对 `student_classin_qr` 拦截 `teacher` 与非关联 `monitor`（`403`），并编写专职脱敏单测覆盖 |
| **试课 30 天归档跑批早于当日 `02:00` 自动结课导致误判** | 中 | 低 | `dream-worker` 将试课 30 天归档固定编排于 `02:30 UTC+8`，并在单事务内复核 5 项在途资产全清零 |
| **班长通过课表入口或直访 `student-week` 越权查看非关联学员（含他人试课）** | 高 | 中 | `CalendarGridService.getStudentWeekGrid` 对 `MONITOR` 强制 `trialOwnerMonitorId` / `hasMonitorDynamicAccess` 校验，`ADMIN` 全域、`PARENT` 仅本人 `ACTIVE`；补 IDOR 单测；前端入口仅对列表可见学员渲染，不作为权限防线 |
| **并发改名或建档同时抢占同一释放后的规范英文名** | 中 | 中 | 改名在 `executeTx` 内先 `FOR UPDATE` 锁定目标行再做 `excludeId` 查重，并由 PostgreSQL 唯一索引 `uq_student_profiles_nickname_lower` 兜底；Service 捕获 `23505` 统一转为 `409 NICKNAME_ALREADY_EXISTS` 返回 |
| **改名后 `EntityDisplayCacheService` 缓存残留导致下游短时显示旧名** | 中 | 中 | 在 `StudentProfileService` DI 注入 `entityDisplayCacheService`，改名事务提交后立即调用 `invalidate('student', [profileId])` 实现同节点 0ms 失效，多节点最长于下一整点分钟 `:00` 自动收敛 |
| **调用 `/nicknames/availability?excludeProfileId=` 探测他人档案 ID 与昵称映射（IDOR Oracle）** | 中 | 低 | 当请求携带 `excludeProfileId` 时，服务端强制校验调用方具备 `monitor` 或 `admin` 角色且通过 `assertCanAccessProfile`，越权直接返回 `403 PROFILE_ACCESS_DENIED` |

---

## 6. 实施与交付计划 (Implementation Plan)

| 阶段 | 任务模块 | 交付成果与内容简述 | 负责人 | 状态 | 工时预估 |
|---|---|---|---|---|---|
| **Phase 1: 数据库与迁移** | `db-schema` | 新增 `migration_v007_m1a_student_profile_lifecycle.sql` 与增量 **`migration_v016_m1a_contact_and_classin_qr.sql`**（`contact_info`、`classin_qr_key`）并同步更新 `schema.sql` | @Backend | 待更新 | 0.5 天 |
| **Phase 2: 领域服务与 Mapper** | `dream-core` | 修复 `StudentProfileMapper.countActiveByAccountId`；重构 `create/update` 接入 `contactInfo`/`classinQrKey` 并剥离不可变字段；扩展 `FILE_BIZ_POLICY_MAP`（`student_classin_qr`）；强化 DTO 角色裁剪与转正继承及 DI 白盒单测 | @Backend | 待更新 | 2.5 天 |
| **Phase 3: API 与 Worker 跑批** | `dream-backend` + `dream-worker` | 挂载 4 角色镜像路由（含 `PATCH /{monitor\|admin}/student-profiles/:id`）、DTO 脱敏投影、`FileAccessGuardPort` 校验 `student_classin_qr`、通道 B 单 IP 限频与 `02:30` 试课自动归档 Cron + 集成测试 | @Backend | 待更新 | 2 天 |
| **Phase 4: 前端三列表与综合抽屉** | `dream-frontend` | 落地极简/完整建档（含必填 `contactInfo` 与选填 `classinQrKey` 等比压缩 WebP 上传预览）、列表卡片明文联系方式一键复制与二维码放大弹窗、双通道认领、M1A 综合档案抽屉、**学员卡片 `[ 📅 查看课表 ]` 入口与来源 Tab 锁定（家长 Tab 2 / 班长管理员 Tab 3）**及 E2E 测试 | @Frontend | 已完成 | 3 天 |
| **Phase 5 (增量 · 2026-12-31): 规范英文名受控修改** | `dream-core` → `dream-backend` → `dream-frontend` | ① **Task 1 (`dream-core`)**：新增 `UpdateStudentNicknameSchema`、`StudentProfileMapper.updateCanonicalNicknameById`、`StudentProfileService.updateCanonicalNicknameByStaff`（含 `HANDOVER_FREEZE` / `ARCHIVED` / `23505` / 审计 / `EntityDisplayCacheService` 失效）及 `checkNicknameAvailability(..., excludeProfileId)` + DI 单测；<br>② **Task 2 (`dream-backend`)**：挂载 `PATCH /{monitor\|admin}/student-profiles/:id/nickname`、扩展 `/parent/nicknames/availability` 支持受权限校验的 `excludeProfileId`、在 `app.ts` 注入 `entityDisplayCacheService` + 路由集成测试；<br>③ **Task 3 (`dream-frontend`)**：在 `StudentDetailView.vue` 新增 `[ 修改 ]` 与单字段 `DreamModal`（防抖查重 + 推荐胶囊 + 状态提示 + 错误隔离）、同步 `api/students.ts` 与双语 `i18n` + 单测与 `audit:ui`（零 DB 迁移） | @Fullstack (SDD) | 待实施 | 1 天 |

---

## 7. 生产防线：安全、监控与回滚预案 (Production Readiness)

### 7.1 安全与合规设计（对齐 `TDD_STANDARDS.md §3`）
1. **IDOR 物理隔离**：家长端所有操作仅从已验签 `request.user.id` 提取 `accountId`；`X-Profile-Id` 强制经 `StudentProfileMapper.isOwnedByAccount` 核验；试课档案仅建档班长（`trial_owner_monitor_id = monitorProfileId`）或 `admin` 可管；**课表入口同样受此约束**——`GET /calendar/student-week` 对 `MONITOR` 须通过 `trial_owner_monitor_id` / `hasMonitorDynamicAccess`，`PARENT` 仅本人 `ACTIVE`，`ADMIN` 全域。
2. **高危操作二次验活**：建档、**规范英文名受控修改（含 `HANDOVER_FREEZE` 班长阻断与 `excludeProfileId` IDOR 守卫）**、双通道认领、归档、再激活、空档软删除统一叠加 `verifyActiveAccount` 实时核验账号正常生效；规范英文名修改端口仅挂载于 `/monitor/*` 与 `/admin/*`，物理隔离 `/parent/*` 与 `/teacher/*`。
3. **并发与防重放**：`BaseMapper.lockAccountScope(accountId, client)` 守护家庭 `10` 人上限并与 `M0A deactivateSelf` + 事务内 `AuthAccountPort.findByIds([accountId], client)` 互斥防孤儿；`status = 'UNBOUND'` 条件更新防并发双认领；`note_version` / `schedule_pref_version` 乐观锁防静默覆盖；通道 B 认领叠加 per-account 5 次/30m 冷却与单 IP 频控防多号撞库。
4. **敏感信息 API 响应控制与脱敏隔离**：全量学员必填联系方式（`contactInfo`，长度 `3–64`）与选填 `classinQrKey` **对所属家长、当前动态关联班长/建档班长及管理员在列表与详情接口明文返回**（不掩码，满足一线教务微信/电话建联）；**对所有 `teacher` 接口（列表、抽屉、课表、授课历史）与无关联 `monitor` 接口 100% 物理剥离**（其中 `hasMonitorDynamicAccess` 与 `GET /monitor/students` **禁止由未确认收款的 `PENDING_CONFIRM` 购课单提前解锁**）；**唯一受控例外**为 [M2 TDD §4.4](./m2_orders_and_deductions.md) `GET /orders/students/:studentId/verification-summary`（供 M2A 新建购课单与 M3A 快速录单选中具体学员后核验，服务端脱敏仅返末 4 位或 `<=4` 位全显）；**匿名/自助认领 `preview` 接口依然严禁返回完整联系方式及后 4 位**；
5. **媒体存储安全**：学员头像经 `vue-cropper` 导出 `256×256` WebP 直传公开 `student_avatar` 前缀；**学员 `ClassIn` 二维码**在浏览器端不限原图大小自动等比例压缩为 `image/webp`（最大宽 `768px`、`<= 1MB`）后申请 `bizType: 'student_classin_qr'`（`visibility: 'private'`）直传私有 `private/dream/students/qr` 前缀，DB 仅存相对 `classin_qr_key`，读取时强制经 `FileAccessGuardPort` 校验家长归属/动态关联班长/管理员权限后签发短时效私有读 URL（`teacher` 返回 `403 FORBIDDEN`）。

### 7.2 监控、告警与可观测性 (Monitoring & Observability)
- **核心指标**：`409 STALE_DATA_CONFLICT` 突增、`409 NICKNAME_ALREADY_EXISTS` / `403 MONITOR_HANDOVER_FROZEN` 异常频次、`429 CLAIM_RATE_LIMITED` 频次告警、试课 `02:30` 自动归档每日处理条数与失败数、建档/改名/认领接口 P99 `> 300ms` 告警；所有规范英文名变更均经 `dream.audit_logs`（`action = 'STUDENT_PROFILE_UPDATED'`）全量留痕可追溯。
- **链路追踪**：统一经 `@topeetop/telemetry-core` 输出结构化 `stdout` JSON 日志并透传 `trace_id` 至 `dream.student_profile_status_logs` 与 `dream.audit_logs`，日志严禁明文打印 `contact_info` / `trial_contact` 与私有签名 URL 原文。

### 7.3 回滚与应急预案 (Rollback Plan)
- **触发红线**：认领接口出现误归集、5 项清零守卫误放行或 `02:30` 试课跑批误归档未结课学员。
- **分步回滚步骤**：
  1. 通过配置开关/镜像回滚停用 `dream-worker` 试课自动归档任务并回滚 `dream-backend`/`dream-frontend` 容器；
  2. 若发生误归档，利用 `dream.student_profile_status_logs` 追溯批次 `trace_id`，按管理员手工再激活链路恢复为 `UNBOUND`；
  3. 新增列与新日志表均向下兼容，回滚代码时严禁执行 `DROP TABLE` 删除审计与状态日志；**Phase 5 规范英文名受控修改为零 DDL 变更，若需紧急回滚仅需回滚应用容器即可立即关闭改名入口与接口，已发生的合法改名记录仍完整留存于 `dream.audit_logs` 供核对**。

---

## 8. 本地架构规范对齐自检表 (Local Compliance Checklist)

| 本地规范领域 | 审计红线与标准（`TDD_STANDARDS.md` & `CODING_STANDARDS.md`） | 本方案对位情况 | 判定 |
|---|---|---|---|
| **分层架构与 Mapper 隔离** | C-S-M 三层，SQL 100% 收敛至 `dream-core` `*Mapper` 并通过 DI 注入 `DatabaseService` | 仅 `StudentProfileMapper` / `StudentProfileStatusLogMapper` / `StudentClaimGuardMapper` / `AuditLogMapper` 含 SQL | **通过** |
| **实体 ID 与 Schema 规约** | 单 Schema `dream.` 前缀 + 12 位 `VARCHAR(12)` 短 ID + `deleted_at` 软删除 | 全部新旧表显式带 `dream.` 前缀，主键统一 `generateShortUuid()`，严禁物理删库 | **通过** |
| **服务端与端侧缓存选型** | 无定时器服务端缓存；端侧 PWA 四级缓存（L2/L3/L4 隔离） | M1A 写操作全走 L4 `NetworkOnly`，列表采用模式 A（Pinia `computed` 0ms 筛选排序） | **通过** |
| **异步与定时调度** | 全校周期性扫表归口 `dream-worker`，无裸定时器 | 试课 30 天自动归档归口 `dream-worker` 每日 `02:30` Cron | **通过** |
| **文件与媒体直传** | S3 预签名 `PUT` + WebP，DB 仅存相对 `key` | 头像经 `vue-cropper` 导出 `256×256` WebP 传公开 `student_avatar`；`ClassIn` 二维码选图不限原图大小、客户端等比压缩 WebP（最大宽 `768px`）传私有 `student_classin_qr` 并经 `FileAccessGuardPort` 鉴权读取 | **通过** |
| **安全与语言中立** | IDOR 隔离、策略 B 验活、DTO 脱敏、`dream-core` 零中文硬编码、前端 100% Tailwind | 角色镜像路由 + DTO 角色裁剪 + 英文 `ApiError` + 大写错误码 | **通过** |
| **学员卡片课表入口与底栏锁定** | `AC-1A-29`：家长 → Tab 2；班长/管理员 → Tab 3 `activeTab=workbench`；老师/已归档不渲染；`student-week` 对 MONITOR 动态关联校验 | `StudentListView.vue` + `CalendarView.vue` `from=students` + M3A `getStudentWeekGrid` 守卫 | **通过** |
| **规范英文名受控修改与缓存一致性** | `AC-1A-09a`：专用 staff 写端点 + 零 DDL + `HANDOVER_FREEZE`/`DELETED`/IDOR 守卫 + `23505` 并发兜底 + 审计留痕 + 展示缓存失效 + 前端复用 `DreamModal` | `PATCH /{monitor\|admin}/student-profiles/:id/nickname` + `updateCanonicalNicknameById` + `EntityDisplayCacheService.invalidate` + 单字段 `DreamModal` | **通过** |

---

## 9. 待定事项与假设清单 (Open Questions & Assumptions)

- **假设 1（下游模块未建表期间的 5 项守卫 Fail-Closed 防呆）**：在 `M2A`（`course_orders`）、`M3A`（`timeslots`）、`M1C`（`class_students`）与 `M1E` 表结构尚未全部迁移落库前，`dream-backend` 组合根注入的 `StudentAssetCheckPort` 过渡适配器 **`isReady()` 必须返回 `false`**——凡调用 `/archive`、`DELETE` 均强制拦截并返回 `503 GUARD_NOT_READY`，`dream-worker` 每日 `02:30` 自动归档同步跳过跑批，**绝不允许“返回 0 的空门卫”与启用的归档/删除端点在生产或预发环境共存**；待上述下游真实适配器全量就绪后再将 `isReady()` 置 `true`（`dream-core` 核心逻辑零改动）。
- **底座衔接说明（`trial_profile_archive_days` 动态配置）**：`trial_profile_archive_days`（默认 `30` 天）与 `global_4week_anchor_monday` 的读表与整点分钟缓存方案已统一归口 [infra_shared_foundations.md](./infra_shared_foundations.md)，本模块通过 `SystemConfigService` 直接读取并平滑兜底默认值 `30`。
- **已拍板 1（通道 B 自助认领安全强化 · 方案 A）**：保持 `PRD AC-1A-16` 零摩擦自助绑定体验（规范英文名 + 联系方式后 4 位 + per-account 5 次/30m 锁定），服务端叠加单 IP 频控限流与同档案跨账号爆破告警，并在通道 B 认领成功后向原建档班长发送 **M4 站内知会**（事后可审计纠偏）。
- **已拍板 2（试课 30 天自动归档起算基准 · 方案 A）**：确认维持 `PRD AC-1A-18` 口径（有已结课 TS 从最后一节已结课 TS 起算 30 天；从未上课则自建档/手工再激活日起算），保证活跃试听生不被误归档；后续由 M4 通知中心按需补充“试课超 30 天未转正温和提醒”。
- **已拍板 3（学员卡片课表入口路由与底栏）**：管理端统一 `/calendar?studentProfileId=<id>&from=students`，由 `CalendarView` 注入 `activeTab: 'workbench'` 并回来源列表；不新建嵌套 `/monitor/ops/students/:id/calendar` 路由；家长统一 `/parent/schedule?studentProfileId=<id>`。
