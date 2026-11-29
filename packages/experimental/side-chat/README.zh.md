---
description: "Host 插件，把 side-chat core 接到 `/side` 命令、基于快照的无工具辅助请求与仅记录日志的记录项。"
kind: "package-reference"
---

# @deepseek-ai/dsh-side-chat

[English](README.md) | 中文

DeepSeek Harness 的私聊侧栏问答 Host 插件。它把 `@deepseek-ai/dsh-side-chat-core` 接到命令注册表与 LLM 服务，且不改动主会话历史。

## 摘要

用户可能希望在 Bot 工作时快速追问一句。本插件注册 `/side`，从当前 Session 快照认领问题，派发一次同构的无工具辅助请求，并把答案作为命令结果返回。Bot 的主历史保持不变：问答留在侧栏线程中，Session 只追加仅用于日志的记录项。

`timeoutMs` 与 `fallbackOutputCap` 都是必填配置。插件不会为任一字段使用隐含默认值。输出上限取自已记录请求头的 `maxTokens`，当请求头省略该字段时使用 `fallbackOutputCap`。

## 命令与认领

命令描述符为 `{ name: 'side', input: { hint: '<question>' } }`，不声明附件。认领时调用 `claimSideChat()`，并可选探测群聊场地：只有当服务的 `view(sessionId)` 返回视图时才识别为群聊，探测失败按私聊处理。群聊、附件、空问题与缺少请求路由都会以可读文本拒绝，被拒绝的草稿不会被消费。

## 请求与派发

快照从接收方 Session 读取 `requestHeader()`、`deriveMessages()`、`toolHistory()` 与 `id`。路由保留提供方、模型、推理强度、已记录的工具声明名称与输出上限。精确的冻结请求会在 `call.stream()` 运行之前写为 `plugin:side-chat/request`，包含 `purpose: 'side'`、`sessionId`、`system` 与 `messages`。

只接受文本增量。出现工具调用增量或块时，用新准备的一次调用重试一次；第二次工具调用响应会使该轮失败。`max-tokens` 结束会保留部分文本，并把该轮结算为输出上限失败。取消结算为 cancelled，其他失败报告为错误。`recordSideChatOutcome()` 结算挂起的一轮，`renderSideChatTrace()` 生成 `plugin:side-chat/trace`；usage 块生成 `plugin:side-chat/usage`，其中 `kind: 'side'`。

## 状态与记录

线程保存在以 Session 与线程 id 为键的内存 `Map` 中。最小实现有意不做持久化：产品 Host 必须把线程迁到持久的侧栏存储，关闭标签页时删除对应线程，折叠面板时保留全部线程。插件记录项是可忽略的，永远不会进入模型可见表面；把答案注入主 Session 是另一个需要显式记录的操作。

## 模型体验

无，因为插件不注册模型可见输入；辅助请求由 Host 记录为插件记录项。

#### KV 缓存影响

无；快照系统前缀逐字复制以保留前缀复用，本包不注册提示词文本。

## 已知限制与延后工作

- 线程目前只在内存中；侧栏产品化前 Host 必须持久化线程。
- 群聊场地判定依赖可选的 `groupChat.view()` 服务，服务缺失时所有 Session 都按私聊处理。
- 客户端侧栏界面、标签页生命周期与重启后的持久取消不属于本包。
