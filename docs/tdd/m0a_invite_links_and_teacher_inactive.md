/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD - 双轨准入（专属邀请注册链接）与老师「未启用 (INACTIVE)」全链路治理

| 字段 | 内容 |
| :--- | :--- |
| 文档路径 | `docs/tdd/m0a_invite_links_and_teacher_inactive.md` |
| 技术负责人 | Dream 后端 & 前端架构组 |
| 关联 PRD | [m0a_auth_and_account.md](../prd/m0a_auth_and_account.md) (§4.1–§4.2b, §4.7–§4.8, §6.1, §9.2–§9.2b)、[m1b_teacher_profile.md](../prd/m1b_teacher_profile.md) (§4.1, §4.6–§4.7, §6.4 `AC-1B-09d`, §6.11 `AC-1B-30~31a`) |
| 关联规范 | [TDD_STANDARDS.md](../TDD_STANDARDS.md)、[CODING_STANDARDS.md](../CODING_STANDARDS.md)、[BUSINESS_RULES.md](../BUSINESS_RULES.md)、[DESIGN.md](../../DESIGN.md) |
| 数据库迁移 | `db-schema/migration_v029_invite_links_and_teacher_inactive.sql` |
| 项目规模 | 中型（1–2 周） |
| 项目类型 | 认证编排 / 状态机重构 / 数据库迁移 / 多端 UI |
| 状态 | Draft |
| 创建日期 | 2027-01-02 |
| 最后更新 | 2027-01-02 |

---

## 1. 背景 (Context)

Dream 平台面向出资家长、海外外教、中方班长及平台管理员提供教务排班与分账管理服务。自然人身份认证由 `@topeetop/auth-core` 承载，本地业务角色由 `dream.admin_accounts`、`dream.monitor_profiles`、`dream.teacher_profiles` 与 `dream.student_profiles` 动态解析。

此前系统存在两项结构性痛点：
1. **新用户入驻与老师建档割裂**：平台虽支持自由注册，但班长在微信/私信引导家长或外教注册时，无法追踪“谁注册了、真实邮箱是什么”；同时，班长此前在 M1B 可创建无登录账号的 `PENDING_BIND`（待绑定账号）老师草稿，再由管理员另行人工反查邮箱绑定，不仅链路冗长，而且产生无账号孤立草稿与外教入驻摩擦。
2. **注册发码防骚扰薄弱**：公开 `POST /api/auth/v1/send-code` 在 `scenario === 'signup'` 场景下未强制前置图形验证码，存在匿名脚本向他人真实邮箱高频发码骚扰的风险。

经业务与多轮红队评审拍板，现确立 **“双轨准入（保留自由注册 + 新增一次性专属邀请注册链接）+ 以 `INACTIVE`（未启用）彻底替代 `PENDING_BIND`”** 的正式技术方案。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 待解决的核心问题

1. **匿名发码骚扰与邮箱枚举风险**
   - **现状**：自由注册发码仅在触发风控后按需弹图形验证码。
   - **目标**：在零改动 `@topeetop/auth-core` 的前提下，于宿主网关层对 `POST /api/auth/v1/send-code` (`scenario === 'signup'`) 强制前置图形验证码校验，且已占用邮箱直接拦截绝不发码。
2. **班长/管理员缺乏可追踪、防转发的一次性邀请工具**
   - **现状**：无法在不知道对方邮箱的前提下定向发链接、标注内部备注、并在对方完成注册后回显真实邮箱；若链接被二次转发则无法防重用。
   - **目标**：新增 `dream.registration_invite_links` 与【账号开通管理】独立二级页，支持班长与管理员按角色生成不设自动过期的一次性链接；严格隔离 `internal_note` 隐私（对家长/老师 100% 不可见）；通过行级锁防并发双抢。
3. **老师 `PENDING_BIND` 无账号草稿带来的数据一致性隐患**
   - **现状**：`dream.teacher_profiles.account_id` 允许为 `NULL`，存在无账号草稿，导致 M1B、排课、M0A 注销拦截与身份解析均需特殊分支兼容。
   - **目标**：彻底废除 `PENDING_BIND` 与无账号草稿，收口 `account_id NOT NULL`；外教通过老师专属链接注册时，在 Dream 编排接口内同事务自动创建 `status = 'INACTIVE'` 老师档案并绑定账号，补齐资料后由负责班长或管理员一键启用上架，未入职零业务记录可直接软删清理。

---

## 3. 范围 (Scope)

### ✅ 本期范围 (In Scope)

1. **自由注册保留与发码加固**：保留登录页【立即注册】与 `/api/auth/v1/signup`（受 `global.allow_register` 及 M0-T7 门禁控制）；加固 `POST /api/auth/v1/send-code`（`scenario === 'signup'` 强制图形验证码 + 已占用邮箱阻断不发码，且支持有效 `inviteToken` 在开放注册关闭时放行发码）。
2. **专属邀请链接全生命周期**：新增 `dream.registration_invite_links`（`migration_v029`）、`RegistrationInviteLinkMapper`、`InviteLinkService`、`InviteRegistrationOrchestrator` 与公共/管理 REST 接口；实现 `internal_note` 隐私隔离与并发单次消费防线。
3. **老师 `INACTIVE` 状态替代 `PENDING_BIND`**：`migration_v029` 存量核查/清理与 `chk_teacher_status` + `account_id NOT NULL` 约束收口；新增 `POST /api/dream/v1/staff/teachers/:id/activate` 与 `DELETE /api/dream/v1/staff/teachers/:id/inactive`；全链路更新 Mapper、Service、IdentityContext、M3A/M3D 排课阻断、M0A 注销拦截与 M1B 表单/列表/详情。
4. **前端多端交互落地**：
   - `RegisterView.vue`：`?inv=<token>` 的 `sessionStorage` 防丢暂存、老师链接默认 `en-US`、前置图形验证码、邀请编排提交；
   - 新增 `AccountInviteManagementView.vue`（100% Tailwind + 复用 `components/ui/*`）；
   - M1B 班长端改为 `[ + 邀请新老师 ]`，替换 `PENDING_BIND → INACTIVE` 并支持 `[ 启用并上架 ]` / `[ 删除未启用档案 ]`；外教端 `INACTIVE` 顶部横幅提示。

### ❌ 本期范围外 (Out of Scope)

- 邀请链接自动过期定时清理（PRD 明确不设自动过期，靠人工 `[ 作废链接 ]` 兜底）；
- 批量 Excel 导入建号、代填初始密码或手机号/短信注册；
- 修改 `@topeetop/auth-core` 源码或在其内部注入业务后置回调；
- 班长换绑既有老师登录账号（仍由管理员独占）。

---

## 4. 技术方案 (Technical Solution)

### 4.1 总体架构与跨包边界

本方案严格遵守 **“零修改 `@topeetop/auth-core`、严禁向 `auth-core` 注入业务后置回调”** 原则。所有邀请链接校验、并发锁、老师自动建档均收敛于 `dream-core` + `dream-backend` 的专属编排路由，通过薄接口 `AuthSignupPort` 调用宿主已装配的 `authService.signup(...)`。

```mermaid
flowchart LR
    subgraph Frontend["dream-frontend (Vue 3 + Tailwind)"]
        Reg["RegisterView.vue<br/>(?inv 暂存 / 图形码 / 自动 en-US)"]
        InvMgr["AccountInviteManagementView.vue<br/>(生成 / 备注 / 复制 / 作废)"]
        M1B["M1B TeacherDirectory / Form / Card<br/>(INACTIVE 启用与清理)"]
        TDesk["Teacher Workspace Banner<br/>(INACTIVE 待启用横幅)"]
    end

    subgraph Backend["dream-backend (Fastify + Zod)"]
        AuthHook["/api/auth/v1 preValidation<br/>(send-code 强制图形码 + 邮箱占用拦截)"]
        AuthCore["@topeetop/auth-core<br/>(原样复用 signup / send-code / agreements)"]
        InvRoutes["/api/dream/v1/public/invites/*<br/>/api/dream/v1/staff/invites/*"]
        StaffRoutes["/api/dream/v1/staff/teachers/:id/activate<br/>/api/dream/v1/staff/teachers/:id/inactive"]
    end

    subgraph Core["dream-core (Service / Mapper)"]
        InvOrch["InviteRegistrationOrchestrator<br/>(两阶段原子租约 + AuthSignupPort + 短事务建档)"]
        InvSvc["InviteLinkService &<br/>RegistrationInviteLinkMapper"]
        TeacherSvc["TeacherService &<br/>TeacherProfileMapper"]
        IdSvc["IdentityContextService<br/>(整点分钟缓存含 INACTIVE)"]
    end

    subgraph DB["PostgreSQL"]
        AuthDB[("auth.*<br/>(users / user_agreements)")]
        DreamDB[("dream.*<br/>(registration_invite_links / teacher_profiles / logs)")]
    end

    Reg -->|send-code / 自由注册| AuthHook --> AuthCore --> AuthDB
    Reg -->|邀请查验 / 邀请注册| InvRoutes --> InvOrch
    InvMgr --> InvRoutes --> InvSvc --> DreamDB
    M1B --> StaffRoutes --> TeacherSvc --> DreamDB
    TDesk --> IdSvc --> DreamDB
    InvOrch -->|AuthSignupPort| AuthCore
    InvOrch --> InvSvc
    InvOrch --> TeacherSvc
    InvOrch -.->|invalidateAccounts| IdSvc
```

