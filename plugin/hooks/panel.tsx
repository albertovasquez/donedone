import type { Elements, RenderChildren } from 'claude-code'

import type { Review, Running, SessionRow, Sessions, Ticket, Trace, Verdict } from '../types'
import { badge, FILL, icon, INK, TINT, TONE } from './icons'
import type { IconName, Step, Tone } from './icons'
import { CHECKED, count, prsOf, SAME, unsureParts, verdictOf, VOUCHED } from './ship'
import type { Row } from './ship'
import { isAllDone, noteKey, progress, ticketStep, ticketWord } from './ticket'

export type Kit = Pick<Elements['desktop'], 'Box' | 'Button' | 'Link' | 'Text'> & { Svg?: Elements['desktop']['Svg'] }

const SHOWN = 6
const OWED_SHOWN = 10
const ITEMS_SHOWN = 15
const GLYPH: Record<Row['kind'], string> = { safe: '✓', open: '!', unsure: '?', none: '●' }

export type Seen = {
  row: Row
  verdict: Verdict | null
  running: Running
  unread: number
  traces: Trace[]
  isPartial: boolean
  isChecked: boolean
  isBlind: Blind
  forYou: string | null
  cleaned: { isOn: boolean; text: string } | null
  sessions: Sessions | 'failed' | null
  tickets: Ticket[]
  repo: string | null
  review: Review | null
}

type Blind = false | 'git' | 'running'

export const blindRow = (what: Blind) => (what === 'running' ? 'could not see what is running' : 'could not read git')
export const blindTitle = (what: Blind) => (what === 'running' ? 'Could not see what this session left running' : 'Could not read git here')

function headline({ row, isBlind, verdict }: Seen): [string, string] {
  if (row.kind === 'none') return isBlind ? [blindTitle(isBlind), 'So I cannot say whether this can close.'] : ['Working', 'The answer comes when the turn ends.']
  if (row.kind === 'open') return ["Don't close yet", row.text]
  if (row.kind === 'unsure') {
    const { lead, why } = unsureParts(row.text)
    return [lead, lead === 'Seems safe'
      ? `${why.join(', ')}, probably another session working in this folder. This session did not edit it. "Check for me" has Claude find out which.`
      : `${why.join(', ')}. Everything else is done. "Check for me" has Claude find out where it came from; press "I checked" only if you already know.`]
  }
  const left = (verdict?.same ?? []).length + (verdict?.vouched ?? []).length
  return ['Safe to close', [verdict !== null && prsOf(verdict) !== '' ? 'Nothing running, and all of it is pushed' : left > 0 ? 'Nothing running, and nothing left that needs saving' : 'Nothing running, unmerged or uncommitted', row.text.slice('Safe to close · '.length)].filter(t => t !== '').join(' · ')]
}

/** How far this session's files have come: the first step some file has not made is where they are stuck. */
export function steps(v: Verdict): Step[] {
  if (v.files === 0) return []
  const all: Array<[string, number, IconName]> = [['Committed', v.uncommitted.length + v.stashed.length, 'commit']]
  if (!v.isLocal) all.push(['Pushed', v.unpushed.length, 'push'], ['Merged', v.unmerged.length + (v.inPr ?? []).length, 'merge'])
  if (v.waiting.length > 0 || v.shippedIn !== null) all.push(['On phones', v.waiting.length, 'phone'])
  const first = all.findIndex(([, left]) => left > 0)
  return all.map(([name, left, icon], i) => ({ name, icon, left, state: first < 0 || i < first ? 'done' : i === first ? 'stuck' : 'ahead' }))
}

const LEFTOVER = 'If you have checked that every file you leave needs no saving (a test copy, or work main already has), end with a line of its own: "Safe to close this session: yes.", with nothing after the yes. That clears the row. Real work left unsaved is a no.'

