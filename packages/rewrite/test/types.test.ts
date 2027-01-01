// Type tests: `tsrs -p test` (the package's `check`) fails when a line marked @ts-expect-error
// compiles, or when an expectTypeOf does not hold. The bodies under `compile_only` never run.
import type { Handle, RequestEvent } from '@sveltejs/kit';
import { describe, expectTypeOf, it } from 'vitest';
import {
	rewrite,
	type Rewrite,
	type RewriteCheck,
	type RewriteContext,
	type RewriteElement,
	type RewriteSheet,
	type WholePageRewrite
} from '../src/index.ts';

function compile_only(_body: () => void): void {}

describe('rewrite()', () => {
	it('an element rewrite is a Kit handle with .check(); a page rewrite also has .html()', () => {
		const el = rewrite({ match: 'x-', render: (els) => els.map((e) => e.html) });
		const page = rewrite({ page: (html) => html });
		expectTypeOf(el).toEqualTypeOf<Rewrite>();
		expectTypeOf(el).toExtend<Handle>();
		expectTypeOf(page).toEqualTypeOf<WholePageRewrite>();
		expectTypeOf<ReturnType<typeof el.check>>().resolves.toEqualTypeOf<RewriteCheck>();
		expectTypeOf<ReturnType<typeof page.html>>().resolves.toEqualTypeOf<string>();
	});

	it('render gets the elements and the context, and gives one result per element, sync or async', () => {
		expectTypeOf<RewriteContext>().toEqualTypeOf<{
			kind: 'document' | 'region';
			csr: boolean;
			url: URL;
			event: RequestEvent;
			signal: AbortSignal;
			id(): string;
		}>();
		expectTypeOf<RewriteElement>().toEqualTypeOf<{
			readonly name: string;
			readonly html: string;
			readonly restored: boolean;
		}>();
		compile_only(() => {
			rewrite({ match: ['x-a', 'x-b'], render: async (els) => els.map((e) => ({ html: e.html })) });
			rewrite({
				match: (name) => name.startsWith('x-'),
				render: (els) =>
					els.map((e) => ({ html: e.html, sheets: [{ key: 'k', css: '', scope: 'shadow' }] }))
			});
			// @ts-expect-error a sheet's scope is page or shadow
			const _bad_scope: RewriteSheet = { key: 'k', css: '', scope: 'host' };
			const _with_attrs: RewriteSheet = {
				key: 'k',
				css: '',
				scope: 'page',
				attrs: { nonce: 'n', media: 'screen' }
			};
			// @ts-expect-error a sheet attribute's value is a string
			const _bad_attr: RewriteSheet = { key: 'k', css: '', scope: 'page', attrs: { media: 1 } };
			const _used: RewriteSheet[] = [
				{ key: 'a', css: '', scope: 'shadow', usedBy: 'x-button' },
				{ key: 'b', css: '', scope: 'shadow', usedBy: ['.sc-x-button', '*'] }
			];
			// @ts-expect-error usedBy names elements by strings
			const _bad_used: RewriteSheet = { key: 'k', css: '', scope: 'shadow', usedBy: 1 };
			rewrite({ match: 'x-', hold: ['x-panel'], render: (els) => els.map((e) => e.html) });
			rewrite({
				match: 'x-',
				hold: (name) => name === 'form',
				render: (els) => els.map((e) => e.html)
			});
			rewrite({
				match: 'x-',
				hold: (name, el) => el.restored && name === 'x-panel',
				render: (els) => els.map((e) => e.html)
			});
			// @ts-expect-error a page rewrite holds nothing
			rewrite({ page: (html: string) => html, hold: 'x-' });
			// @ts-expect-error render gives results back, never nothing
			rewrite({ match: 'x-', render: () => undefined });
			// @ts-expect-error an element rewrite has no .html()
			rewrite({ match: 'x-', render: (els) => els.map((e) => e.html) }).html('a');
		});
	});
});
