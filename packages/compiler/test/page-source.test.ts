// The page-reads plugin reads a component as the app's Svelte preprocessors leave it, so a read a
// preprocessor adds is seen (#2408).
import { describe, expect, it } from 'vitest';
import type { PreprocessorGroup } from 'svelte/compiler';
import { page_source } from '../src/vite/page-source.ts';

const tag: PreprocessorGroup = {
	name: 'tag',
	markup: ({ content }) => ({ code: `${content}<p>{page.data.user}</p>` }),
	script: ({ content }) => ({ code: `${content}let added = 1;` })
};
let styled = 0;
const style_only: PreprocessorGroup = {
	name: 'style',
	style: ({ content }) => {
		styled++;
		return { code: content };
	}
};

describe('page_source', () => {
	it("a component's markup and script go through the app's preprocessors", async () => {
		const source = page_source({ preprocess: [tag] });
		expect(await source('/app/A.svelte', '<script>let a;</script><p>a</p>')).toBe(
			'<script>let a;let added = 1;</script><p>a</p><p>{page.data.user}</p>'
		);
	});

	it('a style step is never run: it can only change CSS', async () => {
		styled = 0;
		const source = page_source({ preprocess: style_only });
		expect(await source('/app/A.svelte', '<p>a</p><style>p{}</style>')).toBe(
			'<p>a</p><style>p{}</style>'
		);
		expect(styled).toBe(0);
	});

	it('a module that is not a component, or a part request, is read as it is', async () => {
		const source = page_source({
			preprocess: tag,
			extensions: ['.svelte', '.svx']
		});
		expect(await source('/app/a.ts', 'x')).toBe('x');
		expect(await source('/app/A.svelte?svelte&type=style', 'x')).toBe('x');
		expect(await source('/app/A.svx', '<p>a</p>')).toBe('<p>a</p><p>{page.data.user}</p>');
	});

	it('with no preprocessor, or no Svelte plugin, the source is read as it is', async () => {
		expect(await page_source(null)('/app/A.svelte', 'x')).toBe('x');
		expect(await page_source({})('/app/A.svelte', 'x')).toBe('x');
	});
});
