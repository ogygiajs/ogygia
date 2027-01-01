import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const README = fileURLToPath(new URL('../README.md', import.meta.url));
const files = readdirSync(SRC)
	.filter((f) => f.endsWith('.ts'))
	.map((f) => ({ name: f, text: readFileSync(path.join(SRC, f), 'utf8') }));
const docs = [...files, { name: 'README.md', text: readFileSync(README, 'utf8') }];

describe('flags keeps to core’s contract and points at it exactly (review-21)', () => {
	test('no vary-store mechanics live in flags: it calls the contract, never a store (#169)', () => {
		const mechanics =
			/\bVaryStore\b|\bVaryBackend\b|\bstores\.open\b|\bgraft\w*|\bticket\w*|\.walk\(|\bwrite_once\b/;
		const hits = files.flatMap((f) =>
			f.text
				.split('\n')
				.flatMap((l, i) => (mechanics.test(l) ? [`${f.name}:${i + 1}: ${l.trim()}`] : []))
		);
		expect(hits).toEqual([]);
	});

	test('every §2.5 names a contract line, and every §29 is named as the postrender spec’s (#170)', () => {
		const bad: string[] = [];
		for (const f of docs)
			f.text.split('\n').forEach((l, i) => {
				if (/§2\.5(?!\s+lines?\s+[1-8])/.test(l)) bad.push(`${f.name}:${i + 1}: bare §2.5`);
				const at = l.indexOf('§29');
				if (at >= 0) {
					const named = l.indexOf('postrender');
					if (named < 0 || named > at)
						bad.push(`${f.name}:${i + 1}: §29 not named as postrender's`);
				}
			});
		expect(bad).toEqual([]);
	});

	test('the varyChanged call is documented by contract line 5, not by the postrender store’s internals (#171)', () => {
		const at = files.find((f) => f.name === 'instance.ts')!.text;
		const doc = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*async #changed\(/.exec(at);
		expect(doc).not.toBeNull();
		expect(doc![1]).toMatch(/§2\.5 line 5/);
		expect(doc![1]).not.toMatch(/\bevicted\b/);
	});
});
