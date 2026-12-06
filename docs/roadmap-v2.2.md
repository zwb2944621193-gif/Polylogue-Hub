# Polylogue 2.2 完整更新规划方案（产品升级与工程实施蓝图）

> 文档版本：v2.2.0-plan（2026-12-05 全面修订版）
> 适用基线：Polylogue 2.1.0（线上已部署，含移动端适配、小波可拖拽/真实 API、Agent 地图前端骨架、MCP Server 及 54 项全绿后端测试）
> 融合来源：原《Polylogue 2.2 架构演进路线图》 + 《Polylogue 2.2：Agent 编程与多 Agent 协作——实施指导》 + 《Polylogue 2.1 与 Orca 的工作流对比》 + 2.2 线上缺陷修复、体验升级与工程治理要求（含已确认决策 A1–A5）
> 共同开发：zwb2944621193-gif & Eutopia

---

## 0. 规划总览与已拍板的核心决策（A1–A5）

Polylogue 2.2 是项目从「多 Agent 对话与人工登记工作副本」迈向「**真正可动手写代码的团队级多 Agent 协作平台（AgentOS）**」的关键里程碑。本次规划在保持「**单机 SQLite、零外部必需依赖、未配置 Redis/Docker/WebPush 时优雅降级**」这一核心底线的前提下，将全部变更收敛为 **7 大主线、3 个可独立测试与上线的交付批次**。

### 0.1 已确认的 5 项架构与工程拍板结论

| 编号 | 决策项 | 拍板结论（2.2 唯一执行口径） |
| --- | --- | --- |
| **A1** | 模型代理与渠道策略 | 保留 2.1 全部渠道（官方直连 + `APIKEY.FAN` + 自定义 OpenAI/Anthropic 兼容中转站）；Runner 侧采用服务端**透传代理 + 一次性虚拟密钥（`pl_vk_*`）**，通过环境变量白名单 `POLYLOGUE_PROXY_ALLOWED_HOSTS` 控制可信中转域名，真实 API Key 绝不进入容器或 Runner 进程。 |
| **A2** | 桌面端顶栏与服务器配置 | 彻底删除桌面壳 `desktop/Polylogue.cs` 顶部的「合作模式」胶囊、服务器地址与状态信息栏及「⚙ 合作服务器」按钮；**在客户端内写死默认服务器地址（`https://119.45.71.176/`）**，不再提供界面切换入口，WebView2 全出血铺满窗口。 |
| **A3** | 移除「全局设置」范围 | **前后端同步彻底删除**：前端删除 `/admin/settings` 路由、页面（`AdminSettings.tsx`）、侧栏与「我的」入口；后端同步删除 `GET/PATCH /api/admin/settings`、`GlobalSettingsPatch`、`DEFAULT_GLOBAL_SETTINGS`、`_global_settings`、`settings.view_global` / `settings.update_global` 及旧测试。安全基线由代码默认策略、房间策略（`wb_rooms` policy）与服务端环境变量承担。 |
| **A4** | 中文注释覆盖粒度 | 覆盖**全部源码模块头、全部后端 API 路由、全部导出类与前端组件、全部核心业务逻辑与状态机/算法函数**；跳过 1–2 行简单 getter/内联回调，确保可维护性同时不制造废话噪音。 |
| **A5** | 分批滚动落地策略 | 按 **Batch 1（P0 Bug 修复 + 苹果式丝滑 UI/交互升级 + 小波基础演进 + Orca #1/#2 + 工程清理与安全/License 扫描）→ Batch 2（Agent 编程 Runner + 权威仓库 + 多 Agent 协作与合并队列 + 小波云端知识库与计划卡片）→ Batch 3（事件补拉/Web Push + 可选 Redis 多实例协调 + 3 分钟租约/Agent 地图 + 批量二分合并队列 + Orca #3/#4 同题选优）** 推进，每批均可独立回归验收与发布。 |

### 0.2 现状基线与 2.2 升级目标对照

| 领域 | 2.1.0 现状基线 | 代码位置 | 2.2.0 升级目标 |
| --- | --- | --- | --- |
| 会话与个人中心 | 老会话缺少 `id`/`created_at`，导致 `/api/auth/sessions` 报 500、设备数显示 0 | `auth.py`、`api.py:240-251`、`Settings.tsx` | 启动迁移补齐老会话 + 全路径容错读取，根治 500 与 0 设备显示 |
| 移动端入口 | 浏览器恢复标签或 PWA 收藏房间路径，冷启动直接落入 `/s/:id` | `main.tsx`、`manifest.webmanifest` | 固化 `start_url="/?entry=home"` + 移动端冷启动归位 `/` 任务主页 |
| Agent 执行能力 | `execute_task` 仅调用一次模型返回文本；`wb_worktrees` 依赖手工登记 | `workbench_state.py`、`workbench_api.py` | 新增 `runtime="runner"` 编程 Agent（云端容器 / 成员电脑节点），产出全以 Git 提交为准 |
| 服务器仓库与合并 | `<data>/repos/<rid>.git` 仅作远端镜像；逐个 worktree 验证；无测试命令时 `ci_status` 误标 `passed` | `merge_verify.py`、`intent_contract.py` | 升级为**权威仓库**；引入 `public_test_state`；退回自动生成关联修复任务；先串行队列后批量+二分 |
| 房间实时事件与推送 | 进程内 `state.sockets` 推送，无单调序号，断线仅靠全量快照；SW 无 Push | `workbench_state.py`、`sw.js` | `room_events` 单调 `seq` + WS `?after_seq=` 补拉 + 发件箱 `client_id` 幂等 + 可选 Web Push |
| 联通节点与容错 | 2 秒轮询，无租约与 fencing；掉线后任务卡死在 `claimed` | `links.py`、`node/agent.py` | 升级为 `/ws/node` + `git bundle` 节点 Runner；**3 分钟（180s）租约** + fencing token + 能力卡 |
| 小波（Polly）助手 | 前端静态词条 + 真实问答 API + 本地笔记；无开关、无角色生成、无受控高危卡片 | `PollyAssistant.tsx`、`workbench_api.py` | 支持设置开关、角色灵感生成、云端细粒度功能/按键+OpenAPI 知识库、中/高风险计划卡片、会议纪要多端同步 |
| UI 体验与桌面壳 | 交互偏生硬、宽屏定宽留白大；桌面壳带顶部合作模式条；全局设置冗余 | `styles.css`、`Layout.tsx`、`WorkComposer.tsx`、`Polylogue.cs` | 苹果式丝滑动画与线性自适应布局；极简桌面壳；侧栏折叠/置顶/删房；`@`/`#`/Emoji 升级；全删全局设置 |

