/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — M2B v2.1 按购课单精准清退、定向回转与入口收口 (`TDD-M2B-OrderScoped`)

| 字段 | 内容 |
| --- | --- |
| **文档代号** | `TDD-M2B-OrderScoped` |
| **关联 PRD** | [m2b_refund_orders.md](../prd/m2b_refund_orders.md)（v2.1 红队封板）｜ [m2a_course_orders.md](../prd/m2a_course_orders.md)（2026-12-29 协同修订）｜ [m1a_student_profile.md](../prd/m1a_student_profile.md)（2026-12-29 协同修订） |
| **关联基线文档** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) ｜ [CODING_STANDARDS.md](../CODING_STANDARDS.md) ｜ [BUSINESS_RULES.md](../BUSINESS_RULES.md) ｜ [DESIGN.md](../../DESIGN.md) ｜ [m2_orders_and_deductions.md](./m2_orders_and_deductions.md) |
| **项目规模与风险档位** | 中型 · **高风险资金域**（涉及课次核销、实付快照精算、并发锁、权限与跨包契约；实施强制走完整 `subagent-driven-development`） |
| **状态** | Approved（红队评审封板，待实施） |
| **创建日期** | 2026-12-29 |
| **最近更新** | 2026-12-29（策略红队 5 项封板补强：全局单向锁序、班长/归档兜底过滤收窄、台账检索与 M4 对齐、双口径消除与 410 降级、定向回转一键预填） |

---

## 1. 背景与上下文 (Context)

Dream 平台 M2（购课单与课次清退）当前已落地基础架构（见 [m2_orders_and_deductions.md](./m2_orders_and_deductions.md)）：`dream.course_orders` 经确认收款裂变 `dream.timeslots`（每节固化 `price_tier_points`、`extra_prep_fee_points`、`total_points` 与 `holder_account_id`），M2B 课次清退沉淀于 `dream.credit_deductions` + `dream.credit_deduction_order_slices` + `dream.credit_deduction_proofs`，与 M5A 周转账单及 M5B 老师周课酬单物理零耦合。

然而，现行 1v1 手动清退在接口与交互上仍采用**「按学员全局 `(price_tier, extra_prep, holder)` 跨单 FIFO 扣减」**，并叠加**「学员存在任意未来已排课次即硬阻断清退」**的旧约束。本次迭代落地 M2B v2.1 红队封板规范，将 1v1 手动清退全面收口为**单张「已付款」1v1 购课单详情页精准清退**，同步补齐 M2A「按原购课单定向回转」与「仅看含可退待排」筛选能力，以及 M1A 学员详情页入口收口。

---

## 2. 问题定义与动机 (Problem Statement & Motivation)

### 2.1 待解决的问题
1. **跨单 FIFO 误伤折后老单**：当学员既有特批折后老单、又刚误充一笔同价位原价新单时，旧版按学员全局 FIFO 扣减会优先销毁老单的折后课次，导致线下微信退费金额与系统入账积分对不上。
2. **一刀切阻断误充退单**：现行 `CreditDeductionService.createManualDeduction` 对学员全量未来已排课次做硬阻断（`DEDUCTION_FUTURE_SLOTS_BLOCKING`），导致学员只要还有正常固定课在读，连完全未排课的新误充单都无法直接核销。
3. **强提改价单分批清退的预览偏差风险**：现行预览接口仅返回聚合 `lesson_count` 与 `SUM(total_points)`，未暴露单内按 FIFO 排序的逐节 `total_points` 快照序列，导致强提改价单在“一单多退”部分清退时无法保证前端预览积分与后端落盘积分 100% 相等。
4. **同家庭划转后的回转错单与归档死锁**：现行 `CourseOrderService.reallocateCredits` 按学员全局 FIFO 划转、不支持指定原购课单；当接收孩子已有更早同价位单据时反向划转会错转他单，且原购课学员已归档时被划转课次会成为永久无法清退的死资产。
5. **多单老学员停课退学盲翻成本高**：入口收口至购课单详情页后，若购课单列表缺少「仅看含可退待排」筛选与卡片剩余待排轻标，班长/管理员清理拥有 10+ 张已付款单的老学员需逐单点开排查。

### 2.2 为什么现在解决
M2B v2.1、M2A 与 M1A 三份 PRD 已完成策略红队评审与封板；且经核查现有 DB Schema（`migration_v010`），核心表与索引已天然完备，**零数据库 DDL 迁移**即可闭环上述全部痛点。

---

## 3. 范围界定 (Scope)

### ✅ 本期范围内 (In Scope)
- **M2B 按购课单精准预览与清退**：
  - 新增单据级预览接口，返回购课单摘要、**严格互斥守恒的 5 态课次分布**、本单与他单未来已排计数、按 `(priceTierPoints, extraPrepFeePoints)` 聚合的可退明细及**单内 FIFO 逐节实付积分数组 `slotPointsFifo`**（前端实时前缀和 = 后端落盘值）。
  - 升级 1v1 手动清退接口为严格按 `orderId` 锁定与作废，支持同一「已付款」1v1 购课单不限次数分批清退（`1 order ↔ 0..N deduction`）；取消未来已排硬阻断。
  - 支持两种明确模式：`ORIGINAL_STUDENT`（常态：仅扣本单原学员待排，双要素盲输 `原学员规范英文名 + 总节数`）与 `ARCHIVED_REALLOCATED`（唯一受控兜底：仅当原学员 `status === 'ARCHIVED'` 时显式解锁清退已划转给某位同家庭现役孩子的待排课次，双要素盲输 `原购课单编号 + 总节数`）。
  - 涵盖已付款的「正式在读」与「待认领试课」1v1 购课单。
- **M2A 购课单列表/详情与定向回转联动**：
  - `GET /orders` 支持 `hasRefundableUnscheduled=true` 过滤，并为已付款 1v1 列表项返回 `refundableUnscheduledCount` 供卡片轻标 `待排 Z 节`。
  - `GET /orders/:id` 返回严格互斥守恒的 `lessonDistribution`（5 态分布）与原学员状态/已划转持课摘要。
  - `POST /orders/transfer` 新增可选参数 `sourceOrderId` 实现**按原购课单定向回转**，并新增轻量查询接口列出可定向回转的原购课单候选。
