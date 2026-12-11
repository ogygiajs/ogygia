/**
 * THE COOKIE CARRY RIG (internal/notes/FORMAL.md, "Rigs"): the real `CookieCarry` driven along
 * every step of the design CookieCarry (internal/formal/designs/CookieCarry.tla), on a request whose
 * cookies are Kit's own (`get_cookies`, from Kit's server runtime), as `ogygia.handle()` and a route
 * table served from the hook drive it: the carry starts as the request comes in, the app writes
 * cookies, and the table's answer leaves through `CookieCarry.send`.
 *
 * Each step of the design is one call: a write is `cookies.set` (its path `/`, `/p.html`, or `''`,
 * and its domain none or `example.com`) or an `event.fetch` to a sub-request whose answer sets the
 * cookie (with `Path=/`, `Path=/p.html`, or none at `/p.html/sub`, and a `Domain` or none),
 * marked with `CookieCarry.served` when the app gave it and left unmarked when anyone else did; an
 * answer is `CookieCarry.send`. Each write's value is its place among the walk's writes, so a line
 * names the write it came from. After a write the rig compares whether the code refused it with
 * `cookie_after_answer` with the design's `last`; after an answer, the lines its `set-cookie`
 * headers carry (name, domain, path, value) with the design's.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { CookieCarry } from '../src/server/cookie-carry.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

const KIT_COOKIES = new URL(
	'../node_modules/@sveltejs/kit/src/runtime/server/cookie.js',
	import.meta.url
).href;
const { get_cookies } = (await import(KIT_COOKIES)) as {
	get_cookies: (
		request: Request,
		url: URL
	) => {
		cookies: RequestEvent['cookies'];
		set_trailing_slash: (mode: string) => void;
	};
};

export const NAME = 'CookieCarry';

type Line = { n: string; d: string; p: string; v: number };
type Last =
	| { kind: 'none' | 'answer' }
	| {
			kind: 'write';
			n: string;
			f: string;
			d: string;
			s: string;
			refused: boolean;
	  };
type State = {
	made: unknown[];
	answers: number;
	lines: Line[];
	later: Line[];
	last: Last;
};
export type Plan = { states: State[]; walks: number[][] };

const ORIGIN = 'http://example.com';
const PAGE = `${ORIGIN}/p.html`;
const PATH_OF: Record<string, string> = {
	root: '/',
	page: '/p.html',
	here: ''
};

/** One walk's request: Kit's cookies on it, and the carry started as the handle starts it. */
function request(): RequestEvent {
	const url = new URL(PAGE);
	const req = new Request(url);
	const kit = get_cookies(req, url);
	kit.set_trailing_slash('never');
	const event = {
		request: req,
		url,
		cookies: kit.cookies,
		isSubRequest: false,
		fetch: (input: string) => sub_answers.get(input)!()
	} as unknown as RequestEvent;
	CookieCarry.start(event);
	return event;
}

/** The answer a sub-request gets, by its URL: set by the step that fetches it. */
const sub_answers = new Map<string, () => Promise<Response>>();

/** Whether `run` was refused with `cookie_after_answer`; any other throw is the rig's to see. */
async function refused(run: () => unknown): Promise<boolean> {
	try {
		await run();
		return false;
	} catch (e) {
		if ((e as { code?: unknown }).code === 'cookie_after_answer') return true;
		throw e;
	}
}

/** The app writes cookie `n` in form `f` for domain `d` (`host`: none) from source `s`, with value
 *  `v<k>`. */
function write(
	event: RequestEvent,
	step: { n: string; f: string; d: string; s: string },
	k: number
): Promise<boolean> {
	const { n, f, d, s } = step;
	const value = `v${k}`;
	const domain = d === 'host' ? undefined : d;
	if (s === 'set') return refused(() => event.cookies.set(n, value, { path: PATH_OF[f]!, domain }));
	const at = f === 'here' ? `${PAGE}/sub` : `${ORIGIN}/sub`;
	const line =
		(f === 'here' ? `${n}=${value}` : `${n}=${value}; Path=${PATH_OF[f]}`) +
		(domain === undefined ? '' : `; Domain=${domain}`);
	sub_answers.set(at, async () => {
		const res = new Response('sub', { headers: { 'set-cookie': line } });
		if (s === 'served')
			CookieCarry.served({ isSubRequest: true, request: new Request(at) } as RequestEvent, res);
		return res;
	});
	return refused(() => event.fetch(at));
}

/** The lines an answer's `set-cookie` headers carry: each one's name, domain, path and value. */
function lines_of(res: Response): Line[] {
	return res.headers.getSetCookie().map((h) => {
		const [pair, ...attrs] = h.split(';');
		const [n, value] = pair!.split('=') as [string, string];
		const attr = (re: RegExp) => attrs.map((a) => re.exec(a)?.[1]).find((x) => x !== undefined);
		const p = attr(/^\s*Path=(.*)$/i);
		const d = attr(/^\s*Domain=(.*)$/i);
		return { n, d: d ?? 'host', p: p ?? '?', v: Number(value.slice(1)) };
	});
}

const sorted = (ls: readonly Line[]) =>
	JSON.stringify([...ls].map((l) => `${l.n} ${l.d} ${l.p} ${l.v}`).sort());

/** The step from `s` to `t`, by what it changed. */
type Step = { kind: 'write'; n: string; f: string; d: string; s: string } | { kind: 'answer' };

function step_of(s: State, t: State): Step {
	if (t.made.length > s.made.length && t.last.kind === 'write')
		return {
			kind: 'write',
			n: t.last.n,
			f: t.last.f,
			d: t.last.d,
			s: t.last.s
		};
	if (t.answers > s.answers) return { kind: 'answer' };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step) =>
	step.kind === 'answer'
		? 'an answer leaves'
		: `${step.s} writes ${step.n} at ${step.f} for ${step.d}`;

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(event: RequestEvent, step: Step, t: State): Promise<string | null> {
	if (step.kind === 'write') {
		const was = await write(event, step, t.made.length);
		const want = (t.last as { refused: boolean }).refused;
		return was === want
			? null
			: `the code ${was ? 'refused' : 'took'} the write, the design ${want ? 'refused' : 'took'} it`;
	}
	const got = lines_of(CookieCarry.send(event, new Response('page')));
	const want = t.answers === 1 ? t.lines : t.later;
	return sorted(got) === sorted(want)
		? null
		: `the answer carried ${sorted(got)}, the design ${sorted(want)}`;
}

/** Walks `path` of `plan` on a fresh request; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const event = request();
	for (let i = 1; i < path.length; i++) {
		const t = plan.states[path[i]!]!;
		const step = step_of(plan.states[path[i - 1]!]!, t);
		const d = await take(event, step, t);
		if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const started = performance.now();
	const out: string[] = [];
	for (const path of plan.walks) {
		const d = await walk(plan, path);
		if (d === null) continue;
		const steps = path
			.slice(1)
			.map(
				(s, i) => `  ${i + 1}. ${describe_step(step_of(plan.states[path[i]!]!, plan.states[s]!))}`
			);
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
