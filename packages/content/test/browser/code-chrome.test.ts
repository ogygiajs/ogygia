// A code block's copy button (and its permalink) shows a tick for a moment after a copy. A clipboard
// that refuses (no permission, the page not focused) is the button's own business: never an
// unhandled rejection. A second copy within the tick's time keeps the tick for its full time: the
// first copy's tick does not end it early.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { dedent } from '../../../core/src/contract/dedent.ts';
import CodeChrome from '../../src/site/components/CodeChrome.svelte';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function page(code = '<code>let a = 1;</code>') {
	const doc = document.createElement('div');
	doc.className = 'og-doc';
	doc.innerHTML = `<div class="og-body"><pre data-lang="js">${code}</pre></div>`;
	const target = document.createElement('div');
	doc.append(target);
	document.body.append(doc);
	const app = mount(CodeChrome, { target });
	flushSync();
	const pre = doc.querySelector('pre')!;
	const copy = doc.querySelector<HTMLButtonElement>('.og-copy')!;
	const link = doc.querySelector<HTMLAnchorElement>('.og-code-link')!;
	return { pre, copy, link, done: () => unmount(app) };
}

/** The clipboard, for one test: `write` answers each copy. */
function clipboard(write: (text: string) => Promise<void>) {
	const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard');
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: write }
	});
	return () => {
		delete (navigator as { clipboard?: unknown }).clipboard;
		if (real) Object.defineProperty(Navigator.prototype, 'clipboard', real);
	};
}

let restore: (() => void) | null = null;
afterEach(() => {
	restore?.();
	restore = null;
	document.body.replaceChildren();
});

it('a clipboard that refuses is no unhandled rejection, and shows no tick', async () => {
	restore = clipboard(() =>
		Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
	);
	const unhandled: unknown[] = [];
	const on_unhandled = (e: PromiseRejectionEvent) => {
		unhandled.push(e.reason);
		e.preventDefault();
	};
	window.addEventListener('unhandledrejection', on_unhandled);
	try {
		const { pre, copy, link, done } = page();
		copy.click();
		link.click();
		await sleep(100);
		expect(unhandled).toEqual([]);
		expect(pre.hasAttribute('data-copied')).toBe(false);
		expect(link.hasAttribute('data-linked')).toBe(false);
		await done();
	} finally {
		window.removeEventListener('unhandledrejection', on_unhandled);
	}
});

it('a block with line numbers copies its code, not its line numbers', async () => {
	const copied: string[] = [];
	restore = clipboard((text) => {
		copied.push(text);
		return Promise.resolve();
	});
	const line = (n: number, code: string) =>
		`<span class="l"><span class="ln">${n}</span><span class="tok">${code}</span></span>`;
	const { copy, done } = page(
		`<code>${[line(1, 'let a = 1;'), line(2, 'a++;')].join('\n')}</code>`
	);
	copy.click();
	await sleep(50);
	expect(copied).toEqual([
		dedent`
			let a = 1;
			a++;
		`
	]);
	await done();
});

const TWOSLASH_CODE =
	'<code>const <span class="twoslash-hover"><span class="twoslash-target">a</span><span class="twoslash-popover" aria-hidden="true"><span class="twoslash-popover-type">const a: 1</span></span></span> = 1;</code>';

it("a twoslash block copies its code, not its hovers' type text, on a page with no twoslash stylesheet", async () => {
	const copied: string[] = [];
	restore = clipboard((text) => {
		copied.push(text);
		return Promise.resolve();
	});
	const { copy, done } = page(TWOSLASH_CODE);
	copy.click();
	await sleep(50);
	expect(copied).toEqual(['const a = 1;']);
	await done();
});

it('a browser without checkVisibility (Safari before 17.4) still copies the code', async () => {
	const copied: string[] = [];
	restore = clipboard((text) => {
		copied.push(text);
		return Promise.resolve();
	});
	const real = Object.getOwnPropertyDescriptor(Element.prototype, 'checkVisibility');
	delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
	try {
		const { copy, done } = page(TWOSLASH_CODE);
		copy.click();
		await sleep(50);
		expect(copied).toEqual(['const a = 1;']);
		await done();
	} finally {
		if (real) Object.defineProperty(Element.prototype, 'checkVisibility', real);
	}
});

it('a block with no id gets the id the build gives the same code', async () => {
	const { pre, done } = page('<code>let a = 1;</code>');
	expect(pre.id).toBe('code-3xrfri');
	await done();
});

it('a block the build gave an id keeps it', async () => {
	const doc = document.createElement('div');
	doc.className = 'og-doc';
	doc.innerHTML = '<div class="og-body"><pre id="kept"><code>x</code></pre></div>';
	document.body.append(doc);
	const app = mount(CodeChrome, { target: doc });
	flushSync();
	expect(doc.querySelector('pre')!.id).toBe('kept');
	await unmount(app);
});

it('following a heading permalink rings its heading', async () => {
	const doc = document.createElement('div');
	doc.className = 'og-doc';
	doc.innerHTML = '<h2 id="a">A <a class="og-heading-anchor" href="#a">#</a></h2>';
	document.body.append(doc);
	const app = mount(CodeChrome, { target: doc });
	flushSync();
	doc.querySelector<HTMLAnchorElement>('.og-heading-anchor')!.click();
	const h = doc.querySelector('h2')!;
	expect(h.classList.contains('og-target-focus')).toBe(true);
	expect(document.activeElement).toBe(h);
	await unmount(app);
});

it('a second copy within the tick keeps the tick for its full time', async () => {
	restore = clipboard(() => Promise.resolve());
	const { pre, copy, link, done } = page();
	copy.click();
	link.click();
	await sleep(1000);
	copy.click();
	link.click();
	await sleep(700); // 1.7 s after the first copy, 0.7 s after the second
	expect(pre.hasAttribute('data-copied')).toBe(true);
	expect(link.hasAttribute('data-linked')).toBe(true);
	await sleep(1000); // past the second copy's tick
	expect(pre.hasAttribute('data-copied')).toBe(false);
	expect(link.hasAttribute('data-linked')).toBe(false);
	await done();
}, 10_000);
