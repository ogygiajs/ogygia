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

CI runs `pnpm formal` in the check job, and `pnpm lint` runs the match check.

## What is where

| Path                              | What it holds                                                                                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `internal/formal/promises/`       | What a user is owed, as TLA+ operators, written from the README and AGENTS.md (each quotes the line it comes from). No mechanism. Never written from the code. |
| `internal/formal/designs/`        | How the code keeps the promise: one module per primitive, with every call into app code as its own step. Each checks the promise's operators.                  |
| `internal/formal/machines/`       | Generated. One module per `machine()` definition in every package, from the definition's own `graph()`. Do not edit.                                           |
| `internal/formal/traces/`         | Each planted bug's counterexample, step by step, written by `pnpm formal`.                                                                                     |
| `internal/formal/src/models.ts`   | The list of models: the code each stands for, its sizes, its properties, its planted bugs, and `today` (planted bugs the code on main still has).              |
| `internal/formal/src/machines.ts` | The generator and the match check.                                                                                                                             |
| `internal/formal/src/run.ts`      | `pnpm formal`.                                                                                                                                                 |

## Add a model

1. Write the promise first, in `promises/<Thing>Promise.tla`, from the docs: quote the README or
   AGENTS.md line each operator comes from. If the docs do not say it, ask before you write it.
2. Write the design in `designs/<Thing>.tla`. `EXTENDS Prelude, Planted`, and
   `P == INSTANCE <Thing>Promise`. Name every action of `Next` on its own line, so a trace names
   its steps. Make each call into app code (a callback, a cleanup, an observer, a fetch) its own
   step, where the app may do anything: move a machine, close a scope, post again.
3. Define each property as an operator of the design that reads the promise: a state property
   for `invariants`, an action property (`[][...]_vars`) for `properties`.
4. Add it to `MODELS` in `src/models.ts` with small sizes. Small is the point: two or three of each
   thing. Keep the whole run well under a minute.
5. Plant a bug for every property (below). `pnpm formal` fails on a property with none.

A design that needs a machine's states and steps reads its generated module: set `over` to the
module's name and the design gets `States`, `Initial` and `Steps(s)` from it. The waits design
also runs over every generated machine.

## Plant a bug

A property nothing can break checks nothing. So each one gets a bug planted in the design:

```tla
Next ==
    ...
    /\ line' = IF Bug("lifo") THEN <the bug> ELSE <the design>
```

and an entry in the model's `bugs`: its name, the one property it must break, and what the code
would get wrong, in plain words. `pnpm formal` runs the design once with no bug (everything must
hold), then once per bug with only that bug planted and only its property checked: the checker
must find that property broken. A bug it does not catch fails the run.

## Read a trace

Each caught bug writes `traces/<Model>.<bug>.txt`: what the bug is, the property it breaks, then
every step from the start. A step is named by its action (`ObserverHearsAndMoves` reads as
"Observer hears and moves") and lists the variables it changed, before and after. The first step
lists them all.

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
