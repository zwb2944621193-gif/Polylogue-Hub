# Polylogue 2.2 Batch 1（第二章已完成部分）同事接手包

> 生成时间：2026-12-06  
> 仓库：`polylogue-2.0-github`（当前分支：`feat/polylogue-2.1`，**工作区有未提交改动，尚未 commit/push**）  
> 基线规划文档：[docs/roadmap-v2.2.md](../docs/roadmap-v2.2.md)  
> 详细接口契约：[docs/api-v2.1-and-v2.2-ch2-contracts.md](../docs/api-v2.1-and-v2.2-ch2-contracts.md)  
> 第二章分工设计：[docs/design/v2.2-ch2-work-split.md](../docs/design/v2.2-ch2-work-split.md)

---

## 1. 当前进度总览（Batch 1 已完成 vs 待继续）

### 已完成（第 2 章全量 + 最终审查优化）
- **2.1 苹果式丝滑体验与线性自适应布局（桌面端 + 移动端同步）**
  - 统一弹簧动效令牌（`--ease-spring`、`--ease-out-expo`、`--dur-fast/base/slow`）、GPU 合成层过渡、微按压反馈 `scale(0.98)`、`prefers-reduced-motion` 兜底。
  - `.page`、全局侧栏、工作台三栏网格全面改用 `clamp()` 线性缩放；移动端抽屉增加软键盘避让与触控拖动（`useDrawerSwipe.ts`）。
- **2.2 桌面壳精简（A2）、侧边栏改造与彻底移除全局设置（A3）**
  - `desktop/Polylogue.cs` / `Setup.cs`：彻底移除顶部「合作模式」/服务器信息栏/切换按钮，写死默认服务器 `https://119.45.71.176/`，WebView2 全出血展示，UA 升级为 `PolylogueDesktop/2.2`，断网提供全窗口重试页，证书校验采用 `cert-sha256.txt` 指纹白名单。
  - 侧栏「团队管理」支持可折叠手风琴（持久化 `localStorage`）；审计入口移出侧栏收纳至「我的（`/me`）」；侧栏与首页卡片支持房间置顶/取消置顶与删房（仅房主/主管理员可见，含二次确认）。
  - **前后端彻底移除全局设置（A3）**：删除 `AdminSettings.tsx`、`/admin/settings` 路由与入口、`GET/PATCH /api/admin/settings`、`settings.view_global` / `settings.update_global`、`GlobalSettings` 及 Polly 知识库残留文案。
- **新增硬性要求：彻底删除 UI 底部 approval/footer 区域**
  - 删除 `WorkComposer` 的 `.wc-hint` 说明行、`⌘ ↵`、常驻 `@模型` 栏（`.wc-chips`）与 `FLOW_HINT`；
  - 删除 `Workbench` 审批行胶囊（`wb-approve-pill`、「审批: …」）与空态说明胶囊；
  - 清理 `ApprovalPanel`、`MemoryPanel`、`.amap-foot`、`Timeline`、`Settings`、`Home` 冗余小字，仅保留必要安全/作废/离线/预算提示。
- **2.3 房间发言框升级**
  - `@` 统一分组弹层（房间成员 + 房间 Agent，模糊搜索、键盘上下选择；前后端与 Mock 统一成员优先、最长名优先、CJK/标点边界解析规则）；
  - 后端 `POST /api/sessions/{rid}/posts` 写入 `mentioned_user_ids` 并通过 `WS /ws/user` 推送 `type: "mention"`（前 60 字脱敏、`client_id` 幂等不重复推、私有消息不推）；
  - 前端 `.at-member` 高亮、`.post.mentions-me` 提醒卡片、`Workbench` 顶部「有人 @你」直达条；
  - `#` 共享文件引用列表 + 零依赖内置 Emoji 选择器。
- **2.4 邀请码表单优化**
  - 已作废（`revoked`）邀请码加载即隐藏、撤销后就地移出并同步计数；支持行内备注编辑对接 `PATCH /api/invites/{code}`。

### Batch 1 剩余待办（尚未开工，可由同事接着推进）
1. **第 1 章 P0 缺陷修复**：
   - 1.1 老会话缺少 `id`/`created_at` 导致 `/api/auth/sessions` 报 500 与设备数显示 0（`db.py` / `auth.py` / `api.py`）；
   - 1.2 手机冷启动归位 `/` 任务主页（`main.tsx` 冷启动守卫 + `manifest.webmanifest` `start_url="/?entry=home"`）。
2. **第 3 章 小波（Polly）Batch 1 项**：
   - 设置中关闭小波开关（`UserPreferences.polly_enabled`）；
   - 角色灵感助手（`POST /api/assistant/suggest-roles` + `RolePicker.tsx`）。
