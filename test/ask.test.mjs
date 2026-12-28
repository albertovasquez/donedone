// Shapes of real messages: node --test 'test/*.test.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { asksToClose } from '../plugin/hooks/logic.ts'

test('asking whether this session is finished', () => {
  for (const s of [
    'can we close this session?', 'Can we archive this?', 'can we archive', 'are we free to archive now?', 'Well, are we clear to close?',
    'so we can close this thread?', 'Can this be closed?', 'is it safe to close now?', 'are we all set? should we close session',
    'Are we okay to close this now, or do we need anything else?', 'why we can’t archive this session yet', 'How close are we to closing this?',
    'archive it', 'Yes, archive it', "Let's go ahead and close this session.", 'We can archive this.', 'All pushed.\ncan we close this thread', 'did this ship', 'is it merged yet?',
  ]) assert.equal(asksToClose(s), true, s)
})

test('closing something else, or not closing at all', () => {
  for (const s of [
    'close #2170 too', 'should this be closed now? https://github.com/o/r/issues/12', 'can we close these sessions?', 'can we close this ticket?', 'Close both',
    'archive the finished sessions', 'which ones can be archived?', 'Should those have been closed?', 'I think we are getting close, and I do not need that',
    'I can see we are close - what can we do to make these better', 'Clear the archive.', 'we can close the drawer with a swipe', 'Close it',
    'make it as close as possible', 'when we close it, it animates back', 'keep going', `${'word '.repeat(150)} can we close this session?`,
  ]) assert.equal(asksToClose(s), false, s)
})
