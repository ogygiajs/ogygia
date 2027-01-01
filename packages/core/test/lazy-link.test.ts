import { readFileSync } from 'node:fs';
import { code_line, code_link } from '../src/contract/message-link.ts';
import { expect, it, vi } from 'vitest';
import { boot_link, boot_link_or_null, init, view_link } from '../src/runtime/lazy-link.ts';
import { L_SOFT, L_SYNC_ATTRIBUTES } from '../src/runtime/boot-link-index.ts';
import { morph_sync_attributes } from '../src/runtime/reconcile.ts';
import { nav_link } from '../src/runtime/router-nav.ts';

it('a lazy chunk that runs before the boot handed it its link says so loudly, by its code and the link', async () => {
	vi.resetModules();
	const unlinked = await import('../src/runtime/lazy-link.ts');
	expect(unlinked.boot_link_or_null()).toBeNull();
	expect(() => unlinked.boot_link()).toThrow(code_line('slot_not_linked', { name: 'boot' }));
});

it('the lazy link holds what the boot hands it, the same list', () => {
	const link = [] as unknown as Parameters<typeof init>[0];
	init(link);
	expect(boot_link()).toBe(link);
	expect(boot_link_or_null()).toBe(link);
});

it('a navigation that needs morph’s attribute sync in a build without morph says so loudly', () => {
	const link: unknown[] = [];
	link[L_SYNC_ATTRIBUTES] = null;
	init(link as unknown as Parameters<typeof init>[0]);
	expect(() => morph_sync_attributes()).toThrow(
		code_link('slot_not_linked', { name: 'sync_attributes' })
	);
	const sync = () => {};
	link[L_SYNC_ATTRIBUTES] = sync;
	expect(morph_sync_attributes()).toBe(sync);
});

it('the lazy link imports no value: every lazy chunk and island code reach it', () => {
	const imports_of = (source: string) =>
		[...source.matchAll(/^import\s(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
	// (the reader is not vacuous: it finds a value import, and skips a type-only one)
	expect(
		imports_of("import { a } from './a.ts';\nimport type { B } from '../messages/core.ts';")
	).toEqual(['./a.ts']);
	const source = readFileSync(new URL('../src/runtime/lazy-link.ts', import.meta.url), 'utf8');
	expect(imports_of(source)).toEqual([]);
});

it('the navigation, loaded by a build that left its places out of the link, says so loudly', () => {
	const link: unknown[] = [];
	link[L_SOFT] = null;
	init(link as unknown as Parameters<typeof init>[0]);
	expect(() => nav_link()).toThrow(code_link('slot_not_linked', { name: 'nav' }));
	const soft = {};
	link[L_SOFT] = soft;
	expect(nav_link()[L_SOFT]).toBe(soft);
});

it('a view read from a boot link that carries none (a build with views off) says so loudly', () => {
	init([] as unknown as Parameters<typeof init>[0]);
	expect(() => view_link()).toThrow(code_line('slot_not_linked', { name: 'view' }));
});
