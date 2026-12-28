/** The verb: not "we are close", "how close" or "the archive". */
const CLOSE = String.raw`(?:(?<!\b(?:are|is|be|getting|get|how|pretty|as|the|we're) )(?:close|archive)|\b(?:closed|closing|archived))`
const THIS = String.raw`(?:(?:out |off |down )?(?:this|it|the|that)(?: (?:session|thread|chat|one|work))?)`
const END = String.raw`(?=\s*$|\s+(?:now|right now|yet|safely|or|and|after|since|for|once|when|before|if|session)\b|\s*[,;:-])`
/** "can we close this session?", "are we free to archive?", "so we can close this thread" */
const MAY = new RegExp(String.raw`\b(?:can|could|should|are|is|may|able|okay|ok|safe|clear|free|good|cannot|can't)\b.*\b${CLOSE}(?: ${THIS})?${END}`, 'i')
/** "archive it", "let's go ahead and close this session" */
const DO = new RegExp(String.raw`^(?:(?:yes|yeah|ok|okay|no|so|then|please|just|let's|lets|go ahead and|and)[ ,]*)*(?:archive (?:it|this)|close (?:out )?(?:this|the) (?:session|thread|chat))\b`, 'i')
const SHIPPED = /^(?:so )?(?:did (?:this|it|that) (?:ship|land|merge|go out)|is (?:this|it|that) (?:merged|shipped|pushed|done done))(?: yet)?$/i
/** A ticket, a PR or several of something is being closed, not this session. */
const OTHER = /#\d|\b(?:those|these|which|ones|sessions|tickets)\b.*\b(?:closed|archived)\b|\b(?:close|closed|closing|archive|archived) (?:these|those|them|both|all|the (?!session|thread|chat|work)|this (?:ticket|issue|pr|epic|slice))/i

/** Whether a message asks if this session is finished. Read by rule, not by a model, from how it was really asked. */
export function asksToClose(text: string): boolean {
  if (text.length > 600 || /\/(?:issues|pull|milestone)\/\d/.test(text)) return false
  return text
    .replace(/’/g, "'")
    .split(/[.?!\n]+(?:\s|$)/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .some(s => SHIPPED.test(s) || (!OTHER.test(s) && (MAY.test(s) || DO.test(s))))
}

const FOR_YOU = /^[\s>*_-]*(?:what(?:'s| is) )?(?:left|waiting|remaining) (?:for|on) (?:you|me)\b[*_ ]*:[*_]*\s*(?:[-*]\s+|\d+\.\s+)?(\S.*)$/gim
/** Closing is the row's own subject, so "archive this session" is not a second thing to do. */
const ARCHIVE = /^(?:archive|close) (?:this|it|the)(?: session)?\s*(?:[,;.]?\s*(?:and|then)\s+|[.,;]\s*|$)/i

const SAID = /^[\s*_-]*(?:\d+[.)]\s+)?[*_]*safe to close(?: (?:this|the) session)?\s*[*_]*[:?][*_\s]*(\S.*)$/gim

/** Whether a closing message says, in a bare "yes", that this session can close. The last such line counts.
 * Anything after the yes may take it back ("yes, though a.txt is not saved"), and no list of words catches every way to, so nothing may follow but the same said again ("yes, you can close this session"). */
export function saysClosed(answer: string): boolean {
  // Quoted, the line is being talked about, not said.
  const spoken = answer.replace(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1|(?![\s\S]))/gm, '').replace(/^\s*>.*$/gm, '')
  const said = [...spoken.matchAll(SAID)].at(-1)?.[1] ?? ''
  return /^yes(?:, (?:you can (?:now )?(?:close|archive) (?:this|the) session|(?:this|the) session (?:can (?:close|be closed|be archived)|is safe to (?:close|archive))))?[.!*_\s]*$/i.test(said)
}

const BULLET = /^\s*(?:[-*]|\d+[.)])\s+(\S.*)$/
const MAX_LEFT = 10

/** What a closing message leaves for the person, one entry each: its "Left for you:" line and the bullets under it.
 * Empty when it says nothing is left, null when it does not say. The last such line counts. */
export function leftList(answer: string): string[] | null {
  const text = answer.replace(/’/g, "'")
  const last = [...text.matchAll(FOR_YOU)].at(-1)
  if (last === undefined) return null
  const said = [last[1] ?? '']
  for (const l of text.slice(last.index + last[0].length).split('\n').slice(1)) {
    const bullet = BULLET.exec(l)?.[1]
    if (bullet !== undefined) said.push(bullet)
    else if (l.trim() !== '') break
  }
  // "Two things:" only leads in.
  if (said.length > 1 && /:[*_\s]*$/.test(said[0] ?? '')) said.shift()
  return said.map(inShort).filter(s => s !== null).slice(0, MAX_LEFT)
}

function inShort(said: string): string | null {
  const text = said.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').trim()
  if (/^(?:nothing|none)\b(?!.*\b(?:but|except)\b)/i.test(text)) return null
  const rest = text.replace(ARCHIVE, '').replace(/^or (?:say|tell me|just say)\b[^.;]*\barchive\b[^.;]*/i, '').replace(/[.\s]+$/, '').slice(0, 160)
  return rest === '' ? null : rest.charAt(0).toUpperCase() + rest.slice(1)
}

