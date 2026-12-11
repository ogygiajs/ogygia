// A streamed page is cut into chunks wherever its server's stream cuts it: inside a tag, a comment,
// a CDATA section, a script, a table. The scan carries what each chunk leaves open into the next,
// and keeps the page's open elements between chunks. Read in chunks, it must find, refuse and say
// split what it finds and refuses reading the page whole, cut by cut: an element a cut falls
// inside is said split, and every other one is found or refused as in one chunk.
import { expect, it } from 'vitest';
import { fc, fuzz, html_arb, markup_tokens_of } from '@ogygia/config/html-fuzz';
import { matcher, scan, scan_state } from '../src/scan.ts';

const X = matcher('x-');

const markup = html_arb({
	tags: [
		'x-a',
		'x-b',
		'div',
		'p',
		'b',
		'a',
		'table',
		'tr',
		'td',
		'svg',
		'math',
		'foreignObject',
		'template',
		'script',
		'style',
		'textarea',
		'body'
	],
	attrs: ['class', 'og-h', 'shadowrootmode', 'title'],
	values: ['0', 'open', '<x-a>', '-->'],
	texts: ['A', '<x-a>', '</x-a>', '<!--', '--!>', '<![CDATA[', ']]>', '<?x', '</ x', '<!x', '<'],
	exact_case: true
});

/** A page, and up to eight places to cut it. */
const cut_page = markup.chain((html) =>
	fc
		.uniqueArray(fc.integer({ min: 1, max: Math.max(1, html.length - 1) }), { maxLength: 8 })
		.map((at) => ({ html, at: at.filter((n) => n < html.length).sort((a, b) => a - b) }))
);

type Read = { spans: string[]; refused: string[]; split: string[] };

/** The page read in the chunks `at` cuts it into: each span by where it sits in the whole page. */
function read(html: string, at: readonly number[]): Read {
	const state = scan_state(true);
	const out: Read = { spans: [], refused: [], split: [] };
	let from = 0;
	for (const to of [...at, html.length]) {
		const r = scan(html.slice(from, to), X, state, false);
		for (const s of r.spans)
			out.spans.push(`${from + s.start}-${from + s.end} ${s.name} ${s.failed}`);
		for (const s of r.refused) out.refused.push(s.name);
		if (r.split !== null) out.split.push(r.split.name);
		from = to;
	}
	return out;
}

it('the scan finds, refuses and says split, read in chunks cut anywhere, what it finds and refuses read whole, but for the elements a cut falls inside', () => {
	fuzz(
		cut_page,
		({ html, at }) => {
			const whole = read(html, []);
			const cut = read(html, at);
			// an element with no end tag of its own ends where the tag that closes it starts, and stays
			// open until that tag is read whole (its end, as the browser's tokenizer cuts it)
			const tokens = markup_tokens_of(html);
			const inside = (span: string) => {
				const [start, end] = span.split(' ')[0]!.split('-').map(Number) as [number, number];
				const closer = span.endsWith(' null')
					? end
					: (tokens.find((t) => t.start === end)?.end ?? end);
				return at.some((c) => start < c && (c < end || c < closer));
			};
			const kept = whole.spans.filter((s) => !inside(s));
			expect(cut.spans, JSON.stringify({ html, at })).toEqual(kept);
			if (kept.length < whole.spans.length)
				expect(cut.split.length, JSON.stringify({ html, at })).toBeGreaterThan(0);
			if (whole.spans.length === kept.length && cut.split.length === 0)
				expect(cut.refused, JSON.stringify({ html, at })).toEqual(whole.refused);
		},
		{ runs: 2000 }
	);
});
