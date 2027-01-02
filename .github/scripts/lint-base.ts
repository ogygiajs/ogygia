/**
 * The revision the lint job judges a change against (new comments, new waivers, new macro work):
 * a pull request against its merge commit's first parent (the base branch's tip); a push against
 * the tip before it (`github.event.before`), so a push of several commits is judged whole; a manual
 * or scheduled run against `HEAD`, because it adds no lines; a first push or an unknown event
 * against its last commit's parent. Run by the lint job, it deepens the shallow checkout until
 * that tip is in it and writes `LINT_BASE` to $GITHUB_ENV.
 *
 * @packageDocumentation
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The base for `event`, given the push's `before` (empty or all zeros when it has none). */
export function lint_base(event: string, before: string): string {
	if (event === 'schedule' || event === 'workflow_dispatch') return 'HEAD';
	return event === 'push' && /^[0-9a-f]{40}$/.test(before) && /[1-9a-f]/.test(before)
		? before
		: 'HEAD^1';
}

/** Whether `rev` is a commit the checkout holds. */
function has(rev: string): boolean {
	try {
		execFileSync('git', ['cat-file', '-e', `${rev}^{commit}`], { stdio: 'ignore' });
		return true;
	} catch {
		// oxlint-disable-next-line ogygia/no-silent-failures -- a missing commit is the answer: the caller deepens
		return false;
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const base = lint_base(process.env.EVENT ?? '', process.env.BEFORE ?? '');
	const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
	for (const depth of [10, 100, 1000]) {
		if (has(base)) break;
		execFileSync('git', ['fetch', '--quiet', '--no-tags', `--depth=${depth}`, 'origin', head], {
			stdio: 'inherit'
		});
	}
	if (!has(base)) throw new Error(`the lint base ${base} is not in the push's last 1000 commits`);
	console.log(`judged against ${base}`);
	if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `LINT_BASE=${base}\n`);
}
