/**
 * The head blocks islands write: what an island's hydrate step put in `<head>`, and the page's
 * server copies of it, retired once the island's own are live. Who owns which head node is the
 * session's (./session.ts `RuntimeSession`: `page_head`, `island_head`); this module reads and
 * edits the head, and only the lazy chunks that do that import it (the hydrate core after an
 * island's hydrate step, router-nav after a navigation's head merge), so no boot carries it.
 *
 * @internal
 * @packageDocumentation
 */
import type { RuntimeSession } from './session.ts';
import { ANCHOR, BLOCK_CLOSE, BLOCK_OPEN } from './svelte-markers.ts';

const STYLESHEET_REL_RE = /(?:^|\s)stylesheet(?:\s|$)/i;

/** The session's record of who owns the head's nodes. */
export type HeadOwners = Pick<RuntimeSession, 'page_head' | 'island_head'>;

// @why Svelte's compiled client template trims the text the server wrote as the source has it (test: test/browser/island-head-order.test.ts › a style written over several lines in an island's head is one copy once the island wakes (#1122))
function head_copy_key(el: Element): string {
	const key = `${el.localName}${Array.from(el.attributes, (a) => `\0${a.name}\0${a.value}`).join('')}`;
	return el.childElementCount === 0
		? `${key}\0\0t${(el.textContent ?? '').trim()}`
		: `${key}\0\0h${el.innerHTML}`;
}

/** What one island's hydrate step put in `<head>` ({@link mark_head}). */
export interface HeadMark {
	/** The head's elements now that were not its children when the mark was made, in head order. */
	added(): Element[];
	/** The same, every node (an island's head block is its elements and Svelte's text anchor). */
	nodes(): Node[];
	/** Stop noting (a step that ended without a record). */
	stop(): void;
}

function added_children(head: Element, records: MutationRecord[]): Node[] {
	const was_child = new Map<Node, boolean>();
	for (const r of records) {
		for (const n of r.removedNodes) if (!was_child.has(n)) was_child.set(n, true);
		for (const n of r.addedNodes) if (!was_child.has(n)) was_child.set(n, false);
	}
	const out: Node[] = [];
	for (const [n, was] of was_child) if (!was && n.parentNode === head) out.push(n);
	if (out.length > 1) out.sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1));
	return out;
}

function take_page_slot(nodes: Node[], own: Element[], page_head: WeakSet<Node>): void {
	const head = document.head;
	const first = nodes[0];
	const last = nodes[nodes.length - 1];
	const run = new Set(nodes);
	// @why Svelte removes a head block by walking from its first node to its last (test: test/browser/island-head-order.test.ts › a run another node stands inside stays where it is (Svelte removes a head block from its first node to its last))
	for (let n: Node | null = first; n !== last; n = n.nextSibling)
		if (n === null || !run.has(n)) return;
	const keys = new Set<string>();
	for (const el of own) keys.add(head_copy_key(el));
	for (const el of head.children) {
		if (run.has(el) || !page_head.has(el) || !keys.has(head_copy_key(el))) continue;
		for (const n of nodes) head.insertBefore(n, el);
		return;
	}
}

/**
 * Before an island's hydrate step: start noting what lands in `<head>`. A MutationObserver on the
 * head's own children, read synchronously when the step ends, so the record costs what the island
 * added, not the whole head (a copy of the head per island grew as islands × head). Without
 * MutationObserver: the head's elements, copied.
 */
export function mark_head(): HeadMark {
	const head = document.head;
	let taken: Node[] | null = null;
	let take: () => Node[];
	let stop = (): void => {};
	if (typeof MutationObserver === 'undefined') {
		const before = new Set<Node>(head.childNodes);
		take = () => Array.from(head.childNodes).filter((n) => !before.has(n));
	} else {
		const delivered: MutationRecord[] = [];
		// oxlint-disable-next-line ogygia/owned-effects -- the hydrate step's own: the mark it hands back disconnects it (`added`, `nodes`, `stop`)
		const watch = new MutationObserver((records) => delivered.push(...records));
		watch.observe(head, { childList: true });
		stop = () => watch.disconnect();
		take = () => {
			const records = delivered.concat(watch.takeRecords());
			watch.disconnect();
			return added_children(head, records);
		};
	}
	const nodes = (): Node[] => (taken ??= take());
	return {
		added: () => nodes().filter((n): n is Element => n.nodeType === 1),
		nodes,
		stop
	};
}

/** After an island's hydrate: the head elements it added (not there before the step, not
 *  page-owned) are that island's; they take the place of the page's copy of them, which is
 *  retired. */
export function record_island_head(s: HeadOwners, mark: HeadMark): void {
	const own: Element[] = [];
	for (const n of mark.added()) {
		if (!s.page_head.has(n)) {
			s.island_head.add(n);
			own.push(n);
		}
	}
	if (own.length === 0) return;
	take_page_slot(mark.nodes(), own, s.page_head);
	retire_page_head_copies(s);
}

/**
 * Remove every PAGE-owned head element that duplicates a live island-owned one ({@link head_copy_key}), and
 * the page's `<title>` once an island renders its own (the browser honours the first title, and
 * the island's is the reactive one). Runs after an island hydrates and after a navigation merge.
 */
export function retire_page_head_copies(s: HeadOwners): void {
	const live = new Set<string>();
	let island_title = false;
	for (const el of s.island_head) {
		if (!el.isConnected) {
			s.island_head.delete(el);
			continue;
		}
		live.add(head_copy_key(el));
		if (el.localName === 'title') island_title = true;
	}
	if (live.size === 0) return;
	for (const el of Array.from(document.head.children)) {
		if (!s.page_head.has(el)) continue;
		if (el.localName === 'link' && STYLESHEET_REL_RE.test(el.getAttribute('rel') ?? '')) continue;
		if ((island_title && el.localName === 'title') || live.has(head_copy_key(el))) el.remove();
	}
}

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
