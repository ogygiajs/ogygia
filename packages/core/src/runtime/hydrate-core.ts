import { flushSync, hydrate, unmount, type Component, type ComponentProps } from 'svelte';
import { set_current_region, set_foreign_hydrate } from '../current-region.ts';
import { capture_region_ids } from './region-ids.ts';
import { nested_context } from '../nested.ts';
import type { PushableProps } from './pushable-props.svelte.ts';
import { foreign_region_prop_revivers } from './foreign-props.ts';
import { SEED_REF_KEY, seed_ref_reviver } from '../seed-ref-reviver.ts';
import { parse_sidecar_text } from './wire-format.ts';
import { boot_link } from './lazy-link.ts';
import type { HeldLake } from './lakes.ts';
import { report_thrown } from '../report-thrown.ts';
import type { HeadMark } from './head-copies.ts';
import {
	context,
	context_on,
	head,
	head_on,
	live,
	live_on,
	page,
	page_on,
	wire,
	wire_on
} from 'ogygia:boot/hydrate-features';
import { remote_seeds, remote_seeds_on } from 'ogygia:boot/remote-seeds';
import { REF_WIRE_KEY } from '../ref-key.ts';
import {
	regionHydrate as HOOK_REGION_HYDRATE,
	regionHydrated as HOOK_REGION_HYDRATED,
	regionMismatched as HOOK_REGION_MISMATCHED
} from 'ogygia:boot/hook-bits';
import type { LazyHooks } from '../contract/runtime-hooks.ts';
import { emit as dt_emit } from '../events/bus.ts';
import { OgygiaError, warn } from '../messages/lazy.ts';
import { OG_FP, OG_HEALED, OG_HTML, OG_RECOVERED, OGYGIA_KEEP } from '../wire-markup.ts';
import type { FailedReads } from '../class-downloads.ts';
import { clock, say, type Fresh, type Stale } from '@ogygia/machine';
import type { Life } from '@ogygia/machine';
import { ANCHOR, BLOCK_CLOSE, BLOCK_OPEN, FIRST_BRANCH_OPEN } from './svelte-markers.ts';
import RegionRoot from './RegionRoot.svelte';
import { RenderCatcher } from './render-catcher.ts';
import { unmark_html_ranges } from './html-ranges.ts';
import {
	L_ABSOLUTE_URL_SCHEME,
	L_INIT_SHADOW_REGISTRIES,
	L_IS_DEFERRED,
	L_IS_SELF_OWNED,
	L_KIT_HYDRATES_PAGE,
	L_LAKE_HOLD,
	L_LAKE_RELEASE,
	L_MORPH,
	L_OURS_ON_KIT_DOCUMENT,
	L_PARSE_REGION_HTML,
	L_PROPS_SIDECAR_OF,
	L_HOOKS,
	L_REGION_SSR_TRUNCATED,
	L_RUNTIME_SESSION,
	L_SET_INNER_HTML,
	L_VOUCH_PAGE_HTML,
	L_WALK_ENTERS,
	L_SLEEP_WATCH,
	L_SCROLLED,
	L_WIRE_CODEC
} from './boot-link-index.ts';

const FAILED_READS = Symbol.for('ogygia.failed-value-reads');

export { init } from './lazy-link.ts';

type SourceLive = typeof import('./live.ts');
type WireCodec = { resolve(ref: never, remember: boolean): unknown };

export const seed_page_once = (): void => {
	if (page_on) page.seed_page_once();
};
export const seed_remote_once = (): void => {
	if (remote_seeds_on) remote_seeds.seed_once();
};
export const kit_page_thread = (signal: AbortSignal): Promise<unknown> | null =>
	page_on ? page.page_kit_thread(signal) : null;
/** A held region's tick (the live feature's program, ./live-program.ts), `null` without it. */
export const apply_live: SourceLive['apply_live'] | null = live_on
	? (live as unknown as SourceLive).apply_live
	: null;

if (wire_on) wire.install();

const kit_hydrates_page = () => boot_link()[L_KIT_HYDRATES_PAGE]();
const props_sidecar_of = (region: Element) => boot_link()[L_PROPS_SIDECAR_OF](region);
const parse_own_html = (html: string) =>
	boot_link()[L_PARSE_REGION_HTML](boot_link()[L_VOUCH_PAGE_HTML](html));
const set_own_inner_html = (el: Element, html: string) =>
	boot_link()[L_SET_INNER_HTML](el, boot_link()[L_VOUCH_PAGE_HTML](html));
const walk_enters = (el: Element) => boot_link()[L_WALK_ENTERS](el);
const is_self_owned = (el: Element) => boot_link()[L_IS_SELF_OWNED](el);

const DEVTOOLS = typeof __OGYGIA_DEVTOOLS__ !== 'undefined' ? __OGYGIA_DEVTOOLS__ : false;
const KIT_PAGES = typeof __OGYGIA_KIT_PAGES__ !== 'undefined' ? __OGYGIA_KIT_PAGES__ : true;
const hooks = () => boot_link()[L_HOOKS] as LazyHooks;
const after_region_hydrate = (el: Element): (() => void) | null =>
	HOOK_REGION_HYDRATE ? (hooks().regionHydrate!({ el }) ?? null) : null;

const REPAIR_MORPH = { target: 'walk' } as const;

/** A hydrated island as the element holds it: how to tear it down, and (keep / live hosts) how to
 *  push the next page's props into it. */
export type IslandHandle = {
	dispose(): void;
	set_props?: (props: Record<string, unknown>) => void;
	/** What its first effects threw as it mounted (the wake fails with it), or `null`
	 *  (./render-catcher.ts). */
	mount_failure?: () => { error: unknown } | null;
	/** The island woke: a render that throws from here on fails it alone. */
	woke?: () => void;
};

/** An island's loaded module: the component, plus a foreign build's own hydrate contract.
 *  `options.recover === false` asks the entry's svelte to THROW on a hydration mismatch instead
 *  of silently re-rendering (the self-heal below needs to know); `options.context` is the
 *  cross-island context the page provides the region. An older entry ignores either. */
export type IslandModule = {
	default: Component<Record<string, unknown>>;
	__og_hydrate?: (
		target: Element,
		props: Record<string, unknown>,
		options?: {
			recover?: boolean;
			context?: Map<string | symbol, unknown>;
			pushable?: (push: (next: Record<string, unknown>) => void) => void;
		}
	) => unknown;
	__og_unmount?: (app: unknown) => void;
};