---

### 4.2 双轨准入与 `POST /api/auth/v1/send-code` 防骚扰加固

1. **保留自由注册主轨与 `authService` 双实例装配（零改 `auth-core`）**：
   - 登录页保留【立即注册】按钮，提交走原生 `POST /api/auth/v1/signup`，遵循 `global.allow_register` 总开关与 M0-T7 家长浏览门禁。
   - 为确保在 `global.allow_register === 'false'` 时**仅专属邀请链接可豁免注册**而不修改 `@topeetop/auth-core` 源码，在 `dream-backend/src/plugins/authCore.plugin.ts` 中额外实例化专用的 `inviteAuthService = new AuthService({ ..., systemConfig: inviteSystemConfigProxy })`：
     - `inviteSystemConfigProxy` 委托原 `systemConfigService`，仅覆写 `getConfigs()` 返回 `{ ...configs, 'global.allow_register': 'true' }`，并通过 `AuthSignupPort` 仅注入 `InviteRegistrationOrchestrator`；
     - 原 `authService` 继续服务 `/api/auth/v1/signup`，严格受 `global.allow_register` 控制。
2. **宿主层 `send-code` 强制图形验证码、防 60s 重放与已占用拦截（零改 `auth-core`）**：
   - 在 `dream-backend/src/plugins/authCore.plugin.ts` 将已实例化的 `captchaProvider`、`cache`（`CacheServiceFactory`）、只读 `authAccountPort`（查询 `auth.users` 邮箱占用）及 `registrationInviteLinkMapper` 注入扩展后的 `authBodyPolicyHook`（作用域 `/api/auth/v1` `preValidation`）。
   - 当 `request.method === 'POST' && pathname.endsWith('/send-code') && body.scenario === 'signup'` 时，依次执行：
     1. **开放开关与邀请豁免校验**：若 `global.allow_register === 'false'`，仅当请求体携带合法 `inviteToken` 且对应链接在 `dream.registration_invite_links` 中处于 `UNUSED` 时放行，否则返回 `403 REGISTRATION_DISABLED`；
     2. **强制前置图形验证码校验与防重放核销**：要求请求体必须包含非空 `captchaId` 与 `captchaText`（缺失返回 `400 CAPTCHA_REQUIRED`）。因 `CaptchaProvider.verify()` 底层为无状态 AES 校验（同一有效载荷在过期窗口内可重复通过），宿主 `preValidation` 必须借助 `CacheServiceFactory` 维护一次性防重放键 **`captcha_used:${sha256(captchaId)}`**（TTL **`65s`**）：
        - 验码前先查询 `cache.get(usedKey)`，命中即拒绝 `400 INVALID_CAPTCHA`；
        - 调用 `captchaProvider.verify(captchaId, captchaText)` 失败同样返回 `400 INVALID_CAPTCHA`；
        - 校验通过后立即写入 `cache.set(usedKey, '1', 65)` 完成一次性核销，并从 `request.body` 中**移除 `captchaId` 与 `captchaText`** 后再放行至 `VerificationCodeController`（避免未来 `@topeetop/security-core` 升级有状态核销时引发二次校验失败）；
        - **无 Redis 运行期边界说明（本期不启用 Redis）**：当前生产 SCF 默认使用 `CACHE_DRIVER=memory` 进程内缓存，不额外引入 Redis 运维成本也不为防重放建高频写库表；单实例内 100% 阻断 60s 重放，多实例扩容下的跨实例最终防线由 `@topeetop/auth-core` 基于 PostgreSQL 的 60s 冷却与单日发码限额兜底；未来流量扩大开启 `CACHE_DRIVER=redis` 后无需改业务代码即可无缝升级为全集群核销；
     3. **已占用邮箱前置拦截（绝不发码）**：对 `receiver` 执行 `trim().toLowerCase()` 后查 `authAccountPort.findByEmail(email)`；若已存在任何账号（含封禁/锁定/已注销占用的邮箱），直接返回 `409 EMAIL_ALREADY_EXISTS`，请求在进入 `VerificationCodeController` 前即刻中止，确保 **100% 不触发邮件投递**。
   - 校验通过后放行至 `@topeetop/auth-core` 原生 `VerificationCodeController`，完整复用 6 位验证码生成、120s TTL、60s 冷却、5 次错码作废与每日限额机制。

---

### 4.3 邀请注册防并发双抢与跨包编排时序

为避免侵入 `@topeetop/auth-core`、彻底杜绝“同一邀请链接被并发双抢”以及**消除 PG 连接池嵌套借用死锁风险**（避免在 `executeTx` 持有 PG 连接期间嵌套调用 `authService.signup` 申请第二条连接），新增 Dream 专属编排接口 `POST /api/dream/v1/public/invites/:token/register`，采用**三阶段两短事务原子租约模型**。

#### 4.3.1 三阶段原子租约与事务边界设计

- **阶段 1（短事务原子占位，约 5ms 即释放连接）**：
  - 生成本次请求唯一 `claimingToken`（`generateShortUuid()` 或 32 位随机串），执行单条原子占位语句并立即提交释放数据库连接：
    ```sql
    UPDATE dream.registration_invite_links
    SET claiming_token = $1,
        claiming_expires_at = NOW() + INTERVAL '30 seconds',
        updated_at = NOW()
    WHERE invite_token = $2
      AND status = 'UNUSED'
      AND (claiming_expires_at IS NULL OR claiming_expires_at < NOW())
    RETURNING *;
    ```
  - 若未命中任何行，再只读查询该 `invite_token` 当前状态并精准返回：不存在 → `404 INVITE_LINK_NOT_FOUND`、`status === 'USED'` → `409 INVITE_LINK_ALREADY_USED`、`status === 'REVOKED'` → `409 INVITE_LINK_REVOKED`、`status === 'UNUSED'` 且租约未过期 → `409 INVITE_LINK_IN_PROGRESS`。
- **阶段 2（事务外执行，零 PG 行锁持有）**：
  - 在释放阶段 1 连接后，依次执行 `assertValidNickname` / `assertPasswordComplexity`、`authAccountPort.findByEmail` 预检，再通过 `AuthSignupPort` 调用专用 **`inviteAuthService.signup(...)`**（见 §4.2 双实例装配，不受 `global.allow_register='false'` 阻断，零修改 `auth-core`），完成真实账号创建、验证码核销、密码哈希与 `user_agreements` 协议版本留痕。
  - **失败显式释放租约**：若阶段 2 任一校验或 `inviteAuthService.signup(...)` 抛错（如验证码错、邮箱已占用），在 `catch` 分支立即按 `WHERE id = $1 AND claiming_token = $2` 清空 `claiming_token = NULL, claiming_expires_at = NULL`，使用户修正输入后可立即重试，无需等待 30s 租约自然过期。
