/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# TDD — M1C 家长端未报满小班课浏览与线下联系主理人（Parent Group Class Discovery）

| 元数据项 | 内容 |
|---|---|
| **文档编号 / 路径** | `docs/tdd/m1c_parent_group_classes.md` |
| **对应 PRD** | [m1c_classes.md §4.3 / §6.6 / §8.4](../prd/m1c_classes.md) · [m0_workspace_and_home.md](../prd/m0_workspace_and_home.md) |
| **交互原型基准** | [prototype/m1c_parent_group_classes.html](../../prototype/m1c_parent_group_classes.html) |
| **关联架构规范** | [TDD_STANDARDS.md](../TDD_STANDARDS.md) · [CODING_STANDARDS.md](../CODING_STANDARDS.md) · [DESIGN.md](../../DESIGN.md) · [GLOSSARY.md](../GLOSSARY.md) |
| **项目规模** | 小型增量功能（Small · 预计 2–3 人日） |
| **文档状态** | Draft（待评审确认） |
| **创建与更新日期** | 2026-12-20 |

---

## 1. 背景与上下文 (Context)

Dream 系统现行 M1C 小班课采用**主理人承包自负盈亏制**，学费结算与拼班招收全部在线下微信私域闭环，并支持主理人将最多 `Max` 名「正式在读」学员轻量绑定入班（`AC-1C-17`）以投影课表与只读查看课件。

本次需求在**不改变“线下缴费、零线上申请、零线上分账”红线**的前提下，面向名下存在至少 1 名「正式在读」自家孩子的家庭账号（覆盖**纯家长**、**班长兼家长**、**三合一管理员**三类角色），在共享的家长【约课大厅】页面顶部增设 `[ 1v1 选老师 | 小班课 ]` 分段切换，实现：
1. 自动浏览全平台处于「正式开课」且未报满的小班课；
2. 点击联系弹窗获取小班主理人微信二维码与一键复制咨询话术，在线下完成咨询与缴费，再由主理人沿用 `AC-1C-17` 手动绑定入班；
3. 将家长领域第 1 个首页金刚位由 `📅 约临时课` 统一更名为 `📅 约课大厅`，让班长兼家长与三合一管理员也能从首页家庭行顺畅进入，并保持 Tab 3【教务中心】公私物理隔离。

---

## 2. 问题定义与改造动机 (Problem Statement & Motivation)

### 2.1 待解决痛点
1. **未报满小班缺乏家长侧可见入口**：家长无法主动发现全平台尚有空位的小班课，只能依赖主理人微信群私域触达，拼班成班效率低。
2. **双身份家庭入口存量视角错位**：调研现有代码发现，家长【约课大厅】页面（`/parent/teachers`）复用同一老师目录视图组件，但其视图模式判定未优先识别 `/parent/` 路径前缀，导致班长兼家长与三合一管理员从首页家庭行进入时误落入员工管理视角。
3. **跨班主理人联系信息安全暴露**：主理人微信二维码属于私有敏感文件（`private/dream/monitors/qr/...`），必须严格经登录态 + 正式在读孩子门禁 + 私有 S3 短时效预签名读取 URL 闭环访问，严禁公开域名直出或在列表接口批量下发原始存储键。

### 2.2 架构设计目标
- **零数据库迁移（Zero DDL）**：100% 复用现有表结构，不新增表、不新增字段、不新增定时任务与 M4 通知。
- **零敏感字段泄漏**：后端 DTO 白名单裁剪，物理隔离 `fee_points_per_lesson`、老师内部课酬、`progress_note`、操作日志与同班其他同学信息。
- **强实时失效拦截**：点击联系主理人前实时校验小班是否仍处于「正式开课」且未满员，避免家长联系已满员或已解散小班。

---

## 3. 范围界定 (Scope)

### ✅ In Scope (V1)
- **后端（`dream-core` + `dream-backend`）**：
  - 新增家长端未报满小班课只读查询服务与 2 个 REST 接口（列表查询 + 联系信息实时核验）；
  - 严格执行 JWT 登录态与「名下 $\ge 1$ 名 `ACTIVE` 正式在读自家孩子」双重门禁；
  - 复用既有私有文件预签名读接口（`POST /api/v1/files/read-url`，`resourceType: 'monitor_wechat_qr'`）获取主理人微信二维码；
  - 新增英文 `ApiError` 错误码：`FORMAL_STUDENT_REQUIRED`（403）、`CLASS_NO_LONGER_OPEN`（409）。
