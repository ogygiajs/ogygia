import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { component_mark, component_mark_plugin } from '../src/vite/component-mark.ts';

const SOURCE = '<script>let { size = 16 } = $props();</script><svg width={size}></svg>';

describe('a compiled server component is marked as a component (#2522)', () => {
	it.each([false, true])('dev: %s', (dev) => {
		const { code } = compile(SOURCE, { generate: 'server', dev, filename: 'Icon.svelte' }).js;
		const marked = component_mark(code);
		expect(marked).not.toBeNull();
		expect(marked!.code.startsWith(code)).toBe(true);
		expect(marked!.code.slice(code.length)).toBe(
			"\nIcon[Symbol.for('ogygia.component')] = true;\n"
		);
	});

	it('leaves a module with no default export alone', () => {
		expect(component_mark('export const a = 1;')).toBeNull();
	});

	it('leaves a module that does not parse alone', () => {
		expect(component_mark('export default function (')).toBeNull();
	});

	it.each([false, true])(
		'marks the module’s own default export, not one a string in the script spells out (dev: %s)',
		(dev) => {
			const source = '<script>const s = `a\nexport default foo`;</script><p>{s}</p>';
			const { code } = compile(source, { generate: 'server', dev, filename: 'Card.svelte' }).js;
			expect(component_mark(code)!.code.slice(code.length)).toBe(
				"\nCard[Symbol.for('ogygia.component')] = true;\n"
			);
		}
	);
});

describe('the component-mark plugin (#2522)', () => {
	const { code } = compile(SOURCE, { generate: 'server', filename: 'Icon.svelte' }).js;
	const transform = (env: string, id: string) =>
		(
			component_mark_plugin(() => ['.svx']).transform as (
				this: unknown,
				code: string,
				id: string
			) => unknown
		).call({ environment: { name: env } }, code, id);

	it('marks a server module of a .svelte file or a markup extension', () => {
		expect(transform('ssr', '/r/Icon.svelte')).not.toBeNull();
		expect(transform('ssr', '/r/Post.svx')).not.toBeNull();
	});

	it('leaves client builds and other modules alone', () => {
		expect(transform('client', '/r/Icon.svelte')).toBeNull();
		expect(transform('ssr', '/r/util.ts')).toBeNull();
	});
});
