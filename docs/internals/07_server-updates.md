# Server updates

The desktop app is the only updater: it replaces the bundled server. There is no headless, npm, or
background-service self-update, so a foreground server process never rewrites itself.

## Client acknowledgement

Desktop updates use a two-phase handoff (prepare token while connected, commit after receiving it)
because installing stops the bundled backend.

## Recovering interrupted threads

- On startup, retire effects tied to the lost process before admitting new work.
- Persist restart-continuation intent in the durable outbox and wait for activation before running
  it so slow providers never delay readiness.
- Cap consecutive crash recoveries per unfinished turn so a crashing turn cannot loop forever.
- Never auto-continue a turn that is archived, settled, snoozed, user-stopped, or waiting on a
  blocking user action (approval, question, or secret).