- **前端（`dream-frontend`）**：
  - 修复家长【约课大厅】页面对 `/parent/` 路径的视角判定，确保班长兼家长与三合一管理员从首页家庭行正常进入家长【约课大厅】并带 `< 返回`；
  - 统一将首页家庭行第 1 个金刚位文案更新为 `约课大厅` / `Booking Hall`；
  - 严格参照 [prototype/m1c_parent_group_classes.html](../../prototype/m1c_parent_group_classes.html) 实现顶部 `[ 1v1 选老师 | 小班课 ]` 分段切换、未报满小班列表（含缺省兜底、部分/全部已入班态、空/加载/错误/失效移除态）及「联系小班主理人申请加入」弹窗（含微信二维码预签名展示、缺失二维码兜底提示、多孩选择与一键复制话术）；
  - 补齐 `zh-CN` / `en-US` 双语文案与错误码翻译。

### ❌ Out of Scope (V1)
- 不做任何 DDL 迁移、不新增数据库表或列；
- 不做线上小班报名申请单、审批流、候补排队或 M4 站内消息/Email 推送；
- 不做线上学费收取、参考学费价格字段或独立“开放招生开关”；
- 不做 L3 IndexedDB 离线缓存（小班剩余名额与开班状态具实时性，列表走在线读取并在断网时展示常规加载失败重试态）。

---

## 4. 技术方案与系统架构 (Technical Solution)

### 4.1 整体架构与 C-S-M 分层职责

严格遵循 [CODING_STANDARDS.md](../CODING_STANDARDS.md) 的 `Controller → Service → Mapper` 分层与「一表一 Mapper」红线，SQL 全部收敛于 `dream-core` `*Mapper` 层：

```mermaid
flowchart LR
    FE["dream-frontend<br/>家长【约课大厅】视图<br/>(1v1 选老师 | 小班课 + 联系弹窗)"]
    API["dream-backend<br/>ClassesCoursewareController<br/>& FileController"]
    SVC["dream-core<br/>ParentOpenClassService<br/>(门禁校验 + 聚合排序 + 脱敏裁剪)"]
    MAP["dream-core 单表 Mappers<br/>StudentProfile / Class / ClassStudent<br/>TeacherProfile / MonitorProfile<br/>LearningProgress / Courseware / Timeslot"]
    DB[("PostgreSQL<br/>dream.*")]
    S3[("Private S3<br/>monitor_wechat_qr")]

    FE -->|"GET /api/v1/parent/open-classes"| API
    FE -->|"GET /api/v1/parent/open-classes/:id/contact"| API
    FE -->|"POST /api/v1/files/read-url"| API
    API --> SVC
    SVC --> MAP
    MAP --> DB
    API -->|"180s Presigned GET"| S3
```

| 层级 | 组件 | 核心职责 |
|---|---|---|
| **路由与控制层 (`dream-backend`)** | `classesCourseware.routes` + `ClassCoursewareController` | 挂载 `/parent/open-classes` 与 `/parent/open-classes/:id/contact`；仅经 `authenticateAndResolveProfile` 验签 JWT 并提取 `request.user.id`（不信任前端传参 `accountId`）；Zod 校验路径参数并透传标准响应壳 |
| **私有文件鉴权 (`dream-backend`)** | `files.routes` + `fileAccessGuard.adapter` | **直接复用既有实现**：`assertMonitorQrAccess` 已允许任意登录 `parent`（含纯家长、班长兼家长、三合一管理员）读取非离职班长（`status !== 'RESIGNED'`）的 `monitor_wechat_qr`，并校验 `key === monitor.wechatQrKey` 防越权枚举 |
| **领域服务层 (`dream-core`)** | `ParentOpenClassService`（支持全量 Mapper DI 注入） | ① 校验当前账号存在 $\ge 1$ 名 `ACTIVE` 自家孩子；② 编排多表 Mapper 批量查询在营小班、在读人数、已入班自家孩子、授课老师、主理人、在学课件（不含 `progress_note`）与未来排期摘要；③ 过滤 `activeBoundCount < maxStudents` 并按 `AC-1C-19(2)` 排序；④ 输出严格脱敏的白名单 DTO；⑤ 在 `/contact` 实时复核开班与未满员状态 |
| **数据访问层 (`dream-core`)** | 既有单表 `*Mapper` 增量只读方法 | 遵守“一表一 Mapper、SQL 显式 `dream.` 前缀、零自建连接池”：① 复用 `StudentProfileMapper` 按 `parent_account_id` 查 `ACTIVE` 孩子；② 复用 `ClassMapper.listByFilter({ status: 'ACTIVE' })`；③ 复用 `ClassStudentMapper.countActiveByClassIds` 并新增按 `classIds + studentProfileIds` 批量查询自家孩子在读绑定；④ 新增 `TimeslotMapper` 批量查询指定 `classIds` 未来 `SCHEDULED` 小班课次的时间槽摘要；⑤ 复用 `LearningProgressMapper` / `CoursewareMapper` / `CoursewareLevelMapper` 批量获取课件名与级别名（严禁回传 `progress_note`） |

