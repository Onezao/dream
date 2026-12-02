# 技术设计文档 (TDD) — M4：极简消息提醒与关键邮件通知

> **文档状态**: ✅ 已评审定稿 (Approved - 完成红队审查与全部跨模块决策闭环，2026-12-01)
> **创建日期**: 2026-12-01（红队修复：`dream.notifications` 新增 `dispatch_state`/`send_email`/`email_subject_*` 闭合 COMMIT→flush 崩溃丢信并增设 5m 对账扫描；统一 `M4NotificationPort` + `isReady()` 契约；拆分 `notificationRetentionCleanup.job.ts` 解耦 M3A `dailyMaintenanceCleanup`；纠偏收件邮箱走 `AuthAccountPort` + `@topeetop/notification-core` Brevo 通道；钉死 `dedup_key` 锚点格式、`flushPostCommit` 幂等、小写 `sha256`、`GROUP_MASTER` 5 视角归并及 UTC+8 清理口径）
> **所属架构文档**: [docs/TECHNICAL_MODULE_ARCHITECTURE.md](../TECHNICAL_MODULE_ARCHITECTURE.md) 第 11 项（`1 : 1` 独立 TDD）
> **覆盖范围**: [M4 极简消息提醒与关键邮件通知](../prd/m4_notification.md)
> **关联基线规范**:
> - [工程与编码规范 (CODING_STANDARDS.md)](../CODING_STANDARDS.md)
> - [核心业务规则与财务分账规约 (BUSINESS_RULES.md)](../BUSINESS_RULES.md)
> - [TDD 编写与技术选型规范 (TDD_STANDARDS.md)](../TDD_STANDARDS.md)
> - [UI 视觉与设计系统 (DESIGN.md)](../../DESIGN.md)
> - [全局统一术语表 (GLOSSARY.md)](../GLOSSARY.md)
> - 专项与前序依赖 TDD：[M0/M4 实时角标与 SSE 专项](./m0_m4_realtime_badges_and_sse.md)、[M0A 认证与账号](./m0a_auth_and_roles.md)、[M0 工作台壳层](./m0_workspace_shell.md)

---

## 1. 上下文与业务背景 (Context)

M4 是全平台各业务模块（`M0A`、`M1A`–`M1C`、`M2A`–`M2B`、`M3A`–`M3D`、`M5A`–`M5B`）共用的**双通道消息通知底座**：

1. **端内站内提醒（`dream.notifications` · SSOT）**：
   - 统一承载全站顶栏 🔔 未读计数与单页面【消息中心】，按 `接收业务视角`（`PARENT` / `TEACHER` / `MONITOR` / `GROUP_MASTER` / `ADMIN`）严格隔离视角微徽标、双语语序与脱敏口径；
   - 仅设 **三种语义卡面**（`URGENT_RED` 浅红紧急卡、`WARNING_YELLOW` 浅黄提醒卡、`NEUTRAL` 中性卡），彻底废除数字等级（Level 1/2/3）与独立二级详情页；支持原地手风琴展开 `200ms` 自动已读降噪、单卡 `[ 标为未读 ]` 回退、以及顶栏 `[ 全部标为已读 ]`（含浅红卡防误触确认）。
2. **关键邮件即时投递（TaskRelay 异步托管 + `@topeetop/notification-core` Brevo 通道）**：
   - 收件邮箱通过 **`AuthAccountPort`** 从 `auth-core`（`UserProvider`）实时解析目标账号当前绑定 Email（`dream` 库内无 `accounts` 表；换绑即时生效）；
   - 严格实行“业务显式触发即时投递、无 30 分钟未读自动补发、无 SMS/公众号”。
3. **与 [M0/M4 SSE 专项](./m0_m4_realtime_badges_and_sse.md) 的清晰分工**：
   - `m0_m4_realtime_badges_and_sse.md` 已锁定 `@topeetop/notification-core` + `notification.messages` 作为纯轻量变更信令总线（60s 短连接 + `home-badges` 权威聚合）；
   - 本 TDD 聚焦 **`dream.notifications` 业务主表 DDL、双通道发信与防重引擎、双语脱敏与视角渲染、失效/越权降级导航、TaskRelay 异步邮件投递及 90/180 天定期物理清理**。

---

## 2. 问题定义 (Problem Statement)

在设计与落地 M4 时，需要解决以下 5 个关键工程问题：

1. **混合原子性与“零幽灵 + At-Least-Once”通知**：业务操作若在事务末尾回滚，绝不能产生站内提醒或外发邮件。因此，**站内提醒与邮件意图快照（`dispatch_state='PENDING_DISPATCH'`）同事务落盘 `dream.notifications`**，`flushPostCommit` 在主事务 `COMMIT` 成功后立即派发 SSE 信令与 TaskRelay 邮件并推进 `DISPATCHED`；若在 `COMMIT` 与 `flushPostCommit` 之间发生进程崩溃或漏调 flush，由 `dream-worker` 每 5 分钟对账扫描兜底补发（§4.7），消除关键邮件静默丢失窗口。
2. **两道独立防重机制**：① 基于显式单调 `dedup_key`（须包含事件/周期唯一锚点，180 天留存期长效幂等）；② 无 `dedup_key` 时针对同 `(recipient_account_id, business_view, controlled_tag, content_hash)` 的 `60 秒` 滑动窗口防连点（不阻塞主事务）。
3. **同自然人多身份兼任的视角隔离与双语脱敏**：例如兼任家长与老师的账号共享唯一顶栏铃铛和唯一绑定 Email，但发往 `TEACHER` 视角的通知必须**英文在前、中文在后，且零积分/金额/中文小名**；发往 `PARENT` 视角的通知必须**中文在前、英文在后**，且小班通知严禁透出同班同学/人数/学费；M0 首页「自家信息流」仅聚合 `business_view = 'PARENT'` 未读卡。
4. **跳转目标失效与权限变更的优雅降级**：通知记录在 90/180 天留存期内全字段只读不可篡改。当原关联课次被取消或接收方事后被撤职/离职时，点击卡片右下角快捷跳转链接不得报错或白屏，须由前端与后端共同完成温和降级或权限拦截。
5. **90/180 天留存清理与高频列表性能**：`dream.notifications` 需支撑按 `未读高优（浅红 -> 浅黄 -> 中性）置顶 + created_at DESC` 的 90 天窗口 20 条/页高速分页，并由 `dream-worker` 每日定时安全清理已读满 90 天及全部满 180 天的历史记录。

