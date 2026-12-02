import * as fsm from '@ogygia/machine';
import { lru } from '@ogygia/machine';
import { element_address, resolve_address } from './interaction.ts';
import { OGYGIA_NO_KEEP } from '../wire-markup.ts';

const VALUE_SELECTOR = 'input, textarea, select';
const MAX_PAGES = 20;

type FieldRec = {
	region: string;
	addr: number[];
	tag: string;
	value: string;
	checked: boolean | undefined;
};

const store = lru<string, FieldRec[]>({ name: 'form continuity', max: MAX_PAGES });

const RESTORE_WINDOW_MS = 5000;

const restore_window = fsm.createRun(
	$machine<{ idle: {}; open: {} }>()({
		name: 'form-restore',
		initial: 'idle',
		steps: { idle: ['open'], open: ['idle'] },
		after: { open: { ms: RESTORE_WINDOW_MS, to: 'idle' } }
	})
);

function close_restore(): void {
	if (restore_window.kind === 'open') restore_window.go('idle');
}

const is_checkable = (f: HTMLInputElement) => f.type === 'checkbox' || f.type === 'radio';

const SECRET_TYPES: ReadonlySet<string> = new Set(['password', 'hidden']);
const SECRET_AUTOFILL: ReadonlySet<string> = new Set([
	'off',
	'current-password',
	'new-password',
	'one-time-code'
]);

const AUTOFILL_FIELDS: ReadonlySet<string> = new Set(
	`on name honorific-prefix given-name additional-name family-name honorific-suffix nickname
	username organization-title organization street-address address-line1 address-line2
	address-line3 address-level4 address-level3 address-level2 address-level1 country
	country-name postal-code transaction-currency transaction-amount language bday bday-day
	bday-month bday-year sex url photo tel tel-country-code tel-national tel-area-code
	tel-local tel-local-prefix tel-local-suffix tel-extension email impp`.split(/\s+/)
);
const AUTOFILL_HINTS: ReadonlySet<string> = new Set(
	'shipping billing home work mobile fax pager'.split(' ')
);

function valid_autofill(tokens: string[]): boolean {
	const last = tokens.length - (tokens[tokens.length - 1] === 'webauthn' ? 2 : 1);
	if (last < 0 || !AUTOFILL_FIELDS.has(tokens[last])) return false;
	if (tokens[last] === 'on') return tokens.length === 1;
	for (let i = 0; i < last; i++)
		if (!tokens[i].startsWith('section-') && !AUTOFILL_HINTS.has(tokens[i])) return false;
	return true;
}

function keepable(f: HTMLInputElement): boolean {
	if (f.closest(`[${OGYGIA_NO_KEEP}]`) || SECRET_TYPES.has(f.type)) return false;
	const tokens = (f.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
	for (const token of tokens)
		if (SECRET_AUTOFILL.has(token) || token.startsWith('cc-')) return false;
	if (valid_autofill(tokens)) return true;
	const form = f.form;
	const inherited = form && Element.prototype.getAttribute.call(form, 'autocomplete');
	return inherited?.trim().toLowerCase() !== 'off';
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

/** Snapshot changed island fields in `root` under `pathKey`. Call BEFORE the body is swapped out. */
export function snapshot_forms(root: ParentNode, pathKey: string): void {
	close_restore();
	const recs: FieldRec[] = [];
	for (const [region, name] of region_names(root.querySelectorAll('ogygia-region'))) {
		for (const el of region.querySelectorAll(VALUE_SELECTOR)) {
			const f = el as HTMLInputElement;
			if (!keepable(f)) continue;
			const changed = is_checkable(f) ? f.checked !== f.defaultChecked : f.value !== f.defaultValue;
			if (!changed) continue;
			const addr = element_address(region, el);
			if (!addr) continue;
			recs.push({
				region: name,
				addr,
				tag: el.tagName,
				value: f.value,
				checked: is_checkable(f) ? f.checked : undefined
			});
		}
	}
	if (recs.length) store.set(pathKey, recs);
	else {
		store.delete(pathKey);
	}
}

function apply_region(region: Element, name: string, recs: FieldRec[]): void {
	for (const r of recs) {
		if (r.region !== name) continue;
		const el = resolve_address(region, r.addr);
		if (!el || el.tagName !== r.tag) continue;
		const f = el as HTMLInputElement;
		if (!keepable(f)) continue;
		let changed = false;
		if (r.checked !== undefined) {
			if (f.checked !== r.checked) {
				f.checked = r.checked;
				changed = true;
			}
		} else if (f.value !== r.value) {
			f.value = r.value;
			changed = true;
		}
		if (changed) {
			f.dispatchEvent(new Event('input', { bubbles: true }));
			f.dispatchEvent(new Event('change', { bubbles: true }));
		}
	}
}

/**
 * Arm restoration for `pathKey` on the freshly-connected page. Restores already-hydrated islands
 * immediately and hooks `ogygia:hydrated` for those still waking, until the page is left or its restore window closes.
 */
export function arm_form_restore(pathKey: string): void {
	close_restore();
	const recs = store.get(pathKey);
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
	restore_window.go('open');
	const open = restore_window.visit();
	open.listen(document, 'ogygia:hydrated', on_hydrated, true);
	open.listen(document, 'ogygia:server', on_answer, true);
}
