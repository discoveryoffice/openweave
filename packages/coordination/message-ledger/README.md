---
description: "Cordis-free append-only message ledger: single write entry, derived tail and anchor views, delivery status, and unread grouping."
kind: "package-reference"
---

# @deepseek-ai/dsh-message-ledger

English | [中文](README.zh.md)

Cordis-free append-only message ledger for long-lived DeepSeek Harness agents. Installable on its own; no runtime dependencies.

## Summary

One group message should have one authoritative record, not separate copies in a tool result, a state snapshot, a memory log, and an archive. This package implements the ledger as an immutable sequence with a single append entry. Every consumer derives a view from that sequence. It does not wire into cordis, write files, or deliver messages; a Host driver owns persistence and transport.

## Append-only ledger

`appendEntry()` is the only write entry. It assigns a gap-free sequence, freezes the new record, and returns a new ledger; earlier records and the input array are never changed. Group ledgers use `groupLedgerId()`, and Bot-pair ledgers use `pairLedgerId()` with sorted participants so both sides resolve to the same ledger. Private chats stay in their own Session and do not enter a ledger. Records carry a visible kind, full body, sender, time, and kind-specific fields for anchors and delivery confirmations. There is no count or age cleanup.

## Derived views

`tailCache()` derives the newest visible rows with bounded previews and a total body length, matching the small tail kept in a state snapshot. `reconcileTail()` reuses an up-to-date cache and rebuilds it only when the ledger has advanced. `readFull()` reads the authoritative full body up to a read limit and reports whether it was truncated, so a compact snapshot never becomes the only copy of a long message.

## Anchor cells

`anchorRef()` resolves a tool-call anchor to its sequence. `entriesAfterAnchor()` returns the visible rows from that anchor to the next anchor; two anchors with no messages between them produce an empty cell. `anchorCells()` groups rows for every anchor in order. A Host tool result carries only the anchor id and `from` sequence, so resizing or truncating tool results cannot remove chat rows.

## Delivery and unread views

`deliveredMessages()` lists only messages with a matching `delivered` record. A Bot-pair ledger records a request before delivery and confirms it afterwards, so a pending request never appears in the conversation view. `mergeUnreadBySender()` collapses unread messages after a cursor into one group per sender, preserving each sequence in ledger order.

## Host wiring contract

A Host-side coordination plugin owns ledger files: it reads a ledger once into memory, serializes appends in order, reloads when a read-only window observes growth, and deletes the ledger when its group is deleted. It derives UI rows, member reads, memory evidence, and IM views from this core. Any handoff line that becomes model-visible must be logged by the Host so model-visible ⟺ logged holds.

## Model Experience

None, as the pure ledger core computes immutable views and registers no prompt, schema, or model-visible text.

#### KV Cache effect

None; the Host owns any prompt text derived from ledger views and its prefix-cache behavior.

## Known Limitations and Deferred Work

- The core performs no file IO; a Host owns ledger files, read windows, serial writes, and deletion.
- No automatic retention or cleanup policy is applied; growth is bounded only by the owning product.
- Anchor cells are data, not a rendered UI; Host views own presentation and refresh timing.