---

## 3. 设计范围 (Scope)

### 3.1 范围内 (In Scope)
- **数据库迁移 (`db-schema/migrations/migration_v013_m4_notification_center.sql`)**：
  - 新建 `dream.notifications` 主表及高优先级置顶排序索引、防重索引与 90/180 天清理索引。
- **`dream-core` 领域层与数据层 (`dream-core/src/modules/notification/`)**：
  - `NotificationMapper`（继承 `BaseMapper`，支持 DI `DatabaseService`）；
  - `NotificationCenterService`（实现并暴露供 M1/M2/M3/M5/M0A 调用的 `M4NotificationPort`：同事务写站内提醒 + 防重校验 + 事务后异步投递 SSE 信令与邮件任务；以及收信查询、手风琴展开已读、标为未读、全部标为已读）；
  - `ControlledTagRegistry`（对齐 `GLOSSARY.md §4.1` 受控业务标签字典，运行时强校验禁用自由造词）。
- **`dream-backend` API 路由与控制器 (`notifications.routes.ts`)**：
  - `GET /api/dream/v1/notifications`（90 天窗口、全部/未读筛选、20 条/页、高优置顶）；
  - `POST /api/dream/v1/notifications/:id/read`、`POST /api/dream/v1/notifications/:id/unread`、`POST /api/dream/v1/notifications/read-all`；
  - 跳转目标有效性/权限预检降级逻辑。
- **`dream-worker` TaskRelay 任务**：
  - `POST /internal/jobs/send-notification-email`（由 `TaskRelayClient.createTask` `RUN_ONCE` + 幂等键 `notif-email-${notificationId}` 异步派发，复用 `@topeetop/notification-core` `NotificationManager` `brevo` 通道发送）；
  - `notificationDispatchSweep.job.ts`（`*/5 * * * *` 扫描超过 2 分钟仍为 `PENDING_DISPATCH` 的通知补发 SSE 信令与邮件，闭合 COMMIT→flush 崩溃窗口）；
  - `notificationCleanup.job.ts`（既有任务，每日 `03:00` 清理 `notification.messages(7d)`）+ **`notificationRetentionCleanup.job.ts`**（独立任务，每日 `03:50 UTC+8` 清理 `dream.notifications` 90/180 天过期记录，与 M3A `dailyMaintenanceCleanup.job.ts` 物理隔离）。
- **`dream-frontend` UI 页面与组件**：
  - `/notifications` 单页面【消息中心】（筛选胶囊 `[ 全部 ] | [ 未读 (N) ]`、三种卡面 + 无障碍微图形圆点、手风琴展开 200ms 已读降噪、单卡 `[ 标为未读 ]`、顶栏 `[ 全部标为已读 ]` 浅红二次确认、目标失效/无权温和提示）。

### 3.2 范围外 (Out of Scope)
- SSE 长/短连接握手、`notification.messages` 队列机制及 `GET /api/dream/v1/me/home-badges` 聚合接口（已归口 [M0/M4 SSE 专项](./m0_m4_realtime_badges_and_sse.md)）。
- 手机短信（SMS）、微信公众号模板消息、30 分钟未读补发邮件及跨模块延迟合并队列（PRD 明确不做）。
- 各业务模块具体文案拼装逻辑（由各触发方在调用 `M4NotificationPort` 前按双语脱敏规范完成摘要合并与传入）。

---

## 4. 系统架构与核心技术设计 (Architecture & Core Design)

### 4.1 无环依赖架构与 `M4NotificationPort` 契约（全平台统一端口名）

`dream-core/src/modules/notification/` 处于底层支撑位置（仅依赖 `shared/` 与 `identity/` `AuthAccountPort`），向上为 `orders/`（替代原草案名 `NotificationDispatchPort`）、`scheduling/`、`attendance/`、`classes/`、`settlement/` 及 `workflows/` 提供统一 **`M4NotificationPort`**：

```mermaid
flowchart LR
    subgraph Upstream["上游业务模块 (M0A / M1 / M2 / M3 / M5)"]
        BizTx["业务 Service (持有 PoolClient)"]
    end

    subgraph CoreM4["dream-core/src/modules/notification (M4)"]
        Port["M4NotificationPort (+ isReady)"]
        Svc["NotificationCenterService"]
        TagReg["ControlledTagRegistry (GLOSSARY §4.1)"]
        Mapper["NotificationMapper (dream.notifications · 含 dispatch_state)"]
    end

    subgraph AsyncInfra["事务后异步底座 & 对账兜底"]
        SseOutbox["notification.messages (SSE 信令)"]
        TaskRelay["TaskRelay RUN_ONCE (send-notification-email)"]
        Sweeper["Worker 5m 对账扫描 (PENDING_DISPATCH 兜底)"]
        MailProvider["@topeetop/notification-core (Brevo) + AuthAccountPort (auth-core Email)"]
    end

    BizTx -- "1. 同事务写入站内提醒 (PENDING_DISPATCH)" --> Port
    Port --> Svc
    Svc --> TagReg
    Svc --> Mapper
    BizTx -- "2. COMMIT 后幂等调用 flushPostCommit" --> Svc
    Svc -. "写轻信令" .-> SseOutbox
    Svc -. "createTask (幂等键: notif-email-id)" .-> TaskRelay
    Sweeper -. "扫描 >2m PENDING 补发" .-> SseOutbox
    Sweeper -. "createTask 补发" .-> TaskRelay
    TaskRelay -. "AuthAccountPort.findByIds" .-> MailProvider
```

