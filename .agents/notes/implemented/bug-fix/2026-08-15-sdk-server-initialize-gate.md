# Agent Note: Require the SDK server handshake before prompts

Status: implemented

English | [中文](2026-08-15-sdk-server-initialize-gate.zh.md)

## Problem

The JSON-RPC server accepted `session/prompt` before any successful `initialize` request. It created the session using constructor defaults: the host process cwd, `deepseek-official` as provider, `deepseek-official` as model, and no SDK token cap. A client could therefore bypass the handshake that is supposed to define the route and workspace for every SDK-owned session.

The class documentation already called initialization the process-wide handshake, but request dispatch did not encode an ordering state. This made a protocol mistake look like a valid prompt receipt and allowed durable session state to be created under unintended defaults.

## Decision

The server records successful completion of `initialize`. Wire-level `session/prompt` dispatch now requires that state and rejects an early request with `initialize must complete before session/prompt` before session lookup or creation.

The flag changes only after validation, adapter ownership checks, and any fallback adapter mount succeed. A failed or still-running initialization does not open the prompt gate. `shutdown` remains callable before initialization so a client can always terminate the owned runtime safely.

## Verification

The regression sends `session/prompt` through `handleRequest` on a fresh server and watches the agent factory. Before the fix, the request resolves with a `messageId` and creates an agent; after the fix, it rejects and the factory is never called.

The server suite and plugin-level stdio tests cover normal initialize-then-prompt behavior and pre-initialization shutdown. Repository lint, full typecheck, documentation sync, translation pairing, duplication, and whitespace gates cover the integrated change.

## Alternatives considered

**Rely on official clients to order requests.** Rejected because the server is the trust boundary. Alternate, outdated, or faulty clients can speak the public JSON-RPC protocol directly.

**Keep the constructor defaults as an implicit initialization.** Rejected because those values are host implementation details, not caller intent, and there is no handshake response confirming them.

**Reject every request before initialization.** Rejected because `shutdown` must remain available to cleanly dispose a runtime whose initialization failed or was never attempted.

## Consequences

Every SDK-created session now has a successfully established workspace and model route. Clients that previously skipped the handshake receive an immediate protocol error and must initialize first; conforming TypeScript and Python clients are unchanged because they already perform the handshake before prompting.
