# donedone

**Is this session done done?** A Claude Code plugin that answers in a row above
the prompt, from git and not from memory. With a ticket, it also says how far
the ticket is.

**[Read the manual](docs/MANUAL.md)**: every state, button and command, what it
costs and what it can miss.

## What it does

1. **Done.** Which files this session changed, and whether each is committed,
   pushed and merged.
2. **Close.** "Safe to close", or what still holds the session open.
3. **Clean up.** The servers, simulators and worktrees the session still owns.
4. **Ticket.** The GitHub ticket it works on, and how much of its done list is
   proven.

Anything that is not one of these four does not go in.

## Install

```bash
claude plugin marketplace add albertovasquez/donedone
claude plugin install donedone@donedone
```

## The manual and the site

`docs/MANUAL.md` is the one place that says what the plugin does. The site is
one page, `site/index.html`, built from it and from `site/page.html`:

```bash
node site/build.mjs
```

`test/manual.test.mjs` fails when a command, a button or a row state is missing
from the manual, or when the page was not built again after a change.

It is live at [donedone.io](https://donedone.io). A push does not publish it.

## For whoever changes the plugin

- The update tags and app folders are pkrr-game's, written in
  `plugin/hooks/ship.ts`. Android emulators are not covered.
- A commit is seen from `git commit`, `cherry-pick`, `revert` and `am`.
- On 2026-12-28 Haiku was tried on 40 real tickets with a list and 6 lists
  spoiled on purpose. It called all 6 weak, and 3 of the 40, which read fine to
  us: so Claude is told it may drop a finding it can see is wrong.

## Test

```bash
(cd plugin && claude plugin validate . && claude plugin test .)
node --test --test-concurrency=2 'test/*.test.mjs'
```

## Status

New, and on trial since 2026-12-25. Expect it to change.

## License

[MIT](LICENSE)
