// EVERY FIXED-GROUP PACKAGE IS ON NPM (release.yml's `publish` job, before publishing): the
// changesets fixed group bumps and publishes every package to one version in one release, so a
// new public package that npm does not have yet stops `changeset publish` partway and leaves a
// half-published release. Fails naming each public package of the fixed group that npm answers
// 404 for; any other registry answer or a network failure also fails, never silently passing.
//
//   node internal/checks/fixed-group-npm.ts          fail early before publishing
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** The public packages the changesets fixed groups name, in config order. */
export function fixed_public_packages(root: string = ROOT): string[] {
	const config = JSON.parse(readFileSync(path.join(root, '.changeset/config.json'), 'utf8')) as {
		fixed?: string[][];
	};
	const fixed = new Set((config.fixed ?? []).flat());
	const privates = new Set<string>();
	const packages = path.join(root, 'packages');
	for (const dir of readdirSync(packages).sort()) {
		const file = path.join(packages, dir, 'package.json');
		if (!existsSync(file)) continue;
		const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; private?: boolean };
		if (pkg.name && pkg.private === true) privates.add(pkg.name);
	}
	return [...fixed].filter((name) => !privates.has(name));
}

/** The HTTP status npm's registry answers for package `name`. */
export async function npm_status(name: string): Promise<number> {
	const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, {
		method: 'HEAD',
		signal: AbortSignal.timeout(10_000)
	});
	await res.body?.cancel();
	return res.status;
}

/** The `names` npm has no document for (404), in order. Any other answer but 2xx throws. */
export async function missing_on_npm(
	names: readonly string[],
	status: (name: string) => Promise<number> = npm_status
): Promise<string[]> {
	const answers = await Promise.all(
		names.map(async (name) => ({ name, code: await status(name) }))
	);
	const missing: string[] = [];
	for (const { name, code } of answers) {
		if (code === 404) missing.push(name);
		else if (code < 200 || code >= 300)
			throw new Error(`npm registry answered ${code} for ${name}`);
	}
	return missing;
}

async function main(): Promise<void> {
	const names = fixed_public_packages();
	if (names.length === 0) {
		throw new Error('no public package is in the changesets fixed group');
	}
	const missing = await missing_on_npm(names);
	if (missing.length > 0) {
		for (const name of missing) console.error(`${name}: not on npm yet`);
		console.error(
			`${missing.length} public fixed-group package(s) are missing on npm; publish them before the fixed group releases together.`
		);
		process.exitCode = 1;
		return;
	}
	console.log(`every public fixed-group package is on npm (${names.length})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 1;
	});
}
