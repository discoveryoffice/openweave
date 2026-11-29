---
description: "面向长期存活 agent 的、与 cordis 无关的派活树数据模型：request_id 回执、语义循环判定、agent 状态与结果上浮。"
kind: "package-reference"
---

# @deepseek-ai/dsh-handoff-core

[English](README.md) | 中文

面向长期存活的 DeepSeek Harness agent 的、与 cordis 无关的派活数据模型。可单独安装，无运行时依赖。

## 摘要

派活树需要三件事：同名任务只投递一次、不能以结构语义把活交回正在等这件活的 agent、父任务结果在子任务回报前不能交回上游。本包把这些判定实现为纯函数。它不把自己接进 cordis；Host 驱动负责投递、持久化和唤醒 agent。

## 幂等投递

`requestKey()` 把调用方指定的 `request_id` 限定到发送者和会话场所。私聊和群是不同的场所，因此同一个名字在两处属于两件活。重命名段不会改变发送者 id，也不会重置任务名；删除并重建 Bot 会产生新的发送者 id 和全新的名字作用域。

`fingerprintRequest()` 会裁剪正文、规范化换行，并把接收者、回复对象和投递时机纳入指纹。`resolveDelivery()` 对新任务返回带回执的 `sent`，对同名同内容返回带原回执的 `duplicate`，对同名不同内容返回 `conflict`，对账本中记录为未观测结果的投递返回 `unknown`。

账本条目携带回执以及 `committed`、`sent`、`unknown` 三种状态之一。Host 在发送前提交回执，确认后记为 `sent`，无法观测结果时记为 `unknown`。`unknown` 条目绝不重发；重试与重启后仍使用同一份回执。未命名的请求不做去重。

## 语义防循环

`wouldCreateCycle()` 从拟派发的接收者出发遍历等待图。它会阻止把活直接交回正在等发送者结果的 agent，阻止会闭合更长等待链的间接派发，也阻止自我派发。`WaitEdge` 携带任务身份，因此无关的活不会构成环。这里没有跳数、消息数或轮数上限。

## 状态与结果上浮

`deriveAgentStates()` 根据等待图和待批准状态推导出 `awaiting-approval`、`switching-segment`、`working`、`waiting-for-agent` 或 `idle`。状态仅供列表视图参考，本身不会进入模型提示词。

`bubbleResults()` 在某个消费方的全部子结果都已知之前，不会放行父结果。子任务回报后，Host 唤醒并继续父任务，再把父结果连同全部子结果一次性交回上游。

## Host 接线契约

本模块只计算判定。Host 侧协作插件负责持久化账本、发送前提交回执、对未知结果不做重试、在 Bot 开始等待时加入等待边、在最后一个子结果到达后唤醒父任务，并记录每一条会成为模型可见内容的派活文本，从而保持 model-visible ⟺ logged。

## 模型体验

无，因为纯协作核心只把判定交回 Host，不注册提示词、schema 或模型可见文本。

#### KV 缓存影响

无直接影响；渲染派活判定的 Host 负责其提示词文本和前缀缓存行为。

## 已知限制与延后工作

- 本核心不持有持久回执账本；Host 必须在发送前提交回执。
- 它不投递消息、不唤醒 agent、也不写 Session 事件；所有副作用留在 Host。
- 结果上浮只给出就绪判定；唤醒与单次上游交付由 Host 负责。