### 4.2 端到端交互时序图

```mermaid
sequenceDiagram
    actor U as 家长 / 班长兼家长 / 管理员
    participant FE as dream-frontend (约课大厅)
    participant BE as dream-backend (Fastify)
    participant SVC as dream-core (ParentOpenClassService)
    participant S3 as Private S3 (Presigned URL)

    U->>FE: 进入家长【约课大厅】
    Note over FE: 根据 dreamContext.studentProfiles<br/>判断是否存在 status === 'ACTIVE' 孩子
    alt 无「正式在读」孩子
        FE-->>U: 隐藏顶部分段切换，仅展示 1v1 选老师<br/>（直链 ?tab=group 自动回落并温和提示）
    else 存在 >=1 名「正式在读」孩子
        FE-->>U: 顶部展示 [ 1v1 选老师 (默认) | 小班课 ]
        U->>FE: 切换至「小班课」
        FE->>BE: GET /api/v1/parent/open-classes (Bearer JWT)
        BE->>SVC: listOpenClassesForParent(actorAccountId)
        SVC->>SVC: 校验 >=1 ACTIVE 孩子 + 聚合未满小班 + 排序 + 脱敏裁剪
        SVC-->>BE: { children, items }
        BE-->>FE: 200 OK
        FE-->>U: 渲染中性卡列表（缺省兜底 + 已入班状态）

        U->>FE: 点击 [ 联系主理人申请加入 ]
        FE->>BE: GET /api/v1/parent/open-classes/:id/contact
        BE->>SVC: getOpenClassContactForParent(actorAccountId, classId)
        alt 小班刚满员 / 已归档 / 已提前解散
            SVC-->>BE: 409 CLASS_NO_LONGER_OPEN
            BE-->>FE: 409 Conflict
            FE-->>U: Toast「该小班当前已满员或已结束招生」并从列表移除该卡
        else 仍处于「正式开课」且未满员
            SVC-->>BE: 200 { monitorProfileId, monitorDisplayName, hasMonitorWechatQr, monitorWechatQrKey }
            BE-->>FE: 200 OK
            opt hasMonitorWechatQr === true
                FE->>BE: POST /api/v1/files/read-url (resourceType: 'monitor_wechat_qr')
                BE->>S3: 签发 180s GetObject Presigned URL
                BE-->>FE: { url, expiresInSeconds: 180 }
            end
            FE-->>U: 展示联系弹窗（二维码或缺二维码兜底提示 + 多孩切换 + 一键复制话术）
        end
    end
```

### 4.3 后端 API 契约与 Zod Schema

#### 接口 1：获取未报满小班课列表
- **Endpoint**：`GET /api/v1/parent/open-classes`
- **认证与门禁**：`Bearer JWT`；服务端从 JWT 解析 `actorAccountId`，实时查询名下 `ACTIVE` 且未软删的 `student_profiles`。若数量为 `0`，抛出 `ApiError('At least one active formal student profile is required', 403, 'FORMAL_STUDENT_REQUIRED')`。
- **列表选型模式**：遵循 [TDD_STANDARDS.md §2.1](../TDD_STANDARDS.md) **模式 A**（全平台「正式开课」且未报满小班总条数有界，常规 $< 100$ 条、JSON $< 50\text{KB}$），一次返回已排序全量脱敏列表，无需分页。
- **Response `200 OK` 结构**：

