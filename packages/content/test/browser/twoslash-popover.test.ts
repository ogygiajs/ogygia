import '@twinkleplop/twoslash/style.css';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import CodeChrome from '../../src/site/components/CodeChrome.svelte';

afterEach(() => document.body.replaceChildren());

it("with twoslash's stylesheet a hover's popover is hidden until hovered, and copy leaves it out", async () => {
	const doc = document.createElement('div');
	doc.className = 'og-doc';
	doc.innerHTML =
		'<div class="og-body"><pre class="twinkleplop twoslash"><code>const <span class="twoslash-hover"><span class="twoslash-target">a</span><span class="twoslash-popover" aria-hidden="true"><span class="twoslash-popover-type">const a: 1</span></span></span> = 1;</code></pre></div>';
	document.body.append(doc);
	const copied: string[] = [];
	Object.defineProperty(navigator, 'clipboard', {
		configurable: true,
		value: { writeText: (t: string) => (copied.push(t), Promise.resolve()) }
	});
	const app = mount(CodeChrome, { target: doc });
	flushSync();
	try {
		const popover = doc.querySelector<HTMLElement>('.twoslash-popover')!;
		expect(getComputedStyle(popover).display).toBe('none');
		doc.querySelector<HTMLButtonElement>('.og-copy')!.click();
		await new Promise((r) => setTimeout(r, 50));
		expect(copied).toEqual(['const a = 1;']);
	} finally {
		delete (navigator as { clipboard?: unknown }).clipboard;
		await unmount(app);
	}
});