function ensure_envelope(region: Element): void {
	if (has_envelope(region)) return;
	const first = region.firstChild;
	const last = region.lastChild;
	if (
		first &&
		last &&
		first !== last &&
		is_comment(first, FIRST_BRANCH_OPEN) &&
		is_comment(first.nextSibling, BLOCK_OPEN) &&
		is_comment(last, BLOCK_CLOSE)
	) {
		first.remove();
		last.remove();
		return;
	}
	region.insertBefore(document.createComment(BLOCK_OPEN), region.firstChild);
	region.appendChild(document.createComment(BLOCK_CLOSE));
}
// @why Svelte's hydrate() starts at the target's first `[` comment, skipping what comes before it, so the root's markers go in after that one (test: test/browser/hydrate-direct.test.ts › a deferred answer (render()'s shape, its stylesheet links first) adopts its server nodes)
function root_markers(region: Element): void {
	let start = region.firstChild;
	while (start && !is_comment(start, BLOCK_OPEN)) start = start.nextSibling;
	let close = region.lastChild;
	while (close && close !== start && !is_comment(close, BLOCK_CLOSE)) close = close.previousSibling;
	if (!start || !close || close === start) return;
	for (let i = 0; i < 2; i++) {
		region.insertBefore(document.createComment(BLOCK_OPEN), start.nextSibling);
		region.insertBefore(document.createComment(BLOCK_CLOSE), close);
	}
}

function rooted(
	body: Component<Record<string, unknown>>,
	props: Record<string, unknown>,
	catcher: RenderCatcher
): ComponentProps<typeof RegionRoot> {
	return { body, props, catcher };
}

function is_comment(node: Node | null, data: string): boolean {
	return !!node && node.nodeType === 8 && (node as Comment).data === data;
}
function has_envelope(region: Element): boolean {
	const first = region.firstChild;
	return !!first && first.nodeType === 8 && (first as Comment).data === BLOCK_OPEN;
}

let head_markers_neutralized = false;

/**
 * MAKE `<svelte:head>` HYDRATION SAFE on a csr=false document, before any island's head effect runs.
 * The caller runs this once per document (see the `head_markers_neutralized` guard at its call site).
 *
 * Svelte renders a component's `<svelte:head>` into `document.head`, not into the component's own
 * DOM, and delimits each block there as `<!--HASH-->` …content… `<!---->` (svelte/internal/server
 * `head()`). Its CLIENT `head(HASH, …)` hydrates by scanning document.head for the comment whose data
 * is HASH, then walking the nodes right after it as that block's content. That contract holds for a
 * whole-page hydrate (csr=true — Kit owns it, and this function never runs), but an ogygia island
 * hydrates in ISOLATION while that scan still reads the ONE shared document.head. By island-wake time
 * a third party has usually mutated the head (a design-system/monitoring inject, a hoisted sheet); a
 * foreign node landing in a block's range desyncs the walk into `set_attribute()` on a non-element,
 * which throws and discards the ENTIRE island (it never wakes). Note ogygia already keeps its OWN
 * head writes off this range by inserting region sheets at the head TOP (core.ts) — this closes the
 * same hole for head writes ogygia does not control.
 *
 * The fix is Svelte's own documented fallback: when `head()` finds no matching HASH marker it flips
 * out of hydration mode and RE-RENDERS the block fresh (svelte-head.js, `head_anchor === null`).
 * Removing the open markers up front takes every island's head down that safe path instead of the
 * fragile walk. The SSR-rendered head ELEMENTS stay (correct, already applied — sheets loaded, title
 * set) until the island's own live copy exists; then the island owns its head content and the
 * page's copy is retired (runtime/session.ts — who owns each node in <head>, and the one-copy rule).
 *
 * A head block is `<!--HASH-->` …content… `<!---->` — the HASH open and the empty close both sit at
 * the head's TOP LEVEL, while the content in between may carry Svelte's own block anchors when the head
 * is looped or branched: `{#if}`/`{#each}`/`{:else}` emit `<!--[-->` / `<!--[!-->` / `<!--[?-->` opens
 * and `<!--]-->` closes (svelte constants HYDRATION_START… and HYDRATION_END). So the open markers are found
 * by walking head's DIRECT children while tracking bracket depth: a comment whose data starts with `[`
 * is a block open (depth+1), `]` is a block close (depth−1), and at depth 0 a non-bracket, non-empty
 * comment is a head-block HASH open — confirmed when a depth-0 empty `<!---->` later closes its block.
 * That confirmation is what tells a real head marker from a lone third-party head comment (which has no
 * depth-0 empty close), so only genuine markers are removed; page/layout head blocks keep every rendered
 * element (their inert markers go), and element children are never descended into.
 */
export function neutralize_head_hydration_markers(): void {
	const head = typeof document !== 'undefined' ? document.head : null;
	if (!head) return;
	let depth = 0;
	let pending_open: Comment | null = null;
	const to_remove: Comment[] = [];
	for (let n = head.firstChild; n; n = n.nextSibling) {
		if (n.nodeType !== 8) continue;
		const data = (n as Comment).data;
		if (data[0] === BLOCK_OPEN) {
			depth++;
			continue;
		}
		if (data === BLOCK_CLOSE) {
			if (depth > 0) depth--;
			continue;
		}
		if (depth !== 0) continue;
		if (data === ANCHOR) {
			if (pending_open) {
				to_remove.push(pending_open);
				pending_open = null;
			}
		} else {
			pending_open = n as Comment;
		}
	}
	for (const m of to_remove) m.remove();
}

function repair_markup(region: HTMLElement, want: Element): void {
	if (align_to(region, want)) return;
	const nodes = Array.from(want.childNodes);
	const morph = boot_link()[L_MORPH];
	if (morph) morph(region, nodes, REPAIR_MORPH);
	else region.replaceChildren(...nodes);
}

/**
 * Does the live node SEQUENCE differ from the server's? Exactly what Svelte's walk reads: node
 * types, element tags, text and comment data, recursively — never attributes (a custom element
 * upgrading adds `tabindex`, `aria-*`, ids; the walk does not care, and neither does this).
 *
 * Asked BEFORE the first hydrate attempt, not after a failed one: Svelte's walk does not verify
 * tags, so on a shifted sequence it writes attributes onto whatever node sits at its cursor —
 * measured on a customer deploy, the login trigger's `id`/`class`/`text` landed on the dropdown's
 * wrapper `<div>` — and only throws further down. A repair that came after would put the text
 * nodes back and leave those attributes on the wrong elements (an unstyled dropdown). Repairing
 * first, the walk never runs on the edited sequence.
 */
export function sequence_differs(live: Node, want: Node): boolean {
	const a = live.childNodes;
	const b = want.childNodes;
	if (a.length !== b.length) return true;
	for (let i = 0; i < a.length; i++) {
		const x = a[i];
		const y = b[i];
		if (x.nodeType !== y.nodeType) return true;
		if (x.nodeType === 1) {
			if ((x as Element).tagName !== (y as Element).tagName) return true;
			if (walk_enters(x as Element) && sequence_differs(x, y)) return true;
		} else if (x.nodeValue !== y.nodeValue) return true;
	}
	return false;
}

