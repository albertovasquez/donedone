// What "Check for me" hands Claude about commits in folders that are gone. Real git, in a temporary folder.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { commandsIn, homeless, WANTED } from '../plugin/hooks/trace.ts'

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = async (dir, args) => {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env })
  return { code: r.status ?? -1, out: r.stdout ?? '' }
}
const sh = (cwd, command) => execFileSync('bash', ['-c', command], { cwd, env, stdio: 'pipe' })

test('commits in folders that are gone, each with how the folder came to be and whether main has it', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'donedone-')))
  try {
    sh(top, 'git init -q --bare -b main o.git && git clone -q o.git real 2>/dev/null && cd real && git commit -q --allow-empty -m start && git push -q origin HEAD:main && git remote set-head origin main')
    const ran = []
    let at = Date.now()
    const run = (command, cwd = top) => {
      sh(cwd, command)
      ran.push({ type: 'assistant', timestamp: new Date((at += 1000)).toISOString(), cwd, message: { content: [{ type: 'tool_use', id: `t${ran.length}`, name: 'Bash', input: { command } }] } })
    }
    run('git init -q trial && cd trial && git commit -q --allow-empty -m "only a test"')
    run('git clone -q o.git copy')
    run('git commit -q --allow-empty -m "fix: one; and two" && git push -q origin HEAD:main', join(top, 'copy'))
    run('git clone -q o.git left')
    run("git -C left commit -q --allow-empty -m 'never pushed'")
    run('git commit -q --allow-empty -m here', join(top, 'real'))
    run(`W=$(echo ${top}/left); cd "$W" && git commit -q --allow-empty -m 'by a variable'`)
    run('echo "no git here"')
    run('git init -q x1 && git init -q x2 && git -C x1 commit -q --allow-empty -m "in one" && git -C x2 commit -q --allow-empty -m "in two"')
    sh(top, 'rm -rf trial copy left x1 x2 && cd real && git fetch -q')
    const file = join(top, 's.jsonl')
    writeFileSync(file, [...ran, ran[0]].map(r => JSON.stringify(r)).join('\n') + '\n{"cut')

    const found = spawnSync('grep', ['-a', '-E', WANTED, file], { encoding: 'utf8' }).stdout
    const read = commandsIn(`${found}\nnot json\n`)
    assert.equal(read.length, ran.length - 1, 'each command once, and none that has no git in it')
    const out = (await homeless(git, read, [join(top, 'real')])).split('\n')
    const of = name => {
      const i = out.findIndex(l => l.startsWith(name.startsWith('a ') ? name : join(top, name)))
      assert.notEqual(i, -1, name)
      const next = out.findIndex((l, j) => j > i && !l.startsWith('  '))
      return out.slice(i, next).join('\n')
    }
    assert.match(of('trial'), /\(temporary, gone[^)]*\): 1 commit command\n  made by: git init -q trial\n  - \S+Z git commit -q --allow-empty -m "only a test"$/)
    assert.match(of('copy'), /made by: git clone -q o\.git copy\n.*=> same subject as \w+ on origin\/main in \S+real$/)
    assert.match(of('left'), /made by: git clone -q o\.git left\n.*never pushed'$/)
    assert.match(of('x1'), /"in one"$/)
    assert.match(of('x2'), /"in two"$/)
    assert.match(of('a folder its command names only by a variable'), /: 1 commit command\n  - \S+Z W=/)
    assert.equal(out.at(-1), `The rest went to folders that are repositories now: ${join(top, 'real')} (1).`)
  } finally {
    rmSync(top, { recursive: true, force: true })
  }
})
