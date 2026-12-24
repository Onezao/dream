/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — 学员独立详情页重构、列表卡片瘦身与常态作息偏好下线（M1A-Refactor）

| 字段 | 内容 |
|---|---|
| 文档状态 | Approved（PRD 与红队 5 项裁决已收口，待实施落地） |
| 关联 PRD | [m1a_student_profile.md §4.6 & AC-1A-19/20/30](../prd/m1a_student_profile.md)、[m3d_course_scheduling.md §4.1 & AC-3D-21](../prd/m3d_course_scheduling.md) |
| 关联路由规范 | [PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md](../PAGE_ROUTING_AND_NAVIGATION_TOPOLOGY.md) |
| 涉及包 | **`dream-frontend`（主体重构）+ `dream-core`（极小范围 2 处补丁，零 DB 迁移、零新路由）** |
| 创建日期 | 2026-12-24 |
| 最后更新 | 2026-12-24 |

---

## 1. 上下文 (Context)

目前 M1A 学员档案的浏览与编辑存在两处结构性体验痛点：
1. **编辑入口分裂**：列表页卡片上堆叠了「编辑 / 编辑资料 / 归档」与大弹窗，而点击卡片唤出的 `StudentDrawer` 底部抽屉内又重复放了「编辑联系方式 / 配置课件 / 编辑备注」，同一实体的修改分布在两个容器里。
2. **多层嵌套弹层脆弱**：`StudentDrawer` 本身是一个 `DreamBottomSheet`，其内部又嵌套了「配置课件抽屉」「更新进度抽屉」「`DreamDrawerSelect` 选项抽屉」「移除/调级/二维码预览 `DreamModal`」，最高达 4 层弹层叠加，极易触发 `z-index` 遮挡与移动端滚动穿透。
3. **低频残缺字段噪声**：「常态作息偏好」仅建档时可选、建档后不可编，且在排课中仅作弱装饰星标，经产品拍板决定**从前端界面彻底下线**（后端与 DB 字段保留兼容，免迁移）。

经核查后端路由，学生档案全部读写与生命周期路由（`GET /:id/drawer`、`PATCH /:id`、`PATCH /:id/note`、`POST /:id/archive|reactivate|claim-by-email`、`DELETE /:id`）均已挂载，仅需在 `dream-core` 做 2 处极小补丁（约 15 行，零 DB 迁移、零新路由）即可彻底闭环：
- 补丁 A：`assertActorReadAccess` 对班长放行本人名下 `ARCHIVED`（`TRIAL_EXPIRED`）试课档案的只读查询，解除把「重新激活」收进独立详情页后的 `403` 死锁；
- 补丁 B：`UpdateStaffStudentProfileSchema` 与 `updateProfileByStaff` 补齐 `avatarKey` 支持（仍阻断班长修改 `ACTIVE` 档案头像），避免管理员/建档班长改头像被 Zod 静默丢弃。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

- **问题 1（交互割裂与误触）**：列表页单张学员卡片操作项过多（详情、课表、编辑、归档、绑邮箱），在 390px 窄屏上视觉拥挤，且归档等低频危险动作暴露在一级列表容易误触。
- **问题 2（抽屉套娃风险）**：在 `DreamBottomSheet` 内部再嵌套多层 `t-popup` 抽屉/弹窗会导致层级治理复杂化，长期维护脆弱。
- **问题 3（冗余表单摩擦）**：「常态作息偏好」28 格矩阵拉长了新家长首次建档路径，且编辑态只读造成困惑。

---

## 3. 范围 (Scope)

### ✅ 本期范围内 (In Scope)

- **新增 4 条角色独立二级路由**（共用同一 `StudentDetailView` 页面组件，按路由 `role` 传参）：
  - `/parent/students/:id`（锁定 `profile` Tab，`< 返回` 回 `/parent/students`）
  - `/monitor/students/:id`（锁定 Tab 3 `workbench`，`< 返回` 回 `/monitor/students`）
  - `/admin/students/:id`（锁定 Tab 3 `workbench`，`< 返回` 回 `/admin/students`）
  - `/teacher/students/:id`（锁定 Tab 3 `workbench`〔对齐 `/teacher/students`〕，`< 返回` 回 `/teacher/students`）