function has_non_ws(s: string | null): boolean {
	if (!s) return false;
	for (let i = 0; i < s.length; i++) {
		const c = s.charCodeAt(i);
		if (c !== 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) return true;
	}
	return false;
}

function node_label(n: Node): string {
	if (n.nodeType === 1) return `<${(n as Element).tagName.toLowerCase()}>`;
	if (n.nodeType === 3) return has_non_ws(n.nodeValue) ? 'a text node' : 'whitespace';
	if (n.nodeType === 8) return 'a comment';
	return 'a node';
}

function culprit_hint(n: Node): string {
	if (n.nodeType !== 1) return '';
	const el = n as Element;
	const tag = el.tagName.toLowerCase();
	if (tag === 'style')
		return ' — an injected <style> (scoped CSS from a component/design-system runtime)';
	if (tag === 'template' && el.hasAttribute('shadowrootmode'))
		return ' — a declarative shadow-DOM template injected after SSR';
	for (const a of el.attributes)
		if (a.name.startsWith('sc-') || a.name === 's-id' || a.name === 'c-id' || a.name === 's-sn')
			return ' — scoped web-component hydration marks (sc-*, s-id, c-id) a component runtime stamped over the island';
	if (el.classList.contains('hydrated')) return ' — a web-component runtime marked it `hydrated`';
	return '';
}

function describe_divergence(live: Node, want: Node, where = 'the island'): string | null {
	const a = live.childNodes;
	const b = want.childNodes;
	if (a.length !== b.length) {
		const longer = a.length > b.length ? a : b;
		const shorter = a.length > b.length ? b : a;
		let i = 0;
		while (
			i < shorter.length &&
			longer[i].nodeType === shorter[i].nodeType &&
			(longer[i].nodeType !== 1 ||
				(longer[i] as Element).tagName === (shorter[i] as Element).tagName)
		)
			i++;
		const node = longer[i] ?? longer[longer.length - 1];
		if (a.length > b.length)
			return `${a.length - b.length} node(s) were inserted into ${where} — e.g. ${node_label(node)}${culprit_hint(node)}`;
		const ws = node.nodeType === 3 && !has_non_ws(node.nodeValue);
		return `${b.length - a.length} node(s) the server sent were removed from ${where} — e.g. ${node_label(node)}${ws ? ' (whitespace stripped by a DOM-normalizing pass)' : ''}`;
	}
	for (let i = 0; i < a.length; i++) {
		const x = a[i];
		const y = b[i];
		if (
			x.nodeType !== y.nodeType ||
			(x.nodeType === 1 && (x as Element).tagName !== (y as Element).tagName)
		)
			return `${where}: the server sent ${node_label(y)} but the browser had ${node_label(x)}${culprit_hint(x)}`;
		if (x.nodeType === 1) {
			if (!walk_enters(x as Element)) continue;
			const deeper = describe_divergence(x, y, node_label(x));
			if (deeper) return deeper;
		} else if (x.nodeValue !== y.nodeValue) {
			return `${where}: the text of ${node_label(y)} changed (a translator or text rewrite)`;
		}
	}
	return null;
}

let conflict: string | null = null;
function note_conflict(el: Element): void {
	conflict ??= node_label(el);
}

/** Put the island's light DOM back to the server's node sequence when it drifted while the island
 *  slept. Returns whether a repair was made and, in DEV / devtools, WHY it drifted (the first
 *  divergence, named before the repair rewrites the sequence). Called with the island's lakes LIFTED
 *  (lakes.ts): a lake's content is never part of the walk, and it may legitimately differ from the
 *  server copy by now (a live lake refreshes itself to the visitor before its host wakes) — so the
 *  copy's direct lakes are emptied the same way before the comparison, and the repair never touches
 *  them. */
export function repair_if_drifted(
	region: HTMLElement,
	ssr_html: string
): { repaired: boolean; reason: string | null; conflict: string | null } {
	const content = parse_own_html(ssr_html);
	const want = content.ownerDocument.createElement('ogygia-region');
	want.appendChild(content);
	if (!sequence_differs(region, want)) return { repaired: false, reason: null, conflict: null };
	const reason =
		import.meta.env.DEV || DEVTOOLS || HOOK_REGION_MISMATCHED
			? describe_divergence(region, want)
			: null;
	conflict = null;
	repair_markup(region, want);
	boot_link()[L_INIT_SHADOW_REGISTRIES](region);
	const met = conflict;
	conflict = null;
	return { repaired: true, reason, conflict: met };
}

type Focus = {
	host: Element;
	deep: Element;
	caret: readonly [number | null, number | null, 'forward' | 'backward' | 'none' | null] | null;
};

type Before = {
	els: ArrayLike<Element> & Iterable<Element>;
	focus: Focus | null;
	scrolled: [Element, number, number][];
	modal: Element[];
	saved: string[];
	ranged: Set<Element>;
	added: Map<Element, boolean> | null;
	attrs: AttrWas[];
	fields: Map<Element, Field>;
};

type AttrWas = readonly [ns: string | null, local: string, name: string, value: string];

type Field = readonly [value: string, on: boolean, half: boolean];

function field_of(el: Element): Field | null {
	const tag = el.localName;
	if (tag === 'input') {
		const input = el as HTMLInputElement;
		return [input.value, input.checked, input.indeterminate];
	}
	if (tag === 'textarea') return [(el as HTMLTextAreaElement).value, false, false];
	if (tag === 'option') return ['', (el as HTMLOptionElement).selected, false];
	if (tag === 'details' || tag === 'dialog') return ['', (el as HTMLDetailsElement).open, false];
	return null;
}

function before_of(region: HTMLElement): Before {
	const els = region.querySelectorAll('*');
	const saved: string[] = [];
	const fields = new Map<Element, Field>();
	for (const el of els) {
		saved.push(base_key(el));
		const field = field_of(el);
		if (field) fields.set(el, field);
	}
	const modal = MODAL_KNOWN ? Array.from(region.querySelectorAll('dialog:modal')) : [];
	const moved: [Element, number, number][] = [];
	for (const el of boot_link()[L_SCROLLED].list)
		if (el.isConnected && region.contains(el)) moved.push([el, el.scrollTop, el.scrollLeft]);
	const ranged = new Set<Element>();
	for (const host of region.querySelectorAll(`[${OG_HTML}]`))
		for (const el of host.children) if (!walk_enters(el)) ranged.add(el);
	return {
		els,
		focus: focus_in(region),
		scrolled: moved,
		modal,
		saved,
		ranged,
		added: added_in(region, els),
		attrs: attrs_of(region),
		fields
	};
}

function added_in(region: Element, els: Iterable<Element>): Map<Element, boolean> | null {
	const watch = boot_link()[L_SLEEP_WATCH];
	if (!watch?.watching(region)) return null;
	watch.take();
	const added = new Map<Element, boolean>();
	if (!watch.saw_added) return added;
	for (const el of els)
		if (watch.added.has(el)) added.set(el, true);
		else if (watch.renamed.has(el)) added.set(el, false);
	return added;
}

