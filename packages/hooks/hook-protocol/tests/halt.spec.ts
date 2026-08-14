import { describe, expect, it, vi } from 'vitest'
import { createHookHaltController, type HookHaltAgent } from '@deepseek-ai/dsh-hook-protocol'
import type { MergedHookOutcome } from '@deepseek-ai/dsh-hook-protocol'

function outcome(overrides: Partial<MergedHookOutcome> = {}): MergedHookOutcome {
  return {
    decision: 'none',
    stop: false,
    additionalContext: [],
    systemMessages: [],
    ...overrides,
  }
}

type Cancel = (reason: { kind: 'hook'; reason: string }) => void

function agent(status: HookHaltAgent['status']): HookHaltAgent & { cancel: ReturnType<typeof vi.fn<Cancel>> } {
  return { status, cancel: vi.fn<Cancel>() }
}

describe('createHookHaltController', () => {
  it('cancels a running agent immediately with the hook stopReason', () => {
    const controller = createHookHaltController<HookHaltAgent>()
    const target = agent('running')
    expect(controller.requestAgentHalt('PreToolUse', outcome({ stop: true, stopReason: 'halt' }), target)).toBe(true)
    expect(target.cancel).toHaveBeenCalledWith({ kind: 'hook', reason: 'halt' })
  })

  it('latches an idle halt once and uses the deterministic fallback reason', () => {
    const controller = createHookHaltController<HookHaltAgent>()
    const target = agent('idle')
    expect(controller.requestAgentHalt('SessionStart', outcome({ stop: true }), target)).toBe(true)
    expect(target.cancel).not.toHaveBeenCalled()
    expect(controller.applyPendingHalt(target)).toBe(true)
    expect(target.cancel).toHaveBeenCalledWith({ kind: 'hook', reason: 'stopped by SessionStart hook' })
    expect(controller.applyPendingHalt(target)).toBe(false)
  })

  it('leaves the agent untouched for a non-stop outcome', () => {
    const controller = createHookHaltController<HookHaltAgent>()
    const target = agent('running')
    expect(controller.requestAgentHalt('Stop', outcome(), target)).toBe(false)
    expect(target.cancel).not.toHaveBeenCalled()
  })
})