- **前端入口收口与交互升级**：
  - 在 `OrderDetailView.vue` 内嵌唤起专属 `OrderDeductionSheet.vue`（复用 `DreamBottomSheet` / `DreamModal` / `DreamFormInput` / `DreamButton`）。
  - `CreditDeductionsView.vue` 收敛为纯 Pattern D 历史清退台账只读页（移除新建按钮与旧跨单清退抽屉，顶部新增引导提示）。
  - `OrdersView.vue` 新增「仅看含可退待排」筛选开关（支持路由参数 `studentProfileId` + `refundableOnly=1` 直达）、卡片 `待排 Z 节` 展示、以及划转抽屉内的「按原购课单定向回转」选择器。
  - `StudentDetailView.vue` 将原跳转 `/deductions` 的按钮替换为 `[ 查看可退购课单 → ]`，携带 `studentProfileId` 与 `refundableOnly=1` 直达 M2A 购课单列表。

### ❌ 本期范围外 (Out of Scope)
- 不改动 M1C 小班提前结课解散伴生清退逻辑、数据结构与唯一公式 SSOT。
- 不清洗或改写历史已生效的跨单 1v1 清退记录（`credit_deduction_order_slices` 维持只读兼容展示）。
- 不引入任何退款审批流、清退撤销/冲正、异议复核或违约金计算。
- 不新增数据库表或表结构变更（零 DDL 迁移）。

### 🔮 后续演进预留 (Future V2+)
- 若未来开放 M1A 独立归档阻断弹窗一键展示可退单清单，可直接复用本次新增的 `GET /orders?studentProfileId=:id&hasRefundableUnscheduled=true` 接口，无需重复开发后端聚合逻辑。

---

## 4. 技术方案 (Technical Solution)

### 4.1 总体架构与 C-S-M 分层职责

系统严格遵循 Dream 官方全栈选型基线（Fastify + Zod、`@topeetop/shared-core` `DatabaseService` + `executeTx`、一表一 `BaseMapper` + DI、Vue 3 + Pinia + TDesign + 100% Tailwind CSS），所有写操作严守 L4 `NetworkOnly` 隔离。

```mermaid
flowchart LR
    subgraph Frontend["dream-frontend (Vue 3 / Pinia / Tailwind)"]
        SD["StudentDetailView<br/>[查看可退购课单 →]"]
        OV["OrdersView<br/>筛选: 仅看含可退待排<br/>划转抽屉: 定向回转"]
        OD["OrderDetailView<br/>核心摘要 + 5态分布<br/>+ OrderDeductionSheet"]
        CD["CreditDeductionsView<br/>纯历史台账 (Pattern D L3)"]
    end

    subgraph Backend["dream-backend (Fastify + Zod)"]
        OR["orders.routes.ts<br/>requireRole + verifyActiveAccount"]
        OC["OrdersController<br/>鉴权上下文 + DTO 裁剪"]
    end

    subgraph Core["dream-core (Domain & Mappers)"]
        CDS["CreditDeductionService<br/>previewOrderDeduction<br/>createManualDeduction (Order-Scoped)"]
        COS["CourseOrderService<br/>reallocateCredits (sourceOrderId)<br/>listReverseReallocationCandidates"]
        TM["TimeslotMapper<br/>单内 FIFO 锁定 & 统计"]
        COM["CourseOrderMapper<br/>hasRefundableUnscheduled 过滤"]
        CDM["CreditDeductionMapper<br/>& OrderSliceMapper / ProofMapper"]
    end

    subgraph DB["PostgreSQL (dream Schema · 零 DDL 变更)"]
        T_CO[("dream.course_orders")]
        T_TS[("dream.timeslots")]
        T_CD[("dream.credit_deductions<br/>& order_slices & proofs")]
        T_RL[("dream.course_order_reallocation_logs")]
    end

    SD -->|query: studentProfileId & refundableOnly| OV
    OV -->|GET /orders & POST /orders/transfer| OR
    OD -->|GET /orders/:id & POST /orders/:id/deductions/preview<br/>POST /orders/deductions| OR
    CD -->|GET /orders/deductions (Keyset)| OR

    OR --> OC
    OC --> CDS
    OC --> COS
    OC --> COM

    CDS --> TM
    CDS --> CDM
    COS --> TM
    COS --> COM

    COM <--> T_CO
    TM <--> T_TS
    CDM <--> T_CD
    COS <--> T_RL
```

**分层职责矩阵**：
- **Controller (`OrdersController`)**：仅做参数提取、构建 `OrderActorContext`、调用 Service/Mapper 并按角色执行 DTO 脱敏（如家长端隐藏 `forceSubmitReason`），零业务分支与零 SQL。
- **Service (`CreditDeductionService` / `CourseOrderService`)**：
  - `CreditDeductionService`：承接 `previewOrderDeduction(orderId, actor)`、升级后的 `createManualDeduction(actor, input, traceId)`，负责资金持有人校验、5 态守恒计算、FIFO 逐节快照前缀和校验、双要素盲输校验、事务锁定与 M4 分级告警投递。
  - `CourseOrderService`：扩展 `reallocateCredits` 支持 `sourceOrderId` 定向回转；新增 `listReverseReallocationCandidates(fromStudentProfileId, toStudentProfileId, actor)` 供划转弹窗枚举可定向回转的原购课单；提供单据 5 态分布纯函数供详情接口与清退预览共享（SSOT，防口径漂移）。
- **Mapper (`TimeslotMapper` / `CourseOrderMapper`)**：
  - `TimeslotMapper`：新增单据级未排课次 FIFO 查询/锁行方法（显式带 `order_id = $1 AND student_profile_id = $2 AND status = 'UNSCHEDULED'`）、按订单统计未来已排与他单未来已排计数方法，以及 `lockUnscheduledForReallocation` 增加可选 `sourceOrderId` 过滤；新增列出“划出方持有的、源自接收方原购课单的未排分组汇总”方法。
  - `CourseOrderMapper`：`listByFilter` 与 `listByHolderOrTeacherMonitor` 支持可选 `hasRefundableUnscheduled?: boolean` 半连接过滤，并返回每张单据当前可退待排节数 `refundable_unscheduled_count`（按归属原学员待排计数；原学员已归档时计入已划转他孩待排节数）。

---

### 4.2 核心不变式与算法设计

#### 4.2.1 5 态严格互斥守恒分布 (`OrderLessonDistribution`)
针对任意「已付款」1v1 购课单（原购课学员 $S_0 = \text{order.studentProfileId}$），单据下 `dream.timeslots` 可能因 M5A「异常未上课回退」存在 `status = 'CANCELLED' AND cancelled_reason = 'ABNORMAL_ROLLBACK'` 的历史作废行（该行已被同单补生的新 `UNSCHEDULED` TS 1:1 替代）。因此 5 态计算必须**先剔除 `ABNORMAL_ROLLBACK` 被替代行**，对其余全部 TS 执行严格互斥分类：