function focus_in(region: HTMLElement): Focus | null {
	const host = region.ownerDocument.activeElement;
	if (!host || host === region || !region.contains(host)) return null;
	let deep = host;
	while (deep.shadowRoot?.activeElement) deep = deep.shadowRoot.activeElement;
	const caret =
		deep instanceof HTMLInputElement || deep instanceof HTMLTextAreaElement
			? ([deep.selectionStart, deep.selectionEnd, deep.selectionDirection] as const)
			: null;
	return { host, deep, caret };
}

const editable = (el: Element): boolean => {
	const on = el.getAttribute('contenteditable');
	return on !== null && on !== 'false';
};

const whole = (el: Element): boolean => !walk_enters(el) || editable(el);

const NAMES: readonly string[] = ['id', 'name', 'type'];

const MODAL_KNOWN = typeof CSS !== 'undefined' && CSS.supports?.('selector(:modal)');

function base_key(el: Element): string {
	const tag = el.localName;
	let type = el.getAttribute('type')?.toLowerCase() ?? '';
	if (tag === 'input' && (type === '' || type === 'password')) type = 'text';
	return [tag, el.id, el.getAttribute('name'), type, value_of(el)].join('\u0000');
}

function value_of(el: Element): string | null {
	if (el.localName === 'option') return (el as HTMLOptionElement).value;
	return el.localName === 'input' ? el.getAttribute('value') : null;
}

type Keyed = { els: Element[]; keys: string[]; apart: Element[] };

function walked(
	list: Iterable<Element>,
	is_whole: (el: Element) => boolean,
	base: (el: Element, at: number) => string,
	added: Map<Element, boolean> | null = null
): Keyed {
	const els: Element[] = [];
	const keys: string[] = [];
	const apart: Element[] = [];
	let inside: Element | null = null;
	let away: Element | null = null;
	let at = -1;
	for (const el of list) {
		at++;
		if (away?.contains(el)) {
			apart.push(el);
			continue;
		}
		away = null;
		if (inside?.contains(el)) continue;
		const set_apart = added?.get(el);
		if (set_apart !== undefined) {
			if (set_apart) away = el;
			apart.push(el);
			continue;
		}
		const w = is_whole(el);
		inside = w ? el : null;
		els.push(el);
		keys.push(`${base(el, at)}\u0000${w}`);
	}
	return { els, keys, apart };
}

function groups(keys: readonly string[]): Map<string, number[]> {
	const by = new Map<string, number[]>();
	for (let i = 0; i < keys.length; i++) {
		const at = by.get(keys[i]);
		if (at) at.push(i);
		else by.set(keys[i], [i]);
	}
	return by;
}

function pair(live: Keyed, copy: Keyed, sure: boolean): Map<Element, Element> {
	const twin = new Map<Element, Element>();
	const to = groups(copy.keys);
	for (const [k, at] of groups(live.keys)) {
		const there = to.get(k);
		if (!there || there.length !== at.length || (!sure && at.length > 1)) continue;
		for (let x = 0; x < at.length; x++) twin.set(live.els[at[x]], copy.els[there[x]]);
	}
	return twin;
}

function holds_state(el: Element, was: Field | null = field_of(el)): boolean {
	if (was === null) return shadow_holds_state(el);
	const [value, on, half] = was;
	if (el instanceof HTMLInputElement) {
		if (el.type === 'file') return (el.files?.length ?? 0) > 0;
		if (el.type === 'checkbox' || el.type === 'radio') return on || half;
		return value !== '';
	}
	if (el instanceof HTMLTextAreaElement) return value !== '';
	return on;
}

function shadow_holds_state(el: Element): boolean {
	const root = el.shadowRoot;
	if (!root) return false;
	for (const inner of root.querySelectorAll('*')) if (holds_state(inner)) return true;
	return false;
}

function named(el: Element): string {
	const name = el.getAttribute('name');
	if (el.id) return `${el.localName}#${el.id}`;
	return name === null ? el.localName : `${el.localName}[name="${name}"]`;
}

function put_back(region: HTMLElement, ssr_html: string, before: Before): string[] {
	const fresh = region.ownerDocument.adoptNode(parse_own_html(ssr_html));
	const held = (el: Element) => before.ranged.has(el) || whole(el);
	const by_hand = new Set<string>();
	for (let at = 0; at < before.els.length; at++)
		if (slots_by_hand(before.els[at])) by_hand.add(before.saved[at]);
	const live = walked(
		before.els,
		(el) => held(el) || slots_by_hand(el),
		(_, at) => before.saved[at],
		before.added
	);
	const copy = walked(
		fresh.querySelectorAll('*'),
		(el) => whole(el) || (by_hand.size > 0 && by_hand.has(base_key(el))),
		(el) => base_key(el)
	);
	const kept = (el: Element) => held(el) || own_root(el);
	const twin = pair(live, copy, before.added !== null);
	const lost = new Set<string>();
	for (const el of live.els) {
		const to = twin.get(el);
		if (!to) {
			if (holds_state(el, before.fields.get(el)) || kept(el)) lost.add(named(el));
		} else if (held(el)) {
			for (const name of NAMES) {
				const was = to.getAttribute(name);
				if (was === null) el.removeAttribute(name);
				else if (el.getAttribute(name) !== was) el.setAttribute(name, was);
			}
			to.replaceWith(el);
		} else if (own_root(el)) {
			attrs_back(el, attrs_of(to));
			if (!slots_by_hand(el)) el.replaceChildren(...to.childNodes);
			to.replaceWith(el);
		} else {
			carry_value(el, to, before.fields.get(el) ?? field_of(el));
			if (shadow_holds_state(el)) lost.add(named(el));
		}
	}
	for (const el of live.apart)
		if (holds_state(el, before.fields.get(el)) || kept(el)) lost.add(named(el));
	region.replaceChildren(fresh);
	attrs_back(region, before.attrs);
	boot_link()[L_INIT_SHADOW_REGISTRIES](region);
	for (const el of before.modal) {
		const dialog = (twin.get(el) ?? el) as HTMLDialogElement;
		if (!dialog.isConnected) continue;
		dialog.removeAttribute('open');
		dialog.showModal();
	}
	for (const [el, top, left] of before.scrolled) {
		const now = twin.get(el) ?? el;
		now.scrollTop = top;
		now.scrollLeft = left;
	}
	const focus = before.focus;
	if (!focus) return [...lost];
	const target = focus.deep !== focus.host ? focus.deep : (twin.get(focus.host) ?? focus.host);
	if ((target instanceof HTMLElement || target instanceof SVGElement) && target.isConnected) {
		target.focus({ preventScroll: true });
		const caret = focus.caret;
		if (caret && caret[0] !== null && 'setSelectionRange' in target)
			(target as HTMLInputElement).setSelectionRange(caret[0], caret[1], caret[2] ?? undefined);
	}
	return [...lost];
}