**`M4NotificationPort` 标准接口契约**：
```typescript
export type BusinessView = 'PARENT' | 'TEACHER' | 'MONITOR' | 'GROUP_MASTER' | 'ADMIN';
export type CardSurface = 'URGENT_RED' | 'WARNING_YELLOW' | 'NEUTRAL';

/** M4 短生命周期派发句柄：仅在同一次请求/批处理执行上下文 COMMIT 后立刻传入 flushPostCommit，禁止跨进程序列化 */
export interface PreparedDispatchHandle {
  readonly notificationIds: string[];
  readonly emailPayloads: Array<{ notificationId: string; recipientAccountId: string }>;
  flushed: boolean; // 内存级防重护栏（数据库 dispatch_state + TaskRelay 幂等键提供持久化幂等）
}

export interface NotificationDispatchItem {
  recipientAccountId: string;
  businessView: BusinessView;
  controlledTag: ControlledNotificationTag; // 严格受控于 GLOSSARY §4.1 字典
  cardSurface: CardSurface;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  bodyZh: string;
  bodyEn: string;
  actionLabelZh?: string;
  actionLabelEn?: string;
  actionTargetRoute?: string;   // 纯前端定位路由，无写入副作用
  targetEntityType?: string;    // 如 'COURSE_ORDER' | 'TIMESLOT' | 'TRANSFER_ORDER'
  targetEntityId?: string;
  /** 须严格遵循 `{EVENT_TYPE}:{ENTITY_ID}:{MONOTONIC_ANCHOR}`（含周期/批次/变更单号，禁止无锚点复用） */
  dedupKey?: string;
  sendEmail: boolean;           // 是否同时触发关键邮件即时投递
  emailSubjectEn?: string;
  emailSubjectZh?: string;
}

export interface M4NotificationPort {
  /** 过渡期守卫探针：M4 migration_v013 落地与真实适配器挂载后返回 true；未就绪桩见 §9 #3 */
  isReady(): boolean;

  /** 同事务写入站内提醒（dispatch_state='PENDING_DISPATCH'，跳过防重命中项），返回待提交后异步投递的任务句柄 */
  enqueueInTx(client: PoolClient, items: NotificationDispatchItem[]): Promise<PreparedDispatchHandle>;

  /** 仅在主事务 COMMIT 成功后于同一执行上下文幂等调用：触发 SSE + TaskRelay 邮件并更新 dispatch_state='DISPATCHED' */
  flushPostCommit(handle: PreparedDispatchHandle): Promise<void>;
}
```

---

### 4.2 状态机与混合原子性时序图 (State Machine & Sequence Diagrams)

#### 4.2.1 `dream.notifications` 生命周期状态机（M4 SSOT）

```mermaid
stateDiagram-v2
    [*] --> UNREAD: 业务主事务提交成功同步落盘(零幽灵/防重 · 红点+1)
    UNREAD --> READ: 点击展开单卡 或 点击全部标为已读(200ms降噪 · 红点-1)
    READ --> UNREAD: 仅展开态底栏点击标为未读(恢复原警示卡面 · 红点+1)
    READ --> PURGED: 已读满90天定期物理清理
    UNREAD --> PURGED: 全部消息满180天硬上限物理清理
    PURGED --> [*]
```

#### 4.2.2 混合原子性时序图（零幽灵通知 + 事务后异步信令与邮件）

```mermaid
sequenceDiagram
    autonumber
    actor Caller as 上游业务 Service
    participant DB as PostgreSQL (executeTx)
    participant M4 as NotificationCenterService
    participant SSE as notification.messages
    participant TR as TaskRelay (RUN_ONCE)
    participant Worker as dream-worker Email Job

    Caller->>DB: BEGIN TX (执行排课/请假/确认收款等核心逻辑)
    Caller->>M4: enqueueInTx(client, items[])
    M4->>DB: 校验 dedup_key 与 60 秒内容哈希防重窗口
    alt 业务校验失败或事务回滚
        DB-->>Caller: ROLLBACK (零站内提醒、零信令、零邮件)
    else 未命中防重且业务成功
        M4->>DB: INSERT INTO dream.notifications (..., send_email, email_subject_*, dispatch_state='PENDING_DISPATCH') RETURNING id
        Caller->>DB: COMMIT TX
        Caller->>M4: flushPostCommit(handle) (幂等)
        par 并行异步投递 (<=1m，失败不回滚主业务)
            M4->>SSE: NotificationManager.createMessage(recipientAccountId, { type: 'BADGE_SYNC' })
        and sendEmail == true
            M4->>TR: TaskRelayClient.createTask('send-notification-email', { notificationId, idempotencyKey: 'notif-email-' + id })
            TR->>Worker: POST /internal/jobs/send-notification-email
            Worker->>DB: 读 dream.notifications + AuthAccountPort.findByIds([recipientAccountId]) 取绑定 Email
            Worker->>Worker: 调用 NotificationManager.sendEmail (Brevo) 发送并由 TaskRelay 托管重试
        end
        M4->>DB: UPDATE dream.notifications SET dispatch_state='DISPATCHED', dispatched_at=NOW() WHERE id = ANY($1) AND dispatch_state='PENDING_DISPATCH'
        Note over TR,Worker: 若 COMMIT 后未走到 flushPostCommit (崩溃/漏调)，<br/>notificationDispatchSweep.job.ts (*/5) 补发并置 DISPATCHED
    end
```

---

### 4.3 核心算法与合规规则 (Core Algorithms & Compliance)

#### 4.3.1 两道独立防重与幂等投递算法 (`NotificationCenterService`)
> **时间尺度明晰**：第一道为**长效业务幂等（180 天留存期内有效）**，依赖调用方提供单调锚点；第二道为**60 秒短期防连点滑动窗口**（仅在未传 `dedupKey` 时启用），二者职责完全不同、绝不可混用。

