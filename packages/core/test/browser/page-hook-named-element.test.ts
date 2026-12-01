// A PAGE ELEMENT NAMED LIKE A PAGE HOOK (page-globals.ts): an element's `id` (or the `name` of a
// form, img, embed or object) is a property of the window too, so a page can carry
// `<div id="__og_carry">` without any bundle having set the hook. The runtime calls a hook only
// when it is a function: the morph, the parses and the seed still work on such a page.
import { afterAll, afterEach, expect, test } from 'vitest';
import { link_boot } from '../../src/runtime/boot-link.ts';
import { init } from '../../src/runtime/lazy-link.ts';
import { morph_children } from '../../src/runtime/morph.ts';
import {
	parse_page_document,
	parse_region_html,
	vouch_page_html,
	vouch_remote_answer
} from '../../src/runtime/html-sink.ts';
import { page_seed_of } from '../../src/runtime/seeds.ts';

init(link_boot());

const g = globalThis as Record<string, unknown>;
const OWN = ['__og_carry', '__og_parsed', '__og_unshipped_read'] as const;
const before = new Map(OWN.map((k) => [k, g[k]]));
for (const k of OWN) delete g[k];

afterEach(() => {
	document.body.replaceChildren();
});

afterAll(() => {
	for (const [k, v] of before) if (v !== undefined) g[k] = v;
});

/** An element in the page whose `id` or `name` is `hook`: the window names it. */
function named(hook: string, html: string): void {
	document.body.insertAdjacentHTML('beforeend', html);
	expect(g[hook]).toBeInstanceOf(Element);
}

test('the morph copies a host’s open shadow root on a page with an element whose id is __og_carry', () => {
	named('__og_carry', '<div id="__og_carry"></div>');
	const host = document.createElement('x-named');
	host.attachShadow({ mode: 'open' }).innerHTML = '<b>inside</b>';
	const parent = document.createElement('div');
	morph_children(parent, [host]);
	expect(parent.firstElementChild!.shadowRoot?.innerHTML).toBe('<b>inside</b>');
});

test('a region answer and a page parse on a page with an img whose name is __og_parsed', () => {
	named('__og_parsed', '<img name="__og_parsed" alt="">');
	expect(parse_region_html(vouch_remote_answer('<p>a</p>')).textContent).toBe('a');
	expect(
		parse_page_document(vouch_page_html('<!doctype html><body><p>b</p></body>')).body.textContent
	).toBe('b');
});

test('a read of a key the seed left out on a page with a form whose name is __og_unshipped_read', () => {
	named('__og_unshipped_read', '<form name="__og_unshipped_read"></form>');
	const doc = document.implementation.createHTMLDocument('next');
	const MARK = 'bbbbbbbbbbbbbbbbbbbbbbbb';
	const runtime = doc.createElement('script');
	runtime.setAttribute('data-ogygia-runtime', '');
	runtime.setAttribute('data-og-mark', MARK);
	runtime.type = 'application/x-runtime-stand-in';
	doc.head.prepend(runtime);
	const seed = doc.createElement('script');
	seed.type = 'application/ogygia-page';
	seed.setAttribute('data-og-format', 'json');
	seed.setAttribute('data-og-mark', MARK);
	seed.setAttribute('data-ogygia-page-unshipped', '["secret"]');
	seed.textContent = JSON.stringify({ data: { kept: 1 } });
	doc.body.append(seed);
	const data = page_seed_of(doc)!.data as Record<string, unknown>;
	expect(data.secret).toBeUndefined();
	expect(data.kept).toBe(1);
});

test('the router’s chunk loads on a page with an embed whose name is __og_head_deny', async () => {
	delete g.__og_head_deny;
	named('__og_head_deny', '<embed name="__og_head_deny">');
	await expect(import('../../src/runtime/router-nav.ts')).resolves.toBeDefined();
});
