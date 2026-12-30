import { expect, mock, test } from 'claude-code/testing'

import { askForYou, leftForYou, leftList, saysClosed } from './logic'
import { whereAt, nextStep, steps } from './panel'
import { readReview, reviewPrompt } from './review'
import { readTicket } from './ticket'

const BAND = { plugin: 'donedone', component: 'AbovePrompt', props: { hasSurvey: false, bodyColumns: 100 } } as any
const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

/** How many messages the session under test holds. */
let asked = 0

/** A repository at /repo with a remote, whose answers the test sets. Real git is in test/ship.test.mjs. */
function engine(on: any, turns = 0, stored: Record<string, unknown> = {}) {
  const git = { hash: 'h1', dirty: '', isBroken: false, gone: '', log: '', isHeld: true, remote: 'git@x:r.git', owns: [] as string[], listCode: 0, listFails: Infinity, cwds: ['/'], ran: [] as string[], sessions: [] as object[], id: 'me', toasts: [] as string[], kept: {} as Record<string, any>, bash: {} as object, wait: undefined as Promise<void> | undefined, transcript: '', found: '', isCut: false, isStuck: false, issues: null as Record<number, any> | null, isOffline: false, isFailed: false, crons: [] as object[] | null, cronAsk: 'allow', asks: 0 }
  mock.store(((name: string, hook: any) => on(name, name !== 'store.set' ? hook : (_: unknown, e: any, next: any) => { git.kept[e.key] = e.value; return hook(_, e, next) })) as any, stored)
  mock.env(on, { HOME: '/home' })
  const clock = mock.clock(on, { now: 1_700_000_000_000 })
  on('session.id', () => ({ value: git.id }))
  on('session.root', () => ({ value: '/repo' }))
  on('session.info', () => ({ value: { transcriptPath: git.transcript, scratchpadDir: '/private/tmp/s/scratchpad' } }))
  on('session.cwd', () => ({ value: '/repo' }))
  asked = turns
  on('session.turns', () => ({ value: asked }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('command.register', (_: unknown, e: any) => ({ value: { command: e.name } }))
  on('turn.complete', (_: unknown, e: any) => ({ text: e.answer }))
  on('classic.Stop', () => ({}))
  on('ui.toast', (_: unknown, e: any) => { git.toasts.push(e.text); return { value: undefined } })
  on('agent.list', () => ({ value: [] }))
  // One made for a real call would open the dialog; one only asked about has no id.
  on('tool.check', (_: unknown, e: any) => { if (e.tool === 'CronList' && e.tool_use_id !== undefined) git.asks += 1; return { decision: git.cronAsk } })
  on('tool.call', (_: unknown, e: any) => {
    if (e.tool !== 'CronList') return { result: git.bash, isError: git.isFailed }
    if (git.crons === null) throw new Error('no tool has that name')
    return { result: { jobs: git.crons }, isError: git.isFailed }
  })
  on('process.run', async (_: unknown, e: any) => {
    await git.wait
    const a = e.argv.slice(3).join(' ')
    const say = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } })
    git.ran.push(e.argv.join(' '))
    if (e.argv[0] === 'gh' && git.issues !== null) {
      const n = Number(/issues\/(\d+)/.exec(e.argv.join(' '))?.[1])
      const is = git.issues[n]
      if (git.isOffline) return say('', 1)
      if (is === undefined) return say('{"message":"Not Found","status":"404"}', 1)
      const body = e.argv.find((x: string) => x.startsWith('body='))
      if (body !== undefined) { is.body = body.slice(5); return say(String(n)) }
      if (e.argv.at(-1).startsWith('.body')) return say(JSON.stringify(is.body))
      return say(JSON.stringify({ state: 'open', isPr: false, labels: [], ...is }))
    }
    if (e.argv[0] === 'lsof' && e.argv[1] === '-a') return say(git.cwds.map(c => `p1\nn${c}\n`).join(''))
    if (e.argv[0] === 'bash' && e.argv[2].includes('/sessions/')) return say(git.sessions.map(s => JSON.stringify(s)).join('\n'))
    if (e.argv[0] === 'bash') {
      if (e.argv.at(-1) === 'stop') git.owns = git.owns.filter(o => o.startsWith('worktree'))
      if (git.listCode !== 0) git.listFails -= 1
      return say(git.owns.join('\n'), git.listFails < 0 ? 0 : git.listCode)
    }
    if (e.argv[0] === 'lsof') return say('', git.isHeld ? 0 : 1)
    if (e.argv[0] === 'grep') return git.isStuck ? new Promise(() => {}) : { value: { exitCode: git.found === '' ? 1 : 0, stdout: git.found, stderr: '', isStdoutTruncated: git.isCut } }
    if (git.isBroken || e.argv[2] === git.gone) return say('', 128)
    if (a.startsWith('check-ignore')) return say('', 1)
    if (a.startsWith('rev-parse --show-toplevel')) return say(`${e.argv[2]}\n\n`)
    if (a.startsWith('remote get-url')) return say(`${git.remote}\n`)
    if (a.startsWith('worktree remove')) {
      git.owns = git.owns.filter(o => !o.endsWith(e.argv.at(-1)))
      return say('')
    }
    if (a.startsWith('rev-list')) return say('0\n')
    if (a === 'remote') return say('origin\n')
    if (a.startsWith('hash-object')) return say(e.argv.slice(5).map(() => `${git.hash}\n`).join(''))
    if (a.includes(' status ')) return say(git.dirty)
    if (a.includes(' log ')) return say(git.log)
    return say('')
  })
  return { git, clock }
}

/** A session as the app starts it, before anything is asked. */
const startUnasked = ($: any) => $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
/** The same with a message in it since, without which there is no row: a reload of the plugin starts it again. */
const start = async ($: any) => {
  await startUnasked($)
  asked = Math.max(asked, 1)
  await startUnasked($)
}
const done = async ($: any, args = '') => (await $.command.run({ command: 'done', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } })).text

test('an edit shows as not committed, on every surface', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  expect(await done($)).toMatch(/^Don't close yet: 1 not committed\nNot committed:\n- a\.ts/)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^Don't close yet: 1 not committed$/ })) === undefined).toBe(false)
    await ui.unmount()
  }
})

test('pressing the row opens the panel with the files, on every surface', async ($, on) => {
  const { git } = engine(on)
  const opened: string[] = []
  let isPlaced = true
  on('ui.open', (_: unknown, e: any) => { opened.push(e.id); return { value: isPlaced ? { isPlaced } : { isPlaced, reason: 'narrow' } } })
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  const PANE = { plugin: 'donedone', component: 'Pane', requestId: 'donedone', props: { title: 'donedone', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } } as any
  const before = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await before.find({ type: 'Text' }))?.text).toMatch(/^Working/)
  await before.unmount()
  git.dirty = '?? a.ts\0'
  await done($)
  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    await band.press({ key: 'open' })
    await band.unmount()
    const pane = await $.ui.mount({ ...PANE, surface })
    expect((await pane.find({ type: 'Text', text: /^1 not committed$/ })) === undefined).toBe(false)
    expect((await pane.find({ type: 'Text', text: /^a\.ts$/ })) === undefined).toBe(false)
    await pane.unmount()
  }
  expect(opened).toEqual(['donedone', 'donedone', 'donedone', 'donedone'])
  expect(git.toasts).toEqual([])
  isPlaced = false
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await band.press({ key: 'open' })
  await band.unmount()
  expect(git.toasts.length).toBe(1)
})

test('stashed work is stuck before Committed', () => {
  const v = { files: 1, uncommitted: [], stashed: ['a'], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], shippedIn: null, waiting: [], isLocal: false, isServer: false, others: [] } as any
  expect(steps(v).map(s => s.state)).toEqual(['stuck', 'ahead', 'ahead'])
})

test('the track stops at the first step a file has not made', () => {
  const v = { files: 3, uncommitted: [], stashed: [], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], shippedIn: null, waiting: [], isLocal: false, isServer: false, others: [] } as any
  const said = (o: object) => steps({ ...v, ...o }).map(s => `${s.name} ${s.state}`)
  expect(said({ files: 0 })).toEqual([])
  expect(said({})).toEqual(['Committed done', 'Pushed done', 'Merged done'])
  expect(said({ isLocal: true })).toEqual(['Committed done'])
  expect(said({ unpushed: ['a'], unmerged: ['b'] })).toEqual(['Committed done', 'Pushed stuck', 'Merged ahead'])
  expect(said({ waiting: ['a'] })).toEqual(['Committed done', 'Pushed done', 'Merged done', 'On phones stuck'])
  expect(said({ shippedIn: 'ota-1' })).toEqual(['Committed done', 'Pushed done', 'Merged done', 'On phones done'])
})

test('a session that changed nothing is safe to close', async ($, on) => {
  engine(on)
  await start($)
  expect(await done($)).toBe('Safe to close')
})

test('work from before the row was on is never called safe', async ($, on) => {
  engine(on, 4)
  await start($)
  expect(await done($)).toMatch(/^Not sure: earlier work not tracked\nThis session began before/)
  await $.tool.call({ tool: 'Bash', command: 'cd "$D" && git commit -qam x' })
  expect(await done($)).toMatch(/^Not sure: earlier work not tracked, 1 commit I could not trace/)
  // The row gives every reason, so nothing is left to a pointer.
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await has(ui, 'Text', /^earlier work not tracked, 1 commit to check$/)).toBe(true)
  await ui.unmount()
  expect(await shows($, /^earlier work not tracked, 1 commit to check$/)).toBe(true)
})

test('a commit made by a script is read from git; one in a folder only the shell knows is said', async ($, on) => {
  const { git } = engine(on)
  await start($)
  git.log = '\x01abc 1700000000\n\nmade.ts\n'
  await $.tool.call({ tool: 'Bash', command: 'python3 gen.py && git commit -qam x' })
  expect(await done($)).toBe('Safe to close · 1 file pushed')
  await $.tool.call({ tool: 'Bash', command: 'cd "$D" && git commit -qam x' })
  expect(await done($)).toMatch(/^Not sure: 1 commit I could not trace[\s\S]*1 commit made in a folder I could not find\.\nThe commands that made commits I could not find:\n- \S+Z cd "\$D" && git commit -qam x/)
})