- **阶段 3（短事务原子落盘，约 10ms，仅操作 `dream.*`）**：
  - `inviteAuthService.signup(...)` 返回新 `accountId` 后，开启独立 `executeTx` 短事务：
    1. 校验 `claiming_token` 匹配并原子更新 `dream.registration_invite_links`：`status = 'USED'`、`claiming_token = NULL`、`claiming_expires_at = NULL`、`registered_account_id`、`registered_email`（注册时刻快照）、`registered_nickname`、`used_at = NOW()`；
    2. 若 `target_role_hint === 'teacher'`：
       - **负责班长实时有效性与平台直管兜底**：若 `created_by_monitor_id` 非空，在事务内实时查询 `dream.monitor_profiles` 确认该班长仍满足 **`status = 'ACTIVE' AND deleted_at IS NULL`**（显式排除 `'HANDOVER_FROZEN'` 与 `'RESIGNED'`），并通过 `authAccountPort.findById(monitor.accountId)` 核验其 M0A 账号 `accountStatus === 'ACTIVE'`；任一不满足，或该链接由管理员创建（`created_by_monitor_id IS NULL`），则自动查询 `is_platform_direct = TRUE AND deleted_at IS NULL` 的唯一永久主管理员受保护班长档案作为兜底归属；
       - 调用 `TeacherProfileMapper.create(...)` 创建 `status = 'INACTIVE'` 的老师档案：`account_id = accountId`、`display_name = nickname`、`monitor_profile_id = resolvedMonitorId`、`current_price_tier_id = NULL`、`intro_zh = ''`、`intro_en = ''`；
       - 回写 `teacher_profile_id` 至 `dream.registration_invite_links`；
       - 追加 `dream.staff_status_logs`（`from_status = NULL`, `to_status = 'INACTIVE'`, `trigger_source = 'INVITE_TEACHER_SIGNUP'`）与 `dream.audit_logs`；
    3. 事务提交后，立即调用 `staffRoleInvalidationPort.invalidateAccounts([accountId])` 刷新 `IdentityContextService` 整点分钟角色缓存。

```mermaid
sequenceDiagram
    autonumber
    actor User as 受邀用户 (家长/外教)
    participant FE as RegisterView.vue
    participant BE as InviteController
    participant Orch as InviteRegistrationOrchestrator
    participant Auth as AuthSignupPort (inviteAuthService)
    participant DB as PostgreSQL (dream.*)
    participant Cache as IdentityContextService

    User->>FE: 打开 /register?inv={token}
    FE->>FE: 写入 sessionStorage 暂存 token
    FE->>BE: GET /api/dream/v1/public/invites/:token
    BE->>DB: 查询 status & target_role_hint (严禁读/透传 internal_note)
    BE-->>FE: { valid, status, targetRoleHint, defaultLocale }
    Note over FE: 若 teacher 自动切 en-US；若 USED/REVOKED 清空 sessionStorage 并提示

    User->>FE: 填邮箱 + 图形码，点击发送验证码
    FE->>BE: POST /api/auth/v1/send-code (scenario=signup, captchaId/Text, inviteToken?)
    BE->>BE: preValidation: 查重 captcha_used + 验图形码 + 写 65s 核销键 + 剥离 captcha 字段 + 查邮箱未占用
    BE->>Auth: VerificationCodeService 发送 6 位码

    User->>FE: 填昵称/验证码/密码 + 勾协议，点击提交
    FE->>BE: POST /api/dream/v1/public/invites/:token/register
    BE->>Orch: registerWithInvite(token, payload, traceId)
    Note over Orch,DB: 阶段 1：短事务原子占位 (~5ms，立即释放 PG 连接)
    Orch->>DB: UPDATE registration_invite_links SET claiming_token=$1, claiming_expires_at=NOW()+30s WHERE ... RETURNING *
    alt 未命中占位
        Orch->>DB: 只读查询状态
        Orch-->>BE: 404 NOT_FOUND / 409 ALREADY_USED / REVOKED / IN_PROGRESS
    end
    Note over Orch,Auth: 阶段 2：事务外执行 (零 PG 行锁持有)
    Orch->>Auth: 预检邮箱未占用 + 调用 inviteAuthService.signup(...)
    alt signup 失败
        Orch->>DB: UPDATE SET claiming_token=NULL, claiming_expires_at=NULL
        Orch-->>BE: 透传 400/409 错误
    end
    Auth-->>Orch: { accountId, email }
    Note over Orch,DB: 阶段 3：短事务原子落盘 (~10ms，仅操作 dream.*)
    Orch->>DB: BEGIN TX
    Orch->>DB: UPDATE registration_invite_links SET status='USED', claiming_*=NULL, registered_*
    alt target_role_hint === 'teacher'
        Orch->>DB: 核验 created_by_monitor_id (status='ACTIVE' & accountStatus='ACTIVE')，否则兜底 is_platform_direct=TRUE
        Orch->>DB: INSERT dream.teacher_profiles (status='INACTIVE', account_id, current_price_tier_id=NULL)
        Orch->>DB: UPDATE registration_invite_links SET teacher_profile_id
        Orch->>DB: INSERT staff_status_logs & audit_logs
    end
    Orch->>DB: COMMIT TX
    Orch->>Cache: invalidateAccounts([accountId])
    Orch-->>FE: 201 { accountId, targetRoleHint, teacherProfileId? }
    FE->>FE: 清空 sessionStorage 中的 token，跳转 /login
```

#### 4.3.2 跨库半成功（阶段 2 成功但阶段 3 失败）补偿与告警策略

因阶段 2 `inviteAuthService.signup(...)` 已提交 `auth.users`，存在极小概率（如网络抖动、数据库瞬断）导致阶段 3 `dream` 事务失败：
1. **结构化高优告警**：`InviteRegistrationOrchestrator` 在 `catch` 分支检测到 `createdAccountId` 已生成但阶段 3 失败时，必须立即输出脱敏结构化错误日志（`level: 'error'`, `event: 'INVITE_REGISTER_POST_SIGNUP_COMMIT_FAILED'`, 含 `traceId`、`inviteId`、`targetRoleHint`、`createdAccountId`，严禁记录密码/令牌），触发生产监控 P1 告警（见 §8）。
2. **自动重试幂等闭环（同请求内 1 次补偿）**：在返回 500 前，编排器立即以新短事务对 `finalizeInvitePostSignup(inviteId, claimingToken, createdAccountId, email, nickname)` 执行 **1 次幂等补偿尝试**（先 `FOR UPDATE` 确认链接仍为 `UNUSED` 且该 `accountId` 尚未建老师档案，再补齐回写、清空 `claiming_*` 与建档）。绝大多数瞬时连接闪断可在同次请求内自愈，对用户无感。
3. **极端双失败兜底**：若补偿仍失败，保留 30s 租约自然失效保护并返回 `500 INVITE_REGISTRATION_FINALIZE_FAILED`（前端提示“账号可能已创建，请先尝试登录或联系负责班长核实”）；运维/管理员依据告警 `traceId` 与 `createdAccountId` 可执行幂等补偿接口/脚本或在 M1B 管理员端按邮箱直接建档并核销链接，绝不产生重复账号（`auth.users` 邮箱唯一且验证码已核销）。

---

### 4.4 数据库 Schema 设计与迁移方案 (`migration_v029`)

#### 4.4.1 新增表 `dream.registration_invite_links`

所有表与索引严格遵守 `dream.` 显式前缀、12 位短 ID (`VARCHAR(12)`)、无 `SERIAL` / 36 位 UUID 规约。

```sql
-- =============================================================================
-- Migration v029: Registration Invite Links & Teacher INACTIVE Lifecycle
-- =============================================================================

CREATE TABLE IF NOT EXISTS dream.registration_invite_links (
    id VARCHAR(12) PRIMARY KEY,
    invite_token VARCHAR(48) NOT NULL,
    target_role_hint VARCHAR(16) NOT NULL,
    internal_note VARCHAR(50) NOT NULL,
    created_by_account_id VARCHAR(12) NOT NULL,
    created_by_monitor_id VARCHAR(12) DEFAULT NULL REFERENCES dream.monitor_profiles(id),
    status VARCHAR(16) NOT NULL DEFAULT 'UNUSED',
    claiming_token VARCHAR(32) DEFAULT NULL,
    claiming_expires_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    registered_account_id VARCHAR(12) DEFAULT NULL,
    registered_email VARCHAR(255) DEFAULT NULL,
    registered_nickname VARCHAR(64) DEFAULT NULL,
    teacher_profile_id VARCHAR(12) DEFAULT NULL REFERENCES dream.teacher_profiles(id),
    used_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    revoked_by_account_id VARCHAR(12) DEFAULT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE DEFAULT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_invite_target_role_hint CHECK (target_role_hint IN ('parent', 'teacher')),
    CONSTRAINT chk_invite_status CHECK (status IN ('UNUSED', 'USED', 'REVOKED')),
    CONSTRAINT chk_invite_internal_note_nonempty CHECK (btrim(internal_note) <> '')
);

-- 唯一令牌索引（公开查验与阶段 1 原子占位主路径）
CREATE UNIQUE INDEX IF NOT EXISTS uq_registration_invite_links_token
ON dream.registration_invite_links (invite_token);

-- 管理员全量分页与状态筛选索引
CREATE INDEX IF NOT EXISTS idx_registration_invite_links_status_created
ON dream.registration_invite_links (status, created_at DESC, id DESC);

-- 班长本人视图隔离检索索引
CREATE INDEX IF NOT EXISTS idx_registration_invite_links_creator_status
ON dream.registration_invite_links (created_by_account_id, status, created_at DESC, id DESC);
```

