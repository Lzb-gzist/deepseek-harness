# Repairing 21 invisible doors: what an open-source AI project taught me

English | [中文](twenty-one-invisible-boundaries.zh.md)

Date: 2026-08-15

The story began with a strange-looking name: `__proto__`.

To a person, it is simply text—a valid field name that can appear in JSON like any other. To JavaScript, however, it carries historical baggage. If a program copies it with an ordinary assignment, the engine may treat the “name” as an instruction about the object itself. It is like a records clerk receiving an envelope addressed to someone named “Fire Exit” and, instead of filing the letter, opening the building's emergency door.

That small mismatch could make valid user data disappear or change meaning. Fixing it required only a modest piece of code: define the name explicitly as data, and check only properties the object actually owns. But the deeper question stayed with me: how many other places in the system were quietly confusing data with instructions, “closed” with “probably closed,” or “success” with “we have started trying”?

I did not set out to collect 21 bugs. I followed that question through the project. It led to 21 independently reproduced problems, 21 focused branches, and 21 public reports to the official repository.

## The 21 problems were really one problem

The cases looked unrelated at first. Some involved settings, some instruction files, some hooks, and some SDK processes. Yet they all appeared at boundaries: before and after startup, between memory and disk, between a name and a command, between an old owner and a new owner, or between “please stop” and actually stopping.

The main path of a mature system is usually well travelled. The difficult failures wait at the seams, where two reasonable parts disagree about what a word means.

### Data is not a command

The first five cases lived around settings. A special JSON name could be mistaken for object machinery. A disposed settings owner could leave queued watchers running. An old in-flight write could finish after a replacement registration appeared and leave the new owner stale. A redaction rule that worked for simple schemas could expose secrets in a more complex one. An atomic rename could report success before the operating system had durably committed the file to storage.

These are versions of familiar human mistakes. A former employee remains on a confidential mailing list. Yesterday's tenant updates today's building directory. A privacy mask covers the obvious line but misses a folded page. A cashier prints a deposit receipt before the money reaches the vault.

The lesson is not “be more careful with settings.” It is that data has an owner, a lifetime, a shape, and a durability promise. If any one of those is vague, the program can preserve the bytes and still betray the user's intent.

### Rules need borders

Three cases concerned the instruction files that tell an agent how to behave in a project. Each file had a size limit, but many individually legal files could still exceed the total read budget. A failed probe for the project-root marker was treated like “no border exists,” allowing instructions from higher directories to enter. A live edit to that marker could later reinterpret the scope of instructions already associated with a persisted session.

Imagine an archivist who limits every folder to ten pages but accepts an unlimited number of folders. Imagine a border guard who cannot read a sign and therefore waves everyone through. Imagine redrawing a map today and using it to rewrite where yesterday's journey took place.

Boundaries are not merely locations. They are decisions made at a particular time. Important boundaries need a total budget, fail-closed behavior when trust cannot be established, and a stable snapshot when history depends on them.

### “Stop” has to mean stop

Four cases sat in control flow. One hook returned `continue: false`; the answer was recorded, but the agent kept running. A Stop hook could repeatedly ask for another continuation without a loop guard. Two subagents waiting for the same tool name could cause a late registration to be removed by the wrong owner. Session-start context could arrive after the first model request—the safety briefing delivered after the first shift had already begun.

None of these failures required a smarter model. They required ordinary promises to be literal. A red light that merely logs “red” is not a traffic light. A brake that schedules a later review is not a brake. A reservation system must remember who owns the reservation. Startup information must be present before the first act that depends on it.

### A closed door cannot pretend to be open

The remaining nine cases appeared across the TypeScript and Python SDKs. A closed transport still accepted new work. An unterminated JSON-RPC frame could keep growing in memory. The equivalent Python stdout reader had its own unbounded path. Restarting a Python client could reuse stale runtime state. One enormous stderr line could grow without limit in Python, and the separate TypeScript implementation had the same class of risk. A high-level TypeScript `start()` could report old success after the runtime was closed. The server accepted a prompt before the initialization handshake, then allowed another handshake to rewrite the route for future sessions.

