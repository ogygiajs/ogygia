import { bench } from '@bench/heisenbench/bench';
import { compile } from 'svelte/compiler';
import { server_marks, server_marks_plugin } from '../src/vite/server-marks.ts';

function component(snippets: number): string {
	const parts = [
		'<script>import { createRawSnippet } from "svelte"; let { x } = $props();</script>'
	];
	for (let i = 0; i < snippets; i++)
		parts.push(`{#snippet s${i}(item)}<p>{item}{x}</p>{/snippet}<C row={s${i}} /><C>hi ${i}</C>`);
	return compile(parts.join('\n'), { generate: 'server', filename: 'P.svelte' }).js.code;
}

bench(
	'server marks: a compiled component with twenty snippets, twenty implicit children, its default export and a raw-snippet import',
	({ code }) => server_marks(code, true)?.code.length ?? 0,
	{
		setup: () => ({ code: component(20) }),
		scale: (_ctx, k) => ({ code: component(20 * k) })
	}
);

bench(
	'server marks plugin: a server .svelte module, a markup extension, a script, a client module',
	({ code }) => {
		const transform = server_marks_plugin(() => ['.svx']).transform as (
			this: unknown,
			code: string,
			id: string
		) => { code: string } | null;
		let n = 0;
		for (const [env, id] of [
			['ssr', '/r/P.svelte'],
			['ssr', '/r/P.svx'],
			['ssr', '/r/s.ts'],
			['client', '/r/P.svelte']
		])
			n += transform.call({ environment: { name: env } }, code, id)?.code.length ?? 0;
		return n;
	},
	{ setup: () => ({ code: component(4) }) }
);
