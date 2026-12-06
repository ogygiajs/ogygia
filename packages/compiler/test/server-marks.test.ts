import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { server_marks, server_marks_plugin } from '../src/vite/server-marks.ts';

const SOURCE = dedent`
	<script>import C from "./C.svelte"; let { x } = $props(); function helper(a) { return a; }</script>
	{#snippet empty()}{/snippet}{#snippet row(item)}<p>{item}{x}</p>{/snippet}
	<C>{#snippet inner(a)}<i>{a}</i>{/snippet}</C><C {row} {empty} {helper} />
`;
const mark = (name: string) => `${name}[Symbol.for('ogygia.snippet')] = true;`;

describe('the server build marks every compiled snippet (#2531)', () => {
	it.each([false, true])('dev: %s', (dev) => {
		const { code } = compile(SOURCE, { generate: 'server', dev, filename: 'P.svelte' }).js;
		const out = server_marks(code, true)!.code;
		for (const name of ['empty', 'row', 'inner']) expect(out).toContain(mark(name));
		expect(out).not.toContain(mark('helper'));
		expect(out).not.toContain(mark('P'));
	});
});

describe('the server build marks the children a component is handed (#2531)', () => {
	const WRAP = "((s) => ((s[Symbol.for('ogygia.snippet')] = true), s))(";
	it.each([false, true])('dev: %s', (dev) => {
		const { code } = compile('<script>import W from "./W.svelte";</script><W><p>hi</p></W>', {
			generate: 'server',
			dev,
			filename: 'P.svelte'
		}).js;
		const out = server_marks(code, true)!.code;
		const children = out.slice(out.indexOf('children:'));
		expect(children.replace('$.prevent_snippet_stringification(', '')).toMatch(
			new RegExp(`^children: ${WRAP.replace(/[()[\].]/g, '\\$&')}\\(\\$\\$renderer\\) =>`)
		);
	});

	it('leaves the arrows the render runs in place, which never cross as a prop', () => {
		const { code } = compile('<p>{1}</p>', {
			generate: 'server',
			dev: true,
			filename: 'P.svelte'
		}).js;
		expect(server_marks(code, true)?.code ?? '').not.toContain('((s) =>');
	});
});

describe('the server build marks what createRawSnippet makes (#2531)', () => {
	it('under its own name or another', () => {
		const code = dedent`
			import { createRawSnippet as raw } from 'svelte';
			export const s = raw(() => ({ render: () => '<p></p>' }));
		`;
		const out = server_marks(code, false)!.code;
		expect(out).toContain(
			"((s) => ((s[Symbol.for('ogygia.snippet')] = true), s))(raw(() => ({ render: () => '<p></p>' })))"
		);
	});

	it('marks a local helper that makes raw snippets, in its own module', () => {
		const helper = dedent`
			import { createRawSnippet } from 'svelte';
			export const raw = (html) => createRawSnippet(() => ({ render: () => html }));
		`;
		expect(server_marks(helper, false)!.code).toContain("s[Symbol.for('ogygia.snippet')] = true");
	});

	it('does not follow a bare re-export of createRawSnippet: each module is marked alone, with no resolver', () => {
		const user = dedent`
			import { raw } from '$lib/raw';
			export const s = raw(() => ({ render: () => '<p></p>' }));
		`;
		expect(server_marks(user, false)).toBeNull();
	});

	it('leaves a module that does not parse alone', () => {
		expect(server_marks('export default function (', true)).toBeNull();
	});

	it("leaves a module that does not import it from 'svelte' alone", () => {
		expect(
			server_marks('const createRawSnippet = (f) => f;\ncreateRawSnippet(1);', false)
		).toBeNull();
	});
});

describe('the server-marks plugin', () => {
	const { code } = compile(SOURCE, { generate: 'server', filename: 'P.svelte' }).js;
	const transform = (env: string, id: string, src = code) =>
		(
			server_marks_plugin(() => ['.svx']).transform as (
				this: unknown,
				code: string,
				id: string
			) => unknown
		).call({ environment: { name: env } }, src, id);

	it('marks a server module of a .svelte file, a markup extension, or a script that makes raw snippets', () => {
		expect(transform('ssr', '/r/P.svelte')).not.toBeNull();
		expect(transform('ssr', '/r/P.svx')).not.toBeNull();
		expect(
			transform(
				'ssr',
				'/r/s.ts',
				"import { createRawSnippet } from 'svelte';\ncreateRawSnippet(() => 1);"
			)
		).not.toBeNull();
	});

	it('tells a server environment by what consumes it, not by its name', () => {
		const run = (environment: unknown) =>
			(
				server_marks_plugin(() => []).transform as (
					this: unknown,
					code: string,
					id: string
				) => unknown
			).call({ environment }, code, '/r/P.svelte');
		expect(run({ name: 'edge', config: { consumer: 'server' } })).not.toBeNull();
		expect(run({ name: 'island-preview', config: { consumer: 'client' } })).toBeNull();
	});

	it('leaves client builds and other modules alone', () => {
		expect(transform('client', '/r/P.svelte')).toBeNull();
		expect(transform('ssr', '/r/util.ts', 'export const a = 1;')).toBeNull();
	});
});
