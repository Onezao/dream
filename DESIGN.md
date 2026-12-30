/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

# Dream 设计系统与 UI 架构规范 (Design System & UI Architecture)

本文档是 Dream（教务排课与分账管理系统）前端应用（`dream-frontend`）与交互原型（`prototype/`）的**视觉与交互唯一真相源（Single Source of Truth）**。整合了多角色工作台物理隔离、设计令牌（Design Tokens）、7 色智能日历规范、组件库选型、PWA 端侧缓存及全站中英双语（i18n）标准。

> **TL;DR（5 行速览）**
> 1. 四大工作台物理隔离；首页双焦点、最多 4 Tab；角色色只用于顶部 Banner。
> 2. 排版 18/16/14/12px（11px 仅 3 类白名单）；主色 Indigo，语义色严格受控。
> 3. 常规卡片只有中性/浅黄/浅红三种卡面，禁止投影；7 色仅限日历网格。
> 4. 100% Tailwind CSS，零手写 CSS；弹窗/抽屉/表单复用 `components/ui/*`。
> 5. 日历采用 7 色 + 代课双视角；PWA 四级缓存；全站 zh-CN / en-US。

---

## 1. 核心交互架构：公私分流与多孩日程聚合 (Interaction Architecture)

### 1.1 兼职角色自然聚合与公私物理分流 (Workspace Natural Aggregation)
针对“一个自然人拥有多重身份”（例如管理员兼任部分老师的班长，同时又是给自己孩子约课的家长）的业务现状，系统彻底抛弃生硬的顶部强制切换器，采用**“首页垂直分区聚合 + 底部最多 4 个 Tab 极简映射 + 金刚位按角色分行（单角色 4 个，双角色 8 个，三合一管理员 12 个）”**模型：
- **免生硬切换与公私分流**：
  - **首页双焦点**：首页上方集中呈现公事/教务待办（深色/微徽标），下方集中呈现自家孩子即将上课日程（浅色/活力徽标）；
  - **金刚区严格限额**：单角色仅 1 行 4 个金刚位；双角色（班长兼家长）2 行 8 个（第 1 行公事，第 2 行家庭）；三合一管理员 3 行 12 个（第 1 行平台运营，第 2 行教务调度，第 3 行家庭）；
  - **导航物理隔离**：自家孩子排课收纳于 **Tab 2【学员课表】**；负责的 50+ 外部学员教务收纳于 **Tab 3【教务中心】**；管理员基础配置（班长列表、价位字典、字典参数）收纳于 **Tab 4【管理与设置】**，根绝跨角色误操作与资金混淆。
- **色彩与主题暗示**：
  - **顶部身份 Banner**：家长夜蓝、老师深青绿、班长深梅红、管理员紫夜，低饱和 800/900 + 纹理，仅承载身份；
  - 页面内容区默认纯白底（表单录入页除外，详见 8.4）：公事与家庭功能区不再使用整块深色或浅灰背景，改由**深色图标/微徽标 (`text-slate-900` / `bg-white text-indigo-600`)** 在白底上自然区分；
  - **内容卡片按三种卡面分型（中性浅灰 / 浅黄提醒 / 浅红紧急），不按角色分色**（详见 2.2.1）；角色色只保留在顶部 Banner。

### 1.2 多孩家庭“首页时间流聚合与 Tab 2 默认 7 色周课表” (Family Agenda & Weekly Grid)
- **首页时间流聚合**：家长首页的【即将上课】卡片合并展现名下所有孩子的待上课程，卡片醒目标注孩子昵称（如 `[👧 Alice / 大宝]`），开课倒计时与 ClassIn 唤醒按钮一屏通览，无需下拉切换孩子。
- **Tab 2【学员课表】默认 7 色周课表网格（直观掌控整周排期）**：
  - 彻底取消长列表卡片流展现，默认直接呈现高直观度的**本周 7 色课表网格 (7-Color Weekly Calendar Grid)**，一眼看清全周上课时段与空闲；
  - 页面顶部常驻**吸顶多孩切换器**（如：`[ 👧 大宝 Alice (本周4节) ]` `[ 👦 二宝 Bob (本周2节) ]`），点击秒级下钻切换当前孩子课表；
  - 采用 7 色 Design Tokens 语义上色，点击网格格子滑出底部轻量操作抽屉（进班、请假、挪位、更换实际上课学员）；右上角保留 `[查看完整课表]` 直通完整日历原型。

---

## 2. 设计令牌体系 (Design Tokens)

### 2.1 字体与排版阶梯 (Typography - 4 级紧凑阶梯 18/16/14/12 + 日历特例 11)
为保障教务工具的高信息密度、成年家长易读性与 iOS Safari 安全防缩放底线，采用 **18 / 16 / 14 / 12 + 11 特例**：

- **字体栈**：`font-sans`（系统原生无衬线优先：`-apple-system, BlinkMacSystemFont, "PingFang SC", "Inter", "Segoe UI", Roboto, sans-serif`）；`font-mono`（12 位短 ID、订单编号、时间网格 `09:00`、积分金额核算、学员昵称编码 `AliceZ12`）。
- **字号阶梯**：

| 层级 | 字号 / 类名 | 字重与颜色 | 主要用途 |
| :--- | :--- | :--- | :--- |
| **L1** | `18px` (`text-[18px]`) | `font-bold tracking-tight text-slate-900` | 页面大标题、关键统计大数、迎宾语 |
| **L2** | `16px` (`text-[16px]`) | `font-semibold` / `font-bold` | 输入框（`h-11`–`h-12`）、卡片主标题、弹窗主项、主按钮 |
| **L3** | `14px` (`text-[14px]`) | `font-medium text-slate-800` | 次级正文、课程名、老师姓名、评语正文 |
| **L4** | `12px` (`text-[12px]`) | `font-medium text-slate-600` / `text-slate-500` | 辅助说明、标签徽标、时间戳、底栏；**严禁 `text-slate-400`；12px 为绝对下限** |

- **紧凑业务卡**：标题 `14px`、正文/辅助 `12px`、关键数字 `16–18px`（密度底线见 2.2.1），严禁低于 12px。
- **`11px` 白名单**：仅限 ① 单屏 7 列日历微卡片；② `sm` 高密度筛选微胶囊（8.1.2）；③ 表单分组序号圆标（8.4）。

### 2.2 基础色彩系统与四层收敛模型 (Color Palette & 4-Layer Hierarchy)

为避免页面配色花哨、确保真正的风险告警与 7 色日历具备雷达级辨识度，系统对除 7 色日历网格外的所有常规功能实施**“四层色彩收敛模型 (60-30-10 法则)”**：

1. **第一层：基座层 (Surfaces, 60% 基础骨架)**：
   - 页面底层背景：常规页面为**纯白 `bg-white`**（顶栏角色 Banner、底部导航，以及表单录入页 `bg-slate-50` 画布例外）；
   - 卡片表面：常规列表卡按 2.2.1 的“三种卡面与一个特例”分级呈现，**卡片容器严禁投影**；卡内子面反白 `bg-white`（表单录入页分组白卡例外见 8.4）；
   - 浮层与控件表面：弹窗、底部抽屉、输入框、表单控件保持 `bg-white`（表单内输入框常态 `bg-slate-50/70`、聚焦 `bg-white`），用于与页面建立层级；
   - 文字层次：遵循无障碍 AA 4.5:1 阶梯（`text-slate-900` 主字与核心大数 / `text-slate-700` 次字 / `text-slate-600` 关键表头与辅助信息，严禁 `text-slate-400`）。
