import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Claims, Entry, Numbers, Owed, OwedRow, Review, Running, Safe, Sessions, Shell, Ticket, Touched, Verdict } from '../types'
import { entryOf, keyOf, listAll, listSafe, liveSessions, numbersFor, numbersIn, numbersShown, owedOf, renewed, sessionsOf } from './all'
import type { Live, Seen } from './all'
import { answerFor, askForYou, asksToClose, checkAsk, leftForYou, leftList, noteFor, saysClosed, toName } from './logic'
import type { Item } from './logic'
import { bandView, blindRow, blindTitle, nextStep, panelView } from './panel'
import type { Kit } from './panel'
import { add, check, claim, commitDirs, contents, detail, dirtyIn, locate, madeSince, mine, row, settle, spaced, TEMPORARY, whyKeep } from './ship'
import type { Git, Owned, PrOf } from './ship'
import { isReviewable, readReview, REVIEW_MODEL, REVIEW_SCHEMA, REVIEW_SYSTEM, reviewPrompt } from './review'
import { askedFor, claimsIn, currentOf, defineAsk, isSame, linked, newTicketAsk, noteKey, readTicket, refIn, repoOf, sessionTitle, tick, TICKET_JQ, ticketDetail, ticketNote, ticketStep, ticketWord, titled, titleIn, unlinked, unreadTicket, weakNote } from './ticket'
import type { Ref } from './ticket'
import { commandsIn, homeless, WANTED } from './trace'

const touched = atom({ plugin: 'donedone', key: 'touched' } as const, [])
const baseline = atom({ plugin: 'donedone', key: 'baseline' } as const, null)
const verdict = atom({ plugin: 'donedone', key: 'verdict' } as const, null)
const running = atom({ plugin: 'donedone', key: 'running' } as const, { tasks: [], timers: 0, leftovers: [] })
const shells = atom({ plugin: 'donedone', key: 'shells' } as const, [])
const timers = atom({ plugin: 'donedone', key: 'timers' } as const, 0)
/** Whether a timer that dies with the session was made here. */
const isTimed = atom({ plugin: 'donedone', key: 'isTimed' } as const, false)
const unread = atom({ plugin: 'donedone', key: 'unread' } as const, 0)
const traces = atom({ plugin: 'donedone', key: 'traces' } as const, [])

const ask = atom({ plugin: 'donedone', key: 'ask' } as const, null)

const left = atom({ plugin: 'donedone', key: 'left' } as const, null)
/** How many things closed sessions left for the person lately. */
const owed = atom({ plugin: 'donedone', key: 'owed' } as const, 0)
/** Whether anything was asked here yet. The desktop app starts a session behind its new-session screen, before there is one to close. */
const isBegun = atom({ plugin: 'donedone', key: 'isBegun' } as const, false)
const isBlind = atom({ plugin: 'donedone', key: 'isBlind' } as const, false)
const sessions = atom({ plugin: 'donedone', key: 'sessions' } as const, null)
const cleaned = atom({ plugin: 'donedone', key: 'cleaned' } as const, null)
const tickets = atom({ plugin: 'donedone', key: 'tickets' } as const, null)
const review = atom({ plugin: 'donedone', key: 'review' } as const, null)
const repo = atom({ plugin: 'donedone', key: 'repo' } as const, null)

const PANEL = 'donedone'
const SESSION = 'session:'
const CLAIMS = 'claims:'
const SAFE = 'safe:'
const OWED = 'left:'
const NUMBERS = 'numbers'
/** The row counts what is this fresh, so the number stays one to act on: at about five a day, a week of them read 40. The panel keeps more. */
const OWED_ROW_DAYS = 2
const OWED_DAYS = 30
const MAX_SAFE = 50
const DAY_MS = 86_400_000
const FETCH_EVERY_MS = 5 * 60_000
const ANSWER_WITHIN_MS = 8_000
/** Not another session, a schedule or a plugin. The desktop app's messages come as the SDK's. */
const PERSON = new Set(['composer', 'bridge', 'sdk', 'unclassified'])

