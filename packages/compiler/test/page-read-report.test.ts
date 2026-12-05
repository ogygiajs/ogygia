// The server build's page-read report: how many server regions read their page, then the modules
// that made them read, each with the first import chain from a region to it. Short by default, every
// chain with OGYGIA_PROFILE=1, in paths a person can open.
import { describe, expect, it } from 'vitest';
import { page_read_report } from '../src/link/build-output.ts';
import type { PageReadAnswers, PageReadCause } from '../src/link/page-read-answers.ts';

const cause = (chain: string[], why = 'it reads page.data.locale'): PageReadCause => ({
	chain,
	why,
	keys: null,
	line: null
});

describe('the page-read report', () => {
	it('with no reader, says no region looks its page up', () => {
		const answers: PageReadAnswers = new Map([
			['aaaaaaaaaaaa', null],
			['bbbbbbbbbbbb', null]
		]);
		const head = page_read_report(answers, '/app').split('\n')[0];
		expect(head).toContain('none of 2 server regions');
		expect(head).not.toContain('each request for one looks its page up');
	});

	it('lists a few chains per module and a few modules, and says how to see all', () => {
		const answers = new Map<string, PageReadCause | null>();
		for (let i = 0; i < 30; i++)
			answers.set(
				`r${String(i).padStart(11, '0')}`,
				cause([`/app/src/R${i}.svelte`, `/app/src/lib/m${i % 15}.ts`])
			);
		const short = page_read_report(answers, '/app').split('\n');
		expect(short.length).toBeLessThan(40);
		expect(short.at(-1)).toContain('OGYGIA_PROFILE=1');
		const all = page_read_report(answers, '/app', true).split('\n');
		expect(all.filter((l) => l.includes(' → '))).toHaveLength(30);
	});

	it("names modules by app-relative path, a dependency from its node_modules, and leaves out ogygia's own ids", () => {
		const answers: PageReadAnswers = new Map([
			[
				'aaaaaaaaaaaa',
				cause([
					'/app/src/R.svelte',
					'\0ogygia:region/binding/b467a395aa69.js',
					'ogygia:region/binding/c467a395aa69.js',
					'/store/node_modules/.pnpm/x@1.0.0/node_modules/x/index.js'
				])
			]
		]);
		expect(page_read_report(answers, '/app').split('\n').slice(2)).toEqual([
			'  node_modules/x/index.js — it reads page.data.locale (1 region)',
			'    src/R.svelte → node_modules/x/index.js'
		]);
	});
});
