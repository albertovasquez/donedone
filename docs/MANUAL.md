# The donedone manual

donedone is a plugin for Claude Code. It puts one row above your prompt that answers "is this session done?", so you know when you can close it without losing work. It reads git, what is still running and your GitHub ticket. It does not go by what Claude remembers.

There are two answers, side by side:

- **The session**: can I close this, or would something be lost?
- **The ticket**: how much of what we agreed on is proven?

They are separate on purpose. A session can be safe to close with its ticket half done, and the row says both.

## Install

You need [Claude Code](https://code.claude.com/docs) and git. For tickets and pull requests you also need the [GitHub command line tool](https://cli.github.com), signed in.

```bash
claude plugin marketplace add albertovasquez/donedone
claude plugin install donedone@donedone
```

Start a new session, or restart the ones you have open. To update later:

```bash
claude plugin marketplace update donedone
claude plugin update donedone@donedone
```

## Your first session

1. **Start with a ticket.** Write "fix #123". donedone links the ticket, names the session after it in the desktop app and hands Claude its done list. No ticket? Work as you always do: everything about closing works without one.
2. **Let Claude work.** The row says "working" during a turn. When the turn ends, the answer is there.
3. **Press the button.** It is always the next step: Commit and push, then Merge, then Check ticket.
4. **Close when it says "Safe to close".** If you are in doubt, ask "can we close this session?". Claude gets the same answer the row has.

## The row

The row comes with your first message. Before that there is no session to close, so nothing is shown.

| It says | It means | What to do |
| --- | --- | --- |
| working | Claude is in a turn. | Wait. The answer comes when the turn ends. |
| Safe to close | Nothing is running, uncommitted or left behind. | Close it. |
| 3 not committed, 2 not pushed, 1 not merged | Files this session changed have not got that far. | Press the button. |
| 1 stashed | Work was put aside with git stash, which no push takes along. | Ask Claude to bring it back or drop it. |
| 1 running, 1 timer | A background task, an agent or a timer is still at work. | Wait, or ask Claude to stop it. |
| 2 to clean up | This session still owns a server, a simulator or a worktree. | Press Clean up. |
| Seems safe | A file changed that this session did not edit. It is probably another session's. | Check for me, or I checked. |
| Not sure | Something could have been missed, such as a commit in a folder that is gone. | Check for me, or I checked. |
| 1 in a dropped commit, 1 in a deleted folder | Work was there, and no branch or commit donedone can find holds it now. It was undone, or lost. | Check for me, before you close. |
| 2 left as is | Files that were checked and need no saving. The session is still safe. | Nothing. |

Work pushed to an open pull request is safe to leave. The row then says "Safe to close" and "PR #7 still open", and offers Merge.

In the desktop app, rest the pointer on the row to see every step: committed, pushed, merged. Press the row to open the panel.

## The buttons

The row shows one button at most: the next step. The work's own steps come first. The ticket's step comes once nothing of the work is open.

| Button | What happens |
| --- | --- |
| Commit and push | Claude commits and pushes the files this session changed, by your project's rules. In a repository with no remote it says Commit. |
| Push | Claude pushes what is committed. |
| Merge | Claude merges what is pushed. |
| Clean up | donedone does this itself, with no model. See [Clean up](#clean-up). |
| Define done | The ticket has no done list. Claude asks you what done means and writes the list. |
| Sharpen ticket | The done list looks weak and nothing on it is ticked. Claude asks you what is missing and rewrites it. |
| Check ticket | Claude looks for proof of each open item, ticks the proven ones and tells you what is left. |
| Close ticket | Every item is ticked. Claude takes a last look and closes the ticket. |

A button hands Claude the step as your own request, so it takes a turn. Clean up is the only one that does not.

### When it is not sure

- **Check for me** has Claude find out where the change came from. If nothing needs saving, the row turns to "Safe to close".
- **I checked** is for when you already know. It settles only what the panel showed you at that moment.

A later change to the same file is a new question, and the row asks again.

## Ask in your own words

Write "can we close this session?", "is this merged?" or "archive it". donedone recognises the question and puts its answer beside your message, so Claude does not have to guess. Questions about something else, such as "can we close this ticket?", are left alone.

Claude can settle what git cannot see, for example that an uncommitted file is only a test copy. It does so by ending with the line "Safe to close this session: yes." That counts only for files donedone named to it, and only until they change. It never settles running work, a stash, a timer or something to clean up.

## The panel

Press the row to open it. From top to bottom:

- The answer in full, with the reason.
- How far the work has come: Committed, Pushed, Merged.
- What Claude's last message left for you to do.
- The ticket and its done list, with Sharpen, the ticket's next step, or Write a ticket when there is none.
- Every file behind the answer, grouped by what it still needs.
- What closed sessions left for you, each with a Done button.
- Your other sessions on this machine, and whether each one can close. Refresh looks again.

If there is no room for a panel, type `/done` for the same in text.

## Tickets

### Link one

Any of these does it, strongest first:

1. You type `/done ticket 123`, `/done ticket owner/repo#123` or the ticket's address.
2. Claude takes it with `gh issue edit 123 --add-assignee @me`.
3. Your message sets the work: "fix #123" or "start working on #123".
4. The session's title names exactly one ticket.

A message that only mentions a ticket links nothing. The last two link only a ticket that is open. `/done ticket none` unlinks it and changes nothing on GitHub.

### The session takes its name

In the desktop app the session becomes "#123 its title". donedone replaces only a title that the app or an agent gave. A name you typed stays.

### The done list

donedone reads the entries under a heading such as "Acceptance", "Definition of done" or "Done when". Without one it reads every checkbox in the ticket. An epic counts its closed sub-tickets. An "Owner steps:" line is shown as your steps.

```markdown
## Acceptance
- [ ] The total on the invoice matches the cart, in `invoice.test.ts`
- [ ] The page loads in under 1 second on a phone
- [ ] It is live on the shop

Owner steps: approve the new wording
```

A good item is one thing someone else can check and find false. "It works well" is not one.

### A tick comes with proof

When an item is proven, Claude ticks it on GitHub and writes one line of proof under it: a commit, a test that ran, a number.

```markdown
- [x] The total on the invoice matches the cart, in `invoice.test.ts`
  - Proof: invoice.test.ts passes, 14 of 14, in commit 3f2a91c
```

donedone reads the ticket again before each tick. If the item changed or is ticked already, it refuses.

### Is the list any good?

A list that proves nothing cannot tell you when you are done, so each new list is judged once, by Haiku.

- **No list:** Claude settles one with you before it builds.
- **A weak list:** Claude tells you what is weak in one line and offers `/done ticket sharpen`. You hear this at most twice for a ticket.
- **A good list:** you hear nothing.

The questions come with a recommended answer each. Claude looks up facts instead of asking you, and shows you the list before it writes it to the ticket. If you have the [`grilling` skill](https://github.com/mattpocock/skills), it uses that. Otherwise it uses donedone's own short version.

### Write a new one

`/done ticket new`, or Write a ticket in the panel, has Claude write a ticket for the work of this session. It first looks for an open ticket that already covers it.

## What closed sessions left for you

When Claude ends with a line such as "Left for you: approve the wording", that line outlives the session. Once the session is closed, a safe row in another session says "1 left for you by closed sessions", counting the last 2 days. The panel lists the newest 10 of the last 30 days. Press Done to clear one.

`/done all` lists them too, the newest 20, each with a number and a button. `/done #1` clears number 1, and `/done #1 #3` clears both. The reply names what it cleared.

An item keeps its number in every session, and no other item ever gets it. So a number from an old list clears that item or nothing. Tickets are apart: `/done ticket 123` never clears an item, and `/done #123` never links a ticket.

This is not a to-do list. Nothing else goes in.

## Clean up

Clean up stops the servers and simulators this session started and removes the worktrees it made. It keeps a worktree, and says why, unless all of these are true:

- everything in it is merged
- nothing runs in it
- git ignores no file there that a build would not bring back

It never forces anything and never deletes a branch. Today it knows only the tools of the pkrr-game project.

## Commands

| Command | What it does |
| --- | --- |
| `/done` | The answer in full, with the files and the ticket. |
| `/done ticket` | The ticket and its done list. |
| `/done ticket 123` | Links a ticket. |
| `/done ticket new` | Has Claude write a ticket for this session's work. |
| `/done ticket sharpen` | Has Claude rework the done list with you. |
| `/done ticket none` | Stops following the ticket. |
| `/done clean` | Cleans up what this session left. |
| `/done all` | The answer for every session on this machine, and what closed ones left for you, each with a number. |
| `/done #1` | Clears that item of what closed sessions left. Takes several: `/done #1 #3`. |
| `/done log` | Every "Safe to close" it gave, with the files behind it and whether it rests on git, on Claude's word or on yours. |

## What it costs

The row uses no tokens. These do:

| When | About |
| --- | --- |
| Something new holds the session open | 150 tokens beside your next message |
| You ask whether you can close | 250 tokens, more with many files |
| A ticket is linked, or its list changes | 250 to 800 tokens |
| A new done list is judged | One Haiku call: 2,600 tokens in, 200 out |
| You press a button, except Clean up | The turn Claude takes |

donedone uses the least costly thing that can do the job:

| Work | Model |
| --- | --- |
| Find the ticket, name the session, read, count and tick the list | None. It is plain code |
| Judge the list, draft better items, prepare the questions | Haiku. If it does not answer, the check is skipped and no other model is asked |
| Read a lot of code to check or write a list | One Sonnet agent, which Claude is told to use |
| Ask you the questions, and build | The model your session is on |

## What it can miss

- A file changed by a shell command shows as changed by something else, or through the commit that takes it.
- A commit is seen only when the command names it, not when a script makes it.
- A timer made to outlive the session is not counted, since closing does not cancel it. In the desktop app, the next wake-up of a `/loop` may not be counted either.
- A tick is Claude's word plus its proof line. donedone does not check the proof.
- An edit someone else makes to the ticket in the second it takes to tick an item is lost. GitHub has no way to refuse that.
- A done list written as a paragraph is not read.
- The judge is a small model and can be wrong. On 40 real tickets it called 3 good lists weak, and it caught all 6 lists that were spoiled on purpose.
- It cannot see whether a server change was published. The row asks "server publish?" instead.
- Updates to phones and Clean up are written for the pkrr-game project.

## When something looks wrong

| You see | Why, and what to do |
| --- | --- |
| No row at all | The session began before the plugin was installed. Restart it. |
| earlier work not tracked | donedone was turned on in the middle of this session. Press Check for me. |
| could not read git | git did not answer in this folder. Type `/done` to try again. |
| "fix #123" links nothing | It is closed, it is a pull request, or the GitHub tool is not signed in. Run `gh auth status`. |
| The session keeps its old name | You typed that name, or you are not in the desktop app. |
| The ticket is behind | It is read again after a turn, at most every five minutes. Type `/done ticket` to read it now. |
