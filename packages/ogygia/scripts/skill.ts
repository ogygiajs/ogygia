/**
 * The ogygia skill an app's agent reads, shipped in the package at `skill/SKILL.md`: the repo's own
 * `.claude/skills/ogygia/SKILL.md` up to its `## In this monorepo` part, which is about this repo's
 * layout and tests. Run by the package's build: `node scripts/skill.ts [out]` (default
 * `skill/SKILL.md`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The one source of the skill. */
export const SKILL_SOURCE: string = fileURLToPath(
	new URL('../../../.claude/skills/ogygia/SKILL.md', import.meta.url)
);
/** Where the build writes the copy the package ships. */
export const SKILL_COPY: string = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url));

const REPO_ONLY = '\n## In this monorepo\n';

/** The skill as an app gets it: `source` without its monorepo part. */
export function shipped_skill(source: string): string {
	const at = source.indexOf(REPO_ONLY);
	if (at === -1) throw new Error(`the skill has no "${REPO_ONLY.trim()}" part to leave out`);
	return source.slice(0, at + 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const out = process.argv[2] ? path.resolve(process.argv[2]) : SKILL_COPY;
	fs.mkdirSync(path.dirname(out), { recursive: true });
	fs.writeFileSync(out, shipped_skill(fs.readFileSync(SKILL_SOURCE, 'utf8')));
}
