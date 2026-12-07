// The skill-names check (./skill-names.ts): on made-up prose, and on the skill this repository ships.
// Run by plain node: `node --test internal/checks/skill-names.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspace } from './doc-imports.ts';
import {
	SKILL,
	check_skill_names,
	code_names,
	exported_by,
	import_keys_of,
	keys_of,
	names_of,
	shipped_prose,
	type Names
} from './skill-names.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const exports: Record<string, string[]> = { ogygia: ['preload', 'Region'] };
const exported = (name: string, spec: string) =>
	spec in exports ? exports[spec].includes(name) : null;
/** A small made-up repository's names: `hydrate` and `defer` are internal words of its code. */
const names = (code: string[] = []): Names => ({
	code: new Set(
		'page hydrate defer load with import from svelte true deferred head card idle hero pick wake control'
			.split(' ')
			.concat(code)
	),
	exports: new Set(['ogygia', 'preload', 'Region', 'region']),
	type_keys: new Set(['ttl', 'presets', 'hydrate']),
	import_keys: new Set(['wake', 'fetch', 'render', 'keep'])
});

test('a name the prose says comes from our entry must be exported by it', () => {
	const prose = dedent`
		- \`preload(x)\` from \`'ogygia'\` warms it.
		- \`prefetchRegion(x)\` from \`'ogygia'\` too.
	`;
	assert.deepEqual(check_skill_names(prose, names(['prefetchRegion']), exported), [
		".claude/skills/ogygia/SKILL.md:2: 'ogygia' does not export `prefetchRegion`"
	]);
});

test("another package's entry is not ours to judge", () => {
	const prose = "`sequence()` from `'@sveltejs/kit/hooks'`\n";
	assert.deepEqual(
		check_skill_names(prose, names(['sequence', 'sveltejs', 'hooks']), exported),
		[]
	);
});

test('a backticked name found nowhere fails once; examples, retired and short names pass', () => {
	const prose = '`wakeLater` and `wakeLater()`; `isFaq(page)`; `debarrel()` is gone; `<p>`\n';
	assert.deepEqual(check_skill_names(prose, names(), exported), [
		'.claude/skills/ogygia/SKILL.md:1: `wakeLater` is in no package code, manifest or docs code (an example name goes in EXAMPLE_NAMES, a retired one in RETIRED_NAMES)'
	]);
});

test('an import attribute must be one the compiler reads, though the word is in its code', () => {
	const prose = dedent`
		\`with { wake: 'load' }\` and \`with { render: 'deferred', keep: 'x' }\`.
		\`import A from './A.svelte' with { hydrate: 'load' }\`.
		\`import('X.svelte', { with: { defer: true } })\`.
	`;
	assert.deepEqual(check_skill_names(prose, names(), exported), [
		'.claude/skills/ogygia/SKILL.md:2: `hydrate` is not an import attribute the compiler reads (wake, fetch, render, keep)',
		'.claude/skills/ogygia/SKILL.md:3: `defer` is not an import attribute the compiler reads (wake, fetch, render, keep)'
	]);
});

test('a component must be exported; a generic, a placeholder or a lower-case tag is not one', () => {
	const prose = '`<Region of={p}>` `<ServerIsland />` `api<App>()` `<NAME>` `<svelte:head>`\n';
	assert.deepEqual(check_skill_names(prose, names(), exported), [
		'.claude/skills/ogygia/SKILL.md:1: `ServerIsland` is a component no package exports'
	]);
});

test('an option to one of our functions must be a key our types declare; a retired one fails', () => {
	const prose = dedent`
		\`ogygia({ ttl, presets: { card: { wake: 'idle' } } })\` keeps it.
		\`ogygia({ regionTtl: 60 })\` and \`hero.pick({ control: A })\`.
	`;
	assert.deepEqual(check_skill_names(prose, names(), exported), [
		".claude/skills/ogygia/SKILL.md:2: `regionTtl` is an option no package's types declare"
	]);
});

test('the top-level keys of an object are read past nested values and strings', () => {
	const span = "f({ a, b: { c: 1 }, 'd': 2, e?: [x, y], g: 'h, i: j' }) k: 1";
	assert.deepEqual(keys_of(span, span.indexOf('{') + 1), ['a', 'b', 'e', 'g']);
});

test('a name only a comment, a message or markup text says is not a code name', () => {
	const ts = code_names(
		'packages/a/src/a.ts',
		dedent`
			/** Use \`regionTtl\` for the lifetime. */
			export interface Options { ttl?: number }
			throw new Error('ServerIsland is gone, use render');
			const kind = 'hydrate';
		`
	);
	assert.ok(ts.words.includes('hydrate') && ts.words.includes('ttl'));
	assert.ok(!ts.words.includes('regionTtl') && !ts.words.includes('ServerIsland'));
	assert.deepEqual(ts.type_keys, ['ttl']);
	const svelte = code_names(
		'packages/a/src/A.svelte',
		dedent`
			<script lang="ts">
				// see ServerIsland
				let open = $state(false);
			</script>
			<!-- regionTtl -->
			<p>Welcome to SvelteKit</p>
		`
	);
	assert.ok(svelte.words.includes('open'));
	for (const gone of ['ServerIsland', 'regionTtl', 'SvelteKit'])
		assert.ok(!svelte.words.includes(gone), gone);
});

test('the import attributes are read from the compiler, and fail closed when they move', () => {
	const keys = import_keys_of(
		dedent`
			function component_attribute_keys(import_keys) {
				return [import_keys.wake, import_keys.render, 'keep'];
			}
		`
	);
	assert.deepEqual(keys, ['wake', 'render', 'keep']);
	assert.throws(() => import_keys_of('export const x = 1;'), /cannot be read/);
});

test('code blocks and the monorepo part are not read', () => {
	const skill = dedent`
		\`page\`
		\`\`\`ts
		const \`madeUp\` = 1;
		\`\`\`
		## In this monorepo
		\`alsoMadeUp\`
	`;
	const prose = shipped_prose(skill);
	assert.equal(prose.split('\n').length, 5);
	assert.deepEqual(check_skill_names(prose, names(), exported), []);
});

test('the skill this repository ships names only what ships', () => {
	const pkgs = workspace(ROOT);
	const real = names_of(ROOT, pkgs);
	assert.ok(real.import_keys.has('wake') && real.exports.has('Region'));
	assert.deepEqual(
		check_skill_names(
			shipped_prose(readFileSync(path.join(ROOT, SKILL), 'utf8')),
			real,
			exported_by(pkgs)
		),
		[]
	);
});