> **令牌与租约规约**：`invite_token` 使用 Node.js `crypto.randomBytes(24).toString('base64url')` 生成 32 位高熵 URL-safe 随机串（192 bit 熵，杜绝暴力枚举），不设 `expires_at` 自动过期；`claiming_token` / `claiming_expires_at` 仅用于阶段 1–3 的 30s 短期原子租约防并发双抢，不暴露至任何外部 DTO。

#### 4.4.2 `dream.teacher_profiles` 废除 `PENDING_BIND` 并收口 `account_id NOT NULL`

`migration_v029_invite_links_and_teacher_inactive.sql` 必须按“**先核查 → 再有序清理/回填/转换 → 最后收口约束与索引**”严格顺序执行：

1. **迁移前存量核查 SQL（落库前人工/流水线必检）**：
   ```sql
   -- 核查存量 PENDING_BIND 或 account_id IS NULL 的未删除老师档案及其下游真实表引用
   SELECT tp.id, tp.display_name, tp.status, tp.account_id,
          (SELECT COUNT(*) FROM dream.timeslots ts
           WHERE ts.original_teacher_id = tp.id OR ts.current_teacher_id = tp.id) AS timeslot_cnt,
          (SELECT COUNT(*) FROM dream.classes c
           WHERE c.teacher_profile_id = tp.id AND c.deleted_at IS NULL) AS class_cnt,
          (SELECT COUNT(*) FROM dream.teacher_salary_reports tsr
           WHERE tsr.teacher_id = tp.id) AS salary_report_cnt
   FROM dream.teacher_profiles tp
   WHERE (tp.status = 'PENDING_BIND' OR tp.account_id IS NULL)
     AND tp.deleted_at IS NULL;
   ```
2. **有序 `DO $$ ... END $$;` Fail-Closed 校验、回填与约束收口脚本（严禁静默软删活跃业务数据）**：
   ```sql
   DO $$
   DECLARE
       v_active_unbound_count INTEGER;
   BEGIN
       -- ① Fail-Closed 强拦截：只要存在任何活跃（deleted_at IS NULL）且 account_id IS NULL 的老师草稿，
       -- 立即中止迁移，强制由人工先确认补绑邮箱或显式手动软删后再重跑迁移，严禁自动静默软删活跃业务数据！
       SELECT COUNT(*) INTO v_active_unbound_count
       FROM dream.teacher_profiles tp
       WHERE tp.deleted_at IS NULL
         AND tp.account_id IS NULL;
       IF v_active_unbound_count > 0 THEN
           RAISE EXCEPTION 'Migration v029 aborted: % active unbound teacher_profiles (account_id IS NULL) must be bound or manually soft-deleted first', v_active_unbound_count;
       END IF;

       -- ② 为全部已软删且 account_id IS NULL 的历史归档行回填不可碰撞占位值（不影响 WHERE deleted_at IS NULL 局部唯一索引）
       UPDATE dream.teacher_profiles
       SET account_id = 'DEL_' || left(id, 8), updated_at = NOW()
       WHERE deleted_at IS NOT NULL AND account_id IS NULL;

       -- ③ 将极少数已绑定 account_id 但仍为 PENDING_BIND 的行转为 INACTIVE（先临时放开约束以完成更新）
       ALTER TABLE dream.teacher_profiles DROP CONSTRAINT IF EXISTS chk_teacher_status;
       UPDATE dream.teacher_profiles
       SET status = 'INACTIVE', updated_at = NOW()
       WHERE account_id IS NOT NULL AND status = 'PENDING_BIND';
   END $$;

   -- ④ 收口 chk_teacher_status、account_id NOT NULL 与索引定义
   ALTER TABLE dream.teacher_profiles
     ADD CONSTRAINT chk_teacher_status
     CHECK (status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING', 'RESIGNED'));

   ALTER TABLE dream.teacher_profiles
     ALTER COLUMN account_id SET NOT NULL;

   DROP INDEX IF EXISTS dream.idx_teacher_profiles_account;
   CREATE INDEX IF NOT EXISTS idx_teacher_profiles_account
   ON dream.teacher_profiles (account_id)
   WHERE deleted_at IS NULL;

   DROP INDEX IF EXISTS dream.uq_teacher_profiles_account_unique;
   CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_profiles_account_unique
   ON dream.teacher_profiles (account_id)
   WHERE deleted_at IS NULL;
   ```
   > 同步更新 `db-schema/schema.sql` 保持全量基线一致。

---

### 4.5 列表选型决策（`TDD_STANDARDS.md` §2.1）

| 列表接口 | 选用模式 | 选型依据与技术约束 |
| :--- | :--- | :--- |
| **`GET /api/dream/v1/staff/invites`**（账号开通管理列表） | **模式 C：服务端分页 + SQL 筛选/搜索** | 1. 邀请记录随招生季单调增长，无固定人数上限，不适合模式 A 端侧全量拉取；<br>2. 链接状态在 `UNUSED → USED / REVOKED` 间高频变更，属 L4 实时操作域，须保证强实时一致；<br>3. 班长与管理员数据权限范围不同，须在 `RegistrationInviteLinkMapper` SQL 层物理隔离；<br>4. 默认 `pageSize = 20`（上限 `50`），支持 `status`（`ALL \| UNUSED \| USED \| REVOKED`）与 `q`（`ILIKE` 匹配 `internal_note` / `registered_email`），前端搜索输入做 `300ms` 防抖。 |
| **`GET /api/dream/v1/admin/teachers` / `/monitor/teachers`**（M1B 老师列表） | **沿用模式 A：端侧全量 + 客户端过滤** | 全校老师总量有界（$\le 500$），新增 `INACTIVE` 分段筛选与 `待设价位` 排序直接在前端 `computed` 内 0ms 完成，无需破坏既有 M1B 列表契约。 |

---

### 4.6 REST API 与 Zod 契约设计

#### 4.6.1 公开与受邀注册接口（挂载前缀 `/api/dream/v1`）

| 端点 | 方法 | 鉴权 | 职责与核心约束 |
| :--- | :--- | :--- | :--- |
| `/api/dream/v1/public/invites/:token` | `GET` | 公开（IP 限流 `60 req/min/IP`） | 查验邀请链接状态与目标角色。**严禁返回 `internal_note`、创建人账号/邮箱、已注册用户邮箱/昵称**。 |
| `/api/dream/v1/public/invites/:token/register` | `POST` | 公开（IP 限流 `10 req/min/IP`） | 邀请注册编排入口：三阶段原子租约防并发双抢 → 复用 `inviteAuthService.signup` → 回写 `USED` 与台账 → 老师链接同事务创建 `INACTIVE` 老师档。 |

> **公开接口 IP 限流方案**：基于 `CacheServiceFactory`（固定 60s 整分窗口计数器键 `rl:public_invite_check:${ip}` 与 `rl:public_invite_reg:${ip}`），查验接口限 `60 req/min/IP`，注册接口限 `10 req/min/IP`，超限立即返回 `429 RATE_LIMIT_EXCEEDED`。本期生产不启用 Redis，默认按单实例内存窗口生效（未来开启 `CACHE_DRIVER=redis` 时自动升级为全集群限流）。

- **`GET /api/dream/v1/public/invites/:token` 响应契约**：
  - `200 OK`（无论 `UNUSED` / `USED` / `REVOKED` 均返回脱敏状态，无效 token 返回 `404 INVITE_LINK_NOT_FOUND`）：
    ```json
    {
      "valid": true,
      "status": "UNUSED",
      "targetRoleHint": "teacher",
      "defaultLocale": "en-US"
    }
    ```
- **`POST /api/dream/v1/public/invites/:token/register` 请求 Zod 契约**：
  - `nickname`: `z.string().trim().min(1).max(30)`
  - `email`: `z.string().trim().email().transform(v => v.toLowerCase())`
  - `password`: `z.string().min(8).max(128)`（经 `assertPasswordComplexity` 校验至少含字母/数字/特殊字符两类）
  - `verificationCode`: `z.string().trim().regex(/^\d{6}$/)`
  - `gender`: `z.enum(['male', 'female', 'unknown']).optional()`
  - `agreements`: `z.array(z.object({ key: z.enum(['user_agreement', 'privacy_policy']), version: z.number().int().positive() })).min(2)`
  - **错误码**：`404 INVITE_LINK_NOT_FOUND`、`409 INVITE_LINK_ALREADY_USED`、`409 INVITE_LINK_REVOKED`、`409 INVITE_LINK_IN_PROGRESS`、`409 EMAIL_ALREADY_EXISTS`、`400 INVALID_VERIFICATION_CODE`、`400 INVALID_PASSWORD`、`429 RATE_LIMIT_EXCEEDED`、`500 INVITE_REGISTRATION_FINALIZE_FAILED`。

