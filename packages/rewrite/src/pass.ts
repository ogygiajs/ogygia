import type { RequestEvent } from '@sveltejs/kit';
import type { HtmlPass } from '@ogygia/core/plugin';
import { closeSafe, escapeAttr, isScriptUrl } from '@ogygia/core/plugin/utils';
import {
	MarkupCursor,
	OG_HEAD,
	OG_OWNER,
	OG_OWNERS,
	OG_RESTORE,
	OG_STAND_INS
} from '@ogygia/core/internal/instruments';
import { DEV } from 'esm-env';
import { buggify, random } from '@ogygia/machine';
import {
	ascii_lower,
	attr_cuts,
	check_script,
	close_failure,
	HTML_SPACE,
	LocalMarks,
	mark,
	mark_with,
	remap,
	restored_marks,
	root_attr,
	settle,
	STAND_IN_CSS,
	with_used_sheets,
	type MarkRecord,
	type UsedSheet
} from './reversible.ts';
import { restore_roots, restore_with } from './restore.ts';
import { hold_in, hold_out, holds, refused_attr, type HeldPart, type Holds } from './hold.ts';
import {
	Context,
	matcher,
	scan,
	scan_state,
	union,
	type Matcher,
	type Scanned,
	type ScanState,
	type Span
} from './scan.ts';
import { OgygiaError, warn } from './messages.ts';
import type {
	ElementRewrite,
	PageRewrite,
	RewriteContext,
	RewriteElement,
	RewriteKind,
	RewriteSheet
} from './types.ts';

/** A rewrite as the pass runs it. */
export type Step =
	| {
			page: null;
			match: Matcher;
			hold: Holds | null;
			content: Holds | null;
			render: ElementRewrite['render'];
	  }
	| { page: PageRewrite['page']; match: null; hold: null; content: null; render: null };

export function step_of(def: ElementRewrite | PageRewrite): Step {
	if ('page' in def && typeof def.page === 'function')
		return { page: def.page.bind(def), match: null, hold: null, content: null, render: null };
	const el = def as ElementRewrite;
	return {
		page: null,
		match: matcher(el.match),
		hold: el.hold === undefined ? null : holds(el.hold),
		content: el.holdContent === undefined ? null : holds(el.holdContent),
		render: el.render.bind(el)
	};
}

/** A failure the pass recovered from: the code it is said with, the element, the reason. */
export interface Failure {
	ok: false;
	code:
		| 'rewrite_element_failed'
		| 'rewrite_marks_lost'
		| 'rewrite_element_split'
		| 'rewrite_held_lost'
		| 'rewrite_held_unclosed'
		| 'rewrite_host_unplanned';
	name: string;
	error: string;
}

/** How a pass reports: `dev` (default: the build's), and `failed` to take each recovered failure
 *  instead of saying it (`.check()` lists them). */
export interface PassOptions {
	dev?: boolean;
	failed?: (f: Failure) => void;
}

/** @internal The restorer, inline (./restore.ts: self-contained, so its source runs as is): restores
 *  the document now, and stays as `__og_restore` / `__og_restore_adopt` for later chunks, hole
 *  answers and router swaps. Its text closed-safe like every inline code ogygia writes
 *  (test/restorer-inline-safe.test.ts). */
export const RESTORER_SCRIPT: string = `<script ${OG_RESTORE}>${closeSafe(`(function(){var u=${isScriptUrl.toString()},w=${restore_with.toString()},k=(${restore_roots.toString()})(),r=function(d,l,n){return w(u,k,d,l,n)};window.__og_restore=r;window.__og_restore_adopt=function(){k.adopt()};r(document)})()`)}</script>`;
/** @internal A later chunk's restore: the hosts and stand-ins that came after the last restore
 *  (`lite`: none inside a declarative shadow root), told how many the page shows; the restorer
 *  reads the whole page itself when its mark is in a table or it finds fewer than that after the
 *  mark (a script moved one). `RESTORE_CALL_FULL`: every host in the document, when the chunk put one where the
 *  short read does not reach. */
export const restore_call = (shown: number): string =>
	`<script ${OG_RESTORE}>__og_restore(document,1,${shown})</script>`;
export const RESTORE_CALL_FULL: string = `<script ${OG_RESTORE}>__og_restore(document)</script>`;

const FIRST_LOAD = '<meta name="ogygia-first-load">';

declare const __OGYGIA_RULES__: boolean | undefined;
const RULES: boolean =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

interface Unit {
	el: string;
	cur: string;
	record: MarkRecord | null;
	changed: boolean;
	context: Context;
	form: boolean;
	owner: string;
}

interface Target {
	unit: Unit;
	start: number;
	end: number;
	element: RewriteElement;
	local: LocalMarks;
	held: readonly HeldPart[] | null;
	outer: string | null;
	context: Context;
	form: boolean;
	owner: string;
}

interface Rendered {
	ok: true;
	html: string;
	sheets: readonly RewriteSheet[] | null;
}

