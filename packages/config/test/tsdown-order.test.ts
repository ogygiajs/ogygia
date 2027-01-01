// A package's build is the same bytes however its entries are listed: tsdown's glob hands them over
// in the order the file system answers, which varies from run to run (#3274).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'tsdown';
import { afterAll, expect, it } from 'vitest';
import { library } from '../src/tsdown.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'og-tsdown-order-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

mkdirSync(path.join(dir, 'src'));
writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }');
writeFileSync(
	path.join(dir, 'src/a.ts'),
	"import { Buffer } from 'node:buffer'; import { createHash } from 'node:crypto'; export const a = (s: string) => createHash('sha1').update(Buffer.from(s)).digest('hex');"
);
writeFileSync(
	path.join(dir, 'src/b.ts'),
	"import { createHash } from 'node:crypto'; export const b = () => createHash('sha1');"
);

async function built(order: string[], out: string): Promise<string> {
	const entry = Object.fromEntries(order.map((name) => [name, path.join(dir, `src/${name}.ts`)]));
	await build({
		...library({ entry, dts: false }),
		cwd: dir,
		outDir: path.join(dir, out),
		config: false,
		logLevel: 'silent'
	});
	return readFileSync(path.join(dir, out, 'a.js'), 'utf8');
}

it('a build writes the same module whichever order its entries come in', async () => {
	const first = await built(['a', 'b'], 'one');
	const second = await built(['b', 'a'], 'two');
	expect(second).toBe(first);
}, 60_000);