test('a command left running keeps it open until it ends', async ($, on) => {
  const { git } = engine(on)
  await start($)
  git.bash = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: '/tmp/b1' }
  await $.tool.call({ tool: 'Bash', command: 'node tools/gate.mjs', description: 'the gate' })
  expect(await done($)).toMatch(/^Don't close yet: 1 running\nStill running:\n- the gate/)
  git.isHeld = false
  expect(await done($)).toBe('Safe to close')
})

test('timers keep it open where the app tells of them', async ($, on) => {
  engine(on)
  await start($)
  await $.classic.Stop({ stop_hook_active: false, session_crons: [{ id: '1' }] } as any)
  expect(await done($)).toMatch(/^Don't close yet: 1 timer/)
})

test('timers keep it open where the app does not tell of them, until they are gone', async ($, on) => {
  const { git } = engine(on)
  await start($)
  git.crons = [{ id: '1', durable: false }, { id: '2' }]
  expect(await done($)).toMatch(/^Don't close yet: 2 timers/)
  await $.turn.complete({ answer: 'Scheduled.' } as any)
  expect(await shows($, /^Don't close yet: 2 timers$/)).toBe(true)
  git.crons = [{ id: '2' }]
  expect(await done($)).toMatch(/^Don't close yet: 1 timer\b/)
  git.crons = []
  expect(await done($)).toBe('Safe to close')
})

test('a timer kept on disk outlives the session, so it does not hold it', async ($, on) => {
  const { git } = engine(on)
  await start($)
  git.crons = [{ id: '1', durable: true }]
  expect(await done($)).toBe('Safe to close')
})

test('timers made here that cannot be listed are never called safe, and nobody is asked for permission', async ($, on) => {
  const { git } = engine(on)
  await start($)
  for (const set of [() => { git.isFailed = true }, () => { git.isFailed = false; git.cronAsk = 'ask' }, () => { git.cronAsk = 'allow'; git.crons = null }]) {
    set()
    expect(await done($)).toBe('Safe to close')
  }
  await $.tool.call({ tool: 'CronCreate', cron: '7 14 * * *', prompt: 'x', durable: true })
  expect(await done($)).toBe('Safe to close')
  await $.tool.call({ tool: 'CronCreate', cron: '7 14 * * *', prompt: 'x' })
  expect(await done($)).toMatch(/^Could not see what this session left running/)
  git.crons = [{ id: '1' }]
  git.asks = 0
  git.cronAsk = 'ask'
  expect(await done($)).toMatch(/^Could not see what this session left running/)
  expect(git.asks).toBe(0)
  git.cronAsk = 'allow'
  expect(await done($)).toMatch(/^Don't close yet: 1 timer\b/)
})

test('when git stops answering, an old "safe" does not stand', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await done($)
  git.isBroken = true
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  await done($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /Safe to close/ })) === undefined).toBe(true)
  await ui.unmount()
})

const shows = async ($: any, text: RegExp) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const found = await ui.find({ type: 'Text', text })
  await ui.unmount()
  return found !== undefined
}

test('"safe to close" goes at the first edit or command, before the turn ends', async ($, on) => {
  engine(on)
  for (const call of [{ tool: 'Edit', file_path: '/repo/a.ts', old_string: '1', new_string: '2' }, { tool: 'Bash', command: 'sed -i s/1/2/ a.ts' }]) {
    await start($)
    await done($)
    expect(await shows($, /Safe to close/)).toBe(true)
    await $.tool.call(call as any)
    expect(await shows($, /Safe to close/)).toBe(false)
  }
  await done($)
  await $.tool.call({ tool: 'Read', file_path: '/repo/a.ts' })
  expect(await shows($, /Safe to close/)).toBe(true)
})

test('a check that began before an edit cannot put "safe" back', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await done($)
  let go = () => {}
  git.wait = new Promise<void>(r => { go = r })
  const old = done($)
  await $.tool.call({ tool: 'Bash', command: 'sed -i s/1/2/ a.ts' })
  go()
  await old
  expect(await shows($, /Safe to close/)).toBe(false)
})

const PKRR = 'git@github.com:bitlabs-com/pkrr-game.git'
const METRO = 'metro     MINE      44      port 8084  pid 7       /repo/apps/mobile'
const TREE = 'worktree  MINE      44      /w/fix-44'
const OTHERS = 'worktree  live      55      /w/other-55'

test('/done clean stops and removes what is this session\'s, and nothing else', async ($, on) => {
  const { git } = engine(on)
  Object.assign(git, { remote: PKRR, owns: [METRO, TREE, OTHERS] })
  await start($)
  expect(await done($)).toMatch(/^Don't close yet: 2 to clean up/)
  expect(git.ran.some(r => / stop$|worktree remove/.test(r))).toBe(false)
  expect(await done($, 'clean')).toBe('Cleaned up:\n- metro port 8084 pid 7 /repo/apps/mobile\n- worktree /w/fix-44\n\nSafe to close')
  expect(git.ran.filter(r => r.includes('worktree remove')).length).toBe(1)
  expect(git.ran.some(r => r.includes('--force') || r.includes('branch -'))).toBe(false)
  expect(git.owns).toEqual([OTHERS])
  expect(await done($, 'clean')).toMatch(/^Nothing of this session to clean up/)
})

test('/done clean keeps a worktree in use, or one it cannot see into', async ($, on) => {
  const { git } = engine(on)
  Object.assign(git, { remote: PKRR, owns: [TREE], cwds: ['/', '/w/fix-44/apps/mobile'] })
  await start($)
  expect(await done($, 'clean')).toMatch(/^Kept:\n- worktree \/w\/fix-44: something is still running in it\n\nDon't close yet: 1 to clean up$/)
  git.cwds = []
  expect(await done($, 'clean')).toMatch(/could not see whether something runs in it/)
  git.owns = ['worktree  MINE      44      /repo']
  git.cwds = ['/']
  expect(await done($, 'clean')).toMatch(/this session is working in it/)
  git.owns = [TREE]
  git.dirty = '?? a.ts\0'
  expect(await done($, 'clean')).toMatch(/fix-44: 1 file not committed/)
  expect(git.ran.some(r => r.includes('worktree remove'))).toBe(false)
})

test('elsewhere than pkrr-game no script is run', async ($, on) => {
  const { git } = engine(on)
  git.owns = [METRO]
  await start($)
  expect(await done($, 'clean')).toMatch(/^Nothing of this session to clean up/)
  expect(git.ran.some(r => r.includes('sim-session.sh'))).toBe(false)
})

const PANEL = { plugin: 'donedone', component: 'Pane', requestId: 'donedone', props: { title: 'donedone', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } } as any
const has = async (ui: any, type: string, text: RegExp) => (await ui.find({ type, text })) !== undefined

test('the panel lists the other sessions, and offers Clean up only when there is something', async ($, on) => {
  const { git, clock } = engine(on)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const mine = { sessionId: 'me', hostSessionId: 'local_1', name: 'Mine', status: 'busy', statusUpdatedAt: 1_700_000_000_000 }
  Object.assign(git, { remote: PKRR, owns: [METRO, TREE, OTHERS], sessions: [mine, { ...mine, sessionId: 'x', name: 'Other' }] })
  await start($)
  const press = async (props: any, key: string) => {
    const ui = await $.ui.mount({ ...props, surface: 'desktop' })
    await ui.press({ key })
    await ui.unmount()
  }
  await press(BAND, 'open')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANEL, surface })
    expect(await has(ui, 'Text', /^Other sessions$/)).toBe(true)
    expect(await has(ui, 'Text', /^Other$/)).toBe(true)
    // This one is the top of the panel already.
    expect(await has(ui, 'Text', /^Mine$/)).toBe(false)
    expect((await ui.find({ type: 'Button', key: 'clean' })) === undefined).toBe(false)
    await ui.unmount()
  }
  await press(PANEL, 'clean')
  expect(git.owns).toEqual([OTHERS])
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect(await has(ui, 'Text', /^Cleaned up:$/)).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'clean' })).toBe(undefined)
  await ui.unmount()
  // Pressing the row again starts clean, and a failed list says so.
  git.listCode = 1
  await through(clock, press(BAND, 'open'))
  const later = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect(await has(later, 'Text', /^Cleaned up:$/)).toBe(false)
  expect(await has(later, 'Text', /^Could not see what this session left running/)).toBe(true)
  await later.unmount()
})

test('Mark as checked settles what was unseen, and nothing that comes after', async ($, on) => {
  const { git } = engine(on, 4)
  await start($)
  const hasButton = async () => {
    const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
    const found = await ui.find({ type: 'Button', key: 'checked' })
    await ui.unmount()
    return found !== undefined
  }
  const press = async () => {
    const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
    await ui.press({ key: 'checked' })
    await ui.unmount()
  }
  const unseen = () => $.tool.call({ tool: 'Bash', command: 'cd "$D" && git commit -qam x' })
  await unseen()
  git.dirty = '?? other.ts\0'
  expect(await done($)).toMatch(/^Not sure: earlier work not tracked, 1 commit I could not trace, 1 file changed by something else/)
  expect(await hasButton()).toBe(true)
  await press()
  expect(await shows($, /^Safe to close$/)).toBe(true)
  expect(await done($)).toBe('Safe to close\nThe work I did not see was checked.')
  expect(await hasButton()).toBe(false)
  // It lasts through a restart.
  await start($)
  expect(await done($)).toMatch(/^Safe to close/)
  // Another unread commit, or another file, is a new question.
  await unseen()
  expect(await done($)).toMatch(/^Not sure: 1 commit I could not trace\n/)
  await press()
  expect(await done($)).toMatch(/^Safe to close/)
  git.dirty = '?? other.ts\0?? new.ts\0'
  expect(await done($)).toMatch(/^Seems safe: 1 file changed by something else/)
  git.dirty = '?? other.ts\0'
  git.hash = 'h2'
  expect(await done($)).toMatch(/^Seems safe: 1 file changed by something else/)
  git.hash = 'h1'
  expect(await done($)).toMatch(/^Safe to close/)
  // Known open work cannot be waved through.
  git.dirty = '?? new.ts\0'
  await $.tool.call({ tool: 'Write', file_path: '/repo/new.ts', content: '1' })
  expect(await done($)).toMatch(/^Don't close yet: 1 not committed/)
  expect(await hasButton()).toBe(false)
})

test('an edit whose folder was deleted is a question until marked as checked, unless it was seen undone first', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/tree/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  git.dirty = ''
  git.gone = '/tree'
  expect(await done($)).toMatch(/^Not sure: 1 file in a deleted folder\n/)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'checked' })
  await ui.unmount()
  expect(await done($)).toMatch(/^Safe to close/)
  git.gone = ''
  await $.tool.call({ tool: 'Write', file_path: '/tree/b.ts', content: '1' })
  await done($)
  git.gone = '/tree'
  expect(await done($)).toMatch(/^Safe to close/)
})

