// A server-only content macro (loader.*, regions()) called in a component is said once, through the
// real macro pipeline: only for a real call in a component's script, never for the marker's text in a
// code example or a JSON file, and never twice for one mistake.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import type { MacroHandler } from '@ogygia/compiler/vite';
import { run_module_macros, type PluginMacro } from '../../compiler/src/macros/pipeline.ts';
import type { Profiler } from '../../compiler/src/driver.ts';
import { content } from '../src/vite/index.ts';
import { text_ranges } from '../src/markdown/text-ranges.ts';

const NO_PROFILE = { P: false } as unknown as Profiler;

function macros(): PluginMacro[] {
	const plugin = content()[0] as unknown as Record<symbol, { build(b: unknown): void }>;
	const out: PluginMacro[] = [];
	plugin[Symbol.for('ogygia.plugin')]!.build({
		root: '/app',
		routesDir: '/app/src/routes',
		files: () => {},
		definers: () => {},
		markup: () => ({ transform: () => null }),
		macro: (name: string, handler: MacroHandler) => out.push({ name, handler } as PluginMacro)
	});
	return out;
}

const run = (code: string, id: string) =>
	run_module_macros(
		code,
		id,
		{
			root: '/app',
			alias: [],
			pkgRoot: '/og/',
			dollarHoists: new Map(),
			ownSource: () => true,
			macros: macros(),
			markdown: [{ extensions: ['.svx', '.md'], text: text_ranges }]
		},
		NO_PROFILE
	);

const said = (warn: { mock: { calls: unknown[][] } }, code: string) =>
	warn.mock.calls.filter((c) => String(c[0]).includes(code)).length;

afterEach(() => vi.restoreAllMocks());

describe('a server-only content macro in a component', () => {
	it('a real regions() call in a component script is said once', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await run(
			`<script>const r = import.meta.og.regions('./blocks/*.svelte');</script>\n`,
			'/app/src/routes/+page.svelte'
		);
		expect(said(warn, 'content_regions_in_component')).toBe(1);
	});

	it('a markdown page that only shows the macros in a code example says nothing', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const page = `${dedent`
			# Loaders

			\`\`\`ts
			export const blocks = import.meta.og.regions('./blocks/*.svelte');
			export const docs = import.meta.og.loader.folder('./docs');
			\`\`\`
		`}\n`;
		await run(page, '/app/src/content/docs/loaders/+doc.svx');
		expect(said(warn, 'content_regions_in_component')).toBe(0);
		expect(said(warn, 'content_loader_in_component')).toBe(0);
	});

	it('a JSON file that holds the text of a call says nothing', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		await run(
			`{ "source": "import.meta.og.loader.folder('./docs')" }\n`,
			'/app/static/tests/x/ogygia-compiler.json'
		);
		expect(said(warn, 'content_loader_in_component')).toBe(0);
	});

	it('loader.* in a markdown page script fails the build once, with no warning before it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const page = `${dedent`
			<script>
				const docs = import.meta.og.loader.folder('./docs');
			</script>

			# Page
		`}\n`;
		await expect(run(page, '/app/src/content/docs/p/+doc.svx')).rejects.toThrow(
			/macro_in_markup|markdown page/
		);
		expect(said(warn, 'content_loader_in_component')).toBe(0);
	});
});