interface Out {
	html: string;
	head: string;
	body: string;
}

function css_text(css: string): string {
	return css.replace(/<\/(style)/gi, '<\\/$1');
}

function sheet_tag(s: RewriteSheet, owners: ReadonlySet<string> | null | undefined): string {
	const parts = [`${OG_HEAD}="${escapeAttr(s.key)}"`];
	if (owners) parts.push(`${OG_OWNER}="${escapeAttr([...owners].join(' '))}"`);
	if (s.attrs)
		for (const name of Object.keys(s.attrs)) parts.push(`${name}="${escapeAttr(s.attrs[name])}"`);
	const attrs = parts.join(' ');
	return s.scope === 'shadow'
		? `<template ${attrs}><style>${css_text(s.css)}</style></template>`
		: `<style ${attrs}>${css_text(s.css)}</style>`;
}

const SHEET_INVALID = 'a sheet needs a key, its css, and a scope of page or shadow';
const USED_BY_INVALID = "a sheet's usedBy is a tag name, a .class or '*', or a list of them";
const SHEET_KEY_SPACE =
	"a sheet's key has no HTML whitespace (space, tab, line feed, form feed, carriage return): og-shadow lists keys split by it";
const USED_BY_CLASS = /^\.[^\t\n\f\r .]+$/;
const NAME_CHARS: readonly (readonly [number, number])[] = [
	[0x2d, 0x2e],
	[0x30, 0x39],
	[0x41, 0x5a],
	[0x5f, 0x5f],
	[0x61, 0x7a],
	[0xb7, 0xb7],
	[0xc0, 0xd6],
	[0xd8, 0xf6],
	[0xf8, 0x37d],
	[0x37f, 0x1fff],
	[0x200c, 0x200d],
	[0x203f, 0x2040],
	[0x2070, 0x218f],
	[0x2c00, 0x2fef],
	[0x3001, 0xd7ff],
	[0xf900, 0xfdcf],
	[0xfdf0, 0xfffd],
	[0x10000, 0xeffff]
];

function name_char(c: number): boolean {
	for (const [from, to] of NAME_CHARS) if (c >= from && c <= to) return true;
	return false;
}

function used_by_entry(e: string): boolean {
	if (e === '*') return true;
	if (e.startsWith('.')) return USED_BY_CLASS.test(e);
	const first = e.charCodeAt(0) | 32;
	if (first < 97 || first > 122) return false;
	for (const ch of e.slice(1)) if (!name_char(ch.codePointAt(0) ?? 0)) return false;
	return true;
}

function used_by_error(used: unknown): string | null {
	if (used === undefined) return null;
	const list = typeof used === 'string' ? [used] : used;
	if (!Array.isArray(list)) return USED_BY_INVALID;
	for (const e of list as unknown[])
		if (typeof e !== 'string' || !used_by_entry(e)) return USED_BY_INVALID;
	return null;
}

function sheet_attrs_error(attrs: unknown): string | null {
	if (attrs === undefined) return null;
	if (typeof attrs !== 'object' || attrs === null || Array.isArray(attrs))
		return "a sheet's attrs is an object of attribute names to string values";
	for (const name of Object.keys(attrs)) {
		const refused = refused_attr(name, 'a sheet');
		if (refused) return refused;
		if (typeof (attrs as Record<string, unknown>)[name] !== 'string')
			return `a sheet's attribute ${JSON.stringify(name)} needs a string value`;
	}
	return null;
}

function valid_sheets(v: unknown): readonly RewriteSheet[] | null | string {
	if (v === undefined) return null;
	if (!Array.isArray(v)) return SHEET_INVALID;
	for (const s of v as unknown[]) {
		const o = s as Partial<RewriteSheet> | null;
		if (
			typeof o !== 'object' ||
			o === null ||
			typeof o.key !== 'string' ||
			o.key === '' ||
			typeof o.css !== 'string' ||
			(o.scope !== 'page' && o.scope !== 'shadow')
		)
			return SHEET_INVALID;
		if (HTML_SPACE.test(o.key)) return SHEET_KEY_SPACE;
		const bad = sheet_attrs_error(o.attrs) ?? used_by_error(o.usedBy);
		if (bad) return bad;
	}
	return v as RewriteSheet[];
}

function message_of(thrown: unknown): string {
	return thrown instanceof Error ? thrown.message : String(thrown);
}

type Counted = { ok: true; results: readonly unknown[] } | { ok: false; error: string };

function counted(out: unknown, n: number): Counted {
	if (Array.isArray(out) && out.length === n) return { ok: true, results: out };
	return {
		ok: false,
		error: `render returned ${Array.isArray(out) ? out.length : typeof out} result(s) for ${n} element(s)`
	};
}

