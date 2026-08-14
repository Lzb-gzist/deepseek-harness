# Agent Note: 隔离 Python SDK 运行时重启

Status: implemented

[English](2026-08-15-python-sdk-restart-runtime-isolation.md) | 中文

## Problem

`HarnessClient.close()` 不仅会让响应等待器失败，还会把 `TransportClosedError` 放入全局通知和入站请求队列；`start()` 却只清理会话谱系。因此，关闭后复用同一客户端虽然能启动健康的替代进程，旧关闭哨兵仍排在新事件之前。下一次 `next_notification()` 或 `next_request()` 会抛出上一个运行时的错误，而不是返回新运行时已经发出的数据。

相同的共享可变字段还造成了世代竞态。旧进程的读取器若延迟结束，可能在替代进程启动后才调用 `_fail_waiters()`，并作用于替代进程的响应映射、订阅和全局队列。stderr worker 也通过 `self._stderr_lines` 追加内容，使迟到输出和既有诊断历史可能跨越进程边界。

## Decision

每次 `start()` 都会推进单调的运行时世代，并安装全新的响应、全局通知、入站请求、会话谱系和 stderr 诊断状态。上次关闭时已经失败并移除的通知订阅不会跨越边界；为替代进程创建的订阅则会保持注册。

stdout worker 会捕获其确切的 `Popen` 对象和世代，不再在线程启动后查找 `self._proc`。每一条入站响应、请求、通知和终止失败都会在客户端状态锁下检查世代。队列引用会在检查持锁期间捕获，因此并发世代变化无法把旧事件重定向到新队列。stderr worker 同样捕获世代拥有的 deque。`close()` 只会让它正在回收的进程所属世代失败。

## Verification

旧行为回归测试使用同一个 `HarnessClient` 依次启动两个真实子进程。每个进程都会响应 `initialize`，发出携带自身 PID 的通知和入站请求，然后正常关闭。修复前，第二轮会在 `next_notification()` 处因第一个进程留下的 `TransportClosedError: DeepSeek Harness runtime stdout closed` 而失败。修复后，两类事件都携带第二个 PID，当前 stderr 诊断中不存在旧 PID，而且来自第一世代的合成迟到消息和终止失败会让两个当前队列保持为空。

完整 Python SDK 测试套件覆盖了周边的高层生命周期、响应路由、通知订阅、桥接请求、超时、诊断和并发写入。

## Alternatives considered

**在 `start()` 中只排空 `TransportClosedError`。** 拒绝，因为队列中还可能存在旧进程未消费的通知或请求，迟到 worker 也可能在排空后继续入队。

**要求调用方每次关闭后都创建新客户端。** 拒绝，因为底层和高层对象都已经暴露可复用的 `start()` / `close()` 生命周期，而且 `DeepSeekHarness.close()` 会重置初始化状态，使后续调用重新启动。

**允许复用前无限等待 worker 线程结束。** 拒绝，因为通知 predicate 在读取器线程上运行，并且属于调用方代码；无限阻塞的 predicate 不应让进程回收永久等待。世代隔离可以让迟到完成变得无害。

**使用操作系统 PID 作为世代。** 拒绝，因为 PID 会复用，而且进程身份不应泄漏到进程内所有权规则中。

## Consequences

已经阻塞在旧运行时队列上的调用仍会被该运行时的关闭信号唤醒，而针对重启后客户端的调用只会看到替代状态。全局队列消费者在 `start()` 后重新调用；通知订阅者也会重新订阅，因为 close 会终止旧订阅。会话谱系和 stderr 诊断现在具有进程生命周期，而不是客户端对象生命周期。

世代计数器在客户端对象生命周期内保持内部单调。它不会把并发 `start()` 与 `close()` 变成新支持的公开模式；它只会阻止延迟 worker 活动跨越原本有效的顺序重启边界。