#### 4.6.2 班长与管理员【账号开通管理】接口（挂载前缀 `/api/dream/v1`）

| 端点 | 方法 | 鉴权与门禁 | 职责与数据隔离 |
| :--- | :--- | :--- | :--- |
| `/api/dream/v1/staff/invites` | `GET` | `requireRole(['admin', 'monitor'])` | 服务端分页列表（`page`, `pageSize`, `status`, `targetRoleHint`, `q`）。**管理员查全校（附 `createdByName`），班长仅查 `created_by_account_id = request.user.id`**。 |
| `/api/dream/v1/staff/invites` | `POST` | `requireRole(['admin', 'monitor'])` + `verifyActiveAccount` | 创建一次性邀请链接；班长额外强检**非交接冻结中**（`MonitorProfileMapper` 实时校验）。Body: `{ targetRoleHint: 'parent' \| 'teacher', internalNote: string(1..50) }`。返回 `{ id, inviteToken, inviteUrl, targetRoleHint, internalNote, status: 'UNUSED', createdAt }`。 |
| `/api/dream/v1/staff/invites/:id/note` | `PATCH` | `requireRole(['admin', 'monitor'])` + `verifyActiveAccount` | 修改内部备注（Body: `{ internalNote: string(1..50) }`）。仅 `UNUSED` / `USED` 可改，`REVOKED` 只读拒绝；班长仅限本人创建且非冻结。 |
| `/api/dream/v1/staff/invites/:id/revoke` | `POST` | `requireRole(['admin', 'monitor'])` + `verifyActiveAccount` | 作废链接。仅 `status === 'UNUSED'` 可作废（`FOR UPDATE` 锁定，已使用返回 `409 INVITE_LINK_ALREADY_USED`）；班长仅限本人创建且非冻结；写入 `audit_logs`。 |

> **已注册邮箱展示策略与换绑同步**：依据 `docs/prd/m0a_auth_and_account.md` §4.2b & `AC-M0A-03` 及历史 `m1b_admin_plaintext_email` 业务需求，【账号开通管理】面向创建班长与在任管理员在已注册行回显对方真实邮箱供 `[ 复制邮箱 ]` 核对；该字段严格限于已鉴权的 `admin` 与创建人 `monitor` 访问，对公开接口、家长与老师物理隔离。`dream.registration_invite_links.registered_email` 仅作为**注册时刻快照**，列表响应组装时通过 `authAccountPort.findByIds(registeredAccountIds)` 批量反查优先展示用户最新换绑邮箱，查询失败或账号异常时降级回退快照值。

#### 4.6.3 老师 `INACTIVE` 启用上架与清理接口（挂载前缀 `/api/dream/v1`）

| 端点 | 方法 | 鉴权与门禁 | 职责与核心校验 |
| :--- | :--- | :--- | :--- |
| `/api/dream/v1/staff/teachers/:id/activate` | `POST` | `requireRole(['admin', 'monitor'])` + `verifyActiveAccount` | `INACTIVE → ACTIVE` 一键启用上架。班长须为该老师 `monitor_profile_id` 且非交接冻结。 |
| `/api/dream/v1/staff/teachers/:id/inactive` | `DELETE` | `requireRole(['admin', 'monitor'])` + `verifyActiveAccount` | `INACTIVE → 已删除清理`（软删）。班长须为该老师 `monitor_profile_id` 且非交接冻结。 |

- **`POST /api/dream/v1/staff/teachers/:id/activate` 强校验清单（`FOR UPDATE` 事务内）**：
  1. `teacher.status === 'INACTIVE'`（否则 `409 TEACHER_NOT_INACTIVE`）；
  2. `displayName` 去空非空（1–64 字）；
  3. `currentPriceTierId` 非空且对应价位在 `dream.price_tiers` 为 `ACTIVE`；
  4. `monitorProfileId` 对应班长在 `dream.monitor_profiles` 为 `ACTIVE` 且未冻结；
  5. `introZh` 与 `introEn` 均非空且各 $\le 2000$ 字；
  6. 至少 1 张风采照片且具备主头像（`photoKey` 非空且 `galleryPhotos.length >= 1`）；
  7. 关联 M0A 账号经 `authAccountPort` 实时核验为 `ACTIVE`（正常生效）；
  - 缺失任一项返回 `400 TEACHER_ACTIVATION_REQUIREMENTS_UNMET`，并在 `details.missingFields` 返回结构化字段清单供前端定位。
  - 通过后更新 `status = 'ACTIVE'`，同事务写入 `staff_status_logs`（`INACTIVE -> ACTIVE`）与 `audit_logs`，提交后 `invalidateAccounts([teacher.accountId])`。
- **`DELETE /api/dream/v1/staff/teachers/:id/inactive` 强校验清单（`FOR UPDATE` 事务内）**：
  1. `teacher.status === 'INACTIVE'`（否则 `409 TEACHER_NOT_INACTIVE`）；
  2. 向 `StaffLifecycleGuardPort` / `StaffLifecycleGuardAdapter` 新增 **`hasAnyBusinessRecordsForTeacherDelete(teacherId, client): Promise<boolean>`**，实时核验全库全时域**零业务记录**：
     - 零排课记录：`dream.timeslots`（`original_teacher_id = $1 OR current_teacher_id = $1`）；
     - 零小班关联：`dream.classes`（`teacher_profile_id = $1`）；
     - 零代课工单：`dream.substitution_tickets`；
     - 零课格占位：`dream.teacher_slot_occupancies`；
     - 零课酬/财务单据：`dream.teacher_salary_reports`（`teacher_id = $1`）与 `dream.teacher_salary_items`；
     - 任一非零返回 `409 TEACHER_HAS_BUSINESS_RECORDS`；
  3. 软删除 `deleted_at = NOW()`，同事务写入 `staff_status_logs`（`INACTIVE -> DELETED`, `trigger_source = 'STAFF_DELETE_INACTIVE'`）与 `audit_logs`，提交后 `invalidateAccounts([teacher.accountId])`，自然人账号还原为普通账号。
- **既有接口收敛与 `INACTIVE` 在职专属操作阻断**：
  - 废弃并移除 `POST /api/dream/v1/monitor/teachers`（取消班长无邮箱建草稿入口）；
  - `PATCH /api/dream/v1/monitor/teachers/:id` 与 `PATCH /api/dream/v1/admin/teachers/:id` 允许在 `existing.status === 'INACTIVE'` 时由负责班长或管理员设置/修改初始 `currentPriceTierId`（转为 `ACTIVE` 后仍严格维持既有规则：在职调价仅永久主管理员专属）；
  - **`INACTIVE` 态在职专属操作显式拦截**：`TeacherService.updatePriceImmediately`、`schedulePriceChange` 与 `resignTeacher` 均须补充 `if (teacher.status === 'INACTIVE')` 强守卫，返回 **`409 TEACHER_INACTIVE_OPERATION_NOT_ALLOWED`**，避免未启用老师被误操作调价或办理离职。

---

### 4.7 `PENDING_BIND → INACTIVE` 全链路受影响点清单

