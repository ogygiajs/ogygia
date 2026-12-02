import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { SKILL_COPY, SKILL_SOURCE, shipped_skill } from '../scripts/skill.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	files: string[];
};

describe('the skill the ogygia package ships', () => {
	it("is the repo's skill, made by the build, word for word", () => {
		assert.equal(
			fs.readFileSync(SKILL_COPY, 'utf8'),
			shipped_skill(fs.readFileSync(SKILL_SOURCE, 'utf8'))
		);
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
});
