// THE EARLY START'S SCRIPT UNDER A CONTENT SECURITY POLICY (#404). Its bytes never change, so its
// hash is a constant, and a policy that would block it gets that hash added, nothing else changed.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { early_holes_head } from '../src/early-holes-head.ts';
import {
	EARLY_HOLES_SOURCE,
	EMPTY_REGION_SOURCE,
	with_inline_csp,
	with_inline_meta_csp
} from '../src/server/early-holes-csp.ts';
import { EMPTY_REGION_CSS, EMPTY_REGION_STYLE_TAG } from '../src/empty-region-style.ts';

const H = EARLY_HOLES_SOURCE.hash;
const SCRIPT_BODY_G = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g;

describe('the early start script under a CSP', () => {
	it('its hash is of the exact text the head emits for it, on any page', () => {
		for (const endpoints of [['./__ogygia__?id=a&sig=1'], ['/x?id=b', '/x?id=c&props=W10']]) {
			const tags = [...early_holes_head(endpoints).matchAll(SCRIPT_BODY_G)];
			expect(tags).toHaveLength(2);
			const run = tags[1]![0];
			expect(run.startsWith('<script>')).toBe(true);
			const digest = createHash('sha256').update(tags[1]![1]!, 'utf8').digest('base64');
			expect(H).toBe(`'sha256-${digest}'`);
		}
	});

	it('its data block is JSON, which no policy needs a hash for', () => {
		expect(early_holes_head(['/x?id=a'])).toMatch(
			/^<script type="application\/json" id="ogygia-early-holes">\["\/x\?id=a"\]<\/script>/
		);
	});

	it('no policy: nothing to add', () => {
		expect(with_inline_csp('')).toBe('');
	});

	it('a policy with no script rule (no default either) is left alone', () => {
		expect(with_inline_csp("img-src 'self'; frame-ancestors 'none'")).toBe(
			"img-src 'self'; frame-ancestors 'none'"
		);
	});

	it('script-src that would block it gets the hash', () => {
		expect(with_inline_csp("default-src 'self'; script-src 'self'")).toBe(
			`default-src 'self'; script-src 'self' ${H}`
		);
	});

	it('a nonce policy takes the hash beside its nonce', () => {
		expect(with_inline_csp("script-src 'nonce-abc123'")).toBe(`script-src 'nonce-abc123' ${H}`);
	});

	it("'strict-dynamic' takes the hash too (a hashed script is trusted there)", () => {
		expect(with_inline_csp("script-src 'nonce-abc' 'strict-dynamic' https:")).toBe(
			`script-src 'nonce-abc' 'strict-dynamic' https: ${H}`
		);
	});

	it("'unsafe-inline' without a nonce or hash already runs it: left alone (a hash would turn it off)", () => {
		expect(with_inline_csp("script-src 'self' 'unsafe-inline'")).toBe(
			"script-src 'self' 'unsafe-inline'"
		);
	});

	it("'unsafe-inline' beside a hash is off already: the hash is added", () => {
		expect(with_inline_csp("script-src 'unsafe-inline' 'sha256-abc='")).toBe(
			`script-src 'unsafe-inline' 'sha256-abc=' ${H}`
		);
	});

	it('no script-src: the default-src it falls back to gets the hash', () => {
		expect(with_inline_csp("default-src 'self'; img-src *")).toBe(
			`default-src 'self' ${H}; img-src *`
		);
	});

	it('script-src-elem rules script elements: it gets the hash, script-src stays', () => {
		expect(with_inline_csp("script-src 'self'; script-src-elem 'self'")).toBe(
			`script-src 'self'; script-src-elem 'self' ${H}`
		);
	});

	it("'none' stays none: no script runs there, ours neither", () => {
		expect(with_inline_csp("script-src 'none'")).toBe("script-src 'none'");
	});

	it('a policy that has the hash already is unchanged', () => {
		expect(with_inline_csp(`script-src 'self' ${H}`)).toBe(`script-src 'self' ${H}`);
	});

	it('every policy of a header that carries several gets it', () => {
		expect(with_inline_csp("script-src 'self', default-src 'none'; script-src 'nonce-x'")).toBe(
			`script-src 'self' ${H}, default-src 'none'; script-src 'nonce-x' ${H}`
		);
	});

	it('a <meta http-equiv> policy in the head gets it, the rest of the head untouched', () => {
		const head =
			'<meta charset="utf-8"><meta http-equiv="content-security-policy" content="script-src \'self\'"><title>x</title>';
		expect(with_inline_meta_csp(head)).toBe(
			`<meta charset="utf-8"><meta http-equiv="content-security-policy" content="script-src 'self' ${H}"><title>x</title>`
		);
	});

	it('a <meta http-equiv> policy gets it however the browser would read the tag', () => {
		// content before http-equiv, a `>` in a quoted value, upper case
		expect(
			with_inline_meta_csp(
				'<META data-note="a>b" CONTENT="script-src \'self\'" HTTP-EQUIV="Content-Security-Policy">'
			)
		).toBe(
			`<META data-note="a>b" CONTENT="script-src 'self' ${H}" HTTP-EQUIV="Content-Security-Policy">`
		);
		// a single-quoted or unquoted value comes back double-quoted, so the source's quotes fit
		expect(
			with_inline_meta_csp(
				"<meta http-equiv=content-security-policy content='script-src https://a.example'>"
			)
		).toBe(`<meta http-equiv=content-security-policy content="script-src https://a.example ${H}">`);
		expect(
			with_inline_meta_csp('<meta http-equiv=content-security-policy content=default-src>')
		).toBe(`<meta http-equiv=content-security-policy content="default-src ${H}">`);
	});

	it('a commented-out policy meta, or a report-only one (which a meta cannot carry), is left as is', () => {
		const head = `<!-- <meta http-equiv="content-security-policy" content="script-src 'self'"> --><meta http-equiv="content-security-policy-report-only" content="script-src 'self'">`;
		expect(with_inline_meta_csp(head)).toBe(head);
	});

	it('a head with no policy meta is returned as is', () => {
		const head = '<meta charset="utf-8"><title>x</title>';
		expect(with_inline_meta_csp(head)).toBe(head);
	});
});

