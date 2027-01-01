// A warning a page says during any action is judged, not only one said after the last (#2576).
// Needs the palaestra build.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { Plan } from '../src/cli.ts';
import { World } from '../src/world.ts';

const APP = fileURLToPath(new URL('../../../apps/palaestra', import.meta.url));
const built = existsSync(`${APP}/.svelte-kit/output/server/index.js`);

describe.skipIf(!built)('NO WASTE, nothing said', () => {
	it('judges a warning said during the first load, before the visitor acts (#2576)', async () => {
		process.env.SIM_APP = APP;
		// oxlint-disable-next-line typescript/unbound-method -- applied below to the World the sim calls it on
		const go = World.prototype.go;
		let said = false;
		const spy = vi.spyOn(World.prototype, 'go').mockImplementation(async function (
			this: World,
			...args: Parameters<World['go']>
		) {
			const out = await go.apply(this, args);
			if (!said) {
				said = true;
				(args[0].page.mainFrame.window as unknown as { console: Console }).console.warn(
					'probe: said early'
				);
			}
			return out;
		});
		try {
			const { run } = await import('../src/cli.ts');
			const plan: Plan = { actions: [{ kind: 'wait', ms: 100 }] };
			const res = await run(1, 1, Infinity, undefined, plan);
			expect(res.broken.map((b) => b.detail).join('\n')).toContain('said: warn: probe: said early');
		} finally {
			spy.mockRestore();
		}
	}, 300_000);
});
