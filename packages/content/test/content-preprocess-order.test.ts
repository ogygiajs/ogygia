// Svelte runs preprocessor groups in list order, each group's markup, script and style before the
// next group starts: a group with a script or style step listed before the markdown preprocessor
// runs it on the raw markdown, code fences included. The content plugin reads the resolved list
// and stops the build, by code, when one does.
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Plugin } from 'vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { content, preprocess } from '../src/vite/index.ts';
import { bridge } from '../src/bridge.ts';
import { dedent } from '@ogygia/core/contract';

// the fence's `shown:` as the highlighter writes it: the name, tags between, then its colon
const TYPED_SHOWN_RE = /shown(<[^>]*>)*:/;

const saved: Partial<typeof bridge> = {};
beforeEach(() => {
	saved.markdownConfig = bridge.markdownConfig;
	saved.contentPresets = bridge.contentPresets;
	saved.markdownOrder = bridge.markdownOrder;
	bridge.markdownConfig = null;
	bridge.markdownOrder = 'unset';
});
afterEach(() => {
	bridge.markdownConfig = saved.markdownConfig ?? null;
	bridge.contentPresets = saved.contentPresets ?? null;
	bridge.markdownOrder = saved.markdownOrder ?? 'unset';
});

/** The content checks' config hook runs against a vite config whose svelte plugin resolved
 *  `preprocess` to `groups`. */
const resolve_with = (plugins: Plugin[], groups: unknown): void => {
	const svelte = { name: 'vite-plugin-svelte:config', api: { options: { preprocess: groups } } };
	const config = { plugins: [svelte, ...plugins] };
	const checks = plugins.find((p) => p.name === 'ogygia:content-checks');
	(checks!.configResolved as (c: unknown) => void).call({}, config);
};

test('vitePreprocess listed before the markdown preprocessor stops the build with a code that says to list it after', () => {
	const plugins = content({ markdown: {} }) as Plugin[];
	expect(() => resolve_with(plugins, [vitePreprocess(), ...preprocess()])).toThrow(
		/content_preprocess_order[\s\S]*vite-preprocess/
	);
});

test('the markdown preprocessor listed first, or no markdown preprocessor at all, builds', () => {
	const plugins = content({ markdown: {} }) as Plugin[];
	expect(() => resolve_with(plugins, [...preprocess(), vitePreprocess()])).not.toThrow();
	expect(() => resolve_with(plugins, [vitePreprocess()])).not.toThrow();
	expect(() => resolve_with(plugins, vitePreprocess())).not.toThrow();
});

test('a group with only a markup step before the markdown preprocessor builds: it has no step that reads a fence as code', () => {
	const plugins = content({ markdown: {} }) as Plugin[];
	const markup_only = { name: 'markup-only', markup: () => undefined };
	expect(() => resolve_with(plugins, [markup_only, ...preprocess()])).not.toThrow();
});

test('with the markdown preprocessor first, a fence\'s <script lang="ts"> is shown as written and the page\'s own is still compiled', async () => {
	content({ markdown: {} });
	const { preprocess: svelte_preprocess } = await import('svelte/compiler');
	const source = `${dedent`
		<script lang="ts">
			const real: number = 1;
		</script>

		\`\`\`svelte
		<script lang="ts">
			const shown: number = 2;
		</script>
		\`\`\`
	`}\n`;
	const flipped = await svelte_preprocess(
		source,
		[...preprocess(), vitePreprocess({ script: true })],
		{
			filename: '/app/src/content/a/+doc.md'
		}
	);
	expect(flipped.code).not.toContain('real: number');
	expect(flipped.code).toMatch(TYPED_SHOWN_RE);
	const old = await svelte_preprocess(source, [vitePreprocess({ script: true }), ...preprocess()], {
		filename: '/app/src/content/a/+doc.md'
	});
	expect(old.code).not.toMatch(TYPED_SHOWN_RE);
});