2. **第二层：统一功能主色层 (Primary Brand, 30% 统一单色系)**：
   - **统一收敛为主色调——纯家长紫蓝色 (Indigo `#4f46e5` / `#eef2ff`)**；
   - **角色身份 Banner（身份识别例外）**：使用 2.2.2 的角色专属低饱和色，仅承担身份识别；主 CTA、底栏与焦点态仍统一 Indigo；
   - **金刚位图标容器 (King-Kong Quick Actions)**：全角色统一采用**白色圆形/圆角图标底** `bg-white text-indigo-600 border border-slate-200`，置于浅灰金刚位瓦片之上，彻底废除原本粉、绿、蓝、黄彩虹杂色；
   - **主/次操作按钮色彩归属**：主操作按钮 (Primary CTA) 统一使用 `bg-indigo-600 hover:bg-indigo-700 text-white`；次要操作按钮统一使用 `border-slate-300 bg-white text-slate-800 hover:bg-slate-50`（含【扫码 / 教室号】与【进入Classin】双按钮平权，完整按钮层级与类名详见 8.1.1）；
   - **移动端底栏 (Bottom Nav)**：激活项统一高亮为 `text-indigo-600`，未激活统一为 `text-slate-500`；
   - **孩子通用昵称标签**：统一收敛为浅紫蓝徽标 `bg-indigo-50 text-indigo-700 border border-indigo-100`。
3. **第三层：语义告警与状态反馈层 (Semantic Feedback, 10% 严格受控)**：
   - 严禁将语义告警色滥用于常规图标；仅在真正需要用户警惕或决策时触发：
   - 🔴 **危险 / 熔断 / 异常 (Danger / Rose)**：`text-rose-700 bg-rose-50 border-rose-200`（仅用于：开课前 `<3h` 临期请假/代课/挪位救火、`<3h` 老师紧急请假、顶栏未读消息小红点、开课倒计时 `<3h`）；
   - 🟠 **警示 / 待办 / 待补 (Warning / Amber)**：`text-amber-800 bg-amber-50 border-amber-300`（仅用于：`72h 续费预占 HOLD 催续`、课后评语尚未提交补录、周转账单待确认）；
   - 🟢 **成功 / 充足 / 完成 (Success / Emerald)**：`text-emerald-700 bg-emerald-50 border-emerald-200`（仅用于：课后反馈已写、时间充足可免费挪位、转账审核已通过）；
   - 2.2.1 的卡片标准中，常规列表卡面仅保留三种——中性浅灰、浅黄提醒、浅红紧急；白色只作为卡内子面、浮层与表单分组白卡（详见 8.4）。文字一律使用高对比中性黑灰，严禁字底同色与浅灰字。
4. **第四层：业务看板专属特例 (7-Color Calendar Grid)**：
   - 7 色 Design Tokens 仅限周度日历排课网格单元格微卡片独占（详见下文 3.2 节），全站其他区域禁止使用彩虹杂色，确保排课看板成为唯一的视觉焦点。

> 2.2.1 的三种卡面属于第一层基座表面的受控细分与降噪治理；2.2.2 的角色 Banner 属于第二层的身份识别例外。两者都不改变“主 CTA/底栏用 Indigo、语义告警严格受控、7 色日历独占”的总原则。

#### 2.2.1 卡片分级规范体系：三种卡面与一个特例 (Three Surfaces & One Exception)

常规列表卡面只允许 **中性 / 浅黄提醒 / 浅红紧急** 三种，另设 **失效/归档** 降级变体；白色只用于卡内子面、浮层与表单分组白卡（8.4），不存在白底焦点卡。

| 卡面 | 表面与边框 | 文字 / 标签 | 适用场景 | 禁止 |
| :--- | :--- | :--- | :--- | :--- |
| **中性卡** | `rounded-2xl border border-slate-300 bg-slate-50/70`；`shadow-none`，1px 边框不可省略 | 主标题/金额 `text-slate-900 font-bold`；正文/名称 `text-slate-700 font-semibold`；表头/辅助 `text-slate-600`；业务标签 `bg-slate-100 text-slate-700 font-bold border-0` | M2A/M2B/M5A/M5B/M4/M1A/M0 等全部常规业务卡与列表卡 | 禁投影；禁 `text-slate-400`；禁灰套灰（子块用 `bg-white` 或 `bg-slate-100`） |
| **浅黄提醒卡** | `rounded-2xl border border-amber-300 bg-amber-50/50`；`shadow-none` | 状态胶囊 `bg-amber-100 text-amber-900 border-amber-300` | 待办/待确认/待处理/临期提醒（待确认退款、待审核周转、临期续费 HOLD） | 普通卡禁止装饰性使用 amber |
| **浅红紧急卡** | `box-border w-full rounded-2xl border border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80`；`shadow-none` | 紧迫度用 rose 状态圆点表达；**严禁文字等级标签**（一级/二级/三级/紧急） | 开课前 `<3h` 授课保障期、`<3h` 临期请假/挪位、紧急代课/停课、异常考勤、资金/风控告警 | 普通卡禁止装饰性使用 rose；左侧粗边不得增加外框宽度 |
| **失效/归档卡** | `rounded-2xl border border-dashed border-slate-400 bg-slate-50/60 opacity-60`；`shadow-none` | 保持中性文字层级 | 已取消/已作废/草稿归档 | 必须同时具备虚线边框 + 降透明度 |

**通用硬规则**：
- 所有卡片容器统一 `box-border w-full`；常规列表卡严禁投影（`shadow-none`），轮廓由 1px 边框定义。
- 白色只用于卡内子面（状态胶囊、图标底、子面板、白色次要按钮）、浮层与控件；首屏唯一焦点靠排版层级建立（18px 纯黑标题、加粗倒计时、Indigo 主按钮，必要时左侧 Indigo 细条），全屏焦点卡目标 1 张，严禁新增第四种卡面。
- 除 7 色日历特例外，卡面颜色只允许上述三种 + 归档变体；emerald / indigo / purple / teal 只能出现在胶囊、图标、文字链、进度条与主按钮，严禁作卡面背景；rose / amber 按 2.2 第三层严格受控。
- **7 色周历特例**：仅用于 M3A 单屏 7 列 45px 视口微卡片；采用“呼吸感浅底 (50) + 语义边框 (200) + 深色高对比文本 (700/800)”，严格按 `colorCode` 上色并支持代课双视角；全站其他列表严禁彩虹杂色。
- **信息密度**：单卡目标 4–5 行、约 120–150px 高；390×812 一屏 3–4 张；字段分工为 ① 类型徽标 + 标题 + 关键数字 ② 对象/课程 + 短标签 ③ 1–2 行摘要 ④ 状态 + 紧凑行动按钮；正文 ≥12px，标题 14px，关键数字 16–18px，`11px` 仅限 2.1 白名单。

