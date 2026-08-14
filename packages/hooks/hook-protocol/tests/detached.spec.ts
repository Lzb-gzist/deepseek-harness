import { describe, expect, it } from 'vitest'
import { createDetachedRuns, waitForTrackedRun } from '@deepseek-ai/dsh-hook-protocol'

/** A promise settled from outside, so a test controls exactly when a tracked run finishes. */
function deferred(): { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('createDetachedRuns', () => {
  it('starts with an unfired signal; drain fires it (so still-running hook processes get killed)', async () => {
    const detached = createDetachedRuns()
    expect(detached.signal.aborted).toBe(false)
    await detached.drain()
    expect(detached.signal.aborted).toBe(true)
    expect(String(detached.signal.reason)).toContain('hook bridge disposed')
  })

  it('drain with nothing tracked resolves immediately', async () => {
    await expect(createDetachedRuns().drain()).resolves.toBeUndefined()
  })

  it('drain waits for a tracked run to settle', async () => {
    const detached = createDetachedRuns()
    const run = deferred()
    detached.track(run.promise)
    let drained = false
    const draining = detached.drain().then(() => { drained = true })
    // Give the drain every chance to (wrongly) resolve before the run settles.
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(drained).toBe(false)
    run.resolve()
    await draining
    expect(drained).toBe(true)
  })

  it('drain waits for a run tracked WHILE a prior wave was settling', async () => {
    const detached = createDetachedRuns()
    const first = deferred()
    const second = deferred()
    detached.track(first.promise)
    // The late run enters the registry from the first run's own continuation —
    // after drain() snapshotted its first wave.
    void first.promise.then(() => { detached.track(second.promise) })
    let drained = false
    const draining = detached.drain().then(() => { drained = true })
    first.resolve()
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(drained).toBe(false)
    second.resolve()
    await draining
    expect(drained).toBe(true)
  })

  it('a rejected tracked run is absorbed by the settlement bookkeeping (drain still resolves)', async () => {
    const detached = createDetachedRuns()
    const run = deferred()
    detached.track(run.promise)
    // The caller-side handler every bridge attaches; the tracker's own
    // bookkeeping must not depend on it, but an UNHANDLED rejection would fail
    // the test run, which is exactly the guarantee under test.
    run.promise.catch(() => {})
    run.reject(new Error('hook run boom'))
    await expect(detached.drain()).resolves.toBeUndefined()
  })
})

describe('waitForTrackedRun', () => {
  it('returns the tracked run value and removes its abort listener', async () => {
    const controller = new AbortController()
    await expect(waitForTrackedRun(Promise.resolve('ready'), controller.signal)).resolves.toBe('ready')
    controller.abort(new Error('late abort must be inert'))
  })

  it('rejects with the exact wait reason without cancelling the tracked run', async () => {
    const detached = createDetachedRuns()
    const run = Promise.withResolvers<string>()
    detached.track(run.promise)
    const controller = new AbortController()
    const reason = { kind: 'cancelled-turn' }
    const waiting = waitForTrackedRun(run.promise, controller.signal)
    controller.abort(reason)
    await expect(waiting).rejects.toBe(reason)

    run.resolve('still available')
    await expect(run.promise).resolves.toBe('still available')
    await expect(detached.drain()).resolves.toBeUndefined()
  })

  it('rejects immediately with a pre-aborted signal reason', async () => {
    const controller = new AbortController()
    const reason = new Error('already cancelled')
    controller.abort(reason)
    await expect(waitForTrackedRun(Promise.resolve('unused'), controller.signal)).rejects.toBe(reason)
  })
})