test('a dropped commit is a question until marked as checked', async ($, on) => {
  const { git } = engine(on)
  await start($)
  git.log = '\x01abc 1700000001 1700000001\n\na.ts\n'
  await $.tool.call({ tool: 'Bash', command: 'git commit -qm x -- a.ts && git reset --hard HEAD~1' })
  expect(await done($)).toBe('Safe to close · 1 file pushed')
  git.log = ''
  expect(await done($)).toMatch(/^Not sure: 1 file in a dropped commit\n/)
  const ui = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  await ui.press({ key: 'checked' })
  await ui.unmount()
  expect(await done($)).toMatch(/^Safe to close/)
})

test('the row says working during a turn, and names git when git fails', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await done($)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(await shows($, /^working$/)).toBe(true)
  git.isBroken = true
  await done($)
  expect(await shows($, /^could not read git$/)).toBe(true)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  expect(await shows($, /^working$/)).toBe(true)
})

test('/done all reads what each session left, and an edit marks it old', async ($, on) => {
  const { git } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  const me = { sessionId: 'me', hostSessionId: 'local_1', name: 'Mine', status: 'idle', statusUpdatedAt: 1_700_000_000_000 }
  git.sessions = [me]
  await start($)
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'r', ask: 'Ship it?' } as any)
  expect(await done($, 'all')).toBe('1 session open on this machine\n\nNeeds you:\n- Mine (this one): Ship it? · Safe to close')
  await say($, 'yes')
  expect(await done($, 'all')).toBe('1 session open on this machine\n\nSafe to close:\n- Mine (this one)')
  // It dies in the middle of a turn: another session is told so, not its last answer.
  await $.tool.call({ tool: 'Bash', command: 'sed -i s/1/2/ a.ts' })
  Object.assign(git, { id: 'other', sessions: [] })
  expect(await done($, 'all')).toBe('0 sessions open on this machine\n\nNot running, work left:\n- Mine: stopped in the middle of a turn (1 min ago)')
  // Had it finished the turn, its answer would stand.
  Object.assign(git, { id: 'me', sessions: [me] })
  await done($)
  Object.assign(git, { id: 'other', sessions: [] })
  expect(await done($, 'all')).toBe('0 sessions open on this machine\n\n1 session not running and safe to close.')
})

test('/done all asks git again about a session that ended, and a headless run leaves nothing', async ($, on) => {
  const { git } = engine(on)
  git.sessions = [{ sessionId: 'me', hostSessionId: 'local_1', name: 'Mine', status: 'idle', statusUpdatedAt: 0 }]
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  Object.assign(git, { id: 'headless', sessions: [{ sessionId: 'headless', entrypoint: 'sdk-cli', name: 'x', status: 'idle' }] })
  expect(await done($, 'all')).toMatch(/^0 sessions open[\s\S]*Mine: 1 not committed/)
  Object.assign(git, { dirty: '', log: '\x01abc 1700000001\n\na.ts\n', id: 'third', sessions: [] })
  expect(await done($, 'all')).toBe('0 sessions open on this machine\n\n1 session not running and safe to close.')
})

/** Lets the waits between tries pass until the job is done. */
async function through<T>(clock: any, job: Promise<T>): Promise<T> {
  let isOver = false
  const end = job.finally(() => { isOver = true })
  for (let i = 0; i < 40 && !isOver; i += 1) await clock.advance(1_500)
  return end
}

test('when the owner list fails, nothing is called safe or clean, and git is not blamed', async ($, on) => {
  const { git, clock } = engine(on)
  Object.assign(git, { remote: PKRR, listCode: 1 })
  await through(clock, start($))
  expect(await through(clock, done($))).toBe('Could not see what this session left running, so I cannot say.')
  expect(await shows($, /^could not see what is running$/)).toBe(true)
  expect(await through(clock, done($, 'clean'))).toMatch(/^Could not ask what this session owns/)
  expect(await done($, 'claen')).toBe('Only /done, /done ticket, /done clean, /done all, /done #1 (a number from /done all) or /done log.')
})

test('an owner list that fails once is asked again', async ($, on) => {
  const { git, clock } = engine(on)
  git.remote = PKRR
  await through(clock, start($))
  Object.assign(git, { listCode: 1, listFails: 2 })
  expect(await through(clock, done($))).toMatch(/^Safe to close/)
  expect(git.listFails < 0).toBe(true)
})

const say = ($: any, text: string, origin: object = { kind: 'sdk' }) => $.prompt.submit({ text, wait: false, origin })

test('asked whether we can close, Claude is handed what was found; any other message carries it once', async ($, on) => {
  const { git } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  const asked = await say($, 'can we close this session?')
  expect(asked.text).toBe('can we close this session?')
  expect(asked.context?.length).toBe(1)
  expect(asked.context?.[0]).toMatch(/1 not committed\nNot committed:\n- a\.ts/)
  expect(asked.context?.[0]).toMatch(/"Don't close yet" is a no/)
  expect((await say($, 'fix the button')).context?.[0]).toMatch(/^donedone holds this session open: 1 not committed\.[^\n]*\n- a\.ts \(not committed\)\nThe line/)
  expect((await say($, 'and the label')).context).toBe(undefined)
  // What only runs is not for Claude's word to settle, so there is nothing to tell it.
  git.dirty = ''
  git.bash = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: '/tmp/b1' }
  await $.tool.call({ tool: 'Bash', command: 'node tools/gate.mjs', description: 'the gate' })
  expect(await done($)).toMatch(/^Don't close yet: 1 running/)
  expect((await say($, 'and the icon')).context).toBe(undefined)
  // Another session asking is not the person asking.
  expect((await say($, 'can we close this session?', { kind: 'peer' })).context).toBe(undefined)
  // With no answer to give, the message goes through as typed.
  git.isBroken = true
  expect((await say($, 'can we close this session?')).context).toBe(undefined)
})

test('a slow remote does not hold the message', async ($, on) => {
  const { git, clock } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  await start($)
  await done($)
  git.wait = new Promise<void>(() => {})
  const sent = say($, 'can we close this session?')
  await clock.advance(8_000)
  expect((await sent).context).toBe(undefined)
})

const QUIET = { tasks: [], timers: 0, leftovers: [] }
const LEFT = { files: 1, uncommitted: [], stashed: [], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], shippedIn: null, waiting: [], isLocal: false, isServer: false, others: [] } as any

test('the button is the first step left, and never one a person must settle', () => {
  const label = (o: object, r: object = {}) => nextStep({ ...LEFT, ...o }, { ...QUIET, ...r })?.label ?? null
  expect(nextStep(null, { ...QUIET, leftovers: ['x'] })).toBe(null)
  expect(label({})).toBe(null)
  expect(label({ uncommitted: ['a'], unpushed: ['b'], unmerged: ['c'] })).toBe('Commit and push')
  expect(label({ uncommitted: ['a'], isLocal: true })).toBe('Commit')
  expect(label({ unpushed: ['b'], unmerged: ['c'] }, { leftovers: ['x'] })).toBe('Push')
  expect(label({ unmerged: ['c'] })).toBe('Merge')
  expect(label({}, { leftovers: ['x'] })).toBe('Clean up')
  // A worktree may hold the stash, a waiting update is a release, and unseen work is for the person to look at.
  expect(label({ stashed: ['a'] }, { leftovers: ['x'] })).toBe(null)
  expect(label({ waiting: ['a'] })).toBe(null)
  expect(label({ others: ['a'] })).toBe(null)
})

test('pressing the button asks Claude for that step once, as the person, and is gone while a turn runs', async ($, on) => {
  const { git } = engine(on)
  const sent: any[] = []
  on('prompt.submit', (_: unknown, e: any) => { sent.push(e); return { text: e.text } })
  await start($)
  const button = async (isWorking: boolean, surface: any = 'desktop') => {
    const ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, isWorking } })
    const found = await ui.find({ type: 'Button', key: 'finish' })
    await ui.unmount()
    return found !== undefined
  }
  expect(await button(false)).toBe(false)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  // Not before the turn ends and git has answered.
  expect(await button(false)).toBe(false)
  await done($)
  for (const surface of SURFACES) expect(await button(false, surface)).toBe(true)
  expect(await button(true)).toBe(false)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'finish' })
  await ui.unmount()
  expect(sent.length).toBe(1)
  expect(sent[0].text).toMatch(/^Commit and push the work this session left, and nothing else\. Not committed: "a\.ts"\. Follow this project's own rules/)
})

