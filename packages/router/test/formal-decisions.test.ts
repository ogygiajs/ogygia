/**
 * The server router's choices on a failed page request (internal/notes/FORMAL.md, "Decisions"),
 * each a `decisions()` table whose rows run the real `routes()`:
 *
 * - a page request's stages (#2362, #2419): the table-wide load, each layout's load, the page's
 *   load, and on a POST the action before them; one stage throws `error()` or `redirect()`, or none
 *   does, under every way the root and the two layouts can have an error page. What the request
 *   answers, which error page renders inside which layouts, the data it gets and how often each
 *   load ran are read off the answer and the loads themselves;
 * - the card a late part of a streamed page shows when it throws (#2362), by what it threw.
 *
 * The rules are the router's docs, each written from the inputs alone, never by asking the router.
 * Each has a planted bug, the answer the code would give if it got that rule wrong, that it must
 * catch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { error as kit_error } from '@sveltejs/kit';
import { decisions } from '@ogygia/machine';
import { check, count } from '@ogygia/machine/testing';
import { error, layout, page, redirect, routes } from '../src/index.ts';
import Shell from './fixtures/Shell.svelte';
import Inner from './fixtures/Inner.svelte';
import Page from './fixtures/formal/Page.svelte';
import RootError from './fixtures/formal/RootError.svelte';
import OuterError from './fixtures/formal/OuterError.svelte';
import InnerError from './fixtures/formal/InnerError.svelte';

afterEach(() => vi.restoreAllMocks());

const LOADS = ['guard', 'outer', 'inner', 'page'] as const;
type Load = (typeof LOADS)[number];
const STAGES = ['none', ...LOADS, 'action'] as const;
type Stage = (typeof STAGES)[number];
/** Each stage's own status and data, so an answer names the stage it came from. */
const STATUS: Record<Exclude<Stage, 'none'>, number> = {
	guard: 401,
	outer: 403,
	inner: 409,
	page: 410,
	action: 422
};
const DATA: Record<Load, string> = {
	guard: 'G',
	outer: 'O',
	inner: 'I',
	page: 'P'
};

type Row = {
	method: 'GET' | 'POST';
	fails: Stage;
	how: 'error' | 'redirect';
	root_page: boolean;
	outer_page: boolean;
	inner_page: boolean;
};

/** What the request answered: a redirect, a page, an error page or JSON; the error page's owner,
 *  the layouts it rendered inside (outermost first), its status, message and data; and how often
 *  each load and the action ran. */
type Answer = {
	kind: 'redirect' | 'page' | 'error page' | 'json';
	status: number;
	location: string | null;
	owner: string | null;
	chrome: string[];
	message: string | null;
	data: Record<string, unknown> | null;
	ran: Record<Load | 'action', number>;
};

/** Runs `row` on a real route table: a page inside two layouts, each part throwing when the row
 *  says so. */
