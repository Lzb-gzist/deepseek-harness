# Agent Note: Make JSON-RPC transport closure terminal

Status: implemented

English | [中文](2026-08-14-jsonrpc-transport-terminal-close.zh.md)

## Problem

`JsonRpcLineTransport.close()` detached input listeners and rejected requests that were pending at that instant, but retained no closed state. A later `request()` still wrote a frame and registered a pending entry even though no response listener remained, so the returned promise could hang forever and retain its resolver. `start()`, `notify()`, and `flush()` likewise continued or silently appeared to work after close. Input EOF and input errors had the same reopen-shaped gap for later requests.

An incoming request handler could also finish after close and publish a response onto a transport whose owner had already ended its lifecycle.

## Decision

The transport records its first explicit-close, EOF, or input-error reason as a permanent terminal state. Entering that state detaches input listeners and rejects every pending request. Later `request()` and `flush()` calls reject immediately with the recorded reason; later `start()` and `notify()` calls throw it synchronously. No later call writes or retains pending state, and repeated close preserves the first reason.

Inbound handlers are not forcibly cancelled because their callback owns its asynchronous work. A fully received request may still answer after input EOF or error, but explicit owner `close()` discards its later result or failure. Caller-owned input and output streams remain untouched.

## Verification

Protocol tests close a never-started transport and prove every later operation fails without output or pending state. EOF and input-error cases prove later requests inherit the first terminal reason without registration. Deferred inbound handlers prove that a fully received request can answer after EOF while explicit close emits no late response. Existing bidirectional request, notification, UTF-8 framing, flush, abort, error-response, malformed-frame, and pending-close coverage remains unchanged.

## Alternatives considered

**Reject only requests made after explicit `close()`.** Rejected because EOF and input error also remove the only path that can settle a response; accepting later requests after either event creates the same leak.

**Allow `start()` to reopen a closed transport.** Rejected because the decoder, buffered bytes, pending requests, and input stream lifecycle have already crossed a terminal boundary. Reconnection requires a new transport over explicitly selected streams.

**Destroy the streams during close.** Rejected because the class documents caller-owned streams and may share process lifecycle ownership with its SDK client or server.

## Consequences

Closure is now fail-fast and one-way. Code that intentionally reused a transport after `close()` must construct a new instance. In-flight handler work can continue internally, but it cannot publish a late wire result after its transport owner has closed.
