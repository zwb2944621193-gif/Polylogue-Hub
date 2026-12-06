# Polylogue V2.1 全量接口契约 & V2.2 第二章变更清单（Delta）

> **基线范围**：扫描 `backend/app/`（`main.py`、`api.py`、`workbench_api.py`、`links.py`、`private_verify.py`、`review_conclusions.py`、`mcp_server.py`、`permissions.py`、`schemas.py`）、`frontend/src/api/*`、`desktop/Polylogue.cs` 与 `docs/api-phase1.md` 整理而成。  
> **端点统计**：V2.1 基线共 **130** 个端点（128 个 HTTP + 2 个 WebSocket）；V2.2 第二章移除 2 个全局设置端点后共 **128** 个端点（126 个 HTTP + 2 个 WebSocket）。

---

## 通用协议与安全约定

1. **会话鉴权**：通过 `HttpOnly` Cookie `rt_session` 鉴权（30 天无活动过期，活动时滑动续期；`SameSite=Lax`）。若配置 `GATEWAY_TOKEN`，同时下发 `pgw` Cookie。
2. **同源保护（CSRF）**：所有 `/api/*` 非 `GET/HEAD/OPTIONS` 请求若携带 `Origin` 头，必须与 `Host` 及有效协议一致，否则返回 `403 invalid_origin`。所有 `/api/*` 响应均附带 `Cache-Control: private, no-store`。
3. **统一错误结构**：
   ```json
   { "error": { "code": "<error_code>", "message": "<中文提示>", "detail": { "...可选" } } }
   ```
   字段校验失败默认返回 `400 invalid_request`（`/api/role-presets*` 返回 `422 invalid_request`）。
4. **老账号迁移门禁**：`needs_migration: true` 的账号仅可访问 `/api/auth/me`、`/api/auth/migrate`、`/api/auth/logout`、`/api/auth/sessions*`，其余接口统一返回 `403 migration_required`。
5. **敏感操作二次认证（Step-Up Reauth）**：涉及主管理员码轮换、删除账号、授予/撤销管理员、发起主管理员转让、删除他人房间、高风险审批批准、真实合并发布等操作，须在请求体提供 `confirm_password`（预留 `passkey_assertion` 字段）；未提供返回 `403 reauth_required`，密码错误返回 `403 reauth_failed`。
6. **本地节点认证**：联通节点与私有用例验收节点通过请求头 `X-Polylogue-Node: <agent_id>.<secret>` 认证（配对有效期 24 小时，在线心跳窗口 20 秒）。

---

# 第一部分：V2.1 版本所有既有接口契约全览

## 1.1 认证与多设备会话（12 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `POST /api/auth/register` | 公开（邀请码限速） | `{ invite_code, username(3-32位字母数字下划线), name, password(6-64位含大小写+数字且非弱密码), confirm_password? }` | `201` `public_user`（含 `id, username, name, short, color, role, is_admin, disabled, needs_migration, monthly_limit_cny, passkeys, created_at, updated_at`）并设 `rt_session` Cookie |
| `POST /api/auth/login` | 公开（账号+IP 退避限速） | 新登录：`{ username, password }`；过渡期老账号：`{ invite_code, name }` | `200` `public_user` 并设 `rt_session` Cookie；失败返回 `401 invalid_credentials` / `403 account_disabled` / `410 legacy_login_closed` / `429 login_rate_limited` |
| `POST /api/auth/migrate` | 已登录（允许未迁移） | `{ username, password, confirm_password?, name? }` | `200` 更新后的 `public_user`（`needs_migration: false`），并吊销其他设备会话 |
| `GET /api/auth/me` | 已登录（允许未迁移） | 无 | `200` 当前 `public_user`（刷新 Cookie） |
| `PATCH /api/auth/me` | 已登录 | `{ name }`（`username` 不可修改） | `200` 更新后的 `public_user` |
| `POST /api/auth/logout` | 已登录（允许未迁移） | 无 | `204` 销毁当前会话并清除 Cookie |
| `GET /api/auth/sessions` | 已登录（允许未迁移） | 无 | `200` `AuthSession[]`：`[{ id, device_name, ip, created_at, last_active_at, expires_at, current }]` |
| `DELETE /api/auth/sessions/{session_id}` | 已登录（允许未迁移） | Path: `session_id` | `204` 退出指定设备会话（不存在返回 `404 session_not_found`） |
| `DELETE /api/auth/sessions` | 已登录（允许未迁移） | 无 | `200` `{ revoked: number }`（退出除当前设备外的全部会话） |
| `POST /api/auth/password` | 已登录 | `{ current_password, new_password, confirm_password? }` | `200` `{ ok: true, revoked_other_sessions: number }`（自动吊销其他设备） |
| `POST /api/auth/reset-password` | 公开（限速保护） | `{ username?, reset_code(12位一次性码), new_password, confirm_password? }` | `200` `{ ok: true, user_id, username }`（用后作废并清空全部会话） |
| `GET /api/auth/passkeys` | 已登录 | 无 | `200` `{ passkeys: [], webauthn_enabled: false }`（Phase 2 预留槽位） |

---

## 1.2 成员、权限矩阵、邀请码、主管理员转让、预算与审计（19 条）

> 所有管理操作经 `can(user, action, **context)` 统一校验；角色分为 `owner`（主管理员）、`admin`（授权管理员）、`member`（普通成员）。

### 1.2.1 邀请码管理（长期保存不删除）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/invites` | `invite.list`（`owner`/`admin`） | 无 | `200` `Invite[]`：`[{ code, note, created_by, created_by_name, created_at, expires_at, max_uses, used_count, remaining_uses, uses, status(active\|exhausted\|expired\|revoked), revoked_at, revoked_by, revoked_by_name }]` |
| `POST /api/invites` | `invite.create` / `invite.create_unlimited` | `{ note?, ttl_days?(1-3650\|null), max_uses?(1-100000\|null) }`（`admin` 仅限 `1≤ttl_days≤30` 且 `1≤max_uses≤10`） | `200` 新建 `Invite` 对象（10 位新码） |
| `PATCH /api/invites/{code}` | `invite.revoke` + `invite.create`（`owner` 全部，`admin` 仅自建且受限） | `{ note?, ttl_days?, max_uses? }`（已作废返回 `400 invite_revoked`） | `200` 更新后的 `Invite` 对象 |
| `DELETE /api/invites/{code}` | `invite.revoke`（`owner` 全部，`admin` 仅自建） | Path: `code` | `200` 更新后的 `Invite` 对象（**软作废**，`status: "revoked"`，不物理删除） |
| `GET /api/invites/admin-code` | `invite.admin_code`（仅 `owner`） | 无 | `200` `{ code: string, used: boolean }` |
| `POST /api/invites/admin-code/rotate` | `invite.admin_code`（仅 `owner` + 二次认证） | `{ confirm_password, passkey_assertion? }` | `200` `{ code: string, rotated_at: string }` |