#### 2.2.2 角色身份 Banner (Role Identity Banner)

顶部全站常驻**角色身份 Banner**，兼具“工作台角色识别”与“页面导航”双重职责。统一采用各角色专属低饱和渐变色背景与暗纹理，并支持**随页面路由动态承载真实业务标题**：

| 角色 | 工作台空间名称 (Brand) | 低饱和 Banner 渐变色 (Tailwind Tokens) | 身份视觉暗示 |
| :--- | :--- | :--- | :--- |
| **家长端** | **家长工作台** (Family Center) | `from-slate-800 via-blue-900 to-slate-700` | 夜蓝，家庭与出资人 |
| **老师端** | **老师工作台** (Teacher Center) | `from-slate-800 via-emerald-900 to-slate-700` | 深青绿，教学履约 |
| **班长端** | **班长工作台** (Coordinator Hub) | `from-slate-900 via-fuchsia-950 to-slate-800` | 深梅红，教务调度 |
| **管理员** | **运营中枢** (Ops Hub) | `from-slate-900 via-violet-950 to-slate-800` | 紫夜，平台中枢 |

**核心硬性规则**：
- **高度规范与视觉紧凑**：Banner 高度严格收敛为 **`56–64px`**（比原 72px 压缩，将竖屏空间让给业务内容）；
- **动态承载真实业务标题 (Dynamic Real Page Title)**：
  - **首页 / 工作台首页 (Home Tab)**：Banner 主标题展示工作台空间名（如 `家长工作台` / `Teacher Center` / `班长工作台` / `运营中枢`），左侧保留用户头像首字母微标（`A` / `D` / `L` / `S`）；
  - **所有子页面与业务 Tab (Subpages & Child Tabs)**：Banner 主标题**100% 动态切换为当前页面的真实业务大标题**（18px 粗体白字，如 `学生课表`、`购课与账单`、`学员档案`、`消息中心`、`班长周转账单`、`教师课酬结算`）；
- **导航层级与返回按钮策略 (Navigation Stack)**：
  - **底部 4 个主 Tab**（首页、学员课表、业务中心、我的）：左侧不展示返回箭头，标题左对齐或居中；
  - **深入二级/三级子页面**（含独立单据详情页与表单页）：唯一吸顶 Banner 最左侧必须展示 **`< 返回`** 按钮（深色 Banner 上采用 `text-white/90 hover:bg-white/10`，详见 8.3），严禁在顶栏下方正文区内重复放置返回按钮。
- **常驻消息铃铛与未读数角标 (Persistent Notification Badge)**：
  - Banner 右侧统一常驻白色半透明通知铃铛图标；
  - 存在未读通知时，必须悬挂醒目红色未读数角标（`1~99`，超 99 显示 `99+`）；点击一键直达消息中心；
- **副标题瘦身与净化规约 (Subtitle Elimination & Meaningful Context)**：
  - **默认纯净单行，严禁废话复读**：绝大多数页面无需副标题，严禁展示角色自我解释型废话或同义徽章（详见 7.7 废话清零清单与页面标题映射表）；
  - **高价值上下文准入**：仅当存在明确增量业务上下文时，才允许紧贴主标题下方展示 1 行 12px 浅白辅助字（`text-white/70`），否则直接留白；
- **问候语首页专属铁律 (Greeting Hero Placement)**：
  - “晚上好，Leo / Amy / David”等迎宾问候语**100% 物理禁止出现在任何子页面**；
  - 严格只允许在【首页 / 工作台首页】的内容区首屏迎宾位展示，子页面首屏直接呈现业务表单、日历或列表；
- **多孩切换器不占顶栏 (Profile Switcher Decoupled from Banner)**：
  - 顶部 Banner 严禁放置多孩单选下拉框或切换胶囊；多孩档案切换统一收敛在 Tab 2【学员课表】的吸顶栏或【学员档案】内部；
- **角色默认语言规范 (Locale & i18n Default Strategy)**：
  - 老师角色默认界面语言为 **英文 (en-US)**；
  - 家长、班长、管理员默认界面语言为 **简体中文 (zh-CN)**；
  - 语言切换入口统一收归在【我的】(Me) 个人设置中，顶部 Banner 严禁放置语言切换开关。

### 2.3 间距、圆角与层级 (Spacing, Radius & Z-Index)
- **圆角标准**：卡片容器统一 `rounded-xl` (12px) 或 `rounded-2xl` (16px)；常规主/次按钮与输入框统一 `rounded-xl` (12px)；卡内紧凑小按钮 `rounded-lg` (8px)；日历单元格微卡片 `rounded-md` (6px)。
- **弹窗与遮罩层级 (Z-Index)**：
  - 日历表格首列时间冻结 (`freeze-col`)：`z-20`
  - 全局顶部工作台切换条 / 日历表头冻结 (`freeze-header`)：`z-30`
  - 日历左上角交叉冻结格 (`freeze-corner`) / 底部移动端导航栏：`z-40`
  - 抽屉面板 (`Bottom Sheet`) 与遮罩 Modal：`z-50`
  - 消息 Toast / 强提醒告警弹窗：`z-[100]`

---

## 3. 日历 7 色视觉规范与代课调度规约 (7-Color Calendar Standard)

### 3.1 营业时间窗与日历网格基座
- **营业时段**：每日 **06:00 - 00:00**（早晚均有高频排课需求）。
- **基础网格单元**：每个时间网格为 **30 分钟**，全天共 **36 个**基础日历网格。
- **班型占用标准**：
  - **1v1（1v1）**：标准授课 25 分钟，占用 **1 个日历网格（30 分钟）**（内含 5 分钟课间休息缓冲）。
  - **小班课（1vN）**：标准授课 50 分钟，连续占用 **2 个日历网格（1 小时）**。

### 3.2 7 色日历状态渲染矩阵与代课双视角 (Design Tokens)
日历系统对网格实施严格的 7 色基础排课渲染 + 1 种小班课专属冷青 (`TEAL`)，共 8 种状态渲染，特别对**代课场景实施双视角差异化染色**。为兼顾单屏 7 列高密度排课的可读性，单元格采用**“呼吸感浅色底 + 语义边框 + 深色高对比文本”**微卡片设计（同时保留高饱和度状态徽标色）：