---

## 1. 线上 P0 缺陷根因与修复方案（Batch 1 最高优先）

### 1.1 点「我的」弹出「服务器暂时无法处理请求」+「我的设备和登录会话显示 0」

- **实查根因（两项问题同源）**：
  1. 2.1 启动迁移函数 `backend/app/auth.py:migrate_auth_data()` 迁移了 `users` 和 `invites` 集合，但遗漏了从 2.0 沿用下来的 `sessions` 记录，老会话缺少 `id`、`token_hash`、`created_at` 字段。
  2. 点击「我的（`/me`）」时前端调用 `GET /api/auth/sessions`；后端 `backend/app/api.py:240-251` 直接下标读取 `s["id"]` 和 `s["created_at"]`，触发 `KeyError` 未捕获异常，被 `main.py:106` 全局异常处理器转换为 HTTP 500「服务器暂时无法处理请求」。
  3. 前端 `Settings.tsx` 捕获 500 报错弹出错误提示，`sessions` 状态保持空数组 `[]`，因此尽管手机与电脑均已登录同一账号，页面仍显示 `0` 台设备。
- **修复设计**：
  - `backend/app/db.py`：在 `Store` 中新增 `pairs(collection)` 方法，同时返回 `(key, record)` 便于从存储主键回溯 `token_hash`。
  - `backend/app/auth.py`：
    - `migrate_auth_data()` 补齐所有存量 `sessions` 记录的 `id`（`sess_<hash[:16]>`）、`token_hash`、`created_at`、`last_active_at`、`device_name`、`ip`，做到幂等无损迁移；
    - `user_sessions()`、`revoke_session_by_id()`、`revoke_user_sessions()` 统一改为迭代 `db.pairs("sessions")`，对畸形或缺失时间戳做容错处理。
  - `backend/app/api.py`：`list_my_sessions()` 全部改用安全 `.get()` 兜底，杜绝任何历史脏数据引发 500。
- **验收标准**：模拟插入缺少 `id`/`created_at`/`token_hash` 的 2.0 老会话记录，调用 `GET /api/auth/sessions` 返回 HTTP 200 并准确列出手机与电脑全部活跃会话，单点吊销与全端注销均正常。

### 1.2 手机版点进去默认进入房间而非任务主页

- **实查根因**：前端路由（`main.tsx`）和 `manifest.webmanifest` 本身指向 `/`，但手机浏览器重开时会自动恢复上次停留的 `/s/:id` 标签页，或用户在房间内执行「添加到主屏幕」固化了房间 URL。
- **修复设计**：
  - `frontend/public/manifest.webmanifest`：明确设置 `start_url: "/?entry=home"` 并更新名称为 `Polylogue 2.2`。
  - `frontend/src/main.tsx`：新增移动端（视口宽度 `< 600px`）冷启动守卫——检查 `sessionStorage` 启动标记，若为首次打开应用且当前路径命中 `/s/:id`，同时 URL 不含显式直达参数（`?join=`、`?from=notice`、`?after_seq=`、`?stay=1`），则在渲染前静默重定向至 `/` 任务主页。
- **验收标准**：手机端从浏览器书签或主屏幕 PWA 冷启动始终进入任务主页；点击推送通知、邀请链接或站内房间切换则正常直达目标房间。

---

## 2. 产品体验、UI 丝滑度与桌面壳升级方案（Batch 1）

### 2.1 苹果式丝滑体验与线性自适应布局

严格遵守**「不改变业务逻辑、接口契约和既有视觉规范」**前提，从以下四个维度重构前端交互体验：

1. **物理弹簧动画模型**：
   - 在 `frontend/src/styles.css` 引入统一动效令牌：`--ease-spring: cubic-bezier(0.22, 1, 0.36, 1)`、`--ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1)`、`--dur-fast: 160ms`、`--dur-base: 240ms`、`--dur-slow: 340ms`。
   - 按钮、卡片、列表项统一增加微按压反馈（`active: scale(0.98)`）；抽屉、弹窗、浮层菜单（`@` / `#` / Emoji）、侧栏手风琴与消息气泡入场采用连贯位移动效。
2. **渲染路径与帧预算优化（稳定 60/120fps）**：
   - 全部过渡动效严格限定于 GPU 合成层属性（`transform`、`opacity`），彻底杜绝 `width` / `height` / `top` / `left` 引发的回流抖动；
   - 流式文本输出（`text.delta` / `task_delta`）采用 `requestAnimationFrame` 合批更新与组件级 memo 隔离，避免高并发多 Agent 输出时整页重渲染；
   - 严格响应 `@media (prefers-reduced-motion: reduce)` 无障碍降级。
3. **手势连续性**：
   - 移动端侧边栏、右侧审阅/Worktree 抽屉与底部弹层支持顺滑跟手过渡、阻尼边界与 `touch-action: manipulation` 零点击延迟。
4. **线性自适应布局（解决桌面端最大化留白与比例失调）**：
   - 常规内容页（`.page`）：使用 `width: min(100%, clamp(960px, 88vw, 1680px))` 替代死板定宽；
   - 全局侧栏宽度：`clamp(224px, 15.5vw, 276px)`；
   - 工作台三栏网格：`clamp(200px, 14.5vw, 276px) minmax(0, 1fr) clamp(290px, 21vw, 390px)`；
   - 卡片网格、字号、内边距配合 `clamp()` 与 `auto-fill` 随窗口缩放线性变化，从 1280px 笔记本到 2K/4K 全屏最大化均呈现紧凑协调的视觉比例。

### 2.2 桌面壳精简、侧边栏改造与彻底移除全局设置

