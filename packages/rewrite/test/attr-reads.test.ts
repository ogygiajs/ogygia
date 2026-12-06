// The rewrite reads a start tag's attributes only where something records them: a region's kind, a
// host ogygia restores and its children. Every other element is passed over unread, so a page of
// plain markup costs no attribute reads however long it is.
import { expect, test, vi } from 'vitest';
import { transformMarkup } from '../src/reversible.ts';
import { fake_scoped } from './fixtures/fake-scoped-render.ts';

const reads = vi.hoisted(() => ({ n: 0 }));

vi.mock('@ogygia/core/internal/instruments', async (load) => {
	const real = await load<typeof import('@ogygia/core/internal/instruments')>();
	return {
		...real,
		visit_attrs: (...args: Parameters<typeof real.visit_attrs>) => {
			reads.n++;
			return real.visit_attrs(...args);
		}
	};
});

const page = (plain: number) =>
	`<!doctype html><html><head></head><body><ogygia-region entry="./a.js" data-og-fp="f1">${'<div class="x" data-k="1"><p id="p">t</p></div>'.repeat(plain)}<demo-card class="own"><p>a</p></demo-card></ogygia-region></body></html>`;

async function attr_reads(plain: number): Promise<number> {
	reads.n = 0;
	const s = await transformMarkup(page(plain), fake_scoped, { kind: 'document' });
	expect(s.planned).toBe(1);
	return reads.n;
}

test('elements no host records are passed over unread: ninety more plain elements add no attribute reads', async () => {
	const few = await attr_reads(10);
	expect(few).toBeGreaterThan(0);
	expect(await attr_reads(100)).toBe(few);
});
