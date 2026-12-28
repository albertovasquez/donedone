// Real git, no mocks: node --test 'test/*.test.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { add, check, commitDirs, contents, madeSince, mine, row, spaced, whyKeep } from '../plugin/hooks/ship.ts'

// diff.autoRefreshIndex: Claude Code runs a plugin's git so that a diff also names files it has not compared yet.
const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'diff.autoRefreshIndex', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const T0 = 1_700_000_000_000
const sh = (dir, args, at) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: at ? { ...env, GIT_COMMITTER_DATE: new Date(at).toISOString(), GIT_AUTHOR_DATE: new Date(at).toISOString() } : env })
const git = async (dir, args) => {
  try { return { code: 0, out: sh(dir, args) } } catch (e) { return { code: e.status ?? -1, out: '' } }
}
const idle = { tasks: [], timers: 0, leftovers: [] }
const APP = 'apps/mobile/a.ts'

function world() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'donedone-')))
  const origin = join(base, 'origin.git')
  const home = join(base, 'home')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env })
  execFileSync('git', ['clone', '-q', origin, home], { env, stdio: 'ignore' })
  const put = (dir, rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text) }
  const commit = (dir, rel, at) => { sh(dir, ['add', rel]); sh(dir, ['commit', '-qm', 'x', '--', rel], at) }
  put(home, 'README.md', '0'); commit(home, 'README.md', T0 - 9e6); sh(home, ['push', '-q', 'origin', 'HEAD:main'])
  sh(home, ['tag', 'ota-1.0.0']); sh(home, ['push', '-q', 'origin', 'ota-1.0.0'])
  let fetches = 0
  const look = async (touched, baseline = { dirty: [], isRepo: true, isPartial: false }) => check(git, touched, home, baseline, async root => { fetches += 1; sh(root, ['fetch', '-q', '--tags', 'origin']) })
  const t = (root, rel, at = T0) => ({ root, remote: origin, rel, at })
  return { base, origin, home, put, commit, look, t, fetches: () => fetches, end: () => rmSync(base, { recursive: true }) }
}

test('one app file from edited to shipped', async () => {
  const w = world()
  const mine = [w.t(w.home, APP)]
  w.put(w.home, APP, '1')
  let v = await w.look(mine)
  assert.deepEqual(v.uncommitted, [APP])
  assert.equal(row(v, idle, 0, false).text, '1 not committed')
  w.commit(w.home, APP, T0 + 5000)
  v = await w.look(mine)
  assert.deepEqual([v.uncommitted, v.unpushed], [[], [APP]])
  sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  v = await w.look(mine)
  assert.deepEqual([v.unpushed, v.waiting, v.shippedIn], [[], [APP], null])
  assert.equal(row(v, idle, 0, false).text, 'Safe to close · 1 file pushed · no OTA yet')
  // Another session ships it from its own clone, so only a fetch can see the tag.
  const other = join(w.base, 'other')
  sh(w.base, ['clone', '-q', w.origin, other])
  sh(other, ['tag', 'ota-1.0.1']); sh(other, ['push', '-q', 'origin', 'ota-1.0.1'])
  v = await w.look(mine)
  assert.equal(v.shippedIn, 'ota-1.0.1')
  assert.equal(row(v, idle, 0, false).text, 'Safe to close · 1 file pushed · ota-1.0.1')
  // Edited and committed again: the old update does not carry the new edit.
  w.put(w.home, APP, '2'); w.commit(w.home, APP, T0 + 60_000); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  v = await w.look([w.t(w.home, APP, T0 + 50_000)])
  assert.deepEqual([v.waiting, v.shippedIn], [[APP], null])
  // Also when an older file widens the window to include the shipped commit.
  v = await w.look([w.t(w.home, APP, T0 + 50_000), w.t(w.home, 'README.md', T0)])
  assert.deepEqual([v.waiting, v.shippedIn], [[APP], null])
  w.end()
})