| 桶位 | 字段名 | 互斥判定条件（按优先级自上而下） | 业务含义 |
| --- | --- | --- | --- |
| **N** | `deductedCount` | `status === 'CANCELLED'`（且 `cancelledReason !== 'ABNORMAL_ROLLBACK'`） | 累计已清退节数（含常态清退及原学员已归档兜底清退） |
| **M** | `reallocatedCount` | `status !== 'CANCELLED' && studentProfileId !== S0` | 已划转他孩全状态总节数（同步附子计数 `reallocatedUnscheduledCount` = $m$，仅计对方仍 `UNSCHEDULED` 者） |
| **X** | `completedCount` | `status === 'COMPLETED' && studentProfileId === S0` | 本学员已结课节数 |
| **Y** | `scheduledCount` | `status === 'SCHEDULED' && studentProfileId === S0` | 本学员已排未来节数（同步提供 `thisOrderFutureScheduledCount` 仅计 `lesson_date >= today(UTC+8)` 用于温和提示） |
| **Z** | `unscheduledRefundableCount` | `status === 'UNSCHEDULED' && studentProfileId === S0` | 本学员待排可退节数 |

- **守恒不变式**：在任何时刻（包括一单多退、部分划转、他孩已结课、M5A 异常回退后），均严格满足：
  $$X + Y + Z + M + N \equiv \text{order.lessonCount}$$
- **归档兜底可退口径**：当 $S_0$ 状态为 `ARCHIVED` 且 $m > 0$ 时，单据卡片与筛选器将 $m$ 计入有效可退待排数（`effectiveRefundableCount = isOriginalStudentArchived ? Z + m : Z`），确保「仅看含可退待排」列表能定位到需要兜底清退的历史归档学员购课单。

#### 4.2.2 单内 FIFO 逐节快照精确预览（零估算误差）
- 预览接口按 `(priceTierPoints, extraPrepFeePoints)` 对目标待排 TS 分组（对应 `ORDER BY created_at ASC, id ASC` 的 FIFO 顺序），每行直接下发有序整数数组 **`slotPointsFifo: number[]`**（每张 1v1 购课单课次数极小，通常 1～50 节，数组体积极小）。
- 前端用户调整某行清退节数 $k$（$0 \le k \le \text{slotPointsFifo.length}$）时，该行实时退款实付积分严格等于前缀和：
  $$P_{\text{line}}(k) = \sum_{j=0}^{k-1} \text{slotPointsFifo}[j]$$
- 总退款实付积分 $P = \sum P_{\text{line}}(k_i)$。后端执行 `createManualDeduction` 事务时以**完全相同的 `ORDER BY created_at ASC, id ASC LIMIT $k FOR UPDATE`** 锁行并求和 `total_points`，确保强提改价单在“一单多退”任意批次下，**前端预览/双要素弹窗展示值与后端最终落盘值 100% 逐积分相等**。若预览到提交之间发生并发变动导致可退节数不足，事务立即以 `409 INSUFFICIENT_UNSCHEDULED_LESSONS` 回滚并引导前端刷新重算。

#### 4.2.3 「原学员已归档」兜底清退的归属与审计策略
为在不修改 DB Schema 的前提下，同时满足 M2B 审计、M1A 资产流水、家长端多孩切换器只读可见与 `fileAccessGuard` 凭证鉴权：
- **单次请求限定单一持课孩子**：当原购课学员 $S_0$ 处于 `ARCHIVED` 且本单已划转待排课次分散在同家庭多个现役孩子（极低频）名下时，前端在解锁兜底模式后按**当前持课孩子**分组（默认单选首位孩子），每次清退提交针对单一 `targetStudentProfileId`（即 `actualStudentProfileId`）。
- **`credit_deductions` 归属落盘**：
  - `student_profile_id` 写入 **`actualStudentProfileId`**（常态模式即 $S_0$，归档兜底模式即实际被扣课的现役持课孩子 $S_B$）。
  - `credit_deduction_order_slices.order_id` 固定写入**原购课单 `orderId`**（100% 挂载于原购课单详情页）。
  - `detail_json` 每条被作废课次快照保留原有字段并向后兼容追加 `actualStudentProfileId`、`originalStudentProfileId`、`originalStudentCanonicalName` 与 `isArchivedFallback`（`boolean`）；`entity_state_logs` / `audit_logs` 的 `context_json` / `after_state` 同步记录 `orderId`、`deductionMode`、`originalStudentProfileId` 与 `actualStudentProfileId`。
  - **下游天然兼容与检索/M4 对齐**：① 原购课单详情页通过 `credit_deduction_order_slices(order_id)` 完整挂载；② 现役持课孩子 $S_B$ 的 M1A 资产变动与家长端 `listParentMovementsKeyset(studentProfileId = S_B)` 立即呈现本次扣减；③ $S_0$ 与 $S_B$ 归属同一 `parentAccountId`，`fileAccessGuard` 对家长的只读凭证校验零改动即完全闭环；④ `CreditDeductionsView` 历史台账搜索同时匹配 `studentNickname`、`detailJson` 中的 `originalStudentCanonicalName` 与去重 `orderId` 列表（单单直显单号，历史跨单显示 `多单联合(N单)`）；⑤ 管理员兜底触发的 M4 站内浅黄卡与 Email 通知同步透出原购课单编号 `orderId`、归档兜底持课学员说明，并按 M1B 价位图标规范注入 `priceTierIcon`。

---

### 4.3 REST API 与 Zod 契约设计

#### 4.3.1 新增：`POST /api/dream/v1/orders/:id/deductions/preview`
- **权限**：`requireRole(['admin', 'monitor'])`；服务层校验 `order.orderKind === 'ONE_ON_ONE'` 且 `order.status === 'PAID'`；非管理员且非本单 `holderAccountId` 时返回 `403 FORBIDDEN_NOT_HOLDER`（详情页亦按此置灰/提示）。
- **响应结构 (`OrderDeductionPreviewResult`)**：