### 1.2.2 成员目录、两级管理员、主管理员转让

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/users` | 已登录（`owner`/`admin` 全部；`member` 仅同房间） | 无 | `200` `[{ id, username, name, short, color, role, disabled, monthly_limit_cny?(仅管理员可见) }]` |
| `GET /api/admin/users` | `user.list_all`（`owner`/`admin`） | 无 | `200` `User[]`（每项含 `public_user` 字段 + `month_cost_cny`） |
| `POST /api/admin/users/{target_id}/reset-code` | `user.reset_password`（`owner` 任意人；`admin` 仅 `member`） | Path: `target_id` | `200` `{ code(12位), user_id, username, expires_at }` |
| `POST /api/admin/users/{target_id}/disable` | `user.disable`（`owner` 不可停用；`admin` 仅可停用 `member`） | Path: `target_id` | `200` `public_user`（立即清会话并断开 WS） |
| `POST /api/admin/users/{target_id}/enable` | `user.disable` | Path: `target_id` | `200` `public_user` |
| `DELETE /api/admin/users/{target_id}` | `user.delete`（仅 `owner` + 二次认证，不可删 `owner`） | `{ confirm_password, passkey_assertion? }` | `204` 永久删除账号并清会话/断 WS |
| `PUT /api/admin/users/{target_id}/budget` | `user.set_budget`（`owner` 不限；`admin` 受单人上限与团队总预算约束） | `{ monthly_limit_cny: number \| null }` | `200` 更新后的 `public_user` |
| `PUT /api/admin/users/{target_id}/role` | `admin.grant_revoke`（仅 `owner` + 二次认证，不可降级 `owner`） | `{ role: "admin" \| "member", confirm_password, passkey_assertion? }` | `200` 更新后的 `public_user`（推送 `role_changed` 与 `admin_notice` WS 事件） |
| `POST /api/admin/owner/transfer` | `owner.transfer`（仅 `owner` + 二次认证） | `{ target_user_id, confirm_password, passkey_assertion? }` | `200` `OwnerTransferPending`：`{ from_user_id, from_user_name, to_user_id, to_user_name, created_at, expires_at(24h) }` |
| `GET /api/admin/owner/transfer` | 发起方 / 接收方 / `owner` | 无 | `200` `{ pending: OwnerTransferPending \| null }` |
| `POST /api/admin/owner/transfer/accept` | 仅接收方 | 无 | `200` `{ new_owner: User, former_owner: User }`（原 `owner` 自动变为 `admin`） |
| `POST /api/admin/owner/transfer/cancel` | 发起方或接收方 | 无 | `204` |

### 1.2.3 团队预算、全局设置（V2.1 既有）与审计日志

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/admin/budgets` | `budget.view_team_limits`（`owner`/`admin`） | 无 | `200` `{ team_budget_cny: number \| null, per_user_limit_cny: number \| null }` |
| `PATCH /api/admin/budgets` | `budget.set_team_limits`（仅 `owner`） | `{ team_budget_cny?, per_user_limit_cny? }` | `200` 更新后的 `{ team_budget_cny, per_user_limit_cny }` |
| `GET /api/admin/settings` *(V2.1 既有，V2.2 ch2 已删)* | `settings.view_global`（`owner`/`admin`） | 无 | `200` `GlobalSettings`：`{ default_model, egress_whitelist, compliance_strict, high_cost_modes_enabled }` |
| `PATCH /api/admin/settings` *(V2.1 既有，V2.2 ch2 已删)* | `settings.update_global`（仅 `owner` + 二次认证） | `{ default_model?, egress_whitelist?, compliance_strict?, high_cost_modes_enabled?, confirm_password, passkey_assertion? }` | `200` 更新后的 `GlobalSettings` |
| `GET /api/audit-logs` | `audit.view_all`（管理员全部）/ `audit.view_own`（成员仅自身） | Query: `limit=200`（范围 1–1000） | `200` `AuditLogItem[]` |
| `GET /api/audit-logs/export` | `audit.export`（仅 `owner`） | Query: `format=json \| csv` | `200` JSON `{ logs: [...] }` 或 `text/csv` 附件（最多 5000 条） |
| `DELETE /api/audit-logs` | 禁止任何人调用 | 无 | 恒返回 `403 forbidden`（审计日志不可删除） |

---

## 1.3 任务房间、等待室、任务分支、消息、附件与共享记忆（39 条）

