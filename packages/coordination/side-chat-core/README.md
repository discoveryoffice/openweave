---
description: "Cordis-free side-chat data model: snapshot balancing, homogeneous no-tool requests, follow-up threads, retry decisions, and log-only traces."
kind: "package-reference"
---

# @deepseek-ai/dsh-side-chat-core

English | [中文](README.zh.md)

Cordis-free side-chat data model for long-lived DeepSeek Harness agents. Installable on its own; no runtime dependencies.

## Summary

A user may want to ask one quick question while a Bot is working. Putting that question in the main chat either waits for the turn or changes its route, and either way it permanently enters model history. This package computes the data for a side panel answer: take a fresh snapshot, keep the request homogeneous with the Session, forbid tool execution, carry only completed side-chat follow-ups, and leave a trace that is not model-visible. It does not dispatch a model call or persist a thread.

## Claim and snapshot balance

`claimSideChat()` rejects group venues, attachments, empty questions, and snapshots with no route. Those inputs stay in the ordinary input box with an explicit reason. Accepted claims continue the latest thread unless it still has a pending turn, in which case a new thread is opened.

`balancedMessages()` truncates at the last assistant turn whose tool calls have no results. DSH commits a tool-calling assistant message before its results arrive, and a provider rejects that unbalanced history. Steps still in flight stay outside the snapshot, so an answer may lag behind the Bot's current work.

## Homogeneous no-tool request

`buildSideChatRequest()` copies the snapshot's system prefix, route, effort, tool declarations, and tool history. The Host logs the exact request before dispatch and must not execute any tool call the model returns. `resolveToolCallAttempt()` allows one retry after a tool-call response; a second tool-call response fails the turn. The output cap comes from the snapshot route, so reasoning and the answer share the provider's normal budget.

Completed follow-ups are appended from the same thread in order. Failed, cancelled, and pending turns are excluded; another side-chat thread is never read into this one.

## Turn outcomes and traces

`recordSideChatOutcome()` settles only the pending turn and returns a new frozen thread. It records a text answer, a tool-call failure, an output-limit failure with partial text, or a cancellation. `renderSideChatTrace()` produces the UI trace with a fixed notice that no operation was executed. The trace is log-only and never enters the Bot's model-visible history or memory.

## Host wiring contract

A Host-side plugin owns input claim through the input-trigger lifecycle, takes a fresh committed Session snapshot per question, logs the exact request before dispatch, dispatches with the snapshot route, ignores or retries tool-call blocks as decided by the core, cancels in-flight calls, and records usage with kind `side`. Threads live in Bot-owned side-panel storage; closing a tab deletes one thread, while collapsing the panel keeps all of them. Once an answer is injected into the main Session it becomes model-visible input and must be recorded as a durable message, not just a trace.

## Model Experience

None, as the pure core computes request specs and traces but registers no prompt, schema, or model-visible text.

#### KV Cache effect

None; the Host copies the snapshot system prefix to preserve prefix reuse, and this package registers no prompt text.

## Known Limitations and Deferred Work

- The core takes no snapshot itself; the Host must supply a committed Session view.
- It never dispatches a model call, executes a tool, cancels a request, or records usage.
- Threads are data only; durable side-panel storage and tab lifecycle remain Host responsibilities.
