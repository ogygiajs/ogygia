/**
 * THE REWRITE SCAN RIG (internal/notes/FORMAL.md, "Rigs"): the real `scan` driven along every step
 * of the design RewriteScan (internal/formal/designs/RewriteScan.tla), as the rewrite's pass drives
 * it on a streamed page: one scan state for the response, one `scan` call per chunk, with the match
 * of `rewrite({ match: 'x-' })`.
 *
 * Each step of the design writes one piece of markup (`<table>`, `<tr><td>`, `</td></tr>`, text
 * `A` straight in a table, `</table>`, `<x-a>`, `</x-a>`, `<!-- `, ` -->`, or `<x-a></x-a>` inside
 * a comment), or sends what was written since the last chunk to `scan`. After each chunk the rig
 * compares, over the response so far, how many elements the code found, refused and said split
 * with how many of the design's hosts it says were, and whether the chunk was said safe for a
 * script with the design's `said`. Each element found must be one whole `<x-a>…</x-a>` the page
 * wrote, with no failure. It compares too whether the code left the chunk unread (`pending`) with
 * the design's `reads`, and whether it holds a matched element open with `hon`.
 *
 * What the scan keeps between chunks shows in what it says only once a later element closes, so
 * beside it the rig reads every chunk in a second scan state at once (`force`, as the pass does
 * once it holds a chunk back), and compares after each chunk which table its open elements hold a
 * doubt on (the how-manyth table open, counted from the outermost) with the design's `doubt`, and
 * whether it carries a comment into the next chunk with
 * `scom`. A walk ends only once every chunk is sent and no matched element is open, so what a
 * doubt did to an element is said before the walk ends.
 */
import { matcher, scan, scan_state, type ScanState } from '../src/scan.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'RewriteScan';

type Host = { hid: boolean; doubted: boolean; cut: boolean; closed: boolean; out: string };
type State = {
	open: string[];
	hosts: Host[];
	doubt: number;
	scom: boolean;
	hon: boolean;
	reads: boolean;
	written: number;
	unsent: boolean;
	said: { safe: boolean; outside: boolean };
	last: string;
};
export type Plan = { states: State[]; walks: number[][] };

/** The markup each kind of piece writes. */
const PIECE: Readonly<Record<string, string>> = {
	table: '<table>',
	cell: '<tr><td>',
	cell_end: '</td></tr>',
	text: 'A',
	table_end: '</table>',
	host: '<x-a>',
	host_end: '</x-a>',
	comment: '<!-- ',
	hidden: '<x-a></x-a>',
	comment_end: ' -->'
};

const X = matcher('x-');

/** One walk's response: its scan state, what was written since the last chunk, and what the code
 *  said over the chunks so far. */
class Response {
	readonly state: ScanState = scan_state(true);
	/** every chunk read at once */
	readonly seen: ScanState = scan_state(true);
	unsent = '';
	found = 0;
	refused = 0;
	split = 0;
	safe = false;
}

const count = (s: State, out: string) => s.hosts.filter((h) => h.out === out).length;

/** The how-manyth open table the code's doubt is on (0: none). */
function doubt_of(state: ScanState): number {
	const e = state.elements;
	if (e.doubt < 0) return e.doubt === -1 ? 0 : -1;
	let n = 0;
	for (let i = 0; i <= e.doubt; i++) if (e.name_at(i) === 'table') n++;
	return n;
}

/** The how-manyth open table the design's doubt is on (0: none). */
const doubt_want = (t: State) => t.open.slice(0, t.doubt).filter((name) => name === 'table').length;

/** Takes the step from `s` to `t` on the code; what differs from the design after it, or null. */
function take(res: Response, s: State, t: State): string | null {
	if (t.last !== 'send') {
		const piece = PIECE[t.last];
		if (piece === undefined) throw new Error(`formal rig: no piece for ${t.last}`);
		res.unsent += piece;
		return null;
	}
	const chunk = res.unsent;
	res.unsent = '';
	const r = scan(chunk, X, res.state, false);
	scan(chunk, X, res.seen, false, true);
	for (const s of r.spans) {
		const html = chunk.slice(s.start, s.end);
		if (s.failed !== null || !/^<x-a>[^]*<\/x-a>$/.test(html))
			return `the code found ${JSON.stringify(html)} (failed: ${s.failed}), not a whole <x-a>`;
	}
	res.found += r.spans.length;
	res.refused += r.refused.length;
	res.split += r.split === null ? 0 : 1;
	res.safe = r.safe;
	const got = [
		`found ${res.found}, refused ${res.refused}, split ${res.split}, safe ${res.safe}`,
		`read ${res.state.pending.length === 0}, open ${res.state.open !== null}`,
		`doubt ${doubt_of(res.seen)}, carried ${res.seen.carry !== ''}`
	].join('; ');
	const want = [
		`found ${count(t, 'found')}, refused ${count(t, 'refused')}, split ${count(t, 'split')}, safe ${t.said.safe}`,
		`read ${s.reads}, open ${t.hon}`,
		`doubt ${doubt_want(t)}, carried ${t.scom}`
	].join('; ');
	return got === want ? null : `the code: ${got}. The design: ${want}`;
}

const describe_step = (t: State) => (t.last === 'send' ? 'send a chunk' : PIECE[t.last]);

/** Walks `path` of `plan` on a fresh response; what differed, or null. */
function walk(plan: Plan, path: number[]): string | null {
	const res = new Response();
	for (let i = 1; i < path.length; i++) {
		const t = plan.states[path[i]!]!;
		const d = take(res, plan.states[path[i - 1]!]!, t);
		if (d !== null) return `step ${i} (${describe_step(t)}): ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): string[] {
	const started = performance.now();
	const out: string[] = [];
	for (const path of plan.walks) {
		const d = walk(plan, path);
		if (d === null) continue;
		const steps = path.slice(1).map((s, i) => `  ${i + 1}. ${describe_step(plan.states[s]!)}`);
		out.push(`${d}\n${steps.join('\n')}`);
		if (stop_at_first) break;
	}
	const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
	const s = ((performance.now() - started) / 1000).toFixed(1);
	process.stdout.write(`formal rig ${NAME}: ${plan.walks.length} walks, ${steps} steps, ${s} s\n`);
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { today, planted, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};