### 1.3.1 房间生命周期、等待室（Lobby）、策略与成员/Agent 编排（17 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/sessions` | 已登录 | 无 | `200` `SessionSummary[]`（当前用户参与的房间列表，按 `updated_at` 倒序，不含 `members`/`agents` 详情） |
| `POST /api/sessions` | 已登录 | `{ space?: "team", title?, agent_ids?(≤12), flow?, repo_url?, repo_name?, base_branch?, budget_cny?, approval_mode? }` | `200` `Session`（初始处于 `phase: "lobby"`，自动创建默认主任务分支） |
| `POST /api/sessions/join` | 已登录（邀请码限速） | `{ code }`（6 位房间邀请码） | `200` 加入后的 `Session` |
| `GET /api/sessions/{rid}` | 房间成员 | Path: `rid` | `200` 完整 `Session`（含 `members`, `agents`, `lobby`, `policy`, `spend_cny`, `branches`, `server_repo_configured` 等） |
| `PATCH /api/sessions/{rid}` | 切换 `active_branch_id` 允许成员；其余元数据仅房主 | `{ title?, repo_url?, repo_name?, base_branch?, budget_cny?, approval_mode?, active_branch_id? }` | `200` 更新后的 `Session` |
| `DELETE /api/sessions/{rid}` | 房主本人免密；`owner` 删他人房间需 `confirm=true` + 二次认证；其他返回 `403` | Query: `confirm=false\|true`；Body（删他人房间时）: `{ confirm_password, passkey_assertion? }` | `204` 级联清理房间全部帖子、任务、文件、分支、Worktree、审批、记忆、联通节点、验证与审阅记录 |
| `PUT /api/sessions/{rid}/lobby/offer` | 房间成员（等待室阶段） | `{ agent_ids: string[] }`（仅限本人 Agent，≤48） | `200` 更新后的 `Session` |
| `PUT /api/sessions/{rid}/lobby/ready` | 房间成员（等待室阶段） | `{ ready: boolean }` | `200` 更新后的 `Session` |
| `PUT /api/sessions/{rid}/lobby/selected` | 房主（等待室阶段） | `{ agent_ids: string[] }`（≤12，须在候选池内） | `200` 更新后的 `Session` |
| `PATCH /api/sessions/{rid}/lobby` | 房主（等待室阶段） | `{ expected_members: number \| null }`（1–50） | `200` 更新后的 `Session` |
| `PATCH /api/sessions/{rid}/policy` | 房主 | `{ agents_open?, agent_to_agent?, auto_reply?, context?("memory"\|"recent"\|"full"), memory_auto?, isolated_worktree?, approval_mode? }` | `200` 更新后的 `Session` |
| `POST /api/sessions/{rid}/start` | 房主（等待室阶段） | 无（至少需选 1 个 Agent） | `200` `Session`（切换为 `phase: "active"`；若开启 `isolated_worktree` 自动为各 Agent 初始化 Worktree） |
| `POST /api/sessions/{rid}/invites` | 房主 | `{ ttl_days?: number \| null }`（默认 7 天） | `200` `{ code(6位), session_id, expires_at, link: "polylogue://join/<code>" }` |
| `DELETE /api/sessions/{rid}/members/{mid}` | 房主（不可移出房主） | Path: `rid, mid` | `200` 更新后的 `Session`（同步撤销该成员联通节点、清理房间邀请码并取消其进行中任务） |
| `POST /api/sessions/{rid}/agents` | 房间成员（`active` 阶段，仅可拉入自己 Agent） | `{ agent_id }`（房间上限 12 个） | `200` 更新后的 `Session` |
| `PATCH /api/sessions/{rid}/agents/{aid}` | Agent 主人或房主 | `{ state: "active" \| "paused" }` | `200` 更新后的 `Session` |
| `DELETE /api/sessions/{rid}/agents/{aid}` | Agent 主人或房主 | Path: `rid, aid` | `200` 更新后的 `Session`（取消该 Agent 在房间内进行中任务） |

### 1.3.2 任务分支（3 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/sessions/{rid}/branches` | 房间成员 | Path: `rid` | `200` `{ active_branch_id: string \| null, branches: TaskBranch[] }` |
| `POST /api/sessions/{rid}/branches` | 房间成员（修改已有分支字段需房主或创建者） | `{ branch_id?, title?, branch_name?, base_branch?, status?("active"\|"review"\|"merged"), switch?: true }` | `201` `TaskBranch`（传 `branch_id` 为切换/更新，否则新建） |
| `PATCH /api/sessions/{rid}/branches/{bid}` | 仅 `switch` 允许成员；改元数据需房主或创建者 | `{ title?, branch_name?, status?, switch? }` | `200` 更新后的 `TaskBranch` |

### 1.3.3 消息（Posts）与 Agent 任务调度（3 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `POST /api/sessions/{rid}/posts` | 房间成员（`active` 阶段；私有附件仅可派发给自己 Agent） | `{ expected_author_id?, content(≤15000), flow("direct"\|"round"\|"pipe"\|"cross"\|"debate"), agent_ids(≤12), attachments:[{file_id, agent_ids}], handoff_task_id?, branch_id?, client_id? }` | `201` `Post`（按 `flow` 自动编排 `Task` 依赖图；支持 `client_id` 幂等去重；预算耗尽返回 `402 budget_exceeded`；V2.2 ch2 新增 `mentioned_user_ids`） |
| `POST /api/sessions/{rid}/tasks/{tid}/cancel` | 任务发起人或房主 | Path: `rid, tid` | `200` 更新后的 `Task`（已结束返回 `409 task_closed`） |
| `POST /api/sessions/{rid}/tasks/{tid}/retry` | 任务发起人或房主 | Path: `rid, tid` | `200` 重置为 `queued` 且 `attempt + 1` 的 `Task`（预算耗尽返回 `402`） |

### 1.3.4 房间附件与压缩包解压（5 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `POST /api/sessions/{rid}/files` | 房间成员（`active` 阶段） | `multipart/form-data`: `file`（≤24 MiB）, `shared`（默认 `true`） | `201` `SessionFile`（含类型识别、预览元数据、压缩包条目列表 `entries`） |
| `GET /api/sessions/{rid}/files/{fid}/content` | 房间成员（私有文件仅上传者） | Path: `rid, fid` | `200` 二进制文件流（`inline` 预览或 `attachment` 下载，附带 `X-Content-Type-Options: nosniff`） |
| `PATCH /api/sessions/{rid}/files/{fid}` | 文件上传者 | `{ shared: boolean }` | `200` 更新后的 `SessionFile`（从共享改为私有时向他人推送 `file_removed`） |
| `DELETE /api/sessions/{rid}/files/{fid}` | 文件上传者或房主 | Path: `rid, fid` | `204` 删除记录与磁盘 Blob，并推送 `file_removed` |
| `POST /api/sessions/{rid}/files/{fid}/extract` | 房间成员（对压缩包有可见权） | `{ paths: string[] }`（1–15 条，单次总大小 ≤48 MiB） | `201` 解压生成的 `SessionFile[]` |

