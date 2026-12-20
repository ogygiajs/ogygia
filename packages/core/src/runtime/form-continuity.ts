import { createRun } from '@ogygia/machine';
import { lru } from '@ogygia/machine';
import { element_address, resolve_address } from './interaction.ts';
import { OGYGIA_NO_KEEP } from '../wire-markup.ts';
import { attribute_is } from '../attribute-is.ts';

const VALUE_SELECTOR = 'input, textarea, select';
const MAX_PAGES = 20;

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

type Kept = string | boolean | string[];

type FieldRec = {
	region: string;
	addr: number[];
	kind: string;
	kept: Kept;
};

const store = lru<string, FieldRec[]>({ name: 'form continuity', max: MAX_PAGES });

/** How long a page's restore window stays open for islands still waking. */
export const RESTORE_WINDOW_MS = 5000;

const restore_window = createRun(
	$machine<{ idle: {}; open: {} }>()({
		name: 'form-restore',
		initial: 'idle',
		steps: { idle: ['open'], open: ['idle'] },
		after: { open: { ms: RESTORE_WINDOW_MS, to: 'idle' } }
	})
);

function close_restore(): void {
	if (restore_window.$kind === 'open') restore_window.$go('idle');
}

const KEPT_KINDS =
	/^(TEXTAREA|SELECT|INPUT (text|search|email|url|tel|number|range|color|date|datetime-local|month|week|time|checkbox|radio)$)/;

const kind_of = (f: Field): string => `${f.tagName} ${f.type}`;

function selected_by_default(s: HTMLSelectElement): number {
	const options = s.options;
	let picked = -1;
	for (let i = 0; i < options.length; i++) if (options[i]!.defaultSelected) picked = i;
	if (picked >= 0 || s.size > 1) return picked;
	for (let i = 0; i < options.length; i++) if (!options[i]!.matches(':disabled')) return i;
	return -1;
}

function selection_changed(s: HTMLSelectElement): boolean {
	const options = s.options;
	if (!s.multiple) return s.selectedIndex !== selected_by_default(s);
	for (let i = 0; i < options.length; i++)
		if (options[i]!.selected !== options[i]!.defaultSelected) return true;
	return false;
}

function now(f: Field): Kept {
	if (f.tagName === 'SELECT')
		return [...(f as HTMLSelectElement).selectedOptions].map((o) => o.value);
	const box = f as HTMLInputElement;
	return box.type === 'checkbox' || box.type === 'radio' ? box.checked : box.value;
}

function changed_kept(f: Field): Kept | null {
	const box = f as HTMLInputElement;
	let changed: boolean;
	if (f.tagName === 'SELECT') changed = selection_changed(f as HTMLSelectElement);
	else if (box.type === 'checkbox' || box.type === 'radio')
		changed = box.checked !== box.defaultChecked;
	else changed = box.value !== box.defaultValue;
	return changed ? now(f) : null;
}

const written = new WeakMap<Field, string>();

function give_back(f: Field, kept: Kept): boolean {
	let changed = false;
	if (typeof kept === 'object') {
		for (const o of (f as HTMLSelectElement).options) {
			const want = kept.includes(o.value);
			if (o.selected === want) continue;
			o.selected = want;
			changed = true;
		}
	} else if (typeof kept === 'boolean') {
		const box = f as HTMLInputElement;
		changed = box.checked !== kept;
		box.checked = kept;
	} else if (f.value !== kept) {
		f.value = kept;
		changed = true;
	}
	written.set(f, JSON.stringify(now(f)));
	return changed;
}

const SECRET_AUTOFILL = /(^|\s)((off|current-password|new-password|one-time-code)(\s|$)|cc-)/;

function keepable(f: Field, kind: string): boolean {
	if (!KEPT_KINDS.test(kind) || f.closest(`[${OGYGIA_NO_KEEP}]`)) return false;
	const own = (f.getAttribute('autocomplete') ?? '').trim().toLowerCase();
	if (SECRET_AUTOFILL.test(own)) return false;
	const form = f.form;
	return own === 'on' || !form || !attribute_is(form, 'autocomplete', 'off');
}