1. **第一道 — 显式单调 `dedup_key` 长效幂等**：
   - `dedupKey` 契约硬规定必须符合 **`{EVENT_TYPE}:{ENTITY_ID}:{MONOTONIC_ANCHOR}`**（如 `RENEWAL_T24H:${orderId}:${cycleAnchor}`、`CLASS_LESSON_CHANGE:${classId}:${batchId}`、`TS_SUB:${timeslotId}:${subTaskId}`），**严禁传入无单调锚点的裸键**（如 `LESSON_CHANGE:${classId}` 会导致同班第二次排课变更被永久吞掉）；`enqueueInTx` 运行时检验至少含两段分隔 `:`（或受控前缀 + 锚点）以拦截明显裸键；
   - 写入执行 `INSERT ... ON CONFLICT (recipient_account_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING`；命中则跳过本次站内提醒与邮件触发。
2. **第二道 — 60 秒内容哈希滑动防重窗口**：
   - 仅当未传 `dedupKey` 时触发，服务端严格以 **`sha256` 小写 64 位十六进制编码（hex digest，64 chars）** 计算 `contentHash = sha256(bodyZh + '|' + bodyEn)`（严禁 base64 或带 `sha256:` 前缀）；
   - 在同一事务内通过局部索引检索：`EXISTS (SELECT 1 FROM dream.notifications WHERE recipient_account_id = $1 AND business_view = $2 AND controlled_tag = $3 AND content_hash = $4 AND created_at >= NOW() - INTERVAL '60 seconds')`；
   - 命中则抑制本次重复写入与邮件触发（仅保留 60 秒内首条）。
3. **`flushPostCommit` 幂等与生命周期约束**：
   - `PreparedDispatchHandle` 严禁跨请求/跨进程持久化，须在同一异步上下文于 `executeTx` 返回后立刻调用 `flushPostCommit(handle)`（推荐封装统一辅助 `runTxAndNotify(db, m4Port, txFn)` 防止调用方遗漏）；
   - 重试或重复调用 `flushPostCommit(handle)` 时，先检查 `handle.flushed` 标志；再按库内 `dispatch_state = 'PENDING_DISPATCH'` 状态先发信/写信令（TaskRelay 邮件传固定幂等键 `notif-email-${notificationId}`，SSE 信令天然幂等覆盖）并条件更新 `WHERE id = ANY($1) AND dispatch_state = 'PENDING_DISPATCH'` 推进至 `'DISPATCHED'`，保证双次调用安全幂等。

#### 4.3.2 视角双语排版、多身份视角归并（`MONITOR` vs `GROUP_MASTER`）与全域脱敏守卫
- **受控业务标签强制校验 (`ControlledTagRegistry`)**：校验 `controlledTag` 必须属于 `GLOSSARY.md §4.1` 枚举集合（如 `LESSON_CHANGE`、`RENEWAL_REMINDER`、`TRANSFER_URGENT`、`SALARY_RECONCILE`、`SUBSTITUTION_NOTICE`、`CLASS_COLLABORATION`、`SYSTEM_SECURITY`），否则抛出 `ApiError(400, 'INVALID_CONTROLLED_TAG')`。
- **发信方 `businessView` 判定规则与顶栏铃铛归并口径**：
  - 同一兼职账号可同时是班长（`MONITOR`）及特定小班主理人（`GROUP_MASTER`）。规定：**涉及小班主理协作/解散/整班变更事件固定发往 `GROUP_MASTER` 视角**（徽标「小班主理」），**涉及 1v1 学员/师资托管/对账转出事件发往 `MONITOR` 视角**（徽标「教务」）；当同一自然人兼任两职时，按事件触发身份严格二选一（同一事件绝不同时向同一账号双发 `MONITOR` + `GROUP_MASTER`），而其顶栏 🔔 与 `/notifications` 列表按 **`recipient_account_id` 统一归并展示**各视角未读总数与卡片，仅 M0 首页「自家孩子提醒」物理过滤 `business_view = 'PARENT'`（对齐 [M0/M4 SSE 专项 §4.3.3](./m0_m4_realtime_badges_and_sse.md)）。
- **双语语序（严格按 `businessView` 判定）**：
  - `businessView === 'TEACHER'`：邮件与卡片展示均强制 **英文段落在前、中文段落在后**（`[bodyEn, bodyZh]`）；
  - `businessView ∈ {'PARENT', 'MONITOR', 'GROUP_MASTER', 'ADMIN'}`：强制 **中文段落在前、英文段落在后**（`[bodyZh, bodyEn]`）。
- **正文结构与脱敏守卫**：
  - 禁止传入 HTML `<table>` 标签或键值块（仅允许自然段落与 `**加粗**`）；
  - 当 `businessView === 'TEACHER'` 时，校验并确保不含货币/积分敏感词模式或中文小名占位符；所有视角正文一经落盘即作为不可变快照，90/180 天内禁止编辑或删除。

#### 4.3.3 高优先级置顶排序与 90 天默认查询窗口
消息中心默认查询 `created_at >= NOW() - INTERVAL '90 days'` 的记录，排序键严格为：
```sql
ORDER BY
  (CASE WHEN read_status = 'UNREAD' THEN 0 ELSE 1 END) ASC,
  (CASE
    WHEN read_status = 'UNREAD' AND card_surface = 'URGENT_RED' THEN 0
    WHEN read_status = 'UNREAD' AND card_surface = 'WARNING_YELLOW' THEN 1
    ELSE 2
  END) ASC,
  created_at DESC
```
即：**全部未读记录置顶，未读内部按「浅红紧急卡 $\rightarrow$ 浅黄提醒卡 $\rightarrow$ 中性卡」分级置顶，同级及已读记录按生成时间倒序**；分页每页固定 `20` 条。