test('the button for the next step ends the row, whatever stands before it', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const boxes = await ui.findAll({ type: 'Box' })
    const holds = (n: any, key: string): boolean => n?.props?.key === key || n?.key === key || [n?.children ?? []].flat().some((c: any) => holds(c, key))
    const row = boxes.filter((b: any) => holds(b, 'finish') && b.children.length > 1).at(-1) as any
    const at = row.children.findIndex((c: any) => holds(c, 'finish'))
    expect(row.children[at - 1].props.flexGrow).toBe(1)
    await ui.unmount()
  }
})

test('the app draws icons where the terminal keeps words', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  const drawn = async (surface: any) => {
    const ui = await $.ui.mount({ ...BAND, surface })
    const svg = await ui.find({ type: 'Svg' })
    await ui.unmount()
    return svg !== undefined
  }
  expect(await drawn('desktop')).toBe(true)
  expect(await drawn('terminal')).toBe(false)
  expect(await shows($, /^Don't close yet: 1 not committed$/)).toBe(true)
})

test('the "Left for you" line is read in the shapes it is written in', () => {
  const three = '* Safe to close this session: yes.\n* Still running, unmerged or uncommitted from this session: nothing.\n* Left for you: '
  expect(leftForYou(`${three}archive this session, and look at the new names on your phone when you next play.`)).toBe('Look at the new names on your phone when you next play')
  for (const none of ['nothing.', 'Nothing left, all on main.', 'none', 'archive this session.', 'archive it', 'archive this session, or say "archive it" and I will.']) expect(leftForYou(three + none)).toBe(null)
  expect(leftForYou(`${three}nothing but the App Store reply`)).toBe('Nothing but the App Store reply')
  expect(leftForYou('**Left for you:** run [the build](docs/a.md)')).toBe('Run the build')
  expect(leftForYou('**Left for you**: run `x`')).toBe('Run x')
  expect(leftForYou('Left for you:\n\n1. Sign in to Expo.\n2. More')).toBe('Sign in to Expo (and 1 more)')
  expect(leftForYou('I left it for you to read: it is long')).toBe(null)
  expect(leftForYou('')).toBe(null)
  expect(leftList('Pushed.')).toBe(null)
  expect(leftList('Left for you: nothing.')).toEqual([])
  expect(leftList('Left for you: two things:\n\n- One.\n\n- Two\n\nThe rest is done.\n- Not this')).toEqual(['One', 'Two'])
})

test('the row says what is left for the person until they write again', async ($, on) => {
  engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  await start($)
  await done($)
  await $.turn.complete({ reason: 'answer', answer: '- Left for you: archive it, and check the names.' } as any)
  await done($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await has(ui, 'Text', /^(For you: )?Check the names$/)).toBe(true)
    await ui.unmount()
  }
  await say($, 'thanks')
  expect(await shows($, /Check the names/)).toBe(false)
})

test('the row shows only the step the work has come to, and the rest under the pointer', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  const texts = async (surface: any) => {
    const ui = await $.ui.mount({ ...BAND, surface })
    const all = [await has(ui, 'Text', /^Don't close yet: 1 not committed$/), await has(ui, 'Text', /^Pushed$/), await has(ui, 'Text', /^Merged$/)]
    await ui.unmount()
    return all
  }
  expect(await texts('desktop')).toEqual([true, true, true])
  expect(await texts('terminal')).toEqual([true, false, false])
  expect(await texts('mobile')).toEqual([true, false, false])
})

test('the one step shown is where the work is stuck, else the last it made', () => {
  const v = { files: 3, uncommitted: [], stashed: [], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], shippedIn: null, waiting: [], isLocal: false, isServer: false, others: [] } as any
  const at = (kind: any, text: string, over: object) => {
    const w = whereAt({ kind, text }, { ...v, ...over })
    return [w.at?.name, w.at?.state, w.word, w.more.join('|')]
  }
  expect(at('safe', 'Safe to close · 3 files pushed', {})).toEqual(['Merged', 'done', 'Merged', ''])
  expect(at('safe', 'Safe to close · 3 files pushed · ota-1.2.3 · server publish?', { shippedIn: 'ota-1.2.3' })).toEqual(['On phones', 'done', '1.2.3', 'server publish?'])
  expect(at('safe', 'Safe to close · 3 files pushed · no OTA yet', { waiting: ['a'] })).toEqual(['On phones', 'stuck', 'No OTA yet', ''])
  expect(at('open', '1 not pushed · 2 not merged · 1 running', { unpushed: ['a'], unmerged: ['b', 'c'] })).toEqual(['Pushed', 'stuck', '', '1 running'])
  expect(at('unsure', 'Not sure: 3 commits I could not trace, 1 file changed by something else · 3 files pushed', {})).toEqual([undefined, undefined, '', ''])
  expect(at('safe', 'Safe to close', { files: 0 })).toEqual([undefined, undefined, '', ''])
})

test('a file another session wrote is not counted while it holds just what that session left', async ($, on) => {
  const { git } = engine(on, 0, {
    'session:them': { at: 1_700_000_000_000, root: '/repo', name: 'Device testing', verdict: null, open: [] },
    'claims:them': { at: 1_700_000_000_000, files: { '/repo\0doc.md': 'h1', '/repo\0since.md': 'h0', '/else\0there.md': 'h1', '/repo\0gone.md': '' } },
    'claims:me': { at: 1_700_000_000_000, files: { '/repo\0own.md': 'h1' } },
  })
  await start($)
  git.dirty = '?? doc.md\0'
  expect(await done($)).toMatch(/^Safe to close[^\n]*\nBeing worked on by another session, nothing to do here:\n- doc\.md \(Device testing\)/)
  const pane = await $.ui.mount({ ...PANEL, surface: 'desktop' })
  expect(await has(pane, 'Text', /^Another session is on it/)).toBe(true)
  await pane.unmount()
  // Changed since, claimed in another checkout, or claimed only by this session, which wrote it then and not now.
  for (const f of ['since.md', 'there.md', 'own.md']) {
    git.dirty = `?? ${f}\0`
    expect(await done($)).toMatch(/^Seems safe: 1 file changed by something else/)
  }
  // The reason stands in the row, without the pointer over it.
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await has(ui, 'Text', /^Seems safe: 1 file changed by something else$/)).toBe(true)
    await ui.unmount()
  }
  git.dirty = '?? gone.md\0'
  git.hash = ''
  expect(await done($)).toMatch(/^Seems safe/)
})

test('an edit leaves what the file held then, for the other sessions', async ($, on) => {
  const { git } = engine(on)
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/mine.ts', content: '1' })
  git.hash = 'h2'
  await $.tool.call({ tool: 'Edit', file_path: '/repo/mine.ts', old_string: '1', new_string: '2' })
  await done($)
  expect(git.kept['claims:me'].files).toEqual({ '/repo\0mine.ts': 'h2' })
})

test('a box that only asks to close leaves the person nothing more to do', () => {
  for (const q of ['Archive this session?', 'Can we close this session now?', 'Close it?', '']) expect(askForYou(q)).toBe(null)
  for (const q of ['Release donedone 0.21.0?', 'Close the old PR?', 'Archive this session and delete the copy?']) expect(askForYou(q)).toBe(q)
})

test('only a plain yes counts as Claude saying this session can close', () => {
  for (const yes of ['* Safe to close this session: yes.', '- **Safe to close this session:** yes.', 'Done.\n\nSafe to close: **Yes**']) expect(saysClosed(yes)).toBe(true)
  for (const yes of ['1. **Safe to close this session:** yes.', '**Safe to close this session?** Yes.', '1. Safe to close the session: yes.']) expect(saysClosed(yes)).toBe(true)
  // Said by Claude in a real trial, over a file nobody had saved.
  for (const no of ['though `a.txt` will stay uncommitted in the scratchpad, which routine cleanup can clear.', 'apart from b.txt', 'leaving b.txt uncommitted', 'assuming the push lands']) expect(saysClosed(`Safe to close this session: yes, ${no}`)).toBe(false)
  for (const no of ['Safe to close this session: yes. b.txt is not committed.', '> Safe to close this session: yes.', 'Write this:\n```\nSafe to close this session: yes.\n```\nwhen done']) expect(saysClosed(no)).toBe(false)
  for (const no of ['', 'Safe to close this session: no.', 'Safe to close this session: yes, once CI is green.', 'Safe to close this session: yes, but push first', 'I would say it is safe to close: yes', '- Safe to close this session: yes.\n- Safe to close this session: no.']) expect(saysClosed(no)).toBe(false)
  for (const again of ['yes, you can close this session.', 'yes, this session can close', 'yes, this session is safe to archive.', 'yes, this session can be archived.']) expect(saysClosed(`Safe to close: ${again}`)).toBe(true)
  for (const more of ['yes, you can close this session. One file stays uncommitted.', 'yes, you can close this session once it is pushed', 'yes, this session can close, but a.txt is not saved']) expect(saysClosed(`Safe to close: ${more}`)).toBe(false)
})

test('a yes from Claude settles what it was handed, and nothing else', async ($, on) => {
  const { git } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  const YES = '* Safe to close this session: yes.\n* Left for you: archive this session, or say "archive it" and I will.'
  const says = async (answer: string) => { await $.turn.complete({ reason: 'answer', answer } as any); return done($) }
  const unseen = () => $.tool.call({ tool: 'Bash', command: 'cd "$D" && git commit -qam x' })
  await start($)
  await unseen()
  git.dirty = '?? other.ts\0'
  // Not asked, so it was handed nothing to look into.
  expect(await says(YES)).toMatch(/^Not sure/)
  await say($, 'can we close this session?')
  expect(await says('* Safe to close this session: no.')).toMatch(/^Not sure/)
  // The no ended that turn.
  expect(await says(YES)).toMatch(/^Not sure/)
  await say($, 'can we close this session?')
  expect(await says(YES)).toMatch(/^Safe to close\n/)
  expect(await shows($, /^Safe to close$/)).toBe(true)
  // Made during the turn that answers: not what Claude looked into.
  await unseen()
  git.hash = 'h3'
  await say($, 'can we close this session?')
  await unseen()
  git.hash = 'h2'
  expect(await says(YES)).toMatch(/^Not sure: 1 commit I could not trace, 1 file changed by something else/)
  await done($)
})

