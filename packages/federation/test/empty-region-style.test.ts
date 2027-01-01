import { describe, expect, it } from 'vitest';
import { EMPTY_REGION_STYLE_TAG } from '@ogygia/core/internal/server';
import { lift_document } from '../src/wire.ts';
import { with_empty_region_style } from '../src/serve.ts';

describe('a fragment that holds regions carries the empty-region style (#2722)', () => {
	it("a page fragment's css carries the style its head had, so a host without ogygia's head gets it", () => {
		const html = `<html><head>${EMPTY_REGION_STYLE_TAG}<title>t</title></head><body><ogygia-region style="display:contents"></ogygia-region></body></html>`;
		expect(lift_document(html, 'http://cms.test').css).toContain(EMPTY_REGION_STYLE_TAG);
	});

	it("a widget's HTML that holds a region gets the style before it", () => {
		const html = '<div><ogygia-region style="display:contents"></ogygia-region></div>';
		expect(with_empty_region_style(html)).toBe(EMPTY_REGION_STYLE_TAG + html);
	});

	it("a widget's HTML with no region is left as it is", () => {
		expect(with_empty_region_style('<p>plain</p>')).toBe('<p>plain</p>');
	});
});
