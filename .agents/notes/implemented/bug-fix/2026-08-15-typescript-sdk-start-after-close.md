# Agent Note: Make high-level SDK closure terminal

Status: implemented

English | [中文](2026-08-15-typescript-sdk-start-after-close.zh.md)

## Problem

`DeepSeekHarness.start()` memoized the successful `initialize` Promise. After `close()` reaped the runtime, a later `start()` returned that already-resolved Promise instead of rejecting. The low-level client was correctly terminal, but the high-level API reported stale startup success because its cache was consulted before its lifecycle state.

This is more than a cosmetic inconsistency. A caller can use `start()` as the readiness boundary and proceed after it resolves, even though the owned runtime no longer exists. The eventual failure then appears in a later operation, farther from the lifecycle mistake that caused it.

## Decision

`DeepSeekHarness.start()` now checks the terminal `closed` state before reading or creating the memoized handshake. Every call after `close()` rejects with the exported `TransportClosedError`, whether the harness was never started, previously failed to initialize, or previously initialized successfully.

The successful handshake remains memoized while the harness is open, and the existing fresh-client retry behavior after a failed handshake is unchanged. Closure still stays idempotent and does not create a replacement runtime.

## Verification

The regression starts and initializes the real scripted runtime, closes the high-level harness, then calls `start()` again. Before the fix, the assertion fails because the Promise resolves to `undefined`; after the fix, it rejects with `TransportClosedError` at the lifecycle boundary.

The SDK client suite covers the integrated behavior. Repository lint, full typecheck, documentation sync, translation pairing, duplication, and whitespace gates cover the code and bilingual contract update.

## Alternatives considered

**Clear `initialized` inside `close()`.** Rejected as incomplete: a later `start()` would reach the permanently closed low-level client by accident rather than by an explicit high-level lifecycle contract, and the old successful state would remain observable during ordering races.

**Create a new client after `close()`.** Rejected because `close()` is documented as terminal and callers rely on it to end process ownership. Restartable ownership would need a separate, explicit API and concurrency design.

**Let the next `run()` reveal the failure.** Rejected because `start()` itself is the public readiness promise. A readiness method must not report success for a resource that has already been destroyed.

## Consequences

The high- and low-level SDK layers now agree on one terminal lifecycle. Existing callers that accidentally reused a closed harness fail earlier and with the correct typed error; callers that need another runtime must construct another `DeepSeekHarness` instance.
