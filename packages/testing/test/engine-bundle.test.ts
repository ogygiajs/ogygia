// The engine script bundles @ogygia/machine and @ogygia/insights from their source (their `exports`
// point there), so its own build is the one that has to take anumana's marks out of them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/contract';
import { engine_bundle } from '../scripts/engine.ts';

describe('the engine script', () => {
	it('ships no anumana mark from the source it bundles', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogygia-engine-'));
		try {
			const entry = path.join(dir, 'entry.ts');
			fs.writeFileSync(
				entry,
				dedent`
					import { bug } from 'anumana/code';
					export function tick(n: number): number {
						if (bug('engine-probe')) return n + 1;
						return n;
					}
					(globalThis as any).__tick = tick;
				`
			);
			const code = await engine_bundle(entry);
			expect(code).not.toContain('engine-probe');
			expect(code).not.toContain('anumana');
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
