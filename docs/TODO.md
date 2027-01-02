/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# 待办与待决事项 (TODO & Open Questions)

本文档集中记录各 PRD 中尚未拍板的产品决策与后续交付项。事项关闭后，同步回写对应 PRD，并将本表状态更新为“已完成”。

维护格式：每条事项必须有唯一 ID、来源 PRD、负责人、状态与备注；状态使用“未开始 / 进行中 / 已完成 / 已取消”。

---

## M0 工作台与主页全域基座

来源：[m0_workspace_and_home.md](./prd/m0_workspace_and_home.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M0-T1 | 法律文本由谁提供与审核、预计何时定稿 | 用户服务协议、隐私政策上线 | 待定 | ✅ 已完成 | 2026-12-17 已落地首版中英双语文本（`DreamVIP` / `dreamvip.vip`，`v1.0.0`，`2026-01-01` 生效），存放于 `dream-frontend/src/content/policies/{zh-CN,en-US}/{terms,privacy,about}.md`；个人中心「法律与关于」、`/policies` 及注册页协议链接均已直达 `/policies/:key`（`PolicyDetailView.vue`），注册提交仍保留 `agreements` 版本留痕 |
| M0-T2 | 多角色兼任家长时的角色映射口径（`roles` 是否包含 `user`） | 工作台切换器与家长档案切换器的可见性 | 待定 | ✅ 已完成 | 2026-11-08 架构决议：Dream 彻底解耦 `auth-core` 角色体系，仅依赖 `auth-core` 认证身份。Dream 本地通过 `teachers`/`monitors`/`student_profiles` 进行业务鉴权，兼任多角色通过本地业务数据天然支持；2026-11-18 已写入 [m0a_auth_and_account.md](./prd/m0a_auth_and_account.md) 并同步清理 `M0`/`M1B` |
| M0-T3 | 试点班级/用户范围、样本量与 KR 基线 | KR 验收与试点复盘 | 待定 | 未开始 | 当前 KR 目标值为提议值，无历史基线 |
| M0-T4 | 账号头像上传与回写 `auth-core` 闭环 | 用户头像统一、S3直传安全 | 待定 | ✅ 已完成 | 2026-11-08 讨论确定：Dream 后端提供 S3 预签名直传，前端上传获取 `publicUrl` 后，调用 `PUT /api/auth/v1/user` 回写 `avatar`，确保全生态头像单一可信源；2026-12-16 盘点确认：`AvatarUploadService` + `/me/avatar/upload-url` 与前端 `src/api/auth.ts` 均已落地 |
| M0-T5 | Dream 语言偏好体系与持久化方案设计 | 教师/家长多语言首屏零闪烁、跨端同步 | 待定 | ✅ 已完成 | 2026-11-08 讨论确定：语言偏好收敛于 Dream 本地。前端 LocalStorage `dream_locale` 离线极速渲染，后端新增 `dream.user_preferences` 表存储；外教默认 `en-US`，家长/班长默认 `zh-CN`；2026-12-16 盘点确认：`migration_v005` + `UserPreferenceMapper` + 前端 `dream_locale` 已落地 |
| M0-T6 | `/api/dream/v1/me/home-badges?scope=all`（Admin/Monitor 红点聚合）接口查询性能优化 | 降低 256MB 云函数在 Admin `scope=all` 下的响应耗时（当前约 385ms–406ms）与数据库并发压力 | 待定 | ✅ 已完成 | 2027-01-02 已按 [m0_home_badges_query_optimization.md](./tdd/m0_home_badges_query_optimization.md) V2（Strategy Red-Team 审校）完成 SDD 实施与独立复核（`APPROVED`），已于 `v0.1.99`（`98fb1f9`）提交：① 新增 `db-schema/migration_v027_home_badges_partial_indexes.sql`（2 个 `CONCURRENTLY` 财务部分索引，零 `timeslots`/`attendance_anomalies` 新增索引）；② 新增纯只读 `HomeBadgeReadMapper`，单条多列 `SELECT EXISTS(...)` SQL 往返 + `timeslots(lesson_date)` 反向驱动 `attendance_anomalies` + 普通管理员财务列 SQL 常量短路 + 班长归属下推与透传 `accountId`；③ `OpsTodoAggregateAdapter` 与 `HomeBadgeService` 接入 `resolveOpsBadges` 快路径（保留旧分散探针向后兼容）；④ `MeController.getHomeBadges` 新增零 PII 分项耗时日志（`notificationsMs` / `opsBadgesMs` / `totalMs`）。全量验证通过：`dream-core` 75/75（1477 用例）+ build、`dream-backend` 37/37（529 用例）+ build。运维提醒：确认目标库已执行 `migration_v027` |
| M0-T7 | 家长浏览老师与浏览小班前置资格门禁：新注册账号默认家长角色需完成首购方可浏览；系统已有家长有排课记录亦可浏览 | `M0A` 家长默认角色边界、`M0` 家长工作台入口、`M1B` 家长浏览老师、`M1C` 家长浏览小班（前后端权限校验与未解锁引导态） | 待定 | ✅ 已完成 | 2026-12-29 已完成 PRD/TDD（V1.2）封板及全栈 SDD 实施与独立复核（`APPROVED`），已于 `v0.1.85`（`62e75dc`）提交：`migration_v024_parent_browse_gate_unlock.sql`（`dream.user_preferences.parent_browse_unlocked_at` 持久化标记 + 一次性存量幂等回填，零新增 `dream.timeslots` 索引）、`dream-core` `ParentBrowseGateService` 快路径与首次命中懒回填 + `IdentityContextService` 透传零额外 SQL、`dream-backend` 8 类受保护端点 + `assertMonitorQrAccess` 收紧、`dream-frontend` 三态上下文 + 全局引导弹窗 + 6 处入口 + 直链守卫与双语 i18n；2027-01-02 确认完成 |

### M0 后续交付项

| ID | 事项 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|
| M0-D1 | 将 M0 补入 [system_modules_overview.md](./system_modules_overview.md) 的模块总览 | 待定 | ✅ 已完成 | 2026-11-06 已补入总览、架构图、Monorepo 映射与落地现状 |
| M0-D2 | 产出 M0 交互原型（`prototype/`） | 待定 | ✅ 已完成 | 2026-11-07 已产出 `prototype/m0_workspace_home.html`，覆盖四角色主页、工作台切换、个人中心、法律合规与 ClassIn 扫码 |
| M0-D3 | 编写 M0 技术方案 | 待定 | ✅ 已完成 | 包含工作台路由隔离、待办计数、账号偏好存储、ClassIn 唤醒；已落地 `docs/tdd/m0_workspace_shell.md` 与 `docs/tdd/m0a_auth_and_roles.md` |
| M0A-D1 | 账号认证、安全中心与业务身份解耦 PRD（[m0a_auth_and_account.md](./prd/m0a_auth_and_account.md)） | 待定 | ✅ 已完成 PRD | 2026-11-18 已定稿：仅开放 Email 注册与密码登录、纯自助注册后按 Email 绑定、复用协议版本留痕、零 `auth-core` 角色依赖；待后续技术方案与原型对齐 |

### M0 PWA 安装引导与版本更新

来源：[m0_pwa_install_and_update.md](./prd/m0_pwa_install_and_update.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M0-T8 | 【优化】「添加到桌面」引导文案需按不同机型与浏览器差异化优化 | 各端用户安装引导的准确性与可读性：不同机型/浏览器（iOS Safari、微信内置、三星 Internet、安卓各浏览器、桌面浏览器）的菜单入口与名称不同，当前通用步骤仅「浏览器菜单 → 添加到桌面」一行，底部「文字教程」为一整段无分行的长说明，难以对应具体机型 | 待定 | ✅ 已完成 | 2026-12-31 已完成：`pwaInstallEnv.ts` 按浏览器标识优先于设备品牌细化 `xiaomi`/`huawei`/`vivo`/`oppo`/`android-chrome` 等变体；`pwaUiLogic.ts` 为每个变体提供结构化 `tutorialKeys`（含安卓应用权限提示）；`PwaInstallGuide.vue` 新增结构化文字教程区块（`pwa-install-guide-tutorial`），中英 i18n 同步；同步更新 `docs/tdd/m0_pwa_install_and_update.md` §4.4/§4.6 |
| M0-T9 | 首次登录成功进入主页时，弹窗引导用户安装 PWA（添加到桌面） | 新用户（家长/老师/班长/管理员）首次登录到达工作台首页时的桌面安装转化率：当前仅在「我的」页（`ProfileView.vue`）展示轻提示与设置入口，主页无自动安装弹窗 | 待定 | 未开始 | 2027-01-02 新增待办：需复用现有 `PwaInstallGuide` 机型/浏览器差异化引导，仅在未安装（非 standalone）且首次登录到达主页时触发一次（含关闭抑制机制，避免打扰已安装或老用户）；实施前需同步修订 [m0_pwa_install_and_update.md](./prd/m0_pwa_install_and_update.md) §4.1 与 `AC-01`（原规范限制主页不弹引导） |

---

## M1A 学生档案管理

来源：[m1a_student_profile.md](./prd/m1a_student_profile.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M1A-T1 | 学生试课档案认领与注销归档写入 `dream.audit_logs` 审计规范 | 试课家长转正资产交接合规、注销档案历史快照留痕 | 待定 | ✅ 已完成 | 2026-11-08 讨论确定；2026-12-16 盘点确认：`TrialStudentService`（`TRIAL_STUDENT_CLAIMED_BY_EMAIL` / `TRIAL_STUDENT_SELF_CLAIMED` / `TRIAL_OWNER_REASSIGNED`）与 `StudentLifecycleService`（`STUDENT_PROFILE_ARCHIVED` / `STUDENT_PROFILE_SOFT_DELETED` / `TRIAL_PROFILE_AUTO_ARCHIVED`）均已同事务写 `dream.audit_logs` |

---

## M1B 教师团队与班长档案管理

来源：[m1b_teacher_profile.md](./prd/m1b_teacher_profile.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M1B-T1 | 教师价位调整与关键档案变更写入 `dream.audit_logs` 审计规范 | 教师课酬发薪标准追溯、杜绝调价财务审计盲区 | 待定 | ✅ 已完成 | 2026-11-08 讨论确定；2026-12-16 盘点确认：`TeacherService`（`TEACHER_PRICE_UPDATED_IMMEDIATE` / `TEACHER_PRICE_SCHEDULED` / `TEACHER_PRICE_SCHEDULE_CANCELLED` / `TEACHER_PRICE_SCHEDULE_APPLIED` 等）、`PriceTierService` 与 `MonitorService` 均已同事务写 `dream.audit_logs` 含 `beforeState/afterState` 快照 |
| M1B-T2 | 教师级别（定级）体系重构为“价位”（价格档位） | 全站术语（[GLOSSARY.md](./GLOSSARY.md)）、M1B 教师档案与价位字典、M2A 购课计价、M3D 空闲大盘筛选、M5B 课酬结算及探索页原型 | 中 | 已完成 | 2026-11-15 已完成 PRD 与术语收敛：统一为 `价位`（`Price Tier`，`16积分`/`18积分`/`21积分`，英文 `16 Pts`/`18 Pts`/`21 Pts`），全端老师可见；管理员管价位字典、小班课单独填积分；调价不影响已生成购课单、跨价位不线上补退差价（由班长线下协调） |
| M1B-T3 | 老师出勤异常数联动影响排课量机制 | `M1B` 老师档案/接单上限、`M3D` 空闲大盘筛选与排序、`M5B` 出勤异常预警 | 待定 | 已取消 | 2026-11-18 产品决策取消：一期不做排课联动限流，已由 `M5B` 当周非常规标红预警（`<24h` 老师责任类异常或旷课/迟到/早退/异常未上课回退，不含近 30 天 `>12.5%` / `>=4节`）、发薪差额扣减/警告及班长线下调度闭环覆盖 |
| M1B-T4 | 【交互优化】全校老师页「负责班长」筛选胶囊随班长数量增多出现横向滚动条 | 管理员在「老师管理与可约时段」页按班长筛选老师的效率：当前把全部班长平铺为筛选胶囊，班长多时一排横向滚动、查找困难 | 待定 | ✅ 已完成 | 2026-12-31 已完成：`TeacherDirectoryView.vue` 常显「我亲自管的 / 全部老师 / 平台直管」基础胶囊（`DreamFilterPills` 启用 `wrap` 换行），其余班长收口到可搜索的 `DreamDrawerSelect` 抽屉选择（选中即筛选、重置回全部）；`DreamDrawerSelect` pill 宽度保护、失效班长 id 自动回退 `ALL` |
| M1B-T5 | 【Bug】新增/编辑老师档案「已注册邮箱查验」失败时不清空旧查验结果，且错误横幅位于抽屉底部 | 管理员在「新增老师档案」抽屉查验邮箱失败（网络/5xx 等）时，界面仍显示上一次的「未找到」结果（且会回退展示当前表单邮箱），真正的错误提示在 `DreamBottomSheet` 底部不可见，容易误判为「刚注册的账号仍查不到」 | 待定 | ✅ 已完成 | 2026-12-31 已完成：`handleLookupTeacherEmail` 请求前及失败时清空 `teacherLookupResult` / `teacherVerifiedEmail`，错误直接内联显示在邮箱输入框下方（`teacher-lookup-error`），邮箱修改与弹窗重开时一并清理旧错误；网络错误文案兜底 `staff.lookupFailed` |

---

## M1E 课件库与学员在学课件管理

来源：[m1e_courseware.md](./prd/m1e_courseware.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M1E-T1 | 课件主数据与级别字典表设计（`dream.coursewares`, `dream.courseware_levels`）及数据库迁移脚本 | 课件中英文多级目录、封面图与内页展示 | 待定 | ✅ 已完成 | 2026-11-09 PRD 完成；2026-12-16 盘点确认：`migration_v009_m1c_m1e_classes_courseware.sql` + `CoursewareMapper` 已落地 |
| M1E-T2 | 学员在学课件关联与审计表设计（`dream.student_coursewares`, `dream.audit_logs`） | 学员档案在学课件展示、外教备课日历穿透、代课教材对齐 | 待定 | ✅ 已完成 | 2026-11-09 PRD 完成；2026-12-16 盘点确认：`migration_v009` `dream.learning_progress` + `LearningProgressService` + 审计日志已落地 |
| M1E-T3 | 【Bug】课件库页面（课件与级别库）宽度未自适应，窄屏下整页横向溢出、左右内容被裁切 | 管理员/班长在窄屏访问 `/courseware` 时的可用性：顶栏「返回」与标题、筛选胶囊、课件卡片标题/简介、卡片操作按钮（级别管理/编辑课件/停用/删除）及顶部导航右端均被截断，需横向滚动才能看全 | 待定 | ✅ 已完成 | 2026-12-31 已完成：根因为卡片网格 `grid gap-3 md:grid-cols-2` 在窄屏无显式单列轨道，被不换行的超长标题撑宽整页；已改为 `grid-cols-1 gap-3 md:grid-cols-2`，卡片加 `min-w-0`，根容器补 `w-full min-w-0`，390px 下正常截断不再横向溢出 |
| M1E-D1 | 产出 M1E 课件管理与学员绑定原型 | 交互视觉对齐 | 待定 | ✅ 已完成 | 2026-11-18 已完成 `prototype/m1e_courseware.html`，包含课件库管理（默认停用）、学员在学课件配置、独立轻量学习进度更新抽屉与移除确认弹窗 |

---

## M2A 购课录单与自动续费

来源：[m2a_course_orders.md](./prd/m2a_course_orders.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M2A-T1 | 固定位提前 7 天（最后一周周一 08:30）自动续费跑批与阶梯提醒实现 | `dream-worker` 自动预排、家长首封账单与开课前 48h 临期催办 | 待定 | ✅ 已完成 | 2026-11-09 决策确定；2026-12-16 盘点确认：`AutoRenewalBatchWorkflow` + `dream-worker/src/composition/autoRenewal.composition.ts` + `weeklyMondayPipeline.job.ts` 已落地 |
| M2A-T2 | 【交互优化】管理员/班长购课续费卡片列表增加月份时间筛选与分页加载 | 管理员/班长在「购课单列表」（`OrdersView.vue`）查看购课/续费单的效率：当前一次性拉取 `limit: 100, offset: 0`，无法按时间范围收窄，单据多时首屏冗长 | 待定 | ✅ 已完成 | 2027-01-02 已完成 PRD（`m2a_course_orders.md` `US-2A-17`/`AC-2A-28b`）、TDD V2（[m2a_orders_month_filter_and_pagination.md](./tdd/m2a_orders_month_filter_and_pagination.md)，含 Red-Team 审校）与全栈 SDD 实施及独立复核（`APPROVED`），已于 `v0.1.100`（`926b041`）提交：① `migration_v028_course_orders_created_at_index.sql`（`CONCURRENTLY` 索引）；② `CourseOrderMapper` 新增 CTE 分页（禁止 `COUNT(*) OVER()`）、纯 `SELECT COUNT(*)`、4 级 SQL 优先级排序、安全 `keyword` 检索（排除 `real_name`）及 `CourseOrderQueryService`（`UTC+8` 月份边界、三角色隔离、全时间 `pendingCount`）；③ `OrdersController.listOrders` 下沉委托 `CourseOrderQueryService`；④ `OrdersView.vue`（仅管理/班长）新增本月/上月/`DreamDrawerSelect` 近 12 月 + 全部时间、防漏不限月、一键「在全部时间中搜索」、直出服务端顺序与 20 条/页加载更多。验证通过：`dream-core` 77/77（1497 用例）、`dream-backend` 38/38（533 用例）、`dream-frontend` 81/81（1053 用例）+ `build` + `audit:ui`。运维提醒：确认目标库已执行 `migration_v028` |

---

## M4 极简消息提醒与关键邮件通知

来源：[m4_notification.md](./prd/m4_notification.md)

### M4 技术方案与架构设计事项

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M4-T1 | M4 极简消息提醒与关键邮件后端架构（方案 C：业务在 Dream，通信在 Topee）具体技术方案设计 | `dream.notifications` 数据模型、中英双语单列表就地手风琴展开、关键业务事件即时邮件触发与外部通信服务集成 | 待定 | ✅ 已完成 | 2026-11-08 讨论确定采用方案 C；2026-12-09 依赖升级更正：邮件改走 `@topeetop/delivery-client`（`DeliveryNotificationEmailSender`）直发，浏览器实时推送改走 `@topeetop/sse-core`；已落地 `docs/tdd/m4_notification_center.md` 及前后端实现 |

---

## M5A 资产结课与资金归集

来源：[m5a_transfer_collection.md](./prd/m5a_transfer_collection.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M5A-T1 | 周一定时任务调度实现（03:30 生成草稿、08:00 推送催办提醒） | `dream-worker` 周度结算自动化、催办班长线下打款 | 待定 | ✅ 已完成 | 2026-11-09 PRD 确定；2026-12-16 盘点确认：`dream-worker/src/jobs/weeklyMondayPipeline.job.ts` + `weeklyTransferRemind.ts` 已落地 |
| M5A-D1 | M5A 原型对齐最新转账周期（草稿态、周一提醒横幅、线下打款凭证上传） | 转账单交互闭环 | 待定 | ✅ 已完成 | 2026-11-18 已完成 `prototype/m5a_transfer_collection.html`，对齐周转账单、托管资产盘点、双视角明细、驳回退回草稿与异常回退补生 |

---

## 异步延迟任务（TaskRelay V2 `createTask`）待落地项

来源：[TDD_STANDARDS.md](./TDD_STANDARDS.md) §2.2；TaskRelay V2（`@topeetop/task-relay-client@^0.9.112`）单次延迟任务上限 **7 天**，body 为原始 JSON，必传 `idempotencyKey`，队列策略见 task-relay-server `queues.json`。

> 现状：`createTask` 在代码中尚无调用点；下列单据级精确定时场景目前仅由周期 cron 近似覆盖或尚未实现。接入时须在提前付款/处理路径调用 `deleteTask` 撤销，并在回调接口做状态幂等守卫。

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| ASYNC-T1 | `AUTO_RENEWAL` 续费单生成时预埋「开课前 48h 催办」延迟任务 | 家长二次紧急提醒的时点精确性（不依赖扫表周期） | 待定 | ✅ 已完成 | 2026-12-16 盘点确认：`dream-backend` & `dream-worker` `TaskRelayDelaySchedulerAdapter`（`createTask`/`deleteTask`）与 `pollLeaveAndHold.job.ts` 已落地 |
| ASYNC-T2 | 「开课前 24h 逾期未付自动作废并释放 HOLD」延迟任务 | 续费单超时作废与日历 HOLD 释放的时点精确性；参数见 `SYS-T1` 第 ④ 项 | 待定 | ✅ 已完成 | 2026-12-16 盘点确认：同上，`TaskRelayDelaySchedulerAdapter` + `pollLeaveAndHold.job.ts` 幂等兜底已落地 |
| ASYNC-T3 | 老师请假后「原定下课时间仍未处理自动退回待排期」延迟任务 | M3A/M3B 请假课次自动回流待排，避免人工漏处理 | 待定 | ✅ 已完成 | 2026-12-16 盘点确认：同上，`TaskRelayDelaySchedulerAdapter` + `pollLeaveAndHold.job.ts` 已落地 |

---

## 全局系统配置与运营参数 (System Configuration)

来源：[SYSTEM_CONFIG_PARAMETERS_CANDIDATES.md](./SYSTEM_CONFIG_PARAMETERS_CANDIDATES.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| SYS-T1 | 系统运营动态参数配置中心规约与管理后台落地 | 支持管理员在 Tab 4 `/admin/settings` 动态调整 P0 核心运营参数，实现高频运营策略免发版微调 | 待定 | ✅ 已完成 | 2026-11-18 已拍板 **P0 首批 5 项**；2026-12-16 后端 `SystemConfigService` + `/admin/configs` 已落地；2026-12-21 已落地前端 `/admin/settings`（`AdminSettingsView.vue`），首期按确认收口为**纯只读展示页**，且仅展示业务代码实际已读取的配置项（不含对公收款账号与未接线参数） |
| SYS-T2 | 【低优先级】未接线系统参数接入业务模块或清理（`temp_booking_window_days`、`parent_leave_cutoff_hours`、`parent_reschedule_cutoff_hours`、`auto_renewal_overdue_cancel_hours`、`teacher_anomaly_alert_threshold`） | 当前仅存在于 `dream.system_configs` 与 `config.types.ts` 白名单中，业务 Service 尚未读取；已在 `/admin/settings` 隐藏 | 待定 | 未开始 | 2026-12-21 源码核验确认：仅 `global_4week_anchor_monday`、`auto_renewal_urgent_remind_hours`、`corporate_collection_account`、`trial_profile_archive_days`、`courseware_stale_warning_days`、`report_capacity_enabled_from` 实际被业务读取；其余 5 项低优先级后续按需接线或移除（其中 `teacher_anomaly_alert_threshold` 对应滚动预警已从 M5B 范围裁剪） |

---

## M3A 日历看板与调度网格

来源：[m3a_calendar_grid.md](./prd/m3a_calendar_grid.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M3A-T1 | 日维度多实体应急调度网格（Daily Dispatch Grid）实现 | 管理员/班长快速处理当天突发请假、同屏找当天代课 | 待定 | ✅ 已完成 | 2026-12-16 盘点确认：「今日大盘」`/dispatch/today`（`TodayDispatchView.vue` + `GET /calendar/today-dispatch`）已完整实现前 1 后 3 共 5 天胶囊、极速搜人、2 类异常与同屏对照代课 |
| M3A-T2 | 课表已过期时段「过」态与开课后操作强提醒 | 老师课表 / 学员课表 / 小班课表 / 今日调度过期格文案与门禁；开课后操作的提醒与留痕 | 待定 | ✅ 已完成 | 2026-12-19 PRD 已更新（M3A `§4.1`、`§4.8.1`～`§4.8.3`、`§4.11`、`AC-3A-30` / `AC-3A-31`；M3B `§4.12`、`AC-3B-23`；M3D `§3.2`；DESIGN §3.2；GLOSSARY §4）：过期判定为当前时间 ≥ 格子开始时间；过期且无课次的格子统一灰色「过」只读；开课后操作仅加强提醒，不改变班长不锁与 `<3h` 驰援权限；不提供课次补录。2026-12-19 技术方案已出：`docs/tdd/calendar_expired_slots.md`。2026-12-21 已完成联调确认关闭 |
| M3A-T3 | 老师课表代约抽屉与 M3D 临时课时间窗是否对齐（当天与 7 天外是否可约） | 班长当天代约与远期代约的可用性；M3A 与 M3D 口径一致性 | 待定 | ✅ 已完成 | 2026-12-21 已拍板并完成 PRD / TDD（[m3a_t3_m3b_t3_booking_window_and_batch_move.md](./tdd/m3a_t3_m3b_t3_booking_window_and_batch_move.md)）与前后端代码落地：家长端严格 `明日 00:00 ~ 7 天内`；班长 / 管理员临时课与快速录单代约放开 `0–14` 天（当天已过时段仍拦 `SLOT_EXPIRED`）；前端 `v0.1.62` 补齐 `isWithinTempWindowUtc8` / `checkCellBookable` / `computeStep2VisibleRows` 透传与文案。2026-12-21 已确认完成 |

---

## M3B 考勤、请假与代课调度

来源：[m3b_attendance_substitution.md](./prd/m3b_attendance_substitution.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| M3B-T1 | 【高优先级】老师请假时顺便更新学生课件与级别、补录学生备注（非必填），同步传递代课老师 | `M3B` / `M3A` 老师请假抽屉、`M1E` 在学课件进度、`M1A` 学员备注与代课课格直览 | 待定 | ✅ 已完成 | 2026-11-15 PRD 完成；2026-12-16 盘点确认：`M3bActionDrawerContent.vue`（`handoffDrafts` 交接 `processNote`/`studentNote`）与后端联动已落地 |
| M3B-T2 | 统一时段覆盖模型（`SlotOverride`）设计与持久化落地（合并原 `RenewalHoldLease`） | `M3A` 加开时段/锁定时段/销假/续费 `HOLD`、`M3B` 纯空闲格请假与小班老师原因暂停待排 | 待定 | ✅ 已完成 | 2026-11-16 PRD 完成；2026-12-16 盘点确认：`migration_v011` `dream.slot_overrides` + `SlotOverrideMapper` + `SlotOverrideService` 已落地 |
| M3B-T3 | 同师挪位改为跳转老师课表选择目标时段，支持连选 `1–4` 节一起挪位 | `M3B` 同师挪位交互、`M3A` 老师课表选择；批量挪位的事务与通知口径 | 待定 | ✅ 已完成 | 2026-12-21 已拍板并完成 PRD / TDD（[m3a_t3_m3b_t3_booking_window_and_batch_move.md](./tdd/m3a_t3_m3b_t3_booking_window_and_batch_move.md)）与前后端代码落地：后端补齐家长禁批量（`PARENT_BATCH_MOVE_FORBIDDEN`）、批量同日同师同生连续守卫（`INVALID_BATCH_MOVE_SELECTION`）与目标时段小班 `[G]` 重叠拦截（`STUDENT_SLOT_CONFLICT`）；前端 `v0.1.62` 已修复家长端按钮改走 `handleMoveButtonClick` 并监听 `moveTimeslotIds`。2026-12-21 已确认完成 |
| M3B-T4 | 【交互优化】老师端「授课历史」页筛选胶囊在窄屏下被裁切（本周/上周/本月/更多月份 与 履约类型胶囊溢出） | 老师端「授课历史」（`TeachingHistoryView.vue`）在 390px 等窄屏下筛选体验：时间范围快捷胶囊行溢出后隐藏滚动条，「本月」只露一半；履约类型胶囊行「异常/未计薪」右侧被裁切，用户难以发现与点选 | 待定 | ✅ 已完成 | 2026-12-31 已完成：`DreamFilterPills` 新增可选 `wrap` 属性（默认关闭，其他页面行为不变）；`TeachingHistoryView.vue` 时间范围行改为 `flex-wrap`，时间范围与履约类型两组胶囊均开启 `wrap`，窄屏自动换行不再裁切 |

---

## UI 规范与交互标准 (DESIGN.md)

来源：[DESIGN.md](../DESIGN.md)

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| UI-T1 | 按钮与筛选器组件样式统一规范落地 | 解决当前筛选按钮多样式不统一问题，对齐全站交互一致性 | 待定 | 未开始 | 2026-11-12 已在 [DESIGN.md](../DESIGN.md) §8.1 定义四级按钮层级与 `h-9` 横向分段筛选胶囊规范；待前端及原型按规范收口替换 |
| UI-T2 | 单据详情页「去弹窗化」改造与弹窗边界收敛 | 消除复杂单据（M2A/M2B/M5A/M5B/M1C 等）与重度多字段表单在弹窗/抽屉中展示导致的滚动与层级混乱 | 待定 | ✅ 已完成 | 2026-11-12 已在 [DESIGN.md](../DESIGN.md) §8.2 确立三级承载矩阵（M2A/M5A/M5B 详情已独立页化）；2027-01-02 已完成 PRD V2 [ui_t2_dedicated_pages_and_forms.md](./prd/ui_t2_dedicated_pages_and_forms.md)、TDD V2 [ui_t2_dedicated_pages_and_forms.md](./tdd/ui_t2_dedicated_pages_and_forms.md) 及全栈 4 阶段 SDD 实施与独立复核（`APPROVED`，0 Critical / 0 Important / 2 Minor），已于 `v0.1.101`（`635e357`）提交：① 后端补齐 4 个只读单条详情 API（`GET /classes/:id`、`GET /coursewares/:id`、`GET /admin/teachers/:id`、`GET /monitor/teachers/:id`）；② 前端沉淀 `useUnsavedChangesGuard`（基线快照防回填误判）与 `DreamEntityErrorState`；③ 落地 8 项独立页改造（M2B 退款单详情、M1C 小班详情含隐私确认闭环、F1 新增/编辑购课单、F2 新增/编辑老师含 M1B-T5 修复、F3 家长正式/管理班长试课建档隔离、F4 新建/编辑小班、F5 课次划转、F6 课件表单与级别管理）及历史 query 兼容转发。验证通过：`dream-frontend` 88/88（1099 用例）+ `audit:ui` 7/7 + `build`；`dream-core` / `dream-backend` 目标套件与 `build` 通过；`docs:check` 通过 |

---

## 全局架构精简与术语统一 (Slimming & Glossary)

来源：全系统 PRD 收敛（专注「把排课做精、把课酬算好」）

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| ARCH-T1 | 系统核心术语（名词/动词）全量盘点与统一规范方案 | 消除文档、UI 文案与接口间同义多词混用（如约课/排课、课节/课时/TS、结课/完课等） | 待定 | 已完成文档对齐 | 2026-11-14 已落地 [GLOSSARY.md](./GLOSSARY.md) 并完成 `BUSINESS_RULES.md`、13 份子 PRD、`DESIGN.md` 与路由文档对齐；HTML 原型与前端 i18n 将随 `M0-D4` 及后续开发同步应用 |
| ARCH-T2 | PRD 减法：放宽排课/请假硬限制，数据异常透出至课酬单 | 降低排课现场拦截率，提升运营灵活性，同时保证课酬与出勤透明可审计 | 待定 | 已完成 PRD | 2026-11-13 已落地至 `BUSINESS_RULES.md` 及各子 PRD：① 取消 12.5% 请假配额与 3h/24h 硬熔断，改为操作时次数软提示；② 在 M5B 课酬单透出出勤统计与异常请假/爽约提示；③ 放开班长全局约课权限（移除班长-老师隔离） |
| ARCH-T3 | PRD 减法：移除/合并附加模块（M1D/M3C/M2B/M4/动态流，保留 M1E） | 显著降低系统复杂度与开发维护成本，聚焦排课与课酬核心闭环 | 待定 | 已完成 PRD | 2026-11-13 已落地至全套 PRD 并删除 `m1d`/`m3c` 原型：① 移除 M1D 留言板，合并为 M1A「学员备注」（保留 M1E 课件库）；② 移除 M3C 课程转让单，简化为排课/课节直接「更换实际上课学员」；③ 简化 M2B 为「核销剩余课时 + 退款备注」；④ 简化 M4（取消邮件兜底与三级矩阵）并移除 `dream.activities` 动态流 |
| ARCH-T4 | 中文 UI 去「TS」缩写改造：前端统一用「课次 / 节」并附带时长锚点 | 消除家长端与新班长首次使用时的术语理解门槛（避免直接露 `TS` 引起困惑） | 待定 | ✅ 已完成 | 2026-12-16 已完成收口：`docs/GLOSSARY.md` + `dream-frontend` (`src/i18n/index.ts` 中英文去裸露 `TS`，购课/资产/约课统一附带「每节 25 分钟（30 分钟时段）」/ `1 lesson = 25 min (30-min slot)` 时长锚点)；历史 PRD 与原型保留 `TS` 作为内部规格术语 |
| ARCH-T5 | 全局减法评估：移除“课程类型（Course Type / 课程字典 / 技能标签）”体系 | `M0`、`M1A`、`M1B`、`M1C`、`M1E`、`M2A`、`M3B` PRD/TDD 及对应 HTML 原型 | 待定 | ✅ 已完成 | 2026-11-18 已完成全量 PRD 与对应 HTML 原型清理（含 `M0`/`M1A`/`M1B`/`M1C`/`M1E`/`M2A`/`M3A`/`M3B`/`M3D`/`M5A`/`M5B` 及 `entity_state_machines.html`/`index.html`） |

---

## 智能筛选与调度增强 (Smart Filtering)

来源：排课找师、应急调度、资产运营与财务风控筛选增强规划（2026-11-13）

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| FLT-T1 | 排课与找老师智能筛选 PRD 落地（1v1/1vN 代课空闲筛师、固定位 4 周全通反选、临时课时间窗反查、挪位防撞课） | 消除盲翻老师课表，实现“按条件直接出人” | 待定 | 已完成 PRD | 已于 2026-11-13 写入 [m3b_attendance_substitution.md](./prd/m3b_attendance_substitution.md)、[m3d_course_scheduling.md](./prd/m3d_course_scheduling.md) 与 [m3a_calendar_grid.md](./prd/m3a_calendar_grid.md)，待前后端排期实现 |
| FLT-T2 | 日维度应急调度异常聚焦、同屏找代课与快搜代请假（`M3A-T1` 增强） | 班长/管理员 1 秒定位今日异常与目标师生，同屏对照空闲老师指派当天代课 | 待定 | ✅ 已完成 | 2026-12-16 盘点确认：已随「今日大盘」`/dispatch/today`（`TodayDispatchView.vue`）完整落地 |
| FLT-T3 | 学员续费、沉睡资产、试课临期与在学课件智能筛选（`M1A`/`M2A`/`M1E`） | 提升续费转化与课时消化率，支持小班凑伴招生 | 待定 | 未开始 | 包含：① 固定位最后一周待续费 / 48h 临期未付筛选；② 有待排 TS（$\ge 2$ 节）但 7–14 天未约课的沉睡学员筛选；③ 试课未认领及距 30 天归档 $\le 5$ 天筛选；④ 按在学课件/级别筛学员 |
| FLT-T4 | 小班课即将结轮与待排池归零筛选（`M1C`） | 防止小班断档停课 | 待定 | 未开始 | 自动筛出处于当前 4 周轮次最后 1 周或待排期 TS 已归零的小班，提示主理人及时录新一轮购课单 |
| FLT-T5 | 财务对账出勤异常与转账逾期预警筛选（`M5A`/`M5B`） | 配合前端宽进宽出，后端算账 1 秒定位高风险流水 | 待定 | 未开始 | 包含：① `M5B` 按“含 `<3h` 临期变更 / 学员或外教旷课 / 异常回退补生”筛选课酬单流水；② `M5A` 筛选周二前未传凭证或已触发平台垫付发薪的班长欠款单 |

---

## 运营报表与数据分析 (Operational Reports)

来源：待立项规划（日报 / 周报 / 轮报）

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| RPT-T1 | 教务与经营数据报表体系（日报 / 周报 / 4周轮报）PRD 规划与指标口径对齐 | 管理员与班长经营看盘、产能调度与财务核对 | 待定 | 已完成 PRD | 2026-11-15 初步梳理指标域：① **课次**：固定位 / 临时 / 小班 / 试听课次、异常与代课率、`<3h` 临期改课占比；② **学生**：新学生（初次上课）、活跃学生（本周期有课）、试听转化率、固定位续费率、沉睡资产预警；③ **老师产能与考勤**：活跃老师、开放总格子数/已结课次/产能利用率、分时段空闲余量、**老师考勤数据（正常出勤率、请假次数与课时、`<24h` 临期请假、老师旷课次数、被代课与代上课次数）**；④ **小班与收支**：小班满班率、购课/退费/未耗尽资产池、课消 vs 课酬毛利、班长运营对比。**2026-12-18 已落地 [operations_reports.md](./prd/operations_reports.md)**：三周期（日报只出发生额与计数）、四指标域（含仅唯一「永久主管理员」可见的参考毛利）、管理员 / 班长（仅所辖）/ 老师（仅本人）、只读页面 + 穿透链接；不导出、不推送、不作为结算或对账依据；指标口径以该 PRD §4.5 为唯一归口 |
| RPT-T2 | 报表历史回溯上限 12 个月是否确认 | 报表可选周期范围 | 待定 | 已完成 | 2026-12-18 报表 PRD §12 `RPT-Q1`：经办记录、审计日志与出勤异常 1–2 年后转冷存，查询上限需与留存策略对齐。**2026-12-19 已确认**：上限 12 个月，历史一次性回填按月分片执行（见 `docs/tdd/operations_reports.md`） |
| RPT-T3 | 产能利用率「自报表启用日起累计」是否接受，或首版只出「当前与未来 7 天空闲余量」 | 老师域指标完整性 | 待定 | 已完成 | 2026-12-18 报表 PRD §12 `RPT-Q2`：时段覆盖记录 90 天后物理清理、老师常规模板无历史版本，历史开放格子不可回溯。**2026-12-19 已接受**：自启用日起累计，启用日之前显示「—」 |
| RPT-T4 | 课酬单 §4.1 / §4.3 正文与 `AC-5B-07a` / `AC-5B-07b` 不一致（近 30 天滚动统计与 `>12.5%` / `>=4节` 标红）是否修正 | 报表引用口径与课酬单自身一致性 | 待定 | ✅ 已完成 | 2026-12-21 已按 `AC-5B-07a` / `AC-5B-07b`（2026-12-13 范围裁剪）修正 [m5b_weekly_settlement.md](./prd/m5b_weekly_settlement.md)（§4.1、§4.3、§4.6.2、§9 看板列与详情页说明）、本表 `M1B-T3` 备注及 [operations_reports.md](./prd/operations_reports.md) `RPT-Q3` |
| RPT-T5 | 报表入口在 Tab 3 / Tab 4 的具体落位 | 交互落位 | 待定 | ✅ 已完成 | 2026-12-21 已拍板并回写 [operations_reports.md](./prd/operations_reports.md) §4.1 / `RPT-Q5` 与 [TDD](./tdd/operations_reports.md)：管理员 / 班长放在 Tab 3【教务中心】金刚位上方轻量化常驻入口条（标题「教务中心」+ 右侧「运营报表 >」）；老师放在 Tab 4【我的】（`ProfileView`），不占用「我的学员」顶栏 |

---

## 私有文件读取鉴权 (Private File Access Guard)

来源：[infra_shared_foundations.md](./tdd/infra_shared_foundations.md) §「私有资源读取鉴权」、[m1b_teacher_and_monitor.md](./tdd/m1b_teacher_and_monitor.md) V1.3 私有二维码预览

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| SEC-T1 | 实现真实 `FileAccessGuardPort`：按 `resourceType + resourceId + key` 校验登录账号对私有对象的归属/角色权限 | 私有二维码、凭证等对象读取的越权防线；生产环境从「登录即可读」升级为按归属放行 | 待定 | ✅ 已完成 | 2026-12-21 收口完成：默认 `fallbackGuard` 已切为 `denyAllPrivateFileGuard`（未登记类型 Fail-Closed 返回 `403 FORBIDDEN_FILE_ACCESS`），并移除 `app.ts` 宽松 `authenticatedUserFileGuard` 导出；按业务确认将 `student_classin_qr`、`course_order`、`credit_deduction` 放宽至所有在职班长（`status !== 'RESIGNED'`）可读，其余 4 类维持原精细规则 |

---

## 代码与文档死链 / 冗余清理 (Dead Code & Dead Links Cleanup)

来源：2027-01-02 全仓静态只读扫描（`dream-frontend` 195 文件 / 79 路由、`dream-core` 175 文件、`dream-backend` 60 文件、`dream-worker` 21 文件、88 份 Markdown）

| ID | 待办事项 | 影响 | 负责人 | 状态 | 备注 |
|---|---|---|---|---|---|
| CLEAN-T1 | 清理完全零引用的 `.vue` 孤儿文件：`dream-frontend/src/layouts/RoleWorkspaceLayout.vue`（`src` 与 `tests` 均 0 引用） | 减少无效布局文件干扰 | 待定 | ✅ 已完成 | 2027-01-02 已删除 `dream-frontend/src/layouts/RoleWorkspaceLayout.vue`（全仓 0 引用；仅 `ENGINEERING_PLAYBOOK.md` 命名举例保留） |
| CLEAN-T2 | 评估并清理仅被单测引用的 2 个前端文件：`StudentCreateModal.vue` 与 [utils/l3Sync/index.ts](../dream-frontend/src/utils/l3Sync/index.ts) | 清理废弃弹窗组件与未接线引擎，降低维护与测试负担 | 待定 | ✅ 已完成 | 2027-01-02 已处理：① 删除废弃组件 `dream-frontend/src/components/StudentCreateModal.vue` 并移除 `tests/profileAvatarCopy.test.ts` 中对应断言（其余头像文案断言保留）；② 确认 `utils/l3Sync/index.ts`（`l3SyncEngine`）为 `infra_shared_foundations.md` Phase 4 已验收离线同步底座，**按方案 A 保留**（待后续接线），配套单测 `tests/l3SyncAndCache.test.ts` 保留 |
| CLEAN-T3 | 规范 `dream-core/tests/unit/parentOpenClassService.test.ts` 位置 | 消除 `src/` 目录下混放测试文件（与 `dream-core/tests/unit/` 目录规范不一致） | 待定 | ✅ 已完成 | 2027-01-02 已将 `dream-core/src/__tests__/parentOpenClassService.test.ts` 迁移至 `dream-core/tests/unit/parentOpenClassService.test.ts`，修正相对路径并移除空目录 `src/__tests__/`，同时将 `dream-core/jest.config.js` `roots` 收紧为 `['<rootDir>/tests']` |
| CLEAN-T4 | 修复 `docs/` 中 5 处 Markdown 相对死链 | 文档跳转可达性 | 待定 | ✅ 已完成 | 2027-01-02 已修复全部 5 处死链：`docs/PRD_SLIMMING_PLAN.md` L79/L85 改为纯文本已删除归档标注；`docs/prd/m0_pwa_install_and_update.md` L11/L189 与 `docs/tdd/m0_pwa_install_and_update.md` L12 修正为 `../../DESIGN.md` |
| CLEAN-T5 | 核查 2 条静态无直链命中路由（`/teacher/classes`、`/teacher/coursewares`）及 UI-T2 收尾后复扫 | 确认是否存在孤儿路由或重构残留未引用状态/组件 | 待定 | ✅ 已完成 | 2027-01-02 核查确认：两条路由均为有效路由并保留（`/teacher/classes` 被 `ClassDissolveWorkflow.ts` 解散通知 `actionTargetRoute` 硬编码指向；`/teacher/coursewares` 为老师只读课件库且有单测与 E2E 覆盖）；UI-T2 后全仓 `.vue` 孤儿复扫 0 新增 |

---

## 其他模块

暂无。新增事项时按上方格式追加，并注明来源 PRD。
