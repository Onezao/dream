# TDD — 永久主管理员列表明文邮箱查看（班长管理与全校老师）

| 元数据项 | 内容 |
| --- | --- |
| **模块代号** | `M1B-AdminEmailReveal`（增量技术设计） |
| **对应 PRD** | [m1b_permanent_admin_plaintext_email.md](../prd/m1b_permanent_admin_plaintext_email.md)（已封板） |
| **文档状态** | 可实施 (Ready for Implementation) |
| **创建与更新日期** | 2026-12-31 |
| **涉及工作区** | `@topeetop/dream-core` · `@topeetop/dream-backend` · `@topeetop/dream-frontend` |
| **关联规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](../CODING_STANDARDS.md) ｜ [m1b_teacher_and_monitor.md](./m1b_teacher_and_monitor.md) ｜ [m0a_auth_and_roles.md](./m0a_auth_and_roles.md) |

---

## 1. 背景与上下文 (Context)

【班长管理】(`GET /api/dream/v1/admin/monitors`) 与【全校老师】(`GET /api/dream/v1/admin/teachers`) 两个管理员列表接口当前已由服务端统一投影 `emailMasked`（`maskEmailAddress` 规则：本地部分前 1～2 位 + `***@domain`），响应中不包含任何明文邮箱字段。班长端老师列表 (`GET /api/dream/v1/monitor/teachers`) 复用同一脱敏投影。

本次按已封板 PRD `M1B-AdminEmailReveal`，仅向**当前在任的唯一永久主管理员**（`dream.admin_accounts.is_permanent_primary = TRUE AND status = 'ACTIVE'`）在上述两个管理员列表接口中追加返回明文邮箱字段 `emailPlaintext`，由前端提供逐行小眼睛展开/收起与明文态一键复制；其余角色（普通管理员、班长、老师、家长）保持现有脱敏响应与展示，不新增数据库表/字段/迁移。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

1. **权限与隐私双要求**：明文邮箱属个人敏感信息，既不能默认平铺展示，也不能靠前端调用一个新的“查明文”接口逐行拉取——按 TDD_STANDARDS §3.5，敏感信息必须在服务端 DTO/Serializer 层决定是否下发；本次采用“同接口按权限投影字段”，避免额外端点与二次请求。
2. **角色实时性**：前端 `authStore.isPermanentPrimary` 来自 `/me/context`（缓存数据），不能作为唯一授权依据。若永久主管理员在列表打开期间被降级/撤销，服务端必须在每次列表请求时直查 DB 重新判定，做到 fail-closed。
3. **多工作台隔离**：同一自然人账号可能兼任管理員与班长/老师。班长工作台走 `/monitor/teachers`，该接口物理上不产出 `emailPlaintext`；管理员工作台的 `/admin/teachers`、`/admin/monitors` 才按永久主管理员身份产出该字段。

---

## 3. 范围界定 (Scope)

### ✅ 本期范围内 (In Scope)

- **`@topeetop/dream-core`**：
  - `StaffTeacherListItemDto`、`MonitorListItemDto` 增加 `emailPlaintext: string | null`；
  - `TeacherService.listAdminTeachers(options?)`、`MonitorService.listMonitors(options?)` 支持 `includePlaintextEmail?: boolean`（默认 `false`），同一次 `accountLookupPort.findByIds` 批量查询同时产出 `emailMasked` 与 `emailPlaintext`；
  - `MonitorTeacherListItemDto` 与 `listMonitorTeachers` 保持仅 `emailMasked`，不产出 `emailPlaintext`。
- **`@topeetop/dream-backend`**：
  - `StaffController.listAdminTeachers` / `listMonitors` 通过 `getIdentityContextService().verifyPermanentMasterAdminFromDb(user.id)` 实时判定，决定 `includePlaintextEmail`；判定失败（403 或任何异常）一律按 `false` 降级并继续返回脱敏列表；
  - 控制器层对非授权请求做防御性置空（即使 Service 误返回 `emailPlaintext` 也强制为 `null`）；`GET /monitor/teachers` 始终剥离 `emailPlaintext`。
