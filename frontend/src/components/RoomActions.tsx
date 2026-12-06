import { useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { ws, type SessionSummary } from '../api'
import { useSession } from '../state/session'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { Icon } from './Icon'
import { useDrawerSwipe } from './useDrawerSwipe'

/**
 * 房间行内的置顶 / 删除操作（桌面侧栏与移动端首页卡片共用同一套逻辑）。
 * - 置顶：写入个人偏好 pinned_session_ids（整体替换语义，随账号多端同步）
 * - 删除：仅房主本人或主管理员可见；二次确认要求输入房间名，防误触
 */
export function RoomActions({ s, variant = 'side' }: { s: SessionSummary; variant?: 'side' | 'card' }) {
  const { user } = useSession()
  const { prefs, pinsBusy, updatePrefs, refreshSessions } = useWorkspace()
  const toast = useToast()
  const nav = useNavigate()
  const loc = useLocation()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const swipe = useDrawerSwipe('down', () => { if (!busy) setConfirmOpen(false) })

  const pinnedIds = prefs.pinned_session_ids ?? []
  const pinned = pinnedIds.includes(s.id)
  const canDelete = Boolean(user && (s.owner_id === user.id || user.role === 'owner'))
  const needsPassword = s.owner_id !== user?.id
  const canConfirm = confirmText.trim() === s.title.trim() && (!needsPassword || Boolean(password))

  const stop = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation() }

  function togglePin(e: MouseEvent) {
    stop(e)
    if (!pinned && pinnedIds.length >= 50) { toast('最多置顶 50 个房间'); return }
    const next = pinned ? pinnedIds.filter((id) => id !== s.id) : [...pinnedIds, s.id]
    updatePrefs({ pinned_session_ids: next }).catch((e: Error) => toast(e.message))
  }

  function askDelete(e: MouseEvent) {
    stop(e)
    setConfirmText('')
    setPassword('')
    setConfirmOpen(true)
  }

  async function doDelete() {
    if (busy || !canConfirm) return
    setBusy(true)
    try {
      await ws.deleteSession(s.id, needsPassword ? password : undefined)
      await refreshSessions().catch(() => {})
      setConfirmOpen(false)
      toast(`已删除「${s.title}」`)
      if (loc.pathname === `/s/${s.id}`) nav('/')
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className={variant === 'card' ? 'rr-acts' : 'room-acts'} onClick={stop}>
        <button
          type="button"
          className={`room-act ${pinned ? 'on' : ''}`}
          title={pinned ? '取消置顶' : '置顶房间'}
          aria-label={pinned ? `取消置顶 ${s.title}` : `置顶 ${s.title}`}
          aria-pressed={pinned}
          disabled={pinsBusy}
          onClick={togglePin}
        >
          <Icon name="pin" size={12} />
        </button>
        {canDelete && (
          <button type="button" className="room-act danger" title="删除房间" aria-label={`删除房间 ${s.title}`} onClick={askDelete}>
            <Icon name="trash" size={12} />
          </button>
        )}
      </div>

      {confirmOpen && createPortal(
        <div className="scrim sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setConfirmOpen(false) }}>
          <div className="sheet sheet-drawer" role="dialog" aria-modal="true" aria-labelledby="del-room-title" {...swipe}>
            <div className="sheet-handle" data-drawer-handle aria-hidden />
            <div className="sheet-head">
              <h2 id="del-room-title">删除房间「{s.title}」？</h2>
              <button className="icon-btn" onClick={() => setConfirmOpen(false)} disabled={busy} aria-label="关闭"><Icon name="x" /></button>
            </div>
            <div className="sheet-body">
              <p className="muted">房间的时间线、任务分支、共享文件与工作副本将一并删除，且无法恢复。</p>
              <div className="del-room-confirm">
                <input
                  className="input"
                  value={confirmText}
                  autoFocus
                  placeholder={s.title}
                  aria-label="输入房间名以确认删除"
                  onChange={(e) => setConfirmText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) doDelete() }}
                />
                {needsPassword && <input className="input" type="password" autoComplete="current-password"
                  aria-label="当前登录密码" placeholder="当前登录密码" value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') doDelete() }} />}
              </div>
            </div>
            <div className="sheet-foot">
              <button className="btn btn-quiet" onClick={() => setConfirmOpen(false)} disabled={busy}>取消</button>
              <button className="btn btn-danger-solid" onClick={doDelete} disabled={!canConfirm || busy}>
                {busy ? '删除中…' : '确认删除'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