#### 4.3.4 跳转目标失效与权限变更降级算法 (`GET /notifications/:id/resolve-action`)
当用户点击卡片右下角快捷跳转链时（或前端路由守卫协同）：
1. **权限实校验**：检查当前登录账号当前有效角色与权限（例如老师已 `RESIGNED`、班长被撤职或不再管辖目标资源）：
   - 若无权访问目标路由，返回 `{ allowed: false, reasonCode: 'NO_PERMISSION', messageKey: 'notification.fallback.noPermission' }`，前端弹出中性提示「**您当前暂无权限查看该关联内容**」且不跳转、不修改原通知。
2. **目标实体存活校验**：
   - 若关联单据（购课单/清退单/周转账单/周课酬单/小班）仍保留只读快照（如 `CANCELLED`/`ARCHIVED`/`DISMISSED`），返回 `{ allowed: true, route: targetRoute }` 正常进入只读终态详情页；
   - 若关联具体课次 TS 已撤排/取消（无独立详情页），返回 `{ allowed: true, fallbackRoute: '/calendar', fallbackToastKey: 'notification.fallback.targetUpdated' }`，落至对应周课表/默认列表页并展示「**该关联事项已取消或更新**」。

---

### 4.4 API 契约、Zod 校验与标准 ErrorCode (`dream-backend`)

| 路由 (`Prefix: /api/dream/v1`) | 方法 | 权限 | 核心入参 (Zod) & 业务行为 |
| :--- | :---: | :--- | :--- |
| `/notifications` | `GET` | 已登录任意角色 | `?filter(ALL\|UNREAD)&page(>=1)&pageSize(20)`；仅查 `recipient_account_id = currentUser.id` 且 `created_at >= NOW() - 90d`；返回分页列表、未读总数 `unreadCount` 与是否存在未读浅红卡 `hasUnreadUrgentRed` |
| `/notifications/:id/read` | `POST` | 记录所属本人 | 校验 `recipient_account_id === currentUser.id`；若原为 `UNREAD` 则置 `READ` 并更新 `read_state_updated_at`；COMMIT 后异步发 SSE 信令刷新 `home-badges` |
| `/notifications/:id/unread` | `POST` | 记录所属本人 | 仅允许对已读卡片调用，置回 `UNREAD` 并刷新红点计数 `+1` |
| `/notifications/read-all` | `POST` | 已登录任意角色 | `{ confirmUrgentRed?: boolean }`；若存在未读浅红卡且 `confirmUrgentRed !== true`，返回 `409 URGENT_RED_CONFIRM_REQUIRED`（附 `urgentRedCount`）；确认后批量更新本人全部 `UNREAD -> READ` 并清零角标 |
| `/notifications/:id/resolve-action` | `GET` | 记录所属本人 | 预检目标实体存活态与当前用户权限边界，返回安全跳转路由或降级提示（只读，零写入副作用） |

**标准大写 `ErrorCode` 清单**：
- `NOTIFICATION_NOT_FOUND`（跨账号访问或超过 180 天已清理）
- `URGENT_RED_CONFIRM_REQUIRED`（一键已读命中未读浅红卡需二次确认）
- `INVALID_CONTROLLED_TAG`（传入未在受控字典登记的业务标签）
- `NOTIFICATION_FORBIDDEN_ROLE`（当前账号已丧失目标业务视角权限时的降级拦截）

---

### 4.5 数据库 Schema 与迁移脚本 (`db-schema/migrations/migration_v013_m4_notification_center.sql`)

严格遵循 **单 Schema `dream.`、`VARCHAR(12)` 短 ID、无冗余跨模块已读审计流水表**：

```sql
-- ============================================================
-- migration_v013_m4_notification_center.sql
-- dream.notifications（站内提醒业务主表 · 90/180 天留存清理）
-- ============================================================
CREATE TABLE IF NOT EXISTS dream.notifications (
  id VARCHAR(12) PRIMARY KEY,
  recipient_account_id VARCHAR(12) NOT NULL,
  business_view VARCHAR(16) NOT NULL CHECK (
    business_view IN ('PARENT', 'TEACHER', 'MONITOR', 'GROUP_MASTER', 'ADMIN')
  ),
  controlled_tag VARCHAR(32) NOT NULL,
  card_surface VARCHAR(20) NOT NULL CHECK (
    card_surface IN ('URGENT_RED', 'WARNING_YELLOW', 'NEUTRAL')
  ),
  read_status VARCHAR(12) NOT NULL DEFAULT 'UNREAD' CHECK (
    read_status IN ('UNREAD', 'READ')
  ),
  title_zh VARCHAR(120) NOT NULL,
  title_en VARCHAR(120) NOT NULL,
  summary_zh VARCHAR(200) NOT NULL,
  summary_en VARCHAR(200) NOT NULL,
  body_zh TEXT NOT NULL,
  body_en TEXT NOT NULL,
  action_label_zh VARCHAR(40) NULL,
  action_label_en VARCHAR(40) NULL,
  action_target_route VARCHAR(200) NULL,
  target_entity_type VARCHAR(32) NULL,
  target_entity_id VARCHAR(12) NULL,
  dedup_key VARCHAR(96) NULL,
  content_hash CHAR(64) NOT NULL,               -- 严格 sha256 小写 64 位 hex digest
  send_email BOOLEAN NOT NULL DEFAULT FALSE,    -- 是否触发关键邮件即时投递（供对账补发独立读取）
  email_subject_zh VARCHAR(160) NULL,
  email_subject_en VARCHAR(160) NULL,
  dispatch_state VARCHAR(20) NOT NULL DEFAULT 'PENDING_DISPATCH' CHECK (
    dispatch_state IN ('PENDING_DISPATCH', 'DISPATCHED')
  ),
  dispatched_at TIMESTAMPTZ NULL,
  read_state_updated_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. 第一道防重：显式带单调锚点 dedup_key 唯一拦截
CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_recipient_dedup
  ON dream.notifications (recipient_account_id, dedup_key)
  WHERE dedup_key IS NOT NULL;

-- 2. 第二道防重：60s 滑动窗口内容哈希检索索引
CREATE INDEX IF NOT EXISTS idx_notifications_dedup_window
  ON dream.notifications (recipient_account_id, business_view, controlled_tag, content_hash, created_at DESC);

-- 3. 事务后异步派发对账扫描索引（捡漏 >2m 仍 PENDING_DISPATCH 的记录）
CREATE INDEX IF NOT EXISTS idx_notifications_pending_dispatch
  ON dream.notifications (created_at ASC)
  WHERE dispatch_state = 'PENDING_DISPATCH';

-- 4. 消息中心列表 & 未读高优置顶 & home-badges 聚合索引
CREATE INDEX IF NOT EXISTS idx_notifications_inbox_list
  ON dream.notifications (recipient_account_id, read_status, card_surface, created_at DESC);

-- 5. M0 首页按业务视角抓取未读代表卡索引
CREATE INDEX IF NOT EXISTS idx_notifications_unread_by_view
  ON dream.notifications (recipient_account_id, business_view, created_at DESC)
  WHERE read_status = 'UNREAD';

-- 6. 90/180 天定期物理清理索引
CREATE INDEX IF NOT EXISTS idx_notifications_cleanup_read
  ON dream.notifications (read_status, read_state_updated_at, created_at);
```