| 改造项 | 涉及位置 | 具体规划 |
| --- | --- | --- |
| **删去顶部合作模式与服务器信息栏（A2）** | `desktop/Polylogue.cs` | 彻底移除顶部的 `bar` 面板、「合作模式」标签、服务器状态文字、「⚙ 合作服务器」按钮及配置欢迎页；客户端直接写死默认服务器地址 `https://119.45.71.176/`，不再提供 UI 切换入口；WebView2 采用 `DockStyle.Fill` 全出血展示，仅在断网时显示极简错误与重试页；UA 升级为 `PolylogueDesktop/2.2`。 |
| **侧栏「团队管理」可折叠** | `frontend/src/components/Layout.tsx` | 将左侧「团队管理」分组改为可点击折叠的手风琴标题（带旋转 chevron 指示与平滑展开动画），折叠状态持久化至 `localStorage`。 |
| **审计日志移出侧栏** | `Layout.tsx`、`Settings.tsx` | 从侧边栏导航彻底移除「审计」入口，统一收纳在「我的（`/me`）」页面内的管理区，保持左侧主导航清爽。 |
| **侧栏房间置顶与删除** | `Layout.tsx`、`workbench_api.py` | 扩展用户偏好 `UserPreferences` 增加 `pinned_session_ids: string[]`（随账号多端同步）。侧栏每个房间行提供悬浮/紧凑操作按钮：置顶/取消置顶（置顶项固定顶部并带图钉标识）、删除房间（仅房主/主管理员可见，触发二次确认弹窗调用 `DELETE /api/sessions/{rid}`）。 |
| **彻底移除「全局设置」（A3）** | 前后端全量清理 | **前端**：删除 `AdminSettings.tsx`、移除 `/admin/settings` 路由、侧栏与「我的」入口及 `api/client.ts` / `mock.ts` / `types.ts` 中的对应代码。<br>**后端**：彻底删除 `GET/PATCH /api/admin/settings`、`GlobalSettingsPatch`、`DEFAULT_GLOBAL_SETTINGS`、`_global_settings`、`settings.view_global` / `settings.update_global` 及旧测试。<br>**安全基线承接**：容器出网白名单改由服务端环境变量 `POLYLOGUE_PROXY_ALLOWED_HOSTS` / `POLYLOGUE_EGRESS_WHITELIST` 管控；测试门禁与合规策略下沉为房间级策略（`wb_rooms` policy）与代码内置安全默认值。 |

### 2.3 房间发言框升级（`@` 成员强调 / `#` 文件引用 / Emoji）

- **移除静态 `@模型` 快捷栏**：彻底删去 `WorkComposer.tsx` 底部 `.wc-chips` 一排常驻 `@模型` 按钮，让输入区保持极简。
- **`@` 统一分组触发器（房间成员 + 房间 Agent）**：
  - 仅在用户输入 `@` 时弹出带模糊搜索与键盘上下选中的分组弹层：**「房间成员」**与**「房间 Agent」**。
  - **选中 `@Agent`**：在正文插入 `@Agent名 `，自动按文中提及顺序同步到派发队列 `targets`；仅当 `targets.length > 0` 时，在输入框上方极简显示当前执行顺序小胶囊（保障流水线/交叉模式下用户明确知晓先后顺序）。
  - **选中 `@成员`（聊天软件式强提醒）**：
    - 后端 `POST /api/sessions/{rid}/posts` 解析正文中的 `@成员名`，记录 `mentioned_user_ids` 字段，并立即通过 `user_sockets`（及 Batch 3 Web Push）推送 `type: "mention"` 提醒事件；
    - 前端 `RichText.tsx` 对 `@成员名` 渲染独立醒目徽章（`.at-member`），`Timeline.tsx` 为提及当前用户的消息卡片加上高亮边框与淡色底纹（`.post.mentions-me`），并在 `Workbench.tsx` 对话区顶部浮现可点击直达锚点的**「有人 @你」提示条**。
- **`#` 触发共享文件引用**：
  - 输入 `#` 弹出当前房间共享文件列表，选中后插入 `#文件名 ` 并自动将该文件 ID 挂载到本次发送附件列表中；原回形针按钮继续保留用于上传本地新文件。
- **内置轻量 Emoji 选择器**：
  - 输入区新增表情图标按钮，点击展开内置常用分类 Emoji 面板（零重型三方 Emoji 库依赖，不膨胀前端包体积），点击直接插入光标位置。

### 2.4 邀请码表单优化（`AdminInvites.tsx`）

- **已作废邀请码自动移出列表**：过滤隐藏 `status === "revoked"` 的历史记录，撤销操作成功后立即从当前表单移除，统计计数同步更新（所有历史撤销操作依然永久留存于不可删除的审计日志中）。
- **行内备注编辑**：为每条有效邀请码卡片增加「修改备注」按钮与行内输入保存交互，直接对接后端已就绪的 `PATCH /api/invites/{code}`（`note` 字段）。

---

## 3. 小助手「小波（Polly）」2.2 完整演进方案

| 能力模块 | 交付批次 | 详细设计 |
| --- | --- | --- |
| **1. 设置中支持关闭小波** | Batch 1 | 在 `UserPreferences` 新增 `polly_enabled: bool = True`；「我的与设置（`/me`）」的外观与偏好区提供「显示小波智能助手（Polly）」开关，关闭后全站不渲染小波悬浮球与对话层，偏好随账号多端同步。 |
| **2. 角色灵感助手（API 模型代配角色）** | Batch 1 | 在 Agent 创建/编辑与 `RolePicker.tsx` 中新增「✨ 让小波帮我定角色」折叠面板：用户输入项目背景与工作细节（可选 1–5 个角色）→ 调用 `POST /api/assistant/suggest-roles`，由小波当前绑定的 API 模型自动拆分协作角色并输出 `{name, summary, prompt}`（真实调用计入 `wb_usage`，无模型/Fake 模式提供结构化规则兜底）→ 用户点击「套用此角色」一键回填名称与 System Prompt。 |
| **3. 云端完整细粒度知识库** | Batch 2 | 服务端建立完整知识库 `backend/app/assistant_kb.py`（SQLite FTS/关键词+权重检索，不依赖离线包）：<br>① **软件全景交互词典**：细化到 Polylogue 每一个页面、面板、核心按钮与开关（路径、权限、适用场景与操作步骤）；<br>② **Schema 与策略自动生成**：启动时自动从 FastAPI OpenAPI Schema、`DEFAULT_POLICY`、`PERMISSION_TABLE` 生成实时条目，杜绝文档漂移。<br>新增 `GET /api/assistant/kb/search`，`POST /api/assistant/chat` 提问时先在云端检索 Top-K 条目注入上下文再调用模型回答（仅保留极简离线兜底）。 |
| **4. 动作风险分级与计划卡片** | Batch 2 | 建立后端动作注册表 `assistant_actions`：<br>① **低风险动作**（跳转页面、切换主题、打开面板/筛选）：直接执行；<br>② **中/高风险动作**（创建/修改房间策略、触发验证/队列调整、批量配置 Agent、撤销邀请码、调预算）：服务端先返回**「计划卡片（Plan Card）」**（含动作摘要、目标对象、参数预览、风险等级）→ 前端渲染确认卡片，高风险需密码二次确认（Step-Up Auth）→ 执行后强制写入 `append_audit`，打标 `via_assistant: true`（「由小波代为执行」）。 |
| **5. 会议纪要自动生成与多端同步** | Batch 3 | 将小波个人笔记与团队会议纪要从 `localStorage` 迁移至服务端表（`wb_notes` / `wb_meeting_minutes`），实现手机与电脑跨端同步；会议纪要直接订阅模块 1 的 `room_events` 日志，自动提炼议题、决策结论、待办分工，并为每条记录附上**原出处跳转链接（`session_id` + `event_seq` / `post_id`）**，保留透明提示「小波正在记录」与 Markdown 导出。 |

