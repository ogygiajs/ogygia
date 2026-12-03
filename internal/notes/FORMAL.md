# Formal models

ogygia's primitives make promises: a wait never hangs, a cleanup runs once, a send is never
dropped. Tests check the orders we thought of. A model checker checks every order, at small sizes.
The models live in `internal/formal`. They are written in TLA+ and checked by
[everystate](https://www.npmjs.com/package/everystate), a TLA+ checker built to WebAssembly: no
Java, nothing to install past `pnpm install`.

## Run them

```bash
pnpm formal          # every model at its small sizes, and every planted bug (a few seconds)
pnpm formal:write    # make the generated machine modules again, after a machine() changes
pnpm lint            # includes the check that the generated modules match the code
```

CI runs `pnpm formal` in the check job, then fails when the traces it wrote differ from the ones
committed (run `pnpm formal` and commit `internal/formal/traces/`). `pnpm lint` runs the match check.

## What is where

| Path                              | What it holds                                                                                                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `internal/formal/promises/`       | What a user is owed, as TLA+ operators, written from the README and AGENTS.md (each quotes the line it comes from). No mechanism. Never written from the code.                   |
| `internal/formal/designs/`        | How the code keeps the promise: one module per primitive, with every call into app code as its own step, its `Rests` step and its fairness. Each checks the promise's operators. |
| `internal/formal/machines/`       | Generated. One module per `machine()` definition in every package, from the definition's own `graph()`. Do not edit.                                                             |
| `internal/formal/traces/`         | Each planted bug's counterexample, step by step, written by `pnpm formal`.                                                                                                       |
| `internal/formal/src/models.ts`   | The list of models: the code each stands for, its sizes, its properties, its planted bugs, and `today` (planted bugs the code on main still has).                                |
| `internal/formal/src/machines.ts` | The generator and the match check.                                                                                                                                               |
| `internal/formal/src/run.ts`      | `pnpm formal`.                                                                                                                                                                   |

## Add a model

1. Write the promise first, in `promises/<Thing>Promise.tla`, from the docs: quote the README or
   AGENTS.md line each operator comes from. If the docs do not say it, ask before you write it.
2. Write the design in `designs/<Thing>.tla`. `EXTENDS Prelude, Planted`, and
   `P == INSTANCE <Thing>Promise`. Name every action of `Next` on its own line, so a trace names
   its steps. Make each call into app code (a callback, a cleanup, an observer, a fetch) its own
   step, where the app may do anything: move a machine, close a scope, post again.
3. Name what the design owes: an `Owed` action, the steps that must follow once something
   started (below). Put it in `Next` as one line (`\/ Owed`), and write `Owed == FALSE` when every
   step is the app's.
4. Name the design's end: a `Rests` action, in `Next`, that is enabled only when nothing is left
   to run (no move, close, turn or send in progress) and changes nothing. Keep `Rests` as narrow
   as the truth: a wide one hides a stuck state. Every run holds each design to three rules,
   written once in `src/run.ts`:
   - `GoesOnOrRests`: in every state a step that changes something can be taken, or the design
     rests. The checker's own deadlock check counts a step that changes nothing as a way on, so a
     step that stands still would hide a stuck state; this one does not.
   - `RestsOnlyWhenNothingOwed`: `Rests` is never enabled while a step of `Owed` is.
   - `RestsChangesNothing`: a rest changes nothing.
5. Say what the code may count on in `Spec`, as weak fairness on `Owed` (`WF_vars(Owed)`, or one
   per owner, `\A j \in Jobs : WF_vars(Releases(j))`). The rule: **what started ends**. The code's
   own steps go on; app code the code called returns (an observer, a cleanup, a handler's turn);
   work the app started that the code waits on ends (a try comes back, a fetch lands, what a
   handler waits on settles, a job holding a queue's place releases it, an owner holding a lock
   frees it). Work that never ends hangs any code, so no primitive can promise past it. Never
   fairness on an app's choice to start or stop something (a post, a put, a get, an acquire, a
   move, a close, a cancel, an abort, a stop): nothing owes those.
6. Define each property as an operator of the design that reads the promise: a state property
   for `invariants`, an action property (`[][...]_vars`) for `properties`, and `P ~> Q` for
   `liveness` (what the docs promise will happen, under the fairness of step 5). A design with a
   call stack or work in flight states the liveness that it ends.
7. Add it to `MODELS` in `src/models.ts` with small sizes. Small is the point: two or three of each
   thing. Keep the whole run well under a minute.
8. Plant a bug for every property, and at least one that leaves the design stuck or breaks a
   liveness property (below). `pnpm formal` fails on a model without them.

A design that needs a machine's states and steps reads its generated module: set `over` to the
module's name and the design gets `States`, `Initial` and `Steps(s)` from it. The waits design
reads stage's.

## Plant a bug

A property nothing can break checks nothing. So each one gets a bug planted in the design:

```tla
Next ==
    ...
    /\ line' = IF Bug("lifo") THEN <the bug> ELSE <the design>
```

and an entry in the model's `bugs`: its name, the one property it must break, and what the code
would get wrong, in plain words. `pnpm formal` runs the design once with no bug (everything must
hold, and no state is stuck), then once per bug with only that bug planted and only its property
checked: the checker must find that property broken. A bug it does not catch fails the run.

A bug whose `breaks` is `DEADLOCK` leaves the design stuck: its run checks `GoesOnOrRests` alone
and must find it broken. Plant one where a stuck state can be written (a move or close that never
returns, a turn or a line that never moves, a stop that does nothing). Every model needs a bug
that leaves it stuck or breaks a liveness property: it shows that the design's `Rests` is not wide
enough to hide a stuck state and that what it owes goes on. `test/run.test.ts` holds the runner to
this: for every design, a `Rests` widened to rest anywhere fails the run, and a step that changes
nothing added to `Next` changes no verdict.

## Read a trace

Each caught bug writes `traces/<Model>.<bug>.txt`: what the bug is, the property it breaks, then
every step from the start. A step is named by its action (`ObserverHearsAndMoves` reads as
"Observer hears and moves") and lists the variables it changed, before and after. The first step
lists them all. A broken liveness property ends with the loop the run goes round for ever ("Then
it goes back to step 8"), or "Then nothing more happens, for ever" when it stops short.

## When a model finds a real bug

The code does what a planted bug does. Prove it in the code first, as AGENTS.md says: a test that
fails on main, run and noted, in its own commit, then the fix. If the fix is large, file an issue
(label `bug`) and add the planted bug's name to the model's `today` list until it is fixed.

## Decided by a model

- **A move inside a move.** `go()` is synchronous and answers at once, and a cleanup's throw is the
  move's, so a move made inside app code that a move called runs at once. What hears moves does
  not nest: a move made while observers are being told is told after the move being told, to every
  observer (`designs/Moves.tla`; the code used to tell it at once, inside the first observer).
- **A parent closed inside its child's close** runs its own cleanups once the child's close is
  done (`designs/Scope.tla`). The code does not yet (#2368): `Scope` lists it in `today`.
- **A cleanup given to that parent after it was marked closed** runs at once, as one given to any
  closed scope does, even while the child still has cleanups to run (`AtOnceWhenClosed`). It was
  given after the close began, so it is not one of the parent's own cleanups that the child closes
  before; holding it until the child is done would break "a closed scope lets go of anything given
  to it at once".

## What the models do not say

- **No liveness for waits.** A machine's wait settles once its state comes or can no longer come
  (`NeverHangs`, a state property); a machine that never moves or stops again leaves a wait out,
  rightly, and every move and stop is the app's choice, so the waits design owes nothing
  (`Owed == FALSE`). Its planted `final_not_stopped` shows its `Rests` is no wider than the truth.
- **Progress past work that never ends.** A flights caller hears its flight once the work ends
  (`CallerHears`), a lock waiter is served once each holder frees (`WaiterServed`), a queued job
  starts once each holder releases (`WaiterServed`): each assumes that work ends. Work that never
  ends holds them for ever, as it would in any code.
- **No property of each machine's graph.** The waits design reads a machine's steps, but what it
  checks holds for any graph (the states ahead are read the same way the promise reads them, and
  `stop()` settles every wait), so it runs over one machine, stage, not every one. The docs
  promise nothing about a definition's shape: 19 of the 39 machines are long-lived and have no final state
  (a region's `wake`, the router's `navigation`), so "every state can reach a final one" is not a
  rule. The generated modules are kept matching the code (`pnpm lint`) for the designs that read
  them.