```json
{
  "success": true,
  "data": {
    "children": [
      { "id": "stu_01ab23cd", "nickname": "AliceZ12" },
      { "id": "stu_02ef45gh", "nickname": "BobL09" }
    ],
    "items": [
      {
        "id": "cls_98xy76zw",
        "name": "KET 冲刺精讲小班",
        "shortName": "KET周六A",
        "maxStudents": 4,
        "remainingSeats": 2,
        "teacherDisplayName": "David Miller",
        "scheduleSummaries": [
          { "weekday": 6, "startTime": "10:00", "endTime": "11:00" }
        ],
        "coursewares": [
          { "coursewareName": "KET Sprint", "levelName": "Level B1" }
        ],
        "monitorDisplayName": "Leo",
        "hasMonitorWechatQr": true,
        "enrolledChildIds": ["stu_01ab23cd"]
      }
    ]
  }
}
```

- **字段安全与缺省契约**：
  - `remainingSeats`：`Math.max(0, maxStudents - activeBoundCount)`，仅返回 `remainingSeats >= 1` 的小班；
  - `teacherDisplayName`：未委任老师（`teacher_profile_id IS NULL`）或老师档案不可用时返回 `null`，前端映射为「老师待定 / Teacher TBD」；
  - `scheduleSummaries`：空数组 `[]` 表示无未来已排课次，前端映射为「时间待定 / Schedule TBD」；
  - `coursewares`：空数组 `[]` 表示未绑定在学课件，前端映射为「课件待定 / Courseware TBD」；**物理禁止包含 `progressNote`**；
  - `enrolledChildIds`：仅包含当前家长账号名下在该班 `status = 'ACTIVE'` 的自家孩子 ID，**物理禁止暴露其他家庭学员 ID、姓名或精确已绑名单**；
  - **绝对禁用字段**：响应体中严禁出现 `feePointsPerLesson`、`monitorWechatQrKey`（列表态不吐出存储键）、`hasEverOrdered`、`autoRenewalPaused`、`processNote` 与任何日志字段。

#### 接口 2：获取小班主理人联系信息（含实时有效性复核）
- **Endpoint**：`GET /api/v1/parent/open-classes/:id/contact`
- **Path Params (Zod)**：`{ id: z.string().trim().min(1).max(12) }`
- **认证与门禁**：
  1. 校验登录态 + 名下 $\ge 1$ 名 `ACTIVE` 自家孩子（否则 `403 FORMAL_STUDENT_REQUIRED`）；
  2. 实时查询 `dream.classes` 与 `dream.class_students` 活跃人数：若小班不存在、已软删、`status !== 'ACTIVE'` 或 `activeBoundCount >= maxStudents`，抛出 `ApiError('This group class is no longer open for enrollment', 409, 'CLASS_NO_LONGER_OPEN')`。
- **Response `200 OK` 结构**：

```json
{
  "success": true,
  "data": {
    "classId": "cls_98xy76zw",
    "className": "KET 冲刺精讲小班",
    "shortName": "KET周六A",
    "monitorProfileId": "mon_11aa22bb",
    "monitorDisplayName": "Leo",
    "hasMonitorWechatQr": true,
    "monitorWechatQrKey": "private/dream/monitors/qr/mon_11aa22bb_xxx.png"
  }
}
```

- 当主理人尚未上传微信二维码（`wechat_qr_key IS NULL` 或为空串）或主理人处于不可用状态时：返回 `hasMonitorWechatQr: false, monitorWechatQrKey: null`，前端隐藏二维码区并展示固定兜底提示「主理人暂未完善微信，请联系您的班长」。

### 4.4 数据库变更与核心查询口径

- **DDL 变更**：**无（Zero Migration）**。完全复用现有 `dream.classes`、`dream.class_students`、`dream.student_profiles`、`dream.teacher_profiles`、`dream.monitor_profiles`、`dream.learning_progress`、`dream.coursewares`、`dream.courseware_levels`、`dream.time_slots`。
- **未来排期摘要聚合口径（UTC+8）**：
  - 查询条件：`slot_kind = 'GROUP' AND class_id = ANY($classIds) AND status = 'SCHEDULED' AND deleted_at IS NULL AND lesson_start_at >= NOW()`；
  - 将同一 `class_id` 下同一 `lesson_date` 连续相邻的两个 30 分钟时段（小班双格连排，如 `10:00-10:30` + `10:30-11:00`）先在内存按日期合并为单节时间窗（`10:00-11:00`），再按 `UTC+8` 周几（`1`–`7`，周一至周日）+ `(startTime, endTime)` 去重，按 `weekday ASC, startTime ASC` 排序，最多取前 4 个不同常规时段摘要（避免极少数临时调课碎片撑破卡片）。
