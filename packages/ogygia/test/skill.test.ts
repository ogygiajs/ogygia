import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { SKILL_SOURCE, shipped_skill } from '../scripts/skill.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	files: string[];
	scripts: Record<string, string>;
};
const turbo = JSON.parse(fs.readFileSync(new URL('../turbo.json', import.meta.url), 'utf8')) as {
	tasks: { build: { inputs: string[]; outputs: string[] } };
};
const SKILL_INPUT = '$TURBO_ROOT$/.claude/skills/ogygia/SKILL.md';

describe('the skill the ogygia package ships', () => {
	it('stays the source word for word because every build writes it, a skill edit reruns the build, and every publish builds first', () => {
		assert.match(pkg.scripts.build ?? '', /&& node scripts\/skill\.ts$/);
		assert.match(pkg.scripts.prepublishOnly ?? '', /^pnpm run build\b/);
		assert.ok(turbo.tasks.build.inputs.includes(SKILL_INPUT), 'the skill is a build input');
		assert.ok(turbo.tasks.build.outputs.includes('skill/**'), 'the copy is a build output');
	});

	it("leaves out the part about this monorepo, which an app's agent cannot use", () => {
		const source = fs.readFileSync(SKILL_SOURCE, 'utf8');
		assert.match(source, /\n## In this monorepo\n/);
		assert.doesNotMatch(shipped_skill(source), /In this monorepo/);
		assert.ok(shipped_skill(source).endsWith('\n'));
	});

	it('is in the files npm packs', () => {
		assert.ok(pkg.files.includes('skill'));
	});

	it('refuses a skill with no monorepo part, so nothing repo-only ships unseen', () => {
		assert.throws(() => shipped_skill('# a skill\n'), /In this monorepo/);
	});

	it('names no path that only this repo has, which an app cannot open', () => {
		const shipped = shipped_skill(fs.readFileSync(SKILL_SOURCE, 'utf8'));
		for (const repoOnly of ['internal/', 'AGENTS.md', 'CONTRIBUTING.md']) {
			assert.ok(!shipped.includes(repoOnly), `the shipped skill names ${repoOnly}`);
		}
	});
});
