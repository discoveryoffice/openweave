# @deepseek-ai/dsh-group-chat-ledger

[English](README.md) | 中文

群聊的只追加 JSONL 存储。一本书对应一个文件；记录在交给读者之前先写盘，
对记录的修改是新增一条记录，而不是改写旧行。

## 记录模型

每行是一条 JSON 记录，包含连续序号、作者、完整正文、事件种类和时间戳。
锚点记录标记 Web 消息栏使用的单元格边界。中断造成的半行不是记录；下一次
追加会先补一个换行，使半行在重放时被跳过。

## 存储接口

`createGroupLedger({ home })` 返回一个句柄，提供 `append`、`records`、
`range`、`after`、`anchorAt`、`nextAnchor`、`lastSeq`、`flush` 与 `drop`。
同一本书的写入是串行的。`bookFile()` 保留纯 id 的可读性，把其他 id 哈希成
32 位十六进制文件名。`parseBook()` 暴露纯 JSONL 解析器，供测试与脱离宿主的
读者使用。
