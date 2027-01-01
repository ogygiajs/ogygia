import { describe, expect, it } from 'vitest';
import { MarkupCursor, OpenElements } from '@ogygia/core/internal/instruments';
import { matcher, scan, scan_state } from '../src/scan.ts';

const X = matcher('x-');

function names(chunks: readonly string[]): string[][] {
	const state = scan_state(true);
	return chunks.map((c) =>
		scan(c, X, state, false, true).spans.map((s) => c.slice(s.start, s.end))
	);
}

describe('a comment a chunk leaves open', () => {
	it('hides the tags after it, in that chunk and the next, until it closes', () => {
		expect(names(['<p><!-- <x-a>a</x-a>', ' <x-b>b</x-b> --><x-c>c</x-c>'])).toEqual([
			[],
			['<x-c>c</x-c>']
		]);
	});

	it('hides them to the end of the response when it never closes', () => {
		expect(names(['<p><!-- <x-a>a</x-a>', ' <x-b>b</x-b>', '<x-c>c</x-c>'])).toEqual([[], [], []]);
	});

	it('is open when its `--` and `>` come in two chunks', () => {
		expect(names(['<p><!-- a --', '><x-c>c</x-c>'])).toEqual([[], ['<x-c>c</x-c>']]);
	});

	it('leaves the chunk unsafe for a script', () => {
		const state = scan_state(true);
		expect(scan('<p>a</p><!-- open', X, state, false, true).safe).toBe(false);
		expect(scan(' still -->', X, state, false, true).safe).toBe(true);
	});
});

it('a comment, a bogus comment, an SVG CDATA section or a short opener cut across chunks anywhere before an element ends where the browser ends it: the element after it is found as in one chunk (#2422)', () => {
	const found = (chunks: readonly string[]) => {
		const state = scan_state(true);
		return chunks
			.flatMap((c) =>
				scan(c, matcher('x-'), state, false).spans.map((s) => c.slice(s.start, s.end))
			)
			.join('');
	};
	for (const html of [
		'<p><!--a>b--><x-a>1</x-a>',
		'<p><!x a>b<x-a>2</x-a>',
		'<p></ a>b<x-a>3</x-a>',
		'<p><?a>b<x-a>4</x-a>',
		'<p><!--abcdefg--!><x-a>5</x-a>',
		'<p><!-x>b<x-a>6</x-a>',
		'<svg><![CDATA[a>b</svg><x-a>no</x-a>]]></svg><x-a>7</x-a>'
	]) {
		const end = html.indexOf('<x-a');
		for (let a = 1; a < end; a++)
			for (let b = a + 1; b <= end; b++) {
				const chunks = [html.slice(0, a), html.slice(a, b), html.slice(b)];
				expect(found(chunks), JSON.stringify(chunks)).toBe(found([html]));
			}
	}
});

describe('a table the browser moved text out of', () => {
	it('leaves an element after the table closes found, as the browser builds it as written', () => {
		expect(names(['<table>A</table><x-card og-h="1">C<b>D</b></x-card>'])).toEqual([
			['<x-card og-h="1">C<b>D</b></x-card>']
		]);
	});

	it('refuses an element the moved text sits in, or one opened inside the table', () => {
		for (const html of [
			'<x-card><table>A</table></x-card>',
			'<table>A<x-card>c</x-card></table>'
		]) {
			const state = scan_state(true);
			const out = scan(html, X, state, false, true);
			expect(out.spans, html).toEqual([]);
			expect(
				out.refused.map((r) => r.name),
				html
			).toEqual(['x-card']);
		}
	});
});

it('each span’s context names the open elements (and the formatting elements opened again among them) a fresh walk finds around it, after the open elements change under contexts built earlier (#2433)', () => {
	const PIECES = [
		'<div>',
		'</div>',
		'<form>',
		'</form>',
		'<p>',
		'</p>',
		'<b>',
		'</b>',
		'<span>',
		'</span>',
		'<ul><li>',
		'<x-a></x-a>',
		'a'
	];
	let seed = 2433;
	const rnd = (n: number) => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed % n;
	};
	const open_at = (html: string) => {
		const elements = new OpenElements();
		for (const at = new MarkupCursor(html, elements); at.next(););
		const top = elements.height - 1;
		const out: string[] = [];
		for (let i = 0; i <= top; i++) {
			out.push(...elements.reopened(i));
			if (i < top) out.push(elements.name_at(i));
		}
		return out;
	};
	let spans = 0;
	for (let run = 0; run < 500; run++) {
		const html = Array.from({ length: 30 }, () => PIECES[rnd(PIECES.length)]).join('');
		for (const span of scan(html, X, scan_state(true), false, true).spans) {
			expect(span.context.names(), html).toEqual(
				open_at(html.slice(0, html.indexOf('>', span.start) + 1))
			);
			spans++;
		}
	}
	expect(spans).toBeGreaterThan(500);
});

const spans_in = (chunks: readonly string[]) => {
	const state = scan_state(true);
	return chunks.flatMap((c) =>
		scan(c, matcher('x-'), state, false).spans.map((s) => c.slice(s.start, s.end))
	);
};