describe('the empty-region style under a CSP (#2722)', () => {
	const S = EMPTY_REGION_SOURCE.hash;
	const style = (policy: string) => with_inline_csp(policy, [EMPTY_REGION_SOURCE]);

	it('its hash is of the exact text its tag carries', () => {
		const digest = createHash('sha256').update(EMPTY_REGION_CSS, 'utf8').digest('base64');
		expect(S).toBe(`'sha256-${digest}'`);
		expect(EMPTY_REGION_STYLE_TAG).toContain(`>${EMPTY_REGION_CSS}</style>`);
	});

	it('a hash-only style-src gets the hash', () => {
		expect(style("style-src 'self' 'sha256-abc='")).toBe(`style-src 'self' 'sha256-abc=' ${S}`);
	});

	it('a nonce style-src takes the hash beside its nonce', () => {
		expect(style("style-src 'nonce-abc123'")).toBe(`style-src 'nonce-abc123' ${S}`);
	});

	it("'none' stays none: no inline style applies there, ours neither", () => {
		expect(style("style-src 'none'")).toBe("style-src 'none'");
	});

	it("'unsafe-inline' without a nonce or hash already applies it: left alone (a hash would turn it off)", () => {
		expect(style("style-src 'self' 'unsafe-inline'")).toBe("style-src 'self' 'unsafe-inline'");
	});

	it('a policy with only style-src-elem: it gets the hash', () => {
		expect(style("style-src-elem 'self'")).toBe(`style-src-elem 'self' ${S}`);
	});

	it('style-src-attr allows attributes but style-src-elem is strict: the element rule gets the hash, the attribute rule stays', () => {
		expect(style("style-src-attr 'unsafe-inline'; style-src-elem 'self'")).toBe(
			`style-src-attr 'unsafe-inline'; style-src-elem 'self' ${S}`
		);
	});

	it('no style-src: the default-src it falls back to gets the hash', () => {
		expect(style("default-src 'self'; img-src *")).toBe(`default-src 'self' ${S}; img-src *`);
	});

	it('a script rule never takes the style hash, nor a style rule the script hash', () => {
		expect(
			with_inline_csp("script-src 'self'; style-src 'self'", [
				EARLY_HOLES_SOURCE,
				EMPTY_REGION_SOURCE
			])
		).toBe(`script-src 'self' ${H}; style-src 'self' ${S}`);
		expect(style("script-src 'self'")).toBe("script-src 'self'");
	});

	it('a default-src policy takes each hash once, script and style', () => {
		expect(with_inline_csp("default-src 'self'", [EARLY_HOLES_SOURCE, EMPTY_REGION_SOURCE])).toBe(
			`default-src 'self' ${H} ${S}`
		);
	});

	it('a <meta http-equiv> policy gets it too', () => {
		expect(
			with_inline_meta_csp(
				`<meta http-equiv="content-security-policy" content="style-src 'self'">`,
				[EMPTY_REGION_SOURCE]
			)
		).toBe(`<meta http-equiv="content-security-policy" content="style-src 'self' ${S}">`);
	});
});
