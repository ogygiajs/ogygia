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
import { cache_identity, install_identity } from '../src/markdown/cache-identity.ts';
import { bridge } from '../src/bridge.ts';
import { warm_shiki } from './_shiki-warm.ts';

warm_shiki();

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
	it('reads a CommonJS Vite config too', () => {
		const dir = (config?: string) => {
			const d = fs.mkdtempSync(path.join(tmp, 'app-'));
			fs.writeFileSync(path.join(d, 'pnpm-lock.yaml'), 'shiki: 3.0.0\n');
			if (config) fs.writeFileSync(path.join(d, 'vite.config.cjs'), config);
			return install_identity(d);
		};
		expect(dir('module.exports = { a: 1 };\n')).not.toBe(dir());
	});

	it('an app with another lockfile or config file has another identity', () => {
		const app = (lock: string, config: string) => {
			const dir = fs.mkdtempSync(path.join(tmp, 'app-'));
			fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), lock);
			fs.writeFileSync(path.join(dir, 'vite.config.ts'), config);
			return install_identity(dir);
		};
		const first = app('shiki: 3.0.0\n', 'export default { a: 1 };\n');
		const upgraded = app('shiki: 3.1.0\n', 'export default { a: 1 };\n');
		const configured = app('shiki: 3.0.0\n', 'export default { a: 2 };\n');
		expect(new Set([first, upgraded, configured]).size).toBe(3);
	});

	it('a dev restart after a vite.config edit (one process, a new preprocessor) re-keys the page', async () => {
		const dir = fs.mkdtempSync(path.join(tmp, 'app-'));
		fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'shiki: 3.0.0\n');
		fs.writeFileSync(path.join(dir, 'vite.config.ts'), 'export default { a: 1 };\n');
		const saved = bridge.root;
		bridge.root = dir;
		try {
			const entries = () => fs.readdirSync(path.join(tmp, 'markup')).length;
			const file = '/app/src/content/restart.md';
			await ogygiaPreprocess().markup!({ content, filename: file });
			const before = entries();
			fs.writeFileSync(path.join(dir, 'vite.config.ts'), 'export default { a: 2 };\n');
			await ogygiaPreprocess().markup!({ content, filename: file });
			expect(entries()).toBe(before + 1);
		} finally {
			bridge.root = saved;
		}
	});

	it('reads the app at the Vite root, not the process’s folder', async () => {
		const one = fs.mkdtempSync(path.join(tmp, 'app-'));
		const two = fs.mkdtempSync(path.join(tmp, 'app-'));
		fs.writeFileSync(path.join(one, 'pnpm-lock.yaml'), 'shiki: 3.0.0\n');
		fs.writeFileSync(path.join(two, 'pnpm-lock.yaml'), 'shiki: 3.1.0\n');
		const saved = bridge.root;
		try {
			const entries = () => fs.readdirSync(path.join(tmp, 'markup')).length;
			const file = '/app/src/content/root.md';
			bridge.root = one;
			await ogygiaPreprocess().markup!({ content, filename: file });
			const before = entries();
			bridge.root = two;
			await ogygiaPreprocess().markup!({ content, filename: file });
			expect(entries()).toBe(before + 1);
		} finally {
			bridge.root = saved;
		}
	});
});

describe('cache_identity over any config value', () => {
	it('reads Map and Set contents, and takes a BigInt', () => {
		expect(cache_identity(new Map([['a', 1]]))).not.toBe(cache_identity(new Map([['a', 2]])));
		expect(cache_identity(new Set([1]))).not.toBe(cache_identity(new Set([2])));
		expect(() => cache_identity({ n: 10n })).not.toThrow();
		expect(cache_identity({ n: 10n })).not.toBe(cache_identity({ n: 11n }));
	});
});

describe('the markdown cache follows the fence pipeline', () => {
	it('a meta parser with other code renders the fence again', async () => {
		const fence = `${dedent`
			\`\`\`ts
			const a = 1;
			\`\`\`
		`}\n`;
		type Parser = (f: { source: string }) => { source: string };
		const page = async (parser: Parser) =>
			(
				(await ogygiaPreprocess({ code: { meta: [parser] } } as unknown as MarkdownOptions).markup!(
					{
						content: fence,
						filename: '/app/src/content/m.md'
					}
				)) as { code: string }
			).code;
		expect(await page((f) => ({ ...f, source: f.source.replace('a', 'first_name') }))).toContain(
			'first_name'
		);
		expect(await page((f) => ({ ...f, source: f.source.replace('a', 'second_name') }))).toContain(
			'second_name'
		);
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
