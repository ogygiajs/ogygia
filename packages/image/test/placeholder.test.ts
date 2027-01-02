// The CSS that paints a placeholder: the image's own blur, and, for an image whose dark file is a
// `<source media>` row, the dark file's while the system is dark.
import { expect, test } from 'vitest';
import { placeholder_style } from '../src/placeholder.ts';

const LIGHT = 'data:image/webp;base64,TElHSFQ=';
const DARK = 'data:image/webp;base64,REFSSw==';
const REST = 'background-size:cover;background-repeat:no-repeat';

test('an image with no dark file paints its own blur, and one with no blur paints nothing', () => {
	expect(placeholder_style(LIGHT)).toBe(`background-image:url(${LIGHT});${REST}`);
	expect(placeholder_style(undefined)).toBe('');
});

test("an image with a dark file carries both blurs, the light one unless the component's stylesheet says dark", () => {
	expect(placeholder_style(LIGHT, { ph: DARK })).toBe(
		`--og-ph-dark:url(${DARK});background-image:var(--og-ph,url(${LIGHT}));${REST}`
	);
});

test('a file with no blur (transparent) paints none where it is the one shown', () => {
	expect(placeholder_style(LIGHT, {})).toBe(
		`--og-ph-dark:none;background-image:var(--og-ph,url(${LIGHT}));${REST}`
	);
	expect(placeholder_style(undefined, { ph: DARK })).toBe(
		`--og-ph-dark:url(${DARK});background-image:var(--og-ph,none);${REST}`
	);
	expect(placeholder_style(undefined, {})).toBe('');
});
