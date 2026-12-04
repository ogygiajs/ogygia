import { expect, it } from 'vitest';
import { ogygiaPreprocess } from '../src/markdown/index.ts';

const compile = async (content: string, anchors = true): Promise<string> => {
	const out = await ogygiaPreprocess({ headingAnchors: anchors }).markup!({
		content,
		filename: `/x/explicit-${Date.now()}.md`
	});
	return (out as { code: string }).code;
};

it('a heading with an explicit {#id} keeps no space where the id was', async () => {
	expect(await compile('## Hello {#custom}\n')).toContain('>Hello<a class="og-heading-anchor"');
	expect(await compile('## Hello {#custom}\n', false)).toContain('>Hello</h2>');
	expect(await compile('## Hello `x` {#custom}\n', false)).toContain('<code>x</code></h2>');
	expect(await compile('## 1 &lt; 2 \\{b\\} {#custom}\n', false)).toContain(
		'>1 &lt; 2 &#123;b&#125;</h2>'
	);
});
