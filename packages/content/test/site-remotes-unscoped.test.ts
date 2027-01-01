// A body the page remote cannot scope: each test loads the site's server module afresh with one of
// its lazy imports failing, so it has its own file (a reset module graph leaves a second copy of
// core and svelte behind for any test after it).
import { describe, expect, it, vi } from 'vitest';
import * as v from 'valibot';
import { content } from '../src/index.ts';
import type { SourceEntry } from '../src/index.ts';
import { site } from '../src/site/site.ts';
import { region } from '@ogygia/core';
import OverrideBody from './fixtures/OverrideBody.svelte';
import { from_array, page, type Meta } from './_site-remote-pages.ts';

async function page_without(lost: string): Promise<void> {
	vi.resetModules();
	vi.doMock(lost, () => {
		throw new Error('chunk lost');
	});
	try {
		const { remotes: fresh } = await import('../src/site/server.ts');
		const s = site({
			outline: content({
				loader: from_array([
					{
						...page('install', 0, { title: 'Install' }),
						body: region(OverrideBody, {})
					} as unknown as SourceEntry<Meta>
				]),
				schema: v.object({ title: v.string() })
			})
		});
		await expect(fresh(s).page('install')).rejects.toThrow(/chunk lost|mocking/);
	} finally {
		vi.doUnmock(lost);
		vi.resetModules();
	}
}

describe('a body the page remote cannot scope', () => {
	it('a @ogygia/core that does not load rejects the page, and never sends an unscoped body', async () => {
		await page_without('@ogygia/core');
	});

	it('a body scope that does not load rejects the page, and never sends an unscoped body', async () => {
		await page_without('../src/site/components/BodyScope.svelte');
	});
});
