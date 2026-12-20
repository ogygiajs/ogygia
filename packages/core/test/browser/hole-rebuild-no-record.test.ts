import { afterEach, beforeEach, expect, test } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { mark_live_head } from './_response-mark.ts';

const unmark: Array<() => void> = [];
beforeEach(() => void unmark.push(mark_live_head()));
afterEach(() => {
	for (const undo of unmark.splice(0)) undo();
});

const ENDPOINT = '/__ogygia__?id=feedface0001&props=W3t9XQ&exp=9999999999&sig=stub';

function html_response(html: string): Response {
	const res = new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
	Object.defineProperty(res, 'url', { value: location.origin + ENDPOINT });
	return res;
}

test('a hole with no address and no record keeps its fallback (nothing to fetch, no request)', async () => {
	const calls: string[] = [];
	const real_fetch = window.fetch;
	window.fetch = async (input) => {
		calls.push(String(input));
		return html_response('<p>never</p>');
	};
	const said: string[] = [];
	const real_warn = console.warn;
	console.warn = (...args: unknown[]) => void said.push(args.map(String).join(' '));
	document.body.innerHTML = `<script>__sveltekit_lab = {};\x3C/script><div data-kit-root><ogygia-region render="defer" when="load" endpoint="" data-og-hole="0000000000000000"><p data-testid="fallback">fallback</p></ogygia-region></div>`;
	try {
		bootDev();
		await new Promise((r) => setTimeout(r, 300));
		expect(calls).toHaveLength(0);
		expect(document.querySelector('[data-testid="fallback"]')).not.toBeNull();
		expect(
			said.some((s) => s.includes('hole_without_address')),
			'dev says why'
		).toBe(true);
	} finally {
		window.fetch = real_fetch;
		console.warn = real_warn;
	}
});