```json
{
  "data": {
    "order": {
      "id": "ord_abc12345",
      "createdAt": "2026-12-20T10:00:00.000Z",
      "holderAccountId": "acc_mon_0001",
      "holderDisplayName": "Peter班长",
      "originalStudentProfileId": "stu_orig_001",
      "originalStudentCanonicalName": "MiaT11",
      "originalStudentStatus": "ACTIVE",
      "totalLessons": 8,
      "receivedPoints": 125,
      "expectedPoints": 144,
      "extraPrepFeePoints": 0,
      "items": [
        { "priceTierPoints": 18, "lessonCount": 8 }
      ]
    },
    "distribution": {
      "completedCount": 1,
      "scheduledCount": 2,
      "unscheduledRefundableCount": 3,
      "reallocatedCount": 1,
      "reallocatedUnscheduledCount": 1,
      "deductedCount": 1,
      "deductedPoints": 15,
      "remainingEffectivePoints": 110
    },
    "thisOrderFutureScheduledCount": 2,
    "otherOrdersFutureScheduledCount": 4,
    "requiresAdminFallbackProof": true,
    "canDeductNormal": true,
    "archivedFallbackEligible": false,
    "blockReason": null,
    "normalLines": [
      {
        "priceTierPoints": 18,
        "extraPrepFeePoints": 0,
        "refundableCount": 3,
        "slotPointsFifo": [15, 15, 16]
      }
    ],
    "archivedFallbackHolders": [
      {
        "studentProfileId": "stu_sib_0002",
        "studentCanonicalName": "LeoT08",
        "otherOrdersFutureScheduledCount": 2,
        "lines": [
          {
            "priceTierPoints": 18,
            "extraPrepFeePoints": 0,
            "refundableCount": 1,
            "slotPointsFifo": [16]
          }
        ]
      }
    ]
  }
}
```

- **`blockReason` 枚举**（当 `canDeductNormal === false && archivedFallbackEligible === false` 时返回精确阻断码供前端多语言翻译）：
  - `ONLY_REALLOCATED_REMAINING`（常态下原学员待排为 0 但存在已划转他孩待排 $m > 0$，引导按本单定向回转）
  - `ALL_LESSONS_SCHEDULED`（无待排且本单存在未来已排 $Y > 0$，引导前往课表请假释放）
  - `NO_REFUNDABLE_LESSONS`（本单已全部结课、他孩已排/已结课或已清退完毕）
- **旧接口友好降级处理（PWA 热升级兼容）**：原学员维度 `POST /api/dream/v1/orders/deductions/preview` 保留轻量桩路由并返回 **`410 Gone` + 错误码 `CLIENT_UPGRADE_REQUIRED`**（前端及未及时刷新缓存的旧 PWA 客户端收到后提示刷新页面升级至最新版本），同时彻底阻断跨单预览调用，不再执行任何跨单查询。

#### 4.3.2 升级：`POST /api/dream/v1/orders/deductions`
- **权限**：`requireRole(['admin', 'monitor'])` + **`verifyActiveAccount`**（策略 B 高危操作实时验活）。
- **请求体 Zod 契约 (`CreateCreditDeductionSchema`)**：

```json
{
  "orderId": "ord_abc12345",
  "mode": "ORIGINAL_STUDENT",
  "targetStudentProfileId": "stu_sib_0002",
  "lines": [
    {
      "priceTierPoints": 18,
      "extraPrepFeePoints": 0,
      "lessonCount": 2
    }
  ],
  "financeRemark": "误充退回，线下微信退还 30 积分",
  "confirmValue": "MiaT11",
  "confirmTotalLessons": 2,
  "proofKeys": []
}
```

- **服务端强校验契约**：
  1. `lines` 内 `(priceTierPoints, extraPrepFeePoints)` 禁止重复提交（防重复行加总绕过），有效行 `lessonCount > 0` 合计 `totalLessons >= 1` 且 `confirmTotalLessons === totalLessons`。
  2. **全局单向防死锁加锁顺序**：事务启动前先非锁只读查询订单获得不可变的 `order.studentProfileId`；进入 `executeTx` 后严格按 **`student_profiles`（多学员按 `id ASC` 升序） → `course_orders(orderId)` → `timeslots`（按 `created_at ASC, id ASC`）** 的全局单向层级加 `FOR UPDATE` 锁（与 `CourseOrderService.reallocateCredits` 完全同向，彻底消灭 `40P01` 循环死锁）。随后校验 `order.orderKind === 'ONE_ON_ONE'` 且 `order.status === 'PAID'`（否则 `409 ORDER_NOT_REFUNDABLE`）、操作人权限（班长必须 `order.holderAccountId === actor.accountId`，否则 `403 FORBIDDEN_NOT_HOLDER`）与管理员兜底凭证（`isAdminFallback = actor.role === 'ADMIN' && order.holderAccountId !== actor.accountId && holderHasMonitorProfile`，兜底时强制 `1 <= proofKeys.length <= 5`，否则 `400 DEDUCTION_PROOF_REQUIRED`）。
  3. **按 `mode` 校验标的与双要素盲输**：
     - `mode === 'ORIGINAL_STUDENT'`：锁定原学员 `studentProfile`，`actualStudentProfileId = order.studentProfileId`，校验 **`confirmValue === originalStudent.nickname`**（精准匹配，否则 `400 DEDUCTION_CONFIRM_MISMATCH`）。
     - `mode === 'ARCHIVED_REALLOCATED'`：校验 `originalStudent.status === 'ARCHIVED'`（否则 `409 ARCHIVED_FALLBACK_NOT_ALLOWED`），校验 `targetStudentProfileId` 必填且为同 `parentAccountId` 下的 `ACTIVE` 学员（否则 `400 REALLOCATION_TARGET_INVALID`），校验 **`confirmValue === order.id`**（精准匹配原购课单编号，否则 `400 DEDUCTION_CONFIRM_MISMATCH`）。
  4. **不再校验/阻断未来已排课次**：直接按 `(orderId, actualStudentProfileId, priceTierPoints, extraPrepFeePoints)` 执行 `ORDER BY created_at ASC, id ASC LIMIT $k FOR UPDATE` 锁定 `UNSCHEDULED` TS；任一行锁定数量 `< lessonCount` 即抛出 `409 INSUFFICIENT_UNSCHEDULED_LESSONS` 整事务回滚。
  5. 原子置 `CANCELLED (cancelled_reason = 'DEDUCTION')`，写入 `credit_deductions`、`credit_deduction_order_slices`（严格单对单 1 条）、`credit_deduction_proofs`、`entity_state_logs`、`audit_logs`；若 `isAdminFallback` 同事务落盘 M4 站内浅黄卡并在提交后异步投递 Email（原资金持有人班长；若操作人非唯一永久主管理员，同步派发永久主管理员）。

