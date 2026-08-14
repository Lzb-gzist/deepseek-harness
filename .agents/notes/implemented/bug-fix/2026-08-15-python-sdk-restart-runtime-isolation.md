# Agent Note: Isolate Python SDK runtime restarts

Status: implemented

English | [中文](2026-08-15-python-sdk-restart-runtime-isolation.zh.md)

## Problem

`HarnessClient.close()` failed response waiters and also placed a `TransportClosedError` into the global notification and incoming-request queues. `start()` cleared only session ancestry. Reusing the same client after close therefore launched a healthy replacement process while leaving the old closure sentinels ahead of its new events. The next `next_notification()` or `next_request()` raised the previous runtime's error instead of returning data already emitted by the new runtime.

The same shared mutable fields created a generation race. A delayed reader from the old process could finish after the replacement started and call `_fail_waiters()` against the replacement's response map, subscriptions, and global queues. The stderr worker also appended through `self._stderr_lines`, so late output and retained diagnostic history could cross the process boundary.

## Decision

Each `start()` advances a monotonic runtime generation and installs fresh response, global notification, incoming-request, session-ancestry, and stderr-diagnostic state. Notification subscriptions failed and removed by the previous close do not carry across the boundary; a subscription created for the replacement remains registered.

The stdout worker captures its exact `Popen` object and generation instead of looking up `self._proc` after the thread starts. Every inbound response, request, notification, and terminal failure checks that generation under the client state lock. Queue references are captured while the check holds, so a concurrent generation change cannot redirect an old event into a new queue. The stderr worker similarly captures the generation-owned deque. `close()` fails only the generation associated with the process it is reaping.

## Verification

The old-behavior regression uses one `HarnessClient` to launch two real subprocesses in sequence. Each process answers `initialize`, emits a notification and an incoming request carrying its PID, and shuts down cleanly. Before the fix, the second cycle fails at `next_notification()` with `TransportClosedError: DeepSeek Harness runtime stdout closed` from the first process. After the fix, both event types carry the second PID, the old PID is absent from current stderr diagnostics, and synthetic late messages and terminal failure from the first generation leave both current queues empty.

The full Python SDK suite covers the surrounding high-level lifecycle, response routing, notification subscriptions, bridge requests, timeouts, diagnostics, and concurrent writes.

## Alternatives considered

**Drain only `TransportClosedError` entries in `start()`.** Rejected because queues may also contain unconsumed notifications or requests from the old process, and a late worker can enqueue more after the drain.

**Require callers to allocate a new client after every close.** Rejected because both low- and high-level objects already expose reusable `start()` / `close()` lifecycles, and `DeepSeekHarness.close()` resets its initialization state so a later call starts again.

**Join worker threads without a timeout before allowing reuse.** Rejected because notification predicates run on the reader thread and are caller code; an indefinitely blocked predicate must not make process teardown wait forever. Generation fencing makes late completion harmless.

**Use the operating-system PID as the generation.** Rejected because PIDs are reusable and process identity should not leak into in-process ownership rules.

## Consequences

Calls already blocked on old runtime queues are still woken with that runtime's closure, while calls made against the restarted client observe only replacement state. Global queue consumers call again after `start()`; notification subscribers subscribe again because close terminates their old subscription. Session ancestry and stderr diagnostics now have process lifetime rather than client-object lifetime.

The generation counter is internal and monotonic for the client object's lifetime. It does not make concurrent `start()` and `close()` calls a newly supported public pattern; it prevents delayed worker activity from crossing an otherwise valid sequential restart boundary.
