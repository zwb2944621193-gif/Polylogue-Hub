import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react'
import {
  ws,
  type AttachmentRoute,
  type Flow,
  type SessionAgent,
  type SessionFile,
  type SessionMember,
  type Task,
} from '../api'
import { ACCEPT, fileBlockReason } from '../api/fileKinds'
import { findMentions } from '../api/mentions'
import { useSession } from '../state/session'
import { sendWithOutbox } from '../state/outbox'
import { useToast } from '../state/toast'
import { useWorkspace } from '../state/workspace'
import { Avatar } from './Avatar'
import { FileIcon, FileStatusBadge } from './Files'
import { Icon } from './Icon'
import { FLOW_NAME } from './Timeline'
import { useDrawerSwipe } from './useDrawerSwipe'

const MIN: Record<Flow, number> = { direct: 0, round: 2, pipe: 2, cross: 3, debate: 3 }
const FLOW_KEY = 'polylogue.sessionFlow.v1'
const FLOWS: Flow[] = ['direct', 'round', 'pipe', 'cross', 'debate']

/** 内置轻量 Emoji（零三方依赖）：5 组常用分类，随点随插光标处 */
const EMOJI: { name: string; items: string[] }[] = [
  { name: '表情', items: ['😀', '😄', '😂', '🤔', '😮', '😭', '😅', '🙂'] },
  { name: '手势', items: ['👍', '👎', '👏', '🙏', '🤝', '✌️', '💪', '👀'] },
  { name: '庆祝', items: ['🎉', '🎊', '🥳', '🎁', '🔥', '✨', '💯', '🚀'] },
  { name: '状态', items: ['✅', '❌', '⚠️', '❓', '❗', '⏳', '📌', '🧠'] },
  { name: '符号', items: ['❤️', '🔗', '📎', '📄', '🛠️', '🧪', '📦', '🎯'] },
]

export function readFlow(sessionId: string): Flow {
  try { const f = JSON.parse(localStorage.getItem(FLOW_KEY) ?? '{}')[sessionId]; return FLOWS.includes(f) ? f : 'direct' } catch { return 'direct' }
}
export function saveFlow(sessionId: string, flow: Flow) {
  try { const all = JSON.parse(localStorage.getItem(FLOW_KEY) ?? '{}'); all[sessionId] = flow; localStorage.setItem(FLOW_KEY, JSON.stringify(all)) } catch { /* ignore */ }
}
export { MIN as FLOW_MIN }

/** 触发弹层：@ 成员+Agent、# 共享文件、Emoji；start 为触发字符在正文中的位置 */
type Pop = { kind: 'at' | 'hash' | 'emoji'; start: number; text: string }

interface Props {
  sessionId: string
  branchId?: string | null
  agents: SessionAgent[]
  members: SessionMember[]
  files: SessionFile[]
  team: boolean
  disabled?: boolean
  budgetExceeded?: boolean
  attached: string[]
  setAttached: (next: string[] | ((current: string[]) => string[])) => void
  relay: Task | null
  relayAgentName?: string
  onClearRelay(): void
  onSent?(): void
}

