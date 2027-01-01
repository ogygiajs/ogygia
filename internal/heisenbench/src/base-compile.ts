/**
 * Compiles a base commit's files with that commit's own `compile_as_run`, in a process of its own,
 * so the base's macros and module hooks never load into the gate (./unmeasured.ts). Arguments: the
 * base's macros.ts, the folder of its files, a file listing them (one repository path a line), and
 * where to write the JSON list of the files its macros could not compile.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [compiler, root, list, kept_out] = process.argv.slice(2);
if (!compiler || !root || !list || !kept_out) {
	console.error('[unmeasured] base-compile.ts <macros.ts> <root> <files list> <kept out>');
	process.exit(1);
}
const { compile_as_run } = (await import(pathToFileURL(compiler).href)) as {
	compile_as_run?: (root: string, files: readonly string[]) => unknown;
};
const files = readFileSync(list, 'utf8').split('\n').filter(Boolean);
const kept = typeof compile_as_run === 'function' ? compile_as_run(root, files) : undefined;
if (!Array.isArray(kept) || !kept.every((k) => typeof k === 'string')) {
	console.error(
		`[unmeasured] ${compiler} has no compile_as_run(root, files) that returns the files it kept, so the base's files cannot be compiled as its build compiled them: run the gate with a --base that has it (ogygia since #2155)`
	);
	process.exit(1);
}
writeFileSync(kept_out, `${JSON.stringify(kept)}\n`);