const gitOf = ($: EngineInterface): Git => async (dir, args) => {
  try {
    const ran = await $.process.run(['git', '-C', dir, ...args], {
      env: { GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=5' },
      timeoutMs: 15_000,
    })
    return { code: ran.exitCode ?? -1, out: ran.stdout }
  } catch {
    return { code: -1, out: '' }
  }
}

const prs = new Map<string, { at: number; pr: number | null }>()
/** Asked of GitHub, as git cannot see a pull request. Without an answer the work counts as not merged. */
const prOf = ($: EngineInterface): PrOf => async (remote, sha) => {
  const at = repoOf(remote)
  if (at === null) return null
  const now = await $.clock.now()
  const had = prs.get(sha)
  if (had !== undefined && now - had.at < FETCH_EVERY_MS) return had.pr
  const got = await run($, ['gh', 'api', `repos/${at}/commits/${sha}/pulls`, '--jq', '[.[] | select(.state == "open") | .number][0] // empty'], 5_000)
  const pr = got.code === 0 && /^\d+$/.test(got.out.trim()) ? Number(got.out) : null
  prs.set(sha, { at: now, pr })
  return pr
}

/** Edits are noted beside the tool call, never holding it; a check waits for them. */
let noting: Promise<unknown> = Promise.resolve()
const fetched = new Map<string, number>()
/** Counts what may have changed the answer, so a check that began before it cannot put "safe to close" back. */
let changes = 0

function note(job: () => Promise<unknown>) {
  noting = noting.then(job).catch(() => undefined)
}

async function remember($: EngineInterface, more: Touched[]) {
  await update($, touched, list => add(list, more), { lasts: 'transcript' })
}

async function forget($: EngineInterface) {
  changes += 1
  if (await read($, isBlind)) await update($, isBlind, () => false as const)
  if ((await read($, verdict)) === null) return
  await update($, verdict, () => null)
  // Should this session die now, the others must not read its last answer as its state.
  const key = SESSION + (await $.session.id())
  const entry = (await $.store.get(key).catch(() => undefined)) as Entry | undefined
  if (entry !== undefined) await $.store.set(key, { ...entry, isBusy: true }).catch(() => undefined)
}

async function run($: EngineInterface, argv: string[], timeoutMs = 15_000) {
  return $.process.run(argv, { timeoutMs }).then(r => ({ code: r.exitCode, out: r.stdout })).catch(() => ({ code: -1, out: '' }))
}

/** pkrr-game's own script, which finds a session's things by its process id: this child's parent. Null elsewhere. */
async function simSession($: EngineInterface, verb: 'list' | 'stop') {
  const root = await $.session.root()
  const { remote = '' } = (await locate(gitOf($), root)) ?? {}
  if (!/[:/]bitlabs-com\/pkrr-game(\.git)?$/.test(remote)) return null
  return run($, ['bash', '-c', 'CLAUDE_PID=$PPID exec bash "$1/.claude/skills/sim-session/sim-session.sh" "$2"', 'donedone', root, verb], verb === 'stop' ? 90_000 : 15_000)
}

class ListFailed extends Error {}

async function owned($: EngineInterface): Promise<Owned[]> {
  let list = await simSession($, 'list')
  // The script can trip over other sessions running it at the same moment, so each waits a different time.
  for (let i = 0; i < 3 && list !== null && list.code !== null && list.code > 0 && list.code !== 127; i += 1) {
    await $.clock.sleep(200 + Math.floor(Math.random() * 1_300))
    list = await simSession($, 'list')
  }
  // 127: a checkout from before the script. Any other failure is not a "nothing".
  if (list === null || list.code === 127) return []
  if (list.code !== 0) throw new ListFailed('sim-session.sh list failed')
  return mine(list.out)
}

const named = (o: Owned) => `${o.kind} ${o.what}`
const within = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`)

/** Stops this session's Metros and simulators, and removes its worktrees where that loses nothing. Never a branch, never by force. */
async function clean($: EngineInterface): Promise<string> {
  await noting
  const git = gitOf($)
  const before = await owned($)
  if (before.length === 0) return 'Nothing of this session to clean up.'
  if (before.some(o => o.kind !== 'worktree')) {
    await simSession($, 'stop')
    // A Metro takes a moment to go once told.
    for (let i = 0; i < 5 && (await owned($)).some(o => o.kind !== 'worktree'); i += 1) await $.clock.sleep(1_000)
  }
  const root = await $.session.root()
  const at = await $.session.cwd()
  const why = new Map<string, string>()
  const trees = before.filter(o => o.kind === 'worktree')
  if (trees.length > 0) await git(root, ['fetch', '--quiet', 'origin'])
  for (const t of trees) {
    const used = (await run($, ['lsof', '-a', '-d', 'cwd', '-Fpn'])).out.split('\n').filter(l => l.startsWith('n')).map(l => l.slice(1))
    const reason = within(root, t.what) || within(at, t.what) ? 'this session is working in it'
      : used.length === 0 ? 'could not see whether something runs in it'
      : used.some(p => within(p, t.what)) ? 'something is still running in it'
      : await whyKeep(git, t.what).catch(() => 'git did not answer')
    if (reason !== null) why.set(named(t), reason)
    else if ((await git(root, ['worktree', 'remove', '--', t.what])).code !== 0) why.set(named(t), 'git refused to remove it')
  }
  const left = new Set((await owned($)).map(named))
  const gone = before.map(named).filter(n => !left.has(n))
  const kept = before.map(named).filter(n => left.has(n)).map(n => `${n}: ${why.get(n) ?? 'did not stop'}`)
  const part = (title: string, list: string[]) => (list.length === 0 ? [] : [title, ...list.map(l => `- ${l}`)])
  return spaced([...part('Cleaned up:', gone), ...part('Kept:', kept)].join('\n'))
}

/** How many timers die with this session. Asked of Claude Code: in the desktop app the Stop event, which would list them, does not reach a person's plugin.
 * A durable one is on disk and outlives the session, so it holds nothing open. */
async function timersLeft($: EngineInterface): Promise<number> {
  const told = await read($, timers)
  const listed = await listTimers($).catch(() => undefined)
  // The Stop event also counts a /loop's next wake-up.
  if (listed !== undefined) return Math.max(told, listed)
  // Not read counts as none only while no timer was seen to be made here.
  if (told === 0 && (await read($, isTimed))) throw new ListFailed('could not list timers')
  return told
}

/** Undefined when it cannot be read, or when reading would open a permission dialog. */
async function listTimers($: EngineInterface): Promise<number | undefined> {
  if ((await $.tool.check({ tool: 'CronList', input: {} })).decision !== 'allow') return undefined
  const ran = await $.tool.call({ tool: 'CronList' })
  const jobs = ran.deny !== undefined || ran.isError ? undefined : (ran.result as { jobs?: { durable?: boolean }[] } | undefined)?.jobs
  return jobs?.filter(j => j.durable !== true).length
}

/** Asked of the machine: the desktop app keeps the Stop event, which would list the tasks, from a person's plugin. */
async function stillRunning($: EngineInterface): Promise<Running> {
  const alive: Shell[] = []
  // lsof answers 1 when nothing holds the file; any other failure is not a "no".
  for (const s of await read($, shells)) if ((await run($, ['lsof', '-t', '--', s.path])).code !== 1) alive.push(s)
  await update($, shells, list => list.filter(s => alive.some(a => a.id === s.id)))
  const agents = (await $.agent.list()).filter(a => a.status === 'running' || a.status === 'pending' || a.status === 'waiting')
  return { tasks: [...alive.map(s => s.what), ...agents.map(a => a.description)], timers: await timersLeft($), leftovers: (await owned($)).map(named) }
}

/** The sessions running here, as Claude Code notes them; a file whose process is gone is left out. */
async function living($: EngineInterface) {
  const script = 'for f in "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/sessions/*.json; do p=${f##*/}; kill -0 "${p%.json}" 2>/dev/null && cat "$f" && echo; done; true'
  const got = await run($, ['bash', '-c', script])
  if (got.code !== 0) throw new Error('could not list sessions')
  return liveSessions(got.out)
}

/** Leaves this session's answer where /done all in another session finds it. Headless runs leave none. */
async function publish($: EngineInterface, v: Verdict | null, before: number) {
  const id = await $.session.id()
  const me = (await living($)).find(l => l.id === id)
  if (me === undefined) return
  const entry = entryOf(await $.clock.now(), me.name, await $.session.root(), v, await read($, touched), await read($, running), await read($, unread), (await read($, baseline))?.isPartial ?? true, await read($, ask), await wordNow($))
  if (changes !== before) return
  await $.store.set(SESSION + id, entry)
  await keepSafe($, id, me.name, v)
}

/** What a yes or a press settled for the rest of the session. A file left as is stands in the verdict, for as long as it does. */
let settled: { by: 'claude' | 'person'; what: string[] } | null = null
/** The last one kept, so a row that stays safe is one entry. */
let lastSafe = ''

/** Keeps each "Safe to close" with the files behind it: whether the row was ever wrong is read from here. */
async function keepSafe($: EngineInterface, id: string, name: string, v: Verdict | null) {
  const r = row(v, await read($, running), await read($, unread), (await read($, baseline))?.isPartial ?? true)
  if (v === null || r.kind !== 'safe') return
  const all = await read($, touched)
  const what = [...v.vouched, ...(settled?.what ?? [])]
  const by = what.length === 0 ? 'git' : (settled?.by ?? 'claude')
  const same = JSON.stringify([r.text, by, what, all.map(t => [t.root, t.rel, t.at])])
  if (same === lastSafe) return
  // Before the first wait: two checks can end together.
  lastSafe = same
  const one: Safe = { at: await $.clock.now(), name, root: await $.session.root(), text: r.text, total: all.length, files: all.slice(-40).map(t => `${t.root}/${t.rel}`), by, settled: what.slice(0, 40) }
  const had = (await $.store.get(SAFE + id)) as Safe[] | undefined
  await $.store.set(SAFE + id, [...(had ?? []), one].slice(-MAX_SAFE))
}

/** Keeps what the closing message left for the person, for when this session is closed and its row gone.
 * A message that says nothing of it changes nothing: "pushed" does not mean the phone check is done. */
async function keepOwed($: EngineInterface, answer: string) {
  const items = leftList(answer)
  if (items === null) return
  const key = OWED + (await $.session.id())
  if (items.length === 0) return void (await $.store.delete(key))
  const me = (await living($)).find(l => OWED + l.id === key)
  if (me === undefined) return
  const one: Owed = { at: await $.clock.now(), name: me.name, items }
  await $.store.set(key, one)
}

/** What the sessions that are closed now left for the person. */
async function owedNow($: EngineInterface, live: Live[]) {
  const now = await $.clock.now()
  const all: Array<{ id: string; owed: Owed }> = []
  for (const key of (await $.store.keys()).filter(k => k.startsWith(OWED))) {
    const one = (await $.store.get(key)) as Owed | undefined
    if (one !== undefined) all.push({ id: key.slice(OWED.length), owed: one })
  }
  return owedOf(all.filter(o => now - o.owed.at < OWED_DAYS * DAY_MS), live, now)
}

/** The same with the number each is cleared by. Sessions share the numbers, so one is only written over what was read. */
async function numbered($: EngineInterface, rows: OwedRow[]): Promise<OwedRow[]> {
  for (let i = 0; i < 5; i += 1) {
    const { value, version } = await $.store.get(NUMBERS, { isVersioned: true })
    if (typeof version !== 'number') break
    const had = (value as Numbers | undefined) ?? { last: 0, of: {} }
    const now = numbersFor(had, rows)
    if (now.last === had.last || (await $.store.set(NUMBERS, now, { ifVersion: version })).isSet) return rows.map(o => ({ ...o, n: now.of[keyOf(o)] }))
  }
  return rows
}

async function countOwed($: EngineInterface) {
  const list = await owedNow($, await living($))
  const now = await $.clock.now()
  await update($, owed, () => list.filter(o => now - o.at < OWED_ROW_DAYS * DAY_MS).length)
}

/** The Done button beside one of them, and `/done #1`. */
async function pressDone($: EngineInterface, rows: Array<Pick<OwedRow, 'ids' | 'text'>>) {
  for (const { ids, text } of rows) for (const id of ids) {
    const one = (await $.store.get(OWED + id)) as Owed | undefined
    if (one === undefined) continue
    const items = one.items.filter(i => i !== text)
    if (items.length > 0) await $.store.set(OWED + id, { ...one, items })
    else await $.store.delete(OWED + id)
  }
  const isGone = (o: OwedRow) => rows.some(r => r.text === o.text && r.ids.some(id => o.ids.includes(id)))
  await update($, sessions, s => (s === null || s === 'failed' ? s : { ...s, owed: s.owed.filter(o => !isGone(o)) }))
  await countOwed($).catch(() => undefined)
  // Asks git about every session, which can take a while: what was cleared does not wait for it.
  void look($).catch(() => undefined)
}

/** Clears by number what is on the list now, and says what that was. A number is one thing's for good, so an old list cannot clear another. */
async function clearOwed($: EngineInterface, asked: number[]): Promise<string> {
  const of = ((await $.store.get(NUMBERS)) as Numbers | undefined)?.of ?? {}
  const rows = await owedNow($, await living($))
  const found = asked.map(n => ({ n, row: rows.find(o => of[keyOf(o)] === n) }))
  const those = found.flatMap(f => f.row ?? [])
  if (those.length > 0) await pressDone($, those)
  return [
    ...found.flatMap(({ n, row: o }) => (o === undefined ? [] : [`Cleared #${n}: ${o.text} (${o.name})`])),
    ...found.flatMap(({ n, row: o }) => (o === undefined ? [`Nothing cleared for #${n}: closed sessions left nothing with that number, or it is gone already. /done all shows the numbers, /done ticket ${n} links a ticket.`] : [])),
  ].join('\n')
}

/** Notes what an edit here left in the file, at once: another session may look before this turn ends. */
async function stake($: EngineInterface, root: string, rel: string) {
  const key = CLAIMS + (await $.session.id())
  const now = await contents(gitOf($), root, [rel])
  await $.store.set(key, claim((await $.store.get(key)) as Claims | undefined, await $.clock.now(), root, now))
}

/** The verdict without the files other sessions in this folder account for. */
async function unclaimed($: EngineInterface, v: Verdict): Promise<Verdict> {
  if (v.others.length === 0) return v
  const git = gitOf($)
  const home = await locate(git, await $.session.root())
  if (home === undefined) return v
  const me = await $.session.id()
  const all: Array<{ by: string; claims: Claims }> = []
  for (const key of (await $.store.keys()).filter(k => k.startsWith(CLAIMS) && k !== CLAIMS + me)) {
    const claims = (await $.store.get(key)) as Claims | undefined
    const entry = (await $.store.get(SESSION + key.slice(CLAIMS.length))) as Entry | undefined
    if (claims !== undefined) all.push({ by: entry?.name ?? 'another session', claims })
  }
  return settle(v, home.root, await contents(git, home.root, v.others), all)
}

async function gather($: EngineInterface): Promise<Sessions> {
  await refresh($, true)
  const live = await living($)
  const running = new Set(live.map(l => l.id))
  const git = gitOf($)
  const now = await $.clock.now()
  const root = await $.session.root()
  const asked = new Set<string>()
  const fetch = async (dir: string) => {
    if (asked.has(dir)) return
    asked.add(dir)
    await git(dir, ['fetch', '--quiet', '--tags', 'origin'])
  }
  const seen: Seen[] = []
  for (const key of (await $.store.keys()).filter(k => k.startsWith(SESSION))) {
    const entry = (await $.store.get(key)) as Entry | undefined
    if (entry === undefined) continue
    const id = key.slice(SESSION.length)
    // A session's own worktree may be gone: this session's checkout of the same repository can answer for it.
    const home = (await locate(git, entry.root)) === undefined ? root : entry.root
    const verdict = await check(git, entry.open, home, null, fetch, undefined, prOf($)).then(v => renewed(entry, v)).catch(() => null)
    const isOpen = entry.open.length > 0
    if (!running.has(id) && now - entry.at > (isOpen ? 60 : 14) * DAY_MS) await $.store.delete(key)
    else seen.push({ id, entry, verdict })
  }
  for (const key of (await $.store.keys()).filter(k => k.startsWith(CLAIMS))) {
    const claims = (await $.store.get(key)) as Claims | undefined
    if (!running.has(key.slice(CLAIMS.length)) && claims !== undefined && now - claims.at > 14 * DAY_MS) await $.store.delete(key)
  }
  for (const key of (await $.store.keys()).filter(k => k.startsWith(SAFE))) {
    const last = ((await $.store.get(key)) as Safe[] | undefined)?.at(-1)
    if (!running.has(key.slice(SAFE.length)) && last !== undefined && now - last.at > 60 * DAY_MS) await $.store.delete(key)
  }
  for (const key of (await $.store.keys()).filter(k => k.startsWith(OWED))) {
    const one = (await $.store.get(key)) as Owed | undefined
    if (one !== undefined && !running.has(key.slice(OWED.length)) && now - one.at > OWED_DAYS * DAY_MS) await $.store.delete(key)
  }
  const left = await owedNow($, live)
  return sessionsOf(live, seen, await $.session.id(), now, await numbered($, left).catch(() => left))
}

async function refresh($: EngineInterface, isForced = false) {
  const before = changes
  await noting
  const git = gitOf($)
  const fetch = async (root: string) => {
    const now = await $.clock.now()
    if (!isForced && now - (fetched.get(root) ?? -Infinity) < FETCH_EVERY_MS) return
    fetched.set(root, now)
    await git(root, ['fetch', '--quiet', '--tags', 'origin'])
  }
  const undone = new Set<Touched>()
  try {
    const now = await stillRunning($)
    await update($, running, () => now)
    const found = await check(git, await read($, touched), await $.session.root(), await read($, baseline), fetch, t => { undone.add(t) }, prOf($))
    // A store that does not answer leaves them unexplained, never explained.
    const v = await unclaimed($, found).catch(() => found)
    if (changes === before) {
      const isSeen = (t: Touched) => [...undone].some(u => u.root === t.root && u.rel === t.rel && u.at === t.at)
      if ([...undone].some(u => !u.isUndone)) await update($, touched, list => list.map(t => (isSeen(t) ? { ...t, isUndone: true } : t)), { lasts: 'transcript' })
      await update($, isBlind, () => false as const)
      await update($, verdict, () => v)
      await publish($, v, before).catch(() => undefined)
    }
    return v
  } catch (error) {
    // Never leave an old "safe to close" standing.
    await update($, isBlind, () => (error instanceof ListFailed ? 'running' : 'git'))
    await update($, verdict, () => null)
    await publish($, null, before).catch(() => undefined)
    return null
  }
}

async function answer($: EngineInterface, isListed = false): Promise<string | null> {
  const v = await refresh($, true)
  if (v === null) return null
  const now = await read($, running)
  const missed = await read($, unread)
  const start = await read($, baseline)
  const isPartial = start?.isPartial ?? true
  // After a clean the leftovers are already listed, each with why.
  return detail(row(v, now, missed, isPartial), v, isListed ? { ...now, leftovers: [] } : now, missed, isPartial, start?.isChecked, await read($, traces))
}

const wordNow = async ($: EngineInterface) => {
  const t = currentOf(await read($, tickets))
  return t === null ? null : ticketWord(t)
}

const TICKET_WITHIN_MS = 5_000
/** Null when GitHub did not answer, 'none' for a pull request or no such ticket. */
async function fetchTicket($: EngineInterface, ref: { repo: string; number: number }) {
  const got = await run($, ['gh', 'api', `repos/${ref.repo}/issues/${ref.number}`, '--jq', TICKET_JQ], TICKET_WITHIN_MS)
  return readTicket(got.code, got.out, ref, await $.clock.now())
}

async function homeRepo($: EngineInterface, dir?: string) {
  return repoOf((await locate(gitOf($), dir ?? (await $.session.root())))?.remote ?? '')
}

/** Something here may have changed the ticket, so the next look asks GitHub again. */
let isTicketOld = false
/** The session title looked at last, so one that names no ticket is asked about once. */
let titleSeen: string | null = null

/** Links a ticket as the one worked on now. One only guessed at must be there and open; one that was claimed or asked for by command is linked even unread. */
async function link($: EngineInterface, ref: { repo: string; number: number }, isSure: boolean): Promise<Ticket | null> {
  const got = await fetchTicket($, ref)
  if (got === 'none' || (!isSure && (got === null || got.state !== 'open'))) return null
  const had = (await read($, tickets))?.find(t => isSame(t, ref))
  const t = got ?? had ?? unreadTicket(ref)
  await update($, tickets, all => linked(all, t), { lasts: 'transcript' })
  void afterTicket($).catch(() => undefined)
  return t
}

async function afterTicket($: EngineInterface) {
  await nameSession($).catch(() => undefined)
  const key = SESSION + (await $.session.id())
  const entry = (await $.store.get(key)) as Entry | undefined
  const word = await wordNow($)
  if (entry !== undefined && (entry.ticket ?? null) !== word) await $.store.set(key, { ...entry, ticket: word })
}

/** The ticket the title was last settled for. */
let namedFor = ''
let naming: Promise<unknown> = Promise.resolve()
/** Calls the session after its ticket, unless the person named it. Only the desktop app has these tools. */
function nameSession($: EngineInterface) {
  naming = naming.then(async () => {
    const t = currentOf(await read($, tickets))
    if (t === null || t.title === '') return
    const want = sessionTitle(t)
    if (namedFor === want) return
    const got = await $.mcp.call('ccd_session_mgmt', 'get_session', { session_id: 'self' })
    const text = got.content.flatMap(b => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).at(-1) ?? ''
    const now = got.isError ? null : titleIn(text)
    if (now === null) return
    // Settled only once seen: the app may still put its own title over one set in the first turn.
    if (now.title === want || !now.isOurs) { namedFor = want; return }
    await $.mcp.call('ccd_session_mgmt', 'set_session_title', { session_id: 'self', title: want })
  }).catch(() => undefined)
  return naming
}

/** Reads the linked tickets again, at most every five minutes; with none linked yet, looks for one in the session's title. */
async function refreshTickets($: EngineInterface, isForced = false) {
  const here = await homeRepo($)
  if (here !== (await read($, repo))) await update($, repo, () => here)
  const all = await read($, tickets)
  if (all === null) {
    if (here === null) return
    const id = await $.session.id()
    const title = (await living($)).find(l => l.id === id)?.name ?? ''
    const ref = titled(title)
    if (title === titleSeen || ref === null) return
    if ((await link($, { repo: ref.repo ?? here, number: ref.number }, false)) !== null) titleSeen = title
    return
  }
  const now = await $.clock.now()
  const isDue = isForced || isTicketOld
  isTicketOld = false
  for (const t of all) {
    if (!isDue && now - t.at < FETCH_EVERY_MS) continue
    const got = await fetchTicket($, t)
    // Unread, the last answer stands: it is a ticket's text, not a promise that nothing is lost.
    if (got !== null && got !== 'none') await update($, tickets, list => list?.map(o => (isSame(o, got) ? got : o)) ?? null, { lasts: 'transcript' })
  }
  // Read ahead, so that the next message seldom waits for it.
  const t = currentOf(await read($, tickets))
  if (t !== null) void reviewOf($, t).catch(() => undefined)
  await afterTicket($)
}

/** Whether the person has the grilling skill, which asks better than our own few lines. */
const hasGrilling = async ($: EngineInterface) => (await $.command.list().catch(() => [])).some(c => c.name === 'grilling')

/** What the ticket note told last. */
let noteTold = ''
/** The ticket for Claude to read, once for each ticket and each change to its list. */
async function newsOf($: EngineInterface): Promise<string | null> {
  const all = await read($, tickets)
  const t = currentOf(all)
  if (t === null || t.state !== 'open') return null
  const key = noteKey(t)
  const isTold = noteTold === key
  if (isTold && judged.has(key)) return null
  // Told already, the list needs no wait: a judgment that came late goes with the next message.
  const got = isTold ? await reviewNow($, t) : await Promise.race([reviewOf($, t), $.clock.sleep(REVIEW_WITHIN_MS).then(() => null)])
  // A list reworked and judged weak again is said once more, and then it is the person's to leave.
  const name = `${t.repo}#${t.number}`
  const isSaid = got !== null && !got.isGood && (weakSaid.get(name) ?? 0) < 2
  if (got !== null) judged.add(key)
  if (isSaid) weakSaid.set(name, (weakSaid.get(name) ?? 0) + 1)
  if (isTold) return isSaid ? (weakNote(t, got)?.join('\n') ?? null) : null
  noteTold = key
  return ticketNote(all, await hasGrilling($), t.items.length === 0 || isSaid ? got : null)
}

const REVIEW_WITHIN_MS = 6_000
/** The lists whose judgment is dealt with, and how often each ticket was called weak. */
const judged = new Set<string>()
const weakSaid = new Map<string, number>()
const reviewNow = async ($: EngineInterface, t: Ticket) => {
  const got = await read($, review)
  return got?.key === noteKey(t) ? got : null
}
let reviewing: { key: string; job: Promise<Review | null> } | null = null
/** Has the cheapest model judge the done list, once for each list. No answer is no judgment: a dearer model is never asked instead. */
async function reviewOf($: EngineInterface, t: Ticket): Promise<Review | null> {
  const key = noteKey(t)
  const had = await reviewNow($, t)
  if (had !== null || !isReviewable(t)) return had
  if (reviewing?.key === key) return reviewing.job
  const job = (async () => {
    const got = await run($, ['gh', 'api', `repos/${t.repo}/issues/${t.number}`, '--jq', '.body // "" | @json'], TICKET_WITHIN_MS)
    if (got.code !== 0) return null
    const said = await $.model.complete({ model: REVIEW_MODEL, system: REVIEW_SYSTEM, prompt: reviewPrompt(t, String(JSON.parse(got.out))), schema: REVIEW_SCHEMA, effort: 'low', maxTokens: 1_200, timeoutMs: 30_000 })
    const made = said.isAnswered ? readReview(t, said.text) : null
    if (made !== null) await update($, review, () => made, { lasts: 'transcript' })
    return made
  })().catch(() => null)
  reviewing = { key, job }
  return job
}

let ticking: Promise<unknown> = Promise.resolve()
/** Ticks one item on GitHub. One at a time, as each writes the whole body back. */
function tickItem($: EngineInterface, said: Record<string, unknown>): Promise<{ text: string } | { no: string }> {
  const job = ticking.then(async (): Promise<{ text: string } | { no: string }> => {
    const all = await read($, tickets)
    const t = said.ticket === undefined ? currentOf(all) : (all?.findLast(o => o.number === Number(said.ticket)) ?? null)
    if (t === null) return { no: said.ticket === undefined ? 'No ticket is linked to this session.' : `Ticket ${String(said.ticket)} is not linked to this session.` }
    const proof = typeof said.proof === 'string' ? said.proof.replace(/\s+/g, ' ').replace(/^proof:\s*/i, '').trim().slice(0, 500) : ''
    if (proof === '') return { no: 'Say in `proof` what shows that it is done.' }
    const at = `repos/${t.repo}/issues/${t.number}`
    const got = await run($, ['gh', 'api', at, '--jq', '.body // "" | @json'], TICKET_WITHIN_MS)
    let body: unknown
    try { body = got.code === 0 ? JSON.parse(got.out) : undefined } catch { body = undefined }
    if (typeof body !== 'string') return { no: 'GitHub did not answer, so nothing was ticked.' }
    const next = tick(body, Number(said.item), t.items[Number(said.item) - 1]?.text, proof)
    if ('no' in next) {
      const fresh = await fetchTicket($, t)
      if (fresh !== null && fresh !== 'none') await update($, tickets, list => list?.map(o => (isSame(o, fresh) ? fresh : o)) ?? null, { lasts: 'transcript' })
      return { no: `${next.no} Nothing was ticked. The list now:\n${ticketDetail([fresh === null || fresh === 'none' ? t : fresh])}` }
    }
    const wrote = await run($, ['gh', 'api', '-X', 'PATCH', at, '-f', `body=${next.body}`, '--jq', '.number'], 15_000)
    if (wrote.code !== 0) return { no: 'GitHub refused the change, so nothing was ticked.' }
    const fresh = await fetchTicket($, t)
    const now: Ticket = fresh === null || fresh === 'none' ? { ...t, items: t.items.map((i, n) => (n === Number(said.item) - 1 ? { ...i, isDone: true } : i)) } : fresh
    await update($, tickets, list => list?.map(o => (isSame(o, now) ? now : o)) ?? null, { lasts: 'transcript' })
    void afterTicket($).catch(() => undefined)
    return { text: `Ticked. ${ticketDetail([now])}` }
  })
  ticking = job.catch(() => undefined)
  return job
}

/** Hands Claude something the person pressed for. */
async function askClaude($: EngineInterface, text: string, label: string) {
  if (isAsking) return
  isAsking = true
  try {
    await $.prompt.submit({ text, consent: `Pressed "${label}" on the donedone row` })
    // What it does to the ticket should show when the turn ends.
    isTicketOld = true
  } catch {
    $.ui.toast('donedone: could not hand that to Claude. Ask for it in a message.')
  } finally {
    isAsking = false
  }
}

async function pressTicket($: EngineInterface) {
  const t = currentOf(await read($, tickets))
  const step = ticketStep(t, await hasGrilling($), t === null ? null : await reviewNow($, t))
  if (step !== null) await askClaude($, step.ask, step.label)
}

async function pressSharpen($: EngineInterface) {
  const t = currentOf(await read($, tickets))
  if (t?.state === 'open') await askClaude($, defineAsk(t, await hasGrilling($), await reviewOf($, t)), 'Sharpen')
}

async function pressCreate($: EngineInterface) {
  const at = await read($, repo)
  if (at !== null) await askClaude($, newTicketAsk(at, await hasGrilling($)), 'Write a ticket')
}

/** `/done ticket` and what follows it. `context` is for Claude alone. */
async function ticketCommand($: EngineInterface, said: string): Promise<{ text: string; context?: string[] }> {
  if (said === 'none') {
    await update($, tickets, () => [], { lasts: 'transcript' })
    void afterTicket($).catch(() => undefined)
    return { text: 'No ticket is followed in this session now. Nothing changed on GitHub.' }
  }
  if (said === 'new') {
    const at = await homeRepo($)
    if (at === null) return { text: 'This folder is not a GitHub repository, so there is nowhere to put a ticket.' }
    // Sent once the command has answered: a prompt waits for the command under way.
    void $.clock.sleep(0).then(() => pressCreate($)).catch(() => undefined)
    return { text: `Asking Claude to write a ticket in ${at} for this session's work.` }
  }
  if (said === 'sharpen') {
    await refreshTickets($, true).catch(() => undefined)
    const t = currentOf(await read($, tickets))
    if (t?.state !== 'open') return { text: 'No open ticket is linked to this session. /done ticket 123 links one.' }
    void $.clock.sleep(0).then(() => pressSharpen($)).catch(() => undefined)
    return { text: `Asking Claude to settle with you what done means for #${t.number}.` }
  }
  if (said === '') {
    await refreshTickets($, true).catch(() => undefined)
    return { text: ticketDetail(await read($, tickets)) || 'No ticket is linked to this session. /done ticket 123 links one, /done ticket new has Claude write one.' }
  }
  const ref = refIn(said)
  if (ref === null) return { text: 'Only /done ticket, /done ticket 123 (or owner/repo#123, or its address), /done ticket sharpen, /done ticket new or /done ticket none.' }
  const at = ref.repo ?? (await homeRepo($))
  if (at === null) return { text: 'This folder is not a GitHub repository. Say owner/repo#123.' }
  const t = await link($, { repo: at, number: ref.number }, true)
  if (t === null) return { text: `${at}#${ref.number} is a pull request, or there is no such ticket.` }
  const news = await newsOf($)
  return { text: ticketDetail(await read($, tickets)), ...(news !== null && { context: [news] }) }
}

/** The tickets a command of Claude's took or gave back. */
async function followClaims($: EngineInterface, command: string, cwd: string, home?: string) {
  for (const c of claimsIn(command, cwd, home)) {
    const at = c.ref.repo ?? (await homeRepo($, c.dir ?? undefined))
    if (at === null) continue
    const ref = { repo: at, number: c.ref.number }
    if (c.isTaken) await link($, ref, true)
    else if ((await read($, tickets))?.some(t => isSame(t, ref))) await update($, tickets, all => unlinked(all, ref), { lasts: 'transcript' })
  }
}

async function look($: EngineInterface) {
  const found = await gather($).catch(() => 'failed' as const)
  await update($, sessions, () => found)
}

/** The panel's Clean up button: what /done clean does, once at a time. */
async function pressClean($: EngineInterface) {
  if ((await read($, cleaned))?.isOn) return
  await update($, cleaned, () => ({ isOn: true, text: 'Cleaning up...' }))
  const text = await clean($).catch(() => 'Could not ask what this session owns, so nothing more was touched.')
  await update($, cleaned, () => ({ isOn: false, text }))
  await look($)
}

let isAsking = false
/** The Commit, Push or Merge button: hands Claude the step as the person's own ask, once at a time. */
async function pressFinish($: EngineInterface) {
  const step = nextStep(await read($, verdict), await read($, running))
  isTicketOld = true
  if (isAsking || step?.ask === undefined) return
  isAsking = true
  try {
    // Settles as the turn starts; from there the row says it is working.
    const found = await Promise.race([hand($).catch(() => null), $.clock.sleep(ANSWER_WITHIN_MS).then(() => null)])
    await $.prompt.submit({ text: step.ask, consent: `Pressed "${step.label}" on the donedone row` })
    handed = found?.what ?? null
  } catch {
    $.ui.toast('donedone: could not hand that to Claude. Ask for it in a message.')
  } finally {
    isAsking = false
  }
}

/** The person vouches for what the panel said it had not seen, and for nothing that came after it was drawn. */
async function pressChecked($: EngineInterface, others: string[], dropped: string[], lost: string[], missed: number, held?: Record<string, string>, open: Touched[] = [], by: 'claude' | 'person' = 'person') {
  settled = { by, what: [...new Set([...(settled?.what ?? []), ...((await read($, baseline))?.isPartial ? ['work from before donedone was on'] : []), ...others, ...dropped, ...lost, ...(missed > 0 ? [`${missed} commits it could not trace`] : [])])] }
  const git = gitOf($)
  // Only where the folder is gone: the same file may be open elsewhere.
  const gone = new Set<string>()
  for (const root of new Set((await read($, touched)).filter(t => lost.includes(t.rel)).map(t => t.root))) if ((await locate(git, root)) === undefined) gone.add(root)
  const home = await locate(git, await $.session.root())
  // Held to what each file says now, so a later change to it is a new question.
  const now = held ?? (home === undefined ? {} : await contents(git, home.root, others))
  await update($, baseline, b => b && { ...b, checked: { ...b.checked, ...now }, isPartial: false, isChecked: (b.isChecked ?? false) || b.isPartial || missed + others.length + dropped.length + lost.length > 0 }, { lasts: 'transcript' })
  await update($, touched, list => list.filter(t => (t.committedAt === undefined || !dropped.includes(t.rel)) && !(gone.has(t.root) && lost.includes(t.rel))), { lasts: 'transcript' })
  // Only what stands as it was handed over: an edit or a commit since is a new question.
  const seen = (t: Touched) => open.find(o => o.root === t.root && o.rel === t.rel && o.at === t.at && o.committedAt === t.committedAt)?.checkedAs
  if (open.length > 0) await update($, touched, list => list.map(t => { const checkedAs = seen(t); return checkedAs ? { ...t, checkedAs } : t }), { lasts: 'transcript' })
  await update($, unread, n => Math.max(0, n - missed), { lasts: 'transcript' })
  const still = await read($, unread)
  await update($, traces, list => (still === 0 ? [] : list.slice(-still)), { lasts: 'transcript' })
  await refresh($)
}

type Handed = { v: Verdict; missed: number; held: Record<string, string>; open: Touched[] }
/** What Claude was asked to look into, as it stood then, until that turn ends. */
let handed: Handed | null = null
/** What held the row when Claude last read a note, and all it was ever named: a yes settles nothing it was not. */
let noted = new Set<string>()
const told = new Set<string>()

/** The open files as they stand, each with its content. What runs, is stashed or needs a clean up is never Claude's to wave through. */
async function openFiles($: EngineInterface, v: Verdict): Promise<Touched[]> {
  const names = new Set([...v.uncommitted, ...v.unpushed, ...v.unmerged])
  const files = (await read($, touched)).filter(t => names.has(t.rel))
  const out: Touched[] = []
  for (const root of new Set(files.map(t => t.root))) {
    const mine = files.filter(t => t.root === root)
    const now = await contents(gitOf($), root, mine.map(t => t.rel))
    out.push(...mine.map(t => ({ ...t, checkedAs: now[t.rel] ?? '' })))
  }
  return out
}

async function hand($: EngineInterface): Promise<{ text: string; what: Handed | null } | null> {
  const text = await answer($)
  return text === null ? null : { text, what: await openNow($) }
}

/** What holds the row now, as the last check found it, or null when nothing does. */
async function openNow($: EngineInterface): Promise<Handed | null> {
  const v = await read($, verdict)
  const missed = await read($, unread)
  if (v === null || row(v, await read($, running), missed, (await read($, baseline))?.isPartial ?? true).kind === 'safe') return null
  const git = gitOf($)
  const home = await locate(git, await $.session.root())
  return { v, missed, held: home === undefined ? {} : await contents(git, home.root, v.others), open: await openFiles($, v) }
}

/** The same without asking git or the machine again, for a message about something else: the note, when something new holds the row. */
async function noteOpen($: EngineInterface): Promise<{ text: string | null; what: Handed } | null> {
  const what = await openNow($)
  if (what === null) { noted = new Set(); return null }
  const { v, missed } = what
  const isPartial = (await read($, baseline))?.isPartial ?? true
  const r = row(v, await read($, running), missed, isPartial)
  // Only what runs or waits to be cleaned up: no word of Claude's settles that.
  if (what.open.length === 0 && r.kind !== 'unsure') return null
  const lines = await read($, traces)
  // Keyed with its reason: a file named as not pushed whose commit is then dropped is a new thing to look at.
  const file = (why: string) => (rel: string): Item => ({ key: `${why} ${rel}`, text: `${rel} (${why})` })
  const groups: Array<[string, string[]]> = [
    ['not committed', v.uncommitted], ['not pushed', v.unpushed], ['not merged', v.unmerged],
    ['in a dropped commit', v.dropped], ['in a deleted folder', v.lost], ['changed by something else', v.others],
  ]
  const items: Item[] = [
    ...groups.flatMap(([why, files]) => files.map(file(why))),
    ...lines.map(t => ({ key: `${t.at} ${t.command}`, text: `a commit I could not find: ${t.command.slice(0, 160)}` })),
  ]
  const now = new Set([...items.map(i => i.key), ...(isPartial ? ['earlier work'] : []), `missed ${missed}`])
  const isNew = [...now].some(k => !noted.has(k))
  noted = now
  const named = isNew ? toName(items, told) : []
  for (const i of named) told.add(i.key)
  // The same path in two folders reads as one here, so a yes settles neither.
  const roots = new Map<string, Set<string>>()
  for (const t of await read($, touched)) roots.set(t.rel, (roots.get(t.rel) ?? new Set()).add(t.root))
  const isTold = (rel: string) => (roots.get(rel)?.size ?? 0) < 2 && groups.every(([why, files]) => !files.includes(rel) || told.has(`${why} ${rel}`))
  const others = v.others.filter(isTold)
  return {
    // A yes settles only what Claude was named.
    what: {
      v: { ...v, others, dropped: v.dropped.filter(isTold), lost: v.lost.filter(isTold) },
      missed: missed === lines.length && lines.every(t => told.has(`${t.at} ${t.command}`)) ? missed : 0,
      held: Object.fromEntries(others.map(f => [f, what.held[f] ?? ''])),
      open: what.open.filter(t => isTold(t.rel)),
    },
    text: isNew ? noteFor(r.kind === 'open' ? r.text : r.text.split(' · ')[0] ?? '', named, items.filter(i => !told.has(i.key)).length) : null,
  }
}

/** Every commit this session made in a folder that is no repository now, from its own transcript. Null when that cannot be read. */
async function dig($: EngineInterface): Promise<string | null> {
  const { transcriptPath, scratchpadDir } = await $.session.info()
  const got = await $.process.run(['grep', '-a', '-E', WANTED, transcriptPath], { timeoutMs: ANSWER_WITHIN_MS })
  if (got.exitCode !== 0 || got.isStdoutTruncated) return null
  const roots = [await $.session.root(), ...(await read($, touched)).map(t => t.root)]
  const all = await homeless(gitOf($), commandsIn(got.stdout), roots, (await $.env.get('HOME')) ?? undefined)
  return scratchpadDir === undefined ? all : `The scratchpad is ${scratchpadDir}\n${all.replaceAll(scratchpadDir, 'scratchpad')}`
}

/** The "Check for me" button: Claude traces what the row could not, and its yes settles the row. */
async function pressLook($: EngineInterface) {
  if (isAsking) return
  isAsking = true
  try {
    const found = await hand($)
    // Settled meanwhile, or git does not answer: the row says which.
    if (found === null || found.what === null) return
    // Without it Claude looks through the transcript itself.
    const commits = found.what.missed === 0 ? null : await Promise.race([dig($).catch(() => null), $.clock.sleep(ANSWER_WITHIN_MS).then(() => null)])
    await $.prompt.submit({ text: checkAsk(found.text, await $.session.id(), commits), consent: 'Pressed "Check for me" on the donedone row' })
    handed = found.what
  } catch {
    $.ui.toast('donedone: could not hand that to Claude. Ask for it in a message.')
  } finally {
    isAsking = false
  }
}

/** From the row nothing shows what Clean up did, so the panel opens on it. */
async function cleanFromRow($: EngineInterface) {
  const opened = await $.ui.open({ id: PANEL, title: 'donedone' }).catch(() => ({ isPlaced: false as const }))
  await pressClean($)
  const did = await read($, cleaned)
  if (!opened.isPlaced && did !== null) $.ui.toast(did.text)
}

/** The row was pressed: the panel, with the answer looked up again behind it. */
async function openPanel($: EngineInterface) {
  const opened = await $.ui.open({ id: PANEL, title: 'donedone' }).catch(() => ({ isPlaced: false as const }))
  if (!opened.isPlaced) $.ui.toast('No room for a panel here. Type /done instead.')
  else {
    await update($, cleaned, was => (was?.isOn ? was : null))
    await look($)
  }
}

/** A terminal hands out an Svg too, and draws nothing for it. */
function kitOf($: EngineInterface, e: Parameters<EngineInterface['ui']['resolve']>[0]): Kit {
  const kit = $.ui.resolve(e) as Kit
  return e.surface === 'terminal' ? { Box: kit.Box, Button: kit.Button, Link: kit.Link, Text: kit.Text } : kit
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'done', description: 'Is this session done? Lists what is not committed, pushed, shipped or finished. /done clean stops and removes what this session left. /done ticket shows the ticket it works on, links one (/done ticket 123) or has Claude write one (/done ticket new). /done all lists every open session and what closed ones left for you, each with a number; /done #1 clears that one. /done log lists each "Safe to close" it gave.', argumentHint: '[ticket [number | sharpen | new | none] | clean | all | #number ... | log]' })
    // Listed by its name alone until Claude loads it. No tool, no ticking; the row does not need it.
    await $.tool.register({
      name: 'tick',
      description: "Ticks one item of the done list of the GitHub ticket this session works on, and writes its proof under it. Only for an item that is proven: a commit on the branch the ticket names, a test that ran and passed, a number that was measured. Never for one that is likely, coded but not checked, or the person's to decide.",
      inputSchema: {
        type: 'object',
        properties: {
          item: { type: 'integer', minimum: 1, description: 'The number of the item in the list donedone showed.' },
          proof: { type: 'string', description: 'What shows it is done, in one line that someone else can check. It is written in the ticket.' },
          ticket: { type: 'integer', description: 'The ticket number, when this session took several. Left out: the current one.' },
        },
        required: ['item', 'proof'],
      },
      searchHint: 'tick a done item, acceptance criterion or checkbox of the ticket with its proof',
    }).catch(() => undefined)
    const out = await next(e)
    if ((await $.session.turns()) > 0) await update($, isBegun, () => true, { lasts: 'transcript' })
    if ((await read($, baseline)) === null) {
      const git = gitOf($)
      const home = await locate(git, await $.session.root())
      const dirty = home === undefined ? [] : await dirtyIn(git, home.root).catch(() => [])
      const isPartial = (await $.session.turns()) > 0
      await update($, baseline, () => ({ dirty, isRepo: home !== undefined, isPartial }), { lasts: 'transcript' })
    }
    void refresh($)
    void refreshTickets($).catch(() => undefined)
    void countOwed($).catch(() => undefined)
    return out
  })

  on('tool.run', { tool: 'mcp__donedone__tick' }, async ($, e) => {
    const did = await tickItem($, e as Record<string, unknown>).catch(() => ({ no: 'Could not tick it: donedone failed.' }))
    return 'no' in did ? { deny: did.no } : { result: did.text }
  })

  on('tool.call', async ($, e, next) => {
    const cwd = e.tool === 'Bash' ? await $.session.cwd() : ''
    const startedAt = await $.clock.now()
    // Before, so the row never vouches for work under way; after, for a check that ran meanwhile.
    // The desktop app's closing box, when it holds a question.
    if (e.tool === 'mcp__ccd_turn__wrap_up') {
      const asked = (e as { ask?: unknown }).ask
      await update($, ask, () => (typeof asked === 'string' ? askForYou(asked) : null), { lasts: 'transcript' })
    }
    const isChange = e.tool === 'Bash' || e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit'
    if (isChange) await forget($)
    const ran = await next(e)
    if (isChange) await forget($)
    if (ran.deny !== undefined) return ran
    if (e.tool === 'CronCreate' && !ran.isError && e.durable !== true) await update($, isTimed, () => true)
    if (e.tool === 'Edit' || e.tool === 'Write' || e.tool === 'NotebookEdit') {
      if (ran.isError) return ran
      const path = e.tool === 'NotebookEdit' ? e.notebook_path : e.file_path
      const at = await $.clock.now()
      note(async () => {
        const full = path.startsWith('/') ? path : `${await $.session.cwd()}/${path}`
        const cut = full.lastIndexOf('/')
        const found = await locate(gitOf($), full.slice(0, cut) || '/')
        if (!found) return
        const rel = found.prefix + full.slice(cut + 1)
        await remember($, [{ root: found.root, remote: found.remote, rel, at }])
        await stake($, found.root, rel)
      })
    } else if (e.tool === 'Bash') {
      const { backgroundTaskId: id, backgroundOutputPath: path } = (ran.isError ? {} : ran.result) as { backgroundTaskId?: string; backgroundOutputPath?: string }
      if (id !== undefined && path !== undefined) {
        const what = e.description ?? e.command.slice(0, 80)
        await update($, shells, list => [...list, { id, path, what }])
      }
      // Files a script wrote reach the row through the commit that takes them.
      const home = (await $.env.get('HOME')) ?? undefined
      for (const dir of commitDirs(e.command, cwd, home)) note(async () => {
        const git = gitOf($)
        const found = dir === null ? undefined : await locate(git, dir)
        // A commit in a temporary copy that is already gone was a trial, as an edit there is.
        if (!found && dir !== null && TEMPORARY.test(dir)) return
        if (!found) {
          await update($, traces, list => [...list, { at: startedAt, command: e.command.replace(/\s+/g, ' ').trim().slice(0, 300) }].slice(-20), { lasts: 'transcript' })
          return update($, unread, n => n + 1, { lasts: 'transcript' })
        }
        const made = await madeSince(git, found.root, startedAt)
        await remember($, made.flatMap(c => c.files.map(rel => ({ root: found.root, remote: found.remote, rel, at: c.at, isCommitted: true, committedAt: c.at }))))
      })
      if (/\bgh\s+(?:issue|api|pr)\b|\bgit\b[^;&|\n]*\spush\b/.test(e.command)) isTicketOld = true
      // An agent's claim is its own piece of work, not this session's.
      if (e.agentId === undefined && !ran.isError && claimsIn(e.command, cwd, home).length > 0) {
        await followClaims($, e.command, cwd, home).catch(() => undefined)
        const news = await newsOf($)
        if (news !== null) return { ...ran, context: [...(ran.context ?? []), news] }
      }
    }
    return ran
  })

  on('classic.Stop', async ($, e, next) => {
    await update($, timers, () => e.session_crons?.length ?? 0)
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      void update($, left, () => leftForYou(e.answer ?? ''), { lasts: 'transcript' })
      void keepOwed($, e.answer ?? '').then(() => countOwed($)).catch(() => undefined)
      // Claude looked into what it was handed and found nothing to keep: the row must say what Claude says.
      const was = saysClosed(e.answer ?? '') ? handed : null
      handed = null
      void refreshTickets($).catch(() => undefined)
      void (was === null ? refresh($) : pressChecked($, was.v.others, was.v.dropped, was.v.lost, was.missed, was.held, was.open, 'claude'))
    }
    return next(e)
  })

  on('command.run', { command: 'done' }, async ($, e) => {
    const word = e.args.trim()
    if (word === 'clean') {
      const did = await clean($).catch(() => 'Could not ask what this session owns, so nothing more was touched.')
      return { text: `${did}\n\n${(await answer($, true)) ?? 'Could not check the rest.'}` }
    }
    if (word === 'all') {
      const found = await gather($).catch(() => 'failed' as const)
      await update($, sessions, () => found)
      return { text: found === 'failed' ? 'Could not list the sessions on this machine.' : listAll(found) }
    }
    const asked = numbersIn(word)
    if (asked !== null) return { text: await clearOwed($, asked).catch(() => 'Could not clear that. /done all shows what is still there.') }
    if (word === 'log') {
      const keys = (await $.store.keys()).filter(k => k.startsWith(SAFE))
      return { text: listSafe((await Promise.all(keys.map(async k => ((await $.store.get(k)) ?? []) as Safe[]))).flat()) }
    }
    if (/^ticket\b/.test(word)) return ticketCommand($, word.slice('ticket'.length).trim())
    if (word !== '') return { text: 'Only /done, /done ticket, /done clean, /done all, /done #1 (a number from /done all) or /done log.' }
    const [found] = await Promise.all([answer($), refreshTickets($, true).catch(() => undefined)])
    const about = ticketDetail(await read($, tickets))
    return { text: `${found ?? `${blindTitle(await read($, isBlind))}, so I cannot say.`}${about === '' ? '' : `\n\n${about}`}` }
  })

  on('prompt.submit', async ($, e, next) => {
    if (!(await read($, isBegun))) await update($, isBegun, () => true, { lasts: 'transcript' })
    if (e.command !== undefined) return next(e)
    const inTime = <T,>(job: Promise<T>) => Promise.race([job.catch(() => null), $.clock.sleep(ANSWER_WITHIN_MS).then(() => null)])
    const isPerson = PERSON.has(e.origin.kind)
    if (isPerson) {
      await update($, ask, () => null, { lasts: 'transcript' })
      await update($, left, () => null, { lasts: 'transcript' })
    }
    if (!isPerson || !asksToClose(e.text)) {
      const ref: Ref | null = isPerson ? askedFor(e.text) : null
      if (ref !== null) await inTime((async () => {
        const at = ref.repo ?? (await homeRepo($))
        return at === null ? null : link($, { repo: at, number: ref.number }, false)
      })())
      const open = await inTime(noteOpen($))
      handed = open?.what ?? null
      const notes = [open?.text ?? null, await newsOf($)].filter(n => n !== null)
      return next(notes.length === 0 ? e : { ...e, context: [...(e.context ?? []), ...notes] })
    }
    // A slow remote must not hold the message; without an answer Claude looks for itself.
    const [found] = await Promise.all([inTime(hand($)), inTime(refreshTickets($, true))])
    handed = found?.what ?? null
    if (found === null) return next(e)
    const about = ticketDetail(await read($, tickets))
    return next({ ...e, context: [...(e.context ?? []), answerFor(about === '' ? found.text : `${found.text}\n\n${about}`, about !== '')] })
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const v = await read($, verdict)
    const now = await read($, running)
    const blind = await read($, isBlind)
    const did = await read($, cleaned)
    const r = row(v, now, await read($, unread), (await read($, baseline))?.isPartial ?? true)
    // What is open still shows: a command can outlast a /clear.
    if (!(await read($, isBegun)) && r.kind !== 'open') return next(e)
    const text = r.kind === 'none' && blind ? blindRow(blind) : r.text
    const kit = kitOf($, e)
    const forYou = (await read($, left)) ?? (await read($, ask))
    // No step is offered while a turn runs: the answer may be about to change.
    const t = currentOf(await read($, tickets))
    const isFree = !e.props.isWorking && !did?.isOn
    const own = isFree ? nextStep(v, now) : null
    // The work's own step first; the ticket's once nothing of the work is open.
    const step = own ?? (isFree && r.kind === 'safe' ? ticketStep(t, false, await read($, review)) : null)
    const missed = await read($, unread)
    return bandView(kit, { row: { ...r, text }, verdict: v, isBlind: r.kind === 'none' && blind !== false, forYou, owed: await read($, owed), step, hasTip: e.surface === 'desktop', isIdle: !e.props.isWorking, ticket: t }, {
      open: () => openPanel($),
      step: () => (own === null ? pressTicket($) : own.key === 'clean' ? cleanFromRow($) : pressFinish($)),
      look: () => pressLook($),
      checked: () => pressChecked($, v?.others ?? [], v?.dropped ?? [], v?.lost ?? [], missed),
    })
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const now = await read($, running)
    const v = await read($, verdict)
    const missed = await read($, unread)
    const start = await read($, baseline)
    const isPartial = start?.isPartial ?? true
    return panelView(kitOf($, e), {
      row: row(v, now, missed, isPartial), verdict: v, running: now, unread: missed, traces: await read($, traces), isPartial, isChecked: start?.isChecked ?? false,
      isBlind: await read($, isBlind), forYou: (await read($, left)) ?? (await read($, ask)), cleaned: await read($, cleaned), sessions: await read($, sessions), tickets: (await read($, tickets)) ?? [], repo: await read($, repo), review: await read($, review),
    }, { ticket: () => pressTicket($), sharpen: () => pressSharpen($), create: () => pressCreate($), finish: () => pressFinish($), clean: () => pressClean($), again: () => look($), look: () => pressLook($), checked: () => pressChecked($, v?.others ?? [], v?.dropped ?? [], v?.lost ?? [], missed), did: (ids, text) => pressDone($, [{ ids, text }]) })
  })

  // Under the list /done all printed: a button for each number on it that is still to do.
  on('ui.render', { component: 'CommandOutput', props: { command: 'done' } }, async ($, e, next) => {
    const now = await read($, sessions)
    const owing = new Set(now === null || now === 'failed' ? [] : now.owed.map(o => o.n))
    const shown = e.props.args.trim() === 'all' ? numbersShown(e.props.text).filter(n => owing.has(n)) : []
    if (shown.length === 0) return next(e)
    const { Box, Button } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" gap="sm">
        {await next(e)}
        <Box flexDirection="row" flexWrap="wrap" gap="sm">
          {shown.map(n => <Button key={`done-${n}`} label={`Done #${n}`} onPress={async () => $.ui.toast(await clearOwed($, [n]).catch(() => `Could not clear #${n}.`))} />)}
        </Box>
      </Box>
    )
  })
}
