import type { Entry, Numbers, Owed, OwedRow, Running, Safe, SessionRow, Sessions, Touched, Verdict } from '../types'
import { count, prsOf, row, unsureParts } from './ship.ts'

/** What Claude Code notes of a running session in ~/.claude/sessions/<pid>.json. Not a documented file: read it loosely. */
export type Live = { id: string; name: string; status: string; since: number }

/** One JSON object a line. A headless run (`claude -p`) is nobody's open session: it has no host and is not the terminal's. */
export function liveSessions(out: string): Live[] {
  return out.split('\n').flatMap(l => {
    let s: Record<string, unknown>
    try {
      s = JSON.parse(l) as Record<string, unknown>
    } catch {
      return []
    }
    if (typeof s?.sessionId !== 'string' || (typeof s.hostSessionId !== 'string' && s.entrypoint !== 'cli')) return []
    return [{ id: s.sessionId, name: typeof s.name === 'string' ? s.name : s.sessionId.slice(0, 8), status: String(s.status), since: Number(s.statusUpdatedAt) || 0 }]
  })
}

const MAX_OPEN = 200
const NOTHING: Running = { tasks: [], timers: 0, leftovers: [] }

/** What a session leaves for the others: its answer, and only the files git has to be asked about again. */
export function entryOf(at: number, name: string, root: string, v: Verdict | null, touched: Touched[], running: Running, unread: number, isPartial: boolean, ask: string | null, ticket: string | null = null): Entry {
  const open = new Set(v === null ? [] : [...v.uncommitted, ...v.stashed, ...v.dropped, ...v.unpushed, ...v.unmerged, ...v.lost, ...v.waiting, ...(v.inPr ?? []).map(p => p.rel)])
  const files = touched.filter(t => open.has(t.rel))
  const verdict = v === null ? null : { ...v, uncommitted: [], stashed: [], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], waiting: [], others: v.others.slice(0, 1), claimed: [], same: [], vouched: [], inPr: [] }
  // Files past the cap are unseen, and unseen is never safe.
  return { at, name, root, verdict, open: files.slice(0, MAX_OPEN), unread: unread + (files.length > MAX_OPEN ? 1 : 0), running, isPartial, isBusy: false, ask, ticket }
}

/** The stored answer with what git says of its open files now. */
export const renewed = (e: Entry, now: Verdict): Verdict | null =>
  e.verdict === null ? null : {
    ...e.verdict,
    uncommitted: now.uncommitted, stashed: now.stashed, dropped: now.dropped, unpushed: now.unpushed, unmerged: now.unmerged, lost: now.lost, waiting: now.waiting, inPr: now.inPr,
    shippedIn: now.waiting.length > 0 ? null : (now.shippedIn ?? e.verdict.shippedIn),
  }

const ago = (ms: number) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} days`)

export type Seen = { id: string; entry: Entry; verdict: Verdict | null }

/** Two that say the same under one name are one thing. */
export const keyOf = (o: { name: string; text: string }) => `${o.name}\n${o.text}`

/** What closed sessions left for the person, newest first. Said again by a session of the same name, it is one thing; said by an open one, its own row has it. */
export function owedOf(all: Array<{ id: string; owed: Owed }>, live: Live[], now: number): OwedRow[] {
  const running = new Set(live.map(l => l.id))
  const flat = all.flatMap(({ id, owed }) => owed.items.map(text => ({ id, name: owed.name, text, at: owed.at })))
  const open = new Set(flat.filter(o => running.has(o.id)).map(keyOf))
  const rows = new Map<string, OwedRow>()
  for (const o of flat.filter(f => !running.has(f.id) && !open.has(keyOf(f))).sort((a, b) => b.at - a.at)) {
    const had = rows.get(keyOf(o))
    if (had === undefined) rows.set(keyOf(o), { ids: [o.id], name: o.name, text: o.text, at: o.at, ago: ago(now - o.at) })
    else had.ids.push(o.id)
  }
  return [...rows.values()]
}

/** A number for each of them: the one it has, or the next one never used. */
export function numbersFor(had: Numbers, rows: OwedRow[]): Numbers {
  let last = had.last
  return { of: Object.fromEntries(rows.map(o => [keyOf(o), had.of[keyOf(o)] ?? ++last])), last }
}

/** The numbers of `/done #1 #3`, or null when it says anything else. A ticket is always `/done ticket 123`. */
export const numbersIn = (said: string): number[] | null =>
  /^#\d+(?:[\s,]+#\d+)*$/.test(said) ? [...new Set([...said.matchAll(/\d+/g)].map(m => Number(m[0])))] : null

const ENDED = 'Not running, work left'
const ORDER = ['Safe to close', 'Needs you', 'Work left', 'Not sure', 'Not known', 'Working now', ENDED]