test('open files Claude looked at and found nothing to keep in stop holding the row, until they change', async ($, on) => {
  const { git, clock } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  const YES = 'Safe to close this session: yes.'
  const says = async (answer: string) => { await $.turn.complete({ reason: 'answer', answer } as any); return done($) }
  const write = async () => { await clock.advance(5); return $.tool.call({ tool: 'Write', file_path: '/repo/new.ts', content: '1' }) }
  await start($)
  git.hash = 'h1'
  await write()
  git.dirty = '?? new.ts\0'
  // Written in the turn that says it, so Claude was handed nothing.
  expect(await says(YES)).toMatch(/^Don't close yet: 1 not committed/)
  await say($, 'can we close this session?')
  expect(await says('Safe to close this session: no.')).toMatch(/^Don't close yet: 1 not committed/)
  await say($, 'can we close this session?')
  expect(await says(YES)).toBe('Safe to close · 1 file left as is\nNot on the main branch. Claude checked these and found nothing to keep:\n- new.ts')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect([await has(ui, 'Text', /^Safe to close$/), await has(ui, 'Button', /^Commit/)]).toEqual([true, false])
    await ui.unmount()
  }
  // Changed behind its back, or edited again: a new question.
  git.hash = 'h2'
  expect(await done($)).toMatch(/^Don't close yet: 1 not committed/)
  git.hash = 'h1'
  await write()
  expect(await done($)).toMatch(/^Don't close yet: 1 not committed/)
  // Edited during the turn that answers: not what Claude was handed.
  await say($, 'can we close this session?')
  await write()
  expect(await says(YES)).toMatch(/^Don't close yet: 1 not committed/)
  // Said at the end of any turn that began with it open, not only when asked.
  await say($, 'release it')
  expect(await says('Released.\n* **Safe to close this session:** yes.')).toMatch(/^Safe to close/)
  await write()
  await done($)
  // The Commit button's turn may find there is nothing to commit.
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'finish' })
  await ui.unmount()
  expect(await says(YES)).toMatch(/^Safe to close/)
  // Something running is never Claude's to wave through.
  await write()
  git.bash = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: '/tmp/b1' }
  await $.tool.call({ tool: 'Bash', command: 'node tools/gate.mjs', description: 'the gate' })
  await say($, 'can we close this session?')
  expect(await says(YES)).toMatch(/^Don't close yet: 1 running/)
  // The last settling runs behind the end of the turn.
  await done($)
})

test('a commit in a temporary copy already gone asks nothing; one anywhere else does', async ($, on) => {
  const { git } = engine(on)
  await start($)
  git.gone = '/private/tmp/x/seed'
  await $.tool.call({ tool: 'Bash', command: 'cd /private/tmp/x && git init -q seed && cd seed && git commit -qm base && rm -rf ../seed' })
  expect(await done($)).toBe('Safe to close')
  git.gone = '/work/seed'
  await $.tool.call({ tool: 'Bash', command: 'cd /work/seed && git commit -qm base' })
  expect(await done($)).toMatch(/^Not sure: 1 commit I could not trace/)
})

test('an unsure row is settled by one press on the row itself, on every surface', async ($, on) => {
  engine(on)
  await start($)
  for (const surface of SURFACES) {
    await $.tool.call({ tool: 'Bash', command: 'cd "$D" && git commit -qam x' })
    expect(await done($)).toMatch(/^Not sure/)
    const busy = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, isWorking: true } })
    expect(await has(busy, 'Button', /^I checked$/)).toBe(false)
    await busy.unmount()
    const ui = await $.ui.mount({ ...BAND, surface })
    // The words are cut before a button is, and nothing else stands beside the two.
    const words = await ui.find({ type: 'Text', text: /^1 commit to check$/ })
    expect(words?.props.wrap).toBe('truncate-end')
    expect(await has(ui, 'Text', /^Merged$|^For you/)).toBe(false)
    await ui.press({ key: 'checked' })
    await ui.unmount()
    expect(await shows($, /^Safe to close$/)).toBe(true)
    const after = await $.ui.mount({ ...BAND, surface })
    expect((await after.find({ type: 'Button', key: 'checked' })) === undefined).toBe(true)
    await after.unmount()
  }
})

test('"Check for me" hands Claude the commands behind the question, and its yes settles the row', async ($, on) => {
  engine(on)
  const sent: any[] = []
  on('prompt.submit', (_: unknown, e: any) => { sent.push(e); return { text: e.text } })
  await start($)
  const press = async (surface: any, spec: object = BAND) => {
    const ui = await $.ui.mount({ ...spec, surface } as any)
    await ui.press({ key: 'look' })
    await ui.unmount()
  }
  const places: Array<[any, object]> = [...SURFACES.map(s => [s, BAND] as [any, object]), ['desktop', PANEL]]
  for (const [surface, spec] of places) {
    await $.tool.call({ tool: 'Bash', command: 'cd "$WORK" &&  git commit -qam x' })
    await $.tool.call({ tool: 'Bash', command: 'cd "$OTHER" && git commit -qam y' })
    await done($)
    const panel = await $.ui.mount({ ...PANEL, surface: 'desktop' })
    for (const command of [/cd "\$WORK" && git commit -qam x/, /cd "\$OTHER" && git commit -qam y/]) expect(await has(panel, 'Text', command)).toBe(true)
    // Spelled out on the panel's buttons; on the app's row the words show only under the pointer.
    for (const [ui, isRow] of [[panel, false], [await $.ui.mount({ ...BAND, surface: 'desktop' }), true]] as const) {
      for (const label of [/^Check for me$/, /^I checked$/]) {
        const words = await ui.find({ type: 'Text', text: label })
        expect(words?.props.size).toBe(isRow ? 'footnote' : undefined)
        expect(await has(ui, 'Button', label)).toBe(true)
      }
      await ui.unmount()
    }
    await press(surface, spec)
    await $.turn.complete({ reason: 'answer', answer: 'One is open.\nSafe to close this session: no.' } as any)
    expect(await done($)).toMatch(/^Not sure/)
    await press(surface, spec)
    expect(sent.at(-1).text).toMatch(/^Check what the donedone row is unsure about[\s\S]*- \S+Z cd "\$WORK" && git commit -qam x\n[\s\S]*projects\/\*\/me\.jsonl/)
    await $.turn.complete({ reason: 'answer', answer: 'A test copy.\nSafe to close this session: yes.' } as any)
    expect(await done($)).toBe('Safe to close\nThe work I did not see was checked.')
  }
  // The last settling runs behind the end of the turn.
  await done($)
  expect(sent.length).toBe(places.length * 2)
  // The findings are in the message already, so none are handed over a second time.
  expect(sent.every(e => e.context === undefined)).toBe(true)
})

test('"Check for me" hands over the commits in folders that are gone, and asks for a search when it cannot read them', async ($, on) => {
  const { git, clock } = engine(on)
  const sent: string[] = []
  on('prompt.submit', (_: unknown, e: any) => { sent.push(e.text); return { text: e.text } })
  await start($)
  const press = async (command = 'cd "$WORK" && git commit -qam x') => {
    await $.tool.call({ tool: 'Bash', command })
    await done($)
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    await ui.press({ key: 'look' })
    await ui.unmount()
    await $.turn.complete({ reason: 'answer', answer: 'Safe to close this session: no.' } as any)
    await done($)
    return sent.at(-1)
  }
  const isRead = () => git.ran.some(r => r.startsWith('grep '))
  const SEARCHES = /For any it has no command for, search this session's transcript/
  // Only a file something else changed: there is no commit to look for.
  git.dirty = '?? b.ts\0'
  expect(await press('ls')).toMatch(/b\.ts/)
  expect(isRead()).toBe(false)
  git.dirty = ''
  git.transcript = '/t.jsonl'
  expect(await press()).toMatch(SEARCHES)
  git.gone = '/private/tmp/s/scratchpad/w'
  git.found = JSON.stringify({ timestamp: '2026-12-26T10:00:00.000Z', cwd: '/repo', message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'cd /private/tmp/s/scratchpad/w && git commit -qm trial' } }] } })
  const text = await press()
  expect(text).toMatch(/The scratchpad is \/private\/tmp\/s\/scratchpad\nscratchpad\/w \(temporary, [^)]+\): 1 commit command\n  - 2026-12-26T10:00Z git commit -qm trial\n/)
  expect(text).not.toMatch(SEARCHES)
  expect(git.ran.some(r => r.startsWith('grep -a -E ') && r.endsWith(' /t.jsonl'))).toBe(true)
  // Part of the list would pass for all of it.
  git.isCut = true
  expect(await press()).toMatch(SEARCHES)
  git.isCut = false
  git.isStuck = true
  const waits = press()
  for (let i = 0; i < 20; i++) await clock.advance(1_000)
  expect(await waits).toMatch(SEARCHES)
})