test('what main already holds word for word is not open, in a copy that never committed it', async () => {
  const w = world()
  const copy = join(w.base, 'copy')
  w.put(w.home, 'a.ts', '0'); w.commit(w.home, 'a.ts', T0 - 8e6); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.base, ['clone', '-q', w.origin, copy])
  const files = ['a.ts', 'new.ts', 'mine.ts']
  for (const f of files) w.put(copy, f, '1')
  const mine = files.map(f => w.t(copy, f))
  assert.deepEqual((await w.look(mine)).uncommitted.sort(), [...files].sort())
  // Released from the real checkout: only a fetch can tell the copy.
  for (const f of ['a.ts', 'new.ts']) { w.put(w.home, f, '1'); w.commit(w.home, f, T0 + 5000) }
  sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  let v = await w.look(mine)
  assert.deepEqual([v.uncommitted, v.same.sort(), v.files], [['mine.ts'], ['a.ts', 'new.ts'], 3])
  v = await w.look(mine.slice(0, 2))
  assert.equal(row(v, idle, 0, false).text, 'Safe to close · 2 files pushed')
  // Main moves on past the copy: the version it took in is still safe there, whatever main says now.
  for (const f of ['a.ts', 'new.ts']) { w.put(w.home, f, '3'); w.commit(w.home, f, T0 + 9000) }
  sh(w.home, ['push', '-q', 'origin', 'HEAD:main']); sh(copy, ['fetch', '-q', 'origin'])
  assert.deepEqual((await w.look(mine.slice(0, 2))).same.sort(), ['a.ts', 'new.ts'])
  // Once the copy has that version in its own past, going back to it is a change made here.
  const later = join(w.base, 'later')
  sh(w.base, ['clone', '-q', w.origin, later]); w.put(later, 'a.ts', '1')
  assert.deepEqual((await w.look([w.t(later, 'a.ts')])).uncommitted, ['a.ts'])
  // One more word, or another mode, is work again.
  w.put(copy, 'a.ts', '2')
  assert.deepEqual((await w.look(mine.slice(0, 2))).uncommitted, ['a.ts'])
  w.put(copy, 'a.ts', '1'); chmodSync(join(copy, 'a.ts'), 0o755)
  assert.deepEqual((await w.look(mine.slice(0, 2))).uncommitted, ['a.ts'])
  w.end()
})

test('put back to what main holds, a commit made in between is still not pushed', async () => {
  const w = world()
  w.put(w.home, 'README.md', '1'); w.commit(w.home, 'README.md', T0 + 5000); w.put(w.home, 'README.md', '0')
  const v = await w.look([{ ...w.t(w.home, 'README.md', T0 + 9000), isCommitted: true, committedAt: T0 + 5000 }])
  assert.deepEqual([v.uncommitted, v.unpushed, v.files], [[], ['README.md'], 1])
  w.end()
})

test('a checked file is settled in just that content, committed or not', async () => {
  const w = world()
  w.put(w.home, 'x.ts', '1')
  const { 'x.ts': checkedAs } = await contents(git, w.home, ['x.ts'])
  const mine = [{ ...w.t(w.home, 'x.ts'), checkedAs }]
  const open = async () => { const v = await w.look(mine); return [v.uncommitted.length, v.unpushed.length, v.vouched.length] }
  assert.deepEqual(await open(), [0, 0, 1])
  w.commit(w.home, 'x.ts', T0 + 5000)
  assert.deepEqual(await open(), [0, 0, 1])
  w.put(w.home, 'x.ts', '2')
  assert.deepEqual(await open(), [1, 0, 0])
  // The next edit forgets the check.
  assert.equal(add(mine, [w.t(w.home, 'x.ts', T0 + 9000)])[0].checkedAs, undefined)
  w.end()
})

