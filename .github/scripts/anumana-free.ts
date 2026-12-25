// NOTHING PUBLISHED NAMES ANUMANA: anumana (the simulator's `rare()` and `bug()`) is a devDependency
// only. Published source may import `anumana/code`, but the build must strip every trace of it, so
// no built file may contain the word, and no packed manifest may depend on it. For each published package (packages/*, not private): every file
// under dist/, and the package.json `pnpm pack` writes (what `changeset publish` sends, with
// publishConfig applied). Fails naming each place, and fails when a package has no dist/ (a scan of
// nothing is not a pass). Run by plain node in e2e.yml after the builds.
//
//   node .github/scripts/anumana-free.ts [packages/<name>…]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The fields an install of the published package resolves. */
export const RUNTIME_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

const WORD = 'anumana';

/** One built file: its path and bytes. */
export interface BuiltFile {
	path: string;
	bytes: Uint8Array;
}

/** Each way a published package names anumana: a built file holding the word, or a runtime
 *  field of its packed manifest naming a package with it. */
export function anumana_problems(
	name: string,
	files: Iterable<BuiltFile>,
	manifest: Record<string, unknown>
): string[] {
	const problems: string[] = [];
	for (const f of files)
		if (Buffer.from(f.bytes).includes(WORD)) problems.push(`${name}: ${f.path} contains "${WORD}"`);
	for (const field of RUNTIME_FIELDS)
		for (const dep of Object.keys((manifest[field] as Record<string, string> | undefined) ?? {}))
			if (dep.includes(WORD))
				problems.push(`${name}: its packed package.json lists ${dep} in ${field}`);
	return problems;
}

function* walk(dir: string): Generator<string> {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) yield* walk(p);
		else yield p;
	}
}

/** The package.json `pnpm pack` puts in the tarball of the package at `dir`. */
export function packed_manifest(dir: string): Record<string, unknown> {
	const out = mkdtempSync(join(tmpdir(), 'anumana-free-'));
	try {
		const packed = JSON.parse(
			execFileSync('pnpm', ['pack', '--pack-destination', out, '--json'], {
				cwd: dir,
				encoding: 'utf8'
			})
		) as { filename: string };
		return JSON.parse(
			execFileSync('tar', ['-xzOf', packed.filename, 'package/package.json'], { encoding: 'utf8' })
		) as Record<string, unknown>;
	} finally {
		rmSync(out, { recursive: true, force: true });
	}
}

/** The published packages: each packages/* whose package.json is not private. */
function published_dirs(): string[] {
	return readdirSync('packages')
		.map((name) => join('packages', name))
		.filter((dir) => {
			const file = join(dir, 'package.json');
			return existsSync(file) && !JSON.parse(readFileSync(file, 'utf8')).private;
		});
}

/** Every problem the packages at `dirs` have, including a missing or empty dist/. */
export function check_packages(dirs: readonly string[]): { problems: string[]; files: number } {
	const problems: string[] = [];
	let files = 0;
	for (const dir of dirs) {
		const name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name as string;
		const dist = join(dir, 'dist');
		const built = existsSync(dist)
			? [...walk(dist)].map((p) => ({ path: relative('.', p), bytes: readFileSync(p) }))
			: [];
		if (built.length === 0) {
			problems.push(`${name}: no built files in ${dist}; build first`);
			continue;
		}
		files += built.length;
		problems.push(...anumana_problems(name, built, packed_manifest(dir)));
	}
	return { problems, files };
}

// (run as a script, not imported by its test; `import.meta.main` is newer than CI's Node 22)
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const dirs = process.argv.length > 2 ? process.argv.slice(2) : published_dirs();
	if (dirs.length === 0) {
		console.error('No published package found under packages/.');
		process.exit(1);
	}
	const { problems, files } = check_packages(dirs);
	if (problems.length) {
		console.error(
			[
				`A published package names ${WORD}, which is a devDependency only:`,
				...problems.map((p) => `  ${p}`)
			].join('\n')
		);
		process.exit(1);
	}
	console.log(
		`no ${WORD} in ${files} built file(s) or the packed manifests of ${dirs.length} package(s)`
	);
}