### 1.3.5 共享记忆与导出（6 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/sessions/{rid}/memory` | 房间成员 | Path: `rid` | `200` `SessionMemory`（房间级共享记忆 + 当前用户私有记忆视图） |
| `GET /api/sessions/{rid}/memory/export` | 房间成员 | Query: `format=markdown \| json`（默认 `markdown`） | `200` `POLYLOGUE.md` 下载流，或 JSON `{ filename: "POLYLOGUE.md", markdown }` |
| `POST /api/sessions/{rid}/memory` | 房间成员 | `{ content(≤5000), kind("fact"\|"preference"\|"decision"\|"todo"\|"summary"), scope("session"\|"user"), expires_at?, confirmed?: true }` | `201` `MemoryItem` |
| `PATCH /api/sessions/{rid}/memory/{mid}` | `user` 级仅本人；`session` 级仅创建者或房主 | `{ content?, pinned?, confirmed? }`（改 `content` 自动将 `confirmed` 置 `false`） | `200` 更新后的 `MemoryItem` |
| `POST /api/sessions/{rid}/memory/{mid}/confirm` | 同上 | Path: `rid, mid` | `200` 已确认的 `MemoryItem`（触发旧记忆 `superseded_by` 替换） |
| `DELETE /api/sessions/{rid}/memory/{mid}` | 同上 | Path: `rid, mid` | `204` 删除记忆并恢复被其取代的前驱记忆 |

---

## 1.4 Agent、模型提供商、偏好、角色预设、插件与用量账单（24 条）

### 1.4.1 模型提供商与个人偏好（3 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/providers` | 已登录 | 无 | `200` `ProviderPreset[]`（内置模型提供商与渠道预设列表） |
| `GET /api/preferences` | 已登录 | 无 | `200` `UserPreferences`：`{ default_agent_ids, session_flows, session_targets, pinned_session_ids(V2.2 ch2 新增) }` |
| `PATCH /api/preferences` | 已登录 | `{ default_agent_ids?(≤24), session_flows?, session_targets?, pinned_session_ids?(≤50, V2.2 ch2 新增) }` | `200` 更新后的 `UserPreferences` |

### 1.4.2 Agent 配置、池、连通性测试与密钥轮换（7 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/agents` | 已登录（仅本人） | 无 | `200` `Agent[]`（含脱敏 `credential` 与 `month_cost_cny`，永不返回明文密钥） |
| `GET /api/agents/pool` | 已登录（本人 + 同房间队友已共享的 Agent） | 无 | `200` `PoolAgent[]`（非本人项隐藏 `base_url`、`credential`、`health_message`、`monthly_budget_cny`） |
| `POST /api/agents` | 已登录 | `{ name, role(≤5000), provider_id, channel("official"\|"compatible"\|"apikey_fan"), base_url, model, shared?: true, api_key?, fan_group_id?, monthly_budget_cny?, tags?(≤8) }` | `200` 新建 `Agent`（含 `month_cost_cny: 0.0`） |
| `POST /api/agents/test` | 已登录（测已存密钥时须为本人 Agent） | `{ provider_id, channel, base_url, model, api_key?, agent_id? }` | `200` `AgentTestResult`：`{ status, message, capabilities }`（测已有 Agent 时同步写回 `health`/`health_message`/`checked_at`） |
| `PATCH /api/agents/{aid}` | Agent 主人 | `{ name?, role?, provider_id?, channel?, base_url?, model?, shared?, fan_group_id?, monthly_budget_cny?, tags? }`（改端点会清空密钥；改模型会重置 `health`） | `200` 更新后的 `Agent`（含 `month_cost_cny`） |
| `PUT /api/agents/{aid}/key` | Agent 主人 | `{ api_key, fan_group_id? }` | `200` 更新后的 `Agent`（重新加密存储并重置 `health: "unknown"`） |
| `DELETE /api/agents/{aid}` | Agent 主人 | Path: `aid` | `204` 从所有房间移出、取消相关任务并删除 Agent |

### 1.4.3 自定义角色预设（4 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/role-presets` | 已登录（仅本人） | 无 | `200` `RolePreset[]`：`[{ id, name, prompt }]` |
| `POST /api/role-presets` | 已登录（单人上限 50 个，同名返回 `409 duplicate`） | `{ name(≤16), prompt(≤5000) }` | `201` `RolePreset` |
| `PATCH /api/role-presets/{ident}` | 预设归属人 | `{ name?, prompt? }` | `200` 更新后的 `RolePreset` |
| `DELETE /api/role-presets/{ident}` | 预设归属人 | Path: `ident` | `204` |

### 1.4.4 插件与技能扩展（Extensions，5 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/extensions` | 已登录（内置 + 本人 + 同房间队友 `scope="team"`） | 无 | `200` `Extension[]`（含 `id, kind, source, scope, owner_name, mine, enabled, agent_ids, tools, status, error, permissions`） |
| `POST /api/extensions` | 已登录 | `{ kind: "skill"\|"mcp", scope?: "personal"\|"team", text?, url?, mcp?: { name, transport: "http", url } }`（服务端仅允许无凭据 HTTPS MCP） | `201` `Extension`（MCP 自动执行工具发现） |
| `POST /api/extensions/upload` | 已登录 | `multipart/form-data`: `file`（SKILL.md 或技能包 ≤10 MiB）, `scope` | `201` `Extension` |
| `PATCH /api/extensions/{ident}` | 扩展归属人 | `{ enabled?, scope?, agent_ids?(须为本人 Agent) }` | `200` 更新后的 `Extension` |
| `DELETE /api/extensions/{ident}` | 扩展归属人（内置不可删，返回 `400 builtin_extension`） | Path: `ident` | `204` |

### 1.4.5 用量、费用分摊与供应商账单（5 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/agents/{aid}/billing` | Agent 主人（仅 `apikey_fan` 渠道） | Query: `start_date?`, `end_date?` | `200` `ProviderBill`：`{ start_date, end_date, total, daily, models, simulated }` |
| `GET /api/workbench/pricing/apikey-fan` | 已登录 | 无 | `200` `{ groups, simulated }`（APIKEY.FAN 实时报价） |
| `GET /api/workbench/usage` | 已登录 | Query: `range=week \| month \| all`（默认 `month`） | `200` `WorkbenchUsage`（个人调用与 Token/费用汇总） |
| `GET /api/workbench/costs` | 已登录 | Query: `range=week \| month \| all`（默认 `month`） | `200` `CostOverview`（按房间/Agent/成员维度的费用分摊概览） |
| `GET /api/billing/accounts` | 已登录 | Query: `start_date?`, `end_date?` | `200` `AllBills`（当前用户所有支持账单查询的供应商账户聚合账单） |

---

## 1.5 Worktree、真实合并验证（WP3）、接口意图（WP4）、待复核审阅（WP6）与审批（18 条）