- **列表排序口径（严格对齐 `AC-1C-19(2)`）**：
  1. 分层权重 `tier`：
     - `0`：已委任老师（`teacherDisplayName !== null`）**且**存在未来排期（`scheduleSummaries.length > 0`）；
     - `1`：已委任老师（`teacherDisplayName !== null`）但暂未排课（`scheduleSummaries.length === 0`）；
     - `2`：待委任老师（`teacherDisplayName === null`）。
  2. 同层内按 `remainingSeats ASC`（参考剩余名额越少越靠前，临近成班优先）；
  3. 仍并列时按 `name.localeCompare(other.name, 'zh-CN') ASC`，再按 `createdAt DESC`。

---

## 5. 前端技术设计与原型对齐 (Frontend Design & Prototype Alignment)

> **视觉与交互唯一参考基准**：[prototype/m1c_parent_group_classes.html](../../prototype/m1c_parent_group_classes.html) + [DESIGN.md](../../DESIGN.md)（100% Tailwind CSS，严禁 `<style>` 块与手写 `fixed inset-0`，统一复用 `components/ui/*`）。

### 5.1 存量关键缺陷修复（双身份家庭入口打通）

1. **修复家长【约课大厅】视角判定**：
   - 现状问题：`/parent/teachers` 页面复用老师目录视图，但其 `viewMode` 计算未优先判断 `/parent/` 路径前缀，导致班长兼家长（`primaryRole === 'monitor'`）与三合一管理员（`primaryRole === 'admin'`）从首页家庭行点入后误落入员工管理视图；
   - 修复方案：在视角计算最前增加 `/parent/` 路径优先判定（`/parent/` → 强制 `parent` 视图）；同时配置双身份进入 `/parent/teachers` 时的返回行为——顶栏显示 `< 返回` 回到各自首页（`/monitor/home` 或 `/admin/home`），纯家长通过 Tab 3 进入不显示 `< 返回` 且高亮锁定 Tab 3。
2. **首页家庭行金刚位统一更名**：
   - 将家长领域第 1 个金刚位（`home.quick.bookTemp`）的双语显示文案更新为：**`约课大厅`**（`zh-CN`）/ **`Booking Hall`**（`en-US`）；纯家长第 1 行、班长兼家长第 2 行家庭行、三合一管理员第 3 行家庭行均复用同一配置，零额外结构改动。

### 5.2 前端组件拆分与交互规范（对齐 `prototype/m1c_parent_group_classes.html`）

为保持既有 1v1 选老师页面职责清晰且避免单文件膨胀，将小班课列表与联系弹窗拆分为独立子组件，由家长【约课大厅】宿主页面挂载：

