import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const PACKAGES = fileURLToPath(new URL('../../', import.meta.url));
const CASE_FLAG = /\[[^[\]]*=[^[\]]*\s[iIsS]\s*\]/;

function sources(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const at = join(dir, e.name);
		if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(at);
		return /\.(ts|js|svelte)$/.test(e.name) ? [at] : [];
	});
}

test('a line scan of package sources finds no attribute selector with a case flag: happy-dom ignores `i` and throws on `I`, so a case-blind value is read with attribute_is (#2440)', () => {
	for (const flagged of [
		'[autocomplete=off i]',
		'[autocomplete="off" i]',
		"[a='off' I]",
		'[a = off i ]',
		'[*|a=off s]',
		'`[${k}=off i]`',
		"'[a=' + v + ' i]'"
	])
		expect(CASE_FLAG.test(flagged), flagged).toBe(true);
	for (const plain of ['[autocomplete="off"]', '(c, i) => [c, i]', '[data-x]', 'a[i]'])
		expect(CASE_FLAG.test(plain), plain).toBe(false);
	const flagged: string[] = [];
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
					if (CASE_FLAG.test(line)) flagged.push(`${relative(PACKAGES, file)}:${i + 1}`);
				});
	}
	expect(flagged).toEqual([]);
});
