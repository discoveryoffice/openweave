# @deepseek-ai/dsh-group-chat-coordination

[English](README.md) | 中文

群聊的 SQLite 协调库。它持有调度真相而不复制聊天记录或工具输出正文：
`works` 承载状态，`calls` 承载不可变的父子委派路由，`waits` 承载用于判环与
结算栅栏的有向边。

## 表

- `works` —— 前台工作、任务与群工作的生命周期状态、优先级、版本号、进度签名
  与停滞计数。
- `calls` —— 每次 Bot 间委派对应一条不可变的父子路由。触发器拒绝路由变更与
  二次结算。
- `waits` —— 按 `(work, kind, target)` 唯一约束的开放等待。`call` 与 `ask`
  等待在插入前判环。
- `ready` —— 按优先级与入队时间排序的派发队列。

## 判环

`detectWaitCycle(caller, target)` 从 `target` 沿开放等待边遍历，报告新增
`caller -> target` 是否会成环。`addWait()` 应用该检查，抛出
`coordination/wait_cycle` 或 `coordination/ask_cycle`，而不是静默接受死锁。
`blockingRequiredWaitsFor()` 排除前台工作与已结算的子调用，避免过期等待
饿死兄弟结果。