| 组件职责 | 复用 UI 基座 | 核心交互与状态 |
|---|---|---|
| **家长【约课大厅】分段壳** | `TeacherDirectoryView`（仅 `viewMode === 'parent'` 时生效） | 读取 `authStore.dreamContext?.studentProfiles` 过滤 `status === 'ACTIVE'` 的自家孩子集合：<br>• **无「正式在读」孩子**：不渲染分段切换，仅渲染 1v1 选老师；若 URL 携带 `?tab=group`，自动清理查询参数回退至 `1v1` 并弹出轻提示（`errors.FORMAL_STUDENT_REQUIRED`）；<br>• **有 $\ge 1$ 名「正式在读」孩子**：顶部渲染紧凑分段切换 `[ 1v1 选老师 | 小班课 ]`，默认选中 `1v1 选老师`；切至「小班课」时按需拉取 `GET /api/v1/parent/open-classes`（切回 1v1 不丢缓存，支持手动刷新）。 |
| **未报满小班课列表组件** | `DreamCard`（中性卡）、`DreamButton` | 严格参照 [prototype/m1c_parent_group_classes.html](../../prototype/m1c_parent_group_classes.html) 排版：<br>• 顶部轻量提示条：`剩余名额仅供参考，实际学位以主理人微信确认为准`；<br>• 4 种完整视图态：**加载中骨架占位**、**空列表态**（`当前暂无可报名的小班课`）、**加载失败态**（带 `[ 重试 ]` 按钮）、**正常中性卡列表**；<br>• 单卡展示：小班名称（含简称）、`Max N人 · 参考余 X 位`、授课老师（缺省`老师待定`）、常规上课时间（缺省`时间待定`）、在学课件与级别（缺省`课件待定`，无 `Process Note`）、小班主理人、固定学费提示（`学费由小班主理人线下收取，请加微信咨询`）；<br>• **多孩 / 已入班态**：全部「正式在读」孩子均在 `enrolledChildIds` 中时，卡片标注`自家孩子已在本班`且按钮置灰禁用（`已入班`）；仅部分孩子已入班时标注已入班孩子称呼，按钮保持可点供为其他孩子咨询。 |
| **联系小班主理人弹窗组件** | `DreamModal` 或 `DreamBottomSheet`、`DreamButton` | 点击 `[ 联系主理人申请加入 ]` 后先请求 `GET /api/v1/parent/open-classes/:id/contact`：<br>• 若返回 `409 CLASS_NO_LONGER_OPEN`：展示 Toast「该小班当前已满员或已结束招生」并立即将该卡从前端列表移除；<br>• 若 `hasMonitorWechatQr === true`：链式调用既有 `getPrivateReadUrl({ resourceType: 'monitor_wechat_qr', resourceId: monitorProfileId, key: monitorWechatQrKey })` 展示 180s 预签名二维码（图片加载中给轻量骨架，加载失败给重试提示）；<br>• 若 `hasMonitorWechatQr === false`：隐藏二维码区域，显示清晰提示框`主理人暂未完善微信，请联系您的班长`；<br>• **多孩选择与一键复制**：若当前账号存在 $\ge 2$ 名未入班「正式在读」孩子，弹窗渲染紧凑孩子切换胶囊（默认选首位未入班孩子），切换时实时刷新只读话术文本框；点击 `[ 一键复制话术 ]` 调用 Clipboard API（含降级 `execCommand` 兜底）并弹出成功 Toast。 |

### 5.3 i18n 双语与错误码映射

- 后端 `dream-core` 保持 100% 英文 `ApiError`，新增错误码：
  - `FORMAL_STUDENT_REQUIRED` → 中文：`需先有正式在读孩子档案方可查看小班课` / 英文：`An active formal student profile is required to browse group classes.`
  - `CLASS_NO_LONGER_OPEN` → 中文：`该小班当前已满员或已结束招生` / 英文：`This group class is now full or no longer open for enrollment.`
- 前端在 `i18n` 字典集中维护 `zh-CN` 与 `en-US` 的分段标签、缺省兜底词（`老师待定`/`Teacher TBD`、`时间待定`/`Schedule TBD`、`课件待定`/`Courseware TBD`）、学费提示、缺失二维码兜底文案、预设咨询话术模板及星期格式化标签。

---

## 6. 安全与隐私合规设计 (Security Considerations)

严格对照 [TDD_STANDARDS.md §3](../TDD_STANDARDS.md) 强制检查清单逐项落地：

1. **IDOR 物理隔离**：两个新接口均从验签后的 JWT 载荷提取 `request.user.id` 查询名下「正式在读」孩子，严禁接受请求参数传入 `accountId` 或 `studentProfileIds`；已入班标记 `enrolledChildIds` 严格限定为当前登录账号名下的孩子。
2. **「正式在读」双端门禁**：前端按 `dreamContext.studentProfiles` 隐藏入口，后端每次请求实时查询 `dream.student_profiles`（`status = 'ACTIVE' AND deleted_at IS NULL`）做最终物理拦截（防止旧缓存或直接调 API 绕过）。
3. **DTO 白名单零泄漏**：后端响应严格按白名单字段组装，从根源阻断以下敏感数据出库或下发：
   - 财务与成本：`fee_points_per_lesson`、老师内部课酬、购课单/清退单状态；
   - 他生隐私：同班其他学员姓名、ID、年龄与完整绑定名单；
   - 教学与审计：`progress_note`（未入班严禁可见）、小班操作日志与状态流转记录。
4. **私有二维码安全读取**：列表接口仅吐出布尔值 `hasMonitorWechatQr`；仅在 `/contact` 核验通过后下发 `monitorWechatQrKey`，并由既有 `/files/read-url` + `assertMonitorQrAccess` 校验 `key === monitor.wechatQrKey` 后签发 `180s` 私有 S3 预签名读取链接，严禁暴露公开桶链接。
5. **零写操作与零越权修改**：本特性 100% 只读，不触碰任何写事务、资金持有人或课次状态机。