3. **第 4 章 Orca #1 / #2**：
   - 4.1 `public_test_state` 与 `require_test_suite`；
   - 4.2 `reject_worktree` 幂等关联修复任务与复验对照。
4. **第 7 章 工程清理与治理**：
   - 删除死代码 `CodeRunner.tsx`、`backfill_costs.py`，生产关闭 Swagger `/docs` `/redoc`，脱敏 `CHANGELOG.md`，补齐 A4 中文注释，生成 `THIRD_PARTY_LICENSES.md` 与安全扫描报告。

---

## 2. 本次改动文件清单（共 45 个文件）

### 后端（`backend/`）
- 修改：`app/api.py`、`app/permissions.py`、`app/schemas.py`、`app/workbench_api.py`、`app/workbench_state.py`、`tests/test_rbac_wp2.py`
- 新增：`tests/test_mentions_prefs.py`

### 前端（`frontend/`）
- 修改：`package.json`、`package-lock.json`、`public/manifest.webmanifest`、`src/main.tsx`、`src/styles.css`
- 修改（API 与状态）：`src/api/client.ts`、`src/api/mock.ts`、`src/api/types.ts`、`src/api/workspace.ts`、`src/api/workspaceMock.ts`、`src/state/session.tsx`、`src/state/workspace.tsx`
- 修改（组件与页面）：`src/components/ApprovalPanel.tsx`、`src/components/Layout.tsx`、`src/components/MemoryPanel.tsx`、`src/components/RichText.tsx`、`src/components/Timeline.tsx`、`src/components/WorkComposer.tsx`、`src/components/pollyKnowledge.ts`、`src/pages/AdminInvites.tsx`、`src/pages/AgentMap.tsx`、`src/pages/Home.tsx`、`src/pages/Notifications.tsx`、`src/pages/Settings.tsx`、`src/pages/Workbench.tsx`
- 新增：`src/api/mentions.ts`、`src/components/RoomActions.tsx`、`src/components/useDrawerSwipe.ts`、`tests/mentions.test.mjs`
- 删除：`src/pages/AdminSettings.tsx`

### 桌面壳与文档（`desktop/`、`docs/`）
- 修改：`desktop/Build.ps1`、`desktop/Polylogue.cs`、`desktop/Setup.cs`、`README.md`、`docs/api-phase1.md`、`docs/roadmap-v2.2.md`
- 删除：`desktop/Controls.cs`
- 新增：`docs/api-v2.1-and-v2.2-ch2-contracts.md`、`docs/design/v2.2-ch2-work-split.md`

---

## 3. 接口契约变更速查（详见完整契约文档）

| 类别 | 接口 / 事件 | 变更说明 |
| --- | --- | --- |
| 删除 | `GET/PATCH /api/admin/settings` | 彻底移除，返回 `404`；同步移除 `settings.view_global` / `settings.update_global` |
| 扩展 | `GET/PATCH /api/preferences` | 新增 `pinned_session_ids: string[]`（整体替换、去重保序、上限 50、过滤非成员房间） |
| 扩展 | `POST /api/sessions/{rid}/posts` | 响应与消息体新增 `mentioned_user_ids: string[]` |
| 新增事件 | `WS /ws/user` → `type: "mention"` | 实时 `@成员` 提醒，含前 60 字脱敏预览；`client_id` 幂等不重推；私有消息不推送 |
| 桌面壳 | `desktop/Polylogue.cs` | 固定 `https://119.45.71.176/`，UA `PolylogueDesktop/2.2`，`cert-sha256.txt` 指纹白名单 |

---

## 4. 本地验证命令（当前全部已通过）

```powershell
# 1. 后端测试（当前 58 passed）
Set-Location backend
& "$env:LOCALAPPDATA\Programs\Polylogue\2.0\runtime\python.exe" -m pytest -q

# 2. 前端类型检查、生产构建与单测（当前 tsc 0 错 / vite build 通过 / 3 passed）
Set-Location ..\frontend
& npx.cmd tsc -b --noEmit
$env:VITE_MOCK = "0"; & npx.cmd vite build
node --test tests/
```

---

## 5. 接手注意事项与待实测项

1. **尚未提交 Git**：当前改动全部在工作区（`feat/polylogue-2.1`），提交时请附上统一 trailer：`Co-authored-by: Eutopia <shaonan910@gmail.com>`。
2. **待真机/线上实测**：
   - 移动端真机（`<600px`）下 `@`/`#`/Emoji 底部抽屉与软键盘避让、触控拖动关闭手感；
   - 生产环境 `https://119.45.71.176/` HTTPS 证书链路（若为自签证书，需在桌面端目录放置 `cert-sha256.txt` 写入对应 SHA-256 指纹）。
