import { expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';

const built = vi.hoisted(() => [] as string[]);

vi.mock('@twinkleplop/twoslash', async (importOriginal) => {
	const real = await importOriginal<typeof import('@twinkleplop/twoslash')>();
	return {
		...real,
		create_highlighter: (options: Parameters<typeof real.create_highlighter>[0] = {}) => {
			built.push(options.lang ?? '');
			return real.create_highlighter(options);
		}
	};
});

it('twoslash builds a language environment on its first twoslash fence, and only that one, as mdsvex does', async () => {
	const options = { highlight: { twoslash: true } };
	await highlight('const a = 1;', 'ts', options);
	expect(built).toEqual([]);
	await highlight('const a = 1;', 'ts', options, 'twoslash');
	await highlight('const b = 2;', 'ts', options, 'twoslash');
	expect(built).toEqual(['ts']);
}, 60_000);