#### 4.3.3 扩展：`GET /api/dream/v1/orders` 与 `GET /api/dream/v1/orders/:id`
- **`GET /api/dream/v1/orders`**：
  - 新增可选查询参数：`hasRefundableUnscheduled?: 'true' | 'false'`（Zod 转换为 boolean）。
  - **班长持仓收窄与归档兜底兼容契约**：当 `hasRefundableUnscheduled === true` 时：
    1. 强制收敛为 `o.order_kind = 'ONE_ON_ONE' AND o.status = 'PAID'`；
    2. **班长视角强制收窄为 `o.holder_account_id = actor.accountId`**（排除仅因老师归属而只读可见的协作单，确保筛出的每一张单据都是该班长本人有权清退的持仓单）；
    3. 当同时传入 `studentProfileId = S` 时，学员过滤条件扩展为：**`o.student_profile_id = S` OR（`原购课学员已 ARCHIVED` AND 存在归属本单且 `ts.student_profile_id = S AND ts.status = 'UNSCHEDULED'`）**，确保从现役二宝 `S` 的详情页/归档阻断弹窗点 `[ 查看可退购课单 → ]` 时，也能直接揪出已归档大宝原单上的兜底可退课次；
    4. 附加基于 `idx_timeslots_order` 的 `EXISTS` 半连接校验存在有效可退 `UNSCHEDULED` TS。
  - 列表项 DTO 新增字段 **`refundableUnscheduledCount: number`**（仅对已付款 1v1 计算，常态计归属原学员待排节数，原学员已归档时计已划转他孩待排节数；其余订单为 `0`），供列表卡片第 2 行轻量附注 `待排 Z 节`。
- **`GET /api/dream/v1/orders/:id`**：
  - 响应新增 **`lessonDistribution: OrderLessonDistribution`**（与清退预览共用同一套 5 态互斥计算纯函数，显式剔除 `ABNORMAL_ROLLBACK`）及 **`originalStudentStatus`**、**`reallocatedSummary`**（已划转总节数 + 对方待排节数 + 持课孩子列表）。
  - **消除详情页待排双口径**：`buildReconciliationSummary` 维持 `originalPoints / deductedPoints / deductedLessons / remainingEffectivePoints` 全单财务对账汇总，并将 `remainingUnscheduledLessons` 统一对齐为与 `lessonDistribution` 一致的语义（页面顶部待排细分严格统一从 `lessonDistribution` 读取 `本学员待排可退 Z` 与 `已划转他孩 M（其中对方待排 m）`，严禁同一页面并列两个口径冲突的“剩余待排”数字）。

#### 4.3.4 扩展：M2A 同家庭课次划转「按原购课单定向回转」
- **新增查询接口**：`GET /api/dream/v1/orders/transfer/reverse-candidates?fromStudentProfileId=:fromId&toStudentProfileId=:toId`
  - 权限：`requireRole(['admin', 'monitor'])`。
  - 返回 `fromStudent` 当前名下持有、且**原购课单属于 `toStudent`（`o.student_profile_id = toStudentProfileId`）**的待排 1v1 课次按 `(orderId, priceTierPoints, extraPrepFeePoints)` 汇总列表（班长视角自动叠加 `ts.holder_account_id = actor.accountId` 过滤）。
- **升级写入接口**：`POST /api/dream/v1/orders/transfer`
  - `ReallocateCreditsSchema` 新增可选字段 **`sourceOrderId?: ShortId`**（向后兼容现有常规划转调用）。
  - 当传入 `sourceOrderId` 时：
    1. 事务内沿用全局单向锁序：**先锁 `student_profiles(firstId, secondId)` → 再校验/锁 `course_orders(sourceOrderId)` → 再锁 `timeslots`**；校验该原购课单 `order.orderKind === 'ONE_ON_ONE'` 且 `order.status === 'PAID'` 且 **`order.studentProfileId === data.toStudentProfileId`**（定向回转仅允许回转给原购课学员，否则 `400 REALLOCATION_SOURCE_ORDER_MISMATCH`）；
    2. `TimeslotMapper.lockUnscheduledForReallocation` 增加 `AND order_id = $sourceOrderId` 条件，保证只转回该原购课单的待排课次，绝对不会错抓划出方自己更早购买的同价位课次；
    3. 写入 `course_order_reallocation_logs` 与 `audit_logs`（含 `sourceOrderId` 审计标记）。

---

### 4.4 关键业务时序图

#### 时序图 A：购课单详情页精准 1v1 清退（含精确快照预览与并发防超退）

```mermaid
sequenceDiagram
    actor Operator as 班长 / 管理员
    participant DetailUI as OrderDetailView +<br/>OrderDeductionSheet
    participant API as dream-backend
    participant DedSvc as CreditDeductionService
    participant DB as PostgreSQL (dream.*)
    participant M4 as M4 Notification / Email

    Operator->>DetailUI: 进入「已付款」1v1 购课单详情页
    DetailUI->>API: GET /orders/:id
    API->>DB: 查询订单、items、timeslots、deductionSlices
    API-->>DetailUI: 返回订单摘要 + 5态互斥分布 + 历次清退记录

    Operator->>DetailUI: 点击 [课次清退/扣减]
    DetailUI->>API: POST /orders/:id/deductions/preview
    API->>DedSvc: previewOrderDeduction(orderId, actor)
    DedSvc->>DB: 校验持有人 + 查本单TS(FIFO) + 查本单/他单未来已排计数
    DedSvc-->>DetailUI: 返回5态分布 + lines[].slotPointsFifo + 温和提示计数

    Operator->>DetailUI: 输入各行节数(或点一键清零) + 填备注(兜底传凭证)
    Note over DetailUI: 端侧实时前缀和计算 P = sum(slotPointsFifo[0..k-1])<br/>与后端落盘值 100% 相等

    Operator->>DetailUI: 双要素弹窗盲输(原学员英文名/原单号 + 总节数)确认
    DetailUI->>API: POST /orders/deductions (L4 NetworkOnly)
    API->>API: requireRole + verifyActiveAccount + Zod 校验
    API->>DedSvc: createManualDeduction(actor, input)

    DedSvc->>DB: BEGIN TX
    DedSvc->>DB: SELECT student_profiles (升序ID) FOR UPDATE
    DedSvc->>DB: SELECT course_orders(orderId) FOR UPDATE (校验PAID+持有人)
    DedSvc->>DB: 校验双要素盲输 & 兜底凭证(1~5)
    DedSvc->>DB: SELECT timeslots WHERE order_id & student & UNSCHEDULED ORDER BY created_at,id LIMIT k FOR UPDATE
    alt 并发不足 (< k)
        DedSvc->>DB: ROLLBACK
        DedSvc-->>DetailUI: 409 INSUFFICIENT_UNSCHEDULED_LESSONS (刷新重试)
    else 充足
        DedSvc->>DB: UPDATE timeslots SET status='CANCELLED', cancelled_reason='DEDUCTION'
        DedSvc->>DB: INSERT credit_deductions + order_slices + proofs + state_logs + audit_logs
        opt 管理员兜底代办
            DedSvc->>M4: 同事务落盘站内浅黄卡 (原持有人 + 永久主管理员)
        end
        DedSvc->>DB: COMMIT
        opt 管理员兜底代办
            DedSvc-->>M4: 提交后异步投递 Email (DeliveryClient)
        end
        DedSvc-->>DetailUI: 201 Created (刷新购课单详情与 5 态摘要)
    end
```

