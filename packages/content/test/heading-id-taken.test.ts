import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { compiled } from './_compile.ts';

const compile = async (content: string) =>
	compiled(ogygiaPreprocess(), { content, filename: `/x/taken-${Date.now()}.md` });

describe('a heading that asks for an id another heading has', () => {
	it('fails the build with a code naming the page, both headings and the fix', async () => {
		const taken = compile(dedent`
			## A

			## X {#a}
		`);
		await expect(taken).rejects.toMatchObject({ code: 'content_heading_id_taken' });
		for (const part of ['/x/taken-', '“A” (line 1)', '“X” (line 3)', '`a`', '{#'])
			await expect(taken).rejects.toThrow(part);
	});

	it('two headings that ask for one id fail the same way', async () => {
		await expect(
			compile(dedent`
				## X {#a}

				## Y {#a}
			`)
		).rejects.toMatchObject({
			code: 'content_heading_id_taken',
			message: expect.stringContaining('“Y” (line 3)')
		});
	});

	it('a heading whose slug another heading asked for first gets the next id', async () => {
		const out = await compile(dedent`
			## X {#a}

			## A
		`);
		expect(out).toContain('id="a-1"');
	});
});