function own_root(el: Element): boolean {
	return el.shadowRoot !== null && customElements.get(el.localName) === undefined;
}

function slots_by_hand(el: Element): boolean {
	return own_root(el) && el.shadowRoot!.slotAssignment === 'manual';
}

function attrs_of(el: Element): AttrWas[] {
	const attrs: AttrWas[] = [];
	for (const a of el.attributes) attrs.push([a.namespaceURI, a.localName, a.name, a.value]);
	return attrs;
}

function attrs_back(el: Element, attrs: readonly AttrWas[]): void {
	for (const now of Array.from(el.attributes))
		if (!attrs.some(([ns, local]) => ns === now.namespaceURI && local === now.localName))
			el.removeAttributeNode(now);
	for (const [ns, local, name, value] of attrs)
		if (el.getAttributeNS(ns, local) !== value) el.setAttributeNS(ns, name, value);
}

function carry_value(live: Element, copy: Element, was: Field | null): void {
	if (was === null) return;
	const [value, on, half] = was;
	if (live instanceof HTMLInputElement) {
		const input = copy as HTMLInputElement;
		if (live.type === 'file') input.files = live.files;
		else if (live.type === 'checkbox' || live.type === 'radio') {
			input.checked = on;
			input.indeterminate = half;
		} else input.value = value;
	} else if (live instanceof HTMLTextAreaElement) (copy as HTMLTextAreaElement).value = value;
	else if (live.localName === 'option') (copy as HTMLOptionElement).selected = on;
	else if (live instanceof HTMLDetailsElement) (copy as HTMLDetailsElement).open = on;
	else if (live instanceof HTMLDialogElement) (copy as HTMLDialogElement).open = on;
}

function align_to(live: Element, want: Element | DocumentFragment): boolean {
	const live_elements = element_children(live);
	const want_elements = element_children(want);
	if (live_elements.length !== want_elements.length) return false;
	for (let i = 0; i < live_elements.length; i++) {
		if (live_elements[i].tagName !== want_elements[i].tagName) return false;
	}
	for (let i = 0; i < live_elements.length; i++) {
		const child = live_elements[i];
		if (!walk_enters(child)) continue;
		if (!align_to(child, want_elements[i])) {
			if (is_self_owned(child)) note_conflict(child);
			const morph = boot_link()[L_MORPH];
			if (morph) morph(child, Array.from(want_elements[i].childNodes), REPAIR_MORPH);
			else set_own_inner_html(child, (want_elements[i] as Element).innerHTML);
		}
	}
	for (const node of Array.from(live.childNodes)) if (node.nodeType !== 1) node.remove();
	let next = 0;
	for (const node of Array.from(want.childNodes)) {
		if (node.nodeType === 1) {
			next++;
			continue;
		}
		const before = live_elements[next] ?? null;
		live.insertBefore(node.cloneNode(true), before);
	}
	return true;
}

function element_children(node: Node): Element[] {
	const out: Element[] = [];
	for (const child of node.childNodes) if (child.nodeType === 1) out.push(child as Element);
	return out;
}

const SVELTE_FAILED_TO_HYDRATE = 'Failed to hydrate';
function quietly<T>(fn: () => T, kept: unknown[]): T {
	const warn = console.warn;
	console.warn = (...args: unknown[]) => {
		if (typeof args[0] === 'string' && args[0].startsWith(SVELTE_FAILED_TO_HYDRATE)) {
			kept.push(args[1]);
			return;
		}
		warn.apply(console, args);
	};
	try {
		return fn();
	} finally {
		console.warn = warn;
	}
}

/** Is this entry another build's (fragment federation): absolute, different origin. */
export function is_foreign_entry(entry: string): boolean {
	return (
		boot_link()[L_ABSOLUTE_URL_SCHEME].test(entry) && new URL(entry).origin !== location.origin
	);
}

let cached_wire: WireCodec['resolve'] | null | undefined;
let cached_revivers: Record<string, (d: never) => unknown> | undefined;
function region_prop_revivers(): Record<string, (d: never) => unknown> | undefined {
	const resolve: WireCodec['resolve'] | null = wire_on
		? wire.resolve
		: (boot_link()[L_WIRE_CODEC]()?.resolve ?? null);
	if (resolve === cached_wire) return cached_revivers;
	cached_wire = resolve;
	cached_revivers = resolve
		? { [REF_WIRE_KEY]: (d: never) => resolve(d, true) }
		: {
				OgygiaRef: () => {
					throw new Error(
						'wired prop but no wire feature in this build — ogygia detection bug, please report'
					);
				}
			};
	return cached_revivers;
}

/** A KEPT region reads the props of its incoming twin (`next`, the new page's copy): the ids they
 *  resolve are the kept region's from now on (R3 ownership), so its removal on a later navigation
 *  disposes them. `sidecar` is the twin's props sidecar, found while the twin was in its document. */
export function absorb_region_props(
	region: Element,
	sidecar: HTMLScriptElement | null
): Record<string, unknown> {
	return capture_region_ids(region, () => read_region_props(region, false, sidecar));
}

/**
 * Parse a region's `<script data-ogygia-props>` sidecar (keyed at the end of the body, or adjacent —
 * runtime/sidecar.ts). Uses the client reviver (`remember: true`) so a named/shared transportable
 * reunites with its live instance. Returns `{}` when there is no props sidecar.
 */
export function read_region_props(
	region: Element,
	foreign = false,
	sidecar: HTMLScriptElement | null = props_sidecar_of(region)
): Record<string, unknown> {
	if (!sidecar) return {};
	const base = foreign ? foreign_region_prop_revivers() : region_prop_revivers();
	const doc = sidecar.ownerDocument;
	const revivers =
		foreign || !page_on
			? base
			: { ...base, [SEED_REF_KEY]: seed_ref_reviver(() => page.seed_data_of(doc)) };
	return parse_sidecar_text(sidecar, revivers) as Record<string, unknown>;
}

class PropMutationGuard {
	readonly #warned = say();

