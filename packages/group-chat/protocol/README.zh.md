# @deepseek-ai/dsh-group-chat-protocol

[English](README.md) | 中文

与 Cordis 无关的群聊协议：名义身份、三态路由、提及解析与 `groupChat` 折叠状态。

本包不持有运行时服务、文件 I/O 或 Cordis 上下文。它定义一组纯规则，由 Host
群聊服务、模型可见工具、Remote 控制器与 Web 客户端共同使用。

## 三态路由

一条消息携带显式路由信封，类型为以下四种之一：

- `visible`（别名 `note`）：写入群账本，零模型唤醒。Bot 正文中的 `@名字` 仅用于
  展示，不作为收件人。
- `invite`：授予一次发言机会。用户的 `@名字` 邀请指定成员；`@all` 邀请全体；
  未点名的消息按群模式邀请管理员或轮流邀请全体成员。
- `call`（别名 `request`）：唯一会创建 Bot 间委派边的路由。
- `result`：把一次调用结算回固定的发起方，不创建新边。

`addressedMembers()` 与 `explicitCallees()` 只从显式信封解析收件人，不从消息正文
推断。`classifyBotGroupSpeech()` 在 Bot 完成群内回合时应用零回声规则。

## 提及

`mentionSpans()` 在代码块、行内代码、Markdown 链接、邮箱式地址、路径与 DSH 对话
引用之外解析 `@名字` 与 `@all`。最长 Bot 名优先匹配，名字不区分大小写。Host 与
Web 客户端共用这套规则，保证展示的提及与实际被呼叫的成员一致。

## 投影

`groupChatStateSchema` 校验完整折叠状态，`initialGroupChatState()` 创建空状态，
`foldGroupChat()` 把已提交的群事件折叠成新的读模型。注册表事件整体替换快照；
消息、调用、上下文、锚点与委派事件按身份更新；无关事件返回同一个状态引用。
