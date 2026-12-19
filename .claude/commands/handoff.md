---
description: Send this session to your Offbox runner, where it goes on while you are away
disable-model-invocation: true
allowed-tools: Bash(offbox handoff --arm:*)
---

The user is leaving and wants this Claude Code session to go on without them,
on their Offbox runner (`offbox handoff`). There nobody is at its terminal.

1. Stop at a clean point: finish or cleanly stop the step you are in, and
   begin nothing new. Do not commit just for the move; uncommitted changes go
   with the session.
2. Reply with a short handoff note: what is done, what is next in order, and
   each decision you would otherwise ask the user about, with the choice you
   will make. On the runner you go on from this note and nobody answers.
3. Run `offbox handoff --arm $ARGUMENTS`. It checks that the runner is ready and
   arms the move for 10 minutes. If it fails, show its error and stop: the
   session stays here. If it asks the user to run a command, say which.
4. When it succeeds, tell the user: "Press Ctrl+D twice (or type /exit): this
   session moves to your runner and goes on there. `offbox sessions` and `offbox attach` follow it;
   `offbox reclaim` brings it back." Then stop, and do nothing else here.