/** The same for the row: the first, and how many more. */
export function leftForYou(answer: string): string | null {
  const [first, ...more] = leftList(answer) ?? []
  return first === undefined ? null : more.length > 0 ? `${first} (and ${more.length} more)` : first
}

/** The question a closing box holds, or null when it only asks to close, which the row itself answers. */
export const askForYou = (asked: string): string | null =>
  /^(?:(?:can|shall|should) (?:i|we) |want me to |ready to )?(?:archive|close) (?:this|it|the)(?: (?:session|one))?(?: now)?[?.\s]*$/i.test(asked) || asked.trim() === '' ? null : asked.slice(0, 120)

/** One thing that holds the row, as the note names it. `key` tells it from every other. */
export type Item = { key: string; text: string }
const NAMED = 5

/** The items a note names: what Claude was not told of yet, a few at a time. */
export const toName = (items: Item[], told: Set<string>): Item[] => items.filter(i => !told.has(i.key)).slice(0, NAMED)

/** What Claude reads beside a message when something new holds this session open, so its closing words and the row cannot disagree. Short: it stays in the conversation. */
export const noteFor = (row: string, named: Item[], others: number) =>
  [
    `donedone holds this session open: ${row}. For when you close, nothing to do now.`,
    ...named.map(i => `- ${i.text}`),
    ...(others > 0 ? [`- and ${others} more`] : []),
    'The line "Safe to close this session: yes.", with nothing after the yes, settles only what you were named here: write it once you looked at each and none needs saving (a test copy, or work main has). Anything real, running or stashed is a no.',
  ].join('\n')

/** What the "Check for me" button asks, as the person would. `commits`: what donedone found in the transcript, or null. */
export const checkAsk = (found: string, id: string, commits: string | null) =>
  [
    'Check what the donedone row is unsure about in this session, so that I do not have to. It found:',
    '',
    found,
    '',
    ...(commits === null ? [] : ['Every commit this session made in a folder that is no repository now, read from its transcript just now (a command that was refused or failed made none):', commits, '']),
    'Trace every open item to where it came from:',
    commits === null
      ? `- Commits it could not find: use the commands it lists. For any it has no command for, search this session's transcript, ~/.claude/projects/*/${id}.jsonl, for its git commit commands. Say which repository each commit went to and whether it is on the main branch there. A test repository in a deleted temporary folder is nothing to do.`
      : `- Commits it could not find: they are among the commits listed above, so settle that list; which of them were counted does not matter. A repository made for a test (git init, or a clone of one) in a deleted temporary folder is nothing to do. A copy of a real repository is settled only when its commit is on main there: check the ones with no match by subject. Only for one the list leaves unclear, search ~/.claude/projects/*/${id}.jsonl for its folder.`,
    '- Files changed by something else: search the transcripts of the other sessions in this folder for the path, and name the session that made the change.',
    '- Anything else it lists as open: look, and say what it was. What it marks "nothing to do", pushed or checked is settled: do not trace it again.',
    'Only look: do not change, commit, delete or stop anything. Read transcripts by search, never whole. How donedone counts does not matter here, so do not read its code.',
    'Answer with what is open first, if anything: what it was, when and where it was made, whether it can still be recovered, and what I have to decide. Then what needs nothing, in as few lines as you can: one for all the test repositories together, one for each real repository with the commit on main that settles it. Say nothing of what was settled before you looked. End with a line of its own: "Safe to close this session: yes.", with nothing after the yes, if you settled every item and none is open work of this session, which also clears the row; otherwise "Safe to close this session: no." and, in a few words, what is open or could not be traced.',
  ].join('\n')

/** What Claude reads beside the question. It says what was not looked at, so silence is not taken for a no. */
export const answerFor = (found: string, hasTicket = false) =>
  [
    'The donedone plugin checked this session just now, from git and this machine, because the person asked whether it is finished:',
    '',
    found,
    '',
    'Its first line is the verdict. "Safe to close" is a yes; if it names an open pull request, say that it is still to be merged. "Seems safe" is a yes once the named file is seen not to be work of this session: compare it with what you did here, and say which it is rather than asking the person. "Not sure" means look into what it could not see before answering. Once you have looked at every part of it and none is open work of this session, write the line "Safe to close this session: yes.", with nothing after the yes on it, and the row above the prompt turns to "Safe to close" too; if you could not settle a part, do not write yes. "Don\'t close yet" is a no: say what is open, however small. One exception: files not committed, pushed or merged that need no saving. If you looked at every one and each is a leftover (a test copy, or work the main branch already has), write that same line, and the row turns too. Real work that is not saved, something running, a stash, a timer or something to clean up is always a no. Never answer yes in other words while the row says otherwise.',
    'Answer from this. Do not run git status, git log or process checks again for what it covers; look further only where it says it could not see.',
    ...(hasTicket ? ['The ticket is a second answer beside the first line, never part of it: a session can be safe to close with its ticket unfinished. Say both, and name what is left on the ticket.'] : []),
    `It does not know about: ${hasTicket ? 'other tickets' : 'open tickets'}, whether a server change was published, timers in the desktop app, other sessions, or what was promised in this conversation. Name any of those you know to be open.`,
    'It is a reading, not permission: archive, delete or stop something only if the person said to.',
  ].join('\n')
