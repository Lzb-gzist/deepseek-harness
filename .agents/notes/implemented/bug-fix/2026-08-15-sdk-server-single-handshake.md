# Agent Note: Freeze the SDK server route after one handshake

Status: implemented

English | [中文](2026-08-15-sdk-server-single-handshake.zh.md)

## Problem

`HarnessSdkJsonRpcServer` documented reinitialization as unsupported but accepted every `initialize` request. Each success rewrote cwd, provider, model, and maxTokens for future sessions. Sessions already created kept their original agent configuration, so one runtime could silently contain route-A and route-B sessions even though initialization is defined as process-wide.

Concurrent initialization was also unreserved. While one request awaited fallback adapter mounting, another could enter the same mutation path. The eventual route depended on asynchronous completion order, and multiple mount attempts could escape the intended single-owner setup.

## Decision

Initialization now has three explicit states: `new`, `initializing`, and `ready`. The first request reserves `initializing` before validation or asynchronous work. A concurrent request rejects while that reservation is held; after success, every later request rejects because the process-wide route is immutable.

Parameters are validated and any fallback adapter is mounted into local variables before cwd/provider/model/maxTokens are committed together. Failure restores `new` so a clean retry can proceed without observing a partially written route. If shutdown begins during the awaited mount, the new fiber is disposed and initialization does not publish success.

## Verification

The old-behavior regression initializes route A, creates one session, initializes route B, and creates another. Before the fix, the second handshake succeeds and the two agent-factory calls carry different routes. After the fix, the second handshake rejects and both sessions retain route A.

Additional coverage holds the first fallback adapter mount pending, proves a concurrent handshake rejects without a second mount, releases the first handshake, and proves all later handshakes reject. A plugin-level stdio test verifies the same rejection as a JSON-RPC error response. The server suite plus repository lint, full typecheck, documentation, translation, duplication, and whitespace gates cover the integrated change.

## Alternatives considered

**Let the latest handshake win.** Rejected because existing agents cannot be atomically migrated; the runtime would expose a mixed route while presenting one process-wide identity.

**Return the first successful identity for every later handshake.** Rejected because a caller supplying different parameters would receive apparent success even though its requested route was ignored.

**Serialize concurrent handshakes and apply both.** Rejected because ordering does not solve configuration drift. The contract is one immutable initialization, not a route-update queue.

## Consequences

One runtime now has one auditable SDK route for its entire useful lifetime. Faulty clients fail at the second handshake instead of silently changing future sessions, concurrent startup cannot race route ownership, and failed first attempts remain retryable without leaking partial configuration.
