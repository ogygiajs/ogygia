/**
 * The rewrite's choices that are decisions, not lifecycles (internal/notes/FORMAL.md, "Decisions"):
 * each is a function of a few finite inputs, so every combination is listed as a `decisions()`
 * table whose `decide` runs the real code, and checked against rules written from the docs, with
 * each row's answer worked out from the row alone. Each rule has a planted bug, a decide that gets
 * it wrong the way the code could, which the rule must catch: a rule nothing can break checks
 * nothing.
 */
import { describe, expect, it } from 'vitest';
import { decisions, type Decisions } from '@ogygia/machine';
import { check, count } from '@ogygia/machine/testing';
import { closes_all } from '../src/reversible.ts';

type Rules<I, P> = Record<
	string,
	(r: { input: I; plan: P } | { input: I; refused: string }) => boolean
>;

/** `table` holds every rule; each planted table breaks the rule it names. */
function holds<I, P>(
	table: Decisions<I, P>,
	rules: Rules<I, P>,
	planted: Record<string, { breaks: string; table: Decisions<I, P> }>
): void {
	expect(check(table, rules)).toBe(count(table));
	for (const [name, bug] of Object.entries(planted)) {
		expect(rules[bug.breaks], `${name} breaks a rule of the table`).toBeDefined();
		expect(
			() => check(bug.table, { [bug.breaks]: rules[bug.breaks]! }),
			`planted bug ${name} is caught by ${bug.breaks}`
		).toThrow(bug.breaks);
	}
}

describe('whether a render closes what it opens, by how it ends (#2413, #2438)', () => {
	/** How a render's HTML ends, after an element it closed: each tail, straight after the element,
	 *  is refused or not (said here, never read from the code). A tail is refused when it leaves a tag,
	 *  a comment or a plaintext open, or is a bare `</>` (the browser drops it, but the check does not
	 *  try to be sure of that and refuses, failing safe). `<!-->` ends its comment at once. */
	const TAILS = {
		'': false,
		'<': true,
		'< ': false,
		'1 < 2': false,
		'a <3': false,
		'&lt;': false,
		'<a': true,
		'<a b="c': true,
		'</': true,
		'</a': true,
		'</ x': true,
		'</ x>': false,
		'</>': true,
		'<!': true,
		'<!x': true,
		'<!x>': false,
		'<?x': true,
		'<?x>': false,
		'<!-- x': true,
		'<!-- x --': true,
		'<!-- x -->': false,
		'<!---->': false,
		'<!-->': false,
		'<!--<script>': true,
		'<![CDATA[x': true,
		'<plaintext>': true,
		'<br>': false
	} as const;
	type Tail = keyof typeof TAILS;
	/** The tails that, inside a script, keep its `</script>` from closing it: after `<!--<script>`
	 *  the browser reads `</script>` as the end of the inner script, so the outer one never closes. */
	const HIDES_SCRIPT_END: ReadonlySet<Tail> = new Set(['<!--<script>']);
	/** Where the tail sits: straight after the element, inside a raw-text element written with its
	 *  end tag, or inside a script the render never closes. */
	const WRAPS = ['none', 'script', 'style', 'textarea', 'title', 'open_script'] as const;
	type In = { wrap: (typeof WRAPS)[number]; tail: Tail };
	const html = (i: In): string => {
		const tail = i.tail;
		if (i.wrap === 'none') return `<x-a>a</x-a>${tail}`;
		if (i.wrap === 'open_script') return `<x-a>a</x-a><script>${tail}`;
		return `<x-a>a</x-a><${i.wrap}>${tail}</${i.wrap}>`;
	};
	const named = (decide: (i: In) => boolean) =>
		decisions({
			name: 'render closes all',
			inputs: { wrap: WRAPS, tail: Object.keys(TAILS) as Tail[] } as const,
			decide
		});
	const real = (i: In) => closes_all(html(i));
	/** A script the render leaves open: no `</script>` follows, or a tail hides the one that does. */
	const script_left_open = (i: In) =>
		i.wrap === 'open_script' || (i.wrap === 'script' && HIDES_SCRIPT_END.has(i.tail));
	const rules: Rules<In, boolean> = {
		/** The rewrite changelog (#2438): "A render whose HTML ends in a lone `<` now fails with
		 *  `rewrite_element_failed`, since the page text after it could join it into a tag"; #2413:
		 *  closes_all refuses a render that leaves a comment open. A render that ends inside a tag,
		 *  a comment or a plaintext, or in a bare `</>`, is refused. */
		'a render that ends inside a tag or a comment is refused': (r) =>
			!('plan' in r) || r.input.wrap !== 'none' || !TAILS[r.input.tail] || r.plan === false,
		/** #2438: "`1 < 2`, a `< ` before a space, and a `<` inside a script" close. A `<` that is
		 *  text, a tag or comment that ends (`<!-->` ends at once), or a `<` inside a style, textarea,
		 *  title or script that its end tag closes, leaves nothing open. */
		'a < that is text, or inside raw text its end tag closes, leaves the render closed': (r) =>
			!('plan' in r) ||
			script_left_open(r.input) ||
			(r.input.wrap === 'none' && TAILS[r.input.tail]) ||
			r.plan === true,
		/** The rewrite docs (failures): "A result whose HTML doesn't close what it opens fails too,
		 *  since it would swallow the rest of the page." A script left open is refused, whatever it
		 *  holds, whether no `</script>` follows or a `<!--<script>` hides the one that does. */
		'a raw-text element left open is refused': (r) =>
			!('plan' in r) || !script_left_open(r.input) || r.plan === false
	};

	it('every tail in every place: the real check holds each rule, and each planted bug breaks its own', () => {
		holds(named(real), rules, {
			/** the bug #2438 fixed */
			lone_lt_closes: {
				breaks: 'a render that ends inside a tag or a comment is refused',
				table: named((i) => (i.wrap === 'none' && i.tail === '<') || real(i))
			},
			/** the bug #2413 fixed: an unclosed comment read as text */
			open_comment_closes: {
				breaks: 'a render that ends inside a tag or a comment is refused',
				table: named((i) => (i.wrap === 'none' && i.tail.startsWith('<!--')) || real(i))
			},
			raw_lt_refused: {
				breaks: 'a < that is text, or inside raw text its end tag closes, leaves the render closed',
				table: named((i) => (i.wrap !== 'none' && i.tail.includes('<') ? false : real(i)))
			},
			open_raw_closes: {
				breaks: 'a raw-text element left open is refused',
				table: named((i) => i.wrap === 'open_script' || real(i))
			},
			/** a script read as closed at its `</script>`, though a `<!--<script>` hid it */
			hidden_script_end_closes: {
				breaks: 'a raw-text element left open is refused',
				table: named((i) => (i.wrap === 'script' && i.tail === '<!--<script>') || real(i))
			},
			/** `<!-->` read as a comment still open, though the browser ends it there */
			early_close_refused: {
				breaks: 'a < that is text, or inside raw text its end tag closes, leaves the render closed',
				table: named((i) => (i.wrap === 'none' && i.tail === '<!-->' ? false : real(i)))
			}
		});
	});
});
