import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const UNQUOTED_BEFORE_FLAG = /\[[\w-]+[~|^$*]?=[^"'\]\s]+\s+[is]\]/;

function sources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const at = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(at);
		return /\.(ts|js|svelte)$/.test(e.name) ? [at] : [];
	});
}

test('every attribute selector with a case flag quotes its value: a DOM that only reads the quoted form (happy-dom) throws on the bare one (#2364)', () => {
	expect(UNQUOTED_BEFORE_FLAG.test('[autocomplete=off i]')).toBe(true);
	expect(UNQUOTED_BEFORE_FLAG.test('[autocomplete="off" i]')).toBe(false);
	const bare: string[] = [];
	for (const pkg of readdirSync(PACKAGES)) {
		let files: string[];
		try {
			files = sources(join(PACKAGES, pkg, 'src'));
			// oxlint-disable-next-line ogygia/no-silent-failures -- a package with no src folder has no selectors to read
		} catch {
			continue;
		}
		for (const file of files)
			readFileSync(file, 'utf8')
				.split('\n')
				.forEach((line, i) => {
					if (UNQUOTED_BEFORE_FLAG.test(line)) bare.push(`${relative(PACKAGES, file)}:${i + 1}`);
				});
	}
	expect(bare).toEqual([]);
});