async function run(row: Row): Promise<Answer> {
	const ran = { guard: 0, outer: 0, inner: 0, page: 0, action: 0 };
	const part = (stage: Exclude<Stage, 'none'>) => () => {
		ran[stage]++;
		if (row.fails === stage) {
			if (row.how === 'redirect') redirect(303, `/to-${stage}`);
			error(STATUS[stage], `from ${stage}`);
		}
		return stage === 'action' ? { done: true } : { [stage]: DATA[stage] };
	};
	const outer = layout('outer', Shell as never, {
		load: part('outer'),
		...(row.outer_page ? { error: OuterError as never } : {})
	});
	const inner = layout('inner', Inner as never, {
		load: part('inner'),
		...(row.inner_page ? { error: InnerError as never } : {})
	});
	const app = routes(
		outer(
			inner({
				'/p': page(Page as never, {
					load: part('page'),
					actions: { default: part('action') }
				})
			})
		),
		{
			load: part('guard'),
			...(row.root_page ? { error: RootError as never } : {})
		}
	);
	const res = (await app.fetch(
		new Request('http://example.com/p', {
			method: row.method,
			headers: { accept: 'text/html' }
		})
	))!;
	const text = await res.text();
	const location = res.headers.get('location');
	const base = { status: res.status, location, ran };
	if (location !== null)
		return {
			...base,
			kind: 'redirect',
			owner: null,
			chrome: [],
			message: null,
			data: null
		};
	if ((res.headers.get('content-type') ?? '').includes('json'))
		return {
			...base,
			kind: 'json',
			owner: null,
			chrome: [],
			message: (JSON.parse(text) as { error: string }).error,
			data: null
		};
	const at = text.indexOf('<p data-');
	const chrome = [
		...(text.lastIndexOf('data-shell', at) > -1 ? ['outer'] : []),
		...(text.lastIndexOf('data-inner', at) > -1 ? ['inner'] : [])
	];
	const shown = /<p data-page="">([^<]*)<\/p>/.exec(text);
	if (shown) {
		const data = JSON.parse(decode(shown[1]!)) as Record<string, unknown>;
		return { ...base, kind: 'page', owner: null, chrome, message: null, data };
	}
	const err = /<p data-error="(\w+)">(\d+)\|([^|]*)\|([^<]*)<\/p>/.exec(text);
	if (!err) throw new Error(`formal: no answer read in ${res.status} ${text}`);
	return {
		...base,
		kind: 'error page',
		owner: err[1]!,
		chrome,
		message: err[3]!,
		data: JSON.parse(decode(err[4]!)) as Record<string, unknown>
	};
}

const decode = (html: string) =>
	html.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&');

const ROW_INPUTS = {
	method: ['GET', 'POST'],
	fails: STAGES,
	how: ['error', 'redirect'],
	root_page: [true, false],
	outer_page: [true, false],
	inner_page: [true, false]
} as const;

/** A row no request makes: an action that throws on a GET, or a way to throw with nothing thrown. */
const refuse = (r: Row): string | null =>
	r.fails === 'action' && r.method === 'GET'
		? 'a GET runs no action'
		: r.fails === 'none' && r.how === 'redirect'
			? 'nothing throws'
			: null;

/** Every row the table lists, as the real router answers it; `bug` changes each answer the way the
 *  code would if it got one rule wrong. */
async function stages_table(bug: (r: Row, a: Answer) => Answer = (_r, a) => a) {
	const answers = new Map<string, Answer>();
	const rows: Row[] = [];
	const go = (at: number, row: Partial<Row>) => {
		const keys = Object.keys(ROW_INPUTS) as (keyof Row)[];
		if (at === keys.length) {
			rows.push(row as Row);
			return;
		}
		for (const v of ROW_INPUTS[keys[at]!]) go(at + 1, { ...row, [keys[at]!]: v });
	};
	go(0, {});
	for (const r of rows)
		if (refuse(r) === null) answers.set(JSON.stringify(r), bug(r, await run(r)));
	return decisions({
		name: 'router page request stages',
		inputs: ROW_INPUTS,
		refuse,
		decide: (r: Row) => answers.get(JSON.stringify(r))!
	});
}

/** From the docs alone: the error page a row's error renders (null: JSON), and the layouts it
 *  renders inside. */
function error_page_of(r: Row): { owner: string | null; chrome: string[] } {
	const root = { owner: r.root_page ? 'root' : null, chrome: [] };
	if (r.fails === 'page' || r.fails === 'action') {
		if (r.inner_page) return { owner: 'inner', chrome: ['outer', 'inner'] };
		if (r.outer_page) return { owner: 'outer', chrome: ['outer'] };
		return root;
	}
	if (r.fails === 'inner' && r.outer_page) return { owner: 'outer', chrome: ['outer'] };
	return root;
}

type Checked = { input: Row; plan: Answer } | { input: Row; refused: string };
const answered = (c: Checked): c is { input: Row; plan: Answer } => 'plan' in c;
const errs = (c: Checked): c is { input: Row; plan: Answer } =>
	answered(c) && c.input.fails !== 'none' && c.input.how === 'error';