	#warn(entry: string, prop_path: string) {
		this.#warned.once(`${entry}${prop_path}`, () =>
			warn('prop_mutation', { prop: prop_path, entry })
		);
	}

	#guard_map(map: Map<unknown, unknown>, entry: string, prop_path: string) {
		const mutators = new Set(['set', 'delete', 'clear']);
		return new Proxy(map, {
			get: (target, prop) => {
				const value = Reflect.get(target, prop);
				if (typeof value !== 'function') return value;
				if (typeof prop === 'string' && mutators.has(prop)) {
					return (...args: unknown[]) => {
						this.#warn(entry, `${prop_path}.${prop}()`);
						return (value as (...a: unknown[]) => unknown).apply(target, args);
					};
				}
				return (value as (...a: unknown[]) => unknown).bind(target);
			}
		});
	}

	#guard_set(set: Set<unknown>, entry: string, prop_path: string) {
		const mutators = new Set(['add', 'delete', 'clear']);
		return new Proxy(set, {
			get: (target, prop) => {
				const value = Reflect.get(target, prop);
				if (typeof value !== 'function') return value;
				if (typeof prop === 'string' && mutators.has(prop)) {
					return (...args: unknown[]) => {
						this.#warn(entry, `${prop_path}.${prop}()`);
						return (value as (...a: unknown[]) => unknown).apply(target, args);
					};
				}
				return (value as (...a: unknown[]) => unknown).bind(target);
			}
		});
	}

	#guard_value(value: unknown, entry: string, prop_path: string): unknown {
		if (value === null || typeof value !== 'object') return value;
		if (value instanceof Map)
			return this.#guard_map(value as Map<unknown, unknown>, entry, prop_path);
		if (value instanceof Set) return this.#guard_set(value as Set<unknown>, entry, prop_path);
		const proto = Object.getPrototypeOf(value);
		if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value;
		return new Proxy(value as Record<string | symbol, unknown>, {
			get: (target, prop, receiver) => {
				const child = Reflect.get(target, prop, receiver);
				if (typeof prop === 'symbol') return child;
				return this.#guard_value(
					child,
					entry,
					prop_path ? `${prop_path}.${String(prop)}` : String(prop)
				);
			},
			set: (target, prop, next, receiver) => {
				if (typeof prop !== 'symbol') {
					this.#warn(entry, prop_path ? `${prop_path}.${String(prop)}` : String(prop));
				}
				return Reflect.set(target, prop, next, receiver);
			},
			deleteProperty: (target, prop) => {
				if (typeof prop !== 'symbol') {
					this.#warn(entry, prop_path ? `${prop_path}.${String(prop)}` : String(prop));
				}
				return Reflect.deleteProperty(target, prop);
			},
			defineProperty: (target, prop, descriptor) => {
				if (typeof prop !== 'symbol') {
					this.#warn(entry, prop_path ? `${prop_path}.${String(prop)}` : String(prop));
				}
				return Reflect.defineProperty(target, prop, descriptor);
			}
		});
	}

	wrap(props: Record<string, unknown>, entry: string): Record<string, unknown> {
		return this.#guard_value(props, entry, '') as Record<string, unknown>;
	}
}

const dev_guard = import.meta.env?.DEV ? new PropMutationGuard() : null;
const prop_guard = {
	wrap: (props: Record<string, unknown>, entry: string): Record<string, unknown> =>
		dev_guard ? dev_guard.wrap(props, entry) : props
};

// oxlint-disable-next-line ogygia/no-silent-failures -- unmount's promise is its outros ending; it never rejects
const unmount_app = (app: unknown) => void unmount(app as Record<string, unknown>);

function handle(
	app: unknown,
	dispose_with: (app: unknown) => void,
	push: ((props: Record<string, unknown>) => void) | null
): IslandHandle {
	const h: IslandHandle = {
		dispose() {
			try {
				dispose_with(app);
			} catch (error) {
				report_thrown(error);
			}
		}
	};
	if (push) h.set_props = push;
	return h;
}

function guarded_push(pushed: PushableProps, entry: string) {
	return (props: Record<string, unknown>) => pushed.push(prop_guard.wrap(props, entry));
}

function foreign_hydrate_call(
	region: HTMLElement,
	entry: string,
	mod: IslandModule,
	props: Record<string, unknown>,
	pushable: boolean,
	options: { recover?: boolean; context?: Map<string | symbol, unknown> } | undefined
): IslandHandle {
	let push: ((props: Record<string, unknown>) => void) | null = null;
	const take = pushable ? { pushable: (p: typeof push) => void (push = p) } : undefined;
	set_foreign_hydrate({ origin: new URL(entry).origin, entry });
	try {
		const app = mod.__og_hydrate!(
			region,
			props,
			take || options ? { ...options, ...take } : undefined
		);
		return handle(app, mod.__og_unmount ?? (() => {}), push);
	} finally {
		set_foreign_hydrate(null);
	}
}

/**
 * THE island hydrate step — synchronous from here on (the element already awaited the module and
 * its scheduler turn): seeds, props, envelope, `hydrate()` through the provider, lake restore,
 * the mutation detector. Returns the handle, or `null` when the island is not ours to hydrate (a
 * Kit-hydrated page — marked `data-kit-hydrated`). Throws on a failed hydrate; the element reports.
 */