/** The one next step a press can take, or null. `ask`: what Claude is told; without one the plugin does it itself. */
export function nextStep(v: Verdict | null, running: Running): { key: 'finish' | 'clean'; label: string; ask?: string } | null {
  if (v === null) return null
  const part = (title: string, list: string[]) => (list.length === 0 ? [] : [`${title}: ${list.slice(0, 20).map(f => JSON.stringify(f)).join(', ')}${list.length > 20 ? ` and ${list.length - 20} more` : ''}.`])
  const finish = (label: string, what: string, ...files: string[]) => ({
    key: 'finish' as const, label,
    ask: [`${what} the work this session left, and nothing else.`, ...files, 'Follow this project\'s own rules for checks and for where work lands. If something is held back on purpose, leave it and say so.', LEFTOVER].join(' '),
  })
  const { uncommitted, unpushed, unmerged } = v
  if (uncommitted.length > 0) return finish(v.isLocal ? 'Commit' : 'Commit and push', v.isLocal ? 'Commit' : 'Commit and push', ...part('Not committed', uncommitted), ...part('Not pushed', unpushed))
  if (unpushed.length > 0) return finish('Push', 'Push', ...part('Not pushed', unpushed))
  if (unmerged.length > 0) return finish('Merge', 'Merge', ...part('Pushed, not merged', unmerged))
  // Safe to leave there, but merging it is still the next step. Something to clean up holds the row, so that goes first.
  if (v.stashed.length === 0 && running.leftovers.length === 0 && (v.inPr ?? []).length > 0) return finish('Merge', 'Merge', ...part(`In open ${prsOf(v)}`, v.inPr.map(p => p.rel)))
  // What still needs a person comes first: a stash is no button's to settle.
  if (v.stashed.length === 0 && running.leftovers.length > 0) return { key: 'clean', label: 'Clean up' }
  return null
}