const stage_rules: Record<string, (c: Checked) => boolean> = {
	/** errors doc, "Which error page renders": "An error from the page's load or an action renders
	 *  the nearest error page: that of the innermost layout that has one, else the root one. It
	 *  renders inside every layout up to the one that owns it." "An error from a layout's load skips
	 *  that layout's own error page, since the layout couldn't load. The nearest error page above it
	 *  renders, inside the layouts above that error page. If no layout above has one, the root error
	 *  page renders, with no layout." "An error from the table-wide load renders the root error
	 *  page, with no layout." "With no error page on the way, the request answers JSON". */
	'the error page the docs name renders, inside the layouts they name': (c) => {
		if (!errs(c)) return true;
		const want = error_page_of(c.input);
		if (want.owner === null) return c.plan.kind === 'json';
		return (
			c.plan.kind === 'error page' &&
			c.plan.owner === want.owner &&
			JSON.stringify(c.plan.chrome) === JSON.stringify(want.chrome)
		);
	},
	/** errors doc, "What data the error page gets": "an error page gets only the data of the loads
	 *  above it: the table-wide load and the layouts it renders inside." "The page's own data, and a
	 *  deeper layout's, never reach it, even when that load ran beside the one that failed." "An
	 *  error() from the table-wide load stops before any layout or page load starts, so its error
	 *  page gets empty data." */
	'the error page gets the data of the table-wide load and the layouts it renders inside, no other':
		(c) => {
			if (!errs(c) || c.plan.kind !== 'error page') return true;
			const want: Record<string, string> = {};
			if (c.input.fails !== 'guard') want.guard = DATA.guard;
			for (const l of error_page_of(c.input).chrome) want[l] = DATA[l as Load];
			return JSON.stringify(c.plan.data) === JSON.stringify(want);
		},
	/** errors doc: "A load that already ran isn't run twice." The router's changelog (#1186): "A
	 *  route load that fails runs once per request". */
	'no load and no action runs twice': (c) =>
		!answered(c) || Object.values(c.plan.ran).every((n) => n <= 1),
	/** loads doc, the table-wide load: "Throw error() to turn the visitor away. No layout or page
	 *  load starts". The JSDoc of `load` on `routes()`: "a thrown `redirect()` or `error()` turns
	 *  the visitor away before any layout or page load starts". */
	'a table-wide load that throws starts no layout or page load': (c) =>
		!answered(c) ||
		c.input.fails !== 'guard' ||
		(c.plan.ran.outer === 0 && c.plan.ran.inner === 0 && c.plan.ran.page === 0),
	/** errors doc: "An error() from an action stops before the page's load runs." */
	"an action's error runs no page load": (c) =>
		!answered(c) || c.input.fails !== 'action' || c.plan.ran.page === 0,
	/** errors doc: "The response has the error's status." `error()`'s message is the error page's
	 *  `error.message`, and the JSON's `error`; a thrown `redirect(status, to)` is "A redirect to
	 *  to" (forms doc). */
	"the answer has the error's status and message, or the redirect's": (c) => {
		if (!answered(c) || c.input.fails === 'none') return true;
		const stage = c.input.fails;
		if (c.input.how === 'redirect')
			return c.plan.status === 303 && c.plan.location === `/to-${stage}`;
		return c.plan.status === STATUS[stage] && c.plan.message === `from ${stage}`;
	},
	/** loads doc: "A page's data is the merge of every load on its branch: the table-wide load, then
	 *  each layout's load from the outermost in, then the page's own." */
	'a page with no failure gets the data of every load on its branch': (c) =>
		!answered(c) ||
		c.input.fails !== 'none' ||
		(c.plan.kind === 'page' &&
			c.plan.status === 200 &&
			JSON.stringify(c.plan.data) ===
				JSON.stringify({ guard: 'G', outer: 'O', inner: 'I', page: 'P' }))
};