export function hydrate_island(
	region: HTMLElement,
	entry: string,
	mod: IslandModule,
	ssr_html: string | null = null,
	touched = true,
	failed: ((error: unknown) => void) | null = null
): IslandHandle | null {
	seed_remote_once();
	seed_page_once();
	const Component = mod.default;
	const catcher = new RenderCatcher(entry, failed);
	let in_root = false;

	const foreign = is_foreign_entry(entry);

	const props = capture_region_ids(region, () => read_region_props(region, foreign));

	if (KIT_PAGES && kit_hydrates_page() && !boot_link()[L_OURS_ON_KIT_DOCUMENT](region)) {
		region.setAttribute('data-kit-hydrated', '');
		if (import.meta.env.DEV) {
			warn('island_on_kit_page', { entry });
		}
		return null;
	}

	if (head_on && !(KIT_PAGES && kit_hydrates_page()) && !head_markers_neutralized) {
		head_markers_neutralized = true;
		neutralize_head_hydration_markers();
	}

	if (
		import.meta.env.DEV &&
		!boot_link()[L_IS_DEFERRED](region) &&
		boot_link()[L_REGION_SSR_TRUNCATED]?.(region)
	) {
		warn('island_block_in_inline', { entry });
	}

	let head_mark: HeadMark | null = null;
	let held: HeldLake[] | null = boot_link()[L_LAKE_HOLD]?.(region) ?? null;
	const drift =
		ssr_html !== null && touched && region.isConnected
			? repair_if_drifted(region, ssr_html)
			: { repaired: false, reason: null, conflict: null };
	const repaired = drift.repaired;
	try {
		head_mark = !head_on || (KIT_PAGES && kit_hydrates_page()) ? null : head!.mark_head();
		if (!region.isConnected) return null;
		const before = ssr_html !== null ? before_of(region) : null;
		const had_html = region.firstChild !== null;
		unmark_html_ranges(region);
		const ssr_children = Array.from(region.children);

		const foreign_delegate = foreign && typeof mod.__og_hydrate === 'function';

		const wrapped = foreign ? props : prop_guard.wrap(props, entry);
		const keep = region.hasAttribute(OGYGIA_KEEP) && live_on;
		if (keep && import.meta.env.DEV && !document.querySelector('meta[name="ogygia-router"]')) {
			warn('keep_without_router', { entry, key: region.getAttribute(OGYGIA_KEEP) || '' });
		}

		const attempt = (recover: boolean): IslandHandle => {
			if (!boot_link()[L_IS_DEFERRED](region) && !foreign_delegate) ensure_envelope(region);
			set_current_region(region);
			try {
				const provided_ctx = capture_region_ids(region, () =>
					context_on ? context.collect_provided_context(region) : undefined
				);
				if (foreign_delegate) {
					const strict = recover ? undefined : { recover: false };
					const options = provided_ctx ? { ...strict, context: provided_ctx } : strict;
					return foreign_hydrate_call(region, entry, mod, wrapped, keep, options);
				}
				const recovery = recover ? {} : { recover: false as const };
				const pushed = keep ? new (live as unknown as SourceLive).PushableProps(wrapped) : null;
				if (!in_root) root_markers(region);
				in_root = true;
				const app = hydrate(RegionRoot, {
					target: region,
					props: rooted(Component, pushed ? pushed.props : wrapped, catcher),
					context: nested_context(provided_ctx, region),
					...recovery
				});
				return handle(app, unmount_app, pushed && guarded_push(pushed, entry));
			} finally {
				set_current_region(null);
				set_foreign_hydrate(null);
			}
		};

		let out: IslandHandle;
		let healed = false;
		let strict_error: unknown = null;
		const after_hydrate = after_region_hydrate(region);
		const tab = globalThis as Record<symbol, FailedReads | undefined>;
		const read_before = tab[FAILED_READS];
		const kept: unknown[] = [];
		try {
			try {
				out = quietly(() => attempt(false), kept);
				healed = repaired;
			} catch (err) {
				const reads = tab[FAILED_READS];
				if (reads && reads !== read_before && kept.includes(reads.last)) {
					for (const own of kept)
						if (own !== reads.last)
							console.error(
								'%s',
								`${new OgygiaError('island_hydrate_failed', { entry }).message}\n${String(own)}`,
								own
							);
					throw reads.last;
				}
				strict_error = err;
				out = attempt(true);
			}
		} catch (error) {
			if (ssr_html !== null && before !== null) {
				const lakes = held;
				held = null;
				try {
					const lost = put_back(region, ssr_html, before);
					if (lost.length)
						warn('island_not_put_back', { entry, why: 'unpaired', lost: lost.join(', ') });
				} catch (broke) {
					warn('island_not_put_back', { entry, why: 'broke' }, broke);
				}
				try {
					if (lakes) boot_link()[L_LAKE_RELEASE]?.(region, lakes);
				} catch (broke) {
					warn('island_not_put_back', { entry, why: 'broke' }, broke);
				}
			} else if (ssr_html === null && had_html)
				warn('island_not_put_back', { entry, why: 'no-copy' });
			throw error;
		}
		catcher.mounted();
		out.mount_failure = () => catcher.mount_failure();
		out.woke = () => catcher.woke();
		after_hydrate?.();
		if (healed) {
			region.setAttribute(OG_HEALED, drift.reason || '');
			if (DEVTOOLS)
				dt_emit({
					domain: 'runtime',
					name: 'region.hydrate.healed',
					entry,
					fp: region.getAttribute(OG_FP) || undefined,
					reason: drift.reason || undefined
				});
			if (HOOK_REGION_MISMATCHED)
				hooks().regionMismatched!({
					el: region,
					kind: 'healed',
					...(drift.reason ? { reason: drift.reason } : {})
				});
			if (import.meta.env.DEV) warn('island_healed', { entry, drift: drift.reason });
		}
		if (drift.conflict) {
			if (DEVTOOLS)
				dt_emit({
					domain: 'runtime',
					name: 'region.hydrate.conflict',
					entry,
					fp: region.getAttribute(OG_FP) || undefined,
					reason: drift.conflict
				});
			if (HOOK_REGION_MISMATCHED)
				hooks().regionMismatched!({ el: region, kind: 'conflict', reason: drift.conflict });
			if (import.meta.env.DEV) warn('ownership_conflict', { element: drift.conflict }, entry);
		}

		const lakes = held;
		held = null;
		if (lakes) boot_link()[L_LAKE_RELEASE]?.(region, lakes);

		if (!region.isConnected) {
			out.dispose();
			return null;
		}

		if (ssr_children.length > 0 && !ssr_children.some((el) => region.contains(el))) {
			region.setAttribute(OG_RECOVERED, drift.reason || '');
			if (DEVTOOLS)
				dt_emit({
					domain: 'runtime',
					name: 'region.hydrate.recovered',
					entry,
					fp: region.getAttribute(OG_FP) || undefined,
					reason: drift.reason || undefined
				});
			if (HOOK_REGION_MISMATCHED)
				hooks().regionMismatched!({
					el: region,
					kind: 'recovered',
					...(drift.reason ? { reason: drift.reason } : {})
				});
			let strict: string | null = null;
			if (strict_error !== null)
				strict = strict_error instanceof Error ? strict_error.message : String(strict_error);
			warn('hydration_discarded', { entry, drift: drift.reason, strict });
		}

		if (head_mark) head!.record_island_head(boot_link()[L_RUNTIME_SESSION], head_mark);
		return out;
	} finally {
		head_mark?.stop();
		if (held) boot_link()[L_LAKE_RELEASE]?.(region, held);
	}
}

/**
 * Hydrate a live region's swapped-in HTML with pushable props, so a later tick reaches the mounted
 * island in place. Its HTML is svelte `render()`'s (the root anchor pair already there) — the
 * deferred swap's shape, so it is never wrapped again. `null` when the live feature is absent.
 */
export function hydrate_live(
	region: HTMLElement,
	entry: string,
	mod: IslandModule,
	props: Record<string, unknown>,
	failed: ((error: unknown) => void) | null = null
): IslandHandle | null {
	seed_remote_once();
	seed_page_once();
	if (!live_on) {
		if (import.meta.env.DEV) {
			warn('live_feature_missing');
		}
		return null;
	}
	const provided_ctx = capture_region_ids(region, () =>
		context_on ? context.collect_provided_context(region) : undefined
	);
	const after_hydrate = after_region_hydrate(region);
	set_current_region(region);
	let out: IslandHandle;
	try {
		if (is_foreign_entry(entry) && typeof mod.__og_hydrate === 'function') {
			const options = provided_ctx ? { context: provided_ctx } : undefined;
			out = foreign_hydrate_call(region, entry, mod, props, true, options);
		} else {
			const pushed = new (live as unknown as SourceLive).PushableProps(
				prop_guard.wrap(props, entry)
			);
			const catcher = new RenderCatcher(entry, failed);
			root_markers(region);
			const app = hydrate(RegionRoot, {
				target: region,
				props: rooted(mod.default, pushed.props, catcher),
				context: nested_context(provided_ctx, region)
			});
			catcher.mounted();
			flushSync();
			out = handle(app, unmount_app, guarded_push(pushed, entry));
			out.mount_failure = () => catcher.mount_failure();
			out.woke = () => catcher.woke();
		}
	} finally {
		set_current_region(null);
	}
	after_hydrate?.();
	return out;
}