- **最小 `dream-core` 补丁（2 处，零迁移、零新路由）**：
  - `StudentProfileService.assertActorReadAccess`：对 `monitor` 放行 `status === 'ARCHIVED' && archiveReasonType === 'TRIAL_EXPIRED' && trialOwnerMonitorId === actor.monitorProfileId`；
  - `UpdateStaffStudentProfileSchema` & `updateProfileByStaff`：补齐 `avatarKey` 字段校验、持久化与审计变更日志对比（`monitor` 在 `ACTIVE` 档案上仍禁止修改 `avatarKey`，返回 `403 PROFILE_ACCESS_DENIED`）。
- **独立学员详情页 (`StudentDetailView`) 分区块就地编辑**：
  - 完整承接原 `StudentDrawer` 全部功能，并吸收原列表编辑弹窗中的基础资料（年龄、中文小名、性别、头像）与生命周期操作（绑定家长、归档、再激活、删除）；
  - 分区块就地编辑：基础资料、联系方式与 ClassIn 二维码、在学课件（配置课件 + 更新进度）、学生备注 (`Student Note`) 各块独立进入编辑态并局部保存，严格遵守 `M1A §4.6.2` 角色权限与归档只读约束。
- **列表页 (`StudentListView`) 极简瘦身与筛选态保持**：
  - 移除卡片上的「编辑」「编辑资料」「归档」按钮及原仅用于编辑的大弹窗与 `StudentDrawer` 挂载；
  - 将列表关键分段 Tab / 筛选参数同步至 URL Query，确保点击卡片进详情再 `< 返回` 后保留原筛选视角（如「试课学员」「已归档」），不丢失上下文；
  - 点击卡片主体或 `详情 →` 路由跳转至对应角色的独立详情页；保留高频 `查看课表` 与待认领试课的 `绑定家长`；
  - 删除废弃的 `StudentDrawer` 组件（全仓库仅 `StudentListView` 引用）。
- **下线「常态作息偏好」前端 UI**：
  - 移除新建正式学员/新建试课学员弹窗、列表卡片、独立详情页中的常态作息偏好展示与录入；
  - 移除 M3D Step 2 课表中的 `★` 作息偏好高亮角标判断（保留后端 DTO 兼容，不改接口契约）。

### ❌ 本期范围外 (Out of Scope)

- 任何数据库迁移、新 HTTP 路由或新增后端流水聚合接口（不在 `GET /:id/drawer` 新造课次/清退流水聚合查询）。
- 删除 `preferred_schedule_slots` 字段或 `PATCH /:id/schedule-preferences` 路由（后端保留向后兼容）。
- 规范昵称解锁或改名能力（仍创建即永久锁定）。
- 详情页全字段变更前后快照折叠对比界面（仍维持现有状态流转日志只读展示）。

---

## 4. 技术方案 (Technical Solution)

### 4.1 路由与导航架构

```mermaid
flowchart LR
    List["StudentListView (各角色列表)<br/>卡片仅留: 点卡片进详情 / 查看课表 / 绑定家长(试课)"]
    Detail["StudentDetailView (独立二级页)<br/>/:role/students/:id<br/>顶栏 &lt; 返回 + 底栏锁定来源 Tab"]
    SubSheet["1 层局部弹层<br/>配置课件 / 更新进度 / 归档阻断 / 二维码预览"]

    List -->|"router.push('/' + role + '/students/' + id)"| Detail
    Detail -->|"router.back() / fallback 列表"| List
    Detail --> SubSheet
```

