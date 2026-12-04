import type { HeldLake } from './lakes.ts';

type Carry = {
	kept: ReadonlySet<Node>;
	active: Element | null;
	focus: Element | null;
	swaps: [Node, Node][];
};

function carry_field(from: Element, to: Element): void {
	if (from instanceof HTMLInputElement) {
		if (from.type === 'file' && from.files?.length) (to as HTMLInputElement).files = from.files;
	} else if (from instanceof HTMLOptionElement) {
		const option = to as HTMLOptionElement;
		if (option.selected !== from.selected) option.selected = from.selected;
	}
}

function attach_shadow(from: ShadowRoot, to: Element): void {
	try {
		const root = to.attachShadow({
			mode: 'open',
			delegatesFocus: from.delegatesFocus,
			serializable: from.serializable,
			clonable: from.clonable,
			slotAssignment: from.slotAssignment
		});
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

/** The element that has the focus, inside open shadow roots too. */
export function focused(): Element | null {
	let at = document.activeElement;
	while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
	return at;
}

/** `node` is in `region`, or in an open shadow root of an element in it. */
function within(region: Element, node: Node): boolean {
	for (let at: Node | null = node; at !== null;) {
		if (region.contains(at)) return true;
		const root = at.getRootNode();
		at = root instanceof ShadowRoot ? root.host : null;
	}
	return false;
}

/**
 * Put a failed hydrate's region back to its server nodes, as copies:the nodes themselves were
 * walked by the hydrate, and keep the handlers it attached to them, so a click on them (or a held
 * click replayed onto them) would run the failed component's code. What the visitor did to them
 * comes over to each copy at the same place: typed values and ticks (half ticks too) with the copy
 * itself, chosen options and files, each open shadow root's content and options, and the focus
 * (`active`, inside an open shadow root too, read with {@link focused} before the hydrate's first
 * attempt, which can take the nodes out as it fails) with its selection. The lakes it `held` (which the hydrate never adopts) go back as
 * they are. A closed shadow root's content cannot be read, so its host comes back without it, and
 * an iframe in the markup loads again.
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
		(active && within(region, active) && focused() !== active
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