| 颜色标识 | `colorCode` 枚举 | 状态名称 (中/英) | 单元格微卡片样式 (Tailwind Tokens) | 徽标强调色 (Badge) | 单元格缩写/角标规则 | 适用视角与核心业务说明 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 🟠 **橙色** | `ORANGE` | **固定位 / Fixed Slot** | `bg-orange-100 border-orange-400 text-orange-950` *(正式)*<br>`bg-orange-50/70 border-orange-400 border-dashed text-orange-800` *(续费预占 HOLD)* | `bg-orange-500 text-white` | 学员**规范英文名**或老师展示名前 **5 字符**（如 `Alice`、`BobL8`）<br>• 更换学员加注右上角极简【换】<br>• 续费预占加注右上角极简【预】<br>• 点击弹窗必显完整名 | **全端通用**：四周一轮买 4 排 4 的固定位正课（最高预占优先级）。到期前 72h 自动生成续费单并虚线预占（`HOLD`）。 |
| 🟡 **黄色** | `YELLOW` | **临时课 / Temporary** | `bg-yellow-50 border-yellow-300 text-yellow-900` | `bg-yellow-400 text-slate-900` | 学员**规范英文名**或老师展示名前 **5 字符**（如 `BobL8`）<br>• 更换学员加注右上角极简【换】<br>• 点击弹窗必显完整名 | **全端通用**：家长提前 1-7 天自主抢位预约的临时正课（支持单次连约 1~4 节）。 |
| 🔵 **蓝色** | `BLUE` | **被代课 / Sub Out** | `bg-blue-50 border-blue-300 text-blue-900` | `bg-blue-500 text-white` | 学员**规范英文名**或老师展示名前 **5 字符** + 右上角极简代课标识<br>• 点击弹窗必显原老师与代课老师完整名 | **仅在【原被代课老师、班长、家长/学员】视图显示**：提示本节课由代课老师上，不计原老师课酬。点击可弹窗查看代课老师信息。 |
| 🟣 **紫色** | `PURPLE` | **代上课 / Sub In** | `bg-purple-50 border-purple-300 text-purple-900` | `bg-purple-600 text-white` | 学员**规范英文名**前 **5 字符** + 右上角极简代课标识<br>• 点击弹窗必显完整名 | **仅在【代课老师】视图显示**：提示替同事代课并计入本人周课酬，点击可直接查看学员档案留言板掌握交接进度。 |
| ⚪ **灰色** | `GRAY` | **不可约 / Unavailable** | `bg-slate-100 border-slate-200 text-slate-600` | `bg-slate-200 text-slate-600` | 居中显示单字 **“休”**（英文 `Off`，过期后保持轻度弱化只读 **“休”**）；仅原本可约格过期后同色显示 **“过”**（英文 `Past`） | **全端通用**：老师未开放授课的日常休息时段、学员无课空白底格、家长单师脱敏不可约时段，或原本可约格已过期不可操作时段（已过期无课次时段全端只读，不可约课、请假、加开或锁定；已结课课次保持原课型色块，老师端/管理端过期请假格与今日调度过期锁格保持原标识并叠加轻度弱化 `opacity-60` 区分历史只读）。 |
| 🟢 **绿色** | `GREEN` | **空闲可约 / Available** | `bg-emerald-50/80 border-emerald-200 text-emerald-700 hover:bg-emerald-100` | `bg-emerald-500 text-white` | 居中显示单字 **“约”** | **全端通用**：老师常规开放授课且未被占用的空闲时段，家长点击可唤起预约/连约抽屉。 |
| 🔴 **红色** | `RED` | **已请假 / On Leave** | `bg-rose-50 border-rose-200 text-rose-700` | `bg-rose-500 text-white` | 居中显示单字 **“假”** | **全端通用**：老师主动标记临时闭麦请假或因老师原因暂停待排的时段。 |
| 🟩 **冷青** | `TEAL` | **小班课 / Group Class** | `bg-teal-50 border-2 border-teal-400 text-teal-950` | `bg-teal-600 text-white` | 连续双格贯穿 (56px)：顶行 **`[G]`** 徽标（代课并排 `代`）+ 下方 2~3 行文本区（英文长单词自动换行，**至少显示 10 字符**，**不展示人数**）；点击弹窗必显小班全称与授课老师完整名 | **老师日历、主理人、老师绑定班长与管理端可见**：50 分钟授课，连续占用 2 个网格（1小时），与 1v1 固定位合并排布，以几何双倍高与专属冷青色彻底区隔。 |

### 3.3 后端 DTO 预计算与前端“哑组件化” (`colorCode` 预下发)
为了杜绝前端在桌面端和移动端重复编写复杂的代课双视角与角色逻辑判断，系统实施**后端预计算色值策略**：
- **接口下发规范**：日历查询接口（如 `GET /api/dream/v1/schedule/timeslots`）在返回 TS 列表时，Service 层根据当前登录身份（Token 中的 `account_id` 与角色）与 TS 关联关系，直接在 DTO 中注入预计算字段：
  ```json
  {
    "id": "ts_1234567890",
    "lessonDate": "2026-11-10",
    "timeSlot": "09:00-09:30",
    "status": "scheduled",
    "colorCode": "BLUE",
    "isHold": false,
    "isTransferred": false,
    "actualStudentNickname": "AliceZ12",
    "shortLabel": "Alice"
  }
  ```
- **全端哑组件化**：前端组件仅需根据 `colorCode`、`isHold`、`isTransferred` 映射 Tailwind 样式类与角标，不持有复杂的代课视角推断逻辑，确保多端 100% 一致。

### 3.4 周度 Excel 冻结网格与连约交互规范 (Weekly Excel Grid & Multi-Slot UX)
- **单屏 7 列周度 Excel 冻结看板**：
  - 移动端与桌面端统一采用高信息密度的周度 7 列（周一至周日）网格布局；
  - 左侧第一列（36 个半小时时间轴 `06:00` ~ `23:30`）实施横向滚动粘性冻结（`sticky left-0 z-20`），顶部星期表头实施纵向滚动粘性冻结（`sticky top-0 z-30`）；
  - 支持顶栏【上一周】、【本周】、【下一周】无缝切换（前后各 12 周范围）。
- **底部抽屉面板 (`Bottom Sheet` / `t-popup`)**：
  - 点击 🟢【约】单元格时，底部滑出预约抽屉，支持选择 **【单约 1 节 (30m)】、【连约 2 节 (1h)】、【连约 3 节 (1.5h)】、【连约 4 节 (2h)】**；若后续连续网格已被占用或剩余 TS 资产不足，对应连约按钮自动置灰并提示原因。
  - 点击 🔵【被代课】或 🟣【代上课】单元格时，底部滑出代课详情与学员留言交接抽屉。

---

## 4. UI 组件库搭配与 100% Tailwind 铁律

### 4.1 组件库选型搭配与视觉分层 (TDesign + Dream* Primitives)
- **移动端触控优先场景 (`tdesign-mobile-vue`)**：
  - 家长端约课日历、学员个人档案、手机端快速留言与临时课预约抽屉，统一采用 **`tdesign-mobile-vue`** 承载底层交互机制（`t-popup`、`t-dialog`、`t-input`、`t-textarea`、`t-switch`、`t-checkbox`、`t-badge`、`t-icon`、`Toast`），保障单手触控、键盘收起与滑动阻尼体验。
- **管理看板与复杂财务报表场景 (`tdesign-vue-next`)**：
  - 管理员后台与班长工作台的排课批量调配、跨老师/学员的分账对账看板、双周结算导出表格，搭配 **`tdesign-vue-next`** 桌面级交互组件（如 `t-table`、`t-dialog`、`t-input`、`t-switch`、`t-checkbox`、`t-badge`、`t-icon`）。
