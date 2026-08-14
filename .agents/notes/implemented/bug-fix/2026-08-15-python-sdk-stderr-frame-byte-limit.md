# Agent Note: Bound Python SDK runtime diagnostics

Status: implemented

English | [中文](2026-08-15-python-sdk-stderr-frame-byte-limit.zh.md)

## Problem

The Python SDK kept runtime stderr in a `deque(maxlen=400)`, but read it with `for line in proc.stderr`. The deque bounded the number of completed lines, not the size of one line. Python's text stream could therefore retain an unbounded diagnostic until a broken or hostile runtime wrote a newline or closed the stream. A very large completed line was also allocated in full before the deque could evict anything.

This boundary is independent of JSON-RPC stdout. Stdout carries protocol messages whose legitimate payloads can be large; stderr is a human-facing diagnostic tail. Giving them separate limits avoids shrinking valid model traffic merely to protect logs.

## Decision

`HarnessClient` now reads stderr from the underlying buffered byte stream in fixed 8 KiB chunks. `max_stderr_line_bytes` is a positive-integer UTF-8 byte ceiling and defaults to 64 KiB. It is available on `HarnessConfig`, `DeepSeekHarnessConfig`, and the `DeepSeekHarness` keyword interface; `DEFAULT_MAX_STDERR_LINE_BYTES` exposes the shipped default.

The newline does not count toward the ceiling. When a line first exceeds it, the reader immediately releases the retained prefix, discards the remainder through the next newline, and appends one bounded omission marker to the 400-line diagnostic tail. It then resumes with the next line. A final line without a newline is preserved when within the limit or represented by the same marker when oversized. Invalid booleans, non-integers, zero, and negative values fail before a subprocess starts.

## Verification

The old-behavior regression starts a real subprocess that writes a 65,537-byte stderr line followed by a useful diagnostic and exits. The old reader embeds all 65,537 bytes in `TransportClosedError`, so the compact-diagnostic assertion fails with `65641 < 1024`. The bounded reader emits one omission marker, preserves the following useful line, and keeps the complete error below 1 KiB.

Additional tests pin invalid configuration rejection, the 64 KiB exported default, and propagation from the high-level API to the low-level client. The full Python SDK suite and repository documentation, type, lint, duplication, translation-pairing, and whitespace gates cover the integrated change.

## Alternatives considered

**Rely on `deque(maxlen=400)`.** Rejected because it limits line count only after the text layer has already materialized a complete line.

**Call `readline(max_size)` on the text wrapper.** Rejected because a partial return is ambiguous: it cannot reliably distinguish a line exactly at the boundary from a longer line, and repeated fragments would make one physical diagnostic consume many tail entries.

**Terminate the runtime on an oversized diagnostic.** Rejected because stderr is not protocol input. Dropping one malformed log line and resynchronizing at its newline preserves service while retaining later diagnostics.

**Reuse the much larger JSON-RPC message limit.** Rejected because the two streams have different purposes. A protocol envelope may legitimately carry large structured content; a diagnostic tail should remain compact enough to attach to exceptions.

## Consequences

One stderr line retains at most the configured prefix plus one 8 KiB read chunk. Oversized content is intentionally unavailable for debugging, but the marker makes the omission explicit and later lines remain visible. Deployments whose runtime intentionally emits diagnostics above 64 KiB can raise the option; doing so increases the worst-case memory and exception size for one line.
