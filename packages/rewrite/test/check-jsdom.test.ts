// @vitest-environment jsdom
/**
 * `.check()` in an app's own unit tests, under jsdom (the version the workspace pins, whose selector
 * engine throws matching `:defined` in a document with no window): the restore runs where the
 * browser runtime runs it, a document of its own, and every restored host comes back.
 */
import { expect, it } from 'vitest';
import { rewrite } from '../src/index.ts';
import { fake_scoped } from './fixtures/fake-scoped-render.ts';
import type { ElementRewrite } from '../src/types.ts';

const SHEET = { key: 'demo-card.shadow', css: 'b{color:red}', scope: 'shadow' as const };
const scoped: ElementRewrite = {
	match: 'demo-',
	render: (els) => els.map((el) => ({ html: fake_scoped(el.html), sheets: [SHEET] }))
};
const island = (inner: string) =>
	`<ogygia-region entry="./a.js" data-og-fp="f1">${inner}</ogygia-region>`;

it('the pinned jsdom still throws matching :defined in a windowless document, so these tests still prove the catch', () => {
	const doc = new DOMParser().parseFromString('<demo-card></demo-card>', 'text/html');
	const host = doc.querySelector('demo-card')!;
	expect(() => host.matches(':defined')).toThrow();
});

it('check() of a region restores its host under jsdom', async () => {
	const r = await rewrite(scoped).check('<demo-card class="own"> a <i>ok</i> </demo-card>', {
		kind: 'region'
	});
	expect(r.failed).toEqual([]);
	expect(r.restored).toBe(1);
	expect(r.mismatches).toEqual([]);
	expect(r.dom!.querySelector('[og-h]')).toBeNull();
	const card = r.dom!.querySelector('demo-card')!;
	expect(card.innerHTML).toBe(' a <i>ok</i> ');
	expect(card.shadowRoot!.querySelector('b')!.textContent).toBe('Card title');
});

it('check() counts a host restored when its render writes og-h and og-shadow on lines of their own', async () => {
	const lined: ElementRewrite = {
		match: 'demo-',
		render: (els) =>
			els.map((el) => ({ html: fake_scoped(el.html).replaceAll(' og-', '\nog-'), sheets: [SHEET] }))
	};
	const r = await rewrite(lined).check('<demo-card class="own"> a <i>ok</i> </demo-card>', {
		kind: 'region'
	});
	expect(r.failed).toEqual([]);
	expect(r.restored).toBe(1);
	expect(r.mismatches).toEqual([]);
	expect(r.dom!.querySelector('demo-card')!.shadowRoot!.querySelector('b')!.textContent).toBe(
		'Card title'
	);
});

it('check() of a csr document restores its host under jsdom', async () => {
	const r = await rewrite(scoped).check(
		`<!doctype html><html><head></head><body>${island('<demo-card> a <b>b</b> </demo-card>')}</body></html>`,
		{ kind: 'document', csr: true }
	);
	expect(r.failed).toEqual([]);
	expect(r.restored).toBe(1);
	expect(r.mismatches).toEqual([]);
	const card = r.dom!.querySelector('demo-card')!;
	expect(card.hasAttribute('og-h')).toBe(false);
	expect(card.innerHTML).toBe(' a <b>b</b> ');
	expect(card.shadowRoot!.querySelector('b')!.textContent).toBe('Card title');
});

it('a replace-handoff root that changes under jsdom keeps the server tree, with no error from its observer', async () => {
	const handoff: ElementRewrite = {
		match: 'demo-',
		render: (els) =>
			els.map((el) => ({
				html: fake_scoped(el.html).replace(' og-shadow=', ' og-handoff="replace" og-shadow='),
				sheets: [SHEET]
			}))
	};
	const r = await rewrite(handoff).check('<demo-card> a <i>ok</i> </demo-card>', {
		kind: 'region'
	});
	expect(r.failed).toEqual([]);
	expect(r.restored).toBe(1);
	const root = r.dom!.querySelector('demo-card')!.shadowRoot!;
	root.append(root.ownerDocument.createElement('p'));
	await new Promise((done) => setTimeout(done, 0));
	expect(root.querySelector('b')!.textContent).toBe('Card title');
	expect(root.querySelector('p')).not.toBeNull();
});