- **共享视觉原语 (`src/components/ui/Dream*`)**：
  - 业务层统一封装共享 `Dream*` 基础组件（位于 `dream-frontend/src/components/ui/`），通过组合 Tailwind 原子类与 TDesign 交互内核，确保卡片、按钮、状态胶囊、表单分组、抽屉壳层与 `prototype/*.html` 保持 **1:1 视觉一致**。

### 4.2 样式开发红线 (Zero Custom CSS & Token Overrides)
- **100% Tailwind CSS**：所有间距、色彩、阴影、对齐、响应式断点与过渡动画必须 100% 使用 Tailwind CSS 原子类。
- **全局唯一的 TDesign Token 覆盖层**：`dream-frontend/src/style.css` 仅允许保留 `@tailwind` 三条指令及 `:root, :root[theme-mode='light']` 下的 `--td-*` CSS 变量赋值，用于将 TDesign 主题色统一对齐至 Indigo 主色（`#4f46e5`）、Rose/Amber/Emerald 语义色及 `12px`/`16px` 圆角体系，严禁在其中编写任何选择器样式规则。
- **`.vue` 文件零手写 CSS 铁律**：**所有 `.vue` 文件严格保持零 `<style>` 块且零任何自定义 CSS 规则**（也不得在业务代码中引入其他自定义 `.css` 文件），确保样式高度原子化、易维护与系统级一致。
- **安全渲染红线**：严禁在页面渲染中无防护使用 `v-html`，防止 XSS 攻击注入。

### 4.3 响应式断点规范 (Mobile & Tablet Responsive)
- **手机端 (`< 768px`, 默认视口)**：单列流式容器，底部常驻移动导航栏，高频单步操作统一采用底部抽屉（容器约束见 8.2.1）。
  - **视口密度**：390×812 下顶部身份 Banner 56–64px，列表卡密度遵循 2.2.1 底线；统计数字以一行概览呈现，不占用卡片正文行数。
- **平板端 (`md: >= 768px`, iPad 适配)**：自适应切换为双栏或卡片网格并列布局（`grid-cols-2`），侧边导航可折叠。
- **桌面端 (`lg: >= 1024px`)**：固定左侧导航栏 + 宽屏多列数据看板与右侧详情抽屉。

---

## 5. PWA 与端侧四级数据缓存策略 (PWA & Caching Hierarchy)

系统以 **PWA (Progressive Web App)** 为标准交付形态，即将接入 `vite-plugin-pwa`（Manifest + Service Worker，支持“添加到主屏幕 A2HS”独立窗口运行）；当前已实现 L2/L3 缓存，L1 Service Worker 待接入。端侧统一按四级缓存架构设计：

| 缓存级别 | 适用数据对象 | 缓存介质与策略 | 失效与更新机制 |
| :--- | :--- | :--- | :--- |
| **L1: 强缓存 (App Shell)** | 静态资源、HTML 离线壳、字体、图标 | CacheStorage (`CacheFirst`) | 随应用发版更新（hash 指纹驱动） |
| **L2: 静态字典与会话上下文** | 价位档位字典 (`price_tiers`)、当前账号身份与角色上下文、名下学员档案列表、`activeProfileId`、`user_preferences` | LocalStorage + Pinia (`StaleWhileRevalidate`) | 24 小时 TTL，或在用户切换档案/修改偏好时主动广播失效 |
| **L3: 业务只读快照与不可变流水** | 老师公开脱敏履历列表、当周 7 色已排课表视图快照；**以及已脱敏的不可变只读流水（M2B 课次清退记录、M3B 经办记录、状态流转历史与变动日志，及条件适用之出勤异常/授课历史/终态单据的近 90 天/2,000 条游标增量快照）** | IndexedDB `dream_pwa_l3_db` (`NetworkFirst` / Keyset 游标增量同步) | 基础快照弱网降级只读；不可变流水 0ms 端侧筛选排序 + 在线静默追平游标，离线标“离线只读 · 已同步时间”，超窗口冷历史在线回退服务端；登出强制清空 |
| **L4: 绝对零离线 (强制在线)** | 购课单支付确认、退款单、向平台转账单、排课并发抢位 (`SELECT ... FOR UPDATE`) | **严禁缓存 (`NetworkOnly`)** | 断网状态下操作按钮强制置灰阻断，Toast 提示“离线模式不可用” |

---

## 6. 全站中英文双语规范 (i18n Standards)

- **核心架构**：基于 `vue-i18n`（Composition API 模式），完整覆盖中文简体 (`zh-CN`) 与英文 (`en-US`)。
- **覆盖范围**：顶部与侧边导航、工作台标题、角色标签、表单 Label / Placeholder / 校验提示、7 色日历状态文案、单据状态枚举及全部后端业务错误码。
- **错误码统一拦截与自动翻译（对齐 `@topeetop/auth-core` 范式）**：
  - 遵循**“后端传标准 Code 与英文 Fallback，前端按 Code 翻译双语”**。
  - 前端统一请求封装（`src/utils/apiError.ts`）在捕获非 2xx 响应时，优先提取 `error.code || error.errorCode`：
    ```typescript
    const code = data?.code || data?.errorCode;
    if (code && i18n.global.te(`errors.${code}`)) {
      return i18n.global.t(`errors.${code}`);
    }
    return data?.error || data?.message || 'Request failed';
    ```
  - 语言包中集中以 `errors.<CODE>` 维护双语词条（如 `errors.CLASS_FULL`、`errors.ALREADY_ENROLLED`、`errors.NICKNAME_ALREADY_EXISTS`）。
- **表单输入校验第一道防线**：
  - 所有表单组件必须在客户端绑定基于 `vue-i18n` 的响应式校验规则，在用户触发提交前即时完成本地化校验与标红，避免向后端发送无效请求。
- **入口位置、无刷新切换与持久化**：
  - 语言切换入口统一放在【我的】(家长 / 老师 / 班长) 或管理员【管理与设置】，**不放在顶部身份 Banner / 顶栏**，避免与身份、通知入口争抢首屏；
  - 在设置项内提供 `中文 / English` 分段切换，即时生效，无需刷新；首选项持久化存入 `localStorage.getItem('dream_locale')`，初次访问自动根据 `navigator.language` 智能匹配。

---

## 7. 用户界面文案与合规表达规范 (UI Copy & Tone Standards)

为保障教育 SaaS 系统的专业度与亲和力，严禁在前端 UI 出现带有威权感、金融惩罚感或粗糙运营黑话的内部词汇。

### 7.1 敏感词屏蔽与前端脱敏映射红线
- 内部商务词、金融惩罚词与运营黑话的完整禁用/替代表统一见 [`docs/GLOSSARY.md`](./docs/GLOSSARY.md) §5；前端只使用表中的用户端语言。

### 7.2 按钮禁用与提示文案 (UX Copywriting)
- 当按钮不可用时，必须**置灰禁用**并在点击或 Hover 时提供客观温和的 Tooltip 引导，禁止使用“物理锁死”、“强行拦截”等生硬字眼。

### 7.3 终端文案去工程代号与业务动线铁律 (Zero Developer-Jargon)
- 严禁工程代号与研发过程措辞暴露（完整禁用词见 GLOSSARY §5）。
- **核心按钮文案收敛**：