| 层级 | 文件 / 模块 | 具体改造要点 |
| :--- | :--- | :--- |
| **DB** | `db-schema/migration_v029_*.sql`、`schema.sql` | 核查清理存量无账号草稿；`chk_teacher_status` 替换 `PENDING_BIND → INACTIVE`；收口 `account_id NOT NULL`；新增 `dream.registration_invite_links`。 |
| **Core - Types** | `dream-core/src/types/teacherProfile.types.ts` | 状态枚举移除 `PENDING_BIND`，新增 `INACTIVE`；`accountId` 收口为 `string`（非 `string \| null`）。 |
| **Core - Mapper** | `dream-core/src/db/TeacherProfileMapper.ts` | 1. `create()` 移除无账号默认 `PENDING_BIND` 分支；<br>2. `findAllActiveMinimal()` **必须包含 `'INACTIVE'`**（`status IN ('INACTIVE', 'ACTIVE', 'ON_LEAVE', 'RESIGNING')`），使 `IdentityContextService` 能将未启用外教路由进老师工作台；<br>3. `hasBlockingByAccountId()` **必须包含 `'INACTIVE'`**，确保 M0A 注销账号前拦截未启用老师档案；<br>4. `findPublicList()` / `findPublicById()` 严格保持 `status IN ('ACTIVE', 'RESIGNING')`，物理隐藏 `INACTIVE`；<br>5. `existsByCurrentPriceTier()` 包含 `'INACTIVE'`（若未启用老师已选该价位，防误删价位）。 |
| **Core - Mapper** | `dream-core/src/db/RegistrationInviteLinkMapper.ts` | 新增一表一 Mapper（继承 `BaseMapper`，支持 DI `DatabaseService`）：`create`、`findByToken`、`tryAcquireClaim`（30s 原子租约占位）、`releaseClaim`、`findByIdForUpdate`、`markUsed`、`updateNote`、`revoke`、`findPaged`（模式 C SQL 分页检索）。 |
| **Core - Identity** | `dream-core/src/modules/identity/IdentityContextService.ts` | 整点分钟角色目录缓存自动纳入 `INACTIVE` 老师：`effectiveRoles` 包含 `'teacher'`、`primaryRole === 'teacher'`（若无更高角色）、默认语言自动 `'en-US'`、`teacherProfile.status === 'INACTIVE'` 透传给前端渲染横幅。 |
| **Core - M0A** | `dream-core/src/modules/identity/AccountLifecycleService.ts` | 复用 `teacherProfileMapper.hasBlockingByAccountId()`，因已纳入 `INACTIVE`，注销账号时自动阻断并提示先由班长/管理员清理未启用老师档案。 |
| **Core - M1B** | `dream-core/src/modules/teacher/TeacherService.ts`、`StaffLifecycleGuardPort` / `StaffLifecycleGuardAdapter` | 1. 移除班长无账号建草稿方法；<br>2. `updateProfile` / `updateMonitorTeacher` 允许 `INACTIVE` 态设置初始 `currentPriceTierId`（替代原 `PENDING_BIND && accountId === null` 判断）；<br>3. 新增 `activateInactiveTeacher` 与 `deleteInactiveTeacher`；<br>4. `updatePriceImmediately`、`schedulePriceChange`、`resignTeacher` 补充 `if (teacher.status === 'INACTIVE')` 强阻断（`409 TEACHER_INACTIVE_OPERATION_NOT_ALLOWED`）；<br>5. `bindAccount` 仅保留管理员对非离职老师的**换绑账号**能力（保持当前状态不变）；<br>6. `StaffLifecycleGuardPort` / `StaffLifecycleGuardAdapter` 新增 `hasAnyBusinessRecordsForTeacherDelete(teacherId, client)`（覆盖 `timeslots`、`classes`、`substitution_tickets`、`teacher_slot_occupancies`、`teacher_salary_reports`、`teacher_salary_items`）；注：`hasBlockingAssetsForMonitorResign` 原条件 `teacher.status !== 'RESIGNED'` 已天然拦截含 `INACTIVE` 老师的班长离职，无需额外改动。 |
| **Core - M3A/M3D** | `SlotOverrideService.ts`、`CalendarGridService.ts`、排课/约课 Service | 全部 `PENDING_BIND` 替换为 `INACTIVE`，错误码更新为 `TEACHER_INACTIVE_READONLY` / `TEACHER_INACTIVE_NOT_BOOKABLE`；物理阻断对 `INACTIVE` 老师的单次约课、4 周固定位排课、临时加开时段与小班指派。 |
| **Backend** | `authCore.plugin.ts`、`authBodyPolicy.ts`、`invite.routes.ts`、`InviteController.ts`、`staff.routes.ts`、`StaffController.ts` | 1. `authCore.plugin.ts` 装配专用 `inviteAuthService`（`inviteSystemConfigProxy` 覆写 `global.allow_register: 'true'`）注入 `AuthSignupPort`；<br>2. `send-code` `signup` 强制图形码 + `captcha_used:${sha256(captchaId)}` 65s 防重放核销（并剥离 `captchaId`/`captchaText`）+ 邮箱占用拦截；<br>3. 挂载 `inviteRoutes`（公共查验/注册 + IP 限流 + 班长/管理员管理接口）；<br>4. 挂载 `/staff/teachers/:id/activate` 与 `/staff/teachers/:id/inactive`，移除 `POST /monitor/teachers`。 |
| **Worker** | `dream-worker` 周期任务 | 核查 `findResigningDueByDate` 与周一自动续费仅匹配 `ACTIVE`/`RESIGNING`，天然排除 `INACTIVE` 老师，无需新增 Cron 任务。 |
| **Frontend** | `RegisterView.vue`、`AccountInviteManagementView.vue`、`TeacherDirectoryView.vue`、`TeacherCardView.vue`、`TeacherFormView.vue`、`CalendarView.vue`、`classBoard.ts`、`staff.ts`、`i18n/index.ts`、Teacher Workspace 壳层 | 详见 §4.8 前端核心设计。 |

---

### 4.8 前端核心设计 (100% Tailwind + 复用 `components/ui/*`)

1. **`RegisterView.vue`（双轨注册与 `?inv=<token>` 防丢暂存）**：
   - **暂存、地址栏回写与逃生出口**：
     - `onMounted` 读取 `route.query.inv`；若存在则写入 `sessionStorage.setItem('dream_pending_invite_token', token)`；
     - 若 URL 无 `inv` 但 `sessionStorage` 有值，自动恢复受邀态并同步通过 **`router.replace({ query: { ...route.query, inv: savedToken } })`** 将 `?inv=` 写回地址栏（确保外教在微信内置浏览器误切后再点“在默认浏览器打开”也能完整带走邀请码）；
     - 受邀顶部提示条右侧提供轻量文字出口 **`[ 改用普通注册 ]`**，点击后清空 `sessionStorage` 并移除 URL `inv` 参数切回自由注册（防止误点他人邀请链接后被锁死在受邀态）。
   - **自动清空时机**：① 邀请注册成功；② 后端查验返回 `USED` / `REVOKED` / `404`；③ 用户点击 `[ 改用普通注册 ]`；④ 用户关闭浏览器标签页（`sessionStorage` 天然生命周期）。
   - **老师默认英文**：查验返回 `targetRoleHint === 'teacher'` 时，首次加载自动调用 `setLocale('en-US')`（若用户随后手动切换语言则尊重用户选择，不再覆盖）。
   - **前置图形验证码**：页面挂载即拉取并展示图形验证码组件（不再等 `CAPTCHA_REQUIRED` 报错后再展开），点击 `[ 发送验证码 ]` 前校验图形码非空，发送失败或码错自动刷新图片。
   - **提交分流**：存在有效 `inviteToken` 时调用 `POST /api/dream/v1/public/invites/:token/register`；否则调用 `POST /api/auth/v1/signup`。链接 `USED` / `REVOKED` 时顶部渲染温和引导卡片与 `[ 前往登录 ]` 按钮，禁用注册提交。

2. **新增独立二级页 `AccountInviteManagementView.vue`（路由：`/admin/invites` & `/monitor/invites`）**：
   - 遵循 M0 标准 `56–64px` 顶栏（`< 返回` + 标题「账号开通管理」+ 右侧 `[ + 生成邀请链接 ]` 主按钮），**100% Tailwind CSS**，弹窗与输入框全部复用 `DreamModal`、`DreamFormInput`、`DreamButton`、`DreamCard`、`DreamEmptyState`（严禁手写 `fixed inset-0` 或 `<style>` 块）。
   - **筛选与搜索**：顶部单级分段器 `[ 待注册 ]`（`UNUSED`）/ `[ 已注册 ]`（`USED`）/ `[ 全部 ]`（含 `UNUSED` / `USED` / **`REVOKED` 已作废记录归入 `[ 全部 ]` 展示**）+ 300ms 防抖搜索框（按内部备注或已注册邮箱搜索），走模式 C 服务端分页（20 条/页）。
   - **新建弹窗与双语话术一键复制**：选择目标身份（家长 / 老师，支持 URL Query `?preset=teacher` 预选）+ 必填内部备注（1–50 字）；提交成功后原地切换为交付视图，展示链接与 **`[ 一键复制邀请指引 ]`**（家长默认中文话术、外教默认英文话术，话术中**绝不拼接 `internal_note`**）。
   - **卡片交互**：
     - 醒目展示 `internal_note`（附编辑图标唤起 `DreamModal` 编辑备注，隔离 `modalError` / `fieldErrors` via `parseApiFormError`）；
     - `UNUSED` 行提供 `[ 复制链接 ]` 与 `[ 作废链接 ]`（二次确认弹窗）；
     - `USED` 行回显 `registeredEmail`、`registeredNickname` 与 `[ 复制邮箱 ]` 按钮；若 `teacherProfileId` 非空，额外提供 `[ 前往完善老师档案 › ]` 直达 M1B 对应老师详情/编辑页。