---

## 7. 测试策略 (Testing Strategy)

| 测试层级 | 覆盖范围与关键用例 |
|---|---|
| **`dream-core` 单元测试（DI `mockDb`）** | `ParentOpenClassService` 单测：① 0 孩 / 仅 `UNBOUND` 试课 / 仅 `ARCHIVED` 孩子均抛 `403 FORMAL_STUDENT_REQUIRED`；② 仅返回 `ACTIVE` 且 `activeBoundCount < maxStudents` 小班（排除已满、已归档、已提前解散）；③ 验证 3 层排序权重 + `remainingSeats` 升序；④ 验证 `teacherDisplayName = null` / 空排期 / 空课件兜底与连续双格排期合并去重；⑤ 断言响应对象严格不含 `feePointsPerLesson`、`progressNote`、`monitorWechatQrKey` 与他生 ID；⑥ `/contact` 实时校验：已满员/归档/解散均抛 `409 CLASS_NO_LONGER_OPEN`，缺失二维码返回 `hasMonitorWechatQr: false, monitorWechatQrKey: null`。 |
| **`dream-backend` 路由集成测试** | 使用注入 Mock Service 测试 `GET /api/v1/parent/open-classes` 与 `GET /api/v1/parent/open-classes/:id/contact` 的 JWT 鉴权、Zod 参数校验、`403` / `409` 错误码映射与响应壳结构。 |
| **`dream-frontend` 单测与 UI 审计** | ① 班长兼家长与三合一管理员访问 `/parent/teachers` 正确落入 `parent` 视图；② 无正式在读孩子隐藏分段切换且 `?tab=group` 自动回退；③ 缺省文案、多孩部分/全部已入班、缺二维码兜底、一键复制话术、`409` 动态移除卡片；④ 通过 `npm run audit:ui --workspace=@topeetop/dream-frontend` 与前端构建。 |

---

## 8. 监控、可观测性与回滚预案 (Monitoring & Rollback)

### 8.1 监控与日志
- 复用 `@topeetop/telemetry-core` 结构化日志与 `trace_id` 透传；
- 关注指标：`GET /api/v1/parent/open-classes` 与 `GET /api/v1/parent/open-classes/:id/contact` 的 P95 延迟（目标 `< 200ms`）、`403 FORMAL_STUDENT_REQUIRED` 与 `409 CLASS_NO_LONGER_OPEN` 占比、`5xx` 错误率（目标 `0%`）；
- 日志严禁输出 `Authorization`、`monitorWechatQrKey` 预签名 URL 查询串等敏感字段。

### 8.2 回滚预案
- 因本次**零 DDL 迁移、零写操作、零存量接口破坏性变更**，具备极低风险的瞬时回滚能力：
  1. 若前端交互或视角切换出现异常，回退前端发布版本即可恢复原 `/parent/teachers` 与 `约临时课` 文案；
  2. 若后端查询出现性能或异常问题，回退后端镜像即可下线两个新增只读端点，对存量 1v1 约课与小班管理功能零影响。

---

## 9. 风险评估矩阵 (Risks)

| 风险项 | 影响 | 概率 | 缓解措施 |
|---|---|---|---|
| **多表聚合查询在未来排期数据量增大时产生慢查询** | 中 | 低 | 所有子查询均按在营 `ACTIVE` 小班 ID 数组做单次 `ANY($1)` 批量查询（零 N+1 查询）；`time_slots` 按 `class_id + status + lesson_start_at` 过滤仅取未来 `SCHEDULED` 课次，并监控 P95 延迟 |
| **双身份（班长/管理员）访问 `/parent/teachers` 时顶栏 `< 返回` 或底栏高亮错乱** | 中 | 中 | 在路由元信息与壳导航组件中显式区分纯家长（锁 Tab 3、无返回）与班长/管理员（带 `< 返回` 回到各自首页、不污染 Tab 3），并补齐前端自动化测试 |
| **线下未建档散客导致参考剩余名额与实际学位偏差** | 低 | 中 | PRD 与原型均已在列表顶部固化免责提示，联系弹窗引导加微信以主理人确认为准 |
| **旧缓存下 `dreamContext.studentProfiles` 未及时刷新导致前端短暂显隐偏差** | 低 | 低 | 后端 API 每次实时查库执行 `FORMAL_STUDENT_REQUIRED` 硬门禁；前端收到 `403` 时自动回退至 `1v1 选老师` 并隐藏分段切换 |

