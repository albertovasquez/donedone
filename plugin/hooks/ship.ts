import type { Baseline, Claims, Running, Touched, Trace, Verdict } from '../types'

/** Runs git in `dir`. Never rejects: a git that could not run has a code other than 0. */
export type Git = (dir: string, args: string[]) => Promise<{ code: number; out: string }>

/** What reaches a phone in an over-the-air update, and the tag each update leaves. */
const UPDATE_TAGS = 'ota-*'
const APP = /^(apps\/mobile|packages)\//
const SERVER = /^spacetimedb\/module\/src\//

export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const lines = (s: string) => s.split('\n').filter(l => l !== '')

export async function locate(git: Git, dir: string): Promise<{ root: string; prefix: string; remote: string } | undefined> {
  const at = await git(dir, ['rev-parse', '--show-toplevel', '--show-prefix'])
  if (at.code !== 0) return undefined
  const [root = '', prefix = ''] = at.out.split('\n')
  if (root === '') return undefined
  const url = await git(root, ['remote', 'get-url', 'origin'])
  return { root, prefix, remote: url.code === 0 ? url.out.trim() : '' }
}

export async function dirtyIn(git: Git, root: string, files: string[] = []): Promise<string[]> {
  const got = await git(root, ['--literal-pathspecs', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--', ...files])
  if (got.code !== 0) throw new Error('git status failed')
  return got.out.split('\0').filter(l => l !== '').map(l => l.slice(3))
}

/** `at`: when it was committed. `written`: when it was first written, which a rebase keeps. */
export type Commit = { sha: string; at: number; written: number; files: string[] }

export async function commits(git: Git, root: string, since: number, refs: string[]): Promise<Commit[]> {
  const from = new Date(Math.floor(since / 1000) * 1000).toISOString()
  const got = await git(root, ['-c', 'core.quotePath=false', 'log', '--format=%x01%H %ct %at', '--name-only', '--no-renames', `--since=${from}`, ...refs, '--'])
  if (got.code !== 0) throw new Error('git log failed')
  return got.out.split('\x01').slice(1).map(part => {
    const [head = '', ...files] = lines(part)
    const [sha = '', ct = '0', wt = ct] = head.split(' ')
    return { sha, at: Number(ct) * 1000, written: Number(wt) * 1000, files }
  })
}

/** The commits a command made here, also one it left behind again: HEAD's own log still knows where it has been. */
export async function madeSince(git: Git, root: string, since: number): Promise<Commit[]> {
  const been = await commits(git, root, since, ['--walk-reflogs', 'HEAD'])
  // That log goes by when HEAD moved, which may be back to an old commit.
  return [...(await commits(git, root, since, ['HEAD'])), ...been.filter(c => c.at + 999 >= since)]
}

/** The first commit that can hold the file's last edit. Git keeps whole seconds.
 * First written, as a rebase moves ours behind the commits it lands on; an amend keeps a time from before the edit, so its own commit time counts. */
function holding(all: Commit[], t: Touched): Commit | undefined {
  const when = (c: Commit) => (c.written + 999 >= t.at ? c.written : c.at)
  return all.filter(c => c.at + 999 >= t.at && c.files.includes(t.rel)).sort((a, b) => when(a) - when(b))[0]
}

/** The remote's main branch, as last fetched. */
export async function trunkOf(git: Git, root: string, remotes: string[]): Promise<string | undefined> {
  const name = remotes.includes('origin') ? 'origin' : remotes[0]
  const head = (await git(root, ['symbolic-ref', '--quiet', `refs/remotes/${name}/HEAD`])).out.trim()
  for (const ref of [head, `refs/remotes/${name}/main`, `refs/remotes/${name}/master`])
    if (ref !== '' && (await git(root, ['rev-parse', '--verify', '--quiet', ref])).code === 0) return ref
  return undefined
}

/** The commit that brought ours to the main branch: ours, or the squash or rebase that has nothing left to take from it in this file. */
async function landing(git: Git, root: string, main: Commit[], ours: Commit, rel: string): Promise<Commit | undefined> {
  const same = main.find(c => c.sha === ours.sha)
  if (same !== undefined) return same
  const blob = async (tree: string) => {
    const got = await git(root, ['ls-tree', '--full-tree', tree, '--', rel])
    if (got.code !== 0) throw new Error('git ls-tree failed')
    return got.out
  }
  for (const c of main.filter(m => m.at >= ours.at && m.files.includes(rel)).sort((a, b) => a.at - b.at)) {
    const merged = await git(root, ['merge-tree', '--write-tree', '--no-messages', c.sha, ours.sha])
    // 1 is a conflict, perhaps in another file: this one still answers for itself.
    const tree = lines(merged.out)[0]
    if ((merged.code === 0 || merged.code === 1) && tree !== undefined && (await blob(tree)) === (await blob(c.sha))) return c
  }
  return undefined
}

/** Whether git stash holds this file's last edit. */
async function isStashed(git: Git, root: string, t: Touched): Promise<boolean> {
  const got = await git(root, ['stash', 'list', '--format=%H %ct'])
  if (got.code !== 0) throw new Error('git stash list failed')
  for (const l of lines(got.out)) {
    const [sha = '', at = '0'] = l.split(' ')
    if (Number(at) * 1000 + 999 < t.at) continue
    // A stash is a commit on what it was made from; files git did not track yet are its third parent.
    const changed = await git(root, ['diff', '--name-only', `${sha}^1`, sha, '--', `:(top,literal)${t.rel}`])
    const added = await git(root, ['ls-tree', '--full-tree', '--name-only', `${sha}^3`, '--', t.rel])
    if (lines(changed.out).length > 0 || lines(added.out).length > 0) return true
  }
  return false
}

/** What each file holds, to see whether it changed since. Empty for one that is gone. */
export async function contents(git: Git, root: string, files: string[]): Promise<Record<string, string>> {
  if (files.length === 0) return {}
  const all = lines((await git(root, ['hash-object', '--', ...files])).out)
  const each = all.length === files.length ? all : await Promise.all(files.map(async f => (await git(root, ['hash-object', '--', f])).out.trim()))
  return Object.fromEntries(files.map((f, i) => [f, each[i] ?? '']))
}

/** Of these uncommitted files, the ones the remote's main branch holds, or held since this copy was made, just as they are: a copy's leftovers, with nothing to lose. */
async function sameAsMain(git: Git, root: string, files: string[], fetch: (root: string) => Promise<void>): Promise<Set<string>> {
  const remotes = files.length === 0 ? [] : lines((await git(root, ['remote'])).out)
  if (remotes.length === 0) return new Set()
  const now = await contents(git, root, files)
  const look = async () => {
    const trunk = await trunkOf(git, root, remotes)
    if (trunk === undefined) return new Set<string>()
    const got = await Promise.all([
      git(root, ['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', trunk, '--', ...files]),
      // Main may have moved on since: a version it took in after this copy was made is just as safe. One from before is
      // in this copy's own past, so going back to it is a change somebody made here.
      git(root, ['--literal-pathspecs', 'log', '-m', '--format=', '--raw', '-z', '--no-abbrev', '--no-renames', `HEAD..${trunk}`, '--', ...files]),
      git(root, ['--literal-pathspecs', 'diff', '--raw', '-z', '--no-abbrev', '--no-renames', trunk, '--', ...files]),
    ])
    if (got.some(g => g.code !== 0)) return new Set<string>()
    const [tip = '', later = '', here = ''] = got.map(g => g.out)
    const held = new Set(tip.split('\0').filter(l => l !== '').map(l => { const [mode, , sha] = l.split(/[ \t]/); return `${l.slice(l.indexOf('\t') + 1)}\0${mode} ${sha}` }))
    // ":100644 100755 <old> <new> M", then the path.
    const raw = (out: string) => [...out.matchAll(/:\d+ (\d+) \w+ (\w+) \w+\0([^\0]+)/g)].map(([, mode = '', sha = '', rel = '']) => ({ mode, sha, rel }))
    for (const c of raw(later)) held.add(`${c.rel}\0${c.mode} ${c.sha}`)
    // The mode here where git tracks the file and it differs from main's; else main's own, or any for one git does not track yet.
    const modes = new Map(raw(here).filter(c => c.mode !== '000000').map(c => [c.rel, c.mode]))
    const isHeld = (f: string, mode: string) => held.has(`${f}\0${mode} ${now[f]}`)
    return new Set(files.filter(f => now[f] && (modes.has(f) ? isHeld(f, modes.get(f) ?? '') : ['100644', '100755'].some(m => isHeld(f, m)))))
  }
  const found = await look()
  if (found.size === files.length) return found
  await fetch(root)
  return look()
}

/** The later edit wins, so a file edited again after its commit is not taken for done. */
export function add(list: Touched[], more: Touched[]): Touched[] {
  const by = new Map(list.map(t => [`${t.root}\0${t.rel}`, t]))
  for (const t of more) {
    const key = `${t.root}\0${t.rel}`
    const old = by.get(key)
    // Git keeps whole seconds, so a commit can seem to come before the edit it holds.
    if (old !== undefined && old.at >= t.at) {
      if (t.isCommitted && old.at < t.at + 1000) by.set(key, { ...t, at: old.at })
    } else by.set(key, { ...(old?.isCommitted && { isCommitted: true, ...(old.committedAt !== undefined && { committedAt: old.committedAt }) }), ...t })
  }
  return [...by.values()]
}

export const TEMPORARY = /^(\/private)?\/(tmp|var\/folders)\//
const isUrl = (remote: string) => /^\w+:\/\/|^[^/]+:/.test(remote) && !remote.startsWith('file:')

/** The number of the open pull request that holds a commit, or null when there is none or nobody can say. */
export type PrOf = (remote: string, sha: string) => Promise<number | null>

/** Reads git alone, but for `prOf`. `fetch` refreshes a root's view of its remote, when only the remote can answer.
 * `undone` is told of each file git holds no change of, which nobody can see once its folder is gone. */
export async function check(git: Git, touched: Touched[], home: string, baseline: Baseline | null, fetch: (root: string) => Promise<void>, undone: (t: Touched) => void = () => undefined, prOf: PrOf = async () => null): Promise<Verdict> {
  const v: Verdict = { files: 0, uncommitted: [], stashed: [], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], shippedIn: null, waiting: [], isLocal: false, isServer: false, others: [], claimed: [], same: [], vouched: [], inPr: [] }
  const here = await locate(git, home)
  if (here === undefined && baseline?.isRepo) throw new Error('git stopped answering')
  const roots = new Map<string, Touched[]>()
  for (const t of touched) roots.set(t.root, [...(roots.get(t.root) ?? []), t])
  let newest = ''
  let newestAt = 0

  for (const [root, mine] of roots) {
    const isThere = (await git(root, ['rev-parse', '--git-dir'])).code === 0
    // A throwaway checkout is removed once pushed: ask the session's own checkout of the same remote.
    const from = isThere ? root : here !== undefined && here.remote !== '' && here.remote === mine[0]?.remote ? here.root : undefined
    if (from === undefined) {
      for (const t of mine) {
        if (t.isUndone) continue
        const isScratch = TEMPORARY.test(root) && !(t.isCommitted && isUrl(t.remote))
        ;(isScratch ? v.scratch : v.lost).push(t.rel)
      }
      continue
    }
    const dirty = new Set(isThere ? await dirtyIn(git, root, mine.map(t => t.rel)) : [])
    const vouched = mine.filter(t => t.checkedAs !== undefined)
    const now = isThere ? await contents(git, root, vouched.map(t => t.rel)) : {}
    const isVouched = (t: Touched) => t.checkedAs !== undefined && now[t.rel] === t.checkedAs
    const onMain = await sameAsMain(git, root, [...dirty], fetch)
    for (const t of mine.filter(m => dirty.has(m.rel))) {
      if (onMain.has(t.rel)) v.same.push(t.rel)
      else if (isVouched(t)) v.vouched.push(t.rel)
      else v.uncommitted.push(t.rel)
      if (onMain.has(t.rel) && SERVER.test(t.rel)) v.isServer = true
      // One committed here before is counted with its commit, below.
      if (!isVouched(t) && !(onMain.has(t.rel) && t.committedAt !== undefined)) v.files += 1
    }
    // Put back to what main holds, a commit made here in between is still a commit to push.
    const clean = mine.filter(t => !dirty.has(t.rel) || (onMain.has(t.rel) && t.committedAt !== undefined))
    if (clean.length === 0) continue

    const since = Math.min(...clean.map(t => Math.min(t.at, t.committedAt ?? t.at)))
    const remotes = lines((await git(from, ['remote'])).out)
    const hasRemote = remotes.length > 0
    if (!isThere) await fetch(from)
    let isFetched = !isThere
    const remoteNow = async () => {
      if (!hasRemote) return { pushed: [], main: [] }
      const trunk = await trunkOf(git, from, remotes)
      return { pushed: await commits(git, from, since, ['--remotes']), main: trunk === undefined ? [] : await commits(git, from, since, [trunk]) }
    }
    let remote = await remoteNow()
    // A removed worktree leaves its branch behind.
    const local = await commits(git, from, since, ['HEAD', '--branches'])
    const app: Array<{ rel: string; commit: Commit }> = []
    for (const t of clean) {
      const find = (at: number) => holding([...local, ...remote.pushed], { ...t, at })
      let ours = find(t.at)
      if (ours === undefined && isThere && (await isStashed(git, root, t))) {
        v.files += 1
        v.stashed.push(t.rel)
        continue
      }
      // Clean again after a later edit was undone: the commit before that edit still counts.
      if (ours === undefined && isThere && t.committedAt !== undefined) {
        ours = find(t.committedAt)
        if (ours === undefined && hasRemote && !isFetched) {
          await fetch(from)
          isFetched = true
          remote = await remoteNow()
          ours = find(t.committedAt)
        }
        if (ours === undefined) {
          v.dropped.push(t.rel)
          continue
        }
      }
      if (ours === undefined) {
        // Clean and in no commit: put back as it was, or a file git ignores. In a gone folder nobody can say.
        if (isThere) undone(t)
        else if (t.isUndone || (await git(from, ['check-ignore', '--quiet', '--', t.rel])).code === 0) continue
        else (TEMPORARY.test(root) && !t.isCommitted ? v.scratch : v.lost).push(t.rel)
        continue
      }
      v.files += 1
      if (SERVER.test(t.rel)) v.isServer = true
      if (!hasRemote) {
        v.isLocal = true
        continue
      }
      let landed = await landing(git, from, remote.main, ours, t.rel)
      const isPushed = remote.pushed.some(c => c.sha === ours.sha)
      if (landed === undefined && isPushed && !isFetched) {
        // Merged on the website, perhaps: only the remote knows.
        await fetch(from)
        isFetched = true
        remote = await remoteNow()
        landed = await landing(git, from, remote.main, ours, t.rel)
      }
      if (landed === undefined) {
        const pr = isPushed && !isVouched(t) ? await prOf(mine[0]?.remote ?? '', ours.sha) : null
        if (pr !== null) v.inPr.push({ rel: t.rel, pr })
        else (isVouched(t) ? v.vouched : isPushed ? v.unmerged : v.unpushed).push(t.rel)
      }
      else if (APP.test(t.rel)) app.push({ rel: t.rel, commit: landed })
    }
    if (app.length === 0 || lines((await git(from, ['tag', '--list', UPDATE_TAGS])).out).length === 0) continue

    const carrying = async (sha: string) => lines((await git(from, ['tag', '--list', UPDATE_TAGS, '--contains', sha, '--sort=creatordate', '--format=%(refname:short) %(creatordate:unix)'])).out)[0]
    const seen = new Map<string, string | undefined>()
    for (const { rel, commit } of app) {
      if (!seen.has(commit.sha)) {
        let tag = await carrying(commit.sha)
        if (tag === undefined && !isFetched) {
          await fetch(from)
          isFetched = true
          tag = await carrying(commit.sha)
        }
        seen.set(commit.sha, tag)
      }
      const [name = '', at = '0'] = (seen.get(commit.sha) ?? '').split(' ')
      if (name === '') v.waiting.push(rel)
      else if (Number(at) >= newestAt) [newest, newestAt] = [name, Number(at)]
    }
  }
  v.shippedIn = v.waiting.length === 0 && newest !== '' ? newest : null

  if (here !== undefined && baseline !== null) {
    const known = new Set([...baseline.dirty, ...touched.filter(t => t.root === here.root).map(t => t.rel)])
    const checked = baseline.checked ?? {}
    const unknown = (await dirtyIn(git, here.root)).filter(f => !known.has(f))
    const now = await contents(git, here.root, unknown.filter(f => checked[f] !== undefined))
    v.others = unknown.filter(f => now[f] === undefined || now[f] !== checked[f])
  }
  return v
}

/** The folders a shell line makes commits in, null for one only the shell knows. Read left to right, as the shell would: each cd and variable counts from there on. */
export function commitDirs(command: string, cwd: string, home?: string): Array<string | null> {
  const word = String.raw`((?:"[^"]*"|'[^']*'|[^\s;&|()"'])+)`
  const vars = new Map<string, string | null>(home === undefined ? [] : [['HOME', home]])
  const place = (said: string, from: string | null): string | null => {
    const bare = said.replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b).replace(/^~(?=\/|$)/, '$HOME')
    let isKnown = true
    const full = bare.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, a, b) => {
      const value = vars.get(a ?? b)
      if (value == null) isKnown = false
      return value ?? ''
    })
    if (!isKnown || /[$`*]/.test(full) || full === '-' || full === '') return null
    if (!full.startsWith('/') && from === null) return null
    const parts: string[] = []
    for (const p of (full.startsWith('/') ? full : `${from}/${full}`).split('/')) {
      if (p === '..') parts.pop()
      else if (p !== '' && p !== '.') parts.push(p)
    }
    return `/${parts.join('/')}`
  }
  const step = new RegExp(
    String.raw`(?:^|[;&|(\n])\s*(?:export\s+)?(?:cd\s+${word}|(\w+)=${word}(?=\s*(?:[;&\n]|$)))|\bgit\b([^|;&\n]*?)\s(?:commit|cherry-pick|revert|am)\b[^|;&\n]*`, 'g')
  const own = new RegExp(String.raw`^\s+(?:-c\s+\S+\s+)*-C\s+${word}`)
  const dirs: Array<string | null> = []
  let here: string | null = cwd
  for (const [all, to, name, value, options] of command.matchAll(step)) {
    if (to !== undefined) here = place(to, here)
    else if (name !== undefined) vars.set(name, place(value ?? '', null))
    else if (!/\s--dry-run\b/.test(all)) {
      const direct = own.exec(`${options ?? ''} `)?.[1]
      dirs.push(direct === undefined ? here : place(direct, here))
    }
  }
  return [...new Set(dirs)]
}

export type Owned = { kind: string; what: string }

/** The rows of pkrr-game's `sim-session.sh list` that this session owns: "metro  MINE  4428  port 8084 ...". */
export const mine = (list: string): Owned[] =>
  lines(list).flatMap(l => {
    const [, kind = '', what = ''] = /^(\w+)\s+MINE\s+\d+\s+(.*)$/.exec(l) ?? []
    return kind === '' ? [] : [{ kind, what: kind === 'worktree' ? what : what.replace(/\s+/g, ' ') }]
  })

/** Ignored files that an install or a build brings back. */
const REBUILT = /(^|\/)(node_modules|dist|\.expo|\.turbo|coverage|__pycache__)\/?$|\.tsbuildinfo$|(^|\/)\.DS_Store$/

/** Why a worktree must stay, or null when removing it loses nothing. Git itself deletes ignored files without a word. */
export async function whyKeep(git: Git, path: string): Promise<string | null> {
  if ((await locate(git, path))?.root !== path) return 'git does not know it'
  const dirty = await dirtyIn(git, path)
  if (dirty.length > 0) return `${count(dirty.length, 'file')} not committed`
  const all = await git(path, ['status', '--porcelain=v1', '-z', '--ignored'])
  if (all.code !== 0) throw new Error('git status failed')
  const kept = all.out.split('\0').filter(l => l.startsWith('!! ')).map(l => l.slice(3)).filter(f => !REBUILT.test(f))
  if (kept.length > 0) return `git ignores ${kept.slice(0, 3).join(', ')}${kept.length > 3 ? ` and ${kept.length - 3} more` : ''}, so nothing else has a copy`
  const trunk = await trunkOf(git, path, lines((await git(path, ['remote'])).out))
  if (trunk === undefined) return 'no main branch to compare with'
  const ahead = await git(path, ['rev-list', '--count', 'HEAD', '--not', trunk])
  if (ahead.code !== 0) throw new Error('git rev-list failed')
  const n = Number(ahead.out.trim())
  if (n === 0) return null
  // A squash has other commits but leaves nothing to take. With no branch to hold them, ours stay whatever it says.
  const isOnBranch = (await git(path, ['symbolic-ref', '--quiet', 'HEAD'])).code === 0
  const merged = await git(path, ['merge-tree', '--write-tree', '--no-messages', trunk, 'HEAD'])
  const tree = await git(path, ['rev-parse', `${trunk}^{tree}`])
  if (isOnBranch && merged.code === 0 && tree.code === 0 && merged.out.trim() === tree.out.trim()) return null
  return `${count(n, 'commit')} not merged`
}

/** A blank line after a list, or the app draws the next title as part of its last item. */
export const spaced = (text: string) => text.replace(/^(- .*)\n(?!- |\n)/gm, '$1\n\n')

const said = (list: Array<string | false>) => list.filter(s => s !== false)

/** `unsure`: nothing known is open, but something went unseen. `none`: no answer. */
export type Row = { kind: 'open' | 'safe' | 'unsure' | 'none'; text: string }

/** A few words; the panel has the files. "Safe to close" is said only when nothing known is open and nothing went unseen. */
export function row(v: Verdict | null, running: Running, unread: number, isPartial: boolean): Row {
  if (v === null) return { kind: 'none', text: 'working' }
  const open = said([
    v.uncommitted.length > 0 && `${v.uncommitted.length} not committed`,
    v.stashed.length > 0 && `${v.stashed.length} stashed`,
    v.unpushed.length > 0 && `${v.unpushed.length} not pushed`,
    v.unmerged.length > 0 && `${v.unmerged.length} not merged`,
    running.tasks.length > 0 && `${running.tasks.length} running`,
    running.timers > 0 && count(running.timers, 'timer'),
    running.leftovers.length > 0 && `${running.leftovers.length} to clean up`,
  ])
  if (open.length > 0) return { kind: 'open', text: open.join(' · ') }
  const state = said([
    v.files > 0 && `${count(v.files, 'file')} ${v.isLocal ? 'committed' : 'pushed'}`,
    prsOf(v) !== '' && `${prsOf(v)} still open`,
    v.waiting.length > 0 && 'no OTA yet',
    v.shippedIn !== null && v.shippedIn,
    v.isServer && 'server publish?',
    (v.vouched ?? []).length > 0 && `${count(v.vouched.length, 'file')} left as is`,
  ])
  const unseen = said([
    isPartial && 'earlier work not tracked',
    unread > 0 && `${count(unread, 'commit')} I could not trace`,
    v.dropped.length > 0 && `${count(v.dropped.length, 'file')} in a dropped commit`,
    v.lost.length > 0 && `${count(v.lost.length, 'file')} in a deleted folder`,
    v.others.length > 0 && `${count(v.others.length, 'file')} changed by something else`,
  ])
  return unseen.length > 0
    ? { kind: 'unsure', text: [`${unseen.length === 1 && v.others.length > 0 ? 'Seems safe' : 'Not sure'}: ${unseen.join(', ')}`, ...state].join(' · ') }
    : { kind: 'safe', text: ['Safe to close', ...state].join(' · ') }
}

/** "PR #12", or "PRs #12, #15": pushed there, the work is safe to leave and still to be merged. */
export function prsOf(v: Verdict): string {
  const all = [...new Set((v.inPr ?? []).map(p => `#${p.pr}`))]
  return all.length === 0 ? '' : `PR${all.length === 1 ? '' : 's'} ${all.join(', ')}`
}

/** An unsure row taken apart: how sure, why, and the rest. */
export function unsureParts(text: string): { lead: string; why: string[]; state: string[] } {
  const [said = '', ...state] = text.split(' · ')
  const cut = said.indexOf(': ')
  return { lead: said.slice(0, cut), why: said.slice(cut + 2).split(', '), state }
}

const keyOf = (root: string, rel: string) => `${root}\0${rel}`
const MAX_CLAIMS = 200

/** The newest claims last, so the oldest fall off. */
export function claim(had: Claims | undefined, at: number, root: string, now: Record<string, string>): Claims {
  const files = { ...had?.files }
  for (const [rel, content] of Object.entries(now)) {
    delete files[keyOf(root, rel)]
    if (content !== '') files[keyOf(root, rel)] = content
  }
  return { at, files: Object.fromEntries(Object.entries(files).slice(-MAX_CLAIMS)) }
}

/** Takes from `others` each file that holds exactly what another session last wrote: that session has it in hand. */
export function settle(v: Verdict, root: string, now: Record<string, string>, all: Array<{ by: string; claims: Claims }>): Verdict {
  const byOf = (rel: string) => (now[rel] ? all.find(a => a.claims.files[keyOf(root, rel)] === now[rel])?.by : undefined)
  return { ...v, others: v.others.filter(f => byOf(f) === undefined), claimed: v.others.flatMap(rel => { const by = byOf(rel); return by === undefined ? [] : [{ rel, by }] }) }
}

/** The row's words with the verdict first, so nobody has to work it out from a count. */
export const verdictOf = (r: Row) => (r.kind === 'open' ? `Don't close yet: ${r.text}` : r.text)

export const SAME = 'Not committed here, but the main branch already holds the same content (nothing to do):'
export const VOUCHED = 'Not on the main branch. Claude checked these and found nothing to keep:'
export const CHECKED = 'The work I did not see was checked.'

export function detail(r: Row, v: Verdict, running: Running, unread: number, isPartial: boolean, isChecked = false, traces: Trace[] = []): string {
  const part = (title: string, list: string[]) => (list.length === 0 ? [] : [title, ...list.slice(0, 20).map(f => `- ${f}`), ...(list.length > 20 ? [`- and ${list.length - 20} more`] : [])])
  return spaced([
    verdictOf(r),
    ...said([
      isPartial && 'This session began before donedone was on, so earlier work was not tracked.',
      unread > 0 && `${count(unread, 'commit')} made in a folder I could not find.`,
      isChecked && CHECKED,
      v.isServer && 'Server files changed. I cannot see whether they were published.',
    ]),
    ...part('The commands that made commits I could not find:', traces.map(t => `${new Date(t.at).toISOString().slice(0, 16)}Z ${t.command}`)),
    ...part('Not committed:', v.uncommitted),
    ...part('Put aside with git stash:', v.stashed),
    ...part('Not pushed:', v.unpushed),
    ...part('Pushed to a branch, not merged:', v.unmerged),
    ...part('In an open pull request, still to be merged:', (v.inPr ?? []).map(p => `${p.rel} (#${p.pr})`)),
    ...part('Merged, waiting for an update:', v.waiting),
    ...part(SAME, v.same ?? []),
    ...part(VOUCHED, v.vouched ?? []),
    ...part('Tried in a temporary copy, since deleted (nothing to do):', v.scratch),
    ...part('Still running:', running.tasks),
    ...part('Yours to clean up (/done clean):', running.leftovers),
    ...part('Committed, but no branch has that commit now:', v.dropped),
    ...part('Edited in a folder since deleted, and in no commit I can find (undone, or lost):', v.lost),
    ...part('Changed in this folder, not by an edit of this session. Probably another session, unless a command here wrote it:', v.others),
    ...part('Being worked on by another session, nothing to do here:', (v.claimed ?? []).map(c => `${c.rel} (${c.by})`)),
  ].join('\n'))
}