| 旧文案 | 标准文案 |
| :--- | :--- |
| 【本机打开】/【打开 ClassIn】 | **【进入Classin】** |
| 【7 色网格】 | **【课表】** |
| 【打开 M1C】 | **【进入约课大厅】** |
| 【打开 M3A】/【M3A 完整日历】 | **【查看完整课表】** |
| 【打开 M4 通知原型】 | **【进入通知中心】** |
| 【去 M5A】 | **【资金移交】** / **【处理资产移交】** |

### 7.4 界面底层技术词汇物理消解 (Elimination of Technical Jargon)
- 完整禁用/替代映射见 GLOSSARY §5；严禁在面向用户的任何界面出现通信协议、异步队列或底层基础设施名称。

### 7.5 通知等级隐蔽化与自然业务表达 (Notification Tier De-quantification)
- 后端保留 `LEVEL_1/2/3` 技术调度分级；前端 100% 禁止等级编号词，统一用 `[紧急]` / `[重要]` + 业务类型（`[课程变动]` / `[代课安排]` / `[退款通知]`），副标题用自然事实陈述（如“老师因急事请假，已指派代课老师”）。

### 7.6 仪表盘卡片信息去重与单一事实原则 (Card Field Deduplication Standard)
- **严禁信息复读**：卡片各槽位（Tag / Title / Sub / Body / Foot）必须严格分工，同一词汇或同义时效表达严禁在单张卡片内出现超过 1 次；
- **待续费卡片标准规范**：
  - ❌ **消除冗余**：杜绝“顶部 72h + 副标题 72h 到期 + 底栏固定位待续费”的自相复读；
  - ✅ **标准分工**：
    - 顶部 Tag：**`[ 临期预警 ]`** 或 **`[ 最后 3 天 ]`**（生活化时间感知）；
    - 主标题 Title：**`固定位续费待确认`**；
    - 副标题 Sub：**`下轮课表：周二/四 18:00 (共8节)`**（呈现关键课程增量信息）；
    - 正文 Body：**`今日 18:00 前需确认，逾期将自动释放日历排期`**（清晰交代截止后果）；
    - 底栏 Foot：**`固定位自动续费单`**，右侧常驻 **`[ 去续费 ]`** 主按钮。

### 7.7 顶栏 Banner 动态标题与文案规范 (Banner Dynamic Titles & Subtitle Standards)
- **废话与自我解释型副标题物理清零**：
  - ❌ `多孩家庭 · 双语通知接收人` $\rightarrow$ ✅ **彻底移除**（绝大多数页面无需副标题，单行纯净标题更高级）
  - ❌ `母语外教 · 双语任务与课酬` $\rightarrow$ ✅ **彻底移除**
  - ❌ `Dream 教务 · 教务统筹` $\rightarrow$ ✅ **彻底移除**
  - ❌ `家长工作台` 旁边又挂徽标 `家长` $\rightarrow$ ✅ **消除同义重复，仅保留大标题**
- **各页面真实业务标题与有意义上下文映射表**：

| 模块路由 / 页面 | 导航层级 | Banner 真实大标题 (Title) | 允许展示的高价值副标 (Context Subtitle) | 右侧常驻操作 |
| :--- | :--- | :--- | :--- | :--- |
| **M0 首页** | 根视图 | **工作台品牌**（如 `家长工作台` / `Teacher Center`） | *（无副标题，保持大字纯净）* | 🔔 铃铛 (未读红点) |
| **M3A 学员课表** | Tab 2 主视图 | **学员课表** / `Weekly Schedule` | *（可选展示当前周次，如 `11.09 - 11.15`）* | 🔔 铃铛 (未读红点) |
| **M1A 学员档案** | 二级页/业务Tab | **学员档案** / `Student Profiles` | 班长端可选带 `共 50 位在读学员`，家长端留白 | 🔔 铃铛 (未读红点) |
| **M2A 购课录单** | 二级页 | **购课与账单** / `Course Orders` | *（无副标题，留白）* | 🔔 铃铛 (未读红点) |
| **M2B 退款中心** | 二级页 | **退款单明细** / `Refund Orders` | *（无副标题，留白）* | 🔔 铃铛 (未读红点) |
| **M4 消息通知** | 二级页 | **消息中心** / `Notification Center` | *（无副标题，留白）* | `[全部标为已读]` |
| **M5A 周转账单** | 二级页 | **班长周转账单** / `Weekly Transfer` | 可选展示周期如 `2026年第46周归集单` | 🔔 铃铛 (未读红点) |
| **M5B 老师课酬单** | 二级页 | **老师课酬结算** / `Weekly Settlement`| 老师端可选带英文对照节数说明 | 🔔 铃铛 (未读红点) |

### 7.8 全局术语一致性铁律 (`docs/GLOSSARY.md` SSOT)
- 所有前端 UI 文案与 `vue-i18n` 语言包（`zh-CN` / `en-US`）**必须 100% 对齐 [`docs/GLOSSARY.md`](./docs/GLOSSARY.md)**：
  - 课酬/费用单位统一使用 **`积分` / `Pts`**（严禁使用“点”或“点数”）；
  - 教师课酬分级统一使用 **`档位` / `Price Tier`**（严禁使用“价位”）。

---

## 8. 交互容器、按钮筛选与页面骨架规范 (Containers, Controls & Page Skeletons)

### 8.1 按钮与筛选控件全站统一规范 (Button Hierarchy & Filter Controls Standard)

- 全站统一使用下方**按钮与动作分级表 + 标准筛选分段器**，禁止自造第三套按钮/筛选样式。

#### 1. 按钮与卡内动作分级规范 (Button & In-Card Action Hierarchy)
| 按钮级别 | 适用场景 | 标准 Tailwind 类名 | 视觉表现与交互规范 |
| :--- | :--- | :--- | :--- |
| **主要按钮 (Primary CTA)** | 表单最终提交、确认收款、确认排课、购课结案 | `bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl h-10 px-4 font-semibold text-[14px] shadow-sm active:scale-[0.98] transition-all` | 全屏/弹窗内唯一焦点主按钮；允许极轻 `shadow-sm`，卡片仍 `shadow-none`；严禁单屏多个主按钮并列。 |
| **次要按钮 (Secondary Action)** | 取消、返回、修改草稿、查看修改日志、重置筛选 | `border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 rounded-xl h-9 px-3.5 font-medium text-[14px] active:bg-slate-100 transition-colors` | 白底深灰字，与主按钮平权；严禁弱对比灰字。 |
| **破坏性按钮 (Danger / Destructive)** | 提前结课解散、作废单据、清退课次、拒绝退款 | `border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 rounded-xl h-9 px-3.5 font-semibold text-[14px]` 或确认终态时的 `bg-rose-600 text-white` | 浅红警示底配深红字；点击强二次确认。 |
| **卡内紧凑小按钮 (Compact In-Card Action Pill)** | **卡片内触发待办核销、审批、调度或对象选取等状态变更动作**（如 `指派代课`、`确认收款`、`立即排课`、`选取`） | 统一 `h-7 rounded-lg px-2.5 text-[12px] font-bold whitespace-nowrap transition`：<br>• 浅红紧急卡：`border border-rose-200 bg-white text-rose-700 hover:bg-rose-50`<br>• 浅黄提醒卡：`border border-amber-300 bg-white text-amber-900 hover:bg-amber-50`<br>• 中性卡直接操作：`border border-indigo-200 bg-indigo-50/80 text-indigo-700 hover:bg-indigo-100/70` | 高度固定 `28px`；单张卡片右侧最多 1 个。 |
| **文字链动作 (Text Link Action)** | **卡片内纯跳转 / 只读查看 / 无业务状态变更**（如 `查看详情 →`、`学员档案 →`、`进入 ClassIn →`） | `inline-flex items-center gap-0.5 text-[12px] font-semibold text-indigo-600 hover:text-indigo-700 whitespace-nowrap hover:underline` | 仅用于只读穿透与跳转；需要审批/核销的待办主动作不得降格为文字链。 |

