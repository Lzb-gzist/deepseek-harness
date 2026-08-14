# Agent Note：限制 TypeScript SDK 运行时诊断大小

Status: implemented

[English](2026-08-15-typescript-sdk-stderr-byte-limit.md) | 中文

## Problem

TypeScript SDK 会保留运行时最新 400 行 stderr，但当前行通过 `stderrBuffer += chunk` 持续累积，直到换行符到来。因此，行数限制并不能约束这条仍在增长的字符串：异常或恶意运行时只需输出一条诊断，就可能让 SDK 进程无限增长；即使超大行最终完成，也会被完整保留在每一个传输异常里。

这个读取器归 `@deepseek-ai/dsh-sdk-client` 所有，独立于 JSON-RPC stdout 划帧和 Python SDK 进程。两套 SDK 需要对齐诊断安全语义，但每个进程都必须在自己的输入边界执行限制。

## Decision

客户端现在以原始 `Buffer` 数据块消费运行时 stderr。一个小型增量划帧器最多保留一条物理行的 `maxStderrLineBytes` 字节，默认值为 64 KiB。该选项是 `HarnessClientOptions` 上的正安全整数；`DeepSeekHarness` 通过 `launch` 接收它，`DEFAULT_MAX_STDERR_LINE_BYTES` 则导出交付默认值。

换行符不计入上限。某行首次超限时，已保留前缀立即释放，后续字节持续丢弃至换行符，400 行诊断尾部只追加一条有界省略标记；随后从下一行恢复读取。EOF 前未带换行符的最后一行若在边界内会被保留，超限时则用相同标记表示。原始字节划帧会保留被拆开的 UTF-8 序列，直到一条被接受的完整行再解码。

## Verification

旧行为回归测试启动真实脚本运行时，把一条 65,537 字节的行和后续有用诊断完整排入 stderr 后退出。旧客户端会把整行放入 `TransportClosedError`，紧凑错误断言以 `65606` 字符失败。有界读取器输出省略标记、保留后续诊断，并让异常保持在 1 KiB 以内。

附加覆盖固定了导出的 64 KiB 默认值、启动前拒绝无效选项、调用方自定义边界、恰好到达上限的接受行为、按 UTF-8 字节而非 JavaScript 字符计数、未终止行刷新，以及最新 400 行尾部。包测试和仓库 lint、类型、文档、翻译、重复代码及空白门禁覆盖了集成后的改动。

## Alternatives considered

**找到换行符后再检查 `stderrBuffer.length`。** 拒绝，因为无界字符串及完整行已经分配；而且 JavaScript 字符串长度计算 UTF-16 代码单元，并不是线上字节。

**只保留超限行最后 64 KiB。** 拒绝，因为后缀可能看起来像完整诊断，掩盖开头已经丢失的事实。明确标记更诚实，也有确定边界。

**遇到超限诊断就终止运行时。** 拒绝，因为 stderr 不是协议输入。在换行符处重新同步，能保留运行时服务和后续有用上下文。

**使用 JSON-RPC 消息上限。** 拒绝，因为协议载荷和面向人的诊断有不同大小需求。分开控制能避免日志防护限制有效模型流量。

## Consequences

一条存活诊断最多保留已配置前缀加一个 Node 流数据块。超限内容会有意不再可用，但省略是可见的，后续行仍然保留。确实会输出超过 64 KiB 诊断的运行时可以提高选项，代价是更大的单行内存和异常文本边界。
