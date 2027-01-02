// The DOM-ownership matrix, the rows that need a post-SSR server transform. The other rows are in
// packages/core/test/browser/dom-ownership-matrix.test.ts.
import { afterEach, describe, expect, test } from 'vitest';
import { keep_host_classes, note_host_classes } from '../../src/host-classes.ts';
import { restore } from '../../src/restore.ts';
import { transformMarkup } from '../../src/reversible.ts';
import { fake_scoped } from '../fixtures/fake-scoped-render.ts';

/** What Svelte rendered inside the host: text a serializer trims, and a node it must keep. */
const SVELTE = '<!--[-->   Sign in <i title="x">ok</i>  <!--]-->';

/** An island whose markup a whole-document scoped render reshaped, as the browser gets it. */
async function served(): Promise<HTMLElement> {
	const page = `<!doctype html><html><head></head><body><ogygia-region entry="./a.js" data-og-fp="f1"><demo-card class="own">${SVELTE}</demo-card></ogygia-region></body></html>`;
	const s = await transformMarkup(page, fake_scoped, { kind: 'document', dev: true });
	document.body.innerHTML = s.html.slice(
		s.html.indexOf('<body>') + 6,
		s.html.lastIndexOf('</body>')
	);
	return document.querySelector('ogygia-region')!;
}

const serialized = (html: string): string => {
	const t = document.createElement('template');
	t.innerHTML = html;
	return t.innerHTML;
};

afterEach(() => {
	document.body.innerHTML = '';
	(window as { __og_waiting?: unknown }).__og_waiting = undefined;
});

describe('the DOM-ownership matrix: past incidents as named rows', () => {
	test('row 12 — a whole-document scoped renderer ran after SSR and broke regions: the restore gives hydration Svelte’s markup back', async () => {
		const region = await served();
		expect(region.querySelector('demo-card')!.innerHTML).not.toBe(serialized(SVELTE));
		expect(restore(document)).toBe(1);
		const host = region.querySelector('demo-card')!;
		expect(host.innerHTML).toBe(serialized(SVELTE));
		expect(host.shadowRoot!.querySelector('b')!.textContent).toBe('Card title');
	});

	test('row 13 — a server transform reshaped Svelte-owned markup: the component’s host class survives Svelte’s whole-class write', async () => {
		const region = await served();
		restore(document);
		const host = region.querySelector('demo-card')!;
		const noted = note_host_classes(region);
		host.className = 'own'; // Svelte's hydrate: class written whole
		keep_host_classes(noted);
		expect(host.className).toBe('own sc-demo-card-h');
	});
});
