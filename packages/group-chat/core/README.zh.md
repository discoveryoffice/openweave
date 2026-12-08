# @deepseek-ai/dsh-group-chat-core

[English](README.md) | 中文

Host 群聊服务：Session 事件、投影、三态消息路由与 Bot 会话编排。Session 事件是
唯一真相源；每群一本 JSONL 账本保存消息全文，SQLite 协调库保存委派状态。

## 服务

`ctx.groupChat` 是由 `cordis.yml` 配置的 Cordis 服务，提供 `createRoom`、
`upsertMember`、`registerBot`、`postMessage`、`setInvocationStatus` 与
`postBotReply`。注册表变更追加完整的 `group/room` 快照；消息追加
`group/message`；调用及其精确的模型可见上下文追加 `group/invocation` 与
`group/context`。

`view(sessionId)` 返回完整的投影读模型且永不返回 null，因此可选的侧聊场地探测
能识别群聊 Session 并拒绝在其中开启侧聊。

## 零回声

`postMessage` 把用户的 `@名字` 提及解析为 `invite` 路由，只从显式信封产生
`delegate_work` 风格的 `call` 路由。Bot 回复由 `classifyBotGroupSpeech()` 分类：
回答开放调用成为 `result`，其余成为 `visible`。Bot 正文中的 `@名字` 永不唤醒
其他成员。