- **`@topeetop/dream-frontend`**：
  - `TeacherProfileDto`、`MonitorProfileDto` 增加可选 `emailPlaintext?: string | null`；
  - 新增通用展示组件 `src/components/ui/DreamRevealableEmail.vue`：默认脱敏 + 小眼睛，点击原地明文 + 复制 + 收起，无邮箱/查询失败显示 `—` 且无图标；
  - 改造 `TeacherDirectoryView.vue`（仅管理员工作台 `/admin/teachers` 的 staff 卡片）与 `MonitorManagementView.vue`（仅管理员路线、非班长本人视角，即 `!isMonitorSelf`），搜索在永久主管理员身份下可命中明文邮箱（不区分大小写），其余角色保持原脱敏搜索；
  - 中英文 i18n 新增展开/收起/复制/复制成功/复制失败文案。

### ❌ 本期范围外 (Out of Scope)

- 不新增数据库表、字段、迁移脚本，不修改邮箱绑定/换绑/脱敏格式；
- 不新增接口或“查看明文”审计日志/通知（PRD AC-1B-EM-10）；
- 不改造老师详情页、班长详情页、委任/编辑/调价/离职弹窗、管理员名单页等其他页面；
- 不提供批量展开、批量复制或导出；
- 不修改 `lookupTeacherAccount` / `lookupMonitorAccount` 返回结构。

---

## 4. 技术方案 (Technical Solution)

### 4.1 总体数据流

```mermaid
sequenceDiagram
    participant FE as 前端列表页
    participant BE as StaffController
    participant ID as IdentityContextService
    participant SVC as Teacher/MonitorService
    participant AUTH as AuthAccountPort

    FE->>BE: GET /admin/teachers 或 /admin/monitors (JWT)
    BE->>ID: verifyPermanentMasterAdminFromDb(request.user.id)
    ID-->>BE: isPermanentPrimary && ACTIVE ? 通过 : 403
    Note over BE: 403/异常 → includePlaintextEmail=false（fail-closed，200 返回脱敏列表）
    BE->>SVC: listAdminTeachers({ includePlaintextEmail }) / listMonitors({ includePlaintextEmail })
    SVC->>AUTH: findByIds(accountIds)（单次批量）
    SVC-->>BE: emailMasked + (授权时) emailPlaintext 或 null
    BE-->>FE: DTO 数组（非永久管理员 emailPlaintext 恒为 null）
    Note over FE: 仅 authStore.isPermanentPrimary 且管理员工作台时，组件才收到 plaintext 并展示小眼睛
```

### 4.2 `@topeetop/dream-core`

#### 4.2.1 DTO 契约（`modules/teacher/teacher.types.ts`）

```ts
export interface StaffTeacherListItemDto extends TeacherProfileWithDetailsRecord {
  emailMasked: string | null;
  /** 仅当调用方以 includePlaintextEmail=true 请求时填充；默认恒为 null */
  emailPlaintext: string | null;
  photoUrl?: string | null;
  pendingPriceSchedule?: PendingTeacherPriceScheduleSummary | null;
}

export interface MonitorListItemDto extends MonitorProfileRecord {
  emailMasked: string | null;
  /** 仅当调用方以 includePlaintextEmail=true 请求时填充；默认恒为 null */
  emailPlaintext: string | null;
}

// MonitorTeacherListItemDto 保持不变（无 emailPlaintext 字段）
```

#### 4.2.2 邮箱投影助手（`TeacherService`）

- 新增私有方法 `attachEmailProjection(records, includePlaintext: boolean)`：
  - 维持现有 `accountLookupPort.findByIds(accountIds)` 单次批量查询与异常降级逻辑（缺 port / 异常 → 所有邮箱字段 `null`）；
  - `emailMasked = account ? maskEmailAddress(account.email) : null`；
  - `emailPlaintext = includePlaintext && account && account.email.trim() ? account.email : null`。
- `listAdminTeachers(options: { client?: PoolClient; includePlaintextEmail?: boolean } = {})`：
  - `findAllWithDetails(options.client)`，以 `includePlaintextEmail === true` 调用 `attachEmailProjection`；
  - 其余 `photoUrl` / `pendingPriceSchedule` 逻辑不变。
- `listMonitorTeachers(monitorProfileId, client?)`：
  - 继续使用 `attachEmailProjection(records, false)` 并显式解构丢弃 `emailPlaintext`，保证 `MonitorTeacherListItemDto` 响应中不存在该键。

#### 4.2.3 班长列表投影（`MonitorService`）

