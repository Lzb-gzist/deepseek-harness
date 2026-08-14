/**
 * Shared run-level cancellation state for hook bridges.
 * @module @deepseek-ai/dsh-hook-protocol/halt
 */

import type { MergedHookOutcome } from './merge.ts'

/** Structural agent surface required by hook run cancellation. */
export interface HookHaltAgent {
  /** Whether an owning operation currently exists for cancellation. */
  readonly status: 'idle' | 'running'
  /** Cancel the active operation with its durable hook cause. */
  cancel(reason: { kind: 'hook'; reason: string }): void
}

/** One bridge's pending lifecycle halts and active-run cancellation helpers. */
export interface HookHaltController<TAgent extends HookHaltAgent> {
  /** Resolve the hook-provided stop reason or its deterministic event fallback. */
  haltReason(this: void, point: string, merged: MergedHookOutcome): string
  /** Apply a stop to an active agent, or latch it until that idle agent starts. */
  requestAgentHalt(this: void, point: string, merged: MergedHookOutcome, agent: TAgent): boolean
  /** Consume and apply one halt that arrived while the agent was idle. */
  applyPendingHalt(this: void, agent: TAgent): boolean
}

/**
 * Create run-level hook cancellation state for one bridge instance.
 *
 * `Agent.cancel()` deliberately does nothing while idle. Detached lifecycle
 * hooks can finish in that window, so their stop request is weakly keyed by
 * agent and consumed by the bridge's next pre-step.
 * @returns helpers sharing one weak pending-halt store.
 */
export function createHookHaltController<TAgent extends HookHaltAgent>(): HookHaltController<TAgent> {
  const pendingHalts = new WeakMap<TAgent, string>()

  function haltReason(this: void, point: string, merged: MergedHookOutcome): string {
    return merged.stopReason ?? `stopped by ${point} hook`
  }

  function requestAgentHalt(this: void, point: string, merged: MergedHookOutcome, agent: TAgent): boolean {
    if (!merged.stop) return false
    const reason = haltReason(point, merged)
    if (agent.status === 'running') agent.cancel({ kind: 'hook', reason })
    else pendingHalts.set(agent, reason)
    return true
  }

  function applyPendingHalt(this: void, agent: TAgent): boolean {
    const reason = pendingHalts.get(agent)
    if (reason === undefined) return false
    pendingHalts.delete(agent)
    agent.cancel({ kind: 'hook', reason })
    return true
  }

  return { haltReason, requestAgentHalt, applyPendingHalt }
}
