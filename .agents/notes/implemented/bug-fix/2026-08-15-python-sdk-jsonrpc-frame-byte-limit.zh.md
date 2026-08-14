# Agent Note: 限制 Python SDK JSON-RPC 入站帧

Status: implemented

[English](2026-08-15-python-sdk-jsonrpc-frame-byte-limit.md) | 中文

## Problem

Python SDK 曾通过 `for line in proc.stdout` 读取运行时 stdout。Python 文本流在看到换行符或 EOF 前会持续保留输入，因此异常或恶意运行时只需写入一条未终止的行，就能让 SDK 进程无限增长。即使最终带有换行符，超大行也会在 JSON 解码前完整物化；畸形 JSON 只有在已经付出该分配成本后才会被忽略。

这个读取器独立于共享的 TypeScript `JsonRpcLineTransport`。[Discussion #1551](https://github.com/deepseek-ai/deepseek-harness/discussions/1551) 所提出的配套 TypeScript 传输层修复能保护 TypeScript SDK 客户端和服务器，却无法改变 Python 子进程流。

## Decision

`HarnessClient` 现在从底层缓冲字节流按固定大小读取并划分运行时 stdout 帧。`max_message_bytes` 是正整数 UTF-8 字节上限，默认 160 MiB，与 Harness HTTP 信封及配套 TypeScript SDK 传输层所提议的限制一致。这个共享策略为文档约定的 100 MiB 图片聚合输入经过 base64 扩展后保留了空间。

换行符本身不计入限制；包括首尾空白在内的其他所有字节都会计入。帧首次超过上限时，读取器立即丢弃已保留前缀，并继续丢弃至该帧的换行符，然后恢复常规解析。恰好等于上限的帧，以及超限帧前后的有效帧仍然可见。EOF 会释放任何未完成前缀。

该选项同时公开在 `HarnessConfig` 和 `DeepSeekHarnessConfig` 上，高层 `DeepSeekHarness` 会把它传给底层读取器。`DEFAULT_MAX_MESSAGE_BYTES` 也已导出，方便调用方基于交付默认值派生策略。无效的布尔值、非整数、零和负数会在客户端构造期间、子进程启动之前失败。

## Verification

旧行为回归测试会启动真实子进程：先把一条超限 JSON-RPC 响应拆成两个已 flush 的数据块写出，终止该帧，再用相同 id 写入合法响应。在测试使用的 160 字节上限下，旧文本迭代器会接受超限响应，断言因其 512 字符结果而失败；有界读取器则会丢弃该帧并返回后续 `fake-dsh` 响应。

附加覆盖固定了临界上限接受、按 UTF-8 字节而非字符计数、有效相邻帧间的恢复、无效选项拒绝、160 MiB 默认值，以及高层选项传递。

## Alternatives considered

**继续使用 `TextIOWrapper.readline()`，再检查完整行长度。** 拒绝，因为检查发生时，无界分配已经完成。

**遇到首个超限帧就终止运行时。** 拒绝，因为畸形 stdout 行原本就是按帧忽略的；换行符提供了确定性的重新同步点，所以只丢弃违规帧能保留既有恢复契约。

**按解码后的 Python 字符计数。** 拒绝，因为配置单位和线上成本都是 UTF-8 字节；字符计数会低估多字节文本。

**通过运行时间接复用 TypeScript 传输层行为。** 拒绝，因为易受影响的边界是 Python 进程读取运行时 stdout；必须在 Python 物化完整行之前执行限制。

## Consequences

单条运行时入站帧最多保留配置的前缀加一个固定大小读取块。预计消息会超过 160 MiB 的部署必须显式提高该选项。降低限制可能丢弃有效响应或通知；由于超限帧不会被解析，客户端无法信任其中的 id，也无法为其发送 JSON-RPC 错误。如果对端不再发送替代响应，则由调用方配置的请求超时负责结束该请求。
