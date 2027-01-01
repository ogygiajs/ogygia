import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
	exports: Record<string, unknown>;
	publishConfig: { exports: Record<string, unknown> };
};

it('@ogygia/content/code.css is the code-block palette, in the source and the published build', () => {
	expect(pkg.exports['./code.css']).toBe('./src/site/code.css');
	expect(pkg.publishConfig.exports['./code.css']).toBe('./dist/site/code.css');
	const css = readFileSync(fileURLToPath(new URL('../src/site/code.css', import.meta.url)), 'utf8');
	for (const role of ['fg', 'comment', 'keyword', 'string', 'constant', 'function', 'type', 'tag'])
		expect(css).toMatch(new RegExp(`--twp-${role}: light-dark\\(`));
	expect(css).toContain('@layer ogygia');
});

it('theme.css brings code.css, so a site on the ogygia theme has the code colors', () => {
	const theme = readFileSync(
		fileURLToPath(new URL('../src/site/theme.css', import.meta.url)),
		'utf8'
	);
	expect(theme).toContain("@import './code.css';");
	expect(theme).not.toMatch(/--twp-\w+: light-dark/);
});
