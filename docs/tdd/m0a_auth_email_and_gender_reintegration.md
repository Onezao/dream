/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD - Auth Core 解耦 CMS、定制认证邮件与性别契约修复

| 字段 | 内容 |
| :--- | :--- |
| 文档路径 | `docs/tdd/m0a_auth_email_and_gender_reintegration.md` |
| 技术负责人 | Dream 后端 & 前端 |
| 关联规范 | `packages/docs/auth_integration_guide.md` (§1.4 / §3.2)、`docs/TDD_STANDARDS.md` |
| 项目规模 | 小型（< 1 周） |
| 项目类型 | 认证集成 / 重构 / 缺陷修复 |
| 状态 | Approved |
| 创建日期 | 2026-12-27 |
| 最后更新 | 2026-12-27 |

---

## 1. 背景 (Context)

Dream 平台通过 `@topeetop/auth-core` 提供自然人注册、登录、找回密码、验证码校验及 JWKS 验签能力，并通过 `@topeetop/delivery-client` 将认证邮件交由独立 `delivery-server` 异步投递。

当前 `dream` 仓库仍停留在 `@topeetop/auth-core@0.9.116`，该版本存在历史传递依赖 `@topeetop/cms-core`，且宿主层仍沿用旧版 `notification` 适配与声明文件。同时，上游 `@topeetop/auth-core@0.9.117` 已完成与 `cms-core` 的彻底解耦，并发布了标准化的 `emailTemplateRenderer` 回调契约（详见 `packages/docs/auth_integration_guide.md` §1.4）。

此外，个人中心（`ProfileView`）在编辑账号性别并选择“保密”时存在线上故障，经排查为前端枚举值与 `auth-core` 接口契约不一致所致。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 待解决的问题

1. **冗余的 CMS 依赖与邮件模板耦合**
   - **现状**：`dream` 依赖树中残留传递依赖 `@topeetop/cms-core@0.9.112`，认证发信依赖旧接口形态，无法灵活由业务侧定义品牌化邮件内容。
   - **影响**：包体积与依赖风险增大；升级与维护受 CMS 模板变更牵制。

2. **验证码邮件可读性与触达效率不足**
   - **现状**：邮件标题不含验证码，用户在手机通知栏/收件箱列表中无法直接预览验证码，必须点开邮件查找；正文验证码字号偏小。
   - **影响**：注册、登录、找回密码环节操作步骤冗余，移动端体验差。

3. **账号性别设为“保密”报错（缺陷）**
   - **现状**：前端个人中心账号编辑表单将“保密”选项的值设为 `undisclosed`（混用了本地学员档案的性别枚举），而 `auth-core` 的用户更新/注册契约仅允许 `male | female | unknown`。
   - **影响**：用户在个人中心选择“保密”并保存时触发 `400 VALIDATION_FAILED`，无法完成保存。

### 为什么现在做

- 上游 `@topeetop/auth-core@0.9.117`（Tag `v1.0.243`）已正式合入 `emailTemplateRenderer` 并移除 `cms-core` 依赖，已具备直接接入条件。
- 验证码邮件体验与性别保存 Bug 直接影响注册/个人资料主路径，适合在本次重新接入中一次性闭环。

---

## 3. 范围 (Scope)

### ✅ 本期范围 (In Scope)

1. **依赖升级与 CMS 解耦**
   - 将 `dream` 工作区内 `@topeetop/auth-core` 依赖统一升级至 `^0.9.117`，同步刷新锁文件并确认依赖树中不再存在 `@topeetop/cms-core`；
   - 按 `auth_integration_guide.md` §1.4 更新宿主类型声明与 `auth-core` 插件装配：移除 `contentService` 与废弃的 `notificationAdapter` 依赖，统一通过 `delivery`（`DeliveryClient`）和 `emailTemplateRenderer` 接入；
   - 按 `dream` 仓库规范联动执行 `core:check` / `core:sync`（若涉及 `dream-core/package.json`）。
