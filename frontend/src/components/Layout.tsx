import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api, USE_MOCK } from '../api'
import { useSession } from '../state/session'
import { useTheme } from '../state/theme'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { BrandMark, Icon } from './Icon'
import { PollyAssistant } from './PollyAssistant'
import { RoomActions } from './RoomActions'
import { useDrawerSwipe } from './useDrawerSwipe'

const ROLE_TAG = { owner: '主管理员', admin: '授权管理员', member: '团队成员' }
/** 「团队管理」手风琴折叠状态：默认展开，随本机浏览器记忆 */
const SIDE_ADMIN_KEY = 'polylogue.sideAdminOpen.v1'

export function Layout() {
  const { user, setUser, unreadCount, pendingTransfer } = useSession()
  const { resolved, setPref } = useTheme()
  const { sessions, prefs } = useWorkspace()
  const [open, setOpen] = useState(false)
  const sidebarSwipe = useDrawerSwipe('left', () => setOpen(false))
  const [adminOpen, setAdminOpen] = useState(() => {
    try { return localStorage.getItem(SIDE_ADMIN_KEY) !== '0' } catch { return true }
  })
  const [inputFocused, setInputFocused] = useState(false)
  const nav = useNavigate()
  const loc = useLocation()
  const p = loc.pathname
  const inBench = p.startsWith('/s/')
  // 置顶房间固定在前面，其余保持后端返回顺序（新近活跃在前）
  const pinnedIds = new Set(prefs.pinned_session_ids)
  const pinnedRooms = sessions.filter((s) => pinnedIds.has(s.id))
  const recent = [...pinnedRooms, ...sessions.filter((s) => !pinnedIds.has(s.id)).slice(0, Math.max(0, 8 - pinnedRooms.length))]
  const isAdmin = user?.role === 'owner' || user?.role === 'admin'
  const toggleAdmin = () => setAdminOpen((v) => {
    const next = !v
    try { localStorage.setItem(SIDE_ADMIN_KEY, next ? '1' : '0') } catch { /* 隐私模式忽略 */ }
    return next
  })

  const reviewTodo = sessions.reduce((acc, s) => acc + (s.pending_approvals ?? 0), 0)
  const noticeBadge = unreadCount + (pendingTransfer?.to_user_id === user?.id ? 1 : 0)

  // 手机端软键盘弹出（输入框聚焦）时自动隐藏底部导航
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') setInputFocused(true)
    }
    const onFocusOut = () => setInputFocused(false)
    window.addEventListener('focusin', onFocusIn)
    window.addEventListener('focusout', onFocusOut)
    return () => {
      window.removeEventListener('focusin', onFocusIn)
      window.removeEventListener('focusout', onFocusOut)
    }
  }, [])

  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const style = document.documentElement.style
    const syncViewport = () => {
      if (viewport.scale === 1) {
        style.setProperty('--mobile-height', `${viewport.height}px`)
        style.setProperty('--mobile-bottom', `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`)
      } else {
        style.removeProperty('--mobile-height')
        style.removeProperty('--mobile-bottom')
      }
    }
    syncViewport()
    viewport.addEventListener('resize', syncViewport)
    viewport.addEventListener('scroll', syncViewport)
    return () => {
      viewport.removeEventListener('resize', syncViewport)
      viewport.removeEventListener('scroll', syncViewport)
      style.removeProperty('--mobile-height')
      style.removeProperty('--mobile-bottom')
    }
  }, [])

  const title = p === '/' ? '任务'
    : inBench ? '协作工作台'
      : p.startsWith('/reviews') ? '审阅'
        : p.startsWith('/notifications') ? '通知'
          : p.startsWith('/admin/invites') ? '邀请码管理'
            : p.startsWith('/admin/members') ? '成员与角色'
              : p.startsWith('/admin/audit') ? '审计日志'
                : p.startsWith('/transfer-owner') ? '主管理员转让'
                  : p.startsWith('/extensions') ? 'MCP 与技能'
                    : p.startsWith('/agents') ? '团队 Agent 池'
                      : p.startsWith('/agent-map') ? 'Agent 地图'
                      : p.startsWith('/usage') ? '账单与用量' : '我的与设置'

  const showBottomNav = !inBench && !inputFocused

  return (
    <div className={`app desk ${inBench ? 'in-bench' : ''} ${showBottomNav ? 'has-bnav' : ''}`}>
      {/* 电脑端 232px 侧边栏 / 平板端 80px 导航栏 */}
      <aside id="main-sidebar" aria-label="主导航" className={`sidebar ${open ? 'open' : ''}`}
        onClick={(e) => { if ((e.target as Element).closest('a')) setOpen(false) }}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}
        {...sidebarSwipe}>
        <div className="brand">
          <BrandMark />
          <div className="rail-hide">
            <b>Polylogue</b>
            <small className="brand-sub">多 Agent 协作工作站</small>
          </div>
        </div>

        <NavLink className="nav-item" to="/" end title="任务">
          <Icon name="home" size={18} />
          <span className="nav-lbl">任务</span>
        </NavLink>
        <NavLink className="nav-item" to="/reviews" title="审阅" aria-label={reviewTodo > 0 ? `审阅，${reviewTodo} 项待办` : '审阅'}>
          <Icon name="review" size={18} />
          <span className="nav-lbl">审阅</span>
          {reviewTodo > 0 && <span className="nav-badge warn">{reviewTodo}</span>}
        </NavLink>
        <NavLink className="nav-item" to="/notifications" title="通知" aria-label={noticeBadge > 0 ? `通知，${noticeBadge} 条未读` : '通知'}>
          <Icon name="bell" size={18} />
          <span className="nav-lbl">通知</span>
          {noticeBadge > 0 && <span className="nav-badge bad">{noticeBadge}</span>}
        </NavLink>
        <NavLink className="nav-item" to="/agents" title="团队 Agent 池">
          <Icon name="agent" size={18} />
          <span className="nav-lbl">团队</span>
        </NavLink>
        <NavLink className="nav-item" to="/agent-map" title="Agent 地图 · 合并队列 · 2.2 路线图">
          <Icon name="device" size={18} />
          <span className="nav-lbl">地图</span>
        </NavLink>
        <NavLink className="nav-item rail-hide-item" to="/usage" title="账单与用量">
          <Icon name="chart" size={18} />
          <span className="nav-lbl">用量</span>
        </NavLink>
        <NavLink className="nav-item rail-hide-item" to="/extensions" title="MCP 与技能">
          <Icon name="puzzle" size={18} />
          <span className="nav-lbl">技能</span>
        </NavLink>
        <NavLink className={`nav-item ${p === '/me' || p === '/settings' ? 'active' : ''}`} to="/me" title="我的与设置">
          <Icon name="gear" size={18} />
          <span className="nav-lbl">我的</span>
        </NavLink>

        {/* 管理分组：仅 owner / admin 可见；可折叠手风琴，折叠状态写入 localStorage。
            审计日志不再占侧栏，统一收纳到「我的」页管理区。 */}
        {isAdmin && (
          <>
            <button
              type="button"
              className="side-group acc rail-hide"
              aria-expanded={adminOpen}
              aria-controls="side-admin-body"
              onClick={toggleAdmin}
            >
              <span className="grp-lbl"><span className={`chev ${adminOpen ? '' : 'rot'}`}><Icon name="down" size={11} /></span>团队管理</span>
              <span className="count">{user?.role === 'owner' ? '主' : '授'}</span>
            </button>
            <div className={`side-acc ${adminOpen ? 'open' : ''} rail-hide`} id="side-admin-body" inert={!adminOpen}>
              <div>
                <NavLink className="nav-item" to="/admin/invites" title="邀请码管理">
                  <Icon name="key" size={16} />
                  <span className="nav-lbl">邀请码</span>
                </NavLink>
                <NavLink className="nav-item" to="/admin/members" title="成员与角色">
                  <Icon name="team" size={16} />
                  <span className="nav-lbl">成员</span>
                </NavLink>
              </div>
            </div>
          </>
        )}

        <div className="side-group rail-hide">
          <span>合作房间</span>
          <span className="count">{sessions.length}</span>
        </div>
        <div className="side-rooms rail-hide">
          {recent.map((s) => (
            <div key={s.id} className="room-row">
              <NavLink to={`/s/${s.id}`} className="nav-item room-link">
                <span className="mini-space team" title={s.repo_name || '合作房间'}><Icon name="branch" size={12} /></span>
                <span className="room-link-text">
                  <span className="ellipsis">{pinnedIds.has(s.id) && <span className="pin-mark"><Icon name="pin" size={10} /></span>}{s.title}</span>
                  {s.repo_name && <small className="ellipsis mono">{s.repo_name}</small>}
                </span>
                {(s.pending_approvals ?? 0) > 0 && <span className="nav-badge warn" title="待审批">{s.pending_approvals}</span>}
                {s.busy && <span className="live" title="协作执行中" />}
              </NavLink>
              <RoomActions s={s} />
            </div>
          ))}
          {!recent.length && <p className="side-empty">还没有合作房间</p>}
        </div>

        {user && (
          <div className="side-foot">
            <Avatar name={user.name} short={user.short} color={user.color} kind="human" />
            <div className="meta rail-hide">
              <b>{user.name}</b>
              <span className="faint">{USE_MOCK ? `演示 · ${ROLE_TAG[user.role]}` : ROLE_TAG[user.role]}</span>
            </div>
            <button
              className="icon-btn rail-hide"
              style={{ marginLeft: 'auto' }}
              aria-label={resolved === 'light' ? '切换到深色主题' : '切换到浅色主题'}
              title={resolved === 'light' ? '切换深色主题' : '切换浅色主题'}
              onClick={() => setPref(resolved === 'light' ? 'dark' : 'light')}
            >
              <Icon name={resolved === 'light' ? 'moon' : 'sun'} size={15} />
            </button>
            <button className="icon-btn rail-hide" aria-label="退出登录" title="退出登录"
              onClick={async () => { await api.logout(); setUser(null); nav('/login') }}>
              <Icon name="logout" size={15} />
            </button>
          </div>
        )}
      </aside>

      <main className="main">
        {!inBench && (
          <div className="mobile-bar">
            <button type="button" className="icon-btn" aria-label="打开主导航"
              aria-controls="main-sidebar" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              <Icon name="menu" size={20} />
            </button>
            <b className="grow">{title}</b>
            <button
              className="icon-btn"
              aria-label={resolved === 'light' ? '切换到深色主题' : '切换到浅色主题'}
              onClick={() => setPref(resolved === 'light' ? 'dark' : 'light')}
            >
              <Icon name={resolved === 'light' ? 'moon' : 'sun'} size={18} />
            </button>
          </div>
        )}
        <Outlet />
      </main>

      {/* 手机端（<600px）四项底部导航：任务 / 审阅(待办数) / 通知(未读数) / 我的 */}
      {showBottomNav && (
        <nav className="bnav" aria-label="底部主导航">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'on' : '')}>
            <Icon name="home" size={22} />
            <span>任务</span>
          </NavLink>
          <NavLink to="/reviews" className={({ isActive }) => (isActive ? 'on' : '')} aria-label={reviewTodo > 0 ? `审阅，${reviewTodo} 项待办` : '审阅'}>
            <Icon name="review" size={22} />
            <span>审阅</span>
            {reviewTodo > 0 && <span className="cnt">{reviewTodo}</span>}
          </NavLink>
          <NavLink to="/notifications" className={({ isActive }) => (isActive ? 'on' : '')} aria-label={noticeBadge > 0 ? `通知，${noticeBadge} 条未读` : '通知'}>
            <Icon name="bell" size={22} />
            <span>通知</span>
            {noticeBadge > 0 && <span className="cnt">{noticeBadge}</span>}
          </NavLink>
          <NavLink to="/me" className={({ isActive }) => (isActive || p.startsWith('/admin') ? 'on' : '')}>
            <Icon name="user" size={22} />
            <span>我的</span>
          </NavLink>
        </nav>
      )}

      {/* 小助手小波：全局右下角悬浮，手机端避开底部导航，软键盘弹出时缩小 */}
      <PollyAssistant withBottomNav={showBottomNav} inBench={inBench} compact={inputFocused} />

      {open && <div className="nav-scrim" onClick={() => setOpen(false)} />}
    </div>
  )
}
