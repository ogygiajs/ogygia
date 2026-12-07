// `:::` containers (src/markdown/containers.ts) write the author's title into the .svx source as
// Svelte markup: it stays text, whatever it holds.
import { describe, expect, it } from 'vitest';
import { container_lines } from '../src/markdown/containers.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { compiled } from './_compile.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const title = (src: string) =>
	container_lines(src).code.match(
		/<(?:p|summary) class="og-admonition-title">(.*)<\/(?:p|summary)>/
	)?.[1];

describe('a container title', () => {
	it('holding { } stays text: Svelte never reads it as an expression (#469)', () => {
		expect(
			title(dedent`
			::: tip Use {count} here
			body
			:::
		`)
		).toBe('Use &#123;count&#125; here');
		expect(
			title(dedent`
			::: details {open}
			body
			:::
		`)
		).toBe('&#123;open&#125;');
	});

	it('holding markup characters stays text', () => {
		expect(
			title(dedent`
			::: warning a <b> & "c"
			body
			:::
		`)
		).toBe('a &lt;b&gt; &amp; "c"');
	});

	it('with none falls back to the kind’s label', () => {
		expect(
			title(dedent`
			::: tip
			body
			:::
		`)
		).toBe('TIP');
	});
});

describe('a container', () => {
	it('written tight (no blank lines) still gets blank lines around its body, so Markdown renders inside', () => {
		expect(
			container_lines(dedent`
			::: tip
			**bold**
			:::
		`).code
		).toBe(
			`\n${dedent`
				<div class="og-admonition og-admonition-tip" role="note">
				<p class="og-admonition-title">TIP</p>

				**bold**

				</div>
			`}\n`
		);
	});

	it('of an alias kind is styled as the kind it folds onto, under its own label', () => {
		const opened = (src: string) => container_lines(src).code.split('\n')[1];
		expect(
			opened(dedent`
			::: note
			x
			:::
		`)
		).toBe('<div class="og-admonition og-admonition-info" role="note">');
		expect(
			opened(dedent`
			::: caution
			x
			:::
		`)
		).toBe('<div class="og-admonition og-admonition-warning" role="note">');
		expect(
			title(dedent`
			::: note
			x
			:::
		`)
		).toBe('NOTE');
		expect(
			title(dedent`
			::: caution
			x
			:::
		`)
		).toBe('CAUTION');
	});

	it('`details` is a collapsible <details> with a <summary> title', () => {
		const out = container_lines(dedent`
			::: details More
			x
			:::
		`).code;
		expect(out).toContain('<details class="og-admonition og-admonition-details">');
		expect(out).toContain('<summary class="og-admonition-title">More</summary>');
		expect(out).toContain('</details>');
	});

	it('inside fenced code is left as it is, whichever fence holds it', () => {
		for (const fence of ['```', '~~~']) {
			const src = [`${fence}md`, '::: tip', 'x', ':::', fence].join('\n');
			expect(container_lines(src).code).toBe(src);
		}
		const mixed = dedent`
			~~~
			\`\`\`
			::: tip
			~~~
		`;
		expect(container_lines(mixed).code).toBe(mixed);
	});

	it('nested containers close in order; an open one the author never closed is closed at the end', () => {
		const out = container_lines(dedent`
			::: details A
			::: warning
			INNER
			:::
			OUTER
		`).code;
		expect(out.indexOf('</div>')).toBeGreaterThan(out.indexOf('INNER'));
		expect(out.indexOf('</div>')).toBeLessThan(out.indexOf('OUTER'));
		expect(out.indexOf('</details>')).toBeGreaterThan(out.indexOf('OUTER'));
	});
});

describe('container line ends', () => {
	for (const [name, eol] of [
		['a lone CR', '\r'],
		['CRLF', '\r\n'],
		['LF', '\n']
	] as const) {
		it(`a page whose lines end in ${name} opens its container, and each line maps to its own source line`, () => {
			const { code, from } = container_lines(['a', '::: tip', 'b', ':::', 'c'].join(eol));
			expect(code).toContain('og-admonition-tip');
			const lines = code.split('\n');
			expect(from![lines.indexOf('b')]).toBe(2);
			expect(from![lines.indexOf('c')]).toBe(4);
		});
	}

	it('a titled container on a CRLF page opens with its title, which main left as text', () => {
		const { code } = container_lines(['::: tip Heads up', 'b', ':::'].join('\r\n'));
		expect(code).toContain('og-admonition-tip');
		expect(code).toContain('>Heads up</p>');
	});

	it('a link after a container on a page with a lone CR above it reports its own source line', async () => {
		const code = await compiled(ogygiaPreprocess(), {
			content: ['# T\rx', '', '::: tip', 'b', ':::', '', '[next](/next)'].join('\n'),
			filename: '/x/cr-links.svx'
		});
		const metadata = JSON.parse(/export const metadata = (\{.*\});/.exec(code)![1]!) as {
			links: { href: string; line: number }[];
		};
		expect(metadata.links).toEqual([{ href: '/next', text: 'next', line: 8 }]);
	});
});