**迁移后验证 SQL**：
```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'dream' AND table_name = 'notifications';
SELECT indexname FROM pg_indexes
WHERE schemaname = 'dream' AND tablename = 'notifications';
```

---

### 4.6 前端消息中心交互与无障碍规范 (`dream-frontend`)

1. **单页面架构 (`/notifications`) 与 100% Tailwind CSS**：
   - 无独立二级详情页，点击顶栏铃铛角标（`1~99` / `99+` / `0` 隐藏）直接进入 `/notifications`；
   - 顶部仅保留 `[ 全部 ]`、`[ 未读 (N) ]` 筛选胶囊与右侧 `[ 全部标为已读 ]` 按钮（存在未读浅红卡时弹出 `DreamModal` 二次确认）。
2. **三种语义卡面与色盲无障碍区分**：
   - **未读浅红紧急卡**：浅红底色 + 左侧 `4px` 粗红强调条（`border-l-4 border-l-red-500 bg-red-50/60`）+ 红色警示菱形/感叹微图形圆点；
   - **未读浅黄提醒卡**：浅黄底色 + 细黄边框（`bg-amber-50/70 border-amber-200`）+ 琥珀色圆点；
   - **未读/已读中性卡**：中性白/浅灰底色；
   - **兼职视角来源微徽标**：当账号具备多身份视角时，在受控标签旁严格按 `businessView` 一一映射展示中性浅灰微胶囊（`PARENT -> 家庭`、`TEACHER -> 授课`、`MONITOR -> 教务`、`GROUP_MASTER -> 小班主理`、`ADMIN -> 管理`）。
3. **原地手风琴展开、200ms 已读降噪与单卡回退**：
   - 点击未读卡片原地平滑展开双语正文（按 `businessView` 决定英文或中文在前，关键要素加粗），前端在 `200ms` 内乐观切换为已读降噪外观并调用 `POST /notifications/:id/read`（保留原语义圆点与微图形以便色盲识别）；
   - 仅在已读卡片展开态底栏左侧显示 `[ 标为未读 ]`，点击后 `200ms` 内自动折叠并恢复原本浅红/浅黄/中性卡面；
   - 点击右下角快捷跳转链接前先调用 `GET /notifications/:id/resolve-action`（或路由守卫校验），失效或无权时展示温和提示 Toast，绝不白屏报错。
4. **PWA 缓存策略**：
   - 消息列表走 **Pattern B（实时网络优先，不缓存已读/未读状态）**，结合 `@topeetop/notification-client` 60s 短连接 SSE 信令与 `BroadcastChannel` 多 Tab 同步刷新 `badgeStore`（详见 [M0/M4 SSE 专项](./m0_m4_realtime_badges_and_sse.md)）。

---

### 4.7 异步邮件投递、Durable Outbox 对账与定期清理任务 (`dream-worker` + `TaskRelay`)

| TaskRelay 路由 / Cron | 调度方式 (`Asia/Shanghai`) | 核心执行逻辑 |
| :--- | :--- | :--- |
| `POST /internal/jobs/send-notification-email` | `TaskRelayClient.createTask` (`RUN_ONCE`, 幂等键 `notif-email-${id}`) | 1. 验签 `x-task-relay-token`；<br>2. 查询 `dream.notifications`（含 `send_email`、`email_subject_*`、`body_*`），通过 **`AuthAccountPort.findByIds([recipientAccountId])`** 从 `auth-core` `UserProvider` 解析当前最新绑定 Email（`dream` 库内无 `accounts` 表；若未绑定/未确认/`DEACTIVATED` 则记录 warning 并正常返回 `200`）；<br>3. 按 `business_view` 决定中英段落顺序与主题，调用 `@topeetop/notification-core` **`NotificationManager.sendEmail`（Brevo 通道）**发送；失败抛出异常交由 TaskRelay 自动退避重试。 |
| `notificationDispatchSweep.job.ts` | Cron `*/5 * * * *` | 扫描 `dream.notifications WHERE dispatch_state = 'PENDING_DISPATCH' AND created_at <= NOW() - INTERVAL '2 minutes' LIMIT 100`：补发 SSE `BADGE_SYNC` 信令，若 `send_email = true` 则以相同幂等键 `notif-email-${id}` 补调 `TaskRelayClient.createTask`，成功后更新 `dispatch_state = 'DISPATCHED'`，彻底兜底 `COMMIT -> flushPostCommit` 崩溃或漏调窗口。 |
| `notificationCleanup.job.ts` (`0 3 * * *`) | 每日 `03:00`（既有文件） | 调用 `NotificationManager.cleanup(7)` 清理基础设施 `notification.messages` 超过 7 天的旧信令。 |
| `notificationRetentionCleanup.job.ts` (`50 3 * * *`) | 每日 `03:50`（独立文件，与 M3A `dailyMaintenanceCleanup` 物理分离） | 基于 `Asia/Shanghai (UTC+8)` 零点对齐截点分批（`LIMIT 2000`）执行两段物理清理：<br>1. `read_status = 'READ' AND COALESCE(read_state_updated_at, created_at) < (((NOW() AT TIME ZONE 'Asia/Shanghai')::date - INTERVAL '90 days') AT TIME ZONE 'Asia/Shanghai')`；<br>2. `created_at < (((NOW() AT TIME ZONE 'Asia/Shanghai')::date - INTERVAL '180 days') AT TIME ZONE 'Asia/Shanghai')`。 |

