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
 *
 * The owner's state is one vary owner of the walk's own (`s<walk>:`, so what core says once per
 * owner and route is said on each walk) in a registry the request model installs. A change of its
 * state is the owner's step: after it persisted, it tells core (`app.lateState`). An answer, from
 * the route table or the page store's hit, leaves through core's answer path (`answer`, as
 * `owned()` calls it) and then the carry. After an answer the rig compares how many times core
 * asked the owner to persist and the state lines the answer carries; after a change, whether core
 * said `state_after_answer`. Core asks the owner for its headers exactly when it asks it to
 * persist, and only the answer it asked carries them.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { CookieCarry } from '../src/server/cookie-carry.ts';
import { OwnerRegistry } from '../src/plugin/owners.ts';
import type { VaryOwner } from '../src/plugin/vary.ts';
import {
	answer,
	browser_owner,
	DEFAULT_VID,
	install_model,
	late_state
} from '../src/server/request-model.ts';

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
	owned: number;
	calls: number;
	plines: number[];
	late: number;
	said: boolean;
};
export type Plan = { states: State[]; walks: number[][] };

const ORIGIN = 'http://example.com';
const PAGE = `${ORIGIN}/p.html`;
const PATH_OF: Record<string, string> = {
	root: '/',
	page: '/p.html',
	here: ''
};

/** The state cookie the walk's owner persists. */
const STATE_COOKIE = 'og-s';

/** The header the walk's owner sends on each answer core asks it for. */
const OWNER_HEADER = 'x-og-s';

/** The walk's owner: its state, how many times core asked it to persist and for its headers, and
 *  whether it did. */
class Owned {
	state = 0;
	calls = 0;
	headers = 0;
	said = 0;
	readonly owner: VaryOwner;
	readonly #event: () => RequestEvent;

	constructor(walk: number, event: () => RequestEvent) {
		this.#event = event;
		this.owner = {
			prefix: `s${walk}:`,
			cookies: [STATE_COOKIE],
			persist: () => {
				this.calls++;
				if (this.state === 0) return [];
				return [
					{
						name: STATE_COOKIE,
						value: String(this.state),
						maxAge: 60,
						httpOnly: true,
						sameSite: 'lax',
						why: 'rig'
					}
				];
			},
			headers: () => {
				this.headers++;
				return { [OWNER_HEADER]: String(this.headers) };
			}
		};
		install_model({
			registry: new OwnerRegistry({ owners: [this.owner], browser: browser_owner(), opted: true }),
			visitor: undefined,
			vid: DEFAULT_VID,
			secure: false
		});
	}

	/** The state changes; after core asked it to persist, it tells core. */
	change(): void {
		this.state++;
		if (this.calls === 0) return;
		const warn = console.warn;
		console.warn = (...args: unknown[]) => {
			if (String(args[0]).includes('state_after_answer')) this.said++;
			else warn(...args);
		};
		try {
			late_state(this.#event().request, this.owner, 'rig state');
		} finally {
			console.warn = warn;
		}
	}
}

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

/** The lines an answer's `set-cookie` headers carry: each one's name, domain, path and value
 *  (the owner's state lines apart). */
function lines_of(res: Response): Line[] {
	return res.headers
		.getSetCookie()
		.filter((h) => !h.startsWith(`${STATE_COOKIE}=`))
		.map((h) => {
			const [pair, ...attrs] = h.split(';');
			const [n, value] = pair!.split('=') as [string, string];
			const attr = (re: RegExp) => attrs.map((a) => re.exec(a)?.[1]).find((x) => x !== undefined);
			const p = attr(/^\s*Path=(.*)$/i);
			const d = attr(/^\s*Domain=(.*)$/i);
			return { n, d: d ?? 'host', p: p ?? '?', v: Number(value.slice(1)) };
		});
}

/** The owner's state lines an answer carries: the state each holds. */
const state_lines = (res: Response): number[] =>
	res.headers
		.getSetCookie()
		.filter((h) => h.startsWith(`${STATE_COOKIE}=`))
		.map((h) => Number(h.slice(STATE_COOKIE.length + 1).split(';')[0]));

const sorted = (ls: readonly Line[]) =>
	JSON.stringify([...ls].map((l) => `${l.n} ${l.d} ${l.p} ${l.v}`).sort());

/** The step from `s` to `t`, by what it changed. */
type Step =
	| { kind: 'write'; n: string; f: string; d: string; s: string }
	| { kind: 'answer'; h: 'router' | 'hit' }
	| { kind: 'change' };

function step_of(s: State, t: State): Step {
	if (t.made.length > s.made.length && t.last.kind === 'write')
		return {
			kind: 'write',
			n: t.last.n,
			f: t.last.f,
			d: t.last.d,
			s: t.last.s
		};
	if (t.answers > s.answers)
		return {
			kind: 'answer',
			// (the design's answer paths differ only in what core asks: a hit that skipped persist
			// asked nothing)
			h: s.answers === 0 && t.calls === 0 ? 'hit' : 'router'
		};
	if (t.owned > s.owned) return { kind: 'change' };
	throw new Error(`formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`);
}

const describe_step = (step: Step) =>
	step.kind === 'answer'
		? `an answer leaves (${step.h})`
		: step.kind === 'change'
			? "the owner's state changes"
			: `${step.s} writes ${step.n} at ${step.f} for ${step.d}`;

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(
	event: RequestEvent,
	owned: Owned,
	step: Step,
	t: State
): Promise<string | null> {
	if (step.kind === 'change') {
		owned.change();
		return owned.said > 0 === t.said
			? null
			: `the code ${owned.said > 0 ? 'said' : 'did not say'} state_after_answer, the design ${t.said ? 'did' : 'did not'}`;
	}
	if (step.kind === 'write') {
		const was = await write(event, step, t.made.length);
		const want = (t.last as { refused: boolean }).refused;
		return was === want
			? null
			: `the code ${was ? 'refused' : 'took'} the write, the design ${want ? 'refused' : 'took'} it`;
	}
	const res = CookieCarry.send(event, answer(event, new Response('page')));
	const got = lines_of(res);
	const want = t.answers === 1 ? t.lines : t.later;
	if (sorted(got) !== sorted(want))
		return `the answer carried ${sorted(got)}, the design ${sorted(want)}`;
	if (owned.calls !== t.calls)
		return `core asked the owner to persist ${owned.calls} time(s), the design ${t.calls}`;
	if (owned.headers !== owned.calls)
		return `core asked the owner for headers ${owned.headers} time(s), to persist ${owned.calls}`;
	const sent = res.headers.get(OWNER_HEADER);
	const asked = t.answers === 1 && t.calls > 0;
	if (sent !== (asked ? String(owned.headers) : null))
		return `the answer carried the owner's header ${sent}, ${asked ? 'asked for it' : 'not asked'}`;
	const states = state_lines(res);
	if (t.answers === 1 && JSON.stringify(states) !== JSON.stringify(t.plines))
		return `the answer carried state lines ${JSON.stringify(states)}, the design ${JSON.stringify(t.plines)}`;
	if (t.answers > 1 && states.length > 0)
		return `a later answer carried state lines ${JSON.stringify(states)}`;
	return null;
}

let walk_no = 0;

/** Walks `path` of `plan` on a fresh request; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const event = request();
	const owned = new Owned(walk_no++, () => event);
	for (let i = 1; i < path.length; i++) {
		const t = plan.states[path[i]!]!;
		const step = step_of(plan.states[path[i - 1]!]!, t);
		const d = await take(event, owned, step, t);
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