### 1.5.1 Worktree 与真实合并验证（WP3，7 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/sessions/{rid}/worktrees` | 房间成员 | Path: `rid` | `200` `WorktreeItem[]` |
| `POST /api/sessions/{rid}/worktrees` | 房间成员（`active` 阶段；更新已有分支或指定 Agent 需房主/归属人） | `{ worktree_branch, agent_id?, agent_name?, branch_id?, base_branch?, status?("coding"\|"review"\|"idle"), files_changed?, additions?, deletions?, commits_ahead?, ci_status?, conflict_status?, diff_preview?, intent_uses?, intent_changes? }` | `201` `WorktreeItem`（按 `worktree_branch` Upsert；若含 `intent_*` 自动重算全房间接口冲突） |
| `POST /api/sessions/{rid}/repo/mirror` | 房主或 `owner` | `{ remote_url?, test_command?, push_enabled? }` | `200` 更新后的 `Session`（新增 `server_repo_configured`, `test_command`, `push_enabled`） |
| `GET /api/sessions/{rid}/test-runs` | 房间成员 | Query: `worktree_id?` | `200` `TestRun[]`（按时间倒序） |
| `POST /api/sessions/{rid}/worktrees/{wid}/verify` | 房间成员 | `{ fetch?: true, test_command? }` | `200` `{ test_run, worktree }`（未配 `test_command` 时 `recipe="merge-only"`, `tested_without_suite=true`；同步触发 WP6 待复核检查） |
| `POST /api/sessions/{rid}/worktrees/{wid}/merge` | 房主或 Worktree 归属人 | `{ reason?, run_id?, approval_id?, confirm_password?, push_remote? }` | `200` `WorktreeItem`（有镜像仓库走真实原子合并 `source="verified"`，支持 `--force-with-lease` 远端推送；无镜像走手工登记 `source="manual"`） |
| `POST /api/sessions/{rid}/worktrees/{wid}/reject` | 房主或 Worktree 归属人 | `{ reason? }` | `200` `WorktreeItem`（`status: "rejected"`） |

### 1.5.2 接口意图声明与四组合验证（WP4，4 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `PUT /api/sessions/{rid}/worktrees/{wid}/intent` | 房主或 Worktree 归属人 | `{ uses: string[], changes: string[] }`（格式 `METHOD /path[#field[=enum]]`） | `200` `{ worktree, conflicts }`（冲突双向写入 `intent_alerts` 并推 `intent_conflict` WS；若 `changes` 非空自动触发 WP6 待复核检查） |
| `POST /api/sessions/{rid}/openapi-diff` | 房间成员 | `{ before: <OpenAPI JSON>, after: <OpenAPI JSON> }`（合计 ≤8 MiB） | `200` `{ changes: [{ ref, change, detail }], refs: string[] }` |
| `POST /api/sessions/{rid}/worktrees/combo-verify` | 房间成员（须已配置镜像且两者存在声明冲突） | `{ worktree_a_id, worktree_b_id, fetch?: false, test_command? }` | `200` `ComboRun`（含 `combinations: { baseline, only_a, only_b, both }`, `interaction_failure`, `reproducible_failure`, `advisory_note`） |
| `GET /api/sessions/{rid}/combo-runs` | 房间成员 | Path: `rid` | `200` `ComboRun[]`（倒序） |

### 1.5.3 待复核审阅结论（WP6，4 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/sessions/{rid}/reviews` | 房间成员 | Query: `status=valid \| needs_review` | `200` `ReviewConclusion[]`（倒序） |
| `POST /api/sessions/{rid}/reviews` | 房间成员 | `{ text(≤2000), verified_sha, depends_files?(≤50), depends_apis?(≤50), test_case_id?, worktree_id?, owner_id? }` | `201` `ReviewConclusion`（`status: "valid"`） |
| `POST /api/sessions/{rid}/reviews/{cid}/reconfirm` | 结论负责人或房主 | `{ verified_sha, test_case_id?, note? }` | `200` `ReviewConclusion`（恢复 `status: "valid"`） |
| `POST /api/sessions/{rid}/reviews/check-stale` | 房间成员 | `{ new_sha, changed_files?(≤500), changed_apis?(≤100) }` | `200` `{ marked_count: number, marked: ReviewConclusion[] }`（自动向负责人推送 `review_stale` WS） |

### 1.5.4 账号级审批队列（3 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/sessions/{rid}/approvals` | 房间成员或 `owner`（`owner` 可跨房间，`admin` 仅限所在房间） | Path: `rid` | `200` `ApprovalItem[]` |
| `POST /api/sessions/{rid}/approvals` | 房间成员（`active` 阶段；严禁含 API Key / Base URL） | `{ kind("git_push"\|"git_merge"\|"delete"\|"budget_increase"\|"shell_command"\|"file_edit"\|"other"), risk("low"\|"medium"\|"high"), title, command, detail?, agent_id?, agent_name?, node_name?, branch_id?, task_id?, worktree_id?, run_id?, require_reauth? }` | `201` `ApprovalItem`（高风险类型自动 `require_reauth=true`；跨设备推送 `approval_requested`） |
| `POST /api/sessions/{rid}/approvals/{aid}/decide` | `approval.decide`（Agent 主人 / 房主 / `owner` 全房间 / `admin` 仅所在房间） | `{ decision: "approve"\|"reject"\|"once", note?, confirm_password?, passkey_assertion? }`（高风险批准必填二次认证） | `200` `ApprovalItem`（含 `decided_by_name, decided_device, decided_at`；并发冲突返回 `409 approval_resolved`；分支更新返回 `409 recheck_required`；跨设备推送 `approval_synced`） |

---

## 1.6 小波助手（Polly）与双向 MCP Server（2 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `POST /api/assistant/chat` | 已登录（仅可调用本人或同房间队友已共享的 Agent） | `{ agent_id, message(≤2000), history?(≤12条), context?(≤6条知识库片段), room_id? }` | `200` `{ reply, model, agent_name, source, cost_cny }`（受 Agent 月度预算与 55s 超时保护；用量记为私有） |
| `POST /api/mcp` | 已登录（按登录用户权限隔离数据） | JSON-RPC 2.0 Streamable HTTP：`initialize`、`notifications/initialized`（`204`）、`tools/list`、`tools/call` | `200` JSON-RPC 2.0 响应（`protocolVersion: "2024-11-05"`）。内置 5 个只读工具：`polylogue_whoami`、`polylogue_list_rooms`、`polylogue_list_agents`、`polylogue_room_memories`（仅已确认共享记忆）、`polylogue_list_reviews` |

