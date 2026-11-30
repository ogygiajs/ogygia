// The restorer in a DOM that is not a browser's: happy-dom, as the bench and a server-side test
// harness run it, with no `customElements` global.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Window } from 'happy-dom';
import { restore } from '../src/restore.ts';

const KEYS = ['window', 'document', 'CustomEvent', 'MutationObserver', 'CSSStyleSheet', 'CSS'];
const g = globalThis as Record<string, unknown>;
let win: Window;

beforeEach(() => {
	win = new Window({ url: 'http://x/' });
	for (const k of KEYS)
		g[k] = k === 'window' ? win : (win as unknown as Record<string, unknown>)[k];
});
afterEach(async () => {
	for (const k of KEYS) delete g[k];
	await win.happyDOM.close();
});

const HOST = '<demo-card og-h="0" og-shadow="k"><slot><i og-c="0.0">a</i></slot></demo-card>';

test('a live restore runs in a DOM with no customElements global', () => {
	expect('customElements' in globalThis).toBe(false);
	win.document.body.innerHTML = HOST;
	const doc = win.document as unknown as Document;
	expect(restore(doc)).toBe(1);
	const host = doc.querySelector('demo-card')!;
	expect(host.shadowRoot).not.toBeNull();
	expect(host.innerHTML).toBe('<i>a</i>');
});
