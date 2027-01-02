import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { run_check } from '../src/checker.ts';
import { code_of } from '../src/run.ts';

const MODULES = 2000;

/** What is put around the module's own lines: each opens, closes or only looks like it opens or
 *  closes a comment, a string or a module. `$` is a number no other piece has. */
const PIECES = [
	'(* a',
	'*)',
	'(*)',
	'(**)',
	'(* a (* b *) c *)',
	'(* a \\* b *)',
	'(* say " once *)',
	'\\* (*',
	'\\* *)',
	'\\* " ====',
	'S$ == "(*"',
	'S$ == "*)"',
	'S$ == "\\"(*"',
	'S$ == "\\\\"',
	'S$ == "\\* ===="',
	'N$ == 1 (* a *)',
	'====',
	'---- MODULE M$ ----',
	''
];

/** Numbers in [0, 1), the same for the same seed (mulberry32). */
function random_from(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Whether the checker reads the definition of `Probe` in `text`, or null where it cannot read the
 *  module at all. */
function checker_reads_probe(text: string): boolean | null {
	const config = dedent`
		SPECIFICATION Spec
		INVARIANT Probe
		CHECK_DEADLOCK FALSE
	`;
	try {
		return run_check('R', { R: text }, config).result.status === 'ok';
	} catch (e) {
		return /invariant Probe .*\s*is not defined/.test(String(e)) ? false : null;
	}
}

it('reads a definition wherever the checker reads it, and none the checker takes for a comment', () => {
	const random = random_from(2378);
	let count = 0;
	const pieces = (most: number) =>
		Array.from({ length: Math.floor(random() * (most + 1)) }, () =>
			PIECES[Math.floor(random() * PIECES.length)]!.replace('$', () => String(count++))
		);
	let read = 0;
	let hidden = 0;
	for (let i = 0; i < MODULES; i++) {
		const before = pieces(3);
		// (left to chance, few blocks opened before Probe close after it)
		const in_a_block = random() < 0.3;
		const text = [
			...pieces(2).filter((p) => !p.startsWith('----')),
			'---- MODULE R ----',
			'VARIABLE x',
			'Init == x = 0',
			"Spec == Init /\\ [][x' = x]_x",
			...before,
			...(in_a_block ? ['(* around'] : []),
			'Probe == x = 0',
			...(in_a_block ? ['*)'] : []),
			...pieces(3),
			'====',
			...pieces(2)
		].join('\n');
		const reads = checker_reads_probe(text);
		if (reads === null) continue;
		const ours = /^Probe ==/m.test(code_of(text));
		if (reads) {
			read++;
			assert.ok(ours, `the checker reads Probe, and code_of does not:\n${text}`);
		} else if (!before.some((p) => p === '====' || p.startsWith('----'))) {
			// (after another module's start or end, it is code of no definition of R)
			hidden++;
			assert.ok(!ours, `code_of reads Probe, and the checker does not:\n${text}`);
		}
	}
	assert.ok(read > 100 && hidden > 100, `${read} read, ${hidden} hidden`);
});
