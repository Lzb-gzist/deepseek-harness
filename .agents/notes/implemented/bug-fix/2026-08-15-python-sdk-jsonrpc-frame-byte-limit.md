# Agent Note: Bound Python SDK JSON-RPC input frames

Status: implemented

English | [中文](2026-08-15-python-sdk-jsonrpc-frame-byte-limit.zh.md)

## Problem

The Python SDK read runtime stdout with `for line in proc.stdout`. Python's text stream retains input until it sees a newline or EOF, so a broken or hostile runtime could grow the SDK process without bound by writing one unterminated line. A terminated but extremely large line was likewise materialized in full before JSON decoding, and malformed JSON was ignored only after paying that allocation cost.

This reader is independent of the shared TypeScript `JsonRpcLineTransport`. The companion TypeScript transport fix proposed in [Discussion #1551](https://github.com/deepseek-ai/deepseek-harness/discussions/1551) protects the TypeScript SDK client and servers, but cannot change the Python subprocess stream.

## Decision

`HarnessClient` now frames runtime stdout from the underlying buffered byte stream in fixed-size reads. `max_message_bytes` is a positive-integer UTF-8 byte ceiling and defaults to 160 MiB, matching the Harness HTTP envelope and the limit proposed for the companion TypeScript SDK transport. The shared policy preserves room for the documented 100 MiB aggregate image intake after base64 expansion.

The newline itself does not count; every other byte, including surrounding whitespace, does. When a frame first exceeds the ceiling, the reader drops its retained prefix immediately, discards subsequent bytes through that frame's newline, and resumes normal parsing. Frames at the exact limit and valid frames before or after an oversized frame remain observable. EOF releases any incomplete prefix.

The option is public on both `HarnessConfig` and `DeepSeekHarnessConfig`, and the high-level `DeepSeekHarness` passes it to the low-level reader. `DEFAULT_MAX_MESSAGE_BYTES` is exported for callers that need to derive a policy from the shipped default. Invalid booleans, non-integers, zero, and negative values fail during client construction before a subprocess starts.

## Verification

The old-behavior regression launches a real subprocess that writes an oversized JSON-RPC response in two flushed chunks, terminates it, then writes a valid response with the same id. Under a 160-byte test limit, the old text iterator accepts the oversized response and the assertion fails with its 512-character result. The bounded reader discards that frame and returns the later `fake-dsh` response.

Additional coverage pins exact-limit acceptance, UTF-8 byte rather than character accounting, recovery across valid neighboring frames, invalid option rejection, the 160 MiB default, and high-level option propagation.

## Alternatives considered

**Keep `TextIOWrapper.readline()` and check the completed line length.** Rejected because the check runs only after the unbounded allocation has already occurred.

**Terminate the runtime on the first oversized frame.** Rejected because malformed stdout lines were already frame-local and ignored. A newline is a deterministic resynchronization point, so discarding only the offending frame preserves the existing recovery contract.

**Count decoded Python characters.** Rejected because the configured unit and wire cost are UTF-8 bytes. Character counts undercharge multibyte text.

**Import the TypeScript transport behavior indirectly through the runtime.** Rejected because the vulnerable boundary is the Python process reading runtime stdout; it needs enforcement before Python materializes a complete line.

## Consequences

One incoming runtime frame retains at most the configured prefix plus one fixed-size read chunk. Deployments expecting messages above 160 MiB must raise the option explicitly. Lower limits may discard valid responses or notifications; because an oversized frame is not parsed, the client cannot trust an id or emit a JSON-RPC error for it. If the peer never sends a replacement response, the caller's configured request timeout remains the mechanism that ends that request.