class Response {
	readonly steps: readonly Step[];
	readonly any: Matcher | null;
	readonly paged: boolean;
	readonly event: RequestEvent;
	readonly dev: boolean;
	readonly failed: (f: Failure) => void;
	readonly said = new Set<string>();
	readonly sent = new Set<string>();
	readonly scan: ScanState = scan_state(false);
	readonly cancel: AbortController | null;
	readonly signal: AbortSignal;
	readonly names = new Ids();
	readonly used: UsedSheet[] = [];
	readonly owners = new Map<string, Set<string> | null>();
	readonly named = new Map<string, ReadonlySet<string>>();
	ids = 0;
	restorer = false;
	cut: string | null = null;
	head_open = true;
	body_seen = false;
	stand_ins = false;
	first_load = false;
	buffer: string[] | null = null;
	waiting: Restore | null = null;
	outside = '';

	owned_by(key: string, owner: string): void {
		const known = this.owners.get(key);
		if (known === null) return;
		if (owner === '') this.owners.set(key, null);
		else if (known) known.add(owner);
		else this.owners.set(key, new Set([owner]));
	}

	constructor(steps: readonly Step[], event: RequestEvent, opts: PassOptions) {
		this.steps = steps;
		const matchers: Matcher[] = [];
		for (const s of steps) if (s.match) matchers.push(s.match);
		this.any = matchers.length ? union(matchers) : null;
		this.paged = steps.some((s) => s.page !== null);
		this.event = event;
		this.dev = opts.dev ?? DEV;
		this.cancel = RULES ? new AbortController() : null;
		this.signal = this.cancel
			? AbortSignal.any([event.request.signal, this.cancel.signal])
			: event.request.signal;
		const failed = opts.failed ?? ((f: Failure) => this.say(f));
		this.failed = (f) => {
			this.cut ??= `<${f.name}> ${f.code}`;
			if (RULES) after_cancel(this.signal, `<${f.name}> said ${f.code}`);
			failed(f);
		};
	}

	say(f: Failure): void {
		const key = `${f.code} ${f.name}`;
		if (this.said.has(key)) return;
		this.said.add(key);
		if (f.code === 'rewrite_element_failed')
			warn('rewrite_element_failed', { name: f.name, error: f.error });
		else if (f.code === 'rewrite_marks_lost') warn('rewrite_marks_lost', { name: f.name });
		else if (f.code === 'rewrite_held_lost')
			warn('rewrite_held_lost', { name: f.name, error: f.error });
		else if (f.code === 'rewrite_held_unclosed')
			warn('rewrite_held_unclosed', { name: f.name, error: f.error });
		else if (f.code === 'rewrite_host_unplanned')
			warn('rewrite_host_unplanned', { name: f.name, error: f.error });
		else if (this.dev) warn('rewrite_element_split', { name: f.name });
	}

	ctx(kind: RewriteKind, csr: boolean, answer: boolean): RewriteContext {
		const event = this.event;
		const names = this.names;
		const prefixed = answer || kind === 'region';
		return {
			kind,
			csr,
			url: event.url,
			event,
			signal: this.signal,
			id: () => names.next(prefixed)
		};
	}
}

/** `RewriteContext.id()` for one response: `"1"`, `"2"`, … in a document, and in a region answer
 *  or a page the router fetches (`prefixed`) the same behind a random prefix of the answer's own,
 *  so ids from several answers (from several servers) never meet in one page. */
export class Ids {
	#n = 0;
	#prefix: string | null = null;

	next(prefixed: boolean): string {
		const n = ++this.#n;
		return prefixed ? `${(this.#prefix ??= answer_prefix())}-${n}` : String(n);
	}
}

const PREFIX_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

function answer_prefix(): string {
	return Array.from(random.bytes(7), (b, i) => PREFIX_CHARS[b % (i === 0 ? 26 : 36)]).join('');
}

function after_cancel(signal: AbortSignal, what: string): void {
	if (signal.aborted)
		warn('rule_rewrite_after_cancel', { detail: `${what} after the request was cancelled` });
}

async function render_one(
	render: ElementRewrite['render'],
	el: RewriteElement,
	ctx: RewriteContext,
	res: Response
): Promise<Counted> {
	if (cancelled(res)) return { ok: false, error: 'the request was cancelled' };
	try {
		return counted(await call_render(render, [el], ctx), 1);
	} catch (thrown) {
		return { ok: false, error: message_of(thrown) };
	}
}

export async function call_render(
	render: ElementRewrite['render'],
	els: readonly RewriteElement[],
	ctx: RewriteContext
): Promise<unknown> {
	if (RULES) after_cancel(ctx.signal, `a render of ${els.length} element(s) was called`);
	if (RULES && buggify.fires('rewrite.render-throws'))
		throw new Error('the render threw (buggify)');
	const out: unknown = await render(els, ctx);
	if (!RULES || !Array.isArray(out)) return out;
	if (buggify.fires('rewrite.render-count')) return out.slice(1);
	return out.map((r: unknown) => {
		const html = typeof r === 'string' ? r : (r as { html?: unknown } | null)?.html;
		if (typeof html !== 'string') return r;
		const malformed = buggify.fires('rewrite.render-malformed') ? `${html}<div>` : html;
		const bad = buggify.fires('rewrite.render-strips-marks')
			? malformed.replaceAll(' og-h=', ' data-gone=')
			: malformed;
		if (bad === html) return r;
		return typeof r === 'string' ? bad : { ...(r as object), html: bad };
	});
}