---

## 1.7 联通节点（Node Links）与借出一次私有用例验收（WP5，13 条）

### 1.7.1 房间联通节点与远程任务（8 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `GET /api/rooms/{room_id}/links` | 房间人类成员 | Path: `room_id` | `200` `{ agents: [{ id, owner_id, owner_name, peer_id, name, online }], jobs: LinkJob[](最近30条) }` |
| `POST /api/rooms/{room_id}/links` | 房间人类成员 | `{ peer_id(须为同房间成员), name(≤64) }` | `200` `{ token: "<link_id>.<secret>" }`（有效期 24h，`Cache-Control: no-store`） |
| `DELETE /api/rooms/{room_id}/links` | 房间人类成员（断开本人在该房间全部节点） | Path: `room_id` | `204`（同步取消进行中任务） |
| `DELETE /api/rooms/{room_id}/links/{agent_id}` | 节点归属人 | Path: `room_id, agent_id` | `204` |
| `POST /api/rooms/{room_id}/links/jobs` | 节点主人或配对对象（房间须 `active`、节点在线且空闲） | `{ agent_id, prompt(≤4000) }` | `201` `LinkJob`（离线返回 `409 link_offline`，忙碌返回 `409 link_busy`） |
| `POST /api/links/poll` | Header `X-Polylogue-Node` | Query: `private_verify_ready=false \| true` | `200` `{ job: LinkJob \| null, verify_job: PrivateVerifyJob \| null }`（刷新心跳 `seen_at`；优先领取普通任务，其次在 `private_verify_ready=true` 时领取已批准私有验收任务） |
| `POST /api/links/jobs/{job_id}/finish` | Header `X-Polylogue-Node` | `{ status: "completed"\|"rejected"\|"failed", result(≤30000) }` | `200` `LinkJob`（同状态同结果支持幂等重试；超时/已结束返回 `409 job_closed`） |
| `POST /api/links/jobs/{job_id}/check` | Header `X-Polylogue-Node` | Path: `job_id` | `204`（校验任务是否仍处于有效 `claimed` 状态，用于节点执行前二次确认） |

### 1.7.2 借出一次私有用例验收（WP5，5 条）

| Method + Path | 鉴权 / 权限 | 核心请求参数 / Body | 核心响应结构 |
|---|---|---|---|
| `POST /api/sessions/{rid}/private-verifications` | 房间成员 | `{ op: "verify", owner_id, candidate_sha(7-64位hex), test_suite_name, budget_limit_cny?: 10.0, ttl_minutes?: 60(1-1440), worktree_id?, link_id? }` | `201` `PrivateVerification`（`status: "pending_approval"`；向用例主人推送 `private_verify_requested`） |
| `GET /api/sessions/{rid}/private-verifications` | 房间成员 | Path: `rid` | `200` `PrivateVerification[]`（倒序，读取时自动流转过期项为 `expired`） |
| `POST /api/sessions/{rid}/private-verifications/{vid}/decide` | **仅用例主人** | `{ decision: "approve"\|"reject", link_id?, note? }` | `200` `PrivateVerification`（批准后若主人节点在线则 `queued`，否则 `waiting_for_owner_online`） |
| `POST /api/sessions/{rid}/private-verifications/{vid}/revoke` | **仅用例主人** | Path: `rid, vid` | `200` `PrivateVerification`（`status: "revoked"`） |
| `POST /api/links/verify/{vid}/finish` | Header `X-Polylogue-Node` | 严格限定 4 字段（禁止额外字段）：`{ case_id, passed: bool, sanitized_summary(≤2000), commit_sha }` | `200` `PrivateVerification`（迟到旧提交标为 `status: "stale_ignored"` 不覆盖新结果；匹配且最新时标为 `completed` 并回写 Worktree） |

---

## 1.8 健康检查与 WebSocket 实时协议

### 1.8.1 健康检查说明

- 后端 FastAPI **未暴露独立的 `/health` 或 `/api/health` 路由**。
- **Agent 模型健康检查**：通过 `POST /api/agents/test` 主动探测模型可用性与能力集，结果持久化到 Agent 的 `health`（`"unknown" | "ok" | ...`）、`health_message`、`checked_at` 字段。
- **容器/反代探活**：可通过前端静态入口 `/` 或 `GET /api/auth/me`（未登录返回 `401` 即代表后端进程存活）进行探活。

### 1.8.2 WebSocket 端点（2 条）

| 端点 | 鉴权与关闭码 | 建连首帧 | 保活与断开机制 |
|---|---|---|---|
| `WS /ws/user` | 同源 `Origin` + `rt_session` Cookie；失败关闭码 `4401` | `{ "type": "hello", "user": <public_user> }` | 每 30s 校验会话有效性；账号停用/删除或会话失效时服务端立即以 `4401` 断开 |
| `WS /ws/sessions/{rid}` | 同源 `Origin` + `rt_session` Cookie（失败 `4401`）+ 房间成员校验（失败 `4404`） | `{ "type": "snapshot", session, posts, tasks, files, branches, worktrees, approvals, events, memory }` | 建连与断开广播 `{ "type": "presence", "online": string[] }`；房间被删或被移出时以 `4404` 断开 |

### 1.8.3 WebSocket 推送事件总表

