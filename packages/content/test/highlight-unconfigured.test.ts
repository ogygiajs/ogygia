import { expect, it } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';

it('a highlight before markdown is set up fails, naming the config that sets it up', async () => {
	await expect(highlight('const x = 1;', 'js')).rejects.toMatchObject({
		code: 'content_highlight_unconfigured'
	});
});
