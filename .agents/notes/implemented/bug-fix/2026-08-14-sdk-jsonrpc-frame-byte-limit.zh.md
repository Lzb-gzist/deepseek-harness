# Agent Note: 限制 SDK JSON-RPC 输入帧大小

Status: implemented

[English](2026-08-14-sdk-jsonrpc-frame-byte-limit.md) | 中文

## Problem

TypeScript SDK JSON-RPC 传输会把每个入站 chunk 追加到同一字符串中，直到看见 `\n`。异常运行时 stdout 或恶意服务器 stdin 对端因此可以发送无限延长且不换行的内容，让保留堆内存无限增长。即使最终带换行，极大单行也会在 JSON 解析前完整进入缓冲。非法 JSON 只有在分配已经发生后才会被忽略。

该传输由 TypeScript SDK 客户端、SDK JSON-RPC 服务端和 Codex app-server wire 共用。服务端接受外部进程的 stdin，因此流所有权本身并不是内存策略。

## Decision

`JsonRpcLineTransport` 接受 `maxMessageBytes`，这是一个以 UTF-8 字节计量的正安全整数上限，默认 160 MiB。该默认值与 HTTP bridge 现有的 160 MiB 请求封套一致；后者为默认 100 MiB 图片总量经过 base64 扩张后留出空间，因而不会悄悄缩小 SDK 原样传递 `ContentBlock[]` 的能力。

解码器跨 Buffer 或字符串 chunk 增量统计每一行。换行符本身不计入，除此之外的每个字节（包括首尾空白）都计入。某行首次越过上限时，解码器立即释放已保留前缀，继续丢弃该行到换行，然后恢复正常分帧。超限行前后的合法帧仍然可见。跨 chunk 的多字节 UTF-8 字符会在字符串解码器完成该字符时计费；其内部 carry 最多只是一个未完成码点。

关闭和输入 EOF 会释放未完成帧。SDK 服务端把同一选项暴露为部署配置，`HarnessClientOptions` 则为运行时 stdout 暴露该选项。既有消费方无需配置即可获得有限默认值。

## Verification

旧行为回归测试在 16 字节上限下分两个 chunk 发送一条 17 字节行。修复前，私有输入缓冲保留全部 17 字节，测试失败；修复后前缀被释放，换行后的合法帧得到投递。其他协议测试覆盖非法上限、精确默认值、刚好达到上限、跨 chunk UTF-8 字节计数，以及超限行前后的合法邻居。服务插件覆盖证明配置透传与超限后恢复；真实 TypeScript SDK 客户端则证明选项到达传输层。

## Alternatives considered

**遇到首个超限帧就终止整个传输。** 拒绝，因为非法行本来就是帧局部问题，而换行协议提供确定性的重新同步边界。只丢弃问题行既可包含内存，又不会把一次可恢复的对端错误升级为进程拆除。

**按 JavaScript 字符数计量。** 拒绝，因为常驻内存与协议成本跟随 UTF-8 字节；字符计数会低估非 ASCII 载荷，并让配置单位名不副实。

**采用 LSP 传输的 16 MiB 默认值。** 拒绝，因为 SDK 提示词携带原样内容块，并可能包含图片数据。现有 160 MiB HTTP 封套是仓库内最接近的兼容性边界。

**只限制 JSON-RPC 服务端。** 拒绝，因为被启动的运行时也可能向 TypeScript 客户端输出不换行内容，而通用传输层才是唯一的分帧 owner。

## Consequences

一条输入行最多保留配置允许的已解码前缀、当前流 chunk 以及字符串解码器有限的 UTF-8 carry。对端可以在超限帧后恢复，但不会为该不可解析帧收到 JSON-RPC 错误，因为不解析就不能信任其中的 id。预计单帧超过 160 MiB 的部署必须显式提高上限。

Python SDK 只复现协议类型，不导入这份 TypeScript 传输；其独立文本流读取器不受本决策影响，需要单独拥有资源上限。