test('a throwaway clone: pushed then removed is done, removed unpushed is a question', async () => {
  const w = world()
  const clone = join(w.base, 'clone')
  sh(w.base, ['clone', '-q', w.origin, clone])
  w.put(clone, 'tools/x.mjs', '1'); w.commit(clone, 'tools/x.mjs', T0 + 1000); sh(clone, ['push', '-q', 'origin', 'HEAD:main'])
  w.put(clone, 'tools/y.mjs', '1'); w.commit(clone, 'tools/y.mjs', T0 + 2000)
  rmSync(clone, { recursive: true })
  const v = await w.look([w.t(clone, 'tools/x.mjs'), { ...w.t(clone, 'tools/y.mjs'), isCommitted: true }])
  assert.deepEqual([v.files, v.lost, v.uncommitted], [1, ['tools/y.mjs'], []])
  assert.equal(row(v, idle, 0, false).text, 'Not sure: 1 file in a deleted folder · 1 file pushed')
  w.end()
})

test('a deleted temporary copy is an experiment, unless a commit in it had somewhere to go', async () => {
  const w = world()
  const at = (root, remote, isCommitted) => ({ root, remote, rel: 'a.ts', at: T0, isCommitted })
  const look = async t => { const v = await w.look([t]); return [v.files, v.lost.length, v.scratch.length, row(v, idle, 0, false).kind] }
  const GITHUB = 'git@github.com:x/y.git'
  assert.deepEqual(await look(at('/private/tmp/gone', GITHUB)), [0, 0, 1, 'safe'])
  assert.deepEqual(await look(at('/private/tmp/gone', '/private/tmp/o.git', true)), [0, 0, 1, 'safe'])
  assert.deepEqual(await look(at('/private/tmp/gone', GITHUB, true)), [0, 1, 0, 'unsure'])
  assert.deepEqual(await look(at('/Users/x/gone', GITHUB)), [0, 1, 0, 'unsure'])
  assert.deepEqual(await look(at(join(w.base, 'gone'), w.origin)), [0, 0, 1, 'safe'])
  // The commit's time is in whole seconds, so it can come before the edit it holds.
  const [held] = add([{ ...at('/r', GITHUB), at: T0 + 900 }], [{ ...at('/r', GITHUB, true), at: T0 }])
  assert.deepEqual([held.at, held.isCommitted], [T0 + 900, true])
  const [again] = add([at('/r', GITHUB, true)], [{ ...at('/r', GITHUB), at: T0 + 5000 }])
  assert.equal(again.isCommitted, undefined)
  w.end()
})

test('a removed worktree: undone edits and build output are nothing, its branch is still not pushed', async () => {
  const w = world()
  w.put(w.home, '.gitignore', 'dist/\n'); w.commit(w.home, '.gitignore', T0 - 5000); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  const tree = join(w.home, 'tree')
  sh(w.home, ['worktree', 'add', '-qb', 'side', tree])
  w.put(tree, 'kept.txt', '1'); w.commit(tree, 'kept.txt', T0 + 5000)
  const mine = ['README.md', 'dist/a.js', 'kept.txt'].map(f => ({ ...w.t(tree, f) }))
  const undone = []
  await check(git, mine, w.home, null, async () => {}, t => undone.push(t.rel))
  assert.deepEqual(undone, ['README.md', 'dist/a.js'])
  sh(w.home, ['worktree', 'remove', '--force', tree])
  // Under a temporary folder an unseen edit is an experiment, so what reads it as ignored or undone shows there.
  const look = async list => { const v = await check(git, list, w.home, null, async () => {}); return [v.scratch, v.lost, v.unpushed] }
  assert.deepEqual(await look(mine), [['README.md'], [], ['kept.txt']])
  assert.deepEqual(await look(mine.map(t => ({ ...t, isCommitted: true }))), [[], ['README.md'], ['kept.txt']])
  assert.deepEqual(await look(mine.map(t => ({ ...t, isUndone: true }))), [[], [], ['kept.txt']])
  w.end()
})