- `listMonitors(options: { includePlaintextEmail?: boolean } = {})`：
  - 沿用单次批量查询；默认 `includePlaintextEmail = false`，`emailPlaintext` 恒 `null`；
  - 传入 `true` 时 `emailPlaintext = account?.email?.trim() ? account.email : null`。

> 说明：不引入任何服务端/端侧缓存（列表模式 A：端侧全量 + 客户端搜索）；明文邮箱不写入日志、不进入 audit_logs。

### 4.3 `@topeetop/dream-backend`

#### 4.3.1 控制器权限判定（`StaffController.ts`）

新增私有方法：

```ts
private async resolveIncludePlaintextEmail(accountId: string): Promise<boolean> {
  try {
    await getIdentityContextService().verifyPermanentMasterAdminFromDb(accountId);
    return true;
  } catch {
    return false; // fail-closed：普通管理员 403 或身份服务异常均只返回脱敏列表
  }
}
```

- `listAdminTeachers(request, reply)`：
  - `const user = this.getAuthenticatedUser(request);`
  - `const includePlaintextEmail = await this.resolveIncludePlaintextEmail(user.id);`
  - `const list = await this.teacherService.listAdminTeachers({ includePlaintextEmail });`
  - 若 `includePlaintextEmail === false`，对每一项执行 `{ ...item, emailPlaintext: null }`（防御性剥离）；最后照常 `hydrateTeacherMediaUrls`。
- `listMonitors(request, reply)`：
  - 同上：判定 → `monitorService.listMonitors({ includePlaintextEmail })` → 未授权时强制 `emailPlaintext: null`。
- `listMonitorTeachers`（现有控制器方法/路由）：
  - 响应映射时显式移除/丢弃 `emailPlaintext`（即使 Service stub 误返回也绝不外泄）。
- 路由 `staff.routes.ts` 的 `preHandler` 不变（仍为 `requireRole('admin')`），因为普通管理员仍需正常访问脱敏列表；权限细分由控制器实时判定完成。

#### 4.3.2 接口契约变更

| 端点 | 角色 | 响应字段变化 |
| --- | --- | --- |
| `GET /api/dream/v1/admin/teachers` | `requireRole('admin')` | 永久主管理员（DB 实时判定）：每项含 `emailPlaintext: string \| null`；普通管理员：`emailPlaintext` 恒为 `null`；永不出现 `email` 字段 |
| `GET /api/dream/v1/admin/monitors` | `requireRole('admin')` | 同上 |
| `GET /api/dream/v1/monitor/teachers` | 班长 | 保持 `emailMasked` 投影，无 `emailPlaintext` 键 |

无请求参数/请求体变更，无 DB 迁移。

### 4.4 `@topeetop/dream-frontend`

#### 4.4.1 类型与 API（`src/api/staff.ts`）

- `TeacherProfileDto`、`MonitorProfileDto` 增加 `emailPlaintext?: string | null;`。
- `listAdminTeachers()`、`listAdminMonitors()` 请求路径与参数不变。

#### 4.4.2 通用组件 `src/components/ui/DreamRevealableEmail.vue`

- 文件顶部版权头；`<script setup lang="ts">`；100% Tailwind Class，无 `<style>`、无 `fixed inset-0`。
- Props：
  - `masked?: string | null`（服务端脱敏文本）
  - `plaintext?: string | null`（服务端明文；仅授权时非空）
- 状态：`const revealed = ref(false)`，默认 `false`；`watch(() => [props.plaintext, props.masked], () => { revealed.value = false; })` 保证账号切换/数据刷新后自动恢复脱敏；组件挂载于列表行内，离开页面/刷新即销毁重建，天然满足 AC-1B-EM-06。
- 渲染逻辑：
  - `plaintext` 为空且 `masked` 为空 → 渲染 `<span>—</span>`，不渲染任何按钮；
  - `plaintext` 非空：
    - 未展开：`{{ masked || '—' }}` + 小眼睛按钮（`t-icon name="browse"`，`aria-label` / `title` 取 `t('staff.revealEmail')`）；
    - 已展开：`{{ plaintext }}` + 复制按钮（`t-icon name="copy"`，`t('staff.copyEmail')`）+ 收起按钮（`t-icon name="browse-off"`，`t('staff.hideEmail')`）；
  - `plaintext` 为空但 `masked` 非空（普通管理员或非授权场景）：仅渲染 `{{ masked }}`，不渲染小眼睛/复制按钮。
