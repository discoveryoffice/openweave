# @deepseek-ai/dsh-group-chat-coordination

English | [中文](README.zh.md)

SQLite coordination ledger for group chat. It owns scheduling truth without
duplicating chat logs or tool output bodies: `works` carry state, `calls`
carry immutable parent-to-child delegation routes, and `waits` carry directed
edges for cycle detection and settlement barriers.

## Tables

- `works` — lifecycle state, priority, revision, progress signature, and
  stagnation count for foreground, task, and room work.
- `calls` — one immutable parent-to-child route per Bot-to-Bot delegation.
  Triggers reject routing changes and a second settlement.
- `waits` — open waits keyed by `(work, kind, target)`. `call` and `ask` waits
  are cycle-checked before insertion.
- `ready` — dispatch queue ordered by priority and enqueue time.

## Cycle detection

`detectWaitCycle(caller, target)` walks open wait edges from `target` and
reports whether adding `caller -> target` closes a cycle. `addWait()` applies
the check and throws `coordination/wait_cycle` or `coordination/ask_cycle`
instead of silently accepting a deadlock. `blockingRequiredWaitsFor()` excludes
foreground work and settled child calls so stale waits do not starve siblings.