---

## 5. 风险评估与缓解措施 (Risks & Mitigation)

| 风险项 | 影响等级 | 发生概率 | 缓解措施与兜底机制 |
| :--- | :---: | :---: | :--- |
| **主事务提交成功但未到 `flushPostCommit` 即崩溃 / 调用方漏调 / `TaskRelay` 网络抖动导致关键邮件丢失** | 高 | 中（崩溃窗口必失） | 复用 `dream.notifications.dispatch_state ('PENDING_DISPATCH' -> 'DISPATCHED')` 作为持久化事务内 Outbox：`flushPostCommit` 幂等推进状态；`notificationDispatchSweep.job.ts` 每 5 分钟捡漏 `>2m` 未置位记录补发（TaskRelay 固定幂等键 `notif-email-${id}`），配合测试断言保障调用方配对 flush。 |
| **同一用户兼任多角色（`MONITOR` + `GROUP_MASTER` 等）时视角文案或铃铛归并错乱** | 高 | 中 | 强制 `business_view` 必填；1v1/托管归 `MONITOR`、小班主理协作归 `GROUP_MASTER` 互斥发信；M0 首页家长卡严滤 `business_view = 'PARENT'`；顶栏 🔔 按 `recipient_account_id` 统一归并并在列表展示 5 档来源微胶囊。 |
| **无单调锚点 `dedup_key` 被永久吞掉 或 60 秒内容防重误杀** | 中 | 中 | `dedup_key` 契约强制含唯一单调锚点（`{EVENT}:{ENTITY}:{ANCHOR}`），显式区分 180 天长效幂等与 60s 短期防连点窗口；未传 `dedupKey` 时按四元组 + 小写 64 位 `sha256` hex digest 精确匹配。 |
| **90/180 天物理清理大表锁表或与 M3A 清理任务冲突** | 低 | 中 | 独立拆分 `notificationRetentionCleanup.job.ts`（`50 3 * * *` 错峰，严守 `UTC+8` 口径），依托 `idx_notifications_cleanup_read` 索引按 `LIMIT 2000` 分批循环删除。 |

---

## 6. 实施计划与测试策略 (Implementation Plan & Verification)

1. **Phase 1（DB 迁移与 Mapper 层）**：执行 `migration_v013_m4_notification_center.sql`（含 `dispatch_state`、`send_email`、`email_subject_*`、`CHAR(64)` 与 `idx_notifications_pending_dispatch`）；实现 `NotificationMapper`（含带锚点 `dedup_key` 写入、60s 窗口查询、`claimPendingDispatches`、UTC+8 90/180 天分批清理）及 DI 单元测试（含「同小班两次不同变更传不同锚点不被 `DO NOTHING` 吞掉」测试）。
2. **Phase 2（核心领域服务与 Port）**：实现 `ControlledTagRegistry` 与 `NotificationCenterService`（统一 `M4NotificationPort` 含 `isReady()`：`enqueueInTx` + 幂等 `flushPostCommit` + 运行时裸 `dedupKey` 拦截、单卡已读/未读、全部已读浅红二次确认、跳转降级预检），编写单测覆盖 **「enqueue 后不调 flush 模拟崩溃由 sweeper 补发」**、**`flushPostCommit` 双调幂等**、60s 防重、双语语序、`URGENT_RED_CONFIRM_REQUIRED` 与越权降级。
3. **Phase 3（Backend HTTP API & Worker Jobs）**：实现 `notifications.routes.ts`；在 `dream-worker` 配置 `EMAIL_API_KEY` / `EMAIL_SENDER_EMAIL`（对齐 `dream-backend` `createNotificationManager` Brevo + TaskRelay 配置）并挂载 `AuthAccountPort`、实现 `/internal/jobs/send-notification-email`、`notificationDispatchSweep.job.ts`（`*/5`）及 `notificationRetentionCleanup.job.ts`（`50 3 * * *`）。
4. **Phase 4（Frontend 消息中心）**：实现 `/notifications` 单页面（三种卡面、无障碍微图形圆点、5 档视角微胶囊、200ms 展开已读降噪、`[ 标为未读 ]`、失效/无权跳转降级提示），通过 `npm run audit:ui --workspace=@topeetop/dream-frontend` 与 E2E 验证。

---

## 7. 生产就绪性 (Production Readiness · 安全 / 监控 / 回滚)