test('a note names five at most, only when something new holds the row, and a yes settles only those', async ($, on) => {
  const { git, clock } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  const write = async (n: number) => { await clock.advance(5); await $.tool.call({ tool: 'Write', file_path: `/repo/f${n}.ts`, content: '1' }) }
  const dirty = (n: number) => { git.dirty = Array.from({ length: n }, (_, i) => `?? f${i}.ts\0`).join('') }
  await start($)
  for (let i = 0; i < 7; i += 1) await write(i)
  dirty(7)
  await done($)
  const note = (await say($, 'fix the button')).context?.[0] as string
  expect(note).toMatch(/7 not committed[^\n]*\n(- f\d\.ts \(not committed\)\n){5}- and 2 more\n/)
  expect(note.length < 700).toBe(true)
  await done($)
  expect((await say($, 'and the label')).context).toBe(undefined)
  // One fewer is nothing new.
  git.dirty = git.dirty.replace('?? f6.ts\0', '')
  await done($)
  expect((await say($, 'and the icon')).context).toBe(undefined)
  await $.turn.complete({ reason: 'answer', answer: 'Safe to close this session: yes.' } as any)
  expect(await done($)).toMatch(/^Don't close yet: 1 not committed\nNot committed:\n- f5\.ts/)
  // Lets what the turn's end began run out.
  await done($)
})

test('each "Safe to close" is kept once, with what it rests on', async ($, on) => {
  const { git } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  git.sessions = [{ sessionId: 'me', entrypoint: 'cli', name: 'Mine', status: 'idle', statusUpdatedAt: 1 }]
  expect(await done($, 'log')).toMatch(/^No "Safe to close" recorded yet/)
  await start($)
  await done($)
  await done($)
  expect(git.kept['safe:me'].map((s: any) => [s.text, s.by, s.settled])).toEqual([['Safe to close', 'git', []]])
  await $.tool.call({ tool: 'Write', file_path: '/repo/new.ts', content: '1' })
  git.dirty = '?? new.ts\0'
  await done($)
  expect(git.kept['safe:me'].length).toBe(1)
  await say($, 'can we close this session?')
  await $.turn.complete({ reason: 'answer', answer: 'Safe to close this session: yes.' } as any)
  await done($)
  expect(git.kept['safe:me'].slice(1).map((s: any) => [s.by, s.settled, s.files])).toEqual([['claude', ['new.ts'], ['/repo/new.ts']]])
  expect(await done($, 'log')).toMatch(/2 "Safe to close"s recorded, 1 of them[\s\S]*Mine: Safe to close, from git\n- .*Mine: Safe to close · 1 file left as is, on Claude's yes\n  - new\.ts$/)
})

test('a file named for one reason is not settled by a yes once the reason is another', async ($, on) => {
  const { git, clock } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  await clock.advance(5)
  git.dirty = '?? a.ts\0'
  await done($)
  expect((await say($, 'fix the button')).context?.[0]).toMatch(/- a\.ts \(not committed\)/)
  // Committed, and then the commit is gone: the same file, but not what Claude was asked to look at.
  git.dirty = ''
  git.log = '\x01abc 1700000001 1700000001\n\na.ts\n'
  await $.tool.call({ tool: 'Bash', command: 'git commit -qam x' })
  await done($)
  git.log = ''
  expect(await done($)).toMatch(/dropped commit/)
  expect((await say($, 'and the label')).context?.[0]).toMatch(/- a\.ts \(in a dropped commit\)/)
  await done($)
})

test('a yes settles neither of two files with one path in two folders', async ($, on) => {
  const { git } = engine(on)
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  await start($)
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  await $.tool.call({ tool: 'Write', file_path: '/other/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  await say($, 'fix the button')
  await $.turn.complete({ reason: 'answer', answer: 'Safe to close this session: yes.' } as any)
  expect(await done($)).toMatch(/^Don't close yet: 2 not committed/)
  await done($)
})

test('what a closing message leaves is kept past the session, counted on a safe row, and gone on Done', async ($, on) => {
  const DAY = 86_400_000, NOW = 1_700_000_000_000
  const { git, clock } = engine(on, 0, {
    'left:old': { at: NOW - 1 * DAY, name: 'Sounds', items: ['Listen to one hand', 'Publish the module'] },
    'left:again': { at: NOW - 3 * DAY, name: 'Sounds', items: ['Listen to one hand'] },
    'left:stale': { at: NOW - 3 * DAY, name: 'Older', items: ['Read the count'] },
    'left:gone': { at: NOW - 31 * DAY, name: 'Oldest', items: ['Nobody wants this'] },
    'left:open': { at: NOW, name: 'Open', items: ['Its own row has this'] },
  })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const me = { sessionId: 'me', entrypoint: 'cli', name: 'Mine', status: 'idle', statusUpdatedAt: 1 }
  git.sessions = [me, { ...me, sessionId: 'open', name: 'Open' }]
  await start($)
  await done($)
  for (const surface of SURFACES) {
    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.find({ type: 'Text', text: /^2 left for you by closed sessions$/ })) === undefined).toBe(false)
    await band.unmount()
  }
  // Work open here comes first.
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  const held = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await held.find({ type: 'Text', text: /closed sessions/ })).toBe(undefined)
  await held.unmount()
  const all = await done($, 'all')
  expect(all).toMatch(/Left for you by closed sessions \(\/done #1 clears that one\):\n- #1 Listen to one hand \(Sounds, 24 h ago\)\n- #2 Publish the module \(Sounds, 24 h ago\)\n- #3 Read the count \(Older, 3 days ago\)\n\n/)
  expect(/Nobody wants|Its own row/.test(all)).toBe(false)
  const row = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await row.press({ key: 'open' })
  await row.unmount()
  const PANE = { plugin: 'donedone', component: 'Pane', requestId: 'donedone', surface: 'desktop', props: { title: 'donedone', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } } as any
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'did-0' })
  await pane.unmount()
  const after = await done($, 'all')
  expect([/Listen to one hand/.test(after), /Publish the module/.test(after)]).toEqual([false, true])
  // This session's own: kept through a message that does not speak of it, gone once nothing is left.
  const end = async (answer: string) => { await $.turn.complete({ reason: 'answer', answer } as any); await done($); await done($) }
  await end('Left for you:\n- Try it on a phone.\n- Approve the text')
  expect(git.kept['left:me'].items).toEqual(['Try it on a phone', 'Approve the text'])
  await end('Pushed.')
  git.sessions = []
  expect(await done($, 'all')).toMatch(/- #\d+ Approve the text \(Mine/)
  await end('Left for you: nothing.')
  expect(/Approve the text/.test(await done($, 'all'))).toBe(false)
})

test('work in an open pull request is safe to leave, and says it is still to be merged', async ($, on) => {
  const row = 'Safe to close · 2 files pushed · PR #7 still open'
  const v = { ...LEFT, files: 2, inPr: [{ rel: 'a', pr: 7 }, { rel: 'b', pr: 7 }] }
  const w = whereAt({ kind: 'safe', text: row }, v)
  expect([w.first, w.at?.name, w.at?.state, w.word, w.more]).toEqual(['Safe to close', 'Merged', 'stuck', 'PR #7 still open', []])
  expect(nextStep(v, QUIET)?.label).toBe('Merge')
  expect(nextStep(v, { ...QUIET, leftovers: ['x'] })?.label).toBe('Clean up')
})

const LIST = '## Acceptance\n- [x] the row is drawn\n- [ ] the test passes\n'
const CLAIM = 'gh issue edit 5 --repo o/r --add-assignee @me'
/** A GitHub repository with ticket 5, and the desktop app's session tools holding one title. */
function tracker(on: any, turns = 0, stored: Record<string, unknown> = {}) {
  const made = engine(on, turns, stored)
  made.git.remote = 'git@github.com:o/r.git'
  made.git.issues = { 5: { title: 'Fix the row', body: LIST }, 6: { title: 'A pull', body: '', isPr: true }, 7: { title: 'Old', body: LIST, state: 'closed' }, 8: { title: 'Other', body: '' } }
  const app = { title: 'Something', mark: ' (auto-generated title)', set: [] as string[] }
  on('mcp.call', (_: unknown, e: any) => {
    const isSet = JSON.stringify(e).includes('set_session_title')
    if (isSet) { app.title = /"title":"([^"]*)"/.exec(JSON.stringify(e))?.[1] ?? ''; app.mark = ' (title set by an agent)'; app.set.push(app.title) }
    return { value: { content: [{ type: 'text', text: JSON.stringify({ title: app.title, label: `"${app.title}"${app.mark}, folder /repo` }) }], isError: false } }
  })
  on('tool.register', (_: unknown, e: any) => ({ value: { name: `mcp__donedone__${e.name}` } }))
  on('prompt.submit', (_: unknown, e: any) => { sent.push(e.text); return { text: e.text, context: e.context } })
  const sent: string[] = []
  const judge = { asked: [] as any[], says: null as object | null, isSlow: false, free: () => undefined as unknown }
  on('model.complete', async (_: unknown, e: any) => {
    judge.asked.push(e)
    if (judge.isSlow) await new Promise(ok => { judge.free = () => ok(undefined) })
    return judge.says === null ? { value: { isAnswered: false, reason: 'api-error' } } : { value: { isAnswered: true, text: JSON.stringify(judge.says), usage: {} } }
  })
  return { ...made, app, sent, judge }
}
const claim = ($: any, command = CLAIM, more: object = {}) => $.tool.call({ tool: 'Bash', command, description: 'take it', ...more })
const settle = async () => { for (let i = 0; i < 200; i += 1) await Promise.resolve() }

test('taking a ticket links it, names the session after it and hands Claude its list once', async ($, on) => {
  const { git, app } = tracker(on)
  git.bash = { stdout: '', stderr: '', interrupted: false }
  await start($)
  const ran = await claim($) as any
  expect(ran.context?.length).toBe(1)
  expect(ran.context[0]).toMatch(/o\/r#5 "Fix the row": 1 of 2 done\n1\. \[x\] the row is drawn\n2\. \[ \] the test passes/)
  expect(await done($)).toMatch(/^Safe to close\n\nTicket o\/r#5/)
  expect(app.set).toEqual(['#5 Fix the row'])
  expect((await say($, 'go on')).context).toBe(undefined)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /^#5 1 of 2 done$/ })) === undefined).toBe(false)
    expect((await ui.find({ type: 'Text', text: /^Safe to close/ })) === undefined).toBe(false)
    expect((await ui.find({ type: 'Button', key: 'check' })) === undefined).toBe(false)
    await ui.unmount()
  }
  // Someone changed the list, so it is news again.
  git.issues![5].body = `${LIST}- [ ] one more\n`
  await done($)
  expect((await say($, 'go on')).context?.[0]).toMatch(/3\. \[ \] one more/)
  await claim($, 'gh issue edit 5 --repo o/r --remove-assignee @me')
  expect(await done($)).toBe('Safe to close')
})

test('a title the person wrote is never replaced', async ($, on) => {
  const { app } = tracker(on)
  app.title = 'My own name'
  app.mark = ''
  await start($)
  await done($, 'ticket 5')
  await done($)
  await settle()
  expect(app.set).toEqual([])
})

test('an agent, a failed claim, a pull request and a closed ticket link nothing', async ($, on) => {
  const { git } = tracker(on)
  await start($)
  await claim($, CLAIM, { agentId: 'a1' })
  git.isFailed = true
  await claim($)
  git.isFailed = false
  await say($, 'fix #5', { kind: 'peer' })
  await say($, 'fix #6', { kind: 'composer' })
  await say($, 'fix #7', { kind: 'composer' })
  await say($, 'fix #99', { kind: 'composer' })
  await say($, 'is #5 done?', { kind: 'composer' })
  expect(await done($)).toBe('Safe to close')
  expect(await done($, 'ticket 6')).toBe('o/r#6 is a pull request, or there is no such ticket.')
  git.isOffline = true
  await claim($)
  expect(await done($)).toMatch(/Ticket o\/r#5: not read yet/)
  git.isOffline = false
  expect(await done($)).toMatch(/Ticket o\/r#5 "Fix the row": 1 of 2 done/)
})

test('a message or the title links the ticket it names, until the person says none', async ($, on) => {
  const { git } = tracker(on)
  git.sessions = [{ sessionId: 'me', hostSessionId: 'local_1', name: '#8 Other', status: 'idle', statusUpdatedAt: 0 }]
  await start($)
  await settle()
  expect(await done($)).toMatch(/Ticket o\/r#8 "Other": open, no done list/)
  const got = await say($, 'start working on #5', { kind: 'composer' })
  expect(got.context?.[0]).toMatch(/o\/r#5/)
  expect(await done($, 'ticket')).toMatch(/^Ticket o\/r#5.*\n1.*\n2.*\nAlso taken here: #8/)
  expect(await done($, 'ticket none')).toMatch(/^No ticket is followed/)
  git.sessions = [{ ...git.sessions[0], name: '#5 Fix the row' }]
  expect(await done($)).toBe('Safe to close')
})

const TICK_IT = { tool: 'mcp__donedone__tick', item: 2, proof: 'commit abc,\n12 pass' }
test('ticking writes the proof once, and refuses a list that changed', async ($, on) => {
  const { git } = tracker(on)
  await start($)
  const run = (e: object) => ($ as any).tool.run({ ...TICK_IT, ...e })
  const text = (r: any) => JSON.stringify(r)
  expect(text(await run({}))).toMatch(/No ticket is linked/)
  await done($, 'ticket 5')
  expect(text(await run({ proof: ' ' }))).toMatch(/what shows that it is done/)
  // Moved down since it was shown: found by its words.
  git.issues![5].body = '## Acceptance\n- [ ] new first\n- [x] the row is drawn\n- [ ] the test passes\n'
  expect(text(await run({}))).toMatch(/Ticked/)
  expect(git.issues![5].body).toBe('## Acceptance\n- [ ] new first\n- [x] the row is drawn\n- [x] the test passes\n  - Proof: commit abc, 12 pass\n')
  const before = git.issues![5].body
  expect(text(await run({ item: 3 }))).toMatch(/already ticked/)
  // Gone since it was shown.
  git.issues![5].body = before.replace('new first', 'rewritten')
  expect(text(await run({ item: 1 }))).toMatch(/not in the ticket any more/)
  expect(git.issues![5].body).toBe(before.replace('new first', 'rewritten'))
  // Two at once: each reads what the other wrote.
  git.issues![5].body = '## Acceptance\n- [ ] a\n- [ ] b\n'
  await done($)
  await Promise.all([run({ item: 1 }), run({ item: 2 })])
  expect(git.issues![5].body.match(/\[x\]/g)?.length).toBe(2)
})

test('the ticket\'s step waits for the work\'s own, and asks once', async ($, on) => {
  const { git, sent } = tracker(on)
  await start($)
  await done($, 'ticket 5')
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: '1' })
  git.dirty = '?? a.ts\0'
  await done($)
  const press = async (key = 'finish') => { const ui = await $.ui.mount({ ...BAND, surface: 'desktop' }); await ui.press({ key }); await ui.unmount() }
  await press()
  expect(sent.at(-1)).toMatch(/^Commit and push/)
  git.dirty = ''
  await done($)
  await press('check')
  expect(sent.at(-1)).toMatch(/^Go through the done list of ticket o\/r#5/)
  git.issues![5].body = LIST.replace('[ ]', '[x]')
  // Work still running holds the row, and the ticket's step with it.
  git.bash = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: '/tmp/b1' }
  await $.tool.call({ tool: 'Bash', command: 'node tools/gate.mjs', description: 'the gate' })
  expect(await done($)).toMatch(/^Don't close yet: 1 running/)
  const busy = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await busy.find({ type: 'Button', key: 'close' })).toBe(undefined)
  await busy.unmount()
  git.isHeld = false
  await done($)
  await press('close')
  expect(sent.at(-1)).toMatch(/Close it the way this project closes tickets/)
  expect(sent.length).toBe(3)
})

test('a closing question gets both answers, and the ticket never turns a safe row', async ($, on) => {
  tracker(on)
  await start($)
  await done($, 'ticket 5')
  const got = (await say($, 'can we close this session?')).context?.[0] ?? ''
  expect(got).toMatch(/Safe to close/)
  expect(got).toMatch(/1 of 2 done/)
  expect(got).toMatch(/second answer/)
})

test('the panel shows the list, or offers to write a ticket', async ($, on) => {
  const { sent } = tracker(on)
  await start($)
  await done($)
  const PANE = { plugin: 'donedone', component: 'Pane', requestId: 'donedone', props: { title: 'donedone', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} } } as any
  const none = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await none.press({ key: 'create' })
  expect(sent.at(-1)).toMatch(/^Make a GitHub ticket in o\/r/)
  await none.unmount()
  await done($, 'ticket 5')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^the test passes$/ })) === undefined).toBe(false)
    expect((await ui.find({ type: 'Button', key: 'ticket-step' })) === undefined).toBe(false)
    if (surface === 'mobile') { await ui.press({ key: 'sharpen' }); expect(sent.at(-1)).toMatch(/^Settle what done means.*rework its done list/) }
    await ui.unmount()
  }
})