export function WorkComposer({
  sessionId, branchId, agents, members, files, team, disabled, budgetExceeded,
  attached, setAttached, relay, relayAgentName, onClearRelay, onSent,
}: Props) {
  const { user } = useSession()
  const toast = useToast()
  const { prefs, updatePrefs } = useWorkspace()
  const active = agents.filter((a) => a.state === 'active')
  const syncedFlow = prefs.session_flows[sessionId]
  const syncedTargets = prefs.session_targets[sessionId]
  const [manualTargets, setTargets] = useState<string[]>(() => (syncedTargets ?? []).filter((id) => active.some((a) => a.agent_id === id)))
  const [flow, setFlowState] = useState<Flow>(() => syncedFlow ?? readFlow(sessionId))
  const setFlow = (f: Flow) => {
    setFlowState(f)
    saveFlow(sessionId, f)
    updatePrefs({ session_flows: { [sessionId]: f } }).catch(() => {})
  }
  useEffect(() => {
    setFlowState(syncedFlow ?? readFlow(sessionId))
  }, [sessionId, syncedFlow])
  useEffect(() => {
    if (!syncedTargets) return
    const valid = syncedTargets.filter((id) => active.some((a) => a.agent_id === id))
    setTargets((cur) => (cur.join(',') === valid.join(',') ? cur : valid))
  }, [sessionId, syncedTargets?.join(','), active.map((a) => a.agent_id).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const [text, setText] = useState('')
  const [excludedTargets, setExcludedTargets] = useState<string[]>([])
  const [routes, setRoutes] = useState<Record<string, string[] | undefined>>({})
  const [routeOpen, setRouteOpen] = useState<string | null>(null)
  const [shareUploads, setShareUploads] = useState(true)
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pop, setPop] = useState<Pop | null>(null)
  const popSwipe = useDrawerSwipe('down', () => setPop(null))
  const [idx, setIdx] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)
  const pick = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setTargets((t) => {
      const kept = t.filter((id) => active.some((a) => a.agent_id === id))
      return kept.length || flow === 'direct' ? kept : active.slice(0, 12).map((a) => a.agent_id)
    })
  }, [active.map((a) => a.agent_id).join(',')]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!relay) return
    const other = active.find((a) => a.agent_id !== relay.agent_id)
    if (other) setTargets([other.agent_id])
    setFlowState('direct')
    if (relay.input_files.length) setAttached((current) => [...new Set([...current, ...relay.input_files])])
    ref.current?.focus()
  }, [relay?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- 弹层候选：@ = 房间成员 → 房间 Agent；# = 共享文件；Emoji = 内置分类 ----
  const q = pop && pop.kind !== 'emoji' ? pop.text.trim().toLowerCase() : ''
  const hit = (...fields: (string | undefined)[]) => !q || fields.some((f) => f?.toLowerCase().includes(q))
  const memberRows = pop?.kind === 'at'
    ? members.filter((m) => m.user_id !== user?.id && !m.disabled && hit(m.name, m.username ?? undefined))
    : []
  const agentRows = pop?.kind === 'at' ? active.filter((a) =>
    hit(a.name, a.owner_name) && !findMentions('@' + a.name, members, [], user?.id).length) : []
  const fileRows = pop?.kind === 'hash' ? files.filter((f) => f.shared && hit(f.name)) : []
  const emojiRows = pop?.kind === 'emoji' ? EMOJI.flatMap((g) => g.items) : []
  const mentionedAgents = findMentions(text, members, active, user?.id)
    .filter((m) => m.kind === 'agent').map((m) => m.id)
  const targets = [...new Set([...mentionedAgents, ...manualTargets])]
    .filter((id) => !excludedTargets.includes(id) && active.some((a) => a.agent_id === id))

  type Pick =
    | { t: 'member'; m: SessionMember }
    | { t: 'agent'; a: SessionAgent }
    | { t: 'file'; f: SessionFile }
    | { t: 'emoji'; e: string }
  const picks: Pick[] = [
    ...memberRows.map((m): Pick => ({ t: 'member', m })),
    ...agentRows.map((a): Pick => ({ t: 'agent', a })),
    ...fileRows.map((f): Pick => ({ t: 'file', f })),
    ...emojiRows.map((e): Pick => ({ t: 'emoji', e })),
  ]

  const fileOf = (id: string) => files.find((f) => f.id === id)
  const routeFor = (id: string) => (routes[id] ?? targets).filter((t) => targets.includes(t))

  function autoGrow() {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  function caretSet(pos: number) {
    requestAnimationFrame(() => {
      const el = ref.current
      if (!el) return
      el.focus()
      el.setSelectionRange(pos, pos)
      autoGrow()
    })
  }

  function onChange(v: string) {
    setText(v)
    autoGrow()
    const caret = ref.current?.selectionStart ?? v.length
    // 光标前最后一个触发字符（@ 或 #），其后不含空白或再一个触发符
    const m = v.slice(0, caret).match(/([@#])([^@#\s]{0,20})$/)
    setPop(m ? { kind: m[1] === '@' ? 'at' : 'hash', start: caret - m[0].length, text: m[2] } : null)
    setIdx(0)
  }

  /** 用 insert 替换触发词（从 pop.start 到当前光标），并复位弹层与光标 */
  function replaceTrigger(insert: string) {
    const caret = ref.current?.selectionStart ?? text.length
    const end = ref.current?.selectionEnd ?? caret
    const start = Math.min(pop?.start ?? caret, caret)
    const next = text.slice(0, start) + insert + text.slice(end)
    setText(next)
    setPop(null)
    caretSet(start + insert.length)
  }

  function mention(a: SessionAgent) {
    replaceTrigger(`@${a.name} `)
    setExcludedTargets((ids) => ids.filter((id) => id !== a.agent_id))
  }

  function choose(i: number) {
    const p = picks[i]
    if (!p || !pop) return
    if (p.t === 'agent') mention(p.a)
    else if (p.t === 'member') replaceTrigger(`@${p.m.name} `)
    else if (p.t === 'file') {
      replaceTrigger(`#${p.f.name} `)
      setAttached((current) => (current.includes(p.f.id) ? current : [...current, p.f.id]))
    } else replaceTrigger(p.e)
  }

  function openEmoji() {
    const caret = ref.current?.selectionStart ?? text.length
    setIdx(0)
    setPop((cur) => (cur?.kind === 'emoji' ? null : { kind: 'emoji', start: caret, text: '' }))
  }

  function removeTarget(id: string) {
    if (mentionedAgents.includes(id)) setExcludedTargets((ids) => [...ids, id])
    const next = manualTargets.filter((x) => x !== id)
    setTargets(next)
    updatePrefs({ session_targets: { [sessionId]: next } }).catch(() => {})
  }

  async function upload(fileList: File[]) {
    if (!fileList.length) return
    for (const file of fileList) {
      ws.uploadFile(sessionId, file, { shared: team ? shareUploads : true })
        .then((f) => setAttached((current) => [...current, f.id]))
        .catch((e) => toast(`${file.name}：${(e as Error).message}`))
    }
    toast(fileList.length > 1 ? `正在上传 ${fileList.length} 个文件` : `正在上传 ${fileList[0].name}`)
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDrag(false)
    upload([...e.dataTransfer.files])
  }

  function onPaste(e: ClipboardEvent) {
    const imgs = [...e.clipboardData.files]
    if (!imgs.length) return
    e.preventDefault()
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
    upload(imgs.map((f, i) => (f.name === 'image.png' ? new File([f], `截图-${stamp}${i ? `-${i}` : ''}.png`, { type: f.type }) : f)))
  }

  const blocked = useMemo(() => attached.flatMap((id) => {
    const f = fileOf(id)
    if (!f) return []
    return routeFor(id).map((aid) => ({ f, a: active.find((x) => x.agent_id === aid)!, why: fileBlockReason(f, active.find((x) => x.agent_id === aid)?.capabilities) })).filter((x) => x.a && x.why)
  }), [attached, files, targets, routes, active]) // eslint-disable-line react-hooks/exhaustive-deps

  const need = MIN[flow]
  const free = flow === 'direct' && !targets.length
  const blockedByBudget = Boolean(budgetExceeded && targets.length > 0)
  const canSend = !disabled && !busy && !blockedByBudget && targets.length >= need && targets.length <= 12 && Boolean(text.trim() || attached.length || relay)

  async function send() {
    if (blockedByBudget) {
      toast('本房间花费已达预算上限，请房主提高预算后再调用 Agent')
      return
    }
    if (!canSend) {
      if (targets.length < need) toast(`${FLOW_NAME[flow]}至少需要选择 ${need} 个 Agent`)
      if (targets.length > 12) toast('每条消息最多调用 12 个 Agent')
      return
    }
    const attachments: AttachmentRoute[] = attached.filter((id) => fileOf(id)).map((id) => ({ file_id: id, agent_ids: routeFor(id) }))
      .filter((r) => free || r.agent_ids.length)
    setBusy(true)
    try {
      if (!user) return
      const res = await sendWithOutbox(sessionId, user.id, {
        content: text.trim(),
        flow,
        agent_ids: targets,
        attachments,
        handoff_task_id: relay?.id,
        branch_id: branchId ?? undefined,
      })
      setText('')
      setExcludedTargets([])
      setAttached([])
      setRoutes({})
      setPop(null)
      onClearRelay()
      if (ref.current) ref.current.style.height = 'auto'
      onSent?.()
      if (res.status === 'queued') toast('当前离线，消息已存入发件箱，联网后将自动补发')
      else if (res.status === 'failed' && res.error) toast(res.error)
    } finally { setBusy(false) }
  }

  function onKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return
    if (picks.length && pop) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + picks.length) % picks.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(idx); return }
      if (e.key === 'Escape') { e.preventDefault(); setPop(null); return }
    } else if (pop && e.key === 'Escape') { setPop(null); return }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
      e.preventDefault()
      send()
    }
  }

  const ordered = targets
    .map((id, i) => ({ a: agents.find((x) => x.agent_id === id), i }))
    .filter((x): x is { a: SessionAgent; i: number } => Boolean(x.a))

  return (
    <div className={`wcomposer ${drag ? 'drag' : ''}`}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPop(null) }}
      onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true) } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false) }}
      onDrop={onDrop}>
      {drag && <div className="drop-hint"><Icon name="upload" size={20} />松开上传到共享文件区</div>}

      {blockedByBudget && (
        <div className="budget-banner">
          <Icon name="warn" size={14} />本房间花费已达预算上限，无法继续调用 Agent；取消选中的 Agent 后仍可发送团队讨论消息，或请房主提高预算。
        </div>
      )}

      {/* @ 分组弹层：房间成员 → 房间 Agent；# 弹层：共享文件；Emoji：内置分类 */}
      {pop && (
        <div
          className={`mention-pop ${pop.kind === 'emoji' ? 'emoji-pop' : ''}`}
          role="listbox"
          aria-label={pop.kind === 'at' ? '提及成员或 Agent' : pop.kind === 'hash' ? '引用共享文件' : '插入表情'}
          {...popSwipe}
        >
          <div className="sheet-handle" data-drawer-handle aria-hidden />
          {pop.kind === 'at' && (
            <>
              <div className="mp-head"><Icon name="user" size={11} />房间成员<span className="sp" /></div>
              {memberRows.map((m, i) => (
                <button key={m.user_id} type="button" role="option" aria-selected={idx === i} className={`mp-item ${idx === i ? 'on' : ''}`}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
                  <Avatar name={m.name} short={m.short} color={m.color} kind="human" size="sm" />
                  <span className="ellipsis">{m.name}</span>
                  <span className="mp-sub">{m.role === 'owner' ? '房主' : m.online ? '在线' : '离线'}</span>
                </button>
              ))}
              {!memberRows.length && <div className="mp-empty">没有匹配的房间成员</div>}

              <div className="mp-head"><Icon name="agent" size={11} />房间 Agent<span className="sp" /></div>
              {agentRows.map((a, i) => {
                const k = memberRows.length + i
                return (
                  <button key={a.agent_id} type="button" role="option" aria-selected={idx === k} className={`mp-item ${idx === k ? 'on' : ''}`}
                    onMouseDown={(e) => e.preventDefault()} onClick={() => choose(k)}>
                    <Avatar name={a.name} short={a.short} color={a.color} kind="ai" size="sm" />
                    <span className="ellipsis">{a.name}</span>
                    <span className="mp-sub">{a.owner_name}</span>
                  </button>
                )
              })}
              {!agentRows.length && <div className="mp-empty">没有匹配的 Agent</div>}
            </>
          )}

          {pop.kind === 'hash' && (
            <>
              <div className="mp-head"><Icon name="file" size={11} />共享文件<span className="sp" /></div>
              {fileRows.map((f, i) => (
                <button key={f.id} type="button" role="option" aria-selected={idx === i} className={`mp-item ${idx === i ? 'on' : ''}`}
                  onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
                  <span className="mp-file"><FileIcon f={f} size={12} /></span>
                  <span className="ellipsis">{f.name}</span>
                  <span className="mp-sub">{(f.status === 'uploading' || f.status === 'parsing' || f.status === 'failed') ? f.status : ''}</span>
                </button>
              ))}
              {!fileRows.length && <div className="mp-empty">本房间还没有可引用的共享文件</div>}
            </>
          )}

          {pop.kind === 'emoji' && EMOJI.map((g) => (
            <div key={g.name}>
              <div className="mp-head"><span>{g.name}</span><span className="sp" /></div>
              <div className="emoji-grid">
                {g.items.map((emo) => {
                  const k = emojiRows.indexOf(emo)
                  return (
                    <button key={emo} type="button" role="option" aria-selected={idx === k} className={idx === k ? 'on' : ''}
                      aria-label={`插入 ${emo}`} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(k)}>{emo}</button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="wc-box">
        {relay && (
          <div className="wc-relay">
            <Icon name="relay" size={13} />
            <span>接力 <b>{relayAgentName}</b> 的输出，交给下方选中的 Agent 继续</span>
            <button className="icon-btn xs" onClick={onClearRelay} aria-label="取消接力"><Icon name="x" size={13} /></button>
          </div>
        )}

        {attached.length > 0 && (
          <div className="wc-atts">
            {attached.map((id) => {
              const f = fileOf(id)
              if (!f) return null
              const r = routeFor(id)
              return (
                <div key={id} className="wc-att">
                  <FileIcon f={f} size={16} />
                  <span className="att-name" title={f.name}>{f.name}</span>
                  {(f.status === 'uploading' || f.status === 'parsing' || f.status === 'failed') && <FileStatusBadge f={f} />}
                  <button className="att-route" onClick={() => setRouteOpen(routeOpen === id ? null : id)}>
                    → {r.length === targets.length ? '全部目标' : r.length ? r.map((x) => agents.find((a) => a.agent_id === x)?.name).join('、') : '仅共享'}
                    <Icon name="down" size={11} />
                  </button>
                  <button className="icon-btn xs" onClick={() => setAttached(attached.filter((x) => x !== id))} aria-label={`移除 ${f.name}`}><Icon name="x" size={11} /></button>
                  {routeOpen === id && targets.length > 0 && (
                    <div className="route-menu">
                      <p className="faint">投递给哪些 Agent</p>
                      {targets.map((aid) => {
                        const a = agents.find((x) => x.agent_id === aid)!
                        const why = fileBlockReason(f, a.capabilities)
                        const on = r.includes(aid)
                        return (
                          <label key={aid} className={why ? 'warn' : ''}>
                            <input type="checkbox" checked={on} onChange={() => setRoutes({ ...routes, [id]: on ? r.filter((x) => x !== aid) : [...r, aid] })} />
                            <i style={{ background: a.color }} />{a.name}
                            {why && <small>{why}</small>}
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* 执行顺序：仅在确有 Agent 时出现，替代被移除的常驻 @模型 快捷栏 */}
        {ordered.length > 0 && (
          <div className="wc-order" aria-label="Agent 执行顺序">
            {ordered.map(({ a, i }, n) => (
              <span key={a.agent_id} className="oc" style={{ ['--seat' as string]: a.color }}>
                {n > 0 && <span className="oc-arrow">→</span>}
                <em>{i + 1}</em>@{a.name}
                <button className="icon-btn xs" style={{ width: 16, height: 16 }} aria-label={`移除 ${a.name}`} onClick={() => removeTarget(a.agent_id)}>
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        )}

        <textarea
          ref={ref}
          rows={2}
          value={text}
          disabled={disabled}
          aria-label="协作发言"
          placeholder={relay ? '补充接力要求，例如：按审查建议修复失败用例并补充单测' : '发言… @ 提及成员或 Agent，# 引用共享文件，拖入或粘贴附件'}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKey}
          onPaste={onPaste}
        />

        <div className="wc-tools">
          <div className="wc-tools-scroll">
            <div className="modes-seg" role="group" aria-label="协作模式">
              {(['pipe', 'cross', 'direct'] as Flow[]).map((f) => (
                <button key={f} className={flow === f ? 'on' : ''} onClick={() => {
                  setFlow(f)
                  if (f !== 'direct' && targets.length < MIN[f]) {
                    setExcludedTargets([])
                    setTargets(active.slice(0, 12).map((a) => a.agent_id))
                  }
                }}>{FLOW_NAME[f]}</button>
              ))}
            </div>
          </div>

          <div className="wc-send-bar">
            <button className={`icon-btn ${pop?.kind === 'emoji' ? 'active' : ''}`} style={{ width: 26, height: 26 }} onClick={openEmoji}
              aria-label="插入表情" aria-expanded={pop?.kind === 'emoji'} title="插入表情">
              <span aria-hidden style={{ fontSize: 15, lineHeight: 1 }}>🙂</span>
            </button>
            <button className="tchip ghost wc-clip-btn" onClick={() => pick.current?.click()} title="上传附件" aria-label="上传附件">
              <Icon name="clip" size={12} /><span className="wc-clip-lbl">附件</span>
            </button>
            <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = '' }} />
            {team && (
              <label className={`share-toggle ${shareUploads ? 'on' : ''}`} title={shareUploads ? '附件共享给房间成员' : '附件仅自己可见'}>
                <input type="checkbox" checked={shareUploads} aria-label="附件共享给房间成员"
                  onChange={(e) => setShareUploads(e.target.checked)} />
                <Icon name="share" size={12} />
              </label>
            )}
            <button className="btn btn-pri sm wc-send-btn" onClick={send} disabled={!canSend}>
              <Icon name="send" size={12} />发送
            </button>
          </div>
        </div>
      </div>

      {/* 仅保留功能性提示：附件能力阻断是必要说明，其余模式说明文案已移除 */}
      {blocked.length > 0 && (
        <div className="wc-warn">
          <span className="warn"><Icon name="warn" size={12} />{blocked.map((b) => `${b.a.name}：「${b.f.name}」${b.why}`).join('；')}</span>
        </div>
      )}
    </div>
  )
}