3. **M1B 班长/管理员端与外教端体验更新**：
   - `TeacherDirectoryView.vue`：班长端顶栏取消无邮箱建草稿，改为 **`[ + 邀请新老师 ]`**（冻结态禁用），直达 `/monitor/invites?preset=teacher`（或共源弹窗）；管理员端同时保留 `[ + 邀请新老师 ]` 与 `[ + 录入新老师 ]`。分段筛选器与卡片状态徽章全面替换 `PENDING_BIND → INACTIVE`（展示 `未启用`；未设价位时展示 `待设价位`）。
   - `TeacherCardView.vue` & `TeacherFormView.vue`：针对 `status === 'INACTIVE'` 档案，负责班长（非冻结）与管理员均可见并操作 **`[ 启用并上架 ]`**（点击调用 `POST /staff/teachers/:id/activate`，若返回 `missingFields` 则高亮对应缺失项并引导补全）与 **`[ 删除未启用档案 ]`**（二次确认弹窗后调用 `DELETE /staff/teachers/:id/inactive`）。
   - **外教端 `INACTIVE` 横幅**：当 `authStore.meContext?.teacherProfile?.status === 'INACTIVE'` 时，在老师工作台顶部常驻一条柔和的英文提示横幅（如 `"Your teacher profile is being finalized by your coordinator. Once activated, your schedule will open for bookings."`），不阻塞外教预览名片或查看常规可约时段页。

---

## 5. 安全考量 (Security Considerations · 对齐 `TDD_STANDARDS.md` §3)

1. **IDOR 物理隔离**：
   - `POST /staff/invites`、`GET /staff/invites`、`PATCH /staff/invites/:id/note`、`POST /staff/invites/:id/revoke` 均从已验签 JWT 取 `request.user.id`，班长查询与写操作在 SQL/Service 层强制校验 `created_by_account_id = actorAccountId`；
   - `POST /staff/teachers/:id/activate` 与 `DELETE /staff/teachers/:id/inactive` 对班长角色强制校验 `teacher.monitorProfileId === callerMonitorProfile.id` 且班长未处于交接冻结期。
2. **内部备注 (`internal_note`) 物理不泄露**：
   - `GET /public/invites/:token` 的 Mapper 查询与响应 DTO 严禁选择或序列化 `internal_note`；前端复制给用户的双语话术严禁插入 `internal_note`。
3. **高危操作二次验活（策略 B）**：
   - 生成/修改/作废邀请链接、启用上架老师、删除未启用老师档案均挂载 `verifyActiveAccount` 中间件，实时校验操作人账号未封禁。
4. **防枚举、防撞库与防并发双抢**：
   - `invite_token` 采用 192-bit 加密随机串（`base64url` 32 字符）；公开查验与注册接口基于 `CacheServiceFactory` 实施 IP 级速率限制（查验 `60 req/min/IP`、注册 `10 req/min/IP`，超限返回 `429 RATE_LIMIT_EXCEEDED`）；
   - `send-code` (`signup`) 强制图形验证码校验 + `CacheServiceFactory` 一次性防重放核销键 `captcha_used:${sha256(captchaId)}`（TTL `65s`），核销后从请求体剥离 `captchaId`/`captchaText`，彻底阻断 60s 窗口内复用验证码轰炸邮箱；
   - 邀请注册采用三阶段两短事务原子租约（`claiming_token` + `claiming_expires_at` 30s），无 PG 连接池嵌套借用死锁且严格保证单次消费。
5. **敏感信息与日志脱敏**：
   - 所有遥测与错误日志（含 `INVITE_REGISTER_POST_SIGNUP_COMMIT_FAILED`）严禁打印 `password`、`verificationCode`、`invite_token` 明文（仅记录 `inviteId` 与脱敏邮箱）。
6. **账号反查接口权限守卫**：
   - 既有的 `POST /admin/teachers/lookup` 继续严格维持 `requireRole('admin')`，班长侧不开放任何邮箱反查能力。

---

## 6. 风险与缓解措施 (Risks & Mitigations)

| 风险项 | 影响 | 概率 | 缓解与兜底方案 |
| :--- | :---: | :---: | :--- |
| **R1：跨库半成功（`auth.users` 已提交但 `dream` 事务失败）** | 高 | 极低 | 同请求内执行 1 次幂等补偿尝试（`FOR UPDATE` 校验仍 `UNUSED` 后补写回写与建档）；若仍失败输出 `CRITICAL` 告警并附 `traceId` + `createdAccountId`，支持运维/管理员安全核销与补建，绝不产生重复账号。 |
| **R2：同一邀请链接高并发双抢或 PG 连接池嵌套死锁** | 高 | 中 | 采用三阶段两短事务原子租约（阶段 1 `UPDATE ... RETURNING` 30s 占位后立即释放连接；阶段 2 事务外调用 `inviteAuthService.signup`；阶段 3 短事务落盘），并发后者立返 `409 INVITE_LINK_IN_PROGRESS` / `ALREADY_USED`，零连接嵌套借用。 |
| **R3：`migration_v029` 存量 `account_id IS NULL` 误删或阻塞 `SET NOT NULL`** | 高 | 低 | 迁移前提供只读核查 SQL；迁移脚本采用 **Fail-Closed**：只要存在任何活跃 `account_id IS NULL` 草稿直接 `RAISE EXCEPTION` 阻断（严禁静默软删活跃业务数据），待人工补绑或显式手动软删后再重跑；已软删历史草稿自动回填归档占位符后再加 `NOT NULL`。 |
| **R4：自由注册发码前置图形码与无 Redis 多实例缓存边界** | 中 | 中 | 图形码内联展示、点击一键刷新兼顾转化；本期生产不启用 Redis，`captcha_used` 与公开接口 IP 限流在 SCF 单实例内存生效，跨实例最终防线由 `auth-core` 基于 PostgreSQL 的 60s 冷却与每日发码上限兜底，未来开启 `CACHE_DRIVER=redis` 零代码改造平滑升级。 |
| **R5：邀请链接创建班长在受邀老师注册前被冻结或离职** | 中 | 低 | 注册提交瞬间同事务实时复检 `created_by_monitor_id` 是否在职且非冻结，不满足即自动兜底归属 `is_platform_direct = TRUE` 平台直管，避免老师归属失效班长。 |
| **R6：`INACTIVE` 老师意外暴露至家长端或被误排课** | 高 | 低 | `findPublicList`/`findPublicById` 严格限定 `ACTIVE`/`RESIGNING`；`SlotOverrideService`、`CalendarGridService` 与约课/排课 Service 全量加 `INACTIVE` 强阻断，并配套单测与集成测试回归覆盖。 |

---

## 7. 测试策略 (Testing Strategy)