function cancelled(res: Response): boolean {
	if (RULES && buggify.fires('rewrite.signal-fires')) res.cancel?.abort();
	return res.signal.aborted;
}

class IdUse {
	took = false;
	readonly ctx: RewriteContext;

	constructor(ctx: RewriteContext) {
		this.ctx = { ...ctx, id: () => ((this.took = true), ctx.id()) };
	}
}

async function render_targets(
	render: ElementRewrite['render'],
	targets: readonly Target[],
	ctx: RewriteContext,
	res: Response,
	apart = false
): Promise<(Rendered | null)[]> {
	const unique: RewriteElement[] = [];
	const around: Target[] = [];
	const index = new Map<string, number>();
	const slot: number[] = [];
	for (const t of targets) {
		const key = `${t.form ? 1 : 0}${t.element.html}`;
		let i = apart ? undefined : index.get(key);
		if (i === undefined) {
			index.set(key, (i = unique.length));
			unique.push(t.element);
			around.push(t);
		}
		slot.push(i);
	}
	const batch = new IdUse(ctx);
	let results: readonly unknown[] | null = null;
	try {
		const c = counted(await call_render(render, unique, batch.ctx), unique.length);
		if (c.ok) results = c.results;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a failed batch is retried one element at a time below, and each element that still fails is said with its code
	} catch {
		results = null;
	}
	if (cancelled(res)) return targets.map(() => null);
	const outcome: (Rendered | Failure)[] = [];
	const took: boolean[] = unique.map(() => batch.took);
	if (results === null) {
		const uses = unique.map(() => new IdUse(ctx));
		const each = await Promise.all(unique.map((el, i) => render_one(render, el, uses[i].ctx, res)));
		if (cancelled(res)) return targets.map(() => null);
		for (let i = 0; i < unique.length; i++) {
			const e = each[i];
			took[i] = uses[i].took;
			outcome[i] = e.ok
				? judge(unique[i], e.results[0], around[i])
				: { ok: false, code: 'rewrite_element_failed', name: unique[i].name, error: e.error };
		}
	} else
		for (let i = 0; i < unique.length; i++) outcome[i] = judge(unique[i], results[i], around[i]);
	for (const o of outcome) if (!o.ok) res.failed(o);
	const out = slot.map((i) => {
		const o = outcome[i];
		return o.ok ? o : null;
	});
	const again = repeats_with_ids(slot, took);
	if (!again.length) return out;
	const own = await render_targets(
		render,
		again.map((t) => targets[t]),
		ctx,
		res,
		true
	);
	for (let k = 0; k < again.length; k++) out[again[k]] = own[k];
	return out;
}

function repeats_with_ids(slot: readonly number[], took: readonly boolean[]): number[] {
	const seen = new Set<number>();
	const again: number[] = [];
	for (let t = 0; t < slot.length; t++) {
		const i = slot[t];
		if (!seen.has(i)) seen.add(i);
		else if (took[i]) again.push(t);
	}
	return again;
}

function judge(el: RewriteElement, out: unknown, at: Target): Rendered | Failure {
	let html: unknown = out;
	let sheets: readonly RewriteSheet[] | null | string = null;
	if (typeof out === 'object' && out !== null) {
		html = (out as { html?: unknown }).html;
		sheets = valid_sheets((out as { sheets?: unknown }).sheets);
	}
	const name = el.name;
	if (typeof html !== 'string')
		return {
			ok: false,
			code: 'rewrite_element_failed',
			name,
			error: 'its result has no html string'
		};
	if (typeof sheets === 'string')
		return { ok: false, code: 'rewrite_element_failed', name, error: sheets };
	const failure = close_failure(html, at.form);
	if (failure !== null)
		return {
			ok: false,
			code: 'rewrite_element_failed',
			name,
			error: failure.contested
				? `the browser may read its html differently from ogygia, ${failure.why}`
				: `its html does not close everything it opens: ${failure.why}`
		};
	if (el.restored) {
		const lost = lost_mark(el.html, html, at.context.names(), at.form);
		if (lost !== null) return { ok: false, code: 'rewrite_marks_lost', name, error: lost };
	}
	return { ok: true, html, sheets };
}

function lost_mark(
	before: string,
	after: string,
	context: readonly string[],
	form: boolean
): string | null {
	const was = restored_marks(before, context, form);
	const now = restored_marks(after, context, form);
	for (const id of was.hosts) if (!now.hosts.has(id)) return `og-h="${id}" was dropped or spoiled`;
	for (const mark of was.children)
		if (!now.children.has(mark)) return `the child mark ${mark} was dropped or spoiled`;
	return null;
}

