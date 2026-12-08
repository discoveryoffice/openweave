# @deepseek-ai/dsh-group-chat-ledger

English | [中文](README.zh.md)

Append-only JSONL storage for group chat. One book is one file; a record is
written before any reader sees it, and a change to a record is another record
rather than a rewrite.

## Record model

Each line is one JSON record with a gap-free sequence, an author, a full body,
an event kind, and a timestamp. Anchor records mark cell boundaries used by
the Web message rail. A line cut by an interruption is not a record; the next
append prefixes a newline so the cut line is skipped on replay.

## Store surface

`createGroupLedger({ home })` returns a handle with `append`, `records`,
`range`, `after`, `anchorAt`, `nextAnchor`, `lastSeq`, `flush`, and `drop`.
Writes to one book are serialized. `bookFile()` keeps plain ids readable and
hashes other ids into a 32-character hex stem. `parseBook()` exposes the pure
JSONL parser for tests and detached readers.
