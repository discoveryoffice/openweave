---
description: "Cordis-free coordination data model for handoff trees: request_id receipts, semantic cycle detection, agent status, and result bubbling."
kind: "package-reference"
---

# @deepseek-ai/dsh-handoff-core

English | [中文](README.zh.md)

Cordis-free coordination data model for long-lived DeepSeek Harness agents. Installable on its own; no runtime dependencies.

## Summary

A handoff tree needs one delivery per named job, a structural rule against giving work back to an agent that waits on that work, and a parent result that stays withheld until its children report. This package implements those decisions as pure functions. It does not wire into cordis; a Host driver owns delivery, persistence, and waking agents.

## Idempotent delivery

`requestKey()` scopes a caller-chosen `request_id` to its sender and venue. A private chat and a group are different venues, so the same name in each is a different job. Renaming a segment does not change the sender id and does not reset the name; deleting and recreating a Bot produces a new sender id and a fresh name scope.

`fingerprintRequest()` trims the body, normalizes newlines, and includes the recipient, reply-to, and timing intent. `resolveDelivery()` returns `sent` with a receipt for a new job, `duplicate` with the original receipt for the same name and content, `conflict` for a reused name with different content, and `unknown` when the ledger records an unobserved delivery result.

A ledger entry carries the receipt and a state of `committed`, `sent`, or `unknown`. The Host commits the receipt before sending, records `sent` after confirmation, and records `unknown` when the outcome cannot be observed. An `unknown` entry never resends; the receipt stays the same across retries and restarts. Unnamed requests are never deduplicated.

## Semantic loop guard

`wouldCreateCycle()` walks the wait-for graph from the proposed recipient. It blocks a direct handoff back to an agent that is waiting on the requester, a transitive handoff that would close a longer wait chain, and self-delivery. `WaitEdge` carries the work identity so unrelated jobs do not create a cycle. There are no hop, message, or turn limits.

## Status and result bubbling

`deriveAgentStates()` derives `awaiting-approval`, `switching-segment`, `working`, `waiting-for-agent`, or `idle` from the graph and pending approvals. Status is advisory for list-style views and never enters a model prompt on its own.

`bubbleResults()` withholds a parent result until every child result for that consumer is known. When children return, the Host wakes and continues the parent, then delivers the parent result with all child outcomes upstream once.

## Host wiring contract

This module only computes decisions. A Host-side coordination plugin owns the durable ledger, commits receipts before sending, records unknown outcomes without retrying, adds wait edges when a Bot starts waiting, wakes parents after the last child result, and logs every handoff line that becomes model-visible so model-visible ⟺ logged holds.

## Model Experience

None, as the pure coordination core returns decisions to the Host and registers no prompt, schema, or model-visible text.

#### KV Cache effect

No direct effect; a Host that renders a handoff decision owns any prompt text and its prefix-cache behavior.

## Known Limitations and Deferred Work

- The core holds no durable receipt ledger; the Host must commit receipts before sending.
- It never delivers messages, wakes agents, or writes Session events; all effects stay in the Host.
- Result bubbling reports readiness only; the Host owns wake-up and single upstream delivery.