function outer_mark(html: string): { html: string; attr: string } | null {
	const a = root_attr(html, 'og-c');
	if (a === null) return null;
	const [cut] = attr_cuts(html, a.name_end, [a]);
	return {
		html: `${html.slice(0, cut.from)}${cut.text}${html.slice(cut.to)}`,
		attr: ` ${html.slice(a.start, a.end)}`
	};
}

function with_outer_mark(html: string, attr: string): string {
	for (const at = new MarkupCursor(html); at.next();)
		if (at.kind === 1) return `${html.slice(0, at.ne)}${attr}${html.slice(at.ne)}`;
	return html;
}

function starts_restored(html: string): boolean {
	return root_attr(html, 'og-h') !== null;
}

async function run_steps(
	units: readonly Unit[],
	res: Response,
	ctx: RewriteContext,
	whole: { kind: RewriteKind; csr: boolean } | null
): Promise<RewriteSheet[]> {
	const order: RewriteSheet[] = [];
	for (const step of res.steps) {
		if (cancelled(res)) return order;
		if (step.page) {
			for (const u of units) await run_page(step.page, u, ctx, res);
			continue;
		}
		const targets: Target[] = [];
		for (const unit of units) {
			const state = scan_state(whole === null || whole.kind === 'region', unit.context, unit.form);
			const scanned = scan(unit.cur, step.match, state, whole?.csr ?? false);
			if (whole !== null)
				for (const r of scanned.refused)
					res.failed({ ok: false, code: 'rewrite_element_failed', name: r.name, error: r.failed });
			for (const span of scanned.spans) {
				if (span.failed !== null) {
					res.failed({
						ok: false,
						code: 'rewrite_element_failed',
						name: span.name,
						error: span.failed
					});
					continue;
				}
				const raw = unit.cur.slice(span.start, span.end);
				const outer = outer_mark(raw);
				const bare = outer ? outer.html : raw;
				const held =
					step.hold || step.content
						? hold_out(bare, step.hold, step.content, span.context.names(), span.form)
						: null;
				if (held !== null && 'code' in held) {
					res.failed({ ok: false, code: held.code, name: span.name, error: held.error });
					continue;
				}
				const local = new LocalMarks(held ? held.html : bare);
				targets.push({
					unit,
					start: span.start,
					end: span.end,
					local,
					held: held ? held.parts : null,
					outer: outer ? outer.attr : null,
					context: span.context,
					form: span.form,
					owner: unit.owner || span.owner,
					element: { name: span.name, html: local.html, restored: starts_restored(local.html) }
				});
			}
		}
		if (!targets.length) continue;
		const out = await render_targets(step.render, targets, ctx, res);
		const declared = new Map<Unit, RewriteSheet[]>();
		const asked: number[] = [];
		for (let t = targets.length - 1; t >= 0; t--) {
			const r = out[t];
			if (!r || (r.html === targets[t].element.html && !r.sheets?.length)) continue;
			const { unit, start, end, local, held, outer, element } = targets[t];
			let html = local.back(r.html);
			if (held) {
				const put = hold_in(html, held);
				if (!put.ok) {
					res.failed({
						ok: false,
						code: put.lost ? 'rewrite_held_lost' : 'rewrite_element_failed',
						name: element.name,
						error: put.error
					});
					continue;
				}
				html = put.html;
			}
			if (outer !== null) html = with_outer_mark(html, outer);
			if (RULES) after_cancel(ctx.signal, `<${element.name}>'s render was written`);
			unit.cur = unit.cur.slice(0, start) + html + unit.cur.slice(end);
			unit.changed = true;
			if (r.sheets?.length) {
				asked.push(t);
				const step_sheets = declared.get(unit);
				if (step_sheets) step_sheets.unshift(...r.sheets);
				else declared.set(unit, [...r.sheets]);
			}
		}
		for (let a = asked.length - 1; a >= 0; a--)
			for (const sheet of out[asked[a]]!.sheets!) res.owned_by(sheet.key, targets[asked[a]].owner);
		for (const unit of units) {
			const sheets = declared.get(unit);
			if (sheets) order.push(...sheets);
		}
	}
	return order;
}

async function run_page(
	page: NonNullable<Step['page']>,
	unit: Unit,
	ctx: RewriteContext,
	res: Response
): Promise<void> {
	const before = unit.cur;
	let out: unknown;
	try {
		out = await page(before, ctx);
	} catch (thrown) {
		return page_failed(res, ctx, message_of(thrown), thrown);
	}
	if (ctx.signal.aborted) return;
	if (typeof out !== 'string')
		return page_failed(res, ctx, `page returned ${typeof out}, not a string`, null);
	const lost = lost_mark(before, out, unit.context.names(), unit.form);
	if (lost !== null) return page_failed(res, ctx, `it lost ogygia's marks: ${lost}`, null);
	unit.cur = out;
	unit.changed = true;
}

function page_failed(res: Response, ctx: RewriteContext, error: string, thrown: unknown): void {
	res.cut ??= `the page rewrite failed: ${error}`;
	const e = new OgygiaError('rewrite_page_failed', { kind: ctx.kind, error });
	if (res.dev) throw e;
	console.error(e, thrown ?? '');
}

