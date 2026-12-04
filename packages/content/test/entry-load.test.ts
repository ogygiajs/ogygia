import { expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => ({ compiler: false }));

vi.mock('mdsvex/compile', () => {
	loaded.compiler = true;
	return {};
});
vi.mock('../src/site/components/index.ts', () => ({}));

it('importing @ogygia/content does not load the mdsvex compiler', async () => {
	const entry = await import('../src/index.ts');
	expect(typeof entry.splitSections).toBe('function');
	expect(typeof entry.stripProse).toBe('function');
	expect(loaded.compiler).toBe(false);
});