#### 2. 状态筛选分段器全站统一标准 (Segmented Filter Pills Standard)
- **唯一色彩两态铁律（严禁混用 Indigo 或带边框方盒）**：
  - **激活选中态 (Active Pill)**：全站唯一锁死深墨黑 **`bg-slate-900 text-white font-semibold border-0 shrink-0 rounded-full whitespace-nowrap transition`**（品牌紫蓝 `indigo-600` 专留给 Primary CTA，严禁用于筛选胶囊激活态）；
  - **默认未选中态 (Inactive Pill)**：全站唯一锁死中性浅灰 **`bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-medium border-0 shrink-0 rounded-full whitespace-nowrap transition`**。
- **两档尺寸规格（按空间密度选用，严禁自造第三套）**：
  - **`md` 标准列表胶囊**（`h-8 px-3 text-[12px]`）：用于购课单、退款单、学员/小班等常规列表顶部筛选（外层 `flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5`）；
  - **`sm` 高密度微胶囊**（`h-6 px-2.5 text-[11px]`）：专用于空间受限的多维筛选条（如 M3D 教师空闲大盘级别/时段筛选、M0 教务大厅 5–6 项一行等分 `flex-1` 筛选）。
- **筛选与选择触发器 (Drawer Picker Trigger · 全端禁用原生 `<select>`)**：
  - **手机与平板端全面禁用原生下拉框 (`<select>`)**：因本系统主要面向手机版与平板端触控使用，**全站筛选与表单选择场景一律严禁使用原生 `<select>` 下拉框或桌面悬浮小菜单**；
  - 选项 $\le 4$ 个的简单条件直接做成分段胶囊/紧凑选项卡；选项 $> 4$ 个或需选人/选月/选学员（如 `授课老师 ▾`、`所属班长 ▾`、`全部学员 ▾`、`更多月份 ▾`）时使用触发器：`border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium text-[12px] px-2.5 py-1.5 rounded-full flex items-center gap-1 shrink-0`（激活过滤时高亮 `border-indigo-500 text-indigo-700 bg-indigo-50/50`）；
  - **统一抽屉展开铁律**：点击触发器后，统一从底部滑出**半屏抽屉 (Bottom Sheet Drawer)**（含顶部拖动把手、按需搜索框、`h-11` 以上高触控行、当前选中 `✓` 与重置入口）。

---

### 8.2 页面容器与承载形式决策矩阵：弹窗 (Modal) 与独立详情页 (Dedicated Page) 权能边界

- 全系统交互场景按 **独立全屏页 (Page) / 底部滑出抽屉 (Drawer) / 居中轻量弹窗 (Modal)** 三分法物理隔离；重度单据详情严禁塞入居中弹窗。

#### 1. 交互容器承载形式决策矩阵 (Modal vs Drawer vs Page Matrix)

| 场景类型 | 必须采用的容器形态 | 适用业务场景清单 | 设计红线与技术约束 |
| :--- | :---: | :--- | :--- |
| **单据详情与重度台账 (Documents & Ledgers)** | **独立全屏页**<br>`Dedicated Page`<br>(拥有独立路由) | • **M2A 购课单详情与课次拆解页** (`/orders/:id`)<br>• **M2B 退款单审批与资产清算流** (`/refunds/:id`)<br>• **M5A 班长周转账单双视角核算详情** (`/transfers/:id`)<br>• **M5B 老师课酬单节数与薪酬对账详情** (`/settlements/:id`)<br>• **M1C 小班运营、排期总览与修改日志页** (`/classes/:id`)<br>• **M3D 沉浸式专用批量排课工作台** (`/scheduling/workbench`) | **严禁使用居中弹窗！**<br>• 必须拥有专属 URL 路由，支持浏览器前进/后退与深度链接直达；<br>• 顶栏常驻 `< 返回` 按钮；<br>• 单页自然竖向纵深流动，杜绝视口内盒中盒双重滚动条。 |
| **高频日历单步操作 (Cell Operations)** | **底部滑出抽屉**<br>`Bottom Sheet Drawer`<br>(自底向上滑出) | • M3A 日历单元格点击交互（进教室、挪位、请假、更换实际上课学员）<br>• 日历空闲格轻量约课（25/50min，占 1~2 个 30 分钟格）<br>• 老师 1~12 节批量请假报备抽屉<br>• 班长/老师切换多师负荷抽屉 | • 高度自适应（最大不超过屏幕高度的 85%）；<br>• 顶部常驻浅灰拖动把手条（Drag Handle）；<br>• 就地秒级闭环，点击背景遮罩或下滑平滑关闭，视口保持在原日历网格位置。 |
| **轻量确认与短输入 (Lightweight Modals)** | **居中紧凑弹窗**<br>`Center Modal`<br>(小巧卡片浮层) | • **破坏性操作二次确认**（提前结课解散承诺确认、作废单据确认）<br>• **极短字段单步录入**（管理员通道 B 特批急病请假原因录入框）<br>• **ClassIn 教室二维码/教室号扫码弹窗**<br>• **单张打款凭证大图灯箱预览** (`Lightbox`) | **严格白名单制，禁止塞入长列表！**<br>• 最大宽度严格限制在 340px ~ 360px；<br>• 单弹窗内容高度严禁超过首屏 60%，禁止弹窗内部产生滚动条；<br>• 包含清晰的标题、简短后果说明与【取消】/【确定】双按钮。 |

#### 2. 单据详情页标准化布局规范 (Dedicated Document Page Layout)
针对移出弹窗、转为独立页面的核心单据（购课单、退款单、转账单、课酬单），统一遵循三段式页面骨架：
1. **顶栏 (Role Banner Header)**：沿用 2.2.2 深色角色渐变 Banner，最左侧展示 `< 返回` + 页面真实标题（如 `购课单详情 · ord_xxx`）+ 右侧当前状态胶囊（如 `[已支付]`）；
2. **上半区 (Summary Card)**：采用中性卡呈现核心金额/积分大数字、经办人、关联老师/学员/小班及凭证缩略图；
3. **下半区 (Detail Ledger)**：全宽度展示 1~N 节 TS 课次拆分清单、状态标签、上课时间及审计变更时间轴；
4. **底部常驻动作栏 (Sticky Footer Bar)**：仅在需要经办动作时吸底呈现（如【确认收款】、【提交转账单】、【驳回】），无动作时留白。