function choose_sheets(order: readonly RewriteSheet[], res: Response): RewriteSheet[] {
	const chosen: RewriteSheet[] = [];
	for (const sheet of order) {
		if (res.sent.has(sheet.key)) continue;
		res.sent.add(sheet.key);
		chosen.push(sheet);
		if (sheet.usedBy !== undefined) res.used.push(used_sheet(sheet));
	}
	return chosen;
}

function used_sheet(s: RewriteSheet): UsedSheet {
	const tags = new Set<string>();
	const classes = new Set<string>();
	let all = false;
	for (const e of typeof s.usedBy === 'string' ? [s.usedBy] : s.usedBy!)
		if (e === '*') all = true;
		else if (e.startsWith('.')) classes.add(e.slice(1));
		else tags.add(ascii_lower(e));
	return { key: s.key, all, tags, classes };
}

function named_sheets(html: string, res: Response): string {
	return res.used.length ? with_used_sheets(html, res.used) : html;
}

function sheet_tags(chosen: readonly RewriteSheet[], head: string[] | null, res: Response): string {
	let inline = '';
	for (const s of chosen)
		if (head) {
			const owners = res.owners.get(s.key);
			if (owners) res.named.set(s.key, new Set(owners));
			head.push(sheet_tag(s, owners));
		} else inline += sheet_tag(s, null);
	return inline;
}

// @why a head sheet's tag names the owners known when it was sent, and a streamed document has flushed it by the time a later chunk's region asks for it, so the tail names the rest, keyed by the tag's `data-og-head` (test: test/rewrite.test.ts › a sheet sent in an earlier chunk names a later chunk’s region in the document tail (#2692))
function late_owners(res: Response): string {
	let record: Record<string, string[]> | null = null;
	for (const [key, named] of res.named) {
		const owners = res.owners.get(key);
		if (!owners) continue;
		const late = [...owners].filter((o) => !named.has(o));
		if (late.length) (record ??= {})[key] = late;
	}
	if (record === null) return '';
	const json = JSON.stringify(record).replaceAll('<', '\\u003c');
	return `<script type="application/json" ${OG_OWNERS}="${OG_HEAD}">${json}</script>`;
}

interface UnitOut {
	html: string;
	restored: number;
	stand_ins: number;
	shown: number;
	full: boolean;
	check: Record<string, string> | null;
	first_load: boolean;
}

function settle_unit(unit: Unit, res: Response, all: boolean, span: Span): UnitOut {
	const record = unit.record;
	if (!unit.changed || record === null)
		return {
			html: unit.changed ? unit.cur : unit.el,
			restored: 0,
			stand_ins: 0,
			shown: 0,
			full: false,
			check: null,
			first_load: false
		};
	unplanned(res, record);
	const s = settle(named_sheets(unit.cur, res), record, {
		dev: res.dev,
		context: span.context.names(),
		form: span.form
	});
	const offset = res.ids;
	res.ids += record.hosts.size;
	const html = offset === 0 ? s.html : remap(s.html, (id) => id + offset);
	let check: Record<string, string> | null = null;
	if (s.check) {
		check = {};
		for (const k in s.check) check[Number(k) + offset] = s.check[k];
	}
	let first_load = false;
	if (!all) for (const h of record.hosts.values()) if (!h.planned && !h.inert) first_load = true;
	return {
		html,
		restored: s.planned,
		stand_ins: s.stand_ins,
		shown: s.shown,
		full: s.planned > 0 && (span.shadow || html.indexOf('shadowrootmode') !== -1),
		check,
		first_load
	};
}