| 测试层级 | 覆盖范围与关键用例 |
| :--- | :--- |
| **单元测试（Jest + DI `mockDb`）** | 1. `RegistrationInviteLinkMapper`（创建、token 锁查询、分页搜索、班长范围隔离、作废）；<br>2. `InviteLinkService`（冻结班长拦截、非本人作废拦截、`REVOKED` 改备注拦截）；<br>3. `InviteRegistrationOrchestrator`（家长/老师注册成功、并发二次消费拦截、创建班长已冻结自动兜底平台直管、`authSignup` 成功后 `dream` 事务失败触发补偿与告警）；<br>4. `TeacherService`（`activateInactiveTeacher` 缺字段校验/成功上架/写日志、`deleteInactiveTeacher` 有排课阻断/零记录软删、禁止非负责班长操作）；<br>5. `TeacherProfileMapper` & `IdentityContextService`（`INACTIVE` 纳入角色缓存、M0A 注销拦截、家长端公开列表排除）；<br>6. `authBodyPolicyHook`（`send-code` 缺图形码/错图形码/已占用邮箱阻断不发码、`allow_register=false` 时有效 `inviteToken` 放行）。 |
| **集成测试（Backend Routes）** | 1. `GET /public/invites/:token` 响应体断言**不含 `internalNote`**；<br>2. `POST /public/invites/:token/register` 并发 2 路同 token 请求，断言恰好 1 成功 + 1 `409 INVITE_LINK_ALREADY_USED`；<br>3. `POST /staff/teachers/:id/activate` & `DELETE /staff/teachers/:id/inactive` 权责矩阵（管理员 / 负责班长 / 冻结班长 / 跨组班长 / 老师 / 家长）。 |
| **前端校验与 E2E / UI 审计** | 1. `RegisterView.vue`：`?inv=` 写入 `sessionStorage`、切登录/刷新后恢复、老师自动切 `en-US`、注册成功与失效后清空；<br>2. `AccountInviteManagementView.vue`：筛选（含 `REVOKED` 归入 `[ 全部 ]`）/防抖搜索/分页/新建复制话术/改备注/作废/老师直达补全；<br>3. M1B 列表/详情 `INACTIVE` 启用与清理闭环；<br>4. 强制通过 `npm run audit:ui --workspace=@topeetop/dream-frontend`（零手写 CSS、零视图内 `fixed inset-0`）。 |
| **既有 `PENDING_BIND` 测试迁移（7 处必改）** | 须同步替换 `PENDING_BIND → INACTIVE` 并补齐回归断言的 7 个既有测试文件：<br>• `dream-core/tests/unit/TeacherFullDayFold.test.ts`<br>• `dream-core/tests/unit/M1bPriceTierBindGuards.test.ts`<br>• `dream-core/tests/unit/M1bStaffServices.test.ts`<br>• `dream-backend/tests/schedulingAttendanceQueryAdapters.test.ts`<br>• `dream-backend/tests/m1bStaff.test.ts`<br>• `dream-frontend/tests/m1cM1eUi.test.ts`<br>• `dream-frontend/tests/calendarFoldState.test.ts` |

---

## 8. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 8.1 关键遥测与告警指标（`@topeetop/telemetry-core`）

- `INVITE_LINK_CREATED` / `INVITE_LINK_REVOKED` / `INVITE_REGISTER_SUCCEEDED`（带 `targetRoleHint`、`trace_id`）；
- `SEND_CODE_BLOCKED_CAPTCHA` / `SEND_CODE_BLOCKED_EMAIL_EXISTS`（观测恶意发码拦截量）；
- **`INVITE_REGISTER_POST_SIGNUP_COMMIT_FAILED`**（**P1 立即告警**：跨库半成功且补偿失败，附 `trace_id`、`inviteId`、`createdAccountId`）；
- `TEACHER_ACTIVATED` / `TEACHER_INACTIVE_DELETED`（观测老师入驻转化与未入职清理漏斗）。

### 8.2 回滚预案

1. **应用层快速回滚**：若新接口出现严重异常，可先行回滚 `dream-backend` 与 `dream-frontend` 至上一版本镜像；`dream.registration_invite_links` 为纯增量新表，不影响旧版应用运行。
2. **数据库回滚策略（仅当无新 `INACTIVE` 数据依赖或需紧急退回时）**：
   - 将 `dream.teacher_profiles` 约束 `chk_teacher_status` 临时扩回 `('INACTIVE', 'PENDING_BIND', 'ACTIVE', 'ON_LEAVE', 'RESIGNING', 'RESIGNED')` 并放宽 `account_id DROP NOT NULL`；
   - **严禁 `DROP TABLE dream.registration_invite_links`**，保留已生成的邀请台账数据以备排查与再次发布。

---

## 9. 分阶段 SDD 实施计划 (Implementation Plan)

严格遵循 `AGENTS.md` §3（所有 `.ts`/`.vue`/`.sql` 改动走 `subagent-driven-development`，每阶段 1 实施子代理 + 1 独立 Reviewer 复核）：

| 阶段 | 范围与交付物 | 依赖 | 验收门禁 |
| :--- | :--- | :---: | :--- |
| **Phase 1：DB 迁移与 Core 数据层** | `migration_v029_invite_links_and_teacher_inactive.sql`、`schema.sql`、`teacherProfile.types.ts`、`TeacherProfileMapper.ts`、`RegistrationInviteLinkMapper.ts` 及单测 | — | 本地库执行迁移 + `npm test --workspace=@topeetop/dream-core` + `npm run build --workspace=@topeetop/dream-core` |
| **Phase 2：Core 业务服务与状态机改造** | `InviteLinkService`、`InviteRegistrationOrchestrator`、`TeacherService`（启用/删除 `INACTIVE`、移除无账号草稿）、`IdentityContextService`、`SlotOverrideService`/`CalendarGridService` 排课阻断及单测 | Phase 1 | `npm test --workspace=@topeetop/dream-core` + `npm run build --workspace=@topeetop/dream-core` |
| **Phase 3：Backend 路由与 `send-code` 加固** | `authCore.plugin.ts`、`authBodyPolicy.ts`、`invite.routes.ts`、`InviteController.ts`、`staff.routes.ts`、`StaffController.ts` 及集成测试 | Phase 2 | `npm test --workspace=@topeetop/dream-backend` + `npm run build --workspace=@topeetop/dream-backend` + `npm run core:check` |
| **Phase 4：Frontend 多端 UI 落地** | `RegisterView.vue`、`AccountInviteManagementView.vue`、M1B 列表/详情/表单 `INACTIVE` 改造、外教端 `INACTIVE` 横幅、路由与 `i18n/index.ts` | Phase 3 | `npm run build --workspace=@topeetop/dream-frontend` + `npm run audit:ui --workspace=@topeetop/dream-frontend` |
| **Phase 5：全链路联调与发布准备** | 本地库迁移核验、双语端到端联调、释放本地端口、合规自检 | Phase 4 | 全包 build/test 通过 + `npm run docs:check` |

---

## 10. 本地架构规范对齐自检表

| 检查项 | 规范依据 | 状态 | 落地说明 |
| :--- | :--- | :---: | :--- |
| 前置 Docs First（对齐已评审 PRD） | `TDD_STANDARDS.md` §1 | ✅ | 100% 对齐 `m0a_auth_and_account.md` 与 `m1b_teacher_profile.md` 全部 AC，零自发明规则 |
| Web 框架与校验（Fastify + Zod） | `TDD_STANDARDS.md` §2 | ✅ | 所有新增公开与管理接口均声明 Zod 入参契约并 Fail-Fast 校验 |
| 数据库访问与连接池红线 | `TDD_STANDARDS.md` §2 / `CODING_STANDARDS.md` §2–§3 | ✅ | 显式 `dream.` 前缀、12 位 `VARCHAR(12)` 短 ID、一表一 Mapper 继承 `BaseMapper` + DI `DatabaseService`，零自建连接池 |
| 零修改 `@topeetop/auth-core` 与角色解耦 | `TDD_STANDARDS.md` §2 | ✅ | 邀请编排通过 `AuthSignupPort` 复用 `authService.signup`，`send-code` 加固落于宿主 `preValidation` 钩子；业务身份纯由本地表解析 |
| 服务端缓存规范（无定时器整点分钟） | `TDD_STANDARDS.md` §2 | ✅ | 复用 `IdentityContextService` 整点分钟单飞缓存 + 写后 `invalidateAccounts`，零 `setInterval` |
| 列表实现选型（A/B/C/D 明确声明） | `TDD_STANDARDS.md` §2.1 | ✅ | 账号开通管理列表明确采用模式 C（服务端分页 + SQL 筛选搜索 + 300ms 防抖）；M1B 列表沿用模式 A |
| IDOR 与高危操作二次验活 | `TDD_STANDARDS.md` §3.1–§3.2 | ✅ | 班长范围 SQL 物理隔离、冻结态阻断、高危写接口全量挂 `verifyActiveAccount` |
| **并发防线与敏感信息隔离** | `TDD_STANDARDS.md` §3.3 / §3.5 | ✅ | 邀请注册采用三阶段两短事务原子租约防双抢且零连接池嵌套；`send-code` 图形码经 `CacheServiceFactory` 防重放核销；`GET /public/invites/:token` 严禁透传 `internal_note`；日志零明文密钥/密码/令牌 |
| DB 迁移版本号与落库核查 SQL | `TDD_STANDARDS.md` §3.8 | ✅ | 明确 `migration_v029_invite_links_and_teacher_inactive.sql` 及存量 `PENDING_BIND` 核查与安全收口策略 |
| 前端 100% Tailwind + 复用 UI 组件 + 报错隔离 | `TDD_STANDARDS.md` §2 / §3.9 | ✅ | 禁用 `<style>` 与 `fixed inset-0`，弹窗复用 `DreamModal` / `DreamFormInput` + `parseApiFormError` |
| 文档版权头与 `docs:check` | `AGENTS.md` §3 | ✅ | 顶部含标准版权头，收尾运行 `npm run docs:check` 校验 |