#### 时序图 B：已划转课次的定向回转 vs 原学员已归档兜底清退

```mermaid
flowchart TD
    NeedRefund([原购课单存在已划转他孩的待排课次 m >= 1]) --> CheckArch{原购课学员状态?}
    CheckArch -- 正式在读 ACTIVE --> UseRev[进入划转弹窗选 接收孩子 -> 原学员]
    UseRev --> QueryCand[GET /orders/transfer/reverse-candidates<br/>列出归属原购课单的待排明细]
    QueryCand --> PostRev[POST /orders/transfer<br/>携带 sourceOrderId 精准锁定原单TS回转]
    PostRev --> BackToOrder[返回原购课单详情页<br/>按常态模式 ORIGINAL_STUDENT 清退]

    CheckArch -- 已归档 ARCHIVED --> Unlock[原购课单清退面板开启<br/>原学员已归档·兜底清退已划转待排]
    Unlock --> PickSibling[选定持课现役孩子 & 输入节数]
    PickSibling --> BlindOrder[双要素盲输: 原购课单编号 + 总节数]
    BlindOrder --> CommitFB[POST /orders/deductions<br/>mode=ARCHIVED_REALLOCATED<br/>扣课归属持课孩子 + 切片挂原购课单]
```

---

### 4.5 数据库与索引评估（零 DDL 迁移论证）

经核查 [migration_v010_m2_orders_and_deductions.sql](../../db-schema/migration_v010_m2_orders_and_deductions.sql) 与 `db-schema/schema.sql`，本次需求**无需任何新增迁移脚本或新索引**：

| 查询 / 锁行场景 | 命中既有索引 | 性能与并发评估 |
| --- | --- | --- |
| 按 `order_id` 查全量 TS 构建 5 态分布与 FIFO 序列 | `idx_timeslots_order (order_id, status)` | 单张 1v1 订单 TS 通常 1–50 行，索引点查 < 1ms |
| 事务内锁定本单待排 TS (`FOR UPDATE`) | `idx_timeslots_order (order_id, status)` | 配合全局单向锁序 `student_profiles(升序) → course_orders(id) → timeslots`，彻底序列化同单/同学员并发操作，零循环死锁 |
| `GET /orders` 过滤 `hasRefundableUnscheduled=true` | `idx_course_orders_student (student_profile_id, status)` + `idx_timeslots_order (order_id, status)` | 单页 `LIMIT 50` 配合相关 `EXISTS` 半连接，命中双复合索引，毫秒级返回 |
| `GET /orders/transfer/reverse-candidates` | `idx_timeslots_fifo` / `idx_timeslots_order` | 按单个 `fromStudentProfileId` 的 `UNSCHEDULED` 1v1 课次过滤并关联 `course_orders`，结果集极小（通常 < 20 条） |
| 同一购课单多次清退挂载 (`1 ↔ 0..N`) | `idx_deduction_slices_order (order_id)` + `UNIQUE(deduction_id, order_id, holder_account_id)` | 每次清退产生独立 `deduction_id`，天然支持一单多退，零唯一键冲突 |

---

### 4.6 前端交互架构与缓存边界

- **组件拆分与复用规范（强制遵守 `DESIGN.md` §4/§7/§8）**：
  - 新增独立组件 `dream-frontend/src/components/orders/OrderDeductionSheet.vue`：使用 `DreamBottomSheet` 承接清退表单、`DreamModal` 承接双要素盲输不可逆确认、`DreamFormInput` 与 `DreamButton` 承接输入与提交；弹窗内隔离 `modalError` + `fieldErrors`（`parseApiFormError`）；100% Tailwind CSS，严禁手写 `<style>` 或 `fixed inset-0`。
  - 价位显示严格复用 `usePriceTierStore` 与 `priceTierDisplay.ts` 的双显规范（图标 + 积分数 + 是否含 `+10` 备课费），全组件严禁出现“人民币”、“元”或 `¥`。
- **各视图改动边界**：
  1. **`OrderDetailView.vue`**：顶部补齐 5 态互斥守恒分布卡（待排细分唯一读取 `lessonDistribution`，消除与 `reconciliationSummary` 的双口径冲突）；`PAID` 1v1 单据操作区保留 `[ 课次清退/扣减 ]` 按钮（非资金持有人班长置灰并展示持有人提示；无可退待排时置灰并展示精准 `blockReason` 提示），点击直接打开 `OrderDeductionSheet.vue`；`OrderDeductionSheet.vue` 在常态存在已划转待排课次（$m > 0$）的只读说明行旁提供快捷按钮 **`[ 前往定向回转 ]`**（携带 `openTransfer=1&fromStudentId={holderId}&toStudentId={origId}&sourceOrderId={orderId}` 跳转 `OrdersView` 自动预填打开划转抽屉）；清退成功后刷新详情并实时更新顶部对账条与底部历次清退记录列表。
  2. **`CreditDeductionsView.vue`**：移除顶部 `[ + 发起课次清退 ]` 按钮、旧跨单清退抽屉与双要素确认弹窗及 `?studentProfileId=` 自动弹抽屉逻辑；顶部增加一行轻提示条（引导前往对应「已付款」1v1 购课单详情页操作）；保留 Pattern D（L3 IndexedDB 90 天/2000 条 Keyset 游标）纯历史台账检索、筛选与只读详情查看，搜索同时支持命中 `studentNickname`、`detailJson` 中的 `originalStudentCanonicalName`（归档兜底原学员）与去重 `orderId` 列表。
  3. **`OrdersView.vue`**：新增轻量筛选切换「仅看含可退待排」（支持通过 URL query `studentProfileId` + `refundableOnly=1` 自动激活筛选，**强制将 `studentProfileId` 与 `hasRefundableUnscheduled` 透传至服务端 `GET /orders`**，严禁仅拉前 50 条做端侧过滤）；已付款 1v1 卡片在 `refundableUnscheduledCount > 0` 时轻量展示 `待排 Z 节`；划转抽屉支持由路由 query `openTransfer=1&fromStudentId=...&toStudentId=...&sourceOrderId=...` 自动打开并预填，选定 `fromStudent` 与 `toStudent` 后自动拉取 `reverse-candidates`，存在可回转原单时通过 `DreamDrawerSelect` 选择常规 FIFO 或具体原单候选，**选中某原单候选后自动填充并锁定对应的 `priceTierPoints`、`extraPrepFeePoints` 与最大可回转节数上限**，彻底防手工错选报 409。
  4. **`StudentDetailView.vue`**：将原 `[ 课时清退/扣减 ]` 按钮替换为 `[ 查看可退购课单 → ]`，点击跳转至 `/(admin|monitor)/orders?studentProfileId={id}&refundableOnly=1`；归档阻断弹窗指引文案同步更新。