2. **业务侧认证邮件渲染器**
   - 在业务侧实现 `EmailTemplateRenderer`，覆盖全部三类认证邮件：`verification_code`、`email_verification`、`password_recovery`（支持 `zh-CN` / `en-US` 双语）；
   - **验证码邮件格式规范**：
     - 邮件标题（`subject`）**直接包含验证码**；
     - 正文验证码采用**大号高对比度居中展示**（字号显著放大，字距加宽，便于移动端一眼识别）；
     - 同步提供清晰的 `text` 纯文本兜底正文。
   - **语言透传**：确认前端发送验证码/注册/激活请求时正确传递 `locale` 或 `Accept-Language`。
3. **账号性别 3 选项与“保密” Bug 修复**
   - 个人中心账号性别固定为 3 个选项：`male`（男）、`female`（女）、`unknown`（保密）；
   - 修复个人中心保存“保密”时错发 `undisclosed` 导致 `400 VALIDATION_FAILED` 的问题；
   - 若点击取消选中或历史数据异常，做安全归一化，确保发往 `auth-core` 的值永远属于 `male | female | unknown`。

### ❌ 非目标 (Out of Scope)

- **不修改本地学员档案（`StudentProfile`）的性别枚举**：学员档案表与相关模块继续使用 `male | female | undisclosed`，与 `auth-core` 账号性别严格隔离，避免引发无必要的 DB 迁移。
- **不重构 `PolicyController` 的协议展示链路**：协议文档的持久化来源迁移单独评估（见第 10 节待确认事项）。
- **不启用短信（SMS）发送**：Dream 当前仍仅启用邮箱验证码通道。

---

## 4. 技术方案 (Technical Solution)

### 4.1 架构与组件分工

```mermaid
flowchart LR
    FE["dream-frontend<br/>(登录 / 注册 / 个人中心)"] -->|HTTP + locale / Accept-Language| API["dream-backend<br/>(/api/auth/v1)"]
    API --> AC["@topeetop/auth-core@0.9.117<br/>(AuthService / VerificationCodeService)"]
    AC -->|EmailTemplateContext| R["业务侧 EmailTemplateRenderer<br/>(DreamVip 双语模板)"]
    R -->|RenderedEmail<br/>(标题含验证码 + 大字号正文)| AC
    AC -->|fire-and-forget| DC["@topeetop/delivery-client"]
    DC --> DS["delivery-server<br/>(邮件网关)"]
```

- **宿主装配层（`dream-backend`）**：负责初始化 `DeliveryClient`、`SystemConfigService`、`DreamValidationService`、`StorageService`、`JwtTokenProvider`、`CaptchaProvider`，并将 **`emailTemplateRenderer`** 与 **`delivery`** 同时注入 `VerificationCodeService` 和 `AuthService`。
- **邮件渲染层（业务侧独立纯函数模块）**：零 DB 依赖、零 CMS 依赖、无副作用；输入 `EmailTemplateContext`，输出 `{ subject, html, text }`，并在发生异常或超时时依赖 `auth-core` 的自动降级机制保障主流程可用。
- **前端账号层（`dream-frontend`）**：严格遵循 `auth-core` 契约，账号性别只使用 `male | female | unknown` 三个值；学员档案性别仍维持 `male | female | undisclosed`，二者在文案和类型上保持清晰边界。

### 4.2 认证邮件模板契约

#### 渲染入口与降级语义
- 回调签名遵循 `auth_integration_guide.md` §1.4 定义的 `EmailTemplateRenderer`；
- 超时由 `auth-core` 默认控制（`3000ms`）；
- 返回空值、超时或抛错时，`auth-core` 自动回退内置模板并记录脱敏警告日志 `auth.email_template.fallback`。

#### 三类邮件设计规范