function url_of(value: string | null): URL | null {
	if (!value) return null;
	try {
		return new URL(value, document.baseURI);
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL; the name goes without it
	} catch {
		return null;
	}
}

function region_kind(region: Element): string {
	const entry = url_of(region.getAttribute('entry'));
	const endpoint = url_of(region.getAttribute('endpoint'));
	return `${entry ? entry.pathname : ''} ${endpoint ? `${endpoint.pathname}?${endpoint.searchParams.get('id') ?? ''}` : ''}`;
}

function region_names(regions: Iterable<Element>): Map<Element, string> {
	const copies = new Map<string, number>();
	const names = new Map<Element, string>();
	for (const region of regions) {
		const signature = region_kind(region);
		const n = copies.get(signature) ?? 0;
		copies.set(signature, n + 1);
		names.set(region, `${n} ${signature}`);
	}
	return names;
}

/**
 * Snapshot changed island fields in `root` under `page`, the page's document key (path and query,
 * `document-address.ts` `document_key`). Call BEFORE the body is swapped out.
 */
export function snapshot_forms(root: ParentNode, page: string): void {
	close_restore();
	const recs: FieldRec[] = [];
	for (const [region, name] of region_names(root.querySelectorAll('ogygia-region'))) {
		for (const el of region.querySelectorAll(VALUE_SELECTOR)) {
			const f = el as Field;
			const kind = kind_of(f);
			if (!keepable(f, kind)) continue;
			const kept = changed_kept(f);
			if (kept === null) continue;
			const addr = element_address(region, el);
			if (!addr) continue;
			recs.push({ region: name, addr, kind, kept });
		}
	}
	if (recs.length) store.set(page, recs);
	else {
		store.delete(page);
	}
}

const touched = (f: Field): boolean =>
	(f.type === 'radio' && f.name
		? [
				...(f.getRootNode() as ParentNode).querySelectorAll<Field>(
					`[type=radio][name="${CSS.escape(f.name)}"]`
				)
			]
		: [f]
	).some(
		(g) =>
			g.form === f.form &&
			(written.has(g) ? written.get(g) !== JSON.stringify(now(g)) : changed_kept(g) !== null)
	);

function apply_region(region: Element, name: string, recs: FieldRec[]): void {
	const back: [Field, Kept][] = [];
	for (const r of recs) {
		const f = r.region === name ? (resolve_address(region, r.addr) as Field | null) : null;
		if (f && kind_of(f) === r.kind && keepable(f, r.kind) && !touched(f)) back.push([f, r.kept]);
	}
	for (const [f, kept] of back)
		if (give_back(f, kept))
			for (const type of ['input', 'change']) f.dispatchEvent(new Event(type, { bubbles: true }));
}

/**
 * Arm restoration for `page` (the document key of the page now on screen, where the navigation
 * landed) on the freshly-connected page. Restores already-hydrated islands immediately and hooks
 * `ogygia:hydrated` for those still waking, until the page is left or its restore window closes.
 * A field the visitor already changed from what the server sent keeps what they typed.
 * A radio keeps the visitor's pick when any radio of its group was changed.
 */
export function arm_form_restore(page: string): void {
	close_restore();
	const recs = store.get(page);
	if (!recs) return;
	const read_names = () => region_names(document.querySelectorAll('ogygia-region'));
	let names = read_names();

	for (const [region, name] of names)
		if (region.hasAttribute('data-hydrated')) apply_region(region, name, recs);

	const on_hydrated = (e: Event) => {
		const region = e.target;
		if (!(region instanceof Element) || region.localName !== 'ogygia-region') return;
		if (!names.has(region)) names = read_names();
		const name = names.get(region);
		if (name !== undefined) apply_region(region, name, recs);
	};
	const on_answer = () => (names = read_names());
	restore_window.$go('open');
	const open = restore_window.visit();
	open.listen(document, 'ogygia:hydrated', on_hydrated, true);
	open.listen(document, 'ogygia:server', on_answer, true);
}