- 复制：调用 `copyTextToClipboard(props.plaintext)`（`src/utils/studentContact.ts`），成功 `Toast({ message: t('staff.emailCopied'), theme: 'success' })`，失败 `Toast({ message: t('staff.emailCopyFailed'), theme: 'error' })`（`tdesign-mobile-vue`），复制失败不改变 `revealed`。
- 无二次确认弹窗，不发任何 API 请求。

#### 4.4.3 视图接入

- **`TeacherDirectoryView.vue`（全校老师，管理员工作台）**：
  - 仅 staff 卡片替换邮箱段落为：

    ```vue
    <DreamRevealableEmail
      :masked="teacher.emailMasked"
      :plaintext="viewMode === 'admin' && authStore.isPermanentPrimary ? teacher.emailPlaintext : null"
    />
    ```

  - 公开家长卡片（`publicTeachers`）不得出现 `emailMasked` / `emailPlaintext` / 组件；
  - 搜索 `filteredStaffTeachers`：
    ```ts
    const emailSource =
      viewMode.value === 'admin' && authStore.isPermanentPrimary
        ? teacher.emailPlaintext || teacher.emailMasked || ''
        : teacher.emailMasked || '';
    const email = emailSource.toLowerCase();
    ```
    移除原 `extra.accountEmail` 兜底类型断言（不引入隐私字段扩散）。
- **`MonitorManagementView.vue`（班长管理，管理员路线）**：
  - 邮箱段落替换为组件，`plaintext` 传入条件为 `authStore.isPermanentPrimary && !isMonitorSelf ? monitor.emailPlaintext : null`；
  - `filteredMonitors` 搜索邮箱源同上：授权时 `monitor.emailPlaintext || monitor.emailMasked || ''`，否则 `monitor.emailMasked || ''`。
- 两页中 `lookup*Account` 弹窗等其余位置保持现有 `emailMasked` 展示不变。

#### 4.4.4 i18n（`src/i18n/index.ts`）

`staff` 命名空间新增（zh-CN / en-US 同步）：

| Key | zh-CN | en-US |
| --- | --- | --- |
| `staff.revealEmail` | 显示完整邮箱 | Show full email |
| `staff.hideEmail` | 隐藏完整邮箱 | Hide full email |
| `staff.copyEmail` | 复制邮箱 | Copy email |
| `staff.emailCopied` | 已复制 | Copied |
| `staff.emailCopyFailed` | 复制失败，请手动复制 | Copy failed, please copy manually |

### 4.5 列表搜索选型说明（TDD_STANDARDS §2.1）

【班长管理】【全校老师】属于模式 A（端侧全量 + 客户端搜索），本次仅扩展搜索字段来源为 `emailPlaintext || emailMasked`（仅授权角色且服务端已下发时），不引入服务端搜索、不新增分页。

---

## 5. 风险与权衡 (Risks & Trade-offs)

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| 前端缓存 `isPermanentPrimary` 过期 | 已被降级的管理员短时仍看到小眼睛入口 | 后端每次列表请求直查 DB；未授权时 `emailPlaintext=null`，组件因无明文而不渲染小眼睛；搜索回退脱敏文本 |
| 身份服务异常导致永久主管理员也看不到明文 | 可用性下降但无泄露 | fail-closed 返回脱敏列表（200），前端无小眼睛；不阻断列表 |
| 控制器或未来 Service 误对普通管理员返回明文 | 隐私泄露 | 双保险：Service 默认 `includePlaintextEmail=false`；控制器在未授权时强制 `emailPlaintext=null`；`/monitor/teachers` 显式剥离键 |
| 明文进入日志/遥测 | 隐私泄露 | 仅在响应 DTO 填充；禁止新增 `console.log`/telemetry 记录邮箱明文 |
| 行组件复用导致展开态串行 | 显示错误 | 组件 `watch` `plaintext/masked` 变化重置 `revealed=false`；列表行沿用既有 `:key` 主键 |
| 现有 UI 源码契约测试断言旧 `teacher.emailMasked`/`monitor.emailMasked` 模板 | 测试失败 | 同步更新 `dream-frontend/tests/m1bStaffUi.test.ts` 断言为新组件接入契约，并新增权限门控/无 `accountId` 断言 |

