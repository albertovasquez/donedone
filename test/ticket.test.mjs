import assert from 'node:assert/strict'
import { test } from 'node:test'

import { askedFor, claimsIn, itemsOf, linked, ownerSteps, progress, readTicket, refIn, sessionTitle, tick, ticketDetail, ticketStep, titled, titleIn, unreadTicket } from '../plugin/hooks/ticket.ts'

const said = r => (r === null ? null : `${r.repo ?? ''}#${r.number}`)

test('claims as sessions really type them', () => {
  const claims = c => claimsIn(c, '/w', '/h').map(x => `${x.isTaken ? '+' : '-'}${said(x.ref)} ${x.dir}`)
  assert.deepEqual(claims('gh issue edit 2257 --add-assignee @me >/dev/null && echo claimed'), ['+#2257 /w'])
  assert.deepEqual(claims('gh issue edit 2242 --repo o/r --add-assignee @me # priority-override: the owner named #9'), ['+o/r#2242 /w'])
  assert.deepEqual(claims('rtk gh issue edit 1 --add-assignee "@me" && gh issue edit 2 --add-assignee @me'), ['+#1 /w', '+#2 /w'])
  assert.deepEqual(claims('cd ~/Work/s && gh issue edit 7 -R o/s --remove-assignee=@me'), ['-o/s#7 /h/Work/s'])
  assert.deepEqual(claims('cd "$X" && gh issue edit https://github.com/o/r/issues/8 --add-assignee @me'), ['+o/r#8 null'])
  for (const c of [
    'gh issue edit 5 --add-label P1', 'gh issue edit 5 --add-assignee bob', 'echo "gh issue edit 5 --add-assignee @me"', 'gh issue edit "$n" --add-assignee @me',
    "cat > a.md <<'EOF'\ngh issue edit 5 --add-assignee @me\nEOF\n", 'gh issue comment 5 --body "x"',
  ]) assert.deepEqual(claims(c), [], c)
})

test('a message that sets a ticket to work on', () => {
  for (const [s, r] of [
    ['work on #12', '#12'], ['Start #1585: the thing', '#1585'], ['please implement ticket 1231', '#1231'], ['https://github.com/o/r/issues/8', 'o/r#8'], ['#12', '#12'],
    ['ok, can you fix o/r#4 now?', 'o/r#4'], ['Continue with issue 9.\nIt blocks #10.', '#9'], ['work https://github.com/o/r/issues/8#issuecomment-3', 'o/r#8'], ["Let's do #3", '#3'], ['start working on #6 now', '#6'], ['start [7](https://github.com/o/r/issues/7) next', 'o/r#7'],
  ]) assert.equal(said(askedFor(s)), r, s)
  for (const s of [
    'is #12 done?', 'did we fix #12?', "don't start #12", 'after #12 lands, clean up', 'start on #12 once this is live', '#12 is blocked', 'work on #12\nwork on #13', 'fix 3 things', 'review https://github.com/o/r/pull/8', 'close #12', 'fix the row in #abc',
  ]) assert.equal(askedFor(s), null, s)
})

test('a title that names one ticket', () => {
  for (const [s, r] of [['#2152 Solver says', '#2152'], ['Work #2080 Mini half', '#2080'], ['Ticket 1231 placement', '#1231'], ['A/B measurement #1870 pkrr-game', '#1870'], ['Work 2080', '#2080']]) assert.equal(said(titled(s)), r, s)
  for (const s of ['10x solver', '#1 and #2', 'PR #12 review', 'Ideas board row #15', 'Fix 3 bugs', 'color #123abc']) assert.equal(titled(s), null, s)
})

test('/done ticket takes a number, a reference or an address', () => {
  assert.deepEqual(['12', '#12', 'o/r#12', 'https://github.com/o/r/issues/12#x', 'ticket 12', 'x', '12 13'].map(s => said(refIn(s))), ['#12', '#12', 'o/r#12', 'o/r#12', '#12', null, null])
})

const BODY = ['## Why', '- not this', '', '## Acceptance', '', 'Each can fail:', '', '- [x] **One** is', '  wrapped', '- [ ] Two with `code`', '  - a detail', '- Three is plain', '', '- [ ] ~~Dropped~~', '```', '- [ ] in a fence', '```', '### By hand', '1. Four', '', '## Retest', '- nor this', 'Owner steps: the phone check, the grant', ''].join('\n')

test('the done list: boxes and plain lines under its heading, and nothing else', () => {
  assert.deepEqual(itemsOf(BODY), [
    { text: 'One is wrapped', isDone: true }, { text: 'Two with code', isDone: false }, { text: 'Three is plain', isDone: false }, { text: 'Four', isDone: false },
  ])
  assert.deepEqual(itemsOf('Text\n- plain\n- [X] a\r\n- [ ] b\r\n').map(i => [i.text, i.isDone]), [['a', true], ['b', false]])
  assert.deepEqual(itemsOf('## Done when\n- Headless:\n  - [ ] a\n  - [x] b\n- [ ] c\n  - [x] its step\n').map(i => i.text), ['a', 'b', 'c'])
  assert.deepEqual(itemsOf('**Acceptance criteria**\n- a\n\n**Why**\n- b\n').map(i => i.text), ['a'])
  assert.deepEqual(itemsOf('## Done (step 1, diagnosis only)\n- a\n'), [])
  assert.deepEqual(itemsOf('Just prose.'), [])
  assert.equal(ownerSteps(BODY), 'the phone check, the grant')
  for (const s of ['Owner steps: none', 'Owner steps: none.', 'nothing', '- **Owner steps:** None, all local']) assert.equal(ownerSteps(s), null, s)
  assert.equal(ownerSteps('**Owner steps:**\n- one\n- two\n\nmore'), 'one; two')
})