/** Every session on this machine, the ones to close first. */
export function sessionsOf(live: Live[], seen: Seen[], self: string, now: number, owed: OwedRow[] = []): Sessions {
  const groups = new Map<string, SessionRow[]>()
  const known = new Map(seen.map(s => [s.id, s]))
  for (const l of live) {
    const isSelf = l.id === self
    const idle = isSelf ? '' : ago(now - l.since)
    const put = (title: string, state = '', ask: string | null = null) =>
      groups.set(title, [...(groups.get(title) ?? []), { name: l.name, isSelf, ask, state: [state, ...(on === null ? [] : [on])].filter(t => t !== '').join(' · '), ago: title === 'Working now' ? '' : idle }])
    const s = known.get(l.id)
    const on = s?.entry.ticket ?? null
    // The one asking is only busy with this question.
    if (l.status === 'busy' && !isSelf) {
      put('Working now')
      continue
    }
    const r = s === undefined ? null : row(s.verdict, s.entry.running, s.entry.unread, s.entry.isPartial)
    const state = r === null ? 'no answer yet: restart it to get one' : r.kind === 'none' ? 'could not check it' : r.text
    const ask = s?.entry.ask ?? null
    if (l.status === 'waiting' || ask !== null) put('Needs you', state, ask ?? 'a prompt is open')
    else if (s?.entry.isBusy && !isSelf) put('Not sure', 'worked since its last check')
    else if (r === null || r.kind === 'none') put('Not known', state)
    else if (r.kind === 'open') put('Work left', r.text)
    else if (r.kind === 'safe') put('Safe to close', r.text.slice('Safe to close · '.length))
    else put('Not sure', [unsureParts(r.text).why.join(', '), ...unsureParts(r.text).state].join(' · '))
  }
  const running = new Set(live.map(l => l.id))
  const owing = new Set(owed.flatMap(o => o.ids))
  let safe = 0
  for (const s of seen) {
    if (running.has(s.id)) continue
    // Its commands ended with it, so only its files count.
    const r = row(s.verdict, NOTHING, s.entry.unread, s.entry.isPartial)
    const left = s.entry.isBusy ? 'stopped in the middle of a turn' : r.kind === 'open' ? r.text : r.kind === 'safe' && s.verdict !== null && prsOf(s.verdict) !== '' ? `${prsOf(s.verdict)} still open` : null
    if (left !== null) groups.set(ENDED, [...(groups.get(ENDED) ?? []), { name: s.entry.name, isSelf: false, ask: null, state: left, ago: ago(now - s.entry.at) }])
    else if (r.kind === 'safe' && !owing.has(s.id)) safe += 1
  }
  return { open: live.length, groups: ORDER.flatMap(title => (groups.has(title) ? [{ title, rows: groups.get(title) ?? [] }] : [])), safe, owed }
}

export const headOf = (s: Sessions) => `${count(s.open, 'session')} open on this machine`
export const footOf = (s: Sessions) => (s.safe > 0 ? `${count(s.safe, 'session')} not running and safe to close.` : '')

const line = (title: string, r: SessionRow) => {
  const name = r.isSelf ? `${r.name} (this one)` : r.name
  const when = r.ago === '' ? '' : ` (${r.ago} ago)`
  if (r.ask !== null) return `${name}: ${r.ask}${when} · ${r.state}`
  return `${name}${r.state === '' ? '' : (title === 'Safe to close' ? ' · ' : ': ') + r.state}${when}`
}

const LEFT = 'Left for you by closed sessions'
const OWED_LISTED = 20

const leftLines = (all: OwedRow[]) => {
  const some = all.slice(0, OWED_LISTED)
  const first = some.find(o => o.n !== undefined)
  return [
    first === undefined ? `${LEFT}:` : `${LEFT} (/done #${first.n} clears that one):`,
    ...some.map(o => `- ${o.n === undefined ? '' : `#${o.n} `}${o.text} (${o.name}, ${o.ago} ago)`),
    ...(all.length > OWED_LISTED ? [`- and ${all.length - OWED_LISTED} older`] : []),
  ]
}

/** The numbers a printed list shows. Only that part is read: a session's own name can start with "#123". */
export function numbersShown(text: string): number[] {
  const lines = text.split('\n')
  const from = lines.findIndex(l => l.startsWith(LEFT))
  if (from < 0) return []
  const to = lines.indexOf('', from)
  return lines.slice(from + 1, to < 0 ? undefined : to).flatMap(l => /^- #(\d+) /.exec(l)?.[1] ?? []).map(Number)
}

export const listAll = (s: Sessions): string =>
  [headOf(s), ...(s.owed.length > 0 ? ['', ...leftLines(s.owed)] : []), ...s.groups.flatMap(g => ['', `${g.title}:`, ...g.rows.map(r => `- ${line(g.title, r)}`)]), ...(s.safe > 0 ? ['', footOf(s)] : [])].join('\n')

/** What /done log shows: every "Safe to close" kept, newest first, those that rest on a word and not on git marked. */
export function listSafe(all: Safe[]): string {
  if (all.length === 0) return 'No "Safe to close" recorded yet.'
  const by = { git: 'from git', claude: "on Claude's yes", person: 'on your word' }
  const some = [...all].sort((a, b) => b.at - a.at)
  const worded = some.filter(s => s.by !== 'git').length
  return [
    `${count(all.length, '"Safe to close"')} recorded, ${worded} of them on a word and not from git alone:`,
    ...some.slice(0, 30).flatMap(s => [
      `- ${new Date(s.at).toISOString().slice(0, 16).replace('T', ' ')}Z ${s.name}: ${s.text}, ${by[s.by]}`,
      ...s.settled.slice(0, 10).map(f => `  - ${f}`),
      ...(s.settled.length > 10 ? [`  - and ${s.settled.length - 10} more`] : []),
    ]),
    ...(some.length > 30 ? [`and ${some.length - 30} older`] : []),
  ].join('\n')
}