| 事件 `type` | 通道 | 触发时机与核心载荷 |
|---|---|---|
| `hello` | `/ws/user` | 用户级 WS 建连首帧：`{ user }` |
| `role_changed` | `/ws/user` | 授予/撤销管理员或主管理员转让：`{ user_id, old_role, new_role, close_admin_ui }` |
| `admin_notice` | `/ws/user` | 授予/撤销管理员时通知全体管理员：`{ action, actor_id, actor_name, target_id, target_name, old_role, new_role }` |
| `owner_transfer_pending` | `/ws/user` | 发起主管理员转让通知接收方：`{ transfer }` |
| `approval_requested` | `/ws/user` | 新审批到达，跨设备推送给有权限审批人：`{ session_id, approval }` |
| `approval_synced` | `/ws/user` + `/ws/sessions/{rid}` | 审批在任一设备处理后全端同步：`{ session_id, approval_id, status, decision, decided_by, decided_by_name, decided_device, decided_at, message }` |
| `snapshot` | `/ws/sessions/{rid}` | 房间 WS 建连/开局全量快照：`{ session, posts, tasks, files, branches, worktrees, approvals, events, memory }` |
| `session` | `/ws/sessions/{rid}` | 房间元数据/成员/Agent/策略更新：`{ session }` |
| `post` / `task` / `task_delta` | `/ws/sessions/{rid}` | 新发言、任务状态变化、流式输出增量（`{ id, delta }`） |
| `file` / `file_removed` | `/ws/sessions/{rid}` | 附件上传/共享变更（`{ file }`）、删除或转私有（`{ id }`） |
| `presence` | `/ws/sessions/{rid}` | 在线成员列表变化：`{ online: string[] }` |
| `memory` | `/ws/sessions/{rid}` | 房间或个人共享记忆变更：`{ memory }` |
| `branches` | `/ws/sessions/{rid}` | 任务分支新增/切换/合并：`{ active_branch_id, branches }` |
| `worktree` / `test_run` | `/ws/sessions/{rid}` | Worktree 状态变更与 WP3 合并验证结果 |
| `intent_conflict` | `/ws/user` + `/ws/sessions/{rid}` | WP4 检测到接口意图冲突：`{ session_id, conflicts }` |
| `combo_verification` | `/ws/sessions/{rid}` | WP4 四组合验证完成：`{ combo_run }` |
| `private_verify_requested` / `private_verify_updated` / `private_verify_completed` | `/ws/user` + `/ws/sessions/{rid}` | WP5 私有用例验收申请、状态流转与脱敏结果回传：`{ verification }` |
| `review_conclusion` / `review_stale` / `reviews_updated` | `/ws/user` + `/ws/sessions/{rid}` | WP6 审阅结论新增/复核、单条过期提醒（含 `reason`）与房间批量更新 |
| `room_event` | `/ws/sessions/{rid}` | 房间系统时间线事件：`{ event }` |
| `mention` *(V2.2 ch2 新增)* | `/ws/user` | 房间公开消息 `@成员` 实时提醒（详见第二部分 §2.2.3） |

---

# 第二部分：V2.2 第二章更新的接口契约变更清单（Delta）

> 对应基线：V2.1.0（`a5ee1a8`）→ V2.2 第二章（体验与安全基线重构）。

## 2.1 删除的接口、权限与数据模型（Breaking Removals）

| 变更项 | 原位置 | V2.2 第二章变更 |
|---|---|---|
| `GET /api/admin/settings` | `backend/app/api.py` | **彻底移除**，请求返回 `404 not_found`（已有 `test_mentions_prefs.py` 与 `test_rbac_wp2.py` 回归断言防误复活） |
| `PATCH /api/admin/settings` | `backend/app/api.py` | **彻底移除**，请求返回 `404 not_found` |
| `settings.view_global`、`settings.update_global` | `backend/app/permissions.py` | 从 `PERMISSION_TABLE` 与校验函数中彻底删除，`can(user, ...)` 返回 `False` |
| `GlobalSettingsPatch` / `DEFAULT_GLOBAL_SETTINGS` | `backend/app/schemas.py`、`api.py` | 彻底删除 |
| `GlobalSettings` 类型、`globalSettings()` / `updateGlobalSettings()` | `frontend/src/api/types.ts`、`client.ts`、`mock.ts` | 彻底删除 |
| `AdminSettings.tsx` 及 `/admin/settings` 路由、侧栏/我的页入口 | `frontend/src/pages/AdminSettings.tsx`、`main.tsx`、`Layout.tsx`、`Settings.tsx` | 页面文件删除，直接访问 `/admin/settings` 走兜底路由回首页 |

> **安全基线承接说明**：原 `egress_whitelist` 在全仓无后端消费点，删除无悬空调用；出网控制、合规与协作策略改由部署环境变量及房间级 `PATCH /api/sessions/{rid}/policy` 承担。

---

## 2.2 扩展的接口与字段契约

### 2.2.1 用户偏好新增房间置顶：`GET /api/preferences` & `PATCH /api/preferences`

- **新增字段**：`pinned_session_ids: string[]`（字段名固定 snake_case，读写均返回该字段，默认 `[]`）。
- **语义与约束**：
  1. **整体替换语义**：`PATCH /api/preferences` 传入 `pinned_session_ids` 时为**完整覆盖**（非增量合并），传 `[]` 清空全部置顶；前端 `state/workspace.tsx` 的 `updatePrefs` 必须做整体替换（`patch.pinned_session_ids ?? cur.pinned_session_ids`），禁止浅合并数组。
  2. **去重保序**：保留首次出现的顺序，自动去除重复房间 ID。
  3. **上限 50**：Pydantic Schema 强制 `max_length=50`，超过 50 项返回 `400 invalid_request`。
  4. **越权与无效房间过滤**：读写 `_filter_pinned` 均逐项校验 `wb_rooms` 中存在该房间且 `uid in room["member_ids"]`，非成员房间或已删除房间自动静默过滤，不泄露房间存在性。
- **请求示例**：
  ```json
  PATCH /api/preferences
  { "pinned_session_ids": ["r_abc123", "r_def456"] }
  ```
- **响应示例 `200`**：
  ```json
  {
    "default_agent_ids": ["ag_1"],
    "session_flows": {},
    "session_targets": {},
    "pinned_session_ids": ["r_abc123", "r_def456"]
  }
  ```

### 2.2.2 发言接口新增 `@成员` 解析：`POST /api/sessions/{rid}/posts`

- **请求体**：无新增必填字段，直接复用现有 `content` 文本（`@成员` 不写入 `agent_ids`）。
- **响应体与消息对象（`Post`）新增字段**：
  - `mentioned_user_ids: string[]`（后端出参**始终存在**，未提及任何成员时返回 `[]`；前端 `types.ts` 声明为 `mentioned_user_ids?: string[]` 以向下兼容）。