---

## 6. 实施计划 (Implementation Plan)

| 任务 | 工作区 | 内容 | 验证 |
| --- | --- | --- | --- |
| T1 | `@topeetop/dream-core` | DTO 增加 `emailPlaintext`；`TeacherService`/`MonitorService` 支持 `includePlaintextEmail`；`listMonitorTeachers` 不产出该字段；补单测 | `npm test --workspace=@topeetop/dream-core`、`npm run build --workspace=@topeetop/dream-core` |
| T2 | `@topeetop/dream-backend` | 控制器 DB 实时判定 + fail-closed + 防御性置空/剥离；补 `m1bStaff.test.ts` 用例 | `npm test --workspace=@topeetop/dream-backend`、`npm run build --workspace=@topeetop/dream-backend` |
| T3 | `@topeetop/dream-frontend` | DTO 字段、`DreamRevealableEmail.vue`、两视图接入与搜索、i18n、更新/新增前端测试 | `npm test --workspace=@topeetop/dream-frontend`、`npm run build --workspace=@topeetop/dream-frontend`、`npm run audit:ui --workspace=@topeetop/dream-frontend` |
| T4 | 收口 | 独立 Reviewer 复核；`npm run audit:conventions`；`npm run core:check`（必要时 `core:sync` 递增 `dream-core` 版本）；`npm run docs:check` | 全部门禁通过；未经用户确认不执行 git add/commit/push |

---

## 7. 安全设计强制检查清单 (Security Checklist)

| # | TDD_STANDARDS §3 条款 | 本次落点 |
| --- | --- | --- |
| 1 | IDOR 归属隔离 | 明文授权仅取 JWT 验签后的 `request.user.id`；不接受前端传入 `accountId`/`roles`；列表范围沿用现有管理员全量查询 |
| 2 | 高危操作二次验活 | 本需求为只读展示，无写操作；额外叠加 DB 实时永久主管理员校验（`verifyPermanentMasterAdminFromDb` 绕过角色缓存） |
| 3 | 并发与防重放 | 无写操作，不涉及事务/幂等；无新增状态变更 |
| 4 | 测试后门严控 | 不新增任何测试 Header；既有 `LEGACY_TEST_MOCK_TOKENS` 仅测试环境生效 |
| 5 | 敏感信息 API 双端脱敏 | **受控例外（符合“权限闭环最小必要”）**：默认及非永久主管理员响应 `emailPlaintext` 恒 `null`；仅永久主管理员本人请求时同接口下发明文；前端默认脱敏，点击后展示，无额外明文接口 |
| 6 | 敏感文件鉴权 | 不涉及文件/存储 |
| 7 | 账号反查接口管理员独占 | 不新增反查接口；既有 lookup 路由保持 `requireRole('admin')` + `verifyActiveAccount` 不变 |
| 8 | DB 迁移门禁 | 无 DB 变更，无需迁移脚本 |
| 9 | 前端弹窗报错隔离与选人契约 | 本需求无表单/弹窗；不引入 12 位内部 ID 输入 |

---

## 8. 测试计划 (Testing)

1. **Core 单测**（`dream-core/tests/unit/M1bStaffServices.test.ts`）：
   - `listAdminTeachers()` 默认 `emailPlaintext === null`，`emailMasked` 不变；
   - `listAdminTeachers({ includePlaintextEmail: true })` 返回明文（保真原始大小写），无账号/port 缺失/批量异常时均为 `null`；
   - `listMonitors()` 默认 `emailPlaintext === null`；`{ includePlaintextEmail: true }` 返回明文；
   - `listMonitorTeachers` 返回项不含 `emailPlaintext` 键。
2. **Backend 路由测试**（`dream-backend/tests/m1bStaff.test.ts`）：
   - 永久主管理员（`accAdmin0001`）请求 `/admin/teachers`、`/admin/monitors` → 传递 `{ includePlaintextEmail: true }`，响应含明文；
   - 普通管理员（`accNormalAdm`）请求两接口 → 传递 `{ includePlaintextEmail: false }`，即使 Service mock 误返回明文也被剥离为 `null`；
   - `verifyPermanentMasterAdminFromDb` 抛非 403 异常 → fail-closed 200 + `emailPlaintext: null`；
   - 班长请求 `/monitor/teachers` → 无 `emailPlaintext` 键（即便 mock 返回也剥离）；
   - 既有「无 `email` 字段」断言保留。
