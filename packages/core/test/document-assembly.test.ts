/**
 * DOCUMENT ASSEMBLY (server/document-assembly.ts) — the handle locates `</head>` and `</body>` once
 * and assembles its injections from slices, never with whole-document `replace` passes. These tests
 * pin the contract (placement, streamed chunks without an injection point, a page carrying `</body>`
 * inside a script string) AND the budget: on a multi-MB document the transform must touch the string
 * a bounded number of times, and never copy the body.
 */
import { describe, expect, it } from 'vitest';
import { scope } from '@ogygia/machine';
import { assemble, locate, rope } from '../src/server/document-assembly.ts';
import { fc } from '@ogygia/config/sim';
import { patch } from './_patch.ts';
import { html_has_kit_bootstrap } from '../src/server/html-scan.ts';
import { body_end, head_end, read_body, templates_open } from '../src/markup-walk.ts';

const doc = (body: string, head = '<title>t</title>') =>
	`<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

describe('locate', () => {
	it('finds the points as the browser reads them: any case, never inside a script or comment (#1410)', () => {
		const upper = '<!doctype html><HTML><HEAD><title>t</title></HEAD ><BODY><p>x</p></BODY></HTML>';
		const u = locate(upper);
		expect(upper.slice(u.head_end, u.head_end + 6)).toBe('</HEAD');
		expect(upper.slice(u.body_end, u.body_end + 7)).toBe('</BODY>');
		const head = '<script type="application/ld+json">{"a":"</head>"}</script><title>t</title>';
		const in_script = doc('<p>x</p><!-- </body> -->', head);
		const s = locate(in_script);
		expect(s.head_end).toBe(in_script.indexOf('</title>') + '</title>'.length);
		expect(s.body_end).toBe(in_script.lastIndexOf('</body></html>'));
	});

	it('known limit: a </body> in a script AFTER the real end tag is taken for it (read from the back, #1410)', () => {
		// Kit never writes past `</body>`; walking a multi-MB body forward to rule this out costs
		// about a thousand times the steps of the reverse scan (the PR's bench numbers).
		const tail = `${doc('<p>x</p>')}<script>"</body>"</script>`;
		expect(locate(tail).body_end).toBe(tail.lastIndexOf('</body>'));
	});

	it('a </body> inside a <template> still open is not the end of the body: the browser ignores it there; one in a table or select still ends it (#2548)', () => {
		const only =
			'<!doctype html><html><head></head><body><div><template></body></template><p>x</p></div>';
		expect(locate(only).body_end).toBe(-1);
		const both = `${only}</body></html>`;
		expect(locate(both).body_end).toBe(both.lastIndexOf('</body>'));
		const cell = '<!doctype html><html><head></head><body><table><tr><td></body>x';
		expect(locate(cell).body_end).toBe(cell.indexOf('</body>'));
		const cms =
			'<!doctype html><html><head></head><body><div><table><tr><td>cms</div><script>kit()</script></body></html>';
		expect(locate(cms).body_end).toBe(cms.indexOf('</body>'));
		const closed = '<body><template>a</template><table><tr><td>b</td></tr></table></body>';
		expect(locate(closed).body_end).toBe(closed.indexOf('</body>'));
		const upper = '<body><TEMPLATE></body></Template><TABLE></TABLE></body>';
		expect(locate(upper).body_end).toBe(upper.lastIndexOf('</body>'));
		const select = '<body><SELECT></body>';
		expect(locate(select).body_end).toBe(select.indexOf('</body>'));
		const stray = '<body></template><template></body>';
		expect(locate(stray).body_end).toBe(-1);
		const svg = '<body><svg><template></svg></body>';
		expect(locate(svg).body_end).toBe(svg.indexOf('</body>'));
		const walked = '<body><script>x="<template>"</script></body>x</body>';
		expect(body_end(walked)).toBe(walked.lastIndexOf('</body>'));
	});

	it('a </template> the browser does not read as an end tag (in a comment, script text, an attribute, a textarea, a noscript, a plaintext, a bogus comment) leaves the template open, so a </body> in it is not the end (#2566)', () => {
		for (const inner of [
			'<!-- </template> -->',
			'<script>a="</template>"</script>',
			'<div title="</template>">',
			'<textarea></template></textarea>',
			'<noscript></template></noscript>',
			'<plaintext></template>',
			'<? </template> >'
		]) {
			const page = `<body><template>${inner}</body>`;
			expect(locate(page).body_end, inner).toBe(-1);
			expect(templates_open(page, 0), inner).toBe(1);
		}
	});

	it('a </head> in a head <template> is not the end of the head, nor one in a template in a template (#2647)', () => {
		const once = '<head><template></head></template></head><body>';
		expect(head_end(once)).toBe(34);
		const twice = '<head><template><template></head></template></head></template></head><body>';
		expect(head_end(twice)).toBe(twice.lastIndexOf('</head>'));
		const commented = '<head><template><!-- </template> --></head></template></head><body>';
		expect(head_end(commented)).toBe(commented.lastIndexOf('</head>'));
	});

	it('known limit: a chunk is read as if it starts in the body, so a cut inside script text, a comment, an attribute or raw text lets a <template spelled there hide the real end (Kit gives transformPageChunk a whole page as one chunk)', () => {
		for (const page of [
			'<!doctype html><html><head><title>t</title></head><body><script>x="|<template>"</script></body></html>',
			'<!doctype html><html><head><title>t</title></head><body><div title="|<template>"></body></html>',
			'<!doctype html><html><head><title>t</title></head><body><!-- |<template> --></body></html>',
			'<!doctype html><html><head><title>t</title></head><body><noembed>|<template>|</noembed></body></html>'
		]) {
			let depth = 0;
			let ends = 0;
			for (const chunk of page.split('|')) {
				const read = read_body(chunk, depth);
				if (read.end !== -1) ends++;
				depth = read.open;
			}
			expect(ends, page).toBe(0);
			expect(body_end(page.replaceAll('|', '')), page).toBe(
				page.replaceAll('|', '').lastIndexOf('</body>')
			);
		}
	});

	it('a template opened in an earlier chunk still hides a </body>: the depth goes in and comes out per chunk (#2548)', () => {
		expect(body_end('</body></template>x', 1)).toBe(-1);
		const later = '</body></template></body></html>';
		expect(body_end(later, 1)).toBe(later.lastIndexOf('</body>'));
		expect(body_end('<p></body>', 0)).toBe(3);
		expect(templates_open('<template><template></template>', 0)).toBe(1);
		expect(templates_open('</template></template><TEMPLATE >', 1)).toBe(1);
		expect(templates_open('<p>x</p>', 2)).toBe(2);
		expect(templates_open('<script>x="<template>"</script><div title="<template>">', 0)).toBe(0);
		expect(templates_open('<svg><template/></svg><!-- <template> -->', 0)).toBe(0);
		expect(templates_open('<template/><p>', 0)).toBe(1);
	});

	it('reports -1 for a chunk without the point (streamed head / body chunks)', () => {
		expect(locate('<html><head><title>t</title></head><body><p>')).toEqual({
			head_end: 28,
			body_end: -1
		});
		expect(locate('<p>more</p></body></html>')).toEqual({ head_end: -1, body_end: 11 });
		expect(locate('<p>middle</p>')).toEqual({ head_end: -1, body_end: -1 });
	});

	it('takes the LAST </body> — a script string mentioning it does not fool the tail', () => {
		const html = doc('<script>var s = "</body>";</script><p>after</p>');
		const s = locate(html);
		expect(html.slice(s.body_end)).toBe('</body></html>');
	});
});

describe('rope', () => {
	it("is the parts' join, byte for byte, over generated parts", () => {
		fc.assert(
			fc.property(
				fc.array(fc.string({ unit: 'binary', maxLength: 200 }), { maxLength: 12 }),
				(parts) => {
					expect(rope(parts)).toBe(parts.join(''));
				}
			),
			{ numRuns: 2_000 }
		);
		expect(rope([])).toBe('');
	});
});

describe('assemble', () => {
	it('places the head injection before </head> and the body injection before </body>', () => {
		const html = doc('<p>x</p>');
		const out = assemble(html, locate(html), null, '<meta name="h">', '<script>b</script>');
		expect(out).toBe(
			'<!doctype html><html><head><title>t</title><meta name="h"></head><body><p>x</p><script>b</script></body></html>'
		);
	});

	it('returns the very same string when there is nothing to inject', () => {
		const html = doc('<p>x</p>');
		expect(assemble(html, locate(html), null, '', '')).toBe(html);
	});

	it('swaps in a rewritten head slice (the deduped head) without touching the body', () => {
		const html = doc(
			'<p>body</p>',
			'<link rel="stylesheet" href="/a"><link rel="stylesheet" href="/a">'
		);
		const spans = locate(html);
		const head = '<!doctype html><html><head><link rel="stylesheet" href="/a">';
		expect(assemble(html, spans, head, '', '')).toBe(
			`${head}</head><body><p>body</p></body></html>`
		);
	});

	it('drops the body injection on a chunk with no </body> (streamed head chunk)', () => {
		const chunk = '<html><head><title>t</title></head><body><p>';
		expect(assemble(chunk, locate(chunk), null, '<meta name="h">', '<script>never</script>')).toBe(
			'<html><head><title>t</title><meta name="h"></head><body><p>'
		);
	});

	it('drops the head injection on a chunk with no </head> (streamed tail chunk)', () => {
		const chunk = '<p>tail</p></body></html>';
		expect(assemble(chunk, locate(chunk), null, '<meta name="never">', '<script>b</script>')).toBe(
			'<p>tail</p><script>b</script></body></html>'
		);
	});

	it('never runs String.replace on the document (an og.$ factory source with `$$` survives)', () => {
		const html = doc('<p>x</p>');
		const inject = '<script>globalThis.__OG_FNM={"t":(()=>`$$ ${1}`)}</script>';
		expect(assemble(html, locate(html), null, '', inject)).toContain(inject);
	});
});

describe('budget on a multi-MB document', () => {
	// A 2.6 MB body: locating + assembling must be a handful of bounded string operations, and the
	// only allocations are the small injected strings (V8 keeps slices and concatenations as views
	// and ropes — nothing here forces a flatten).
	const big = doc(`<div>${'x'.repeat(2_600_000)}</div>`);

	it('locate reads the head forward, never past its end, and the body from the back', () => {
		const head_close = big.indexOf('</head>');
		const forward: number[] = [];
		const back: string[] = [];
		const spies = scope();
		patch(
			spies,
			String.prototype,
			'indexOf',
			(index_of) =>
				function (this: string, ...args: [string, number?]) {
					const at = index_of.apply(this, args);
					if (this.length > 1_000_000) forward.push(at);
					return at;
				}
		);
		patch(
			spies,
			String.prototype,
			'lastIndexOf',
			(last_index_of) =>
				function (this: string, ...args: [string, number?]) {
					if (this.length > 1_000_000) back.push(args[0]);
					return last_index_of.apply(this, args);
				}
		);
		try {
			locate(big);
		} finally {
			spies.close();
		}
		expect(forward.length).toBeLessThan(16);
		for (const at of forward) expect(at).toBeLessThanOrEqual(head_close);
		expect(back).toEqual(['</body']);
	});

	it('assemble never calls replace/split/match on the big string', () => {
		const banned = ['replace', 'replaceAll', 'split', 'match', 'matchAll'] as const;
		const originals = Object.fromEntries(banned.map((k) => [k, String.prototype[k]]));
		const hits: string[] = [];
		for (const k of banned) {
			(String.prototype as unknown as Record<string, unknown>)[k] = function (
				this: string,
				...args: unknown[]
			) {
				if (this.length > 1_000_000) hits.push(k);
				return (originals[k] as (...a: unknown[]) => unknown).apply(this, args);
			};
		}
		try {
			const out = assemble(big, locate(big), null, '<meta name="h">', '<script>b</script>');
			expect(out.length).toBe(big.length + '<meta name="h">'.length + '<script>b</script>'.length);
		} finally {
			for (const k of banned)
				(String.prototype as unknown as Record<string, unknown>)[k] = originals[k];
		}
		expect(hits).toEqual([]);
	});

	it('the csr probe reads only the last 64 KB before </body>, not the document', () => {
		// Kit's boot sits at the end of the body — a bootstrap 3 MB up the page is not Kit's.
		const early = doc(`<script>var __sveltekit_x = 1;\x3C/script><i>${'y'.repeat(3_000_000)}</i>`);
		expect(html_has_kit_bootstrap(early, locate(early).body_end)).toBe(false);
		const late = doc(`<i>${'y'.repeat(3_000_000)}</i><script>var __sveltekit_x = 1;\x3C/script>`);
		expect(html_has_kit_bootstrap(late, locate(late).body_end)).toBe(true);
		// …and a side-channel payload inside the window still never counts (P0).
		const reflected = doc(
			`<i>${'y'.repeat(3_000_000)}</i><script type="application/ogygia-page">{"u":"?q=__sveltekit_x="}\x3C/script>`
		);
		expect(html_has_kit_bootstrap(reflected, locate(reflected).body_end)).toBe(false);
	});
});