test('ticking changes one line and adds its proof, and no other byte', () => {
  const lines = BODY.split('\n')
  const at = (n, was) => tick(BODY, n, was, 'abc123').body?.split('\n')
  const two = [...lines]
  two.splice(9, 2, '- [x] Two with `code`', '  - a detail', '  - Proof: abc123')
  assert.deepEqual(at(2, 'Two with code'), two)
  assert.equal(at(3)[11], '- [x] Three is plain')
  assert.ok(at(4).includes('1. [x] Four') && at(4).includes('   - Proof: abc123'))
  // Each tick is seen as done after it, and the list keeps its length.
  let body = BODY
  for (const n of [2, 3, 4]) body = tick(body, n, undefined, 'p').body
  assert.deepEqual(itemsOf(body).map(i => i.isDone), [true, true, true, true])
  assert.match(tick('- [ ] a\r\n- [ ] b\r\n', 1, 'a', 'p').body, /^- \[x\] a\r\n  - Proof: p\r\n- \[ \] b\r\n$/)
  assert.match(tick(BODY, 1, 'One is wrapped', 'p').no, /already/)
  assert.match(tick(BODY, 9, undefined, 'p').no, /no item 9/)
  assert.match(tick(BODY, 2, 'Something else', 'p').no, /not in the ticket any more/)
  // Moved meanwhile: found by its words, not its number.
  assert.match(tick(BODY, 2, 'Three is plain', 'p').body, /- \[x\] Three is plain/)
})

const read = (o, code = 0) => readTicket(code, JSON.stringify({ title: 'T', state: 'open', body: '', isPr: false, labels: [], ...o }), { repo: 'o/r', number: 5 }, 1)

test('what GitHub answers', () => {
  assert.equal(read({ isPr: true }), 'none')
  assert.equal(readTicket(1, '{"message":"Not Found","status":"404"}', { repo: 'o/r', number: 5 }, 1), 'none')
  assert.equal(readTicket(-1, '', { repo: 'o/r', number: 5 }, 1), null)
  assert.equal(readTicket(0, '{"title":"cut', { repo: 'o/r', number: 5 }, 1), null)
  const box = '## Acceptance\n- [x] a\n'
  assert.equal(progress(read({})), 'open, no done list')
  assert.equal(progress(read({ labels: ['health-flag'] })), 'open')
  const epic = read({ subs: { total: 8, completed: 3 } })
  assert.deepEqual([progress(epic), ticketStep(epic)], ['3 of 8 tickets closed', null])
  assert.equal(progress(read({ body: `${box}- b` })), '1 of 2 done')
  assert.equal(progress(read({ body: box })), 'all done, still open')
  assert.equal(progress(read({ body: `${box}\nOwner steps: phone` })), 'all done, your steps left')
  assert.equal(progress(read({ body: `${box}- b`, state: 'closed' })), 'closed, 1 of 2 ticked')
  assert.equal(progress(unreadTicket({ repo: 'o/r', number: 5 })), 'not read yet')
  assert.deepEqual([read({}), read({ body: box }), read({ body: `${box}- b` }), read({ state: 'closed' }), read({ labels: ['nightly-red'] })].map(t => ticketStep(t)?.label), ['Define done', 'Close ticket', 'Check ticket', undefined, undefined])
  assert.match(ticketStep(read({ body: `${box}\nOwner steps: phone` })).ask, /"phone"[\s\S]*leave the ticket open/)
})

test('the newest link is the current one, and closed ones make way', () => {
  const t = (number, state = 'open') => ({ ...unreadTicket({ repo: 'o/r', number }), state, title: `t${number}` })
  assert.deepEqual(linked([t(1), t(2, 'closed')], t(3)).map(x => x.number), [1, 3])
  assert.deepEqual(linked([t(1), t(2)], t(1)).map(x => x.number), [2, 1])
  assert.match(ticketDetail([t(1), t(3)]), /^Ticket o\/r#3 "t3": open, no done list\nAlso taken here: #1 open, no done list$/)
  assert.equal(ticketDetail(null), '')
})

test('session titles', () => {
  const long = sessionTitle({ number: 5, title: 'word '.repeat(40).trim() })
  assert.ok(long.length <= 80 && /^#5 word .*word\.\.\.$/.test(long))
  const label = (title, mark) => titleIn(JSON.stringify({ title, label: `"${title}"${mark}, folder /x` }))
  assert.equal(label('A', ' (auto-generated title)').isOurs, true)
  assert.equal(label('A', ' (title set by an agent)').isOurs, true)
  assert.equal(label('10x solver', '').isOurs, false)
  assert.equal(label('A" (auto-generated title)', '').isOurs, false)
  assert.equal(titleIn('nope'), null)
})
