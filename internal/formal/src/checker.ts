/**
 * THE CHECKER: everystate, a TLA+ model checker in TLC's language, built to WebAssembly (no Java).
 * One call checks one model: its root module, the modules it reads, and its configuration, as
 * TLC's `.cfg` text. Modules are read from the formal area's folders by name.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, type CheckResult } from 'everystate';

/** What one check found, with the names of the model's variables in the order a trace lists them. */
export interface Checked {
	readonly result: CheckResult;
	readonly vars: readonly string[];
	/** Milliseconds it took. */
	readonly ms: number;
}

/** Every `.tla` module in `dirs`, by module name. */
export function read_modules(dirs: readonly string[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const dir of dirs)
		for (const file of readdirSync(dir).sort())
			if (file.endsWith('.tla')) {
				const name = file.slice(0, -'.tla'.length);
				if (name in out) throw new Error(`formal: two modules named ${name}`);
				out[name] = readFileSync(join(dir, file), 'utf8');
			}
	return out;
}

/** Checks the model `root` of `modules` under `config`. */
export function run_check(root: string, modules: Record<string, string>, config: string): Checked {
	const start = performance.now();
	const { result, model } = check({ root, modules, config });
	return { result, vars: model.vars.map((v) => v.name), ms: performance.now() - start };
}
