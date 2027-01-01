import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { afterAll, describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { server_marks } from '../src/vite/server-marks.ts';
import { mark_definer_calls } from '../src/vite/definers.ts';
import { rewrite_wire } from '../src/macros/wire.ts';
import { stamp_opaque } from '../src/ownership-stamps.ts';
import { patch_kit_module } from '../src/kit-patches.ts';
import { dev_bridge_call } from '../src/dev-bridge.ts';

const dir = mkdtempSync(join(import.meta.dirname, '.shadowed-symbol-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

let n = 0;
async function load(code: string): Promise<Record<string, unknown>> {
	const file = join(dir, `m${n++}.js`);
	writeFileSync(file, code);
	return import(/* @vite-ignore */ pathToFileURL(file).href);
}
writeFileSync(join(dir, 'x.js'), 'export const Symbol = {};\n');

const SNIPPET = globalThis.Symbol.for('ogygia.snippet');
const COMPONENT = globalThis.Symbol.for('ogygia.component');

describe('a module with its own `Symbol` still loads with ogygia’s server marks (#2624)', () => {
	it.each([false, true])(
		'a component named Symbol with a snippet is marked as a component (dev: %s)',
		async (dev) => {
			const source = '{#snippet row()}<p>row</p>{/snippet}<div>{@render row()}</div>';
			const { code } = compile(source, { generate: 'server', dev, filename: 'Symbol.svelte' }).js;
			const mod = await load(server_marks(code, true)!.code);
			expect((mod.default as Record<symbol, unknown>)[COMPONENT]).toBe(true);
		}
	);

	it('a raw snippet made beside an imported `Symbol` is marked as a snippet', async () => {
		const code = dedent`
			import { createRawSnippet } from 'svelte';
			import { Symbol } from './x.js';
			export const s = createRawSnippet(() => ({ render: () => '<p></p>' }));
			export { Symbol };
		`;
		const mod = await load(server_marks(code, false)!.code);
		expect((mod.s as Record<symbol, unknown>)[SNIPPET]).toBe(true);
	});

	it('a raw snippet made beside a `const Symbol` is marked as a snippet', async () => {
		const code = dedent`
			import { createRawSnippet } from 'svelte';
			const Symbol = 1;
			export const s = createRawSnippet(() => ({ render: () => '<p></p>' }));
			export { Symbol };
		`;
		const mod = await load(server_marks(code, false)!.code);
		expect((mod.s as Record<symbol, unknown>)[SNIPPET]).toBe(true);
	});
});

describe('an {@html} range in a component with its own `String` renders its HTML (#2624)', () => {
	const stamped_render = async (source: string, filename: string) => {
		const stamped = stamp_opaque(source, filename);
		expect(stamped).not.toBeNull();
		const { code } = compile(stamped!, { generate: 'server', filename }).js;
		const mod = await load(code);
		return render(mod.default as Component).body;
	};

	it('a `const String` in the script', async () => {
		const body = await stamped_render(
			dedent`
				<script>const String = (x) => 'WRONG'; let h = '<b>ok</b>'; let n = 1;</script>
				<div><button onclick={() => n++}>{n}</button>{@html h}</div>
			`,
			'Card.svelte'
		);
		expect(body).toContain('<b>ok</b>');
		expect(body).not.toContain('WRONG');
	});

	it('a component file named String.svelte', async () => {
		const body = await stamped_render(
			dedent`
				<script>let h = '<b>ok</b>'; let n = 1;</script>
				<div><button onclick={() => n++}>{n}</button>{@html h}</div>
			`,
			'String.svelte'
		);
		expect(body).toContain('<b>ok</b>');
	});
});

const BARE_GLOBAL = /(?<!globalThis\.)\b(Symbol|String|Set)\b/;

describe('what ogygia writes into a user module reads no name the module can shadow (#2624)', () => {
	it.each([
		[
			'server marks: a component, its snippets and the children it passes',
			() => {
				const { code } = compile(
					'<script>import W from "./W.svelte";</script>{#snippet row()}<p>r</p>{/snippet}<W {row}><p>hi</p></W>',
					{ generate: 'server', filename: 'Card.svelte' }
				).js;
				return server_marks(code, true)!.code;
			}
		],
		[
			'server marks: a raw snippet',
			() =>
				server_marks(
					"import { createRawSnippet } from 'svelte';\nexport const s = createRawSnippet(() => ({ render: () => '' }));",
					false
				)!.code
		],
		[
			'definer calls',
			() =>
				mark_definer_calls(
					"import { content } from '@ogygia/content';\nexport const docs = content('docs');",
					'/app/src/lib/docs.server.ts',
					[{ module: '@ogygia/content', names: ['content'] }]
				)!.code
		],
		[
			'an {@html} range mark',
			() =>
				stamp_opaque('<div><button onclick={() => n++}>{n}</button>{@html h}</div>', 'Card.svelte')!
		],
		[
			"Kit's client app.js patch",
			() => patch_kit_module('', '/app/.svelte-kit/generated/client/app.js')
		],
		['a dev bridge read', () => dev_bridge_call('ogygia.dev.bridge:/app#1', 'fn_manifest')],
		[
			'a wire member',
			() =>
				rewrite_wire(
					dedent`
						export class C {
							static wire = import.meta.og.wire({ encode: (c) => c, decode: (v) => v });
						}
					`,
					'/app/src/lib/c.ts',
					['.svelte']
				)
		]
	])('%s', (_, emit) => {
		expect(emit()).not.toMatch(BARE_GLOBAL);
	});
});
