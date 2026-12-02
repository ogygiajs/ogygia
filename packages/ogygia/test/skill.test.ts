import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { SKILL_SOURCE, shipped_skill } from '../scripts/skill.ts';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	files: string[];
	scripts: Record<string, string>;
};
const SCRIPT = fileURLToPath(new URL('../scripts/skill.ts', import.meta.url));

describe('the skill the ogygia package ships', () => {
	it("is written by the build, the repo's skill word for word", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-skill-copy-'));
		try {
			const out = path.join(dir, 'skill', 'SKILL.md');
			const res = spawnSync('node', [SCRIPT, out], { encoding: 'utf8' });
			assert.equal(res.status, 0, res.stderr);
			assert.equal(
				fs.readFileSync(out, 'utf8'),
				shipped_skill(fs.readFileSync(SKILL_SOURCE, 'utf8'))
			);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it('is made fresh by every build, and every publish builds first', () => {
		assert.match(pkg.scripts.build ?? '', /&& node scripts\/skill\.ts$/);
		assert.match(pkg.scripts.prepublishOnly ?? '', /^pnpm run build\b/);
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
