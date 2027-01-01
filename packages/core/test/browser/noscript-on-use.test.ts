// The noscript scan is paid only by the pages that use it: a runtime parse of text with a
// `<noscript>` loads it first, and text without one never does (#2523).
import { afterEach, expect, test, vi } from 'vitest';
import { bootDev } from '../../src/runtime/full.ts';
import { _reset } from '../../src/runtime/frame-store.ts';
import { noscript_ready, parse_region_html, vouch_page_html } from '../../src/runtime/html-sink.ts';

const URL_ = '/__ogygia__?id=noscript-on-use&props=W3t9XQ&exp=9999999999&sig=stub';
const ANSWER = '<p>a</p><noscript><style>b{--n:1}</style></noscript>';

afterEach(() => {
	vi.restoreAllMocks();
	document.body.innerHTML = '';
	_reset();
});

function said(): string[] {
	const out: string[] = [];
	const note = (...args: unknown[]) => void out.push(args.map(String).join(' '));
	vi.spyOn(console, 'warn').mockImplementation(note);
	vi.spyOn(console, 'error').mockImplementation(note);
	return out;
}

test('text with no <noscript> never loads the noscript scan', () => {
	expect(noscript_ready('<p>a</p><template><b>x</b></template>')).toBeUndefined();
});

test('a parse of a <noscript> the scan was not loaded for says so with its code', () => {
	const out = said();
	parse_region_html(vouch_page_html(ANSWER));
	expect(out.some((s) => s.includes('noscript_scan_unloaded'))).toBe(true);
});

test('a hole whose answer holds a <noscript> loads the scan before it parses, and reads its text as a full load does', async () => {
	const out = said();
	const real_fetch = globalThis.fetch;
	globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
		if (!url.includes('id=noscript-on-use')) return real_fetch(input, init);
		return new Response(ANSWER, { status: 200, headers: { 'content-type': 'text/html' } });
	}) as typeof fetch;
	try {
		document.body.innerHTML = `<ogygia-region render="defer" when="load" endpoint="${URL_}"><p>loading</p></ogygia-region>`;
		bootDev();
		await expect
			.poll(() => document.querySelector('ogygia-region noscript')?.textContent, { timeout: 5_000 })
			.toBe('<style>b{--n:1}</style>');
		expect(document.querySelector('ogygia-region noscript')!.firstElementChild).toBeNull();
		expect(out.filter((s) => s.includes('noscript_scan_unloaded'))).toEqual([]);
		expect(noscript_ready(ANSWER)).toBeUndefined();
	} finally {
		globalThis.fetch = real_fetch;
	}
});