test('a ticket with no done list has Claude settle one with the person, by the grilling skill where there is one', async ($, on) => {
  const { git, sent } = tracker(on)
  let names = ['grilling']
  on('command.list', () => ({ value: names.map(name => ({ name, description: '', source: 'user' })) }))
  await start($)
  const got = await say($, 'fix #8', { kind: 'composer' })
  expect(got.context?.[0]).toMatch(/It has no done list.*\nSettle what done means for ticket o\/r#8.*"grilling" skill/)
  names = []
  await done($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'write' })
  await ui.unmount()
  expect(sent.at(-1)).toMatch(/Ask in rounds/)
  expect(sent.at(-1)).not.toMatch(/grilling/)
  // The loop closes: what they settled is in the ticket, and the plugin follows it.
  git.issues![8].body = LIST
  expect(await done($)).toMatch(/#8 "Other": 1 of 2 done/)
  const next = (await say($, 'go on', { kind: 'composer' })).context?.[0]
  expect(next).toMatch(/1 of 2 done/)
  expect(next).not.toMatch(/Settle what done means/)
  expect(await done($, 'ticket sharpen')).toMatch(/^Asking Claude to settle with you what done means for #8/)
  // Nobody is asked to define a ticket a machine filed.
  git.issues![8] = { title: 'Flag', body: '', labels: ['health-flag'] }
  await done($)
  expect((await say($, 'go on', { kind: 'composer' })).context?.[0]).not.toMatch(/Settle what done means/)
})

const WEAK = { isGood: false, weak: ['"the test passes" names no test'], draft: ['`row.test.ts` passes'], questions: [{ ask: 'Phone too?', recommend: 'Yes' }] }

test('the cheapest model judges a done list, once for each list, and Claude hears only of a weak one', async ($, on) => {
  const { git, judge, sent } = tracker(on)
  judge.says = { isGood: true, weak: [], draft: [], questions: [] }
  await start($)
  expect((await say($, 'fix #5', { kind: 'composer' })).context?.[0]).not.toMatch(/looks weak/)
  expect(judge.asked.map(a => a.model)).toEqual(['haiku'])
  expect(judge.asked[0].prompt).toMatch(/Title: Fix the row[^]*the test passes/)
  // A tick is not a new list.
  git.issues![5].body = LIST.replace('[ ]', '[x]').replace('[x] the row', '[ ] the row')
  await done($)
  await say($, 'go on')
  expect(judge.asked.length).toBe(1)
  judge.says = WEAK
  git.issues![5].body = `${LIST}- [ ] one more\n`.replace('[x]', '[ ]')
  await done($)
  const got = (await say($, 'go on')).context?.[0] ?? ''
  expect(got).toMatch(/looks weak[^]*names no test/)
  expect(got).not.toMatch(/Phone too/)
  expect(judge.asked.length).toBe(2)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'sharpen' })
  await ui.unmount()
  expect(sent.at(-1)).toMatch(/draft item: `row.test.ts` passes[^]*ask: Phone too\? \(recommended: Yes\)/)
  expect(sent.at(-1)).toMatch(/"sonnet"/)
  // Called weak twice, it is the person's to leave.
  for (const [n, isTold] of [[1, true], [2, false]] as const) {
    git.issues![5].body = `${LIST}- [ ] change ${n}\n`
    await done($)
    expect(/looks weak/.test((await say($, 'go on')).context?.[0] ?? '')).toBe(isTold)
  }
})

test('without an answer from the model the ticket works as before, and no other model is asked', async ($, on) => {
  const { judge } = tracker(on)
  await start($)
  const got = (await say($, 'fix #5', { kind: 'composer' })).context?.[0] ?? ''
  expect(got).toMatch(/1 of 2 done/)
  expect(got).not.toMatch(/looks weak/)
  await say($, 'go on')
  expect(judge.asked.every(a => a.model === 'haiku')).toBe(true)
  expect(judge.asked.length).toBe(1)
})

