import { describe, test, expect } from 'vitest';
import path from 'node:path';
import { dedent } from '@ogygia/core/contract';
import {
	buildFoucCssModuleSource,
	collectFoucCssReachable,
	foucScopedVirtualId,
	listStaticImports
} from '../src/fouc-css.ts';

describe('fouc-css collector', () => {
	const root = '/app';
	const libDir = '/app/src/lib';

	test('walks child .svelte + plain css without emitting component JS', async () => {
		const files: Record<string, string> = {
			'/app/src/lib/Hero.svelte': `${dedent`
				<script>
				import Demo from './Demo.svelte';
				import './x.css';
				</script>
				<Demo />
			`}\n`,
			'/app/src/lib/Demo.svelte': `${dedent`
				<script></script>
				<style>.d { color: red }</style>
				<div class="d"></div>
			`}\n`,
			'/app/src/lib/x.css': `.x { color: blue }`
		};
		const src = await buildFoucCssModuleSource('/app/src/lib/Hero.svelte', {
			root,
			libDir,
			readFile: (p) => files[path.normalize(p)] ?? null
		});
		expect(src).toContain('import "/app/src/lib/x.css";');
		expect(src).toContain(`import "${foucScopedVirtualId('src/lib/Demo.svelte')}";`);
		expect(src).not.toMatch(/from ["'].*\.svelte["']/);
	});

	// REGRESSION (field report, 0.8.x): a hole's flyout, taken from a workspace package whose
	// `exports` point at a TypeScript barrel, arrived unstyled — the specifier did not resolve, and a
	// `.ts` module was a dead end. The bundler's resolver resolves it; a barrel is followed by name.
	test('a package barrel and a local barrel: the names taken, and only those', async () => {
		const files: Record<string, string> = {
			'/app/src/lib/Menu.svelte': dedent`
				<script lang="ts">import { KitPanel, type KitProps } from '@kit/ui/components';
				import { LocalBadge } from './bits/index';
				</script>
				<KitPanel /><LocalBadge />
			`,
			'/kit/components.ts': dedent`
				import KitPanel from './src/KitPanel.svelte';
				export { KitPanel };
				export { default as KitUnused } from './src/KitUnused.svelte';
				export * from './more';
				export type KitProps = { a: number };
			`,
			'/kit/more.ts': `export { default as KitDeep } from './src/KitDeep.svelte';`,
			'/kit/src/KitPanel.svelte': `<div class="p"></div><style>.p { color: red }</style>`,
			'/kit/src/KitUnused.svelte': `<div class="u"></div><style>.u { color: red }</style>`,
			'/kit/src/KitDeep.svelte': `<div class="d"></div><style>.d { color: red }</style>`,
			'/app/src/lib/bits/index.ts': `export { default as LocalBadge } from './LocalBadge.svelte';\nexport { default as LocalUnused } from './LocalUnused.svelte';`,
			'/app/src/lib/bits/LocalBadge.svelte': `<b class="b"></b><style>.b { color: red }</style>`,
			'/app/src/lib/bits/LocalUnused.svelte': `<b class="x"></b><style>.x { color: red }</style>`
		};
		// (the bundler's resolver: a package through its `exports`, extensionless relative paths)
		const resolve = async (spec: string, importer: string) => {
			if (spec === '@kit/ui/components') return '/kit/components.ts';
			const base = path.resolve(path.dirname(importer), spec);
			for (const s of ['', '.ts', '/index.ts']) if (files[base + s] != null) return base + s;
			return null;
		};
		const reached = await collectFoucCssReachable('/app/src/lib/Menu.svelte', {
			root,
			libDir,
			readFile: (p) => files[path.normalize(p)] ?? null,
			resolve
		});
		const names = reached.map((e) => path.basename(e.abs));
		expect(names).toContain('KitPanel.svelte');
		expect(names).toContain('LocalBadge.svelte');
		// the barrels' other components bring nothing
		expect(names).not.toContain('KitUnused.svelte');
		expect(names).not.toContain('KitDeep.svelte');
		expect(names).not.toContain('LocalUnused.svelte');
	});

	test('listStaticImports reads side-effect css imports and the names taken', () => {
		const imports = listStaticImports(
			`${dedent`
				<script lang="ts">
				import '$lib/styles/a.css';
				import B from './B.svelte';
				import { C, type T } from './kit';
				import type { U } from './types';
				</script>
			`}\n`,
			'/app/src/lib/H.svelte'
		);
		const by = new Map(imports.map((i) => [i.source, [...i.names]]));
		expect(by.get('$lib/styles/a.css')).toEqual([]);
		expect(by.get('./B.svelte')).toEqual(['default']);
		expect(by.get('./kit')).toEqual(['C']);
		expect(by.has('./types')).toBe(false);
	});
});
