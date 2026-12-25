import { describe, expect, it } from 'vitest';
import {
	app_tag,
	build_tag,
	edge_tag,
	fit_tags,
	host_tag,
	prefix_tag,
	resource_tag,
	vary_tag
} from '../src/tags.ts';

const ROOM = { header: 10_000, tag: 128 };

describe('the tag budget', () => {
	it("never cuts the tags an evict, a deploy, 'all' and a kill switch purge by", () => {
		const required = [resource_tag('a.com', '/p'), build_tag('b1'), app_tag('app'), vary_tag('v')];
		const optional = [host_tag('a.com'), edge_tag('src:1'), prefix_tag('/p')];
		const { plan, kept, cut } = fit_tags([...optional, ...required], { max: 4, ...ROOM });
		expect(kept).toEqual(required);
		expect(cut).toEqual(optional);
		expect(plan).toEqual({ grant: 'cut', ttl: 'cutTtl' });
	});

	it('keeps optional tags host first, then source, then prefix', () => {
		const r = resource_tag('a.com', '/p');
		const [h, s, p] = [host_tag('a.com'), edge_tag('src:1'), prefix_tag('/p')];
		expect(fit_tags([p, s, h, r], { max: 2, ...ROOM }).kept).toEqual([r, h]);
		expect(fit_tags([p, s, h, r], { max: 3, ...ROOM }).kept).toEqual([r, h, s]);
	});
});
