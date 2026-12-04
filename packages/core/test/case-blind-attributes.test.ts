// Attribute values HTML compares without case, read the same in a DOM that ignores a selector's
// case flag (happy-dom 21 parses `[a="b" i]` and matches only lowercase `b`) (#2440).
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Window } from 'happy-dom';

const window = new Window({ url: 'https://app.test/' });
const g = globalThis as Record<string, unknown>;
const w = window as unknown as Record<string, unknown>;
const OWN: ReadonlySet<string> = new Set([
	'document',
	'location',
	'Event',
	'CustomEvent',
	'EventTarget'
]);
const added: string[] = [];
const replaced = new Map<string, unknown>();

beforeAll(() => {
	for (const k of Object.getOwnPropertyNames(window)) {
		if (k in g) {
			if (!OWN.has(k)) continue;
			replaced.set(k, g[k]);
		} else added.push(k);
		const v = w[k];
		g[k] = typeof v === 'function' && !/^[A-Z]/.test(k) ? (v as () => unknown).bind(window) : v;
	}
});
afterAll(async () => {
	for (const k of added) delete g[k];
	for (const [k, v] of replaced) g[k] = v;
	await window.happyDOM.close();
});

for (const off of ['OFF', 'Off'])
	test(`a field in a form with autocomplete="${off}" is not kept across a navigation in happy-dom`, async () => {
		const { snapshot_forms, arm_form_restore } = await import('../src/runtime/form-continuity.ts');
		window.document.body.innerHTML = `<ogygia-region entry="/form" data-hydrated><form autocomplete="${off}"><input type="text" value="sent"></form></ogygia-region>`;
		const field = window.document.querySelector('input')!;
		field.value = 'typed';
		snapshot_forms(window.document as unknown as ParentNode, `/${off}`);
		field.value = 'sent';
		arm_form_restore(`/${off}`);
		expect(field.value).toBe('sent');
	});

test('a field in a form with autocomplete="on" is kept across a navigation in happy-dom', async () => {
	const { snapshot_forms, arm_form_restore } = await import('../src/runtime/form-continuity.ts');
	window.document.body.innerHTML = `<ogygia-region entry="/form" data-hydrated><form autocomplete="on"><input type="text" value="sent"></form></ogygia-region>`;
	const field = window.document.querySelector('input')!;
	field.value = 'typed';
	snapshot_forms(window.document as unknown as ParentNode, '/on');
	field.value = 'sent';
	arm_form_restore('/on');
	expect(field.value).toBe('typed');
});

test('a preload with fetchpriority="HIGH" is critical in happy-dom', async () => {
	const { pending_critical } = await import('../src/runtime/load-scheduler.ts');
	window.document.head.innerHTML =
		'<link rel="preload" as="image" href="/hero.png" fetchpriority="HIGH">';
	expect(pending_critical()).toEqual([window.document.querySelector('link')]);
});