---

## 4. 吸收《Polylogue 2.1 与 Orca 的工作流对比》全部 4 项改进

本节按实施顺序完整吸收《Orca 工作流对比》提出的 4 项高价值机制，并无缝融入 Polylogue 的多人多 Agent 协作闭环：

### 4.1 改进 1：统一「可以合并」与「测试通过」的机器可读状态（Batch 1）

- **解决痛点**：2.1 在未配置测试命令时，虽界面显示黄色提示，但 `verify_candidate` 仍写入 `verdict="passed"` 与 `tested_without_suite=True`，验证 API 将 `ci_status` 映射为 `"passed"`，四组合验证同样返回 `"passed"`，易误导自动化代理或成员误判测试已通过。
- **方案设计**：
  - 在 `backend/app/merge_verify.py` 引入标准推导函数 `public_test_state(run: dict) -> Literal["passed", "failed", "not_run", "unknown"]`：
    - `verdict == "conflict"` 或 `recipe == "merge-only"` 或 `tested_without_suite is True` → `"not_run"`；
    - `tested_without_suite is False` 且存在 `candidate_sha` 且 `verdict in ("passed", "failed")` → 返回对应 `"passed"` / `"failed"`；
    - 缺失证据的历史记录 → `"unknown"`。
  - 在 `verify_candidate`、`db.get_test_run` / `list_test_runs`、四组合验证 `_run_combo_case` 与工作副本卡片统一输出 `public_test_state`，并保留独立的 Git 合并状态（`conflict_status`）。
  - `workbench_api.py:verify_worktree_api` 严格映射 `ci_status`：仅 `public_test_state == "passed"` 时为 `"passed"`，`failed`/`conflict` 为 `"failed"`，`not_run`/`unknown` 统一映射为 `"none"`。
  - 房间策略新增 `require_test_suite: bool = False`（及必选私有用例列表）；`publish_verified` 发布前强制校验：要求跑测试的房间只接受 `public_test_state == "passed"`，规定了必选私有用例的房间核对即将合入的 `candidate_sha` 已通过该私有用例。

### 4.2 改进 2：一次退回直接生成关联的幂等修复任务并自动复验（Batch 1）

- **解决痛点**：2.1 的 `reject_worktree` 仅修改状态并写事件，评审者需手工复制失败日志和差异行转述给 Agent，返工链路断裂。
- **方案设计**：
  - **后端（`workbench_api.py:reject_worktree`）**：扩展请求体 `WorktreeAction`，新增 `annotations: list[dict]`（含 `sha`、`path`、`line_start`、`line_end`、`comment`）、`failed_run_id`、`create_fix_task: bool = True`、`target_agent_id`、`idempotency_key`。在同一数据库事务中完成 Worktree 状态更新、防重幂等检查（连续点击两次退回仅生成 1 条任务）、以及创建关联修复任务（`wb_posts` + `wb_tasks`，携带 `worktree_id`、`parent_run_id`、`reviewed_sha`、`annotations` 与脱敏后的失败摘要；私有用例仅附已获准回传的用例编号与脱敏摘要）。
  - **前端（`WorktreePanel.tsx` / `Reviews.tsx`）**：退回弹窗支持勾选失败用例、输入/附加行级差异评语并确认接收者；行定位绑定 `sha + path + line`，若新版差异中该行消失则保留旧版定位并提示评审者复核；修复产生新提交后沿用原配方复验，页面并排展示「**上次失败 → 本次复验**」状态对照，受改动影响的旧审阅结论自动转回待复核。
  - **任务卡关联外部事项**：任务卡与工作副本支持登记可选 `external_ref`（GitHub Issue / PR 链接与编号），支持从失败检查一键回跳房间、工作副本与负责人。

### 4.3 改进 3：跨设备接手增加「本次执行」身份与私有任务归属保护（Batch 3）

- 在 2.2 租约机制（`attempt`、`fencing_token`、3 分钟 TTL）上，明确区分任务 `Task` 与单次执行 `Run / Dispatch`，每次执行持久化 `run_id`、`node_id` 与最近可读取的 `checkpoint_sha`。
- 节点上报完成或检查点时，服务端在同一事务内核对 `run_id + node_id + 有效租约 + fencing_token`；旧设备掉线重连后迟到的完成消息被 `409 lease_lost` 拒绝，仅记入历史审计，绝不覆盖新接管设备的任务状态。
- **私有验收强保护**：绑定成员私有用例的任务严格锁定在该成员本人获授权的设备集合内，不允许其他成员设备领取接管；UI 清晰并列展示「任务仍在进行」与「已由设备 B 接手」。

### 4.4 改进 4：区分「拆分协作」与「同题选优（Parallel Race）」（Batch 3）

- 建任务时支持选择并行模式：
  - **拆分协作（Split & Compose）**：多个 Agent 修改互补模块，配合接口意图声明与四组合验证确保 `A + B` 联合通过；
  - **同题选优（Parallel Race）**：多个 Agent 从同一 `base_sha` 出发解决同一问题，共享相同验收配方与单任务预算上限。
- 第一版在现有 `WorktreePanel.tsx` 增加**同题选优比较视图**：按同一 `race_group_id` 聚合候选分支，并排对比 `public_test_state`、耗时、Token 费用、改动文件数/增删行与 Diff 预览，由负责人择一送入合并队列，其余候选分支一键归档关闭。

---

## 5. Agent 编程（Runner）与多 Agent 协作架构（Batch 2）

本节完整融合《Polylogue 2.2：Agent 编程与多 Agent 协作——实施指导》，并在模型代理渠道上严格按 **A1** 执行。

### 5.1 核心架构与不可违反的 9 条设计原则