/** The late part of a streamed page throws: what it threw, by kind. */
const THROWN = [
	'error',
	'error_html',
	'kit_error',
	'coded',
	'plain_coded',
	'plain',
	'string'
] as const;
type Thrown = (typeof THROWN)[number];
const SECRET = 'db password is hunter2';
/** The message of each error() thrown on purpose, and the card text it must show, written out by
 *  hand: HTML in the message shows as text. */
const ON_PURPOSE: Partial<Record<Thrown, { message: string; shown: string }>> = {
	error: { message: 'kept on purpose', shown: ' kept on purpose' },
	error_html: { message: '<b>& co', shown: ' &lt;b&gt;&amp; co' }
};
const thrown_of = (k: Thrown): unknown =>
	ON_PURPOSE[k]
		? (() => {
				try {
					error(418, ON_PURPOSE[k].message);
				} catch (e) {
					return e;
				}
			})()
		: k === 'kit_error'
			? (() => {
					try {
						kit_error(418, SECRET);
					} catch (e) {
						return e;
					}
				})()
			: k === 'coded'
				? Object.assign(new Error(SECRET), {
						name: 'OgygiaError',
						code: 'some_failure'
					})
				: k === 'plain_coded'
					? Object.assign(new Error(SECRET), { code: 'some_failure' })
					: k === 'plain'
						? new Error(SECRET)
						: SECRET;

type Card = { card: string; logged: boolean };

/** A streamed page whose part after the first throws `k`, on a real route table: the card its
 *  slot got, and whether the server said `late_region_failed`. */
