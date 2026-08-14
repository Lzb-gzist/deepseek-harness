# Agent Note: Bound SDK JSON-RPC input frames

Status: implemented

English | [中文](2026-08-14-sdk-jsonrpc-frame-byte-limit.zh.md)

## Problem

The TypeScript SDK JSON-RPC transport appended every incoming chunk to one string until it saw `\n`. A broken runtime stdout or hostile server-stdin peer could therefore send an indefinitely long unterminated line and grow retained heap without bound. A terminated but extremely large line was likewise buffered whole before JSON parsing. Malformed JSON was ignored only after the allocation had already happened.

The transport is shared by the TypeScript SDK client, SDK JSON-RPC server, and Codex app-server wire. The server accepts an external process's stdin, so stream ownership alone is not a memory policy.

## Decision

`JsonRpcLineTransport` accepts `maxMessageBytes`, a positive safe-integer UTF-8 byte ceiling that defaults to 160 MiB. The default matches the HTTP bridge's existing 160 MiB request envelope, which is sized to carry the default 100 MiB aggregate image intake after base64 expansion rather than silently shrinking the SDK's verbatim `ContentBlock[]` surface.

The decoder counts each line incrementally across Buffer or string chunks. The newline itself does not count; every other byte, including leading or trailing whitespace, does. When a line first exceeds the ceiling, the decoder releases its retained prefix immediately, discards subsequent bytes through that line's newline, then resumes normal framing. Valid frames before and after the oversized line remain observable. A split multibyte UTF-8 character is charged when the string decoder completes it; its bounded internal carry is at most one incomplete code point.

Close and input EOF release any incomplete frame. The SDK server exposes the same option as deployment config, while `HarnessClientOptions` exposes it for runtime stdout. Existing consumers receive the finite default without configuration.

## Verification

The old-behavior regression sends a 17-byte line in two chunks under a 16-byte limit. Before the fix the private input buffer retains all 17 bytes and the test fails; after the fix the prefix is released and a valid frame after the newline is delivered. Additional protocol tests cover invalid limits, the exact default, exact-limit acceptance, split UTF-8 byte accounting, and valid neighbors around an oversized line. Server-plugin coverage proves config wiring and post-oversize recovery, while a real TypeScript SDK client proves its option reaches the transport.

## Alternatives considered

**Terminate the whole transport on the first oversized frame.** Rejected because malformed lines are already frame-local and the newline protocol provides a deterministic resynchronization boundary. Discarding only the offending line contains memory without turning one recoverable peer defect into process teardown.

**Count JavaScript characters.** Rejected because resident and wire costs follow UTF-8 bytes; character counting undercharges non-ASCII payloads and makes the configured unit misleading.

**Use the LSP transport's 16 MiB default.** Rejected for this wire because SDK prompts carry verbatim content blocks and may include image data. The existing 160 MiB HTTP envelope is the closest repository-owned compatibility bound.

**Limit only the JSON-RPC server.** Rejected because a launched runtime can produce an unterminated stdout line against the TypeScript client, and the generic transport is the single framing owner.

## Consequences

One input line can retain at most the configured decoded prefix plus the current stream chunk and the string decoder's bounded UTF-8 carry. Peers may recover after an oversized frame, but they receive no JSON-RPC error for that unparseable frame because its id cannot be trusted without parsing it. Deployments expecting a frame above 160 MiB must raise the limit explicitly.

The Python SDK mirrors the wire types but does not import this TypeScript transport; its independent text-stream reader is unchanged by this decision and requires its own resource-limit ownership.
