import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));

function sources(dir: string, out: string[] = []): string[] {
	for (const e of readdirSync(dir, { withFileTypes: true })) {
		const p = join(dir, e.name);
		if (e.isDirectory()) sources(p, out);
		else if (/\.(ts|js|svelte)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
	}
	return out;
}

test('only core’s handle module reads the dev-server define; every package asks core, so no copy can miss it (#2697)', () => {
	const readers: string[] = [];
	for (const pkg of readdirSync(PACKAGES, { withFileTypes: true })) {
		if (!pkg.isDirectory()) continue;
		let files: string[] = [];
		try {
			files = sources(join(PACKAGES, pkg.name, 'src'));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a package with no src folder has no reader
		} catch {
			continue;
		}
		for (const f of files)
			if (readFileSync(f, 'utf8').includes('typeof __OGYGIA_DEV_SERVER__'))
				readers.push(relative(PACKAGES, f));
	}
	expect(readers).toEqual(['core/src/hooks.ts']);
});