| 角色 | 列表路由 | 独立详情页路由 | 底栏锁定 Tab | `backTo` 兜底 |
|---|---|---|---|---|
| 家长 | `/parent/students` | `/parent/students/:id` | `profile`（个人中心 / 自家孩子宿主） | `/parent/students` |
| 班长 | `/monitor/students` | `/monitor/students/:id` | `workbench`（Tab 3 教务中心） | `/monitor/students` |
| 管理员 | `/admin/students` | `/admin/students/:id` | `workbench`（Tab 3 教务中心） | `/admin/students` |
| 老师 | `/teacher/students` | `/teacher/students/:id` | **`workbench`**（对齐 `/teacher/students` 的 Tab 3 我的学员） | `/teacher/students` |

### 4.2 独立详情页区块与后端接口映射（零新路由）

| 详情页区块 | 字段 / 动作 | 复用现有后端 API | 权限门禁（前端显示 + 后端硬校验） |
|---|---|---|---|
| **1. 身份头卡** | 头像、规范昵称（锁死）、状态徽章、快捷跳转（`课表` / `教务排课` / `课次清退`） | `GET /{role}/student-profiles/:id/drawer` | `role !== 'teacher'` 显示排课；`canEnterDeductions` 显示清退 |
| **2. 基础资料卡** | 年龄、中文小名（老师端隐藏）、性别、头像上传裁剪 | `PATCH /{role}/student-profiles/:id`（补齐 staff `avatarKey`） | 激活态：`ACTIVE` 限家长/管理员；`UNBOUND` 限建档班长/管理员；班长不可改 `ACTIVE` 身份与头像 |
| **3. 联系方式与 ClassIn 二维码卡** | 联系方式（必填 + 复制）、ClassIn 二维码（上传/替换/清空/大图预览） | `PATCH /{role}/student-profiles/:id` | 激活态：家长 / 关联班长（或建档班长） / 管理员；老师与非关联班长隐藏 |
| **4. 在学课件卡 (M1E)** | 0~6 门课件增删（配置课件抽屉）、调级与 3000 字 `Process Note`（更新进度抽屉）；家长端另含只读小班课件分组 | 既有 M1E `learning-progress` 系列接口 | 四方协同（归档态全只读） |
| **5. 学生备注卡 (`Student Note`)** | 3000 字多行纯文本，默认折叠 2 行，就地编辑 | `PATCH /{role}/student-profiles/:id/note`（带 `noteVersion` 乐观锁） | 四方协同（归档态只读；无待上/未结课次老师后端收回权限） |
| **6. 生命周期与内部审计区（页底）** | 绑定家长（试课）、归档（5 项清零校验）、再激活、空档删除；以及 `StudentDrawerDto.statusLogs` 只读状态流转日志（本期不新增课次/清退流水聚合接口，教务动作经顶卡快捷跳转） | `POST /:id/claim-by-email`、`POST /:id/archive`、`POST /:id/reactivate`、`DELETE /:id`、`GET /:id/drawer` | 归档/删除成功后同步 `profileStore` 并自动刷新或返回列表；内部日志仅班长/管理员可见；`monitor` 放行名下已归档试课只读查询 |

### 4.3 常态作息偏好下线边界（前后端兼容）

- **前端清理清单**：
  - `StudentListView`：新建正式学员 / 新建试课学员弹窗移除 7×4 作息偏好选择区块，卡片移除偏好计数徽标；提交建档时不再发送 `preferredScheduleSlots`（后端 Zod 默认 `[]`）；
  - `StudentDetailView`：不渲染常态作息偏好卡片；
  - `CalendarView` / `schedulingStep2`：移除 Step 2 空闲格 `★可约` 偏好角标判定，保留全部正常可约与时间窗规则；
  - `content/help/`：同步移除家长端帮助文档中关于「常态作息偏好」与「作息推荐角标」的说明。
- **后端兼容策略**：
  - 保留 `dream.student_profiles.preferred_schedule_slots` 列及现有 API 字段与 `PATCH /:id/schedule-preferences` 路由不做破坏性删除，确保零停机回滚与历史数据兼容。

### 4.4 弹窗与报错隔离设计

