// The skill-names check (./skill-names.ts): on made-up prose, and on the skill this repository ships.
// Run by plain node: `node --test internal/checks/skill-names.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspace } from './doc-imports.ts';
import { SKILL, check_skill_names, corpus_of, exported_by, shipped_prose } from './skill-names.ts';
import { dedent } from '../../packages/core/src/contract/dedent.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const exports: Record<string, string[]> = { ogygia: ['preload', 'Region'] };
const exported = (name: string, spec: string) =>
	spec in exports ? exports[spec].includes(name) : null;

test('a name the prose says comes from our entry must be exported by it', () => {
	const prose = dedent`
		- \`preload(x)\` from \`'ogygia'\` warms it.
		- \`prefetchRegion(x)\` from \`'ogygia'\` too.
	`;
	assert.deepEqual(
		check_skill_names(prose, new Set(['preload', 'prefetchRegion', 'ogygia']), exported),
		[".claude/skills/ogygia/SKILL.md:2: 'ogygia' does not export `prefetchRegion`"]
	);
});

test("another package's entry is not ours to judge", () => {
	const prose = "`sequence()` from `'@sveltejs/kit/hooks'`\n";
	assert.deepEqual(
		check_skill_names(prose, new Set(['sequence', 'sveltejs', 'hooks']), exported),
		[]
	);
});

test('a backticked name found nowhere fails once; examples, retired and short names pass', () => {
	const prose = '`wakeLater` and `wakeLater()`; `isFaq(page)`; `debarrel()` is gone; `<Foo>`\n';
	assert.deepEqual(check_skill_names(prose, new Set(['page']), exported), [
		'.claude/skills/ogygia/SKILL.md:1: `wakeLater` is in no package, manifest or docs page (an example name goes in EXAMPLE_NAMES, a retired one in RETIRED_NAMES)'
	]);
});

test('code blocks and the monorepo part are not read', () => {
	const skill = dedent`
		\`real\`
		\`\`\`ts
		const \`madeUp\` = 1;
		\`\`\`
		## In this monorepo
		\`alsoMadeUp\`
	`;
	const prose = shipped_prose(skill);
	assert.equal(prose.split('\n').length, 5);
	assert.deepEqual(check_skill_names(prose, new Set(['real']), exported), []);
});

test('the skill this repository ships names only what ships', () => {
	assert.deepEqual(
		check_skill_names(
			shipped_prose(readFileSync(path.join(ROOT, SKILL), 'utf8')),
			corpus_of(ROOT),
			exported_by(workspace(ROOT))
		),
		[]
	);
});
