// A production build folds out what only dev and rules builds use: observe() hears nothing there and
// says so once with its code (a watch that silently heard nothing would be a silent failure), and a
// definition's graph() throws its own.
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	vi.resetModules();
});

it('in a production build observe() hears no move, and says machine_observe_off once', async () => {
	vi.stubEnv('DEV', false);
	vi.resetModules();
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const { createRun, flights, observe } = await import('../src/index.ts');
	const { runDefinition } = await import('../src/testing.ts');
	const heard: string[] = [];
	const off = observe((name) => heard.push(name));
	const again = observe((name) => heard.push(name));
	const light = createRun(
		runDefinition<{ red: {}; green: {} }>()({
			name: 'light',
			initial: 'red',
			steps: { red: ['green'], green: ['red'] }
		})
	);
	light.$go('green');
	await flights({ name: 'pages', run: async () => 1 }).get();
	off();
	again();
	expect(heard).toEqual([]);
	expect(warn).toHaveBeenCalledOnce();
	expect(String(warn.mock.calls[0]![0])).toContain('machine_observe_off');
});

it('in a production build a definition draws no graph: machine_graph_off, thrown', async () => {
	vi.stubEnv('DEV', false);
	vi.resetModules();
	const { graph, MachineError } = await import('../src/index.ts');
	const { runDefinition } = await import('../src/testing.ts');
	const light = runDefinition<{ red: {}; green: {} }>()({
		name: 'light',
		initial: 'red',
		steps: { red: ['green'], green: ['red'] }
	});
	expect(() => graph(light)).toThrow(MachineError);
	expect(() => graph(light)).toThrow(/machine_graph_off/);
});

it.runIf(typeof document === 'undefined')(
	'a production bundle of a machine that moves carries none of the telling of moves to observers',
	async () => {
		const { rolldown } = await import('rolldown');
		const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
		const { join } = await import('node:path');
		const { fileURLToPath } = await import('node:url');
		const here = fileURLToPath(new URL('.', import.meta.url));
		const dir = mkdtempSync(join(here, '.fold-'));
		try {
			const index = JSON.stringify(fileURLToPath(new URL('../src/index.ts', import.meta.url)));
			const entry = join(dir, 'entry.ts');
			writeFileSync(
				entry,
				// oxlint-disable-next-line ogygia/prefer-dedent -- the machine package has no dedent (core's is out of its reach)
				`import { compiledRunDef, createRun } from ${index};\nconst m = createRun(compiledRunDef('light', 2, 0, [2, 1]));\nm.$go(1);\nexport default m;\n`
			);
			const build = await rolldown({
				input: entry,
				resolve: { conditionNames: ['production', 'import', 'default'] },
				transform: { define: { 'import.meta.env.DEV': 'false', __OGYGIA_RULES__: 'false' } },
				logLevel: 'silent'
			});
			const { output } = await build.generate({ format: 'esm', minify: true });
			const code = output.map((o) => ('code' in o ? o.code : '')).join('\n');
			expect(code).toContain('machine_timeout_not_a_time');
			expect(code).not.toContain('machine_observer_failed');
			expect(code).not.toMatch(/_busy|_moves/);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}
);