**一句话架构**：服务器负责协调（权威仓库、任务、事件、合并队列），Runner 负责执行（在云端容器或成员电脑上驱动现成编程 Agent）。**Runner 的产出只有 Git 提交，主分支只有服务器（`publish_verified`）能写。**

1. **Runner 只产出提交**：文件数、增删行、Diff 预览全部由服务器基于 Git 权威仓库计算，绝不轻信 Agent 自述。
2. **主分支只由服务器写入**：任何 Agent、Runner、成员（含管理员）都不能绕过合并队列直写主分支。
3. **不共享工作目录**：严格一任务一 worktree 一分支（`agent/<task_id>`），杜绝并发文件踩踏。
4. **测过的提交 = 合入的提交**：完整沿用 2.1 创新点 A（原子 `update-ref` + 回执引用），不设绕过通道。
5. **凭据不进执行环境**：真实 API Key 与远端 Git 凭据永远留在服务器，容器/进程只拿一次性虚拟密钥 `pl_vk_*` 与代理地址。
6. **不模拟 Agent 原生没有的权限模式**：若适配器原生不支持 `every_command` 逐条审批，则直接**拒绝启动**并说明原因。
7. **编排层只看能力声明，不看厂商名字**：通过 `Capabilities` 驱动调度与 UI，业务代码零 `if provider == "claude"` 硬编码。
8. **兼容与优雅降级**：单机 SQLite 仍是默认形态；未安装 Docker 时云端 Runner 清晰提示「不可用」，其余功能 100% 正常。
9. **契约先行**：新接口、数据表与统一事件先写入 `docs/api-phase2.md`，前后端按文档并行研发。

### 5.2 Runner 代码包、适配器协议与统一事件

- **统一代码包 `runner/`**（云端 Runner 与节点 Runner 共用），补齐 `backend/sandbox/Dockerfile`（`roundtable-sandbox`）与 `runner/Dockerfile`（预装 git/node/python 与适配器运行时，`--pull never`）。
- **协议抽象**：

```python
class AgentAdapter(Protocol):
    name: str                       # "fake" | "claude-code" | "codex" | "acp"
    def probe(self) -> Probe: ...   # 安装状态、版本、可用性，启动与心跳上报
    capabilities: Capabilities      # edit_files, run_commands, approval_modes, interrupt, follow_up, resume, usage_report
    def start(self, workdir: Path, prompt: str, *, mode: PermissionMode,
              env: dict[str, str], limits: Limits) -> Session: ...

class Session(Protocol):
    def events(self) -> AsyncIterator[AgentEvent]: ...
    async def respond(self, request_id: str, decision: Literal["allow", "deny"]) -> None: ...
    async def send(self, message: str) -> None: ...
    async def stop(self, reason: str) -> None: ...
```

- **适配器落地顺序**：
  - `fake`（M0 必做，离线脚本驱动改文件与发事件，用于全部自动化回归测试与无 Key 演示）；
  - `claude-code`（M1，首选 Claude Agent SDK 权限回调透传审批，备选非交互流式 JSON CLI）；
  - `codex`（M3 后，非交互 JSON 事件输出或服务端模式）；
  - `acp`（M4 后，严格按 Agent Client Protocol stdio JSON-RPC 实现通用接入）。
- **统一事件规范**（均含 `run_id`、`task_id`、`seq`、`at`）：
  - `run.started`、`tool.call`（脱敏截断存摘要）、`tool.result`（脱敏截断存摘要）、`approval.request`（同步写 `wb_approvals`）、`checkpoint`（服务器算 diff）、`run.completed`、`run.failed`（规范错误码 `usage_limit|auth|network|timeout|budget|policy|crash`）均持久化入 `wb_events`；
  - `text.delta` 仅实时推送，**不写入数据库**；
  - **统一结束规则**：正常结束、人工停止、模型报错、进程异常退出 4 种场景必须自动关闭所有未完结的 `tool.call` 与 `approval.request` 并发送终态事件，杜绝僵尸运行态。
- **工作台与数据表打通**：
  - `wb_agents` 扩展 `runtime: "api" | "runner"`（旧记录默认 `"api"`）与 `runner: {adapter, location, link_id?, model}`；
  - 新增 `wb_runs` 表（`id, task_id, agent_id, location, adapter, status, base_sha, head_sha, checkpoint_sha, worktree_id, vk_hash, cost_cny, started_at, finished_at, failure_code`）；
  - `pipe` 编排无缝支持「规划（API Agent）→ 并行编码（多 Runner Agent）→ 审阅（API Agent 仅读服务器真实 diff 与测试记录）」。

### 5.3 模型透传代理与一次性虚拟密钥（按 A1 拍板执行）

1. **透传端点**：新增 `POST /llm/anthropic/v1/messages`、`POST /llm/openai/v1/chat/completions` 与 `POST /llm/openai/v1/responses`，原样透传请求体（工具定义、流式 SSE、Prompt Caching、thinking 等字段）。
2. **一次性虚拟密钥**：每个 Run 启动时生成 `pl_vk_<random>`（数据库仅存 SHA-256 哈希），绑定 `run_id`、`agent_id`、`caller_id`、允许模型、**本次 Run 预算上限（超额返回 HTTP 402 并以 `budget` 终止 Run）**、过期时间（Run 结束后立即吊销）。
3. **渠道与安全白名单（A1 拍板口径）**：
   - 保留 2.1 全部渠道（官方厂商 + `APIKEY.FAN` + 自定义兼容中转站）；
   - 上游地址必须通过 `public_https` 防 SSRF 校验，且受管理员环境变量 `POLYLOGUE_PROXY_ALLOWED_HOSTS` 白名单管控（默认放行主流官方域名与管理员显式配置的受信中转域名），防止恶意伪造中转站劫持指令；
   - 代理内解密所有者 Key、替换认证头转发、边流式回传边用 `capture_usage` 计费写入 `wb_usage`（口径与现有 API Agent 完全一致），响应敏感信息经 `redact` 脱敏。
4. **订阅账号强约束（写死代码、不可配置）**：云端 Runner 严禁使用个人订阅账号，仅限 API Key；节点 Runner 仅在**个人模式（`caller_id == node.owner_id`）**允许使用本机已登录订阅，一旦他人调用强制切回虚拟密钥 + API Key。

### 5.4 云端容器加固、审批映射与节点 Runner

