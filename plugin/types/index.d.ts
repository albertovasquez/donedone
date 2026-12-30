/** A file this session changed, in the repository that holds it. `at`: its last edit here, in ms.
 * `isCommitted`: it went into a commit seen here, last at `committedAt`, perhaps before that edit.
 * `checkedAs`: the content Claude looked at and found nothing to keep in, until the next edit or commit.
 * `isUndone`: git was seen to hold no change of it, so its folder can go. */
export type Touched = { root: string; remote: string; rel: string; at: number; isCommitted?: boolean; committedAt?: number; isUndone?: boolean; checkedAs?: string }

/** What the session began with. `isRepo`: its folder was in git, so git failing there later is an error.
 * `isPartial`: it had already run turns, so earlier edits are unseen.
 * `isChecked`: the person vouched for what was unseen. `checked`: the files among it, each with the content vouched for. */
export type Baseline = { dirty: string[]; isRepo: boolean; isPartial: boolean; isChecked?: boolean; checked?: Record<string, string> }

export type Verdict = {
  /** How many files this session changed that git knows of. */
  files: number
  uncommitted: string[]
  /** Put aside with git stash, which no push takes along. */
  stashed: string[]
  /** Committed here, but no branch has that commit now: dropped on purpose, or lost. */
  dropped: string[]
  unpushed: string[]
  /** Pushed, but only to a branch: the remote's main branch does not have it. */
  unmerged: string[]
  /** In no commit git can find, and the folder they were edited in is gone: undone before that, or lost. */
  lost: string[]
  /** Edited in a temporary copy that was deleted without a commit to a real remote: an experiment, not work. */
  scratch: string[]
  /** App files that are merged: the update that carries them all, or those still waiting for one. */
  shippedIn: string | null
  waiting: string[]
  /** Some of it is in a repository with no remote, so there is nowhere to push. */
  isLocal: boolean
  /** Server files changed: publishing them leaves no mark git can show. */
  isServer: boolean
  /** Changed in the session's folder since it began, by a shell command or another session. */
  others: string[]
  /** Changed there too, but each holds just what another session last wrote in it: `by`, that session's name. */
  claimed: Array<{ rel: string; by: string }>
  /** Not committed, but the remote's main branch holds just the same content. */
  same: string[]
  /** Not on the main branch, and Claude found nothing to keep in it. */
  vouched: string[]
  /** Pushed, and in a pull request that is still open: nothing to lose, but still to be merged. */
  inPr: Array<{ rel: string; pr: number }>
}

/** What a session's own edits left in each file, by root and path, so another session in the same folder can tell them from its own. */
export type Claims = { at: number; files: Record<string, string> }

/** A shell command left running; it is over once nothing holds `path`, its output file, open. */
export type Shell = { id: string; path: string; what: string }

/** What outlives the turn. `leftovers`: Metros, simulators and worktrees this session still owns. */
export type Running = { tasks: string[]; timers: number; leftovers: string[] }

/** A session's answer as the other sessions on this machine read it. */
export type Entry = {
  at: number
  name: string
  root: string
  /** Null when git could not be read. Its open files are in `open`, not here. */
  verdict: Verdict | null
  open: Touched[]
  unread: number
  running: Running
  isPartial: boolean
  /** It has worked since this answer, so the answer may be old. */
  isBusy: boolean
  /** The question its last turn ended on. */
  ask: string | null
  /** The ticket it works on and how far that is, in words. Not in an entry from before tickets. */
  ticket?: string | null
}

/** One thing that has to be true for a ticket to be done. */
export type TicketItem = { text: string; isDone: boolean }
/** A GitHub issue this session works on, as last read. `state` is unread until GitHub first answers.
 * `owner`: the steps it keeps for its owner. `isFiled`: a machine files and closes its kind, so it has no done list. `subs`: the tickets under it, for an epic. `at`: when it was read. */
export type Ticket = { repo: string; number: number; title: string; state: 'open' | 'closed' | 'unread'; items: TicketItem[]; owner: string | null; isFiled: boolean; subs: { all: number; closed: number }; at: number }
/** What a small model said of a ticket's done list. `key`: the list it read, so a changed one is read again. */
export type Review = { key: string; isGood: boolean; weak: string[]; draft: string[]; questions: { ask: string; recommend: string }[] }
/** The current one last. Null until one was linked or refused, which is when the session's title may still name it. */
export type Tickets = Ticket[] | null

/** Every session on this machine, grouped by what to do with it. */
export type Sessions = { open: number; groups: Array<{ title: string; rows: SessionRow[] }>; safe: number; owed: OwedRow[] }
/** `ask`: what it waits on the person for. `ago`: when it last did something, empty for the one asking. */
export type SessionRow = { name: string; isSelf: boolean; ask: string | null; state: string; ago: string }

/** What a session's closing message left for the person, kept past its closing. */
export type Owed = { at: number; name: string; items: string[] }
/** One of those. `ids`: every closed session that says so. `n`: the number `/done #n` clears it by, absent when none could be given. */
export type OwedRow = { ids: string[]; name: string; text: string; at: number; ago: string; n?: number }
/** The numbers given out, the same in every session. `last` only grows: a number is never given to a second thing. */
export type Numbers = { last: number; of: Record<string, number> }

/** A shell line whose commit the row could not find. */
export type Trace = { at: number; command: string }

/** One "Safe to close" the row gave, kept so a wrong one can be found afterwards.
 * `by`: git alone, Claude's yes, or the person's press; the last two with what they settled. Lists hold the first 40; `total` counts every file. */
export type Safe = { at: number; name: string; root: string; text: string; total: number; files: string[]; by: 'git' | 'claude' | 'person'; settled: string[] }

declare module 'claude-code' {
  interface PluginState {
    donedone: {
      touched: Touched[]
      baseline: Baseline | null
      verdict: Verdict | null
      running: Running
      shells: Shell[]
      timers: number
      /** Whether a timer that dies with the session was made here. */
      isTimed: boolean
      /** Whether anything was asked in this session yet; the row waits for it. */
      isBegun: boolean
      /** What could not be read, so there is no verdict; else none only while a turn works. */
      isBlind: false | 'git' | 'running'
      /** What the panel shows below this session, as of its last press; null until looked up. */
      sessions: Sessions | 'failed' | null
      /** What Clean up did, shown until the next press of the row. `isOn`: still at it. */
      cleaned: { isOn: boolean; text: string } | null
      /** The question this session waits on the person for. */
      ask: string | null
      /** What Claude's last message said is left for the person. */
      left: string | null
      /** How many things closed sessions left for the person in the last days. */
      owed: number
      /** Commits made where the row could not look. */
      unread: number
      /** The shell lines that made the newest of those, oldest first. */
      traces: Trace[]
      tickets: Tickets
      /** The GitHub repository of the session's folder, where a new ticket would go. */
      repo: string | null
      /** The current ticket's done list as judged. */
      review: Review | null
    }
  }
}