test('a rebase onto someone else\'s push keeps the answer', async () => {
  const w = world()
  const other = join(w.base, 'other')
  sh(w.base, ['clone', '-q', w.origin, other])
  w.put(w.home, 'docs/a.md', '1'); w.commit(w.home, 'docs/a.md', T0 + 1000)
  w.put(other, 'docs/b.md', '1'); w.commit(other, 'docs/b.md', T0 + 2000); sh(other, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.home, ['fetch', '-q']); sh(w.home, ['rebase', '-q', 'origin/main'], T0 + 3000)
  const mine = [w.t(w.home, 'docs/a.md')]
  assert.deepEqual((await w.look(mine)).unpushed, ['docs/a.md'])
  sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  const v = await w.look(mine)
  assert.deepEqual([v.files, v.unpushed, v.waiting], [1, [], []])
  assert.equal(w.fetches(), 0)
  w.end()
})

const land = (w, dir, msg) => { sh(dir, ['commit', '-qm', msg], T0 + 20_000); sh(dir, ['push', '-q', 'origin', 'HEAD:main']) }

test('pushed to a branch is not merged, until the website squashes it', async () => {
  const w = world()
  const base = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const text = (...set) => base.map((l, i) => set.find(s => s[0] === i)?.[1] ?? l).join('\n')
  w.put(w.home, APP, text()); w.commit(w.home, APP, T0 - 8e6); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.home, ['switch', '-qc', 'work'])
  w.put(w.home, APP, text([2, 'mine'])); w.commit(w.home, APP, T0 + 1000); sh(w.home, ['push', '-q', 'origin', 'work'])
  const mine = [w.t(w.home, APP)]
  let v = await w.look(mine)
  assert.deepEqual([v.unmerged, v.unpushed, v.waiting], [[APP], [], []])
  assert.equal(row(v, idle, 0, false).text, '1 not merged')
  // Someone else's commit to the same file, on main, is not ours landing.
  const other = join(w.base, 'other')
  sh(w.base, ['clone', '-q', w.origin, other])
  w.put(other, APP, text([25, 'theirs'])); sh(other, ['add', '.']); sh(other, ['commit', '-qm', 'theirs'], T0 + 10_000); sh(other, ['push', '-q', 'origin', 'HEAD:main'])
  sh(other, ['tag', 'ota-1.0.1']); sh(other, ['push', '-q', 'origin', 'ota-1.0.1'])
  assert.deepEqual((await w.look(mine)).unmerged, [APP])
  // Squashed on top of theirs, and not in the update that went out before.
  sh(other, ['merge', '-q', '--squash', 'origin/work']); land(w, other, 'squash')
  v = await w.look(mine)
  assert.deepEqual([v.unmerged, v.waiting, v.shippedIn], [[], [APP], null])
  // Later edits to our own lines do not undo it.
  w.put(other, APP, text([2, 'rewritten'])); sh(other, ['add', '.']); sh(other, ['commit', '-qm', 'later'], T0 + 30_000); sh(other, ['push', '-q', 'origin', 'HEAD:main'])
  assert.deepEqual((await w.look(mine)).unmerged, [])
  w.end()
})