/** The step the work has come to, and the words a pointer on it brings up: every step, then what the row leaves out. */
export function whereAt(row: Row, v: Verdict | null) {
  // Unsure, the question is all the row holds: the buttons beside it need the room, and the panel has the rest.
  if (row.kind === 'unsure') {
    const { lead, why } = unsureParts(row.text)
    const what = why.join(', ').replace(/ I could not trace/, ' to check')
    return { first: lead === 'Seems safe' ? `${lead}: ${what}` : what, rest: [], at: null, word: '', way: [], more: [] }
  }
  const way = v === null ? [] : steps(v)
  const at = way.find(s => s.state === 'stuck') ?? way.at(-1) ?? null
  const [first = '', ...rest] = verdictOf(row).split(' · ')
  // The steps say these already.
  const more = rest.filter(r => !/^\d+ (?:files? (?:pushed|committed)|not \w+)$|^no OTA yet$|^ota-|^PRs? #/.test(r))
  const word = at === null || row.kind === 'open' ? '' : at.icon !== 'phone' ? (at.state === 'stuck' && v !== null && prsOf(v) !== '' ? `${prsOf(v)} still open` : at.name) : at.state === 'stuck' ? 'No OTA yet' : (v?.shippedIn ?? '').replace(/^ota-/, '')
  return { first, rest, at, word, way, more }
}

const MARKS: Record<Step['state'], string> = { done: '✓', stuck: '!', ahead: '○' }
/** A tooltip's own colors, the same on a light and on a dark app: it covers the words beneath it. */
const TIP = { back: '#1f1f1e', ink: '#f5f4ef', faint: '#a3a29c' }

export type Band = { row: Row; verdict: Verdict | null; isBlind: boolean; forYou: string | null; owed: number; step: { key: string; label: string } | null; hasTip: boolean; isIdle: boolean; ticket?: Ticket | null }

/** Who settles what the row did not see: Claude, or the person who already knows. */
function checks({ Box, Button, Svg, Text }: Kit, on: { look: () => unknown; checked: () => unknown }, hasWords: boolean) {
  if (Svg === undefined) return <Box flexDirection="row" gap="sm" alignItems="center" flexShrink={0}><Button key="look" label="Check for me" onPress={on.look} /><Button key="checked" label="I checked" onPress={on.checked} /></Box>
  // On the row the icons alone, each named beside them while the pointer is on it; the panel has room for the words.
  const all = [['look', 'Check for me', 'look', on.look], ['checked', 'I checked', 'tick', on.checked]] as const
  return (
    <Box flexDirection="row" gap="sm" alignItems="center" flexShrink={0}>
      {!hasWords && all.map(([key, label]) => (
        <Box key={`${key}-name`} display="none" flexShrink={0} hover={{ scope: `donedone-${key}`, display: 'flex' }}><Text size="footnote" dimColor>{label}</Text></Box>
      ))}
      {all.map(([key, label, mark, press]) => (
        <Box key={`${key}-hover`} flexShrink={0} hover={{ scope: `donedone-${key}` }}><Button key={key} label={label} plain onPress={press}>
          <Box flexDirection="row" gap="xs" alignItems="center" paddingX={hasWords ? 'md' : 'sm'} paddingY={0.25} backgroundColor={FILL[mark].back} hover={{ scope: `donedone-${key}`, backgroundColor: FILL[mark].lit }}>
            <Svg source={icon(mark, 'onFill')} alt={hasWords ? '' : label} width={16} height={16} />
            {hasWords && <Text color={FILL.ink} weight="medium">{label}</Text>}
          </Box>
        </Button></Box>
      ))}
    </Box>
  )
}

export function bandView(kit: Kit, { row, verdict, isBlind, forYou, owed, step, hasTip, isIdle, ticket = null }: Band, on: { open: () => unknown; step: () => unknown; look: () => unknown; checked: () => unknown }) {
  const { Box, Button, Svg, Text } = kit
  // Not while a turn works: what the last message left may be what it is doing.
  const isAsked = isIdle && row.kind === 'unsure' && step === null
  // Beside the two buttons it would be a third thing to do; the panel says it.
  const you = row.kind === 'none' || isAsked ? null : forYou
  // Between two pieces of work, the one moment for it.
  const waits = owed > 0 && isIdle && row.kind === 'safe' ? `${owed} left for you by closed sessions` : null
  const { first, rest, at, word, way, more } = whereAt(row, verdict)
  const press = step !== null && <Button key={step.key} label={step.label} onPress={on.step} />
  const pair = isAsked && checks(kit, on, false)
  // The ticket's own answer, beside the row's and never part of it.
  const onTicket = ticket !== null && (
    <Box flexShrink={0}><Button key="ticket" label={`Ticket ${ticketWord(ticket)}`} plain onPress={on.open}>
      <Box flexDirection="row" gap="xs" alignItems="center">
        {Svg && <Svg source={icon('ticket', ticketTone(ticket))} alt="Ticket" width={16} height={16} />}
        <Text dimColor>{ticketWord(ticket)}</Text>
      </Box>
    </Button></Box>
  )
  // Around a Box a plain Button has no frame of its own, so the row stays a few words and not a button.
  if (!Svg) return (
    <Box flexDirection="row" gap="md" width="100%" alignItems="center">
      <Box flexGrow={1} flexShrink={1} minWidth={0}><Button key="open" label={row.text} plain onPress={on.open}>
        <Box flexDirection="row" gap="sm" alignItems="center">
          <Text color={TONE[row.kind]}>{GLYPH[row.kind]}</Text>
          {row.kind === 'unsure' ? <Text wrap="truncate-end">{first}</Text> : <Box flexShrink={0}><Text dimColor={row.kind === 'none'}>{first}</Text></Box>}
          {rest.length > 0 && <Text wrap="truncate-end" dimColor>{rest.join(' · ')}</Text>}
          {you !== null && <Text wrap="truncate-end">{`For you: ${you}`}</Text>}
          {waits !== null && <Text wrap="truncate-end">{waits}</Text>}
        </Box>
      </Button></Box>
      {onTicket}
      {press && <Box flexShrink={0}>{press}</Box>}
      {pair}
    </Box>
  )
  // The words give way and the buttons never do: cut off, a button is no button.
  if (pair) return (
    <Box flexDirection="row" gap="md" width="100%" alignItems="center">
      <Box flexGrow={1} flexShrink={1} minWidth={0}><Button key="open" label={row.text} plain onPress={on.open}>
        <Box flexDirection="row" gap="sm" alignItems="center">
          <Box flexShrink={0}><Svg source={badge('unsure')} alt="Not sure" width={18} height={18} /></Box>
          <Text weight="semibold" wrap="truncate-end">{first}</Text>
        </Box>
      </Button></Box>
      {onTicket}
      {pair}
    </Box>
  )
  const tip = hasTip && way.length + more.length > 0
  return (
    <Box flexDirection="row" gap="md" width="100%">
      <Box key="where" hover={{ scope: 'donedone-where' }} flexShrink={0} alignItems="center">
        <Button key="open" label={row.text} plain onPress={on.open}>
          <Box flexDirection="row" gap="md" alignItems="center">
            <Svg source={badge(isBlind ? 'unsure' : row.kind)} alt={isBlind ? 'Not sure' : row.kind === 'none' ? 'Working' : first} width={18} height={18} />
            <Box flexShrink={0}><Text weight={row.kind === 'none' ? 'regular' : 'semibold'} dimColor={row.kind === 'none'}>{first}</Text></Box>
            {at !== null && <Box flexDirection="row" gap="xs" alignItems="center" flexShrink={0}>
              <Svg source={icon(at.icon, TINT[at.state])} alt={at.name} width={16} height={16} />
              {word !== '' && <Text dimColor>{word}</Text>}
            </Box>}
          </Box>
        </Button>
      </Box>
      <Box position="relative" flexDirection="row" gap="md" alignItems="center" flexGrow={1} flexShrink={1} minWidth={0}>
        {onTicket}
        {/* Grows even when empty, so the button always ends the row. */}
        <Box flexGrow={1} flexShrink={1} minWidth={0}>{you !== null && <Button key="you" label={`For you: ${you}`} plain onPress={on.open}>
          <Box flexDirection="row" gap="sm" alignItems="center">
            <Box flexShrink={0}><Svg source={icon('you', 'warning')} alt="For you:" width={16} height={16} /></Box>
            <Text wrap="truncate-end">{you}</Text>
          </Box>
        </Button>}</Box>
        {waits !== null && <Box flexShrink={you === null ? 1 : 0} minWidth={0}><Button key="owed" label={waits} plain onPress={on.open}>
          <Box flexDirection="row" gap="sm" alignItems="center">
            {you === null && <Box flexShrink={0}><Svg source={icon('you', 'warning')} alt="" width={16} height={16} /></Box>}
            <Text wrap="truncate-end" dimColor={you !== null}>{you === null ? waits : `${owed} more`}</Text>
          </Box>
        </Button></Box>}
        {step !== null && <Box flexShrink={0}>{press}</Box>}
        {/* A card holds no floating Box and the band clips one above it, so the tooltip opens beside the icon, over the rest of the row. */}
        {tip && (
          <Box position="absolute" top={0} bottom={0} left={0} right={0} display="none" hover={{ scope: 'donedone-where', display: 'flex' }}
            flexDirection="row" alignItems="center" gap="md" paddingX="sm" backgroundColor={TIP.back} overflow="hidden">
            {way.map(s => (
              <Box flexDirection="row" gap="xs" flexShrink={0}>
                <Text size="footnote" color={s.state === 'ahead' ? TIP.faint : INK[TINT[s.state]]}>{MARKS[s.state]}</Text>
                <Text size="footnote" color={s.state === 'ahead' ? TIP.faint : TIP.ink}>{s.state === 'stuck' ? `${s.left} not ${s.name.toLowerCase()}` : s.name}</Text>
              </Box>
            ))}
            {more.length > 0 && <Text size="footnote" color={TIP.ink} wrap="truncate-end">{more.join(' · ')}</Text>}
          </Box>
        )}
      </Box>
    </Box>
  )
}

const ticketTone = (t: Ticket): Tone => (t.state === 'closed' || isAllDone(t) ? 'success' : t.state === 'open' && ticketStep(t)?.key === 'write' ? 'warning' : 'inactive')

/** The ticket in the panel: what done means, item by item. Without one, the offer to write it. */
function ticketView({ Box, Button, Link, Svg, Text }: Kit, tickets: Ticket[], repo: string | null, review: Review | null, canStep: boolean, on: { ticket: () => unknown; sharpen: () => unknown; create: () => unknown }) {
  const t = tickets.at(-1)
  if (t === undefined) return repo !== null && canStep && (
    <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
      <Text dimColor>No ticket, so nothing here says what done means.</Text>
      <Box flexShrink={0}><Button key="create" label="Write a ticket" onPress={on.create} /></Box>
    </Box>
  )
  const step = canStep ? ticketStep(t, false, review) : null
  const weak = review?.key === noteKey(t) ? review.weak : []
  const others = tickets.slice(0, -1).filter(o => o.state !== 'closed')
  return (
    <Box flexDirection="column" gap="xs">
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
        <Box flexDirection="row" gap="sm" alignItems="center" flexShrink={1} minWidth={0}>
          {Svg && <Box flexShrink={0}><Svg source={icon('ticket', ticketTone(t))} alt="Ticket" width={16} height={16} /></Box>}
          <Box flexShrink={0}><Link href={`https://github.com/${t.repo}/issues/${t.number}`} label={`#${t.number}`} /></Box>
          <Text weight="semibold" wrap="truncate-end">{t.title}</Text>
        </Box>
        <Box flexDirection="row" gap="sm" flexShrink={0}>
          {step?.key === 'check' && <Button key="sharpen" label="Sharpen" onPress={on.sharpen} />}
          {step !== null && <Button key="ticket-step" label={step.label} onPress={on.ticket} />}
        </Box>
      </Box>
      <Text dimColor>{progress(t)}</Text>
      {t.items.slice(0, ITEMS_SHOWN).map(i => (
        <Box flexDirection="row" gap="sm">
          <Box flexShrink={0}><Text color={i.isDone ? 'success' : 'inactive'}>{i.isDone ? '✓' : '○'}</Text></Box>
          <Text dimColor={i.isDone} maxLines={2}>{i.text}</Text>
        </Box>
      ))}
      {t.items.length > ITEMS_SHOWN && <Text dimColor>{`and ${t.items.length - ITEMS_SHOWN} more`}</Text>}
      {weak.map(w => <Text size="footnote" color="warning" maxLines={2}>{`Weak: ${w}`}</Text>)}
      {t.owner !== null && <Text size="footnote">{`Your steps: ${t.owner}`}</Text>}
      {others.length > 0 && <Text size="footnote" dimColor>{`Also taken here: ${others.map(ticketWord).join(', ')}`}</Text>}
    </Box>
  )
}

function Path({ Box, Text }: Kit, path: string) {
  const cut = path.lastIndexOf('/')
  return (
    <Box flexDirection="row" gap="sm">
      <Box flexShrink={0}><Text>{path.slice(cut + 1)}</Text></Box>
      {cut > 0 && <Text dimColor wrap="truncate-end">{path.slice(0, cut)}</Text>}
    </Box>
  )
}

export function panelView(kit: Kit, seen: Seen, on: { finish: () => unknown; clean: () => unknown; again: () => unknown; look: () => unknown; checked: () => unknown; did: (ids: string[], text: string) => unknown; ticket: () => unknown; sharpen: () => unknown; create: () => unknown }) {
  const { Box, Button, Svg, Text } = kit
  const { row, verdict: v, running, unread, traces, isPartial, cleaned, sessions } = seen
  const [title, under] = headline(seen)
  const color = TONE[row.kind]

  const next = nextStep(v, running)
  const section = (mark: IconName, name: string, why: string, list: string[], isPath = true, action?: RenderChildren) =>
    list.length > 0 && (
      <Box flexDirection="column" gap="xs">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap="sm">
          <Box flexDirection="row" gap="sm" alignItems="center">
            {Svg && <Svg source={icon(mark, mark === 'seen' ? 'inactive' : 'warning')} alt="" width={16} height={16} />}
            <Text weight="semibold">{name}</Text>
            <Text dimColor>{String(list.length)}</Text>
          </Box>
          {action}
        </Box>
        {why !== '' && <Text size="footnote" dimColor>{why}</Text>}
        {list.slice(0, SHOWN).map(f => (isPath ? Path(kit, f) : <Text wrap="truncate-end">{f}</Text>))}
        {list.length > SHOWN && <Text dimColor>{`and ${list.length - SHOWN} more`}</Text>}
      </Box>
    )

  const notes = v === null ? [] : [
    isPartial && 'This session began before donedone was on, so its earlier work is not tracked.',
    unread > traces.length && `${count(unread - traces.length, 'commit')} made in a folder I could not find, with no command kept.`,
    seen.isChecked && CHECKED,
    v.isServer && 'Server files changed. I cannot see whether they were published.',
    v.scratch.length > 0 && `${count(v.scratch.length, 'file')} tried in a temporary copy, since deleted. Nothing to do.`,
  ].filter(n => n !== false)

  const track = v === null ? [] : steps(v)
  const others = sessions === null || sessions === 'failed' ? [] : sessions.groups.map(g => ({ ...g, rows: g.rows.filter(r => !r.isSelf) })).filter(g => g.rows.length > 0)
  const owed = sessions === null || sessions === 'failed' ? [] : sessions.owed
  const kindOf = (t: string): Row['kind'] => (t === 'Safe to close' ? 'safe' : t === 'Needs you' || t.endsWith('ork left') ? 'open' : t === 'Working now' ? 'none' : 'unsure')
  const session = (group: string, r: SessionRow) => (
    <Box flexDirection="row" gap="sm">
      {Svg ? <Box flexShrink={0}><Svg source={badge(kindOf(group))} alt={group} width={16} height={16} /></Box> : <Text color={TONE[kindOf(group)]}>{GLYPH[kindOf(group)]}</Text>}
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
        <Box flexDirection="row" justifyContent="space-between" gap="sm">
          <Text wrap="truncate-end" dimColor={group === 'Working now'}>{r.name}</Text>
          {r.ago !== '' && <Box flexShrink={0}><Text size="footnote" dimColor>{r.ago}</Text></Box>}
        </Box>
        {r.ask !== null && <Text size="footnote" maxLines={2}>{r.ask}</Text>}
        {r.state !== '' && <Text size="footnote" dimColor maxLines={2}>{r.state}</Text>}
      </Box>
    </Box>
  )

  return (
    <Box flexDirection="column" gap="lg">
      <Box flexDirection="row" gap="md" alignItems="center">
        {Svg ? <Svg source={badge(seen.isBlind ? 'unsure' : row.kind)} alt={title} width={36} height={36} /> : <Text color={color}>{GLYPH[row.kind]}</Text>}
        <Box flexDirection="column" flexShrink={1}>
          <Text size="heading" weight="semibold">{title}</Text>
          <Text dimColor>{under}</Text>
        </Box>
      </Box>

      {track.length > 0 && (
        <Box flexDirection="row" gap="xs">
          {track.map(s => (
            <Box flexDirection="column" flexGrow={1} width="25%" gap="xs">
              {Svg && <Box height={0.2} width="100%" backgroundColor={s.state === 'done' ? 'success' : s.state === 'stuck' ? 'warning' : 'promptBorder'} />}
              <Box flexDirection="row" gap="xs" alignItems="center">
                {Svg && <Svg source={icon(s.icon, TINT[s.state])} alt="" width={16} height={16} />}
                <Text size="footnote" dimColor={s.state === 'ahead'} {...(s.state === 'stuck' && { color: 'warning' as const })}>
                  {Svg ? s.name : `${s.state === 'done' ? '✓' : s.state === 'stuck' ? '!' : '·'} ${s.name}`}
                </Text>
              </Box>
            </Box>
          ))}
        </Box>
      )}

      {row.kind !== 'none' && seen.forYou !== null && (
        <Box flexDirection="row" gap="sm">
          {Svg && <Box flexShrink={0}><Svg source={icon('you', 'warning')} alt="" width={16} height={16} /></Box>}
          <Box flexDirection="column" gap="xs" flexShrink={1} minWidth={0}>
            <Text weight="semibold">Left for you</Text>
            <Text>{seen.forYou}</Text>
          </Box>
        </Box>
      )}

      {row.kind === 'unsure' && <Box>{checks(kit, on, true)}</Box>}
      {next?.key === 'finish' && <Box><Button key="finish" label={next.label} variant="primary" onPress={on.finish} /></Box>}

      {ticketView(kit, seen.tickets, seen.repo, seen.review, v !== null, on)}

      {v !== null && section('commit', 'Not committed', '', v.uncommitted)}
      {v !== null && section('stash', 'Stashed', 'Put aside with git stash, which no push takes along.', v.stashed)}
      {v !== null && section('push', 'Not pushed', '', v.unpushed)}
      {v !== null && section('merge', 'Not merged', 'Pushed, but only to a branch.', v.unmerged)}
      {v !== null && section('merge', 'In an open pull request', 'Safe to leave, still to be merged.', (v.inPr ?? []).map(p => `${p.rel} (#${p.pr})`), false)}
      {v !== null && section('seen', 'Already on main', SAME.replace(/ \(.*$/, '. Nothing to do.'), v.same ?? [])}
      {v !== null && section('seen', 'Checked, nothing to keep', VOUCHED.replace(/:$/, '.'), v.vouched ?? [])}
      {v !== null && section('phone', 'Waiting for an update', 'Merged, but not on phones yet.', v.waiting)}
      {section('running', 'Still running', '', running.tasks, false)}
      {section('clean', 'To clean up', '', running.leftovers, false, !cleaned?.isOn && <Button key="clean" label="Clean up" onPress={on.clean} />)}
      {v !== null && section('commit', 'Commits I could not trace', 'Made in a folder I could not find, by these commands:', traces.map(t => t.command), false)}
      {v !== null && section('lost', 'In a dropped commit', 'Committed, but no branch has that commit now.', v.dropped)}
      {v !== null && section('lost', 'In a deleted folder', 'Edited there, and in no commit I can find: undone, or lost.', v.lost)}
      {v !== null && section('seen', 'Changed by something else', 'No session says it edited this.', v.others)}
      {v !== null && section('seen', 'Another session is on it', 'Nothing to do here.', (v.claimed ?? []).map(c => `${c.rel} (${c.by})`), false)}
      {cleaned !== null && <Box flexDirection="column" gap="xs">{cleaned.text.split('\n').map(l => <Text dimColor={l.startsWith('- ')}>{l}</Text>)}</Box>}
      {notes.length > 0 && <Box flexDirection="column" gap="xs">{notes.map(n => <Text size="footnote" dimColor>{n}</Text>)}</Box>}

      {owed.length > 0 && (
        <Box flexDirection="column" gap="sm">
          <Text size="heading" weight="semibold">Left for you by closed sessions</Text>
          {owed.slice(0, OWED_SHOWN).map((o, i) => (
            <Box flexDirection="row" gap="sm" justifyContent="space-between" alignItems="center">
              <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
                <Text maxLines={3}>{o.text}</Text>
                <Text size="footnote" dimColor wrap="truncate-end">{`${o.name} · ${o.ago} ago`}</Text>
              </Box>
              <Box flexShrink={0}><Button key={`did-${i}`} label="Done" onPress={() => on.did(o.ids, o.text)} /></Box>
            </Box>
          ))}
          {owed.length > OWED_SHOWN && <Text dimColor>{`and ${owed.length - OWED_SHOWN} older`}</Text>}
        </Box>
      )}

      <Box flexDirection="column" gap="md">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="heading" weight="semibold">Other sessions</Text>
          <Button key="again" label="Refresh" dimColor onPress={on.again} />
        </Box>
        {sessions === null && <Text dimColor>Looking...</Text>}
        {sessions === 'failed' && <Text dimColor>Could not list them.</Text>}
        {sessions !== null && sessions !== 'failed' && others.length === 0 && <Text dimColor>None open.</Text>}
        {others.map(g => (
          <Box flexDirection="column" gap="sm">
            <Text size="footnote" dimColor>{g.title}</Text>
            {g.rows.map(r => session(g.title, r))}
          </Box>
        ))}
        {sessions !== null && sessions !== 'failed' && sessions.safe > 0 && <Text size="footnote" dimColor>{`${sessions.safe} more ended with nothing left behind`}</Text>}
      </Box>
    </Box>
  )
}
