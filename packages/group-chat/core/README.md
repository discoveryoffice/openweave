# @deepseek-ai/dsh-group-chat-core

English | [中文](README.zh.md)

Host group-chat service: Session events, projection, three-way message routing,
and Bot session orchestration. Session events are the sole source of truth; the
per-group JSONL ledger holds full message bodies and the SQLite coordination
database holds delegation state.

## Service

`ctx.groupChat` is a Cordis service configured from `cordis.yml`. It owns
`createRoom`, `upsertMember`, `registerBot`, `postMessage`,
`setInvocationStatus`, and `postBotReply`. Registry mutations append a whole
`group/room` snapshot; messages append `group/message`; invocations and their
exact model-visible context append `group/invocation` and `group/context`.

`view(sessionId)` returns the complete projected read model and never returns
null, so the optional side-chat venue probe recognizes group Sessions and
declines to open a side chat in them.

## Zero echo

`postMessage` resolves user `@Name` mentions into `invite` routes and calls
`delegate_work`-style `call` routes from explicit envelopes only. Bot reply text
is classified with `classifyBotGroupSpeech()`: answering an open call becomes a
`result`, everything else becomes `visible`. A Bot-authored `@Name` in the body
never wakes another member.