---

## 10. 分阶段实施计划 (Implementation Plan)

后续进入 `subagent-driven-development` 实施时，建议按以下 4 个清晰切片推进（总估 2–3 人日）：

| 阶段 | 任务切片 | 所属包 | 交付物与验证标准 |
|---|---|---|---|
| **P1 · Core 领域与 Mapper** | 增量只读 Mapper 方法 + `ParentOpenClassService` + 错误码与 DTO 类型 + 单元测试 | `dream-core` | `npm test --workspace=@topeetop/dream-core` 与 `npm run build --workspace=@topeetop/dream-core` 全绿 |
| **P2 · Backend 路由与联调** | `classesCourseware.routes` & `ClassCoursewareController` 新增 2 个端点 + 路由测试 | `dream-backend` | `npm test --workspace=@topeetop/dream-backend` 与 `npm run build --workspace=@topeetop/dream-backend` 全绿 |
| **P3 · Frontend 原型落地** | 修复 `TeacherDirectoryView` `/parent/` 视角判定 + 金刚位更名 + 小班列表与联系弹窗组件（对齐 `prototype/m1c_parent_group_classes.html`）+ 双语 i18n + 单测 | `dream-frontend` | `npm run audit:ui --workspace=@topeetop/dream-frontend`、`npm test --workspace=@topeetop/dream-frontend` 与 `npm run build --workspace=@topeetop/dream-frontend` 全绿 |
| **P4 · 端到端联调与收尾** | 核对三类角色（纯家长/班长兼家长/三合一管理员）与 0 孩/试课孩门禁、缺二维码兜底与 `409` 失效移除 + `core:check` / `docs:check` | 全栈 | 所有本地验证通过并释放本地端口 |

---

## 11. 本地架构合规自检表 (Architecture Self-Check)

| 序号 | 检查项（对照 `TDD_STANDARDS.md` & `CODING_STANDARDS.md` & `GEMINI.md`） | 状态 | 举证说明 |
|---|---|---|---|
| 1 | **Docs First**：是否基于已评审 PRD 编写，未私自发明业务规则？ | ✅ | 100% 依据 `docs/prd/m1c_classes.md §4.3/§6.6/§8.4`、`m0_workspace_and_home.md` 与 `prototype/m1c_parent_group_classes.html` |
| 2 | **官方选型零替换**：是否严格遵循 Fastify+Zod、PostgreSQL+`DatabaseService`、Vue 3+Pinia+Tailwind？ | ✅ | 无新增第三方重依赖，无私自替换框架 |
| 3 | **数据访问红线**：是否遵守一表一 Mapper、DI 注入、显式 `dream.` 前缀、零自建连接池？ | ✅ | 所有 SQL 收敛于 `dream-core` 单表 `*Mapper`，Service 经 DI 组合多表查询 |
| 4 | **资金与财课隔离**：是否确保零线上学费、零新单据、零 `fee_points_per_lesson` 泄漏？ | ✅ | 纯只读接口 + 白名单 DTO 裁剪，物理隔离财务与成本字段 |
| 5 | **安全与 IDOR 防线**：是否从 JWT 解析身份、校验正式在读孩子门禁、私有二维码走预签名读 URL？ | ✅ | JWT `request.user.id` 物理绑定 + 实时查库门禁 + 复用 `/files/read-url` 180s 私有签名 |
| 6 | **样式与组件规范**：前端是否 100% Tailwind、复用 `components/ui/*` 并锚定原型？ | ✅ | 明确对齐 `prototype/m1c_parent_group_classes.html`，复用 `DreamCard`/`DreamModal`/`DreamButton`，门禁跑 `audit:ui` |
| 7 | **i18n 与错误码规范**：`dream-core` 是否零中文且使用大写错误码？ | ✅ | 仅输出英文 `ApiError` + `FORMAL_STUDENT_REQUIRED` / `CLASS_NO_LONGER_OPEN`，前端按 `errors.<CODE>` 翻译 |
| 8 | **零数据库迁移与可回滚**：是否评估 DDL 影响与回滚方案？ | ✅ | 零 DDL 迁移，纯只读新增接口与前端视图，支持分钟级无损回滚 |
