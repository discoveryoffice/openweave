---
description: "Host plugin wiring side-chat core to a `/side` command, snapshot-scoped no-tool auxiliary requests, and log-only records."
kind: "package-reference"
---

# @deepseek-ai/dsh-side-chat

English | [中文](README.zh.md)

Host plugin for private side-panel questions in DeepSeek Harness. It connects `@deepseek-ai/dsh-side-chat-core` to the commands registry and the LLM service without changing the main conversation history.

## Summary

A user may ask one quick question while a Bot is working. This plugin registers `/side`, claims the question from the current Session snapshot, dispatches one homogeneous no-tool auxiliary request, and returns the answer in the command result. The Bot's main history is untouched: the question and answer stay in a side thread, and only log-only records are appended to the Session.

Both `timeoutMs` and `fallbackOutputCap` are required configuration. The plugin never substitutes a hidden default for either value. The output cap comes from the logged request header's `maxTokens`, falling back to `fallbackOutputCap` when the header omits it.

## Command and claims

The command descriptor is `{ name: 'side', input: { hint: '<question>' } }` and declares no attachments. A claim uses `claimSideChat()` with the optional group-chat venue probe: a service is recognized only when its `view(sessionId)` returns a view, and a probe failure is treated as private. Group venues, attachments, empty questions, and a missing request route are rejected with readable text; the rejected draft is never consumed.

## Request and dispatch

The snapshot reads `requestHeader()`, `deriveMessages()`, `toolHistory()`, and `id` from the receiving Session. The route preserves provider, model, reasoning effort, the logged tool-declaration names, and the output cap. The exact frozen request is recorded as `plugin:side-chat/request` before `call.stream()` runs, including `purpose: 'side'`, `sessionId`, `system`, and `messages`.

Only text deltas are accepted. A tool-call delta or block is retried once with a freshly prepared call; a second tool-call response fails the turn. A `max-tokens` finish keeps the partial text and settles the turn as an output-limit failure. Cancellation settles as cancelled, and other failures are reported as errors. `recordSideChatOutcome()` settles the pending turn and `renderSideChatTrace()` produces `plugin:side-chat/trace`; a usage chunk produces `plugin:side-chat/usage` with `kind: 'side'`.

## State and records

Threads live in an in-memory `Map` keyed by Session and thread id. The minimum implementation intentionally does not persist them: a product Host must move threads to durable side-panel storage, where closing a tab deletes one thread and collapsing the panel keeps the others. Plugin records are ignorable and never enter the model-visible surface; injecting an answer into the main Session is a separate, explicitly logged operation.

## Model Experience

None, as the plugin registers no model-visible input; auxiliary requests are recorded by the Host as plugin records.

#### KV Cache effect

None; the snapshot system prefix is copied verbatim to preserve prefix reuse, and no prompt text is registered by this package.

## Known Limitations and Deferred Work

- Threads are in memory only; a Host must persist them before the side panel is product-visible.
- Group-chat venue detection depends on an optional `groupChat.view()` service; every Session is treated as private when that service is absent.
- Client-side side-panel UI, tab lifecycle, and durable cancellation across restart are not part of this package.