- **PWA L4 离线保护**：`OrderDeductionSheet.vue` 提交按钮与 `OrdersView.vue` 划转提交按钮监听 `navigator.onLine`，断网时置灰并展示离线不可用提示，严禁离线排队写资金单据。

---

## 5. 安全与合规设计 (Security Considerations)

1. **IDOR 物理隔离**：
   - `POST /orders/:id/deductions/preview` 与 `POST /orders/deductions` 均从已验签 JWT 读取 `actor.accountId` 与角色；班长仅能预览与清退 `order.holderAccountId === actor.accountId` 的单据，跨班长直接返回 `403 FORBIDDEN_NOT_HOLDER`。
   - 归档兜底模式额外强校验 `targetStudent.accountId === order.parentAccountId && targetStudent.status === 'ACTIVE'`，物理杜绝跨家庭扣减他人课次。
   - 定向回转强校验 `sourceOrder.studentProfileId === toStudentProfileId` 且两学员归属同一 `parentAccountId`，班长视角额外锁定 `ts.holder_account_id = actor.accountId`。
2. **高危操作二次验活（策略 B）**：`POST /orders/deductions` 与 `POST /orders/transfer` 均挂载 `verifyActiveAccount` 中间件，封禁/停用账号即时阻断。
3. **全局单向防死锁锁序**：
   - M2 全部清退与划转写事务强制遵守单一全局表级锁层级：**`student_profiles`（多学员按 `id ASC` 升序） → `course_orders`（按 `id ASC`） → `timeslots`（按 `created_at ASC, id ASC`）**，杜绝 `createManualDeduction` 与 `reallocateCredits` / 排课并发产生 `40P01` 循环死锁。
4. **敏感凭证私有隔离**：打款凭证强制校验前缀 `^private/dream/refunds/proofs/`，单文件上限与格式沿用现有预签名上传白名单（`JPG / PNG / PDF ≤ 10MB`），读取走 `fileAccessGuard` 鉴权签发短时效 URL。
5. **日志脱敏与零中文错误码**：`dream-core` 抛出全英文 `ApiError` + 大写错误码（新增 `ORDER_NOT_REFUNDABLE`、`ARCHIVED_FALLBACK_NOT_ALLOWED`、`REALLOCATION_SOURCE_ORDER_MISMATCH`），前端按 `errors.<CODE>` 翻译；审计日志仅记实体 ID、节数与积分，绝不输出敏感凭据或 PII 明文。

---

## 6. 风险与缓解措施 (Risks & Mitigations)

| 风险项 | 影响 | 概率 | 缓解措施 |
| --- | --- | --- | --- |
| **并发排课 / 划转与清退同时抢占同一待排 TS** | 高 | 中 | 事务内先锁订单行再对目标 `UNSCHEDULED` TS 执行 `FOR UPDATE`；锁定数 `< lessonCount` 立即整事务回滚抛 `409 INSUFFICIENT_UNSCHEDULED_LESSONS`，前端提示刷新重算 |
| **M5A 异常回退导致 5 态求和大于原购总节数** | 中 | 中 | 5 态守恒纯函数显式剔除 `status='CANCELLED' AND cancelled_reason='ABNORMAL_ROLLBACK'` 行，并配专项单测覆盖异常回退 + 划转 + 一单多退混合场景 |
| **旧客户端 PWA 缓存继续调用旧跨单清退载荷** | 高 | 低 | 旧跨单预览端点返回 `410 Gone (CLIENT_UPGRADE_REQUIRED)` 引导刷新升级；`CreateCreditDeductionSchema` 强制要求 `orderId` + `lines`，旧载荷在 Zod 入口层立即 400 Fail-Fast 拒绝 |
| **归档学员原单的划转课次分散在 2 个以上现役孩子名下** | 低 | 低 | 归档兜底模式按当前持课孩子分组单选、每次提交明确锁定 1 个 `targetStudentProfileId`，兼顾多孩归属清晰与零 Schema 改动 |
| **取消未来已排硬阻断后班长退学漏停固定课** | 中 | 中 | 预览接口同步查询本单未来已排 `Y` 与该学员他单未来已排 `W`，清退面板顶部提供双层温和提示卡与 `[ 前往课表 ]` 快捷跳转 |
| **`OrdersView` 开启「仅看含可退待排」后列表查询变慢** | 低 | 低 | 强制收窄至 `order_kind='ONE_ON_ONE' AND status='PAID'` 并使用相关 `EXISTS` 半连接命中 `idx_timeslots_order (order_id, status)`，单页 `LIMIT 50` |

---

## 7. 测试策略 (Testing Strategy)