test('pushed to a branch with an open pull request is safe to leave, and says so until it is merged', async () => {
  const w = world()
  sh(w.home, ['switch', '-qc', 'work'])
  w.put(w.home, 'a.md', '1'); w.commit(w.home, 'a.md', T0 + 1000)
  const asked = []
  const look = pr => check(git, [w.t(w.home, 'a.md')], w.home, null, async root => { sh(root, ['fetch', '-q', 'origin']) }, undefined, async (remote, sha) => { asked.push([remote, sha]); return pr })
  // Not pushed, no pull request can hold it, so none is asked for.
  assert.deepEqual([(await look(7)).unpushed, asked], [['a.md'], []])
  sh(w.home, ['push', '-q', 'origin', 'work'])
  let v = await look(7)
  assert.deepEqual([v.inPr, v.unmerged, asked.at(-1)], [[{ rel: 'a.md', pr: 7 }], [], [w.origin, sh(w.home, ['rev-parse', 'HEAD']).trim()]])
  assert.equal(row(v, idle, 0, false).text, 'Safe to close · 1 file pushed · PR #7 still open')
  assert.equal(row(v, { ...idle, tasks: ['gate'] }, 0, false).kind, 'open')
  // None open, or GitHub did not answer: a branch alone is easy to forget.
  v = await look(null)
  assert.equal(row(v, idle, 0, false).text, '1 not merged')
  sh(w.home, ['push', '-q', 'origin', 'work:main'])
  v = await look(7)
  assert.deepEqual([v.inPr, v.unmerged], [[], []])
  w.end()
})

test('a true merge counts, and so does a main branch with another name', async () => {
  const w = world()
  sh(w.home, ['switch', '-qc', 'work'])
  w.put(w.home, 'a.md', '1'); w.commit(w.home, 'a.md', T0 + 1000); sh(w.home, ['push', '-q', 'origin', 'work', 'main:trunk'])
  sh(w.home, ['remote', 'set-head', 'origin', 'trunk'])
  assert.deepEqual((await w.look([w.t(w.home, 'a.md')])).unmerged, ['a.md'])
  sh(w.home, ['switch', '-q', 'main']); sh(w.home, ['merge', '-q', '--no-ff', '-m', 'm', 'work'], T0 + 5000); sh(w.home, ['push', '-q', 'origin', 'main:trunk'])
  assert.deepEqual((await w.look([w.t(w.home, 'a.md')])).unmerged, [])
  w.end()
})

test('rebased behind someone else\'s commit to the same file, it is still not pushed', async () => {
  const w = world()
  const other = join(w.base, 'other')
  const F = 'docs/a.md'
  const text = (a, b) => [a, ...Array.from({ length: 20 }, (_, i) => i), b].join('\n')
  w.put(w.home, F, text('x', 'x')); w.commit(w.home, F, T0 - 8e6); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.base, ['clone', '-q', w.origin, other])
  w.put(w.home, F, text('mine', 'x')); w.commit(w.home, F, T0 + 1000)
  w.put(other, F, text('x', 'theirs')); w.commit(other, F, T0 + 2000); sh(other, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.home, ['fetch', '-q'])
  execFileSync('git', ['-C', w.home, 'rebase', '-q', 'origin/main'], { env: { ...env, GIT_COMMITTER_DATE: new Date(T0 + 3000).toISOString() }, stdio: 'ignore' })
  assert.deepEqual((await w.look([w.t(w.home, F)])).unpushed, [F])
  // An amend keeps the first commit's time, and still holds the later edit.
  sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  w.put(w.home, F, text('mine again', 'theirs')); sh(w.home, ['add', F])
  execFileSync('git', ['-C', w.home, 'commit', '-q', '--amend', '--no-edit'], { env: { ...env, GIT_COMMITTER_DATE: new Date(T0 + 9000).toISOString() }, stdio: 'ignore' })
  assert.deepEqual((await w.look([w.t(w.home, F, T0 + 8000)])).unpushed, [F])
  // Even when someone else pushes the same file after it.
  sh(other, ['pull', '-q']); w.put(other, F, text('mine', 'theirs again')); w.commit(other, F, T0 + 12_000); sh(other, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.home, ['fetch', '-q'])
  assert.deepEqual((await w.look([w.t(w.home, F, T0 + 8000)])).unpushed, [F])
  w.end()
})

test('files nobody claimed stop "safe to close"; ones there at the start do not', async () => {
  const w = world()
  w.put(w.home, 'old name.txt', '1')
  const start = { dirty: ['old name.txt'], isRepo: true, isPartial: false }
  let v = await w.look([], start)
  assert.equal(row(v, idle, 0, false).text, 'Safe to close')
  w.put(w.home, 'made/by shell.txt', '1')
  v = await w.look([], start)
  assert.deepEqual(v.others, ['made/by shell.txt'])
  assert.equal(row(v, idle, 0, false).text, 'Seems safe: 1 file changed by something else')
  w.end()
})

