// A RENDER'S START TAG IS READ AS THE BROWSER READS IT. Whatever whitespace, slashes, quotes and
// letter case a render writes around ogygia's marks, the server reads the same attributes parse5
// (the HTML spec's parser) does: a host is planned exactly when the browser will see its og-h and
// its og-shadow, and a planned host gets the keys of the sheets it uses in that og-shadow.
import { describe, expect, it } from 'vitest';
import { elements, fc, fuzz, parse_in } from '@ogygia/config/html-fuzz';
import { mark, restored_ids, settle, with_used_sheets } from '../src/reversible.ts';

const SEPS = [' ', '\t', '\n', '\f', '\r', '\r\n', '\n\t', '/', ' /', '/\n', '//'];
const EQ = ['=', ' =', '= ', '\n=\t'];

interface Attr {
	name: string;
	value: string | null;
	quote: '"' | "'" | '';
	sep: string;
	eq: string;
}

const casing = (name: string) =>
	fc.constantFrom(name, name.toUpperCase(), name[0].toUpperCase() + name.slice(1));

const attr = (names: fc.Arbitrary<string>, values: fc.Arbitrary<string | null>) =>
	fc.record({
		name: names,
		value: values,
		quote: fc.constantFrom('"' as const, "'" as const, '' as const),
		sep: fc.constantFrom(...SEPS),
		eq: fc.constantFrom(...EQ)
	});

const host_attrs = fc
	.tuple(
		attr(casing('og-h'), fc.constant('0')),
		fc.option(attr(casing('og-shadow'), fc.constantFrom('k', '', null)), { nil: undefined }),
		fc.array(
			attr(
				fc.constantFrom('class', 'data-og-shadow', 'xog-h', 'title'),
				fc.constantFrom(
					'own',
					'og-shadow=k',
					' og-h="1"',
					'a b',
					'a<b og-shadow og-h=0>',
					'<i og-h=1'
				)
			),
			{ maxLength: 3 }
		),
		fc.boolean()
	)
	.chain(([h, shadow, rest, tight]) =>
		fc
			.shuffledSubarray([h, ...(shadow ? [shadow] : []), ...rest], {
				minLength: 1 + (shadow ? 1 : 0) + rest.length
			})
			.map((list) => ({ list, tight }))
	);

/** The start tag `<x-card …>` with `list` written out; `tight`: no separator after a quoted value. */
function start_tag(list: readonly Attr[], tight: boolean): string {
	const s = ['<x-card'];
	let quoted = false;
	let unquoted = false;
	for (const a of list) {
		if (!(tight && quoted)) s.push(unquoted && a.sep.startsWith('/') ? ` ${a.sep}` : a.sep);
		unquoted = false;
		if (a.value === null) {
			s.push(a.name);
			quoted = false;
			continue;
		}
		const q = a.quote === '' && /[\s"'=<>`&/]|^$/.test(a.value) ? '"' : a.quote;
		const value =
			q === ''
				? a.value
				: a.value.replaceAll('&', '&amp;').replaceAll(q, q === '"' ? '&quot;' : '&#39;');
		s.push(`${a.name}${a.eq}${q}${value}${q}`);
		quoted = q !== '';
		unquoted = !quoted;
	}
	return `${s.join('')}${quoted || list.length === 0 ? '' : ' '}>`;
}

const host_of = (html: string) => elements(parse_in(html)).find((e) => e.name === 'x-card')!;
const ID = /^(0|[1-9]\d*)$/;

/** The host ids the browser sees planned: each element whose og-h is an id and that has og-shadow. */
const planned_in = (html: string) =>
	new Set(
		elements(parse_in(html))
			.filter((e) => ID.test(e.attrs.get('og-h') ?? '') && e.attrs.has('og-shadow'))
			.map((e) => Number(e.attrs.get('og-h')))
	);

/** The ids of the elements the browser sees an og-h id on. */
const marked_in = (html: string) =>
	new Set(
		elements(parse_in(html))
			.filter((e) => ID.test(e.attrs.get('og-h') ?? ''))
			.map((e) => Number(e.attrs.get('og-h')))
	);

describe('the marks on a render’s start tag', () => {
	it('a host is planned exactly when the browser sees a host id in its og-h and an og-shadow on it', () => {
		const m = mark('<x-card class="own">x <i>in</i></x-card>', 'region', false)!;
		const gt = m.html.indexOf('>');
		fuzz(
			host_attrs,
			({ list, tight }) => {
				const rendered = `${start_tag(list, tight)}${m.html.slice(gt + 1)}`;
				const planned = planned_in(rendered);
				const s = settle(rendered, m.record);
				expect(s.planned, JSON.stringify(rendered)).toBe(planned.size);
				expect(restored_ids(s.html), JSON.stringify(rendered)).toEqual(planned);
				expect(marked_in(s.html), JSON.stringify(rendered)).toEqual(planned);
			},
			{ runs: 500 }
		);
	});

	it('a host the browser sees og-h and og-shadow on gets the keys of the sheets it uses in that og-shadow', () => {
		const all = { key: 'u', all: true, tags: new Set<string>(), classes: new Set<string>() };
		fuzz(
			host_attrs,
			({ list, tight }) => {
				const rendered = `${start_tag(list, tight)}x</x-card>`;
				const before = host_of(rendered).attrs;
				const after = host_of(with_used_sheets(rendered, [all])).attrs;
				const shadow = before.get('og-shadow');
				const planned = before.has('og-h') && shadow !== undefined;
				expect(after.get('og-shadow'), JSON.stringify(rendered)).toBe(
					planned ? [...shadow.split(/[\t\n\f\r ]/).filter(Boolean), 'u'].join(' ') : shadow
				);
			},
			{ runs: 500 }
		);
	});
});