async function rewrite_chunk(
	html: string,
	res: Response,
	page: { csr: boolean; answer: boolean; body: boolean }
): Promise<Out | null> {
	if (cancelled(res)) return null;
	const scanned = scan(
		html,
		res.any!,
		res.scan,
		page.csr,
		res.waiting !== null || res.outside !== ''
	);
	for (const split of scanned.splits)
		res.failed(
			split.failed === null
				? {
						ok: false,
						code: 'rewrite_element_split',
						name: split.name,
						error: 'it did not close before its chunk ended'
					}
				: {
						ok: false,
						code: 'rewrite_element_failed',
						name: split.name,
						error: split.failed
					}
		);
	for (const r of scanned.refused)
		res.failed({ ok: false, code: 'rewrite_element_failed', name: r.name, error: r.failed });
	if (!scanned.spans.length) {
		if (res.waiting === null && res.outside === '') return null;
		const outside = new Outside(res, scanned);
		const tail: string[] = [];
		outside.write(html, 0, html.length, tail);
		const body = place(res, null, scanned.safe, page.body, tail);
		return { html: tail.join(''), head: '', body };
	}
	const all = page.answer;
	const units: Unit[] = scanned.spans.map((span) => {
		const el = html.slice(span.start, span.end);
		const marked = mark_with(el, {
			doc: false,
			csr: false,
			all,
			owned: span.owned,
			context: span.context.names(),
			form: span.form,
			inert: span.inert
		});
		return {
			el,
			cur: marked ? marked.html : el,
			record: marked ? marked.record : null,
			changed: false,
			context: span.context,
			form: span.form,
			owner: span.owner
		};
	});
	const chosen = choose_sheets(
		await run_steps(units, res, res.ctx('document', page.csr, page.answer), null),
		res
	);
	const settled = units.map((unit, i) => settle_unit(unit, res, all, scanned.spans[i]));
	let restored = 0;
	let stand_ins = 0;
	let shown = 0;
	let full = false;
	let check: Record<string, string> | null = null;
	let first_load = false;
	let late = false;
	for (let i = 0; i < settled.length; i++) {
		const s = settled[i];
		late ||= scanned.spans[i].late && (s.restored > 0 || s.stand_ins > 0);
		restored += s.restored;
		stand_ins += s.stand_ins;
		shown += s.shown;
		full ||= s.full;
		first_load ||= s.first_load;
		if (s.check) Object.assign((check ??= {}), s.check);
	}
	const head: string[] = [];
	const sheets = sheet_tags(chosen, res.head_open ? head : null, res);
	const outside = new Outside(res, scanned);
	const style = stand_ins && !res.stand_ins ? `<style ${OG_STAND_INS}>${STAND_IN_CSS}</style>` : '';
	const meta = first_load && !res.first_load ? FIRST_LOAD : '';
	res.stand_ins ||= style !== '';
	res.first_load ||= meta !== '';
	if (res.head_open) head.push(style, meta);
	else {
		outside.add(
			style,
			settled.findIndex((s) => s.stand_ins > 0)
		);
		outside.add(
			meta,
			settled.findIndex((s) => s.first_load)
		);
		outside.add(
			sheets,
			units.findIndex((u) => u.changed)
		);
	}
	const out: string[] = [];
	let pos = 0;
	for (let i = 0; i < units.length; i++) {
		const span = scanned.spans[i];
		outside.write(html, pos, span.start, out);
		out.push(settled[i].html);
		pos = span.end;
	}
	outside.write(html, pos, html.length, out);
	const script =
		restored || stand_ins ? restore_of(res, check ? check_script(check) : '', full, shown) : null;
	const body = place(res, script, scanned.safe, page.body && !late, out);
	return { html: out.join(''), head: head.join(''), body };
}

/** @internal What a chunk writes outside every template: sheets, the stand-in style, the meta. */
export class Outside {
	readonly #res: { outside: string };
	readonly #spans: readonly Span[];
	readonly #frees: readonly number[];
	readonly #puts: { at: number; text: string }[] = [];
	#written = 0;

	constructor(res: { outside: string }, scanned: Scanned) {
		this.#res = res;
		this.#spans = scanned.spans;
		this.#frees = scanned.frees;
		if (res.outside === '') return;
		const waiting = res.outside;
		res.outside = '';
		this.#put(this.#frees.length ? this.#frees[0] : -1, waiting);
	}

