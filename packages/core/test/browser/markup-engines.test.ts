// Where the engines themselves read markup apart, the tag walk (src/markup-walk.ts) reads no tag at
// all: what one engine builds and another does not is never taken for an element. Each engine's own
// parse is recorded here, so a change in an engine shows.
import { expect, test } from 'vitest';
import { server } from 'vitest/browser';
import { MarkupCursor } from '../../src/markup-walk.ts';

/** The elements this engine builds for `html` parsed as a region answer is (template content). */
function built(html: string): string[] {
	const t = document.createElement('template');
	t.innerHTML = html;
	return Array.from(t.content.querySelectorAll('*'), (e) => e.localName);
}

function walked(html: string): { starts: string[]; contested: boolean } {
	const starts: string[] = [];
	const at = new MarkupCursor(html);
	while (at.next()) if (at.kind === 1) starts.push(at.name);
	return { starts, contested: at.contested };
}

test('a CDATA at an integration point with a < before its end is read apart by the engines, and the walk says it is contested', () => {
	const html =
		'<svg><foreignObject><![CDATA[ a > <x-z og-h="0" og-shadow="k"> ]]></foreignObject></svg>';
	const engine = built(html);
	if (server.browser === 'chromium') expect(engine).toEqual(['svg', 'foreignObject', 'x-z']);
	else expect(engine).toEqual(['svg', 'foreignObject']);
	expect(walked(html).contested).toBe(true);
});

test('a CDATA at an integration point with no < before its end is read alike, and nothing is contested', () => {
	const html = '<svg><foreignObject><![CDATA[ a > b ]]><x-z og-h="0"></x-z></foreignObject></svg>';
	expect(built(html)).toEqual(['svg', 'foreignObject', 'x-z']);
	expect(walked(html)).toEqual({ starts: ['svg', 'foreignobject', 'x-z'], contested: false });
});

test('a style in a select is raw text in every engine', () => {
	const html = '<select><style><x-z og-h="0"></style></select>';
	expect(built(html)).toEqual(['select', 'style']);
	expect(walked(html).starts).toEqual(['select', 'style']);
});

test('an end tag that only a <search> stands in front of is read apart by the engines, and the walk says it is contested (review 5 H3)', () => {
	const html = '<x-a><search><svg></x-a><style><x-z og-h="0" og-shadow="k"></style>';
	const engine = built(html);
	if (server.browser === 'firefox') expect(engine).toEqual(['x-a', 'search', 'svg']);
	else expect(engine).toEqual(['x-a', 'search', 'svg', 'style']);
	expect(walked(html).contested).toBe(true);
	expect(walked('<x-card><search></x-card>').contested).toBe(true);
	expect(walked('<x-card><search></search></x-card>').contested).toBe(false);
});
