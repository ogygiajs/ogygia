import { compile } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { server_marks } from '../src/vite/server-marks.ts';

const component_mark = (code: string) => server_marks(code, true);

const SOURCE = '<script>let { size = 16 } = $props();</script><svg width={size}></svg>';

describe('a compiled server component is marked as a component (#2522)', () => {
	it.each([false, true])('dev: %s', (dev) => {
		const { code } = compile(SOURCE, { generate: 'server', dev, filename: 'Icon.svelte' }).js;
		const marked = component_mark(code);
		expect(marked).not.toBeNull();
		expect(marked!.code.startsWith(code)).toBe(true);
		expect(marked!.code.slice(code.length)).toBe(
			"\nIcon[globalThis.Symbol.for('ogygia.component')] = true;\n"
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
				"\nCard[globalThis.Symbol.for('ogygia.component')] = true;\n"
			);
		}
	);

	it.each([
		[false, /^export default function Icon\(/m],
		[true, /^function Icon\([\s\S]*^export default Icon;$/m]
	])(
		'Svelte’s server output keeps the default export shape the mark reads (dev: %s)',
		(dev, shape) => {
			const { code } = compile(SOURCE, { generate: 'server', dev, filename: 'Icon.svelte' }).js;
			expect(code).toMatch(shape);
		}
	);

	it('marks a component exported as `export { Name as default }`', () => {
		const code = 'function Card($$renderer) {}\nexport { Card as default };';
		expect(component_mark(code)!.code.slice(code.length)).toBe(
			"\nCard[globalThis.Symbol.for('ogygia.component')] = true;\n"
		);
	});

	it('does not mark a name re-exported as default from another module', () => {
		expect(component_mark("export { Card as default } from './Card.svelte';")).toBeNull();
	});
});