async function card_of(k: Thrown): Promise<Card> {
	const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const app = routes({
		'/s': page(async function* () {
			yield '<p data-first>ok</p>';
			throw thrown_of(k);
		})
	});
	const html = await (await app.fetch(new Request('http://example.com/s')))!.text();
	const logged = said.mock.calls.some((c) => String(c[0]).includes('late_region_failed'));
	said.mockRestore();
	const card = /<div data-og-late-error[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
	return { card, logged };
}

async function card_table(bug: (k: Thrown, c: Card) => Card = (_k, c) => c) {
	const cards = new Map<Thrown, Card>();
	for (const k of THROWN) cards.set(k, bug(k, await card_of(k)));
	return decisions({
		name: 'late part error card',
		inputs: { thrown: THROWN },
		decide: (i: { thrown: Thrown }) => cards.get(i.thrown)!
	});
}

type CardRow =
	| { input: { thrown: Thrown }; plan: Card }
	| { input: { thrown: Thrown }; refused: string };
const card_rules: Record<string, (r: CardRow) => boolean> = {
	/** The router's changelog (#2362): "The error card of a late region or streamed page part no
	 *  longer shows the visitor details of an unexpected error". stream.ts: "It shows the message of
	 *  an `error(status, message)` thrown on purpose, as Kit shows an expected error, and the code
	 *  of ogygia's own failure (never its arguments); anything else shows the visitor no detail." */
	'the card shows the message of an error() thrown on purpose, and nothing else thrown': (r) =>
		!('plan' in r) ||
		(ON_PURPOSE[r.input.thrown]
			? r.plan.card === `This section failed to load.${ON_PURPOSE[r.input.thrown]!.shown}`
			: !r.plan.card.includes(SECRET) &&
				(r.input.thrown === 'coded') === r.plan.card.includes('some_failure')),
	/** The changelog: an unexpected error is one "which the server logs as `late_region_failed`".
	 *  stream.ts: "All but `error()` are said on the server." */
	'everything but error() is said on the server': (r) =>
		!('plan' in r) || r.plan.logged === !ON_PURPOSE[r.input.thrown]
};

describe('a failed page request, at every stage, under every set of error pages (#2362, #2419)', () => {
	it('the real router holds each rule on every row, and each planted bug breaks its own', async () => {
		const real = await stages_table();
		expect(check(real, stage_rules)).toBe(count(real));
		const planted: Record<string, { breaks: string; bug: (r: Row, a: Answer) => Answer }> = {
			/** a layout's load error renders that layout's own error page */
			own_error_page: {
				breaks: 'the error page the docs name renders, inside the layouts they name',
				bug: (r, a) =>
					r.fails === 'inner' && r.inner_page && a.kind === 'error page'
						? { ...a, owner: 'inner', chrome: ['outer', 'inner'] }
						: a
			},
			/** the error page gets the data of every load that ran */
			data_of_the_branch: {
				breaks:
					'the error page gets the data of the table-wide load and the layouts it renders inside, no other',
				bug: (r, a) =>
					a.kind === 'error page' && r.fails !== 'page'
						? {
								...a,
								data: Object.fromEntries(
									LOADS.filter((l) => a.ran[l] > 0 && l !== r.fails).map((l) => [l, DATA[l]])
								)
							}
						: a
			},
			/** the error page runs the loads it needs again */
			loads_again: {
				breaks: 'no load and no action runs twice',
				bug: (_r, a) =>
					a.kind === 'error page' && a.ran.guard > 0 ? { ...a, ran: { ...a.ran, guard: 2 } } : a
			},
			/** the branch's loads start beside the table-wide one */
			guard_beside: {
				breaks: 'a table-wide load that throws starts no layout or page load',
				bug: (_r, a) => ({
					...a,
					ran: { ...a.ran, outer: 1, inner: 1, page: 1 }
				})
			},
			/** an action's error page runs every load on the branch */
			action_then_loads: {
				breaks: "an action's error runs no page load",
				bug: (r, a) => (r.fails === 'action' ? { ...a, ran: { ...a.ran, page: 1 } } : a)
			},
			/** an error page answers 500 */
			status_lost: {
				breaks: "the answer has the error's status and message, or the redirect's",
				bug: (_r, a) => (a.kind === 'error page' ? { ...a, status: 500 } : a)
			},
			/** a page leaves the table-wide load's data out */
			guard_data_dropped: {
				breaks: 'a page with no failure gets the data of every load on its branch',
				bug: (_r, a) => {
					if (a.kind !== 'page' || a.data === null) return a;
					const { guard: _g, ...rest } = a.data;
					return { ...a, data: rest };
				}
			}
		};
		for (const [name, p] of Object.entries(planted)) {
			const t = await stages_table(p.bug);
			expect(
				() => check(t, { [p.breaks]: stage_rules[p.breaks]! }),
				`planted bug ${name} is caught by ${p.breaks}`
			).toThrow(p.breaks);
		}
	}, 60_000);
});

describe('the card of a late part that throws, by what it threw (#2362)', () => {
	it('the real router holds each rule on every row, and each planted bug breaks its own', async () => {
		const real = await card_table();
		expect(check(real, card_rules)).toBe(count(real));
		const planted: Record<string, { breaks: string; bug: (k: Thrown, c: Card) => Card }> = {
			/** the card shows any error's message */
			message_shown: {
				breaks:
					'the card shows the message of an error() thrown on purpose, and nothing else thrown',
				bug: (k, c) => (k === 'plain' ? { ...c, card: `${c.card} ${SECRET}` } : c)
			},
			/** an error()'s message goes into the card as HTML */
			message_unescaped: {
				breaks:
					'the card shows the message of an error() thrown on purpose, and nothing else thrown',
				bug: (k, c) =>
					k === 'error_html' ? { ...c, card: 'This section failed to load. <b>& co' } : c
			},
			/** any error with a string `code` shows it, ogygia's own or not */
			any_code_shown: {
				breaks:
					'the card shows the message of an error() thrown on purpose, and nothing else thrown',
				bug: (k, c) => (k === 'plain_coded' ? { ...c, card: `${c.card} some_failure` } : c)
			},
			/** an unexpected error is never said */
			unsaid: {
				breaks: 'everything but error() is said on the server',
				bug: (k, c) => (k === 'plain' ? { ...c, logged: false } : c)
			}
		};
		for (const [name, p] of Object.entries(planted)) {
			const t = await card_table(p.bug);
			expect(
				() => check(t, { [p.breaks]: card_rules[p.breaks]! }),
				`planted bug ${name} is caught by ${p.breaks}`
			).toThrow(p.breaks);
		}
	});
});
