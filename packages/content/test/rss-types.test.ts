// An app that maps its posts to RSS items names the item and option types from the package.
import { describe, expectTypeOf, it } from 'vitest';
import type { RssEmitOptions, RssItem, Site } from '../src/index.ts';

describe('the RSS types', () => {
	it('are the ones site.emit.rss takes', () => {
		expectTypeOf<Parameters<Site['emit']['rss']>[0]>().toEqualTypeOf<RssEmitOptions>();
		expectTypeOf<Awaited<ReturnType<RssEmitOptions['items']>>>().toEqualTypeOf<RssItem[]>();
	});
});