- **云端容器隔离**：每 Run 独立容器与 Docker `--internal` 隔离网络（仅允许访问服务端模型代理，禁止公网与跨容器访问；安装依赖须经缓存镜像或白名单包源并走审批）；只读根文件系统、仅读写挂载当前 worktree、`/tmp` tmpfs、不挂载 Docker socket、非 root `10001:10001`、`--cap-drop ALL`、`no-new-privileges`、CPU/内存/PID 限额及默认 30 分钟墙钟上限。
- **审批三档映射**：
  - `none`：工作区内自主执行（节点端仅限个人模式）；
  - `risky_and_push`（默认）：云端工作区内放行、合入走队列审批；节点端危险命令（越界删改、出网、装软件）经 `approval.request` → `wb_approvals` 审批后回传 `session.respond()`；
  - `every_command`：适配器必须原生支持逐条审批，否则拒绝启动。
  - 所有审批命令入库前经 `check_approval_text` 过滤防密钥泄露；超时（默认 10 分钟）按拒绝处理。
- **节点 Runner（`node/agent.py` 升级）**：
  - 新增节点主动发起的 WebSocket（`/ws/node`，复用 `X-Polylogue-Node` 凭据，穿 NAT，断线自动退回轮询）；
  - **Git Bundle 同步（无远端凭据）**：下行 `GET /api/sessions/{rid}/repo/bundle?have=<sha>`，上行 `POST /api/runs/{run_id}/bundle`；服务端严格校验 bundle **只包含目标分支 `refs/heads/agent/<task_id>` 且以 `base_sha` 为祖先**，夹带 `main` 或其他分支一律拒收；
  - 可选 `--container` 启用加固容器；心跳携带完整 `probe()` 能力卡；完全保留现有普通任务与私有验收。

### 5.5 权威仓库、多 Agent 协作、合并队列与三层防冲突

1. **权威仓库（`<data>/repos/<rid>.git`）**：升级为单一真相源。`refs/heads/<base_branch>` 仅允许 `publish_verified` 写入；`refs/heads/agent/<task_id>` 仅允许对应任务的 Runner 写入；若配置外部远端（如 GitHub），凭据仅留服务器，发布时采用 `--force-with-lease` 同步，远端被外部直接推进时队列自动转 `stale` 重验。
2. **小步提交与检查点**：每轮结束 Runner 自动 `git commit --trailer "Polylogue-Task: <task_id>"`（提交作者统一 `Polylogue Agent <agent+<agent_id>@noreply.invalid>` + `Co-authored-by` 发起人，绝不写真实邮箱），检查点同步更新 `wb_worktrees` 真实统计并作为租约 `checkpoint_sha`；单任务 Diff 超过上限（默认 1500 行）提醒规划者拆分。
3. **串行合并队列（Batch 2 落地，预留 `batch_id` 供 Batch 3 批量二分升级）**：
   - 新表 `wb_merge_queue`（`id, session_id, worktree_id, task_id, head_sha, position, status, run_id, batch_id`），状态机：`queued → verifying → awaiting_approval → merging → merged`（异常态：`failed / conflict / stale / withdrawn`）。
   - 单仓单处理者：冲突转 `conflict` 并通知同步；测试失败转 `failed` 并将压缩失败摘要发回修复（限次）；通过则按 `approval_mode` 走审批或直接 `publish_verified`。分支有新提交时立即标 `stale` 重验。
4. **主分支更新通知同步（`repo.main_updated`）**：
   - `publish_verified` 成功后广播 `{old_sha, new_sha, merged_task_id, changed_files, changed_intents}`；
   - 计算进行中工作区与改动文件/接口意图的相关度，按房间 `sync_policy` 执行：
     - `notify`（默认）：通过 `session.send()` 提示 Agent 同步并重读变更文件；
     - `auto_merge`：Runner 在回合间隙执行 `git merge <new_main>`，有冲突则交由 Agent 解决或标 `conflict` 通知所有者；
     - `manual`：仅发事件交由人工决策。
   - 同时触发 `review_conclusions` 过期复核，并将队列内其余待合并条目因 `base` 变化标为 `stale`。
5. **三层防冲突防线**：
   - **事前**：规划 Agent 拆分任务时自动填写接口意图声明（`intent_uses` / `intent_changes`）与预计路径；
   - **事中**：新增**文件租约表 `wb_file_leases`**（`session_id, worktree_id, pattern, expires_at`），跨任务越界修改在检查点主动提示（不硬阻断），合入或放弃时释放；叠加任务租约与 fencing token；
   - **事后**：`publish_verified` 原子验证发布 + 冲突对四组合验证。

---

## 6. 分布式稳健性四大工程模块（Batch 3，含 3 分钟租约修订）

本节沿用并修订原 2.2 路线图四大模块，所有能力在单机无 Redis / 无 `pywebpush` 环境下自动平滑降级。

### 6.1 模块 1：Web Push 与房间事件断线补拉

- **数据模型**：
  - `room_events(room, seq PRIMARY KEY, type, visibility, value, created_at)`：单调递增 `seq`（SQLite 写锁内分配，Redis 模式由 `INCR` 分配）；流式增量 `text.delta`/`task_delta` 不入库；双阈值保留（每房最近 5000 条或 7 天）；`visibility = room | user:<uid>` 严格保持私有上下文隔离。
  - `push_subscriptions(id, user_id, session_id, endpoint, p256dh, auth, topics, ua, created_at, last_ok_at, fail_count)`：绑定登录会话，注销设备即失效。
- **断线补拉协议（`?after_seq=`）**：
  - 所有经 `state.send()` 广播的事件带 `seq`；重连 `/ws/sessions/{rid}?after_seq=<n>` 时，若游标仍在保留窗内则按序回放并发送 `replay_done`（不再发整包快照），过旧则退回全量快照；
  - 提供 HTTP 兜底 `GET /api/sessions/{rid}/events?after_seq=&limit=200` 处理跳号与弱网同步；
  - 与 `outbox.ts` 对齐：后端对 `(session_id, author_id, client_id)` 做 24 小时幂等，重连严格按**「先补拉 → 再 flush 发件箱」**执行，保证零丢失、零重复。
- **Web Push 链路**：可选依赖 `pywebpush`（缺失时自动隐藏开关）；首次启动自动生成 VAPID 密钥（0600 权限）；推送载荷**绝不含业务正文**（仅 `{title, kind, session_id, ref_id, seq}`）；仅推离线用户、10 秒聚合、404/410 立即清理、连续失败 5 次停用；`sw.js` 补全 `push` 与 `notificationclick`（点击带 `after_seq` 直达目标房间，仍严禁缓存 `/api/*` 与 `/ws/*`）。

