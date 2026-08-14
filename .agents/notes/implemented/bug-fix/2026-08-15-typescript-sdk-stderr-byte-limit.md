# Agent Note: Bound TypeScript SDK runtime diagnostics

Status: implemented

English | [中文](2026-08-15-typescript-sdk-stderr-byte-limit.zh.md)

## Problem

The TypeScript SDK retained the latest 400 runtime stderr lines, but accumulated the current line with `stderrBuffer += chunk` until a newline arrived. The line-count tail therefore did not bound the live string: one broken or hostile runtime diagnostic could grow the SDK process indefinitely, and a completed oversized line was kept whole inside every transport exception.

This reader is owned by `@deepseek-ai/dsh-sdk-client` and is independent of both JSON-RPC stdout framing and the Python SDK process. The two SDKs need aligned diagnostic safety, but each process must enforce its own input boundary.

## Decision

The client now consumes runtime stderr as raw `Buffer` chunks. A small incremental framer retains at most `maxStderrLineBytes` of one physical line, defaulting to 64 KiB. The option is a positive safe integer on `HarnessClientOptions`; `DeepSeekHarness` receives it through `launch`, and `DEFAULT_MAX_STDERR_LINE_BYTES` exports the shipped value.

The newline does not count. When a line first exceeds the ceiling, its retained prefix is released immediately, later bytes are discarded through the newline, and one bounded omission marker is appended to the 400-line tail. The reader then resumes with the next line. A final unterminated line is preserved when within the boundary or represented by the same marker when oversized. Raw-byte framing preserves split UTF-8 sequences until a complete accepted line is decoded.

## Verification

The old-behavior regression launches the real scripted runtime, synchronously drains a 65,537-byte line and a useful following diagnostic to stderr, then exits. The old client places the entire line in `TransportClosedError`, failing the compact-error assertion with `65606` characters. The bounded reader emits the omission marker, preserves the following diagnostic, and keeps the exception below 1 KiB.

Additional coverage pins the 64 KiB export, invalid option rejection before spawn, a caller-supplied boundary, exact-limit acceptance, UTF-8 byte rather than JavaScript character accounting, unterminated-line flush, and the newest-400-line tail. Package tests and repository lint, type, documentation, translation, duplication, and whitespace gates cover the integrated change.

## Alternatives considered

**Check `stderrBuffer.length` after finding a newline.** Rejected because the unbounded string and its completed line have already been allocated; JavaScript string length also counts UTF-16 code units rather than wire bytes.

**Keep only the last 64 KiB of an oversized line.** Rejected because a suffix could look like a complete diagnostic and conceal that its beginning was lost. An explicit marker is honest and bounded.

**Terminate the runtime on an oversized diagnostic.** Rejected because stderr is not protocol input. Resynchronizing at the newline preserves runtime service and later useful context.

**Use the JSON-RPC message ceiling.** Rejected because protocol payloads and human diagnostics have different size requirements. Keeping separate controls prevents a logging safeguard from constraining valid model traffic.

## Consequences

One live diagnostic retains at most the configured prefix plus one Node stream chunk. Oversized content is intentionally unavailable, but the omission is visible and later lines survive. Runtimes that intentionally emit diagnostics above 64 KiB can raise the option at the cost of a larger per-line memory and exception-text bound.