test('server files, an edit put back, and a repository with no remote', async () => {
  const w = world()
  const S = 'spacetimedb/module/src/a.ts'
  w.put(w.home, S, '1'); w.commit(w.home, S, T0 + 1000); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  let v = await w.look([w.t(w.home, S), w.t(w.home, 'README.md')])
  assert.equal(v.files, 1)
  assert.match(row(v, idle, 0, false).text, /server publish\?/)
  const solo = join(w.base, 'solo')
  mkdirSync(solo); sh(solo, ['init', '-q', '-b', 'main']); w.put(solo, 'a', '1'); w.commit(solo, 'a', T0 + 1000)
  v = await w.look([{ root: solo, remote: '', rel: 'a', at: T0 }])
  assert.deepEqual([v.unpushed, v.isLocal], [[], true])
  w.end()
})

test('what keeps the row from saying safe', async () => {
  const w = world()
  const v = await w.look([])
  const safe = (...a) => /Safe to close/.test(row(v, ...a).text)
  assert.equal(safe(idle, 0, false), true)
  assert.equal(safe({ ...idle, tasks: ['gate'] }, 0, false), false)
  assert.equal(safe({ ...idle, timers: 1 }, 0, false), false)
  assert.equal(safe({ ...idle, leftovers: ['metro port 8084'] }, 0, false), false)
  assert.equal(safe(idle, 1, false), false)
  assert.equal(safe(idle, 0, true), false)
  assert.equal(/Safe/.test(row(null, idle, 0, false).text), false)
  w.end()
})

test('a title after a list stands apart from it', () => {
  assert.equal(spaced('x\nA:\n- 1\n- 2\nB:\n- 3\n\nC'), 'x\nA:\n- 1\n- 2\n\nB:\n- 3\n\nC')
})

test('the later edit wins', () => {
  const t = at => ({ root: '/r', remote: '', rel: 'a', at })
  assert.deepEqual(add([t(5)], [t(3)]), [t(5)])
  assert.deepEqual(add([t(5)], [t(9)]), [t(9)])
})

test('an edit after a commit still knows of that commit', () => {
  const t = (at, more) => ({ root: '/r', remote: '', rel: 'a', at, ...more })
  const made = { isCommitted: true, committedAt: 6 }
  assert.deepEqual(add([t(6, made)], [t(9)]), [t(9, made)])
  assert.deepEqual(add([t(5)], [t(6, made)]), [t(6, made)])
})

test('stashed work is open until it is back and pushed', async () => {
  const w = world()
  for (const rel of ['new.txt', 'README.md']) {
    w.put(w.home, rel, 'mine')
    const mine = [w.t(w.home, rel)]
    // Someone else's stash of another file says nothing about this one.
    w.put(w.home, 'theirs.txt', '1'); sh(w.home, ['stash', 'push', '-qu', '--', 'theirs.txt'], T0 + 2000)
    assert.deepEqual((await w.look(mine)).stashed, [])
    sh(w.home, ['stash', 'push', '-qu', '--', rel], T0 + 3000)
    const v = await w.look(mine)
    assert.deepEqual([v.stashed, v.files], [[rel], 1])
    assert.equal(row(v, idle, 0, false).text, '1 stashed')
    // A stash from before the edit does not hold it.
    assert.deepEqual((await w.look([w.t(w.home, rel, T0 + 60_000)])).stashed, [])
    sh(w.home, ['stash', 'pop', '-q'])
    assert.deepEqual((await w.look(mine)).uncommitted, [rel])
    sh(w.home, ['stash', 'clear']); sh(w.home, ['reset', '-q', '--hard']); sh(w.home, ['clean', '-fdq'])
  }
  w.end()
})