- **后端解析规则（`_parse_mentions`）**：
  1. **候选范围**：仅限当前房间 `member_ids` 中**未停用**且**非作者本人**的成员（排除自 `@` 与房外非成员）。
  2. **匹配优先级**：每个成员的显示名 `name`（优先级 `0`）与用户名 `username`（优先级 `1`，若与 `name` 不同）均参与匹配；全局按**名称长度降序、同长度 `name` 优先于 `username`** 排序。
  3. **边界校验与防误伤**：`@<token>` 后紧接原文末尾、空白或中英文标点（包括斜杠、括号和破折号）时才命中。已经匹配的区间不会参与后续匹配，防止 `@小明明` 误命中 `@小明`。
  4. **输出顺序**：按 `@` 在原文中出现的位置升序排列并去重，返回 `user_id[]`。

### 2.2.3 用户级 WebSocket 新增 `mention` 事件：`WS /ws/user`

- **事件载荷**：
  ```json
  {
    "type": "mention",
    "session_id": "r_...",
    "post_id": "p_...",
    "author_id": "u_...",
    "author_name": "房主",
    "mentioned_user_ids": ["u_ming"],
    "preview": "@小明 请检查 [已隐藏] 是否泄露",
    "created_at": "2026-12-06T11:00:00+08:00"
  }
  ```
- **脱敏、幂等与隐私规则**：
  1. **脱敏截断**：`preview` 先经过 `redact(content, _room_sensitive_tokens(state, room))`（将房间内所有 Agent 的 `base_url` 与长度 ≥8 的 API Key 替换为 `[已隐藏]`），再截取前 **60** 个字符。
  2. **幂等不重推**：若请求命中已有 `client_id` 去重逻辑，直接返回既有 `Post`，**不会**再次触发 `notify_user` 推送。
  3. **私有消息不推送**：含私有附件或承接自私有任务的帖子（`private=True`）落库后**不向任何被提及成员推送** `mention` 事件（避免越权泄露）。
  4. **前端消费约定**：
     - `frontend/src/state/session.tsx`：`NoticeKind` 新增 `'mention'`，收到 `mention` 事件时写入通知中心（标题 `${author_name} 在房间中 @ 了你`，正文 `preview`，附带 `sessionId` 与 `refId: post_id`）并触发 Toast。
     - `frontend/src/pages/Notifications.tsx`：将 `mention` 归入「通知」筛选分组。
     - `frontend/src/state/workspace.tsx`：房间 WS reducer 不新增 `mention` 分支（忽略即可，消息本体仍走 `type: "post"` 携带 `mentioned_user_ids`）。

---

## 2.3 既有接口在第二章的新前端对接说明

1. **`PATCH /api/invites/{code}`（邀请码行内备注编辑）**：
   - 后端接口契约不变，仍接收 `{ note?: string, ttl_days?: InviteTtl, max_uses?: number | null }` 并返回更新后的 `Invite` 对象。
   - **前端新对接方式**（`AdminInvites.tsx`）：
     - 列表加载时过滤 `status !== 'revoked'`，撤销（`DELETE /api/invites/{code}`）成功后从当前列表即时移除（后端仍长期保留软作废记录用于审计）。
     - 有效邀请码卡片支持点击备注行进入行内编辑，提交 `api.updateInvite(code, { note })`（`Enter` 保存 / `Esc` 取消），成功后就地替换条目。
2. **`DELETE /api/sessions/{rid}`（侧栏与移动端卡片删房）**：
   - 后端权限规则不变：房主删自己房间无需 `confirm` 与密码；`owner` 删他人房间须带 `?confirm=true` 及 `{ confirm_password }`；其他角色返回 `403`。
   - **前端新对接方式**（`Layout.tsx` 桌面侧栏 + `Home.tsx` 移动端房间卡片）：
     - 行内删除按钮仅对房主（或有权限入口）展示，点击弹出房间名二次确认抽屉，确认后调用 `ws.deleteSession(rid, undefined)`（房主本人免密直删），刷新房间列表；若当前正处于 `/s/<rid>` 则自动导航回 `/`。

---

## 2.4 桌面壳（`desktop/Polylogue.cs`）连接与安全契约变更

| 契约维度 | V2.1 行为 | V2.2 第二章变更 |
|---|---|---|
| **目标服务端地址** | 启动读取 `team-server.txt`，允许用户通过顶栏/欢迎页切换或配置服务器地址 | **硬编码固定** `DefaultOrigin = new Uri("https://119.45.71.176/")`；移除 `team-server.txt` 运行时读取、顶栏、欢迎配置页与 `ConfigureServer()` |
| **窗口布局与标题** | 含顶部工具栏与欢迎卡片 | 标题升级为 `Polylogue 2.2 · 多人多 Agent 合作开发`；WebView2 全出血填充（`DockStyle.Fill`）；禁用 DevTools、WebMessage、HostObjects |
| **User-Agent** | 追加 `PolylogueDesktop/2.1`（或旧版本标识） | 启动时追加 `PolylogueDesktop/2.2`（`core.Settings.UserAgent += " PolylogueDesktop/2.2"`） |
| **导航与新窗口隔离** | 按当前配置 origin 限制 | `OnNavigation` 与 `NewWindowRequested` 严格校验 `SameOrigin(target, DefaultOrigin)`（协议、Host、端口一致且无 UserInfo），非同源一律拦截 |
| **断网 / 加载失败处理** | 顶部状态栏提示，可退回配置页 | `NavigationCompleted` 失败时切换为全窗口极简离线面板（「无法连接 Polylogue 服务」+ 错误码 +「重试」按钮），**不再回退配置输入页** |
| **网关 Basic Auth** | DPAPI 加密保存至 `%LocalAppData%\Polylogue\gateway.cred` | 保留 DPAPI 加密存储与弹窗登录，但凭据首行 Origin 严格绑定并校验 `DefaultOrigin`（15 秒内重复失败自动清除旧凭据） |
| **裸 IP HTTPS 证书指纹白名单** | 无专项指纹校验 | 显式监听 `core.ServerCertificateErrorDetected`：仅当目标与 `DefaultOrigin` 同源，且服务端证书 DER 的 **SHA-256 指纹**（64 位十六进制，忽略 `:`/`-`/空格）命中 `%LocalAppData%\Polylogue\cert-sha256.txt` 或程序目录 `cert-sha256.txt` 白名单时放行（`AlwaysAllow`），**其余情况一律 `Cancel` 拒绝**，严禁无差别放行 |
