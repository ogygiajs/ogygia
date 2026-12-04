import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { flagInventory } from '../src/flag-inventory.ts';

let root = '';
afterEach(() => {
	if (root) rmSync(root, { recursive: true, force: true });
	root = '';
});

function app(files: Record<string, string>): string {
	root = realpathSync(mkdtempSync(path.join(tmpdir(), 'og-flags-')));
	for (const [name, source] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		writeFileSync(path.join(root, name), source);
	}
	return root;
}

const MANIFEST = 'node_modules/.ogygia/flags-manifest.json';

/** A module that calls `flag(name)` on its second line. */
const flags_module = (name: string) => dedent`
	import { flag } from '@ogygia/flags';
	export const a = flag('${name}');
`;

describe('flagInventory', () => {
	it('lists the flags of src/ by name with their sites, and no manifest before a build', async () => {
		const inv = await flagInventory(
			app({
				'src/lib/flags.ts': flags_module('b-nav'),
				'src/routes/+page.svelte': dedent`
					<script>
					import { flag as f } from '@ogygia/flags';
					const x = f('a-hero');
					</script>
				`,
				'src/lib/types.d.ts': "declare const x: ReturnType<typeof flag<'ignored'>>;",
				'other/flags.ts': flags_module('outside')
			})
		);
		expect(inv.names).toEqual(['a-hero', 'b-nav']);
		expect(inv.sites).toEqual([
			{ name: 'a-hero', file: 'src/routes/+page.svelte', line: 3 },
			{ name: 'b-nav', file: 'src/lib/flags.ts', line: 2 }
		]);
		expect(inv.files).toBe(2);
		expect(inv.manifest).toBeNull();
		expect(inv.stale).toEqual([]);
	});

	it('a flag in the last build that is gone from source is stale', async () => {
		const inv = await flagInventory(
			app({
				'src/flags.ts': flags_module('kept'),
				[MANIFEST]: JSON.stringify({ names: ['kept', 'renamed-away'] })
			})
		);
		expect(inv.manifest).toEqual({ names: ['kept', 'renamed-away'] });
		expect(inv.stale).toEqual(['renamed-away']);
	});

	it('a manifest that is not JSON rejects instead of reading as no build', async () => {
		await expect(flagInventory(app({ [MANIFEST]: '{ not json' }))).rejects.toThrow(SyntaxError);
	});

	it('a folder that cannot be read and a file that is gone are left out, and the rest is read', async () => {
		const at = app({
			'src/ok.ts': flags_module('read'),
			'src/locked/x.ts': flags_module('hidden')
		});
		symlinkSync(path.join(at, 'src/nowhere.ts'), path.join(at, 'src/gone.ts'));
		chmodSync(path.join(at, 'src/locked'), 0o000);
		try {
			const inv = await flagInventory(at);
			expect(inv.names).toEqual(['read']);
			expect(inv.files).toBe(2);
		} finally {
			chmodSync(path.join(at, 'src/locked'), 0o755);
		}
	});

	it('an app with no src/ has no flags', async () => {
		const inv = await flagInventory(app({ 'README.md': '' }));
		expect(inv).toEqual({
			names: [],
			sites: [],
			files: 0,
			manifest: null,
			stale: [],
			truncated: false
		});
	});

	it('more than 3000 source files stops the read at 3000 and says so', async () => {
		const files: Record<string, string> = {};
		for (let i = 0; i < 3001; i++) files[`src/m${i}.ts`] = 'export {};';
		const inv = await flagInventory(app(files));
		expect(inv.files).toBe(3000);
		expect(inv.truncated).toBe(true);
	}, 60_000);
});