test('a commit no branch has any more is said, and one from before an undone edit is not forgotten', async () => {
  const w = world()
  const made = { isCommitted: true, committedAt: T0 + 5000 }
  w.put(w.home, 'a.txt', '1'); w.commit(w.home, 'a.txt', T0 + 5000)
  // Edited again and put back: the commit is still not pushed.
  const again = [{ ...w.t(w.home, 'a.txt', T0 + 60_000), ...made }]
  assert.deepEqual((await w.look(again)).unpushed, ['a.txt'])
  const solo = join(w.base, 'solo')
  mkdirSync(solo); sh(solo, ['init', '-q', '-b', 'main']); w.put(solo, 'a.txt', '1'); w.commit(solo, 'a.txt', T0 + 5000)
  const alone = await w.look([{ root: solo, remote: '', rel: 'a.txt', at: T0 + 60_000, ...made }])
  assert.deepEqual([alone.dropped, alone.files], [[], 1])
  sh(w.home, ['reset', '-q', '--hard', 'HEAD~1'])
  const v = await w.look([{ ...w.t(w.home, 'a.txt'), ...made }])
  assert.deepEqual([v.dropped, v.files], [['a.txt'], 0])
  assert.equal(row(v, idle, 0, false).text, 'Not sure: 1 file in a dropped commit')
  w.end()
})

test('a commit made and dropped by one command is seen', async () => {
  const w = world()
  w.put(w.home, 'old.txt', '1'); w.commit(w.home, 'old.txt', T0 - 60_000)
  w.put(w.home, 'a.txt', '1'); w.commit(w.home, 'a.txt', T0 + 5000)
  sh(w.home, ['reset', '-q', '--hard', 'HEAD~1'])
  w.put(w.home, 'b.txt', '1'); w.commit(w.home, 'b.txt', T0 + 6000)
  assert.deepEqual([...new Set((await madeSince(git, w.home, T0)).flatMap(c => c.files))].sort(), ['a.txt', 'b.txt'])
  w.end()
})

test('a squash made on the website is not a dropped commit, though only a fetch shows it', async () => {
  const w = world()
  sh(w.home, ['switch', '-qc', 'side'])
  w.put(w.home, 'a.txt', '1'); w.commit(w.home, 'a.txt', T0 + 5000)
  const other = join(w.base, 'other')
  sh(w.base, ['clone', '-q', w.origin, other])
  w.put(other, 'a.txt', '1'); w.commit(other, 'a.txt', T0 + 9000); sh(other, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.home, ['switch', '-q', '--detach', 'origin/main']); sh(w.home, ['branch', '-qD', 'side'])
  const v = await w.look([{ ...w.t(w.home, 'a.txt'), isCommitted: true, committedAt: T0 + 5000 }])
  assert.deepEqual([v.dropped, v.unpushed, v.unmerged, v.files], [[], [], [], 1])
  w.end()
})

test('a file vouched for is a new question once it changes', async () => {
  const w = world()
  w.put(w.home, 'o.txt', '1'); w.put(w.home, 'gone soon.txt', '1')
  const start = { dirty: [], isRepo: true, isPartial: false, isChecked: true, checked: await contents(git, w.home, ['o.txt', 'gone soon.txt', 'missing']) }
  assert.equal(start.checked.missing, '')
  assert.deepEqual((await w.look([], start)).others, [])
  w.put(w.home, 'o.txt', '2')
  assert.deepEqual((await w.look([], start)).others, ['o.txt'])
  w.end()
})

