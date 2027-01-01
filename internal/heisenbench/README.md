# internal/heisenbench

The glue between ogygia's bench files (`packages/<name>/bench/*.bench.ts`) and
[Heisenbench](https://www.npmjs.com/package/heisenbench), the engine that counts them. Heisenbench
counts exact steps, allocations and calls per function. It does not time anything.

Internal. Never published. Heisenbench is the `heisenbench` package from npm, its version in the
catalog (`pnpm-workspace.yaml`); `src/heisenbench.ts` links it at `node_modules/@bench/heisenbench`,
the name bench files import it by. Set `HEISENBENCH_DIR` to use a Heisenbench of your own.

## What is here

| file                | does                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `src/types.ts`      | writes the types a bench file needs to reach a module's private functions (`__heisenbench`)   |
| `src/check.ts`      | type-checks every package's bench files                                                       |
| `src/unmeasured.ts` | the measurement-source gate: a new function with no bench and no replayable test fails it     |
| `src/preload.ts`    | loaded before a bench run: points `ogygia:*` and `$app/*` at core's test stubs                |
| `src/record*.ts`    | records the inputs unit tests pass to unmeasured functions, so the gate can replay them       |
| `src/stale.ts`      | the gate from the inventories alone: new functions no exemption names, exemptions naming none |
| `unmeasured.json`   | the exemptions: functions the gate lets pass, each with a reason                              |

## Run

From the repository root:

```bash
pnpm bench:types                     # write the bench files' types
pnpm check:bench                     # type-check the bench files
pnpm bench:unmeasured --base main    # the gate: fails on new unmeasured functions only
pnpm --filter ogygia-internal-heisenbench test
```

Run the gate before you push a change that adds functions. An exemption in `unmeasured.json` needs
a real reason, and names a function (an id or its place), never a file alone. The gate also fails
on one that names no function, so delete it when its function goes away, and on two with one id.

A PR labelled `ci:bench` gets its bench files run against its base in
[ogygiajs/bench](https://github.com/ogygiajs/bench); only the files whose import graph reaches a
changed file run.

## Write a bench file

```ts
import { bench } from '@bench/heisenbench/bench';
import { match_path, __heisenbench } from '../src/match.ts';

bench('match_path: a request against 300 routes', ({ table }) => match_path(table, '/a/b'), {
	setup: () => ({ table: make_table(300) }), // outside the measured window
	scale: (ctx, k) => ({ table: make_table(300 * k) }) // optional: also measure how it grows
});
```

- `__heisenbench` is every top-level binding a module does not export (`__heisenbench.normalize(path)`).
- Inputs are built in `setup`, sized like a real page or app, and deterministic.
- `pnpm check:bench` type-checks bench files against the built libraries (`pnpm build:lib` first).

Count one bench file (after `pnpm bench:types`, which also links `@bench/heisenbench`):

```bash
node --import ./internal/heisenbench/src/preload.ts node_modules/@bench/heisenbench/dist/cli.js \
  run packages/router/bench/match.bench.ts --root . --out heisenbench-report.json
```
