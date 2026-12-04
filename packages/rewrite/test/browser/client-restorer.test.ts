// THE REALM'S RESTORER (src/client.ts): a document a rewrite restored something in carries the
// restorer inline; a page whose document carried none loads the realm's copy at boot, a chunk of its
// own, so no boot carries it. An answer parsed before the copy is in waits for it (core's
// region_fragment holds the answer until the hook's promise settles), and comes out restored.
import { afterEach, expect, test, vi } from 'vitest';
import type { PageGlobals } from '@ogygia/core/plugin/client';
import client from '../../src/client.ts';
import { saying } from '../../src/said.ts';
import { restore } from '../../src/restore.ts';
import { transformMarkup } from '../../src/reversible.ts';
import { fake_scoped } from '../fixtures/fake-scoped-render.ts';
import { morph_children } from '../../../core/src/runtime/morph.ts';

const w = window as PageGlobals;

afterEach(() => {
	delete w.__og_restore;
	delete w.__og_restore_adopt;
	delete w.__og_restore_ready;
	delete w.__og_carry;
	w.__og_waiting = undefined;
	w.__og_restore_log = undefined;
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

test('a mismatch the document’s own restore recorded is said once the boot has reported, and the saying holds no wait', async () => {
	const printed = vi.spyOn(console, 'error').mockImplementation(() => {});
	w.__og_restore = restore as NonNullable<PageGlobals['__og_restore']>;
	w.__og_restore_log = [{ kind: 'mismatch', host: 'demo-card', t: 0, diff: 'at <p>: text' }];
	client.boot!({ kitPage: false });
	// (the page has its restorer: an answer restores at once, so nothing waits on the wording)
	const tpl = document.createElement('template');
	tpl.innerHTML = '<p>in</p>';
	expect(client.hooks!.answerParsed!({ fragment: tpl.content })).toBeUndefined();
	await w.__og_restore_ready;
	await saying.settled();
	expect(printed).toHaveBeenCalledTimes(1);
	expect(String(printed.mock.calls[0][0])).toContain('restore_markup_broken');
	expect(String(printed.mock.calls[0][0])).toContain('at <p>: text');
	w.__og_restore_log = [];
	client.boot!({ kitPage: false });
});

/** An answer a scoped render reshaped, parsed inert as the runtime parses one. */
async function answer(): Promise<DocumentFragment> {
	const s = await transformMarkup('<demo-card class="x"> hi </demo-card>', fake_scoped, {
		kind: 'region'
	});
	const tpl = document.createElement('template');
	tpl.innerHTML = s.html;
	return tpl.content;
}

test('a page with no restorer of its own loads the realm’s after the boot, and an answer parsed first waits for it', async () => {
	delete w.__og_restore;
	client.boot!({ kitPage: false });
	// (a chunk of its own: the boot itself carries none)
	expect(w.__og_restore).toBeUndefined();
	const frag = await answer();
	const wait = client.hooks!.answerParsed!({ fragment: frag });
	expect(wait).toBeInstanceOf(Promise);
	expect(frag.querySelector('demo-card')!.shadowRoot).toBeNull();
	await wait;
	expect(frag.querySelector('demo-card')!.shadowRoot).not.toBeNull();
	expect(frag.querySelector('demo-card')!.innerHTML).toBe(' hi ');
	// once in, every later answer restores at once
	const next = await answer();
	expect(client.hooks!.answerParsed!({ fragment: next })).toBeUndefined();
	expect(next.querySelector('demo-card')!.shadowRoot).not.toBeNull();
});

test('an answer parsed before the realm’s restorer is in waits for it and comes out restored, though another script swapped window.Promise after the boot', async () => {
	delete w.__og_restore;
	const native = globalThis.Promise;
	client.boot!({ kitPage: false });
	globalThis.Promise = class Swapped<T> extends native<T> {} as PromiseConstructor;
	try {
		const frag = await answer();
		const wait = client.hooks!.answerParsed!({ fragment: frag });
		expect(typeof (wait as PromiseLike<void> | undefined)?.then).toBe('function');
		await wait;
		expect(frag.querySelector('demo-card')!.shadowRoot).not.toBeNull();
	} finally {
		globalThis.Promise = native;
	}
});

test('a page whose document carried the restorer uses that one and loads none', async () => {
	let runs = 0;
	w.__og_restore = (root, lite) => (runs++, restore(root as Element, lite));
	client.boot!({ kitPage: false });
	expect(w.__og_restore_ready).toBeUndefined();
	const frag = await answer();
	expect(client.hooks!.answerParsed!({ fragment: frag })).toBeUndefined();
	expect(runs).toBe(1);
	expect(frag.querySelector('demo-card')!.shadowRoot).not.toBeNull();
});

test('a page with elements whose ids are __og_restore and __og_restore_adopt loads the realm’s restorer, and an answer restores and adopts', async () => {
	document.body.innerHTML = '<p id="__og_restore"></p><p id="__og_restore_adopt"></p>';
	expect(w.__og_restore).toBeInstanceOf(Element);
	client.boot!({ kitPage: false });
	const frag = await answer();
	await client.hooks!.answerParsed!({ fragment: frag });
	expect(frag.querySelector('demo-card')!.shadowRoot).not.toBeNull();
	let heard = 0;
	const on = () => heard++;
	document.addEventListener('ogygia:restored', on);
	try {
		document.body.append(frag);
		client.hooks!.answerPlaced!({} as never);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	expect(heard).toBe(1);
});

test('the realm’s restorer gives the page its __og_carry before the first answer is morphed: the copy hears ogygia:restored', async () => {
	delete w.__og_carry;
	client.boot!({ kitPage: false });
	const frag = await answer();
	await client.hooks!.answerParsed!({ fragment: frag });
	expect(typeof w.__og_carry).toBe('function');
	const region = document.createElement('div');
	region.innerHTML = '<p>fallback</p>';
	document.body.append(region);
	const original = frag.querySelector('demo-card')!;
	const heard: Element[] = [];
	const on = (e: Event) => heard.push(e.target as Element);
	document.addEventListener('ogygia:restored', on);
	try {
		morph_children(region, Array.from(frag.childNodes));
		client.hooks!.answerPlaced!({} as never);
	} finally {
		document.removeEventListener('ogygia:restored', on);
	}
	const copy = region.querySelector('demo-card')!;
	expect(copy).not.toBe(original);
	expect(heard).toEqual([copy]);
});