### 6.2 模块 2：可选多实例协调层（`backend/app/coord.py`）

- 抽象 `Coordinator` 协议，未配 `POLYLOGUE_REDIS_URL` 时使用 `MemoryCoordinator`（行为与单机 2.1 一致）；配置 Redis 且安装 `redis` extra 时启用 `RedisCoordinator`：
  - **共享在线状态**：`ZSET presence:{rid}`，10 秒心跳续期、30 秒自然过期防幽灵在线；
  - **共享滑动窗口限速**：Lua 原子脚本实现渐进退避登录限速 + IP 维度 60 秒 30 次全局防护 + 邀请码限速，账号名小写后 `sha256` 脱敏入库；
  - **跨实例广播与即时撤权**：`room:{rid}`、`user:{uid}` 频道（带 `origin_instance` 防回环），踢下线与改权 1 秒内全实例断开；
  - **自动熔断**：探活失败或运行期连续 3 次超时自动退回 `MemoryCoordinator`，并在 `/api/healthz` 报告 `coord_mode: "memory(degraded)"`。

### 6.3 模块 3：合并队列批量与二分（Batched & Bisecting Merge Queue）

- 在 Batch 2 串行 `wb_merge_queue` 基础上增加 `merge_batches` 表与 `merge_verify.py` 三大核心算法：`build_batch_candidate`（冲突前置剔除）、`verify_batch`（整批单次测试）、`bisect_batch`（失败时按入队顺序对半二分定位肇事分支，测试次数由 N 降至 1 + ⌈log₂N⌉，支持已通过前缀部分发布）。
- 不稳定测试单测复核通过但整批失败时，按「组合问题」交由四组合验证与人工处理，避免误伤；仅对被判定的 culprit 返回**压缩失败日志**（用例名 + 断言 + 栈顶 5 帧），单分支自动修复上限 2 次；多实例下发布锁升级为带令牌的 Redis 分布式锁，回执 `refs/polylogue/receipts/batch-<id>` 保障发布幂等。

### 6.4 模块 4：3 分钟租约跨设备任务容错与实时 Agent 地图

- **租约参数（按 2.2 要求修订为 3 分钟 TTL）**：
  - `link_jobs` / `wb_runs` 扩展字段：`lease_owner`、`lease_expires`、**`lease_ttl = 180`（3 分钟）**、`fencing_token`（单调递增）、`attempt`、`checkpoint_sha`。
  - **心跳与三态可视**：节点每 **30 秒**上报心跳与可选 `checkpoint_sha`；前端状态灯细分为 **在线（绿，<45s）→ 失联缓冲（黄，45–180s，兼容合盖/弱网不误杀）→ 租约超时自动回收（>180s）**。
  - **手动救场机制**：因超时回收由 60 秒延长至 180 秒，在任务卡片与 Agent 地图同步提供**「手动强制回收重派」**按钮（仅房主/任务发起人/管理员可用），遇节点明确崩溃时无需等待满 3 分钟即可立即递增 `fencing_token` 改派。
  - **防双写与私有约束**：任何旧节点携过期 `fencing_token` 心跳或提交结果均返回 `409 lease_lost`；超过 3 次重派自动转人工；私有验收任务严格绑定所有者本人设备（衔接 4.3 节 Orca #3）。
- **实时 Agent 地图（`GET /api/agent-map`）**：
  - 节点按 A2A Agent Card 格式上报设备信息、挂载 Agent 能力卡、并发槽位、CPU/内存与网络 RTT；
  - 替换 2.1 `/agent-map` 前端的本地推导骨架，实时展示设备节点、能力卡、租约倒计时、`coord_mode` 与合并队列状态，并引入可解释调度打分（能力匹配 + 空闲度 − 成本）与「系统提方案 → 人确认」机制。

---

## 7. 工程清理、中文注释、License 与安全漏洞治理（Batch 1 落地并贯穿全周期）

| 治理项 | 实查现状 | 2.2 落地要求与验收标准 |
| --- | --- | --- |
| **1. 前端死代码清理与瘦身** | 已定位无引用组件 `frontend/src/components/CodeRunner.tsx`；移除全局设置后将淘汰 `AdminSettings.tsx` 及关联接口/样式 | 删除全部死组件、废弃 API 桩与未引用 CSS；检查路由分包与静态产物大小，记录清理前后 `dist/` 体积对比并保持 `tsc -b --noEmit` 与 `vite build` 零错误。 |
| **2. 后端清理废弃代码与收敛接口** | 经全量路由排查，生产代码无 `/test` 或 `/debug` 遗留路由；存在未引用脚本 `backend/app/backfill_costs.py`、待移除的 `/api/admin/settings`，以及生产默认公开的 `/docs` / `/redoc` / `/openapi.json` | 删除 `backfill_costs.py` 与 `/api/admin/settings` 全套定义；非 `fake`/开发模式关闭公开 Swagger 文档端点消除暴露面；脱敏 `CHANGELOG.md` 中的个人明文邮箱为 `@Eutopia-Nan`。 |
| **3. 中文注释规范补全（A4）** | 核心模块与部分路由/前端组件缺乏统一中文说明 | 为全仓所有源码**模块头、后端 API 路由函数、导出类/前端组件、核心业务与算法/状态机函数**补齐准确简洁的中文 docstring / 注释（跳过 1–2 行简单 getter/内联 lambda）。 |
| **4. 开源组件 License 扫描** | 尚未建立前后端第三方许可证台账 | 扫描 `frontend`（`package-lock.json` / `node_modules`）与 `backend`/`runner` 全部依赖许可证，生成 `THIRD_PARTY_LICENSES.md`；重点核查并报告任何 GPL / AGPL / SSPL 强传染协议风险项，给出替换或隔离意见。 |
| **5. 安全漏洞扫描与安全基线验收** | 缺少自动化依赖漏洞与静态审计报告 | 执行 `npm audit`、Python 依赖漏洞排查与静态安全检查（命令注入、路径穿越、SSRF、XSS、权限越权、凭据硬编码）；Batch 2 逐项验收 Runner 10 条安全清单（含 `docker inspect` 无真实 Key 断言、bundle 越权分支拦截、402 预算硬熔断、审计全覆盖）。 |

---

## 8. 分 3 批滚动实施排期与里程碑验收（A5 拍板路线）

为控制研发风险、确保每阶段均可独立回归测试并灰度上线，2.2 严格按 **3 个独立批次**推进：