const RAW_CASES = [
	'<p><script>a<!--b<script>c</script>d-->e</script><x-a>1</x-a>',
	'<p><script>pad pad<!--<script></script>--></script><x-a>2</x-a>',
	'<p><script>pad pad pad<!-->a</script><x-a>3</x-a>',
	'<p><script>pad pad pad<!--->a</script><x-a>4</x-a>',
	'<p><script>pad pad<!--a b c</script><x-a>5</x-a>',
	'<p><script>pad<!--<script>a--><x-a>no</x-a></script><x-a>6</x-a>',
	'<p><script>pad<!--<script>a</script ><x-a>no</x-a>--></script><x-a>7</x-a>',
	'<p><script>a<!--b<scripts>c</script>d</script><x-a>8</x-a>',
	'<p><script>pad<!--<script/>x</script/>y-->z</script><x-a>9</x-a>',
	'<p><script>pad<!--<script\t>x-->y<!--z--->w</script\n><x-a>10</x-a>',
	'<p><script>a<!--<script>b<!--c</script>d<!--<script>e-->f</script><x-a>11</x-a>',
	'<p><style>a</styl b</styles c</style ><x-a>12</x-a>',
	'<p><textarea>pad <x-a>no</x-a></textarea><x-a>13</x-a>',
	'<p><title>pad pad</title\n><x-a>14</x-a>'
];

it('a script, a style or another raw-text element cut across chunks anywhere, through escaped and double-escaped runs, ends where the browser ends it: the element after it is found as in one chunk (#2482)', () => {
	for (const html of RAW_CASES) {
		const whole = spans_in([html]);
		const end = html.lastIndexOf('<x-a');
		expect(whole, html).toEqual([html.slice(end)]);
		for (let a = 1; a < end; a++)
			for (let b = a + 1; b <= end; b++) {
				const chunks = [html.slice(0, a), html.slice(a, b), html.slice(b)];
				expect(spans_in(chunks), JSON.stringify(chunks)).toEqual(whole);
			}
	}
});

it('a script built from escape runs and cut into many small chunks finds the same elements as one chunk (#2482)', () => {
	const PIECES = [
		'<!--',
		'-->',
		'<script>',
		'</script>',
		'<script ',
		'</script/',
		'-',
		'--',
		'<',
		'>',
		'a',
		' ',
		'<!-->',
		'<scrip',
		't>'
	];
	let seed = 2482;
	const rnd = (n: number) => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed % n;
	};
	for (let run = 0; run < 2000; run++) {
		const body = Array.from({ length: 4 + rnd(20) }, () => PIECES[rnd(PIECES.length)]).join('');
		const html = `<p><script>${body}</script>`;
		const chunks: string[] = [];
		for (let at = 0; at < html.length;) {
			const n = 1 + rnd(12);
			chunks.push(html.slice(at, at + n));
			at += n;
		}
		chunks.push('<x-a>end</x-a>');
		expect(spans_in(chunks), JSON.stringify(chunks)).toEqual(spans_in([html, '<x-a>end</x-a>']));
	}
});

it('a matched element written in upper case is found alone in its chunk, and said split across chunks with no match, as one in lower case (#2814)', () => {
	const read = (chunks: readonly string[]) => {
		const state = scan_state(true);
		return chunks.map((c) => {
			const r = scan(c, X, state, false);
			return {
				spans: r.spans.map((s) => c.slice(s.start, s.end)),
				split: r.splits.map((s) => s.name)
			};
		});
	};
	for (const html of ['<X-A>a</X-A>', '<p>a</p><X-B>b</X-B>']) {
		const el = html.slice(html.indexOf('<X'));
		expect(read([html]), html).toEqual([{ spans: [el], split: [] }]);
	}
	expect(read(['<p>a', '<', 'X-A>a</X-A>']).at(-1)).toEqual({ spans: [], split: ['x-a'] });
});

describe('a chunk that ends inside a tag (#2813)', () => {
	const read = (chunks: readonly string[]) => {
		const state = scan_state(true);
		let from = 0;
		const out: { spans: string[]; refused: string[] } = { spans: [], refused: [] };
		for (const c of chunks) {
			const r = scan(c, X, state, false);
			for (const s of r.spans)
				out.spans.push(
					`${from + s.start}-${from + s.end} ${s.context.names().join(' > ')}`.trimEnd()
				);
			for (const s of r.refused) out.refused.push(s.name);
			from += c.length;
		}
		return out;
	};

	it('in a table: the element in its cell is found, as in one chunk, not refused for text the table never held', () => {
		const html = '<x-b></x-b><table><td><x-a></x-a></td></table>';
		for (const at of [19, 20])
			expect(read([html.slice(0, at), html.slice(at)]), String(at)).toEqual(read([html]));
		expect(read([html]).refused).toEqual([]);
	});

	it('after the body ended: the element after it is read as in one chunk, the walk not contested', () => {
		const html = '<b><body></body><math><x-a></x-a></math>';
		expect(read([html.slice(0, 17), html.slice(17)])).toEqual(read([html]));
	});

	it('after a formatting element a closing tag cut: the element after it has the context the browser builds, as in one chunk', () => {
		const html = '<x-b></x-b><p><b>x</p><div><x-a></x-a></div>';
		const whole = read([html]);
		expect(whole.spans[1]).toBe('27-38 div > b');
		for (let at = 22; at < 27; at++)
			expect(read([html.slice(0, at), html.slice(at)]), String(at)).toEqual(whole);
	});
});
