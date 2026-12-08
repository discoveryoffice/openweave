# @deepseek-ai/dsh-group-chat-protocol

English | [中文](README.zh.md)

Cordis-free group-chat protocol: branded identities, three-way routes, mention
resolution, and the `groupChat` fold state.

This package owns no runtime service, file I/O, or Cordis context. It defines
the pure rules shared by the Host group-chat service, model-facing tools, the
Remote controller, and the Web client.

## Three-way routes

A message carries an explicit routing envelope with one of four kinds:

- `visible` (alias `note`): written to the group ledger with zero model wakes.
  Bot-authored `@Name` text is display-only and never addresses a recipient.
- `invite`: grants one speaking opportunity. The user's `@Name` invites named
  members; `@all` invites every member; an unaddressed message invites the room
  admin or all members in turn, depending on the room mode.
- `call` (alias `request`): the only route that creates a Bot-to-Bot delegation.
- `result`: settles a call back to its fixed caller without creating a new edge.

`addressedMembers()` and `explicitCallees()` resolve recipients only from an
explicit envelope, never from message body text. `classifyBotGroupSpeech()`
applies the zero-echo rule when a Bot finishes a group turn.

## Mentions

`mentionSpans()` resolves `@Name` and `@all` outside code blocks, inline code,
Markdown links, email-style addresses, paths, and DSH conversation references.
The longest Bot name matches first and names are case-insensitive. The Host and
the Web client use the same rule so displayed mentions match addressed members.

## Projection

`groupChatStateSchema` validates the full fold state, `initialGroupChatState()`
creates an empty state, and `foldGroupChat()` folds committed group events into
a new read model. Registry events replace whole snapshots; message, invocation,
context, anchor, and delegation events upsert by identity; unrelated events
return the same state reference.
