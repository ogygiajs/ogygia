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
3. Name the design's end: a `Rests` action, in `Next`, that is enabled only when nothing is left
   to run (no move, close, turn or send in progress) and changes nothing. Every run checks for
   deadlock, so a state with no step that is not a rest is a stuck design. Keep `Rests` as narrow
   as the truth: a wide one hides a stuck state.
4. Say what the code may count on in `Spec`, as weak fairness on the steps that are the code's
   own or app code returning (`WF_vars(...)`): an observer returns, a handler waits or ends, a try
   comes back. Never on an app's choice (a post, a close, a cancel): nothing owes those.
5. Define each property as an operator of the design that reads the promise: a state property
   for `invariants`, an action property (`[][...]_vars`) for `properties`, and `P ~> Q` for
   `liveness` (what the docs promise will happen, under the fairness of step 4).
6. Add it to `MODELS` in `src/models.ts` with small sizes. Small is the point: two or three of each
   thing. Keep the whole run well under a minute.
7. Plant a bug for every property (below). `pnpm formal` fails on a property with none.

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

A bug whose `breaks` is `DEADLOCK` leaves the design stuck: its run checks for deadlock alone and
must find one. Plant one where a stuck state can be written (a move or close that never returns,
a turn or a line that never moves): it shows the design's `Rests` is not wide enough to hide it.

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

- **No liveness for waits, flights or a lock.** A machine's wait settles once its state comes or
  can no longer come (`NeverHangs`, a state property); a machine that never moves again leaves a
  wait out, rightly. A flights caller waits on a flight still out (`NoCallerHangs`), and whether
  that work ends is the app's. A lock waiter is served when the holder frees, which is the app's.
  Fairness on those would be fairness on the app.
- **No property of each machine's graph.** The waits design reads a machine's steps, but what it
  checks holds for any graph (the states ahead are read the same way the promise reads them, and
  `stop()` settles every wait), so it runs over one machine, stage, not every one. The docs
  promise nothing about a definition's shape: 19 of the 39 machines are long-lived and have no final state
  (a region's `wake`, the router's `navigation`), so "every state can reach a final one" is not a
  rule. The generated modules are kept matching the code (`pnpm lint`) for the designs that read
  them.
