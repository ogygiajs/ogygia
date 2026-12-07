import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	files: string[];
};
const SKILL = new URL('../skill/SKILL.md', import.meta.url);

describe('the skill the ogygia package ships', () => {
	it('is in the files npm packs, as the file itself with no build step between', () => {
		assert.ok(pkg.files.includes('skill'));
		assert.ok(fs.existsSync(SKILL));
	});

	it('names itself so an agent can load it: frontmatter with its name and when to use it', () => {
		const front = /^---\n([\s\S]*?)\n---\n/.exec(fs.readFileSync(SKILL, 'utf8'))?.[1] ?? '';
		assert.match(front, /^name: ogygia$/m);
		assert.match(front, /^description: Use when \S/m);
	});
});