test('where a shell line commits', () => {
  const at = c => commitDirs(c, '/w', '/h')
  assert.deepEqual(at('git status'), [])
  assert.deepEqual(at('git commit --dry-run'), [])
  assert.deepEqual(at('git commit -m "a" -- x'), ['/w'])
  assert.deepEqual(at('cd /r && git add x && git commit -qm a'), ['/r'])
  assert.deepEqual(at("cd '/a b' && git commit -m x"), ['/a b'])
  assert.deepEqual(at('git -C sub commit -m x'), ['/w/sub'])
  assert.deepEqual(at('cd ~/r; git -c user.name=t commit -m x'), ['/h/r'])
  assert.deepEqual(at('cd "$D" && git commit -m x'), [null])
  assert.deepEqual(at('node tools/gate.mjs --commit'), [])
  assert.deepEqual(at('git revert --no-edit HEAD'), ['/w'])
  assert.deepEqual(at('git cherry-pick abc && git am x.patch'), ['/w'])
  assert.deepEqual(at('git -C /a commit -m x && git -C /b commit -m y'), ['/a', '/b'])
  assert.deepEqual(at('cd /a && git commit -m x; cd ../b && git commit -m y'), ['/a', '/b'])
  assert.deepEqual(at("mkdir -p '/t/live' && cd '/t/live' && git init -q seed && cd seed && git commit -qm a"), ['/t/live/seed'])
  assert.deepEqual(at("cd '/t/lv'/repo && git commit -qm base"), ['/t/lv/repo'])
  assert.deepEqual(at('D=/r; cd "$D/sub" && git commit -m x'), ['/r/sub'])
  assert.deepEqual(at('D=/r; git -C "${D}" commit -m x'), ['/r'])
  assert.deepEqual(at('D=$(mktemp -d); cd "$D" && git commit -m x; cd sub && git commit -m y'), [null])
  assert.deepEqual(at('cd "$D"; cd /r && git commit -m x'), ['/r'])
})

test('only this session\'s own rows are leftovers', () => {
  const list = 'worktree  primary   -       /r\nmetro     MINE      44    port 8084  pid 7   /r/apps/mobile\nsimulator live      55    pkrr x\nworktree  DEAD      66    /r/w\nI am claude:44.\n'
  assert.deepEqual(mine(list), [{ kind: 'metro', what: 'port 8084 pid 7 /r/apps/mobile' }])
  assert.deepEqual(mine('worktree  MINE      44      /r/a  b-44'), [{ kind: 'worktree', what: '/r/a  b-44' }])
})

test('a worktree goes only when nothing in it would be lost', async () => {
  const w = world()
  const tree = join(w.base, 'tree-44')
  const why = () => whyKeep(git, tree)
  w.put(w.home, '.gitignore', 'node_modules/\n.env\n*.png\n'); w.commit(w.home, '.gitignore', T0); sh(w.home, ['push', '-q', 'origin', 'HEAD:main'])
  sh(w.home, ['worktree', 'add', '-q', '-b', 'work', tree])
  assert.equal(await why(), null)
  w.put(tree, 'node_modules/x/i.js', '1')
  assert.equal(await why(), null)
  w.put(tree, 'made by hand.txt', '1')
  assert.equal(await why(), '1 file not committed')
  rmSync(join(tree, 'made by hand.txt'))
  w.put(tree, 'docs/shot.png', '1')
  assert.match(await why(), /^git ignores docs\/(shot\.png)?, so nothing else/)
  rmSync(join(tree, 'docs'), { recursive: true })
  w.put(tree, 'a.md', '1'); w.commit(tree, 'a.md', T0 + 1000)
  assert.equal(await why(), '1 commit not merged')
  sh(tree, ['push', '-q', 'origin', 'work'])
  assert.equal(await why(), '1 commit not merged')
  // Squashed on the website.
  sh(w.home, ['merge', '-q', '--squash', 'work']); land(w, w.home, 'squash')
  assert.equal(await why(), null)
  // The same, but with no branch holding the commit.
  sh(tree, ['switch', '-q', '--detach'])
  assert.equal(await why(), '1 commit not merged')
  assert.equal(await whyKeep(git, join(tree, 'nowhere')), 'git does not know it')
  w.end()
})
