# Agent Note：限制 Python SDK 运行时诊断大小

Status: implemented

[English](2026-08-15-python-sdk-stderr-frame-byte-limit.md) | 中文

## Problem

Python SDK 用 `deque(maxlen=400)` 保存运行时 stderr，却通过 `for line in proc.stderr` 读取。deque 只限制已经完成的行数，并不限制单行大小。因此，异常或恶意运行时在写出换行符或关闭流之前，Python 文本流可能无限保留一条诊断；即使超大行最终完成，也会在 deque 有机会淘汰内容之前被完整分配。

这个边界独立于 JSON-RPC stdout。stdout 承载可能具有合法大载荷的协议消息；stderr 是面向人的诊断尾部。分别设置限制，能够保护日志内存，同时不缩小有效模型流量的上限。

## Decision

`HarnessClient` 现在从底层缓冲字节流以固定 8 KiB 数据块读取 stderr。`max_stderr_line_bytes` 是正整数 UTF-8 字节上限，默认值为 64 KiB。它公开在 `HarnessConfig`、`DeepSeekHarnessConfig` 与 `DeepSeekHarness` 关键字接口上；`DEFAULT_MAX_STDERR_LINE_BYTES` 则公开交付默认值。

换行符不计入上限。当某行首次超限时，读取器会立即释放已保留前缀，继续丢弃至下一个换行符，并向 400 行诊断尾部追加一条有界省略标记；随后从下一行恢复读取。EOF 前未带换行符的最后一行若未超限会被保留，超限时则使用相同标记。无效的布尔值、非整数、零和负数会在子进程启动前失败。

## Verification

旧行为回归测试启动真实子进程，让它向 stderr 写入 65,537 字节的一行，再写入一条有用诊断并退出。旧读取器会把全部 65,537 字节嵌入 `TransportClosedError`，因此紧凑诊断断言以 `65641 < 1024` 失败。有界读取器会输出一条省略标记、保留后续有用诊断，并让完整错误保持在 1 KiB 以内。

附加测试固定了无效配置拒绝、导出的 64 KiB 默认值，以及从高层 API 到底层客户端的参数传递。完整 Python SDK 测试套件和仓库的文档、类型、lint、重复代码、翻译配对及空白检查覆盖了集成后的改动。

## Alternatives considered

**依赖 `deque(maxlen=400)`。** 拒绝，因为它只在线程文本层已经物化完整行之后限制行数。

**对文本包装器调用 `readline(max_size)`。** 拒绝，因为部分返回值存在歧义：它无法可靠区分恰好到达边界的一行和更长的一行，而且重复片段会让同一条物理诊断占用许多尾部条目。

**遇到超限诊断就终止运行时。** 拒绝，因为 stderr 不是协议输入。丢弃一条异常日志并在换行符处重新同步，既能维持服务，也能保留后续诊断。

**复用大得多的 JSON-RPC 消息上限。** 拒绝，因为两条流用途不同。协议信封可能合法承载大型结构化内容；诊断尾部则应足够紧凑，以便附加到异常中。

## Consequences

一条 stderr 诊断最多保留已配置前缀加一个 8 KiB 读取块。超限内容会有意不再用于调试，但标记会明确说明发生了省略，后续行仍然可见。运行时确实会输出超过 64 KiB 诊断的部署可以提高该选项；相应地，单行的最坏内存和异常大小也会增加。