- 因详情页升级为独立页面，页内唤起的「配置课件」「更新进度」仅为 **1 层** `DreamBottomSheet`，其内部确认弹窗与 `DreamDrawerSelect` 最多 **2 层**，彻底规避多层抽屉堆叠遮挡；
- 各区块就地编辑与局部抽屉/弹窗统一使用独立局部错误态（经 `parseApiFormError` 映射 `summary` + `fieldErrors`），乐观锁冲突（`409 STALE_DATA_CONFLICT`）引导一键重新拉取最新详情；
- 100% Tailwind CSS，复用 `DreamCard` / `DreamButton` / `DreamFormInput` / `DreamBottomSheet` / `DreamModal` / `DreamDrawerSelect`，严禁手写 `<style>` 或 `fixed inset-0`。

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| 删除 `StudentDrawer.vue` 后，既有单测或 E2E 选择器失效 | 中 | 高 | 迁移前先全仓检索 `StudentDrawer` 与旧 `data-testid`，保持核心 `data-testid` 命名平滑衔接并同步更新 `m1aStudentsUi.test.ts`、`m2bContextualUi.test.ts` 与 Playwright E2E |
| 家长在详情页删除/归档当前选中的孩子后，多孩切换器或列表状态未同步 | 高 | 中 | 在删除/归档/再激活/认领成功后复用 `profileStore.refreshProfiles()` 同步刷新全局多孩切换器，删除成功后自动 `router.replace('/parent/students')` |
| 从深链直达 `/monitor/students/:id` 时点击顶栏 `< 返回` 无历史栈 | 低 | 中 | 顶栏 `onBack` 检测 `window.history.state?.back` 是否为同源列表路径，否则 `router.replace` 兜底回对应角色 `/students` 列表 |
| 下线「常态作息偏好」导致既有单测断言 `preferredScheduleSlots` 或 `★可约` 失败 | 中 | 中 | 同步梳理并更新 `m1aStudentsUi.test.ts`、`m3dStep2Scheduling.test.ts` 与 `helpDocsAudit.test.ts` |

---

## 6. 实施计划 (Implementation Plan)

| 阶段 | 任务 | 涉及范围 | 预计工作量 |
|---|---|---|---|
| **P0 - Core 最小补丁** | `StudentProfileService.assertActorReadAccess` 放行班长读取名下已归档试课；`UpdateStaffStudentProfileSchema` & `updateProfileByStaff` 补齐 `avatarKey` 支持与单测 | `dream-core`（含 `dream-backend` 构建确认） | 0.25 天 |
| **P1 - 路由与独立详情页** | 在 `router/index.ts` 注册 4 条二级路由（老师 `activeTab: 'workbench'`）；新建 `StudentDetailView.vue` 实现 6 大区块 + 分区块就地编辑 + 生命周期闭环 | `dream-frontend` | 1 天 |
| **P2 - 列表瘦身与作息下线** | 精简 `StudentListView.vue` 卡片、将 Tab/筛选同步至 URL query、移除重复编辑弹窗/`StudentDrawer`；移除前端常态作息偏好与 Step 2 `★` 推荐高亮；更新帮助文档与 i18n | `dream-frontend` | 0.5 天 |
| **P3 - 测试与验证** | 更新单测（`dream-core` + `m1aStudentsUi`、`m2bContextualUi`、`m3dStep2Scheduling`）与 Playwright E2E（`student-courseware-config.spec.ts`、`wave-a-m1-modules.spec.ts`）；执行 `audit:ui`、`build`、`docs:check` | `dream-core` + `dream-frontend` | 0.5 天 |

---

## 7. 安全设计强制检查清单 (Security Checklist)