| 邮件类型 (`kind`) | `zh-CN` 标题 (`subject`) 规范 | `en-US` 标题 (`subject`) 规范 | 正文要点 |
| :--- | :--- | :--- | :--- |
| **`verification_code`** | `[DreamVip] {code} 是您的验证码` | `[DreamVip] {code} is your verification code` | 居中圆角高亮卡片，验证码 **大字号（`36px` 粗体、`letter-spacing: 6px`、等宽数字）**，明确有效期分钟数与安全提醒 |
| **`email_verification`** | `[DreamVip] 验证您的邮箱` | `[DreamVip] Verify your email` | 引导文案 + 显眼操作按钮（不展示明文兜底链接） |
| **`password_recovery`** | `[DreamVip] 重置您的密码` | `[DreamVip] Reset your password` | 引导文案 + 显眼操作按钮 + 有效期分钟数提醒（不展示明文兜底链接） |

> **兼容与安全要求**：
> - 所有动态变量（`appName`、`code`、`verificationLink`、`recoveryLink`）必须先经 `@topeetop/auth-core` 导出的 `escapeHtml` 转义后再拼入 HTML；
> - `subject` 自动移除 `\r\n` 并控制在 `200` 字符以内（防止邮件头注入）；
> - 标题默认使用 `DreamVip`（或回退读取 `context.appName` 并统一转义）；
> - 渲染器内部**零日志打印敏感字段**（不打印 `code`、链接明文或完整邮箱）。

### 4.3 开发环境降级策略

当本地开发未配置 `DELIVERY_ENDPOINT` / `DELIVERY_PSK` 时，保持开发态不阻断（但禁止在生产环境降级为 mock）；生产环境缺失 `DELIVERY_ENDPOINT` / `DELIVERY_PSK` 时快速失败（Fail-Fast），与现有 `auth-core` 契约一致。

### 4.4 账号性别契约与缺陷修复

#### 枚举边界澄清

| 域 | 接口 | 合法枚举值 | 界面文案 |
| :--- | :--- | :--- | :--- |
| **账号本人（`auth-core`）** | `POST /api/auth/v1/signup`、`PUT /api/auth/v1/user` | `'male' \| 'female' \| 'unknown'` | 男 / 女 / 保密 |
| **学员档案（`dream-core`）** | 学员创建/编辑接口 | `'male' \| 'female' \| 'undisclosed'` | 男 / 女 / 保密 |

#### 修复策略
1. **统一账号表单选项值**：将个人中心账号编辑表单的“保密”选项值从 `'undisclosed'` 修正为 `'unknown'`，确保始终渲染 3 个清晰选项（男 / 女 / 保密）。
2. **禁止空值混淆**：若当前用户 `gender` 为空或非合法枚举（例如历史脏值），表单初始化回显为 `'unknown'`（保密）；点击已选中项不做清空成非法空串的处理，始终保持 3 选 1 的确定态。
3. **类型收紧**：将前端账号更新 API 的 `gender` 类型收紧为 `'male' | 'female' | 'unknown'`，在编译期阻断再次误传 `'undisclosed'`。

### 4.5 数据流时序（发送验证码邮件）

```mermaid
sequenceDiagram
    participant U as 用户 (浏览器)
    participant FE as dream-frontend
    participant BE as dream-backend
    participant AC as auth-core (0.9.117)
    participant R as EmailTemplateRenderer
    participant D as delivery-server

    U->>FE: 点击“获取验证码”
    FE->>BE: POST /api/auth/v1/send-code (locale + Accept-Language)
    BE->>AC: 调用 VerificationCodeController
    AC->>AC: 风控校验 + 生成 6 位验证码并落库
    AC->>R: render({ kind: 'verification_code', locale, appName, code, validitySeconds })
    R-->>AC: { subject: '[DreamVip] 123456 是您的验证码', html: '36px 大字号', text }
    AC->>D: delivery.send({ channel: 'email', payload }) (fire-and-forget)
    AC-->>FE: 200 { success: true }
```

---

## 5. 风险与缓解措施 (Risks)

