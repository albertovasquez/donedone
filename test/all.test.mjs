// The list of every session: node --test 'test/*.test.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { entryOf, listAll as text, liveSessions, renewed, sessionsOf } from '../plugin/hooks/all.ts'

const listAll = (...a) => text(sessionsOf(...a))
const NOW = 1_700_000_000_000
const H = 3_600_000
const none = { files: 0, uncommitted: [], stashed: [], dropped: [], unpushed: [], unmerged: [], lost: [], scratch: [], shippedIn: null, waiting: [], isLocal: false, isServer: false, others: [], claimed: [], same: [], vouched: [], inPr: [] }
const idle = { tasks: [], timers: 0, leftovers: [] }
const t = rel => ({ root: '/r', remote: 'x', rel, at: 1 })
const entry = (v, o = {}) => ({ ...entryOf(NOW - 5 * H, o.name ?? 'gone', '/r', v, (o.touched ?? []).map(t), o.running ?? idle, o.unread ?? 0, false, o.ask ?? null), isBusy: o.isBusy ?? false })
const live = (id, status = 'idle') => ({ id, name: `S-${id}`, status, since: NOW - 2 * H })
const seen = (id, v, o) => ({ id, entry: entry(v, o), verdict: v })

test('each session under what to do with it', () => {
  const out = listAll(
    [live('me', 'busy'), live('safe'), live('ask'), live('open'), live('unsure'), live('new'), live('broken'), live('busy', 'busy'), live('prompt', 'waiting'), live('moved')],
    [
      seen('me', none), seen('safe', { ...none, files: 3, shippedIn: 'ota-1.0.1' }), seen('ask', { ...none, files: 1 }, { ask: 'Ship it?' }),
      seen('open', { ...none, files: 2, unmerged: ['a', 'b'] }, { running: { ...idle, tasks: ['gate'] } }), seen('unsure', { ...none, others: ['x'] }), seen('broken', null),
      seen('busy', none), seen('moved', none, { isBusy: true }),
      seen('g1', { ...none, unpushed: ['a'] }, { name: 'Forgotten' }), seen('g2', none), seen('g3', none, { name: 'Crashed', isBusy: true }), seen('g4', none, { running: { ...idle, tasks: ['gate'] } }),
    ], 'me', NOW)
  assert.equal(out, `10 sessions open on this machine

Safe to close:
- S-me (this one)
- S-safe · 3 files pushed · ota-1.0.1 (2 h ago)

Needs you:
- S-ask: Ship it? (2 h ago) · Safe to close · 1 file pushed
- S-prompt: a prompt is open (2 h ago) · no answer yet: restart it to get one

Work left:
- S-open: 2 not merged · 1 running (2 h ago)

Not sure:
- S-unsure: 1 file changed by something else (2 h ago)
- S-moved: worked since its last check (2 h ago)

Not known:
- S-new: no answer yet: restart it to get one (2 h ago)
- S-broken: could not check it (2 h ago)

Working now:
- S-busy

Not running, work left:
- Forgotten: 1 not pushed (5 h ago)
- Crashed: stopped in the middle of a turn (5 h ago)

2 sessions not running and safe to close.`)
})

test('an entry holds only what git must be asked again, and what it had to drop is not safe', () => {
  const e = entryOf(NOW, 'n', '/r', { ...none, files: 2, unmerged: ['a'] }, [t('a'), t('b')], idle, 0, false, null)
  assert.deepEqual(e.open.map(x => x.rel), ['a'])
  // Merged since, and shipped.
  assert.deepEqual(renewed(e, { ...none, files: 1, shippedIn: 'ota-2' }), { ...none, files: 2, shippedIn: 'ota-2' })
  assert.deepEqual(renewed(e, { ...none, files: 1, unmerged: ['a'] }).unmerged, ['a'])
  assert.equal(renewed({ ...e, verdict: null }, none), null)
  const many = Array.from({ length: 201 }, (_, i) => `f${i}`)
  const big = entryOf(NOW, 'n', '/r', { ...none, uncommitted: many }, many.map(t), idle, 0, false, null)
  assert.deepEqual([big.open.length, big.unread], [200, 1])
  assert.match(listAll([live('x')], [{ id: 'x', entry: big, verdict: renewed(big, none) }], 'me', NOW), /Not sure:\n- S-x/)
})

test('headless runs and broken files are not sessions', () => {
  const s = o => JSON.stringify({ sessionId: 'a', name: 'A', status: 'idle', statusUpdatedAt: 5, ...o })
  assert.deepEqual(liveSessions([s({ hostSessionId: 'local_1', entrypoint: 'claude-desktop' }), s({ entrypoint: 'claude-desktop' }), s({ entrypoint: 'cli' }), '{"half', '', 'null'].join('\n')).length, 2)
})

test('stashed work and a dropped commit are asked about again', () => {
  const t = rel => ({ root: '/r', remote: 'x', rel, at: 1 })
  const e = entryOf(1, 'n', '/r', { ...none, stashed: ['a'], dropped: ['b'] }, [t('a'), t('b'), t('c')], { tasks: [], timers: 0, leftovers: [] }, 0, false, null)
  assert.deepEqual(e.open.map(f => f.rel), ['a', 'b'])
  assert.deepEqual([e.verdict.stashed, e.verdict.dropped], [[], []])
  const now = renewed(e, { ...none, stashed: ['a'] })
  assert.deepEqual([now.stashed, now.dropped], [['a'], []])
})

test('a closed session that left something, or whose pull request is open, did not end with nothing left', () => {
  const gone = [seen('g1', none), seen('g2', none), seen('g3', { ...none, files: 1, inPr: [{ rel: 'a', pr: 7 }] }, { name: 'Held' })]
  const owed = [{ ids: ['g1'], name: 'gone', text: 'Look at it', at: NOW, ago: '5 h' }]
  assert.equal(text(sessionsOf([], gone, 'me', NOW, owed)), `0 sessions open on this machine

Left for you by closed sessions:
- Look at it (gone, 5 h ago)

Not running, work left:
- Held: PR #7 still open (5 h ago)

1 session not running and safe to close.`)
})