1. **IDOR 与角色字段物理裁剪**：独立详情页依然通过后端角色专属端点 `GET /{role}/student-profiles/:id/drawer` 获取数据，后端按 JWT 身份与动态关联关系做物理权限拦截与字段脱敏（老师端后端不吐出联系方式、中文小名与内部审计日志），前端不信任路由参数跨角色越权。
2. **越权编辑防线**：基础资料、联系方式、备注与生命周期动作均由后端 `StudentProfileService` 强校验（包括 `ACTIVE` vs `UNBOUND` 归属、`verifyActiveAccount` 验活与 5 项资产清零守卫）。
3. **并发防覆盖**：学生备注编辑保持 `noteVersion` 乐观锁防静默覆盖。
4. **脱敏与私有文件访问**：ClassIn 二维码与头像继续通过私有存储桶短时效预签名读取，绝不暴露公开永久链接。
5. **前端报错隔离**：各区块编辑与弹窗错误均局部隔离展示（`parseApiFormError`），零泄露内部堆栈或 12 位内部 ID 输入框。

---

## 8. 测试策略 (Testing Strategy)

- **单元测试（`dream-core` + Vitest）**：
  - `dream-core`：`monitor` 调用 `getDrawerDto` 读取本人名下 `ARCHIVED`（`TRIAL_EXPIRED`）试课档案放行、`updateProfileByStaff` 管理员/建档班长更新 `avatarKey` 落库且写审计日志、`monitor` 在 `ACTIVE` 档案改 `avatarKey` 返回 `403`；
  - 更新 `m1aStudentsUi.test.ts`：验证列表卡片无「编辑/编辑资料/归档」按钮、点击卡片跳转 `/:role/students/:id`、`/teacher/students/:id` 的 `activeTab === 'workbench'`、独立详情页按角色权限呈现分区块编辑、全端无「常态作息偏好」录入/展示；
  - 更新 `m2bContextualUi.test.ts`：验证清退入口已迁移至 `StudentDetailView.vue`；
  - 更新 `m3dStep2Scheduling.test.ts`：验证 Step 2 不再渲染作息偏好 `★` 推荐标识。
- **Playwright E2E**：
  - 更新 `student-courseware-config.spec.ts`：覆盖「列表切 Tab → 点进独立详情页 → 分块编辑基础资料/联系方式 → 配置课件添加与移除 → 返回列表并保持原 Tab」完整真实点击流程（`390×812`）；
  - 更新 `wave-a-m1-modules.spec.ts` 中涉及原 `StudentDrawer` 的步骤，验证家长/班长/老师三角色隔离。
- **静态审计与构建**：`npm test --workspace=@topeetop/dream-core`、`npm run build --workspace=@topeetop/dream-core`、`npm run build --workspace=@topeetop/dream-backend`、`npm run audit:ui --workspace=@topeetop/dream-frontend`、`APP_ENV=test npm run build --workspace=@topeetop/dream-frontend`、`npm run docs:check`。

---

## 9. 监控与回滚 (Monitoring & Rollback)

- **可观测性**：关注 `/student-profiles/:id` 403/404/409 比例及前端路由跳转错误日志。
- **回滚预案**：本改造**零数据库迁移、零新增路由**；上线若出现异常直接回滚对应版本镜像即可瞬时恢复。

---

## 10. TDD_STANDARDS 本地架构规范自检表

| 检查项 | 结论 |
|---|---|
| DB / 连接池选型未私自替换（零迁移、零新路由，仅 `dream-core` 2 处 15 行小补丁） | ✅ 遵循既有 Schema 与 Mapper |
| 安全防线与 IDOR 物理隔离仍在后端 Service 层闭环（含班长改 `ACTIVE` 头像 `403` 拦截） | ✅ 4 条路由对应 4 套后端角色端点 |
| 前端 100% Tailwind CSS + 复用 `components/ui/` 组件 + 弹窗报错隔离 | ✅ 消除 4 层抽屉套娃，无手写 CSS |
| PWA 与端侧缓存边界（不缓存写表单态，归档/删档同步刷新 `profileStore`，列表筛选写 URL Query） | ✅ 符合 `DESIGN.md` §5 |
| 文档与代码同步（先改 M1A/M3D PRD、路由拓扑与 TDD，未动代码） | ✅ Docs First 闭环 |