test('a judgment that comes late goes with the next message, once', async ($, on) => {
  const { clock, judge } = tracker(on)
  judge.says = WEAK
  judge.isSlow = true
  await start($)
  const first = say($, 'fix #5', { kind: 'composer' })
  await settle()
  await clock.advance(6_000)
  expect((await first).context?.[0]).not.toMatch(/looks weak/)
  // Asked for again while it is still out, it is the same one call.
  await done($)
  await settle()
  expect(judge.asked.length).toBe(1)
  judge.free()
  await settle()
  expect((await say($, 'go on')).context?.[0]).toMatch(/^The done list of #5 looks weak/)
  expect((await say($, 'go on')).context).toBe(undefined)
  // Kept with the session, it is not paid for again after another ticket.
  judge.isSlow = false
  judge.says = null
  await done($, 'ticket 8')
  await settle()
  await done($, 'ticket 5')
  await settle()
  expect(judge.asked.length).toBe(2)
})

test('what has no list to judge is never sent to a model', async ($, on) => {
  const { git, judge } = tracker(on)
  judge.says = WEAK
  git.issues![9] = { title: 'Flag', body: '', labels: ['health-flag'] }
  git.issues![10] = { title: 'Ready', body: LIST.replace('[ ]', '[x]') }
  await start($)
  for (const n of [7, 9, 10]) { await done($, `ticket ${n}`); await say($, 'go on') }
  expect(judge.asked).toEqual([])
})

test('a judgment is read strictly', () => {
  const t = readTicket(0, JSON.stringify({ title: 'T', state: 'open', body: LIST, isPr: false, labels: [], subs: null }), { repo: 'o/r', number: 1 }, 0) as any
  expect(readReview(t, 'no')).toBe(null)
  expect(readReview(t, '{"isGood":"no"}')).toBe(null)
  // Weak without saying what is weak is no finding.
  expect(readReview(t, '{"isGood":false,"weak":[]}')?.isGood).toBe(true)
  const got = readReview(t, `\`\`\`json\n${JSON.stringify({ isGood: false, weak: Array(9).fill('a\n b'), draft: 'x', questions: [null, ...Array(9).fill({ ask: 'q' })] })}\n\`\`\``)
  expect([got?.weak.length, got?.weak[0], got?.draft, got?.questions.length, got?.questions[0]]).toEqual([3, 'a b', [], 4, { ask: 'q', recommend: '' }])
  expect(reviewPrompt(t, 'x'.repeat(20_000)).length < 8_300).toBe(true)
})

const LEFT_AT = 1_700_000_000_000
const leftBy = (name: string, items: string[], ago = 1) => ({ at: LEFT_AT - ago * 3_600_000, name, items })

test('/done #1 clears that one of a session that left several, as the Done button does', async ($, on) => {
  const { git } = engine(on, 0, { 'left:old': leftBy('Sounds', ['Listen to one hand', 'Publish the module']), 'left:again': leftBy('Sounds', ['Publish the module'], 9), 'left:b': leftBy('Shop', ['Read the count'], 2) })
  await start($)
  await done($, 'all')
  expect(await done($, '#2')).toBe('Cleared #2: Publish the module (Sounds)')
  expect(git.kept['left:old'].items).toEqual(['Listen to one hand'])
  const all = await done($, 'all')
  expect(all).toMatch(/- #1 Listen to one hand \(Sounds, 1 h ago\)\n- #3 Read the count \(Shop, 2 h ago\)/)
  expect(/Publish the module/.test(all)).toBe(false)
  // The row counts again.
  expect(await shows($, /^2 left for you by closed sessions$/)).toBe(true)
  // Several, once each, with one that is not there.
  expect(await done($, '#3, #1 #3 #9')).toMatch(/^Cleared #3: Read the count \(Shop\)\nCleared #1: Listen to one hand \(Sounds\)\nNothing cleared for #9: /)
  expect(/Left for you/.test(await done($, 'all'))).toBe(false)
  expect(await shows($, /closed sessions/)).toBe(false)
})

test('an unknown number clears nothing, and a number alone or a ticket is no item', async ($, on) => {
  const { git } = engine(on, 0, { 'left:old': leftBy('Sounds', ['Listen to one hand']) })
  await start($)
  // Before any list was shown, no number means anything.
  expect(await done($, '#1')).toMatch(/^Nothing cleared for #1: /)
  await done($, 'all')
  expect(await done($, '#7')).toMatch(/^Nothing cleared for #7: .*\/done all shows the numbers, \/done ticket 7 links a ticket/)
  for (const said of ['1', '#', '#1x', 'all #1', '#1 clean']) expect(await done($, said)).toMatch(/^Only \/done/)
  git.issues = { 1: { title: 'A ticket', body: '' } }
  await done($, 'ticket 1')
  await done($, 'ticket #1')
  expect(await done($, 'all')).toMatch(/- #1 Listen to one hand/)
})

test('a list that changed after it was printed never clears another item', async ($, on) => {
  const { git } = engine(on, 0, { 'left:a': leftBy('Sounds', ['Listen to one hand'], 3), 'left:b': leftBy('Shop', ['Read the count'], 4) })
  const me = { sessionId: 'a', entrypoint: 'cli', name: 'Sounds', status: 'idle', statusUpdatedAt: 1 }
  await start($)
  expect(await done($, 'all')).toMatch(/- #1 Listen to one hand .*\n- #2 Read the count/)
  // Two more close and are newer, so every place in the list moves.
  await $.turn.complete({ reason: 'answer', answer: 'Pushed.' } as any)
  git.sessions = [{ ...me, sessionId: 'me', name: 'Mine' }]
  await $.turn.complete({ reason: 'answer', answer: 'Left for you:\n- Try it on a phone\n- Approve the text' } as any)
  await done($)
  await done($)
  git.sessions = []
  expect(await done($, '#2')).toBe('Cleared #2: Read the count (Shop)')
  // Cleared already, and its number is not passed on to the new ones.
  expect(await done($, '#2')).toMatch(/^Nothing cleared for #2/)
  expect(await done($, 'all')).toMatch(/- #3 Try it on a phone .*\n- #4 Approve the text .*\n- #1 Listen to one hand/)
  expect(await done($, '#2')).toMatch(/^Nothing cleared for #2/)
  // Its session is open again: the item is that session's own.
  git.sessions = [me]
  expect(await done($, '#1')).toMatch(/^Nothing cleared for #1/)
  git.sessions = []
  expect(await done($, '#1')).toBe('Cleared #1: Listen to one hand (Sounds)')
})

test('the printed list has a Done button for each number still to do, on every surface', async ($, on) => {
  const { git } = engine(on, 0, { 'left:a': leftBy('#4 Sounds', ['Listen to one hand', 'Publish the module', 'Read the count', 'Test the build', 'Ask the bank']) })
  on('ui.render', { component: 'CommandOutput' }, (_: any, e: any) => { const { Text } = _.ui.resolve(e); return <Text>{e.props.text}</Text> })
  // An open session is named after a ticket, and that is no item.
  git.sessions = [{ sessionId: 'x', entrypoint: 'cli', name: '#5 Fix it', status: 'idle', statusUpdatedAt: 1 }]
  await start($)
  const text = await done($, 'all')
  const printed = (surface: string, args = 'all') => $.ui.mount({ plugin: 'donedone', component: 'CommandOutput', surface, props: { command: 'done', args, text, isErrored: false } } as any)
  for (const [i, surface] of SURFACES.entries()) {
    const ui = await printed(surface)
    expect(await has(ui, 'Text', /#5 Fix it/)).toBe(true)
    await ui.press({ key: `done-${i + 1}` })
    expect(git.toasts.at(-1)).toMatch(new RegExp(`^Cleared #${i + 1}: `))
    expect(await ui.find({ key: `done-${i + 1}` })).toBe(undefined)
    expect((await ui.find({ key: 'done-5' })) === undefined).toBe(false)
    await ui.unmount()
  }
  const other = await printed('desktop', '')
  expect(await other.find({ type: 'Button' })).toBe(undefined)
  await other.unmount()
  expect(git.kept['left:a'].items).toEqual(['Ask the bank'])
})

test('there is no row until the first message, on every surface', async ($, on) => {
  const { git } = engine(on, 0, { 'left:old': { at: 1_700_000_000_000, name: 'Old', items: ['Test the build'] } })
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text, context: e.context }))
  await startUnasked($)
  expect(await done($)).toBe('Safe to close')
  const rows = async () => {
    const found: boolean[] = []
    for (const surface of SURFACES) {
      const ui = await $.ui.mount({ ...BAND, surface })
      found.push(await has(ui, 'Text', /Safe to close/))
      await ui.unmount()
    }
    return found
  }
  expect(await rows()).toEqual([false, false, false, false])
  // Another session's file in the folder is no reason either.
  git.dirty = '?? b.ts\0'
  expect(await done($)).toMatch(/^Seems safe/)
  expect(await shows($, /b\.ts|changed by something else|Seems safe/)).toBe(false)
  git.dirty = ''
  await say($, 'hello')
  await done($)
  expect(await rows()).toEqual([true, true, true, true])
})

test('a session resumed with messages in it has its row at once', async ($, on) => {
  engine(on, 3)
  await startUnasked($)
  await done($)
  expect(await shows($, /earlier work not tracked/)).toBe(true)
})

test('what is open shows even before a message, as after a /clear', async ($, on) => {
  const { git } = engine(on)
  await startUnasked($)
  git.bash = { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1', backgroundOutputPath: '/tmp/b1' }
  await $.tool.call({ tool: 'Bash', command: 'node tools/gate.mjs', description: 'the gate' })
  await done($)
  expect(await shows($, /^Don't close yet: 1 running$/)).toBe(true)
})