#### 3. 重要状态变更二次确认铁律 (Confirmation Modal Standard for State Changes)
- **强制确认范围**：全站凡一键触发的不可逆或重要状态变更操作——包括**删除、提前解散、归档、重新激活、停用、启用、移出成员、撤排退池、撤销排课批、作废、放行结算、0 节归档、离职/交接、撤销/重授权、清除关键联系二维码或凭证**——**严禁一触即发**，提交前必须统一弹出 `DreamModal`（居中轻量弹窗）二次确认；
- **弹窗三要素**：每个确认弹窗必须清晰包含 **① 动作与目标对象**（如学员规范英文名、小班名、老师名或单据数）、**② 核心状态影响后果**、**③ 明确的「取消」与主操作按钮**（高危破坏性动作使用危险色主按钮）；点击「取消」或关闭遮罩时保持原状态不变且不写入任何业务或审计记录；
- **不重复叠加与豁免边界**：
  1. **已有不重复**：凡已配备确认弹窗或阻断式强提醒弹窗的操作（例如已过开课时间的「开课后操作强提醒」、带确认勾选框的解散弹窗等），严禁重复叠加第二层确认弹窗；
  2. **高频轻量操作豁免**：日历单格高频状态切换（关闭时段、恢复可约、恢复为休息、单格请假/销假）以及底部抽屉内已先展开二级原因表单再提交的动作，不额外叠加独立确认弹窗，以免拖慢日常排课与调度效率；
- **总则与模块细则分工**：本节为全站跨模块强制交互总则（新建与改造页面均须遵守），各具体业务动作的定制提示语与前置校验归口对应模块 `docs/prd/m*.md`。

---

### 8.3 页面返回按钮唯一位置规范 (Single Header Back Button Standard)
- **根视图（底栏 4 大主 Tab：首页 / 课表 / 教务中心 / 我的）**：
  - 唯一吸顶角色 Banner（`56–64px`）左侧**严禁放返回按钮**，仅展示当前页大标题，右侧放 🔔 消息铃铛等全局动作。
- **所有非根视图（含独立路由二级页、表单页 & Tab 内下钻子视图）**：
  - 返回按钮 **100% 收敛并固定在唯一吸顶角色 Banner 最左侧**（`h-8 px-2 -ml-1 rounded-lg inline-flex items-center gap-1 text-[13px] font-semibold text-white/90 hover:bg-white/10 active:bg-white/15 transition`，配 `chevron-left` 图标 + `返回`）；
  - **严禁在顶栏下方正文区内再放置第二条返回按钮、面包屑或返回条**，消除“双顶栏叠罗汉”与返回位置漂移。

---

### 8.4 表单页面视觉提质规范 (Form Page Polish Standard)
针对传统表单平铺单调的问题，在不违背“卡片零投影、克制用色”铁律的前提下，表单录入页作为 2.2.1 的白名单场景例外，统一以下 5 项提质标准：
1. **浅灰画布 + 分组白卡容器**：表单页底层画布使用 `bg-slate-50`，按业务逻辑将字段拆入多个独立白卡（`rounded-2xl border border-slate-200/80 bg-white p-4 space-y-3.5`），卡间 `space-y-3`，层次清晰。
2. **分组序号圆标**：每个白卡顶部的分组标题统一左侧带序号圆徽标（`h-5 w-5 rounded-full bg-indigo-50 text-indigo-600 text-[11px] font-bold grid place-items-center`）+ `text-[14px] font-bold text-slate-900`（如 `1. 学员与课程`、`2. 课次与计价`）。
3. **呼吸感输入控件**：单行输入与选择框常态 `h-11 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 text-[16px] text-slate-900 outline-none transition`（`16px` 踩准 iOS Safari 防自动缩放底线），聚焦态切为 `focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15`。
4. **触感选项卡或抽屉取代原生下拉框**：2~4 个高频枚举用 `grid-cols-2 gap-2` 紧凑选项卡（未选 `border border-slate-200 bg-slate-50/60 text-slate-700`；选中 `border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-500 text-indigo-950` + 右上角选中勾）；超过 4 个或选人/选课件/选档位统一走 §8.1.2 触发器 + 底部抽屉，严禁原生 `<select>`（§8.6）。
5. **实时试算摘要卡 + 吸底主提交栏**：金额/课次等试算汇总区采用柔色摘要卡（`rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3.5`）突出大数字；底部常驻吸底提交栏（`bg-white/95 border-t border-slate-200/80 p-3`）承载全宽 `h-11 bg-indigo-600 text-[16px]` 主 CTA。

---

### 8.5 交互原型 (`prototype/`) 顶部演示导航折叠规范
为方便客户在手机端真机/窄屏沉浸式预览原型页面（不被多层原型调试条挤占首屏）：
1. **折叠 / 展开开关**：所有 `prototype/*.html` 页面顶部的原型演示/角色切换导航栏，**必须提供一个清晰的折叠与展开按钮**（如 `[ ▲ 收起 ]` / `[ ▾ 展开导航 ]`）。
2. **收起态表现**：点击折叠后，完整原型演示工具栏收起隐藏，仅保留一枚极简紧凑小胶囊（如右上角半透明或吸顶微条 `[ ▾ 导航 ]`，不遮挡业务顶栏核心标题与操作按钮），将 `100%` 真实手机首屏空间让渡给业务界面。
3. **展开与状态记忆**：轻触小胶囊即可重新展开完整原型角色/场景切换条，可选通过本地存储记忆用户的展开/折叠偏好。

---

### 8.6 弹窗表单组件唯一性、报错隔离与选人抽屉铁律 (Frontend Vue Enforcement)
1. **严禁手写遮罩与原生表单控件**：`dream-frontend/src/views/**/*.vue` 严禁手写 `fixed inset-0` 弹窗/抽屉遮罩或原生 `<select>`；所有弹窗与抽屉必须统一使用 `components/ui/` 提供的 `DreamBottomSheet`、`DreamModal`、`DreamDrawerSelect`、`DreamFormInput` 与 `DreamButton`（由 `npm run audit:ui` 的 `no-raw-overlay-in-views` 自动阻断）。
2. **报错严禁泄漏到主页面**：弹窗/抽屉内的客户端校验错误与服务端接口异常（经 `parseApiFormError` 解析），**必须 100% 渲染在弹窗内部**（`DreamBottomSheet` / `DreamModal` 的 `:error-message` 横幅 + 字段级 `:error` 内联提示），严禁写入底层主页面的 `errorMessage`。
3. **关联实体禁填内部 ID**：所有需要关联班长、老师、学员、课件或账号的表单，一律通过 `DreamDrawerSelect` 选人抽屉或管理员专属 Email 查验（`lookupAccountByEmail`）完成选择，**严禁让用户输入 12 位内部 ID**（如 `accountId`、`teacherProfileId`、`monitorProfileId`）。