| 风险 | 影响 | 概率 | 缓解措施 |
| :--- | :--- | :--- | :--- |
| `dream` 升级 `@topeetop/auth-core` 至 `0.9.117` 触发破坏性接口变更（如 `contentService` / `notification` 移除） | 高 | 中 | 升级后先执行全量 `tsc` / `build` 与单测，更新本地 `auth-core.d.ts` 类型声明以与上游导出严格对齐 |
| 邮件 HTML 动态字段拼接引入 XSS 或邮件头注入 | 高 | 低 | 强制所有动态值经 `escapeHtml` 转义；`subject` 剥离 `\r\n` 且限长 200 字符；补充单测覆盖恶意输入 |
| 邮件标题直接带验证码可能引发肩窥/通知栏锁屏曝光 | 低 | 中 | 属于业务明确要求的体验取舍；仅包含 6 位短效一次性验证码，不包含任何账号密码或重置链接 |
| 将账号性别修正为 `unknown` 时误改 `StudentProfile` 的 `undisclosed` 枚举 | 中 | 低 | 严格限定只修改 `ProfileView` 与账号 `auth.ts` 类型，不触碰学员档案模块与数据库表 |
| `delivery-server` 不可用导致发信失败 | 高 | 低 | 保持 `delivery.send` fire-and-forget 异步投递与告警机制，不阻塞主 HTTP 响应 |

---

## 6. 安全考量 (Security Considerations)

- **认证与鉴权**：继续沿用 `auth-core` + `JwtAuthHook`（JWKS 验签）模型，不改变权限隔离边界。
- **XSS 与邮件头注入防护**：所有动态插值使用 `escapeHtml` 转义；`subject` 去除回车换行并截断长度。
- **日志脱敏红线**：渲染器与调用链路严禁将验证码明文 `code`、验证链接、重置链接、完整邮箱地址写入日志。
- **最小依赖面**：彻底移除 `@topeetop/cms-core` 传递依赖，降低第三方供应链攻击面。
- **验证码风控不变**：维持既有 IP/收件人 24h 限频、发送间隔冷却与错误次数锁定策略。

---

## 7. 测试策略 (Testing Strategy)

1. **邮件渲染器单元测试**（后端）：
   - `verification_code`（`zh-CN` / `en-US`）：断言 `subject` 包含验证码、`html` 包含大字号样式（`36px`）、`text` 包含验证码与有效分钟数；
   - `email_verification` 与 `password_recovery`：断言双语标题、链接与有效期正确渲染；
   - 安全测试：传入含 `<script>`、引号、`&` 及 `\r\n` 的 `appName` / `code` / 链接，断言全部被安全转义或剥离；
   - 异常容错：模拟渲染器空返回或抛错时主流程可正常降级。
2. **性别契约与前端单元测试**：
   - 验证账号个人中心性别选项为恰好 3 项：`male`、`female`、`unknown`；
   - 验证选择“保密”提交时请求体为 `gender: 'unknown'`（而非 `'undisclosed'`）；
   - 验证回显 `gender` 为空或非法值时安全归一化为 `'unknown'`；
   - 验证学员档案（`StudentProfile`）仍正常使用 `undisclosed`，无回归。
3. **依赖与构建验证**：
   - 确认 `package-lock.json` 与 `node_modules` 中不再存在 `@topeetop/cms-core`；
   - 运行 `dream-backend`、`dream-core`、`dream-frontend` 相关单测、构建及 `npm run audit:ui --workspace=@topeetop/dream-frontend`；
   - 运行 `npm run core:check` 确保核心包版本联动合规。

---

## 8. 监控与回滚方案 (Monitoring & Rollback Plan)

### 监控与可观测性
- 关注结构化日志中的 `auth.email_template.fallback` 警告事件（反映自定义渲染器超时/异常/空输出）；
- 关注 `delivery-server` 发信失败告警与 `/api/auth/v1/send-code`、`/api/auth/v1/user` 的 `4xx`/`5xx` 比例。

