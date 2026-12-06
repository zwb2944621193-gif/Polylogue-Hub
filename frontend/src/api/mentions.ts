type Member = { user_id: string; name: string; username?: string | null; disabled?: boolean }
type Agent = { agent_id: string; name: string }
type Candidate = { token: string; id: string; kind: 'member' | 'agent' }
type Mention = Candidate & { start: number; end: number }

// Keep the trailing boundary and the longest-name rule aligned with _parse_mentions.
const BOUNDARY = /[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000.,!?;:()[\]{}<>"'`~，。！？；：（）【】《》“”‘’、…—/\\|+=*-]/u

export function findMentions(text: string, members: Member[], agents: Agent[] = [], authorId?: string): Mention[] {
  if (!text.includes('@')) return []
  const candidates: Candidate[] = []
  const eligible = members.filter((m) => m.user_id !== authorId && !m.disabled)
  for (const member of eligible) candidates.push({ token: member.name.trim(), id: member.user_id, kind: 'member' })
  for (const member of eligible) candidates.push({ token: member.username?.trim() ?? '', id: member.user_id, kind: 'member' })
  candidates.sort((a, b) => Array.from(b.token).length - Array.from(a.token).length)
  candidates.push(...agents.map((a): Candidate => ({ token: a.name.trim(), id: a.agent_id, kind: 'agent' }))
    .sort((a, b) => Array.from(b.token).length - Array.from(a.token).length))

  let remaining = text
  const hits: Mention[] = []
  const seen = new Set<string>()
  for (const candidate of candidates) {
    const { token } = candidate
    if (!token || seen.has(token)) continue
    seen.add(token)
    const needle = '@' + token
    for (let start = remaining.indexOf(needle); start >= 0; start = remaining.indexOf(needle, start + 1)) {
      const end = start + needle.length
      if (end < text.length && !BOUNDARY.test(text[end])) continue
      hits.push({ ...candidate, start, end })
      remaining = remaining.slice(0, start) + '\0'.repeat(needle.length) + remaining.slice(end)
    }
  }
  return hits.sort((a, b) => a.start - b.start)
}
