import type { HeldLake } from './lakes.ts';

/** What a put-back carries over from the server nodes to their copies. */
type Carry = {
	kept: ReadonlySet<Node>;
	active: Element | null;
	focus: Element | null;
	swaps: [Node, Node][];
};

function carry_field(from: Element, to: Element): void {
	if (from instanceof HTMLInputElement) {
		const input = to as HTMLInputElement;
		if (from.type === 'file') {
			if (from.files?.length) input.files = from.files;
		} else if (input.value !== from.value) input.value = from.value;
		if (input.checked !== from.checked) input.checked = from.checked;
		input.indeterminate = from.indeterminate;
	} else if (from instanceof HTMLTextAreaElement) {
		const area = to as HTMLTextAreaElement;
		if (area.value !== from.value) area.value = from.value;
	} else if (from instanceof HTMLOptionElement) {
		const option = to as HTMLOptionElement;
		if (option.selected !== from.selected) option.selected = from.selected;
	}
}

function attach_shadow(from: ShadowRoot, to: Element): void {
	try {
		const root = to.attachShadow({ mode: 'open', delegatesFocus: from.delegatesFocus });
		root.append(...from.childNodes);
		root.adoptedStyleSheets = from.adoptedStyleSheets;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a defined custom element attached its own closed shadow root to the copy as it was made: that root is the element's to fill
	} catch {}
}

function carry(from: Node, to: Node, c: Carry): void {
	if (from.nodeType !== 1) return;
	if (c.kept.has(from)) {
		c.swaps.push([to, from]);
		return;
	}
	const was = from as Element;
	const now = to as Element;
	if (was === c.active) c.focus = now;
	carry_field(was, now);
	if (was.shadowRoot && !now.shadowRoot) attach_shadow(was.shadowRoot, now);
	for (let a = was.firstChild, b = now.firstChild; a && b; a = a.nextSibling, b = b.nextSibling)
		carry(a, b, c);
}

/**
 * Put a failed hydrate's region back to its server nodes, as copies: the nodes themselves were
 * walked by the hydrate, and keep the handlers it attached to them, so a click on them (or a held
 * click replayed onto them) would run the failed component's code. What the visitor did to them
 * comes over to each copy at the same place: typed values, ticks, chosen options and files, each
 * open shadow root's content, and the focus (`active`, read before the hydrate took the nodes out)
 * with its selection. The lakes it `held` (which the hydrate never adopts) go back as they are.
 */
export function put_back(
	region: Element,
	server: readonly Node[],
	held: readonly HeldLake[] | null,
	active: Element | null
): void {
	const kept = new Set<Node>();
	for (const h of held ?? []) kept.add(h.lake);
	const c: Carry = { kept, active, focus: null, swaps: [] };
	const copy = server.map((node) => {
		const to = node.cloneNode(true);
		carry(node, to, c);
		return to;
	});
	for (const [to, from] of c.swaps) {
		const at = copy.indexOf(to);
		if (at >= 0) copy[at] = from;
		else to.parentNode?.replaceChild(from, to);
	}
	region.replaceChildren(...copy);
	const focus = (c.focus ??
		(active && region.contains(active) && document.activeElement !== active
			? active
			: null)) as HTMLElement | null;
	if (!focus) return;
	focus.focus({ preventScroll: true });
	if (
		(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) &&
		active.selectionStart !== null &&
		active.selectionEnd !== null
	)
		(focus as HTMLInputElement).setSelectionRange(
			active.selectionStart,
			active.selectionEnd,
			active.selectionDirection ?? undefined
		);
}
