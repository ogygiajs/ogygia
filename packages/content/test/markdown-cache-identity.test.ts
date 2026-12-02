// The on-disk markdown cache keys a page on everything its output depends on: which remark and
// rehype plugins run and with what options, which Shiki transformers decorate its fences, and the
// app's installed packages (#2279). A changed plugin never serves the output of the old one.
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __set_build_cache_root } from '@ogygia/compiler';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess, type MarkdownOptions } from '../src/markdown/index.ts';
import { install_identity } from '../src/markdown/cache-identity.ts';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'og-md-cache-identity-'));
__set_build_cache_root(tmp);
afterAll(() => {
	__set_build_cache_root(undefined);
	fs.rmSync(tmp, { recursive: true, force: true });
});

type Text = { type: string; value?: string; children?: Text[] };
const stamp = (opts: { mark: string }) => () => (tree: Text) => {
	const walk = (n: Text) => {
		if (n.type === 'text' && n.value) n.value = [n.value, opts.mark].join(' ');
		n.children?.forEach(walk);
	};
	walk(tree);
};
function shout() {
	return (tree: Text) => {
		const walk = (n: Text) => {
			if (n.type === 'text' && n.value) n.value = n.value.toUpperCase();
			n.children?.forEach(walk);
		};
		walk(tree);
	};
}
function stamp_with(this: unknown, opts: { mark: string }) {
	return stamp(opts)();
}

const content = `${dedent`
	# Intro

	plain words
`}\n`;

const compile = async (opts: MarkdownOptions, file = '/app/src/content/intro.md') => {
	const out = await ogygiaPreprocess(opts).markup!({ content, filename: file });
	return (out as { code: string }).code;
};

describe("the markdown cache follows the app's installs and config", () => {
	it('a changed lockfile or config file changes the identity', () => {
		const app = fs.mkdtempSync(path.join(tmp, 'app-'));
		fs.writeFileSync(path.join(app, 'pnpm-lock.yaml'), 'shiki: 3.0.0\n');
		fs.writeFileSync(path.join(app, 'vite.config.ts'), 'export default { a: 1 };\n');
		const first = install_identity(app);
		fs.writeFileSync(path.join(app, 'pnpm-lock.yaml'), 'shiki: 3.1.0\n');
		const upgraded = install_identity(app);
		fs.writeFileSync(path.join(app, 'vite.config.ts'), 'export default { a: 2 };\n');
		const configured = install_identity(app);
		expect(new Set([first, upgraded, configured]).size).toBe(3);
		expect(install_identity(app)).toBe(configured);
	});
});

describe('the markdown cache follows the plugins', () => {
	it("a remark plugin's changed options render the page again", async () => {
		const one = await compile({ remark: [[stamp_with, { mark: 'one' }]] });
		expect(one).toContain('plain words one');
		const two = await compile({ remark: [[stamp_with, { mark: 'two' }]] });
		expect(two).toContain('plain words two');
	});

	it('a swapped remark plugin renders the page again', async () => {
		await compile({ remark: [stamp({ mark: 'kept' })] }, '/app/src/content/b.md');
		const swapped = await compile({ remark: [shout] }, '/app/src/content/b.md');
		expect(swapped).toContain('PLAIN WORDS');
	});

	it('a Shiki transformer of the same name with other code re-keys every fence', async () => {
		const fence = `${dedent`
			\`\`\`ts
			const a = 1;
			\`\`\`
		`}\n`;
		type Pre = (node: { properties: Record<string, unknown> }) => void;
		const page = async (pre: Pre) =>
			(
				(await ogygiaPreprocess({
					transformers: [{ name: 'mark', pre }]
				} as MarkdownOptions).markup!({ content: fence, filename: '/app/src/content/c.md' })) as {
					code: string;
				}
			).code;
		expect(
			await page((node) => {
				node.properties['data-first'] = '';
			})
		).toContain('data-first');
		expect(
			await page((node) => {
				node.properties['data-second'] = '';
			})
		).toContain('data-second');
	});
});