| 批次 | 核心交付清单 | 独立验收标准（Gate） |
| --- | --- | --- |
| **Batch 1：体验焕新、Bug 根治、Orca 1–2 与工程治理**（约 1.5–2 周） | ① 修复老会话 500 与设备列表显示 0；修复手机冷启动进房间；<br>② 苹果式丝滑动画与线性自适应布局；桌面壳去顶栏写死默认地址（A2）；侧栏可折叠/去审计/置顶与删房；前后端彻底移除全局设置（A3）；<br>③ 发言框去静态 `@模型`、上线 `@` 成员强提醒 + `#` 共享文件引用 + 轻量 Emoji；邀请码作废即隐 + 行内改备注；<br>④ 小波开关 + 角色灵感 API 助手（`suggest-roles`）；<br>⑤ Orca #1（`public_test_state` 与 `require_test_suite`）+ Orca #2（`reject_worktree` 幂等关联修复任务与复验对照）；<br>⑥ 死代码/废弃文件清理、生产关 Swagger、A4 中文注释、License 台账与漏洞扫描修复。 | 1. 现有 54 项后端测试 + Batch 1 新增全套用例全部通过；<br>2. `tsc -b --noEmit`、`VITE_MOCK=0 vite build`、`node --test` 全绿；<br>3. 手机/桌面实测：点「我的」无 500 且双端会话准确显示、冷启动进主页、桌面端全屏线性缩放丝滑；<br>4. 输出 `THIRD_PARTY_LICENSES.md` 与安全扫描零高危报告。 |
| **Batch 2：Agent 编程（Runner）、权威仓库、多 Agent 协作与小波云端知识库**（约 2–3 周） | ① M0：`docs/api-phase2.md`、沙箱/Runner Dockerfile、`runner/` 包与 `fake` 适配器、`wb_agents.runtime` / `wb_runs`；<br>② M1：模型透传代理（`/llm/anthropic`、`/llm/openai`）与一次性虚拟密钥（A1 白名单口径）、Docker 隔离容器、检查点提交、服务器真值统计、`claude-code` 适配器；<br>③ M2：节点 Runner（`/ws/node` + `git bundle` 严格校验 + 个人/共享订阅隔离 + 审批透传）；<br>④ M3：权威仓库升级、串行合并队列 `wb_merge_queue`（预留 `batch_id`）、`repo.main_updated` 与三种同步策略、`wb_file_leases` 文件租约与规划自动意图；<br>⑤ 小波 2.2 云端细粒度知识库（全功能/按键 + OpenAPI 自动生成）与中/高风险计划卡片 → 二次确认 → 审计标记。 | 1. 全部离线自动化测试通过（用 `fake` 适配器 + 本地仓库覆盖：双 Agent 并行改不同文件合入、改同处冲突→同步解决、分支新提交→`stale` 重验、预算耗尽 402、不支持 `every_command` 拒启、恶意 bundle 拒收）；<br>2. 跑通 3 Agent 端到端协作示例（后端 + 前端 + 测试并行，主分支更新通知同步与三次合入）；<br>3. 通过全部 10 条 Runner 安全清单检查。 |
| **Batch 3：分布式稳健性、3 分钟租约、批量二分队列与 Orca 3–4**（约 2–3 周） | ① 模块 1：`room_events` 单调 `seq`、WS `?after_seq=` 补拉、发件箱 `client_id` 24h 幂等、可选 Web Push 与 `sw.js` 通知处理；<br>② 模块 2：`coord.py`（默认内存 + 可选 Redis 共享在线/限速/广播 + 自动熔断）；<br>③ 模块 3：合并队列升级批量合并 + 二分定位 + 部分发布 + 压缩失败日志；<br>④ 模块 4 + Orca #3：**3 分钟（180s）任务租约**、30s 心跳、手动强制回收、`fencing_token` 防覆盖、私有验收归属保护、`GET /api/agent-map` 替换前端骨架与可解释打分；<br>⑤ Orca #4：并行模式区分「拆分协作」与「同题选优」及对比视图；<br>⑥ 小波会议纪要接入 `room_events` 带原出处链接并多端同步；`codex` / `acp` 适配器扩展。 | 1. 断线 30s 产生 20 条事件零丢零重；飞行模式发 3 条恢复无重复气泡；<br>2. 节点掉线 180s 自动接管（或手动立即回收），旧节点回传被 `409` 拒绝；私有任务不被他人节点领走；<br>3. 8 分支植入 1 坏提交，二分测试次数 ≤ 5 仅退回坏分支；<br>4. 无 Redis/Docker/pywebpush 环境下全部测试全绿、全功能优雅降级。 |

---

## 9. 风险与防护对策汇总

| 风险点 | 防护与降级对策 |
| --- | --- |
| **3 分钟租约导致节点崩溃恢复慢** | 30s 心跳实时反映健康度（45–180s 黄灯缓冲）；提供房主/发起人「手动强制回收重派」按钮，兼顾防误杀与秒级救场。 |
| **移除全局设置引发安全策略缺位** | 代码内置安全默认基线（默认禁未测冒充 `passed`、容器默认 `--internal` 隔离），可调策略明确下沉至房间级 `policy` 与服务端环境变量。 |
| **透传代理支持中转站带来劫持风险** | 上游强制 `public_https` 防 SSRF + 管理员环境变量白名单 `POLYLOGUE_PROXY_ALLOWED_HOSTS`；真实 Key 永不入容器，单次 Run 虚拟密钥受预算上限（402）和即时吊销约束。 |
| **个人订阅账号在团队共享中违规滥用** | 写死在代码中（非配置项）：云端 Runner 禁订阅；节点 Runner 仅 `caller_id == owner_id` 个人模式可用订阅，否则强制切换虚拟密钥 + API Key。 |
| **多 Agent 并发写代码导致脏合入** | 独立 worktree + 主分支仅 `publish_verified` 可写 + `git bundle` 严格校验分支与祖先 + 事前意图/事中文件租约/事后合并队列验证。 |
| **Redis / Docker / WebPush 成为新单点** | 默认单机 SQLite 零外部依赖；Redis 连续超时自动熔断回内存模式；无 Docker 时清晰标识云端 Runner 不可用；无 `pywebpush` 自动隐藏推送开关。 |
| **大规模变更回归风险** | 严格遵循 A5 分 3 批独立开发、独立自动化验收、独立发布；保持所有现有测试持续全绿，版本平滑向后兼容。 |