	add(text: string, index: number): void {
		if (text === '') return;
		if (index === -1) {
			if (RULES) warn('rule_rewrite_outside_unplaced', { text: text.slice(0, 60) });
			return;
		}
		const span = this.#spans[index];
		if (!span.template) return this.#put(span.start, text);
		let at = -1;
		for (const f of this.#frees)
			if (f >= span.end) {
				at = f;
				break;
			}
		this.#put(at, text);
	}

	#put(at: number, text: string): void {
		if (at === -1) {
			this.#res.outside += text;
			return;
		}
		let i = this.#puts.length;
		while (i > 0 && this.#puts[i - 1].at > at) i--;
		this.#puts.splice(i, 0, { at, text });
	}

	write(html: string, from: number, to: number, out: string[]): void {
		let pos = from;
		for (const p of this.#puts)
			if (p.at >= from && p.at <= to) {
				out.push(html.slice(pos, p.at), p.text);
				pos = p.at;
				this.#written++;
			}
		out.push(html.slice(pos, to));
		if (RULES && to === html.length && this.#written !== this.#puts.length) {
			let text = '';
			for (const p of this.#puts) text += p.text;
			warn('rule_rewrite_outside_unplaced', { text: text.slice(0, 60) });
		}
	}
}

class Restore {
	check: string;
	first: boolean;
	full: boolean;
	shown: number;
	constructor(check: string, first: boolean, full: boolean, shown: number) {
		this.check = check;
		this.first = first;
		this.full = full;
		this.shown = shown;
	}

	script(): string {
		if (this.first) return this.check + RESTORER_SCRIPT;
		return this.check + (this.full ? RESTORE_CALL_FULL : restore_call(this.shown));
	}
}

function left_at_end(res: Response): string {
	const left = `${res.outside}${res.waiting ? res.waiting.script() : ''}${late_owners(res)}`;
	res.outside = '';
	res.waiting = null;
	return left;
}

function place(
	res: Response,
	script: Restore | null,
	safe: boolean,
	body: boolean,
	out: string[]
): string {
	const was = res.waiting;
	res.waiting = null;
	const all =
		was === null || script === null
			? (was ?? script)
			: new Restore(
					was.check + script.check,
					was.first || script.first,
					was.full || script.full,
					was.shown + script.shown
				);
	if (all === null) return '';
	if (!body && !safe) {
		res.waiting = all;
		return '';
	}
	const now = `${res.outside}${all.script()}`;
	res.outside = '';
	if (body) return now;
	out.push(now);
	return '';
}

function restore_of(res: Response, check: string, full: boolean, shown: number): Restore {
	const first = !res.restorer;
	res.restorer = true;
	return new Restore(check, first, full, shown);
}

function unplanned(res: Response, record: MarkRecord): void {
	for (const l of record.lost)
		res.failed({ ok: false, code: 'rewrite_host_unplanned', name: l.name, error: l.why });
}

async function rewrite_whole(
	html: string,
	res: Response,
	kind: RewriteKind,
	csr: boolean,
	answer: boolean
): Promise<Out> {
	const marked = mark(html, kind, csr, answer);
	const unit: Unit = {
		el: html,
		cur: marked ? marked.html : html,
		record: marked ? marked.record : null,
		changed: false,
		context: Context.NONE,
		form: false,
		owner: ''
	};
	const order = await run_steps([unit], res, res.ctx(kind, csr, answer), { kind, csr });
	if (!unit.changed) return { html, head: '', body: '' };
	if (marked) unplanned(res, marked.record);
	const chosen = choose_sheets(order, res);
	const region = kind === 'region';
	const head: string[] = [];
	const lead = sheet_tags(chosen, region || !res.head_open ? null : head, res);
	if (!marked) return { html: lead + unit.cur, head: head.join(''), body: '' };
	const s = settle(named_sheets(unit.cur, res), marked.record, { dev: res.dev });
	if (region)
		return { html: lead + s.html + (s.check ? check_script(s.check) : ''), head: '', body: '' };
	head.push(...s.head);
	if (s.stand_ins) head.push(`<style ${OG_STAND_INS}>${STAND_IN_CSS}</style>`);
	if (!answer)
		for (const h of marked.record.hosts.values())
			if (!h.planned) {
				head.push(FIRST_LOAD);
				break;
			}
	const body =
		s.planned || s.stand_ins ? (s.check ? check_script(s.check) : '') + RESTORER_SCRIPT : '';
	if (!res.body_seen || marked.record.late)
		return { html: s.html + body, head: head.join(''), body: '' };
	return { html: s.html, head: head.join(''), body };
}

/**
 * THE REWRITES OF ONE REQUEST, as ogygia runs them (`HtmlPass`). A document goes chunk by chunk:
 * a chunk with no match goes out as it came; in one with matches, each outermost match is marked on
 * its own (its marks from 0), every rewrite renders its matches in one call, and each is settled,
 * its ids moved past the ones before it. A page rewrite holds the document and rewrites it whole. A
 * region answer is rewritten whole.
 */
export function rewrite_pass(
	steps: readonly Step[],
	event: RequestEvent,
	opts: PassOptions = {}
): HtmlPass {
	const res = new Response(steps, event, opts);
	return {
		async document(html, page) {
			if (res.paged) {
				res.body_seen ||= page.body;
				(res.buffer ??= []).push(html);
				if (!page.done) return { html: '', head: '', body: '' };
				const doc = res.buffer.join('');
				res.buffer = null;
				return rewrite_whole(doc, res, 'document', page.csr, page.answer);
			}
			if (RULES && html.length > 1 && res.any && buggify.fires('rewrite.chunk-split')) {
				let mid = html.length >> 1;
				const found = res.any.find?.exec(html);
				if (found) {
					const gt = html.indexOf('>', found.index);
					if (gt !== -1 && gt + 1 < html.length) mid = gt + 1;
				}
				const a = html.slice(0, mid);
				const first = (await rewrite_chunk(a, res, { ...page, body: false })) ?? {
					html: a,
					head: '',
					body: ''
				};
				const b = html.slice(mid);
				const second = (await rewrite_chunk(b, res, page)) ?? { html: b, head: '', body: '' };
				if (page.head) res.head_open = false;
				const waiting = page.done ? left_at_end(res) : '';
				return {
					html: `${first.html}${second.html}${waiting}`,
					head: `${first.head}${second.head}`,
					body: second.body
				};
			}
			const out = (res.any ? await rewrite_chunk(html, res, page) : null) ?? {
				html,
				head: '',
				body: ''
			};
			if (page.head) res.head_open = false;
			const waiting = page.done ? left_at_end(res) : '';
			if (!waiting) return out;
			return { ...out, html: `${out.html}${waiting}` };
		},
		async region(html) {
			return (await rewrite_whole(html, res, 'region', false, true)).html;
		},
		cut() {
			return res.signal.aborted ? 'the request was cancelled' : res.cut;
		}
	};
}