/** Waits on `el`'s wake visit (the region element's `#hydrate` turn): `STALE` once the visit is
 *  over or the element left the page. */
export type WakeTurn = { wait<T>(work: PromiseLike<T> | T): Promise<Fresh<T> | Stale> };

/** When a wake reached each of its points, for the region element's hooks (`regionHydrated`,
 *  `regionFailed`). */
export type WakeTimes = { t0: number; loaded: number; turn: number | undefined };

const SNIPPET_BOOTS = Symbol.for('ogygia.snippet-boots');
const SNIPPET_BOOT_CAP_MS = 10_000;
const nothing = (): void => {};

/** The Kit page's thread an island on a Kit-hydrated document waits for, or null. */
export function kit_page_wait(el: Element, visit: Life): Promise<unknown> | null {
	if (!KIT_PAGES || !kit_hydrates_page() || !boot_link()[L_OURS_ON_KIT_DOCUMENT](el)) return null;
	return kit_page_thread(visit.signal);
}

async function snippets_settled(region: Element, visit: Life): Promise<void> {
	const host = region as Element & { [SNIPPET_BOOTS]?: Promise<unknown>[] };
	const wait = visit.child();
	const cap = new Promise<void>((r) => wait.defer(r));
	wait.close_after(SNIPPET_BOOT_CAP_MS);
	try {
		for (
			let batch = host[SNIPPET_BOOTS];
			batch?.length && !wait.closed;
			batch = host[SNIPPET_BOOTS]
		) {
			host[SNIPPET_BOOTS] = [];
			await Promise.race([Promise.allSettled(batch), cap]);
			await Promise.resolve(); // (their effects, and the snippets they render, register)
		}
	} finally {
		wait.close();
		delete host[SNIPPET_BOOTS];
	}
}

/** What an island's wake ({@link wake_island}) reaches in the boot: the region element's visitor
 *  replay, island and server copy, and the boot helpers of the wake. The element hands it in. */
export type WakeLink = {
	visitor: (el: Element) => Promise<unknown> | null;
	app: (el: Element) => IslandHandle | null;
	ssr_html: (el: Element) => string | null;
	/** The island is in (or the hydrate step gave none): the element holds it, and lets its server
	 *  copy and its sleep watch go. */
	hydrated: (el: Element, app: IslandHandle | null) => void;
	use_code_sheets: typeof import('./region-sheets.ts').use_code_sheets;
	hydrate_turn: typeof import('./schedule.ts').hydrate_turn;
	region_changed: typeof import('./drift-watch.ts').region_changed;
	/** Dev: a Svelte hydration warning raised from here on is this island's. */
	hydrating: (el: Element) => void;
	/** Rules: the island mounted. */
	mounted: (el: Element) => void;
	/** Its first effects threw as it mounted: the element lets the island go (the wake then fails). */
	taken_down: (el: Element) => void;
	/** A render after it woke threw (its line said already): the element takes the island down and
	 *  tells the hooks and devtools, as a failed wake does. */
	render_failed: (el: Element, error: unknown) => void;
};

/**
 * An island's wake, once its module and this core are in (the region element's `#hydrate` loads
 * them, and handles what fails): its stylesheets, the Kit page, the seeds, the visitor's replay and
 * its scheduler turn, then the hydrate step and what follows it. It reaches the element's state
 * through `link`, which the element hands in. A wait gone `STALE` ends it quietly.
 */
export async function wake_island(
	el: HTMLElement,
	entry: string,
	mod: IslandModule,
	visit: Life,
	turn: WakeTurn,
	times: WakeTimes,
	link: WakeLink
): Promise<void> {
	link.use_code_sheets(el, mod);
	$await(turn.wait(kit_page_wait(el, visit)));
	// The page's seeds parse now, BEFORE the turn: data arriving is not the hydrate step. The
	// first island parses the seed once (700 KB on a large CMS page), and inside its turn that
	// parse plus the hydrate made one long task. (The step calls these again: a no-op by then.)
	seed_remote_once();
	seed_page_once();
	// A visitor woke it (or reached it while it loaded): what replays their input is in before
	// the island is live, so the input lands AT wake. Live first, the replay came in later over
	// a slow network, beside the visitor's next click (#260). A visitor who came while it waited
	// for its turn: their replay too, and a turn after it.
	let visitor: Promise<unknown> | null;
	do {
		visitor = link.visitor(el);
		// (a replay that failed says so itself)
		if (visitor) $await(turn.wait(visitor.catch(nothing)));
		$await(turn.wait(link.hydrate_turn(el)));
		if (link.app(el)) return;
	} while (link.visitor(el) !== visitor);
	times.turn = clock.mono();
	const ssr_html = link.ssr_html(el);
	// Was the island touched while it slept (runtime/drift-watch.ts)? Read HERE, before the
	// hydrate step edits it (lakes lifted): an untouched island skips the parse-and-compare.
	const touched = ssr_html === null || link.region_changed(el);
	// (dev: a Svelte hydration warning raised in this step is this island's)
	link.hydrating(el);
	const app = hydrate_island(el, entry, mod, ssr_html, touched, (error) =>
		link.render_failed(el, error)
	);
	link.hydrated(el, app);
	if (!app) return;
	link.mounted(el);
	const t_done = clock.mono();
	// (Svelte's `hydrate()` runs `$effect` and onMount in a microtask it queued during the call; one
	// awaited now runs after it — mounted means they ran)
	await Promise.resolve();
	const t_mounted = clock.mono();
	$await(turn.wait(snippets_settled(el, visit)));
	const failed = app.mount_failure?.();
	if (failed) {
		link.taken_down(el);
		throw failed.error;
	}
	if (!link.app(el)) return;
	el.setAttribute('data-hydrated', '');
	if (HOOK_REGION_HYDRATED)
		hooks().regionHydrated!({
			el,
			t0: times.t0,
			tLoaded: times.loaded,
			tTurn: times.turn,
			tDone: t_done,
			ssrHtml: ssr_html
		});
	if (DEVTOOLS)
		dt_emit({
			domain: 'runtime',
			name: 'region.hydrate.done',
			entry: el.getAttribute('entry') || undefined,
			fp: el.getAttribute(OG_FP) || undefined,
			ms: t_mounted - times.t0
		});
	el.dispatchEvent(new CustomEvent('ogygia:hydrated', { bubbles: true }));
}
