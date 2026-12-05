import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { component_mark } from '../src/vite/component-mark.ts';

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
});