Here the everyday analogies are almost exact. A closed ticket window should not accept another form. A pipe must have a capacity even if the sender never adds a newline. Restarting a machine should not quietly reuse yesterday's control panel. A hotel should not check in a guest before deciding which building and room policy apply, then change those rules after other guests have settled in.

The repeated Python and TypeScript findings were not duplicate reports. They were independent processes with independent readers and memory. Safety is not inherited by resemblance: every process that owns a boundary must enforce it itself.

## How a finding becomes a responsible open-source contribution

Finding suspicious code is the beginning, not the contribution. For each case I followed the same evidence trail:

1. Read the surrounding architecture and documentation before deciding that surprising behavior was wrong.
2. Build a deterministic regression that failed on the old code for the exact reported reason.
3. Fix the owning boundary rather than hiding the visible symptom.
4. Test the normal path, the failure path, and important races or exact limits.
5. Update English and Chinese documentation so the repaired behavior became a public contract.
6. Start an independent branch from official `master`, run repository gates, commit intentionally, and push it to the fork.
7. Search the latest 100 official Discussions for duplicates, then publish the reproduction, root cause, verification, compare link, branch, commit, and base SHA.

At the time, the official repository had Pull Requests disabled. That did not make the work invisible. A fork holds the reviewable code; a compare link shows the exact diff; a General Discussion places the evidence where maintainers and users can see, search, question, and adopt it. After posting, I read each Discussion back and checked that its body and the remote branch SHA matched the local contribution.

This process is slower than saying “I found a bug.” It is also far more useful. Open source maintainers do not primarily need confidence from a stranger; they need uncertainty removed.

## Six lessons that do not require writing code

- Anything that can grow needs a total limit, not just a limit on each small part.
- “Close,” “stop,” and “cancel” are states with consequences, not decorative messages.
- A trust boundary that cannot be verified should refuse safely instead of guessing generously.
- A successful operation should mean the promised result is real—especially when data is supposed to survive a crash.
- Historical decisions need snapshots; today's configuration must not silently rewrite yesterday's meaning.
- Evidence beats assurance: a good test shows the old failure, and good documentation tells future people what must remain true.

These rules apply outside software. Teams need clear ownership after handoffs. Organizations need spending limits in aggregate, not merely per receipt. Safety procedures must happen before the risky action. A promise is useful only when everyone agrees on the moment it becomes true and the moment it ends.

## What open source really exchanges

It is tempting to describe contribution as giving code away. The more valuable exchange is trust made inspectable.

A focused branch says, “Here is exactly what changed.” A failing regression says, “Here is how you can see the old problem yourself.” A document says, “Here is the promise we believe the system should keep.” A public Discussion says, “This reasoning is open to correction.” Tests and commit hashes allow someone who has never met the contributor to verify the story without relying on personality.

That is why small boundary fixes matter. Most users will never know that a watcher was drained before disposal, that one diagnostic line was capped, or that a disk write waited for durability. They will simply experience a system that loses less data, leaks fewer secrets, stops when asked, and tells the truth about whether it is ready.

Code, at its best, is a form of care for people who are not in the room.

## The 21-case ledger

The public Discussions below contain each reproduction, root cause, verification evidence, commit SHA, and fork comparison.

