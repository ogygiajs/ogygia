// A CHANGESET NAMES A PUBLIC PACKAGE (e2e.yml's `check` job): the changesets config versions no
// private package (`privatePackages.version: false`), so a changeset that names only private
// workspace packages (packages/config, packages/tooling) bumps nothing and blocks the release.
// Fails naming each changeset whose every named package is private.
//
//   node internal/checks/changeset-private.ts          name each file, failing when there is one
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FRONTMATTER = /^---\n([\s\S]*?)\n---/;
const BUMP = /^\s*['"]?([^'":]+)['"]?\s*:\s*(?:major|minor|patch)\s*$/;

/** The package names a changeset names in its frontmatter. */
export function changeset_packages(text: string): string[] {
	const front = FRONTMATTER.exec(text)?.[1] ?? '';
	return front.split('\n').flatMap((line) => {
		const match = BUMP.exec(line);
		return match ? [match[1]!.trim()] : [];
	});
}

/** Every private workspace package under `packages/*`, by name. */
export function private_packages(root: string = ROOT): Set<string> {
	const out = new Set<string>();
	const dir = path.join(root, 'packages');
	for (const name of readdirSync(dir).sort()) {
		const file = path.join(dir, name, 'package.json');
		if (!existsSync(file)) continue;
		const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; private?: boolean };
		if (pkg.name && pkg.private === true) out.add(pkg.name);
	}
	return out;
}

/** Each changeset in `dir` that names only private packages, as `file: <reason>`. */
export function private_changeset_problems(
	dir: string = path.join(ROOT, '.changeset'),
	privates: ReadonlySet<string> = private_packages()
): string[] {
	const problems: string[] = [];
	for (const name of readdirSync(dir).sort()) {
		if (!name.endsWith('.md') || name === 'README.md') continue;
		const packages = changeset_packages(readFileSync(path.join(dir, name), 'utf8'));
		if (packages.length === 0 || !packages.every((pkg) => privates.has(pkg))) continue;
		problems.push(
			`${name}: names only private packages (${packages.join(', ')}); changesets skip private packages, so it bumps nothing`
		);
	}
	return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const problems = private_changeset_problems();
	for (const problem of problems) console.error(`.changeset/${problem}`);
	if (problems.length > 0) {
		console.error(
			`${problems.length} changeset(s) name only private packages; name a public package or remove the changeset.`
		);
		process.exit(1);
	}
	console.log('no changeset names only private packages');
}