3. **Frontend 测试**（`dream-frontend/tests/m1bStaffUi.test.ts` 及新增用例）：
   - `TeacherProfileDto` / `MonitorProfileDto` 声明 `emailPlaintext?: string | null;`；
   - 两视图 staff 卡片使用 `DreamRevealableEmail`，plaintext 受 `authStore.isPermanentPrimary` 及管理员工作台门控；公开家长卡片不含 `emailMasked`/`emailPlaintext`/组件；
   - `DreamRevealableEmail.vue` 含默认脱敏、点击切换、复制调用 `copyTextToClipboard`、空态 `—` 且无按钮、无 `fixed inset-0`、无 `<style>`、版权头；
   - 搜索在授权时读取 `emailPlaintext || emailMasked`，否则仅 `emailMasked`；
   - 新增 5 个 i18n key 在 zh-CN 与 en-US 均存在；
   - 两视图仍不含手动 `accountId` 输入。
4. **门禁命令**：
   - `npm test --workspace=@topeetop/dream-core`、`npm run build --workspace=@topeetop/dream-core`
   - `npm test --workspace=@topeetop/dream-backend`、`npm run build --workspace=@topeetop/dream-backend`
   - `npm test --workspace=@topeetop/dream-frontend`、`npm run build --workspace=@topeetop/dream-frontend`、`npm run audit:ui --workspace=@topeetop/dream-frontend`
   - `npm run audit:conventions`、`npm run core:check`、`npm run docs:check`

---

## 9. 监控与告警 (Monitoring)

- 不新增监控指标、审计日志或通知（PRD AC-1B-EM-10）；
- 身份判定失败静默降级为脱敏列表，不额外告警；现有 Fastify 请求日志不得打印响应体邮箱明文；
- 如后续需要排查“永久主管理员看不到小眼睛”，可按 `accountId` 核对 `dream.admin_accounts`（`is_permanent_primary` 与 `status`）及 `tauth.users` 账号邮箱是否为空。

---

## 10. 回滚方案 (Rollback)

- 本需求无 DB 迁移、无数据写入，回滚为纯代码回退：
  - 前端回退两视图与组件接入（恢复仅展示 `emailMasked`）；
  - 后端/核心回退控制器判定与 `emailPlaintext` 字段投影。
- 前后端发布顺序兼容：后端先上线时旧前端忽略 `emailPlaintext` 字段；前端先上线而后端未上线时 `emailPlaintext` 为 `undefined`，组件自动降级为仅展示脱敏文本、无小眼睛，无报错。

---

## 11. 本地架构与规范自检表 (Architecture Self-Check)

| 检查项 | 结论 | 说明 |
| --- | --- | --- |
| SQL 仅在 `*Mapper.ts`；无新增 SQL/连接 | ✅ | 本次零 SQL 变更，复用既有 `accountLookupPort.findByIds` |
| 跨包引用使用 `@topeetop/*` | ✅ | 前端/后端/核心均走既有包导出 |
| 分层边界 C/S/M 与 DI | ✅ | 权限判定在控制器层（身份服务）、投影在 Service 层、DTO 在 types |
| `dream-core` 零中文、英文 `ApiError` | ✅ | 无新增中文/错误码 |
| 敏感信息双端脱敏 | ✅ | 服务端按权限投影，默认 `emailPlaintext: null`；前端默认脱敏 |
| 前端 100% Tailwind、无手写 CSS、无 `fixed inset-0` | ✅ | 新组件纯 Tailwind 工具类 |
| i18n 中英文双语齐全 | ✅ | 5 个新 key 双语同步 |
| 版权头 | ✅ | 新组件与修改文件保留 `(c) 2024-2026 Topee ...` 头 |
| 源码改动走 `subagent-driven-development` + 独立 Reviewer | ⏳ | 实施后由独立 Reviewer 复核并记录结论 |
| 构建/测试命令顺序 `npm run build --workspace=...` | ✅ | 见 §8 命令 |
| `core:check` / `core:sync` | ⏳ | 因修改 `dream-core/src/**/*.ts`，提交/发布前需递增 `dream-core` 版本并同步下游 |
| 未经用户确认不执行 git add/commit/push/tag | ✅ | 实施收尾仅汇报，等待用户确认 |