| # | Boundary | What happened, in plain language | Official record |
|---:|---|---|---|
| 1 | JSON names | A valid field name could be mistaken for a built-in object instruction. | [#1437](https://github.com/deepseek-ai/deepseek-harness/discussions/1437) |
| 2 | Observer lifetime | Queued settings watchers could run after their owner was disposed. | [#1447](https://github.com/deepseek-ai/deepseek-harness/discussions/1447) |
| 3 | Replacement ownership | An old write could finish late and leave a replacement registration stale. | [#1454](https://github.com/deepseek-ai/deepseek-harness/discussions/1454) |
| 4 | Secret redaction | Complex schemas could open holes in a mask that worked for simple settings. | [#1467](https://github.com/deepseek-ai/deepseek-harness/discussions/1467) |
| 5 | Disk durability | A settings write could announce success before the disk made it crash-durable. | [#1474](https://github.com/deepseek-ai/deepseek-harness/discussions/1474) |
| 6 | Total read budget | Many legal instruction files could together grow past every intended limit. | [#1484](https://github.com/deepseek-ai/deepseek-harness/discussions/1484) |
| 7 | Project border | Failure to inspect a root marker was treated as permission to search higher. | [#1488](https://github.com/deepseek-ai/deepseek-harness/discussions/1488) |
| 8 | Historical scope | A live marker edit could change the later meaning of persisted instruction scope. | [#1492](https://github.com/deepseek-ai/deepseek-harness/discussions/1492) |
| 9 | Hook decision | A hook's explicit “do not continue” answer was recorded and ignored. | [#1514](https://github.com/deepseek-ai/deepseek-harness/discussions/1514) |
| 10 | Stop loop | A Stop hook could keep forcing continuations without an upper bound. | [#1521](https://github.com/deepseek-ai/deepseek-harness/discussions/1521) |
| 11 | Name reservation | Duplicate waiting tool names could let one owner remove another's late provider. | [#1526](https://github.com/deepseek-ai/deepseek-harness/discussions/1526) |
| 12 | Startup ordering | Session-start context could miss the very first model request. | [#1540](https://github.com/deepseek-ai/deepseek-harness/discussions/1540) |
| 13 | Closed transport | A JSON-RPC transport could accept work after closure. | [#1546](https://github.com/deepseek-ai/deepseek-harness/discussions/1546) |
| 14 | TypeScript protocol input | One unfinished JSON-RPC frame could grow memory without bound. | [#1551](https://github.com/deepseek-ai/deepseek-harness/discussions/1551) |
| 15 | Python protocol input | The Python stdout reader needed its own independent frame boundary. | [#1555](https://github.com/deepseek-ai/deepseek-harness/discussions/1555) |
| 16 | Restart isolation | A restarted Python client could consume stale state from its previous runtime. | [#1558](https://github.com/deepseek-ai/deepseek-harness/discussions/1558) |
| 17 | Python diagnostics | One enormous stderr line could grow memory and exception text without bound. | [#1560](https://github.com/deepseek-ai/deepseek-harness/discussions/1560) |
| 18 | TypeScript diagnostics | The separate TypeScript stderr reader had the same independent risk. | [#1566](https://github.com/deepseek-ai/deepseek-harness/discussions/1566) |
| 19 | High-level closure | `start()` could report an old success after its runtime had been closed. | [#1567](https://github.com/deepseek-ai/deepseek-harness/discussions/1567) |
| 20 | Handshake ordering | The server could act on a prompt before the client and server agreed on a route. | [#1570](https://github.com/deepseek-ai/deepseek-harness/discussions/1570) |
| 21 | Route immutability | A second handshake could silently change the rules for future sessions. | [#1573](https://github.com/deepseek-ai/deepseek-harness/discussions/1573) |

## The last door

A mature system is not one that never breaks. It is one that knows where its promises begin and end, limits the damage when assumptions fail, and makes failure visible enough to repair.

Twenty-one fixes will not finish that work. They do show a repeatable way forward: notice the invisible door, prove how it fails, repair the hinge instead of painting over the crack, and leave a map for the next person.

The best infrastructure often goes unnoticed. The door closes. The secret stays covered. The file survives the power loss. The machine stops when asked. Somewhere, someone continues their work without ever needing to know why—and that quiet continuity is the point.