### 回滚方案
1. 若 `emailTemplateRenderer` 出现渲染缺陷，可直接将注入参数置空，回退至 `auth-core` 内置双语默认模板（无需回滚 DB）；
2. 若 `@topeetop/auth-core@0.9.117` 升级引发未预期兼容性问题，按 Git 提交回退依赖版本并重新发布服务；
3. 本次不涉及数据库 Schema 变更，零数据回滚风险。

---

## 9. 实施计划 (Implementation Plan)

| 阶段 | 任务 | 说明 | 负责人 | 预估 |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 1 - 依赖与类型** | 升级 `@topeetop/auth-core` 至 `^0.9.117` | 更新 `dream` 各工作区 `package.json` 并同步锁文件，确认清除 `@topeetop/cms-core`；更新 `auth-core.d.ts` 移除 `contentService` 并补齐 `EmailTemplateRenderer`、`escapeHtml` | 后端 | 0.5h |
| **Phase 2 - 邮件渲染与接入** | 实现业务侧 `EmailTemplateRenderer` 并重接 `authCore.plugin.ts` | 新增纯函数渲染模块（验证码标题带码 + 正文 `36px` 大字号 + 双语支持 + `escapeHtml` 转义）；注入 `VerificationCodeService` 与 `AuthService`；移除旧 `notificationAdapter` | 后端 | 1.5h |
| **Phase 3 - 性别修复** | 修复账号性别 3 选项与“保密”值 | 将 `ProfileView` 性别选项改为 `male / female / unknown`，收紧 `auth.ts` 类型，确保回显与提交一致 | 前端 | 0.5h |
| **Phase 4 - 测试与验收** | 补全单测、执行构建与 UI 审计 | 补充邮件渲染与性别契约单测，确认 `cms-core` 零残留、`core:check` 通过、`audit:ui` 通过 | 后端 & 前端 | 1h |

---

## 10. 已确认决策 (Finalized Decisions)

1. **移除 `cms.documents` 查询**：`dream` 不再依赖 `PolicyController` 的数据库协议查询；鉴于上游 `@topeetop/auth-core@0.9.117` 插件签名仍要求传入 `policyController`，宿主层传入零 DB 的空实现（返回 `null`）。
2. **品牌名固定为 `DreamVip`**：所有认证邮件标题与正文统一使用 `DreamVip`。
3. **按钮邮件不展示明文兜底链接**：`email_verification` 与 `password_recovery` 仅展示操作按钮，不输出“如果按钮无法点击，请复制以下链接到浏览器打开”及裸链接文本。

---

## 11. 规范自检表 (TDD Standards Self-Check)

| 检查项 | 结论 | 说明 |
| :--- | :--- | :--- |
| 归档路径符合 `docs/tdd/m{模块}_{slug}.md` | ✅ | `docs/tdd/m0a_auth_email_and_gender_reintegration.md` |
| 遵循官方技术选型基线（Fastify + Zod、`auth-core`、`delivery-client`） | ✅ | 未引入任何非标依赖或框架替换 |
| 明确移除 `cms-core` 依赖并按 `auth_integration_guide.md` §1.4 接入 | ✅ | 使用 `emailTemplateRenderer` + `delivery`，移除 `contentService` |
| 无低层实现代码堆砌（高阶架构与契约文档） | ✅ | 仅保留流程图、接口契约、表格与边界说明 |
| 包含风险矩阵、安全考量、测试策略、监控与回滚方案 | ✅ | 第 5–8 节完整覆盖 |
| 覆盖敏感字段脱敏与 XSS/注入防护 | ✅ | 明确 `escapeHtml`、`subject` 截断去换行及禁打印验证码/链接明文 |
| 明确区分账号性别（`auth-core`）与学员性别（`dream-core`） | ✅ | 不误改学员档案枚举与 DB 结构 |
