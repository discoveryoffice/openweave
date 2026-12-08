# @deepseek-ai/dsh-group-chat-tools

English | [中文](README.zh.md)

Model-facing group-chat tools: `delegate_work`, `post_to_group`, `group_relay`,
and `read_group_chat`. Each tool calls the Host `ctx.groupChat` service; none
writes Session events or files directly.

`delegate_work` and `post_to_group(intent: "request")` address members only
through explicit envelopes. `post_to_group(intent: "notice")` writes a visible
message with zero wakes even when the body contains `@all`. `group_relay`
commits a stable anchor for the Web message rail, and `read_group_chat` reads a
bounded slice of the durable group ledger.
