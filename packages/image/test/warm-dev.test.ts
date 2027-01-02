// A warmed preset on the dev server, with an encoder that cannot make its crop on request: the build
// makes those files with sharp, so dev makes them too, instead of failing the render.
import { afterEach, expect, test, vi } from 'vitest';
import type { NamerPlan } from '../src/namers/resolve.ts';

const plan = vi.hoisted((): NamerPlan => ({
	encoders: 'cloudflare()',
	links: [],
	endpoint: ['position entropy'],
	dev: true
}));
vi.mock('virtual:ogygia-image/sources', () => ({ default: {}, remote: [] }));
vi.mock('virtual:ogygia-image/config', () => ({
	default: {
		formats: ['webp'],
		breakpoints: [320],
		presets: { thumb: { width: 200, aspect: '1/1', position: 'entropy' } },
		paths: { base: '', assets: '', app_dir: '_app' },
		warmed: false
	}
}));
vi.mock('virtual:ogygia-image/namer', async () => {
	const { namer } = await import('../src/namers/resolve.ts');
	return { name: namer(plan, {}) };
});
vi.mock('$app/environment', () => ({ building: false, dev: true }));
vi.mock('$app/server', () => ({ read: () => new Response() }));

const { startPlugin } = await import('@ogygia/core/plugin/testing');
const { default: server } = await import('../src/server.ts');
const { getImage } = await import('../src/render.ts');
const { mint, set_minter } = await import('../src/recipe.ts');

const OF = {
	id: 'p1',
	src: '/src/lib/p.jpg',
	width: 800,
	height: 1000,
	format: 'jpeg' as const,
	warm: ['thumb']
};

set_minter(null);
startPlugin(server, { name: '@ogygia/image' });
await vi.waitFor(() => expect(mint({ ...OF, width: 8, height: 8 }, false)).not.toBeNull());

afterEach(() => vi.unstubAllGlobals());

test('a preset the source is warmed with is a signed URL the dev endpoint makes', () => {
	const laid = getImage(OF, { preset: 'thumb' });
	expect(laid.src).toMatch(
		/^\/__ogygia__\/i\/[\w-]+\/p1-200x200-pentropy\/src\/lib\/p\.jpg\.webp$/
	);
});

test('the same preset on a source not warmed with it, or said over, still fails as on a page rendered on request', () => {
	expect(() => getImage({ ...OF, warm: undefined }, { preset: 'thumb' })).toThrow(
		/image_encoder_cannot/
	);
	expect(() => getImage(OF, { preset: 'thumb', width: 300 })).toThrow(/image_encoder_cannot/);
});

test('in the browser it is the original, which needs no file made', () => {
	set_minter(null);
	vi.stubGlobal('window', {});
	expect(getImage(OF, { preset: 'thumb' }).src).toBe(OF.src);
});