| 测试层级 | 覆盖范围 | 核心验收用例 |
| --- | --- | --- |
| **L1 Core 单元测试 (`dream-core`, DI `mockDb`)** | `CreditDeductionService`、`CourseOrderService`、5 态分布纯函数、Zod Schemas | ① 5 态互斥守恒（正常 / 划转且他孩已结课 / 一单多退 / 含 `ABNORMAL_ROLLBACK`）；② 强提改价单分 2 次部分清退的 `slotPointsFifo` 前缀和 === 落盘 `totalPoints`；③ 存在本单/他单未来已排时放行清退并正确返回 `Y`/`W`；④ 常态拒退已划转课次 & 归档原学员兜底成功清退 + 双要素 `order.id` 校验；⑤ 定向回转 `sourceOrderId` 仅锁定原单 TS 及跨单不匹配拦截 |
| **L2 Backend 路由与鉴权集成测试 (`dream-backend`)** | `orders.routes.ts`、`OrdersController` | ① 新预览接口与新清退接口 200/201/400/403/409 全路径；② 班长越权清退他人持仓单 403；③ `verifyActiveAccount` 拦截封禁操作人；④ `GET /orders?hasRefundableUnscheduled=true` 与 `GET /orders/transfer/reverse-candidates` 契约校验 |
| **L3 Frontend 组件与视图测试 (`dream-frontend`, Vitest)** | `OrderDeductionSheet.vue`、`OrderDetailView.vue`、`CreditDeductionsView.vue`、`OrdersView.vue`、`StudentDetailView.vue` | ① 强提改价 `slotPointsFifo=[15,15,16]` 输入 1/2/3 节实时前缀和精确为 `15/30/46`；② 存在未来已排不禁用确认按钮且渲染本单/他单提示卡；③ 归档兜底开关切换与双要素文案/校验切换；④ `CreditDeductionsView` 无新建按钮；⑤ `StudentDetailView` 点击跳转带 `studentProfileId&refundableOnly=1` |
| **L4 规范与构建门禁** | 全仓静态检查与构建 | `npm run audit:ui --workspace=@topeetop/dream-frontend`、`bash deploy/scripts/audit-conventions.sh`、`npm run docs:check`、4 包 `npm run build` |

---

## 8. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 8.1 监控与结构化日志指标
依托 `@topeetop/telemetry-core` 结构化 JSON 日志（含 `trace_id`）关注以下关键业务信号：
- `CREATE_CREDIT_DEDUCTION` 成功率与按 `deductionMode`（`ORIGINAL_STUDENT` vs `ARCHIVED_REALLOCATED`）及 `isAdminFallback` 分桶计数。
- 关键异常错误码突增告警：`INSUFFICIENT_UNSCHEDULED_LESSONS`（并发冲突）、`DEDUCTION_CONFIRM_MISMATCH`（双要素输错率异常）、`ARCHIVED_FALLBACK_NOT_ALLOWED`、`REALLOCATION_SOURCE_ORDER_MISMATCH`。
- `GET /orders` 带 `hasRefundableUnscheduled=true` 与 `POST /orders/:id/deductions/preview` 的 P95 延迟（目标 `< 150ms`）。

### 8.2 回滚预案
- **零数据库回滚风险**：本期无任何 DDL 变更；已产生的 `credit_deductions` 与 `credit_deduction_order_slices` 记录与旧版数据结构 100% 同构（`detail_json` 仅做向后兼容字段追加）。
- **应用级一键回滚**：若上线后发现阻断性缺陷，直接回退 `dream-frontend` 与 `dream-backend`（含 `@topeetop/dream-core` 版本）至前一稳定发布镜像即可立即恢复旧版行为，无需数据修复或停机窗口。

---

## 9. 分阶段实施计划 (Implementation Plan · SDD 任务拆分)

本项目涉及资金核销、权限与跨包契约，按高风险档位执行完整 **`subagent-driven-development`**（每任务独立实施子代理 + 独立 Reviewer 复核）：

| 阶段 | 任务包 | 核心交付物 | 估时 |
| --- | --- | --- | --- |
| **Task 1 · Core 领域与 Mapper** | `dream-core` | 5 态守恒纯函数；`TimeslotMapper` 单据级 FIFO 锁行/统计与 `sourceOrderId` 定向回转 SQL；`CourseOrderMapper` `hasRefundableUnscheduled` 过滤与 `refundableUnscheduledCount`；`CreditDeductionService` 订单级预览 + 双模式清退；`CourseOrderService` 定向回转与候选查询；全量 DI `mockDb` 单测 | 1d |
| **Task 2 · Backend 路由与控制器** | `dream-backend` | 新增 `POST /orders/:id/deductions/preview` 与 `GET /orders/transfer/reverse-candidates`；移除旧跨单预览；升级 `POST /orders/deductions`、`POST /orders/transfer`、`GET /orders`、`GET /orders/:id`；`OrdersController` 与路由单测 | 0.5d |
| **Task 3 · Frontend UI 与双语联动** | `dream-frontend` | 新建 `OrderDeductionSheet.vue`；改造 `OrderDetailView.vue`、`CreditDeductionsView.vue`、`OrdersView.vue`、`StudentDetailView.vue`、`api/orders.ts`、`zh-CN`/`en-US` 双语文案与新错误码翻译；Vitest 测试 + `audit:ui` | 1d |
| **Task 4 · 全量联调与合包校验** | 跨包门禁 | `npm run core:sync` / `core:check`、4 包 `build` + `test`、`audit-conventions.sh`、`docs:check` 与端到端复核 | 0.5d |

---

## 10. Dream 本地架构规范自检表 (TDD Standards Self-Check)

| 规范检查项 | 校验结论 | 说明 |
| --- | --- | --- |
| **Docs First（PRD 先行）** | ✅ 通过 | 基于已红队封板的 `m2b_refund_orders.md` v2.1、`m2a_course_orders.md`、`m1a_student_profile.md` 编写，未私自发明业务规则 |
| **官方选型基线（零私自替换）** | ✅ 通过 | 沿用 Fastify + Zod、PostgreSQL `dream.` Schema、`DatabaseService`、`BaseMapper` + DI、Vue 3 + Tailwind CSS |
| **数据访问与 12 位短 ID 红线** | ✅ 通过 | 全部 SQL 归口 `dream-core` Mapper，显式 `dream.` 前缀，无自建连接池，零 DDL 变更 |
| **安全与 IDOR 闭环** | ✅ 通过 | 资金持有人与家庭归属全部在 Service 层按 JWT `actor.accountId` 强校验；写操作挂载 `verifyActiveAccount` 与 `FOR UPDATE` 确定性锁序 |
| **缓存与列表模式选型** | ✅ 通过 | 购课单列表沿用模式 C（服务端分页 + 索引过滤）；历史清退台账保持模式 D（L3 Keyset 离线只读）；清退与划转写入严守 L4 `NetworkOnly` |
| **双语错误码与前端弹窗规范** | ✅ 通过 | `dream-core` 零中文英文 `ApiError` + 大写错误码；前端复用 `DreamBottomSheet`/`DreamModal`/`DreamDrawerSelect` 且内置 `modalError` + `fieldErrors` 隔离 |
| **禁止代码侵入 TDD** | ✅ 通过 | 本文仅声明架构决策、数据流、JSON/Zod 契约与不变式，不含具体实现代码片段 |
