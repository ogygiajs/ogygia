// What a message tells the person to do is something that works, and names what they called.
import { expect, test, vi } from 'vitest';

vi.mock('virtual:ogygia-image/config', () => ({
	default: {
		paths: { base: '', assets: '', app_dir: '_app' },
		presets: {},
		formats: ['webp'],
		breakpoints: [640],
		warmed: false
	}
}));

const { card } = await import('../src/card.ts');
const { card_in_browser } = await import('../src/card-browser.ts');
const { IMAGE_WARNINGS } = await import('../src/messages.ts');
const { file_url } = await import('../src/render.ts');

function said(run: () => unknown): string {
	try {
		run();
	} catch (e) {
		return (e as Error).message;
	}
	throw new Error('it said nothing');
}

test('a share card made in the browser says to make it on the server, and names no <Img>', () => {
	const text = said(card_in_browser);
	expect(text).toMatch(/share card .*in the browser.*server load/is);
	expect(text).not.toContain('<Img>');
});

test('a share card made with no image server running names the card, and no <Img>', () => {
	const make = card({
		card: 'Share0000',
		file: 'src/lib/Share.svelte',
		digest: 'd1',
		width: 1200,
		height: 630,
		fonts: [],
		html: () => Promise.resolve('')
	});
	const text = said(() => make({ title: 'Harbor' }));
	expect(text).toMatch(/share card .*server half is not running/is);
	expect(text).not.toContain('<Img>');
});

test('an <Img> rendered with no image server running still says <Img>', () => {
	const recipe = { id: 'l', src: '/a.jpg', width: 10, height: 10, format: 'webp' as const };
	expect(said(() => file_url(recipe, false))).toMatch(
		/<Img> rendered on the server.*server half is not running/s
	);
});

test('a still left out is not said to come back by prerendering, which leaves it out too', () => {
	const { text, details } = IMAGE_WARNINGS.image_still_left_out;
	const all = `${text({ encoders: 'vercel()' })}\n${details()}`;
	expect(all).toContain('encoder: [vercel(), sharp()]');
	expect(all).toMatch(/a prerendered page has none either/);
	expect(all).not.toMatch(/or prerender/);
	expect(all).not.toContain('WCAG');
});
