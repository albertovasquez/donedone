import { commitDirs, count, locate, TEMPORARY, trunkOf } from './ship.ts'
import type { Git } from './ship'

/** The lines of a transcript worth reading here: shell commands that commit, or that make a repository. For `grep -E`. */
export const WANTED = '"name":"Bash".*git[^|;&]* (commit|cherry-pick|revert|am|init|clone|worktree add)'

type Ran = { at: string; command: string; cwd: string }
type Made = { at: string; said: string; subject: string | null; makes: string[] }

const MAKES = /\bgit(?:\s+-[cC]\s+(?:"[^"]*"|'[^']*'|\S+))*\s+(?:init|clone|worktree\s+add)\b[^|;&\n]*/g
const COMMITS = /\bgit\b[^|;&\n]*?\s(?:commit|cherry-pick|revert|am)\b[^|;&\n]*/g
const flat = (s: string, most: number) => s.replace(/\s+/g, ' ').trim().slice(0, most)

/** The shell commands in a transcript's lines, oldest first. A cut or foreign line is passed over. */
export function commandsIn(found: string): Ran[] {
  const by = new Map<string, Ran>()
  for (const l of found.split('\n')) {
    try {
      const o = JSON.parse(l)
      for (const b of o.message?.content ?? [])
        if (b.type === 'tool_use' && b.name === 'Bash' && typeof b.input?.command === 'string') by.set(b.id, { at: o.timestamp ?? '', command: b.input.command, cwd: o.cwd ?? '/' })
    } catch {
      // Not a whole line of it.
    }
  }
  return [...by.values()]
}

const subjectOf = (command: string) => /\scommit\b[^\n]*?\s-\w*m\s*(?:"([^"\n]+)|'([^'\n]+)|([^\s"']+))/.exec(command)?.slice(1).find(s => s !== undefined)?.trim() ?? null

const nameOf = (dir: string) => dir.slice(dir.lastIndexOf('/') + 1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const names = (dir: string) => new RegExp(`(?:^|[\\s/"'])${nameOf(dir)}(?:$|[\\s/"'])`)

/** The commit in a command that is for `dir`, where it makes several. */
function commitIn(command: string, dir: string): string {
  const all = command.match(COMMITS) ?? [command]
  return all.find(c => names(dir).test(c)) ?? all[0] ?? command
}

/** Every commit whose folder is no repository now: how that folder was made, and whether a commit of the same name is on main in one of `roots`. */
export async function homeless(git: Git, ran: Ran[], roots: string[], home?: string): Promise<string> {
  const isRepo = new Map<string, boolean>()
  const lost = new Map<string, Made[]>()
  const kept = new Map<string, number>()
  for (const r of ran) for (const dir of commitDirs(r.command, r.cwd, home)) {
    if (dir !== null && !isRepo.has(dir)) isRepo.set(dir, (await locate(git, dir)) !== undefined)
    if (dir !== null && isRepo.get(dir)) {
      kept.set(dir, (kept.get(dir) ?? 0) + 1)
      continue
    }
    const key = dir ?? 'a folder its command names only by a variable'
    const one = dir === null ? r.command : commitIn(r.command, dir)
    const said = flat(one, dir === null ? 400 : 160)
    lost.set(key, [...(lost.get(key) ?? []), { at: r.at, said, subject: subjectOf(r.command.slice(Math.max(0, r.command.indexOf(one)))), makes: r.command.match(MAKES) ?? [] }])
  }
  const landed = new Map<string, string>()
  if (lost.size > 0) for (const root of new Set(roots)) {
    const main = await trunkOf(git, root, ['origin'])
    if (main === undefined) continue
    // A minute early: git keeps whole seconds.
    const first = Date.parse([...lost.values()].flat().map(m => m.at).sort()[0] ?? '')
    const from = Number.isNaN(first) ? '1970-01-01' : new Date(first - 60_000).toISOString()
    for (const l of (await git(root, ['log', '--format=%h %s', `--since=${from}`, main, '--'])).out.split('\n')) {
      const cut = l.indexOf(' ')
      if (cut > 0) landed.set(l.slice(cut + 1), `${l.slice(0, cut)} on ${main.replace('refs/remotes/', '')} in ${root}`)
    }
  }
  const parts = [...lost].map(([dir, all]) => {
    const last = all.at(-1)?.at ?? ''
    const own = all.flatMap(m => m.makes)
    const how = (own.length > 0 ? own : ran.filter(r => r.at <= last).flatMap(r => r.command.match(MAKES) ?? []).filter(m => names(dir).test(m))).map(m => flat(m, 160))
    return [
      `${dir}${TEMPORARY.test(dir) ? ' (temporary, gone or no repository now)' : dir.startsWith('/') ? ' (gone or no repository now)' : ''}: ${count(all.length, 'commit command')}`,
      ...(how.length > 0 ? [`  made by: ${[...new Set(how)].slice(-3).join(' ; ')}`] : []),
      ...all.slice(-6).map(m => `  - ${m.at.slice(0, 16)}Z ${m.said}${m.subject !== null && landed.has(m.subject) ? ` => same subject as ${landed.get(m.subject)}` : ''}`),
      ...(all.length > 6 ? [`  - and ${all.length - 6} earlier`] : []),
    ].join('\n')
  })
  return [
    ...(parts.length > 25 ? [`${parts.length - 25} earlier folders are left out.`] : []),
    ...parts.slice(-25),
    ...(kept.size > 0 ? [`The rest went to folders that are repositories now: ${[...kept].map(([dir, n]) => `${dir} (${n})`).join(', ')}.`] : []),
  ].join('\n')
}