### 7.1 安全与权限合规自检（9 项强制基线）
1. **认证**：`/api/dream/v1/notifications/*` 强制校验 JWT；`/internal/jobs/send-notification-email` 强制验签 `x-task-relay-token`。
2. **授权与防 IDOR**：所有读写通知接口严格绑定 `recipient_account_id = currentUser.id`，跨账号读写返回 `404 NOTIFICATION_NOT_FOUND`；跳转预检二次校验目标资源实时权限。
3. **敏感信息脱敏**：邮件地址仅在 `dream-worker` 发送瞬间经 `AuthAccountPort` 从 `auth-core` 读取，不冗余落盘于 `dream.notifications`；日志脱敏不打印邮箱明文与邮件正文。
4. **输入校验与防注入**：Controller 严格 Zod 校验分页与 ID 格式；Mapper 100% 参数化 SQL `$1, $2...`。
5. **只读防篡改**：`dream.notifications` 无 `PATCH/DELETE` 正文修改接口，90/180 天内仅允许切换 `read_status`（与内部 `dispatch_state` 推进）。
6. **并发与防重**：`uq_notifications_recipient_dedup`（单调锚点唯一）+ `idx_notifications_dedup_window`（60s 小写 `sha256` 窗口）+ `notif-email-${id}` TaskRelay 幂等键防止重复轰炸。
7. **隐私最小化**：严格遵循老师零财务/零小名、小班零同班隐私/零学费红线。
8. **CORS 与传输安全**：遵循 `dream-backend` 统一 HTTPS 与受控源配置。
9. **依赖与构建安全**：复用 `@topeetop/notification-core`（Brevo + TaskRelay）、`AuthAccountPort` 与 `@topeetop/task-relay-client`，零自建邮件队列或轮询器；后端构建经 `esbuild --minify` + `javascript-obfuscator` 处理。

### 7.2 可观测性与回滚预案
- **关键监控指标**：`enqueueInTx` 防重拦截率、`PENDING_DISPATCH` 超时滞留数（`notificationDispatchSweep` 补发命中数，正常应接近 0）、`send-notification-email` TaskRelay 成功率与重试耗时、`notificationRetentionCleanup` 每日清理行数。
- **回滚策略**：`migration_v013` 为纯独立新表；若邮件通道异常可临时开关 `sendEmail` 外发而不影响端内站内提醒正常落盘与阅读。

---

## 8. 本地架构规范自检表 (Local Compliance Checklist)

- [x] **SQL 隔离与 BaseMapper DI**：`NotificationMapper` 继承 `BaseMapper` 并支持注入 `DatabaseService`；Service/Controller 零 SQL。
- [x] **单 Schema 与 12 位短 ID**：业务表显式使用 `dream.notifications`，主键 `VARCHAR(12)` 由 `generateShortUuid()` 生成；基础设施 `notification.messages` 仅作轻信令。
- [x] **混合原子性 & Durable Outbox**：站内提醒与 `dispatch_state` 同事务落盘，SSE 信令与 TaskRelay 邮件在 `COMMIT` 后幂等触发，并由 5 分钟扫描兜底。
- [x] **`dream-core` 语言中立**：`ApiError` 仅使用标准英文诊断与大写 `ErrorCode`，前端 `vue-i18n` 映射翻译。
- [x] **100% Tailwind CSS 与组件复用**：禁用 `<style>` 与 `fixed inset-0`；确认弹窗复用 `DreamModal`。
- [x] **异步任务边界**：邮件外发走 TaskRelay `RUN_ONCE`（`@topeetop/notification-core` Brevo），对账与清理走 TaskRelay 5 位 Cron (`Asia/Shanghai`)，零 `node-cron`/`setInterval`。

---

## 9. 待确认问题、假设与待拍板决策 (Open Questions & Decisions)

### 已确认前提与实现对齐 (1)
1. **平台邮件外发通道与收件邮箱真实底座（已对照源码确认）**：`dream-backend` 已在 [authCore.plugin.ts](../../dream-backend/src/plugins/authCore.plugin.ts) 基于 `@topeetop/notification-core`（`NotificationManager` + `EMAIL_API_KEY` Brevo + TaskRelay）实现真实邮件投递，收件邮箱由 [`AuthAccountPort`](../../dream-core/src/modules/identity/identity.types.ts)（`AuthAccountAdapter` 调用 `auth-core` `UserProvider`）读取。`dream-worker` 在 Phase 3 补充读取同套 `EMAIL_*` 环境变量与 `AuthAccountAdapter` 即可使用（若未绑定或未确认邮箱，记录 `warning` 日志跳过外发并正常返回 `200`，端内提醒照常保留）。

### 已拍板架构与跨模块决策 (2–4 · 已全部按推荐方案 A 定稿)
2. **[红队 ①] 关键邮件 & SSE 异步半程的 Durable Outbox 落地方案（已拍板 · 方案 A）**：复用 `dream.notifications` 主表新增 `dispatch_state ('PENDING_DISPATCH' | 'DISPATCHED')`、`send_email`、`email_subject_*` 字段，并新增 `notificationDispatchSweep.job.ts`（`*/5 * * * *`）兜底捡漏超过 2 分钟未置 `DISPATCHED` 的记录（配合固定 TaskRelay 幂等键 `notif-email-${id}`），零额外建表消除 `COMMIT -> flush` 崩溃/漏调丢信。
3. **[红队 ②] 全站通知端口统一命名与 `M4NotificationPort.isReady()` 过渡期语义（已拍板 · 方案 A）**：全仓库统一使用 **`M4NotificationPort`**（已同步替换 [M2 TDD](./m2_orders_and_deductions.md) 中的旧名 `NotificationDispatchPort`），并新增 `isReady(): boolean`；在 M4 `migration_v013` 落地前，过渡期桩返回 `false`、记录结构化 `warn` 后安全跳过发信，绝不以 `503` 阻断 M2/M3 核心业务主事务，M4 上线后 `isReady() === true` 强一致落盘。
4. **[红队 ③] `dream.notifications` 90/180 天清理任务命名与调度归属（已拍板 · 方案 A）**：独立新增 `notificationRetentionCleanup.job.ts`（`50 3 * * *` 错峰执行），与 M3A `dailyMaintenanceCleanup.job.ts`（`45 3 * * *` 清理 `slot_overrides`）及既有 `notificationCleanup.job.ts`（`0 3 * * *` 清理 7 天 `notification.messages`）物理拆分，零文件冲突与跨模块 Mapper 耦合（已同步更新 [TECHNICAL_MODULE_ARCHITECTURE.md §5.3](../TECHNICAL_MODULE_ARCHITECTURE.md#53-dream-workersrc无状态-taskrelay-http-执行器--严格对应-business_rulesmd-5)）。
