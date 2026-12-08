# @deepseek-ai/dsh-group-chat-tools

[English](README.md) | 中文

面向模型的群聊工具：`delegate_work`、`post_to_group`、`group_relay` 与
`read_group_chat`。每个工具调用 Host 的 `ctx.groupChat` 服务，均不直接写
Session 事件或文件。

`delegate_work` 与 `post_to_group(intent: "request")` 只通过显式信封呼叫成员。
即使正文含 `@all`，`post_to_group(intent: "notice")` 也只写可见消息、零唤醒。
`group_relay` 为 Web 消息栏提交稳定锚点，`read_group_chat` 读取持久群账本的有界
片段。
