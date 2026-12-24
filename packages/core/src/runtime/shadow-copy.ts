import { warn } from '../messages/core.ts';
import { closed_root_lost, note_closed_host } from './closed-roots.ts';
import { page_hook, type PendingShadow } from '../page-globals.ts';

// @why the DOM's node constants by value, not `Node.*`: no DOM at import (test: test/morph-no-dom.test.ts › the morph loads under plain node with no DOM)
const ELEMENT = 1;
const FRAGMENT = 11;

/**
 * A deep copy of `node`, made in `doc`, that keeps every open shadow root under it, with its
 * children and adopted sheets: `cloneNode` keeps only a `clonable` one, and a declarative root is
 * not. The one copy of server HTML the runtime makes: the morph's, and a lake's kept copy and its
 * repaint.
 *
 * `placed`: the copy takes `node`'s place in the page. A root the restorer restored that still
 * waits then moves what it waits for to the copy (`__og_carry`), and a host whose closed root the
 * copy loses is reported. A copy kept aside leaves the wait with `node`; its copy of a root that
 * waits takes the sheets the root waits for. Every copy of a host whose closed root it loses is
 * noted, so a copy of that copy put in the page (a lake's remount) reports it too. A sheet a copy
 * made in another document cannot adopt (a page sheet, in the inert document an answer is parsed
 * in) is adopted by its next copy made in the page.
 */
export function copy_node(
	node: Node,
	placed: boolean,
	doc: Document = node.ownerDocument ?? document
): Node {
	const copy = doc.importNode(node, true);
	if (node.nodeType === ELEMENT) return carry_under(node as Element, copy as Element, placed);
	if (node.nodeType === FRAGMENT) carry_children(node as ParentNode, copy as ParentNode, placed);
	return copy;
}

const placed_copy = (node: Node): Node => copy_node(node, true);
/** The sheets a copy's root could not adopt in the document it was made in. */
const unadopted = new WeakMap<ShadowRoot, CSSStyleSheet[]>();

function carry_under(src: Element, dst: Element, placed: boolean): Element {
	if (import.meta.env.DEV && closed_root_lost(src)) {
		note_closed_host(dst);
		if (placed) warn('closed_shadow_root_lost', { element: `<${src.localName}>` });
	}
	const root = src.shadowRoot;
	if (root && root.mode === 'open' && !dst.shadowRoot)
		dst =
			(placed ? page_hook('__og_carry')?.(root, dst, placed_copy) : null) ??
			carry_shadow(root, dst, placed);
	carry_children(src, dst, placed);
	return dst;
}

function carry_children(src: ParentNode, dst: ParentNode, placed: boolean): void {
	for (
		let s = src.firstElementChild, d = dst.firstElementChild;
		s && d;
		s = s.nextElementSibling, d = d.nextElementSibling
	)
		d = carry_under(s, d, placed);
}

function carry_shadow(root: ShadowRoot, dst: Element, placed: boolean): Element {
	const copy = dst.attachShadow({ mode: 'open', delegatesFocus: root.delegatesFocus });
	for (const c of Array.from(root.childNodes))
		copy.appendChild(copy_node(c, placed, copy.ownerDocument));
	const sheets = [
		...(root.adoptedStyleSheets ?? []),
		...((root as PendingShadow).__og_pending?.sheets ?? []),
		...(unadopted.get(root) ?? [])
	];
	try {
		if (sheets.length) copy.adoptedStyleSheets = sheets;
	} catch {
		unadopted.set(copy, sheets);
	}
	return dst;
}
